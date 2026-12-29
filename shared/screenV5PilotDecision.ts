/** Shadow-only decision policy. A source route proves a digital explanation
 * of the visible composition; it does not prove a measured ink formulation,
 * a production film, or authority to charge. Equipment capacity is applied
 * only after source palette selection. */
import {mapV4ReferencePalette,type V4Pigment} from './screenV4Result';
import type {ScreenAnalysis,ScreenAnalysisOptions} from './screenAnalysis';
import {screenSourceInks} from './screenAnalysis';

export type V5SourceRoute='svg-authored'|'png-straight'|'png-alpha-density'|'png-source-over';
export interface V5SourceEvidence {
 route:V5SourceRoute;
 /** Derive only inside the source + actual composition replay implementations. */
 complete:boolean;
 palette:readonly V4Pigment[];
 /** All source colors either positively visible or proven fully hidden. */
 visibilityComplete:boolean;
 /** Actual composed original reconstructed with bounded pixel residual. */
 replayComplete:boolean;
}
export interface V5PilotDecision {
 diagnosticOnly:true;
 canPrice:false;
 decision:'source-supported'|'source-conflict'|'baseline'|'photo-retained'|'unsupported-technology';
 /** Independent comparison; never consumed by production pricing/exports. */
 candidate:ScreenAnalysis;
 baseline:ScreenAnalysis;
 /** Whether a hypothetical trial quote would have a usable price. */
 wouldAutoQuote:boolean;
 sourcePalette:string[];
 physicalFormEstimate:number|null;
 reason:string;
}
const rgbHex=(p:V4Pigment)=>'#'+p.rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
const valid=(p:V4Pigment)=>Array.isArray(p?.rgb)&&p.rgb.length===3&&p.rgb.every(c=>Number.isInteger(c)&&c>=0&&c<=255)&&Number.isFinite(p.coverage)&&p.coverage>0&&p.coverage<=100;
function acceptedEvidence(e:V5SourceEvidence):boolean {
 return ['svg-authored','png-straight','png-alpha-density','png-source-over'].includes(e?.route)&&e.complete===true&&e.visibilityComplete===true&&e.replayComplete===true&&Array.isArray(e.palette)&&e.palette.length>=1&&e.palette.length<=32&&e.palette.every(valid)&&new Set(e.palette.map(rgbHex)).size===e.palette.length;
}
const signature=(p:readonly V4Pigment[])=>p.map(rgbHex).sort().join(',');
const hasPhoto=(a:ScreenAnalysis)=>!!(a.continuousToneUnconfirmed||a.reviewCodes?.includes('photo'));
export function decideScreenV5Pilot(baseline:ScreenAnalysis,o:ScreenAnalysisOptions,evidence:readonly V5SourceEvidence[]):V5PilotDecision{
 const fallback=(decision:V5PilotDecision['decision'],reason:string):V5PilotDecision=>({diagnosticOnly:true,canPrice:false,decision,candidate:baseline,baseline,wouldAutoQuote:baseline.status==='ok'&&!baseline.formCountsUnconfirmed&&!hasPhoto(baseline),physicalFormEstimate:baseline.formCountsUnconfirmed||hasPhoto(baseline)||baseline.status==='empty'?null:baseline.inks.length,sourcePalette:screenSourceInks(baseline.inks).map(c=>c.sourceHex),reason});
 if(hasPhoto(baseline))return fallback('photo-retained','Сохраняется независимая проверка полноцветного растра; цифровая палитра не отменяет её.');
 // Fine spot ink colors on water/discharge need different material-role proof.
 if(o.technology!=='plastisol')return fallback('unsupported-technology','Специализированный маршрут пока проверяется только на пластизоли.');
 const all=evidence.filter(acceptedEvidence);
 if(!all.length)return fallback('baseline','Нет полного подтверждения авторской палитры в фактической композиции.');
 const chosen=all[0];
 if(all.some(e=>signature(e.palette)!==signature(chosen.palette))){
  const candidate:ScreenAnalysis={...baseline,status:'manual',formCountsUnconfirmed:true,resampleEligible:false,reviewCodes:[...new Set([...(baseline.reviewCodes??[]).filter(c=>c!=='form-limit'),'complex' as const])],reason:'Несовместимые полностью проверенные цифровые палитры.'};
  return {...fallback('source-conflict',candidate.reason!),candidate,wouldAutoQuote:false,physicalFormEstimate:null};
 }
 // An overlap proof alone reconstructs digital composition, but it does not
 // determine physical overprint roles; do not make a new quote on this basis.
 if(!all.some(e=>e.route!=='png-source-over'))return fallback('baseline','Цифровое наложение ещё не доказывает физический набор красок.');
 const candidate=mapV4ReferencePalette(chosen.palette,o,true,100);
 if(candidate.formCountsUnconfirmed||candidate.reviewCodes?.includes('invalid'))return fallback('baseline','Некорректная кандидатная палитра.');
 return {diagnosticOnly:true,canPrice:false,decision:'source-supported',candidate,baseline,wouldAutoQuote:candidate.status==='ok',sourcePalette:chosen.palette.map(rgbHex).sort(),physicalFormEstimate:candidate.inks.length,reason:'Проверенный исходник и видимая композиция дают отдельный предварительный вариант расчёта.'};
}
