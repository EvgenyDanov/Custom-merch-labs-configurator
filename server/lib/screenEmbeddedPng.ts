/** A deliberately tiny SVG raster-wrapper recognizer, not an SVG sanitizer.
 * No XML entities, CSS, transforms, arbitrary nested SVG, arbitrary crop, namespaces,
 * other elements, data formats, relative/external hrefs or duplicate attrs.
 * The caller still decodes bounded native PNG and verifies the ACTUAL
 * original wrapper composition against the direct embedded raster proxy.
 */
import {createCanvas,loadImage,type Image} from '@napi-rs/canvas';
export const MAX_EMBEDDED_PNG_WRAPPER=4*1024*1024;
const MAX_WRAPPER=MAX_EMBEDDED_PNG_WRAPPER,MAX_SIDE=2048,MAX_PIXELS=262144;
const ws=(c:string|undefined)=>c===' '||c==='\t'||c==='\r'||c==='\n';
const keysEqual=(a:Map<string,string>,b:string[])=>a.size===b.length&&b.every(k=>a.has(k));
function singleScreenPng(bytes:Buffer,maxPixels:number):{bytes:Buffer;width:number;height:number}|undefined{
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

export interface ScreenWrapperCrop {left:number;top:number;width:number;height:number}
export interface ScreenPngWrapperDescriptor {bytes:Buffer;width:number;height:number;crop?:ScreenWrapperCrop}
interface NormalizedCropEnvelope {inner:Buffer;sourceWidth:number;sourceHeight:number;crop:ScreenWrapperCrop}
/** Exactly the fixed trimPrint SVG envelope; not an XML parser, not a
 * statement of upload provenance or proof that anything was transparent.
 * No recursive recognition; the caller must independently verify the inner
 * content/dimensions, true alpha bounds and original renderer replay. */
function exactNormalizedEnvelope(bytes:Buffer,maxBytes:number,maxPixels:number):NormalizedCropEnvelope|undefined{
 if(bytes.length<150||bytes.length>maxBytes)return;
 const head=bytes.subarray(0,512).toString('latin1');
 const m=/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="([1-9][0-9]{0,3})" height="([1-9][0-9]{0,3})" viewBox="(0|[1-9][0-9]{0,3}) (0|[1-9][0-9]{0,3}) ([1-9][0-9]{0,3}) ([1-9][0-9]{0,3})"><svg width="([1-9][0-9]{0,3})" height="([1-9][0-9]{0,3})">/.exec(head);
 if(!m||bytes.subarray(-12).toString('latin1')!=='</svg></svg>')return;
 const [width,height,left,top,vw,vh,sourceWidth,sourceHeight]=m.slice(1).map(Number);
 if(vw!==width||vh!==height||sourceWidth>MAX_SIDE||sourceHeight>MAX_SIDE||sourceWidth*sourceHeight>maxPixels||
  left+width>sourceWidth||top+height>sourceHeight||width===sourceWidth&&height===sourceHeight)return;
 const inner=bytes.subarray(m[0].length,bytes.length-12);
 if(inner.length<100)return;
 return {inner,sourceWidth,sourceHeight,crop:{left,top,width,height}};
}
/** The embedded PNG path retains its existing stricter resource limits. */
export function normalizedScreenCropEnvelope(bytes:Buffer):NormalizedCropEnvelope|undefined {return exactNormalizedEnvelope(bytes,MAX_WRAPPER,MAX_PIXELS);}
/** Syntax gate only for the existing bounded vector rectangle theorem.
 * Unlike the raster witness it never decodes or allocates source-size pixels. */
export function normalizedScreenVectorCropEnvelope(bytes:Buffer):NormalizedCropEnvelope|undefined {return exactNormalizedEnvelope(bytes,32768,2_097_152);}
/** Static vector replay has the same 32KiB source grammar bound but
 * additionally keeps original (not just cropped) rasterization <=262k pixels. */
export function normalizedScreenStaticVectorCropEnvelope(bytes:Buffer):NormalizedCropEnvelope|undefined {return exactNormalizedEnvelope(bytes,32768,MAX_PIXELS);}
export function embeddedScreenPng(bytes:Buffer,maxPixels:number):ScreenPngWrapperDescriptor|undefined{
 const direct=singleScreenPng(bytes,maxPixels);if(direct)return direct;
 const env=normalizedScreenCropEnvelope(bytes);if(!env)return;
 const inner=singleScreenPng(env.inner,maxPixels);
 if(!inner||inner.width!==env.sourceWidth||inner.height!==env.sourceHeight)return;
 return {...inner,crop:env.crop};
}
/** The normalized viewport must be precisely the full visible-alpha bbox
 * of the *validated original embedded PNG*, not merely some rectangle
 * which happens to render. An omitted independent source ink is unsafe. */
export function screenWrapperAlphaBounds(wrapper:ScreenPngWrapperDescriptor,data:Uint8Array|Uint8ClampedArray,w:number,h:number):boolean{
 if(w!==wrapper.width||h!==wrapper.height||data.length!==w*h*4)return false;
 const crop=wrapper.crop;if(!crop)return true;
 let x0=w,y0=h,x1=-1,y1=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]){
  x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);
 }
 return x0===crop.left&&y0===crop.top&&x1-x0+1===crop.width&&y1-y0+1===crop.height;
}
/** In-memory identity wrapper for generated witness rasters. Never accepts
 * source markup; only fixed validated geometry and generated PNG bytes. */
export function screenPngWrapper(png:Buffer,width:number,height:number,crop?:ScreenWrapperCrop):Buffer{
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>MAX_SIDE||height>MAX_SIDE||width*height>MAX_PIXELS||png.length>MAX_WRAPPER)throw Error('resource');
 const inner=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image x="0" y="0" width="${width}" height="${height}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
 if(!crop)return Buffer.from(inner);
 const {left,top,width:cw,height:ch}=crop;
 if(![left,top,cw,ch].every(Number.isInteger)||left<0||top<0||cw<1||ch<1||left+cw>width||top+ch>height)throw Error('resource');
 return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}" viewBox="${left} ${top} ${cw} ${ch}"><svg width="${width}" height="${height}">${inner}</svg></svg>`);
}

/** The native decoded wrapper must be identical to its embedded PNG before
 * the same-wrapper contribution replay can establish physical visibility.
 * The 262k-pixel grammar bound also bounds both canvas readbacks. */
export async function screenWrapperIntrinsicMatches(original:Image,png:Buffer,w:number,h:number,crop?:ScreenWrapperCrop):Promise<boolean>{
 try{
  const direct=await loadImage(png);
  const cw=crop?.width??w,ch=crop?.height??h;
  if(direct.width!==w||direct.height!==h||original.width!==cw||original.height!==ch)return false;
  const pixels=(im:Image,source=false)=>{const cv=createCanvas(cw,ch),ctx=cv.getContext('2d');if(source&&crop)ctx.drawImage(im,crop.left,crop.top,cw,ch,0,0,cw,ch);else ctx.drawImage(im,0,0);const rgba=ctx.getImageData(0,0,cw,ch).data;return Buffer.from(rgba.buffer,rgba.byteOffset,rgba.byteLength);};
  return pixels(original).equals(pixels(direct,true));
 }catch{return false;}
}
