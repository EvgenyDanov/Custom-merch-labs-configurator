import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {screenV2Suitability} from '../../shared/screenV2Suitability';
import type {V2Rgb,V2Regions} from '../../shared/screenV2Regions';
import type {V2Reconstruction} from '../../shared/screenV2Reconstruction';

function rgba(w:number,h:number,pixel:(x:number,y:number)=>readonly [number,number,number,number]):Uint8Array {
  const d=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const c=pixel(x,y),i=(y*w+x)*4;for(let k=0;k<4;k++)d[i+k]=Math.round(Math.max(0,Math.min(255,c[k])));
  }
  return d;
}
function claimed(d:Uint8Array,w:number,h:number,palette:V2Rgb[],accepted=true,protectedCount=palette.length){
  // Deliberately adversarial fixture: a different inference engine claimed
  // *every* visible pixel, even photos. Suitability cannot trust this claim.
  const labels=new Int16Array(w*h);labels.fill(-1);
  const weights=palette.map(()=>0);
  let total=0;
  for(let p=0;p<w*h;p++){
    const i=p*4,a=d[i+3]/255;total+=a;
    if(!a)continue;
    let best=0,dist=Infinity;
    for(let n=0;n<palette.length;n++){
      const c=palette[n],e=(c[0]-d[i])**2+(c[1]-d[i+1])**2+(c[2]-d[i+2])**2;
      if(e<dist){dist=e;best=n;}
    }
    labels[p]=best;weights[best]+=a;
  }
  const regions:V2Regions={candidates:palette.map((rgb,i)=>({rgb,corePixels:Math.round(weights[i]),largestComponent:Math.round(weights[i]),weight:weights[i],protected:i<protectedCount,kind:'region'})),
    labels,visibleWeight:total,stableWeight:total,overflow:false};
  const result:V2Reconstruction={palette:palette.map((rgb,i)=>({rgb,weight:weights[i],protected:i<protectedCount})),
    modeledCoverage:accepted?99.6:92,p95Error:accepted?3:12,maxError:accepted?7:28,residualWeight:accepted?0:80,
    residualLargest:accepted?0:28,residualLargestAny:accepted?0:28,edgeResidualWeight:0,densityCoverage:0,residualComponents:accepted?0:3,unexplainedAccent:!accepted,tonalCoverage:10,accepted,reason:'synthetic claim'};
  return screenV2Suitability(d,w,h,regions,result);
}
const colors:V2Rgb[]=[[22,31,16],[91,145,38],[108,165,44],[231,248,213],[44,88,24],[184,35,26],[160,194,228],[244,244,244]];
const tile=(x:number,y:number)=>colors[(Math.floor(x/48)+Math.floor(y/48)*4)%colors.length];
const jitter=(x:number,y:number,k:number)=>((Math.imul(x+17,104729)^Math.imul(y+57,8191)^Math.imul(k+7,31337))>>>0)%7-3;

test('screen v2 suitability / noisy bounded flat regions and tiny genuine hues are graphic independent of press limit',()=>{
  const w=256,h=224;
  const d=rgba(w,h,(x,y)=>{
    if(x<8||x>=w-8||y<8||y>=h-8)return [222,10,123,0];
    const c=tile(x,y);let r=c[0],g=c[1],b=c[2];
    // A three pixel transition between otherwise independently flat fills.
    const frac=x%48;if(frac<=2&&x>=48){
      const a=tile(x-3,y),t=(frac+1)/4;r=a[0]+(r-a[0])*t;g=a[1]+(g-a[1])*t;b=a[2]+(b-a[2])*t;
    }
    // Real tiny blue and red features inside a dominant fill, not filtered by percentage.
    if(x>=80&&x<84&&y>=84&&y<88)[r,g,b]=colors[6];
    if(x>=95&&x<99&&y>=96&&y<100)[r,g,b]=colors[5];
    return [r+jitter(x,y,0),g+jitter(x,y,1),b+jitter(x,y,2),255];
  });
  const result=claimed(d,w,h,colors);
  assert.equal(result.kind,'graphic',JSON.stringify(result));
  assert.equal(result.broadPhoto,false);
  assert.equal(result.graphicEvidence,true);
  const failed=claimed(d,w,h,colors,false);
  assert.notEqual(failed.kind,'graphic','graphic evidence alone must not approve failed reconstruction');
  assert.equal(failed.graphicEvidence,true,JSON.stringify(failed));
});

test('screen v2 suitability / a true one-axis grayscale or chromatic tint is tonal, even if an overcomplete palette reconstructs it',()=>{
  for(const chromatic of [false,true]){
    const w=256,h=176;
    // Values on exactly one chromatic axis (R-G = G-B) remain a line even
    // with spatially varying opacity and many visible RGBs.
    const palette:V2Rgb[]=Array.from({length:16},(_,i)=>chromatic?[15+i*8,15+i*6,15+i*4]:[i*16,i*16,i*16]);
    const d=rgba(w,h,(x,y)=>{
      const t=Math.floor((x+y*.3)/3.2);
      return chromatic?[15+t*2,15+t,15,255]:[t*2,t*2,t*2,255];
    });
    const s=claimed(d,w,h,palette);
    assert.equal(s.kind,'tonal',JSON.stringify(s));
    assert.equal(s.singleAxisProof,true,JSON.stringify(s));
  }
});

const photo=(x:number,y:number,w:number,h:number):readonly [number,number,number,number]=>{
  const u=x/w,v=y/h;
  const light=42*Math.sin(u*7.4)+35*Math.cos(v*9.1)+20*u;
  const chroma1=32*Math.sin((u+v)*8.5)+15*Math.cos(v*14);
  const chroma2=24*Math.sin((u-v)*10)+10*Math.cos(u*13);
  return [150+light+chroma1,82+light*.85+chroma2*.35,42+light*.55-chroma2*.7,255];
};
test('screen v2 suitability / broad independent warm chromatic surfaces override a confidently reconstructed limited palette',()=>{
  for(const size of [192,384,768]){
    const w=size,h=Math.round(size*.8),d=rgba(w,h,(x,y)=>photo(x,y,w,h));
    const s=claimed(d,w,h,[[105,42,18],[170,100,60],[226,163,105],[140,46,80],[90,30,50]]);
    assert.equal(s.kind,'photo',JSON.stringify({size,...s}));
    assert.ok(s.photoWindows>=1||s.legacyRisk);
  }
});
test('screen v2 suitability / small embedded smooth color surface is not hidden by neighboring flat artwork',()=>{
  const w=512,h=384;
  const d=rgba(w,h,(x,y)=>x>=260&&x<388&&y>=128&&y<256?photo(x-260,y-128,128,128):[
    ...colors[Math.floor(x/128)%4],255] as readonly [number,number,number,number]);
  const s=claimed(d,w,h,[...colors,[105,42,18],[170,100,60],[226,163,105],[140,46,80]]);
  assert.equal(s.kind,'photo',JSON.stringify(s));
});

test('screen v2 suitability / alpha-distressed exact pigment art does not become a photograph',()=>{
  const w=256,h=192,d=rgba(w,h,(x,y)=>[...colors[Math.floor(x/64)%4],(x*y)%23<7?0:((x+y)%11===0?90:255)] as readonly [number,number,number,number]);
  const s=claimed(d,w,h,colors.slice(0,4));
  assert.equal(s.kind,'graphic',JSON.stringify(s));
  assert.equal(s.photoWindows,0);
});

test('screen v2 suitability / weak modes of a continuous surface cannot certify independent graphic regions',()=>{
  const w=384,h=320,d=rgba(w,h,(x,y)=>photo(x,y,w,h));
  const palette:V2Rgb[]=[];
  for(let y=0;y<4;y++)for(let x=0;x<8;x++){
    const c=photo(x*w/8,y*h/4,w,h);palette.push([c[0],c[1],c[2]]);
  }
  const s=claimed(d,w,h,palette,true,2);
  assert.equal(s.kind,'photo',JSON.stringify(s));
  assert.equal(s.graphicEvidence,false);
  assert.ok(s.coherentCoverage<70,JSON.stringify(s));
});
test('screen v2 suitability / negligible alpha cannot itself certify a palette',()=>{
  const w=100,h=100,d=rgba(w,h,(x,y)=>[...colors[Math.floor((x+y)/40)%colors.length],48] as const);
  const s=claimed(d,w,h,colors);
  assert.equal(s.kind,'uncertain',JSON.stringify(s));
});

test('screen v2 suitability / JPEG fringing around several overlapping flat shapes is not a continuous photo',async()=>{
  const palette:V2Rgb[]=[[244,235,215],[24,34,41],[15,111,125],[197,45,38],[221,167,42],[40,73,125]];
  const w=256,h=224,src=createCanvas(w,h),ctx=src.getContext('2d');
  const css=(c:V2Rgb)=>'rgb('+c.join(',')+')';
  ctx.fillStyle=css(palette[0]);ctx.fillRect(0,0,w,h);
  ctx.strokeStyle=css(palette[1]);ctx.lineWidth=3;
  for(let i=2;i<palette.length;i++){
    ctx.fillStyle=css(palette[i]);ctx.beginPath();
    ctx.ellipse(32+i*29,42+i*20,42,30,(i/7)*Math.PI,0,Math.PI*2);ctx.fill();ctx.stroke();
  }
  ctx.fillStyle=css(palette[1]);ctx.fillRect(14,183,221,5);
  for(const quality of [72,90]){
    const jpg=await loadImage(src.toBuffer('image/jpeg',quality));
    for(const scale of [1,2]){
      const dst=createCanvas(w*scale,h*scale),g=dst.getContext('2d');g.drawImage(jpg,0,0,dst.width,dst.height);
      const d=new Uint8Array(g.getImageData(0,0,dst.width,dst.height).data);
      const s=claimed(d,dst.width,dst.height,palette);
      assert.notEqual(s.kind,'photo',JSON.stringify({quality,scale,...s}));
    }
  }
});

// A continuous field can contain only a few degrees of chromatic
// variation. Its spatially varying color directions are nevertheless not
// a verified tint of one pigment.
function subduedField(x:number,y:number,w:number,h:number):readonly [number,number,number,number]{
  const u=x/w,v=y/h;
  const light=108+42*Math.sin(u*5.2+v*.9)+31*Math.cos(v*6.8);
  const a=4.2*Math.sin(u*8.4+v*1.1),b=3.8*Math.cos(v*8.7-u*.7);
  return [light+9+a+b,light+3-a+b,light-3-2*b,255];
}
test('screen v2 suitability / subdued continuous multiaxis field is never certified from a matching tonal palette',()=>{
  const palette:V2Rgb[]=[[45,39,33],[85,78,71],[120,114,108],[168,162,155],[205,199,192]];
  for(const size of [192,384,768]){
    const w=size,h=Math.round(size*.8),d=rgba(w,h,(x,y)=>subduedField(x,y,w,h));
    const s=claimed(d,w,h,palette);
    assert.ok(s.kind==='photo'||s.lowChromaConflict,JSON.stringify({size,...s}));
    assert.equal(s.legacyPhotoConflict,false,JSON.stringify(s));
  }
});
test('screen v2 suitability / a localized subdued multiaxis field vetoes certainty inside flat artwork',()=>{
  const w=512,h=384;
  const d=rgba(w,h,(x,y)=>x>=100&&x<260&&y>=88&&y<248?subduedField(x-100,y-88,160,160):[
    ...colors[Math.floor(x/128)%4],255] as readonly [number,number,number,number]);
  const s=claimed(d,w,h,[...colors,[45,39,33],[85,78,71],[120,114,108],[168,162,155],[205,199,192]]);
  assert.ok(s.kind==='photo'||s.lowChromaConflict||s.localPhotoConflict,JSON.stringify(s));
  assert.equal(s.legacyPhotoConflict,false);
});
test('screen v2 suitability / stationary low-chroma jitter is not spatially coherent photo variation',()=>{
  const w=448,h=384,palette:V2Rgb[]=[[105,101,96],[125,122,116],[143,140,135],[200,197,192]];
  const d=rgba(w,h,(x,y)=>{
    const c=palette[(Math.floor(x/112)+Math.floor(y/192))%palette.length];
    return [c[0]+jitter(x,y,0),c[1]+jitter(x,y,1),c[2]+jitter(x,y,2),255];
  });
  const s=claimed(d,w,h,palette);
  assert.equal(s.lowChromaConflict,false,JSON.stringify(s));
  assert.equal(s.kind,'graphic',JSON.stringify(s));
});

test('screen v2 suitability / native-only legacy photo flag in narrow boundary bands is unresolved, never certified',()=>{
  const w=1024,h=256,palette:V2Rgb[]=[[18,33,81],[192,38,53],[51,139,92],[233,222,194]];
  const d=rgba(w,h,(x,y)=>{
    const anchor=palette[Math.floor(x/256)];
    // Two narrow cross-channel edge-transition bands; their full width is
    // less than a broad connected surface at the reference analysis scale.
    // The gradients are continuous through the long edge, but the
    // surrounding solid fields dominate the independent region evidence.
    const edge=x>=244&&x<268?244:x>=756&&x<780?756:-1;
    if(edge>=0){
      const u=(x-edge)/24,v=(y%64)/64;
      const light=50*Math.sin(v*2*Math.PI)+36*u;
      return [85+light+32*u,110+light-25*u+30*Math.sin(v*2*Math.PI),82+light*.6+20*Math.cos(v*2*Math.PI),255];
    }
    return [...anchor,255] as const;
  });
  const result=claimed(d,w,h,palette,false);
  assert.equal(result.legacyRisk,true,JSON.stringify(result));
  assert.equal(result.referenceLegacyRisk,false,JSON.stringify(result));
  assert.equal(result.legacyPhotoConflict,true,JSON.stringify(result));
  assert.equal(result.kind,'uncertain',JSON.stringify(result));
});

test('screen v2 suitability / quiet low-saturation gradients survive reduction and nearest-neighbor replication',async()=>{
  const palette:V2Rgb[]=[[45,39,33],[85,78,71],[120,114,108],[168,162,155],[205,199,192]];
  // A deliberately smoother, narrower chromatic field than the preceding
  // strong examples. Resample a small source to probe both coarse and
  // staircase-like nearest interpolation without relying on fixed pixels.
  const sw=64,sh=48,source=createCanvas(sw,sh),ctx=source.getContext('2d');
  const raw=rgba(sw,sh,(x,y)=>{
    const u=x/sw,v=y/sh,light=58+94*u+42*v,aa=2.3*Math.sin(u*4.4+v*.45),bb=1.8*Math.sin(v*4.7-u*.35);
    return [light+9+aa+bb,light+3-aa+bb,light-3-2*bb,255];
  });
  const image=ctx.createImageData(sw,sh);image.data.set(raw);ctx.putImageData(image,0,0);
  for(const [w,h,smooth] of [[64,48,false],[128,96,false],[128,96,true],[192,144,false]] as const){
    const c=createCanvas(w,h),g=c.getContext('2d');g.imageSmoothingEnabled=smooth;g.drawImage(source,0,0,w,h);
    const d=new Uint8Array(g.getImageData(0,0,w,h).data);
    const s=claimed(d,w,h,palette);
    assert.ok(s.kind==='photo'||s.lowChromaConflict,JSON.stringify({w,h,smooth,...s}));
  }
});

test('screen v2 suitability / strict single-axis authorization rejects a single authored accent and opposite ray',()=>{
  const w=120,h=80,neutral:V2Rgb[]=[[45,45,45],[100,100,100],[180,180,180],[240,240,240]];
  const gray=rgba(w,h,(x,y)=>{const a=40+Math.floor((x+y)*.9);return [a,a,a,255];});
  assert.equal(claimed(gray,w,h,neutral).singleAxisProof,true);
  for(const alpha of [255,32]){
    const withAccent=gray.slice(),i=(23*w+35)*4;withAccent.set([255,30,18,alpha],i);
    assert.equal(claimed(withAccent,w,h,[...neutral,[255,30,18]]).singleAxisProof,false);
  }
  const reversed=rgba(w,h,(x,y)=>{
    const a=80+Math.floor(y*.8),t=x<w/2?x+1:-(x-w/2+1);
    return [a+t,a,a-t,255];
  });
  assert.equal(claimed(reversed,w,h,[[140,80,20],[20,80,140]]).singleAxisProof,false);
});

test('screen v2 suitability / contiguous supported low-difference spot cores do not become a subtle photo field',()=>{
  const palette:V2Rgb[]=[[45,105,173],[54,112,178],[52,108,170],[61,117,181],[51,114,169]];
  for(const size of [256,512]){
    const w=size,h=Math.round(size*.8),tile=size/8;
    const d=rgba(w,h,(x,y)=>{
      const index=(Math.floor(x/tile)+2*Math.floor(y/tile))%palette.length;
      const t=x%tile;
      const p=palette[index],q=palette[(index+palette.length-1)%palette.length];
      // The slight variations are actual separate flat plateaus with a
      // narrow smooth join and deterministic one-unit source texture.
      const a=t<3?t/3:1;
      return [p[0]*a+q[0]*(1-a)+jitter(x,y,0)/3,p[1]*a+q[1]*(1-a)+jitter(x,y,1)/3,p[2]*a+q[2]*(1-a)+jitter(x,y,2)/3,255];
    });
    const s=claimed(d,w,h,palette);
    assert.equal(s.lowChromaConflict,false,JSON.stringify({size,...s}));
    assert.notEqual(s.kind,'photo',JSON.stringify({size,...s}));
  }
});

test('screen v2 suitability / approximate chroma ray cannot skip full spatial tests for positive non-collinear opaque plateaus',()=>{
  const w=192,h=144,palette:V2Rgb[]=[[18,18,18],[168,168,168],[52,104,156]];
  // More than twelve visible RGB values, all on the same chroma ray or
  // neutral axis. Exact opaque gray/black/blue cores contradict a full RGB
  // line; a thin neutral transition is not evidence of another source role.
  const pixels=(noExactGray:boolean)=>rgba(w,h,(x,y)=>{
    const t=x-64;let c:V2Rgb=x<64?palette[0]:x<80?[20+t*9,20+t*9,20+t*9]:x<132?palette[1]:palette[2];
    if(noExactGray&&x>=80&&x<132){const v=168+(x+y)%2;c=[v,v,v];}
    return [...c,255] as readonly [number,number,number,number];
  });
  const full=claimed(pixels(false),w,h,palette);
  assert.equal(full.kind,'graphic',JSON.stringify(full));assert.equal(full.graphicEvidence,true);assert.equal(full.singleAxisProof,false);
  // Even an adversarial candidate with reported corePixels cannot bypass
  // the tonal branch without a real exact opaque 3x3 core of every needed role.
  const weak=claimed(pixels(true),w,h,palette);
  assert.equal(weak.kind,'tonal',JSON.stringify(weak));assert.equal(weak.graphicEvidence,false);assert.equal(weak.singleAxisProof,false);
  const failed=claimed(pixels(false),w,h,palette,false);
  assert.notEqual(failed.kind,'graphic','no shortcut waiver for failed reconstruction');
});
