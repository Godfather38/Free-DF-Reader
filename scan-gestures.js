/* Replay the first selection on a scanned page once OCR supplies word boxes. */
const scanGestures = (() => {
  let active;
  function cancel() {
    if (active) clearTimeout(active.timer);
    active = null;
  }
  function point(event, page) {
    const rect = page.el.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }
  function nearest(words, page, pos) {
    const rect = page.el.getBoundingClientRect();
    const x = rect.left + pos[0] * rect.width, y = rect.top + pos[1] * rect.height;
    let best = null, distance = Infinity;
    for (const word of words) {
      const box = word.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const dx = Math.max(0, box.left - x, x - box.right);
      const dy = Math.max(0, box.top - y, y - box.bottom);
      const score = dx * dx + 4 * dy * dy;
      if (score < distance && dx <= box.height && dy <= box.height / 2) {
        best = word; distance = score;
      }
    }
    return best;
  }
  function characterBoundary(span,x) {
    const text=span.firstChild, range=document.createRange();
    let nearest=0, distance=Infinity;
    // Measure the rendered carets, including the horizontal OCR scale.
    for(let offset=0;offset<=text.length;offset++){
      range.setStart(text,offset);range.collapse(true);
      const box=range.getBoundingClientRect(),delta=Math.abs(box.left-x);
      if(delta<distance){distance=delta;nearest=offset;}
    }
    return nearest;
  }
  function cachedEnd(g,e){
    const span=document.elementFromPoint(e.clientX,e.clientY)?.closest('.scanSelection span');
    if(!span || !span.closest('#pages,.page') || !g.page.el.contains(span))return false;
    getSelection().setBaseAndExtent(g.anchor.firstChild,g.offset,span.firstChild,characterBoundary(span,e.clientX));
    return true;
  }
  function replay(g) {
    if (active !== g || !g.ready || !g.ended || !g.page.el.isConnected || S.tool !== g.tool) return;
    const words = [...g.page.el.querySelectorAll('.scanSelection span')];
    const first = nearest(words,g.page,g.start), last = nearest(words,g.page,g.end);
    cancel();
    if (!first || !last) return;
    const forward = first === last || Boolean(first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING);
    const selection = getSelection();
    selection.setBaseAndExtent(first.firstChild,forward ? 0 : first.firstChild.length,
                               last.firstChild,forward ? last.firstChild.length : 0);
    if (g.tool !== 'select') captureSelection(g.tool);
  }
  async function recognize(g) {
    if (g.started || active !== g) return;
    g.started = true;
    try {
      await scanReading.recognizeForSelection(g.page);
      if (active !== g) return;
      await paintScanSelection(g.page);
      g.ready = true;
      replay(g);
    } catch(error) {
      if(active!==g)return;
      cancel();
      if(error.name!=='AbortError')toast(error.message);
    }
  }
  document.addEventListener('pointerdown',cancel,true);
  document.addEventListener('scroll',e=>{
    if(active && (e.target===document || e.target.contains?.(active.page.el)))cancel();
  },true);
  document.addEventListener('pointermove',e=>{
    const g = active;
    if (!g || e.pointerId !== g.id || g.ended) return;
    const moved = Math.hypot(e.clientX-g.x,e.clientY-g.y);
    if(g.anchor){if(moved>=2)g.dragging=true;return;}
    if (g.touch && !g.started && moved > 9) {cancel();return;}
    g.end = point(e,g.page);
    if (!g.touch && moved >= 4) recognize(g);
  },true);
  document.addEventListener('pointercancel',e=>{if(active?.id===e.pointerId)cancel();},true);
  document.addEventListener('pointerup',e=>{
    const g=active;
    if (!g || e.pointerId!==g.id) return;
    clearTimeout(g.timer);
    if(g.anchor){
      if(g.dragging && g.anchor.isConnected)cachedEnd(g,e);
      cancel();return;
    }
    if (!g.started && !g.touch && Math.hypot(e.clientX-g.x,e.clientY-g.y)>=4) recognize(g);
    if (!g.started) {cancel();return;}
    g.end=point(e,g.page);g.ended=true;replay(g);
  },true);
  function bind(page) {
    page.el.addEventListener('contextmenu',e=>{if(active?.page===page && active.touch && active.started)e.preventDefault();});
    page.el.addEventListener('pointerdown',e=>{
      if (!e.isPrimary || e.button!==0 || !['select','highlight','underline'].includes(S.tool) ||
          page.scanHasText===true) return;
      const anchor=e.target.closest('.scanSelection span');
      if(anchor && e.pointerType==='mouse' && !e.shiftKey && e.detail<2){
        active={page,id:e.pointerId,x:e.clientX,y:e.clientY,anchor,offset:characterBoundary(anchor,e.clientX)};
        return;
      }
      if (page.el.querySelector('.scanSelection') ||
          e.target.closest('a,button,input,select,textarea,[contenteditable=true],.textLayer span')) return;
      const start=point(e,page);
      const g={page,start,end:start,id:e.pointerId,x:e.clientX,y:e.clientY,touch:e.pointerType==='touch',tool:S.tool};
      active=g;
      if(g.touch)g.timer=setTimeout(()=>recognize(g),450);
    });
  }
  return {bind};
})();
