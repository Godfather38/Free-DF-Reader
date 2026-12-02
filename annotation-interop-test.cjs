const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const lib=require('pdf-lib');
const interop=require('./annotation-interop.js');
const key=lib.PDFName.of;
const text=(dict,k)=>dict.lookup(key(k))?.decodeText?.();
async function main(){
  const doc=await lib.PDFDocument.create();
  const page=doc.addPage([430,600]); page.setCropBox(25,40,340,500); page.setRotation(lib.degrees(90));
  page.drawText('A sentence for independent review.',{x:65,y:300,size:12});
  const add=dict=>{const ref=doc.context.register(doc.context.obj(dict));page.node.addAnnot(ref);return ref;};
  add({Type:'Annot',Subtype:'Link',Rect:[30,40,50,65],A:{S:'URI',URI:lib.PDFString.of('https://example.org')}});
  add({Type:'Annot',Subtype:'Text',F:128,Rect:[40,80,60,100],Contents:lib.PDFString.of('Locked source comment')});
  const originalSticky=add({Type:'Annot',Subtype:'Text',Rect:[60,180,80,200],Contents:lib.PDFHexString.fromText('Original external note'),T:lib.PDFString.of('Reviewer'),NM:lib.PDFString.of('existing-review')});
  const reply=add({Type:'Annot',Subtype:'Text',Rect:[60,180,80,200],IRT:originalSticky,Contents:lib.PDFString.of('Thread reply')});
  add({Type:'Annot',Subtype:'Popup',Rect:[70,100,180,200],Parent:originalSticky});
  doc.context.lookup(originalSticky).set(key('Popup'),page.node.Annots().get(4));
  const native=interop.inspect(doc,lib).map(e=>e.mark);
  assert.equal(native.length,1);assert.equal(native[0].text,'Original external note');
  const source=interop.sources(native);
  const highlight={id:'test-highlight',page:1,type:'highlight',color:'#ffd144',opacity:.4,
      quads:[[[65,313],[170,313],[170,298],[65,298]],[[65,290],[100,290],[100,281],[65,281]]],comment:'Check this sentence'};
  const note={id:'test-note',page:1,type:'note',color:'#e29f34',opacity:1,point:[190,260],text:'First note'};
  interop.write(doc,lib,[...native,highlight,note],source);
  interop.write(doc,lib,[...native,highlight,note],source);
  assert.equal(interop.inspect(doc,lib).length,3);
  let bytes=await doc.save({updateFieldAppearances:false});
  const folder=fs.mkdtempSync(path.join(__dirname,'.annotation-test-'));
  try {
    const initial=path.join(folder,'initial.pdf'), edited=path.join(folder,'reviewed.pdf');
    fs.writeFileSync(initial,bytes);
    if(process.env.PDFIUM_PYTHON){
      const program=`import sys,ctypes as C
import pypdfium2 as pdfium
import pypdfium2.raw as raw
doc=pdfium.PdfDocument(sys.argv[1]);page=doc[0]
def get_text(a,key):
    size=raw.FPDFAnnot_GetStringValue(a,key,None,0)
    if size<2:return ''
    buffer=(C.c_ushort*((size+1)//2))()
    raw.FPDFAnnot_GetStringValue(a,key,buffer,size)
    return bytes(buffer)[:size-2].decode('utf-16-le')
def set_text(a,value):
    b=value.encode('utf-16-le')+b'\\0\\0'
    u=(C.c_ushort*(len(b)//2)).from_buffer_copy(b)
    assert raw.FPDFAnnot_SetStringValue(a,b'Contents',u)
count=raw.FPDFPage_GetAnnotCount(page)
names=[]
for i in range(count):
    annot=raw.FPDFPage_GetAnnot(page,i)
    name=get_text(annot,b'NM')
    if name=='FreeDF-test-highlight':
        assert raw.FPDFAnnot_GetSubtype(annot)==raw.FPDF_ANNOT_HIGHLIGHT
        assert raw.FPDFAnnot_CountAttachmentPoints(annot)==2
        assert get_text(annot,b'Contents')=='Check this sentence'
        set_text(annot,'Reviewer: café — valid');names.append(name)
    if name=='FreeDF-test-note':
        assert raw.FPDFAnnot_GetSubtype(annot)==raw.FPDF_ANNOT_TEXT
        assert get_text(annot,b'Contents')=='First note'
        set_text(annot,'Independent note edit');names.append(name)
    raw.FPDFPage_CloseAnnot(annot)
assert len(names)==2
page.close();doc.save(sys.argv[2]);doc.close()`;
      const external=spawnSync(process.env.PDFIUM_PYTHON,['-c',program,initial,edited],{encoding:'utf8'});
      assert.equal(external.status,0,external.stderr);
      bytes=fs.readFileSync(edited);
    }
    if(process.env.ANNOTATION_BROWSER)await require('./annotation-browser-test.cjs')(bytes);
    const loaded=await lib.PDFDocument.load(bytes);
    const entries=interop.inspect(loaded,lib);
    const marks=entries.map(e=>e.mark);
    assert.equal(marks.length,3);
    const reviewed=marks.find(a=>a.id===highlight.id);
    assert.deepEqual(reviewed.quads,highlight.quads);assert.equal(reviewed.color,highlight.color);
    assert.deepEqual(marks.find(a=>a.id===note.id).point,note.point);
    if(process.env.PDFIUM_PYTHON){
      assert.equal(reviewed.comment,'Reviewer: café — valid');
      assert.equal(marks.find(a=>a.id===note.id).text,'Independent note edit');
    }
    const externalEntry=entries.find(e=>text(e.dict,'NM')==='existing-review');
    assert.equal(text(externalEntry.dict,'T'),'Reviewer');
    const imported=interop.sources(marks);
    const kept=marks.filter(m=>m.nativeKey!==externalEntry.mark.nativeKey);
    reviewed.comment='Final comment';reviewed.color='#ee3322';
    interop.write(loaded,lib,kept,imported);
    const annots=loaded.getPages()[0].node.Annots().asArray().map(r=>loaded.context.lookup(r));
    assert.equal(annots.filter(d=>text(d,'Subtype')==='Link').length,1);
    assert.ok(annots.some(d=>text(d,'Contents')==='Locked source comment'));
    assert.ok(!annots.some(d=>text(d,'Contents')==='Thread reply'));
    assert.ok(!annots.some(d=>text(d,'Subtype')==='Popup'));
    const finalDoc=await lib.PDFDocument.load(await loaded.save());
    assert.equal(interop.inspect(finalDoc,lib).length,2);
    assert.equal(interop.inspect(finalDoc,lib).find(e=>e.mark.type==='highlight').mark.comment,'Final comment');
    interop.strip(finalDoc,lib,interop.sources(interop.inspect(finalDoc,lib).map(e=>e.mark)));
    assert.equal(interop.inspect(finalDoc,lib).length,0);assert.equal(finalDoc.getPages()[0].node.Annots().size(),2);
    console.log('Passed annotation import, repeat export, rotated/cropped geometry, comment edit, linked reply deletion, preservation and flatten preparation'+(process.env.PDFIUM_PYTHON?', including independent PDFium edit/reopen.':'.'));
  }finally{
    for(const name of ['initial.pdf','reviewed.pdf']){const file=path.join(folder,name);if(fs.existsSync(file))fs.unlinkSync(file);}
    fs.rmdirSync(folder);
  }
}
main().catch(err=>{console.error(err);process.exitCode=1});

