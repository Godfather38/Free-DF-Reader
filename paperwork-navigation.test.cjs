const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {chromium} = require('playwright');
const {PDFDocument,PDFName,PDFString,PDFArray,PDFHexString,StandardFonts,degrees} = require('pdf-lib');

async function fixture(signed=false) {
  const pdf = await PDFDocument.create(), form = pdf.getForm();
  const pages=Array.from({length:4},()=>pdf.addPage([620,820]));
  const [first,second,third]=pages;
  second.setRotation(degrees(90));
  const f=await pdf.embedFont(StandardFonts.Helvetica);
  for(const [n,p] of pages.entries())p.drawText('Fixture page '+(n+1),{x:45,y:765,font:f,size:20});
  const add=(page,rect,target)=>{
    const a=pdf.context.obj({Type:'Annot',Subtype:'Link',Rect:rect,Border:[0,0,0]});
    if(typeof target==='string')a.set(PDFName.of('Dest'),PDFString.of(target));
    else if(target.uri)a.set(PDFName.of('A'),pdf.context.obj({S:'URI',URI:PDFString.of(target.uri)}));
    else a.set(PDFName.of('Dest'),pdf.context.obj(target));
    page.node.addAnnot(pdf.context.register(a));
  };
  first.drawText('Footnote two',{x:45,y:715,font:f,size:15});
  add(first,[44,712,155,733],'chapter-two');
  first.drawText('External example',{x:45,y:680,font:f,size:15});
  add(first,[44,677,176,698],{uri:'https://example.org/reference'});
  add(first,[340,710,395,735],'bad-destination');
  second.drawText('Final reference',{x:45,y:640,font:f,size:15});
  add(second,[44,637,160,659],[third.ref,'XYZ',30,700,1.15]);
  pdf.catalog.set(PDFName.of('Names'),pdf.context.obj({Dests:{Names:[PDFString.of('chapter-two'),[second.ref,'XYZ',0,690,1.35]]}}));
  const name=form.createTextField('Name');name.addToPage(first,{x:45,y:570,width:240,height:30});
  const address=form.createTextField('Address');address.enableMultiline();address.addToPage(first,{x:45,y:496,width:265,height:60});
  const check=form.createCheckBox('Agreed');check.addToPage(first,{x:45,y:458,width:20,height:20});
  const radio=form.createRadioGroup('Plan');radio.addOptionToPage('Basic',first,{x:45,y:415,width:20,height:20});radio.addOptionToPage('Premium',first,{x:115,y:415,width:20,height:20});
  const combo=form.createDropdown('State');combo.addOptions(['Arizona','New Mexico','Colorado']);combo.select('Arizona');combo.addToPage(first,{x:45,y:355,width:200,height:32});
  const list=form.createOptionList('Languages');list.addOptions(['English','Spanish','French']);list.enableMultiselect();list.addToPage(first,{x:45,y:260,width:190,height:80});
  const lock=form.createTextField('Read only');lock.setText('Immutable');lock.enableReadOnly();lock.addToPage(first,{x:45,y:205,width:170,height:34});
  const sig=pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Widget',FT:'Sig',F:4,T:PDFString.of('Visible sign slot'),Rect:[340,85,585,150],P:first.ref}));
  first.node.addAnnot(sig);form.acroForm.Fields().push(sig);
  if(signed) {
    const cert=pdf.context.register(pdf.context.obj({Type:'Sig',ByteRange:[0,12,34,12],Contents:PDFHexString.of('AABB')}));
    pdf.catalog.set(PDFName.of('Perms'),pdf.context.obj({DocMDP:cert}));
  }
  return Buffer.from(await pdf.save());
}

async function run(){
  const server=http.createServer((req,res)=>{
    const rel=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/+/,'')||'index.html';
    const file=path.join(__dirname,'dist',rel);
    if(!file.startsWith(path.join(__dirname,'dist')+path.sep)||!fs.existsSync(file)){res.writeHead(404);res.end();return;}
    const types={'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html','.wasm':'application/wasm'};
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({headless:true,executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:950},acceptDownloads:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    const load=async(bytes,name)=>{await page.locator('#fileInput').setInputFiles({name,mimeType:'application/pdf',buffer:bytes});await page.waitForFunction(n=>document.querySelector('#docTitle').textContent===n,name);await page.locator('.page[data-page="1"] .pwLayer').waitFor();};
    const openMenu=async()=>{await page.locator('#more').click();await page.locator('#pwMenu').click();await page.locator('#pwDialog[open]').waitFor();};
    const user=page.getByRole('textbox',{name:'Name',exact:true});
    const original=await fixture();await load(original,'paperwork-fixture.pdf');
    await user.fill('Zoë García');
    await page.getByRole('textbox',{name:'Address'}).fill('2 Oak Street\nMesa');
    await page.getByRole('checkbox',{name:'Agreed'}).check();
    await page.getByRole('radio',{name:'Plan'}).nth(1).check();
    await page.getByRole('combobox',{name:'State'}).selectOption('New Mexico');
    await page.getByRole('listbox',{name:'Languages'}).selectOption(['Spanish','French']);
    assert(await page.getByRole('textbox',{name:'Read only'}).isDisabled());
    const positions=()=>page.evaluate(()=>{const r=document.querySelector('#reader');return [r.scrollTop,r.scrollLeft,document.querySelector('#zoomLabel').textContent];});
    const link=page.locator('.page[data-page="1"] .pwLink').first();
    await link.scrollIntoViewIfNeeded();const before=await positions();
    const bb=await link.boundingBox();await page.mouse.click(bb.x+bb.width/2,bb.y+bb.height/2);
    await page.waitForFunction(()=>document.querySelector('#zoomLabel').textContent==='135%');
    const next=page.locator('.page[data-page="2"] .pwLink').first();await next.focus();const midpoint=await positions();await next.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#zoomLabel').textContent==='115%');
    await page.locator('#pwBack').click();await page.waitForFunction(()=>document.querySelector('#zoomLabel').textContent==='135%');
    await page.waitForTimeout(100);const midAfter=await positions();
    assert(Math.abs(midAfter[0]-midpoint[0])<2,JSON.stringify([midpoint,midAfter]));
    await next.scrollIntoViewIfNeeded();const rotateBox=await next.boundingBox();
    await page.mouse.click(rotateBox.x+rotateBox.width/2,rotateBox.y+rotateBox.height/2);
    await page.waitForFunction(()=>document.querySelector('#zoomLabel').textContent==='115%');
    await page.locator('#pwBack').click();await page.waitForFunction(()=>document.querySelector('#zoomLabel').textContent==='135%');
    await page.keyboard.press('Alt+ArrowLeft');await page.waitForTimeout(150);const after=await positions();
    assert(Math.abs(before[0]-after[0])<2&&Math.abs(before[1]-after[1])<2&&before[2]===after[2],JSON.stringify([before,after]));
    assert(await page.locator('#pwBack').isHidden());
    const ext=page.locator('.pwLink[href="https://example.org/reference"]');
    assert.equal(await ext.getAttribute('rel'),'noopener noreferrer');
    await page.evaluate(()=>{window.verifiedExternal='';window.open=(url,target,features)=>{window.verifiedExternal=[url,target,features].join('|');};});
    await ext.focus();await ext.press('Enter');assert.equal(await page.evaluate(()=>window.verifiedExternal),'https://example.org/reference|_blank|noopener,noreferrer');
    const bad=page.locator('.page[data-page="1"] .pwLink').nth(2);await bad.focus();await bad.press('Enter');await page.waitForTimeout(80);
    assert(await page.locator('#pwBack').isHidden());
    await page.locator('#readingSettings').click();await page.locator('#readingMode').selectOption('text');await page.locator('#applyReading').click();
    const flowLink=page.locator('.flow-page[data-page="1"] a').filter({hasText:'Footnote two'}).first();
    await flowLink.focus();const flowTop=await flowLink.evaluate(n=>n.getBoundingClientRect().top);
    await flowLink.press('Enter');await page.waitForFunction(()=>document.querySelector('#pageNumber').value==='2');
    assert(await page.locator('#flow').isVisible());await page.locator('#pwBack').click();
    await page.waitForTimeout(150);
    assert(Math.abs(await flowLink.evaluate(n=>n.getBoundingClientRect().top)-flowTop)<2);
    await page.locator('#readingSettings').click();await page.locator('#readingMode').selectOption('pdf');await page.locator('#applyReading').click();
    await openMenu();await page.locator('#pwSign').click();await page.locator('#pwName').fill('Zoë García');await page.locator('#pwCenter').click();
    await page.locator('.pwLayer img[alt="Visible signature"]').first().waitFor();
    await page.getByRole('button',{name:'Visible sign slot'}).click();
    await page.locator('#pwMethod').selectOption('draw');const pad=await page.locator('#pwCanvas').boundingBox();
    await page.mouse.move(pad.x+pad.width*.1,pad.y+pad.height*.75);await page.mouse.down();
    await page.mouse.move(pad.x+pad.width*.42,pad.y+pad.height*.15,{steps:8});
    await page.mouse.move(pad.x+pad.width*.74,pad.y+pad.height*.65,{steps:8});await page.mouse.up();
    await page.locator('#pwChoose').click();
    await openMenu();const wait=page.waitForEvent('download',{timeout:10000});await page.locator('#pwSave').click();const file=await wait;
    const bytes=fs.readFileSync(await file.path());const parsed=await PDFDocument.load(bytes);const form=parsed.getForm();
    assert.equal(form.getTextField('Name').getText(),'Zoë García');assert.equal(form.getTextField('Address').getText(),'2 Oak Street\nMesa');
    assert(form.getCheckBox('Agreed').isChecked());assert.equal(form.getRadioGroup('Plan').getSelected(),'Premium');
    assert.deepEqual(form.getDropdown('State').getSelected(),['New Mexico']);assert.deepEqual(form.getOptionList('Languages').getSelected(),['Spanish','French']);
    assert.equal(form.getTextField('Read only').getText(),'Immutable');
    const field=form.getTextField('Name').acroField.getWidgets()[0];assert(field.getAppearances().normal,'field appearance missing');
    const {spawnSync}=require('node:child_process');
    const poppler=async input=>{
      const run=spawnSync('pdftoppm',['-f','1','-l','1','-r','72','-singlefile','-png','-'],{input,maxBuffer:8*1024*1024});
      if(run.error?.code==='ENOENT')return null;
      assert.equal(run.status,0,run.stderr?.toString());
      return page.evaluate(async data=>{
        const img=new Image();img.src='data:image/png;base64,'+data;await img.decode();
        const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
        const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0);
        function ink(x,y,w,h){const rgba=ctx.getImageData(x,y,w,h).data;let count=0;for(let i=0;i<rgba.length;i+=4)if(rgba[i]+rgba[i+1]+rgba[i+2]<480)count++;return count;}
        return [ink(51,226,225,18),ink(343,674,237,55)];
      },run.stdout.toString('base64'));
    };
    const baseline=await poppler(original),written=await poppler(bytes);
    if(baseline){assert(written[0]>baseline[0]+20,JSON.stringify({baseline,written}));assert(written[1]>baseline[1]+20,JSON.stringify({baseline,written}));
      console.log('Poppler rendered the saved text field and drawn signature:',{baseline,written});}
    await load(bytes,'completed-returned.pdf');assert.equal(await user.inputValue(),'Zoë García');
    await load(await fixture(true),'signed-fixture.pdf');await openMenu();
    assert(await page.locator('#pwSave').isDisabled(),'already signed PDF must warn before input');
    await page.locator('#pwDone').click();await page.locator('#more').click();
    const downloads=[];page.on('download',d=>downloads.push(d));
    await page.locator('#exportPdf').click();await page.waitForTimeout(150);
    assert.equal(downloads.length,0);assert.match(await page.locator('#toast').textContent(),/signature/i);
    assert.deepEqual(errors,[]);console.log('PASS: rotated PDF and Comfort links/back, external/broken links, form round-trip and appearances, visible signatures, signed-document guard.');
  }finally{await browser.close();await new Promise(r=>server.close(r));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

