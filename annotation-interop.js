// PDF markup uses PDF user-space coordinates throughout, including cropped or rotated pages.
const AnnotationInterop = (() => {
  const ownedName = 'FreeDF-';
  const key = (lib, name) => lib.PDFName.of(name);
  const number = obj => obj?.asNumber?.();
  const text = obj => obj?.decodeText?.() ?? '';
  function value(dict, lib, name) { return dict.lookup(key(lib, name)); }
  function numbers(array) {
    if (!array?.asArray) return [];
    return array.asArray().map((_, i) => number(array.lookup(i)));
  }
  function fromPdfColor(components, fallback) {
    let c = components;
    if (c.some(n => !Number.isFinite(n))) return fallback;
    if (c.length === 1) c = [c[0], c[0], c[0]];
    if (c.length === 4) c = c.slice(0, 3).map(n => 1 - Math.min(1, n + components[3]));
    return c.length === 3 ? '#' + c.map(n => Math.round(Math.max(0,Math.min(1,n))*255).toString(16).padStart(2,'0')).join('') : fallback;
  }
  function toMark(dict, lib, page, ref, ids) {
    const subtype = text(value(dict, lib, 'Subtype'));
    if (subtype !== 'Highlight' && subtype !== 'Text') return null;
    // Keep replies, locked annotations, read-only marks and hidden content in their original form.
    const flags = number(value(dict, lib,'F')) || 0;
    if (value(dict, lib, 'IRT') || (flags & (1|2|32|64|128|512))) return null;
    const rect = numbers(value(dict,lib,'Rect'));
    if (rect.length !== 4 || !rect.every(Number.isFinite)) return null;
    const nativeKey = ref.objectNumber + 'R' + (ref.generationNumber || '');
    const nm = text(value(dict,lib,'NM'));
    let id = nm.startsWith(ownedName) ? nm.slice(ownedName.length) : '';
    if (!/^[A-Za-z0-9_-]{1,95}$/.test(id) || ids.has(id)) id = 'native-' + page + '-' + nativeKey;
    ids.add(id);
    const mark = {id, nativeKey, page, created:0, type:subtype === 'Highlight'?'highlight':'note',
      color:fromPdfColor(numbers(value(dict,lib,'C')),'#eebd49'),
      opacity:number(value(dict,lib,'CA')) ?? (subtype==='Highlight'?.32:1)};
    const contents = text(value(dict,lib,'Contents'));
    if (subtype === 'Text') {
      mark.point = [Math.min(rect[0],rect[2]), Math.max(rect[1],rect[3])];
      mark.text = contents;
    } else {
      const coords = numbers(value(dict,lib,'QuadPoints'));
      if (!coords.length || coords.length%8 || !coords.every(Number.isFinite)) return null;
      mark.comment = contents;
      mark.quads = [];
      for (let i=0;i<coords.length;i+=8) {
        const points = [0,2,4,6].map(j => [coords[i+j],coords[i+j+1]]);
        // Adobe's common Z order crosses edges 1→2 and 3→0; some producers already use polygon order.
        const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
        const [a,b,c,d]=points;
        if (cross(b,c,d)*cross(b,c,a)<0 && cross(d,a,b)*cross(d,a,c)<0) mark.quads.push([a,b,d,c]);
        else mark.quads.push(points);
      }
    }
    return mark;
  }
  function inspect(doc, lib) {
    const entries=[], ids=new Set();
    for(const [index,page] of doc.getPages().entries()) {
      const arr=page.node.Annots();
      if(!arr)continue;
      for(let i=0;i<arr.size();i++){
        const ref=arr.get(i);
        if(!(ref instanceof lib.PDFRef))continue;
        const dict=doc.context.lookup(ref);
        if(!(dict instanceof lib.PDFDict))continue;
        const mark=toMark(dict,lib,index+1,ref,ids);
        if(mark)entries.push({ref,dict,mark,page});
      }
    }
    return entries;
  }
  async function read(pdf,bytes,lib,pdfjs) {
    // Avoid a second parse for documents that contain no editable PDF markup.
    if (pdf.getAnnotationsByType) {
      try {
        const found = await pdf.getAnnotationsByType(new Set([pdfjs.AnnotationType.TEXT,pdfjs.AnnotationType.HIGHLIGHT]),new Set());
        if (!found?.length) return [];
      } catch { /* Older PDF.js builds may not support the enumeration. */ }
    }
    try { return inspect(await lib.PDFDocument.load(bytes,{updateMetadata:false}),lib).map(e=>e.mark); }
    catch { return []; } // PDF.js can still display password-protected and repaired files.
  }
  async function paintFilter(page, native, pdfjs, annotationMode) {
    const ids = native?.get(page.n);
    if(!ids?.size)return undefined;
    if(page.nativeFilter && page.nativeMode===annotationMode)return page.nativeFilter;
    const list=await page.proxy.getOperatorList({annotationMode});
    const skip=new Set();let ignoring=false;
    for(let i=0;i<list.fnArray.length;i++){
      const op=list.fnArray[i];
      if(op===pdfjs.OPS.beginAnnotation)ignoring=ids.has(list.argsArray[i]?.[0]);
      if(ignoring)skip.add(i);
      if(op===pdfjs.OPS.endAnnotation)ignoring=false;
    }
    page.nativeMode=annotationMode;
    return page.nativeFilter=i=>!skip.has(i);
  }
  function removedEntries(doc,lib,entries) {
    const removed=new Set(entries.map(e=>e.ref.toString()));
    for(const page of doc.getPages()){
      const annots=page.node.Annots();
      if(!annots)continue;
      // The Popup and IRT dictionaries can occur before their parents.
      let changed=true;
      while(changed){
        changed=false;
        for(const ref of annots.asArray()){
          if(removed.has(ref.toString()))continue;
          const item=doc.context.lookup(ref);
          if(!(item instanceof lib.PDFDict))continue;
          if(['Parent','IRT'].some(k=>removed.has(item.get(key(lib,k))?.toString()))){
            removed.add(ref.toString());changed=true;
          }
        }
      }
      for(let i=annots.size()-1;i>=0;i--)if(removed.has(annots.get(i).toString()))annots.remove(i);
    }
  }
  function strip(doc,lib,managed){removedEntries(doc,lib,inspect(doc,lib).filter(e=>!managed || managed.get(e.mark.page)?.has(e.mark.nativeKey)));}
  function color(mark){return mark.color.match(/[a-f\d]{2}/gi).map(n=>parseInt(n,16)/255);}
  function appearance(doc,lib,mark,rect) {
    const [x,y,x1,y1]=rect;const w=x1-x,h=y1-y;
    const num=x=>lib.PDFNumber.of(x).toString();
    const rgb=color(mark).map(num).join(' ');
    const alpha=mark.opacity??(mark.type==='highlight'?.32:1);
    let commands='q /GS gs '+rgb+' rg\n';
    if(mark.type==='highlight'){
      for(const q of mark.quads)commands+=q.map(([px,py],i)=>num(px-x)+' '+num(py-y)+(i?' l':' m')).join(' ')+' h f\n';
    }else{
      commands+=`0 0 ${num(w)} ${num(h)} re f 0.22 0.18 0.08 RG 0.8 w 1 1 ${num(w-2)} ${num(h-2)} re S `;
      for(const frac of [.35,.52,.69])commands+=` ${num(w*.22)} ${num(h*frac)} m ${num(w*.78)} ${num(h*frac)} l S`;
    }
    return doc.context.register(doc.context.flateStream(commands+' Q',{
      Type:'XObject',Subtype:'Form',BBox:[0,0,w,h],
      Resources:{ExtGState:{GS:{Type:'ExtGState',ca:alpha,CA:alpha,BM:mark.type==='highlight'?'Multiply':'Normal'}}}
    }));
  }
  function writeMark(doc,lib,mark,existing) {
    const ctx=doc.context,page=doc.getPages()[mark.page-1];
    if(!page)throw Error('The marked page is unavailable.');
    const dict=existing?.dict ?? ctx.obj({Type:'Annot',Subtype:mark.type==='highlight'?'Highlight':'Text',P:page.ref,F:4});
    const set=(name,v)=>dict.set(key(lib,name),v);
    const previous=existing?.mark;
    const contents=mark.type==='note' ? (mark.text||'') : (mark.comment||'');
    const before=previous?.type==='note' ? previous.text : previous?.comment;
    const geometry=mark.type==='note'?mark.point:mark.quads;
    const geometryChanged=!previous || JSON.stringify(geometry)!==JSON.stringify(mark.type==='note'?previous.point:previous.quads);
    const styleChanged=!previous || mark.color!==previous.color || mark.opacity!==previous.opacity;
    if(previous && !geometryChanged && !styleChanged && before===contents)return;
    if(!previous){
      set('NM',lib.PDFHexString.fromText(ownedName+mark.id));set('T',lib.PDFHexString.fromText('Free DF Reader'));
      if(mark.type==='note')set('Name',key(lib,'Comment'));
    }
    if(!previous || before!==contents){set('Contents',lib.PDFHexString.fromText(contents));dict.delete(key(lib,'RC'));}
    set('M',lib.PDFString.fromDate(new Date()));
    if(geometryChanged || styleChanged){
      let rect;
      if(mark.type==='highlight'){
        let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
        for(const quad of mark.quads)for(const [x,y] of quad){xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y);}
        rect=[xmin,ymin,xmax,ymax];
        if(geometryChanged)set('QuadPoints',ctx.obj(mark.quads.flatMap(q=>[...q[0],...q[1],...q[3],...q[2]])));
      }else if(previous && !geometryChanged)rect=numbers(value(dict,lib,'Rect'));
      else{const [x,y]=mark.point;rect=[x,y-18,x+18,y];}
      if(rect.some(n=>!Number.isFinite(n)) || rect[0]>=rect[2] || rect[1]>=rect[3])throw Error('A mark has an empty or invalid boundary.');
      set('Rect',ctx.obj(rect));set('C',ctx.obj(color(mark)));set('CA',lib.PDFNumber.of(mark.opacity??(mark.type==='highlight'?.32:1)));
      set('AP',ctx.obj({N:appearance(doc,lib,mark,rect)}));
    }
    if(!previous)page.node.addAnnot(ctx.register(dict));
  }
  function write(doc,lib,marks,managed) {
    const existing=inspect(doc,lib);
    const byKey=new Map(existing.map(e=>[e.mark.page+':'+e.mark.nativeKey,e]));
    const byName=new Map(existing.filter(e=>text(value(e.dict,lib,'NM')).startsWith(ownedName)).map(e=>[e.mark.page+':'+e.mark.id,e]));
    const used=new Set();
    for(const mark of marks){
      if(mark.type!=='note' && mark.type!=='highlight')continue;
      const entry=mark.nativeKey ? byKey.get(mark.page+':'+mark.nativeKey) : byName.get(mark.page+':'+mark.id);
      if(entry && entry.mark.type!==mark.type)throw Error('A PDF comment no longer matches its source.');
      writeMark(doc,lib,mark,entry);if(entry)used.add(entry);
    }
    removedEntries(doc,lib,existing.filter(e=>!used.has(e) && (!managed || managed.get(e.mark.page)?.has(e.mark.nativeKey))));
  }
  function sources(marks){
    const byPage=new Map();
    for(const mark of marks){if(!byPage.has(mark.page))byPage.set(mark.page,new Set());byPage.get(mark.page).add(mark.nativeKey);}
    return byPage;
  }
  return {inspect,read,write,strip,sources,paintFilter};
})();
if(typeof module!=='undefined' && module.exports)module.exports=AnnotationInterop;

