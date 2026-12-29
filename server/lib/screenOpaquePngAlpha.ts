/** Exact alpha-only source witness, never a color decoder or a plate model.
 * For noninterlaced RGBA8/gray-alpha8, PNG filters operate bytewise. All
 * earlier alpha samples are inductively 255 iff each filtered alpha byte
 * equals the expected residual. Colors need not be reconstructed. */
import fs from 'node:fs';
import {Readable,Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createInflate} from 'node:zlib';
import {MAX_PRINT_UPLOAD_BYTES,MAX_PRINT_UPLOAD_SIDE} from '../../shared/printUpload';

// 38×48 cm at 300dpi ≈25.44MP. The stream never retains an image or full row
// array. Explicitly cap added work below the general upload ceiling.
export const MAX_OPAQUE_ALPHA_PROOF_PIXELS=26_000_000;
const MAX_CHUNKS=16_384,CHUNK=65_536,MAX_MS=1000;
const SIG=Buffer.from([137,80,78,71,13,10,26,10]);
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crcUpdate(c:number,d:Uint8Array){for(let i=0;i<d.length;i++)c=CRC[(c^d[i])&255]^(c>>>8);return c>>>0;}
const invalid=()=>new Error('Invalid PNG opacity proof');
function read(fd:number,size:number,pos:number,length:number){
 if(!Number.isSafeInteger(pos)||!Number.isSafeInteger(length)||pos<0||length<1||length>CHUNK||pos+length>size)throw invalid();
 const b=Buffer.allocUnsafe(length);let off=0;
 while(off<length){const n=fs.readSync(fd,b,off,length-off,pos+off);if(n<1)throw invalid();off+=n;}
 return b;
}
function expectedAlphaResidual(filter:number,x:number,y:number){
 switch(filter){
  case 0:return 255;
  case 1:return x===0?255:0;
  case 2:return y===0?255:0;
  case 3:return x===0&&y===0?255:x===0||y===0?128:0;
  case 4:return x===0&&y===0?255:0;
  default:throw invalid();
 }
}

/** Caller owns a regular no-follow source fd, exact successful decode
 * dimensions and identity checks. False is no proof, not a diagnosis of
 * malformed content (unsupported/transparent/timeout are equally false).
 * Optional absolute deadline only restricts the bounded positive work. */
export async function proveOpaquePngAlpha(fd:number,size:number,width:number,height:number,deadline=Infinity):Promise<boolean>{
 if(!Number.isSafeInteger(size)||size<45||size>MAX_PRINT_UPLOAD_BYTES||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||
  width<1||height<1||width>MAX_PRINT_UPLOAD_SIDE||height>MAX_PRINT_UPLOAD_SIDE||width*height>MAX_OPAQUE_ALPHA_PROOF_PIXELS)return false;
 const limit=Math.min(deadline,performance.now()+MAX_MS);if(!Number.isFinite(limit)||performance.now()>=limit)return false;
 const checkTime=()=>{if(performance.now()>=limit)throw invalid();};
 try{
  const header=read(fd,size,0,33);
  if(!header.subarray(0,8).equals(SIG)||header.readUInt32BE(8)!==13||header.toString('latin1',12,16)!=='IHDR'||
   header.readUInt32BE(16)!==width||header.readUInt32BE(20)!==height||header[24]!==8||![4,6].includes(header[25])||
   header[26]!==0||header[27]!==0||header[28]!==0||((crcUpdate(0xffffffff,header.subarray(12,29))^0xffffffff)>>>0)!==header.readUInt32BE(29))return false;
  const kind=header[25],channels=kind===6?4:2,rowSize=1+width*channels;
  let inputBytes=0,complete=false;
  // Read small bounded slices. IDAT is one zlib stream, even across chunks;
  // ancillary payloads are CRC-checked but never decompressed or retained.
  function* idat():Generator<Buffer>{
   let pos=33,count=1,sawData=false,closedData=false,sawPalette=false;
   while(pos<size){
    checkTime();if(++count>MAX_CHUNKS||size-pos<12)throw invalid();
    const h=read(fd,size,pos,8),len=h.readUInt32BE(0),type=h.toString('latin1',4,8);
    if(len>0x7fffffff||len>size-pos-12||!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)||
     ['IHDR','acTL','fcTL','fdAT','tRNS'].includes(type))throw invalid();
    if(/^[A-Z]/.test(type)&&!['PLTE','IDAT','IEND'].includes(type))throw invalid();
    if(type==='PLTE'){
     if(kind===4||sawPalette||sawData||!len||len>768||len%3!==0)throw invalid();sawPalette=true;
    }
    if(type==='IDAT'){if(closedData)throw invalid();sawData=true;inputBytes+=len;}
    else if(sawData)closedData=true;
    if(type==='IEND'&&(len!==0||!sawData||!inputBytes||pos+12!==size))throw invalid();
    let c=crcUpdate(0xffffffff,h.subarray(4,8));
    for(let i=0;i<len;){
     checkTime();const b=read(fd,size,pos+8+i,Math.min(CHUNK,len-i));i+=b.length;c=crcUpdate(c,b);
     if(type==='IDAT')yield b;
    }
    const trailer=read(fd,size,pos+8+len,4);if(((c^0xffffffff)>>>0)!==trailer.readUInt32BE(0))throw invalid();
    pos+=len+12;
    if(type==='IEND'){complete=true;return;}
   }
   throw invalid();
  }
  let y=0,offset=0,filter=0;
  const inflate=createInflate({chunkSize:CHUNK});
  const sink=new Writable({highWaterMark:CHUNK,write(chunk:Buffer,_encoding,callback){
   try{
    checkTime();let pos=0;
    while(pos<chunk.length){
     if(y>=height)throw invalid(); // excessive inflated output is never retained
     if(offset===0){filter=chunk[pos++];if(filter>4)throw invalid();offset=1;}
     const n=Math.min(rowSize-offset,chunk.length-pos),end=offset+n;
     // Alpha offsets are channels, 2*channels, ... (the first byte of
     // each row is the filter). A chunk may begin/end at any byte.
     for(let j=Math.ceil(offset/channels)*channels;j<end;j+=channels){
      if(chunk[pos+j-offset]!==expectedAlphaResidual(filter,j/channels-1,y))throw invalid();
     }
     offset=end;pos+=n;if(offset===rowSize){y++;offset=0;}
    }
    callback();
   }catch(e){callback(e as Error);}
  }});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.max(1,Math.ceil(limit-performance.now())));
  try{
   await pipeline(Readable.from(idat(),{objectMode:false,highWaterMark:CHUNK}),inflate,sink,{signal:controller.signal});
   // Completion means all CRCs/order/IEND, exact decompressed byte count,
   // and exact compressed input consumed. No trailing zlib stream or bytes.
   return complete&&y===height&&offset===0&&inflate.bytesWritten===inputBytes&&performance.now()<limit;
  }finally{clearTimeout(timer);}
 }catch{return false;}
}
