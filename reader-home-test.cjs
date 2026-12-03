const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {PDFDocument}=require('pdf-lib'),{chromium}=require('playwright');
async function main(){
  const dist=path.join(__dirname,'dist');
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname==='/ocr-host.json'){res.end('{"endpoint":null}');return}
    const file=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
    if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return}
    res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
    for(const width of [1280,390]){
      const ctx=await browser.newContext({viewport:{width,height:800}}),page=await ctx.newPage();
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto('http://127.0.0.1:'+server.address().port+'/');
      await page.locator('#welcomeOpen').waitFor();assert(!await page.locator('#homeRecent').isVisible());
      assert(await page.locator('#demo').isVisible());
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const layout=await page.evaluate(()=>{const title=document.querySelector('#welcome h1').getBoundingClientRect(),wrap=document.querySelector('.home-heading').getBoundingClientRect();return {clipped:title.y<wrap.y-1||title.bottom>wrap.bottom+1,toolbar:getComputedStyle(document.querySelector('.toolbar')).display,sidebar:getComputedStyle(document.querySelector('aside')).display}});
      assert.deepEqual(layout,{clipped:false,toolbar:'none',sidebar:'none'});
      await page.screenshot({path:path.join(require('node:os').tmpdir(),'freedf-home-'+width+'.png')});
      await page.click('#gardenSample');
      await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Garden workday.pdf');
      await page.locator('#pageNumber').fill('2');await page.locator('#pageNumber').press('Enter');
      await page.waitForFunction(()=>Object.keys(localStorage).filter(k=>k.startsWith('df-state-')).some(k=>JSON.parse(localStorage[k]).reading.page===2));
      await page.reload();const resume=page.locator('#homeRecents button').filter({hasText:'Garden workday.pdf'});
      await resume.waitFor();assert.match(await resume.innerText(),/Page 2 of 3/);await resume.click();
      await page.waitForFunction(()=>document.querySelector('#pageNumber').value==='2'&&!document.querySelector('#pages').hidden);
      const brand=page.locator('#readerHomeButton');
      {
        await brand.click();await page.locator('#readerHomeDialog[open]').waitFor();
        await page.click('#homeBack');assert.equal(await page.locator('#pageNumber').inputValue(),'2');
      }
      await page.evaluate(()=>document.querySelector('#remember').checked=false);
      const pdf=await PDFDocument.create();for(let i=1;i<=4;i++)pdf.addPage().drawText('Saved page '+i);
      const bytes=Buffer.from(await pdf.save()),file={name:'Local notes.pdf',mimeType:'application/pdf',buffer:bytes};
      await page.locator('#fileInput').setInputFiles(file);
      await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Local notes.pdf');
      await page.locator('#pageNumber').fill('2');await page.locator('#pageNumber').press('Enter');
      await page.waitForFunction(()=>Object.keys(localStorage).filter(k=>k.startsWith('df-state-')).some(k=>JSON.parse(localStorage[k]).name==='Local notes.pdf'&&JSON.parse(localStorage[k]).reading.page===2));
      await page.reload();
      const fallback=page.locator('#homeRecents button').filter({hasText:'Local notes.pdf'});
      assert.match(await fallback.innerText(),/Page 2 of 4[\s\S]*Choose file/);
      const picker=page.waitForEvent('filechooser');await fallback.click();await(await picker).setFiles({...file,buffer:Buffer.from('different contents')});
      await page.locator('#homeReopenStatus').filter({hasText:'different contents'}).waitFor();
      const retry=page.waitForEvent('filechooser');await fallback.click();await(await retry).setFiles({...file,name:'Renamed notes.pdf'});
      await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Renamed notes.pdf'&&document.querySelector('#pageNumber').value==='2');
      assert.deepEqual(errors,[]);await ctx.close();
    }
    console.log('PASS: desktop/mobile home, real sample, stored-PDF resume, metadata-only file chooser, wrong-file detection and renamed original at saved page.');
  }finally{await browser?.close();server.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});

