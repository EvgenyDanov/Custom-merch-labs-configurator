/** Experimental, reconstruction-verified inference. The current estimator
 * remains separately callable and supplies a conservative compatibility route;
 * no image, export pixels, Pantone asset or stored order is changed. */
import {analyzeScreenRgba, MAX_SCREEN_ANALYSIS_PIXELS, MAX_SCREEN_INK_BOOK, screenDeltaE2000, screenMatchPercent,
  screenRgbToLab, screenSourceInks, type ScreenAnalysis, type ScreenAnalysisOptions, type ScreenInk} from './screenAnalysis';
import {screenRgbToLabD50, validLabD50} from './screenColorLab';
import {screenTechnologyAllowed} from './printApplications';
import {SCREEN_PHOTOGRAPHIC_REASON} from './screenPhotoSuitability';
import {screenProtectedSpotsFit} from './screenEvidence';
import {extractV2Regions,type V2Rgb,type V2Regions} from './screenV2Regions';
import {verifyV2Palette,type V2Reconstruction} from './screenV2Reconstruction';
import {screenV2Suitability,type V2Suitability} from './screenV2Suitability';
import {reduceV2Palette} from './screenV2Reduction';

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
}
export type V2Diagnostic={analysis:ScreenAnalysis;decision:V2Decision;legacy:ScreenAnalysis;regional?:ScreenAnalysis;
  regions?:V2Regions;reconstruction?:V2Reconstruction;suitability?:V2Suitability};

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
function finalize(regions:V2Regions, model:V2Reconstruction, suitability:V2Suitability, o:ScreenAnalysisOptions):ScreenAnalysis {
  const palette=model.palette;
  const total=regions.visibleWeight;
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
  const confirmed=spatialCertificate(regions,model,suitability);
  if(!confirmed)issue('complex','Не удалось подтвердить палитру по реконструкции изображения; количество форм уточнит технолог.');
  else if(inks.length>o.maxForms)issue('form-limit',`Предварительно выделено ${inks.length} кандидатов на формы, лимит оборудования — ${o.maxForms}. Число красок требует согласования.`);
  if(confirmed&&(model.densityCoverage??0)>0)warnings.push('Потёртости и изменение плотности восстановлены по опорным краскам; точный растр проверит технолог.');
  const evidence={modeledCoverage:Math.max(0,Math.min(100,model.modeledCoverage)),independentSpots:palette.filter(p=>p.protected).map(p=>hex(p.rgb))};
  return {status:codes.length?'manual':'ok',inks,evidence,...(confirmed?{inference:{method:'regional-v2' as const,modeledCoverage:model.modeledCoverage,p95Error:model.p95Error,coherentCoverage:suitability.coherentCoverage}}:{}),...(codes.length?{reviewCodes:codes,resampleEligible:false}:{}),
    ...(!confirmed?{formCountsUnconfirmed:true as const}:{}),...((notes.length||warnings.length)?{reason:[...notes,...warnings].join(' ')}:{})};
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
function verifyLegacyHypothesis(data:Uint8Array|Uint8ClampedArray,w:number,h:number,regions:V2Regions,legacy:ScreenAnalysis,fabricHex:string) {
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
  return verifyV2Palette(data,w,h,{...regions,candidates,labels,overflow:false},fabricHex);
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
function samePalette(a:ScreenAnalysis,b:ScreenAnalysis){
  const aa=screenSourceInks(a.inks),bb=screenSourceInks(b.inks);
  return aa.length===bb.length&&screenProtectedSpotsFit(a,bb.map(p=>p.sourceHex))&&screenProtectedSpotsFit(b,aa.map(p=>p.sourceHex));
}
/** Runs independently of the press limit (the limit is applied only to the
 * final estimated pigments). Exposes debug intermediates to offline tools,
 * but only the small ScreenAnalysis is returned by the worker. */
export function diagnoseScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,precomputedLegacy?:ScreenAnalysis,memo?:V2InferenceMemo):V2Diagnostic {
  const legacy=precomputedLegacy??analyzeScreenRgba(data,w,h,options);
  if(!validInput(data,w,h,options)||legacy.status==='empty')return {analysis:legacy,legacy,decision:'legacy-invalid'};
  const buildRegions=()=>extractV2Regions(data,w,h);
  const buildRegional=():V2RegionalStage=>{
    const original=memo?memo.regions(buildRegions):buildRegions();
    const initial=verifyV2Palette(data,w,h,original,options.fabricHex);
    // Assess the source phenotype independently of any proposed removal.
    const suitability=screenV2Suitability(data,w,h,original,initial);
    // Don't spend a second reconstruction on a confidently continuous-tone
    // image. For graphics, a removal must prove local dependency AND fidelity.
    if(suitability.kind==='photo'||suitability.lowChromaConflict)return {regions:original,reconstruction:initial,suitability,removed:[],ambiguousDependent:[]};
    const reduced=reduceV2Palette(data,w,h,original,options.fabricHex,initial);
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
      const oldProof=verifyLegacyHypothesis(data,w,h,regions,legacy,options.fabricHex);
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
    if(!legacyTonalProof&&!corroborated)return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
    return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
  }
  if(legacy.reviewCodes?.some(c=>c==='form-limit'||c==='complex'))return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
}
export function analyzeScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,memo?:V2InferenceMemo):ScreenAnalysis {
  // For a small exact palette we can prove that each visible source RGB
  // is already represented by a separate old source anchor. No second
  // per-pixel pass is needed. This is a palette identity check, not a
  // minimum-area or maximum-equipment-colors shortcut.
  if(validInput(data,w,h,options)){
    const colors=new Set<number>();
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      colors.add(data[i]*65536+data[i+1]*256+data[i+2]);
      if(colors.size>12)break;
    }
    if(colors.size<=12){
      const legacy=analyzeScreenRgba(data,w,h,options);
      const old=new Set(screenSourceInks(legacy.inks).map(p=>p.sourceHex));
      if(colors.size===old.size&&[...colors].every(c=>old.has('#'+c.toString(16).padStart(6,'0')))&&
        !legacy.reviewCodes?.some(c=>c==='complex'||c==='photo'))return legacy;
      return diagnoseScreenRgbaV2(data,w,h,options,legacy,memo).analysis;
    }
  }
  return diagnoseScreenRgbaV2(data,w,h,options,undefined,memo).analysis;
}
