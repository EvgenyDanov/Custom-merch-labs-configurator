import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseScreenV5GlobalDensity} from '../../shared/screenV5GlobalDensity';
import {proposeV4NativeTiles} from '../../shared/screenV4NativeTiles';
const palette=[[208,78,43],[34,112,199]] as const,levels=[230,203,176,149,122,95];
function fixture(w:number,h:number,slope=.85,extra?:(d:Uint8Array)=>void){
 const d=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const j=x<w/2?0:1,c=palette[j],a=(x<8||x>=w-8)?255:levels[(Math.floor(x/4)+2*Math.floor(y/4))%levels.length],tone=1-slope*(1-a/255);
  d.set([...c.map(v=>Math.round(tone*v)),a],4*(y*w+x));
 }
 extra?.(d);return d;
}
test('large global density detects two raw pigments even where local tiles have no opaque anchors',t=>{
 const w=1152,h=1024,d=fixture(w,h),before=Buffer.from(d);
 const old=proposeV4NativeTiles(d,w,h);assert.notEqual(old.reason,'accepted');
 const r=diagnoseScreenV5GlobalDensity(d,w,h);assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,work:r.work}));assert.deepEqual(r.proposal?.palette,palette);assert.ok(r.proposal!.densityPixels>1_000_000);assert.ok(r.proposal!.maxPremultipliedError<=2);assert.equal(r.canPrice,false);assert.deepEqual(Buffer.from(d),before);
 t.diagnostic('bounded work '+r.work);
});
test('independent opaque third ink remains literal with two density families',()=>{
 const w=256,h=256,d=fixture(w,h,.85,a=>{for(let y=85;y<110;y++)for(let x=110;x<140;x++)a.set([40,200,75,255],4*(y*w+x));});
 const r=diagnoseScreenV5GlobalDensity(d,w,h);assert.equal(r.reason,'accepted',r.reason);assert.equal(r.proposal?.palette.length,3);assert.ok(r.proposal?.palette.some(c=>c.join(',')==='40,200,75'));
});
test('detached same-ray solid partial mark, long stripe and unexplained low-alpha accent fail closed',()=>{
 const w=256,h=256;
 const a=fixture(w,h,.85,d=>{const c=palette[0],alpha=176,t=1-.85*(1-alpha/255);for(let y=64;y<96;y++)for(let x=30;x<85;x++)d.set([...c.map(v=>Math.round(t*v)),alpha],4*(y*w+x));});
 assert.notEqual(diagnoseScreenV5GlobalDensity(a,w,h).reason,'accepted');
 const b=fixture(w,h,.85,d=>{for(let x=20;x<120;x++)d.set([20,192,60,15],4*(64*w+x));});
 assert.notEqual(diagnoseScreenV5GlobalDensity(b,w,h).reason,'accepted');
});
test('different density slopes in separated checkerboard regions are rejected without fitting every area individually',()=>{
 const w=256,h=256,d=fixture(w,h,.85,p=>{for(let y=0;y<h;y++)for(let x=8;x<w-8;x++)if(Math.floor(x/32)%2===0){const i=4*(y*w+x),a=p[i+3],c=palette[x<w/2?0:1],t=1-.5*(1-a/255);p.set([...c.map(v=>Math.round(t*v)),a],i);}});
 const r=diagnoseScreenV5GlobalDensity(d,w,h);assert.notEqual(r.reason,'accepted');
});
test('ordinary continuous photograph-like opaque RGB and budget are refused',()=>{
 const d=new Uint8Array(64*64*4);for(let p=0;p<64*64;p++)d.set([p%256,(p*13)%256,(p*7)%256,255],4*p);
 assert.equal(diagnoseScreenV5GlobalDensity(d,64,64).reason,'anchor-limit');assert.equal(diagnoseScreenV5GlobalDensity(fixture(64,64),64,64,{maxWork:1}).reason,'work-limit');
});

test('detached density texture cannot borrow distant opaque anchor through transparent gap',()=>{
 const w=256,h=256,d=fixture(w,h,.85,a=>{for(let y=0;y<h;y++)for(let x=14;x<18;x++)a[4*(y*w+x)+3]=0;});
 assert.notEqual(diagnoseScreenV5GlobalDensity(d,w,h).reason,'accepted');
});
