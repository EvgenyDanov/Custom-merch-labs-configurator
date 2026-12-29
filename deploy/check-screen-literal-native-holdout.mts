/** Independent original-image challenge: literal authored RGBA, known
 * geometry, and negative controls. No real print or engine thresholds. */
import fs from 'node:fs';
import {type Fixture,type RGB,type Role,truthEntry,sha} from './check-screen-designer-engine-fixtures.mts';
export interface Geometry {cx:number;cy:number;rotation:number;maxSideMm:number;margin:number}
export interface NativeFixture extends Fixture {geometry:Geometry;encoding:'png'|'jpeg';indeterminate?:boolean;rawTruth:RGB[];sourceIdentity:'literal'|'antialiased'|'continuous'|'lossy'}
type P={c:RGB,a:number,k:number};
const clear:RGB=[79,123,181],white:RGB=[255,255,255],black:RGB=[0,0,0];
const hole=():P=>({c:clear,a:0,k:-1}),ink=(c:RGB,k:number,a=255):P=>({c,k,a:Math.max(0,Math.min(255,Math.round(a)))});
const unit=(x:number)=>Math.max(0,Math.min(1,x)),ellipse=(u:number,v:number,x:number,y:number,rx:number,ry:number)=>((u-x)/rx)**2+((v-y)/ry)**2;
const mix=(a:RGB,b:RGB,t:number):RGB=>a.map((v,k)=>Math.round(v*(1-t)+b[k]*t)) as unknown as RGB;
function noise(x:number,y:number,s:number){let n=Math.imul(x+s,0x68e31da4)^Math.imul(y-s,0xa27d4eb2);n=Math.imul(n^(n>>>15),0x1b56c4e9);return ((n^(n>>>16))>>>0)/4294967295;}
const geom=(rotation=0,cx=200,cy=200,margin=5,maxSideMm=300):Geometry=>({cx,cy,rotation,margin,maxSideMm});
const palette:RGB[]=[[187,49,77],[48,131,123],[225,186,93],[69,82,151],[137,76,151],[194,210,212],[57,46,34],[211,111,42]];
function make(id:string,category:string,w:number,h:number,colors:RGB[],fabric:string,g:Geometry,fn:(u:number,v:number,x:number,y:number)=>P,options:{expect?:Fixture['expect'];roles?:Role[];encoding?:NativeFixture['encoding'];identity?:NativeFixture['sourceIdentity'];indeterminate?:boolean;visible?:number[]}={}):NativeFixture{
 const rgba=new Uint8ClampedArray(w*h*4),latent=new Uint8Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){let q=fn((x+.5)/w,(y+.5)/h,x,y),i=y*w+x;rgba.set([...q.c,q.a],4*i);latent[i]=q.k+1;}
 const visible=options.visible??colors.map((_,i)=>i);
 return {id,category,w,h,rgba,latent,truth:visible.map(j=>({rgb:colors[j],role:options.roles?.[j]??'spot'})),rawTruth:colors,
  fabric,technology:'plastisol',expect:options.expect??'ordinary',base:fabric!=='#ffffff',geometry:g,encoding:options.encoding??'png',sourceIdentity:options.identity??'literal',indeterminate:options.indeterminate};
}
function segmented(u:number,v:number,colors:RGB[]):P{
 if(ellipse(u,v,.50,.50,.44,.40)>1)return hole();
 const k=Math.min(colors.length-1,Math.floor(unit((u-.06)/.88)*colors.length));return ink(colors[k],k);
}
export function* fixtures():Generator<NativeFixture>{
 // Exact opaque fills with independent author intent, including close colors.
 for(const n of [2,3,5,8]){
  const p=palette.slice(0,n);yield make('literal-blocks-'+n,'literal',n===8?1493:643+n*73,521+n*41,p,n%2?'#25313b':'#ffffff',geom(n%2?17:0),(u,v)=>segmented(u,v,p));
 }
 const close:RGB[]=[[85,104,51],[91,112,58],[215,199,147],[32,39,33]];
 yield make('literal-close-paints','literal',1021,761,close,'#ffffff',geom(-21),(u,v)=>segmented(u,v,close));
 // Opaque source light/dark artwork not the same thing as transparent cloth.
 const matches:RGB[]=[black,white,[181,61,51]];
 for(const fabric of ['#ffffff','#000000'])yield make('substrate-literal-'+(fabric=== '#ffffff'?'white':'black'),'literal',947,631,matches,fabric,geom(11),(u,v)=>{
  if(ellipse(u,v,.50,.5,.44,.39)>1)return hole();const k=u<.41?0:v<.5?1:2;return ink(matches[k],k);
 },{roles:['black','white-last','spot']});
 // Independent long thin strokes and detached sparse marks. Every chosen
 // original pixel is a genuine authored paint, not a resampling fringe.
 for(const [j,w,h] of [[0,719,601],[1,1177,869],[2,1487,641]] as const){
  const p=palette.slice(0,4);yield make('thin-ink-'+j,'literal-fine',w,h,p,j===1?'#253039':'#ffffff',geom(j===0?0:j===1?-31:16),(u,v,x,y)=>{
   if(v>.12&&v<.87&&u>.12&&u<.88){
    if(y>=Math.floor(h*.38)&&y<Math.floor(h*.38)+j+1&&u>.22&&u<.77)return ink(p[2],2);
    if(u>.70&&u<.70+(4+j)/w&&v>.66&&v<.66+(6+j)/h)return ink(p[3],3);
    return ink(p[u<.51?0:1],u<.51?0:1);
   }
   return hole();
  });
 }
 // Actual transparent exact pigment; coverage varied independently, not
 // invented colors. Separate small opaque accent has independent intent.
 yield make('literal-alpha-straight','literal-alpha',1141,777,palette.slice(0,3),'#28333d',geom(23),(u,v,x,y)=>{
  if(ellipse(u,v,.50,.50,.41,.38)>1)return hole();
  if(u>.34&&u<.37&&v>.25&&v<.31)return ink(palette[2],2);
  const a=noise(x,y,67)<.08?0:Math.round(45+210*unit(.6+.4*Math.sin(u*11+v*5)));
  return a?ink(palette[u<.5?0:1],u<.5?0:1,a):hole();
 });
 // Physical left clip: the small third paint is completely outside the
 // inner contour for one job, well within in the second. Other colors
 // occupy broad right-side regions; source palette is identical.
 const clipP=palette.slice(0,3),clipFn=(u:number,v:number):P=>{
  if(u>.05&&u<.12&&v>.41&&v<.50)return ink(clipP[2],2);
  if(u>.29&&u<.91&&v>.12&&v<.87){const k=v<.5?0:1;return ink(clipP[k],k);}return hole();
 };
 yield make('safe-margin-removes-accent','literal-clip',997,681,clipP,'#263039',geom(0,115,200,15,300),clipFn,{visible:[0,1]});
 yield make('safe-margin-retains-accent','literal-clip',997,681,clipP,'#263039',geom(0,185,200,15,300),clipFn);
 // Geometry rotated and partly clipped at a diagonally crossing edge.
 // Accent remains well inside the contour in both poses.
 yield make('rotated-partial-clip','literal-clip',1037,751,palette.slice(0,4),'#ffffff',geom(32,140,165,12,300),(u,v)=>{
  if(ellipse(u,v,.50,.50,.44,.41)>1)return hole();if(ellipse(u,v,.58,.48,.025,.023)<1)return ink(palette[3],3);
  const k=v<.35?0:u<.60?1:2;return ink(palette[k],k);
 });
 // True antialiased boundary colors need not be independent inks. Preserve
 // source design if evidence allows; don't treat smooth mixtures as literal.
 for(const j of [0,1]){
  const p=palette.slice(0,3),w=863+j*307,h=641+j*79;
  yield make('authored-antialias-'+j,'antialias',w,h,p,j?'#252d33':'#ffffff',geom(j?13:0),(u,v)=>{
   if(u<.06||u>.94||v<.08||v>.92)return hole();
   const q=ellipse(u,v,.5,.5,.31,.32),k=u<.5?0:1;
   if(q<.985)return ink(p[2],2);if(q<1.015)return ink(mix(p[2],p[k],unit((q-.985)/.03)),k);
   const t=unit((u-.498)*250);return ink(mix(p[0],p[1],t),k);
  },{identity:'antialiased'});
 }
 // Lossy flat art is the same known design but coding itself creates many
 // intermediates. Alternate reconstruction is legitimate; don't mark
 // differing estimated count as error solely on hidden authored palette.
 yield make('lossy-flat-control','lossy-control',913,671,palette.slice(0,3),'#ffffff',geom(0),(u,v)=>{
   const k=u<.35?0:u<.65?1:2;return ink(palette[k],k);
 },{encoding:'jpeg',identity:'lossy',indeterminate:true});
 // Low-chroma continuous-tone optical surface, no latent physical inks.
 // Opaque image on dark/light cloth with mild material hue differences.
 for(const j of [0,1]){
  const colors:RGB[]=[[181,169,148],[151,173,180],[195,161,153]];
  yield make('continuous-control-'+j,'continuous-control',1093+j*181,743,[],j?'#253037':'#ffffff',geom(0),(u,v,x,y)=>{
    const q=ellipse(u,v,.5,.5,.38,.42),r=ellipse(u,v,.68,.61,.23,.26);
    const t=unit(.34+.22*Math.sin(6*u+2*v)+.14*Math.cos(8*v-5*u)+(q<1?.3*Math.sqrt(1-q):0)+(r<1?.09*Math.sqrt(1-r):0)+.07*Math.sin(45*u-63*v)+(noise(x,y,37+j*13)-.5)*.045);
    const p=mix(colors[0],colors[1],unit((u-.36)*3+.14*Math.sin(v*9)));const c=mix(p,colors[2],unit((v-.43)*2.1));
    return ink(c.map((z,k)=>Math.round(z*t+7*Math.sin(6*u+4*v+k))) as unknown as RGB,-1);
  },{expect:'review',encoding:j?'jpeg':'png',identity:'continuous'});
 }
}
export function nativeTruthEntry(f:NativeFixture){return {...truthEntry(f),geometry:f.geometry,encoding:f.encoding,sourceIdentity:f.sourceIdentity,rawTruth:f.rawTruth,indeterminate:!!f.indeterminate};}
export function manifest(){const entries=Array.from(fixtures(),nativeTruthEntry),fixtureSha256=sha(fs.readFileSync(new URL(import.meta.url)));return {version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};}
if(process.argv[2]==='--freeze')console.log(JSON.stringify(manifest(),null,2));
