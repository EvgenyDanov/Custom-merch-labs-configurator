import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {decodeScreenV4NativePng} from '../lib/screenV4NativePng';
const sig=Buffer.from([137,80,78,71,13,10,26,10]);
function crc32(data:Buffer){let c=0xffffffff;for(const byte of data){c^=byte;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return (c^0xffffffff)>>>0;}
function chunk(name:string,data=Buffer.alloc(0)){
 const t=Buffer.from(name,'ascii'),buf=Buffer.alloc(12+data.length);buf.writeUInt32BE(data.length);t.copy(buf,4);data.copy(buf,8);buf.writeUInt32BE(crc32(Buffer.concat([t,data])),8+data.length);return buf;
}
function header(w:number,h:number,kind=6,depth=8,interlace=0){
 const d=Buffer.alloc(13);d.writeUInt32BE(w);d.writeUInt32BE(h,4);d[8]=depth;d[9]=kind;d[12]=interlace;return chunk('IHDR',d);
}
function native(w:number,h:number,scan:Buffer,extra:Buffer[]=[],kind=6,depth=8,interlace=0){
 return Buffer.concat([sig,header(w,h,kind,depth,interlace),...extra,chunk('IDAT',deflateSync(scan)),chunk('IEND')]);
}
function predict(f:number,a:number,b:number,c:number){
 if(f===0)return 0;if(f===1)return a;if(f===2)return b;if(f===3)return (a+b)>>1;
 const distances=[Math.abs(b-c),Math.abs(a-c),Math.abs(a+b-2*c)];
 const i=distances.indexOf(Math.min(...distances));return [a,b,c][i];
}
function filtered(data:Uint8Array,w:number,h:number,channels=4,filters:number[]=[0,1,2,3,4]){
 const row=w*channels,scan=Buffer.alloc(h*(row+1));for(let y=0;y<h;y++){
  const f=filters[y%filters.length],start=y*(row+1);scan[start]=f;
  for(let x=0;x<row;x++){const p=y*row+x,a=x>=channels?data[p-channels]:0,b=y?data[p-row]:0,c=y&&x>=channels?data[p-row-channels]:0;scan[start+1+x]=(data[p]-predict(f,a,b,c))&255;}
 }return scan;
}
test('native PNG is byte-exact RGBA including authored alpha 1, 15, 127 and hidden under-zero RGB; all filters',()=>{
 const w=17,h=10,d=new Uint8Array(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const p=4*(y*w+x);d.set([(x*91+y*111)%256,(x*57+y*19)%256,(y*133+x*73)%256,[0,1,15,127,254,255][(x+y)%6]],p);
 }
 const scan=filtered(d,w,h),compressed=deflateSync(scan),split=Math.floor(compressed.length/2),file=Buffer.concat([sig,header(w,h),chunk('IDAT',compressed.subarray(0,split)),chunk('IDAT',compressed.subarray(split)),chunk('IEND')]),before=Buffer.from(file);
 const r=decodeScreenV4NativePng(file);assert.equal(r.ok,true);
 if(!r.ok)return;assert.deepEqual(r.data,d);assert.equal(r.width,w);assert.equal(r.height,h);assert.equal(r.alphaMode,'straight');assert.equal(r.format,'rgba8');assert.equal(r.colorMetadata.colorConverted,false);assert.deepEqual(file,before);
});
test('all PNG filters are correct on first row and single-column boundary',()=>{
 for(let f=0;f<=4;f++){
  const d=Uint8Array.of(200,20,90,0,50,100,120,1,255,255,255,127);
  const a=decodeScreenV4NativePng(native(1,3,filtered(d,1,3,4,[f])));assert.equal(a.ok,true);if(a.ok)assert.deepEqual(a.data,d);
 }
});
test('explicit visible crop includes every nonzero alpha and retains hidden RGB within bbox, empty remains unchanged',()=>{
 const d=new Uint8Array(8*7*4);for(let p=0;p<56;p++)d.set([p%256,123,255,0],4*p);
 d.set([2,240,40,1],4*(2*8+3));d.set([230,54,10,15],4*(5*8+6));
 const f=native(8,7,filtered(d,8,7));const r=decodeScreenV4NativePng(f,{cropVisibleAlpha:true});assert.equal(r.ok,true);if(!r.ok)return;
 assert.deepEqual(r.crop,{x:3,y:2,width:4,height:4});assert.equal(r.sourceWidth,8);assert.equal(r.sourceHeight,7);assert.equal(r.emptyVisible,false);
 for(let y=0;y<4;y++)assert.deepEqual(r.data.slice(16*y,16*(y+1)),d.slice(4*((y+2)*8+3),4*((y+2)*8+7)));
 for(let p=3;p<d.length;p+=4)d[p]=0;
 const e=decodeScreenV4NativePng(native(8,7,filtered(d,8,7)),{cropVisibleAlpha:true});assert.equal(e.ok,true);if(e.ok){assert.equal(e.emptyVisible,true);assert.deepEqual(e.data,d);assert.deepEqual(e.crop,{x:0,y:0,width:8,height:7});}
});
test('RGB8 converts only by appending opaque alpha, color-key tRNS unsupported',()=>{
 const rgb=Uint8Array.of(1,2,3,240,50,90,255,255,255,0,0,0);
 const scan=filtered(rgb,2,2,3,[4,3]),r=decodeScreenV4NativePng(native(2,2,scan,[],2));assert.equal(r.ok,true);if(r.ok)assert.deepEqual(r.data,Uint8Array.of(1,2,3,255,240,50,90,255,255,255,255,255,0,0,0,255));
 assert.deepEqual(decodeScreenV4NativePng(native(2,2,scan,[chunk('tRNS',Buffer.alloc(6))],2)).ok,false);
});
test('unusual ICC/gamma/Exif metadata flagged without applying transformations or expanding ICC',()=>{
 const d=Uint8Array.of(252,12,100,4),scan=filtered(d,1,1),gamma=Buffer.alloc(4);gamma.writeUInt32BE(100000);
 const icc=Buffer.concat([Buffer.from('Custom profile\0\0','latin1'),deflateSync(Buffer.alloc(1024,65))]);
 const r=decodeScreenV4NativePng(native(1,1,scan,[chunk('gAMA',gamma),chunk('iCCP',icc),chunk('eXIf',Buffer.from([0x49,0x49,42,0]))]));
 assert.equal(r.ok,true);if(r.ok){assert.equal(r.profileUncalibrated,true);assert.equal(r.colorMetadata.iccProfileName,'Custom profile');assert.equal(r.colorMetadata.gamma,1);assert.ok(r.colorMetadata.warnings.length>=3);assert.deepEqual(r.data,d);}
 const s=decodeScreenV4NativePng(native(1,1,scan,[chunk('sRGB',Buffer.from([0]))]));assert.equal(s.ok,true);if(s.ok){assert.equal(s.profileUncalibrated,false);assert.equal(s.colorMetadata.srgbIntent,0);}
});
test('CRC, chunk bounds, reserved type, unknown critical, malformed metadata and chunk sequence are checked',()=>{
 const s=Buffer.from([0,1,2,3,4]),f=native(1,1,s),bad=Buffer.from(f);bad[42]^=1;
 assert.equal(decodeScreenV4NativePng(bad).ok,false);
 const check=(v:Buffer,reason:string)=>{const r=decodeScreenV4NativePng(v);assert.equal(r.ok,false);if(!r.ok)assert.equal(r.reason,reason);};
 check(Buffer.concat([sig,header(1,1),chunk('ABCD'),chunk('IDAT',deflateSync(s)),chunk('IEND')]),'unknown-critical');
 check(Buffer.concat([sig,header(1,1),chunk('abcd'),chunk('IDAT',deflateSync(s)),chunk('IEND')]),'chunk-type');
 check(Buffer.concat([sig,header(1,1),chunk('gAMA',Buffer.alloc(3)),chunk('IDAT',deflateSync(s)),chunk('IEND')]),'metadata');
 check(Buffer.concat([sig,header(1,1),chunk('IDAT',deflateSync(s)),chunk('tEXt'),chunk('IDAT'),chunk('IEND')]),'chunk-order');
 check(Buffer.concat([f,Buffer.from([0])]),'chunk-order');
 check(f.subarray(0,f.length-1),'chunk-bounds');
 const oversized=Buffer.from(f);oversized.writeUInt32BE(0x7fffffff,33);check(oversized,'chunk-bounds');
 const wrong=Buffer.from(f);wrong[29]^=1;check(wrong,'crc');
 check(Buffer.from([1,2,3]),'signature');
});
test('resource limits and unsupported PNG formats fail before inflation; exact inflated length and all filter values checked',()=>{
 const s=Buffer.from([0,1,2,3,4]),err=(v:Buffer,reason:string)=>{const r=decodeScreenV4NativePng(v);assert.equal(r.ok,false);if(!r.ok)assert.equal(r.reason,reason);};
 err(native(100_000,1,s),'resource-limit');err(native(1,1,s,[],6,16),'unsupported-format');err(native(1,1,s,[],3),'chunk-order');err(native(1,1,s,[],6,8,1),'unsupported-interlace');
 err(native(1,1,s,[chunk('acTL',Buffer.alloc(8))]),'unsupported-animation');
 err(native(1,1,Buffer.from([0,1,2,3])),'scanline-length');
 err(native(1,1,Buffer.from([5,1,2,3,4])),'filter');
 err(native(1,1,Buffer.alloc(2_000_000)),'zlib');
 const c=deflateSync(s),second=deflateSync(s),trailing=Buffer.concat([sig,header(1,1),chunk('IDAT',Buffer.concat([c,second])),chunk('IEND')]);err(trailing,'zlib');
 const broken=Buffer.concat([sig,header(1,1),chunk('IDAT',Buffer.from([1,2,3])),chunk('IEND')]);err(broken,'zlib');
 const f=native(1,1,s);assert.equal(decodeScreenV4NativePng(f,{maxInputBytes:8}).ok,false);
 assert.equal(decodeScreenV4NativePng(f,{maxPixels:NaN}).ok,false);
 assert.equal(decodeScreenV4NativePng(f,{maxSide:100000}).ok,false);
});

test('V5 indexed 1/2/4/8-bit native PNG expands exact palette and alpha, including packed odd width and all filters',()=>{
 for(const depth of [1,2,4,8]){
  const w=19,h=7,n=Math.min(9,2**depth),row=Math.ceil(w*depth/8),packed=new Uint8Array(row*h),expected=new Uint8Array(w*h*4);
  const palette=Buffer.from(Array.from({length:n*3},(_,i)=>(i*31+17)%256)),alpha=Buffer.from(Array.from({length:n-1},(_,i)=>i*31));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=(x*3+y*5)%n,shift=8-depth-(x*depth%8);
   packed[y*row+Math.floor(x*depth/8)]|=k<<shift;
   expected.set([palette[k*3],palette[k*3+1],palette[k*3+2],alpha[k]??255],4*(y*w+x));
  }
  const bytes=native(w,h,filtered(packed,row,h,1),[chunk('PLTE',palette),chunk('tRNS',alpha)],3,depth);
  const r=decodeScreenV4NativePng(bytes);assert.ok(r.ok,JSON.stringify(r));assert.equal(r.format,'indexed');assert.deepEqual(r.data,expected);
 }
});
test('V5 grayscale and grayscale-alpha expansion is byte exact, including partial alpha and crop',()=>{
 for(const channels of [1,2]){
  const d=Uint8Array.from({length:7*6*channels},(_,i)=>(i*31)%256);
  const r=decodeScreenV4NativePng(native(7,6,filtered(d,7,6,channels),[],channels===1?0:4));assert.ok(r.ok);
  for(let i=0;i<42;i++)assert.deepEqual(r.data.slice(4*i,4*i+4),Uint8Array.of(d[i*channels],d[i*channels],d[i*channels],channels===1?255:d[i*channels+1]));
 }
});
test('V5 indexed data rejects missing/oversize/duplicate ordering, bad index and invalid alpha',()=>{
 const pal=chunk('PLTE',Buffer.from([1,2,3,200,189,178])),a=chunk('tRNS',Buffer.from([3,5]));
 const err=(extra:Buffer[],sample=0,depth=2)=>{const r=decodeScreenV4NativePng(native(1,1,Buffer.from([0,sample]),extra,3,depth));assert.equal(r.ok,false);};
 err([]);err([a,pal]);err([pal,pal]);err([pal,a,a]);err([pal,chunk('tRNS',Buffer.alloc(3))]);err([pal,chunk('tRNS')]);err([pal],0xc0);
 err([chunk('PLTE',Buffer.alloc(9))],0,1);
 const r=decodeScreenV4NativePng(native(1,1,Buffer.from([0,0]),[pal],3,1));assert.ok(r.ok);assert.deepEqual(r.data,Uint8Array.of(1,2,3,255));
});

test('opt-in RGB8 color-key is byte exact for all filters; legacy decoder remains strict',()=>{
 const w=17,h=10,key=[1,3,7],data=new Uint8Array(w*h*3),expected=new Uint8Array(w*h*4);
 for(let i=0;i<w*h;i++){const rgb=i%5===0?key:i%5===1?[1,3,8]:i%5===2?[1,4,7]:i%5===3?[2,3,7]:[255,0,254];data.set(rgb,i*3);expected.set([...rgb,i%5===0?0:255],i*4);}
 const trns=chunk('tRNS',Buffer.of(0,1,0,3,0,7)),bytes=native(w,h,filtered(data,w,h,3),[trns],2);
 const before=Buffer.from(bytes);
 assert.equal(decodeScreenV4NativePng(bytes).ok,false);
 const decoded=decodeScreenV4NativePng(bytes,{allowRgbColorKey:true});assert.ok(decoded.ok);assert.deepEqual(decoded.data,expected);assert.deepEqual(bytes,before);
 // Optional truecolor palette before key is legal; it does not determine RGB.
 const pal=chunk('PLTE',Buffer.of(255,255,255)),s=filtered(data,w,h,3);
 assert.ok(decodeScreenV4NativePng(native(w,h,s,[pal,trns],2),{allowRgbColorKey:true}).ok);
 const bad=[
  native(w,h,s,[trns,trns],2),native(w,h,s,[trns,pal],2),
  native(w,h,s,[chunk('tRNS',Buffer.of(1,1,0,3,0,7))],2),
  native(w,h,s,[chunk('tRNS',Buffer.of(0,1,0,3,0))],2),
  native(w,h,s,[chunk('tRNS',Buffer.of(0,1,0,3,0,7,0))],2),
  Buffer.concat([sig,header(w,h,2),chunk('IDAT',deflateSync(s)),trns,chunk('IEND')]),
  native(1,1,Buffer.of(0,1),[chunk('tRNS',Buffer.of(0,1))],0),
  native(1,1,Buffer.of(0,1,3,7,255),[trns],6)
 ];
 for(const file of bad)assert.equal(decodeScreenV4NativePng(file,{allowRgbColorKey:true}).ok,false);
});
