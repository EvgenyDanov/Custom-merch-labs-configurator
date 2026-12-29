import { HttpError } from './guards';
import {MAX_PRINT_UPLOAD_PIXELS,MAX_PRINT_UPLOAD_SIDE,type PrintUploadKind} from '../../shared/printUpload';

type Dimensions={width:number;height:number};
const invalid=()=>new HttpError(400,'Не удалось прочитать изображение.');
export function validatePrintDimensions({width,height}:Dimensions) {
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1)throw invalid();
  if(width>MAX_PRINT_UPLOAD_SIDE||height>MAX_PRINT_UPLOAD_SIDE||width*height>MAX_PRINT_UPLOAD_PIXELS)
    throw new HttpError(400,'Изображение превышает 40 Мп или 12 000 px по стороне.');
}
export function sniffImage(buf:Buffer):PrintUploadKind|null {
  if(buf.length>8&&buf.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return 'png';
  if(buf.length>3&&buf[0]===0xff&&buf[1]===0xd8&&buf[2]===0xff)return 'jpg';
  // Identify the actual RIFF form, not the extension or browser MIME type.
  if(buf.length>=12&&buf.toString('latin1',0,4)==='RIFF'&&buf.toString('latin1',8,12)==='WEBP')return 'webp';
  if(/<svg[\s>]/i.test(buf.subarray(0,2048).toString('utf8')))return 'svg';
  return null;
}

/** Bounded header-only parsing before a native decoder can allocate pixels.
 * A WebP animation is not a single still print; reject explicitly, never
 * silently archive a first frame or a potentially enormous frame sequence. */
export function webpPrintDimensions(buf:Buffer):Dimensions {
  if(sniffImage(buf)!=='webp'||buf.length<20||buf.readUInt32LE(4)!==buf.length-8)throw invalid();
  let canvas:Dimensions|undefined,frame:Dimensions|undefined,pos=12,chunks=0;
  while(pos<buf.length){
    if(++chunks>1024||buf.length-pos<8)throw invalid();
    // Node's ASCII decoding masks off the high bit; RIFF FourCCs must
    // not alias reserved structural chunk names. Unknown ASCII chunks stay valid.
    if(buf[pos]>=128||buf[pos+1]>=128||buf[pos+2]>=128||buf[pos+3]>=128)throw invalid();
    const type=buf.toString('latin1',pos,pos+4),size=buf.readUInt32LE(pos+4),start=pos+8,end=start+size,next=end+(size&1);
    if(end>buf.length||next>buf.length||(size&1)&&buf[end]!==0)throw invalid();
    if(type==='ANIM'||type==='ANMF')throw new HttpError(400,'Анимированные WebP не поддерживаются. Загрузите статичное изображение.');
    if(type==='VP8X'){
      if(pos!==12||canvas||size!==10)throw invalid();
      const flags=buf[start];
      if(flags&2)throw new HttpError(400,'Анимированные WebP не поддерживаются. Загрузите статичное изображение.');
      if(flags&0xc1||buf[start+1]||buf[start+2]||buf[start+3])throw invalid();
      canvas={width:buf.readUIntLE(start+4,3)+1,height:buf.readUIntLE(start+7,3)+1};
      validatePrintDimensions(canvas);
    }else if(type==='VP8 '){
      if(frame||size<10||(buf[start]&1)!==0||buf[start+3]!==0x9d||buf[start+4]!==0x01||buf[start+5]!==0x2a)throw invalid();
      frame={width:buf.readUInt16LE(start+6)&0x3fff,height:buf.readUInt16LE(start+8)&0x3fff};
      validatePrintDimensions(frame);
    }else if(type==='VP8L'){
      if(frame||size<5||buf[start]!==0x2f)throw invalid();
      const bits=buf.readUInt32LE(start+1);
      if(bits>>>29)throw invalid();
      frame={width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1};
      validatePrintDimensions(frame);
    }
    pos=next;
  }
  if(!frame||canvas&&(canvas.width!==frame.width||canvas.height!==frame.height))throw invalid();
  return frame;
}

/** JPEG dimensions from a Start Of Frame before decoding scan data.
 * Supports ordinary/progressive JPEG and skips bounded metadata segments. */
function jpegPrintDimensions(buf:Buffer):Dimensions {
  let pos=2;
  while(pos<buf.length){
    if(buf[pos++]!==0xff)throw invalid();
    while(pos<buf.length&&buf[pos]===0xff)pos++;
    if(pos>=buf.length)throw invalid();
    const marker=buf[pos++];
    if(marker===0xd9||marker===0xda)throw invalid();
    if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
    if(pos+2>buf.length)throw invalid();
    const length=buf.readUInt16BE(pos);
    if(length<2||pos+length>buf.length)throw invalid();
    if(marker>=0xc0&&marker<=0xcf&&marker!==0xc4&&marker!==0xc8&&marker!==0xcc){
      if(length<8)throw invalid();
      const result={height:buf.readUInt16BE(pos+3),width:buf.readUInt16BE(pos+5)};
      validatePrintDimensions(result);return result;
    }
    pos+=length;
  }
  throw invalid();
}
export function preflightPrintRaster(buf:Buffer,kind:PrintUploadKind):Dimensions|undefined {
  if(kind==='webp')return webpPrintDimensions(buf);
  if(kind==='jpg')return jpegPrintDimensions(buf);
  if(kind==='png'){
    if(buf.length<24||buf.readUInt32BE(8)!==13||buf.toString('ascii',12,16)!=='IHDR')throw invalid();
    const result={width:buf.readUInt32BE(16),height:buf.readUInt32BE(20)};
    validatePrintDimensions(result);return result;
  }
  return undefined;
}
