const fs=require('fs'),path=require('path');
const root=__dirname,dist=path.join(root,'dist');fs.mkdirSync(dist,{recursive:true});
const featureModules = {READER_COMPONENTS:'reader-components.css', READER_INLINE:'reader-inline.css', READER_SKIN:'reader-skin.css', READING_WORKSPACE:'reading-workspace.js', READER_HOME:'reader-home.js', SEARCHABLE_PDF:'searchable-pdf.js', SCAN_GESTURES:'scan-gestures.js', HOST_DISCOVERY:'host-discovery.js', ANNOTATION_INTEROP:'annotation-interop.js', PAPERWORK_NAVIGATION:'paperwork-navigation.js', SCAN_READING:'scan-reading.js', MOBILE_ACCESS:'mobile-access.js'};
function featureSource(feature) {
  if (feature === 'SCAN_READING') return require('./build-scan.cjs')(root, dist);
  const source = fs.readFileSync(path.join(root, featureModules[feature]), 'utf8');
  if (feature === 'READER_HOME') {
    const sample = fs.readFileSync(path.join(root, 'examples', 'garden-workday.pdf'));
    return source.replace('__GARDEN_SAMPLE_B64__', () => sample.toString('base64'));
  }
  return source;
}
const template = fs.readFileSync(path.join(root, 'index.source.html'), 'utf8')
  .replace(/\/\*([A-Z_]+)\*\//g, (marker, feature) => Object.hasOwn(featureModules, feature) ? featureSource(feature) : marker);
const pdf=path.join(root,'node_modules/pdfjs-dist'),lib=path.join(root,'node_modules/pdf-lib/dist/pdf-lib.esm.min.js');
fs.mkdirSync(path.join(dist,'vendor'),{recursive:true});
for(const folder of ['cmaps','standard_fonts','wasm'])fs.cpSync(path.join(pdf,folder),path.join(dist,'vendor',folder),{recursive:true});
fs.copyFileSync(path.join(pdf,'build/pdf.min.mjs'),path.join(dist,'vendor/pdf.min.mjs'));
fs.copyFileSync(path.join(pdf,'build/pdf.worker.min.mjs'),path.join(dist,'vendor/pdf.worker.min.mjs'));
fs.copyFileSync(lib,path.join(dist,'vendor/pdf-lib.mjs'));
fs.writeFileSync(path.join(dist,'index.html'),template.replace('/*DEPENDENCY_LOADER*/',()=>`pdfjs=await import('./vendor/pdf.min.mjs');PDFLib=await import('./vendor/pdf-lib.mjs');const workerURL=new URL('./vendor/pdf.worker.min.mjs',location.href).href;`));
let assets={};for(const folder of ['cmaps','standard_fonts','wasm'])for(const name of fs.readdirSync(path.join(pdf,folder))){if(/\.(bcmap|pfb|ttf|wasm)$/.test(name))assets[folder+'/'+name]=fs.readFileSync(path.join(pdf,folder,name)).toString('base64')}
const b64=p=>fs.readFileSync(p).toString('base64');
let loader=`const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));const code=s=>new TextDecoder().decode(decode(s));
pdfjs=await import(blobURL(code('${b64(path.join(pdf,'build/pdf.min.mjs'))}')));
PDFLib=await import(blobURL(code('${b64(lib)}')));
const workerURL=blobURL(code('${b64(path.join(pdf,'build/pdf.worker.min.mjs'))}'));
const assets=${JSON.stringify(assets)};
const bytes=name=>{if(!assets[name])throw Error('Missing bundled PDF resource: '+name);return decode(assets[name])};
assetOptions={useWorkerFetch:false,CMapReaderFactory:class{async fetch({name}){return {cMapData:bytes('cmaps/'+name+'.bcmap'),isCompressed:true}}},StandardFontDataFactory:class{async fetch({filename}){return bytes('standard_fonts/'+filename)}},WasmFactory:class{async fetch({filename}){return bytes('wasm/'+filename)}}};`;
fs.mkdirSync(path.join(root,'portable'),{recursive:true});fs.writeFileSync(path.join(root,'portable/index.html'),template.replace('/*DEPENDENCY_LOADER*/',()=>loader));
fs.copyFileSync(path.join(root,'ocr-host.json'),path.join(dist,'ocr-host.json'));
fs.copyFileSync(path.join(pdf,'LICENSE'),path.join(dist,'PDFJS-LICENSE.txt'));fs.copyFileSync(path.join(root,'node_modules/pdf-lib/LICENSE.md'),path.join(dist,'PDF-LIB-LICENSE.txt'));
fs.mkdirSync(path.join(dist,'examples'),{recursive:true});
fs.copyFileSync(path.join(root,'examples','garden-workday.pdf'),path.join(dist,'examples','garden-workday.pdf'));
if (fs.existsSync(path.join(root, 'build-scan.cjs'))) require('./build-scan.cjs').finish(root, dist);
console.log('Built offline folder and portable HTML. Portable size:',(fs.statSync(path.join(root,'portable/index.html')).size/1048576).toFixed(2),'MiB');
