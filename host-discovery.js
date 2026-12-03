// Discovery sends only anonymous health checks. Credentials remain keyed to one exact origin.
function createOcrHostDiscovery({request, parse, linked, manifest, storage, timeout=2000}) {
  const storageKey='free-df-reader.ocr-host.v1';
  const recent=new Map();
  function remembered() {
    try {
      const item=JSON.parse(storage().getItem(storageKey));
      if(item?.source!=='handoff' && item?.source!=='configured')return null;
      return {...parse(item.origin),source:item.source};
    } catch {return null;}
  }
  function remember(base,source) {
    try {storage().setItem(storageKey,JSON.stringify({origin:parse(base).base,source}));} catch {}
  }
  async function json(url,parentSignal) {
    if(parentSignal?.aborted)throw parentSignal.reason;
    const limit=new AbortController();
    const abort=()=>limit.abort();
    parentSignal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,timeout);
    try {
      const response=await request(url,{signal:limit.signal,method:'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error('Host lookup failed.');
      return await response.json();
    } finally {clearTimeout(timer);parentSignal?.removeEventListener('abort',abort);}
  }
  async function check(candidate,signal) {
    const {base}=parse(candidate.base);
    if(signal?.aborted)throw signal.reason;
    if((recent.get(base)||0)>Date.now())return {base};
    const health=await json(base+'/health',signal);
    if(health?.ok!==true)throw Error('The phone did not answer its health check.');
    if(recent.size>=8)recent.clear();
    recent.set(base,Date.now()+15000);
    return {base};
  }
  async function resolve(signal) {
    const explicit=linked();
    if(explicit){
      // A supplied link names a particular host. A dead link must not silently switch to another.
      const result=await check(explicit,signal);
      remember(result.base,'handoff');
      return result;
    }
    const saved=remembered();
    const tried=new Set();
    async function attempt(candidate) {
      if(!candidate || tried.has(candidate.base))return null;
      tried.add(candidate.base);
      try{return await check(candidate,signal);}catch(error){if(signal?.aborted)throw error;return null;}
    }
    if(saved?.source==='handoff'){
      const personal=await attempt(saved);
      if(personal)return personal;
    }
    let configured=null;
    try {configured=parse((await json(manifest(),signal)).endpoint);}
    catch(error){if(signal?.aborted)throw error;}
    const published=await attempt(configured);
    if(published){
      // Retain a personal handoff even when temporarily using the public default.
      if(saved?.source!=='handoff')remember(published.base,'configured');
      return published;
    }
    const last=await attempt(saved);
    if(last)return last;
    throw Error('The phone is offline. Use on-device scan recognition or open a fresh link from the phone.');
  }
  return {resolve,remember,invalidate(base){if(base)recent.delete(base);else recent.clear();}};
}
if(typeof module!=='undefined' && module.exports)module.exports=createOcrHostDiscovery;

