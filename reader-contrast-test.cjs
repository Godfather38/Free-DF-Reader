const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const http=require('node:http');
const {chromium}=require('playwright');
const {PDFDocument,StandardFonts}=require('pdf-lib');

async function contrast(page,selector,kind='text'){
  return page.locator(selector).first().evaluate((node,kind)=>{
    function rgba(value){
      const match=value.match(/^rgba?\(([^)]+)\)$/);
      if(!match)throw Error('Unsupported computed color '+value);
      const [r,g,b,a=1]=match[1].split(/[, /]+/).map(Number);
      return [r,g,b,a];
    }
    function over(top,below){
      const a=top[3]+below[3]*(1-top[3]);
      return a?[0,1,2].map(i=>(top[i]*top[3]+below[i]*below[3]*(1-top[3]))/a).concat(a):[0,0,0,0];
    }
    function paint(fg){
      let pixel=fg;
      for(let e=node;e;e=e.parentElement){
        const css=getComputedStyle(e);
        if(css.backgroundImage!=='none')throw Error('Non-solid background on '+e.tagName+' '+css.backgroundImage);
        pixel=over(pixel,rgba(css.backgroundColor));
        pixel[3]*=Number(css.opacity);
      }
      return over(pixel,[255,255,255,1]).slice(0,3);
    }
    function luminance(rgb){
      const [r,g,b]=rgb.map(v=>{const s=v/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});
      return r*.2126+g*.7152+b*.0722;
    }
    const css=getComputedStyle(node,kind==='placeholder'?'::placeholder':null);
    const color=kind==='icon'&&css.stroke!=='none'?css.stroke:css.color;
    const ink=rgba(color);
    if(kind==='placeholder')ink[3]*=Number(css.opacity);
    const fg=paint(ink),bg=paint([0,0,0,0]),a=luminance(fg),b=luminance(bg);
    return {ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),fg:fg.map(Math.round),bg:bg.map(Math.round)};
  },kind);
}
async function verifyPaint(page,selector) {
  const expected=await contrast(page,selector);
  const image=await loadImage(await page.locator(selector).first().screenshot());
  const ctx=createCanvas(image.width,image.height).getContext('2d');ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,image.width,image.height).data;
  function distance(color){
    let best=255;
    for(let i=0;i<pixels.length;i+=4){
      best=Math.min(best,Math.max(...color.map((v,n)=>Math.abs(v-pixels[i+n]))));
    }
    return best;
  }
  assert.ok(distance(expected.bg)<=3,'Screenshot backdrop differs from computed color: '+selector);
  // Antialiasing can lighten tiny letter strokes even at the center of a glyph.
  assert.ok(distance(expected.fg)<=32,'Screenshot ink differs from computed color: '+selector);
}
async function main(){
  const root=path.join(__dirname,'dist');
  const server=http.createServer((req,res)=>{
    const name=new URL(req.url,'http://localhost').pathname;
    const filename=path.resolve(root,'.'+(name==='/'?'/index.html':name));
    if(!filename.startsWith(root+path.sep)||!fs.existsSync(filename)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm'})[path.extname(filename)]||'application/octet-stream');fs.createReadStream(filename).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const failures=[];let count=0;
  try{
    const pdf=await PDFDocument.create(),font=await pdf.embedFont(StandardFonts.Helvetica);
    for(let i=0;i<3;i++)pdf.addPage([600,800]).drawText('A reading page with clear text and ordinary words.',{x:50,y:600,size:16,font});
    const buffer=Buffer.from(await pdf.save());
    for(const [device,width,height] of [['phone',390,844],['desktop',1280,900]]){
      for(const theme of ['light','dark']){
        const ctx=await browser.newContext({viewport:{width,height},isMobile:device==='phone',hasTouch:device==='phone',deviceScaleFactor:1});
        const page=await ctx.newPage();
        const label=device+' '+theme;
        const check=async(selector,kind='text')=>{
          const node=page.locator(selector).first();await node.waitFor({state:'visible',timeout:5000});
          const {ratio,fg,bg}=await contrast(page,selector,kind);
          const min=kind==='icon'?3:4.5;count++;
          if(ratio<min)failures.push(label+' '+selector+' '+kind+' '+ratio.toFixed(2)+':1 ('+fg+' on '+bg+', needs '+min+')');
        };
        await page.goto(process.env.FREE_DF_TEST_URL||'http://127.0.0.1:'+server.address().port);
        if(theme==='dark')await page.locator('#theme').click();
        await page.mouse.move(1,1);
        await check('#homeSampleTitle');await check('#welcomeOpen');await check('#theme svg','icon');
        await page.locator('#fileInput').setInputFiles({name:'Contrast fixture.pdf',mimeType:'application/pdf',buffer});
        await page.locator('.page canvas').first().waitFor();
        for(const sel of ['#pageNumber','#totalPages','#workspaceFind','#workspaceView','#more'])await check(sel);
        await verifyPaint(page,'#more');
        if(device==='phone')await page.screenshot({path:path.join(os.tmpdir(),'reader-contrast-phone-'+theme+'.png')});
        await page.locator('#workspaceFind').click();
        await check('aside [aria-selected=true] svg','icon');await check('[data-tab=library]');await check('#sidecontent input[type=search]','placeholder');
        if(device==='phone')await page.locator('#closeSide').click();
        if(device==='phone'){await check('#workspaceMark');await page.locator('#workspaceMark').click();await check('#finishMarkup');}
        await check('#dock [aria-pressed=true] svg','icon');await check('#dock [data-tool=bookmark] svg','icon');
        if(device==='phone')await page.locator('#finishMarkup').click();
        await page.locator('#more').click();await check('#menuDialog h2');await check('#actionFilter','placeholder');
        await page.locator('#actionFilter').fill('host');await page.locator('#ownerOpen').click();
        await check('#ownerDialog h2');await check('#ownerDialog p');await check('#ownerDialog [data-owner-action=start]:disabled');
        await page.keyboard.press('Escape');
        for(const tone of ['paper','sepia','night']){
          await page.locator('#readingSettings').click();
          await check('#readingDialog label');await check('#readingMode');await check('#applyReading');
          await page.selectOption('#readingMode','text');await page.selectOption('#paperTone',tone);await page.locator('#applyReading').click();
          await check('#flow .flow-page p');await check('#flow .flow-page h2');await check('#flow .flow-source');await verifyPaint(page,'#flow .flow-page p');
        }
        await ctx.close();
      }
    }
  }finally{await browser.close();server.close();}
  console.log(count+' computed composited contrast checks.');
  assert.equal(failures.length,0,failures.join('\n'));
}
main().catch(e=>{console.error(e.message);process.exitCode=1});


