/** In-process, bounded cache for source-only V5.1 quick evidence. No raw
 * pixels, files, masks, customer project or quote stored. No cache authority
 * for pricing. Geometry + exact source bytes, not fabric/quantity/book. */
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import {inspectScreenV5StraightGroup,type V5StraightGroupDiagnostic} from './screenV5StraightGroup';
import {inspectScreenV5VectorGroup,type V5VectorDiagnostic} from './screenV5Vector';
export type V5CachedSourceProof=V5StraightGroupDiagnostic|V5VectorDiagnostic;
const FILE=/^[a-f0-9-]{36}\.(?:png|svg)$/,MAX_BYTES=20*1024*1024,REVISION='v5.1-source-proof-r1';
function fingerprint(dir:string,file:string):string|undefined {
 try{
  if(!FILE.test(file))return;
  const root=fs.realpathSync(dir),p=path.join(root,file),entry=fs.lstatSync(p);if(!entry.isFile()||entry.size<1||entry.size>MAX_BYTES||fs.realpathSync(p)!==p||entry.isSymbolicLink())return;
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
   const a=fs.fstatSync(fd);if(a.ino!==entry.ino||a.dev!==entry.dev||a.size!==entry.size)return;
   // Hash streaming chunks, never read whole source into cache.
   const sha=createHash('sha256'),buf=Buffer.alloc(Math.min(256*1024,a.size));let n=0;
   while(n<a.size){const got=fs.readSync(fd,buf,0,Math.min(buf.length,a.size-n),n);if(!got)return;n+=got;sha.update(buf.subarray(0,got));}
   const b=fs.fstatSync(fd),end=fs.lstatSync(p);if(a.size!==b.size||a.ctimeMs!==b.ctimeMs||a.mtimeMs!==b.mtimeMs||end.dev!==b.dev||end.ino!==b.ino||end.ctimeMs!==b.ctimeMs||end.size!==b.size)return;
   return sha.digest('hex');
  }finally{fs.closeSync(fd);}
 }catch{return;}
}
interface Key {value:string;hash:string;file:string}
function cacheKey(product:Product,project:Project,plan:DtfGroupPlan,dir:string):Key|undefined {
 if(plan.layerIds.length!==1||plan.layerIndices.length!==1||project.layers.filter(l=>l.visible).length!==1)return;
 const l=project.layers[plan.layerIndices[0]],piece=product.pieces.find(x=>x.id===plan.pieceId),size=product.sizes.find(x=>x.name===project.size);
 if(!l||l.type!=='image'||!l.visible||!l.file||!FILE.test(l.file)||l.id!==plan.layerIds[0]||l.pieceId!==plan.pieceId||!piece||!size||project.productId!==product.id||project.productVersion!==product.version||plan.size!==project.size)return;
 const hash=fingerprint(dir,l.file);if(!hash)return;
 // These fields are all relevant to renderer crop/layout; use a fixed array
 // rather than object property ordering. Product version is included so
 // later pattern changes never unexpectedly reuse older geometry.
 const geometry=[piece.id,piece.printable,piece.width,piece.height,piece.contour,size.name,size.scale,size.widthCm,size.lengthCm,size.sleeveCm,product.productMode,product.sizeMode,product.baseSize,product.printMarginMm,project.safeMarginMm,project.size,l.width,l.height,l.cx,l.cy,l.rotation,l.srcWidthPx,l.srcHeightPx,plan.x0,plan.x1,plan.y0,plan.y1];
 return {value:createHash('sha256').update(JSON.stringify([REVISION,hash,product.id,product.version,l.file.slice(-4),geometry])).digest('hex'),hash,file:l.file};
}
export class ScreenV5ProofCache {
 private readonly items=new Map<string,V5CachedSourceProof>();
 private hits=0;private misses=0;
 constructor(private readonly maxEntries=32){if(!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>64)throw Error('cache bound');}
 stats(){return {entries:this.items.size,hits:this.hits,misses:this.misses};}
 async inspect(product:Product,project:Project,plan:DtfGroupPlan,dir:string):Promise<{cacheHit:boolean;result:V5CachedSourceProof}|undefined>{
  // Immutable snapshots for async comparisons. A new customer or quantity
  // with identical geometry cannot change palette evidence.
  const prod=structuredClone(product),p=structuredClone(project),g=structuredClone(plan),key=cacheKey(prod,p,g,dir);if(!key)return;
  const old=this.items.get(key.value);
  if(old){if(fingerprint(dir,key.file)!==key.hash)return;this.items.delete(key.value);this.items.set(key.value,old);this.hits++;return {cacheHit:true,result:structuredClone(old)};}
  this.misses++;
  const result=key.file.endsWith('.svg')?await inspectScreenV5VectorGroup(prod,p,g,dir):await inspectScreenV5StraightGroup(prod,p,g,dir);
  if(result.reason==='accepted'&&result.sourceHash===key.hash&&fingerprint(dir,key.file)===key.hash){
   // Accepted bounded diagnostic structs are metadata only; no source or
   // render buffers can be returned by these two implementations.
   this.items.set(key.value,structuredClone(result));while(this.items.size>this.maxEntries)this.items.delete(this.items.keys().next().value!);
  }
  return {cacheHit:false,result:structuredClone(result)};
 }
}
