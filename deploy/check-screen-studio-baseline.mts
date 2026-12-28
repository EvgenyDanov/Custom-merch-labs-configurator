/** Offline comparison of user-provided Studio 0.8 (NOT designer ground truth) and current V1/V2.
 * node --import tsx deploy/check-screen-studio-baseline.mts /local/separation-core.cjs [--real=/local/artwork] [--fabrics=#ffffff,#191919,#000000] [--limits=3,6,7] [--side=512]
 * The file must be trusted, user-authorized Studio's original CommonJS module.
 * The real input directory follows check-screen-v2-real.mjs file names. No copies, masks or uploads are written.
 */
import path from 'node:path';
import {createRequire} from 'node:module';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {makeBlindCorpus,blindOptions,type RGB,type Raster,type BlindCase} from '../server/test/screenV2BlindCorpus';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000,type ScreenAnalysis,type ScreenAnalysisOptions} from '../shared/screenAnalysis';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2';

const file=process.argv[2];if(!file||!(/\.c?js$/i.test(file)))throw Error('Provide user-authorized Studio separation-core.js/.cjs path');
const opts=Object.fromEntries(process.argv.slice(3).map(arg=>{const [key,...v]=arg.replace(/^--/,'').split('=');return [key,v.join('=')||'1'];}));
const limits=(opts.limits??'3,6,7').split(',').map(Number);
if(!limits.length||limits.some(x=>!Number.isInteger(x)||x<1||x>7))throw Error('Studio supports limits 1...7');
const fabrics=(opts.fabrics??'#ffffff,#191919,#000000').split(',');
if(!fabrics.length||fabrics.some(x=>!/^#[0-9a-f]{6}$/i.test(x)))throw Error('Invalid fabric RGB');
const side=Number(opts.side??512);if(!Number.isInteger(side)||side<64||side>1024)throw Error('Side must be 64...1024');
const bytes=await readFile(path.resolve(file));
const studio=createRequire(import.meta.url)(path.resolve(file));
if(typeof studio.rgba!=='function'||typeof studio.create!=='function')throw Error('Expected Studio rgba/create API. For ESM package local file, use .cjs extension.');
const rgb=(hex:string):[number,number,number]=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)) as [number,number,number];
const hex=(c:number[])=>'#'+c.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
const gridBook=[] as {hex:string;name:string}[];
for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255]){const color=hex([r,g,b]);gridBook.push({name:'Diagnostic RGB '+color,hex:color});}
const books={synthetic:blindOptions.book,real:gridBook};
const studioBooks={synthetic:{samples:books.synthetic.map(i=>({name:i.name,rgb:rgb(i.hex)}))},real:{samples:books.real.map(i=>({name:i.name,rgb:rgb(i.hex)}))}};
const cases=[] as {name:string;corpus:'synthetic'|'real';source:Raster;fabricHex:string;reference?:BlindCase}[];
const frozen=await makeBlindCorpus();
const ids=['solid-0-light','solid-2-dark','close-0-exact','close-2-aa','tiny-0-exact','tiny-0-aa','lines-1-exact','jpeg-0-native','worn-0-alpha','worn-1-premul','backdrop-1-#ffffff','limited-ramp-1','many-real-fills','six-plus-base','natural-16913-true','continuum-0'];
for(const id of ids){const c=frozen.find(i=>i.id===id);if(!c)throw Error('Frozen corpus missing '+id);cases.push({name:c.id,corpus:'synthetic',source:c.source,fabricHex:c.fabricHex,reference:c});}
if(opts.real){
 const names=(opts.cases??'pickle,gloves,beer-fill,beer-outline,portrait,soyuz,dragon,newspaper').split(',');
 const files=await readdir(opts.real);
 for(const name of names){
  const matches=files.filter(f=>f.replace(/\.[^.]*$/,'')===name&&/\.(?:png|jpe?g|webp)$/i.test(f));if(matches.length!==1)throw Error('Expected one authorized fixture '+name);
  const image=await loadImage(path.join(opts.real,matches[0])),src=createCanvas(image.width,image.height),ctx=src.getContext('2d');ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,image.width,image.height).data;
  let x0=image.width,y0=image.height,x1=0,y1=0;
  for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++)if(rgba[(y*image.width+x)*4+3]){x0=Math.min(x,x0);x1=Math.max(x+1,x1);y0=Math.min(y,y0);y1=Math.max(y+1,y1);}
  if(x1<=x0||y1<=y0)throw Error('Empty fixture '+name);
  const k=side/Math.max(x1-x0,y1-y0),c=createCanvas(Math.max(1,Math.round((x1-x0)*k)),Math.max(1,Math.round((y1-y0)*k))),cc=c.getContext('2d');
  cc.imageSmoothingEnabled=true;cc.drawImage(image,x0,y0,x1-x0,y1-y0,0,0,c.width,c.height);
  const source={w:c.width,h:c.height,d:cc.getImageData(0,0,c.width,c.height).data};
  for(const fabricHex of fabrics)cases.push({name,corpus:'real',source,fabricHex});
 }
}
const checksum=(d:Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(d).digest('hex');
const paletteMatch=(expected:RGB[]|undefined,targets:string[],tol=6)=>{
 if(!expected)return null;
 const labs=targets.map(c=>screenRgbToLab(rgb(c))),dist=expected.map(c=>labs.map(l=>screenDeltaE2000(screenRgbToLab(c),l))), owner=new Array(targets.length).fill(-1);
 function assign(i:number,seen:Set<number>):boolean{for(const {d,j} of dist[i].map((d,j)=>({d,j})).filter(x=>x.d<=tol).sort((a,b)=>a.d-b.d||a.j-b.j)){if(seen.has(j))continue;seen.add(j);if(owner[j]<0||assign(owner[j],seen)){owner[j]=i;return true;}}return false;}
 for(let i=0;i<expected.length;i++)assign(i,new Set());
 return {matched:owner.filter(i=>i>=0).length,expected:expected.length};
};
console.log(JSON.stringify({studioSha256:checksum(bytes),side,limits,fabrics,syntheticIds:ids,book:'identical RGB synthetic examples passed to all engines (frozen book / diagnostic RGB grid), not Studio actual Pantone V3',studioOptions:{style:'auto',base:'auto',cut:12,key:'auto',extra:false,technology:'plastisol'}}));
const rows=[] as any[];
for(const c of cases){
 const {w,h,d}=c.source,sha256=checksum(d),fit={name:c.name,corpus:c.corpus,fabricHex:c.fabricHex,w,h,sha256,syntheticExpectation:c.reference?.expected??null,syntheticForms:c.reference?.forms??null};
 for(const limit of limits){
  const o:ScreenAnalysisOptions={maxForms:limit,fabricHex:c.fabricHex,technology:'plastisol',book:books[c.corpus]};
  for(const [engine,fn] of Object.entries(opts['studio-only']?{}:{v1:analyzeScreenRgba,v2:analyzeScreenRgbaV2})){
   const start=performance.now(),a:ScreenAnalysis=fn(d,w,h,o),ms=+(performance.now()-start).toFixed(2),src=screenSourceInks(a.inks),signature=a.inks.map(x=>[x.role,x.sourceHex,x.whiteArtwork?.sourceHex??''].join(':')).sort().join('|');
   const row={...fit,limit,engine,status:a.status,codes:a.reviewCodes??[],unconfirmed:!!a.formCountsUnconfirmed||!!a.reviewCodes?.includes('photo'),candidateCount:a.inks.length,sourceCount:src.length,sourceColors:src.map(i=>[i.sourceHex,i.tonalRole??'ink']),signature,sourceMatch:paletteMatch(c.reference?.pigments,src.map(i=>i.sourceHex),c.reference?.matchTolerance),ms};
   rows.push(row);console.log(JSON.stringify(row));
  }
  const t=performance.now();
  try{
   const doc=studio.rgba(d,w,h),job=studio.create(doc,studioBooks[c.corpus],{fabric:rgb(c.fabricHex),limit,technology:'plastisol',style:'auto',base:'auto',cut:12,key:'auto',extra:false});
   const planMs=+(performance.now()-t).toFixed(2),p=job.plan.spots,plateStart=performance.now();
   const targets:string[]=[];let alphaMass=0;for(let i=3;i<d.length;i+=4)alphaMass+=d[i]/255;
   const plates=job.plan.ids.map((id:number)=>{
    const layer=job.plan.layers[id],main=p.colors.find((i:any)=>i.id===id),gray=p.grays.find((i:any)=>i.id===id),shadow=p.colors.find((i:any)=>i.shadow?.id===id);
    const role=id===7?'K':id===0&&p.backed?'W0':id===p.white?'W':main?'spot':gray?'gray':shadow?'shadow':'unknown';
    const target=main?hex(main.target):gray?hex([gray.value,gray.value,gray.value]):role==='W'?'#ffffff':role==='K'?'#000000':null;
    if(target)targets.push(target);
    const swatch=layer.swatch?.rgb?hex(layer.swatch.rgb):layer.color?hex(layer.color):role==='W0'||role==='W'?'#ffffff':role==='K'?'#000000':null;
    // Real generated plate, inverse gray (0=full ink), alpha baked exactly once by Studio.
    const mask=job.plate(id,true);if(mask.length!==w*h)throw Error('Bad mask dimensions');let mass=0,leak=0,nonzeroPixels=0;
    for(let i=0;i<mask.length;i++){const ink=255-mask[i];mass+=ink/255;if(ink)nonzeroPixels++;if(!d[i*4+3]&&ink)leak++;}
    return {id,role,target,swatch,label:job.name(id),coverage:+(100*mass/Math.max(1,alphaMass)).toFixed(3),transparentLeak:leak,nonzeroPixels};
   });
   const row={...fit,limit,engine:'studio',status:'planned-within-budget',candidateCount:plates.length,sourceCount:null,plates,signature:plates.map((p:any)=>[p.role,p.target??'',p.swatch??''].join(':')).sort().join('|'),sourceMatch:paletteMatch(c.reference?.pigments,targets,c.reference?.matchTolerance),matchCaveat:'Studio targets only where exposed; shadow target absent, W0 may incorporate white, K technical, so matches are not equivalent to independent authored-pigment count',graphic:!!p.graphic,tonal:!!p.tonal,backed:!!p.backed,process:!!p.process,planMs,maskMs:+(performance.now()-plateStart).toFixed(2),ms:+(performance.now()-t).toFixed(2)};
   rows.push(row);console.log(JSON.stringify(row));
  }catch(e){const row={...fit,limit,engine:'studio',status:'error',error:e instanceof Error?e.message:String(e)};rows.push(row);console.log(JSON.stringify(row));}
  if(checksum(d)!==sha256)throw Error('Engine mutated proxy '+c.name);
 }
}
for(const corpus of ['synthetic','real'])for(const engine of ['v1','v2','studio']){
 const rr=rows.filter(r=>r.corpus===corpus&&r.engine===engine),groups=new Map<string,any[]>();
 for(const r of rr){const key=r.name+':'+r.fabricHex;groups.set(key,[...(groups.get(key)??[]),r]);}
 const changed=[...groups.values()].filter(g=>new Set(g.map(r=>r.signature)).size>1);
 if(!rr.length)continue;
 const latency=rr.map(r=>r.ms).filter(Number.isFinite).sort((a,b)=>a-b),med=latency[Math.ceil(latency.length*.5)-1]??null;
 console.log(JSON.stringify({summary:engine,corpus,rows:rr.length,settingsCases:groups.size,changedPalettesAcrossLimits:changed.length,changed:changed.map(g=>({name:g[0].name,fabricHex:g[0].fabricHex,counts:g.map(r=>[r.limit,r.candidateCount])})),errors:rr.filter(r=>r.status==='error').length,medianMs:med}));
}
