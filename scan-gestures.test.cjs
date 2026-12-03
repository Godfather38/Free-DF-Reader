const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const module=fs.readFileSync(path.join(__dirname,'scan-gestures.js'),'utf8');
  const html='<style>#page{position:relative;width:600px;height:900px}span{position:absolute;top:40px;font:20px monospace}body{margin:0;height:250vh}</style><main id="page"></main><textarea></textarea>';
  const server=http.createServer((req,res)=>res.end(html));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  try{
    const ctx=await browser.newContext({hasTouch:true,permissions:['clipboard-read','clipboard-write']});
    const page=await ctx.newPage();
    const origin='http://127.0.0.1:'+server.address().port;
    async function reset(){
      await page.goto(origin);
      await page.addScriptTag({content:`const S={tool:'select'},p={el:document.querySelector('main'),scanHasText:false};
        window.jobs=0;
        const scanReading={async recognizeForSelection(){jobs++;await new Promise(r=>setTimeout(r,180));}};
        async function paintScanSelection(){if(p.el.firstChild)return;const layer=document.createElement('div');layer.className='scanSelection';
          ['first','second','third','fourth','fifth'].forEach((w,i)=>{if(i)layer.append(' ');const s=document.createElement('span');s.textContent=w;s.style.left=20+i*95+'px';layer.append(s);});p.el.append(layer);}
        `+module+';scanGestures.bind(p);'});
    }
    for(const [start,end] of [[120,312],[312,120]]){
      await reset();
      await page.mouse.move(start,50);await page.mouse.down();await page.mouse.move(end,50,{steps:4});await page.mouse.up();
      await page.waitForFunction(()=>getSelection().rangeCount && getSelection().getRangeAt(0).cloneContents().textContent==='second third fourth');
      assert.equal(await page.evaluate(()=>jobs),1);
    }
    const cdp=await ctx.newCDPSession(page);
    const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
    await reset();await touch('touchStart',135,50);await page.waitForTimeout(480);await touch('touchEnd');
    await page.waitForFunction(()=>getSelection().toString()==='second');
    await page.keyboard.press('Control+c');await page.locator('textarea').focus();await page.keyboard.press('Control+v');
    assert.equal(await page.locator('textarea').inputValue(),'second');
    await reset();await touch('touchStart',150,350);await touch('touchMove',150,260);await touch('touchMove',150,130);await touch('touchEnd');await page.waitForTimeout(600);
    assert.equal(await page.evaluate(()=>jobs),0);assert.ok(await page.evaluate(()=>scrollY)>0);
    console.log('Forward/reverse three-word drag, long press, clipboard paste, and native scrolling passed.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
