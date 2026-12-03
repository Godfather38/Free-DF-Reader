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
 let debugPage;
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await ctx.newPage(), failures=[];
  debugPage=page;
  page.on('pageerror',error=>failures.push(error.message));
  page.setDefaultTimeout(90000);
  await page.goto(base+'?sample=garden');
  async function view(mode){
    await page.locator('#readingSettings').click();await page.selectOption('#readingMode',mode);
    await page.locator('#readingDialog .primary').click();
  }
  await page.locator('#pages .page canvas').first().waitFor();
  await page.screenshot({path:path.join(os.tmpdir(),'freedf-scan-before.png')});
  await view('text');
  await page.waitForFunction(()=>/greenhouse/i.test(document.querySelector('.flow-page[data-page="1"]')?.innerText||''),null,{timeout:90000});
  await view('pdf');
  const word=page.locator('.scanSelection span').filter({hasText:/^greenhouse[.,]?$/i}).first();
  await word.scrollIntoViewIfNeeded();
  async function dragCharacters(from,to){
    // Measure the actual first/last caret in the transformed OCR span.
    const points=await word.evaluate((span,[from,to])=>{
      const text=span.firstChild;
      const point=i=>{const r=document.createRange();r.setStart(text,i);r.collapse(true);const b=r.getBoundingClientRect();
        const x=b.left+(i===text.length?-0.35:0.35),y=b.top+b.height/2;
        if(document.elementFromPoint(x,y)!==span)throw Error('Cached OCR word is not under pointer at '+i);
        return {x,y};};
      return [point(from),point(to)];
    },[from,to]);
    await page.mouse.move(points[0].x,points[0].y);await page.mouse.down();
    await page.mouse.move(points[1].x,points[1].y,{steps:12});await page.mouse.up();
    return page.evaluate(()=>{const s=getSelection();return s.rangeCount?s.getRangeAt(0).cloneContents().textContent:'';});
  }
  const fullWord=await word.textContent();
  assert.equal(await dragCharacters(2,6),fullWord.slice(2,6));
  assert.equal(await dragCharacters(fullWord.length,0),fullWord);
  assert.equal(await dragCharacters(0,fullWord.length),fullWord);
  await page.keyboard.press('Control+c');
  await page.evaluate(()=>{const input=document.createElement('textarea');input.id='pasteTest';document.body.append(input);input.focus()});
  await page.keyboard.press('Control+v');
  assert.match(await page.locator('#pasteTest').inputValue(),/^greenhouse[.,]?$/i);
  await page.locator('#pasteTest').evaluate(node=>node.remove());
  // Use the sample's actual printed positions, then drag there in a clean browser.
  const samplePoints=await word.evaluate(last=>{
    const words=[...last.parentElement.querySelectorAll('span')],i=words.indexOf(last);
    const pageRect=last.closest('.page').getBoundingClientRect();
    return words.slice(i,i+3).map(span=>{
      const r=span.getBoundingClientRect();
      return {x:(r.x+r.width/2-pageRect.x)/pageRect.width,y:(r.y+r.height/2-pageRect.y)/pageRect.height,text:span.textContent};
    });
  });
  const clean=await browser.newContext({viewport:{width:1100,height:900},permissions:['clipboard-read','clipboard-write']});
  const fresh=await clean.newPage();
  await fresh.goto(base+'?sample=garden');
  await fresh.locator('#pages .page canvas').first().waitFor();
  const firstPage=fresh.locator('#pages .page').first();
  await firstPage.scrollIntoViewIfNeeded();
  await firstPage.evaluate((page,y)=>{
    const reader=document.querySelector('#reader'),rect=page.getBoundingClientRect(),view=reader.getBoundingClientRect();
    reader.scrollTop+=rect.y+rect.height*y-view.y-view.height/2;
  },samplePoints[0].y);
  await fresh.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const r=await firstPage.boundingBox();
  const points=samplePoints.map(p=>({x:r.x+r.width*p.x,y:r.y+r.height*p.y}));
  for(const point of [points[0],points[2]])assert.ok(await firstPage.evaluate((page,p)=>page.contains(document.elementFromPoint(p.x,p.y)),point),'Sample word must be visible before dragging.');
  await fresh.mouse.move(points[0].x,points[0].y);await fresh.mouse.down();
  await fresh.mouse.move(points[2].x,points[2].y,{steps:14});await fresh.mouse.up();
  const copy=fresh.getByRole('group',{name:'Selected text'}).getByRole('button',{name:'Copy',exact:true});
  await copy.click({timeout:90000});
  assert.equal(await fresh.evaluate(()=>navigator.clipboard.readText()),samplePoints.map(p=>p.text).join(' '));
  console.log('Fresh scan: first drag copied exactly '+samplePoints.map(p=>p.text).join(' '));
  await clean.close();

  const selectWord=()=>word.evaluate(node=>{
    const selection=getSelection(),range=document.createRange();range.selectNodeContents(node);
    selection.removeAllRanges();selection.addRange(range);
  });
  const tools=page.getByRole('group',{name:'Selected text'});
  await selectWord();
  await tools.getByRole('button',{name:'Highlight',exact:true}).tap();
  await page.locator('.page .editable-mark').first().waitFor({state:'attached'});
  await selectWord();
  await tools.getByRole('button',{name:'Add note'}).tap();
  await page.locator('#noteText').fill('Meet here after lunch');
  await page.getByRole('button',{name:'Save note'}).tap();
  await page.locator('.page .pin').first().waitFor({state:'attached'});

  await view('text');
  assert(!(await page.locator('#scanReadingDialog').isVisible()),'One tap must start reading without an OCR chooser');
  await page.waitForFunction(()=>!document.querySelector('#flow').hidden&&/greenhouse/i.test(document.querySelector('.flow-page[data-page="1"]')?.innerText||''),null,{timeout:90000});
  await page.screenshot({path:path.join(os.tmpdir(),'freedf-scan-readable.png')});
  if(await page.locator('#pages .page').count()>1){
    await page.locator('#pageNumber').fill('2');await page.locator('#pageNumber').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#pageNumber').value==='2');
    await page.locator('#pageNumber').fill('1');await page.locator('#pageNumber').press('Enter');
  }
  await page.locator('#workspaceFind').tap();
  const query=page.locator('#sidecontent input[type=search]');await query.fill('greenhouse');await query.press('Enter');
  await page.locator('#searchResults button').first().waitFor();
  assert.deepEqual(failures,[]);
  console.log('Sample link opened a scan; a fresh reader downloaded English, recognized greenhouse, displayed readable text, and found the word through mobile search.');
 }catch(error){if(debugPage)console.error(await debugPage.evaluate(()=>({mode:document.querySelector('#readingMode').value,flow:document.querySelector('#flow').innerText.slice(0,500),status:document.querySelector('#status').innerText})));throw error;}finally{await browser.close();server?.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});

