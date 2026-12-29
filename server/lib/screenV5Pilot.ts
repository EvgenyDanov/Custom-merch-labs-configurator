/** Offline route selection on the exact group renderer. No import from the
 * production quote/worker. The result is a shadow estimate only. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import {createHash} from 'node:crypto';
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import type {ScreenAnalysisOptions,ScreenAnalysis} from '../../shared/screenAnalysis';
import {diagnoseScreenRgbaV4LeanExperimental} from '../../shared/screenAnalysisV4Experimental';
import {decideScreenV5Pilot,type V5SourceEvidence} from '../../shared/screenV5PilotDecision';
import {inspectScreenV5VectorGroup} from './screenV5Vector';
import {inspectV5VectorDocument} from './screenV5VectorDocument';
import {inspectScreenV5NativeGroup} from './screenV5NativeGroup';
import {inspectScreenV4NativeGroup} from './screenV4NativeGroup';
import {renderScreenProxy,uploadPath} from './export';
import {loadImage,type Image} from '@napi-rs/canvas';
import type {TypographyFontId} from '../../shared/textTypography';

const validFile=/^[a-f0-9-]{36}\.(?:png|svg)$/;
function readVerifiedSource(dir:string,name:string,validateSvg=false):{hash:string;bytes:Buffer}|undefined {
 try{
  if(!validFile.test(name))return;
  const root=fs.realpathSync(dir),p=path.join(root,name),a=fs.lstatSync(p);
  if(!a.isFile()||a.isSymbolicLink()||a.size>20*1024*1024||a.size<1||fs.realpathSync(p)!==p)return;
  const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
   const s=fs.fstatSync(fd);
   if(s.dev!==a.dev||s.ino!==a.ino||s.size!==a.size)return;
   const b=fs.readFileSync(fd),e=fs.fstatSync(fd),f=fs.lstatSync(p);
   if(b.length!==s.size||e.mtimeMs!==s.mtimeMs||e.ctimeMs!==s.ctimeMs||f.dev!==e.dev||f.ino!==e.ino||f.size!==e.size||f.ctimeMs!==e.ctimeMs)return;
   if(validateSvg&&name.endsWith('.svg'))inspectV5VectorDocument(b);
   return {hash:createHash('sha256').update(b).digest('hex'),bytes:b};
  }finally{fs.closeSync(fd);}
 }catch{return;}
}
const sourceFingerprint=(dir:string,name:string,validateSvg=false)=>readVerifiedSource(dir,name,validateSvg)?.hash;
const rgb=(s:string)=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)] as const;
function positiveMass<T>(items:readonly T[],mass:(a:T)=>number){const sum=items.reduce((n,a)=>n+mass(a),0);return sum>0?items.map(a=>({item:a,coverage:mass(a)*100/sum})):[];}
export async function inspectScreenV5PilotGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,o:ScreenAnalysisOptions,registerCustomFont?:(id:TypographyFontId)=>void){
 const start=performance.now(),p=structuredClone(project),prod=structuredClone(product),g=structuredClone(plan);
 const l=g.layerIndices.length===1?p.layers[g.layerIndices[0]]:undefined,filename=l?.type==='image'&&l.visible&&l.file?l.file:undefined,
  initial=filename?sourceFingerprint(uploadsDir,filename,true):undefined;
 // Preflight every visible SVG before any renderer invocation. Unsupported
 // SVG is left to the existing production path, not evaluated here.
 const imageCache=new Map<string,Image>();
 let restrictedSvg=false;
 for(const x of p.layers.filter(x=>x.type==='image'&&x.visible&&x.file?.toLowerCase().endsWith('.svg'))){
  const read=readVerifiedSource(uploadsDir,x.file!,true),key=uploadPath(uploadsDir,x.file!);
  if(!read||!key){restrictedSvg=true;break;}
  try{const img=await loadImage(read.bytes);if(img.width*img.height>2_097_152)throw Error('SVG dimensions');imageCache.set(key,img);}catch{restrictedSvg=true;break;}
 }
 if(restrictedSvg){
  const analysis:ScreenAnalysis={status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['complex'],reason:'SVG содержит неподдерживаемые команды или непроверенный исходник.'};
  const baseline={analysis,baseline:analysis,decision:'baseline' as const,trials:[],reason:analysis.reason!};
  const decision=decideScreenV5Pilot(analysis,o,[]);
  return {diagnosticOnly:true as const,canPrice:false as const,elapsedMs:performance.now()-start,sourceUnchanged:false,dimensions:[0,0] as const,baseline,source:{vector:undefined,native:undefined,family:undefined},proofs:[],decision};
 }
 const proxy=await renderScreenProxy(prod,p,g,uploadsDir,registerCustomFont,512,{imageSmoothingEnabled:true,imageCache});
 const prior=diagnoseScreenRgbaV4LeanExperimental(proxy.rgba,proxy.width,proxy.height,o),proofs:V5SourceEvidence[]=[];
 const source:{vector?:Awaited<ReturnType<typeof inspectScreenV5VectorGroup>>;native?:Awaited<ReturnType<typeof inspectScreenV5NativeGroup>>;family?:Awaited<ReturnType<typeof inspectScreenV4NativeGroup>>}={};
 if(initial&&filename?.endsWith('.svg')){
  const a=source.vector=await inspectScreenV5VectorGroup(prod,p,g,uploadsDir,{maxSide:512});
  if(a.sourceHash===initial&&a.reason==='accepted'&&a.completeVisibilityWitness&&a.nativeReplay&&a.composedReplay){
   const palette=positiveMass(a.paints.filter(x=>x.state==='visible'),x=>x.composed.contributionMass).map(({item,coverage})=>({rgb:rgb(item.sourceHex),coverage}));
   proofs.push({route:'svg-authored',complete:true,visibilityComplete:true,replayComplete:true,palette});
  }
 }else if(initial&&filename?.endsWith('.png')){
  const a=source.native=await inspectScreenV5NativeGroup(prod,p,g,uploadsDir,{maxSide:512,maxDiagnosticColors:16});
  if(a.sourceHash===initial&&a.reason==='accepted')for(const h of a.hypotheses){
   const palette=positiveMass(h.inkWitnesses,x=>x.proxyContributionMass).map(({item,coverage})=>({rgb:item.rgb,coverage}));
   proofs.push({route:(a.tileEvidence?.densityPixels??0)>0?'png-alpha-density':'png-straight',complete:true,visibilityComplete:true,replayComplete:true,palette});
  }
  // Existing small-source composite proof remains useful as diagnostic fallback.
  if(!proofs.length&&a.nativeDimensions&&a.nativeDimensions[0]*a.nativeDimensions[1]<=1_048_576){
   const b=source.family=await inspectScreenV4NativeGroup(prod,p,g,uploadsDir,{maxSide:512,maxDiagnosticColors:16});
   if(b.sourceHash===initial&&b.reason==='accepted')for(const h of b.hypotheses){
    const palette=positiveMass(h.inkWitnesses,x=>x.proxyContributionMass).map(({item,coverage})=>({rgb:item.rgb,coverage}));
    proofs.push({route:h.method==='alpha-family'?'png-alpha-density':'png-source-over',complete:true,visibilityComplete:true,replayComplete:true,palette});
   }
  }
 }
 const unchanged=!filename||!initial||sourceFingerprint(uploadsDir,filename)===initial;
 // An async source replacement cannot be a new quote nor a successful baseline.
 const invalid:ScreenAnalysis={status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['invalid'],reason:'Исходный файл изменился во время проверки.'};
 const decision=decideScreenV5Pilot(unchanged?prior.analysis:invalid,o,unchanged?proofs:[]);
 return {diagnosticOnly:true as const,canPrice:false as const,elapsedMs:performance.now()-start,sourceUnchanged:unchanged,dimensions:[proxy.width,proxy.height] as const,baseline:prior,source,proofs:unchanged?proofs:[],decision};
}
