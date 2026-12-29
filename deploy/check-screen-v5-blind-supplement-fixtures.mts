/** Fresh secondary holdout for text, real sample aggregation and digital
 * texture inference. Authored layout/masks fixed BEFORE candidate methods.
 * Text truth describes visible positive source paint, not measured ink. */
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import type {Layer} from '../shared/types';
import type {TextTypography} from '../shared/textTypography';
export type RGB=readonly [number,number,number];
export type Raster={file:string;w:number;h:number;rgba:Uint8ClampedArray;bytes:Buffer;latentHashes:string[]};
export type Family={id:string;kind:'text'|'sampling'|'texture';layers:Layer[];files:Raster[];visible:RGB[];expect:'ordinary'|'review'|'empty';fabric:string;scope:'full'|'clip-left';note:string};
const c=(r:number,g:number,b:number):RGB=>[r,g,b],A=c(201,74,103),B=c(42,137,198),C=c(230,189,63),D=c(118,171,87),W=c(255,255,255),G=c(174,167,155);
export const hex=(c:RGB)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
export const sha=(b:string|Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(b).digest('hex');
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const crc=Uint32Array.from({length:256},(_,x)=>{let a=x;for(let i=0;i<8;i++)a=a&1?(a>>>1)^0xedb88320:a>>>1;return a>>>0;});
function chunk(n:string,d=Buffer.alloc(0)){const t=Buffer.from(n),b=Buffer.alloc(12+d.length);b.writeUInt32BE(d.length);t.copy(b,4);d.copy(b,8);let v=0xffffffff;for(const x of t)v=(v>>>8)^crc[(v^x)&255];for(const x of d)v=(v>>>8)^crc[(v^x)&255];b.writeUInt32BE((v^0xffffffff)>>>0,8+d.length);return b;}
function encode(w:number,h:number,p:Uint8ClampedArray){const hd=Buffer.alloc(13);hd.writeUInt32BE(w);hd.writeUInt32BE(h,4);hd[8]=8;hd[9]=6;const lines=Buffer.alloc(h*(w*4+1));for(let y=0;y<h;y++)lines.set(p.subarray(y*w*4,(y+1)*w*4),y*(w*4+1)+1);return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hd),chunk('IDAT',deflateSync(lines)),chunk('IEND')]);}
let idNum=0;
function raster(w:number,h:number,colors:RGB[],fill:(x:number,y:number)=>{i:number;a:number;rgb?:RGB}|null):Raster{
 const rgba=new Uint8ClampedArray(w*h*4),latent=colors.map(()=>new Uint8Array(w*h));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=y*w+x,q=fill(x,y);
  rgba.set([(x*17+y*3)%256,(x*41+y*29)%256,(x*73+y*7)%256,0],4*p);
  if(q){rgba.set([...(q.rgb??colors[q.i]),q.a],4*p);latent[q.i][p]=q.a;}
 }
 return {file:'b1717171-1234-1234-1234-'+String(++idNum).padStart(12,'0')+'.png',w,h,rgba,bytes:encode(w,h,rgba),latentHashes:latent.map(sha)};
}
const typo=(o:Partial<TextTypography>={}):TextTypography=>({font:'sans',weight:'normal',italic:false,align:'center',lineHeight:1.2,letterSpacing:0,...o});
const text=(id:string,label:string,color:RGB,cx:number,cy:number,width:number,height:number,other:Partial<Layer>={}):Layer=>({id,pieceId:'front',type:'text',text:label,color:hex(color),cx,cy,width,height,rotation:0,visible:true,fontFamily:'DejaVu Sans',...other});
const image=(id:string,r:Raster,cx:number,cy:number,width:number,height:number,other:Partial<Layer>={}):Layer=>({id,pieceId:'front',type:'image',file:r.file,cx,cy,width,height,rotation:0,visible:true,srcWidthPx:r.w,srcHeightPx:r.h,...other});
function job(id:string,kind:Family['kind'],layers:Layer[],files:Raster[],visible:RGB[],note:string,fabric='#191919',expect:Family['expect']='ordinary',scope:Family['scope']='full'):Family{return {id,kind,layers,files,visible,expect,fabric,scope,note};}
export function* supplement():Generator<Family>{
 idNum=0;
 yield job('text-legacy-cyrillic','text',[text('a','ТЕСТ 42',A,60,55,78,22)],[],[A],'Legacy Cyrillic text, single exact paint.');
 yield job('text-formatted-two-separated','text',[text('a','Hello\nМир',B,36,39,42,38,{typography:typo({font:'serif',weight:'bold',italic:true,align:'left',letterSpacing:.1,lineHeight:1.45}),rotation:-13}),text('b','Вторая',C,86,84,38,21,{typography:typo({font:'mono',weight:'bold',align:'right'}),rotation:7})],[],[B,C],'Two rotated separated independent authored text paints.');
 yield job('text-same-color-multiple','text',[text('a','TEST',A,39,44,40,18,{typography:typo({font:'russo',weight:'normal'})}),text('b','ДВА',A,83,78,35,18,{typography:typo({font:'play',weight:'bold'})})],[],[A],'Two text layers, one ink.','#ffffff');
 yield job('text-explicit-white-cream','text',[text('a','WHITE',W,60,34,81,20),text('b','CREAM',G,60,85,81,21,{typography:typo({font:'lobster'})})],[],[W,G],'White ink on dark merges into base, distinct warm gray remains.');
 yield job('text-white-on-white','text',[text('a','WHITE',W,60,60,73,28,{typography:typo({font:'rubik-mono'})})],[],[W],'Explicit authored white on white as instructed.','#ffffff');
 yield job('text-hidden-layer','text',[text('a','VISIBLE',B,62,60,80,20),text('b','HIDDEN',A,59,68,85,20,{visible:false})],[],[B],'Hidden text cannot create a paint.');
 yield job('text-actual-plan-crop','text',[text('a','LEFT',A,28,54,28,15),text('b','RIGHT',B,90,54,30,17,{typography:typo({font:'serif',weight:'bold'})})],[],[B],'Real plan crops away all left text.','#ffffff','ordinary','clip-left');
 yield job('text-coincident-overdraw','text',[text('a','OVERLAY',A,60,60,82,24,{typography:typo({font:'mono',weight:'bold'})}),text('b','OVERLAY',B,60,60,82,24,{typography:typo({font:'mono',weight:'bold'})})],[],[],'Exact repeated glyph antialias coverage does not prove underlying ink gone; require review or separate positive evidence.','#ffffff','review');
 yield job('text-whitespace','text',[text('a','  \n  ',A,60,60,46,26,{typography:typo()})],[],[],'Whitespace-only layer contains no visible paint.','#ffffff','empty');
 {
  const r=raster(230,120,[B],(x,y)=>x>10&&x<220&&y>5&&y<115?{i:0,a:255}:null);
  yield job('text-plus-image-separated','text',[image('a',r,60,31,86,34),text('b','ПОДПИСЬ',C,60,87,87,19,{typography:typo({font:'play',weight:'bold'})})],[r],[B,C],'Actual mixed image + text group, source ink and text independent.');
 }
 // True spatial variation through actual group renderer, not resampling
 // the primary thumbnail and presenting it as independent evidence.
 {
  const r=raster(1251,713,[A,B,C],(x,y)=>{
   if(x<12||x>1234||y<11||y>700)return null;
   if(x>623&&x<626&&y>90&&y<617)return {i:2,a:255};
   return {i:x<625?0:1,a:255};});
  yield job('sample-long-needle','sampling',[image('a',r,60,60,88,50,{rotation:17})],[r],[A,B,C],'One genuinely independent thin stripe through two opaque planes, actual rotation.');
 }
 {
  const r=raster(997,731,[A,B,C],(x,y)=>{if(x<13||x>980||y<17||y>712)return null;return {i:(x-y*.65<130?0:x+y*.2>790?2:1),a:255};});
  yield job('sample-authored-diagonals','sampling',[image('a',r,61,60,76,58,{rotation:-21})],[r],[A,B,C],'Opaque authored diagonals with antialias only from actual group rendering.','#ffffff');
 }
 {
  const r1=raster(515,437,[A],(x,y)=>x>40&&x<474&&y>40&&y<397?{i:0,a:255}:null),
   r2=raster(747,427,[B],(x,y)=>x>35&&x<709&&y>30&&y<393?{i:0,a:255}:null);
  yield job('sample-separated-two-files','sampling',[image('a',r1,39,40,48,38,{rotation:11}),image('b',r2,81,82,47,29,{rotation:-8})],[r1,r2],[A,B],'Two source files, distinct real placement and transformations.');
 }
 {
  const r1=raster(520,440,[A],(x,y)=>x>100&&x<420&&y>120&&y<320?{i:0,a:255}:null),
   r2=raster(520,440,[B],(x,y)=>x>60&&x<460&&y>80&&y<360?{i:0,a:255}:null);
  yield job('sample-completely-occluded','sampling',[image('a',r1,60,60,68,60),image('b',r2,60,60,68,60)],[r1,r2],[B],'Lower exact ink wholly inside larger top opaque field.');
 }
 {
  const r=raster(1273,671,[A,B,C],(x,y)=>{if(y<20||y>650)return null;if(x<420)return {i:0,a:255};if(x>860)return {i:2,a:255};return {i:1,a:255};});
  yield job('sample-plan-clip','sampling',[image('a',r,60,60,86,51)],[r],[B,C],'Actual group bounds remove the left-most independent color.','#ffffff','ordinary','clip-left');
 }
 {
  const r=raster(791,587,[A,B],(x,y)=>{if(x<15||x>777||y<15||y>568)return null;const p=(Math.floor(x/7)+Math.floor(y/5)*3)%9;return {i:x<391?0:1,a:[255,255,212,183,146,107,81,47,0][p]};});
  yield job('sample-native-transparent-pattern','sampling',[image('a',r,60,60,83,58,{rotation:9})],[r],[A,B],'Real transformed transparent straight color with repeated alpha pattern.');
 }
 {
  const r=raster(584,616,[B,D],(x,y)=>{
   if(x<9||x>571||y<7||y>607)return null;const i=(Math.floor(x/13)+2*Math.floor(y/19))%2,levels=[255,207,172,111,55,0],a=levels[(Math.floor(x/4)+Math.floor(y/7)*5)%6];return {i,a};});
  yield job('texture-distress-straight-two','texture',[image('a',r,60,60,78,82)],[r],[B,D],'Straight source alpha loss and repeated multicolored distressed texture.','#ffffff');
 }
 {
  const r=raster(377,271,[A,B],(x,y)=>{if(x<6||x>370||y<6||y>263)return null;const i=x<185?0:1,levels=[255,215,179,128,88,49],a=levels[(Math.floor(x/4)+Math.floor(y/5)*3)%6],q=(.14+i*.025)+(1-.14-i*.025)*a/255;return {i,a,rgb:([A,B][i].map(v=>clamp(v*q))) as unknown as RGB};});
  yield job('texture-two-density-fields','texture',[image('a',r,60,60,83,60)],[r],[A,B],'Genuine alpha-linked RGB density law with different independent pitch.');
 }
 {
  const dark=c(97,36,50),r=raster(381,281,[A,B,dark],(x,y)=>{if(x<7||x>373||y<7||y>273)return null;
   if(x>52&&x<151&&y>138&&y<226)return {i:2,a:255};
   const i=x<186?0:1,a=[255,215,173,128,84,48][(Math.floor(x/3)+Math.floor(y/5)*2)%6],q=.21+.79*a/255;return {i,a,rgb:([A,B][i].map(v=>clamp(v*q))) as unknown as RGB};});
  yield job('texture-independent-same-ray','texture',[image('a',r,60,60,84,61)],[r],[A,B,dark],'Real independently authored opaque same-ray shade inside density motif.');
 }
 {
  const r=raster(361,287,[A,B,C],(x,y)=>{if(x<6||x>355||y<7||y>279)return null;if((x+4*y)%181===2&&x>172&&x<181)return {i:2,a:67};const i=(Math.floor(x/21)+Math.floor(y/19))%2,a=[255,223,171,129,76][(Math.floor(x/5)+2*Math.floor(y/6))%5];return {i,a};});
  yield job('texture-subtle-accent','texture',[image('a',r,60,60,80,63)],[r],[A,B,C],'Independent low-opacity short repeated accent embedded among straight-alpha fields.');
 }
 {
  const ink=c(181,91,37),r=raster(403,299,[ink],(x,y)=>{const u=(Math.floor(x/7)+Math.floor(y/5)*2)%8,q=[.22,.31,.44,.55,.67,.78,.9,1][u];return {i:0,a:255,rgb:ink.map(v=>clamp(v*q)) as unknown as RGB};});
  yield job('texture-opaque-ambiguous-pairs','texture',[image('a',r,60,60,88,65)],[r],[],'Opaque discrete RGB values may be authored spot swatches or sampled density; RGB alone supplies no alpha evidence. Do not certify count.','#ffffff','review');
 }
 {
  const near=c(189,166,135),r=raster(375,251,[G,near,B],(x,y)=>{if(x<8||x>367||y<7||y>243)return null;const i=Math.min(2,Math.floor(x*3/375)),a=[255,225,171,123,80][(Math.floor(x/3)+Math.floor(y/4)*3)%5];return {i,a};});
  yield job('texture-cream-grey-separated','texture',[image('a',r,60,60,87,58)],[r],[G,near,B],'Warm beige and gray are authored independently even under transparent texture.','#ffffff');
 }
 {
  const r=raster(316,253,[],(x,y)=>null);
  for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++){const u=x/r.w,v=y/r.h,l=70+114*Math.sin(u*2.7)*Math.sin(v*2.9),p=4*(y*r.w+x);r.rgba.set([clamp(l+45*Math.cos(u*7)+12*v),clamp(l+24*Math.sin(v*5)),clamp(l-29+54*Math.sin((u+v)*4)),255],p);}
  r.bytes=encode(r.w,r.h,r.rgba);yield job('texture-photo-negative','texture',[image('a',r,59,61,80,65)],[r],[],'Continuous multiaxis RGB field without a known authored palette.','#ffffff','review');
 }
}
export function supplementEntry(f:Family){const white=f.visible.some(c=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4);return {id:f.id,kind:f.kind,layerHash:sha(JSON.stringify(f.layers)),layers:f.layers,files:f.files.map(r=>({name:r.file,w:r.w,h:r.h,sha256:sha(r.bytes),rgbaSha:sha(r.rgba),latentHashes:r.latentHashes})),visible:f.visible.map(hex),forms:f.expect==='ordinary'?f.visible.length+(f.fabric!=='#ffffff'&&!white?1:0):f.expect==='empty'?0:null,expect:f.expect,fabric:f.fabric,scope:f.scope,note:f.note};}
