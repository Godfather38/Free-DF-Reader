const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const lib=require('pdf-lib');
const api=require('./annotation-interop.js');

module.exports=async function browserRoundTrip(bytes){
  // Serve the normal built entry point, including its exact PDF.js and pdf-lib dependencies.
  const root=path.join(__dirname,'dist');
  const server=http.createServer((req,res)=>{
    const name=new URL(req.url,'http://localhost').pathname;
    const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',({'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html','.json':'application/json','.wasm':'application/wasm'})[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.locator('#fileInput').setInputFiles({name:'external-review.pdf',mimeType:'application/pdf',buffer:Buffer.from(bytes)});
    await page.locator('#pages .pin').first().waitFor({timeout:20000});
    await page.locator('[data-tab="annotations"]').click();
    const highlight=page.locator('#sidecontent .sidecard').filter({has:page.getByRole('button',{name:'Edit comment',exact:true})});
    assert.equal(await highlight.count(),1);
    if(process.env.PDFIUM_PYTHON){
      assert.match(await highlight.innerText(),/Reviewer: café — valid/);
      assert.match(await page.locator('#sidecontent').innerText(),/Independent note edit/);
    }
    // Only the editable SVG overlay should paint the highlight. The unmarked second line underneath must still be white.
    const underlay=await page.locator('#pages .editable-mark polygon').nth(1).evaluate(poly=>{
      const points=Array.from(poly.points);
      const x=points.reduce((n,p)=>n+p.x,0)/points.length,y=points.reduce((n,p)=>n+p.y,0)/points.length;
      const canvas=poly.closest('.page').querySelector('canvas'),box=canvas.getBoundingClientRect();
      return [...canvas.getContext('2d').getImageData(Math.floor(x*canvas.width/box.width),Math.floor(y*canvas.height/box.height),1,1).data];
    });
    assert.ok(underlay.slice(0,3).every(n=>n>245),'Native paint remained under the editable highlight: '+underlay);
    await highlight.getByRole('button',{name:'Edit comment',exact:true}).click();
    await page.locator('#noteText').fill('Approved in the reader');
    await page.locator('#noteDialog [value="save"]').click();
    await page.locator('#more').click();
    const event=page.waitForEvent('download');
    await page.locator('#exportEditablePdf').click();
    const download=await event,stream=await download.createReadStream(),chunks=[];
    for await(const c of stream)chunks.push(c);
    const exported=Buffer.concat(chunks);
    const marks=api.inspect(await lib.PDFDocument.load(exported),lib).map(e=>e.mark);
    assert.equal(marks.length,3);assert.equal(marks.find(m=>m.type==='highlight').comment,'Approved in the reader');
    assert.equal(marks.filter(m=>m.type==='note').length,2);
    assert.deepEqual(errors,[]);
    console.log('Built reader loaded external review, painted one highlight, saved an edited PDF comment, and preserved the notes.');
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
};
