import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {analyzeScreenRgba,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';

const book=[
  {name:'TEST Cream',hex:'#e3ddd5'},
  {name:'TEST Blue',hex:'#005aa2'},
  {name:'TEST Rose',hex:'#e7dbdb'},
  {name:'TEST Yellow',hex:'#d8d8c4'},
  {name:'TEST Lime',hex:'#91d600'},
  {name:'TEST Black',hex:'#1f2324'},
  {name:'TEST White',hex:'#ffffff'},
];
const options:ScreenAnalysisOptions={fabricHex:'#222222',book,maxForms:6,technology:'plastisol'};
type Pixel=[number,number,number,number];
const cream:Pixel=[227,221,213,255],blue:Pixel=[0,90,162,255],rose:Pixel=[231,219,219,255],yellow:Pixel=[216,216,196,255];
function raster(w:number,h:number,pixel:(x:number,y:number)=>Pixel){
  const rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)rgba.set(pixel(x,y),(y*w+x)*4);
  return analyzeScreenRgba(rgba,w,h,options);
}
const inks=(result:ReturnType<typeof analyzeScreenRgba>)=>result.inks.filter(x=>x.role==='ink');
const sourceColors=(result:ReturnType<typeof analyzeScreenRgba>)=>inks(result).map(x=>x.sourceHex).sort();

test('Двухцветный текст и тонкие синие детали после нативного масштабирования и полупрозрачных краёв',()=>{
  const canvas=createCanvas(2048,1024),ctx=canvas.getContext('2d');
  // Draw flat strokes with curved edges instead of depending on system fonts.
  ctx.fillStyle='#e3ddd5';
  for(let i=0;i<8;i++){
    ctx.beginPath();ctx.roundRect(45+i*245,70,175,365,45);ctx.fill();
    ctx.beginPath();ctx.roundRect(45+i*245,560,175,365,45);ctx.fill();
    ctx.clearRect(90+i*245,125,70,240);ctx.clearRect(90+i*245,615,70,240);
  }
  ctx.fillStyle='#005aa2';ctx.rotate(.12);
  ctx.fillRect(800,350,240,54);ctx.fillRect(800,800,230,54);
  const proxy=createCanvas(512,256),p=proxy.getContext('2d');
  p.drawImage(canvas,0,0,512,256);
  const result=analyzeScreenRgba(p.getImageData(0,0,512,256).data,512,256,options);
  assert.equal(result.status,'ok',result.reason);
  assert.equal(result.inks.length,3,JSON.stringify(result));
  assert.deepEqual(sourceColors(result),['#005aa2','#e3ddd5']);
  assert.ok(Math.abs(inks(result).reduce((sum,i)=>sum+i.coverage,0)-100)<.1);
});

test('Редкие разрозненные близкие оттенки сводятся к доминирующей краске, а отдельная плашка сохраняется',()=>{
  const noisy=raster(512,512,(x,y)=>x>448&&y<448?blue:x%11===1&&y%5===1?yellow:x%7===1&&y%6===1?rose:cream);
  assert.equal(noisy.status,'ok',JSON.stringify(noisy));
  assert.deepEqual(sourceColors(noisy),['#005aa2','#e3ddd5']);
  assert.ok(inks(noisy).find(i=>i.sourceHex==='#e3ddd5')!.coverage>89);
  const deliberate=raster(512,512,(x,y)=>x>448&&y<448?blue:x>32&&x<70&&y>32&&y<70?rose:cream);
  assert.equal(deliberate.status,'ok',JSON.stringify(deliberate));
  assert.deepEqual(sourceColors(deliberate),['#005aa2','#e3ddd5','#e7dbdb']);
});

test('Нативный полупрозрачный край с известной кремовой краской не считается отдельной белой краской',()=>{
  const canvas=createCanvas(256,256),ctx=canvas.getContext('2d');
  const gradient=ctx.createLinearGradient(0,0,256,0);
  gradient.addColorStop(0,'rgba(227,221,213,0)');gradient.addColorStop(1,'rgba(227,221,213,1)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,256,256);
  const result=analyzeScreenRgba(ctx.getImageData(0,0,256,256).data,256,256,options);
  assert.equal(result.status,'ok',JSON.stringify(result));
  assert.deepEqual(sourceColors(result),['#e3ddd5']);
  assert.ok(inks(result)[0].coverage>=99.8);
});
