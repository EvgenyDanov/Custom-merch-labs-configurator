import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {
  analyzeScreenRgba, screenSourceInks, MAX_SCREEN_ANALYSIS_PIXELS, screenDeltaE2000, screenMatchPercent, screenRgbToLab,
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
const colors=(a:ReturnType<typeof analyzeScreenRgba>)=>screenSourceInks(a.inks).map(i=>i.sourceHex).sort();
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
test('white artwork shares the plastisol underbase on colored cloth, remains an independent ink on white cloth',()=>{
  const a=run(64,64,x=>x<32?red:[255,255,255,255],{fabricHex:'#050506'});
  assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#ff0000','#ffffff']);
  assert.equal(a.inks.length,2);assert.equal(a.inks[0].role,'underbase');
  assert.deepEqual(a.inks[0].whiteArtwork,{sourceHex:'#ffffff',coverage:50});
  const white=run(64,64,x=>x<32?red:[255,255,255,255]);
  assert.equal(white.status,'ok');assert.equal(white.inks.length,2);assert.ok(white.inks.every(i=>i.role==='ink'));
  assert.deepEqual(colors(white),colors(a));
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
test('book absence and nonwhite water are manual; poor or duplicated nearest match only warns',()=>{
  const a=run(32,32,()=>red,{book:[]});assert.equal(a.status,'manual');assert.equal(a.inks[0].sourceHex,'#ff0000');assert.equal(a.inks[0].matchPercent,null);assert.equal(a.inks[0].deltaE,null);
  const b=run(32,32,()=>red,{book:[{name:'Test blue',hex:'#0000ff'}]});assert.equal(b.status,'ok');assert.ok(b.inks[0].deltaE!>8);assert.match(b.reason!,/Стоимость предварительная/);
  const duplicate=run(32,32,x=>x<16?red:blue,{book:[{name:'Only one',hex:'#00ff00'}]});
  assert.equal(duplicate.status,'ok');assert.equal(duplicate.inks.length,2);assert.match(duplicate.reason!,/Разные исходные оттенки/);
  const c=run(32,32,()=>red,{technology:'water',fabricHex:'#121212'});assert.equal(c.status,'manual');assert.equal(c.inks.length,1);assert.match(c.reason!,/образца/);
  const d=run(32,32,()=>[255,255,255,255]);assert.equal(d.status,'ok');assert.deepEqual(colors(d),['#ffffff']);
});
test('reject malformed raster/options and oversized inputs without analyzing or throwing',()=>{
  assert.equal(analyzeScreenRgba(new Uint8Array(4),2,2,opts).status,'manual');
  assert.equal(analyzeScreenRgba(new Uint8Array(4),MAX_SCREEN_ANALYSIS_PIXELS+1,1,opts).status,'manual');
  assert.equal(run(32,32,()=>red,{maxForms:0}).status,'manual');
  assert.equal(run(32,32,()=>red,{book:[{name:'x',hex:'#zzzzzz'}]}).status,'manual');
});

// Regression for actual reported screenshot RGBs, preserving the original
// representative instead of averaging it with artifacts. Native premultiplied
// alpha round-trip at opacity 13 and 21 generates similarly light RGB values.
const creamBook:ScreenInkSample[]=[{name:'Cream',hex:'#d4d2cd'},{name:'Blue',hex:'#0357a7'},{name:'Warm noise',hex:'#d3d2c6'},{name:'Pink noise',hex:'#e3d5d4'},{name:'Green',hex:'#00ff00'}];
const cream:Pixel=[227,221,213,255],logoBlue:Pixel=[0,90,162,255];
const darkCreamOpts={fabricHex:'#191919',book:creamBook};
test('alpha round-trip noise in distressed cream and blue logo stays 2 inks plus underbase',()=>{
  const w=256,h=256,canvas=createCanvas(w,h),ctx=canvas.getContext('2d');
  const data=ctx.createImageData(w,h);
  data.data.set(raster(w,h,(x,y)=>{
    if(x>10&&x<70&&y>10&&y<230)return [227,221,213,[255,255,255,255,13,21,34,43,98][(x*13+y*17)%9]];
    if(x>90&&x<230&&y>30&&y<80)return logoBlue;
    return [0,0,0,0];
  }));
  ctx.putImageData(data,0,0);
  const native=analyzeScreenRgba(ctx.getImageData(0,0,w,h).data,w,h,{...opts,...darkCreamOpts});
  assert.equal(native.status,'ok');assert.equal(native.inks.length,3);assert.deepEqual(colors(native),['#005aa2','#e3ddd5']);
  // Match exact screenshot's low-alpha colors even if canvas rounds down
  // rather than nearest on the previous render step.
  const exact=run(w,h,(x,y)=>x>=192?logoBlue:x%10===0?[216,216,196,13]:x%10===1?[231,219,219,21]:cream,darkCreamOpts);
  assert.equal(exact.status,'ok');assert.deepEqual(colors(exact),['#005aa2','#e3ddd5']);
});
test('dominant source color absorbs mottled minor similar opaque shades without absorbing independent flat colors',()=>{
  const w=256,h=256;
  const mottled=run(w,h,(x,y)=>x>=192?logoBlue:(x*3+y*17)%29===0?[216,216,196,255]:(x*5+y*7)%31===0?[231,219,219,255]:cream,darkCreamOpts);
  assert.equal(mottled.status,'ok');assert.equal(mottled.inks.length,3);assert.deepEqual(colors(mottled),['#005aa2','#e3ddd5']);
  assert.equal(mottled.inks.find(i=>i.sourceHex==='#e3ddd5')?.coverage,75);
  const intentional=run(w,h,(x,y)=>x>=192?logoBlue:x<20&&y<20?[231,219,219,255]:cream,darkCreamOpts);
  assert.equal(intentional.status,'ok');assert.deepEqual(colors(intentional),['#005aa2','#e3ddd5','#e7dbdb']);
  const transparentAccent=run(w,h,(x,y)=>x>=192?logoBlue:x<20&&y<20?[0,255,0,30]:cream,darkCreamOpts);
  assert.equal(transparentAccent.status,'ok');assert.deepEqual(colors(transparentAccent),['#005aa2','#00ff00','#e3ddd5']);
});
test('screenshot-like black and saturated green has a quote-eligible form count even with weak Pantone matches',()=>{
  const a=run(128,128,(x,y)=>x>20&&x<100&&y>30&&y<100?[136,239,0,255]:[0,0,0,255],{book:[{name:'Near dark',hex:'#1f2324'},{name:'Near green',hex:'#91d600'}]});
  assert.equal(a.status,'ok');assert.deepEqual(colors(a),['#000000','#88ef00']);assert.equal(a.inks.length,2);
  assert.ok(a.inks.some(i=>(i.deltaE??0)>8));assert.match(a.reason!,/Стоимость предварительная/);
});
test('strongly translucent gradient with insufficient separation evidence is manual, not a confident inflated price',()=>{
  const canvas=createCanvas(256,256),ctx=canvas.getContext('2d');
  const g=ctx.createLinearGradient(0,0,256,0);g.addColorStop(0,'rgba(227,221,213,0)');g.addColorStop(1,'rgba(227,221,213,0.25)');
  ctx.fillStyle=g;ctx.fillRect(0,0,256,256);
  const result=analyzeScreenRgba(ctx.getImageData(0,0,256,256).data,256,256,{...opts,book:creamBook});
  if(result.status==='ok')assert.equal(result.inks.length,1);
  else assert.match(result.reason!,/полупрозрачный/);
});


test('lossy corner fringe does not count as a third ink, isolated same-color opaque pixel still counts',()=>{
  // Reproduce a coarse-histogram JPEG edge with two strong inks and one
  // near-chord corner pixel. Force >512 exact RGB values via a dark noisy
  // strip, as a real JPEG does, without storing customer artwork.
  const w=512,h=512;
  const corner:Pixel=[100,148,40,255];
  const fixture=(accent:boolean)=>run(w,h,(x,y)=>{
    if(accent&&x===30&&y===30)return corner;
    if(y===0||y===1){const v=y*w+x;return [v%8,(v>>3)%8,(v>>6)%8,255];}
    if(y===2&&x===0)return [8,0,0,255];
    if(x===120&&y===194)return corner;
    if(y===193&&x===119)return [12,22,1,255];
    if(y===194&&x>120&&x<300)return [68,119,0,255];
    if(x===119&&y>=100&&y<194)return [34,60,0,255];
    if(x===120&&y>=100&&y<194)return [102,179,0,255];
    if(x>=120&&x<300&&y>=100&&y<194)return [136,239,0,255];
    return [0,0,0,255];
  },{book:[{name:'near black',hex:'#1f2324'},{name:'near green',hex:'#91d600'},{name:'olive accent',hex:'#649428'}]});
  const plain=fixture(false);assert.equal(plain.status,'ok');assert.deepEqual(colors(plain),['#000000','#88ef00']);
  const accented=fixture(true);assert.equal(accented.status,'ok');assert.deepEqual(colors(accented),['#000000','#649428','#88ef00']);
});

test('general two-ink JPEG sweep: rounded corners, narrow wedges and holes across contrasting colors',async()=>{
  const palette=['#000000','#ff0000','#00ff00','#0000ff','#ffff00','#ffffff','#ae319c','#156fe2','#d5d0ba','#122c52','#af3400','#00b9a2','#f2a0a4','#503266','#31b6ec','#88ef00','#5d6650'];
  const book=palette.map((hex,n)=>({name:'Test ink '+n,hex}));
  const rgb=(hex:string)=>[1,3,5].map(x=>parseInt(hex.slice(x,x+2),16)) as [number,number,number];
  for(const quality of [90,65]){
    let pairs=0,accepted=0;
    for(let i=0;i<palette.length;i++)for(let j=i+1;j<palette.length;j+=5){
      const a=palette[i],b=palette[j];
      if(screenDeltaE2000(screenRgbToLab(rgb(a)),screenRgbToLab(rgb(b)))<15)continue;
      // Independent synthetic art, no customer pixels. The rounded rectangle
      // and rotated overlapping rectangle produce edge tips where JPEG luma
      // and subsampled chroma may be filtered differently.
      const src=createCanvas(1024,1024),c=src.getContext('2d');
      c.fillStyle=a;c.fillRect(0,0,1024,1024);c.fillStyle=b;
      c.beginPath();c.roundRect(120,185,550,630,65);c.fill();
      c.save();c.translate(720,580);c.rotate(.33);c.fillRect(-97,-210,170,380);c.restore();
      c.fillStyle=a;c.beginPath();c.arc(330,395,76,0,Math.PI*2);c.fill();
      const decoded=await loadImage(src.toBuffer('image/jpeg',quality));
      const proxy=createCanvas(512,512),p=proxy.getContext('2d');p.drawImage(decoded,0,0,512,512);
      const result=analyzeScreenRgba(p.getImageData(0,0,512,512).data,512,512,{...opts,fabricHex:'#fdfdfd',book});
      pairs++;
      assert.notEqual(result.status,'empty',`${a}/${b} quality ${quality}`);
      if(result.status==='ok'){
        assert.equal(result.inks.length,a==='#ffffff'||b==='#ffffff'?2:3,`${a}/${b} quality ${quality}: ${JSON.stringify(result.inks)}`);
        assert.equal(screenSourceInks(result.inks).length,2);
        assert.equal(result.inks.filter(x=>x.role==='underbase').length,1);accepted++;
      }
    }
    assert.equal(pairs,34);
    // Low-quality encodings can be legitimately ambiguous. The acceptable
    // fallback is review, never a confidently inflated number of print forms.
    assert.ok(accepted>=(quality===90?34:30),`${quality}: ${accepted}/${pairs} supported`);
  }
});

test('тональный нейтральный растр отделяет светлую подложку от самостоятельных белой и серой плашек',()=>{
  const a=run(256,128,(x,y)=>{
    if(x>=216)return y<64?[255,255,255,255]:[160,160,160,255];
    const v=(x*37+y*53+(x*y)%97)%256;return [v,v,v,255];
  },{fabricHex:'#191919',book:[{name:'Dark ink',hex:'#090909'},{name:'Gray ink',hex:'#404040'},{name:'Independent gray',hex:'#a0a0a0'},{name:'Independent white',hex:'#ffffff'}]});
  assert.equal(a.status,'ok');assert.equal(a.mode,'tonal');
  assert.equal(a.inks[0].role,'underbase');assert.match(a.inks[0].name,/светлые полутона/);
  assert.ok(a.inks.some(i=>i.tonalRole==='neutral'));
  assert.ok(a.inks[0].whiteArtwork?.sourceHex==='#ffffff');
  assert.ok(screenSourceInks(a.inks).some(i=>i.sourceHex==='#ffffff'&&!i.tonalRole));
  assert.ok(a.inks.some(i=>i.sourceHex==='#a0a0a0'&&i.role==='ink'&&!i.tonalRole));
});
test('чисто хроматическая тоновая краска не переименовывает обычную белую подложку',()=>{
  const a=run(128,96,(x,y)=>{const v=100+(x*37+y*53)%150;return [v,Math.round(v*.13),Math.round(v*.10),255];},{fabricHex:'#191919',book:[{name:'Red ink',hex:'#ef1814'},{name:'Red shadow',hex:'#86170e'}]});
  assert.equal(a.status,'ok');assert.equal(a.mode,'tonal');assert.equal(a.inks[0].name,'Белая подложка');
  assert.ok(a.inks.some(i=>i.tonalRole==='main'));assert.ok(a.inks.some(i=>i.tonalRole==='shadow'));
});

test('тональный монохромный рисунок на тёмной ткани: две поддержанные серые краски при широком диапазоне без белых и чёрных пиков',()=>{
  const pseudo=(x:number,y:number,n:number)=>{let v=Math.imul(x+19,0x85ebca6b)^Math.imul(y+71,0xc2b2ae35)^Math.imul(n+1,0x27d4eb2d);v=Math.imul(v^(v>>>16),0x7feb352d);return ((v^(v>>>15))>>>0)/4294967295;};
  const texture=(x:number,y:number):Pixel=>{
    const base=16+74*(pseudo(x,y,1)+pseudo(x,y,2))/2;
    const v=Math.round(pseudo(x,y,3)<.14?95+77*pseudo(x,y,4):base);
    return [v,v,v,255];
  };
  const customBook=[{name:'Dark gray',hex:'#303030'},{name:'Mid gray',hex:'#6e6e6e'},{name:'Neutral',hex:'#555555'}];
  const dark=run(256,192,texture,{fabricHex:'#191919',book:customBook});
  assert.equal(dark.status,'ok');assert.equal(dark.mode,'tonal');assert.equal(dark.inks.length,3,JSON.stringify(dark));
  assert.equal(dark.inks[0].role,'underbase');assert.equal(dark.inks[0].name,'Белая подложка');
  assert.equal(dark.inks.filter(x=>x.tonalRole==='neutral').length,2);
  assert.ok(dark.inks.filter(x=>x.role==='ink').every(x=>x.coverage>=15));
  const white=run(256,192,texture,{fabricHex:'#ffffff',book:customBook});
  assert.equal(white.status,'ok');assert.equal(white.inks.length,1,JSON.stringify(white));
  const subtle=run(256,192,(x,y)=>{const v=48+Math.round(40*pseudo(x,y,1));return [v,v,v,255];},{fabricHex:'#191919',book:customBook});
  // Modest brightness variation cannot use the broad two-gray heuristic.
  if(subtle.status==='ok')assert.notEqual(subtle.inks.filter(x=>x.tonalRole==='neutral').length,2);
});

test('тональный малоконтрастный макет на тёмной ткани: две нейтральные формы, цветной свет и тень и небольшой независимый акцент',()=>{
  const rnd=(x:number,y:number,n:number)=>{let v=Math.imul(x+151,0x85ebca6b)^Math.imul(y+57,0xc2b2ae35)^Math.imul(n+1,0x27d4eb2d);v=Math.imul(v^(v>>>16),0x7feb352d);return ((v^(v>>>15))>>>0)/4294967295;};
  const palette=[{name:'Gray',hex:'#888888'},{name:'Black',hex:'#080808'},{name:'Purple',hex:'#9661d0'},{name:'Purple shadow',hex:'#4b2c70'},{name:'Blue',hex:'#438bd0'},{name:'Blue shadow',hex:'#20426f'},{name:'Accent',hex:'#fc2824'}];
  for(const anchor of [[150,84,210],[62,131,210]] as const){
    const result=run(256,256,(x,y)=>{
      if(x>=16&&x<28&&y>=16&&y<28){const v=200+Math.round(48*rnd(x,y,8));return [v,12+Math.round(25*rnd(x,y,9)),20,255];}
      if(x<132){
        const v=Math.round(rnd(x,y,1)<.45?3+20*rnd(x,y,2):38+143*rnd(x,y,3));
        if(rnd(x,y,4)<.05)return [Math.max(0,v-5),v+6,Math.max(0,v-6),255];
        return [v,v,v,255];
      }
      const k=.3+.68*rnd(x,y,5),shoulder=rnd(x,y,6)<.04;
      return [Math.round(anchor[0]*k*(shoulder?.80:1)),Math.round(anchor[1]*k),Math.round(anchor[2]*k),255];
    },{fabricHex:'#222222',book:palette});
    assert.equal(result.status,'ok',JSON.stringify(result));assert.equal(result.mode,'tonal');
    assert.equal(result.inks.length,6,JSON.stringify(result));
    assert.ok(result.inks.some(i=>i.tonalRole==='black'));assert.ok(result.inks.some(i=>i.tonalRole==='neutral'));
    assert.ok(result.inks.some(i=>i.name==='Accent'&&i.role==='ink'));
  }
});
test('тональный полупрозрачный цветной растр на белом: основная и теневая краска плюс компактный тёмный нейтральный тон',()=>{
  const rnd=(x:number,y:number,n:number)=>{let v=Math.imul(x+71,0x85ebca6b)^Math.imul(y+33,0xc2b2ae35)^Math.imul(n+1,0x27d4eb2d);v=Math.imul(v^(v>>>16),0x7feb352d);return ((v^(v>>>15))>>>0)/4294967295;};
  for(const c of [[155,30,18],[22,136,157]] as const){
    const result=run(256,192,(x,y)=>{
      if(x<18){const v=18+Math.round(26*rnd(x,y,1));return [v,v+2,v+4,130+Math.round(125*rnd(x,y,2))];}
      const k=.30+.70*rnd(x,y,3);
      return [Math.round(c[0]*k),Math.round(c[1]*k),Math.round(c[2]*k),55+Math.round(200*rnd(x,y,4))];
    },{fabricHex:'#ffffff',book:[{name:'Primary',hex:rgbCss(c)},{name:'Shadow',hex:rgbCss(c.map(v=>Math.round(v*.6)))},{name:'Black',hex:'#202326'}]});
    assert.equal(result.status,'ok',JSON.stringify(result));assert.equal(result.mode,'tonal');assert.equal(result.inks.length,3,JSON.stringify(result));
    assert.ok(result.inks.some(i=>i.tonalRole==='black'));assert.ok(result.inks.some(i=>i.tonalRole==='main'));assert.ok(result.inks.some(i=>i.tonalRole==='shadow'));
  }
  function rgbCss(c:readonly number[]){return '#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');}
});

test('тональный макет сохраняет большой непрозрачный фон как печатную краску и предупреждает, а сплошной фон остаётся ручным',()=>{
  const a=run(256,192,(x,y)=>{
    if(x<80||x>=200||y<20||y>=172)return [0,0,0,255];
    const v=75+(x*19+y*41)%170;
    return [v,Math.round(v*.11),Math.round(v*.08),255];
  },{fabricHex:'#000000',book:[{name:'Black',hex:'#000000'},{name:'Red ink',hex:'#ed1511'},{name:'Red shadow',hex:'#86170e'}]});
  assert.equal(a.status,'ok',JSON.stringify(a));
  assert.ok(a.inks.some(i=>i.sourceHex==='#000000'&&i.role==='ink'));
  assert.equal(a.evidence?.opaqueDarkMatte,true);assert.match(a.reason!,/фон учтён как печатная краска/);
  const flat=run(32,32,()=>[0,0,0,255],{fabricHex:'#000000'});
  assert.equal(flat.status,'manual');assert.match(flat.reason!,/совпадает с цветом ткани/);
});

test('тональный переход: единичный смешанный оттенок требует соседства обеих красок, изолированный такой же пиксель сохраняется',()=>{
  const w=256,h=192;
  for(const [left,right,blend,forms] of [
    [[230,20,16],[18,220,19],[84,85,13],5],
    [[-1,-1,-1],[151,80,209],[100,103,151],5],
  ] as const){
    const fixture=(isolated:boolean)=>run(w,h,(x,y)=>{
      if(x===128&&y===85||isolated&&x===24&&y===160)return [...blend,255];
      const n=(x*37+y*53+(x*y)%97)%256;
      if(x<128&&left[0]<0){const v=n;return [v,v,v,255];}
      const ink=x<128?left:right,k=.25+.75*n/255;
      return [Math.round(ink[0]*k),Math.round(ink[1]*k),Math.round(ink[2]*k),255];
    },{fabricHex:'#222222',book:[{name:'near red',hex:'#ed1811'},{name:'dark red',hex:'#86170e'},{name:'near green',hex:'#14d21c'},{name:'dark green',hex:'#0b7512'},{name:'violet ink',hex:'#9854d0'},{name:'violet shadow',hex:'#4b2c70'},{name:'Black',hex:'#080808'},{name:'Gray',hex:'#555555'},{name:'Blend',hex:'#'+blend.map(v=>v.toString(16).padStart(2,'0')).join('')}]});
    const joined=fixture(false);assert.equal(joined.status,'ok',JSON.stringify(joined));assert.equal(joined.inks.length,forms,JSON.stringify(joined));
    const isolated=fixture(true);assert.equal(isolated.inks.length,forms+1,JSON.stringify(isolated));
    assert.ok(isolated.inks.some(i=>i.name==='Blend'&&i.role==='ink'&&!i.tonalRole));
  }
});

test('резерв независимых плашек сохраняется и при отклонённой тоновой модели',()=>{
  const palette:Pixel[]=[[20,20,20,255],[62,119,155,255],[231,211,22,255],[190,48,57,255],[53,178,89,255],[160,48,176,255],[255,255,255,255],[117,117,117,255]];
  const a=run(256,64,(x)=>palette[Math.floor(x/32)],{fabricHex:'#191919',maxForms:6,book:palette.map((p,i)=>({name:'source '+i,hex:'#'+p.slice(0,3).map(v=>v.toString(16).padStart(2,'0')).join('')}))});
  assert.equal(a.status,'manual');assert.equal(a.mode,undefined);assert.equal(a.evidence?.modeledCoverage,0);assert.equal(a.evidence?.independentSpots.length,8);
  assert.equal(a.inks.length,8);assert.equal(screenSourceInks(a.inks).length,8);assert.equal(a.resampleEligible,false);
});


test('множество независимых плашек ограничивает объём анализа и не допускает повторного выбора меньшего числа форм',()=>{
  const colors:Pixel[]=Array.from({length:64},(_,i)=>[(i%4)*64+24,(Math.floor(i/4)%4)*64+24,Math.floor(i/16)*64+24,255]);
  const a=run(160,160,(x,y)=>colors[Math.floor(y/20)*8+Math.floor(x/20)],{fabricHex:'#191919',maxForms:6});
  assert.equal(a.status,'manual');assert.equal(a.evidence?.independentSpots.length,32);assert.ok(a.inks.length<=33);assert.equal(a.resampleEligible,false);assert.match(a.reason!,/более 32 самостоятельных/);
});

test('white plus five independent colors fits six physical forms on both fabrics; cream and pale gray stay distinct',()=>{
  const palette:Pixel[]=[[255,255,255,255],[240,232,210,255],[220,220,220,255],red,blue,[0,180,60,255]];
  for(const fabricHex of ['#ffffff','#191919','#405a80']){
    const a=run(192,96,x=>palette[Math.floor(x/32)],{fabricHex,maxForms:6});
    assert.equal(a.status,'ok',JSON.stringify(a));assert.equal(a.inks.length,6);
    assert.equal(screenSourceInks(a.inks).length,6);
    assert.ok(colors(a).includes('#f0e8d2'));assert.ok(colors(a).includes('#dcdcdc'));
    const limited=run(192,96,x=>palette[Math.floor(x/32)],{fabricHex,maxForms:5});
    assert.equal(limited.status,'manual');assert.ok(limited.reviewCodes?.includes('form-limit'));
  }
  for(const white of [[255,255,255,255],[253,254,253,255]] as Pixel[]){
    const a=run(32,32,()=>white,{fabricHex:'#191919',maxForms:1});
    assert.equal(a.status,'ok',JSON.stringify(a));assert.equal(a.inks.length,1);assert.equal(a.inks[0].whiteArtwork?.coverage,100);
  }
  for(const near of [[245,245,245,255],[253,249,230,255]] as Pixel[]){
    const a=run(64,64,x=>x<32?red:near,{fabricHex:'#191919'});
    assert.equal(a.inks.length,3);assert.equal(a.inks[0].whiteArtwork,undefined);
  }
  const discharge=run(64,64,x=>x<32?red:[255,255,255,255],{fabricHex:'#191919',technology:'discharge'});
  assert.equal(discharge.inks.length,2);assert.ok(discharge.inks.every(i=>i.role==='ink'));
});
