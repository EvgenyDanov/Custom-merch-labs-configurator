/** Exact straight-alpha input for the bounded native density witness only.
 * Canvas premultiplies/unpremultiplies WebP and PNG differently, so its
 * ImageData cannot certify the visible unassociated RGB of a fractional
 * alpha file. Keep the actual canvas render for the independent replay. */
import {webpPrintDimensions} from './printUpload';

// This is an optional proof-input limit, not the public 40 MiB upload cap.
// A lossless source with at most 2 MiB of raw RGBA has no need for huge
// metadata/padding or a separately expensive native decode.
const MAX_BYTES=4*1024*1024,MAX_SIDE=2048,MAX_PIXELS=524288;
export interface ScreenNativeDensityWebp {data:Uint8Array;width:number;height:number}
export async function decodeScreenNativeDensityWebp(bytes:Buffer,maxPixels:number):Promise<ScreenNativeDensityWebp|undefined>{
 if(!Buffer.isBuffer(bytes)||bytes.length<20||bytes.length>MAX_BYTES||!Number.isSafeInteger(maxPixels)||maxPixels<1)return;
 try{
  // Metadata-free, single static lossless VP8L. Reuse the production
  // RIFF/chunk/dimension/zero-padding checks before any native allocation.
  const {width,height}=webpPrintDimensions(bytes);
  if(width>MAX_SIDE||height>MAX_SIDE||width*height>Math.min(maxPixels,MAX_PIXELS))return;
  let frames=0;
  for(let pos=12;pos<bytes.length;){
   const type=bytes.toString('latin1',pos,pos+4),length=bytes.readUInt32LE(pos+4);
   if(type==='VP8L'){if(!(bytes.readUInt32LE(pos+9)&0x10000000))return;frames++;}
   else if(type==='VP8X'){if(bytes[pos+8]!==0x10)return;}
   else return; // No loss, profile, orientation, unknown chunks, or animation.
   pos+=8+length+(length&1);
  }
  if(frames!==1)return;
  // Lazy local Node-API decoder, not a network service or a canvas path.
  // Immutable encoded source; no resize, format conversion, profile
  // transforms or compositor operation.
  const {Transformer,JsColorType}=await import('@napi-rs/image');
  const t=new Transformer(bytes),meta=t.metadataSync(false),data=t.rawPixelsSync();
  if(meta.width!==width||meta.height!==height||meta.format!=='webp'||meta.colorType!==JsColorType.Rgba8||data.length!==width*height*4)return;
  let partial=false,opaque=false;for(let i=3;i<data.length;i+=4){if(data[i]===255)opaque=true;else if(data[i])partial=true;}
  if(!partial||!opaque)return; // Binary-alpha input stays with the literal route.
  return {data,width,height};
 }catch{return;}
}
