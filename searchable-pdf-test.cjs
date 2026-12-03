const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),lib=require('pdf-lib'),{addSearchText}=require('./searchable-pdf');
async function main(){
  const dist=path.join(__dirname,'dist');
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost'),file=path.resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if(url.pathname==='/ocr-host.json'){res.end('{"endpoint":null}');return}
    if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return}
    res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
    const page=await browser.newPage();page.setDefaultTimeout(90000);
    page.on('pageerror',console.error);
    await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Ready'));
    const doc=await lib.PDFDocument.create();
    const native=doc.addPage();native.drawText('Native text stays searchable.',{x:30,y:350});
    for(const word of ['Maple garden','Copper lantern','Violet orchard']){
      const png=await page.evaluate(word=>{const c=document.createElement('canvas');c.width=700;c.height=500;
        const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,700,500);g.fillStyle='black';g.font='bold 46px Arial';g.fillText(word,52,110);return c.toDataURL()},word);
      const img=await doc.embedPng(png);doc.addPage([350,250]).drawImage(img,{x:0,y:0,width:350,height:250});
    }
    const original=await doc.save();
    async function save(bytes,name){
      await page.locator('#fileInput').setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from(bytes)});
      await page.waitForFunction(n=>document.querySelector('#docTitle').textContent===n,name);
      await page.click('#more');const event=page.waitForEvent('download',{timeout:120000});
      await page.click('#exportSearchPdf');
      const download=await event;assert.match(download.suggestedFilename(),/-searchable\.pdf$/);
      return fs.readFileSync(await download.path());
    }
    async function inspect(bytes){
      return page.evaluate(async base64=>{
        const pdfjs=await import('./vendor/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc='./vendor/pdf.worker.min.mjs';
        const doc=await pdfjs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0))}).promise;
        const rows=[];
        for(let n=1;n<=doc.numPages;n++){
          const p=await doc.getPage(n),v=p.getViewport({scale:1}),c=document.createElement('canvas');
          c.width=v.width;c.height=v.height;await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;
          const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',c.getContext('2d').getImageData(0,0,c.width,c.height).data)));
          rows.push({hash,text:(await p.getTextContent()).items.map(i=>i.str).join('').replace(/\s+/g,' ')});
        }
        await doc.destroy();return rows;
      },Buffer.from(bytes).toString('base64'));
    }
    let releasePack,announcePack;const held=new Promise(resolve=>releasePack=resolve),requested=new Promise(resolve=>announcePack=resolve);
    await page.route('**/scan/*.bin',async route=>{announcePack();await held;await route.continue()},{times:1});
    let downloads=0;page.on('download',()=>downloads++);
    await page.locator('#fileInput').setInputFiles({name:'cancel.pdf',mimeType:'application/pdf',buffer:Buffer.from(original)});
    await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='cancel.pdf');
    await page.click('#more');await page.click('#exportSearchPdf');await requested;
    await page.click('#cancelSearchPdf');releasePack();await page.waitForTimeout(650);
    assert.equal(downloads,0,'Cancelling must never emit a partial PDF');
    const exported=await save(original,'mixed.pdf'),before=await inspect(original),after=await inspect(exported);
    if(process.env.CHECK_PYMUPDF){
      const script="import sys,fitz; d=fitz.open(stream=sys.stdin.buffer.read(),filetype='pdf'); print(' '.join(p.get_text() for p in d))";
      const result=require('node:child_process').spawnSync('python',['-c',script],{input:exported,encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
      assert.match(result.stdout.replace(/\s+/g,' '),/Maple garden.*Copper lantern.*Violet orchard/i);
    }
    assert.deepEqual(after.map(p=>p.hash),before.map(p=>p.hash),'All original page pixels must survive');
    for(const [i,word] of ['Native text stays searchable.','Maple garden','Copper lantern','Violet orchard'].entries())assert.match(after[i].text,new RegExp(word,'i'));
    const again=await inspect(await save(exported,'reopened.pdf'));assert.deepEqual(again,after,'Repeated export must not duplicate words');
    const rotated=await lib.PDFDocument.create(),sheet=rotated.addPage([240,320]);
    sheet.setCropBox(12,22,180,240);sheet.setRotation(lib.degrees(90));
    const word='cafÃƒÂ© ÃŽÂ© Ã¦â€”Â¥Ã¦Å“Â¬Ã¨ÂªÅ¾ Ã°Å¸ÂªÂ´';
    addSearchText(rotated,lib,sheet,{width:240,height:180,convertToPdfPoint:(x,y)=>[12+y,22+x]},[{text:word,x:.1,y:.2,width:.8,height:.1}]);
    assert.equal((await inspect(await rotated.save()))[0].text.trim(),word);
    console.log('PASS: mixed four-page PDF, uncached full-book OCR, pixel-identical originals, native text, re-export deduplication, rotated crop and Unicode.');
  }finally{await browser?.close();server.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1});

