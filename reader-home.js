let homeRender=0,homeExpected=null;
async function renderHomeRecents(docs){
  const revision=++homeRender;
  const recent=docs.slice().sort((a,b)=>b.updated-a.updated).slice(0,5);
  const rows=await Promise.all(recent.map(async doc=>{
    let local=null;
    try{local=JSON.parse(localStorage.getItem('df-state-'+doc.id)||'null')}catch{}
    const stored=await get('states',doc.id).catch(()=>null);
    const saved=stored&&(!local||stored.updated>local.updated)?stored:local;
    const page=doc.id===S.id?reading().page:clamp(Number(saved?.reading?.page)||1,1,doc.pages||1);
    const row=el('button','home-row'),label=el('span'),action=doc.blob||doc.id===S.id?'Resume':'Choose file';
    row.type='button';label.append(el('strong','',doc.name),el('small','','Page '+page+' of '+doc.pages));
    row.append(label,el('span','home-action',action));
    row.onclick=()=>{
      if(doc.id===S.id){dismissReaderHome();return}
      if(doc.blob){loadFile(new File([doc.blob],doc.name,{type:'application/pdf'}));return}
      homeExpected=doc;
      const message=$('#homeReopenStatus');
      message.hidden=false;message.textContent='Choose '+doc.name+' from your device to resume on page '+page+'.';
      $('#homeReopenFile').click();
    };
    return row;
  }));
  if(revision!==homeRender)return;
  $('#homeRecents').replaceChildren(...rows);$('#homeRecent').hidden=!rows.length;
}
$('#homeReopenFile').onchange=async event=>{
  const file=event.target.files[0],expected=homeExpected;event.target.value='';
  if(!file||!expected)return;
  try{
    const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    const id=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    if(id!==expected.id){$('#homeReopenStatus').textContent='That file has different contents. Choose the original '+expected.name+' to restore its place.';return}
    await loadFile(file);
  }catch{toast('Could not reopen this file. Choose it again from your device.')}
};

const homePane=$('#welcome'),homeParent=homePane.parentNode;
const homeOverlay=$('#readerHomeDialog');
function dismissReaderHome(){
  if(homeOverlay.open)homeOverlay.close();
  if(homePane.parentNode===homeOverlay){
    homePane.hidden=Boolean(S.pdf);
    homeParent.insertBefore(homePane,$('#pages'));
  }
}
homeOverlay.addEventListener('close',dismissReaderHome);
$('#homeBack').onclick=dismissReaderHome;
async function openReaderHome(){
  if(!S.pdf){homePane.hidden=false;$('#welcomeOpen').focus();return}
  if(homeOverlay.open || S.loading)return;
  homeOverlay.append(homePane);homePane.hidden=false;
  homeOverlay.showModal();$('#homeBack').focus();
  try{const docs=await transaction('docs','readonly',s=>s.getAll());await renderHomeRecents(docs||[])}catch{}
}

$('#gardenSample').onclick=async()=>{
  try{
    const bytes=Uint8Array.from(atob('__GARDEN_SAMPLE_B64__'),ch=>ch.charCodeAt(0));
    await loadFile(new File([bytes],'Garden workday.pdf',{type:'application/pdf'}));
  }catch{toast('The sample could not be opened.')}
};
