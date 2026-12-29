/** Fresh V5 authored holdout. This file is frozen before candidate examination.
 * The generator owns the latent source truth; diagnostic routes may abstain.
 * No user artwork, inferred physical overprint model or calibration data. */
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
export type RGB=readonly [number,number,number];
export type Fixture={
 id:string; kind:string; extension:'png'|'svg'; w:number;h:number; bytes:Buffer;
 rgba?:Uint8ClampedArray; inks:readonly RGB[]; visibleInks:readonly RGB[];
 maskHashes:string[]; fabric:string; technology:'plastisol'|'discharge';
 expected:'ordinary'|'review'|'unsupported'; scope:'full'|'clip-left';
 note:string;
};
const rgb=(r:number,g:number,b:number):RGB=>[r,g,b];
const white=rgb(255,255,255);
export const hex=(c:RGB)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
export const sha=(buf:string|Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(buf).digest('hex');
const iswhite=(c:RGB)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
export const expectedForms=(f:Fixture)=>f.expected==='ordinary'?(f.visibleInks.length+(f.technology==='plastisol'&&f.fabric!=='#ffffff'&&!f.visibleInks.some(iswhite)?1:0)):null;
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const crcTable=Uint32Array.from({length:256},(_,x)=>{let c=x;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;return c>>>0;});
function chunk(type:string,data=Buffer.alloc(0)){
 const t=Buffer.from(type,'ascii'),buf=Buffer.alloc(12+data.length);buf.writeUInt32BE(data.length);t.copy(buf,4);data.copy(buf,8);
 let c=0xffffffff;for(const b of t)c=(c>>>8)^crcTable[(c^b)&255];for(const b of data)c=(c>>>8)^crcTable[(c^b)&255];buf.writeUInt32BE((c^0xffffffff)>>>0,8+data.length);return buf;
}
function png(w:number,h:number,data:Uint8ClampedArray){
 const head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=6;
 const scan=Buffer.alloc(h*(w*4+1));for(let y=0;y<h;y++)scan.set(data.subarray(y*w*4,(y+1)*w*4),y*(w*4+1)+1);
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
}
type Raster=Omit<Fixture,'bytes'|'maskHashes'|'rgba'>&{rgba:Uint8ClampedArray;latent:Uint8Array[]};
function raster(id:string,kind:string,w:number,h:number,inks:RGB[],fabric:string,note:string,scope:Fixture['scope']='full',expected:Fixture['expected']='ordinary',technology:Fixture['technology']='plastisol'):Raster{
 const rgba=new Uint8ClampedArray(w*h*4);
 // Deliberately irrelevant hidden RGB. Sparse hashed colors retain realistic size.
 for(let p=0;p<w*h;p++){rgba[p*4]=(p*11+19)%256;rgba[p*4+1]=(p*47+83)%256;rgba[p*4+2]=(p*61+217)%256;}
 return {id,kind,extension:'png',w,h,rgba,inks,visibleInks:[...inks],latent:inks.map(()=>new Uint8Array(w*h)),fabric,technology,scope,expected,note};
}
function write(r:Raster,x:number,y:number,i:number,a:number,c:RGB=r.inks[i]){
 if(x<0||x>=r.w||y<0||y>=r.h)return;const p=y*r.w+x;
 for(const m of r.latent)m[p]=0;r.latent[i][p]=a;r.rgba.set([...c,a],p*4);
}
const density=(c:RGB,a:number,bias:number):RGB=>c.map(v=>clamp(v*(bias+(1-bias)*a/255))) as unknown as RGB;
function finish(r:Raster):Fixture{
 const {latent,...rest}=r;
 return {...rest,bytes:png(r.w,r.h,r.rgba),maskHashes:latent.map(sha)};
}
function texture(id:string,w:number,h:number,inks:RGB[],fabric:string,theme:'mosaic'|'bars'|'rings',pitch:number,bias:number,note:string){
 const r=raster(id,w*h>1_048_576?'native-large':'native-small',w,h,inks,fabric,note);
 const levels=[255,225,182,147,97,65,191,255];
 for(let y=11;y<h-11;y++)for(let x=11;x<w-11;x++){
  const u=x/w,v=y/h,i=theme==='mosaic'?(Math.floor(x/103)+2*Math.floor(y/117))%inks.length:theme==='bars'?Math.min(inks.length-1,Math.floor(x*inks.length/w)):Math.floor(Math.hypot(u-.5,v-.5)*12)%inks.length;
  if((x+3*y)%283===0&&theme==='rings')continue;
  const a=levels[(Math.floor((x+i*41)/pitch)+Math.floor((y+i*17)/(pitch+1))*3+i)%levels.length],c=(x+y)%23===0?inks[i]:density(inks[i],a,bias+i*.025);write(r,x,y,i,a,c);
 }return r;
}
function band(r:Raster,i:number,x0:number,x1:number,y0:number,y1:number,a=255){
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)write(r,x,y,i,a);
}
function composite(id:string,w:number,h:number,inks:RGB[],fabric:string,note:string,curved:boolean,opaque:boolean):Raster{
 const r=raster(id,'overlap',w,h,inks,fabric,note);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x/w,v=y/h,p=y*w+x;
  let a=0,pr=[0,0,0];
  for(let i=0;i<inks.length;i++){
   const center=(i+1)/(inks.length+1),d=curved?Math.hypot((u-center)/.42,(v-(i%2?.58:.42))/.38):Math.abs((i%2===0?u:v)-.47);
   const tex=(((Math.floor(x/(5+i*2))+2*Math.floor(y/(7+i)))+i*3)%11)/10;
   const q=d<.75?clamp(255*Math.min(1,(.75-d)*11)*(.27+.73*tex)):0;
   r.latent[i][p]=q;const b=q/255;
   pr=pr.map((c,k)=>c*(1-b)+inks[i][k]*b);a=a*(1-b)+b;
  }
  if(a){if(opaque)r.rgba.set([...pr.map(c=>clamp(c+(1-a)*255)),255],p*4);else r.rgba.set([...pr.map(c=>clamp(c/a)),clamp(a*255)],p*4);}
 }return r;
}
function photo(id:string,w:number,h:number,muted:boolean,logo:boolean){
 const r=raster(id,'photo',w,h,[],'#191919','Multidimensional continuous synthetic scene, not authored spot inks.','full','review');
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=x/w,v=y/h,base=61+131*Math.exp(-((u-.35)**2+(v-.41)**2)*4.7),scale=muted?.27:1;
  const fine=.53*((x*43+y*17)%19-9);
  r.rgba.set([clamp(base+scale*(32*Math.sin(v*8.6)+35*u)+fine),clamp(base-17+scale*(48*Math.cos(u*6.4)+14*v)+fine*.8),clamp(base-21+scale*(51*Math.sin((u+v)*5.7)+31*u)+fine*.4),255],4*(y*w+x));
 }
 if(logo)for(let y=25;y<61;y++)for(let x=19;x<106;x++)if(x<26||x>99||y<32||y>53)r.rgba.set([255,255,255,255],4*(y*w+x));return r;
}
function svg(id:string,body:string,inks:RGB[],visibleInks:RGB[],note:string,expect:Fixture['expected']='ordinary',scope:Fixture['scope']='full',fabric='#191919'):Fixture{
 const w=400,h=300,bytes=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">'+body+'</svg>');
 return {id,kind:'vector',extension:'svg',w,h,bytes,inks,visibleInks,fabric,technology:'plastisol',expected:expect,scope,note,maskHashes:[]};
}
export function* fixtures():Generator<Fixture>{
 // Three large texture fields, each with a different spatial frequency.
 yield finish(texture('png-native-odd-stripes',1163,937,[rgb(47,108,197),rgb(221,117,43)],'#191919','bars',5,.19,'Large odd-sized two ink density bands spanning tile boundaries.'));
 yield finish(texture('png-native-mosaic-white',1192,949,[rgb(46,156,98),white,rgb(192,53,92)],'#242934','mosaic',7,.23,'Colored fabric; white source artwork plus two separate hue families.'));
 yield finish(texture('png-native-rings-cream',1249,861,[rgb(230,197,158),rgb(163,170,181),rgb(56,134,139)],'#ffffff','rings',4,.15,'Large cream versus cool gray; same-hue density is not a reason to merge anchors.'));
 {
  const r=texture('png-native-rare-seam-ink',1121,1035,[rgb(200,63,90),rgb(39,112,171),rgb(245,207,66)],'#191919','mosaic',5,.16,'Large two density inks with separately authored one-pixel yellow line across a seam.');
  // Erase all yellow texture instances, re-render only the independent wire.
  for(let y=11;y<r.h-11;y++)for(let x=11;x<r.w-11;x++)if(r.latent[2][y*r.w+x]){const a=r.latent[2][y*r.w+x];write(r,x,y,0,a,density(r.inks[0],a,.16));}
  band(r,2,486,587,512,513);yield finish(r);
 }
 {
  const r=texture('png-native-crop-loses-anchor',1186,947,[rgb(170,59,132),rgb(57,147,113)],'#ffffff','bars',4,.14,'Real group plan crops left half; never report fully invisible ink.');
  r.scope='clip-left';r.visibleInks=[r.inks[1]];yield finish(r);
 }
 {
  const r=texture('png-native-crop-keeps-both',1183,942,[rgb(220,100,46),rgb(46,134,190)],'#202020','mosaic',4,.18,'Real group plan clips part of both source inks; both should still survive.');
  r.scope='clip-left';yield finish(r);
 }
 yield finish(texture('png-small-density-shift',283,201,[rgb(178,76,151),rgb(39,160,119)],'#ffffff','rings',3,.11,'Native small control.'));
 {
  const r=raster('png-two-translucent-wordmarks','native-small',297,186,[rgb(86,149,201),rgb(192,58,66)],'#ffffff','Two authored exact RGB marks, no opaque pixels.');
  for(let k=0;k<2;k++)for(let y=15+k*86;y<79+k*86;y++)for(let x=12;x<279;x++)if((Math.floor(x/8)+Math.floor(y/13))%4!==1)write(r,x,y,k,[24,49,82,133][(Math.floor(x/9)+Math.floor(y/11))%4]);yield finish(r);
 }
 {
  const r=texture('png-opaque-same-ray-plateau',297,217,[rgb(206,104,45),rgb(53,150,156),rgb(112,57,24)],'#ffffff','bars',5,.15,'Third authored opaque same-ray color rather than tone derived from first.');
  // Explicit independent broad swatch; its raw data is exact authored ink.
  band(r,2,199,282,24,198);yield finish(r);
 }
 {
  const r=raster('png-hidden-rgb-with-white','native-small',301,237,[white,rgb(55,130,191)],'#ffffff','Hidden RGB must not add inks; explicit white on white counts.');
  band(r,0,30,144,31,204,255);band(r,1,166,269,29,203,255);yield finish(r);
 }
 {
  const r=raster('png-independent-low-alpha-mark','native-small',358,244,[rgb(216,112,46),rgb(43,133,170),rgb(101,176,77)],'#ffffff','True low-alpha third color, longer than aliasing fringe.');
  band(r,0,20,165,25,218);band(r,1,190,339,25,218);band(r,2,173,178,40,204,33);yield finish(r);
 }
 yield finish(composite('png-overlap-curved-two',263,229,[rgb(200,61,72),rgb(38,128,187)],'#ffffff','Independent curved translucent masks with true source-over, no opaque matte.',true,false));
 yield finish(composite('png-overlap-cross-two',281,237,[rgb(61,155,121),rgb(163,54,164)],'#192234','Crossed stripes with independently varying transmissive density.',false,false));
 yield finish(composite('png-overlap-curved-three',293,253,[rgb(221,153,41),rgb(50,119,185),rgb(170,58,119)],'#ffffff','Three independently overlapping source-over layers.',true,false));
 yield finish(composite('png-overlap-white-matte',287,239,[rgb(191,63,87),rgb(49,151,117)],'#ffffff','Independent alpha fields composited onto opaque digital white, not a physical reflectance model.',true,true));
 yield finish(photo('png-photo-varying',284,228,false,false));
 yield finish(photo('png-photo-muted-with-white-logo',307,254,true,true));
 // Authored visible vector states, explicitly specified before scoring.
 const A=rgb(190,55,78),B=rgb(34,141,174),C=rgb(232,193,51),D=rgb(103,173,79);
 yield svg('svg-distinct-fill-stroke','<rect x="22" y="23" width="164" height="221" fill="'+hex(A)+'"/><circle cx="280" cy="145" r="73" fill="'+hex(B)+'" stroke="'+hex(C)+'" stroke-width="9"/>',[A,B,C],[A,B,C],'Two distinct fills and an independent wider stroke.');
 yield svg('svg-occluded-red','<rect x="40" y="28" width="140" height="160" fill="'+hex(A)+'"/><rect x="31" y="19" width="160" height="180" fill="'+hex(B)+'"/><circle cx="295" cy="177" r="56" fill="'+hex(C)+'"/>',[A,B,C],[B,C],'A color is fully occluded by an opaque shape and must not contribute.');
 yield svg('svg-off-viewport','<rect x="-100" y="40" width="99" height="90" fill="'+hex(A)+'"/><rect x="93" y="81" width="221" height="130" fill="'+hex(B)+'"/>',[A,B],[B],'Completely outside viewBox is not visible.');
 yield svg('svg-group-inheritance','<g fill="'+hex(A)+'" transform="translate(22 16)"><rect width="100" height="91"/><circle cx="170" cy="85" r="50"/><rect x="220" y="135" width="106" height="95" fill="'+hex(B)+'"/></g>',[A,B],[A,B],'Nested inherited fill and local override.');
 yield svg('svg-visible-white','<rect x="16" y="19" width="173" height="228" fill="white"/><rect x="201" y="40" width="160" height="180" fill="'+hex(A)+'"/>',[white,A],[white,A],'Explicit visible white is shared with underbase on dark.', 'ordinary','full','#202020');
 yield svg('svg-white-background','<rect width="400" height="300" fill="#ffffff"/><path d="M37 200 L150 45 L341 245 Z" fill="'+hex(D)+'"/>',[white,D],[white,D],'Do not assume authored white background is unprinted.','ordinary','full','#ffffff');
 yield svg('svg-thin-independent-line','<rect x="24" y="20" width="345" height="242" fill="'+hex(B)+'"/><path d="M46 128 L347 193" stroke="'+hex(C)+'" stroke-width="1.6" fill="none"/>',[B,C],[B,C],'Independent thin authored vector line, not raster antialias fringe.');
 yield svg('svg-group-crop','<rect x="15" y="30" width="180" height="240" fill="'+hex(A)+'"/><rect x="211" y="25" width="174" height="248" fill="'+hex(B)+'"/>',[A,B],[B],'Real group plan clips away left color.','ordinary','clip-left','#ffffff');
 yield svg('svg-unsupported-gradient','<defs><linearGradient id="g"><stop stop-color="'+hex(A)+'"/><stop offset="1" stop-color="'+hex(B)+'"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/>',[A,B],[],'Gradient explicitly outside static opaque route.','unsupported');
 yield svg('svg-unsupported-opacity','<rect x="10" y="10" width="285" height="240" fill="'+hex(A)+'"/><circle cx="220" cy="155" r="90" fill="'+hex(B)+'" opacity=".45"/>',[A,B],[],'Partially transparent overlap cannot be counted as static fills.','unsupported');
 yield svg('svg-unsupported-external','<image href="https://invalid.example.invalid/art.png" width="100" height="100"/>',[],[],'Must refuse before loading external resource.','unsupported');
 yield svg('svg-unsupported-style','<style>.a{fill:'+hex(A)+'} .a{fill:'+hex(B)+'}</style><rect class="a" x="30" y="20" width="240" height="200"/>',[A,B],[],'CSS precedence outside strict static route.','unsupported');
}
export function truthEntry(f:Fixture){return {id:f.id,kind:f.kind,extension:f.extension,w:f.w,h:f.h,sha256:sha(f.bytes),rgbaSha:f.rgba?sha(f.rgba):null,maskHashes:f.maskHashes,source:f.inks.map(hex),visible:f.visibleInks.map(hex),expected:f.expected,scope:f.scope,forms:expectedForms(f),fabric:f.fabric,technology:f.technology,note:f.note};}
