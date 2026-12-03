const scanReading=(()=>{
  const pack=/*SCAN_PACK_MANIFEST*/;
  const packKey='scan-english:'+pack.sha;
  const state={focus:null,book:null,installed:null,installing:false,worker:null,engine:null,urls:[],job:null,timer:0,idle:0,paused:null,intent:null,search:null,searchTimer:0};
  const bar=el('section','scan-reading-bar');bar.hidden=true;bar.setAttribute('aria-label','Scanned page');
  const caption=el('span');caption.setAttribute('role','status');bar.append(caption);
  const action=(parent,label,fn)=>{const button=el('button','secondary',label);button.type='button';button.onclick=fn;parent.append(button);return button};
  const read=action(bar,'Read scanned text',()=>choose('read',target(),readMethod()));
  const selectPassage=action(bar,'Select text on page',()=>choose('select',target(),preferredPhone()?'phone':'local'));
  function label(button,visible,accessible) {
    button.textContent=visible;
    button.setAttribute('aria-label',accessible);
    button.title=accessible;
  }
  function readMethod(){return preferredPhone()&&!state.barReady?'phone':'local'}
  label(selectPassage,'Select text','Select text on page');
  selectPassage.className='primary';
  bar.insertBefore(selectPassage,read);
  let preference={method:'local'};
  try{const saved=JSON.parse(localStorage.getItem('df-scan-method')||'null');if(saved?.method==='phone'&&typeof saved.origin==='string')preference=saved}catch{}
  function remember(method,origin){
    preference=method==='phone'?{method,origin}:{method};
    try{localStorage.setItem('df-scan-method',JSON.stringify(preference))}catch{}
  }
  const phone=action(bar,'Send scanned pages to phone',()=>choose('read',target(),preferredPhone()?'local':'phone'));
  const savedPack=action(bar,'Open saved English pack',()=>$('#scanPackFile').click());savedPack.hidden=true;
  const destination=el('small','scan-destination');destination.id='scanPhoneDestination';
  bar.append(destination);
  function preferredPhone(){return state.service && preference.method==='phone' && preference.origin===state.service}
  function phoneMessage(text){state.phoneNote=text;caption.textContent=text}
  function rememberPhone(origin){remember('phone',origin);state.phoneNote=''}
  async function discover(){
    if(!navigator.onLine || (location.protocol==='file:'&&!location.hash&&!preference.origin))return;
    const key=S.id+'|'+location.hash;
    if(state.discovery?.key===key && state.discovery.until>Date.now())return;
    const request={key,until:Date.now()+60000};state.discovery=request;state.service=null;
    try{
      const result=await discoverOcrEndpoint(AbortSignal.timeout(5000));
      if(state.discovery!==request || key!==S.id+'|'+location.hash)return;
      state.service=result.base;
      if(!bar.hidden)actions();
    }catch{/* Reading on this device requires no phone. */}
  }
  function actions(){
    const prefer=Boolean(preferredPhone()&&!ocr.host),ready=state.barReady;
    savedPack.hidden=!state.localError||state.installing||ready;
    phone.hidden=!state.service||Boolean(ocr.host)||ready||state.installing;
    label(phone,prefer?'Use this device':'Use phone',prefer?'Read on this device':'Send scanned pages to phone');
    destination.textContent=state.service?'Phone destination: '+state.service:'';
    destination.hidden=phone.hidden||!location.hash.includes('host=')||state.service===preference.origin;
    if(state.service)phone.title+=' · '+state.service;
    const retry=!ready&&Boolean(state.localError||state.fault);
    label(read,retry?'Retry':prefer?'Read on phone':'Read text',retry?'Retry reading':prefer?'Send scanned pages to phone & read':'Read scanned text');
    read.setAttribute('aria-describedby',prefer?'scanPhoneDestination':'');

  }
  function downloadNotice(text){
    state.installText=text;
    if(state.intent?.id===S.id){bar.hidden=false;caption.textContent=text;read.hidden=true;phone.hidden=true;destination.hidden=true}
    $('#scanPackStatus').textContent=text;
  }
  async function downloadPack(response){
    if(!response.body)return response.arrayBuffer();
    const bytes=new Uint8Array(pack.bytes),stream=response.body.getReader();
    let offset=0,old=-1;
    try{
      for(;;){
        const {done,value}=await stream.read();if(done)break;
        if(offset+value.length>bytes.length)throw Error('English download exceeded the expected size.');
        bytes.set(value,offset);offset+=value.length;
        const step=Math.floor(10*offset/bytes.length);
        if(step!==old){old=step;downloadNotice('Downloading English · '+step*10+'%')}
      }
      if(offset!==bytes.length)throw Error('The English download was interrupted.');
      return bytes.buffer;
    }finally{stream.releaseLock()}
  }

  const copy=action(bar,'Copy page text',()=>state.barReady?copyText(target()):choose('copy',target(),readMethod()));
  label(copy,'Copy page','Copy page text');

  bar.insertBefore(copy,phone);
  const cancelBook=action(bar,'Stop book recognition',()=>endBook());
  const pause=action(bar,'Pause',()=>{state.paused=state.paused===S.id?null:S.id;state.fault=null;state.job?.controller.abort();schedule()});
  $('#reader').before(bar);
  const dialog=el('dialog');dialog.id='scanReadingDialog';
  dialog.innerHTML='<h2>Read scanned text</h2><p>Turn the words in a page image into text you can read, copy and search.</p><p id="scanPackStatus" role="status"></p><div class="scan-reading-actions"><button id="scanInstall" class="primary"></button><button id="scanExport" hidden class="secondary">Save English pack to a file</button><button id="scanImport" class="secondary">Use a downloaded language pack</button><input id="scanPackFile" type="file" accept=".bin" hidden><button id="scanUseHost" class="secondary">Use a paired phone</button><button id="scanDismiss">Close</button></div>';
  document.body.append(dialog);
  const css=el('style');
  css.textContent='.scan-reading-bar{display:flex;align-items:center;flex-wrap:wrap;gap:7px 10px;padding:7px 13px;border-bottom:1px solid var(--line);background:var(--panel);color:var(--ink);font-size:13px}.scan-reading-bar[hidden],.scan-reading-bar button[hidden]{display:none}.scan-reading-bar span{margin-right:auto}.scan-destination{font-size:11px;color:var(--muted);max-width:100%;overflow-wrap:anywhere}.scan-reading-bar button{font-size:12px;padding:5px 9px}.scan-reading-actions{display:grid;gap:8px}.scan-reading-actions button{text-align:left}.scan-action{cursor:pointer;margin:.45em 0;max-width:100%}';
  css.textContent+='.scan-reading-bar{column-gap:4px;row-gap:2px}.scan-reading-bar button{min-height:32px}.scan-reading-bar button.secondary{border-color:transparent;background:transparent}.scan-reading-bar button.secondary:hover{background:var(--soft)}.scan-reading-bar [role=status]{flex:1 1 145px}.scan-reading-bar small[hidden]{display:none}@media(max-width:720px){.scan-reading-bar{padding:4px 9px}.scan-reading-bar [role=status]{flex-basis:100%;font-size:12px}.scan-reading-bar button{padding:5px 7px;min-height:34px}}';
  document.head.append(css);
  const downloadSize=(pack.bytes/1048576).toFixed(1)+' MiB';
  function installStatus(text){if(state.installing)downloadNotice(text);else $('#scanPackStatus').textContent=text}
  async function hasPack(){
    if(state.installed!==null)return state.installed;
    if(!db)return false;
    const key=await transaction('states','readonly',store=>store.getKey(packKey)).catch(()=>null);
    return state.installed=Boolean(key);
  }
  function target(){return state.focus?.id===S.id?state.focus.n:(S.current||1)}
  function focus(n){
    if(state.focus?.id!==S.id){state.phoneNote=null;state.localError=null}
    if(S.id && S.pages.length)state.focus={id:S.id,n:clamp(Math.round(n)||1,1,S.pages.length)};
  }
  function releaseFocus(){state.focus=null;schedule()}
  for(const type of ['wheel','touchstart','pointerdown'])$('#reader').addEventListener(type,releaseFocus,{passive:true});
  $('#reader').addEventListener('keydown',e=>{if(['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(e.key))releaseFocus()});
  function endBook(){
    state.cancelledSearch=state.search?{id:S.id,query:state.search.query}:null;
    state.book=null;
    if(state.job?.bookPage)state.job.controller.abort();
    if(ocr.busy?.bookPage)ocr.busy.controller.abort();
    if(state.search?.root.isConnected)search(state.search.query,state.search.root);
    schedule();
  }
  function batch(anchor){
    const work=[anchor,anchor+1],book=state.book;
    if(book?.id===S.id){
      if(book.next<=S.pages.length){
        const n=book.next;
        if(!work.includes(n))work.push(n);
      }else state.book=null;
    }else state.book=null;
    return work;
  }
  function visit(n){if(state.book?.id===S.id&&state.book.next===n)state.book.next++}
  function processingBook(){return state.book?.id===S.id && state.book.next<=S.pages.length}
  function requestBook(n){
    if(processingBook()){endBook();return}
    state.book={id:S.id,next:1};
    choose('book',n);
    if(state.search?.root.isConnected)search(state.search.query,state.search.root);
  }
  function searchProgress(parent,n){
    const cancelled=state.cancelledSearch?.id===S.id&&state.cancelledSearch.query===state.search?.query;
    if(!cancelled&&!processingBook()&&!state.localError&&!state.fault){
      state.book={id:S.id,next:n};
      if(ocr.host)scheduleOcr();
      else if(!state.installing){state.localDocument=S.id;state.paused=null;hasPack().then(installed=>{if(state.book?.id!==S.id)return;if(installed)schedule();else install(undefined,true)})}
    }
    const active=processingBook()&&!state.localError&&!state.fault;
    if(!active){const progress=parent.querySelector('.empty');if(progress)progress.textContent=progress.textContent.replace('Searching this document…','Search paused.');if(state.localError||state.fault)parent.append(el('p','empty',state.localError||state.fault))}
    return action(parent,active?'Stop book recognition':'Resume book recognition',()=>{
      if(active){endBook();return}
      state.cancelledSearch=null;state.localError=null;state.fault=null;state.book=null;
      if(state.search)search(state.search.query,parent);
    });
  }
  async function fallback(){
    const doc=S.id;
    const installed=await hasPack();
    if(doc!==S.id)return false;
    if(!installed){if(processingBook())endBook();return false}
    state.paused=null;state.localDocument=S.id;state.phoneNote='';
    toast('Phone unavailable. Continuing on this device.');schedule();return true;
  }
  async function chooserText(){
    const present=await hasPack();
    $('#scanExport').hidden=!present;
    $('#scanInstall').textContent=present?'Read on this device':'Download English & read · '+downloadSize;
    installStatus(present?'English is available on this device.':'English recognition keeps pages on this device. The web edition also saves an offline copy of the reader (about 6 MiB).');
  }
  function choose(intent,n,method){
    const keepPreference=method===undefined;
    method??='local';
    state.intent={id:S.id,n,action:intent};
    const page=S.pages[n-1];
    if(!page)return;
    state.localError=null;state.fault=null;state.phoneNote=null;
    cachedOcr(page,S.id).then(async result=>{
      if(!state.intent || state.intent.id!==S.id || state.intent.n!==n)return;
      if(result){await completeIntent(page,result);return}
      if(method==='phone'&&!ocr.host&&state.service){const origin=state.service;state.paused=S.id;state.job?.controller.abort();phoneMessage('Connecting to your phone…');if(intent==='selection')focus(n);else if(intent!=='book')go(n);await enablePhoneForScan(origin,S.id);return}
      if(ocr.host){if(intent==='selection')focus(n);else if(intent!=='book')go(n);scheduleOcr();return}
      state.localDocument=S.id;
      if(!keepPreference)remember('local');
      if(await hasPack()){state.paused=null;if(intent==='selection')focus(n);else if(intent!=='book')go(n);schedule();return}
      await install(undefined,keepPreference);
    }).catch(error=>toast(error.message));
  }
  async function recognizeForSelection(page){
    const doc=S.id;
    let result=await cachedOcr(page,doc);
    if(result)return result;
    choose('selection',page.n);
    const intent=state.intent;
    while(S.id===doc&&state.intent===intent&&S.pdf){
      await new Promise(resolve=>setTimeout(resolve,200));
      result=await cachedOcr(page,doc);
      if(result)return result;
      if(state.localError||state.fault)throw Error(state.localError||state.fault);
      if(document.hidden||target()!==page.n)break;
    }
    result=await cachedOcr(page,doc);
    if(result)return result;
    throw Error('Page selection cancelled.');
  }
  function addAction(parent,label,intent,n){
    const button=action(parent,label,()=>choose(intent,n));button.classList.add('scan-action');return button;
  }
  async function cacheShell(){
    if(location.protocol==='file:')return true;
    if(!('serviceWorker' in navigator))return false;
    try{
      const reg=await navigator.serviceWorker.register(new URL('scan-sw.js',location.href));
      if(reg.active)return true;
      const worker=reg.installing||reg.waiting;
      if(!worker)return false;
      return await new Promise(resolve=>{
        const finish=()=>{if(worker.state==='activated'||worker.state==='redundant'){clearTimeout(timer);worker.removeEventListener('statechange',finish);resolve(worker.state==='activated')}};
        const timer=setTimeout(()=>{worker.removeEventListener('statechange',finish);resolve(false)},25000);
        worker.addEventListener('statechange',finish);finish();
      });
    }catch{return false}
  }
  async function install(file,keepPreference=false){
    if(state.installing)return;
    state.localError=null;state.installing=true;$('#scanInstall').disabled=$('#scanImport').disabled=true;
    const controller=new AbortController();state.installAbort=controller;
    try{
      if(!db)throw Error('This browser cannot save the offline pack. Enable site storage and try again.');
      if(!await hasPack()){
        installStatus('Preparing English for this device…');
        let bytes;
        if(file){if(file.size!==pack.bytes)throw Error('Choose the English pack for this reader version.');bytes=await file.arrayBuffer()}
        else{
          if(!navigator.onLine)throw Error('You are offline. Open a saved English pack or reconnect to download it.');
          const base=location.protocol==='file:'?'https://godfather38.github.io/Free-DF-Reader/':location.href;
          const r=await fetch(new URL('scan/'+pack.filename,base),{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
          if(!r.ok)throw Error('English could not be downloaded. Check the connection or import a saved pack.');
          bytes=await downloadPack(r);
        }
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
        if(bytes.byteLength!==pack.bytes || digest!==pack.sha)throw Error('The language pack did not pass verification. Try downloading it again.');
        controller.signal.throwIfAborted();
        await put('states',{id:packKey,bytes});state.installed=true;
      }
      installStatus('English is ready. Reading your page…');
      cacheShell().then(saved=>{if(!saved)toast('English is saved. This browser could not save the offline reader shell.')});controller.signal.throwIfAborted();
      state.localDocument=S.id;
      if(!keepPreference)remember('local');
      state.paused=null;
      if(ocr.host)stopOcr('Online sharing is off. Recognition runs on this device.');
      if(dialog.open)dialog.close();
      if(state.intent?.id===S.id){if(state.intent.action==='selection')focus(state.intent.n);else if(state.intent.action!=='book')go(state.intent.n);}
      schedule();
    }catch(error){if(!controller.signal.aborted){state.localError=error instanceof TypeError?'English could not be downloaded. Check the connection and retry.':error.message;installStatus(state.localError);if(!dialog.open)toast(state.localError);if(processingBook())endBook()}}
    finally{state.installing=false;state.installAbort=null;$('#scanInstall').disabled=$('#scanImport').disabled=false;schedule()}
  }
  $('#scanInstall').onclick=()=>install();
  const manage=el('button','secondary','Offline scan reading');
  $('#ocrOptions').before(manage);
  manage.onclick=async()=>{$('#menuDialog').close();await chooserText();if(!dialog.open)dialog.showModal()};
  $('#scanExport').onclick=async()=>{const record=await get('states',packKey);if(record?.bytes)download(record.bytes,'application/octet-stream',pack.filename);else installStatus('The pack is no longer in browser storage. Download it again.')};
  $('#scanImport').onclick=()=>$('#scanPackFile').click();
  $('#scanPackFile').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)install(file)};
  $('#scanDismiss').onclick=()=>{state.installAbort?.abort();if(state.intent?.action==='book')state.book=null;state.intent=null;dialog.close()};
  dialog.addEventListener('cancel',()=>{state.installAbort?.abort();if(state.intent?.action==='book')state.book=null;state.intent=null});
  $('#scanUseHost').onclick=()=>{dialog.close();$('#ocrOptions').click()};
  async function getEngine(){
    clearTimeout(state.idle);
    if(state.engine)return state.engine;
    state.engine=(async()=>{
      const record=await get('states',packKey);
      if(!record?.bytes){state.installed=false;throw Error('The English pack was removed from browser storage. Download it again.')}
      const bytes=new Uint8Array(record.bytes);
      function part(name){const [start,length]=pack.parts[name];return bytes.subarray(start,start+length)}
      function script(name){const url=URL.createObjectURL(new Blob([part(name)],{type:'text/javascript'}));state.urls.push(url);return url}
      const library=await import(script('library'));
      // The installed scalar LSTM core embeds its WASM. This also works on non-SIMD devices.
      // Keep the core and worker in one classic Blob. file:// workers have opaque
      // origins and cannot reliably import a second Blob URL from the document.
      // Tesseract.js 7 initializes object-form languages from .data instead of
      // .code. Keep the byte-bearing loadLanguage message intact, and supply
      // the language names only to the separate initialize operation.
      const normalizeLanguages=`self.addEventListener('message',({data})=>{
        if(data.action==='initialize'&&Array.isArray(data.payload.langs)){
          data.payload.langs=data.payload.langs.map(lang=>typeof lang==='string'?lang:lang.code).join('+');
        }
      });\n`;
      const workerUrl=URL.createObjectURL(new Blob([part('core'),'\n;',normalizeLanguages,part('worker')],{type:'text/javascript'}));state.urls.push(workerUrl);
      let rejectStart;
      const startupFailure=new Promise((_,reject)=>{rejectStart=reject});
      const creating=library.default.createWorker([{code:'eng',data:part('english')}],1,{
        workerPath:workerUrl,workerBlobURL:false,cacheMethod:'none',
        logger:m=>{const job=state.job;if(job?.scanning&&m.status==='recognizing text'&&job.page===target()){const pct=Math.floor(m.progress*10)*10;if(job.percent!==pct){job.percent=pct;caption.textContent='Reading page '+job.page+' · '+pct+'%'}}},
        errorHandler:error=>{const fault=Error(String(error));rejectStart(fault);state.job?.fail?.(fault)}
      });
      state.worker=await Promise.race([creating,startupFailure]);
      await state.worker.setParameters({tessedit_pageseg_mode:'3'});
      return state.worker;
    })();
    try{return await state.engine}catch(error){await dispose();throw error}
  }
  async function dispose(){
    state.engine=null;
    const worker=state.worker;state.worker=null;
    if(worker)await worker.terminate().catch(()=>{});
    for(const url of state.urls.splice(0))URL.revokeObjectURL(url);
  }
  function wordResult(blocks,image){
    const words=[];
    for(const [bi,block] of (blocks||[]).entries()){
      let li=0;
      for(const para of block.paragraphs||[])for(const line of para.lines||[]){
        for(const word of line.words||[]){const b=word.bbox;if(word.text.trim()&&b.x1>b.x0&&b.y1>b.y0)words.push({text:word.text,x:b.x0,y:b.y0,width:b.x1-b.x0,height:b.y1-b.y0,block:bi,line:li})}
        li++;
      }
    }
    return checkedOcr({width:image.width,height:image.height,words},image);
  }
  async function recognize(page,job){
    const signal=job.controller.signal;
    const input=await ocrInput(page,signal);signal.throwIfAborted();
    const engine=await getEngine();signal.throwIfAborted();
    const cancelled=new Promise((_,reject)=>{job.fail=reject});
    const abort=()=>{job.fail(new DOMException('Cancelled','AbortError'));};
    signal.addEventListener('abort',abort,{once:true});
    try{
      const out=await Promise.race([engine.recognize(input.blob,{}, {blocks:true,text:true}),cancelled]);
      signal.throwIfAborted();return wordResult(out.data.blocks,input);
    }catch(error){await dispose();throw error}
    finally{signal.removeEventListener('abort',abort);job.fail=null}
  }
  function notice(text,ready,working,empty=false){
    bar.hidden=false;cancelBook.hidden=!processingBook();caption.textContent=text;
    state.barReady=ready;actions();selectPassage.hidden=ready||empty||working||state.installing||S.prefs.mode==='text';
    if(!ready && state.installing)caption.textContent=state.installText||'Preparing English…';
    else if(!ready&&state.localError)caption.textContent=state.localError;
    else if(!ready&&state.phoneNote&&!ocr.host)caption.textContent=state.phoneNote;
    read.hidden=state.installing||working||empty||(ready&&S.prefs.mode==='text');copy.hidden=empty||(!ready&&(working||state.installing));
    updatePause();
  }
  function updatePause(){
    const paused=state.paused===S.id;
    pause.hidden=!state.installed||Boolean(ocr.host)||!(state.job?.scanning||processingBook()||(paused&&!state.barReady));
    pause.textContent=paused?'Resume':'Pause';
    cancelBook.hidden=!processingBook();
  }
  async function completeIntent(page,result){
    const intent=state.intent;
    if(!intent||intent.id!==S.id||intent.n!==page.n)return;
    state.intent=null;
    if(!result.words.length){toast('No readable words found on page '+page.n+'.');return}
    if(intent.action==='read'){await setReadingMode('text',{page:page.n,ratio:0});read.hidden=true}
    if(intent.action==='select')toast('Drag over words or touch and hold to select them.');
    if(intent.action==='copy')await copyText(page.n);
  }
  async function copyText(n){
    const page=S.pages[n-1],result=await cachedOcr(page,S.id);if(!result?.words.length)return;
    const blocks=flowParagraphs({items:ocrItems(result,page)},page,[]);
    const text=[...blocks.ordered.map(b=>b.text),...blocks.foot.map(b=>b.text)].filter(Boolean).join('\n\n');
    try{await navigator.clipboard.writeText(text);toast('Page text copied.')}
    catch{await setReadingMode('text',{page:n,ratio:0});toast('Select the text in Comfort view to copy it.')}
  }
  async function finished(page,result){
    void paintScanSelection(page);
    if(page.n===target())notice(result.words.length?'Page '+page.n+' · Text ready':'No readable words found on page '+page.n,true,false,!result.words.length);
    const pending=state.search;
    if(pending?.id===S.id && pending.root.isConnected){
      clearTimeout(state.searchTimer);
      state.searchTimer=setTimeout(()=>{if(pending===state.search&&pending.root.isConnected)search(pending.query,pending.root)},180);
    }
    await completeIntent(page,result);
  }
  function noteSearch(query,root){state.search=query?{query,root,id:S.id}:null}
  async function usableText(page,content){
    if(page.scanHasText!==undefined)return page.scanHasText;
    if(!hasWords(content))return page.scanHasText=false;
    // A printed page number or short digital header over a page-sized scan is not a full text layer.
    const chars=content.items.reduce((n,i)=>n+(typeof i.str==='string'?i.str.trim().length:0),0);
    if(chars>=80)return page.scanHasText=true;
    if(!page.proxy)return true;
    page.scanProbe??=illustrationBoxes(page,true).catch(()=>false);
    return page.scanHasText=!await page.scanProbe;
  }
  function native(page,content){usableText(page,content).then(()=>{if(page.n===target())schedule()}).catch(()=>{})}
  async function run(){
    if(document.hidden || !S.pdf || !S.pages.length || S.loading)return;
    const anchor=target(),doc=S.pdf,docId=S.id;
    const page=S.pages[anchor-1];if(!page?.proxy)return;
    const valid=()=>doc===S.pdf&&anchor===target()&&!document.hidden;
    if(page.scanHasText===undefined)page.scanHasText=await usableText(page,page.text||await page.proxy.getTextContent());
    const remembered=page.scanHasText?null:await cachedOcr(page,docId);
    const installed=await hasPack();
    if(!valid())return;
    const local=preference.method==='local'||state.localDocument===docId;
    if(!page.scanHasText&&!remembered)discover();
    if(page.scanHasText)bar.hidden=true;
    else if(remembered)notice(remembered.words.length?'Page '+anchor+' · Text ready':'No readable words found on page '+anchor,true,false,!remembered.words.length);
    else notice((ocr.host?'Recognizing page '+anchor+' online…':(!installed||!local)?'Drag or hold a word to select it':state.paused===docId?(state.fault||'Offline recognition paused'):'Reading page '+anchor+' on this device…'),false,Boolean(ocr.host)||(installed&&local&&state.paused!==docId));
    if(state.job || !installed || ocr.host || state.paused===docId || !local)return;
    const job={anchor,doc,controller:new AbortController()};state.job=job;
    try{
      for(const n of batch(anchor)){
        if(!valid())break;
        job.bookPage=n!==anchor&&n!==anchor+1;
        const p=S.pages[n-1];if(!p?.proxy)continue;
        if(p.scanHasText===undefined)p.scanHasText=await usableText(p,p.text||await p.proxy.getTextContent());
        if(p.scanHasText || await cachedOcr(p,docId)){visit(n);continue}
        job.controller.signal.throwIfAborted();
        job.scanning=true;job.page=n;job.percent=-1;updatePause();
        const recognized=await recognize(p,job);
        job.scanning=false;updatePause();
        if(!valid()||ocr.host)break;
        p.ocrCache=Promise.resolve(recognized);
        try{await put('states',{id:'ocr-v1:'+docId+':'+n,result:recognized})}catch{toast('Recognized text is available for this visit. Browser storage could not save it.')}
        if(doc!==S.pdf)break;
        const flow=$('#flow').querySelector('[data-page="'+n+'"]');
        if(flow?.dataset.loaded){await flow.flowPromise?.catch(()=>{});flow.flowPromise=null;await fillFlow(flow)}
        visit(n);await finished(p,recognized);
      }
    }catch(error){
      if(!job.controller.signal.aborted && doc===S.pdf){state.paused=docId;state.fault='Offline recognition paused. '+String(error?.message||error);notice(state.fault,false,false);toast(error.message)}
    }finally{
      state.job=null;updatePause();
      clearTimeout(state.idle);state.idle=setTimeout(()=>{if(!state.job)dispose()},45000);
      if(!valid()||job.controller.signal.aborted||processingBook())schedule();
    }
  }
  function schedule(){
    clearTimeout(state.timer);
    if(!S.pdf){bar.hidden=true;return}
    if(state.job && (state.job.doc!==S.pdf||state.job.anchor!==target()||ocr.host||document.hidden))state.job.controller.abort();
    if(!document.hidden)state.timer=setTimeout(()=>run().catch(()=>{}),175);
  }
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('pagehide',()=>{clearTimeout(state.timer);state.job?.controller.abort()});
  return {requestBook,endBook,bookFault:()=>state.localError||state.fault||(!ocr.host&&state.phoneNote),recognizeForSelection,rememberPhone,phoneMessage,target,focus,schedule,native,usableText,finished,noteSearch,addAction,searchProgress,fallback,batch,visit,processingBook};
})();


// Recognize a repeated central gutter only on prose pages with several pairs of lines.
// Full-width headings divide the page into independent reading bands.
function scanOrderColumns(items,width,normal){
  if(items.length<6 || items.length>14000 || items.some(i=>i.dir==='rtl'||i.dir==='ttb'))return items;
  const rows=[];
  for(const item of [...items].sort((a,b)=>a.y-b.y||a.x-b.x)){
    let row=rows.at(-1);
    if(!row || Math.abs(row.y-item.y)>Math.max(3,normal*.48)){row={y:item.y,items:[]};rows.push(row)}
    row.items.push(item);
  }
  if(rows.length<3)return items;
  let best=null;
  for(let i=6;i<=14;i++){
    const mid=width*i/20;
    let paired=0,crossed=0,letters=0,clearance=0;
    for(const row of rows){
      const left=row.items.filter(p=>p.x+p.w<=mid);
      const right=row.items.filter(p=>p.x>=mid);
      if(left.length+right.length!==row.items.length){crossed++;continue}
      if(!left.length||!right.length)continue;
      const edge=Math.max(...left.map(p=>p.x+p.w)),start=Math.min(...right.map(p=>p.x));
      const gap=Math.min(mid-edge,start-mid);
      if(gap<Math.max(width*.014,normal*.65))continue;
      paired++;clearance+=Math.min(gap,width*.09);
      letters+=Math.min(left.map(p=>p.text).join('').length,right.map(p=>p.text).join('').length);
    }
    if(paired<3 || paired<rows.length*.32 || crossed>paired*.5 || letters<paired*8)continue;
    const score=paired*width+clearance-crossed*width*.4;
    if(!best||score>best.score)best={mid,score};
  }
  if(!best)return items;
  const result=[],span=[];let left=[],right=[];
  const append=list=>{
    if(list.length){result.push({...list[0],columnStart:true},...list.slice(1))}
  };
  const flush=()=>{append(left);append(right);left=[];right=[]};
  for(const row of rows){
    const sorted=row.items.sort((a,b)=>a.x-b.x);
    if(sorted.some(p=>p.x<best.mid&&p.x+p.w>best.mid)){
      flush();span.push(...sorted);continue;
    }
    if(span.length){append(span.splice(0))}
    for(const p of sorted)(p.x<best.mid?left:right).push(p);
  }
  flush();append(span);
  return result;
}
