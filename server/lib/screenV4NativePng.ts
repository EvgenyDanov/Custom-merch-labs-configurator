/** Offline source-native straight-RGBA decoder. It deliberately supports
 * only the unambiguous lossless PNG subset needed by the alpha analysis,
 * not general display rendering, color management or animation. */
import {inflateSync} from 'node:zlib';

export interface NativePngOptions {
  cropVisibleAlpha?:boolean;
  /** Strict source-literal proof only: support exact nonanimated Adam7 samples. */
  allowAdam7?:boolean;
  maxPixels?:number;
  maxSide?:number;
  maxInputBytes?:number;
  /** Opt-in only for the existing opaque-geometry literal-source witness. */
  allowRgbColorKey?:boolean;
}
export interface NativePngColorMetadata {
  srgbIntent?:number;
  gamma?:number;
  chromaticities?:number[];
  iccProfileName?:string;
  significantBits?:number[];
  extraColorChunks:string[];
  warnings:string[];
  /** Neither absence of metadata nor familiar sRGB tags calibrates a press. */
  colorConverted:false;
}
export type NativePngFailure='invalid-input'|'resource-limit'|'signature'|'chunk-bounds'|'chunk-type'|'crc'|'chunk-order'|'header'|'unsupported-format'|'unsupported-alpha'|'unsupported-interlace'|'unsupported-animation'|'unknown-critical'|'metadata'|'zlib'|'scanline-length'|'filter';
export interface NativePngSuccess {
  ok:true;
  data:Uint8Array;
  width:number;height:number;
  sourceWidth:number;sourceHeight:number;
  crop:{x:number;y:number;width:number;height:number};
  emptyVisible:boolean;
  format:'rgba8'|'rgb8'|'gray8'|'gray-alpha8'|'indexed';
  alphaMode:'straight';
  colorMetadata:NativePngColorMetadata;
  profileUncalibrated:boolean;
}
export type NativePngResult=NativePngSuccess|{ok:false;reason:NativePngFailure;detail?:string};
const SIGNATURE=Uint8Array.of(137,80,78,71,13,10,26,10);
const HARD_MAX_PIXELS=16_777_216,HARD_MAX_SIDE=8192,HARD_MAX_INPUT=64*1024*1024,MAX_CHUNKS=16_384;
const DEFAULTS={maxPixels:HARD_MAX_PIXELS,maxSide:HARD_MAX_SIDE,maxInputBytes:HARD_MAX_INPUT,cropVisibleAlpha:false,allowAdam7:false,allowRgbColorKey:false};
const CRC=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc(d:Uint8Array,start:number,end:number):number{let c=0xffffffff;for(let i=start;i<end;i++)c=CRC[(c^d[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
const u32=(d:Uint8Array,p:number)=>d[p]*0x1000000+d[p+1]*0x10000+d[p+2]*256+d[p+3];
const letter=(v:number)=>v>=65&&v<=90||v>=97&&v<=122;
const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
const fail=(reason:NativePngFailure,detail?:string):NativePngResult=>({ok:false,reason,...(detail?{detail}:{})});
function optionsOf(o:NativePngOptions):Required<NativePngOptions>|undefined{
 if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!Object.hasOwn(DEFAULTS,k)))return;
 const v={...DEFAULTS,...o};if(typeof v.cropVisibleAlpha!=='boolean'||typeof v.allowAdam7!=='boolean'||typeof v.allowRgbColorKey!=='boolean')return;
 for(const [x,max] of [[v.maxPixels,HARD_MAX_PIXELS],[v.maxSide,HARD_MAX_SIDE],[v.maxInputBytes,HARD_MAX_INPUT]])if(!Number.isSafeInteger(x)||x<1||x>max)return;
 return v;
}
/** Parse the file bytes only. PNG stores *unassociated/straight* RGB,
 * including RGB under zero opacity. No premultiply, division, gamma,
 * tone mapping, orientation correction, palette approximation or resize
 * is performed here. Validate the renderer separately before using a
 * source-native analysis in any display or production workflow. */
export function decodeScreenV4NativePng(input:Uint8Array,options:NativePngOptions={}):NativePngResult{
 const opts=optionsOf(options);
 if(!(input instanceof Uint8Array)||!opts)return fail('invalid-input');
 if(input.length>opts.maxInputBytes)return fail('resource-limit','input bytes');
 if(input.length<SIGNATURE.length||!SIGNATURE.every((v,i)=>input[i]===v))return fail('signature');
 let pos=8,width=0,height=0,channels=0,depth=0,kind=0,interlace=0,header=false,sawData=false,closedData=false,sawEnd=false,sawPalette=false,count=0,compressedSize=0;
 let palette:Uint8Array|undefined,transparency:Uint8Array|undefined;
 const parts:Uint8Array[]=[],seenMetadata=new Set<string>();
 const colorMetadata:NativePngColorMetadata={extraColorChunks:[],warnings:[],colorConverted:false};
 const warning=(s:string)=>{if(!colorMetadata.warnings.includes(s))colorMetadata.warnings.push(s);};
 while(pos<input.length){
  if(++count>MAX_CHUNKS)return fail('resource-limit','chunk count');
  if(input.length-pos<12)return fail('chunk-bounds');
  const len=u32(input,pos);if(len>0x7fffffff||len>input.length-pos-12)return fail('chunk-bounds');
  const t=pos+4,begin=pos+8,end=begin+len;
  for(let j=0;j<4;j++)if(!letter(input[t+j]))return fail('chunk-type');
  if(input[t+2]&32)return fail('chunk-type','reserved type bit');
  const type=String.fromCharCode(input[t],input[t+1],input[t+2],input[t+3]);
  if(crc(input,t,end)!==u32(input,end))return fail('crc',type);
  if(!header&&type!=='IHDR')return fail('chunk-order','IHDR must be first');
  if(sawData&&type!=='IDAT')closedData=true;
  pos=end+4;
  if(type==='IHDR'){
   if(header||len!==13)return fail('header');
   width=u32(input,begin);height=u32(input,begin+4);depth=input[begin+8];kind=input[begin+9];
   if(!width||!height||width>0x7fffffff||height>0x7fffffff)return fail('header','dimensions');
   if(width>opts.maxSide||height>opts.maxSide||width*height>opts.maxPixels)return fail('resource-limit','dimensions');
   if(kind===3?![1,2,4,8].includes(depth):depth!==8||![0,2,4,6].includes(kind))return fail('unsupported-format','only RGB8/RGBA8, gray8/gray-alpha8 and indexed PNG');
   if(input[begin+10]!==0||input[begin+11]!==0)return fail('unsupported-format','compression/filter method');
   interlace=input[begin+12];
   if(interlace!==0&&!(interlace===1&&opts.allowAdam7))return fail('unsupported-interlace');
   channels=kind===6?4:kind===2?3:kind===4?2:1;header=true;continue;
  }
  if(type==='IDAT'){
   if(closedData)return fail('chunk-order','nonconsecutive IDAT');
   if(kind===3&&!palette)return fail('chunk-order','indexed PNG requires PLTE before IDAT');
   sawData=true;compressedSize+=len;if(compressedSize>opts.maxInputBytes)return fail('resource-limit','compressed bytes');
   parts.push(input.subarray(begin,end));continue;
  }
  if(type==='IEND'){
   if(!sawData||len!==0||pos!==input.length)return fail('chunk-order','IEND or trailing bytes');
   sawEnd=true;break;
  }
  if(type==='PLTE'){
   if(sawPalette||sawData||transparency||kind===0||kind===4||len===0||len>768||len%3!==0||kind===3&&len/3>2**depth)return fail('chunk-order','PLTE');
   sawPalette=true;if(kind===3)palette=input.subarray(begin,end);continue; // optional suggested palette for truecolor
  }
  if(type==='tRNS'){
   if(kind===3){
    if(sawData||!palette||transparency||len===0||len>palette.length/3)return fail('chunk-order','indexed tRNS');
   }else if(kind===2&&depth===8&&opts.allowRgbColorKey){
    // Truecolor PNG tRNS is precisely three big-endian samples. The
    // truecolor8 sample range is 0..255, and ordering/uniqueness matters.
    // Preserve all source RGB including the fully transparent key pixels.
    if(sawData||transparency||len!==6)return fail('chunk-order','RGB8 tRNS');
    if(input[begin]||input[begin+2]||input[begin+4])return fail('unsupported-alpha','RGB8 tRNS sample range');
   }else return fail('unsupported-alpha','color-key transparency');
   transparency=input.subarray(begin,end);continue;
  }
  if(type==='acTL'||type==='fcTL'||type==='fdAT')return fail('unsupported-animation');
  if(!(input[t]&32))return fail('unknown-critical',type);
  if(['sRGB','gAMA','cHRM','iCCP','sBIT','cICP','mDCv','cLLi','eXIf'].includes(type)){
   if(seenMetadata.has(type))return fail('metadata','duplicate '+type);seenMetadata.add(type);
   // Color-space chunks precede IDAT; Exif versions historically allowed
   // metadata after IDAT. Preserve its presence as a renderer warning.
   if(type!=='eXIf'&&(sawData||sawPalette))return fail('chunk-order',type);
   if(type==='sRGB'){
    if(len!==1||input[begin]>3)return fail('metadata','sRGB');
    colorMetadata.srgbIntent=input[begin];continue;
   }
   if(type==='gAMA'){
    if(len!==4||!u32(input,begin))return fail('metadata','gAMA');
    colorMetadata.gamma=u32(input,begin)/100000;
    if(Math.abs(colorMetadata.gamma-.45455)>.0001)warning('Nonstandard PNG gamma; raw samples were not transformed.');
    continue;
   }
   if(type==='cHRM'){
    if(len!==32)return fail('metadata','cHRM');const values=Array.from({length:8},(_,j)=>u32(input,begin+j*4));
    colorMetadata.chromaticities=values.map(v=>v/100000);
    const srgb=[31270,32900,64000,33000,30000,60000,15000,6000];
    if(values.some((v,j)=>Math.abs(v-srgb[j])>5))warning('Nonstandard PNG chromaticities; raw samples were not transformed.');
    continue;
   }
   if(type==='iCCP'){
    // Do not inflate ancillary ICC data (potential compressed bomb).
    // Only check the bounded Latin-1 profile name + compression marker.
    let z=begin;while(z<end&&z-begin<=79&&input[z]!==0)z++;
    if(z===begin||z>=end||z-begin>79||z+2>=end||input[z+1]!==0)return fail('metadata','iCCP');
    const name=input.subarray(begin,z);
    if(name.some(c=>c<32||c>126&&c<161)||name[0]===32||name[name.length-1]===32||name.some((c,j)=>c===32&&name[j+1]===32))return fail('metadata','iCCP name');
    colorMetadata.iccProfileName=String.fromCharCode(...name);
    warning('Embedded ICC profile was not loaded or applied. Renderer may differ.');continue;
   }
   if(type==='sBIT'){
    if(len!==(kind===3?3:channels))return fail('metadata','sBIT');const values=Array.from(input.subarray(begin,end));
    if(values.some(x=>x<1||x>8))return fail('metadata','sBIT');
    colorMetadata.significantBits=values;if(values.some(x=>x!==8))warning('Source significant bits differ from 8; raw bytes were preserved.');
    continue;
   }
   const expected:{[key:string]:number}={cICP:4,mDCv:24,cLLi:8};
   if(type in expected&&len!==expected[type])return fail('metadata',type);
   colorMetadata.extraColorChunks.push(type);warning(type==='eXIf'?'Exif metadata was not applied (including possible orientation).':type+' color metadata was not applied.');
  }
 }
 if(!header||!sawData||!sawEnd||!compressedSize)return fail('chunk-order','incomplete PNG');
 if(colorMetadata.iccProfileName!==undefined&&colorMetadata.srgbIntent!==undefined)warning('Both iCCP and sRGB are present; profile precedence was not applied.');
 const filterBpp=Math.max(1,Math.ceil(channels*depth/8));
 // Adam7 uses seven independent scanline streams; an empty pass has no
 // scanlines (even filter bytes), and filtering history resets each pass.
 const grids=interlace===0?[[0,0,1,1]]:[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
 const passes=grids.map(([ox,oy,dx,dy])=>{
  const w=Math.max(0,Math.ceil((width-ox)/dx)),h=Math.max(0,Math.ceil((height-oy)/dy));
  return {ox,oy,dx,dy,w,h,rowBytes:Math.ceil(w*channels*depth/8)};
 }).filter(p=>p.w>0&&p.h>0);
 const scanBytes=passes.reduce((sum,p)=>sum+(p.rowBytes+1)*p.h,0);
 // With bounded original dimensions every pass also has bounded size.
 // The packed per-pass row padding (not width*height sample size) matters
 // for the losslessly encoded 1/2/4-bit indexed subset.
 // Dimensions were bounded above, hence the maximum output length is an
 // exact, small enough integer. Never trust a zlib/header size hint.
 let scan:Buffer;
 try{
  const c=Buffer.concat(parts,compressedSize);
  const info=inflateSync(c,{maxOutputLength:scanBytes,info:true}) as unknown as {buffer:Buffer;engine:{bytesWritten:number}};
  scan=info.buffer;
  if(info.engine.bytesWritten!==compressedSize)return fail('zlib','unused compressed bytes');
 }catch{return fail('zlib','invalid or excessive decompressed data');}
 if(scan.length!==scanBytes)return fail('scanline-length');
 const result=new Uint8Array(width*height*4);
 let x0=width,y0=height,x1=-1,y1=-1;
 let passStart=0;
 for(const pass of passes){
  const {ox,oy,dx,dy,w,h,rowBytes}=pass;
  for(let py=0;py<h;py++){
  const start=passStart+py*(rowBytes+1)+1,f=scan[start-1];
  if(f>4)return fail('filter',String(f));
  // Reverse in place. The previous row is already reconstructed and its
  // filter byte is never treated as image data. PNG byte arithmetic wraps.
  for(let j=0;j<rowBytes;j++){
   const q=start+j,a=j>=filterBpp?scan[q-filterBpp]:0,b=py?scan[q-rowBytes-1]:0,c=py&&j>=filterBpp?scan[q-rowBytes-1-filterBpp]:0;
   const predict=f===0?0:f===1?a:f===2?b:f===3?Math.floor((a+b)/2):paeth(a,b,c);
   scan[q]=(scan[q]+predict)&255;
  }
  for(let px=0;px<w;px++){
   const x=ox+px*dx,y=oy+py*dy,src=start+px*channels,dst=4*(y*width+x);let a=255;
   if(kind===3){
    const shift=8-depth-(px*depth%8),idx=(scan[start+Math.floor(px*depth/8)]>>>shift)&((1<<depth)-1);
    if(!palette||idx>=palette.length/3)return fail('unsupported-format','palette index out of bounds');
    result[dst]=palette[idx*3];result[dst+1]=palette[idx*3+1];result[dst+2]=palette[idx*3+2];a=transparency?.[idx]??255;
   }else if(kind===0||kind===4){
    result[dst]=result[dst+1]=result[dst+2]=scan[src];if(kind===4)a=scan[src+1];
   }else{
    result[dst]=scan[src];result[dst+1]=scan[src+1];result[dst+2]=scan[src+2];if(kind===6)a=scan[src+3];
    else if(kind===2&&transparency&&scan[src]===transparency[1]&&scan[src+1]===transparency[3]&&scan[src+2]===transparency[5])a=0;
   }
   result[dst+3]=a;
   if(a){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
  }
  }
  passStart+=(rowBytes+1)*h;
 }
 const emptyVisible=x1<0;let crop={x:0,y:0,width,height},data=result;
 if(opts.cropVisibleAlpha&&!emptyVisible&&(x0>0||y0>0||x1+1<width||y1+1<height)){
  crop={x:x0,y:y0,width:x1-x0+1,height:y1-y0+1};
  data=new Uint8Array(crop.width*crop.height*4);
  for(let y=0;y<crop.height;y++){const p=((y+y0)*width+x0)*4;data.set(result.subarray(p,p+crop.width*4),y*crop.width*4);}
 }
 return {ok:true,data,width:crop.width,height:crop.height,sourceWidth:width,sourceHeight:height,crop,emptyVisible,format:kind===3?'indexed':kind===0?'gray8':kind===4?'gray-alpha8':kind===6?'rgba8':'rgb8',alphaMode:'straight',colorMetadata,profileUncalibrated:colorMetadata.warnings.length>0};
}
