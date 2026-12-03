const workspaceTools=(()=>{
  const compact=matchMedia('(max-width:720px)');
  const mark=$('#workspaceMark'),view=$('#workspaceView'),done=$('#finishMarkup');
  let marking=false,returnToComfort=false,anchor=null;
  function position(){
    if(anchor?.doc===S.id&&anchor.mode===S.prefs.mode&&Math.abs(anchor.top-$('#reader').scrollTop)<2)return anchor.position;
    return reading();
  }
  function remember(position){anchor={doc:S.id,mode:S.prefs.mode,position,top:$('#reader').scrollTop}}
  async function switchView(mode){
    view.disabled=mark.disabled=true;
    const from=position(),doc=S.pdf;
    try{
      await setReadingMode(mode,from);
      if(mode==='text' && S.pdf===doc && S.prefs.mode==='text'){
        const page=S.pages[from.page-1];
        page.proxy??=await doc.getPage(page.n);
        const native=await scanReading.usableText(page,page.text||await page.proxy.getTextContent());
        if(!native && S.pdf===doc && S.prefs.mode==='text'){
          scanReading.recognizeForSelection(page).catch(()=>{});
        }
      }
    }
    finally{view.disabled=mark.disabled=false}
  }
  function sync(){
    const comfort=S.prefs.mode==='text';
    if(comfort)marking=false;
    document.body.classList.toggle('workspace-marking',marking);
    view.textContent=comfort?'Original':'Comfort';
    view.title=comfort?'Switch to the original PDF':'Switch to Comfort text';
    view.setAttribute('aria-label',view.title);
    mark.setAttribute('aria-expanded',String(marking));
    mark.textContent=marking?'Done':'Mark up';
  }
  function reset(){anchor=null;marking=false;returnToComfort=false;sync();view.textContent='Comfort';view.setAttribute('aria-label','Switch to Comfort text')}
  async function find(){
    S.tab='search';document.body.classList.remove('focus');
    if(compact.matches)document.body.classList.add('mobileSide');
    await sidebar();$('#sidecontent input[type=search]')?.focus();
  }
  async function finish(){
    const restore=returnToComfort;returnToComfort=false;marking=false;
    setTool('select');sync();
    if(restore&&S.pdf)await switchView('text');
    mark.focus();
  }
  function tool(name){if(compact.matches&&name!=='select'){marking=true;sync()}}
  $('#workspaceFind').onclick=find;
  view.onclick=async()=>{
    if(!S.pdf){toast('Open a PDF to switch reading views.');return}
    const mode=S.prefs.mode==='text'?'pdf':'text';
    if(marking){marking=false;returnToComfort=false;setTool('select')}
    await switchView(mode);
  };
  mark.onclick=async()=>{
    if(!S.pdf){toast('Open a PDF to mark a page.');return}
    if(marking){await finish();return}
    returnToComfort=S.prefs.mode==='text';
    if(returnToComfort)await switchView('pdf');
    marking=true;sync();$('#dock [data-tool=select]').focus();
  };
  done.onclick=finish;
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&marking&&!$('dialog[open]')){event.preventDefault();event.stopImmediatePropagation();finish()}
  },true);
  const css=el('style');css.textContent=`
    .toolbar .workspace-task{white-space:nowrap;font-weight:600}
    #workspaceMark,#finishMarkup{display:none}
    @media(max-width:720px){
      .workspace .toolbar{display:flex;flex-wrap:wrap;align-content:center;align-items:center;justify-content:center;gap:0 3px;height:auto;min-height:84px;flex:none;padding:2px 7px;border-bottom:1px solid var(--line)}
      .workspace .toolbar>.spacer{flex:1;min-width:0}
      .workspace .toolbar #jump{padding:4px}
      .workspace .toolbar #workspaceFind{margin-left:0}
      .workspace .toolbar .workspace-task{order:2;flex:1;min-height:37px;font-size:13px}
      .workspace .toolbar:after{content:'';order:1;flex-basis:100%;height:0}
      .workspace .toolbar #workspaceMark{display:inline-block}
      body:not(.workspace-marking) #dock{display:none}
      body.workspace-marking #dock:not([hidden]){display:flex!important}
      #finishMarkup{display:block;flex:none;width:auto;position:sticky;left:0;z-index:2;padding:0 9px;font-weight:700;color:var(--ink);background:var(--panel)}
    }`;document.head.append(css);
  compact.addEventListener('change',()=>{if(!compact.matches&&marking)finish()});
  sync();
  return {sync,reset,find,tool,position,remember};
})();
