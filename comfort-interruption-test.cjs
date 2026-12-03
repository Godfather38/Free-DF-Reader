const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright'),{PDFDocument}=require('pdf-lib');
async function main(){
 const dist=path.join(__dirname,'dist');let packRequest,releasePack,packFailure=false;
 const server=http.createServer(async(req,res)=>{
   const uri=new URL(req.url,'http://localhost').pathname;
   if(uri==='/ocr-host.json'){res.end('{"endpoint":null}');return}
   const file=path.resolve(dist,'.'+(uri==='/'?'/index.html':uri));
   if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return}
   if(uri.endsWith('.bin')){
     if(packRequest){const resolve=packRequest;packRequest=null;await new Promise(r=>{releasePack=r;resolve()})}
     if(packFailure){res.writeHead(503).end();return}
   }
   res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser,page;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);
  const packHeld=new Promise(r=>packRequest=r);
  await page.goto('http://127.0.0.1:'+server.address().port+'/?sample=garden');
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Garden workday.pdf');
  await page.click('#workspaceView');await packHeld;
  const section=n=>page.locator('.flow-page[data-page="'+n+'"]');
  assert(await page.locator('#flow').isVisible());assert(await page.locator('#workspaceView').isEnabled());
  await page.fill('#pageNumber','2');await page.locator('#pageNumber').press('Enter');
  await section(2).getByText(/Where to meet/).first().waitFor();
  await page.click('#workspaceView',{timeout:1200});assert(await page.locator('#pages').isVisible());
  await page.fill('#pageNumber','1');await page.locator('#pageNumber').press('Enter');await page.click('#workspaceView');
  const other=await PDFDocument.create();other.addPage().drawText('Second file opens immediately.');
  await page.locator('#fileInput').setInputFiles({name:'Another book.pdf',mimeType:'application/pdf',buffer:Buffer.from(await other.save())});
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Another book.pdf');
  packFailure=true;releasePack();
  await page.click('#workspaceView');await section(1).getByText('Second file opens immediately.').waitFor();
  const garden=fs.readFileSync(path.join(dist,'examples','garden-workday.pdf'));
  await page.locator('#fileInput').setInputFiles({name:'Garden workday.pdf',mimeType:'application/pdf',buffer:garden});
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Garden workday.pdf');
  await page.evaluate(()=>{if(document.querySelector('#flow').hidden)document.querySelector('#workspaceView').click()});
  await page.fill('#pageNumber','1');await page.locator('#pageNumber').press('Enter');
  await section(1).getByRole('button',{name:'Retry page 1'}).waitFor();
  packFailure=false;await section(1).getByRole('button',{name:'Retry page 1'}).click();
  await section(1).getByText(/greenhouse/i).first().waitFor();
  await page.click('#workspaceView');await page.click('#workspaceView');await section(1).getByText(/greenhouse/i).first().waitFor();
  await page.reload();await page.locator('#homeRecents button').filter({hasText:'Garden workday.pdf'}).click();
  await section(1).getByText(/greenhouse/i).first().waitFor();
  await page.click('#workspaceView',{timeout:1200});assert(await page.locator('#pages').isVisible());
  const short=await PDFDocument.create();
  for(let n=1;n<=6;n++)short.addPage().drawText('Short page '+n+'.');
  await page.locator('#fileInput').setInputFiles({name:'Short pages.pdf',mimeType:'application/pdf',buffer:Buffer.from(await short.save())});
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='Short pages.pdf');
  await page.click('#workspaceView');await page.fill('#pageNumber','5');await page.locator('#pageNumber').press('Enter');
  await section(5).getByText('Short page 5.').waitFor();await page.waitForTimeout(400);
  assert.equal(await page.inputValue('#pageNumber'),'5','Short penultimate pages must keep the requested position');
  await page.fill('#pageNumber','6');await page.locator('#pageNumber').press('Enter');await page.waitForTimeout(250);
  assert.equal(await page.inputValue('#pageNumber'),'6');await page.click('#workspaceView');
  const reference=path.join(__dirname,'fixtures','reading-reference.pdf');
  if(fs.existsSync(reference)){
    await page.locator('#fileInput').setInputFiles(reference);
    await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='reading-reference.pdf');
    await page.click('#workspaceView');await page.fill('#pageNumber','4');await page.locator('#pageNumber').press('Enter');
    await section(4).locator('figure[data-loaded="true"]').waitFor();
    assert.match(await section(4).locator('figcaption').textContent(),/Roosevelt/);
    assert.match(await section(4).locator(':scope > p').first().textContent(),/^Happily/);
    await page.click('#workspaceView',{timeout:1200});
    assert(await page.locator('#pages').isVisible());
  }
  assert.deepEqual(errors,[]);console.log('PASS: cold and cached Comfort, stalled/rejected language download, navigation, immediate exit, replace PDF during OCR, retry, saved Comfort reopen.');
 }catch(error){if(page)console.error(await page.evaluate(()=>({status:document.querySelector('#status').textContent,title:document.querySelector('#docTitle').textContent,flow:document.querySelector('#flow').innerText.slice(0,600),loaded:[...document.querySelectorAll('.flow-page')].map(e=>[e.dataset.page,e.dataset.loaded]),toast:document.querySelector('#toast').textContent})));throw error}finally{releasePack?.();await browser?.close();server.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});

