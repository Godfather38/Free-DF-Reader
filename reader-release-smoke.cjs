const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

async function main(){
 const root=path.join(__dirname,'dist');
 let server;
 let base=process.env.FREE_DF_TEST_URL;
 if(!base){
  server=http.createServer((req,res)=>{
   const name=new URL(req.url,'http://localhost').pathname;
   const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));
   if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return}
   const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.pdf':'application/pdf'};
   res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  base='http://127.0.0.1:'+server.address().port+'/';
 }
 const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await ctx.newPage(), failures=[];
  page.on('pageerror',error=>failures.push(error.message));
  page.setDefaultTimeout(90000);
  await page.goto(base+'?sample=garden');
  const scan=page.locator('.scan-reading-bar');
  await scan.getByRole('button',{name:'Read scanned text'}).waitFor();
  await page.screenshot({path:path.join(os.tmpdir(),'freedf-scan-before.png')});
  await scan.getByRole('button',{name:'Select text on page'}).tap();
  const word=page.locator('.scanSelection span').filter({hasText:/^greenhouse[.,]?$/i}).first();
  await word.scrollIntoViewIfNeeded();
  const bounds=await word.boundingBox();
  await page.mouse.move(bounds.x+1,bounds.y+bounds.height/2);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width-1,bounds.y+bounds.height/2,{steps:12});
  await page.mouse.up();
  assert.match(await page.evaluate(()=>getSelection().toString()),/greenhouse/i);
  await page.keyboard.press('Control+c');
  await page.evaluate(()=>{const input=document.createElement('textarea');input.id='pasteTest';document.body.append(input);input.focus()});
  await page.keyboard.press('Control+v');
  assert.match(await page.locator('#pasteTest').inputValue(),/^greenhouse[.,]?$/i);
  await page.locator('#pasteTest').evaluate(node=>node.remove());
  await scan.getByRole('button',{name:'Read scanned text'}).tap();
  assert(!(await page.locator('#scanReadingDialog').isVisible()),'One tap must start reading without an OCR chooser');
  await page.waitForFunction(()=>!document.querySelector('#flow').hidden&&/greenhouse/i.test(document.querySelector('.flow-page[data-page="1"]')?.innerText||''),null,{timeout:90000});
  await page.screenshot({path:path.join(os.tmpdir(),'freedf-scan-readable.png')});
  await scan.getByRole('button',{name:'Find in book'}).tap();
  const query=page.locator('input[type=search]');await query.fill('greenhouse');await query.press('Enter');
  await page.locator('#searchResults button').first().waitFor();
  assert.deepEqual(failures,[]);
  console.log('Sample link opened a scan; a fresh reader downloaded English, recognized greenhouse, displayed readable text, and found the word through mobile search.');
 }finally{await browser.close();server?.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});

