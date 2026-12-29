import {test} from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseV5RasterOpacity} from '../../shared/screenV5RasterOpacity';
import type {V2Rgb} from '../../shared/screenV2Regions';
const A:V2Rgb=[233,64,28],B:V2Rgb=[17,156,215],C:V2Rgb=[42,205,93],W:V2Rgb=[255,255,255];
const linear=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const encode=(x:number)=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
function make(w:number,h:number,colors:V2Rgb[],mode:'srgb'|'linear',masks:(x:number,y:number)=>number[]){
 const d=new Uint8ClampedArray(w*h*4),latent=colors.map(()=>new Float32Array(w*h));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,a=masks(x,y),v=a.map((q,j)=>q*a.slice(j+1).reduce((s,r)=>s*(1-r),1)),out=v.reduce((s,r)=>s+r,0);
  for(let j=0;j<v.length;j++)latent[j][i]=v[j];
  if(!out){d.set([127,89,20,0],4*i);continue;}
  const pre=[0,1,2].map(k=>v.reduce((s,q,j)=>s+q*(mode==='linear'?linear(colors[j][k]/255):colors[j][k]/255),0)/out);
  d.set([...pre.map(q=>Math.round((mode==='linear'?encode(q):q)*255)),Math.round(out*255)],4*i);
 }
 return {d,latent};
}
const w=156,h=132;
function bands(x:number,y:number){return [x>=20&&x<119&&y>=9&&y<123?.15+.68*(x-20)/98:0,y>=23&&y<111&&x>=6&&x<150?.13+.61*(y-23)/87:0];}
function verify(colors:V2Rgb[],d:Uint8ClampedArray,latent:Float32Array[],mode:'srgb'|'linear',width=w,height=h){
 const before=d.slice(),r=diagnoseV5RasterOpacity(d,width,height);assert.equal(r.reason,'accepted',JSON.stringify({reason:r.reason,anchors:r.anchors,domainReasons:r.domainReasons}));
 const p=r.proposal!;assert.equal(p.domain,mode);assert.equal(p.physicalInkCountCertified,false);assert.equal(p.diagnosticOnly,true);assert.equal(p.validation.accepted,true);
 assert.deepEqual(p.palette.map(x=>x.join(',')).sort(),colors.map(x=>x.join(',')).sort());
 let err=0,n=0;for(let i=0;i<width*height;i++){
  assert.equal(p.predicted[4*i+3],d[4*i+3]);assert.ok(Math.abs(p.visibleWeights.reduce((s,v)=>s+v[i],0)-d[4*i+3]/255)<1e-6);
  if(!d[i*4+3])continue;for(let j=0;j<colors.length;j++){const k=p.palette.findIndex(c=>c.join(',')===colors[j].join(','));err+=Math.abs(p.visibleWeights[k][i]-latent[j][i]);n++;}
 }
 assert.ok(err/n<.006,`visible source weights MAE ${err/n}`);assert.deepEqual(d,before);return p;
}
test('raw source-over exact RGB endpoints and two independent smooth density fields',()=>{const {d,latent}=make(w,h,[A,B],'srgb',bands);const p=verify([A,B],d,latent,'srgb');assert.ok(p.crossings.every(c=>c.pureContacts.every(x=>x>1)&&c.independentWindows>=4));});
test('linear-light source-over detects the correct encoded quantization domain',()=>{const {d,latent}=make(w,h,[A,B],'linear',bands);verify([A,B],d,latent,'linear');});
test('stepwise density texture and independent overlap do not create extra RGB inks',()=>{const {d,latent}=make(w,h,[A,B],'srgb',(x,y)=>{const a=bands(x,y);return [a[0]*[.31,.84,1,.57][Math.floor(x/4)%4],a[1]*[.77,.29,1,.55][Math.floor(y/5)%4]];});verify([A,B],d,latent,'srgb');});
test('a detached narrow opaque true accent is protected',()=>{const {d,latent}=make(w,h,[A,B,C],'srgb',(x,y)=>[...bands(x,y),y===1&&x>=10&&x<45?1:0]);verify([A,B,C],d,latent,'srgb');});
test('third independently authored visible white field remains a source ink',()=>{const width=312,height=132,{d,latent}=make(width,height,[A,B,W],'srgb',(x,y)=>x<156?[...bands(x,y),0]:[0,...bands(x-156,y)]);verify([A,B,W],d,latent,'srgb',width,height);});
test('same-chord authored opaque stripe within true overlap is not silently removed',()=>{const {d}=make(w,h,[A,B],'srgb',bands);for(let y=30;y<105;y++)d.set([125,110,122,255],4*(y*w+73));assert.equal(diagnoseV5RasterOpacity(d,w,h).proposal,undefined);});
test('changing-alpha source line inside transparent overlap cannot borrow crossing evidence',()=>{const {d}=make(w,h,[A,B],'srgb',bands);for(let y=30;y<105;y++)d.set([125,110,122,36+(y%31)],4*(y*w+73));assert.equal(diagnoseV5RasterOpacity(d,w,h).proposal,undefined);});
test('same-chord detached third shade is independently retained, not forced into two ink limit',()=>{const color:V2Rgb=[125,110,122];const {d,latent}=make(w,h,[A,B,color],'srgb',(x,y)=>[...bands(x,y),y===2&&x>=2&&x<50?1:0]);const r=diagnoseV5RasterOpacity(d,w,h);assert.ok(!r.proposal||r.proposal.palette.some(x=>x.join(',')===color.join(',')));assert.ok(r.anchors.some(x=>x.rgb.join(',')===color.join(',')));});
test('one-dimensional manufactured RGB ramp is not independent mask crossing',()=>{const {d}=make(w,h,[A,B],'srgb',(x,y)=>x<5||x>w-6||y<5||y>h-6?[0,0]:x<32?[.4+x*.009,0]:x>124?[0,.4+(x-124)*.01]:[.8*(1-(x-32)/92),.8*(x-32)/92]);assert.equal(diagnoseV5RasterOpacity(d,w,h).proposal,undefined);});
test('opaque photo-like and continuous multi-channel gradient refuse this route',()=>{const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([Math.floor(x*1.6),Math.floor(y*1.8),(x*y)%253,255],4*(y*w+x));assert.equal(diagnoseV5RasterOpacity(d,w,h).proposal,undefined);});
test('unsupported models and bounds fail closed',()=>{const {d}=make(w,h,[A,B],'srgb',bands);assert.equal(diagnoseV5RasterOpacity(d,w,h,{maxWork:12}).reason,'work-limit');assert.equal(diagnoseV5RasterOpacity(d,w+1,h).reason,'invalid-input');assert.equal(diagnoseV5RasterOpacity(new Uint8Array(4*600*600),600,600).reason,'invalid-input');});
