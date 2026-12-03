const scanReading=(()=>{
  const pack=/*SCAN_PACK_MANIFEST*/;
  const packKey='scan-english:'+pack.sha;
  const state={focus:null,book:null,installed:null,installing:false,worker:null,engine:null,urls:[],job:null,timer:0,idle:0,paused:null,search:null,searchTimer:0};
  const waiting=new Map();
  const action=(parent,label,fn)=>{const button=el('button','secondary',label);button.type='button';button.onclick=fn;parent.append(button);return button};
  function rememberPhone(origin){try{localStorage.setItem('df-scan-method',JSON.stringify({method:'phone',origin}))}catch{}state.phoneNote=''}
  function phoneMessage(text){state.phoneNote=text}
  function downloadNotice(text){$('#scanPackStatus').textContent=text}
  async function downloadPack(response,heartbeat){
    if(!response.body)return response.arrayBuffer();
    const bytes=new Uint8Array(pack.bytes),stream=response.body.getReader();
    let offset=0,old=-1;
    try{
      for(;;){
        const {done,value}=await stream.read();if(done)break;
        if(offset+value.length>bytes.length)throw Error('English download exceeded the expected size.');
        heartbeat();bytes.set(value,offset);offset+=value.length;
        const step=Math.floor(10*offset/bytes.length);
        if(step!==old){old=step;downloadNotice('Downloading English · '+step*10+'%')}
      }
      if(offset!==bytes.length)throw Error('The English download was interrupted.');
      return bytes.buffer;
    }finally{stream.releaseLock()}
  }

  const dialog=el('dialog');dialog.id='scanReadingDialog';
  dialog.innerHTML='<h2>Offline language pack</h2><p>English is downloaded once for scanned pages. You can save a copy for use on another device.</p><p id="scanPackStatus" role="status"></p><div class="scan-reading-actions"><button id="scanInstall" class="primary"></button><button id="scanExport" hidden class="secondary">Save English pack to a file</button><button id="scanImport" class="secondary">Use a downloaded language pack</button><input id="scanPackFile" type="file" accept=".bin" hidden><button id="scanUseHost" class="secondary">Use a paired phone</button><button id="scanDismiss">Close</button></div>';
  document.body.append(dialog);
  const css=el('style');
  css.textContent='.scan-reading-actions{display:grid;gap:8px}.scan-reading-actions button{text-align:left}';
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
    if(state.document!==S.id){state.document=S.id;state.phoneNote=null;state.fault=null;state.paused=null;rejectWaiters(new DOMException('Document changed','AbortError'))}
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
    const work=[...new Set([anchor,...waiting.keys(),anchor+1])],book=state.book;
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
    state.localError=null;state.fault=null;state.paused=null;
    if(ocr.host)scheduleOcr();else schedule();
    if(state.search?.root.isConnected)search(state.search.query,state.search.root);
  }
  function searchProgress(parent,n){
    const cancelled=state.cancelledSearch?.id===S.id&&state.cancelledSearch.query===state.search?.query;
    if(!cancelled&&!processingBook()&&!state.localError&&!state.fault){
      state.book={id:S.id,next:n};
      if(ocr.host)scheduleOcr();
      else if(!state.installing){state.paused=null;hasPack().then(installed=>{if(state.book?.id!==S.id)return;if(installed)schedule();else install(undefined,true)})}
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
    state.paused=null;state.phoneNote='';
    toast('Phone unavailable. Continuing on this device.');schedule();return true;
  }
  async function chooserText(){
    const present=await hasPack();
    $('#scanExport').hidden=!present;
    $('#scanInstall').textContent=present?'Use this device':'Download English · '+downloadSize;
    installStatus(present?'English is available on this device.':'English recognition keeps pages on this device. The web edition also saves an offline copy of the reader (about 6 MiB).');
  }
  function rejectWaiters(error){
    for(const callbacks of [...waiting.values()])for(const callback of [...callbacks])callback(error);
  }
  function deliver(page,result){
    for(const cb of [...(waiting.get(page.n)||[])])cb(null,result);
  }
  async function pageText(page,options={}){
    const signal=options?.signal||(typeof options?.addEventListener==='function'?options:null);
    const doc=S.id;signal?.throwIfAborted();
    page.proxy??=await S.pdf.getPage(page.n);
    if(await usableText(page,page.text||await page.proxy.getTextContent()))return null;
    const cached=await cachedOcr(page,doc);if(cached||options?.cachedOnly)return cached;
    if(doc!==S.id||document.hidden||signal?.aborted)throw new DOMException('Page reading paused','AbortError');
    if(!ocr.host&&(state.localError||state.fault))throw Error(state.localError||state.fault);
    if(!waiting.has(page.n)&&waiting.size>=3)throw new DOMException('Another page is being prepared','AbortError');
    return new Promise((resolve,reject)=>{
      const callbacks=waiting.get(page.n)||new Set();waiting.set(page.n,callbacks);
      const finish=(error,result)=>{
        callbacks.delete(finish);if(!callbacks.size)waiting.delete(page.n);
        signal?.removeEventListener('abort',abort);
        if(error)reject(error);else resolve(result);
      };
      const abort=()=>finish(new DOMException('Page reading cancelled','AbortError'));
      callbacks.add(finish);signal?.addEventListener('abort',abort,{once:true});
      if(ocr.host)scheduleOcr();else schedule();
    });
  }
  function recognizeForSelection(page){
    if(state.localError||state.fault)retryPageText();
    return pageText(page);
  }
  function retryPageText(){state.localError=null;state.fault=null;state.paused=null;schedule()}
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
    let stallTimer,timedOut=false;
    const heartbeat=()=>{clearTimeout(stallTimer);stallTimer=setTimeout(()=>{timedOut=true;controller.abort()},20000)};
    try{
      if(!db)throw Error('This browser cannot save the offline pack. Enable site storage and try again.');
      if(!await hasPack()){
        installStatus('Preparing English for this device…');
        let bytes;
        if(file){if(file.size!==pack.bytes)throw Error('Choose the English pack for this reader version.');bytes=await file.arrayBuffer()}
        else{
          if(!navigator.onLine)throw Error('You are offline. Open a saved English pack or reconnect to download it.');
          const base=location.protocol==='file:'?'https://godfather38.github.io/Free-DF-Reader/':location.href;
          heartbeat();
          const r=await fetch(new URL('scan/'+pack.filename,base),{credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
          if(!r.ok)throw Error('English could not be downloaded. Check the connection or import a saved pack.');
          bytes=await downloadPack(r,heartbeat);clearTimeout(stallTimer);
        }
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
        if(bytes.byteLength!==pack.bytes || digest!==pack.sha)throw Error('The language pack did not pass verification. Try downloading it again.');
        controller.signal.throwIfAborted();
        await put('states',{id:packKey,bytes});state.installed=true;
      }
      installStatus('English is ready. Reading your page…');
      cacheShell().then(saved=>{if(!saved)toast('English is saved. This browser could not save the offline reader shell.')});controller.signal.throwIfAborted();
      state.fault=null;
      state.paused=null;
      if(ocr.host&&!keepPreference)stopOcr('Online sharing is off. Recognition runs on this device.');
      if(dialog.open)dialog.close();

      schedule();
    }catch(error){if(timedOut||!controller.signal.aborted){state.localError=timedOut?'The English download stalled. Check your connection and retry this page.':error instanceof TypeError?'English could not be downloaded. Check the connection and retry.':error.message;installStatus(state.localError);rejectWaiters(Error(state.localError));if(processingBook())endBook()}}
    finally{clearTimeout(stallTimer);state.installing=false;state.installAbort=null;$('#scanInstall').disabled=$('#scanImport').disabled=false;schedule()}
  }
  $('#scanInstall').onclick=()=>install();
  const manage=el('button','secondary','Offline language pack');
  $('#ocrOptions').before(manage);
  manage.onclick=async()=>{$('#menuDialog').close();await chooserText();if(!dialog.open)dialog.showModal()};
  $('#scanExport').onclick=async()=>{const record=await get('states',packKey);if(record?.bytes)download(record.bytes,'application/octet-stream',pack.filename);else installStatus('The pack is no longer in browser storage. Download it again.')};
  $('#scanImport').onclick=()=>$('#scanPackFile').click();
  $('#scanPackFile').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)install(file)};
  $('#scanDismiss').onclick=()=>dialog.close();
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
        logger:m=>{const job=state.job;if(job?.scanning&&m.status==='recognizing text'&&job.page===target()){const pct=Math.floor(m.progress*10)*10;if(job.percent!==pct){job.percent=pct;installStatus('Reading page '+job.page+' · '+pct+'%')}}},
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
  async function finished(page,result){
    void paintScanSelection(page);
    deliver(page,result);
    const pending=state.search;
    if(pending?.id===S.id && pending.root.isConnected){
      clearTimeout(state.searchTimer);
      state.searchTimer=setTimeout(()=>{if(pending===state.search&&pending.root.isConnected)search(pending.query,pending.root)},180);
    }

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
    if(remembered)deliver(page,remembered);
    if(state.job||ocr.host||state.paused===docId||state.installing||state.localError||state.fault)return;
    if(!installed){
      if((!page.scanHasText&&!remembered)||waiting.size||processingBook())await install(undefined,true);
      return;
    }
    const job={anchor,doc,controller:new AbortController()};state.job=job;
    try{
      for(const n of batch(anchor)){
        if(!valid())break;
        job.bookPage=n!==anchor&&n!==anchor+1;
        const p=S.pages[n-1];if(!p?.proxy)continue;
        if(p.scanHasText===undefined)p.scanHasText=await usableText(p,p.text||await p.proxy.getTextContent());
        if(p.scanHasText){deliver(p,null);visit(n);continue}
        const existing=await cachedOcr(p,docId);if(existing){deliver(p,existing);visit(n);continue}
        job.controller.signal.throwIfAborted();
        job.scanning=true;job.page=n;job.percent=-1;
        const recognized=await recognize(p,job);
        job.scanning=false;
        if(!valid()||ocr.host)break;
        p.ocrCache=Promise.resolve(recognized);
        try{await put('states',{id:'ocr-v1:'+docId+':'+n,result:recognized})}catch{toast('Recognized text is available for this visit. Browser storage could not save it.')}
        if(doc!==S.pdf)break;
        deliver(p,recognized);
        visit(n);await finished(p,recognized);
      }
    }catch(error){
      if(!job.controller.signal.aborted && doc===S.pdf){state.paused=docId;state.fault='Offline recognition paused. '+String(error?.message||error);rejectWaiters(Error(state.fault));if(processingBook())endBook()}
    }finally{
      state.job=null;
      clearTimeout(state.idle);state.idle=setTimeout(()=>{if(!state.job)dispose()},45000);
      if(!valid()||job.controller.signal.aborted||processingBook()||waiting.size)schedule();
    }
  }
  function schedule(){
    clearTimeout(state.timer);
    if(!S.pdf)return;
    if(state.job && (state.job.doc!==S.pdf||state.job.anchor!==target()||ocr.host||document.hidden))state.job.controller.abort();
    if(!document.hidden)state.timer=setTimeout(()=>run().catch(()=>{}),175);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden){rejectWaiters(new DOMException('Page hidden','AbortError'));state.installAbort?.abort()}schedule()});
  window.addEventListener('online',()=>{if(state.localError){state.localError=null;schedule()}});
  window.addEventListener('pagehide',()=>{clearTimeout(state.timer);state.installAbort?.abort();state.job?.controller.abort();rejectWaiters(new DOMException('Reader closed','AbortError'))});
  return {retryPageText,pendingPages:()=>waiting.size>0,requestBook,endBook,bookFault:()=>state.localError||state.fault||(!ocr.host&&state.phoneNote),pageText,recognizeForSelection,rememberPhone,phoneMessage,target,focus,schedule,native,usableText,finished,noteSearch,searchProgress,fallback,batch,visit,processingBook};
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
