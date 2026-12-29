/** V5.1 staged developer diagnostic. Quick author/flat source evidence first,
 * expensive reconstruction only as an explicit deep inspection. No production
 * worker/import, order persistence, price authorization, or automatic artwork
 * modification. */
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import {mapV4ReferencePalette,type V4Pigment} from '../../shared/screenV4Result';
import type {TypographyFontId} from '../../shared/textTypography';
import {inspectScreenV5PilotGroup} from './screenV5Pilot';
import {inspectScreenV5TextGroup} from './screenV5TextGroup';
import {inspectScreenV5StraightGroup} from './screenV5StraightGroup';
import {inspectScreenV5VectorGroup} from './screenV5Vector';
import {inspectScreenV5Sampling} from './screenV5Sampling';
import {inspectScreenV5GlobalDensityGroup} from './screenV5GlobalDensityGroup';
import type {ScreenV5ProofCache} from './screenV5ProofCache';

type Route='text-authored'|'svg-authored'|'png-exact'|'png-density'|'png-source-over';
interface Evidence {route:Route;palette:V4Pigment[];meaning:'literal-authorship'|'digital-raster-hypothesis'}
const rgb=(s:string)=>[parseInt(s.slice(1,3),16),parseInt(s.slice(3,5),16),parseInt(s.slice(5,7),16)] as const;
const weighted=<T>(items:readonly T[],mass:(a:T)=>number,color:(a:T)=>V4Pigment['rgb'])=>{
 const sum=items.reduce((n,a)=>n+mass(a),0);
 return sum>0?items.filter(a=>mass(a)>0).map(a=>({rgb:color(a),coverage:mass(a)*100/sum})):[];
};
export async function inspectScreenV51Diagnostics(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,o:ScreenAnalysisOptions,options:{deep?:boolean;registerCustomFont?:(id:TypographyFontId)=>void;cache?:ScreenV5ProofCache}={}){
 const start=performance.now(),p=structuredClone(project),prod=structuredClone(product),g=structuredClone(plan);
 const layers=g.layerIndices.map(i=>p.layers[i]),one=layers.length===1?layers[0]:undefined;
 let cacheHit=false;const proofs:Evidence[]=[],routeResults:{
  text?:Awaited<ReturnType<typeof inspectScreenV5TextGroup>>;
  vector?:Awaited<ReturnType<typeof inspectScreenV5VectorGroup>>;
  compact?:Awaited<ReturnType<typeof inspectScreenV5StraightGroup>>;
  pilot?:Awaited<ReturnType<typeof inspectScreenV5PilotGroup>>;
  sampling?:Awaited<ReturnType<typeof inspectScreenV5Sampling>>;
  globalDensity?:Awaited<ReturnType<typeof inspectScreenV5GlobalDensityGroup>>;
 }={};
 if(layers.length&&layers.every(l=>l?.type==='text')){
  const a=routeResults.text=await inspectScreenV5TextGroup(prod,p,g,uploadsDir,{},options.registerCustomFont);
  if(a.reason==='accepted'&&a.completeVisibilityWitness&&a.composedReplay)proofs.push({route:'text-authored',meaning:'literal-authorship',palette:weighted(a.paints.filter(x=>x.state==='visible'),x=>x.composed.contributionMass,x=>rgb(x.sourceHex))});
 }else if(one?.type==='image'&&one.file?.endsWith('.svg')){
  const cached=await options.cache?.inspect(prod,p,g,uploadsDir);cacheHit=!!cached?.cacheHit;
  const a=routeResults.vector=cached&&'paints' in cached.result?cached.result:await inspectScreenV5VectorGroup(prod,p,g,uploadsDir);
  if(a.reason==='accepted'&&a.completeVisibilityWitness&&a.composedReplay)proofs.push({route:'svg-authored',meaning:'literal-authorship',palette:weighted(a.paints.filter(x=>x.state==='visible'),x=>x.composed.contributionMass,x=>rgb(x.sourceHex))});
 }else if(one?.type==='image'&&one.file?.endsWith('.png')){
  const cached=await options.cache?.inspect(prod,p,g,uploadsDir);cacheHit=!!cached?.cacheHit;
  const a=routeResults.compact=cached&&'renderPasses' in cached.result?cached.result:await inspectScreenV5StraightGroup(prod,p,g,uploadsDir);
  if(a.reason==='accepted')proofs.push({route:'png-exact',meaning:'digital-raster-hypothesis',palette:weighted(a.witnesses,x=>x.proxyMass,x=>x.rgb)});
 }
 // Deep is explicitly an offline budget choice; multiple conflicting models
 // are separate hypotheses, not a way to silently pick the cheapest count.
 if(options.deep){
  const a=routeResults.pilot=await inspectScreenV5PilotGroup(prod,p,g,uploadsDir,o,options.registerCustomFont);
  const quickHash=routeResults.compact?.sourceHash??routeResults.vector?.sourceHash,
   deepHash=a.source.native?.sourceHash??a.source.vector?.sourceHash;
  if(!a.sourceUnchanged||quickHash&&deepHash&&quickHash!==deepHash)proofs.length=0;
  for(const proof of a.proofs)if(a.sourceUnchanged&&(!quickHash||!deepHash||quickHash===deepHash)&&!proofs.some(x=>x.route==='svg-authored'&&proof.route==='svg-authored'))proofs.push({
   route:proof.route==='svg-authored'?'svg-authored':proof.route==='png-straight'?'png-exact':proof.route==='png-alpha-density'?'png-density':'png-source-over',
   meaning:proof.route==='svg-authored'?'literal-authorship':'digital-raster-hypothesis',palette:[...proof.palette]
  });
  if(one?.type==='image'&&one.file?.endsWith('.png')&&!proofs.length){
   const b=routeResults.globalDensity=await inspectScreenV5GlobalDensityGroup(prod,p,g,uploadsDir);
   if(b.reason==='accepted'&&a.sourceUnchanged&&(!deepHash||b.sourceHash===deepHash))proofs.push({route:'png-density',meaning:'digital-raster-hypothesis',palette:weighted(b.witnesses,x=>x.proxyMass,x=>x.rgb)});
   if(!proofs.length)routeResults.sampling=await inspectScreenV5Sampling(prod,p,g,uploadsDir,o);
  }
 }
 const prior=routeResults.pilot?.baseline.analysis,photoVeto=!!(prior?.continuousToneUnconfirmed||prior?.reviewCodes?.includes('photo'));
 const signatures=proofs.map(e=>e.palette.map(p=>p.rgb.join(',')).sort().join(';')),conflict=new Set(signatures).size>1;
 const proposals=proofs.map(e=>({route:e.route,meaning:e.meaning,sourceColors:e.palette.map(p=>({rgb:p.rgb,coverage:p.coverage})),reference:mapV4ReferencePalette(e.palette,o,false,100)}));
 // Only literal authored text/vector can be treated as an authored source
 // count here. PNG remains a digital model; a count is not a calibrated
 // physical screen plan, even when the image can be replayed pixel-exactly.
 const first=proofs.find(e=>e.meaning==='literal-authorship'),reference=first&&o.technology==='plastisol'&&!photoVeto&&!conflict?mapV4ReferencePalette(first.palette,o,true,100):undefined;
 return {diagnosticOnly:true as const,canPrice:false as const,physicalInkCountCertified:false as const,cacheHit,elapsedMs:performance.now()-start,photoVeto,conflict,proposals,authoredPreliminaryForms:reference&&!reference.formCountsUnconfirmed?reference.inks.length:null,authoredReference:reference,routeResults};
}
