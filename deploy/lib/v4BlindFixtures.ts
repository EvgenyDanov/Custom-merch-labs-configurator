/**
 * V4 independently authored synthetic holdout. This module defines latent
 * independent plate masks BEFORE any separation output is observed. It does
 * not import a separation engine. RGB is a deliberately ideal digital
 * compositor, not a calibrated physical print. Keep frozen after manifest.
 */
import {createCanvas,loadImage} from '@napi-rs/canvas';

export type RGB=readonly [number,number,number];
export type Raster={w:number,h:number,d:Uint8ClampedArray};
export type Spot={id:string,rgb:RGB,mask:Uint8Array};
export type Technology='plastisol'|'discharge'|'water';
export type FixtureClass='flat'|'rare'|'density'|'overlap'|'codec'|'halftone'|'continuous-negative'|'process'|'discharge';
export type Fixture={
  id:string;kind:FixtureClass; native:Raster;
  plates:Spot[];fabricHex:string;technology:Technology;
  expectedForms:number|null;requiresReview:boolean;expectedAuto:boolean;
  sourceMatchTolerance:number;description:string;
  /** Exact target demonstrable with a synthetic compositor, not measured ink. */
  baseRole:'none'|'underbase'|'underbase-white';
  latentHashInputs:Uint8Array[];
};
type Shape=(x:number,y:number,u:number,v:number)=>number;
type Pair={id:string,rgb:RGB,shape:Shape};
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
const byte=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as RGB;
const rect=(x0:number,y0:number,x1:number,y1:number):Shape=>(x,y,u,v)=>u>=x0&&u<x1&&v>=y0&&v<y1?1:0;
const ellipse=(cx:number,cy:number,rx:number,ry:number):Shape=>(x,y,u,v)=>((u-cx)/rx)**2+((v-cy)/ry)**2<=1?1:0;
const ring=(cx:number,cy:number,rx:number,ry:number,ih:number):Shape=>(x,y,u,v)=>{const a=((u-cx)/rx)**2+((v-cy)/ry)**2;return a<=1&&a>=ih*ih?1:0};
const merge=(...f:Shape[]):Shape=>(...args)=>Math.max(...f.map(k=>k(...args)));
const cut=(a:Shape,b:Shape):Shape=>(...args)=>a(...args)*(1-b(...args));
const mod=(a:Shape,b:Shape):Shape=>(...args)=>a(...args)*b(...args);
const norm=(s:string)=>rgb(s);
const ink=(id:string,color:string,shape:Shape):Pair=>({id,rgb:norm(color),shape});
function rand(x:number,y:number,k:number):number{
 let n=Math.imul(x^0x7f4a7c15,0x9e3779b1)^Math.imul(y^0x632be59b,0x85ebca77)^Math.imul(k,0xc2b2ae3d);
 n=Math.imul(n^(n>>>16),0x7feb352d);n=Math.imul(n^(n>>>15),0x846ca68b);
 return ((n^(n>>>16))>>>0)/4294967296;
}
const encode=(v:number)=>255*(v<=.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055);
const decode=(v:number)=>v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4);
const nativeSizes=[ [592,426],[448,640],[640,368],[511,483],[573,457],[367,651] ] as const;
type Build={
 id:string;kind:FixtureClass;description:string;
 marks:Pair[];fabric?:string;technology?:Technology;model?:'encoded-alpha'|'linear-alpha'|'multiplicative';
 review?:boolean;expectAuto?:boolean;premulArtifact?:'alpha-dark'|'alpha-white';fixedSize?:readonly [number,number];
 jpegQuality?:number; codecEdge?:boolean;whiteArtwork?:boolean;
};
function build(o:Build,index:number):Fixture{
 const [w,h]=o.fixedSize??nativeSizes[index%nativeSizes.length];
 const d=new Uint8ClampedArray(w*h*4),plates=o.marks.map(m=>({id:m.id,rgb:m.rgb,mask:new Uint8Array(w*h)}));
 const model=o.model??'encoded-alpha';
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,u=(x+.5)/w,v=(y+.5)/h;
  const cv=o.marks.map((m,k)=>{const a=byte(clamp(m.shape(x,y,u,v))*255);plates[k].mask[i]=a;return a/255});
  let opacity=0;let prem=[0,0,0];let multi=[1,1,1];
  for(let k=0;k<cv.length;k++){
   const a=cv[k];if(!a)continue;
   const source=plates[k].rgb.map(c=>model==='linear-alpha'?decode(c/255):c/255);
   for(let c=0;c<3;c++){
    prem[c]=prem[c]*(1-a)+source[c]*a;
    // Generalized unit white reference, with independent optical transmission.
    multi[c]*=1-a+a*source[c];
   }
   opacity=opacity*(1-a)+a;
  }
  if(opacity===0){d.set([217,19,241,0],4*i);continue;}
  let c=prem.map(v=>255*v/opacity);
  if(model==='linear-alpha')c=prem.map(v=>encode(clamp(v/opacity)));
  if(model==='multiplicative'){
   // Remove the unprinted-white component from the visible alpha. Independent
   // binary plate endpoints are preserved; partially covered channels overlap.
   c=multi.map(v=>255*clamp((v-1+opacity)/opacity));
  }
  if(o.premulArtifact==='alpha-dark')c=c.map(v=>v*opacity);
  if(o.premulArtifact==='alpha-white')c=c.map(v=>255-(255-v)*opacity);
  d.set([...c.map(byte),byte(opacity*255)],i*4);
 }
 const fabricHex=o.fabric??'#ffffff',technology=o.technology??'plastisol';
 const requiresBase=technology==='plastisol'&&fabricHex.toLowerCase()!=='#ffffff';
 // Bright opaque white on colored plastisol is a shared physical form, not
 // one artwork form plus another base. Discharge does not get such a base.
 const white=plates.some(p=>p.rgb.every(v=>v===255));
 const expectedForms=plates.length+(requiresBase&&!white?1:0);
 return {id:o.id,kind:o.kind,native:{w,h,d},plates,fabricHex,technology,expectedForms:o.review?null:expectedForms,requiresReview:!!o.review,expectedAuto:!o.review&&(o.expectAuto??true),description:o.description,sourceMatchTolerance:o.jpegQuality&&o.jpegQuality<75?12:8,baseRole:requiresBase?(white?'underbase-white':'underbase'):'none',latentHashInputs:plates.map(p=>p.mask)};
}
function texture(seed:number,mode:'soft'|'coherent'|'halftone'):Shape{
 return (x,y,u,v)=>{
  if(mode==='soft'){
   const t=.52+.26*Math.sin(u*19-v*7)+.14*Math.sin(v*41+u*5);
   return rand(x,y,seed)<.13?0:clamp(rand(x>>2,y>>2,seed+7)*.75+t*.55);
  }
  if(mode==='coherent'){
   const a=rand(Math.floor(x/7),Math.floor(y/5),seed);
   return a<.17?0:clamp(.19+.81*a);
  }
  const phaseX=(x*Math.cos(.26)+y*Math.sin(.26))/7;
  const phaseY=(y*Math.cos(.26)-x*Math.sin(.26))/7;
  return (phaseX-Math.floor(phaseX)-.5)**2+(phaseY-Math.floor(phaseY)-.5)**2 < .04+.19*clamp(.52+.3*Math.sin(u*10+v*11)+.13*Math.cos(v*20)) ?1:0;
 };
}
const sparse=(cx:number,cy:number,s:number):Shape=>(x,y,u,v)=>Math.abs(u-cx)<s&&Math.abs(v-cy)<s?1:0;
const strip=(x0:number,x1:number,y0:number,slope:number,px:number):Shape=>(x,y,u,v)=>u>=x0&&u<x1&&Math.abs(v-y0-slope*(u-x0))<px?1:0;
const broad=ellipse(.5,.53,.42,.385);
const shapeA=merge(rect(.10,.12,.43,.70),ellipse(.28,.65,.15,.25));
const shapeB=merge(rect(.55,.18,.91,.83),ellipse(.62,.27,.15,.15));
const latentCases:Build[]=[
 {id:'f01-ivory-ochre',kind:'flat',description:'Flat cream, yellow, slate and distinct dark detail; separate authored fills.',
  marks:[ink('ivory','#e9dfbc',rect(.08,.14,.42,.62)),ink('ochre','#d6a64b',rect(.46,.13,.86,.61)),ink('slate','#78959d',ellipse(.36,.79,.19,.09)),ink('deep','#242523',ring(.8,.79,.12,.1,.57))]},
 {id:'f02-separate-close-green',kind:'flat',description:'Three independently painted close greens, not a smooth tint.',
  marks:[ink('pine','#355723',rect(.08,.12,.36,.78)),ink('leaf','#52792c',rect(.36,.12,.64,.78)),ink('chartreuse','#83a843',rect(.64,.12,.92,.78))],fabric:'#252b31'},
 {id:'f03-white-dark-share',kind:'flat',description:'Opaque white artwork and dark contour on colored cloth; one shared physical white.',
  marks:[ink('white','#ffffff',ellipse(.49,.48,.43,.38)),ink('outline','#191a1c',ring(.49,.48,.43,.38,.84)),ink('cranberry','#bd2f49',ellipse(.49,.48,.22,.21))],fabric:'#394451'},
 {id:'f04-white-light-separate',kind:'flat',description:'White artwork counted even on white fabric, plus color.',
  marks:[ink('white','#ffffff',shapeA),ink('purple','#74429b',shapeB)]},
 {id:'f05-white-only-dark',kind:'flat',description:'White-only graphic on dark cloth.',
  marks:[ink('white','#ffffff',merge(ring(.29,.48,.23,.31,.76),rect(.55,.18,.68,.78),rect(.68,.72,.91,.78)))],fabric:'#182423'},
 {id:'f06-dark-matte-on-dark',kind:'flat',description:'Opaque near-black printed mark on dark fabric, not transparent; distinct red.',
  marks:[ink('black','#161819',shapeA),ink('red','#cf3c30',shapeB)],fabric:'#151719'},
 {id:'f07-over-limit-seven',kind:'flat',description:'Seven real independently authored inks; count not clamped to equipment cap.',
  marks:['#d8c594','#202c3e','#ae3a45','#325e64','#9f8c42','#8f58bd','#ede5df'].map((c,k)=>ink('color'+k,c,rect(.07+k*.123,.16,.17+k*.123,.79))),fabric:'#263037'},
 {id:'f08-wire-red',kind:'rare',description:'Five color graphic including rare coherent red wire, width below 2 px on original.',
  marks:[ink('dark','#111923',rect(.1,.14,.48,.79)),ink('purple','#7e5d9d',rect(.49,.15,.9,.42)),ink('grey','#9ca7a9',rect(.49,.43,.9,.66)),ink('white','#ffffff',ellipse(.74,.78,.14,.08)),ink('wire','#d62923',strip(.26,.65,.19,.68,.0016))],fabric:'#27272b'},
 {id:'f09-micro-dot-accent',kind:'rare',description:'True small standalone light blue glyph separate from large dark mark.',
  marks:[ink('main','#7c3b0d',broad),ink('accent','#34bfdb',sparse(.89,.14,.006))]},
 {id:'f10-two-rare-thin',kind:'rare',description:'Two independent tiny colors as long thin strokes with repeated segment support.',
  marks:[ink('main','#38697e',shapeA),ink('main2','#b38135',shapeB),ink('rose','#e486b8',merge(strip(.15,.43,.89,-.12,.0019),strip(.15,.43,.91,-.12,.0019))),ink('green','#6aaa30',merge(strip(.60,.88,.13,-.13,.002),strip(.60,.88,.15,-.13,.002)))]},
 {id:'f11-one-density-encoded',kind:'density',description:'One source pigment varying alpha and encoded RGB-dark density; replicate texture.',
  marks:[ink('burgundy','#aa2043',merge(rect(.12,.13,.28,.84),mod(rect(.32,.13,.91,.84),texture(412,'coherent'))))],premulArtifact:'alpha-dark'},
 {id:'f12-two-density-encoded',kind:'density',description:'Two independent ink regions with translucent, dark-correlated density texture.',
  marks:[ink('amber','#d68a2e',merge(rect(.09,.17,.19,.78),mod(rect(.19,.17,.48,.78),texture(791,'coherent')))),ink('teal','#307e99',merge(rect(.83,.13,.91,.82),mod(rect(.52,.13,.83,.82),texture(336,'coherent'))))],premulArtifact:'alpha-dark'},
 {id:'f13-two-density-bright',kind:'density',description:'Two independently authored tinted/density fields whose RGB moves toward white with alpha.',
  marks:[ink('red','#8d2b37',merge(rect(.1,.15,.21,.76),mod(rect(.21,.15,.49,.76),texture(315,'soft')))),ink('blue','#26628b',merge(rect(.8,.18,.91,.85),mod(rect(.53,.18,.8,.85),texture(711,'soft'))))],premulArtifact:'alpha-white',fabric:'#23292f'},
 {id:'f14-two-density-unassociated',kind:'density',description:'Variation only in alpha, with original unassociated source RGB fixed.',
  marks:[ink('sand','#c2aa79',merge(rect(.07,.1,.19,.84),mod(rect(.19,.1,.48,.84),texture(144,'soft')))),ink('maroon','#72282c',merge(rect(.82,.18,.94,.86),mod(rect(.53,.18,.82,.86),texture(813,'soft'))))],fabric:'#20322c'},
 {id:'f15-three-density-gradient',kind:'density',description:'Three independently authored colored patches; spatially coherent smooth alpha ramps.',
  marks:[ink('teal','#317d79',merge(rect(.08,.09,.19,.84),mod(rect(.19,.09,.37,.84),(x,y,u,v)=>clamp((v-.09)/.65)))),ink('ochre','#bca34e',merge(rect(.39,.09,.49,.84),mod(rect(.49,.09,.64,.84),(x,y,u,v)=>.2+.65*clamp((v-.09)/.65)))),ink('blue','#516fb6',merge(rect(.85,.09,.94,.84),mod(rect(.67,.09,.85,.84),(x,y,u,v)=>clamp(.61+.38*Math.sin(v*17)))))]},
 {id:'f16-overlap-red-shadows',kind:'overlap',description:'Dark red second ink overlaps brighter red, with independently exposed endpoints and spatial ramp.',
  marks:[ink('red','#a73229',ellipse(.42,.52,.36,.38)),ink('dark-red','#5d1f24',merge(rect(.75,.20,.88,.62),mod(ellipse(.55,.52,.31,.31),(x,y,u,v)=>clamp(.15+.73*(u-.3)/.55+.08*Math.sin(v*15)))))],model:'encoded-alpha'},
 {id:'f17-overlap-navy-ochre-linear',kind:'overlap',description:'Independent navy and ochre overprinted with different order and soft linear light mixing.',
  marks:[ink('navy','#27466d',ellipse(.39,.46,.31,.38)),ink('ochre','#e1b14a',merge(rect(.76,.19,.87,.7),mod(ellipse(.57,.53,.31,.34),(x,y,u,v)=>clamp(.15+.8*v))))],model:'linear-alpha',fabric:'#222b2e'},
 {id:'f18-overlap-blue-red-multiplicative',kind:'overlap',description:'Two inks with a distinct overlapped optical digital state; independently visible full endpoints.',
  marks:[ink('blue','#477ead',ellipse(.39,.49,.31,.36)),ink('red','#d24138',ellipse(.61,.49,.31,.36))],model:'multiplicative'},
 {id:'f19-overlap-3-encoded',kind:'overlap',description:'Three independent colored shapes, two and triple local overlaps, full endpoints.',
  marks:[ink('gold','#c99a37',ellipse(.35,.38,.27,.27)),ink('magenta','#ad3b79',merge(rect(.08,.63,.24,.83),mod(ellipse(.47,.52,.30,.29),(x,y,u,v)=>clamp(.15+.72*u)))),ink('teal','#2b8a7b',merge(rect(.76,.65,.92,.83),mod(ellipse(.60,.36,.26,.25),(x,y,u,v)=>clamp(.24+.65*v))))],model:'encoded-alpha'},
 {id:'f20-overlap-3-multiplicative',kind:'overlap',description:'Three ink masks and dark overprint patches; no unique-color counting interpretation.',
  marks:[ink('yellow','#dbb743',ellipse(.35,.36,.27,.26)),ink('olive','#759351',ellipse(.63,.36,.27,.26)),ink('red','#ce5343',ellipse(.49,.62,.27,.26))],model:'multiplicative',fabric:'#313238'},
 {id:'f21-overlap-white-ink',kind:'overlap',description:'White printed artwork plus colored overprint with independent opaque endpoints.',
  marks:[ink('white','#ffffff',broad),ink('wine','#7d3547',merge(rect(.11,.12,.23,.35),mod(ellipse(.46,.52,.27,.30),(x,y,u,v)=>clamp(.1+.8*v))))],model:'linear-alpha',fabric:'#26333a'},
 {id:'f22-halftone-one',kind:'halftone',description:'One ink, varying discrete periodic dot density and solid independent control.',
  marks:[ink('main','#273743',merge(rect(.1,.15,.2,.85),mod(rect(.2,.15,.91,.85),texture(0,'halftone'))))]},
 {id:'f23-halftone-two',kind:'halftone',description:'Two independently authored halftone plates with significant overlap and exact anchor ends.',
  marks:[ink('rust','#c44c34',merge(rect(.09,.2,.19,.8),mod(ellipse(.40,.48,.29,.35),texture(31,'halftone')))),ink('blue','#357790',merge(rect(.81,.17,.91,.83),mod(ellipse(.60,.50,.29,.35),(x,y,u,v)=>texture(1,'halftone')(x+3,y+1,u,v))))],model:'multiplicative',fabric:'#303037'},
 {id:'f24-halftone-three',kind:'halftone',description:'Three independently authored halftone inks with shifted dot lattices and exact source endpoints.',
  marks:[ink('ochre','#cab140',merge(rect(.07,.1,.18,.84),mod(rect(.18,.1,.48,.84),(x,y,u,v)=>texture(1,'halftone')(x,y,u,v)))),ink('red','#99434a',merge(rect(.82,.1,.93,.84),mod(rect(.52,.1,.82,.84),(x,y,u,v)=>texture(1,'halftone')(x+2,y-2,u,v)))),ink('gray','#404e58',merge(rect(.35,.86,.65,.92),mod(rect(.3,.3,.7,.7),(x,y,u,v)=>texture(1,'halftone')(x-1,y+3,u,v))))],model:'multiplicative'},
 {id:'f25-jpeg-two-flat',kind:'codec',description:'Two inks, JPEG YCbCr ringing at internal and external high contrast edges only.',
  marks:[ink('dark','#192838',broad),ink('red','#b12b36',merge(rect(.21,.38,.79,.47),rect(.21,.61,.79,.71)))],jpegQuality:84},
 {id:'f26-jpeg-bone-yellow',kind:'codec',description:'Three legitimate cream/yellow/navy colors with compressed boundaries; cream distinct.',
  marks:[ink('bone','#e7d8b8',rect(.11,.15,.45,.82)),ink('amber','#cb942f',rect(.45,.15,.81,.82)),ink('navy','#2d435e',ellipse(.67,.48,.14,.23))],jpegQuality:75,fabric:'#202b2e'},
 {id:'f27-jpeg-wire',kind:'codec',description:'Compression AND a true narrow red wire; no blanket microcolor rejection.',
  marks:[ink('main','#282936',broad),ink('purple','#785caa',rect(.15,.4,.85,.77)),ink('wire','#e33628',strip(.18,.80,.52,.25,.0036))],jpegQuality:87,fabric:'#303037'},
 {id:'f28-jpeg-retained-three',kind:'codec',description:'Three known independently supported colors separated into grunge-rich silhouettes; opaque color noise due to JPEG.',
  marks:[ink('sand','#c8ae77',mod(rect(.08,.12,.35,.85),texture(300,'halftone'))),ink('green','#3d8865',mod(rect(.36,.12,.63,.85),texture(300,'halftone'))),ink('brick','#ad442e',mod(rect(.64,.12,.91,.85),texture(300,'halftone')))],jpegQuality:83},
 {id:'f29-jpeg-micro-fringe',kind:'codec',description:'Two very large high-contrast shapes with many one-pixel chroma fringes from moderate compression.',
  marks:[ink('ink','#222f36',merge(rect(.09,.12,.91,.84),ellipse(.5,.83,.20,.11))),ink('white','#ffffff',merge(ring(.31,.44,.17,.22,.66),ring(.68,.44,.16,.23,.63),rect(.24,.69,.76,.72)))],jpegQuality:68,fabric:'#2b3437'},
 {id:'f30-ambiguous-two-observed-process',kind:'process',description:'Process-like continuous density overprints with no fully exposed single-ink endpoints; physical count intentionally not treated as identifiable.',
  marks:[ink('C','#31889f',mod(broad,(x,y,u,v)=>.16+.63*clamp(.5+.4*Math.sin(u*14+v*10)))),ink('M','#b8498a',mod(broad,(x,y,u,v)=>.14+.7*clamp(.5+.42*Math.cos(v*13-u*7)))),ink('Y','#e5c747',mod(broad,(x,y,u,v)=>.12+.72*clamp(.5+.39*Math.sin(v*17+u*11))))],model:'multiplicative',review:true,fabric:'#2c3435'},
 {id:'f31-discharge-grey-white',kind:'discharge',description:'Two grey discharge shades and separately printed top white, no plastisol underbase.',
  marks:[ink('darkgray','#525253',ring(.46,.5,.38,.39,.33)),ink('lightgray','#b8b8b4',merge(rect(.76,.14,.88,.77),mod(ellipse(.46,.5,.28,.32),(x,y,u,v)=>.20+.65*v))),ink('white','#ffffff',merge(rect(.11,.78,.70,.85),ellipse(.46,.46,.12,.14)))],technology:'discharge',fabric:'#202020'},
 {id:'f32-discharge-ochre-white',kind:'discharge',description:'Muted colored shade with separate white highlight on dark; transparent fabric holes.',
  marks:[ink('tan','#a18666',merge(rect(.1,.14,.22,.77),mod(broad,(x,y,u,v)=>.15+.78*clamp(.61+.31*Math.cos(u*11+v*13))))),ink('white','#ffffff',merge(rect(.73,.18,.87,.52),ellipse(.47,.50,.11,.14)))],technology:'discharge',fabric:'#222528'},
 {id:'f33-water-flat',kind:'flat',description:'Simple three-ink vector on white with water-based technology, no white underbase.',
  marks:[ink('grey','#77848d',shapeA),ink('cream','#ece4ca',shapeB),ink('black','#26221f',ellipse(.49,.82,.16,.09))],technology:'water'},
];
function canvas(r:Raster){const c=createCanvas(r.w,r.h),cx=c.getContext('2d'),im=cx.createImageData(r.w,r.h);im.data.set(r.d);cx.putImageData(im,0,0);return c}
async function jpeg(r:Raster,quality:number):Promise<Raster>{
 const c=canvas(r),cx=c.getContext('2d');cx.globalCompositeOperation='destination-over';cx.fillStyle='#dedbd7';cx.fillRect(0,0,r.w,r.h);
 const img=await loadImage(c.toBuffer('image/jpeg',quality)),oc=createCanvas(r.w,r.h).getContext('2d');oc.drawImage(img,0,0);
 const d=oc.getImageData(0,0,r.w,r.h).data;
 for(let i=3;i<d.length;i+=4)d[i]=r.d[i];
 return {w:r.w,h:r.h,d};
}
function continuous(id:string,seed:number,fabricHex:string,mode:'portrait'|'green'|'gray'|'isolated'|'multi'):Fixture{
 const [w,h]=nativeSizes[(seed%nativeSizes.length+nativeSizes.length)%nativeSizes.length],d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const u=(x+.5)/w,v=(y+.5)/h,i=(y*w+x)*4;
  let rx=(u-.51)/.43,ry=(v-.52)/.43,r=rx*rx+ry*ry;
  if(mode==='isolated'){
   // Small but coherent continuously lit field inside a larger flat vector.
   const rr=((u-.73)/.12)**2+((v-.64)/.16)**2;
   if(rr>1){d.set((u>.08&&u<.91&&v>.1&&v<.87)?((u<.50)?[44,70,95,255]:[192,135,72,255]):[217,19,241,0],i);continue}
   rx=(u-.73)/.12;ry=(v-.64)/.16;r=rr;
  }else if(r>1){d.set([217,19,241,0],i);continue}
  const illumination=.31+.55*Math.sqrt(Math.max(0,1-r))+.09*Math.sin(u*7+v*12);
  const t=clamp(.50+.23*Math.sin((u+v)*18)+.21*Math.cos(u*22-v*13));
  const b=clamp(.51+.28*Math.sin(v*17-u*6)+.14*Math.cos(v*31+u*7));
  const f=clamp(.5+.44*Math.sin(x*1.72+y*.31));
  const n=(rand(x,y,seed)-.5)*11+3.1*(f-.5);
  const palette:RGB[]=mode==='portrait'?[[160,81,61],[221,155,115],[127,79,63]]:mode==='green'?[[87,119,84],[129,151,108],[51,91,67]]:mode==='gray'?[[100,108,116],[168,166,159],[97,99,112]]:mode==='multi'?[[165,91,156],[95,180,167],[173,155,82]]:[[141,126,116],[178,156,139],[88,104,111]];
  const q=palette[0].map((k,c)=>byte(illumination*((k*(1-t)+palette[1][c]*t)*(1-b*.53)+palette[2][c]*b*.53)+n));
  d.set([...q,byte(255*clamp((1-r)*18))],i);
 }
 return {id,kind:'continuous-negative',native:{w,h,d},plates:[],fabricHex,technology:'plastisol',expectedForms:null,requiresReview:true,expectedAuto:false,sourceMatchTolerance:0,description:'Procedurally generated continuously varying pigment, illumination and microtexture; no independently authored plate count.',baseRole:'none',latentHashInputs:[]};
}
export async function makeV4BlindFixtures():Promise<Fixture[]>{
 const out:Fixture[]=[];
 for(let i=0;i<latentCases.length;i++){const o=latentCases[i],f=build(o,i);if(o.jpegQuality)f.native=await jpeg(f.native,o.jpegQuality);out.push(f)}
 out.push(continuous('n01-warm-rounded',42481,'#ffffff','portrait'),continuous('n02-low-chroma-green',17290,'#243029','green'),continuous('n03-neutral-fabric',9913,'#ffffff','gray'),continuous('n04-small-inset-continuity',56712,'#29343d','isolated'),continuous('n05-multihue-field',13623,'#ffffff','multi'));
 return out;
}
/** Uses same source-alpha bounding policy as the constructor. Does not alter
 * fixture, source labels, or expected latent palette. */
export function proxyFor(r:Raster,maxSide:number,nearest:boolean):Raster{
 let x0=r.w,y0=r.h,x1=0,y1=0;
 for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++)if(r.d[(y*r.w+x)*4+3]){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x+1);y1=Math.max(y1,y+1)}
 if(x1<=x0||y1<=y0){x0=0;y0=0;x1=r.w;y1=r.h}
 const sw=x1-x0,sh=y1-y0,k=maxSide/Math.max(sw,sh),w=Math.max(1,Math.round(sw*k)),h=Math.max(1,Math.round(sh*k));
 const c=createCanvas(w,h),cx=c.getContext('2d');cx.imageSmoothingEnabled=!nearest;if(!nearest)cx.imageSmoothingQuality='high';cx.drawImage(canvas(r),x0,y0,sw,sh,0,0,w,h);
 return {w,h,d:cx.getImageData(0,0,w,h).data};
}
