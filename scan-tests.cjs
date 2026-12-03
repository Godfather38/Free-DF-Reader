'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require('playwright'),{PDFDocument,StandardFonts}=require('pdf-lib');
const base=path.join(__dirname,'dist');
async function main(){
  const requests=[];let failDownload=false,releaseFailure;const outage=new Promise(resolve=>{releaseFailure=resolve});
  const server=http.createServer((req,res)=>{
    requests.push(req.url);
    if(req.url==='/ocr-host.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({endpoint:origin}));return}
    if(req.url==='/session'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,token:'syntheticfallbacktesttoken0123456789',expires:253402300799}));return}
    if(req.url==='/ocr'){outage.then(()=>res.writeHead(503,{'Content-Type':'application/json'}).end(JSON.stringify({error:'ocr stopped'})));return}
    if(req.url==='/health'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true}));return}
    if(failDownload&&req.url.endsWith('.bin')){res.writeHead(503).end();return}
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.join(base,pathname==='/'?'index.html':pathname);
    if(!fs.existsSync(file)){res.writeHead(404).end();return}
    res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json'})[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const parent=path.join(__dirname,'node_modules','.cache','scan-test-profiles');fs.mkdirSync(parent,{recursive:true});
  const profile=fs.mkdtempSync(path.join(parent,'scan-e2e-'));
  const errors=[],external=[];
  let ctx,page;
  async function boot(offline){
    ctx=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
    if(offline)await ctx.setOffline(true);
    page=ctx.pages()[0]||await ctx.newPage();
    page.setDefaultTimeout(60000);
    ctx.on('request',r=>{if(r.url().startsWith('http')&&!r.url().startsWith(origin))external.push(r.url())});
    page.on('pageerror',e=>{errors.push(e.message);console.error('Page error',e.message)});
    await page.goto(origin);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Ready'));
  }
  const open=async(name,bytes)=>{
    await page.locator('#fileInput').setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from(bytes)});
    await page.waitForFunction(name=>document.querySelector('#docTitle').textContent===name && /^(Select text|Comfort text|Original PDF)/.test(document.querySelector('#status').textContent),name);
  };
  try{
    await boot(false);
    const pdf=await PDFDocument.create();
    for(const word of ['Lantern harbor','Copper meadow','Silver lighthouse','Violet orchard']){
      const raster=await page.evaluate(word=>{const c=document.createElement('canvas');c.width=960;c.height=1240;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.fillStyle='black';g.font='bold 48px Arial';g.fillText(word,72,155);g.font='32px Arial';g.fillText('A reader brings this page to life.',72,245);return c.toDataURL('image/png')},word);
      const img=await pdf.embedPng(raster),pageImage=pdf.addPage([480,620]);pageImage.drawImage(img,{x:0,y:0,width:480,height:620});if(word.startsWith('Violet'))pageImage.drawText('4',{x:240,y:15,size:10});
    }
    const bytes=await pdf.save();await open('scan-fixture.pdf',bytes);
    const start=page.locator('.scan-reading-bar').getByRole('button',{name:'Read scanned text'});
    await start.waitFor();
    assert(!requests.some(x=>x.endsWith('.bin')),'Optional pack must not download merely by opening a PDF');
    failDownload=true;await start.click();
    await page.locator('.scan-reading-bar').getByRole('button',{name:'Retry reading'}).waitFor();
    assert(!(await page.locator('#scanReadingDialog').isVisible()),'An offline failure should offer inline retry');
    requests.length=0;failDownload=false;
    await page.locator('.scan-reading-bar').getByRole('button',{name:'Retry reading'}).click();
    assert(!(await page.locator('#scanReadingDialog').isVisible()),'The primary scan action must not open an engine chooser');
    await page.waitForFunction(()=>!document.querySelector('#flow').hidden&&document.querySelector('.flow-page[data-page="1"]').textContent.includes('Lantern'));
    await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin});
    await page.locator('.scan-reading-bar').getByRole('button',{name:'Copy page text'}).click();
    assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Lantern harbor/i);
    assert.equal(requests.filter(x=>x.endsWith('.bin')).length,1);
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    await page.evaluate(origin=>localStorage.setItem('df-scan-method',JSON.stringify({method:'phone',origin})),origin);
    await page.reload();const outagePdf=await PDFDocument.create();const pages=await outagePdf.copyPages(pdf,[0,1,2,3]);for(const p of pages)outagePdf.addPage(p);
    await open('phone-outage.pdf',await outagePdf.save());
    await page.locator('.scan-reading-bar').getByRole('button',{name:/Send scanned pages to phone/}).click();
    await page.fill('#ocrName','Synthetic reader');await page.fill('#ocrPassword','fixture');await page.click('#ocrEnable');
    await page.waitForFunction(()=>!document.querySelector('#ocrDialog').open);
    await page.click('[data-tab=search]');await page.fill('#sidecontent input[type=search]','Violet');await page.locator('#sidecontent input[type=search]').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#searchResults .empty')?.textContent.includes('pages searchable'));
    releaseFailure();
    await page.waitForFunction(()=>document.querySelector('#searchResults .result')?.textContent.includes('Violet'));
    assert.equal(requests.filter(x=>x==='/ocr').length,1,'The authorized phone gets one request before local fallback completes the same find');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('df-scan-method')).method),'phone','A temporary outage preserves phone preference');
    const privatePdf=await PDFDocument.create();const [privatePage]=await privatePdf.copyPages(pdf,[1]);privatePdf.addPage(privatePage);
    await open('new-private.pdf',await privatePdf.save());
    await page.click('[data-tab=search]');await page.fill('#sidecontent input[type=search]','Copper');await page.locator('#sidecontent input[type=search]').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#searchResults .result')?.textContent.includes('Copper'));
    assert.equal(requests.filter(x=>x==='/ocr').length,1,'Find in a new PDF must stay local despite a saved phone login and preference');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('df-scan-method')).method),'phone');
    await ctx.close();await new Promise(resolve=>server.close(resolve));
    await boot(true);
    await open('scan-fixture.pdf',bytes);
    await page.locator('.flow-page[data-page="4"] .scan-action').click();
    await page.waitForFunction(()=>document.querySelector('.scan-reading-bar span')?.textContent.includes('Page 4 · Text ready'),null,{timeout:75000});

    await page.waitForFunction(()=>document.querySelector('.flow-page[data-page="4"]')?.textContent.includes('Violet'));
    assert.equal(requests.filter(x=>x.endsWith('.bin')).length,1);
    assert(await page.locator('.scan-reading-bar').getByRole('button',{name:'Read scanned text',includeHidden:true}).isHidden());
    await page.waitForFunction(()=>[...document.querySelector('.scan-reading-bar').querySelectorAll('button')].find(b=>b.textContent==='Pause').hidden);
    await page.click('[data-tab=search]');await page.fill('#sidecontent input[type=search]','Silver');await page.locator('#sidecontent input[type=search]').press('Enter');
    
    await page.waitForFunction(()=>document.querySelector('#searchResults .result')?.textContent.includes('Silver'));
    const book=await PDFDocument.create(),font=await book.embedFont(StandardFonts.Helvetica),p=book.addPage([620,790]);
    p.drawText('Chapter on reading across a printed page',{font,size:22,x:95,y:745});
    for(let i=0;i<5;i++){p.drawText('Left passage number '+i+' ends.',{font,size:12,x:53,y:690-i*24});p.drawText('Right passage number '+i+' ends.',{font,size:12,x:345,y:690-i*24})}
    await open('columns.pdf',await book.save());
    await page.click('#readingSettings');await page.selectOption('#readingMode','text');await page.click('#readingDialog .primary');
    await page.waitForFunction(()=>document.querySelector('.flow-page[data-page="1"]')?.textContent.includes('Right passage number 4'));
    const flow=await page.locator('.flow-page[data-page="1"]').innerText();
    assert(flow.indexOf('Left passage number 4')>=0&&flow.indexOf('Right passage number 0')>flow.indexOf('Left passage number 4'),'Left column must finish before right column: '+flow);
    const {pathToFileURL}=require('node:url');
    await page.goto(pathToFileURL(path.join(__dirname,'portable','index.html')).href);
    await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Ready'));
    await open('portable-scan.pdf',bytes);
    await page.locator('.scan-reading-bar').getByRole('button',{name:'Read scanned text'}).click();
    await page.locator('.scan-reading-bar').getByRole('button',{name:'Open saved English pack'}).waitFor();
    const packFile=fs.readdirSync(path.join(base,'scan')).find(f=>f.endsWith('.bin'));
    await page.locator('#scanPackFile').setInputFiles({name:packFile,mimeType:'application/octet-stream',buffer:Buffer.from('damaged')});
    await page.waitForFunction(()=>document.querySelector('#scanPackStatus').textContent.includes('Choose the English pack'));
    await page.locator('#scanPackFile').setInputFiles(path.join(base,'scan',packFile));
    await page.waitForFunction(()=>!document.querySelector('#flow').hidden && document.querySelector('.flow-page[data-page="1"]')?.textContent.includes('Lantern'));
    const longBook=await PDFDocument.create();
    const repeated=await longBook.copyPages(pdf,Array.from({length:12},(_,i)=>i%4));for(const p of repeated)longBook.addPage(p);
    await open('cancel-recognition.pdf',await longBook.save());
    await page.click('[data-tab=search]');await page.fill('#sidecontent input[type=search]','Porcupine');await page.locator('#sidecontent input[type=search]').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#searchResults .empty')?.textContent.includes('pages searchable'));
    assert(!(await page.locator('#searchResults').innerText()).includes('No matches.'));
    await page.locator('#searchResults').getByRole('button',{name:'Stop book recognition'}).click();
    await page.waitForTimeout(1400);
    await page.locator('#sidecontent input[type=search]').press('Enter');
    await page.waitForFunction(()=>/of 12 pages searchable/.test(document.querySelector('#searchResults .empty')?.textContent||''));
    assert(await page.locator('#searchResults').getByRole('button',{name:'Resume book recognition'}).isVisible());
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    console.log('PASS: real Tesseract English recognition; one pack download; immediate search/Comfort/copy; offline browser restart and recognition of unseen page; two-column ordering; portable file import and OCR while disconnected; automatic, cancellable whole-book Find and same-search local fallback after a phone outage.');
  }catch(e){
    if(page&&!page.isClosed())console.error('Reader state:',await page.evaluate(()=>[location.href,document.body.innerText.slice(-900),document.querySelector('.scan-reading-bar')?.textContent,document.querySelector('#scanPackStatus')?.textContent,document.querySelector('#status')?.textContent]).catch(()=>[]),'errors:',errors,'paths:',requests.slice(-8));
    throw e;
  }finally{
    await ctx?.close();server.close();
    const actual=fs.realpathSync(profile);
    if(path.dirname(actual)!==fs.realpathSync(parent)||!path.basename(actual).startsWith('scan-e2e-')||fs.lstatSync(profile).isSymbolicLink())throw Error('Unexpected test profile');
    fs.rmSync(actual,{recursive:true,maxRetries:3,retryDelay:200});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});

