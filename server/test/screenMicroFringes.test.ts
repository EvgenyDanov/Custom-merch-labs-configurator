import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenDeltaE2000,screenRgbToLab,type ScreenAnalysis,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';

type RGB=readonly [number,number,number];
const W=288,H=224;
const book=[{name:'Synthetic black',hex:'#070707'},{name:'Synthetic gray',hex:'#5f5f5f'},{name:'Synthetic purple',hex:'#462c52'},{name:'Synthetic olive',hex:'#4d5528'},{name:'Synthetic green',hex:'#2a5530'}];
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
// Independent, deterministic synthetic colors with moderate saturation in
// different hue sectors. No customer pixel data or palette is used.
const colors:RGB[]=[[70,44,82],[77,85,40],[42,85,48]];
const chroma=(rgb:RGB)=>Math.hypot(...screenRgbToLab(rgb).slice(1));
const rgb=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)) as [number,number,number];
function grayTexture(){
  const d=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const v=clamp(125+112*Math.sin(x*.087+Math.cos(y*.11))*Math.sin(y*.077)+25*Math.sin(x*3+y*17));
    d.set([v,v,v,255],(y*W+x)*4);
  }
  return d;
}
const px=(x:number,y:number)=>(y*W+x)*4;
function isolatedFringe(color:RGB){
  const d=grayTexture(),x0=131,y0=107;
  const mean=color.reduce((sum,v)=>sum+v,0)/3;
  // Synthetic chromatic ringing on a tiny textured neutral edge: one
  // strongest color surrounded by a weakening, irregular same-axis fringe.
  for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
    const i=px(x0+dx,y0+dy);
    if(!dx&&!dy){d.set([...color,255],i);continue;}
    const l=Math.abs(dx)+Math.abs(dy);
    if(Math.abs(dx)>1||l>3)continue;
    const s=l===1?.65:l===2?.4:.23;
    const light=d[i]+(d[i]<115?30:-30);
    d.set([...color.map(v=>clamp(light+s*(v-mean))),255],i);
  }
  return d;
}
const options=(fabricHex:string):ScreenAnalysisOptions=>({fabricHex,book,maxForms:9,technology:'plastisol'});
const inks=(a:ScreenAnalysis)=>a.inks.filter(x=>x.role==='ink');
const near=(a:ScreenAnalysis,color:RGB)=>Math.min(...inks(a).map(i=>screenDeltaE2000(screenRgbToLab(rgb(i.sourceHex)),screenRgbToLab(color))));
function assertNoFringe(d:Uint8ClampedArray,fabric:string){
  const a=analyzeScreenRgba(d,W,H,options(fabric));
  const base=analyzeScreenRgba(grayTexture(),W,H,options(fabric));
  assert.equal(a.status,'ok',JSON.stringify(a));
  assert.equal(a.inks.length,base.inks.length,JSON.stringify(a));
  assert.ok(inks(a).every(i=>chroma(rgb(i.sourceHex))<=8),JSON.stringify(a));
  // Contextual absorption assigns area to an existing pigment; it must
  // not erase source pixels or quietly drop their contribution.
  assert.ok(Math.abs(inks(a).reduce((sum,i)=>sum+i.coverage,0)-100)<=.02,JSON.stringify(a));
}

test('тональный нейтральный растр: микроскопические цветные каёмки разных оттенков не требуют отдельных форм',()=>{
  for(const color of colors)for(const fabric of ['#ffffff','#191919']){
    const d=isolatedFringe(color),before=d.slice();assertNoFringe(d,fabric);assert.deepEqual(d,before,'source pixels must not be changed');
  }
});

test('такой же редкий оттенок без пространственных признаков каёмки остаётся полноценной краской',()=>{
  for(const color of colors)for(const fabric of ['#ffffff','#191919']){
    // One opaque pixel, a tiny solid motif, and a one-pixel-width stripe:
    // all have the same colors and minute area as the rejected fringe.
    for(const [w,h] of [[1,1],[3,3],[1,11]]){
      const d=grayTexture();for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...color,255],px(131+x,107+y));
      const a=analyzeScreenRgba(d,W,H,options(fabric));
      assert.equal(a.status,'ok',JSON.stringify(a));
      assert.ok(near(a,color)<=2,JSON.stringify(a));
      assert.ok(inks(a).some(i=>chroma(rgb(i.sourceHex))<=8),JSON.stringify(a));
    }
  }
});

test('отдельные мелкие краски на прозрачном фоне сохраняются после сглаживания и при слабой альфе',async()=>{
  const color:RGB=[42,85,48],c=createCanvas(W,H),ctx=c.getContext('2d');
  const img=ctx.createImageData(W,H),d=grayTexture();
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(x>=W-20||y>=H-20)d[px(x,y)+3]=0;
  // Less than 0.1% of visible area, independent from the neutral texture.
  for(let y=H-17;y<H-9;y++)for(let x=W-17;x<W-9;x++)d.set([...color,168],px(x,y));
  img.data.set(d);ctx.putImageData(img,0,0);
  const proxy=createCanvas(W*3/4,H*3/4),p=proxy.getContext('2d');p.drawImage(c,0,0,proxy.width,proxy.height);
  const analysis=analyzeScreenRgba(p.getImageData(0,0,proxy.width,proxy.height).data,proxy.width,proxy.height,options('#ffffff'));
  assert.equal(analysis.status,'ok',JSON.stringify(analysis));assert.ok(near(analysis,color)<=6,JSON.stringify(analysis));
  // Actual JPEG chroma/luma filters are covered separately: a true solid
  // micro accent must still exist even after lossy compression.
  const flat=createCanvas(W,H),f=flat.getContext('2d');f.fillStyle='#eeeeee';f.fillRect(0,0,W,H);f.drawImage(c,0,0);f.fillStyle='#2a5530';f.fillRect(W-17,H-17,8,8);
  const jpg=await loadImage(flat.toBuffer('image/jpeg',92));const decoded=createCanvas(W,H),dc=decoded.getContext('2d');dc.drawImage(jpg,0,0);
  const compressed=analyzeScreenRgba(dc.getImageData(0,0,W,H).data,W,H,options('#ffffff'));
  // Compression of a submillimeter motif can need review, but it may not
  // be accepted as a monochrome print with the distinct pigment omitted.
  if(compressed.status==='ok')assert.ok(near(compressed,color)<=12,JSON.stringify(compressed));else assert.equal(compressed.status,'manual');
});

test('гладкий белый полутоновый градиент с самостоятельным микродеталем: две формы, а не десятки серых',()=>{
  const w=256,h=96,color:RGB=[42,85,48];
  for(const ramp of [[0,0,0],[180,8,24]] as RGB[]){
    const d=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...ramp.map(v=>clamp(v+(255-v)*x/(w-1))),255],(y*w+x)*4);
    const base=analyzeScreenRgba(d,w,h,options('#ffffff'));
    assert.equal(base.status,'ok');assert.equal(base.inks.length,1,JSON.stringify(base));
    d.set([...color,255],(48*w+185)*4);
    const a=analyzeScreenRgba(d,w,h,options('#ffffff'));
    assert.equal(a.status,'ok',JSON.stringify(a));assert.equal(a.inks.length,2,JSON.stringify(a));
    assert.ok(near(a,color)<=4,JSON.stringify(a));assert.ok(near(a,ramp)<=4,JSON.stringify(a));
  }
});

test('тональный остаток: связанная с прозрачной границей светлая примесь не превращается в самостоятельный цвет',()=>{
  const base=grayTexture();
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(x<12||x>=W-20||y<8||y>=H-12)base[px(x,y)+3]=0;
  // Irregular short segments along a coverage edge. The raw RGB gets
  // lighter as coverage decreases, with multiple distinct alpha levels.
  // The actual neutral ink remains the same.
  const matte=base.slice();
  for(let y=44;y<57;y++){
    const v=base[px(12,y)];
    for(const [x,a,k] of [[11,204,.14],[10,122,.35],[9,53,.64]]){
      const t=clamp(v+(255-v)*k);
      matte.set([t,clamp(t-6),clamp(t-2),a],px(x,y));
    }
  }
  for(const maxForms of [2,6,12]){
    const opts={...options('#191919'),maxForms};
    const a=analyzeScreenRgba(matte,W,H,opts),b=analyzeScreenRgba(base,W,H,opts);
    assert.equal(a.inks.length,b.inks.length,JSON.stringify(a));
    assert.ok(inks(a).every(i=>chroma(rgb(i.sourceHex))<=14),JSON.stringify(a));
    // A real chromatic wire in a tonal image has spatially independent
    // support, even though its area is well below ordinary hue cutoffs.
    const wire=matte.slice();
    for(let i=0;i<18;i++)wire.set([235,28+i%3,34,255],px(180+i,93+Math.floor(i/4)));
    const withWire=analyzeScreenRgba(wire,W,H,opts);
    assert.ok(near(withWire,[235,28,34])<=5,JSON.stringify(withWire));
  }
});
