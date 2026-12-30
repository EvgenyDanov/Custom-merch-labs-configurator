import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgbaV2} from '../../shared/screenAnalysisV2';
import {screenSourceInks} from '../../shared/screenAnalysis';
import {extractV2Regions,type V2Rgb} from '../../shared/screenV2Regions';
import {reduceV2Palette} from '../../shared/screenV2Reduction';
const hex=(c:V2Rgb)=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
const lin=(v:number)=>v<=10.31475?v/3294.6:((v+14.025)/269.025)**2.4;
const encode=(v:number)=>255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055);
function midpoint(a:V2Rgb,b:V2Rgb,t:number):V2Rgb{
 const channel=(k:0|1|2)=>Math.round(encode(lin(a[k])*(1-t)+lin(b[k])*t));
 return [channel(0),channel(1),channel(2)];
}
const families:{a:V2Rgb;b:V2Rgb;third:V2Rgb;t:number;layout:number}[]=[
 {a:[200,60,30],b:[30,120,190],third:[43,145,98],t:.50,layout:0},
 {a:[15,110,150],b:[230,90,24],third:[180,45,165],t:.33,layout:1},
];
const w=120,h=120;
function pixels(paint:(x:number,y:number)=>V2Rgb){
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...paint(x,y),255],4*(y*w+x));
 return d;
}
function interleave(f:typeof families[number],m:V2Rgb){
 return pixels((x,y)=>{
  const xx=Math.floor(x/4),yy=Math.floor(y/4);
  return f.layout===0?(xx%4===1&&yy%4===1?m:(xx+yy)%2?f.a:f.b):((xx+2*yy)%5===0?m:(2*xx+yy)%3===0?f.a:f.b);
 });
}
test('exact sRGB-linear local interleaved candidate mixtures revoke certainty only, preserving every ink hint across cap and substrate',()=>{
 for(const f of families){
  const m=midpoint(f.a,f.b,f.t),keys=[f.a,f.b,m].map(hex).sort(),d=interleave(f,m),copy=d.slice(),r=extractV2Regions(d,w,h),labels=r.labels.slice();
  const q=reduceV2Palette(d,w,h,r,'#ffffff');
  assert.deepEqual(q.ambiguousDependent,[m]);
  assert.deepEqual(q.removed,[]);
  assert.equal(q.reconstruction.palette.length,3);
  assert.deepEqual(r.labels,labels);
  const book=[...keys,'#ffffff'].map((hex,i)=>({name:'Test '+i,hex}));
  for(const fabricHex of ['#ffffff','#191919'])for(const maxForms of [2,6]){
   const a=analyzeScreenRgbaV2(d,w,h,{fabricHex,maxForms,technology:'plastisol',book});
   assert.equal(a.status,'manual');assert.equal(a.formCountsUnconfirmed,true);
   assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),keys);
   assert.equal(a.inks.filter(c=>c.role==='underbase').length,Number(fabricHex!=='#ffffff'));
   assert.ok(a.reviewCodes?.includes('complex'));assert.ok(!a.reviewCodes?.includes('form-limit'));
  }
  assert.deepEqual(d,copy);
 }
});
test('same linear RGB relation is not evidence against independent broad regions, isolated authored spots or unrelated texture',()=>{
 for(const f of families){
  const m=midpoint(f.a,f.b,f.t);
  for(const [d,keys] of [
   [pixels(x=>x<48?f.a:x>=78?f.b:m),[f.a,f.b,m]],
   [pixels((x,y)=>[25,52,79].some(cx=>Math.abs(x-cx)<3)&&[24,50,91].some(cy=>Math.abs(y-cy)<3)?m:x<45?f.a:f.b),[f.a,f.b,m]],
   [interleave(f,f.third),[f.a,f.b,f.third]]
  ] as [Uint8ClampedArray,V2Rgb[]][]){
   const expected=keys.map(hex).sort(),r=extractV2Regions(d,w,h),copy=d.slice(),p=reduceV2Palette(d,w,h,r,'#ffffff');
   assert.deepEqual(p.ambiguousDependent,[]);
   assert.deepEqual(p.removed,[]);
   const a=analyzeScreenRgbaV2(d,w,h,{fabricHex:'#ffffff',maxForms:6,technology:'plastisol',book:expected.map((hex,i)=>({name:'Test '+i,hex}))});
   assert.equal(a.status,'ok');assert.equal(a.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),expected);
   assert.deepEqual(d,copy);
  }
 }
});
