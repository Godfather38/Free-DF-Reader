'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

function buildScan(root,dist) {
  const modules=path.join(root,'node_modules');
  const output=path.join(dist,'scan');
  fs.mkdirSync(output,{recursive:true});
  const sources={
    library:'tesseract.js/dist/tesseract.esm.min.js',
    worker:'tesseract.js/dist/worker.min.js',
    core:'tesseract.js-core/tesseract-core-lstm.wasm.js',
    english:'@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'
  };
  const parts={},chunks=[];
  let offset=0;
  for(const [name,file] of Object.entries(sources)){
    const bytes=fs.readFileSync(path.join(modules,file));
    parts[name]=[offset,bytes.length];chunks.push(bytes);offset+=bytes.length;
  }
  const pack=Buffer.concat(chunks),sha=crypto.createHash('sha256').update(pack).digest('hex');
  const filename='english-'+sha.slice(0,12)+'.bin';
  fs.writeFileSync(path.join(output,filename),pack);
  for(const [from,to] of [
    ['tesseract.js/LICENSE.md','Tesseract-JS-LICENSE.txt'],
    ['tesseract.js-core/LICENSE','Tesseract-core-LICENSE.txt'],
    ['tesseract.js/dist/worker.min.js.LICENSE.txt','worker-NOTICES.txt'],
    ['tesseract.js/dist/tesseract.min.js.LICENSE.txt','runtime-NOTICES.txt']
  ])fs.copyFileSync(path.join(modules,from),path.join(output,to));
  fs.writeFileSync(path.join(output,'English-model-NOTICE.txt'),[
    'English LSTM language model: the integerized 4.0.0_best_int English model from @tesseract.js-data/eng 1.0.0.',
    'Source: https://github.com/naptha/tessdata and https://github.com/tesseract-ocr/tessdata_best',
    'The model is distributed under Apache License 2.0 (included in Tesseract-core-LICENSE.txt).',
    'The npm language package declares MIT licensing. The original compressed model bytes are unchanged.'
  ].join('\n')+'\n');
  const manifest={filename,bytes:pack.length,sha,parts};
  return fs.readFileSync(path.join(root,'scan-reading.js'),'utf8').replace('/*SCAN_PACK_MANIFEST*/',()=>JSON.stringify(manifest));
}
buildScan.finish=(root,dist)=>{
  const html=fs.readFileSync(path.join(root,'portable','index.html'));
  const version=crypto.createHash('sha256').update(html).digest('hex').slice(0,16);
  fs.mkdirSync(path.join(dist,'scan'),{recursive:true});
  fs.writeFileSync(path.join(dist,'scan','offline.html'),html);
  const sw=fs.readFileSync(path.join(root,'scan-sw.js'),'utf8').replace('/*SCAN_SHELL_VERSION*/',()=>JSON.stringify(version));
  fs.writeFileSync(path.join(dist,'scan-sw.js'),sw);
};
module.exports=buildScan;

