import {createCanvas,loadImage} from '@napi-rs/canvas';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {ScreenJob} from './screenQuote';
import type {ScreenAnalysis} from '../../shared/screenAnalysis';
import {finalizeVerifiedV2SourcePalette} from '../../shared/screenAnalysisV2';
import {layerExtent,sizeScale} from '../../shared/prints';
import {decodeScreenV4NativePng} from './screenV4NativePng';
import {decodeBinaryLosslessWebp,inside} from './screenV5StraightGroup';
import {renderScreenProxy,screenGroupIsUnclippedForProof} from './export';
import {fitRasterGradient,hasCompressedRamp,SMALL_GRADIENT_PIXELS,MAX_GRADIENT_PIXELS,type GradientDiagnostics} from './screenRasterGradient';
import {preflightPrintRaster} from './printUpload';

type Proxy=Awaited<ReturnType<typeof renderScreenProxy>>;
const maxPixels=SMALL_GRADIENT_PIXELS;
const maxLargePngInputBytes=12*1024*1024;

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
  sample:(side:number,smooth:boolean)=>Promise<Proxy>,deadline=Infinity):Promise<ScreenAnalysis|undefined>{
  const {product,project,plan,options,uploadsDir}=job;
  if(performance.now()+500>=deadline||options.technology!=='plastisol'||prior.status!=='manual'||!prior.reviewCodes?.length||
    prior.reviewCodes.some(c=>!['complex','form-limit','book'].includes(c))||
    !prior.reviewCodes.some(c=>c==='form-limit'||c==='complex')||
    plan.layerIndices.length!==1||plan.layerIds.length!==1||project.layers.filter(l=>l.visible).length!==1)return;
  const layer=project.layers[plan.layerIndices[0]];
  if(!layer?.visible||layer.id!==plan.layerIds[0]||layer.type!=='image'||layer.pieceId!==plan.pieceId||
    !layer.file||!/^[a-f0-9-]{36}\.(png|webp|jpg)$/.test(layer.file)||!layer.srcWidthPx||!layer.srcHeightPx||
    layer.srcWidthPx*layer.srcHeightPx>(layer.file.endsWith('.png')?MAX_GRADIENT_PIXELS:maxPixels))return;
  const large=layer.srcWidthPx*layer.srcHeightPx>maxPixels;
  const pixelLimit=large?MAX_GRADIENT_PIXELS:maxPixels;
  const byteLimit=large?maxLargePngInputBytes:4*1024*1024;
  const piece=product.pieces.find(p=>p.id===layer.pieceId),box=layerExtent(layer);
  if(!piece||!inside(layer,piece.contour)||!screenGroupIsUnclippedForProof(product,project,plan)||
    plan.x0>box.x0+1e-7||plan.x1<box.x1-1e-7||plan.y0>box.y0+1e-7||plan.y1<box.y1-1e-7)return;
  const file=path.join(uploadsDir,layer.file);
  if(fs.statSync(file).size>byteLimit)return;
  const bytes=fs.readFileSync(file);
  if(createHash('sha256').update(bytes).digest('hex')!==hash)return;
  const raw=layer.file.endsWith('.png')?
    decodeScreenV4NativePng(bytes,{maxPixels:pixelLimit,maxInputBytes:byteLimit,maxSide:8192,allowAdam7:true,allowRgbColorKey:true}):
    layer.file.endsWith('.jpg')?await compressed(bytes,'jpg'):
    await decodeBinaryLosslessWebp(bytes,maxPixels)??await compressed(bytes,'webp');
  if(!raw||('ok' in raw&&(!raw.ok||raw.profileUncalibrated))||raw.width!==layer.srcWidthPx||raw.height!==layer.srcHeightPx)return;
  // Complex WebP containers may carry color profiles. Restrict them to
  // advisory detection unless the lossless decoder accepted the container.
  const advisory='compressed' in raw&&layer.file.endsWith('.webp')&&bytes.toString('ascii',12,16)!=='VP8 ';
  const diagnostics:GradientDiagnostics={};
  const scale=sizeScale(product,project.size);
  const confirmed=advisory?undefined:fitRasterGradient(raw.data,raw.width,raw.height,deadline-750,diagnostics,{pixelWidthMm:layer.width*scale/raw.width,pixelHeightMm:layer.height*scale/raw.height});
  const fit=confirmed??diagnostics.ambiguousFit;
  if(!fit){
    if(performance.now()<deadline&&'compressed' in raw&&prior.formCountsUnconfirmed&&hasCompressedRamp(raw.data,raw.width,raw.height)){
      return {...prior,mode:'tonal',reason:'Виден плавный переход, но после сжатия нельзя точно определить исходные краски. Для проверки загрузите оригинал в PNG или SVG. '+(prior.reason??'')};
    }
    return;
  }

  // Repaint the reconstructed native image through the real group painter,
  // with the exact layer transforms and sampling of each quote view.
  if(performance.now()+500>=deadline)return;
  const canvas=createCanvas(raw.width,raw.height),ctx=canvas.getContext('2d');
  const pixels=ctx.createImageData(raw.width,raw.height);
  pixels.data.set(fit.replay);ctx.putImageData(pixels,0,0);
  const encoded=canvas.toBuffer('image/png');
  if(encoded.length>byteLimit||performance.now()+500>=deadline)return;
  // The actual strict painter does not cache more than 4 MP. For larger
  // exact reconstructions use the same private temporary-file transport as
  // the existing screen-native source proof; do not raise its cache limit.
  let temp:string|undefined;
  try {
  const inMemory=raw.width*raw.height<=4_000_000;
  const imageCache=inMemory?new Map([[file,await loadImage(encoded)]]):undefined;
  if(!inMemory){temp=fs.mkdtempSync(path.join(os.tmpdir(),'cml-grad-replay-'));fs.writeFileSync(path.join(temp,layer.file),encoded,{mode:0o600});}
  for(const [side,smooth] of [[512,true],[1024,true],[512,false]] as const){
    if(performance.now()+100>=deadline)return;
    const actual=side===512&&smooth?primary:await sample(side,smooth);
    const replay=await renderScreenProxy(product,project,plan,temp??uploadsDir,undefined,side,{imageCache,imageSmoothingEnabled:smooth});
    if(actual.width!==replay.width||actual.height!==replay.height)return;
    if(performance.now()>=deadline)return;
    const a=actual.rgba,b=replay.rgba;
    const seen=new Set(fit.pigments.map(({rgb:[r,g,b]})=>(r<<16)|(g<<8)|b));
    for(let i=0;i<a.length;i+=4){
      const alpha=a[i+3];
      if(alpha!==b[i+3])return;
      if(alpha===255&&seen.size)seen.delete((a[i]<<16)|(a[i+1]<<8)|a[i+2]);
      for(let k=i;k<i+3;k++)if(Math.abs(Math.round(a[k]*alpha/255)-Math.round(b[k]*alpha/255))>(large?0:2))return;
    }
    if(seen.size)return;
  }
  }finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}
  // Only a complete native alternative and the actual replay above justify
  // invalidating an older numeric cap. If an opaque edge is ambiguous, keep
  // the existing color candidates, do not claim either plate count.
  if(fit.ambiguousResidual){
    const reviewCodes=[...new Set<NonNullable<ScreenAnalysis['reviewCodes']>[number]>(['complex',...(prior.reviewCodes??[]).filter(c=>c!=='form-limit')])];
    return {...prior,status:'manual',mode:'tonal',reviewCodes,formCountsUnconfirmed:true,resampleEligible:false,inference:undefined,reason:"Плавный переход воспроизводится, но отдельные цветные участки нельзя однозначно считать частью градиента или сглаживанием края. Найденные оттенки — ориентиры, количество форм пока не подтверждено."};
  }
  const result=finalizeVerifiedV2SourcePalette(fit.pigments,options,'native-literal');
  if(!result)return;
  const detail='multiple' in fit?'Для каждого перехода учтены две опорные краски.':'Плавный переход рассчитан по двум опорным краскам.';
  return {...result,mode:'tonal',reason:[result.reason,detail,'Растр и плотность проверит технолог.'].filter(Boolean).join(' ')};
}
