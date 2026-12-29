import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {proveOpaquePngAlpha,MAX_OPAQUE_ALPHA_PROOF_PIXELS} from '../lib/screenOpaquePngAlpha';
import {MAX_PRINT_UPLOAD_BYTES} from '../../shared/printUpload';

const signature=Buffer.from([137,80,78,71,13,10,26,10]);
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Buffer){const b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length);b.write(type,4,4,'latin1');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function ihdr(w:number,h:number,kind=6,depth=8,interlace=0){const v=Buffer.alloc(13);v.writeUInt32BE(w);v.writeUInt32BE(h,4);v[8]=depth;v[9]=kind;v[12]=interlace;return chunk('IHDR',v);}
const end=chunk('IEND',Buffer.alloc(0));
function paeth(a:number,b:number,c:number){const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;}
/** Independent straightforward PNG encoder reversibility, not the proof's
 * expected-alpha formulas. Color bytes vary to exercise channel alignment. */
function scanlines(w:number,h:number,channels:number,filter:(y:number)=>number,defect?:[number,number,number]){
 const raw=Buffer.alloc(w*h*channels),rows=Buffer.alloc((w*channels+1)*h),stride=w*channels;
 for(let p=0;p<w*h;p++){for(let c=0;c<channels-1;c++)raw[p*channels+c]=(Math.imul(p+1,79)+Math.imul(c+1,137)+(p>>5)^((p*71)>>>3))&255;raw[p*channels+channels-1]=255;}
 if(defect)raw[(defect[1]*w+defect[0])*channels+channels-1]=defect[2];
 for(let y=0;y<h;y++){const f=filter(y);rows[y*(stride+1)]=f;for(let j=0;j<stride;j++){
  const p=y*stride+j,a=j>=channels?raw[p-channels]:0,b=y?raw[p-stride]:0,c=y&&j>=channels?raw[p-stride-channels]:0;
  const estimate=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][f]??0;rows[y*(stride+1)+j+1]=(raw[p]-estimate)&255;
 }}return rows;
}
function png(w:number,h:number,kind:number,compressed:Buffer,split=false){const chunks:Buffer[]=[];if(split){for(let i=0;i<compressed.length;i+=113)chunks.push(chunk('IDAT',compressed.subarray(i,i+113)));}else chunks.push(chunk('IDAT',compressed));return Buffer.concat([signature,ihdr(w,h,kind),...chunks,end]);}
function fileTester(t:{after(fn:()=>void):void}){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'opaque-alpha-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'source.png');return async(bytes:Buffer,w:number,h:number,deadline?:number,size=bytes.length)=>{fs.writeFileSync(file,bytes);const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{return await proveOpaquePngAlpha(fd,size,w,h,deadline);}finally{fs.closeSync(fd);}};}

test('alpha-only proof accepts all five PNG filters, mixed scanline filters and split IDAT',async t=>{
 const proof=fileTester(t),w=137,h=131; // mixed RGBA scanlines exceed a 64KiB inflater chunk
 for(const [kind,channels] of [[6,4],[4,2]]){
  for(let f=0;f<5;f++)assert.equal(await proof(png(w,h,kind,deflateSync(scanlines(w,h,channels,()=>f))),w,h),true,`kind=${kind} filter=${f}`);
  assert.equal(await proof(png(w,h,kind,deflateSync(scanlines(w,h,channels,y=>y%5)),true),w,h),true);
 }
});
test('single-column and single-row native alpha witnesses respect row boundaries',async t=>{
 const proof=fileTester(t);for(const [w,h] of [[1,97],[129,1]])for(const [kind,channels] of [[6,4],[4,2]])for(let f=0;f<5;f++){
  assert.equal(await proof(png(w,h,kind,deflateSync(scanlines(w,h,channels,()=>f))),w,h),true);
  assert.equal(await proof(png(w,h,kind,deflateSync(scanlines(w,h,channels,()=>f,[w-1,h-1,254]))),w,h),false);
 }
});
test('a single exact alpha defect is rejected at boundaries/interior, including alpha254',async t=>{
 const proof=fileTester(t),w=137,h=131;
 for(const [kind,channels] of [[6,4],[4,2]])for(const f of [0,1,2,3,4]){
  for(const defect of [[0,0,254],[w-1,0,254],[0,h-1,0],[103,91,254],[w-1,h-1,254]] as [number,number,number][]){
   assert.equal(await proof(png(w,h,kind,deflateSync(scanlines(w,h,channels,()=>f,defect)),true),w,h),false,`kind=${kind},f=${f},defect=${defect}`);
  }
 }
});
test('strict chunk/CRC/static structure and exact zlib consumption/output are required',async t=>{
 const proof=fileTester(t),w=19,h=17,raw=scanlines(w,h,4,y=>y%5),z=deflateSync(raw),valid=png(w,h,6,z),parts=[signature,ihdr(w,h)];
 const badCrc=Buffer.from(valid);badCrc[badCrc.length-13]^=1;
 const malformedHeader=Buffer.from(valid);malformedHeader[29]^=1;
 const nonconsecutive=Buffer.concat([...parts,chunk('IDAT',z.subarray(0,4)),chunk('tEXt',Buffer.from('x\0y')),chunk('IDAT',z.subarray(4)),end]);
 const badAncillary=chunk('tEXt',Buffer.from('x\0y'));badAncillary[badAncillary.length-1]^=1;
 const invalidFilter=Buffer.from(raw);invalidFilter[0]=5;
 const invalid=[badCrc,malformedHeader,valid.subarray(0,-1),valid.subarray(0,-12),Buffer.concat([valid,Buffer.of(1)]),nonconsecutive,
  Buffer.concat([...parts,chunk('acTL',Buffer.from([0,0,0,1,0,0,0,0])),chunk('IDAT',z),end]),
  Buffer.concat([...parts,chunk('tRNS',Buffer.of(255)),chunk('IDAT',z),end]),
  Buffer.concat([...parts,chunk('ZZZZ',Buffer.alloc(0)),chunk('IDAT',z),end]),
  Buffer.concat([...parts,chunk('\u00c9DAT',z),end]), // high-bit I must not normalize to IDAT
  Buffer.concat([signature,chunk('\u00c9HDR',ihdr(w,h).subarray(8,21)),chunk('IDAT',z),end]),
  Buffer.concat([...parts,badAncillary,chunk('IDAT',z),end]),
  Buffer.concat([signature,ihdr(w,h,6,16),chunk('IDAT',z),end]),
  Buffer.concat([signature,ihdr(w,h,6,8,1),chunk('IDAT',z),end]),
  Buffer.concat([...parts,chunk('IDAT',z.subarray(0,-1)),end]),
  png(w,h,6,Buffer.concat([z,Buffer.of(1,2,3)])),png(w,h,6,Buffer.concat([z,z])),
  png(w,h,6,deflateSync(raw.subarray(0,-1))),png(w,h,6,deflateSync(Buffer.concat([raw,Buffer.of(0)]))),
  png(w,h,6,deflateSync(invalidFilter)),Buffer.concat([...parts,chunk('IDAT',Buffer.alloc(0)),end])];
 for(const [i,b] of invalid.entries())assert.equal(await proof(b,w,h),false,'invalid variant '+i);
 assert.equal(await proof(valid,w,h),true);
 assert.equal(await proof(Buffer.concat([...parts,chunk('IDAT',Buffer.alloc(0)),chunk('IDAT',z),chunk('IDAT',Buffer.alloc(0)),end]),w,h),true);
});
test('dimension/byte/work bounds and expired deadline refuse without a native image',async t=>{
 const proof=fileTester(t),w=19,h=17,b=png(w,h,6,deflateSync(scanlines(w,h,4,()=>0)));
 assert.equal(await proof(b,w+1,h),false);
 assert.equal(await proof(b,6000,Math.floor(MAX_OPAQUE_ALPHA_PROOF_PIXELS/6000)+1),false);
 assert.equal(await proof(b,w,h,undefined,MAX_PRINT_UPLOAD_BYTES+1),false);
 assert.equal(await proof(b,w,h,performance.now()-1),false);
 assert.equal(await proof(b,w,h),true);
});
