/** Experimental, reconstruction-verified inference. The current estimator
 * remains separately callable and supplies a conservative compatibility route;
 * no image, export pixels, Pantone asset or stored order is changed. */
import {analyzeScreenRgba, MAX_SCREEN_ANALYSIS_PIXELS, MAX_SCREEN_INK_BOOK, screenDeltaE2000, screenMatchPercent,
  screenRgbToLab, screenSourceInks, type ScreenAnalysis, type ScreenAnalysisOptions, type ScreenInk} from './screenAnalysis';
import {screenRgbToLabD50, validLabD50,screenLinearRgbChord} from './screenColorLab';
import {screenTechnologyAllowed} from './printApplications';
import {SCREEN_PHOTOGRAPHIC_REASON} from './screenPhotoSuitability';
import {screenProtectedSpotsFit,hasUnsupportedLegacyTonalExtras} from './screenEvidence';
import {extractV2Regions,type V2Rgb,type V2Regions} from './screenV2Regions';
import {verifyV2Palette,type V2Reconstruction} from './screenV2Reconstruction';
import {screenV2Suitability,type V2Suitability,type V2SuitabilityPrepared} from './screenV2Suitability';
import {reduceV2Palette} from './screenV2Reduction';
import {proposeV4AlphaFamily,type V4AlphaFamilyProposal,type V4AlphaFamilyDiagnostic} from './screenV4AlphaFamily';
import {assessScreenTonalQuality} from './screenTonalQuality';

const HEX=/^#[0-9a-f]{6}$/i;
const rgb=(s:string):V2Rgb=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as V2Rgb;
const hex=(c:V2Rgb)=>'#'+c.map(x=>Math.max(0,Math.min(255,Math.round(x))).toString(16).padStart(2,'0')).join('');
const white=(c:V2Rgb)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
const portion=(w:number,t:number)=>Math.round(10000*Math.max(0,w)/Math.max(Number.MIN_VALUE,t))/100;
type ReviewCode=NonNullable<ScreenAnalysis['reviewCodes']>[number];
export type V2Decision='region-certified'|'photo-review'|'legacy-compatible'|'uncertain-review'|'legacy-invalid';
export type V2RegionalStage={regions:V2Regions;reconstruction:V2Reconstruction;suitability:V2Suitability;removed:V2Rgb[];ambiguousDependent:V2Rgb[]};
/** Optional internal, exact-content memo; no inference is reused by image name,
 * physical size alone, or perceptual similarity. The server owns its bounded
 * lifetime and hashes the actual rendered RGBA. */
export interface V2InferenceMemo {
  regions(build:()=>V2Regions):V2Regions;
  regional(build:()=>V2RegionalStage):V2RegionalStage;
  density?(build:()=>V4AlphaFamilyDiagnostic|undefined):V4AlphaFamilyDiagnostic|undefined;
}
export type V2Diagnostic={analysis:ScreenAnalysis;decision:V2Decision;legacy:ScreenAnalysis;regional?:ScreenAnalysis;
  regions?:V2Regions;reconstruction?:V2Reconstruction;suitability?:V2Suitability;
  /** Optional offline model-quality comparison, never a physical count certificate. */
  tonalQuality?:ReturnType<typeof assessScreenTonalQuality>};

function validInput(data:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions){
  return Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w*h<=MAX_SCREEN_ANALYSIS_PIXELS&&
    (data instanceof Uint8Array||data instanceof Uint8ClampedArray)&&data.length===w*h*4&&
    !!o&&typeof o.fabricHex==='string'&&HEX.test(o.fabricHex)&&Number.isInteger(o.maxForms)&&o.maxForms>=1&&o.maxForms<=32&&
    ['plastisol','water','discharge'].includes(o.technology);
}
function spatialCertificate(regions:V2Regions,model:V2Reconstruction,s:V2Suitability){
  // Separate density proof handles distressed art. A successful digital
  // reconstruction with positive alpha-linked pigment evidence is useful
  // even when a tonal classifier cannot certify solid flat regions.
  return model.accepted&&!regions.overflow&&s.graphicEvidence&&
    (s.kind==='graphic'||s.kind==='tonal'&&(model.densityCoverage??0)>0&&s.photoWindows===0);
}
/** Convert accepted source pigments into physical rows, independently of the
 * form budget. Replicate v1's production semantics (Pantone match after
 * inference, white underbase sharing only with actual neutral white). */
function finalize(regions:V2Regions, model:V2Reconstruction, suitability:V2Suitability, o:ScreenAnalysisOptions, verifiedAlphaSource=false):ScreenAnalysis {
  const confirmed=verifiedAlphaSource||spatialCertificate(regions,model,suitability);
  return finalizePalette(model.palette,regions.visibleWeight,o,{confirmed,modeledCoverage:model.modeledCoverage,p95Error:model.p95Error,coherentCoverage:suitability.coherentCoverage,densityCoverage:model.densityCoverage,regional:true});
}
function finalizePalette(palette:V2Reconstruction['palette'],total:number,o:ScreenAnalysisOptions,
 meta:{confirmed:boolean;modeledCoverage:number;p95Error?:number;coherentCoverage?:number;densityCoverage?:number;regional?:boolean;sourceMethod?:'authored'|'alpha-density'|'native-literal'}):ScreenAnalysis {
  const base=o.fabricHex.toLowerCase()!=='#ffffff'&&o.technology==='plastisol';
  const sharedWhite=base?palette.filter(c=>white(c.rgb)).sort((a,b)=>Math.max(...b.rgb)-Math.max(...a.rgb)||b.weight-a.weight)[0]:undefined;
  const codes:ReviewCode[]=[],notes:string[]=[],warnings:string[]=[];
  const issue=(code:ReviewCode,note:string)=>{if(!codes.includes(code))codes.push(code);notes.push(note);};
  if(!screenTechnologyAllowed(o.technology,o.fabricHex))issue('technology',o.technology==='water'?'Водные краски доступны только на белых и светлых тканях; нужна проверка образца.':'Вытравка доступна только на тёмных тканях; нужна проверка образца.');
  else if(o.technology==='discharge')warnings.push('Результат вытравки зависит от красителя ткани; оттенки ориентировочные, нужен производственный образец.');
  const book=Array.isArray(o.book)&&o.book.length<=MAX_SCREEN_INK_BOOK?o.book:[];
  const nativeLab=book.some(sample=>validLabD50(sample?.labD50));
  const names=new Set<string>(),samples:{name:string;hex:string;lab:ReturnType<typeof screenRgbToLab>}[]=[];
  let invalid=false;
  for(const sample of book){
    const name=typeof sample?.name==='string'?sample.name.trim():'';
    if(!name||name.length>120||sample.cmyk!==undefined||(sample.labD50!==undefined&&!validLabD50(sample.labD50))||typeof sample.hex!=='string'||!HEX.test(sample.hex)||names.has(name.toLowerCase())){invalid=true;continue;}
    names.add(name.toLowerCase());samples.push({name,hex:sample.hex.toLowerCase(),lab:sample.labD50??(nativeLab?screenRgbToLabD50(rgb(sample.hex)):screenRgbToLab(rgb(sample.hex)))});
  }
  if(!samples.length||invalid)issue('book',!samples.length?'Книга печатных красок не настроена.':'В книге красок есть недопустимые или повторяющиеся образцы.');
  const used=new Set<string>(),inks:ScreenInk[]=[];
  if(base)inks.push({role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:sharedWhite?'Белая подложка и белый цвет':'Белая подложка',
    deltaE:null,matchPercent:null,coverage:100,...(sharedWhite?{whiteArtwork:{sourceHex:hex(sharedWhite.rgb),coverage:portion(sharedWhite.weight,total)}}:{})});
  for(const pigment of palette){
    if(pigment===sharedWhite)continue;
    const sourceHex=hex(pigment.rgb),lab=nativeLab?screenRgbToLabD50(pigment.rgb):screenRgbToLab(pigment.rgb);
    let delta=Infinity,nearest:typeof samples[number]|undefined;
    for(const s of samples){const d=screenDeltaE2000(lab,s.lab);if(d<delta){delta=d;nearest=s;}}
    if(nearest){
      if(delta>8&&!warnings.some(x=>x.startsWith('Для некоторых')))warnings.push('Для некоторых оттенков нет близкой краски в книге. Стоимость предварительная; подбор краски требует согласования.');
      if(used.has(nearest.name)&&!warnings.some(x=>x.startsWith('Разные исходные')))warnings.push('Разные исходные оттенки попали в один образец краски. Число форм рассчитано по исходным краскам; подбор требует согласования.');
      used.add(nearest.name);
    }
    // Never implicitly knock out an opaque substrate-matching color.
    if(sourceHex===o.fabricHex.toLowerCase()&&!(o.fabricHex.toLowerCase()==='#ffffff'&&white(pigment.rgb))&&!codes.includes('fabric'))
      issue('fabric','Часть рисунка совпадает с цветом ткани: нужно согласовать, печатать ли её.');
    inks.push({role:'ink',sourceHex,hex:nearest?.hex??sourceHex,name:nearest?.name??'Подбор краски',
      deltaE:nearest?Math.round(delta*100)/100:null,matchPercent:nearest?screenMatchPercent(delta):null,coverage:portion(pigment.weight,total)});
  }
  const confirmed=meta.confirmed;
  if(!confirmed)issue('complex','Не удалось подтвердить палитру по реконструкции изображения; количество форм уточнит технолог.');
  else if(inks.length>o.maxForms)issue('form-limit',`Предварительно выделено ${inks.length} кандидатов на формы, лимит оборудования — ${o.maxForms}. Число красок требует согласования.`);
  if(confirmed&&(meta.densityCoverage??0)>0)warnings.push('Потёртости и изменение плотности восстановлены по опорным краскам; точный растр проверит технолог.');
  if(meta.sourceMethod==='authored')warnings.push('Исходные цвета подтверждены авторскими элементами и фактическим размещением.');
  if(meta.sourceMethod==='alpha-density')warnings.push('Исходные оттенки и плотности проверены по оригинальному PNG и фактическому размещению.');
  if(meta.sourceMethod==='native-literal')warnings.push('Предварительный подбор проверен по исходным RGB и фактическому размещению.');
  const evidence={modeledCoverage:Math.max(0,Math.min(100,meta.modeledCoverage)),independentSpots:palette.filter(p=>p.protected).map(p=>hex(p.rgb))};
  return {status:codes.length?'manual':'ok',inks,evidence,...(confirmed&&meta.regional?{inference:{method:'regional-v2' as const,modeledCoverage:meta.modeledCoverage,p95Error:meta.p95Error??0,coherentCoverage:meta.coherentCoverage??0}}:{}),...(codes.length?{reviewCodes:codes,resampleEligible:false}:{}),
    ...(!confirmed?{formCountsUnconfirmed:true as const}:{}),...((notes.length||warnings.length)?{reason:[...notes,...warnings].join(' ')}:{})};
}

/** Internal source-proof finishing path: only the worker's verified
 * original source + actual composition witnesses can call this. This shares
 * the existing business rules, catalog matching and cap; no separate version
 * or alternate pricing formula. Source proof route is intentionally limited
 * to plastisol pending physical validation of discharge/water roles. */
export function finalizeVerifiedV2SourcePalette(pigments:readonly {rgb:V2Rgb;coverage:number}[],o:ScreenAnalysisOptions,method:'authored'|'alpha-density'|'native-literal'):ScreenAnalysis|undefined{
 if(!o||o.technology!=='plastisol'||typeof o.fabricHex!=='string'||!HEX.test(o.fabricHex)||!Number.isInteger(o.maxForms)||o.maxForms<1||o.maxForms>32||
 !Array.isArray(pigments)||!pigments.length||pigments.length>32||!['authored','alpha-density','native-literal'].includes(method)||
 pigments.some(p=>!p||!Array.isArray(p.rgb)||p.rgb.length!==3||p.rgb.some((c:number)=>!Number.isInteger(c)||c<0||c>255)||!Number.isFinite(p.coverage)||p.coverage<=0||p.coverage>100)||
 new Set(pigments.map(p=>hex(p.rgb))).size!==pigments.length)return;
 const total=pigments.reduce((n,p)=>n+p.coverage,0);
 return finalizePalette(pigments.map(p=>({rgb:p.rgb,weight:p.coverage,protected:true})),total,o,{confirmed:true,modeledCoverage:100,sourceMethod:method});
}

function manualUnknown(legacy:ScreenAnalysis,regional:ScreenAnalysis|undefined):ScreenAnalysis {
  // A residual histogram is not proof of extra physical screens. Preserve
  // source references where available, but not a false numeric DTF trigger.
  const source=regional?.inks.length?regional:legacy;
  const codes=[...new Set<ReviewCode>(['complex',...(legacy.reviewCodes??[]).filter(c=>c!=='form-limit'&&c!=='complex'&&c!=='photo'),...(regional?.reviewCodes??[]).filter(c=>c!=='form-limit'&&c!=='complex'&&c!=='photo')])];
  const other=[
    ...(codes.includes('book')?['Подбор краски требует настройки или проверки книги печатных красок.']:[]),
    ...(codes.includes('fabric')?['Нужно согласовать области, совпадающие с цветом ткани.']:[]),
    ...(codes.includes('technology')?['Необходимо согласовать технологию нанесения.']:[]),
    ...(codes.includes('alpha')?['Полупрозрачные участки требуют проверки.']:[]),
  ];
  return {...source,inference:undefined,status:'manual',reviewCodes:codes,formCountsUnconfirmed:true,
    reason:['Не удалось подтвердить самостоятельные краски и воспроизвести переходы с достаточной точностью. Найденные оттенки — ориентиры, количество форм уточнит технолог.',...other].join(' '),
    resampleEligible:false};
}
function photoReview(legacy:ScreenAnalysis,regional?:ScreenAnalysis):ScreenAnalysis{
  // Preserve useful original source references, no estimated physical plan.
  const source=legacy.inks.length?legacy:regional??legacy;
  return {...source,inference:undefined,status:'manual',formCountsUnconfirmed:true,
    reviewCodes:[...new Set<ReviewCode>(['photo',...(source.reviewCodes??[]).filter(c=>c!=='form-limit'&&c!=='complex')])],
    reason:[SCREEN_PHOTOGRAPHIC_REASON,...(source.reviewCodes?.includes('book')?['Книга печатных красок требует проверки.']:[])].join(' '),
    resampleEligible:false};
}
const reliable=(a:ScreenAnalysis)=>a.status==='ok'||a.status==='manual'&&!!a.reviewCodes?.length&&a.reviewCodes.every(c=>c==='book'||c==='form-limit'||c==='fabric')&&!a.formCountsUnconfirmed;
function hasCorroboratedLegacyPalette(a:ScreenAnalysis,regional:ScreenAnalysis) {
  const sources=screenSourceInks(a.inks);
  const independent=new Set(a.evidence?.independentSpots??[]);
  // Global tonal coverage is not evidence that every counted RGB shade
  // needs a separate form. For a non-certified regional reconstruction,
  // require explicit independent support and a one-to-one pairing of all
  // source references. This confidence test is independent of press limit.
  return sources.length>0&&independent.size>=sources.length&&samePalette(a,regional)&&
    screenProtectedSpotsFit(regional,[...independent])&&
    (regional.evidence?.independentSpots.length??0)>=sources.length;
}
/** Reuse the earlier independent swatches as a second mask hypothesis, not a
 * cap on the new palette. A larger palette is not justified by a lower global
 * error alone. This comparison is only used for conflicts with fully supported
 * legacy spot estimates; it never manufactures a cheaper model to fit a press. */
function verifyLegacyHypothesis(data:Uint8Array|Uint8ClampedArray,w:number,h:number,regions:V2Regions,legacy:ScreenAnalysis,fabricHex:string,technology:ScreenAnalysisOptions['technology']) {
  const pigments=screenSourceInks(legacy.inks);
  if(!pigments.length||pigments.length>32)return undefined;
  const candidates=pigments.map(ink=>({rgb:rgb(ink.sourceHex),weight:regions.visibleWeight*ink.coverage/100,protected:true,
    corePixels:0,largestComponent:0,kind:'region' as const}));
  const labs=candidates.map(p=>screenRgbToLab(p.rgb));
  const map=regions.candidates.map(c=>{
    const lab=screenRgbToLab(c.rgb);let nearest=-1,distance=3;
    for(let i=0;i<labs.length;i++){const e=screenDeltaE2000(lab,labs[i]);if(e<=distance){nearest=i;distance=e;}}
    return nearest;
  });
  const labels=new Int16Array(regions.labels.length).fill(-1);
  for(let i=0;i<labels.length;i++){const id=regions.labels[i];if(id>=0&&id<map.length)labels[i]=map[id];}
  return verifyV2Palette(data,w,h,{...regions,candidates,labels,overflow:false},fabricHex,technology);
}
/** The old calibrated-by-evidence tonal route is not contradicted merely by
 * a rejected regional reconstruction splitting one pigment into brightness
 * plateaus. Distinct hue directions (including tiny accents) ARE contrary
 * evidence. Pure neutral white remains separate as required by production. */
function legacyTonalCompatible(legacy:ScreenAnalysis,protectedColors:readonly string[]){
  if(legacy.mode!=='tonal'||(legacy.evidence?.modeledCoverage??0)<95)return false;
  const inks=screenSourceInks(legacy.inks),labs=inks.map(i=>screenRgbToLab(rgb(i.sourceHex)));
  const axis=(c:V2Rgb)=>{const m=(c[0]+c[1]+c[2])/3;return c.map(v=>v-m);};
  return protectedColors.every(source=>{
    const c=rgb(source),lab=screenRgbToLab(c);
    if(labs.some(a=>screenDeltaE2000(a,lab)<=6))return true;
    if(white(c))return false;
    const v=axis(c),mag=Math.hypot(...v),chroma=Math.hypot(lab[1],lab[2]);
    if(chroma<=8)return inks.some((i,j)=>(i.tonalRole==='neutral'||i.tonalRole==='black')&&Math.hypot(labs[j][1],labs[j][2])<=8);
    return inks.some((i,j)=>{
      if(!i.tonalRole||Math.hypot(labs[j][1],labs[j][2])<=8)return false;
      const a=axis(rgb(i.sourceHex)),len=Math.hypot(...a);
      if(len<1)return false;
      const projection=v.reduce((sum,c,k)=>sum+c*a[k],0)/len;
      return projection>=0&&mag<=len*1.15+8&&Math.sqrt(Math.max(0,mag*mag-projection*projection))<=Math.max(7,mag*.28);
    });
  });
}
/** A white-to-neutral halftone cannot reproduce a positively supported
 * source endpoint substantially darker than all selected neutral inks.
 * Detect contradiction, never fabricate K or reduce an independent palette.
 * Strong source region/line support + actual opaque samples are required;
 * a dark pixel or tiny compression speck alone is not a new ink role. */
function unreachableNeutralEndpoint(data:Uint8Array|Uint8ClampedArray,regions:V2Regions,legacy:ScreenAnalysis,o:ScreenAnalysisOptions):{id:number;rgb:V2Rgb}|undefined {
  if(o.fabricHex.toLowerCase()!=='#ffffff'||o.technology!=='plastisol'||legacy.mode!=='tonal'||regions.overflow)return;
  const inks=screenSourceInks(legacy.inks),labs=inks.map(i=>screenRgbToLab(rgb(i.sourceHex)));
  // Only a neutral-dominant plan; this is not a decomposition of chromatic
  // ink mixtures. A supported light warm paper may be a separate source
  // color, but it does not supply a darker neutral endpoint.
  if(!inks.some((i,j)=>(i.tonalRole==='neutral'||i.tonalRole==='black')&&Math.hypot(labs[j][1],labs[j][2])<=8)||
     labs.some(l=>Math.hypot(l[1],l[2])>8&&!(l[0]>=85&&Math.hypot(l[1],l[2])<=20)))return;
  const darkest=Math.min(...labs.map(l=>l[0]));
  const strong=regions.candidates.map((c,id)=>({c,id,lab:screenRgbToLab(c.rgb)})).filter(({c,lab})=>
    c.protected&&Math.max(...c.rgb)<=55&&Math.hypot(lab[1],lab[2])<=8&&lab[0]+10<darkest&&
    (c.kind==='region'&&c.corePixels>=9&&c.largestComponent>=25||c.kind==='line'&&c.largestComponent>=8&&c.weight>=16));
  if(!strong.length)return;
  // Actual opaque labelled core population, not just inferred representative
  // or alpha-darkened fringe. Use existing source labels, one bounded pass.
  const ids=new Map(strong.map(({c,id})=>[id,{c,count:0}]));
  for(let p=0;p<regions.labels.length;p++){
    const v=ids.get(regions.labels[p]);if(!v)continue;
    const i=p*4;if(data[i+3]>=240&&Math.max(Math.abs(data[i]-v.c.rgb[0]),Math.abs(data[i+1]-v.c.rgb[1]),Math.abs(data[i+2]-v.c.rgb[2]))<=6)v.count++;
  }
  const found=strong.filter(({id})=>ids.get(id)!.count>=8).sort((a,b)=>a.lab[0]-b.lab[0])[0];
  return found?{id:found.id,rgb:found.c.rgb}:undefined;
}
function samePalette(a:ScreenAnalysis,b:ScreenAnalysis){
  const aa=screenSourceInks(a.inks),bb=screenSourceInks(b.inks);
  return aa.length===bb.length&&screenProtectedSpotsFit(a,bb.map(p=>p.sourceHex))&&screenProtectedSpotsFit(b,aa.map(p=>p.sourceHex));
}
/** Runs independently of the press limit (the limit is applied only to the
 * final estimated pigments). Exposes debug intermediates to offline tools,
 * but only the small ScreenAnalysis is returned by the worker. */
function diagnoseRegionalScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,precomputedLegacy?:ScreenAnalysis,memo?:V2InferenceMemo,priceOnly=false):V2Diagnostic {
  const legacy=precomputedLegacy??analyzeScreenRgba(data,w,h,options);
  if(!validInput(data,w,h,options)||legacy.status==='empty')return {analysis:legacy,legacy,decision:'legacy-invalid'};
  const buildRegions=()=>extractV2Regions(data,w,h);
  // Photo classification precedes all reconstruction-dependent suitability
  // decisions except the exact-literal shortcut. Overflow makes a model
  // incapable of certifying that shortcut, and thirteen distinct moderate
  // source RGBs independently rule out sourceAgreement's exactLimited.
  // For a positive source-only photo decision, photoReview preserves the
  // same legacy source rows; no ordinary quote needs reconstruction then.
  // Diagnostics still run the complete model. Never cache an incomplete stage.
  let originalEarly:V2Regions|undefined,overflowSuitability:V2Suitability|undefined;
  const prepared:V2SuitabilityPrepared={};
  if(priceOnly&&legacy.inks.length&&legacy.reviewCodes?.includes('photo')){
    originalEarly=memo?memo.regions(buildRegions):buildRegions();
    const moderateColors=new Set<number>();
    if(!originalEarly.overflow)for(let i=0;i<data.length;i+=4){
      if(data[i+3]>=96){moderateColors.add(data[i]*65536+data[i+1]*256+data[i+2]);if(moderateColors.size>12)break;}
    }
    if(originalEarly.overflow||moderateColors.size>12){
      const early=screenV2Suitability(data,w,h,originalEarly,{accepted:false,palette:[],modeledCoverage:0,p95Error:100},prepared);
      if(early.kind==='photo')return {analysis:photoReview(legacy),legacy,regions:originalEarly,suitability:early,decision:'photo-review'};
      if(originalEarly.overflow)overflowSuitability=early;
    }
  }
  const buildRegional=():V2RegionalStage=>{
    const original=originalEarly??(memo?memo.regions(buildRegions):buildRegions());
    const initial=verifyV2Palette(data,w,h,original,options.fabricHex,options.technology);
    // Assess the source phenotype independently of any proposed removal.
    const suitability=overflowSuitability??prepared.resolve?.(initial)??screenV2Suitability(data,w,h,original,initial);
    // Don't spend a second reconstruction on a confidently continuous-tone
    // image. For graphics, a removal must prove local dependency AND fidelity.
    if(suitability.kind==='photo'||suitability.lowChromaConflict)return {regions:original,reconstruction:initial,suitability,removed:[],ambiguousDependent:[]};
    const reduced=reduceV2Palette(data,w,h,original,options.fabricHex,initial,options.technology);
    return {...reduced,suitability:reduced.reconstruction.accepted!==initial.accepted?
      screenV2Suitability(data,w,h,original,reduced.reconstruction):suitability};
  };
  const {regions,reconstruction,suitability,ambiguousDependent}=memo?memo.regional(buildRegional):buildRegional();
  const regional=finalize(regions,reconstruction,suitability,options);
  const diagnostic={legacy,regional,regions,reconstruction,suitability};
  if(suitability.kind==='photo')return {...diagnostic,analysis:photoReview(legacy,regional),decision:'photo-review'};
  if(suitability.lowChromaConflict)return {...diagnostic,analysis:{...manualUnknown(legacy,regional),continuousToneUnconfirmed:true},decision:'uncertain-review'};
  // Repeated interleaved candidate mixtures can be a digital halftone or
  // separately authored spots. A low pixel reconstruction error cannot
  // settle that ambiguity; never force a number of physical forms.
  if(ambiguousDependent.length)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  // Preserve explicitly verified independent spots from the existing estimator.
  // This guard is injective, so several real swatches cannot map to one.
  const protectsLegacy=screenProtectedSpotsFit(regional,legacy.evidence?.independentSpots??[]);
  const certified=spatialCertificate(regions,reconstruction,suitability)&&regional.inks.length>0&&protectsLegacy;
  if(certified){
    // Identical physical palette: preserve established source colour keys and
    // scoped effects for previously saved layouts. A genuinely different
    // certified palette may replace it, regardless of the machine's limit.
    if(reliable(legacy)&&samePalette(legacy,regional))return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
    const oldSource=screenSourceInks(legacy.inks),newSource=screenSourceInks(regional.inks);
    if(reliable(legacy)&&(legacy.evidence?.independentSpots.length??0)>=oldSource.length&&newSource.length>oldSource.length){
      const oldProof=verifyLegacyHypothesis(data,w,h,regions,legacy,options.fabricHex,options.technology);
      // A fully evidenced old palette passes a direct reconstruction check;
      // added close shades must make a meaningful difference to be counted.
      // Retain every genuinely new independent hue, even if its area is tiny.
      const genuinelyNew=newSource.some(p=>!oldSource.some(q=>screenDeltaE2000(screenRgbToLab(rgb(p.sourceHex)),screenRgbToLab(rgb(q.sourceHex)))<=8));
      if(oldProof?.accepted&&!genuinelyNew)return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
    }
    return {...diagnostic,analysis:regional,decision:'region-certified'};
  }
  if(legacy.reviewCodes?.includes('photo')){
    if(suitability.legacyPhotoConflict)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
    // A dense graphic certificate without complete reconstruction can rebut
    // an automatic photo classification, but cannot grant a screen quote.
    if((suitability.graphicEvidence||suitability.localPhotoConflict)&&!suitability.broadPhoto&&reconstruction.modeledCoverage>=95&&reconstruction.p95Error<=8)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
    return {...diagnostic,analysis:legacy,decision:'photo-review'};
  }
  // Three established paths stay available while the new model gains
  // coverage: simple/exact inks, confirmed tonal separation, and unambiguous
  // independently supported physical limits. No confidence is invented.
  const regionColors=regions.candidates.filter(c=>c.protected).map(c=>hex(c.rgb));
  const protectsRegions=screenProtectedSpotsFit(legacy,regionColors);
  // A positive image-region finding contradicts even an old auto-quote: do
  // not declare a smaller palette safe merely because the old path passed.
  // Limit this check to a plausible graphic phenotype, not diffuse tonal
  // and photographic source modes; those need a separate model.
  if(!protectsRegions&&!legacyTonalCompatible(legacy,regionColors)&&suitability.graphicEvidence&&suitability.kind!=='tonal'&&reconstruction.modeledCoverage>=90)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  if((suitability.legacyRisk&&suitability.photoWindows>0||suitability.localPhotoConflict)&&!reconstruction.accepted)
    return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  if(reliable(legacy)){
    // The earlier spatial certificate is the positive route. If it did
    // not certify a different full palette, a legacy tonal shortcut must
    // not price a dark source region outside its actual ink reachability.
    const unreachable=unreachableNeutralEndpoint(data,regions,legacy,options);
    if(unreachable){
      const unknown=manualUnknown(legacy,regional),key=hex(unreachable.rgb);
      const source=unknown.inks.some(i=>i.sourceHex===key)?unknown:manualUnknown(legacy,undefined);
      return {...diagnostic,analysis:{...source,reason:'В исходном изображении есть самостоятельные тёмные области, которые светлая краска не воспроизводит. '+(source.reason??'')},decision:'uncertain-review'};
    }
    // Absence of a photo classification is not positive proof of a palette.
    // A failed regional model may still have the explicitly evidenced old
    // limited-tone route (e.g. intentional raster shading); preserve it only
    // with its established coverage floor and affirmative spatial evidence.
    // Otherwise both regional and legacy spot hypotheses must corroborate
    // the same palette. Evaluate this regardless of the equipment limit:
    // changing capacity cannot change the alleged source inks.
    const legacyTonalProof=legacy.mode==='tonal'&&(legacy.evidence?.modeledCoverage??0)>=95&&
      (suitability.graphicEvidence||suitability.kind==='tonal')||
      // Independent evidence for the established *continuous* white-to-ink
      // ramp, not an arbitrary one-hue histogram or separate flat swatches.
      !!legacy.singleTintRamp&&suitability.singleAxisProof&&options.fabricHex.toLowerCase()==='#ffffff'&&screenSourceInks(legacy.inks).length===1;
    const corroborated=hasCorroboratedLegacyPalette(legacy,regional)||reconstruction.accepted&&samePalette(legacy,regional);
    // Total pixel coverage cannot substantiate a physical over-count when
    // several appended colors have neither a tonal role nor independent
    // source support, and the alternative regional model also fails. Keep
    // the existing color hints but revoke numerical certainty, irrespective
    // of machine capacity. Do not remove colors or manufacture a cheaper recipe.
    if(legacyTonalProof&&!corroborated&&hasUnsupportedLegacyTonalExtras(legacy,reconstruction.accepted&&!regions.overflow))
      return {...diagnostic,analysis:manualUnknown(legacy,undefined),decision:'uncertain-review'};
    if(!legacyTonalProof&&!corroborated)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
    return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
  }
  if(legacy.reviewCodes?.some(c=>c==='form-limit'||c==='complex'))return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
}
/** A separate literal opaque source ink plus locally linked alpha density
 * can explain many distinct RGB values. Reuse the bounded source witness
 * developed earlier, within the *existing* estimator and finalizer. No
 * equipment-dependent reduction, no generic RGB hull and no photo override. */
function hasRawDensityCandidate(d:Uint8Array|Uint8ClampedArray):boolean{
 const opaque=new Set<number>(),partial=new Set<number>();
 for(let i=0;i<d.length;i+=4){const a=d[i+3];if(!a)continue;const k=d[i]*65536+d[i+1]*256+d[i+2];
  if(a===255){opaque.add(k);if(opaque.size>16)return false;}
  else if(partial.size<=17)partial.add(k);
 }
 return opaque.size>0&&[...partial].some(k=>!opaque.has(k));
}
function nearProvenColor(c:V2Rgb,proof:V4AlphaFamilyProposal){return proof.palette.some(a=>screenDeltaE2000(screenRgbToLab(a),screenRgbToLab(c))<=3);}
function retainedOrDependency(d:Uint8Array|Uint8ClampedArray,proof:V4AlphaFamilyProposal,prior:ScreenAnalysis){
 for(const ink of screenSourceInks(prior.inks)){
  const c=rgb(ink.sourceHex);if(nearProvenColor(c,proof))continue;
  let witnessed=0;
  for(let p=0;p<d.length/4;p++){const i=p*4,a=d[i+3];if(!a||Math.max(Math.abs(d[i]-c[0]),Math.abs(d[i+1]-c[1]),Math.abs(d[i+2]-c[2]))>6)continue;
   if(a===255||proof.assignments[p]<0||proof.density[p]===0)return false;witnessed++;
  }
  if(!witnessed)return false;
 }
 return true;
}
function retainedEvidence(d:Uint8Array|Uint8ClampedArray,proof:V4AlphaFamilyProposal,regions:V2Regions){
 const unresolved=new Set<number>();
 for(let i=0;i<regions.candidates.length;i++)if(regions.candidates[i].protected&&!nearProvenColor(regions.candidates[i].rgb,proof))unresolved.add(i);
 if(!unresolved.size)return true;
 const found=new Set<number>();
 for(let i=0;i<regions.labels.length;i++){
  const label=regions.labels[i];if(!unresolved.has(label))continue;
  // A protected source line/flat color cannot disappear unless each of its
  // positively labelled pixels is explained as partial, locally linked density.
  if(d[4*i+3]===255||proof.assignments[i]<0||!proof.density[i])return false;
  found.add(label);
 }
 return [...unresolved].every(i=>found.has(i));
}
function nativeDensityAnalysis(d:Uint8Array|Uint8ClampedArray,w:number,h:number,o:ScreenAnalysisOptions,base:V2Diagnostic,memo?:V2InferenceMemo):V2Diagnostic|undefined{
 // Normal quote proxy ≤512². Larger samples keep existing bounded runtime;
 // their actual source replay is a distinct, composition-aware operation.
 const s=base.suitability,r=base.regions;
 if(o.technology!=='plastisol'||w*h>262144||!s||!r||!base.reconstruction||
  base.analysis.status==='empty'||base.analysis.reviewCodes?.includes('photo')||base.analysis.continuousToneUnconfirmed||
  s.kind==='photo'||s.broadPhoto||s.lowChromaConflict||s.localPhotoConflict)return;
 const build=()=>hasRawDensityCandidate(d)?proposeV4AlphaFamily(d,w,h):undefined;
 const result=memo?.density?memo.density(build):build(),proof=result?.proposal;
 if(result?.reason!=='accepted'||!proof||!proof.validation.accepted||!proof.densityPixels||!retainedEvidence(d,proof,r)||
  !retainedOrDependency(d,proof,base.analysis)||!retainedOrDependency(d,proof,base.legacy))return;
 // All original alpha remains unchanged. A source model cannot certify a
 // missing independent spot merely because it has the same hue or little area.
 let densityMass=0;for(let i=0;i<proof.density.length;i++)if(proof.density[i])densityMass+=d[4*i+3]/255;
 const model:V2Reconstruction={...base.reconstruction,masks:undefined,
  palette:proof.palette.map((color,i)=>({rgb:color,weight:proof.coverage[i]*r.visibleWeight/100,protected:true})),
  modeledCoverage:proof.validation.coverage,p95Error:proof.validation.p95,maxError:proof.validation.max,
  accepted:true,residualWeight:0,residualLargest:0,residualLargestAny:0,edgeResidualWeight:0,residualComponents:0,unexplainedAccent:false,
  densityCoverage:Math.min(100,100*densityMass/Math.max(Number.MIN_VALUE,r.visibleWeight)),reason:'All visible source pixels explained by independently verified opacity-linked RGB.'};
 // A strict complete source proof can supply positive density evidence
 // even if the ordinary mutually exclusive regional model was inconclusive.
 const candidate=finalize(r,model,s,o,true);
 if(candidate.formCountsUnconfirmed||candidate.reviewCodes?.includes('invalid'))return;
 // Preserve established scoped source hex IDs when an already reliable
 // previous palette is equivalent. This is not a cheap-count shortcut.
 if(reliable(base.analysis)&&samePalette(base.analysis,candidate))return;
 return {...base,analysis:candidate,regional:candidate,reconstruction:model,decision:'region-certified'};
}
function diagnoseScreenRgbaV2Impl(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,precomputedLegacy?:ScreenAnalysis,memo?:V2InferenceMemo,includeTonalQuality=true,priceOnly=false):V2Diagnostic {
 const base=diagnoseRegionalScreenRgbaV2(data,w,h,options,precomputedLegacy,memo,priceOnly);
 if(!validInput(data,w,h,options))return base;
 const verifiedDensity=nativeDensityAnalysis(data,w,h,options,base,memo);
 const result=verifiedDensity??base;
 // A quality comparison may suggest another raster recipe, but that is not
 // an independently authored source pigment or an actual calibrated press
 // curve. Keep it strictly outside the quote until the positive model
 // survives an independent validation of its scope and quality tradeoffs.
 // The ordinary price entry points opt out entirely. Never reinterpret
 // photographic/continuous-tone vetoes or a proven literal-density source.
 if(includeTonalQuality&&!verifiedDensity&&w*h<=262144&&result.analysis.status!=='empty'&&!result.analysis.continuousToneUnconfirmed&&
   !result.analysis.reviewCodes?.some(c=>c==='photo'||c==='invalid')&&result.suitability&&
   (result.suitability.kind==='tonal'||result.suitability.singleAxisProof||result.analysis.mode==='tonal'||result.legacy.mode==='tonal')&&
   screenSourceInks(result.analysis.inks).some(i=>HEX.test(i.sourceHex)&&Math.max(...rgb(i.sourceHex))-Math.min(...rgb(i.sourceHex))<=18)){
   return {...result,tonalQuality:assessScreenTonalQuality(data,w,h,{fabricHex:options.fabricHex,technology:options.technology,currentInks:result.analysis.inks})};
 }
 return result;
}

export function diagnoseScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,precomputedLegacy?:ScreenAnalysis,memo?:V2InferenceMemo,includeTonalQuality=true):V2Diagnostic {
  return diagnoseScreenRgbaV2Impl(data,w,h,options,precomputedLegacy,memo,includeTonalQuality,false);
}

// Small literal palettes are fast only if there is no plausible intermediate
// between separate supported pigments. Potential mixtures use the existing
// local interleaving witness, not a global chord or a cap-based reduction.
function exactPaletteMayMix(keys:ReadonlySet<number>):boolean{
 if(keys.size<3)return false;
 const a=[...keys].map(k=>[k>>16,k>>8&255,k&255] as V2Rgb),labs=a.map(screenRgbToLabD50);
 const distances=labs.map((x,i)=>labs.map((y,j)=>i===j?0:screenDeltaE2000(x,y)));
 for(let i=0;i<a.length;i++){
  const p=a[i];if(Math.max(...p)<=16||white(p))continue;
  for(let j=0;j<a.length;j++)for(let k=j+1;k<a.length;k++){
   if(i===j||i===k||distances[j][k]<15||distances[i][j]<5||distances[i][k]<5)continue;
   const x=a[j],y=a[k],v=y.map((c,z)=>c-x[z]),den=v.reduce((n,c)=>n+c*c,0);
   if(den>0){const t=v.reduce((n,c,z)=>n+c*(p[z]-x[z]),0)/den;
    if(t>=.10&&t<=.90&&p.reduce((n,c,z)=>n+(c-x[z]-v[z]*t)**2,0)<=81)return true;
   }
   const linear=screenLinearRgbChord(p,x,y);
   if(linear&&linear.t>=.10&&linear.t<=.90&&linear.error<=3)return true;
   const mul:V2Rgb=[x[0]*y[0]/255,x[1]*y[1]/255,x[2]*y[2]/255];
   if(Math.hypot(p[0]-mul[0],p[1]-mul[1],p[2]-mul[2])<=12)return true;
  }
 }
 return false;
}
export function analyzeScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,memo?:V2InferenceMemo):ScreenAnalysis {
  // For a small exact palette we can prove that each visible source RGB
  // is already represented by a separate old source anchor. No second
  // per-pixel pass is needed. This is a palette identity check, not a
  // minimum-area or maximum-equipment-colors shortcut.
  if(validInput(data,w,h,options)){
    const colors=new Set<number>();let hasPartial=false;
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      hasPartial||=data[i+3]!==255;
      colors.add(data[i]*65536+data[i+1]*256+data[i+2]);
      if(colors.size>12)break;
    }
    if(colors.size<=12){
      const legacy=analyzeScreenRgba(data,w,h,options);
      const old=new Set(screenSourceInks(legacy.inks).map(p=>p.sourceHex));
      if((!hasPartial||!hasRawDensityCandidate(data))&&!exactPaletteMayMix(colors)&&colors.size===old.size&&[...colors].every(c=>old.has('#'+c.toString(16).padStart(6,'0')))&&
        !legacy.reviewCodes?.some(c=>c==='complex'||c==='photo'))return legacy;
      return diagnoseScreenRgbaV2Impl(data,w,h,options,legacy,memo,false,true).analysis;
    }
  }
  return diagnoseScreenRgbaV2Impl(data,w,h,options,undefined,memo,false,true).analysis;
}
