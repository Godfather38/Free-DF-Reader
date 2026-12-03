const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const {PDFDocument}=require('pdf-lib');
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port)));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function main(){
  const requests=[],errors=[];
  const {webcrypto,createHash}=require('node:crypto');let deviceId;
  let publicKey,hosting=false,controlCount=0;const nonces=new Set();
  let configRequests=0,allowConfig=true,configOverride='',denyNextPage=false,nextPhoneStatus=0;
  const live=Boolean(process.env.OCR_TEST_HOST);
  const user=live?process.env.OCR_TEST_USER:'Renée';
  const password=live?process.env.OCR_TEST_PASSWORD:'fixture-'+require('node:crypto').randomUUID()+'-é';
  assert(user&&password,'Supply a named test reader account for a live test');
  const expected='Basic '+Buffer.from(user+':'+password,'utf8').toString('base64');
  const sessions=new Set();let passwordExchanges=0,bearerChecks=0,closedSessions=0;
  const app=http.createServer((req,res)=>{
    // Exercise phone-only recovery on a browser without a downloadable local pack.
    if(req.url.endsWith('.bin')){res.writeHead(503).end();return}

    if(req.url==='/health'){assert.equal(req.headers.authorization,undefined);res.end(JSON.stringify({ok:true}));return}
    if(req.url==='/ocr-host.json'){configRequests++;res.setHeader('Content-Type','application/json');res.writeHead(allowConfig?200:503);res.end(JSON.stringify({endpoint:configOverride||process.env.OCR_TEST_HOST||endpoint}));return}
    const file=path.join(__dirname,'dist',req.url==='/'?'index.html':decodeURIComponent(req.url));
    if(!fs.existsSync(file)){res.writeHead(404).end();return}
    const types={'.html':'text/html','.mjs':'text/javascript','.wasm':'application/wasm'};
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  const origin=await listen(app);
  const host=http.createServer(async(req,res)=>{
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization, X-Reader-Id, X-Priority');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, DELETE, OPTIONS');
    if(req.method==='OPTIONS'){res.writeHead(204).end();return}
    const route=req.url;
    if(route==='/health'){assert.equal(req.headers.authorization,undefined);res.end(JSON.stringify({ok:true}));return}
    if(route==='/control'){
      const chunks=[];for await(const c of req)chunks.push(c);
      const body=JSON.parse(Buffer.concat(chunks));
      assert.deepEqual(Object.keys(body).sort(),body.action==='login'?['action','deviceId','expires','nonce','origin','signature']:['action','deviceId','expires','nonce','signature']);
      if(body.deviceId!==deviceId){res.writeHead(401).end('{}');return}assert(['start','stop','status','login'].includes(body.action));
      assert.equal(req.headers.authorization,undefined);assert(body.expires>Date.now()/1000&&body.expires<=Date.now()/1000+61);
      assert.match(body.nonce,/^[A-Za-z0-9_-]{32}$/);assert(!nonces.has(body.nonce));
      const canonical=['freedf-control-v1',body.deviceId,body.action,body.expires,body.nonce,...(body.action==='login'?[body.origin]:[])].join('\n');
      const valid=await webcrypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,Buffer.from(body.signature,'base64url'),Buffer.from(canonical));
      if(!valid){res.writeHead(401).end('{}');return}
      nonces.add(body.nonce);
      if(body.action==='login'){
        if(body.origin!==endpoint){res.writeHead(401).end('{}');return}
        const token=require('node:crypto').randomBytes(32).toString('base64url');sessions.add(token);
        res.end(JSON.stringify({ok:true,role:'owner',deviceId,token,expires:253402300799}));return;
      }
      controlCount++;
      if(body.action!=='status')hosting=body.action==='start';
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,hosting,standby:true}));return;
    }
    const credential=req.headers.authorization;
    const issued=credential?.startsWith('Bearer ')?credential.substring(7):null;
    const expires=Math.floor(Date.now()/1000)+3600;
    if(route==='/session' && req.method==='GET' && credential===expected){
      const token=require('node:crypto').randomBytes(32).toString('base64url');sessions.add(token);passwordExchanges++;
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,token,expires}));return;
    }
    if(!sessions.has(issued)){res.writeHead(401).end('{}');return}
    if(route==='/session'){
      if(req.method==='DELETE'){sessions.delete(issued);closedSessions++}else{bearerChecks++}
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,expires}));return;
    }
    if(nextPhoneStatus){const status=nextPhoneStatus;nextPhoneStatus=0;res.writeHead(status,{'Content-Type':'application/json','Retry-After':'1'}).end(JSON.stringify({error:status===429?'busy':'ocr stopped'}));return}
    if(denyNextPage){denyNextPage=false;sessions.delete(issued);res.writeHead(401).end('{}');return}
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    const png=Buffer.concat(chunks);
    requests.push({mime:req.headers['content-type'],size:png.length,authenticated:sessions.has(issued),priority:req.headers['x-priority'],path:route,reader:req.headers['x-reader-id']});
    res.setHeader('Content-Type','application/json');
    let width,height;
    if(req.headers['content-type']==='image/jpeg'){
      assert.equal(png.readUInt16BE(0),0xffd8);
      const frame=png.indexOf(Buffer.from([0xff,0xc0]));
      assert(frame>=0,'Expected JPEG frame');
      width=png.readUInt16BE(frame+7);height=png.readUInt16BE(frame+5);
    }else{width=png.readUInt32BE(16);height=png.readUInt32BE(20)}
    res.end(JSON.stringify({width,height,words:[{text:'Lantern',block:0,line:0,x:30,y:45,width:110,height:28},{text:'Second',block:1,line:0,x:200,y:46,width:110,height:28}]}));
  });
  const endpoint=await listen(host);
  let browser,page;
  const cacheDir=path.resolve(__dirname,'node_modules','.cache','browser-test-profiles');
  fs.mkdirSync(cacheDir,{recursive:true});
  const profile=fs.mkdtempSync(path.join(cacheDir,'ocr-e2e-'));
  const target=live?process.env.OCR_TEST_HOST:endpoint,sent=[];
  async function openBrowser(){
    browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
    page=browser.pages()[0]||await browser.newPage();
    page.setDefaultTimeout(live?65000:10000);
    page.on('request',r=>{if(r.method()==='POST' && r.url()===target+'/ocr')sent.push(r.headers()['x-priority'])});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);
  }
  async function verifyOwnerScan(){
    const bitmap=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=480;c.height=640;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,480,640);g.fillStyle='black';g.font='36px Arial';g.fillText('Lantern',35,100);return c.toDataURL('image/png')});
    const pdf=await PDFDocument.create(),image=await pdf.embedPng(bitmap);
    pdf.addPage([480,640]).drawImage(image,{x:0,y:0,width:480,height:640});
    const before=passwordExchanges;
    await page.locator('#fileInput').setInputFiles({name:'owner-scan.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
    await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');await page.click('#ocrEnable');
    await page.waitForFunction(()=>!document.querySelector('#ocrDialog').open);
    await page.click('#readingSettings');await page.selectOption('#readingMode','text');await page.locator('#readingDialog .primary').click();
    await page.waitForFunction(()=>!document.querySelector('#flow').hidden && document.querySelector('.flow-page')?.textContent.includes('Lantern'));
    assert(!await page.locator('#ocrDialog').isVisible(),'Owner must read scans without a separate reader login');
    assert.equal(passwordExchanges,before);
    assert.equal(await page.locator('#ocrAccount').textContent(),'Signed in as Owner');
    await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');await page.click('#ocrStop');
  }
  try{
    await openBrowser();
    if(!live){
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ownerOpen');
      const download=page.waitForEvent('download');
      await page.click('#ownerGenerate');
      const keyFile=await (await download).path();
      const recoveryKey=JSON.parse(fs.readFileSync(keyFile,'utf8'));
      const publicJwk=JSON.parse(await page.locator('#ownerPublic').inputValue());
      assert.deepEqual(Object.keys(publicJwk).sort(),['crv','kty','x','y']);
      deviceId=createHash('sha256').update(JSON.stringify({crv:publicJwk.crv,kty:publicJwk.kty,x:publicJwk.x,y:publicJwk.y})).digest('hex').slice(0,32);
      assert.equal(JSON.parse(fs.readFileSync(keyFile,'utf8')).deviceId,deviceId);
      publicKey=await webcrypto.subtle.importKey('jwk',publicJwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      await page.waitForFunction(target=>document.querySelector('#ownerUrl').value===target,target);
      await page.click('[data-owner-action=start]');
      await page.waitForFunction(()=>document.querySelector('#ownerStatus').textContent.includes('is running'));
      await page.click('[data-owner-action=status]');
      await page.waitForFunction(()=>!document.querySelector('[data-owner-action=status]').disabled);
      await page.click('[data-owner-action=stop]');
      await page.waitForFunction(()=>document.querySelector('#ownerStatus').textContent.includes('is stopped'));
      assert.equal(controlCount,3);
      const beforeRestart=await page.evaluate(async()=>{
        const storage=await new Promise(resolve=>{const req=indexedDB.open('free-df-reader');req.onsuccess=()=>resolve(req.result)});
        const req=storage.transaction('states').objectStore('states').get('ocr-owner-signing-key-v1');
        const present=await new Promise(resolve=>req.onsuccess=()=>resolve(Boolean(req.result)));storage.close();return present;
      });
      assert(beforeRestart,'Owner key must be durably stored before leaving the page');
      await browser.close();await openBrowser();
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ownerOpen');
      await page.waitForFunction(()=>!document.querySelector('[data-owner-action=status]').disabled);
      const keyInfo=await page.evaluate(async()=>{
        const storage=await new Promise(resolve=>{const req=indexedDB.open('free-df-reader');req.onsuccess=()=>resolve(req.result)});
        const row=await new Promise(resolve=>{const req=storage.transaction('states').objectStore('states').get('ocr-owner-signing-key-v1');req.onsuccess=()=>resolve(req.result)});
        storage.close();return {extractable:row.key.extractable,type:row.key.type,privateScalar:row.publicJwk.d};
      });
      assert.deepEqual(keyInfo,{extractable:false,type:'private',privateScalar:undefined});
      await page.click('#ownerDialog button:text-is("Close")');await verifyOwnerScan();
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ownerOpen');
      sent.length=0;requests.length=0;bearerChecks=0;await page.evaluate(()=>localStorage.removeItem('df-scan-method'));
      await page.click('#ownerForget');
      await page.waitForFunction(()=>document.querySelector('[data-owner-action=start]').disabled);
      const boundJwk={...recoveryKey};boundJwk.deviceUrl=target;
      await page.locator('#ownerConnection summary').click();await page.fill('#ownerUrl','');
      await page.locator('#ownerFile').setInputFiles({name:'owner.jwk',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(boundJwk))});
      await page.waitForFunction(()=>document.querySelector('#ownerStatus').textContent.includes('loaded'));
      await page.click('[data-owner-action=status]');
      await page.waitForFunction(()=>document.querySelector('#ownerStatus').textContent.includes('is stopped'));
      assert.equal(controlCount,4);
      assert.equal(await page.locator('#ownerUrl').inputValue(),target);
      await page.click('#ownerForget');
      await page.click('#ownerGenerate');await page.click('[data-owner-action=start]');
      await page.waitForFunction(()=>document.querySelector('#ownerStatus').textContent.includes('rejected'));
      assert(!hosting);assert.equal(controlCount,4);await page.click('#ownerForget');closedSessions=0;
      await page.click('#ownerDialog button:text-is("Close")');
      configRequests=0;
    }
    const bitmap=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=480;c.height=640;const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,480,640);g.fillStyle='black';g.font='20px sans-serif';g.fillText('Lantern',10,40);return c.toDataURL('image/png')});
    const pdf=await PDFDocument.create(),image=await pdf.embedPng(bitmap);
    for(let n=1;n<=6;n++){const p=pdf.addPage([480,640]);if(n===3)p.drawText('Searchable original page',{x:40,y:500});else p.drawImage(image,{x:0,y:0,width:480,height:640})}
    const file={name:'ocr-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())};
    const open=async()=>{await page.locator('#fileInput').setInputFiles(file);await page.waitForFunction(()=>document.querySelector('#totalPages').textContent.includes('6'));await page.waitForTimeout(450)};
    let firstSignIn=true,typed=0;
    const enable=async()=>{
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
      assert.equal(await page.locator('#ocrPassword').getAttribute('type'),'password');
      await page.waitForFunction(target=>document.querySelector('#ocrDestination').textContent===target,target);
      const before=sent.length;await page.waitForTimeout(300);assert.equal(sent.length,before,'Displaying a destination must not upload a page');
      if(await page.locator('#ocrName').isVisible()){
        if(firstSignIn&&!live){
          await page.fill('#ocrName',user);await page.fill('#ocrPassword','incorrect-'+Date.now());await page.click('#ocrEnable');
          await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('rejected'));
          assert.equal(sent.length,before,'Invalid credentials must not upload a page');
          assert.equal(await page.locator('#ocrPassword').inputValue(),'');
        }
        firstSignIn=false;
        typed++;await page.fill('#ocrName',user);await page.fill('#ocrPassword',password);
      }
      await page.click('#ocrEnable');
      await page.waitForFunction(()=>!document.querySelector('#ocrDialog').open);
    };
    const find=async()=>{await page.click('[data-tab=search]');await page.fill('#sidecontent input[type=search]','Lantern');await page.locator('#sidecontent input[type=search]').press('Enter');await page.waitForFunction(()=>document.querySelector('#searchResults .empty')?.textContent.includes('matches'))};
    await open();
    assert.equal(sent.length,0);assert.equal(passwordExchanges,0);assert.equal(bearerChecks,0);
    allowConfig=false;await page.goto(origin);await page.evaluate(()=>localStorage.removeItem('free-df-reader.ocr-host.v1'));await open();await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
    await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('offline'));
    assert(await page.locator('#ocrEnable').isDisabled());assert.equal(sent.length,0);
    allowConfig=true;await page.locator('#ocrDialog button').first().click();await page.reload();await open();
    await enable();
    await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('Page 2 ready'));
    assert.deepEqual(sent,['visible','prefetch']);
    assert(requests.every(r=>r.authenticated&&r.path==='/ocr'&&r.reader));
    await find();
    assert.match(await page.locator('#searchResults .empty').filter({hasText:'matches'}).first().textContent(),/2 matches.*3 of 6 pages searchable/);
    const stopBook=page.locator('#searchResults').getByRole('button',{name:'Stop book recognition'});
    if(await stopBook.isVisible())await stopBook.click();
    await page.locator('#searchResults .result').first().click();
    await page.locator('.ocr-match').first().waitFor();
    if(live){const box=await page.locator('.ocr-match').first().evaluate(node=>({x:parseFloat(node.style.left),y:parseFloat(node.style.top),w:parseFloat(node.style.width)}));assert(box.x<6 && box.y<10 && box.w>4,'Recognized box should cover the fixture heading')}
    await page.click('#readingSettings');
    await page.selectOption('#readingMode','text');
    await page.locator('#readingDialog .primary').click();
    await page.waitForFunction(()=>document.querySelector('.flow-page[data-page="1"]')?.textContent.includes('Lantern'));
    await browser.close();
    await openBrowser();
    await open();
    await page.click('#readingSettings');await page.selectOption('#readingMode','text');await page.locator('#readingDialog .primary').click();
    await page.waitForFunction(()=>document.querySelector('.flow-page[data-page="1"]')?.textContent.includes('Lantern'));
    assert.equal(sent.length,2,'No network needed for saved OCR after reopening');
    await page.fill('#pageNumber','5');await page.locator('#pageNumber').press('Enter');
    assert.equal(sent.length,2,'A saved preference cannot send pages from a newly opened PDF');
    await enable();
    assert.equal(typed,1,'A new browser process must reuse the saved session in the same profile');
    await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('Page 6 ready'));
    assert.deepEqual(sent,['visible','prefetch','visible','prefetch']);
    if(!live){assert.equal(passwordExchanges,1);assert.equal(bearerChecks,1)}
    if(!live){
      const blocks=await page.locator('.flow-page[data-page="1"] p').allTextContents();
      assert(blocks.includes('Lantern')&&blocks.includes('Second'),'Model block boundaries must survive reflow');
      const noise=await page.evaluate(()=>{
        const canvas=document.createElement('canvas');canvas.width=canvas.height=1800;
        const g=canvas.getContext('2d'),frame=g.createImageData(1800,1800);
        let seed=1234567;
        for(let i=0;i<frame.data.length;i+=4){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          frame.data[i]=seed&255;frame.data[i+1]=(seed>>>10)&255;frame.data[i+2]=seed>>>24;frame.data[i+3]=255;
        }
        g.putImageData(frame,0,0);return canvas.toDataURL('image/png');
      });
      const noisy=await PDFDocument.create(),raster=await noisy.embedPng(noise);
      noisy.addPage([720,720]).drawImage(raster,{x:0,y:0,width:720,height:720});
      await page.locator('#fileInput').setInputFiles({name:'noisy-scan.pdf',mimeType:'application/pdf',buffer:Buffer.from(await noisy.save())});
      await page.waitForFunction(()=>document.querySelector('#docTitle').textContent==='noisy-scan.pdf');
      nextPhoneStatus=503;await enable();
      await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('Phone reading is off'));
      assert(await page.locator('#ocrStop').isHidden());
      nextPhoneStatus=429;denyNextPage=true;
      await enable();
      await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('phone is busy'));
      await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('Reader access was rejected'));
      assert(await page.locator('#ocrStop').isHidden());
      await enable();
      await page.waitForFunction(()=>document.querySelector('#ocrState').textContent.includes('Page 1 ready'));
      assert.equal(requests.at(-1).mime,'image/jpeg');
      assert(requests.at(-1).size<=3*1024*1024,'Compressed noisy scan must fit the host byte limit');
    }
    if(!live){
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');await page.click('#ocrSignout');
      await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Signed out.');
      assert.equal(closedSessions,1);assert.equal(typed,2,'Revocation must require a fresh password');
      await page.reload();
      await open();
      await enable();
      assert.equal(typed,3,'Explicit sign-out removes remembered sign-in even after reload');
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');await page.click('#ocrStop');
      configOverride=origin;
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
      await page.waitForFunction(origin=>document.querySelector('#ocrDestination').textContent===origin,origin);
      assert(await page.locator('#ocrLogin').isVisible(),'Different service cannot reuse reader credentials');
      assert.equal(await page.locator('#ocrPassword').inputValue(),'');
      await page.click('#ocrDialog button:text-is("Close")');
      const handoff='https://direct-test.example',handOffCalls=[];let handoffOnline=true;
      await page.route(handoff+'/**',route=>{if(new URL(route.request().url()).pathname!=='/health'||route.request().headers().authorization)handOffCalls.push(route.request().method());return route.fulfill({status:handoffOnline?200:503,contentType:'application/json',body:JSON.stringify({ok:handoffOnline})})});
      const configBeforeHandoff=configRequests;
      await page.goto(origin+'/#host='+encodeURIComponent(handoff));
      await page.waitForTimeout(300);
      assert.equal(handOffCalls.length,0);
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ownerOpen');
      await page.waitForFunction(target=>document.querySelector('#ownerUrl').value===target,handoff);
      await page.click('#ownerDialog button:text-is("Close")');
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
      await page.waitForFunction(target=>document.querySelector('#ocrDestination').textContent===target,handoff);
      assert(await page.locator('#ocrLogin').isVisible());assert.equal(await page.locator('#ocrPassword').inputValue(),'');
      assert.equal(handOffCalls.length,0);assert.equal(configRequests,configBeforeHandoff);
      await page.click('#ocrDialog button:text-is("Close")');
      await page.goto(origin+'/#host='+encodeURIComponent('https://user:pwd@direct-test.example/path'));
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
      await page.waitForFunction(()=>document.querySelector('#ocrDestination').textContent==='Unavailable');
      assert(await page.locator('#ocrEnable').isDisabled());assert.equal(handOffCalls.length,0);
      const stored=await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]));
      assert(!stored.includes(password)&&!stored.includes(expected),'Password must not be stored');
      const saved=await page.evaluate(async()=>{
        const database=await new Promise(resolve=>{const r=indexedDB.open('free-df-reader');r.onsuccess=()=>resolve(r.result)});
        const rows=await new Promise(resolve=>{const r=database.transaction('states').objectStore('states').getAll();r.onsuccess=()=>resolve(r.result)});
        database.close();return rows.filter(r=>r.id.startsWith('ocr-reader-v1:'));
      });
      assert.equal(saved.length,1);assert.equal(saved[0].origin,target);assert(sessions.has(saved[0].token));
      assert(!JSON.stringify(saved).includes(password)&&!JSON.stringify(saved).includes(expected),'IndexedDB may persist a session but never the reader password or Basic credential');
      handoffOnline=false;const beforeExpiry=sent.length;
      await page.locator('#ocrDialog button:text-is("Close")').click();
      configOverride='';
      await page.goto(origin);
      await open();
      await page.evaluate(async saved=>{
        const database=await new Promise(resolve=>{const r=indexedDB.open('free-df-reader');r.onsuccess=()=>resolve(r.result)});
        await new Promise((resolve,reject)=>{const tx=database.transaction('states','readwrite');tx.objectStore('states').put({...saved,expires:Math.floor(Date.now()/1000)-1});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});
        database.close();
      },saved[0]);
      await page.locator('#more:visible, #homeSettings:visible').click();await page.click('#ocrOptions');
      await page.waitForFunction(target=>document.querySelector('#ocrDestination').textContent===target,target);
      assert(await page.locator('#ocrLogin').isHidden(),'Legacy expiry must retain the session until the phone verifies it');
      assert.equal(sent.length,beforeExpiry,'Merely opening settings must not send a page');
      await page.click('#ocrEnable');await page.waitForFunction(()=>!document.querySelector('#ocrDialog').open);
    }
    await page.close();const last=sent.length;await pause(500);assert.equal(last,sent.length);
    assert.deepEqual(errors,[]);
    console.log(live?'Tested the real OCR service with a named test reader.':'Tested mock endpoint.');
    console.log('PASS: fragment selects owner and reader destination with only anonymous health checks, invalid host links rejected, signed owner start/stop/status, key import and forget, rejection of the wrong owner key, displayed destination, per-PDF opt-in, offline notice, browser shutdown/reopen with remembered Bearer sign-in, legacy expiry renewed, stopped phone, busy phone retry, explicit revocation and sign-out, invalid and revoked credentials, origin isolation, CORS request headers and bytes, current page then next, bounded requests, cache after reload, partial search and hit geometry, Comfort text, priority after jump, close.');
  }catch(e){if(page&&!page.isClosed())console.error('Last status:',await page.locator('#ocrState').textContent(),'page',await page.locator('#pageNumber').inputValue());throw e}finally{
    await browser?.close();app.close();host.close();
    const actual=fs.realpathSync(profile);
    if(path.dirname(actual)!==fs.realpathSync(cacheDir)||!path.basename(actual).startsWith('ocr-e2e-')||fs.lstatSync(profile).isSymbolicLink())throw Error('Unexpected test profile path');
    fs.rmSync(actual,{recursive:true,force:false,maxRetries:3,retryDelay:200});
  }
}
main().catch(err=>{console.error(err);process.exitCode=1});

