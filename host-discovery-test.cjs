const assert=require('node:assert/strict');
const test=require('node:test');
const create=require('./host-discovery');
const configured='https://configured.example',personal='https://personal.example';
function setup(){
  const urls=[], memory=new Map(), unavailable=new Set();
  const state={config:configured,link:null};
  const resolve=create({
    parse:value=>({base:new URL(value).origin}),
    linked:()=>state.link && {base:state.link}, manifest:()=>'/ocr-host.json',
    storage:()=>({getItem:key=>memory.get(key),setItem:(key,value)=>memory.set(key,value)}),
    request:async(url,options)=>{
      urls.push(url);
      assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
      assert.equal(options.method,'GET');assert.equal(options.headers,undefined);
      return {ok:!unavailable.has(url),json:async()=>url==='/ocr-host.json'?{endpoint:state.config}:{ok:true}};
    }
  });
  return {urls,memory,state,unavailable,...resolve};
}
test('published phone works without pasting an address and follows a changed published default',async()=>{
  const x=setup();
  assert.deepEqual(await x.resolve(),{base:configured});
  x.state.config=personal;
  assert.deepEqual(await x.resolve(),{base:personal});
});
test('a verified personal link survives navigation, and a stale personal route falls back anonymously',async()=>{
  const x=setup();x.state.link=personal;await x.resolve();
  assert.deepEqual(x.urls,[personal+'/health']);
  assert.deepEqual(JSON.parse([...x.memory.values()][0]),{origin:personal,source:'handoff'});
  x.state.link=null;assert.deepEqual(await x.resolve(),{base:personal});
  x.invalidate(personal);x.unavailable.add(personal+'/health');
  assert.deepEqual(await x.resolve(),{base:configured});
  assert.deepEqual(JSON.parse([...x.memory.values()][0]),{origin:personal,source:'handoff'});
});
test('broken explicit destination never silently switches phones or persists',async()=>{
  const x=setup();x.state.link=personal;x.unavailable.add(personal+'/health');
  await assert.rejects(x.resolve());assert.deepEqual(x.urls,[personal+'/health']);assert.equal(x.memory.size,0);
});
test('an unreachable published phone returns a local recognition recovery path',async()=>{
  const x=setup();x.unavailable.add(configured+'/health');await assert.rejects(x.resolve(),/on-device/i);
});

