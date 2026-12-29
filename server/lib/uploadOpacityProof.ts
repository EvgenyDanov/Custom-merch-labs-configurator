/** Server-only provenance for an already-decoded, untrimmed static WebP.
 * The parser/decoder revision is part of the proof; an upgrade makes old
 * records unknown. Neither a client field nor an alpha header hint qualifies. */
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {MAX_PRINT_UPLOAD_BYTES,MAX_PRINT_UPLOAD_PIXELS,MAX_PRINT_UPLOAD_SIDE,PRINT_UPLOAD_NAME} from '../../shared/printUpload';

let decoderVersion:string|undefined;
try{
 const v=createRequire(import.meta.url)('@napi-rs/canvas/package.json')?.version;
 if(typeof v==='string'&&/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(v)&&v.length<=60)decoderVersion=v;
}catch{/* Unknown decoder revision cannot establish trusted provenance. */}
export const UPLOAD_OPACITY_REVISION=decoderVersion?`static-webp-opaque8-v1:napi-canvas-${decoderVersion}`:undefined;
// Existing primary-render Image cache threshold, not a color heuristic.
export const NATIVE_OPACITY_CACHE_PIXELS=4_000_000;
export interface UploadOpacityProof {file:string;revision:string;sha256:string;byteLength:number;widthPx:number;heightPx:number}
export function opacityProofEligible(w:number,h:number):boolean{
 return !!UPLOAD_OPACITY_REVISION&&Number.isSafeInteger(w)&&Number.isSafeInteger(h)&&w>0&&h>0&&w<=MAX_PRINT_UPLOAD_SIDE&&h<=MAX_PRINT_UPLOAD_SIDE&&w*h>NATIVE_OPACITY_CACHE_PIXELS&&w*h<=MAX_PRINT_UPLOAD_PIXELS;
}
export function checkedUploadOpacityProof(raw:unknown):UploadOpacityProof|undefined{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return;
 const p=raw as Record<string,unknown>,{file,revision,sha256,byteLength,widthPx,heightPx}=p;
 if(typeof file!=='string'||!PRINT_UPLOAD_NAME.test(file)||!file.endsWith('.webp')||revision!==UPLOAD_OPACITY_REVISION||!UPLOAD_OPACITY_REVISION||
  typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||typeof byteLength!=='number'||!Number.isSafeInteger(byteLength)||byteLength<1||byteLength>MAX_PRINT_UPLOAD_BYTES||
  typeof widthPx!=='number'||typeof heightPx!=='number'||!opacityProofEligible(widthPx,heightPx))return;
 return {file,revision:UPLOAD_OPACITY_REVISION,sha256,byteLength,widthPx,heightPx};
}
export function makeUploadOpacityProof(file:string,stored:Buffer,widthPx:number,heightPx:number):UploadOpacityProof|undefined{
 // Caller has witnessed every alpha byte of the exact native upload,
 // validated a static WebP and chosen to persist its original bytes.
 return checkedUploadOpacityProof({file,revision:UPLOAD_OPACITY_REVISION,sha256:crypto.createHash('sha256').update(stored).digest('hex'),byteLength:stored.length,widthPx,heightPx});
}
export function matchingUploadOpacityProof(raw:unknown,file:string,widthPx:number,heightPx:number,byteLength:number,sourceSha?:string):UploadOpacityProof|undefined{
 const p=checkedUploadOpacityProof(raw);
 return p&&p.file===file&&p.widthPx===widthPx&&p.heightPx===heightPx&&p.byteLength===byteLength&&(sourceSha===undefined||p.sha256===sourceSha)?p:undefined;
}
