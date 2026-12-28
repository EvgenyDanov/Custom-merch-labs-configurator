import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {extractV2Regions,type V2Rgb,type V2Regions} from '../../shared/screenV2Regions';

const distance=(a:V2Rgb,b:V2Rgb)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
const make=(w:number,h:number,fn:(x:number,y:number)=>readonly number[])=>{
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set(fn(x,y),(y*w+x)*4);
  return data;
};
function assertPalette(r:V2Regions,colors:readonly V2Rgb[],tol=0){
  assert.equal(r.overflow,false);
  const available=r.candidates.filter(c=>c.protected).map(c=>c.rgb);
  for(const color of colors){
    const i=available.findIndex(c=>distance(c,color)<=tol);
    assert.ok(i>=0,'Missing protected source pigment '+color+' in '+JSON.stringify(r.candidates));
    available.splice(i,1);
  }
  assert.equal(available.length,0,'Unexpected protected pigments '+JSON.stringify(available));
}
test('Region proposals preserve close exact fills, a microscopic accent, and separate narrow lines without changing pixels',()=>{
  const w=256,h=144,colors:V2Rgb[]=[[48,91,124],[56,99,132],[233,37,44],[35,206,113],[250,248,241]];
  const rgba=make(w,h,(x,y)=>{
    if(x<8||x>=w-8||y<8||y>=h-8)return [47,81,213,0]; // garbage RGB outside the actual print
    if(x===66&&y===46)return [...colors[2],255];
    if(x>=23&&x<=100&&y===94+Math.floor(x/16))return [...colors[3],255];
    if(x===205&&y>=46&&y<104)return [...colors[4],255];
    return [...colors[x<w/2?0:1],255];
  });
  const original=rgba.slice(),r=extractV2Regions(rgba,w,h);
  assertPalette(r,colors);
  assert.deepEqual(rgba,original);
  assert.deepEqual(extractV2Regions(rgba,w,h),r);
  let seedWeight=0,visible=0;
  for(let p=0;p<w*h;p++){
    visible+=rgba[p*4+3]/255;
    const label=r.labels[p];
    if(label>=0){
      assert.ok(label<r.candidates.length);
      assert.ok(rgba[p*4+3]>0);
      seedWeight+=rgba[p*4+3]/255;
    }else if(!rgba[p*4+3])assert.equal(label,-1);
  }
  assert.equal(r.visibleWeight,visible);
  assert.equal(r.stableWeight,seedWeight);
  assert.equal(r.candidates[r.labels[46*w+66]].rgb.join(','),colors[2].join(','));
});
test('Distressed opacity with transparent holes does not create protected shade pigments',()=>{
  const w=196,h=132,palette:V2Rgb[]=[[203,175,102],[174,42,38],[47,139,112]];
  const rgba=make(w,h,(x,y)=>{
    const color=palette[Math.min(2,Math.floor(x*3/w))],value=(Math.imul(x+17,2654435761)^Math.imul(y+44,53136771))>>>0;
    if((value>>>4)%17===0)return [233,8,198,0];
    const a=value%5===0?80+value%140:255;
    return [...color,a];
  });
  assertPalette(extractV2Regions(rgba,w,h),palette);
});
test('Opaque JPEG codec fringe proposals are not independent plates; preserve genuinely narrow chromatic strokes',async()=>{
  // Curved overlapping source fills and a slender Bézier stroke, tested
  // across luminance/chroma families, codecs and two sampling densities.
  // This is a separate synthetic corpus, not customer artwork.
  const palettes:V2Rgb[][]=[
    [[252,248,241],[51,85,110],[210,90,54],[95,165,83]],
    [[12,14,18],[188,44,124],[219,175,38],[46,102,168]],
    [[170,168,160],[39,54,46],[180,132,90],[233,220,178]],
    [[245,245,245],[14,14,14],[203,43,59],[90,110,153]],
    [[13,13,13],[230,235,240],[80,118,170],[64,153,95]],
    [[220,208,190],[245,170,50],[124,83,42],[100,151,159]]
  ];
  const css=(c:V2Rgb)=>'rgb('+c.join(',')+')';
  for(const [bg,a,b,line] of palettes){
    const c=createCanvas(340,260),cx=c.getContext('2d');
    cx.fillStyle=css(bg);cx.fillRect(0,0,340,260);
    cx.fillStyle=css(a);cx.beginPath();cx.moveTo(20,40);cx.bezierCurveTo(100,5,220,15,300,120);cx.lineTo(265,225);cx.bezierCurveTo(170,250,10,170,20,40);cx.fill();
    cx.fillStyle=css(b);cx.beginPath();cx.ellipse(145,120,66,79,.45,0,Math.PI*2);cx.fill();
    cx.strokeStyle=css(line);cx.lineWidth=7;cx.beginPath();cx.moveTo(30,155);cx.bezierCurveTo(100,170,195,40,285,150);cx.stroke();
    for(const quality of [58,72,87]){
      const img=await loadImage(c.toBuffer('image/jpeg',quality));
      for(const size of [340,201]){
        const w=size,h=Math.round(size*260/340),proxy=createCanvas(w,h),ctx=proxy.getContext('2d');ctx.drawImage(img,0,0,w,h);
        assertPalette(extractV2Regions(ctx.getImageData(0,0,w,h).data,w,h),[bg,a,b,line],18);
      }
    }
  }
});
test('Independent ink proposals are not capped at equipment capacity; overflow and transparent input remain explicit',()=>{
  const w=320,h=256,palette:V2Rgb[]=Array.from({length:40},(_,i)=>[Math.floor(i/16)*100+20,Math.floor(i%16/4)*70+20,(i%4)*70+20]);
  const rgba=make(w,h,(x,y)=>[...palette[Math.floor(x/40)+Math.floor(y/51)*8]??palette[39],255]);
  // Use 40 cells without a press-specific six colour assumption.
  const r=extractV2Regions(rgba,w,h);
  assert.ok(r.overflow);
  assert.equal(r.candidates.length,32);
  const empty=extractV2Regions(new Uint8Array(8*8*4),8,8);
  assert.equal(empty.visibleWeight,0);
  assert.equal(empty.stableWeight,0);
  assert.equal(empty.overflow,false);
  assert.ok(empty.labels.every(l=>l===-1));
  assert.equal(extractV2Regions(new Uint8Array(1),8,8).overflow,true);
});
test('Packed exact-positive interiors preserve generic results for unaligned buffers and scaled neighborhoods',()=>{
  for(const [w,h] of [[37,29],[1025,41]]){
    const rgba=make(w,h,(x,y)=>{
      if(x<3||y<3)return [18,170,215,0];
      if((x+y)%23===0)return [65,110,133,250];
      return x<Math.floor(w*.4)?[54,98,133,255]:y<14?[66,110,145,210]:[174,29,60,255];
    });
    const data=new Uint8ClampedArray(rgba.length+1),unaligned=data.subarray(1);
    unaligned.set(rgba);
    assert.deepEqual(extractV2Regions(rgba,w,h),extractV2Regions(unaligned,w,h));
  }
});
