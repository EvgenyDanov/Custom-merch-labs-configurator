/** Independent authored-latent challenge for the experimental V4.1 engine.
 * Freeze this entire source and every exact RGBA + latent mask hash before
 * loading either implementation. Never tune fixtures after scoring. */
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import type {ScreenAnalysis,ScreenAnalysisOptions} from '../shared/screenAnalysis';
import type {V2Rgb} from '../shared/screenV2Regions';

type Kind='density'|'straight-alpha'|'authored-shade'|'photo-negative'|'overlap';
interface Job {id:string;group:Kind;w:number;h:number;fabricHex:string;technology:ScreenAnalysisOptions['technology'];pixels:Uint8ClampedArray;pigments:V2Rgb[];latent:Uint8Array[];expectedForms:number|null;notes:string}
const C=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const WHITE=C(255,255,255),BLACK=C(0,0,0);
const hex=(rgb:V2Rgb)=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
const white=(c:V2Rgb)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const sha=(v:Uint8Array|Uint8ClampedArray|string)=>createHash('sha256').update(v).digest('hex');
const rgbFromHex=(value:string):V2Rgb=>[parseInt(value.slice(1,3),16),parseInt(value.slice(3,5),16),parseInt(value.slice(5,7),16)];
const recalc=(j:Job)=>{const base=j.technology==='plastisol'&&j.fabricHex!=='#ffffff';j.expectedForms=j.group==='photo-negative'?null:j.pigments.length+(base&&!j.pigments.some(white)?1:0);};
function make(id:string,group:Kind,w:number,h:number,pigments:V2Rgb[],fabricHex:string,notes:string,technology:Job['technology']='plastisol'):Job {
  const pixels=new Uint8ClampedArray(w*h*4);
  // Deterministic irrelevant RGB under zero opacity checks source isolation.
  for(let p=0;p<w*h;p++){pixels[p*4]=(p*17+41)%256;pixels[p*4+1]=(p*31+97)%256;pixels[p*4+2]=(p*73+11)%256;}
  const j:Job={id,group,w,h,fabricHex,technology,pixels,pigments:[...pigments],latent:pigments.map(()=>new Uint8Array(w*h)),expectedForms:null,notes};recalc(j);return j;
}
function overwrite(j:Job,x:number,y:number,index:number,a:number,c:V2Rgb=j.pigments[index]){
  if(x<0||y<0||x>=j.w||y>=j.h)return;const p=y*j.w+x;for(const m of j.latent)m[p]=0;j.latent[index][p]=a;j.pixels.set([...c,a],p*4);
}
function addPigment(j:Job,c:V2Rgb):number {const existing=j.pigments.findIndex(v=>hex(v)===hex(c));if(existing>=0)return existing;j.pigments.push(c);j.latent.push(new Uint8Array(j.w*j.h));recalc(j);return j.pigments.length-1;}
const darken=(rgb:V2Rgb,a:number,k:number):V2Rgb=>rgb.map(v=>clamp(v*(k+(1-k)*a/255))) as unknown as V2Rgb;
interface Layout {blocks:number[];offsets:number[];alphas:number[];shape:'bands'|'grid'|'islands';straightEvery?:number;margin?:number;gutter?:number}
function density(id:string,w:number,h:number,pigments:V2Rgb[],fabricHex:string,layout:Layout,notes:string):Job{
  const j=make(id,'density',w,h,pigments,fabricHex,notes),m=layout.margin??7,gap=layout.gutter??4,cols=layout.shape==='grid'?2:pigments.length,rows=layout.shape==='grid'?Math.ceil(pigments.length/2):1;
  for(let y=m;y<h-m;y++)for(let x=m;x<w-m;x++){
    const u=(x-m)/(w-2*m),v=(y-m)/(h-2*m),cx=Math.min(cols-1,Math.floor(u*cols)),cy=Math.min(rows-1,Math.floor(v*rows)),k=cy*cols+cx;
    if(k>=pigments.length)continue;const fx=u*cols-cx,fy=v*rows-cy;
    if(fx*w/cols<gap/2||(1-fx)*w/cols<gap/2||fy*h/rows<gap/2||(1-fy)*h/rows<gap/2)continue;
    if(layout.shape==='islands'&&((fx-.5)**2/.25+(fy-.5)**2/.25)>1)continue;
    const block=layout.blocks[k%layout.blocks.length],step=layout.offsets[k%layout.offsets.length],gx=Math.floor((x+3*k+Math.floor(y/37))/block),gy=Math.floor((y+5*k)/block),a=layout.alphas[(gx+2*gy+k)%layout.alphas.length];
    const straight=layout.straightEvery!==undefined&&(gx+3*gy+k)%layout.straightEvery===0;
    overwrite(j,x,y,k,a,straight?pigments[k]:darken(pigments[k],a,step));
  }
  return j;
}
const glyphs={I:['111','010','010','010','010','010','111'],N:['10001','11001','11001','10101','10011','10011','10001'],K:['1001','1010','1100','1100','1010','1001','1001'],A:['01110','10001','10001','11111','10001','10001','10001'],X:['10001','01010','00100','00100','00100','01010','10001'],T:['11111','00100','00100','00100','00100','00100','00100']};
function text(j:Job,label:string,x0:number,y0:number,scale:number,index:number,opacities:number[]){
  let off=0;for(const char of label as Iterable<keyof typeof glyphs>){const g=glyphs[char];for(let y=0;y<g.length;y++)for(let x=0;x<g[y].length;x++)if(g[y][x]==='1')for(let yy=0;yy<scale;yy++)for(let xx=0;xx<scale;xx++){
    const a=opacities[(x+2*y+off)%opacities.length];overwrite(j,x0+off+x*scale+xx,y0+y*scale+yy,index,a);
  }off+=(g[0].length+1)*scale;}
}
function stripe(j:Job,index:number,x0:number,x1:number,y0:number,y1:number,a=255){for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)overwrite(j,x,y,index,a);}
function familyCases():Job[]{
  const jobs:Job[]=[];
  const d=(...args:Parameters<typeof density>)=>{const j=density(...args);jobs.push(j);return j;};
  d('d2-shifted-halftone',288,216,[C(201,74,129),C(32,151,108)],'#ffffff',{blocks:[3,7],offsets:[.21,.13],alphas:[255,218,191,154,109,66],shape:'bands'},'Two independent pigments in unequal shifted density texels.');
  d('d2-straight-and-density',300,224,[C(229,105,24),C(61,74,202)],'#191919',{blocks:[5,2],offsets:[.32,.10],alphas:[255,203,177,143,118,92],shape:'bands',straightEvery:5},'Premultiplication-like and straight-alpha texels coexist; dark base is a business role.');
  d('d2-cropped-islands',320,192,[C(47,166,193),C(190,64,76)],'#314b58',{blocks:[4,6],offsets:[.12,.23],alphas:[255,231,184,147,101,58],shape:'islands'},'Rounded separated islands, translucent perimeter, colored fabric.');
  d('d3-staggered-bands',324,228,[C(227,69,55),C(38,142,107),C(64,101,213)],'#ffffff',{blocks:[3,5,4],offsets:[.17,.09,.28],alphas:[255,224,193,166,125,84],shape:'bands'},'Three independent hue anchors with different local density pitches.');
  d('d3-separated-islands',348,240,[C(223,154,42),C(142,51,183),C(49,159,165)],'#171717',{blocks:[6,5,7],offsets:[.18,.27,.12],alphas:[255,225,199,164,119,76],shape:'islands'},'Three differently shaped local tone regions with dark base.');
  d('d3-explicit-white',312,224,[C(196,51,87),WHITE,C(49,106,180)],'#202832',{blocks:[4,4,6],offsets:[.20,1,.14],alphas:[255,226,194,163,122,85],shape:'bands'},'Visible straight-alpha white is one authored channel shared with base.');
  d('d4-grid',272,272,[C(211,68,31),C(26,144,107),C(62,95,199),C(203,158,46)],'#ffffff',{blocks:[3,5,4,6],offsets:[.14,.24,.18,.32],alphas:[255,223,191,150,117,72],shape:'grid'},'Four authored pigments, independent quadrant texel masks.');
  d('d4-mixed-density-alpha',320,256,[C(210,69,99),C(81,174,48),C(55,119,197),C(186,117,59)],'#222222',{blocks:[4,6,5,7],offsets:[.26,.11,.21,.15],alphas:[255,232,205,156,111,77],shape:'grid',straightEvery:7},'Four pigments, straight samples and density samples intermixed.');
  d('d4-cream-versus-gray',336,248,[C(229,196,151),C(174,172,168),C(41,143,91),C(158,45,57)],'#ffffff',{blocks:[4,7,5,3],offsets:[.19,.15,.25,.08],alphas:[255,221,194,167,122,81],shape:'grid'},'Warm cream and cool gray belong to different authored inks.');
  d('d4-high-resolution-pitches',384,288,[C(214,92,42),C(39,112,171),C(120,72,194),C(83,178,68)],'#002d44',{blocks:[4,9,5,6],offsets:[.10,.19,.27,.22],alphas:[255,237,204,173,138,88],shape:'grid',margin:11,gutter:7},'Higher-resolution irregular pitch fields on non-neutral cloth.');
  {
    const j=make('straight-two-faint-texts','straight-alpha',256,160,[C(46,156,169),C(202,47,83)],'#ffffff','Two authored exact straight-RGB glyphs, one low-opacity only.');text(j,'INK',12,20,7,0,[42,64,92,151]);text(j,'TAX',22,90,7,1,[35,56,78]);jobs.push(j);
  }
  {
    const j=density('density-plus-faint-accent-text',320,240,[C(215,89,46),C(52,137,203)],'#ffffff',{blocks:[5,4],offsets:[.14,.23],alphas:[255,219,189,145,112,70],shape:'bands',margin:20},'Two density fields plus genuinely independent low-opacity tiny lettering.');j.group='straight-alpha';const i=addPigment(j,C(75,177,56));text(j,'IX',134,3,2,i,[34,52,76]);jobs.push(j);
  }
  {
    const j=density('density-plus-opaque-hairline',288,224,[C(58,149,156),C(204,70,98)],'#191919',{blocks:[5,3],offsets:[.18,.22],alphas:[255,218,186,148,104,75],shape:'bands'},'A real one-pixel yellow line (not compression) in a density image.');j.group='straight-alpha';const i=addPigment(j,C(238,193,32));stripe(j,i,12,126,69,70);jobs.push(j);
  }
  {
    const j=make('straight-three-no-opaque-anchor','straight-alpha',288,192,[C(193,42,47),C(43,146,101),C(62,85,186)],'#ffffff','Three authored glyph inks all at low straight opacity; no artificially invented opaque anchor.');text(j,'INK',11,14,7,0,[28,44,68]);text(j,'TAX',19,76,7,1,[36,57,79]);text(j,'XAI',30,136,6,2,[18,33,61]);jobs.push(j);
  }
  for(const [id,fabric] of [['straight-white-on-white','#ffffff'],['straight-white-on-dark','#191919']] as const){
    const j=make(id,'straight-alpha',256,180,[WHITE,C(191,55,72)],fabric,'Positive visible straight-alpha white glyphs plus a colored glyph; substrate policy differs.');text(j,'INK',15,18,8,0,[73,145,204,255]);text(j,'TAX',14,98,8,1,[95,154,225,255]);jobs.push(j);
  }
  {
    const j=density('authored-opaque-same-ray-swatch',288,224,[C(211,87,42),C(50,121,190)],'#ffffff',{blocks:[4,6],offsets:[.20,.12],alphas:[255,224,186,146,109,73],shape:'bands',margin:14},'Independent opaque same-ray shade authored as a broad separate swatch.');j.group='authored-shade';const i=addPigment(j,darken(j.pigments[0],146,.20));stripe(j,i,8,63,176,208);jobs.push(j);
  }
  {
    const j=density('authored-translucent-same-ray-text',300,240,[C(195,68,117),C(41,144,113)],'#191919',{blocks:[5,4],offsets:[.17,.23],alphas:[255,225,187,152,119,80],shape:'bands',margin:24},'An independent translucent same-ray glyph has no local alpha ladder of its own.');j.group='authored-shade';const i=addPigment(j,darken(j.pigments[0],152,.17));text(j,'AX',15,3,3,i,[152,145,158]);jobs.push(j);
  }
  {
    const j=density('authored-intermediate-line-through-texture',324,216,[C(202,120,31),C(43,137,178),C(178,58,138)],'#ffffff',{blocks:[4,5,3],offsets:[.16,.19,.21],alphas:[255,221,191,151,112,73],shape:'bands'},'Independent opaque line with exactly the RGB of an existing density level; situated inside a texture.');j.group='authored-shade';const i=addPigment(j,darken(j.pigments[0],151,.16));stripe(j,i,9,101,100,102);jobs.push(j);
  }
  {
    const pigment=C(213,93,35),colors=[.38,.58,.78,1].map(t=>pigment.map(v=>clamp(v*t)) as unknown as V2Rgb),j=make('authored-four-opaque-same-axis-tiles','authored-shade',288,192,colors,'#ffffff','All four same-hue rasters are discrete authored opaque pлашки, not latent density.');
    for(let y=6;y<j.h-6;y++)for(let x=6;x<j.w-6;x++){const i=(Math.floor(x/7)+2*Math.floor(y/5))%colors.length;overwrite(j,x,y,i,255);}jobs.push(j);
  }
  {
    const base=C(194,74,39),levels=[255,196,137,83],colors=levels.map(a=>darken(base,a,.18)),j=make('authored-opacity-coincident-plateaus','authored-shade',320,200,colors,'#ffffff','Independent four authored pigments coincidentally align with alpha-darkening law but are broad isolated plateaus.');
    for(let i=0;i<colors.length;i++)stripe(j,i,8+i*78,70+i*78,18,180,levels[i]);jobs.push(j);
  }
  // Broad multi-axis continuous fields: synthetic photo-like negatives,
  // never assigned a known physical ink count.
  {
    const j=make('photo-multiaxis','photo-negative',288,240,[],'#ffffff','Continuous warm/cool multi-axis surface with no independently authored flat inks.');
    for(let y=0;y<j.h;y++)for(let x=0;x<j.w;x++){const u=x/(j.w-1),v=y/(j.h-1),light=80+120*Math.exp(-((u-.38)**2+(v-.41)**2)*4),r=light+30*Math.sin(v*5.2)+27*u,g=light-8+31*Math.cos(u*6.5)+22*v,b=light-37+58*u+20*Math.sin((u+v)*5.8),fine=((x*43+y*67)%13-6)*.52;j.pixels.set([clamp(r+fine),clamp(g+fine*.8),clamp(b+fine*.5),255],4*(y*j.w+x));}jobs.push(j);
  }
  {
    const j=make('photo-low-chroma-alpha','photo-negative',312,240,[],'#191919','A muted continuous surface with independently varying chroma and opacity; not a single density ray.');
    for(let y=0;y<j.h;y++)for(let x=0;x<j.w;x++){const u=x/(j.w-1),v=y/(j.h-1),l=75+128*(.52+.48*Math.sin(u*4.8)*Math.cos(v*3.1)),r=l+14*Math.sin(v*6.3)+7*u,g=l+11*Math.cos(u*5.9)+6*v,b=l-18*Math.sin((u+v)*4.5),a=clamp(72+183*(.51+.49*Math.sin(u*5)*Math.cos(v*4)));j.pixels.set([clamp(r),clamp(g),clamp(b),a],4*(y*j.w+x));}jobs.push(j);
  }
  {
    const j=make('photo-plus-flat-white-logo','photo-negative',320,224,[],'#ffffff','A continuous multicolor field plus exact flat logo; local graphics do not certify the surrounding image.');
    for(let y=0;y<j.h;y++)for(let x=0;x<j.w;x++){const u=x/(j.w-1),v=y/(j.h-1),l=65+135*(1-Math.hypot(u-.35,v-.55)/1.2),r=l+45*Math.sin(u*7)+16*v,g=l+37*Math.sin(v*7.7)-18*u,b=l+43*Math.cos((u-v)*7.4);j.pixels.set([clamp(r),clamp(g),clamp(b),255],4*(y*j.w+x));}
    for(let y=22;y<44;y++)for(let x=18;x<87;x++)if(y<27||y>38||x<24||x>80)j.pixels.set([255,255,255,255],4*(y*j.w+x));jobs.push(j);
  }
  // Frozen v1 compatibility: the four calls below had omitted the explicit
  // mode in the original runtime. Their legacy string argument executes the
  // multiply branch, and omitted notes stays absent in the manifest. Keep
  // the exact scored bytes; genuine source-over is a separate fresh cohort.
  function overlap(id:string,pigments:V2Rgb[],w:number,h:number,fabric:string,mode:string,notes?:string):Job{
    const j=make(id,'overlap',w,h,pigments,fabric,notes!),centers=pigments.length===2?[[.34,.48],[.67,.52]]:[[.30,.42],[.67,.42],[.50,.69]];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const p=y*w+x,u=x/(w-1),v=y/(h-1),mask=centers.map(([cx,cy],i)=>{const r=Math.hypot((u-cx)/.34,(v-cy)/.37),edge=Math.max(0,Math.min(1,(1-r)*9)),pitch=(Math.floor(x/(4+i))+2*Math.floor(y/(5+i)))%7;return r<1?clamp(255*edge*(pitch===0||r<.28?1:.22+pitch*.11)):0;});
      if(!mask.some(Boolean))continue;mask.forEach((v,i)=>j.latent[i][p]=v);
      if(mode==='over'){
        let a=0,pr=0,pg=0,pb=0;for(let i=0;i<mask.length;i++){const t=mask[i]/255,c=pigments[i];pr=c[0]*t+pr*(1-t);pg=c[1]*t+pg*(1-t);pb=c[2]*t+pb*(1-t);a=t+a*(1-t);}j.pixels.set([clamp(pr/a),clamp(pg/a),clamp(pb/a),clamp(a*255)],p*4);
      }else{
        const c=[0,1,2].map(k=>clamp(255*mask.reduce((prod,a,i)=>prod*(1-a/255+(a/255)*(pigments[i][k]/255)),1)));j.pixels.set([...c,255],p*4);
      }
    }
    return j;
  }
  jobs.push(overlap('overlap-source-over-two',[C(216,68,49),C(42,130,194)],288,224,'#ffffff','Two independent soft ellipses, source-over with true local overlapping densities.'));
  jobs.push(overlap('overlap-multiply-two',[C(205,54,93),C(51,146,129)],300,236,'#191919','Two independent coverage fields rendered by a simple display multiply on a virtual white support.'));
  jobs.push(overlap('overlap-source-over-three',[C(220,143,39),C(45,133,185),C(153,63,164)],320,248,'#ffffff','Three independently overlapping density fields with actual individual anchor regions.'));
  {
    const j=overlap('overlap-multiply-with-rare-third',[C(199,58,39),C(34,141,175)],312,240,'#182733','Two overlapping pigment fields plus a separately authored tiny bright opaque line.');const i=addPigment(j,C(211,208,58));stripe(j,i,20,93,18,19);jobs.push(j);
  }
  for(const j of jobs)recalc(j);
  return jobs;
}
const CAPS=['d2-straight-and-density','d3-explicit-white','d4-grid','straight-white-on-dark','authored-opacity-coincident-plateaus','photo-multiaxis','overlap-source-over-two','overlap-multiply-two'];
const SAMPLES=['d2-shifted-halftone','d3-staggered-bands','d4-high-resolution-pitches','density-plus-faint-accent-text','authored-opaque-same-ray-swatch','photo-low-chroma-alpha','overlap-source-over-three','overlap-multiply-with-rare-third'];
function manifest(jobs:Job[],generatorSha256:string){
  const entries=jobs.map(j=>({id:j.id,group:j.group,width:j.w,height:j.h,fabricHex:j.fabricHex,technology:j.technology,expectedForms:j.expectedForms,knownSourcePigments:j.pigments.map(hex),latentMaskHashes:j.latent.map(sha),pixelSha256:sha(j.pixels),latentTruthSha256:sha(JSON.stringify({inkRgb:j.pigments,maskHashes:j.latent.map(sha),expectedForms:j.expectedForms,technology:j.technology,fabricHex:j.fabricHex,photo:j.group==='photo-negative'})),notes:j.notes}));
  return {version:1,generatorSha256,caps:CAPS,alternateSamples:SAMPLES,entries,corpusSha256:sha(JSON.stringify(entries))};
}
async function main(){
  const args=Object.fromEntries(process.argv.slice(2).map(s=>{const [key,...v]=s.replace(/^--/,'').split('=');return [key,v.join('=')||'1'];}));
  const jobs=familyCases(),generatorSha256=sha(await readFile(fileURLToPath(import.meta.url))),frozen=manifest(jobs,generatorSha256);
  if(args.freeze){await writeFile(args.freeze,JSON.stringify(frozen,null,2),{flag:'wx'});console.log(JSON.stringify({type:'freeze',families:jobs.length,generatorSha256,corpusSha256:frozen.corpusSha256,groupCounts:Object.fromEntries([...new Set(jobs.map(j=>j.group))].map(g=>[g,jobs.filter(j=>j.group===g).length]))}));return;}
  if(!args.manifest||!args.out)throw Error('Use --freeze=MANIFEST first; then isolated snapshot --manifest=MANIFEST --out=RESULTS [--mode=canonical|caps|samples] [--snapshot=SHA]');
  const saved=JSON.parse(await readFile(args.manifest,'utf8'));if(JSON.stringify(saved)!==JSON.stringify(frozen))throw Error('Frozen generator or pixels/latent truth changed; refusing to score.');
  // Deliberately load algorithms only AFTER checking the frozen inputs.
  const {analyzeScreenRgbaV2}=await import('../shared/screenAnalysisV2');
  const {diagnoseScreenRgbaV4Experimental}=await import('../shared/screenAnalysisV4Experimental');
  const {screenSourceInks,screenDeltaE2000}=await import('../shared/screenAnalysis');
  const {screenRgbToLabD50}=await import('../shared/screenColorLab');
  const {createDesignerProxy}=await import('./lib/designerProxy');
  const book=[];for(const r of [0,64,128,192,255])for(const g of [0,64,128,192,255])for(const b of [0,64,128,192,255])book.push({name:`Diagnostic RGB ${hex([r,g,b])}`,hex:hex([r,g,b])});
  function sourceMatching(truth:readonly V2Rgb[],reported:readonly V2Rgb[]){
    // Maximum one-to-one matching of authored independent true pigments:
    // one reported near shade cannot claim two protected source colors.
    const assigned=new Int16Array(reported.length).fill(-1),pairs=truth.map(t=>reported.map((r,j)=>({j,d:screenDeltaE2000(screenRgbToLabD50(t),screenRgbToLabD50(r))})).filter(x=>x.d<=8).sort((a,b)=>a.d-b.d||a.j-b.j).map(x=>x.j));
    function match(i:number,seen:Uint8Array):boolean{for(const j of pairs[i])if(!seen[j]){seen[j]=1;if(assigned[j]<0||match(assigned[j],seen)){assigned[j]=i;return true;}}return false;}
    for(let i=0;i<truth.length;i++)match(i,new Uint8Array(reported.length));return {matched:[...assigned].filter(i=>i>=0).length,missing:truth.filter((_,i)=>!assigned.includes(i)).map(hex)};
  }
  interface Row {id:string;group:Kind;sample:string;engine:string;cap:number;elapsedMs:number;status:ScreenAnalysis['status'];unconfirmed:boolean;codes:string[];decision?:string;expected:number|null;count:number;source:string[];sourceTruth:number;sourceMatched:number;sourceMissing:string[];observedTruth:number;observedMatched:number;exactCount:boolean|null;correctAuto:boolean;unsafeAuto:boolean;manualNumeric:boolean;wrongManualNumeric:boolean;photoManual:boolean;photoNumeric:boolean;mutation:boolean;sourceSignature:string;roleSignature:string}
  const mode=args.mode??'canonical';if(!['canonical','caps','samples'].includes(mode))throw Error('Unknown scoring mode.');
  const rows:Row[]=[];
  for(const j of jobs){
    if(mode==='caps'&&!CAPS.includes(j.id)||mode==='samples'&&!SAMPLES.includes(j.id))continue;
    const variants=mode==='samples'?[{name:'smooth512',proxy:createDesignerProxy(j.pixels,j.w,j.h,512,'smooth')},{name:'nearest512',proxy:createDesignerProxy(j.pixels,j.w,j.h,512,'nearest')}]:[{name:'native',proxy:{rgba:j.pixels,width:j.w,height:j.h}}];
    const observed=j.pigments.filter(c=>{for(let p=0;p<j.pixels.length;p+=4)if(j.pixels[p+3]&&j.pixels[p]===c[0]&&j.pixels[p+1]===c[1]&&j.pixels[p+2]===c[2])return true;return false;});
    for(const {name,proxy} of variants)for(const cap of mode==='caps'?[2,6,12]:[6])for(const engine of ['v2','v4.1']){
      const data=new Uint8ClampedArray(proxy.rgba),before=sha(data),options:ScreenAnalysisOptions={fabricHex:j.fabricHex,technology:j.technology,maxForms:cap,book},optionsBefore=JSON.stringify(options),start=performance.now();
      let a:ScreenAnalysis,decision:string|undefined;if(engine==='v2')a=analyzeScreenRgbaV2(data,proxy.width,proxy.height,options);else{const d=diagnoseScreenRgbaV4Experimental(data,proxy.width,proxy.height,options);a=d.analysis;decision=d.decision;}
      const elapsedMs=round(performance.now()-start),source=screenSourceInks(a.inks).map(i=>i.sourceHex),truthMatch=sourceMatching(j.pigments,source.map(rgbFromHex)),obsMatch=sourceMatching(observed,source.map(rgbFromHex)),count=a.inks.length,unconfirmed=!!a.formCountsUnconfirmed,exactCount=j.expectedForms===null?null:count===j.expectedForms;
      const correctAuto=a.status==='ok'&&!unconfirmed&&exactCount===true&&truthMatch.matched===j.pigments.length&&count<=cap,unsafeAuto=a.status==='ok'&&!correctAuto,manualNumeric=a.status==='manual'&&!unconfirmed&&count>0;
      const row:Row={id:j.id,group:j.group,sample:name,engine,cap,elapsedMs,status:a.status,unconfirmed,codes:a.reviewCodes??[],decision,expected:j.expectedForms,count,source,sourceTruth:j.pigments.length,sourceMatched:truthMatch.matched,sourceMissing:truthMatch.missing,observedTruth:observed.length,observedMatched:obsMatch.matched,exactCount,correctAuto,unsafeAuto,manualNumeric,wrongManualNumeric:manualNumeric&&(exactCount===false||truthMatch.matched!==j.pigments.length),photoManual:j.group==='photo-negative'&&a.status==='manual',photoNumeric:j.group==='photo-negative'&&manualNumeric,mutation:before!==sha(data)||optionsBefore!==JSON.stringify(options),sourceSignature:source.map(s=>s.toLowerCase()).sort().join(','),roleSignature:a.inks.map(x=>`${x.role}:${x.sourceHex}:${x.whiteArtwork?.sourceHex??''}`).sort().join(',')};rows.push(row);console.log(JSON.stringify(row));
    }
  }
  const quantile=(n:number[],p:number)=>{const v=n.slice().sort((a,b)=>a-b);return v.length?v[Math.min(v.length-1,Math.ceil(v.length*p)-1)]:null;};
  const summarize=(r:Row[])=>({cases:r.length,knownCountCases:r.filter(x=>x.expected!==null).length,exactCount:r.filter(x=>x.exactCount===true).length,sourceMatched:r.reduce((s,x)=>s+x.sourceMatched,0),sourceTruth:r.reduce((s,x)=>s+x.sourceTruth,0),observedMatched:r.reduce((s,x)=>s+x.observedMatched,0),observedTruth:r.reduce((s,x)=>s+x.observedTruth,0),correctAuto:r.filter(x=>x.correctAuto).length,unsafeAuto:r.filter(x=>x.unsafeAuto).length,manual:r.filter(x=>x.status==='manual').length,manualNumeric:r.filter(x=>x.manualNumeric).length,wrongManualNumeric:r.filter(x=>x.wrongManualNumeric).length,photoManual:r.filter(x=>x.photoManual).length,photoCases:r.filter(x=>x.group==='photo-negative').length,photoNumeric:r.filter(x=>x.photoNumeric).length,mutations:r.filter(x=>x.mutation).length,medianMs:quantile(r.map(x=>x.elapsedMs),.5),p95Ms:quantile(r.map(x=>x.elapsedMs),.95)});
  const summary=Object.fromEntries(['v2','v4.1'].map(engine=>[engine,{all:summarize(rows.filter(r=>r.engine===engine)),groups:Object.fromEntries([...new Set(jobs.map(j=>j.group))].map(g=>[g,summarize(rows.filter(r=>r.engine===engine&&r.group===g))]))}]));
  const pressInvariance=mode==='caps'?Object.fromEntries(['v2','v4.1'].map(engine=>{let same=0,total=0;const mismatches=[];for(const id of CAPS){const r=rows.filter(q=>q.id===id&&q.engine===engine);if(!r.length)continue;total++;if(r.every(x=>x.count===r[0].count&&x.sourceSignature===r[0].sourceSignature&&x.roleSignature===r[0].roleSignature))same++;else mismatches.push(id);}return[engine,{same,total,mismatches}];})):undefined;
  const result={type:'summary',mode,corpusSha256:frozen.corpusSha256,generatorSha256,snapshotSha256:args.snapshot??null,summary,pressInvariance};await writeFile(args.out,JSON.stringify({result,rows},null,2),{flag:'wx'});console.log(JSON.stringify(result));
}
const round=(x:number)=>Math.round(x*10)/10;
await main();
