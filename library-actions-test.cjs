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
  const ctx=await browser.newContext({viewport:{width:1200,height:800}});
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await page.locator('#welcomeOpen').waitFor();
  await page.screenshot({path:path.join(os.tmpdir(),'free-df-home-desktop.png')});
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(()=>document.body.classList.contains('dark'));
  await page.locator('#theme').click();
  assert.equal(await page.locator('#theme').getAttribute('aria-pressed'),'false');
  await page.locator('#homeSettings').click();
  assert.equal(await page.locator('#exportSearchPdf').isVisible(),false,await page.locator('#actionsTitle').innerText());
  await page.getByRole('button',{name:'Close document actions'}).click();
  await page.goto(base+'?sample=garden');
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent.endsWith('.pdf'));
  await page.locator('#more').click();
  await page.locator('#menuDialog').getByRole('heading',{name:'Save a PDF'}).waitFor();
  await page.screenshot({path:path.join(os.tmpdir(),'free-df-actions-desktop.png')});
  await page.keyboard.press('Control+k');
  const filter=page.getByRole('searchbox',{name:'Find an action'});
  await filter.fill('download original');
  assert.equal(await page.locator('#exportSearchPdf').isVisible(),false,await page.locator('#actionsTitle').innerText());
  const original=page.waitForEvent('download');
  await page.locator('#originalPdf').click();
  assert.match((await original).suggestedFilename(),/\.pdf$/i);
  await page.keyboard.press('Escape');
  await page.locator('[data-tab=library]').click();
  const entry=page.locator('.sidecard').filter({has:page.locator('button.open')}).first();
  await entry.locator('button.danger').click();
  await page.locator('.library-undo button').click();
  await entry.waitFor();
  await page.locator('.sidefooter summary').click();
  await page.locator('#remember').uncheck();
  await page.reload();assert.equal(await page.locator('#remember').isChecked(),false);
  await page.waitForFunction(()=>document.querySelector('#docTitle').textContent.endsWith('.pdf'));
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
    const p=document.querySelector('#pages .page'),reader=document.querySelector('#reader');return p&&p.offsetWidth<=reader.clientWidth;
  });
  await page.screenshot({path:path.join(os.tmpdir(),'free-df-mobile-reading.png')});
  await page.locator('#more').click();
  const dialog=page.locator('#menuDialog');await dialog.waitFor();
  const box=await dialog.boundingBox();assert.ok(box.x>=0 && box.x+box.width<=391);
  await page.keyboard.press('Escape');
  await page.locator('#workspaceView').click();
  await page.waitForFunction(()=>!document.querySelector('#flow').hidden && /greenhouse/i.test(document.querySelector('.flow-page')?.innerText||''),null,{timeout:90000});
  assert.deepEqual(errors,[]);
  console.log('Document actions, original download, library Undo, remembered storage choice and mobile sheet passed. Previews: '+os.tmpdir());

 }finally{await browser.close();server?.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});

