// Type 3 glyphs have an advance but paint nothing. ToUnicode gives every
// character an explicit mapping, including scripts absent from standard PDF fonts.
function addSearchText(doc,lib,page,viewport,words) {
  const usable=words.filter(w=>typeof w.text==='string' && w.text.trim() &&
    [w.x,w.y,w.width,w.height].every(Number.isFinite) && w.width>0 && w.height>0);
  if(!usable.length)return 0;
  const chars=[...new Set(usable.flatMap(w=>[...w.text]))];
  const ctx=doc.context, codes=new Map(), fonts=[];
  const glyph=ctx.register(ctx.flateStream('1000 0 d0\n'));
  const hex=n=>n.toString(16).padStart(2,'0');
  for(let start=0;start<chars.length;start+=255){
    const group=chars.slice(start,start+255),differences=[1],charProcs={},lines=[];
    group.forEach((ch,i)=>{
      const code=i+1,id='g'+code;
      codes.set(ch,{font:fonts.length,code});differences.push(id);charProcs[id]=glyph;
      const utf16=Array.from({length:ch.length},(_,j)=>ch.charCodeAt(j).toString(16).padStart(4,'0')).join('');
      lines.push('<'+hex(code)+'> <'+utf16+'>');
    });
    const cmap=['/CIDInit /ProcSet findresource begin','12 dict begin','begincmap',
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
      '/CMapName /FreeDFUnicode def','/CMapType 2 def','1 begincodespacerange','<01> <ff>','endcodespacerange'];
    for(let i=0;i<lines.length;i+=100){
      const part=lines.slice(i,i+100);cmap.push(part.length+' beginbfchar',...part,'endbfchar');
    }
    cmap.push('endcmap','CMapName currentdict /CMap defineresource pop','end','end');
    const font=ctx.register(ctx.obj({Type:'Font',Subtype:'Type3',FontBBox:[0,-200,1000,800],
      FontMatrix:[.001,0,0,.001,0,0],CharProcs:charProcs,Encoding:{Type:'Encoding',Differences:differences},
      FirstChar:1,LastChar:group.length,Widths:group.map(()=>1000),Resources:{},ToUnicode:ctx.register(ctx.flateStream(cmap.join('\n')))}));
    fonts.push(page.node.newFontDictionary('FreeDFText',font));
  }
  const op=lib,ops=[op.pushGraphicsState(),op.beginText(),op.setTextRenderingMode(3)];
  for(const word of usable){
    const letters=[...word.text],x=word.x*viewport.width,y=(word.y+word.height*.8)*viewport.height;
    const a=viewport.convertToPdfPoint(x,y);
    const b=viewport.convertToPdfPoint(x+word.width*viewport.width/letters.length,y);
    const c=viewport.convertToPdfPoint(x,y-word.height*viewport.height);
    ops.push(op.setTextMatrix(b[0]-a[0],b[1]-a[1],c[0]-a[0],c[1]-a[1],a[0],a[1]));
    let last=-1,encoded='';
    const flush=()=>{if(encoded)ops.push(op.showText(lib.PDFHexString.of(encoded)));encoded=''};
    for(const letter of letters){
      const {font,code}=codes.get(letter);
      if(font!==last){flush();ops.push(op.setFontAndSize(fonts[font],1));last=font}
      encoded+=hex(code);
    }
    flush();
  }
  ops.push(op.endText(),op.popGraphicsState());
  for(let i=0;i<ops.length;i+=2000)page.pushOperators(...ops.slice(i,i+2000));
  page.node.set(lib.PDFName.of('FreeDFSearchText'),lib.PDFBool.True);
  return usable.length;
}

// Some scans already have a short digital header. Compare both text and
// position so another occurrence elsewhere on the page stays searchable.
function omitExistingSearchWords(words,content,v){
  const boxes=[];
  for(const item of content.items){
    if(!item.str?.trim() || !item.transform || !item.width)continue;
    const t=item.transform, p=v.convertToViewportPoint(t[4],t[5]), h=Math.hypot(t[2],t[3]);
    const axis=Math.hypot(t[0],t[1])||1;
    const q=v.convertToViewportPoint(t[4]+item.width*t[0]/axis,t[5]+item.width*t[1]/axis);
    for(const match of item.str.matchAll(/\S+/gu)){
      const r=(match.index+match[0].length/2)/item.str.length;
      boxes.push({text:match[0],x:p[0]+(q[0]-p[0])*r,y:p[1]+(q[1]-p[1])*r,h});
    }
  }
  return words.filter(w=>!boxes.some(b=>b.text===w.text && Math.abs(b.x-(w.x+w.width/2)*v.width)<=Math.max(2,w.width*v.width*.65) && Math.abs(b.y-(w.y+w.height*.8)*v.height)<=Math.max(3,b.h,w.height*v.height)));
}

if(typeof module!=='undefined'&&module.exports)module.exports={addSearchText,omitExistingSearchWords};
if(typeof document!=='undefined'){
  const saveSearchButton=$('#exportSearchPdf'),dialog=$('#searchPdfDialog'),label=$('#searchPdfProgress');
  let controller=null;
  $('#cancelSearchPdf').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>controller?.abort());
  saveSearchButton.onclick=async()=>{
    if(!S.pdf)return toast('Open a PDF first.');
    if(controller)return;
    const run=new AbortController();controller=run;
    const pdf=S.pdf,name=S.name,docId=S.id,pages=S.pages.slice();
    let ownBook=false;
    const check=()=>{run.signal.throwIfAborted();if(S.pdf!==pdf)throw Error('The open PDF changed.')};
    $('#menuDialog').close();dialog.showModal();
    try{
      label.textContent='Checking the document…';
      const doc=await PAPERWORK.document(),output=doc.getPages();
      const pending=[];
      let totalWords=0,blank=0;
      for(const p of pages){
        check();label.textContent='Checking page '+p.n+' of '+pages.length+'…';
        if(output[p.n-1].node.get(PDFLib.PDFName.of('FreeDFSearchText'))===PDFLib.PDFBool.True)continue;
        p.proxy??=await pdf.getPage(p.n);
        const content=p.text||await p.proxy.getTextContent();
        if(!await scanReading.usableText(p,content))pending.push({p,content});
        if(p.n%8===0)await new Promise(r=>setTimeout(r,0));
      }
      for(const [i,{p,content}] of pending.entries()){
        check();
        let result=await cachedOcr(p,docId);
        if(!result){
          if(!scanReading.processingBook()){
            ownBook=true;scanReading.requestBook(p.n);
          }
          while(!result){
            check();
            const fault=scanReading.bookFault();
            if(fault)throw Error(fault);
            label.textContent='Recognizing scanned page '+p.n+' of '+pages.length+' · '+i+' of '+pending.length+' scan pages processed.';
            await new Promise(r=>setTimeout(r,400));check();
            result=await cachedOcr(p,docId);
            if(!result&&!scanReading.processingBook())throw Error('Recognition stopped before page '+p.n+'. Completed pages are saved for the next export.');
          }
        }
        const v=p.proxy.getViewport({scale:1});
        totalWords+=addSearchText(doc,PDFLib,output[p.n-1],v,omitExistingSearchWords(result.words,content,v));
        if(!result.words.length)blank++;
        label.textContent='Prepared scanned page '+(i+1)+' of '+pending.length+'…';
        await new Promise(r=>setTimeout(r,0));
      }
      check();label.textContent='Saving searchable PDF…';
      const bytes=await doc.save({updateFieldAppearances:false});check();
      download(bytes,'application/pdf',name.replace(/\.pdf$/i,'')+'-searchable.pdf');
      toast('Searchable PDF saved. '+totalWords+' recognized words added.'+(blank?' '+blank+' page(s) had no readable words.':''));
    }catch(error){if(!run.signal.aborted)toast(error.message)}
    finally{if(ownBook&&S.pdf===pdf&&scanReading.processingBook())scanReading.endBook();controller=null;if(dialog.open)dialog.close()}
  };
}

