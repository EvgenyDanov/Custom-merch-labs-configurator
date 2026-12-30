import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {ScreenJob} from './screenQuote';
import type {ScreenAnalysis} from '../../shared/screenAnalysis';
import {finalizeVerifiedV2SourcePalette} from '../../shared/screenAnalysisV2';
import {layerExtent} from '../../shared/prints';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {decodeBinaryLosslessWebp,inside} from './screenV5StraightGroup';
import {renderScreenProxy,screenGroupIsUnclippedForProof} from './export';
import {fitRasterGradient,hasCompressedRamp} from './screenRasterGradient';
import {preflightPrintRaster} from './printUpload';

type Proxy=Awaited<ReturnType<typeof renderScreenProxy>>;
const maxPixels=524288;

// JPEG / VP8: use only the decoded, visible raster. Never infer the
// pre-compression RGB or use a lossy tolerance to approve a price.
async function compressed(bytes:Buffer,kind:'jpg'|'webp'){
  const size=preflightPrintRaster(bytes,kind);
  if(!size||size.width*size.height>maxPixels)return;
  const {width,height}=size;
  const image=await loadImage(bytes);
  if(image.width!==width||image.height!==height)return;
  const ctx=createCanvas(width,height).getContext('2d');
  ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,width,height).data;
  for(let i=3;i<rgba.length;i+=4)if(rgba[i]!==255)return;
  return {width,height,data:new Uint8Array(rgba.buffer,rgba.byteOffset,rgba.byteLength),compressed:true};
}

export async function proveRasterGradient(job:ScreenJob,prior:ScreenAnalysis,hash:string,primary:Proxy,
  sample:(side:number,smooth:boolean)=>Promise<Proxy>):Promise<ScreenAnalysis|undefined>{
  const {product,project,plan,options,uploadsDir}=job;
  if(options.technology!=='plastisol'||prior.status!=='manual'||!prior.reviewCodes?.length||
    prior.reviewCodes.some(c=>!['complex','form-limit','book'].includes(c))||
    !prior.reviewCodes.some(c=>c==='form-limit'||c==='complex')||
    plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1)return;
  const layer=project.layers[plan.layerIndices[0]];
  if(!layer?.visible||layer.id!==plan.layerIds[0]||layer.type!=='image'||layer.pieceId!==plan.pieceId||
    !layer.file||!/^[a-f0-9-]{36}\.(png|webp|jpg)$/.test(layer.file)||!layer.srcWidthPx||!layer.srcHeightPx||
    layer.srcWidthPx*layer.srcHeightPx>maxPixels)return;
  const piece=product.pieces.find(p=>p.id===layer.pieceId),box=layerExtent(layer);
  if(!piece||!inside(layer,piece.contour)||!screenGroupIsUnclippedForProof(product,project,plan)||
    plan.x0>box.x0+1e-7||plan.x1<box.x1-1e-7||plan.y0>box.y0+1e-7||plan.y1<box.y1-1e-7)return;
  const file=path.join(uploadsDir,layer.file);
  if(fs.statSync(file).size>4*1024*1024)return;
  const bytes=fs.readFileSync(file);
  if(createHash('sha256').update(bytes).digest('hex')!==hash)return;
  const raw=layer.file.endsWith('.png')?
    decodeScreenV4NativePng(bytes,{maxPixels,maxInputBytes:4*1024*1024,maxSide:8192,allowAdam7:true,allowRgbColorKey:true}):
    layer.file.endsWith('.jpg')?await compressed(bytes,'jpg'):
    await decodeBinaryLosslessWebp(bytes,maxPixels)??await compressed(bytes,'webp');
  if(!raw||('ok' in raw&&(!raw.ok||raw.profileUncalibrated))||raw.width!==layer.srcWidthPx||raw.height!==layer.srcHeightPx)return;
  // Complex WebP containers may carry color profiles. Restrict them to
  // advisory detection unless the lossless decoder accepted the container.
  const advisory='compressed' in raw&&layer.file.endsWith('.webp')&&bytes.toString('ascii',12,16)!=='VP8 ';
  const fit=advisory?undefined:fitRasterGradient(raw.data,raw.width,raw.height);
  if(!fit){
    if('compressed' in raw&&prior.formCountsUnconfirmed&&hasCompressedRamp(raw.data,raw.width,raw.height)){
      return {...prior,mode:'tonal',reason:'Виден плавный переход, но после сжатия нельзя точно определить исходные краски. Для проверки загрузите оригинал в PNG или SVG. '+(prior.reason??'')};
    }
    return;
  }

  // Repaint the reconstructed native image through the real group painter,
  // with the exact layer transforms and sampling of each quote view.
  const canvas=createCanvas(raw.width,raw.height),ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(raw.width,raw.height);
  pixels.data.set(fit.replay);ctx.putImageData(pixels,0,0);
  const imageCache=new Map([[file,await loadImage(canvas.toBuffer('image/png'))]]);
  for(const [side,smooth] of [[512,true],[1024,true],[512,false]] as const){
    const actual=side===512&&smooth?primary:await sample(side,smooth);
    const replay=await renderScreenProxy(product,project,plan,uploadsDir,undefined,side,{imageCache,imageSmoothingEnabled:smooth});
    if(actual.width!==replay.width||actual.height!==replay.height)return;
    const a=actual.rgba,b=replay.rgba;
    const seen=new Set(fit.pigments.map(({rgb:[r,g,b]})=>(r<<16)|(g<<8)|b));
    for(let i=0;i<a.length;i+=4){
      const alpha=a[i+3];
      if(alpha!==b[i+3])return;
      if(alpha===255&&seen.size)seen.delete((a[i]<<16)|(a[i+1]<<8)|a[i+2]);
      for(let k=i;k<i+3;k++)if(Math.abs(Math.round(a[k]*alpha/255)-Math.round(b[k]*alpha/255))>2)return;
    }
    if(seen.size)return;
  }
  const result=finalizeVerifiedV2SourcePalette(fit.pigments,options,'native-literal');
  if(!result)return;
  const detail='multiple' in fit?'Для каждого перехода учтены две опорные краски.':'Плавный переход рассчитан по двум опорным краскам.';
  return {...result,mode:'tonal',reason:[result.reason,detail,'Растр и плотность проверит технолог.'].filter(Boolean).join(' ')};
}
