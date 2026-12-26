import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {
  analyzeScreenRgba, MAX_SCREEN_ANALYSIS_PIXELS, screenDeltaE2000, screenMatchPercent, screenRgbToLab,
  type ScreenAnalysisOptions, type ScreenInkSample,
} from '../../shared/screenAnalysis';

type Pixel=[number,number,number,number];
const book:ScreenInkSample[]=[
  {name:'Тест-красный',hex:'#ff0000'},{name:'Тест-синий',hex:'#0000ff'},
  {name:'Тест-зелёный',hex:'#00ff00'},{name:'Тест-чёрный',hex:'#000000'},
  {name:'Тест-белый',hex:'#ffffff'},{name:'Тест-жёлтый',hex:'#ffff00'},
  {name:'Тест-пурпурный',hex:'#ff00ff'},{name:'Тест-голубой',hex:'#00ffff'},
  {name:'Тест-фиолетовый',hex:'#800080'},{name:'Тест-розовый',hex:'#ff8080'},
  {name:'Тест-тёмно-красный',hex:'#990000'}, {name:'Тест-серый',hex:'#808080'},
];
const opts:ScreenAnalysisOptions={fabricHex:'#ffffff',book,maxForms:6,technology:'plastisol'};
function raster(w:number,h:number,pixel:(x:number,y:number)=>Pixel){
  const rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)rgba.set(pixel(x,y),(y*w+x)*4);
  return rgba;
}
const colors=(a:ReturnType<typeof analyzeScreenRgba>)=>a.inks.filter(x=>x.role==='ink').map(i=>i.sourceHex).sort();
const red:Pixel=[255,0,0,255],blue:Pixel=[0,0,255,255];
const run=(w:number,h:number,fn:(x:number,y:number)=>Pixel,options:Partial<ScreenAnalysisOptions>={})=>analyzeScreenRgba(raster(w,h,fn),w,h,{...opts,...options});

test('CIEDE2000 agrees with Sharma/Wu/Dalal reference values (including circular hue)',()=>{
  const pairs=[
    [[50,2.6772,-79.7751],[50,0,-82.7485],2.0425],
    [[50,3.1571,-77.2803],[50,0,-82.7485],2.8615],
    [[50,2.8361,-74.02],[50,0,-82.7485],3.4412],
    [[50,-1.3802,-84.2814],[50,0,-82.7485],1],
    [[50,0,0],[50,-1,2],2.3669],
    [[50,2.49,-.001],[50,-2.49,.0011],7.2195],
    [[60.2574,-34.0099,36.2677],[60.4626,-34.1751,39.4387],1.2644],
  ] as const;
  for(const [a,b,expected] of pairs){assert.ok(Math.abs(screenDeltaE2000(a,b)-expected)<.00015);assert.ok(Math.abs(screenDeltaE2000(a,b)-screenDeltaE2000(b,a))<1e-8);}
  const lab=screenRgbToLab([255,0,0]);assert.ok(Math.abs(lab[0]-53.24)<.02);
  assert.equal(screenMatchPercent(0),100);assert.ok(screenMatchPercent(2)>screenMatchPercent(10));
});
test('continuous alpha for a red logo does not create extra shades and hidden colors do not print',()=>{
  const a=run(256,64,(x)=>x<64?[0,255,0,0]:[255,0,0,Math.max(1,x-64)]);
  assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#ff0000']);
  assert.equal(a.inks[0].coverage,100);assert.equal(a.inks[0].matchPercent,100);
  const empty=run(32,32,()=>[123,40,255,0]);assert.equal(empty.status,'empty');assert.deepEqual(empty.inks,[]);
});
test('explicit colored fabric always has one additional white plastisol base; top white is distinct',()=>{
  const a=run(64,64,x=>x<32?red:[255,255,255,255],{fabricHex:'#050506'});
  assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#ff0000','#ffffff']);
  assert.equal(a.inks.length,3);assert.equal(a.inks[0].role,'underbase');
  assert.equal(a.inks[0].deltaE,null);assert.equal(a.inks[0].matchPercent,null);
  assert.equal(run(32,32,()=>red,{fabricHex:'#fefefe',maxForms:1}).status,'manual');
});
test('small saturated accent below .1 percent is preserved, including one isolated opaque pixel',()=>{
  for(const n of [1,8]){
    const a=run(256,256,(x,y)=>x<n&&y<n?blue:red);
    assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#0000ff','#ff0000']);
  }
});
test('two similar-hue but distinct flat logos are not compressed; all physical forms retained above limit',()=>{
  const a=run(64,64,x=>x<32?red:[255,128,128,255]);assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#ff0000','#ff8080']);
  const stripes:Pixel[]=[red,blue,[0,255,0,255],[255,255,0,255],[255,0,255,255],[0,255,255,255]];
  const b=run(192,96,x=>stripes[Math.min(5,Math.floor(x/32))],{fabricHex:'#222222'});
  assert.equal(b.status,'manual');assert.equal(b.inks.length,7);assert.match(b.reason!,/лимит/);
});
test('thin edge blends do not manufacture a third ink, distinct near shades retain separate estimates',()=>{
  const a=run(128,96,x=>x<63?red:x===63?[192,0,63,255]:x===64?[63,0,192,255]:blue);
  assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#0000ff','#ff0000']);
  const b=run(128,64,x=>x<64?[100,100,100,255]:[103,103,103,255],{
    book:[{name:'Test gray 100',hex:'#646464'},{name:'Test gray 103',hex:'#676767'}],
  });
  assert.equal(b.status,'ok');assert.deepEqual(colors(b),['#646464','#676767']);
  // A small intentionally mixed shade, spatially separate from the red/blue boundary,
  // must not be discarded just because it falls between red and blue in RGB.
  const c=run(128,96,(x,y)=>x===20&&y===20?[128,0,128,255]:x<64?red:blue);
  assert.equal(c.status,'ok');assert.deepEqual(colors(c),['#0000ff','#800080','#ff0000']);
  const d=run(128,64,x=>x<63?red:x===63?[128,0,128,255]:blue);
  assert.equal(d.status,'ok');assert.deepEqual(colors(d),['#0000ff','#800080','#ff0000']);
});
test('JPEG chroma edges of two strong flat inks do not add forms; a tiny compressed accent is not silently discarded',async()=>{
  const w=256,canvas=createCanvas(w,w),ctx=canvas.getContext('2d');
  ctx.fillStyle='#ff0000';ctx.fillRect(0,0,w,w);ctx.fillStyle='#0000ff';ctx.fillRect(w/2+3,0,w,w);
  const decoded=async()=>{
    const img=await loadImage(canvas.toBuffer('image/jpeg',85));
    const c=createCanvas(w,w),d=c.getContext('2d');d.drawImage(img,0,0);
    return analyzeScreenRgba(d.getImageData(0,0,w,w).data,w,w,opts);
  };
  const a=await decoded();assert.equal(a.status,'ok');assert.deepEqual(a.inks.map(x=>x.name).sort(),['Тест-красный','Тест-синий']);
  ctx.fillStyle='#00ff00';ctx.fillRect(21,27,17,18);
  const b=await decoded();assert.ok(b.inks.some(x=>x.name==='Тест-зелёный'));
  // No artificial budget reduction on the ambiguous compressed boundary.
  if(b.status==='ok')assert.equal(b.inks.length,3);else assert.equal(b.status,'manual');
});
test('a continuous neutral/tint ramp on white is estimated as one halftone ink, colored gradient is reviewed',()=>{
  const a=run(256,96,x=>[x,x,x,255]);assert.equal(a.status,'ok');assert.equal(a.inks.length,1);assert.equal(a.inks[0].name,'Тест-чёрный');
  const b=run(256,96,x=>[255,x,x,255]);assert.equal(b.status,'ok');assert.equal(b.inks.length,1);assert.equal(b.inks[0].name,'Тест-красный');
  const c=run(256,96,x=>[x,0,255-x,255]);assert.equal(c.status,'manual');
  const d=run(256,96,x=>[x,x,x,255],{fabricHex:'#123456'});assert.equal(d.status,'manual');
});
test('book absence, distant swatch, ambiguous nearest color and nonwhite water are manual',()=>{
  const a=run(32,32,()=>red,{book:[]});assert.equal(a.status,'manual');assert.equal(a.inks[0].sourceHex,'#ff0000');assert.equal(a.inks[0].matchPercent,null);assert.equal(a.inks[0].deltaE,null);
  const b=run(32,32,()=>red,{book:[{name:'Test blue',hex:'#0000ff'}]});assert.equal(b.status,'manual');assert.ok(b.inks[0].deltaE!>8);
  const c=run(32,32,()=>red,{technology:'water',fabricHex:'#121212'});assert.equal(c.status,'manual');assert.equal(c.inks.length,1);assert.match(c.reason!,/образца/);
  const d=run(32,32,()=>[255,255,255,255]);assert.equal(d.status,'manual');assert.deepEqual(colors(d),['#ffffff']);assert.match(d.reason!,/совпадает с цветом ткани/);
});
test('reject malformed raster/options and oversized inputs without analyzing or throwing',()=>{
  assert.equal(analyzeScreenRgba(new Uint8Array(4),2,2,opts).status,'manual');
  assert.equal(analyzeScreenRgba(new Uint8Array(4),MAX_SCREEN_ANALYSIS_PIXELS+1,1,opts).status,'manual');
  assert.equal(run(32,32,()=>red,{maxForms:0}).status,'manual');
  assert.equal(run(32,32,()=>red,{book:[{name:'x',hex:'#zzzzzz'}]}).status,'manual');
});
