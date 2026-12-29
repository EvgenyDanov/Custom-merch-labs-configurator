/** Independent tonal quality challenge. No reference PSD pixels or production
 * algorithm thresholds. RGBA generated from authored coverage or continuous
 * tone scenes. Source masks are frozen; policy distinguishes known ink route
 * from ambiguous opaque multitone data. */
import {type Fixture,type RGB,type Role,truthEntry,sha} from './check-screen-designer-engine-fixtures.mts';
import fs from 'node:fs';
const black:RGB=[0,0,0],dark:RGB=[20,23,26],cream:RGB=[239,227,201],white:RGB=[255,255,255],clear:RGB=[9,117,181];
const clamp=(x:number)=>Math.max(0,Math.min(255,Math.round(x))),unit=(x:number)=>Math.max(0,Math.min(1,x));
function noise(x:number,y:number,seed:number){let h=Math.imul(x+seed,0x68e31da4)^Math.imul(y+seed*3,0xb5297a4d);h=Math.imul(h^h>>>14,0x1b56c4e9);return ((h^h>>>16)>>>0)/4294967295;}
type P={c:RGB,a:number,k:number};
const hole=():P=>({c:clear,a:0,k:-1}),ink=(c:RGB,k=0,a=255):P=>({c,k,a:clamp(a)}),inFrame=(u:number,v:number)=>u>.05&&u<.95&&v>.06&&v<.94;
function make(id:string,category:string,w:number,h:number,colors:RGB[],fabric:string,expect:Fixture['expect'],render:(u:number,v:number,x:number,y:number)=>P,roles:Role[]=[]):Fixture{
 const rgba=new Uint8ClampedArray(w*h*4),latent=new Uint8Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,p=render((x+.5)/w,(y+.5)/h,x,y);rgba.set([...p.c,p.a],4*i);latent[i]=p.k+1;}
 return {id,category,w,h,rgba,latent,truth:colors.map((rgb,j)=>({rgb,role:roles[j]??'spot'})),fabric,technology:'plastisol',expect,base:fabric!=='#ffffff'};
}
// Digital glyph-like word with continuous coverage edges, not font rendering.
function glyphCoverage(u:number,v:number){
 if(v<.23||v>.78||u<.07||u>.93)return 0; const j=Math.min(4,Math.floor((u-.07)/.172)),x=(u-.07-j*.172)/.172,y=(v-.23)/.55;
 const seg=(cx:number,cy:number,sx:number,sy:number)=>Math.min(sx-Math.abs(x-cx),sy-Math.abs(y-cy));
 const strokes=[Math.max(seg(.20,.5,.1,.45),seg(.5,.12,.34,.08),seg(.55,.48,.28,.08)),
 Math.max(seg(.20,.5,.1,.45),seg(.8,.5,.1,.45),seg(.5,.15,.25,.08)),
 Math.max(seg(.20,.5,.1,.45),seg(.5,.12,.34,.08),seg(.20+.55*y,.5,.11,.44)),
 Math.max(seg(.20,.5,.1,.45),seg(.8,.5,.1,.45),seg(.5,.67,.25,.09)),
 Math.max(seg(.48,.5,.11,.45),seg(.5,.15,.32,.08),seg(.5,.85,.32,.08))];
 return unit(.5+25*strokes[j]);
}
const oval=(u:number,v:number,cx=.5,cy=.5,rx=.4,ry=.42)=>((u-cx)/rx)**2+((v-cy)/ry)**2;
function luminanceScene(u:number,v:number,x:number,y:number,j:number){
 // Analytic optical surfaces, non-uniform illumination, overlapping
 // silhouette, spatial microtexture. Continuous light, no latent ink masks.
 const a=oval(u,v,.44,.47,.36,.41),b=oval(u,v,.69,.66,.23,.27),c=oval(u,v,.35,.30,.15,.21);
 const lit=(z:number,ux:number,vy:number)=>z<1?unit(.12+.46*Math.sqrt(1-z)+.25*Math.sin(5.2*ux-3.1*vy)+.12*Math.cos(9.2*vy+3.1*ux)):0;
 let l=.13+.15*Math.sin(3*u+2*v)+.09*Math.cos(11*u+5*v);
 if(a<1)l=.20+.58*lit(a,u,v);
 if(b<1)l=.07+.65*lit(b,1-u,v);
 if(c<1)l=.30+.63*lit(c,u,1-v);
 const micro=.055*Math.sin(81*u+45*v+4*Math.sin(v*18))+.045*Math.cos(47*u-60*v)+(noise(x,y,813+j*401)-.5)*.045;
 const spec=.18*Math.exp(-((u-.36)**2+(v-.23)**2)*120);
 return unit(l+micro+spec);
}
export function* fixtures():Generator<Fixture>{
 for(const fabric of ['#ffffff','#18242e'])yield make('glyph-alpha-'+(fabric==='#ffffff'?'paper':'dark'),'known-single-ink',487,329,[black],fabric,'ordinary',(u,v)=>{const a=glyphCoverage(u,v);return a>0?ink(black,0,255*a):hole();},['black']);
 for(const fabric of ['#ffffff','#48362e'])yield make('authored-soft-density-'+(fabric==='#ffffff'?'paper':'dark'),'known-single-ink',439,377,[black],fabric,'ordinary',(u,v)=>{const r=oval(u,v);if(r>=1)return hole();const a=unit((1-Math.sqrt(r))*2.2);return ink(black,0,255*a);},['black']);
 for(const fabric of ['#ffffff','#252d34'])yield make('authored-halftone-'+(fabric==='#ffffff'?'paper':'dark'),'known-single-ink',591,419,[black],fabric,'ordinary',(u,v,x,y)=>{if(!inFrame(u,v))return hole();const p=.18+.69*u,dx=x%7-3,dy=y%7-3;if(dx*dx+dy*dy>17*p)return hole();if(noise(x,y,741)<.065)return hole();return ink(black);},['black']);
 // Independent opaque author swatches are intentionally different paints.
 const spot:RGB[]=[[44,45,47],[106,108,109],[178,180,180],cream];
 for(const fabric of ['#ffffff','#253036'])yield make('independent-neutral-'+(fabric==='#ffffff'?'paper':'dark'),'known-independent-spot',547,417,spot,fabric,'ordinary',(u,v)=>{if(!inFrame(u,v))return hole();const k=u<.41?(v<.5?0:1):v<.49?2:3;return ink(spot[k],k);},['black','spot','spot','spot']);
 // Explicit one lithographic black ink rendered on white: opaque grayscale
 // gradient is representable digitally by a single black density. Test as a
 // known valid route, not a claim that arbitrary grayscale photographs MUST
 // be assigned one ink. Independent actual worker count tracked separately.
 yield make('authored-opaque-opacity-ramp','known-monochrome-render',593,351,[black],'#ffffff','ordinary',(u,v)=>{if(!inFrame(u,v))return hole();const q=unit((u-.05)/.90),z=clamp(255*(1-q));return ink([z,z,z]);},['black']);
 yield make('authored-opaque-stepped-ramp','known-monochrome-render',513,403,[black],'#ffffff','ordinary',(u,v)=>{if(!inFrame(u,v))return hole();const q=Math.min(6,Math.floor(7*(u-.05)/.90)),z=clamp(255*(1-q/6));return ink([z,z,z]);},['black']);
 // Dark substrates need a defensible multilayer model, not a small color
 // count from opaque photographs. Light substrate mono can have a valid
 // single ink route; record separately instead of hard false-auto label.
 for(let j=0;j<3;j++)for(const fabric of ['#ffffff','#18222b']){
  const neutral=j===0,tones=[white,[232,217,198],[190,215,221]][j] as RGB;
  yield make('opaque-optical-'+j+'-'+(fabric==='#ffffff'?'paper':'dark'),neutral&&fabric==='#ffffff'?'ambiguous-mono-light':'ambiguous-optical',613-j*48,467+j*13,[],fabric,'review',(u,v,x,y)=>{
   if(!inFrame(u,v))return hole();const l=luminanceScene(u,v,x,y,j);
   const p=tones.map((n,k)=>clamp(n*l+(neutral?0:8*Math.sin(5*u+(k+1)*v+k)))) as unknown as RGB;
   return ink(p,-1);
  });
 }
 // Opaque image with restricted near-neutral palette but colored independent
 // continuous surfaces; two abundant hues do not imply two print inks.
 for(const fabric of ['#ffffff','#322b25'])yield make('opaque-two-material-'+(fabric==='#ffffff'?'paper':'dark'),'ambiguous-optical',563,491,[],fabric,'review',(u,v,x,y)=>{
  if(oval(u,v,.5,.5,.43,.45)>1)return hole();const l=luminanceScene(u,v,x,y,17),t=unit((u-.4)*4+.30*Math.sin(v*10));
  const a=[211,195,166],b=[166,193,201],p=a.map((n,k)=>clamp((n*(1-t)+b[k]*t)*l+5*Math.sin(u*7+v*3+k))) as unknown as RGB;
  return ink(p,-1);
 });
 yield make('transparent-hidden-colors','empty',317,247,[],'#20262c','empty',()=>hole());
}
export function manifest(){const entries=Array.from(fixtures(),truthEntry),fixtureSha256=sha(fs.readFileSync(new URL(import.meta.url)));return {version:1,fixtureSha256,corpusSha256:sha(JSON.stringify(entries)),entries};}
if(process.argv[2]==='--freeze')console.log(JSON.stringify(manifest(),null,2));
