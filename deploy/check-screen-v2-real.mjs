/**
 * Optional real-artwork holdout comparison; input images stay outside Git.
 *
 * node --import tsx deploy/check-screen-v2-real.mjs INPUT_DIR --engine=both > comparison.jsonl
 *
 * Use one local file per case, named pickle, gloves, beer-fill, beer-outline,
 * portrait, soyuz, dragon, newspaper (PNG/JPG/WEBP). The original bytes are
 * neither changed nor committed. Each case uses the same opaque-alpha crop,
 * scaling and compositing logic for both engines. This is a standalone
 * analysis check, not an API quote, product mockup or a production separation.
 * The intentionally synthetic print book keeps Pantone matching separate from
 * physical form estimates and serves no color-accuracy ground truth.
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000} from '../shared/screenAnalysis.ts';

const dir=process.argv[2];
if(!dir)throw new Error('Provide a directory of local real-artwork fixtures.');
const flags=Object.fromEntries(process.argv.slice(3).map(arg=>{
  const [key,value='1']=arg.replace(/^--/,'').split('=');return [key,value];
}));
const engine=flags.engine??'both';
if(!['baseline','v2','both'].includes(engine))throw new Error('Use --engine=baseline|v2|both.');
const v2=engine!=='baseline'?await import('../shared/screenAnalysisV2.ts'):null;
const modes={
  baseline:(...args)=>({analysis:analyzeScreenRgba(...args)}),
  v2:v2?(v2.diagnoseScreenRgbaV2??((...args)=>({analysis:v2.analyzeScreenRgbaV2(...args)}))):null,
};
const selected=['baseline','v2'].filter(name=>engine==='both'||engine===name);
if(selected.some(name=>typeof modes[name]!=='function'))throw new Error('Missing selected analysis engine.');
const cases=['pickle','gloves','beer-fill','beer-outline','portrait','soyuz','dragon','newspaper'];
const names=flags.cases?flags.cases.split(','):cases;
if(names.some(name=>!cases.includes(name)))throw new Error('Unknown fixture name.');
const contents=await fs.readdir(dir);
const rows=[];
const variants=[
  {side:512,smooth:true,crop:true,tag:'crop-512-smooth'},
  {side:256,smooth:true,crop:true,tag:'crop-256-smooth'},
  {side:1024,smooth:true,crop:true,tag:'crop-1024-smooth'},
  {side:512,smooth:false,crop:true,tag:'crop-512-nearest'},
  {side:512,smooth:true,crop:false,tag:'full-512-smooth'},
];
const activeVariants=flags.quick?variants.slice(0,1):variants;
const fabrics=flags.fabrics?.split(',')??['#ffffff','#191919','#405a80'];
const book=[];
for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255]){
  const hex='#'+[r,g,b].map(n=>n.toString(16).padStart(2,'0')).join('');
  book.push({name:'Diagnostic RGB '+hex,hex});
}
const options={maxForms:6,book,technology:'plastisol'};
function alphaBounds(data,w,h) {
  let x0=w,y0=h,x1=0,y1=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(data[(y*w+x)*4+3]){
      if(x<x0)x0=x;if(x+1>x1)x1=x+1;
      if(y<y0)y0=y;if(y+1>y1)y1=y+1;
    }
  }
  return x1<=x0||y1<=y0?[0,0,w,h]:[x0,y0,x1-x0,y1-y0];
}
function sourceInks(a) {
  return screenSourceInks(a.inks).map(i=>({hex:i.sourceHex,coverage:i.coverage,role:i.tonalRole??'spot'}));
}
for(const name of names){
  const files=contents.filter(f=>f.replace(/\.[^.]*$/,'')===name&&/\.(?:png|jpe?g|webp)$/i.test(f));
  if(files.length!==1)throw new Error('Expected exactly one local fixture for '+name);
  const image=await loadImage(path.join(dir,files[0]));
  const source=createCanvas(image.width,image.height);
  const original=source.getContext('2d');original.drawImage(image,0,0);
  const cropped=alphaBounds(original.getImageData(0,0,image.width,image.height).data,image.width,image.height);
  for(const sample of activeVariants){
    const bounds=sample.crop?cropped:[0,0,image.width,image.height];
    const [sx,sy,sw,sh]=bounds,k=sample.side/Math.max(sw,sh);
    const c=createCanvas(Math.max(1,Math.round(sw*k)),Math.max(1,Math.round(sh*k))),ctx=c.getContext('2d');
    ctx.imageSmoothingEnabled=sample.smooth;
    ctx.drawImage(image,sx,sy,sw,sh,0,0,c.width,c.height);
    const data=ctx.getImageData(0,0,c.width,c.height).data;
    for(const fabricHex of fabrics)for(const mode of selected){
      const start=performance.now();
      const result=await modes[mode](data,c.width,c.height,{...options,fabricHex});
      const a=result.analysis,model=result.reconstruction,regions=result.regions;
      const unconfirmed=!!a.formCountsUnconfirmed||!!a.reviewCodes?.includes('photo');
      const ms=Math.round((performance.now()-start)*10)/10;
      const record={
        name,engine:mode,sample:sample.tag,fabricHex,source:[image.width,image.height],bounds,
        raster:[c.width,c.height],ms,status:a.status,mode:a.mode??null,codes:a.reviewCodes??[],
        candidateCount:a.inks.length,physicalCount:unconfirmed?null:a.inks.length,
        formCountsUnconfirmed:unconfirmed,sourceCount:sourceInks(a).length,sourceInks:sourceInks(a),
        ...(result.decision?{decision:result.decision}:{}),
        ...(model?{reconstruction:{accepted:model.accepted,modeledCoverage:model.modeledCoverage,p95Error:model.p95Error,
          residualWeight:model.residualWeight,residualLargest:model.residualLargest,unexplainedAccent:model.unexplainedAccent,
          palette:model.palette?.map(c=>({rgb:c.rgb,weight:c.weight,protected:c.protected})),reason:model.reason}}:{}),
        ...(regions?{regions:{visibleWeight:regions.visibleWeight,stableWeight:regions.stableWeight,overflow:regions.overflow,
          candidates:regions.candidates.map(c=>({rgb:c.rgb,corePixels:c.corePixels,largestComponent:c.largestComponent,weight:c.weight,protected:c.protected,kind:c.kind}))}}:{}),
        ...(result.suitability?{suitability:result.suitability}:{}),
        modeledCoverage:a.evidence?.modeledCoverage??null,independentSpots:a.evidence?.independentSpots??[],
        resampleEligible:a.resampleEligible??false,photo:!!a.reviewCodes?.includes('photo'),reason:a.reason??null,
      };
      rows.push(record);console.log(JSON.stringify(record));
    }
  }
}
const lab=hex=>screenRgbToLab([1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));
const distance=(a,b)=>screenDeltaE2000(lab(a),lab(b));
function pairCompatible(a,b,threshold=8) {
  // A true one-to-one pairing, not a single color matching several similar
  // swatches. Source ink counts differ if white is merged into underbase.
  if(a.length!==b.length||a.length>32)return false;
  const owner=Array(b.length).fill(-1);
  function visit(i,seen){
    for(let j=0;j<b.length;j++){
      if(seen[j]||distance(a[i].hex,b[j].hex)>threshold)continue;
      seen[j]=true;
      if(owner[j]<0||visit(owner[j],seen)){owner[j]=i;return true;}
    }
    return false;
  }
  return a.every((_,i)=>visit(i,Array(b.length).fill(false)));
}
function quantile(values,p){const v=[...values].sort((a,b)=>a-b);return v[Math.max(0,Math.ceil(v.length*p)-1)]??null;}
for(const mode of selected){
  const r=rows.filter(x=>x.engine===mode);
  // Safety expectations are grounded in the reference art and prior
  // designer observations, NOT inferred from the current algorithm.
  const realPhoto=r.filter(x=>x.name==='portrait');
  const falsePhoto=r.filter(x=>x.name!=='portrait'&&x.photo);
  const limited=r.filter(x=>['soyuz','gloves'].includes(x.name)&&x.sample==='crop-512-smooth');
  const limitedExact=limited.filter(x=>x.status==='ok'&&x.sourceCount===(x.name==='soyuz'?3:4));
  const limitedAll=r.filter(x=>['soyuz','gloves'].includes(x.name));
  const limitedAllExact=limitedAll.filter(x=>x.status==='ok'&&x.sourceCount===(x.name==='soyuz'?3:4));
  const pairs=r.filter(x=>x.name==='beer-fill').flatMap(a=>{
    const b=r.find(x=>x.name==='beer-outline'&&x.sample===a.sample&&x.fabricHex===a.fabricHex);
    return b?[{a,b}]:[];
  });
  const consistentPairs=pairs.filter(({a,b})=>pairCompatible(a.sourceInks,b.sourceInks));
  const underLimitPairs=pairs.filter(({a,b})=>[a,b].some(x=>x.status==='ok'&&x.sourceCount<8));
  const pickles=r.filter(x=>x.name==='pickle');
  // Two genuine tiny source features, verified from connected stable
  // pixels of the original, not guesses about the ideal number of inks.
  // Distinct feature existence is different from a 0% candidate swatch.
  const keyAccents=pickles.filter(x=>['#ac231a','#b2cde4'].every(target=>
    x.sourceInks.some(i=>i.coverage>=.03&&distance(i.hex,target)<=12)));

  const stats={
    engine:mode,cases:r.length,automatic:r.filter(x=>x.status==='ok').length,
    photoUnsafe:realPhoto.filter(x=>x.status==='ok').length,photoExpected:realPhoto.length,
    photoFlags:realPhoto.filter(x=>x.photo).length,
    falsePhotoFlags:falsePhoto.length,limitedExact:limitedExact.length,limitedCases:limited.length,
    limitedAllExact:limitedAllExact.length,limitedAllCases:limitedAll.length,
    beerPalettePairs:consistentPairs.length,beerPairs:pairs.length,beerUnderLimitPairs:underLimitPairs.length,
    unconfirmed:r.filter(x=>x.formCountsUnconfirmed).length,decisions:Object.fromEntries([...new Set(r.map(x=>x.decision).filter(Boolean))].map(d=>[d,r.filter(x=>x.decision===d).length])),
    pickleAccents:keyAccents.length,pickleCases:pickles.length,
    msMedian:quantile(r.map(x=>x.ms),.5),msP95:quantile(r.map(x=>x.ms),.95),
  };
  console.error(JSON.stringify(stats));
  if(flags.strict&&stats.photoUnsafe)process.exitCode=1;
}
