/** Independent authored screen-printing challenge. Frozen before any proposed
 * engine changes. No real artist artwork, filenames, masks, or source examples.
 * Latent roles express digital fixture construction, not a measured press. */
import {createHash} from 'node:crypto';
export type RGB=readonly[number,number,number];
export type Role='spot'|'shadow'|'white-last'|'black';
export interface Fixture {id:string;category:string;w:number;h:number;rgba:Uint8ClampedArray;truth:readonly{rgb:RGB;role:Role}[];fabric:string;technology:'plastisol'|'water'|'discharge';expect:'ordinary'|'review'|'empty';base:boolean;latent:Uint8Array}
export const sha=(x:Uint8Array|string)=>createHash('sha256').update(x).digest('hex');
export const hex=(c:RGB)=>'#'+c.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const clamp=(x:number)=>Math.max(0,Math.min(255,Math.round(x)));
const mix=(a:RGB,b:RGB,t:number):RGB=>a.map((v,k)=>clamp(v*(1-t)+b[k]*t)) as unknown as RGB;
function noise(x:number,y:number,seed:number){let v=Math.imul(x+seed,0x9e3779b1)^Math.imul(y-seed,0x85ebca77);v=Math.imul(v^(v>>>15),0xc2b2ae3d);return ((v^(v>>>16))>>>0)/4294967295;}
const paper:RGB=[255,255,255],dark:RGB=[22,25,29],invisible:RGB=[127,48,231];
type Pix={c:RGB;a:number;owner:number};
function make(id:string,category:string,w:number,h:number,colors:readonly RGB[],fabric:string,technology:Fixture['technology'],expect:Fixture['expect'],roles:readonly Role[],fn:(u:number,v:number,x:number,y:number)=>Pix):Fixture{
 const rgba=new Uint8ClampedArray(w*h*4),latent=new Uint8Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x,{c,a,owner}=fn((x+.5)/w,(y+.5)/h,x,y);rgba.set([...c,a],p*4);latent[p]=owner+1;}
 return {id,category,w,h,rgba,truth:colors.map((rgb,j)=>({rgb,role:roles[j]??'spot'})),fabric,technology,expect,base:technology==='plastisol'&&fabric!=='#ffffff',latent};
}
const hole=():Pix=>({c:invisible,a:0,owner:-1});
const fill=(c:RGB,i:number,a=255):Pix=>({c,a,owner:i});
const oval=(u:number,v:number)=>((u-.5)/.43)**2+((v-.5)/.40)**2<1;
const colorsA:RGB[]=[[26,112,143],[197,94,49],[241,213,167],[31,37,43]];
const colorsB:RGB[]=[[153,37,91],[59,132,88],[222,188,77],[47,50,73]];
export function* fixtures():Generator<Fixture>{
 // Ordinary disconnected vector-like shapes, substrate not automatically an ink.
 for(const [j,p] of [colorsA,colorsB].entries())for(const fabric of ['#ffffff','#26313b'])yield make('literal-'+j+'-'+(fabric==='#ffffff'?'light':'dark'),'literal',421,337,p.slice(0,3),fabric,'plastisol','ordinary',[],(u,v)=>{
   if(!oval(u,v))return hole();let i=v<.42?0:u<.51?1:2;return fill(p[i],i);
 });
 // Distress varies opacity but source color remains constant. A tiny connected
 // mark is distinct, as is a solid saturated almost-neutral dark contour.
 for(const [j,p] of [colorsA,colorsB].entries())yield make('distress-straight-'+j,'distress',751,587,p,'#20262c','plastisol','ordinary',['spot','spot','spot','black'],(u,v,x,y)=>{
   if(!oval(u,v))return hole();if(Math.abs(u-.69)<.0035&&v>.44&&v<.55)return fill(p[2],2);
   const i=Math.abs(u-.5)>.36||Math.abs(v-.5)>.33?3:u<.5?0:1,r=noise(x,y,721+j*397);
   if(r<.16)return hole();const a=r<.39?Math.round(80+420*(r-.16)):255;return fill(p[i],i,a);
 });
 // Two colors with smooth partial-alpha darkness linked to coverage, but pure
 // endpoints and independent opaque accent; intentionally authored digital masks.
 for(const [j,p] of [colorsA,colorsB].entries())yield make('density-alpha-'+j,'density',769,543,p.slice(0,3),'#25232c','plastisol','ordinary',[],(u,v,x,y)=>{
   if(u<.06||u>.94||v<.07||v>.93)return hole();if(Math.abs(u-.53)<.006&&Math.abs(v-.51)<.043)return fill(p[2],2);
   const i=u<.5?0:1,k=(((x>>3)*5+(y>>4)*7+j)%9)/8,a=[255,234,203,177,151,119,101,77,51][Math.round(k*8)];
   return fill(mix([0,0,0],p[i],1-.72*(1-a/255)),i,a);
 });
 // Two closely related actual independent solids; no physical color-count cap
 // may merge these because they have deliberate coherent support.
 yield make('related-separate-shades','related',512,401,[[85,131,62],[109,160,79],[25,42,38]],'#ffffff','plastisol','ordinary',[],(u,v)=>{
   if(!oval(u,v))return hole();const i=v>.73?2:v<.49?0:1;return fill([[85,131,62],[109,160,79],[25,42,38]][i] as unknown as RGB,i);
 });
 // One white artwork form on dark plastisol must share underlying screen;
 // on white it stays explicit by owner requirement. Cream remains a color.
 for(const fabric of ['#ffffff','#252d34','#704546'])yield make('explicit-white-'+fabric.slice(1),'roles',467,301,[paper,[241,224,182],[64,117,166]],fabric,'plastisol','ordinary',[],(u,v)=>{
   if(u<.07||u>.93||v<.08||v>.92)return hole();const i=u<.4?0:u<.7?1:2;return fill(([paper,[241,224,182],[64,117,166]] as RGB[])[i],i);
 });
 // Water and discharge use no plastisol substrate. Discharge white is a real
 // ink; dark and light colors are authored endpoints, not inferred tint.
 yield make('water-three','roles',513,379,[paper,[204,102,58],[71,157,138]],'#f6f1e7','water','ordinary',[],(u,v)=>{
   if(!oval(u,v))return hole();const i=v<.38?0:u+.07*Math.sin(v*10)<.5?1:2;return fill(([paper,[204,102,58],[71,157,138]] as RGB[])[i],i);
 });
 yield make('discharge-separate-tone','roles',553,441,[[112,115,118],[185,191,193],paper],'#20242a','discharge','ordinary',['shadow','spot','white-last'],(u,v)=>{
   if(!oval(u,v))return hole();const i=v<.34?2:u<.52?0:1;return fill(([[112,115,118],[185,191,193],paper] as RGB[])[i],i);
 });
 // A known single masked pale pigment over dark simulated cloth, with authored
 // white-highlight mask. This is a challenge, not guaranteed quotation truth:
 // uncalibrated opaque tints have ambiguous physical intent.
 yield make('discharge-tone-ramp','tonal',771,611,[[169,144,107],paper],'#16191d','discharge','review',['spot','white-last'],(u,v,x,y)=>{
   if(!oval(u,v))return hole();if(Math.abs(u-.5)<.027&&v>.55&&v<.77)return fill(paper,1);
   const t=.12+.83*Math.max(0,Math.sin(u*6.7+v*1.1))*Math.max(.15,.55+.45*Math.cos(v*10.2)),c=mix(dark,[169,144,107],t);
   return fill(c,0);
 });
 // Opposite physical decision: a narrow flat intentional independent accent,
 // never removed just because its coverage is tiny.
 yield make('thin-foreign-accent','accents',801,613,[[139,86,170],[52,126,150],[249,208,64]],'#1c2531','plastisol','ordinary',[],(u,v)=>{
   if(!oval(u,v))return hole();if(Math.abs(v-(.31+.25*u))<.0025&&u>.35&&u<.68)return fill([249,208,64],2);const i=u<.51?0:1;return fill(([[139,86,170],[52,126,150]] as RGB[])[i],i);
 });
 // Opaque substrate-colored area has ambiguous knockout intent.
 yield make('opaque-cloth-match','ambiguous',479,359,[[35,39,45],[216,170,85]],'#23272d','plastisol','review',[],(u,v)=>{
   if(!oval(u,v))return hole();return u<.48?fill([35,39,45],0):fill([216,170,85],1);
 });
 // Saturated but opaque continuous tone is not a two-ink quote despite hue.
 for(const [j,h] of [0,1,2].entries())yield make('photo-like-'+j,'photo',481,371,[],'#25272d','plastisol','review',[],(u,v,x,y)=>{
   const q=((u-.49)/.42)**2+((v-.51)/.39)**2;if(q>=1)return hole();
   const t=Math.max(.02,Math.min(.95,.50+.32*Math.sin(u*7.7+v*1.8)+.14*Math.sin(v*21+u*5.7))),a=.3+.65*Math.sqrt(1-q);
   const n=noise(x,y,17117+j*801),z=(n-.5)*8,base:RGB=h===0?[230,132,72]:h===1?[73,174,197]:[183,74,134];
   const c=base.map((k,i)=>clamp(k*t*a+(i+1)*Math.sin(u*16-v*7)*4+z)) as unknown as RGB;
   return fill(c,-1);
 });
 // Independent multi-hue continuous photographic gradient with restrained
 // overall saturation; not a forced CMYK/spot count.
 yield make('continuous-multi-hue','photo',631,477,[],'#ffffff','plastisol','review',[],(u,v,x,y)=>{
  if(!oval(u,v))return hole();const k=.25+.7*Math.sin(Math.PI*u)*Math.sin(Math.PI*v),z=(noise(x,y,37213)-.5)*7;
  return fill([clamp(128+95*Math.sin(13*u+3*v)*k+z),clamp(133+89*Math.sin(8*v-5*u)*k+z),clamp(122+99*Math.cos(8*u-11*v)*k+z)],-1);
 });
 // A real cap must be applied after inference, not to the detected inks.
 yield make('seven-spot-cap','equipment',521,417,[[234,73,53],[88,171,109],[64,130,204],[219,175,63],[164,75,179],[215,222,230],[34,49,61]],'#ffffff','plastisol','ordinary',[],(u,v)=>{
   if(u<.055||u>.945||v<.05||v>.95)return hole();const i=Math.min(6,Math.floor((u-.055)/.89*7));
   return fill(([[234,73,53],[88,171,109],[64,130,204],[219,175,63],[164,75,179],[215,222,230],[34,49,61]] as RGB[])[i],i);
 });
 yield make('empty-hidden-rgb','empty',323,257,[],'#202020','plastisol','empty',[],()=>hole());
}
export function truthEntry(f:Fixture){return {id:f.id,category:f.category,w:f.w,h:f.h,rgba:sha(f.rgba),latent:sha(f.latent),truth:f.truth,fabric:f.fabric,technology:f.technology,expect:f.expect,base:f.base};}
