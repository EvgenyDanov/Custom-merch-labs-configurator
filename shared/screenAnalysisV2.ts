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

const HEX=/^#[0-9a-f]{6}$/i;
const rgb=(s:string):V2Rgb=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)) as unknown as V2Rgb;
const hex=(c:V2Rgb)=>'#'+c.map(x=>Math.max(0,Math.min(255,Math.round(x))).toString(16).padStart(2,'0')).join('');
const white=(c:V2Rgb)=>Math.min(...c)>=248&&Math.max(...c)-Math.min(...c)<=4;
const portion=(w:number,t:number)=>Math.round(10000*Math.max(0,w)/Math.max(Number.MIN_VALUE,t))/100;
type ReviewCode=NonNullable<ScreenAnalysis['reviewCodes']>[number];
export type V2Decision='region-certified'|'photo-review'|'legacy-compatible'|'uncertain-review'|'legacy-invalid';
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
function hasProvenLegacyLimit(a:ScreenAnalysis,maxForms:number) {
  const sources=screenSourceInks(a.inks);
  const independent=new Set(a.evidence?.independentSpots??[]);
  const base=a.inks.find(i=>i.role==='underbase');
  const shared=base?.whiteArtwork?.sourceHex;
  const floor=independent.size+(base?1:0)-(shared&&independent.has(shared)?1:0);
  return floor>maxForms||(a.evidence?.modeledCoverage??0)>=95&&sources.length>0;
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
export function diagnoseScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions,precomputedLegacy?:ScreenAnalysis):V2Diagnostic {
  const legacy=precomputedLegacy??analyzeScreenRgba(data,w,h,options);
  if(!validInput(data,w,h,options)||legacy.status==='empty')return {analysis:legacy,legacy,decision:'legacy-invalid'};
  const regions=extractV2Regions(data,w,h);
  const reconstruction=verifyV2Palette(data,w,h,regions,options.fabricHex);
  const suitability=screenV2Suitability(data,w,h,regions,reconstruction);
  const regional=finalize(regions,reconstruction,suitability,options);
  const diagnostic={legacy,regional,regions,reconstruction,suitability};
  if(suitability.kind==='photo')return {...diagnostic,analysis:photoReview(legacy,regional),decision:'photo-review'};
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
  if(legacy.reviewCodes?.includes('form-limit')&&(legacy.reviewCodes.includes('complex')||!hasProvenLegacyLimit(legacy,options.maxForms))){
    return {...diagnostic,analysis:manualUnknown(legacy,regional),decision:'uncertain-review'};
  }
  if(reliable(legacy))return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
  return {...diagnostic,analysis:legacy,decision:'legacy-compatible'};
}
export function analyzeScreenRgbaV2(data:Uint8Array|Uint8ClampedArray,w:number,h:number,options:ScreenAnalysisOptions):ScreenAnalysis {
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
      return diagnoseScreenRgbaV2(data,w,h,options,legacy).analysis;
    }
  }
  return diagnoseScreenRgbaV2(data,w,h,options).analysis;
}
