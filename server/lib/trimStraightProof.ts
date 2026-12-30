/** Preserve exact visible straight samples during a
 * small exact-profile straight RGBA/indexed crop only when the existing renderer's decoded
 * premultiplied representation matches the legacy PNG exactly. */
import {createCanvas,loadImage,type Canvas} from '@napi-rs/canvas';
import {deflateSync} from 'node:zlib';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import type {PrintUploadKind} from '../../shared/printUpload';
const MAX_BYTES=2*1024*1024,MAX_SIDE=1024,MAX_PIXELS=262144;
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(type:string,data:Uint8Array){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');b.set(data,8);let crc=0xffffffff;for(let i=4;i<8+data.length;i++)crc=CRC[(crc^b[i])&255]^(crc>>>8);b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;}
function encode(w:number,h:number,data:Uint8Array){const scan=Buffer.alloc(h*(1+w*4)),head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=6;for(let y=0;y<h;y++)scan.set(data.subarray(y*w*4,(y+1)*w*4),y*(1+w*4)+1);return Buffer.concat([Buffer.of(137,80,78,71,13,10,26,10),chunk('IHDR',head),chunk('sBIT',Uint8Array.of(8,8,8,8)),chunk('sRGB',Uint8Array.of(0)),chunk('IDAT',deflateSync(scan)),chunk('IEND',new Uint8Array())]);}
function exactProfileStraightPng(b:Buffer){
 if(b.length<33||!b.subarray(0,8).equals(Buffer.of(137,80,78,71,13,10,26,10))||b[28]!==0)return false;
 // PNG PLTE entries are always RGB8; tRNS supplies an alpha byte per
 // index. Admit only the explicitly tested noninterlaced depths. The
 // native decoder validates order, CRC, bounds and palette indices.
 const indexed=b[25]===3&&(b[24]===4||b[24]===8),rgba=b[25]===6&&b[24]===8;
 if(!indexed&&!rgba)return false;
 const significant=indexed?Buffer.of(8,8,8):Buffer.of(8,8,8,8);
 // Only admit metadata-free PNG or these exact legacy-equivalent tags.
 // Native decode below independently checks complete datastream, CRCs,
 // uniqueness, and PNG ordering.
 let sbit=false,srgb=false,data=false;
 for(let p=8;p<b.length;){if(b.length-p<12)return false;const n=b.readUInt32BE(p),t=b.toString('latin1',p+4,p+8);
  if(n>b.length-p-12)return false;
  if(t==='sBIT'){if(data||sbit||n!==significant.length||!b.subarray(p+8,p+8+n).equals(significant))return false;sbit=true;}
  else if(t==='sRGB'){if(data||srgb||n!==1||b[p+8]!==0)return false;srgb=true;}
  else if(t==='IDAT')data=true;
  else if(!(indexed&&['PLTE','tRNS'].includes(t))&&!['IHDR','IEND'].includes(t))return false;
  p+=12+n;}
 return true;
}
type Crop={left:number;top:number;width:number;height:number;sourceWidth:number;sourceHeight:number};
export async function tryExactStraightCrop(source:Buffer,kind:PrintUploadKind,crop:Crop,legacy:Buffer):Promise<Buffer|undefined>{
 try{
  if(kind!=='png'||source.length>MAX_BYTES||!Buffer.isBuffer(source)||
    ![crop.left,crop.top,crop.width,crop.height,crop.sourceWidth,crop.sourceHeight].every(Number.isSafeInteger)||
    crop.width<1||crop.height<1||crop.left<0||crop.top<0||crop.left+crop.width>crop.sourceWidth||crop.top+crop.height>crop.sourceHeight||
    crop.sourceWidth>MAX_SIDE||crop.sourceHeight>MAX_SIDE||crop.sourceWidth*crop.sourceHeight>MAX_PIXELS)return;
  if(!exactProfileStraightPng(source))return;
  const raster=decodeScreenV4NativePng(source,{maxPixels:MAX_PIXELS,maxSide:MAX_SIDE,maxInputBytes:MAX_BYTES});
  if(!raster.ok||raster.profileUncalibrated||!(raster.format==='rgba8'||raster.format==='indexed')||raster.emptyVisible)return;
  // Match the exact current legacy encoder's metadata semantics; never
  // normalize a new/changed encoder profile silently.
  let sbit=0,srgb=0;
  for(let p=8;p<legacy.length;){
   if(legacy.length-p<12)return;const n=legacy.readUInt32BE(p),t=legacy.toString('latin1',p+4,p+8);
   if(n>legacy.length-p-12)return;
   if(t==='sBIT'){if(++sbit!==1||n!==4||!legacy.subarray(p+8,p+12).equals(Buffer.of(8,8,8,8)))return;}
   else if(t==='sRGB'){if(++srgb!==1||n!==1||legacy[p+8]!==0)return;}
   else if(!['IHDR','IDAT','IEND'].includes(t))return;
   p+=12+n;
  }
  if(sbit!==1||srgb!==1)return;
  if(raster.width!==crop.sourceWidth||raster.height!==crop.sourceHeight)return;
  // independently recalculate exact native nonzero-alpha bounds; don't
  // substitute different geometry, or resurrect an omitted low-alpha pixel.
  let L=raster.width,T=raster.height,R=-1,B=-1,partial=false,opaque=false;
  for(let y=0;y<raster.height;y++)for(let x=0;x<raster.width;x++){const a=raster.data[(y*raster.width+x)*4+3];if(!a)continue;L=Math.min(L,x);R=Math.max(R,x);T=Math.min(T,y);B=Math.max(B,y);if(a===255)opaque=true;else partial=true;}
  if(!partial||!opaque||L!==crop.left||T!==crop.top||R-L+1!==crop.width||B-T+1!==crop.height)return;
  const raw=new Uint8Array(crop.width*crop.height*4);
  for(let y=0;y<crop.height;y++){const p=((y+crop.top)*raster.width+crop.left)*4;raw.set(raster.data.subarray(p,p+4*crop.width),y*4*crop.width);}
  // Preserve all visible unassociated RGB. Discard alpha-zero hidden RGB to
  // preserve legacy content policy and avoid carrying otherwise hidden data.
  for(let i=0;i<raw.length;i+=4)if(!raw[i+3])raw.fill(0,i,i+3);
  const bytes=encode(crop.width,crop.height,raw);
  if(bytes.equals(legacy)||bytes.length>MAX_BYTES)return;
  const [a,b]=await Promise.all([loadImage(legacy),loadImage(bytes)]);
  if(a.width!==crop.width||a.height!==crop.height||b.width!==a.width||b.height!==a.height)return;
  // Compare decoded image in actual production canvas at native dimensions,
  // both transparent and opaque backgrounds. Pixel equality is strict.
  const cv=createCanvas(crop.width,crop.height),ctx=cv.getContext('2d');
  for(const background of [null,'#000000','#ffffff']){
   const read=(image:typeof a)=>{ctx.clearRect(0,0,crop.width,crop.height);if(background){ctx.fillStyle=background;ctx.fillRect(0,0,crop.width,crop.height);}ctx.drawImage(image,0,0);return Buffer.from(ctx.getImageData(0,0,crop.width,crop.height).data);};
   if(!read(a).equals(read(b)))return;
  }
  return bytes;
 }catch{return;}
}
