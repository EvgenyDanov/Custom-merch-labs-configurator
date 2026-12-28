import {diagnoseScreenRgbaV2,type V2Diagnostic} from './screenAnalysisV2';
import type {ScreenAnalysisOptions,ScreenAnalysis,ScreenInk} from './screenAnalysis';
import {screenSourceInks} from './screenAnalysis';
import {buildV3Hierarchy,discoverV3LocalModes,type V3LocalModesReport} from './screenV3Hierarchy';
import {proposeV3Density} from './screenV3Density';
import {diagnoseV3Simplex,type V3SimplexDiagnostic} from './screenV3Simplex';
import {validateV3Hypothesis,type V3SelectionResult,type V3Hypothesis} from './screenV3ModelSelection';
import type {V2Rgb} from './screenV2Regions';

/** Research-only orchestration. V2 remains the actual quote engine. These
 * alternative hypotheses illustrate the paper-inspired local geometry and
 * multiscale fidelity check, not calibrated print separations. */
export interface V3Trial {
  method:'hierarchy'|'density';
  removed:V2Rgb[];
  proposed:V2Rgb[];
  evidence:unknown;
  validation:V3SelectionResult;
}
export interface V3Diagnostic {
  baseline:V2Diagnostic;
  decision:'unchanged'|'validated-alternative'|'ambiguous'|'not-applicable';
  trials:V3Trial[];
  localModes?:V3LocalModesReport;
  simplex?:V3SimplexDiagnostic;
  selected?:V3Trial;
  proposedSourceHexes?:string[];
  reason:string;
}
const hex=(c:V2Rgb)=>'#'+c.map(v=>Math.max(0,Math.min(255,Math.round(v))).toString(16).padStart(2,'0')).join('');
const signature=(colors:V2Rgb[])=>colors.map(hex).sort().join(',');
const subset=(a:V2Rgb[],b:V2Rgb[])=>{const s=new Set(b.map(hex));return a.every(v=>s.has(hex(v)));};

export function diagnoseScreenRgbaV3(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions):V3Diagnostic {
  const baseline=diagnoseScreenRgbaV2(data,w,h,options),original=baseline.regions,model=baseline.reconstruction,suit=baseline.suitability;
  if(!original||!model||!suit||original.overflow||baseline.analysis.status==='empty'||
    baseline.analysis.reviewCodes?.includes('photo')||baseline.analysis.continuousToneUnconfirmed||suit.lowChromaConflict||suit.localPhotoConflict){
    return {baseline,decision:'not-applicable',trials:[],reason:'Неподтверждённые непрерывные области или недоступная региональная модель. Гипотеза не заменяет проверку пригодности.'};
  }
  const proposals:{method:V3Trial['method'];hypothesis:V3Hypothesis;evidence:unknown}[]=[];
  const localModes=discoverV3LocalModes(data,w,h,original);
  const simplex=diagnoseV3Simplex(data,w,h,original);
  const hierarchy=buildV3Hierarchy(data,w,h,original);
  for(const h of hierarchy.hypotheses.slice(0,3))proposals.push({method:'hierarchy',hypothesis:h,evidence:h.evidence});
  const density=proposeV3Density(data,w,h,original);
  if(density)proposals.push({method:'density',hypothesis:density,evidence:density.evidence});
  const seen=new Set<string>(),trials:V3Trial[]=[];
  for(const p of proposals.slice(0,4)){
    const proposed=p.hypothesis.regions.candidates.filter(c=>c.protected).map(c=>c.rgb),key=signature(proposed);
    if(seen.has(key)||!proposed.length)continue;seen.add(key);
    const validation=validateV3Hypothesis(data,w,h,original,p.hypothesis,options.fabricHex,model);
    // The existing independent-source guard is a second opinion; don't
    // publish a reduced experimental candidate if it omits an exact source
    // protected by V1 or otherwise contradicts a prior physical constraint.
    const independentlyRetained=baseline.legacy.evidence?.independentSpots??[];
    if(p.hypothesis.removed.some(rgb=>independentlyRetained.includes(hex(rgb)))&&validation.status==='accepted'){
      validation.status='ambiguous';validation.reason='Локальная гипотеза противоречит независимой исходной опоре старого анализа.';
    }
    trials.push({method:p.method,removed:p.hypothesis.removed,proposed,evidence:p.evidence,validation});
  }
  const accepted=trials.filter(t=>t.validation.status==='accepted'&&t.validation.reconstruction?.accepted);
  if(!accepted.length)return {baseline,decision:trials.some(t=>t.validation.status==='ambiguous')||simplex.ambiguousDependent.length||localModes.modes.length?'ambiguous':'unchanged',trials,localModes,simplex,reason:trials.length?'Нет независимо подтверждённой альтернативы. Исходная оценка сохраняется.':'Нет положительно обоснованных объединений.'};
  // Incomparable palettes can both reconstruct RGB plausibly; neither is
  // the unique authored palette. Nested alternatives may choose the one
  // that includes the superset of individually proved dependent anchors.
  const selected=accepted.find(a=>accepted.every(b=>subset(a.proposed,b.proposed)));
  if(!selected)return {baseline,decision:'ambiguous',trials,localModes,simplex,reason:'Несколько несовместимых палитр одинаково правдоподобны. Требуется технолог.'};
  return {baseline,decision:'validated-alternative',trials,localModes,simplex,selected,proposedSourceHexes:selected.validation.reconstruction!.palette.map(c=>hex(c.rgb)),reason:'Локальная цифровая альтернатива прошла независимую проверку. Финальное число физических форм этой моделью не утверждается.'};
}

/** Shadow-mode offline evaluator only: expose the alternative source swatches
 * WITHOUT a quoted cost, a confirmed physical count or pretending a Pantone
 * match was performed. It is intentionally not imported by the HTTP worker. */
export function experimentalV3References(d:V3Diagnostic,options:ScreenAnalysisOptions):ScreenAnalysis{
  if(!d.selected||d.decision!=='validated-alternative')return d.baseline.analysis;
  const palette=d.selected.validation.reconstruction?.palette??[];
  if(!palette.length)return d.baseline.analysis;
  const total=d.baseline.regions?.visibleWeight??1;
  const base=options.fabricHex.toLowerCase()!=='#ffffff'&&options.technology==='plastisol';
  const neutralWhite=base?palette.filter(c=>Math.min(...c.rgb)>=248&&Math.max(...c.rgb)-Math.min(...c.rgb)<=4).sort((a,b)=>Math.max(...b.rgb)-Math.max(...a.rgb)||b.weight-a.weight)[0]:undefined;
  const coverage=(weight:number)=>Math.round(weight/Math.max(Number.MIN_VALUE,total)*10000)/100;
  const inks:ScreenInk[]=base?[{role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:'Белая подложка',deltaE:null,matchPercent:null,coverage:100,...(neutralWhite?{whiteArtwork:{sourceHex:hex(neutralWhite.rgb),coverage:coverage(neutralWhite.weight)}}:{})}]:[];
  for(const p of palette)if(p!==neutralWhite)inks.push({role:'ink',sourceHex:hex(p.rgb),hex:hex(p.rgb),name:'Экспериментальный ориентир',deltaE:null,matchPercent:null,coverage:coverage(p.weight)});
  return {...d.baseline.analysis,status:'manual',inks,formCountsUnconfirmed:true,resampleEligible:false,inference:undefined,reviewCodes:['complex'],reason:d.reason};
}
export function v3SourceReferences(d:V3Diagnostic,options:ScreenAnalysisOptions):string[]{return screenSourceInks(experimentalV3References(d,options).inks).map(c=>c.sourceHex);}
