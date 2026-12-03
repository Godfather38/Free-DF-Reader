const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const { chromium,webkit }=require('playwright');
const { PDFDocument }=require('pdf-lib');

async function main() {
 const pdf=await PDFDocument.create();
 const {PDFName,PDFHexString,PDFOperator,PDFNumber}=require('pdf-lib');
 const ctx=pdf.context;
 const structureRoot=ctx.register(ctx.obj({Type:'StructTreeRoot'}));
 const children=ctx.obj([]),parents=ctx.obj([]);
 for(let i=1;i<=4;i++){
  const pg=pdf.addPage([480,720]);
  pg.node.set(PDFName.of('StructParents'),PDFNumber.of(i-1));
  const parentRefs=ctx.obj([]);
  for(const [mcid,role,words,y] of [[0,'H1','Mobile chapter '+i,560],[1,'P','The opening passage.',500]]){
   pg.pushOperators(PDFOperator.of('BDC',[PDFName.of(role),ctx.obj({MCID:mcid})]));
   pg.drawText(words,{x:45,y});
   pg.pushOperators(PDFOperator.of('EMC',[]));
   const item=ctx.register(ctx.obj({Type:'StructElem',S:role,P:structureRoot,Pg:pg.ref,K:mcid}));
   children.push(item);parentRefs.push(item);
  }
  parents.push(PDFNumber.of(i-1));parents.push(parentRefs);
 }
 ctx.lookup(structureRoot).set(PDFName.of('K'),children);
 ctx.lookup(structureRoot).set(PDFName.of('ParentTree'),ctx.register(ctx.obj({Nums:parents})));
 pdf.catalog.set(PDFName.of('MarkInfo'),ctx.obj({Marked:true}));
 pdf.catalog.set(PDFName.of('StructTreeRoot'),structureRoot);
 pdf.catalog.set(PDFName.of('Lang'),PDFHexString.fromText('en'));

 const doc={name:'mobile-chapter.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
 const root=path.join(__dirname,'dist');
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return}
  res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');
  fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 try {
  for(const engine of [chromium,webkit]) {
   const browser=await engine.launch(engine===chromium?{executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{});
   try {
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    await page.locator('#fileInput').setInputFiles(doc);
    await page.waitForFunction(()=>document.querySelector('.textLayer')?.textContent.includes('Mobile chapter'));
    await page.getByRole('heading',{name:'Mobile chapter 1',exact:true}).waitFor();
    assert.equal(await page.locator('.page .textLayer').first().getAttribute('aria-hidden'),'true');
    assert(await page.locator('#dock').isHidden());
    await page.locator('#workspaceFind').tap();
    assert(await page.locator('#sidecontent input[type=search]').evaluate(input=>input===document.activeElement));
    await page.locator('#closeSide').tap();
    await page.locator('#workspaceMark').tap();assert(await page.locator('#dock').isVisible());
    await page.locator('#dock [data-tool=ink]').tap();await page.locator('#finishMarkup').tap();
    assert(await page.locator('#dock').isHidden());
    assert.equal(await page.locator('#dock [data-tool=select]').getAttribute('aria-pressed'),'true');
    await page.locator('#pageNumber').fill('2');await page.locator('#pageNumber').press('Enter');
    await page.locator('#workspaceView').tap();await page.waitForFunction(()=>!document.querySelector('#flow').hidden);
    await page.locator('#workspaceMark').tap();assert(await page.locator('#pages').isVisible());
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('#flow').hidden);
    await page.locator('#workspaceView').tap();await page.waitForFunction(()=>!document.querySelector('#pages').hidden);
    assert.equal(await page.locator('#pageNumber').inputValue(),'2');
    await page.locator('#reader').focus();await page.keyboard.press('Control+f');await page.locator('#sidecontent input[type=search]').waitFor();
    await page.locator('#closeSide').tap();
    await page.locator('#toggleSide').tap();
    assert.equal(await page.locator('#toggleSide').getAttribute('aria-expanded'),'true');
    await page.locator('[data-tab=library]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('#sidecontent').getAttribute('aria-labelledby'),'reader-tab-annotations');
    await page.locator('#closeSide').tap();
    await page.locator('#reader').focus();await page.keyboard.press('Shift+N');
    await page.locator('#noteText').fill('Find my place again');await page.locator('#noteDialog [value=save]').tap();
    await page.locator('.pin').first().waitFor();
    await page.locator('#readingSettings').tap();
    assert.ok(await page.locator('#readingDialog').getAttribute('aria-labelledby'));
    await page.selectOption('#readingMode','text');
    await page.locator('#readingDialog .primary').tap();
    await page.waitForFunction(()=>document.querySelector('#flow').textContent.includes('Mobile chapter'));
    await page.setViewportSize({width:844,height:390});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    await page.locator('#more').tap();
    const download=page.waitForEvent('download');await page.locator('#exportJson').tap();
    const backup=fs.readFileSync(await (await download).path());
    assert.ok(JSON.parse(backup).marks.some(m=>m.text==='Find my place again'));
    await page.close();
    const restored=await context.newPage();await restored.goto(url);
    await restored.locator('#fileInput').setInputFiles(doc);
    await restored.waitForFunction(()=>document.querySelector('#flow')?.textContent.includes('Mobile chapter'));
    await context.close();
    const clean=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
    const fresh=await clean.newPage();await fresh.goto(url);await fresh.locator('#fileInput').setInputFiles(doc);
    await fresh.waitForFunction(()=>document.querySelector('.textLayer')?.textContent.includes('Mobile chapter'));
    await fresh.locator('#importInput').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:backup});
    await fresh.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('df-state-')&&localStorage[k].includes('Find my place again')));
    assert.deepEqual(errors,[]);
    await clean.close();console.log(engine.name()+': touch notes, navigation, accessible dialog, rotation, relaunch and backup restore passed');
   } finally {await browser.close()}
  }
 } finally {server.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});

