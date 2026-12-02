// Interactive PDF links, AcroForm widgets and visible signatures. Lives in the reader's module scope.
const PAPERWORK = (() => {
  const make = (tag, text) => { const node = document.createElement(tag); if (text) node.textContent = text; return node; };
  const $id = id => document.getElementById(id);
  const reader = () => $id('reader');
  const values = new Map(), sensitive = new Set(), widgets = new Map();
  let fields = {}, signatures = [], history = [], currentPdf, ready = Promise.resolve(), signed = false, xfa = false, scripted = false;
  let editTimer, jumpToken = 0, placement, signatureSlot;
  const back = make('button','↶ Back'); back.id='pwBack'; back.hidden=true; back.title='Return to previous PDF location (Alt + Left)';
  $id('prev').before(back);
  const menu = make('button','Fill or sign PDF'); menu.className='secondary'; menu.id='pwMenu';
  $id('originalPdf').before(menu);
  const dialog = make('dialog'); dialog.id='pwDialog'; dialog.setAttribute('aria-labelledby','pwTitle');
  dialog.innerHTML='<h2 id="pwTitle">Fill or sign PDF</h2><p id="pwInfo" role="status"></p><label class="field" id="pwFieldLabel">Go to a form field<select id="pwFields"></select></label><div class="buttons"><button class="secondary" id="pwGo">Go to field</button><button class="secondary" id="pwSign">Add visible signature</button><button class="secondary" id="pwRemove">Remove last signature</button><button class="primary" id="pwSave">Save completed PDF</button><button class="secondary" id="pwDone">Close</button></div>';
  const signer=make('dialog'); signer.id='pwSigner'; signer.setAttribute('aria-labelledby','pwSignTitle');
  signer.innerHTML='<h2 id="pwSignTitle">Add a visible signature</h2><p>This adds your writing to the page. It does not certify your identity.</p><label class="field">Method<select id="pwMethod"><option value="type">Type my name</option><option value="draw">Draw my signature</option></select></label><label class="field" id="pwNameLabel">Name<input id="pwName" maxlength="120" autocomplete="off"></label><div id="pwPad" hidden><canvas id="pwCanvas" width="720" height="192" aria-label="Draw your signature here"></canvas><button class="secondary" id="pwClear">Clear drawing</button></div><div class="buttons"><button id="pwChoose" class="primary">Choose a place on the page</button><button id="pwCenter" class="secondary">Place at current reading line</button><button id="pwCancel" class="secondary">Cancel</button></div>';
  document.body.append(dialog,signer);
  const style=make('style');style.textContent='.pwLayer{position:absolute;inset:0;pointer-events:none;z-index:3}.pwLayer>*{position:absolute;box-sizing:border-box;transform-origin:0 0}.pwLink{pointer-events:none;border-radius:2px}.page.pwHover .textLayer,.page.pwHover .textLayer span{cursor:pointer}.pwLink:focus-visible{outline:3px solid #0369a1;background:#5ab4f133}.page[data-mode=select] .pwWidget{pointer-events:auto}.pwWidget{margin:0;padding:1px 3px;color:#111;background:white;font:14px Arial;border:1px solid #67877c;border-radius:2px;min-width:0;min-height:0;line-height:normal}.pwWidget[type=checkbox],.pwWidget[type=radio]{padding:0;accent-color:#285746}.pwWidget:focus-visible{outline:3px solid #0369a1}.pwLayer img{pointer-events:none}#pwCanvas{display:block;width:100%;height:auto;touch-action:none;border:1px solid #858585;background:white}#pwBack[hidden],#pwFieldLabel[hidden],#pwGo[hidden],#pwPad[hidden],#pwNameLabel[hidden]{display:none}.pwPlacing .page{cursor:crosshair!important}#pwDialog,#pwSigner{max-width:min(94vw,480px)}';
  document.head.append(style);
  function saveSoon(){clearTimeout(editTimer);editTimer=setTimeout(save,150);}
  function state(){return {values:[...values].filter(([id])=>!sensitive.has(id)),signatures};}
  function hasSignature(doc){
    for(const [,obj] of doc.context.enumerateIndirectObjects()){
      if(!(obj instanceof PDFLib.PDFDict))continue;
      const type=obj.get(PDFLib.PDFName.of('Type'))?.toString();
      if(type==='/Sig'||type==='/DocTimeStamp'||(obj.has(PDFLib.PDFName.of('ByteRange'))&&obj.has(PDFLib.PDFName.of('Contents'))))return true;
      if(obj.get(PDFLib.PDFName.of('FT'))?.toString()==='/Sig'){
        const value=obj.lookup(PDFLib.PDFName.of('V'));
        if(value && value!==PDFLib.PDFNull && value.toString()!=='null')return true;
      }
    }
    return false;
  }
  function signatureHint(bytes){
    const needle=[47,66,121,116,101,82,97,110,103,101]; // /ByteRange must be addressable in a signed PDF.
    for(let at=bytes.indexOf(66,1);at>=1;at=bytes.indexOf(66,at+1)){
      if(bytes[at-1]===47 && needle.every((v,i)=>bytes[at-1+i]===v))return true;
    }
    return false;
  }
  function open(pdf,draft){
    currentPdf=pdf;history=[];back.hidden=true;jumpToken++;placement=null;signatureSlot=null;document.body.classList.remove('pwPlacing');
    widgets.clear();values.clear();sensitive.clear();signed=false;xfa=false;scripted=false;fields={};
    signatures=(draft?.signatures||[]).filter(s=>Number.isInteger(s.page)&&s.page>0&&s.page<=pdf.numPages&&Array.isArray(s.rect)&&s.rect.length===4&&s.rect.every(Number.isFinite)&&(typeof s.text==='string'||Array.isArray(s.lines)));
    ready=(async()=>{
      const [all,meta]=await Promise.all([pdf.getFieldObjects(),pdf.getMetadata().catch(()=>null)]);
      if(currentPdf!==pdf)return;
      fields=all||{};scripted=Object.values(fields).some(group=>group.some(ref=>ref.type==='button'||(ref.actions&&Object.keys(ref.actions).length)));xfa=!!(pdf.isPureXfa||meta?.info?.IsXFAPresent);
      const ids=new Set();
      for(const group of Object.values(fields))for(const ref of group){if(ref.editable&&!ref.hidden)ids.add(ref.id);if(ref.password)sensitive.add(ref.id);}
      if(Object.keys(fields).length||meta?.info?.IsSignaturesPresent||signatureHint(S.bytes)){
        const doc=await PDFLib.PDFDocument.load(S.bytes,{ignoreEncryption:true,updateMetadata:false});if(currentPdf!==pdf)return;signed=hasSignature(doc);
      }
      if(!signed&&!xfa)for(const pair of draft?.values||[]){
        if(!Array.isArray(pair)||pair.length!==2||!ids.has(pair[0])||sensitive.has(pair[0]))continue;
        const [id,val]=pair;if(!['string','boolean'].includes(typeof val)&&!(Array.isArray(val)&&val.every(x=>typeof x==='string')))continue;
        values.set(id,val);pdf.annotationStorage.setValue(id,{value:val});
      }
      if(signed||xfa){signatures=[];toast(signed?'Digitally signed PDF. Its original signature is protected.':'This XFA form needs an XFA-compatible reader.');}else if(scripted)toast('This form contains actions. Automatic calculations or submission may require another reader.');
    })().catch(()=>{if(currentPdf===pdf){xfa=true;toast('Form information could not be read. This PDF remains available for reading.');}});
  }
  function assertWritable(){if(signed)throw Error('This PDF already has a digital signature. Download the original to preserve it.');if(xfa)throw Error('This form needs an XFA-compatible reader.');}
  function sync(ref,value){
    values.set(ref.id,value);S.pdf.annotationStorage.setValue(ref.id,{value});
    const node=widgets.get(ref.id);
    if(node?.isConnected){
      if(node.type==='checkbox'||node.type==='radio')node.checked=!!value;
      else if(node.tagName==='SELECT'){const list=Array.isArray(value)?value:[value];for(const opt of node.options)opt.selected=list.includes(opt.value);}
      else if(node.value!==value)node.value=value;
    }
  }
  function change(a,value){
    if(a.readOnly||signed||xfa)return;
    const group=fields[a.fieldName]||[{id:a.id,editable:true,exportValues:a.exportValue}];
    for(const ref of group){
      if(!ref.editable||ref.hidden)continue;
      let v=value;
      if(a.radioButton)v=ref.id===a.id||ref.exportValues===a.buttonValue;
      else if(a.checkBox&&ref.id!==a.id&&ref.exportValues!==a.exportValue)continue;
      sync(ref,v);
    }
    saveSoon();
  }
  function locate(node,rect,viewport){
    const [x0,y0,x1,y1]=rect;
    const a=viewport.convertToViewportPoint(x0,y1),b=viewport.convertToViewportPoint(x1,y1),c=viewport.convertToViewportPoint(x0,y0);
    const w=Math.hypot(b[0]-a[0],b[1]-a[1]),h=Math.hypot(c[0]-a[0],c[1]-a[1]);
    if(!w||!h)return;
    Object.assign(node.style,{left:a[0]+'px',top:a[1]+'px',width:w+'px',height:h+'px',transform:'matrix('+[(b[0]-a[0])/w,(b[1]-a[1])/w,(c[0]-a[0])/h,(c[1]-a[1])/h,0,0].join(',')+')'});
  }
  function safeUrl(a){try{const u=new URL(a.url);return ['https:','http:','mailto:'].includes(u.protocol)?u.href:null;}catch{return null;}}
  function makeWidget(a,p){
    const initial=values.has(a.id)?values.get(a.id):a.fieldValue;
    let node;
    if(a.fieldType==='Tx'){
      node=make(a.multiLine?'textarea':'input');if(a.password)node.type='password';if(a.maxLen>0)node.maxLength=a.maxLen;
      node.value=initial||'';node.addEventListener('input',()=>change(a,node.value));
    }else if(a.checkBox||a.radioButton){
      node=make('input');node.type=a.radioButton?'radio':'checkbox';if(a.radioButton)node.name='pw-'+a.fieldName;
      node.checked=typeof initial==='boolean'?initial:initial===(a.buttonValue||a.exportValue);
      node.addEventListener('change',()=>change(a,node.checked));
    }else if(a.fieldType==='Ch'){
      const editableCombo=a.combo&&!!(a.fieldFlags&(1<<18));
      if(editableCombo){
        node=make('input');const list=make('datalist');list.id='pw-opt-'+a.id;
        for(const opt of a.options||[]){const el=make('option',opt.displayValue);el.value=opt.exportValue;list.append(el);}
        node.setAttribute('list',list.id);node.value=Array.isArray(initial)?initial[0]||'':initial||'';node._pwOptions=list;
        node.oninput=()=>change(a,node.value);
      }else{
        node=make('select');node.multiple=!!a.multiSelect;
        if(!a.combo)node.size=Math.max(2,Math.min(8,a.options?.length||2));
        const selected=Array.isArray(initial)?initial:[initial];
        for(const opt of a.options||[]){const item=make('option',opt.displayValue);item.value=opt.exportValue;item.selected=selected.includes(item.value);node.append(item);}
        if(!selected.some(x=>[...node.options].some(o=>o.value===x)))node.selectedIndex=-1;
        node.onchange=()=>change(a,node.multiple?[...node.selectedOptions].map(o=>o.value):node.value);
      }
    }else if(a.fieldType==='Sig'&&!signed){
      node=make('button','Add visible signature');node.onclick=()=>startSignature({page:p.n,rect:a.rect});
    }else return null;
    node.dataset.pwWidget=a.id;node.className='pwWidget';node.setAttribute('aria-label',a.alternativeText||a.fieldName||'Signature field');
    node.disabled=!!(a.readOnly||signed||xfa);if(a.required)node.setAttribute('aria-required','true');
    const fontSize=a.defaultAppearanceData?.fontSize;
    if(fontSize>0)node.style.fontSize=Math.max(6,fontSize*p.viewport.scale)+'px';
    locate(node,a.rect,p.viewport);widgets.set(a.id,node);return node;
  }
  async function gotoDest(dest,source=null){
    const pdf=S.pdf,token=++jumpToken;
    if(!pdf)return;
    try{
      if(typeof dest==='string')dest=await pdf.getDestination(dest);
      if(!Array.isArray(dest)||!dest[1]?.name)throw Error();
      const idx=Number.isInteger(dest[0])?dest[0]:await pdf.getPageIndex(dest[0]);
      if(pdf!==S.pdf||token!==jumpToken)return;
      const page=S.pages[idx];if(!page||idx<0)throw Error();
      const r=reader(),type=dest[1].name,box=page.base.viewBox;
      if(!['XYZ','Fit','FitB','FitH','FitBH','FitV','FitBV','FitR'].includes(type))throw Error();
      const finite=Number.isFinite;
      if(type==='FitR'&&(!dest.slice(2,6).every(finite)||dest.length<6||dest[4]<=dest[2]||dest[5]<=dest[3]))throw Error();
      const here=source&&r.querySelector((S.prefs.mode==='text'?'.flow-page ':'.page ')+'[data-pw-link="'+CSS.escape(source)+'"]');
      const snap={top:r.scrollTop,left:r.scrollLeft,zoom:S.zoom,fit:S.fit,mode:S.prefs.mode,pos:reading(),source,sourceTop:here?here.getBoundingClientRect().top-r.getBoundingClientRect().top:null};
      const oldPage=S.pages[Math.max(0,S.current-1)],oldRect=oldPage.el.getBoundingClientRect(),area=r.getBoundingClientRect();
      const oldPoint=oldPage.viewport.convertToPdfPoint(area.left-oldRect.left,area.top-oldRect.top);
      let x=box[0],y=box[3],z=S.zoom;
      if(type==='XYZ'){x=finite(dest[2])?dest[2]:oldPoint[0];y=finite(dest[3])?dest[3]:oldPoint[1];if(dest[4]>0)z=dest[4];}
      else if(type==='FitR'){const v=page.base.convertToViewportRectangle(dest.slice(2,6));z=Math.min((r.clientWidth-24)/Math.abs(v[2]-v[0]),(r.clientHeight-24)/Math.abs(v[3]-v[1]));x=dest[2];y=dest[5];}
      else if(type==='FitH'||type==='FitBH'){z=fitScale(page.base.width);y=finite(dest[2])?dest[2]:oldPoint[1];}
      else if(type==='FitV'||type==='FitBV'){z=(r.clientHeight-24)/page.base.height;x=finite(dest[2])?dest[2]:oldPoint[0];}
      else z=Math.min((r.clientWidth-24)/page.base.width,(r.clientHeight-24)/page.base.height);
      history.push(snap);if(history.length>80)history.shift();back.hidden=false;
      if(S.prefs.mode==='text'){
        const at=page.base.convertToViewportPoint(x,y),ratio=['Fit','FitB'].includes(type)?0:clamp(at[1]/page.base.height,0,1);
        await goFlow(idx+1,ratio);
        if(token===jumpToken&&pdf===S.pdf)r.focus({preventScroll:true});
        return;
      }
      if(pdf!==S.pdf||token!==jumpToken)return;
      z=clamp(z,.25,3);if(Math.abs(z-S.zoom)>.0001)await zoom(z);
      if(pdf!==S.pdf||token!==jumpToken)return;
      go(idx+1);const rect=page.el.getBoundingClientRect(),root=r.getBoundingClientRect();
      let v=page.viewport.convertToViewportPoint(x,y);
      if(type==='Fit'||type==='FitB')v=[0,0];
      if(type==='FitR'){const b=page.viewport.convertToViewportRectangle(dest.slice(2,6));v=[Math.min(b[0],b[2]),Math.min(b[1],b[3])];}
      r.scrollTop+=rect.top-root.top+v[1]-8;r.scrollLeft+=rect.left-root.left+v[0]-8;
      r.focus({preventScroll:true});
    }catch{if(pdf===S.pdf)toast('This PDF link has no usable destination.');}
  }
  async function goBack(){
    const snap=history.pop();if(!snap)return;
    const token=++jumpToken,pdf=S.pdf;back.hidden=!history.length;
    if(S.prefs.mode!==snap.mode)await setReadingMode(snap.mode,snap.pos);
    if(snap.mode==='pdf'&&(S.zoom!==snap.zoom||S.fit!==snap.fit))await zoom(snap.zoom,snap.fit);
    if(token!==jumpToken||pdf!==S.pdf)return;
    reader().scrollTop=snap.top;reader().scrollLeft=snap.left;
    const target=snap.source&&reader().querySelector((snap.mode==='text'?'.flow-page ':'.page ')+'[data-pw-link="'+CSS.escape(snap.source)+'"]');
    if(target&&snap.mode==='text'&&snap.sourceTop!==null)reader().scrollTop+=target.getBoundingClientRect().top-reader().getBoundingClientRect().top-snap.sourceTop;
    (target||reader()).focus({preventScroll:true});
  }
  back.onclick=goBack;
  document.addEventListener('keydown',e=>{if(e.altKey&&e.key==='ArrowLeft'&&history.length&&!document.querySelector('dialog[open]')){e.preventDefault();goBack();}});
  function linkAction(a){
    const url=safeUrl(a);if(url){window.open(url,'_blank','noopener,noreferrer');return;}
    if(a.dest)gotoDest(a.dest,a.id);
    else if(a.action==='GoBack')goBack();
    else if(['NextPage','PrevPage','FirstPage','LastPage'].includes(a.action)){
      const dest={NextPage:S.current,PrevPage:S.current-2,FirstPage:0,LastPage:S.pages.length-1}[a.action];
      gotoDest([clamp(dest,0,S.pages.length-1),{name:'XYZ'},0,null,null],a.id);
    }
  }
  function linkText(a,text){
    const words=[], [left,bottom,right,top]=a.rect;
    for(const item of text?.items||[]){
      if(!item.str?.trim()||!item.transform)continue;
      const [ax,ay,,uy,x,y]=item.transform, len=Math.hypot(ax,ay)||1;
      const cx=x+item.width*ax/(2*len),cy=y+item.width*ay/(2*len)+uy*.3;
      if(cx>=left-1&&cx<=right+1&&cy>=bottom-1&&cy<=top+1)words.push(item.str.trim());
    }
    return words.join(' ').trim();
  }
  const supportedLink=a=>a.subtype==='Link'&&(a.dest||safeUrl(a)||['GoBack','NextPage','PrevPage','FirstPage','LastPage'].includes(a.action));
  async function flowLinks(section,p,text){
    const pdf=S.pdf;
    try{
      const links=(await (await pdf.getPage(p.n)).getAnnotations({intent:'display'})).filter(supportedLink);
      if(pdf!==S.pdf||!section.isConnected||!links.length)return;
      const extra=make('details'),summary=make('summary','Page references');extra.append(summary);
      for(const [i,a] of links.entries()){
        const words=linkText(a,text),url=safeUrl(a);
        const link=make('a',words||a.contentsObj?.str||url||(typeof a.dest==='string'?a.dest:'Reference '+(i+1)));
        link.href=url||'#';link.dataset.pwLink=a.id;link.onclick=e=>{e.preventDefault();linkAction(a);};
        if(url){link.target='_blank';link.rel='noopener noreferrer';}
        const matches=[];
        if(words)for(const para of section.querySelectorAll('p,h3,figcaption')){
          for(const child of para.childNodes)if(child.nodeType===Node.TEXT_NODE){
            let from=0,pos;while((pos=child.data.indexOf(words,from))!==-1){matches.push({child,pos});from=pos+words.length;}
          }
        }
        if(matches.length===1){
          const {child,pos}=matches[0],matched=child.splitText(pos);matched.splitText(words.length);matched.replaceWith(link);
        }else{const line=make('div');line.append(link);extra.append(line);}
      }
      if(extra.children.length>1)section.append(extra);
    }catch{ /* The original PDF remains available for malformed references. */ }
  }
  function pageEvents(p){
    if(p.pwEvents)return;p.pwEvents=true;
    let down=null;
    p.el.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||e.buttons)return;const xy=point(p,e);p.el.classList.toggle('pwHover',S.tool==='select'&&p.pwLinks?.some(a=>xy[0]>=a.rect[0]&&xy[0]<=a.rect[2]&&xy[1]>=a.rect[1]&&xy[1]<=a.rect[3]));});
    p.el.addEventListener('pointerdown',e=>{down=e.button===0?[e.clientX,e.clientY]:null;},true);
    p.el.addEventListener('click',e=>{
      if(e.target.closest('.pwWidget,.pwLink,button')||!down||Math.hypot(e.clientX-down[0],e.clientY-down[1])>5)return;
      down=null;if(S.tool!=='select')return;
      const pos=point(p,e);
      if(placement){place(placement,p.n,defaultRect(p,pos));placement=null;document.body.classList.remove('pwPlacing');e.preventDefault();return;}
      if(getSelection()&&!getSelection().isCollapsed)return;
      const a=p.pwLinks?.find(link=>pos[0]>=link.rect[0]&&pos[0]<=link.rect[2]&&pos[1]>=link.rect[1]&&pos[1]<=link.rect[3]);
      if(a)linkAction(a);
    });
  }
  function release(p){for(const node of p.el.querySelectorAll('[data-pw-widget]'))if(widgets.get(node.dataset.pwWidget)===node)widgets.delete(node.dataset.pwWidget);}
  async function render(p){
    const pdf=S.pdf,viewport=p.viewport;await ready;
    if(pdf!==S.pdf||!p.rendered||p.viewport!==viewport)return;
    try{
      const annotations=await (await pdf.getPage(p.n)).getAnnotations({intent:'display'});
      if(pdf!==S.pdf||!p.rendered||p.viewport!==viewport)return;
      release(p);p.el.querySelector('.pwLayer')?.remove();const layer=make('div');layer.className='pwLayer';p.el.append(layer);p.pwLinks=[];pageEvents(p);
      for(const a of annotations){
        if(a.hidden||a.noView||!Array.isArray(a.rect))continue;
        if(supportedLink(a)){
          const link=make('a');link.className='pwLink';link.href=safeUrl(a)||'#';link.dataset.pwLink=a.id;
          link.setAttribute('aria-label',a.contentsObj?.str||a.titleObj?.str||linkText(a,p.text)||safeUrl(a)||'Follow PDF reference');link.title=link.getAttribute('aria-label');
          if(safeUrl(a)){link.target='_blank';link.rel='noopener noreferrer';}
          link.onclick=e=>{e.preventDefault();linkAction(a);};locate(link,a.rect,viewport);layer.append(link);p.pwLinks.push(a);
        }else if(a.subtype==='Widget'){
          const node=makeWidget(a,p);if(node){layer.append(node);if(node._pwOptions)layer.append(node._pwOptions);}
        }
      }
      paintSignatures(p);
    }catch{ /* A malformed widget must not prevent the rest of the page from rendering. */ }
  }
  function toCanvas(sig){
    const c=make('canvas');c.width=720;c.height=192;const ctx=c.getContext('2d');ctx.strokeStyle=ctx.fillStyle='#17213a';
    if(sig.text){ctx.font='italic 92px Georgia, serif';ctx.textBaseline='middle';ctx.fillText(sig.text,10,96,700);}
    else{ctx.lineWidth=5;ctx.lineCap=ctx.lineJoin='round';for(const line of sig.lines||[]){if(!line.length)continue;ctx.beginPath();ctx.moveTo(line[0][0]*720,line[0][1]*192);for(const xy of line.slice(1))ctx.lineTo(xy[0]*720,xy[1]*192);if(line.length===1)ctx.lineTo(line[0][0]*720+.1,line[0][1]*192);ctx.stroke();}}
    return c;
  }
  function paintSignatures(p){
    const layer=p.el.querySelector('.pwLayer');if(!layer)return;
    layer.querySelectorAll('img').forEach(n=>n.remove());
    for(const sig of signatures.filter(s=>s.page===p.n)){const img=make('img');img.alt='Visible signature';img.src=toCanvas(sig).toDataURL();locate(img,sig.rect,p.viewport);layer.append(img);}
  }
  function defaultRect(p,pt){const [x0,y0,x1,y1]=p.base.viewBox,w=Math.min((x1-x0)*.38,200),h=w*192/720;const x=clamp(pt[0],x0,x1-w),y=clamp(pt[1]-h,y0,y1-h);return [x,y,x+w,y+h];}
  function place(sig,n,rect){signatures.push({...sig,page:n,rect:[...rect]});paintSignatures(S.pages[n-1]);save();toast('Signature placed. Save a completed PDF to share it.');}
  let strokes=[],drawing=false;
  const canvas=$id('pwCanvas');
  function pad(){const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(toCanvas({lines:strokes}),0,0);}
  function sample(e){const r=canvas.getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];}
  canvas.onpointerdown=e=>{if(e.button!==0||strokes.length>=100)return;e.preventDefault();drawing=true;canvas.setPointerCapture(e.pointerId);strokes.push([sample(e)]);pad();};
  canvas.onpointermove=e=>{if(drawing&&strokes.at(-1).length<2000){strokes.at(-1).push(sample(e));pad();}};
  canvas.onpointerup=canvas.onpointercancel=()=>{drawing=false;};
  $id('pwClear').onclick=()=>{strokes=[];pad();};
  $id('pwMethod').onchange=()=>{const typed=$id('pwMethod').value==='type';$id('pwNameLabel').hidden=!typed;$id('pwPad').hidden=typed;};
  function startSignature(slot){signatureSlot=slot;strokes=[];$id('pwName').value='';pad();$id('pwChoose').textContent=slot?'Place in this signature field':'Choose a place on the page';$id('pwCenter').hidden=!!slot;signer.showModal();}
  async function commitSignature(choose){
    const sig=$id('pwMethod').value==='type'?{text:$id('pwName').value.trim()}:{lines:strokes};
    if(!sig.text&&!sig.lines?.some(line=>line.length))return toast('Enter a name or draw a signature first.');
    signer.close();if(S.prefs.mode==='text')await setReadingMode('pdf');setTool('select');
    if(signatureSlot){place(sig,signatureSlot.page,signatureSlot.rect);signatureSlot=null;return;}
    if(choose){placement=sig;document.body.classList.add('pwPlacing');toast('Click or tap the signature position. Escape cancels.');return;}
    const pos=reading(),p=S.pages[pos.page-1];place(sig,p.n,defaultRect(p,p.viewport.convertToPdfPoint(p.viewport.width*.16,p.viewport.height*pos.ratio)));
  }
  $id('pwChoose').onclick=()=>commitSignature(true);$id('pwCenter').onclick=()=>commitSignature(false);$id('pwCancel').onclick=()=>signer.close();
  document.addEventListener('keydown',e=>{if(placement&&e.key==='Escape'){placement=null;document.body.classList.remove('pwPlacing');}});
  async function pdfDocument(){
    await ready;assertWritable();const pdf=S.pdf,bytes=S.bytes;
    // Check the actual signature dictionaries on every export, including certificate and timestamp signatures.
    let doc=await PDFLib.PDFDocument.load(bytes,{updateMetadata:false});
    if(hasSignature(doc))throw Error('Saving would affect an existing digital signature. Download the original PDF.');
    if(values.size){const updated=await pdf.saveDocument();doc=await PDFLib.PDFDocument.load(updated,{updateMetadata:false});}
    if(pdf!==S.pdf)throw Error('The open PDF changed. Try saving again.');
    for(const sig of signatures){const img=await doc.embedPng(toCanvas(sig).toDataURL());const [x,y,x1,y1]=sig.rect;doc.getPage(sig.page-1).drawImage(img,{x,y,width:x1-x,height:y1-y});}
    return doc;
  }
  async function show(){
    if(!S.pdf)return toast('Open a PDF first.');await ready;$id('menuDialog').close();
    const list=$id('pwFields');list.replaceChildren();const inputs=[];
    for(const [name,group] of Object.entries(fields))for(const ref of group){
      if(!['text','checkbox','radiobutton','combobox','listbox','signature'].includes(ref.type)||ref.hidden||ref.page<0)continue;
      inputs.push(ref);const opt=make('option',name+' · page '+(ref.page+1)+(ref.editable===false?' · read only':''));opt.value=String(inputs.length-1);list.append(opt);
    }
    const blocked=signed||xfa;$id('pwInfo').textContent=signed?'This PDF is digitally signed. Download its original to preserve the signature.':xfa?'This form requires an XFA-compatible reader.':inputs.length?'Fill the highlighted fields on their original pages, then save a completed copy.':'This PDF has no supported fillable fields. You can still add a visible signature.';
    if(scripted&&!blocked)$id('pwInfo').textContent+=' This form contains actions. Automatic calculations, validation and submission may require another reader.';
    $id('pwFieldLabel').hidden=$id('pwGo').hidden=!inputs.length||blocked;
    $id('pwSave').disabled=$id('pwSign').disabled=blocked;$id('pwRemove').disabled=blocked||!signatures.length;
    $id('pwGo').onclick=async()=>{const ref=inputs[+list.value];if(!ref)return;dialog.close();if(S.prefs.mode==='text')await setReadingMode('pdf');go(ref.page+1);setTool('select');for(let i=0;i<40;i++){const node=widgets.get(ref.id);if(node?.isConnected){node.scrollIntoView({block:'center'});node.focus({preventScroll:true});return;}await new Promise(r=>setTimeout(r,50));}};
    dialog.showModal();
  }
  menu.onclick=show;$id('pwDone').onclick=()=>dialog.close();$id('pwSign').onclick=()=>{dialog.close();startSignature(null);};
  $id('pwRemove').onclick=()=>{const last=signatures.pop();if(last)paintSignatures(S.pages[last.page-1]);save();dialog.close();};
  $id('pwSave').onclick=async()=>{try{const doc=await pdfDocument();download(await doc.save({updateFieldAppearances:false}),'application/pdf',S.name.replace(/\.pdf$/i,'')+'-completed.pdf');dialog.close();toast('Completed PDF exported.');}catch(e){toast('Could not save PDF: '+e.message);}};
  return {open,render,release,state,document:pdfDocument,gotoDest,flowLinks};
})();

