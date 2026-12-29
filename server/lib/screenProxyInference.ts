import {createHash} from 'node:crypto';
import {analyzeScreenRgbaV2,type V2RegionalStage,type V2InferenceMemo} from '../../shared/screenAnalysisV2';
import {MAX_SCREEN_ANALYSIS_PIXELS,type ScreenAnalysis,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import type {V2Regions} from '../../shared/screenV2Regions';
import type {V4AlphaFamilyDiagnostic} from '../../shared/screenV4AlphaFamily';

// A fresh worker is recycled after 16 requests. The cache is private to that
// worker and never writes an image, mask or client data to disk. Bounding by
// actual arrays (not just entry count) also protects 1024px fallback samples.
class ByteLru<T> {
  private entries=new Map<string,{value:T;bytes:number}>();
  private used=0;
  constructor(private budget:number,private count:number){}
  get(key:string,build:()=>T,estimate:(v:T)=>number):T {
    const hit=this.entries.get(key);
    if(hit){this.entries.delete(key);this.entries.set(key,hit);return hit.value;}
    const value=build(),bytes=estimate(value);
    if(bytes>this.budget)return value;
    while(this.entries.size&&(this.used+bytes>this.budget||this.entries.size>=this.count)){
      const first=this.entries.keys().next().value!;this.used-=this.entries.get(first)!.bytes;this.entries.delete(first);
    }
    this.entries.set(key,{value,bytes});this.used+=bytes;return value;
  }
}
const regionBytes=(r:V2Regions)=>r.labels.byteLength+r.candidates.length*192+512;
const proofBytes=(s:V2RegionalStage)=>regionBytes(s.regions)+(s.reconstruction.masks?Object.values(s.reconstruction.masks).reduce((n,v)=>n+(ArrayBuffer.isView(v)?v.byteLength:0),0):0)+s.reconstruction.palette.length*128+1024;

// The density proof is source-only; it must not cache fabric/technology
// decisions. Count the large typed buffers by their actual byte lengths.
// Diagnostic metadata is small and independently bounded by the verifier.
const densityBytes=(d:V4AlphaFamilyDiagnostic|undefined):number=>{
  const p=d?.proposal;
  if(!p)return 512;
  const {predicted,assignments,density,...metadata}=p;
  return predicted.byteLength+assignments.byteLength+density.byteLength+2*JSON.stringify(metadata).length+1024;
};

export class ScreenProxyInference {
  private readonly regions=new ByteLru<V2Regions>(5*1024*1024,12);
  private readonly proofs=new ByteLru<V2RegionalStage>(14*1024*1024,12);
  private readonly density=new ByteLru<V4AlphaFamilyDiagnostic|undefined>(5*1024*1024,12);
  private readonly results=new ByteLru<ScreenAnalysis>(2*1024*1024,32);
  analyze(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions):ScreenAnalysis {
    if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w*h>MAX_SCREEN_ANALYSIS_PIXELS||data.length!==w*h*4)return analyzeScreenRgbaV2(data,w,h,options);
    // Exact bytes, including alpha and dimensions; this intentionally does
    // not share near-identical but differently clipped or resampled images.
    const imageKey=createHash('sha256').update(`${w}:${h}:`).update(new Uint8Array(data.buffer,data.byteOffset,data.byteLength)).digest('hex');
    const bg=String(options.fabricHex).toLowerCase();
    // Only dark/medium plastisol uses the same virtual-white edge endpoint.
    // Other technologies use the actual substrate, so switching technology
    // or dark-fabric color cannot reuse a physically inappropriate proof.
    const backgroundKey=options.technology==='plastisol'&&/^#[0-9a-f]{6}$/.test(bg)&&[1,3,5].some(i=>parseInt(bg.slice(i,i+2),16)<235)?'virtual-white-edge-only':bg;
    const proofKey=`${imageKey}:${options.technology}:${backgroundKey}`;
    const optionsKey=createHash('sha256').update(JSON.stringify(options)).digest('hex');
    const memo:V2InferenceMemo={
      regions:build=>this.regions.get(imageKey,build,regionBytes),
      regional:build=>this.proofs.get(proofKey,build,proofBytes),
      density:build=>this.density.get(imageKey,build,densityBytes),
    };
    const result=this.results.get(`${imageKey}:${optionsKey}`,()=>analyzeScreenRgbaV2(data,w,h,options,memo),v=>JSON.stringify(v).length*2+512);
    // Callers may annotate a cached analysis for a particular group. Never
    // allow that annotation to leak to any later quote or effect selection.
    return structuredClone(result);
  }
}
