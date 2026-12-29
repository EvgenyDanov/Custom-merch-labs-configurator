/** Offline-only reference mapping. A model's source palette is separate from
 * the selection of catalog ink and the equipment limit. No DB/worker calls. */
import { MAX_SCREEN_INK_BOOK, screenDeltaE2000, screenMatchPercent, screenRgbToLab,
  type ScreenAnalysis, type ScreenAnalysisOptions, type ScreenInk } from './screenAnalysis';
import { screenRgbToLabD50, validLabD50 } from './screenColorLab';
import { screenTechnologyAllowed } from './printApplications';
import type { V2Rgb } from './screenV2Regions';

export interface V4Pigment { rgb: V2Rgb; coverage: number }
const hex = (rgb:V2Rgb) => '#' + rgb.map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
const rgbFromHex = (value:string): V2Rgb => [parseInt(value.slice(1,3),16),parseInt(value.slice(3,5),16),parseInt(value.slice(5,7),16)];
const white = (c:V2Rgb) => Math.min(...c)>=248 && Math.max(...c)-Math.min(...c)<=4;
const hexPattern = /^#[0-9a-f]{6}$/i;
/** A positive offline model certificate is evidence of an approximate palette,
 * not calibrated process artwork or measured printed color. Coverage is gross
 * source support, not a physical film density. */
export function mapV4ReferencePalette(pigments:readonly V4Pigment[],o:ScreenAnalysisOptions,confirmed:boolean,modeledCoverage:number):ScreenAnalysis {
  const codes:NonNullable<ScreenAnalysis['reviewCodes']>=[];const messages:string[]=[];
  const issue=(code: typeof codes[number], message:string)=>{if(!codes.includes(code))codes.push(code);messages.push(message);};
  const invalid=():ScreenAnalysis=>({status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['invalid'],resampleEligible:false,reason:'Некорректная экспериментальная палитра или параметры.'});
  if(!Array.isArray(pigments)||!pigments.length||pigments.length>32||!o||typeof o.fabricHex!=='string'||!hexPattern.test(o.fabricHex)||!Number.isInteger(o.maxForms)||o.maxForms<1||o.maxForms>32||!['plastisol','water','discharge'].includes(o.technology)||!Number.isFinite(modeledCoverage)||modeledCoverage<0||modeledCoverage>100)return invalid();
  const byHex=new Map<string,V4Pigment>();
  for(const p of pigments){if(!p||!Array.isArray(p.rgb)||p.rgb.length!==3||p.rgb.some((c:number)=>!Number.isFinite(c)||c<0||c>255)||!Number.isFinite(p.coverage)||p.coverage<=0)return invalid();const key=hex(p.rgb);if(byHex.has(key))return invalid();byHex.set(key,p);}

  const palette=[...byHex.values()];
  const fabric=o.fabricHex.toLowerCase(),base=fabric!=='#ffffff'&&o.technology==='plastisol';
  const combinedWhite=base?palette.filter(p=>white(p.rgb)).sort((a,b)=>Math.max(...b.rgb)-Math.max(...a.rgb)||b.coverage-a.coverage)[0]:undefined;
  const coverage=(p:V4Pigment)=>Math.round(Math.max(0,Math.min(100,p.coverage))*100)/100;
  if(!screenTechnologyAllowed(o.technology,fabric))issue('technology','Технология не подходит для выбранной ткани.');else if(o.technology==='discharge')messages.push('Результат вытравки зависит от красителя ткани; ориентиры требуют производственного образца.');
  const book=Array.isArray(o.book)&&o.book.length<=MAX_SCREEN_INK_BOOK?o.book:[];
  const nativeLab=book.some(s=>validLabD50(s?.labD50));
  const names=new Set<string>();const samples:{name:string;hex:string;lab:ReturnType<typeof screenRgbToLab>}[]=[];let invalidBook=false;
  for(const s of book){const name=typeof s?.name==='string'?s.name.trim():'';if(!name||name.length>120||s.cmyk!==undefined||s.labD50!==undefined&&!validLabD50(s.labD50)||typeof s.hex!=='string'||!hexPattern.test(s.hex)||names.has(name.toLowerCase())){invalidBook=true;continue;} names.add(name.toLowerCase());samples.push({name,hex:s.hex.toLowerCase(),lab:s.labD50??(nativeLab?screenRgbToLabD50(rgbFromHex(s.hex)):screenRgbToLab(rgbFromHex(s.hex)))});}
  if(!samples.length||invalidBook)issue('book','Книга печатных красок требует настройки или проверки.');
  const inks:ScreenInk[]=base?[{role:'underbase',sourceHex:'#ffffff',hex:'#ffffff',name:combinedWhite?'Белая подложка и белый цвет':'Белая подложка',deltaE:null,matchPercent:null,coverage:100,...(combinedWhite?{whiteArtwork:{sourceHex:hex(combinedWhite.rgb),coverage:coverage(combinedWhite)}}:{})}]:[];
  const used=new Set<string>();let poorMatch=false,duplicateMatch=false;
  for(const p of palette){if(p===combinedWhite)continue;const sourceHex=hex(p.rgb),lab=nativeLab?screenRgbToLabD50(p.rgb):screenRgbToLab(p.rgb);let nearest:typeof samples[number]|undefined,delta=Infinity;
    for(const s of samples){const d=screenDeltaE2000(lab,s.lab);if(d<delta){nearest=s;delta=d;}}
    if(nearest){poorMatch||=delta>8;duplicateMatch||=used.has(nearest.name);used.add(nearest.name);}
    if(sourceHex===fabric&&!(fabric==='#ffffff'&&white(p.rgb))&&!codes.includes('fabric'))issue('fabric','Нужна проверка непрозрачных участков, совпадающих с тканью.');
    inks.push({role:'ink',sourceHex,hex:nearest?.hex??sourceHex,name:nearest?.name??'Подбор краски',deltaE:nearest?Math.round(delta*100)/100:null,matchPercent:nearest?screenMatchPercent(delta):null,coverage:coverage(p)});
  }
  if(!confirmed)issue('complex','Предварительный цифровой ориентир: число физических форм не подтверждено.');
  else if(inks.length>o.maxForms)issue('form-limit',`Предварительно выделено ${inks.length} форм, лимит оборудования — ${o.maxForms}.`);
  if(poorMatch)messages.push('Для некоторых оттенков нет близкой краски в книге.');
  if(duplicateMatch)messages.push('Раздельные исходные цвета попали в один каталожный образец; подбор уточняется.');
  return {status:codes.length?'manual':'ok',inks,evidence:{modeledCoverage:Math.max(0,Math.min(100,modeledCoverage)),independentSpots:palette.map(p=>hex(p.rgb))},...(codes.length?{reviewCodes:codes,resampleEligible:false}:{}),...(!confirmed?{formCountsUnconfirmed:true as const}:{}),...(messages.length?{reason:messages.join(' ')}:{})};
}
