/** A deliberately tiny SVG raster-wrapper recognizer, not an SVG sanitizer.
 * No XML entities, CSS, transforms, nested SVG, crop, arbitrary namespaces,
 * other elements, data formats, relative/external hrefs or duplicate attrs.
 * The caller still decodes bounded native PNG and verifies the ACTUAL
 * original wrapper composition against the direct embedded raster proxy.
 */
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
export const MAX_EMBEDDED_PNG_WRAPPER=4*1024*1024;
const MAX_WRAPPER=MAX_EMBEDDED_PNG_WRAPPER,MAX_SIDE=2048,MAX_PIXELS=262144;
const ws=(c:string|undefined)=>c===' '||c==='\t'||c==='\r'||c==='\n';
const keysEqual=(a:Map<string,string>,b:string[])=>a.size===b.length&&b.every(k=>a.has(k));
export function embeddedScreenPng(bytes:Buffer,maxPixels:number):{bytes:Buffer;width:number;height:number}|undefined{
 if(!Number.isSafeInteger(maxPixels)||maxPixels<1||bytes.length<100||bytes.length>MAX_WRAPPER)return;
 const s=bytes.toString('latin1');let i=0;
 const space=()=>{while(ws(s[i]))i++;};
 const eat=(x:string)=>{if(!s.startsWith(x,i))return false;i+=x.length;return true;};
 const attrs=(allowed:ReadonlySet<string>,end:string)=>{
  const out=new Map<string,string>();
  while(i<s.length){
   const prev=i;space();if(eat(end))return out;if(i===prev)return;
   const start=i;while(i<s.length&&/[a-zA-Z0-9:-]/.test(s[i])&&i-start<=20)i++;
   const name=s.slice(start,i);if(!allowed.has(name)||out.has(name))return;
   space();if(!eat('='))return;space();const quote=s[i];if(quote!=='"'&&quote!=="'")return;i++;
   const z=s.indexOf(quote,i);if(z<0||name!=='href'&&name!=='xlink:href'&&z-i>128)return;
   out.set(name,s.slice(i,z));i=z+1;
  }
 };
 space();if(!eat('<svg'))return;
 const root=attrs(new Set(['xmlns','xmlns:xlink','width','height','viewBox']),'>');if(!root)return;
 const xlink=root.has('xmlns:xlink');
 if(!keysEqual(root,['xmlns','width','height','viewBox',...(xlink?['xmlns:xlink']:[])])||root.get('xmlns')!=='http://www.w3.org/2000/svg'||xlink&&root.get('xmlns:xlink')!=='http://www.w3.org/1999/xlink')return;
 const w=root.get('width')!,h=root.get('height')!;if(!/^[1-9][0-9]{0,3}$/.test(w)||!/^[1-9][0-9]{0,3}$/.test(h))return;
 const width=Number(w),height=Number(h);if(width>MAX_SIDE||height>MAX_SIDE||width*height>Math.min(MAX_PIXELS,maxPixels)||root.get('viewBox')!.split(/[\t\r\n ]+/).join(' ')!==`0 0 ${w} ${h}`)return;
 space();if(!eat('<image'))return;
 const image=attrs(new Set(['x','y','width','height','href','xlink:href']), '/>');if(!image)return;
 const href=xlink?'xlink:href':'href';
 if(!keysEqual(image,['x','y','width','height',href])||image.get('x')!=='0'||image.get('y')!=='0'||image.get('width')!==w||image.get('height')!==h)return;
 space();if(!eat('</svg>'))return;space();if(i!==s.length)return;
 const uri=image.get(href)!,prefix='data:image/png;base64,';
 if(!uri.startsWith(prefix))return;const encoded=uri.slice(prefix.length);
 if(!encoded.length||encoded.length%4!==0||!/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded))return;
 const png=Buffer.from(encoded,'base64');
 if(png.length<24||png.toString('base64')!==encoded||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||
   png.readUInt32BE(8)!==13||png.toString('ascii',12,16)!=='IHDR'||png.readUInt32BE(16)!==width||png.readUInt32BE(20)!==height)return;
 return {bytes:png,width,height};
}

/** In-memory identity wrapper for generated witness rasters. Never accepts
 * source markup; only fixed validated geometry and generated PNG bytes. */
export function screenPngWrapper(png:Buffer,width:number,height:number):Buffer{
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>MAX_SIDE||height>MAX_SIDE||width*height>MAX_PIXELS||png.length>MAX_WRAPPER)throw Error('resource');
 return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image x="0" y="0" width="${width}" height="${height}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`);
}

/** The native decoded wrapper must be identical to its embedded PNG before
 * the same-wrapper contribution replay can establish physical visibility.
 * The 262k-pixel grammar bound also bounds both canvas readbacks. */
export async function screenWrapperIntrinsicMatches(original:Image,png:Buffer,w:number,h:number):Promise<boolean>{
 try{
  const direct=await loadImage(png);
  if(direct.width!==w||direct.height!==h||original.width!==w||original.height!==h)return false;
  const pixels=(im:Image)=>{const cv=createCanvas(w,h),ctx=cv.getContext('2d');ctx.drawImage(im,0,0);return Buffer.from(ctx.getImageData(0,0,w,h).data);};
  return pixels(original).equals(pixels(direct));
 }catch{return false;}
}
