/** Third fresh authored-native cohort, frozen before global density candidate.
 * Families intentionally vary geometry, opacity level, alignment and ambiguity.
 * Exact raw straight RGBA; no renderer, no search algorithm used to generate. */
import {createHash} from 'node:crypto';
export type RGB=readonly [number,number,number];
export type Job={id:string;w:number;h:number;rgba:Uint8ClampedArray;ink:RGB[];latent:Uint8Array[];expect:'ordinary'|'review';note:string};
const C=(r:number,g:number,b:number):RGB=>[r,g,b],A=C(212,84,66),B=C(42,126,185),C3=C(123,181,63),D=C(185,163,138),E=C(155,164,177),W=C(255,255,255);
export const hex=(c:RGB)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');export const sha=(d:string|Uint8Array|Uint8ClampedArray)=>createHash('sha256').update(d).digest('hex');
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
function make(id:string,w:number,h:number,ink:RGB[],note:string,expect:Job['expect']='ordinary'):Job{
 const rgba=new Uint8ClampedArray(w*h*4);for(let p=0;p<w*h;p++){rgba[p*4]=(p*17+99)%256;rgba[p*4+1]=(p*33+29)%256;rgba[p*4+2]=(p*47+11)%256;}
 return {id,w,h,rgba,ink,latent:ink.map(()=>new Uint8Array(w*h)),expect,note};
}
function write(j:Job,x:number,y:number,i:number,a:number,rgb:RGB=j.ink[i]){const p=y*j.w+x;for(const m of j.latent)m[p]=0;j.latent[i][p]=a;j.rgba.set([...rgb,a],4*p);}
const tone=(c:RGB,a:number,bias:number):RGB=>c.map(v=>clamp(v*(bias+(1-bias)*a/255))) as unknown as RGB;
function bands(j:Job,mode:'blocks'|'zigzag'|'islands'|'vertical',spacing:number,bias:number,straight:number){
 const lev=[255,212,184,147,108,76,37,240,255];
 for(let y=9;y<j.h-9;y++)for(let x=9;x<j.w-9;x++){
  const u=x/j.w,v=y/j.h;let i=0;
  if(mode==='blocks')i=(Math.floor(x/143)+3*Math.floor(y/117))%j.ink.length;
  else if(mode==='zigzag')i=Math.min(j.ink.length-1,Math.floor(Math.max(0,Math.min(.999,u+.06*Math.sin(v*17)))*j.ink.length));
  else if(mode==='vertical')i=Math.min(j.ink.length-1,Math.floor(v*j.ink.length));
  else {const col=Math.min(2,Math.floor(u*3)),row=Math.min(2,Math.floor(v*3)),fx=u*3-col-.5,fy=v*3-row-.5;if(Math.hypot(fx,fy)>.42)continue;i=(col+2*row)%j.ink.length;}
  const a=lev[(Math.floor((x+i*13)/(spacing+i))+2*Math.floor((y+i*29)/(spacing+2))+i)%lev.length];
  const rgb=straight>0&&(Math.floor(x/(spacing+1))+Math.floor(y/(spacing+3)))%straight===0?j.ink[i]:tone(j.ink[i],a,bias+i*.022);write(j,x,y,i,a,rgb);
 }return j;
}
export function* densityJobs():Generator<Job>{
 yield bands(make('large-odd-vertical',1091,1001,[A,B],'Two vertically separated density fields; odd dimensions over one million.'),'vertical',4,.26,0);
 yield bands(make('large-zigzag-three',1441,757,[A,B,C3],'Three hue density fields with nonlinear separating boundaries.'),'zigzag',6,.15,9);
 yield bands(make('large-island-cream-white-gray',1327,827,[D,E,W],'Separate cream, blue-gray, explicit bright white; alpha ladder on each.'),'islands',5,.12,0);
 yield bands(make('large-four-mosaic-varied',1277,991,[A,B,C3,D],'Four distinct local densities, crossing tile boundaries; periodic raw straight samples.'),'blocks',7,.18,11);
 {
  const j=bands(make('large-rare-independent-opacity',1193,899,[A,B,C3],'True third color appears only as coherent low-opacity glyph-like support.'),'zigzag',5,.21,0);
  // Remove third tone field and leave independent partial-alpha strokes.
  for(let y=9;y<j.h-9;y++)for(let x=9;x<j.w-9;x++)if(j.latent[2][y*j.w+x]){const a=j.latent[2][y*j.w+x];write(j,x,y,1,a,tone(B,a,.232));}
  for(let k=0;k<4;k++)for(let y=141+k*109;y<210+k*109;y++)for(let x=1038;x<1043;x++)write(j,x,y,2,43+18*k);yield j;
 }
 {
  const shade=tone(A,147,.18),j=bands(make('large-independent-opaque-same-ray',1177,955,[A,B,shade],'Independent opaque same-ray shade authored as broad separate plateau.'),'vertical',5,.18,0);
  // Keep the third density as its own true independent opaque swatch, no
  // extra RGB level when evaluating the plateau.
  for(let y=645;y<j.h-9;y++)for(let x=9;x<j.w-9;x++)write(j,x,y,2,255);yield j;
 }
 {
  const j=make('large-straight-translucent-wordmark',1231,911,[A,B],'Two large straight-RGB translucent regions, no opaque endpoint.');
  for(let y=24;y<j.h-24;y++)for(let x=21;x<j.w-21;x++){if((Math.floor(x/63)+Math.floor(y/67))%5===1)continue;const i=x<j.w/2?0:1,a=[25,41,71,109,155,201][(Math.floor(x/7)+Math.floor(y/9)*3)%6];write(j,x,y,i,a);}yield j;
 }
 {
  const j=make('large-ambiguous-alpha-plateau',1229,873,[], 'Independent broad RGB/alpha swatches happen to lie on exact opacity-darkening line; no repeated within-region ladder.', 'review');
  const lev=[255,193,131,69];for(let y=31;y<j.h-31;y++)for(let x=19;x<j.w-19;x++){const i=Math.min(3,Math.floor(x*4/j.w)),a=lev[i];j.rgba.set([...tone(A,a,.22),a],4*(y*j.w+x));}yield j;
 }
 {
  const j=make('large-independent-multiaxis',1087,1009,[],'Continuous multiaxis RGB and independent alpha surface, not a few authored inks.','review');
  for(let y=0;y<j.h;y++)for(let x=0;x<j.w;x++){const u=x/j.w,v=y/j.h,l=64+143*Math.sin(u*2.9)*Math.sin(v*2.8),a=clamp(35+220*(.51+.49*Math.sin(u*10.4)*Math.cos(v*8.6)));j.rgba.set([clamp(l+37*Math.sin(v*4)+19*u),clamp(l+29*Math.cos(u*6.4)-14*v),clamp(l-23+55*Math.sin((u+v)*5.7)),a],4*(y*j.w+x));}yield j;
 }
 {
  const j=make('large-opaque-tone-texture-ambiguous',1167,925,[],'Opaque tiled values can be independent paints or a density proxy; do not pretend known physical ink count.','review');
  for(let y=10;y<j.h-10;y++)for(let x=10;x<j.w-10;x++){const q=[.19,.33,.47,.61,.77,.89,1][(Math.floor(x/9)+Math.floor(y/7)*5)%7];j.rgba.set([...A.map(v=>clamp(v*q)),255],4*(y*j.w+x));}yield j;
 }
}
export function entry(j:Job){return {id:j.id,w:j.w,h:j.h,rgbaSha:sha(j.rgba),latentHashes:j.latent.map(sha),ink:j.ink.map(hex),expect:j.expect,note:j.note};}
