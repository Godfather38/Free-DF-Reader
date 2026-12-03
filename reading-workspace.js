const workspaceTools=(()=>{
  const compact=matchMedia('(max-width:720px)');
  const mark=$('#workspaceMark'),view=$('#workspaceView'),done=$('#finishMarkup');
  let marking=false,returnToComfort=false,anchor=null;
  function position(){
    if(anchor?.doc===S.id&&anchor.mode===S.prefs.mode&&Math.abs(anchor.top-$('#reader').scrollTop)<2)return anchor.position;
    return reading();
  }
  function remember(position){anchor={doc:S.id,mode:S.prefs.mode,position,top:$('#reader').scrollTop}}
  function switchView(mode){
    setReadingMode(mode,position());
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
  compact.addEventListener('change',()=>{if(!compact.matches&&marking)finish()});
  sync();
  return {sync,reset,find,tool,position,remember};
})();
