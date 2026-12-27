import type { ScreenInkSample } from './screenAnalysis';
import type { ScreenColorEffect, ScreenEffectMode } from './screenColorEffects';
import {validLabD50,validScreenCmyk,screenLabD50ToHex,screenCmykToApproxHex} from './screenColorLab';
export interface ScreenStoredBook {name:string;samples:ScreenInkSample[];referenceOnly:boolean;}
export const MAX_STORED_SCREEN_BOOKS=12;
export const MAX_STORED_SCREEN_COLORS=10000;

export const SCREEN_NAME = 'Шелкография';
export type ScreenTechnology = 'plastisol' | 'water' | 'discharge';
export type ScreenFormatId = 'a4' | 'a3' | 'max';
export interface ScreenFormat {
  id: ScreenFormatId;
  name: string;
  widthMm: number;
  heightMm: number;
  /** Подготовка одной физической формы, руб. */
  setupRub: number;
  /** Строки: условные тарифные цвета (начиная с одного); столбцы: тиражи. */
  rates: number[][];
}
export interface ScreenTechnologySetting {
  id: ScreenTechnology;
  name: string;
  enabled: boolean;
  /** Без испытаний ткани водные/вытравные краски не получают автоматическую цену. */
  autoQuote: boolean;
  tariffExtraColors: number;
}
/** Visual recipe only. All controls are dimensionless (0…1), independent of pricing. */
export const SCREEN_EFFECT_VISUAL_KINDS = ['matte','foil','puff','glitter','glow','fluorescent','metallic','high-density','gel','reflective'] as const;
export type ScreenEffectVisualKind = typeof SCREEN_EFFECT_VISUAL_KINDS[number];
export interface ScreenEffectVisual {
  kind: ScreenEffectVisualKind;
  /** Optional tint for visual simulation, never a production color override. */
  color?: string;
  intensity: number;
  roughness: number;
  /** Preview relief (geometric for puff), not a specified manufacturing thickness. */
  relief: number;
}
export function defaultScreenEffectVisual(id:string):ScreenEffectVisual {
  switch(id){
    case 'foil': case 'foil-gold':return {kind:'foil',color:'#d4af37',intensity:.90,roughness:.16,relief:0};
    case 'foil-silver':return {kind:'foil',color:'#d0d5df',intensity:.90,roughness:.16,relief:0};
    case 'puff':return {kind:'puff',intensity:.85,roughness:.65,relief:.78};
    case 'glitter':return {kind:'glitter',intensity:.85,roughness:.34,relief:.15};
    case 'glow':return {kind:'glow',intensity:.70,roughness:.55,relief:0};
    case 'fluorescent':return {kind:'fluorescent',intensity:.85,roughness:.5,relief:0};
    case 'metallic':return {kind:'metallic',intensity:.78,roughness:.3,relief:0};
    case 'high-density':return {kind:'high-density',intensity:.82,roughness:.45,relief:.9};
    case 'gel':return {kind:'gel',intensity:.85,roughness:.16,relief:.17};
    case 'reflective':return {kind:'reflective',intensity:.9,roughness:.22,relief:0};
    default:return {kind:'matte',intensity:0,roughness:.8,relief:0};
  }
}
export function getScreenEffectVisual(effect:Pick<ScreenEffectSetting,'id'|'visual'>):ScreenEffectVisual {
  return {...(effect.visual??defaultScreenEffectVisual(effect.id))};
}
/** A choice within one effect. IDs are stable selection IDs used by existing projects. */
export type ScreenEffectVariantVisual=Omit<Partial<ScreenEffectVisual>,'color'> & {color?:string|null};
export interface ScreenEffectVariant {
  id:string;
  name:string;
  description?:string;
  enabled?:boolean;
  autoQuote?:boolean;
  tariffExtraColors?:number;
  extraForms?:number;
  perPrintRub?:number;
  percent?:number;
  technologies?:ScreenTechnology[];
  incompatibleWith?:string[];
  incompatibilityScope?:'area'|'print';
  applicationModes?:ScreenEffectMode[];
  mergeReplacementColors?:boolean;
  visual?:ScreenEffectVariantVisual;
}
export interface ScreenEffectSetting {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  autoQuote: boolean;
  /** Максимальная условная надбавка одного из эффектов, не сумма. */
  tariffExtraColors: number;
  /** Дополнительные физические формы, если подтверждены производством. */
  extraForms: number;
  /** Доплата за одно фактическое нанесение на изделие. */
  perPrintRub: number;
  /** Доплата в процентах к переменной цене. */
  percent: number;
  /** Настройки предпросмотра, не влияющие на расчёт и производственные файлы. */
  visual?: ScreenEffectVisual;
  /** Разрешённые типы красок. В прежних настройках отсутствие = все три. */
  technologies?: ScreenTechnology[];
  /** Конфликтующие эффекты: запрет симметричен, независимо от стороны записи. */
  incompatibleWith?: string[];
  /** Распространять явные запреты на весь принт, даже на непересекающиеся цвета. */
  incompatibilityScope?: 'area'|'print';
  /** Разрешённые способы применения к цветовой области. Отсутствие — безопасный профиль эффекта. */
  applicationModes?: ScreenEffectMode[];
  /** При замене разных красок одним фиксированным материалом используем общую форму;
   * для оттеночных красок сохраняем отдельные формы. */
  mergeReplacementColors?: boolean;
  /** Цветовые варианты одного спецэффекта; цены по умолчанию наследуются. */
  variants?:ScreenEffectVariant[];
}
export interface ScreenPrintingSettings {
  /** @deprecated Legacy field retained in saved settings; availability is per product. */
  enabled: boolean;
  /** Книга реальных образцов красок поставляется администратором. */
  book: ScreenInkSample[];
  /** Active matching book; other books are admin-only and never merged implicitly. */
  bookName?: string;
  savedBooks?: ScreenStoredBook[];
  maxForms: number;
  equipment: {widthMm:number; heightMm:number};
  formats: ScreenFormat[];
  quantityTiers: number[];
  hoodieMultiplier: number;
  minQty: number;
  minOrderRub: number;
  minRateMultiplier: number;
  recommendAboveQty: number;
  recommendMinSavingsRub: number;
  technologies: ScreenTechnologySetting[];
  effects: ScreenEffectSetting[];
}

export const SCREEN_EFFECT_MODES: readonly ScreenEffectMode[]=['modify','replace','overlay'];
export const SCREEN_EFFECT_MODE_LABELS:Record<ScreenEffectMode,string>={
  modify:'Добавка к краске',replace:'Вместо краски',overlay:'Поверх краски',
};
/** Profiles are defaults, not universal ink-chemistry guarantees. Admin settings
 * are authoritative; old whole-print effect pricing is unaffected. */
export function screenEffectModes(effect:Pick<ScreenEffectSetting,'id'|'applicationModes'> & {familyId?:string}):ScreenEffectMode[]{
  if(effect.applicationModes!==undefined)return [...effect.applicationModes];
  switch(effect.familyId??effect.id){
    case 'puff':return ['modify'];
    case 'foil':case 'foil-gold':case 'foil-silver':case 'fluorescent':case 'metallic':return ['replace'];
    case 'glitter':return ['overlay','replace'];
    case 'reflective':return ['replace','overlay'];
    case 'high-density':return ['modify','overlay'];
    default:return ['overlay'];
  }
}
export function screenEffectMergeReplacement(effect:Pick<ScreenEffectSetting,'id'|'mergeReplacementColors'> & {familyId?:string}):boolean{
  if(effect.mergeReplacementColors!==undefined)return effect.mergeReplacementColors;
  return ['foil','foil-gold','foil-silver','reflective'].includes(effect.familyId??effect.id);
}

/** A garment gets one heat-press foil material; ordinary inks and the same
 * foil on separate regions remain valid. Stable legacy IDs work even before
 * the public catalog loads, while custom choices are recognized by family. */
export type FoilEffectReference={id:string;familyId?:string};
export function isFoilEffect(id:string,catalog?:readonly FoilEffectReference[]):boolean{
  return id==='foil'||id==='foil-gold'||id==='foil-silver'||!!catalog?.some(effect=>effect.id===id&&effect.familyId==='foil');
}
export const FOIL_COLOR_CONFLICT='На одном изделии можно использовать только один цвет фольги. Разные варианты фольги несовместимы из-за дополнительного нагрева.';
export function foilColorConflict(effectIds:readonly string[],catalog?:readonly FoilEffectReference[]):string|undefined {
  return new Set(effectIds.filter(id=>isFoilEffect(id,catalog))).size>1?FOIL_COLOR_CONFLICT:undefined;
}

export type ScreenEffectChoice=Omit<ScreenEffectSetting,'variants'> & {familyId?:string;familyName?:string;variantName?:string};
export function screenEffectChoices(settings:Pick<ScreenPrintingSettings,'effects'>):ScreenEffectChoice[] {
  return settings.effects.flatMap(effect=>{
    const {variants,...base}=effect;
    if(!variants?.length)return [base];
    return variants.map(variant=>{
      const {id,name,description,visual,enabled,...overrides}=variant;
      const {color,...visualOverrides}=visual??{};
      const effectiveVisual={...getScreenEffectVisual(base),...visualOverrides};
      if(color===null)delete effectiveVisual.color;
      else if(color!==undefined)effectiveVisual.color=color;
      return {...base,...overrides,id,name:`${base.name} · ${name}`,description:description??base.description,
        enabled:base.enabled&&enabled!==false,visual:effectiveVisual,
        familyId:base.id,familyName:base.name,variantName:name};
    });
  });
}
export function screenEffectChoice(settings:Pick<ScreenPrintingSettings,'effects'>,id:string):ScreenEffectChoice|undefined {
  return screenEffectChoices(settings).find(effect=>effect.id===id);
}

/** Совместимость с проверенным действующим калькулятором Custom Merch. */
export function defaultScreenSettings(): ScreenPrintingSettings {
  return {
    enabled:false, book:[], maxForms:6, equipment:{widthMm:380,heightMm:480},
    quantityTiers:[50,100,200,300,500,1000,3000], hoodieMultiplier:1.5,
    minQty:50,minOrderRub:4000,minRateMultiplier:150,recommendAboveQty:50,recommendMinSavingsRub:0,
    formats:[
      {id:'a4',name:'А4',widthMm:210,heightMm:300,setupRub:750,rates:[
        [77,51,44,34,33,28,28],[117,72,62,52,50,42,39],[138,108,80,68,64,53,47],
        [161,133,95,84,78,66,57],[183,157,114,100,94,77,67],[204,183,132,116,108,89,77]]},
      {id:'a3',name:'А3',widthMm:280,heightMm:410,setupRub:750,rates:[
        [95,64,53,48,43,39,35],[143,99,74,67,59,52,47],[163,123,90,83,75,62,57],
        [185,146,108,99,89,77,67],[206,172,125,114,103,87,77],[229,196,142,130,118,100,87]]},
      {id:'max',name:'Макс.',widthMm:380,heightMm:480,setupRub:2750,rates:[
        [125,77,68,61,57,53,48],[167,112,91,79,77,68,59],[193,136,110,96,91,79,70],
        [217,162,127,111,109,91,83],[248,186,146,124,113,103,94],[270,213,165,140,139,116,105]]},
    ],
    technologies:[
      {id:'plastisol',name:'Пластизоль',enabled:true,autoQuote:true,tariffExtraColors:0},
      {id:'water',name:'Водные краски',enabled:true,autoQuote:false,tariffExtraColors:1},
      {id:'discharge',name:'Вытравка',enabled:true,autoQuote:false,tariffExtraColors:1},
    ],
    // Не обещаем автоматическую цену до настройки и подтверждения администратором.
    effects:[
      ['puff','Пафф','Вспененный объёмный принт'], ['glitter','Глиттер','Мерцающие частицы'],
      ['glow','Люминофор','Свечение в темноте'], ['foil','Фольга','Металлическая отражающая поверхность'],
      ['fluorescent','Флуоресцентные краски','Кислотные оттенки исходных цветов при освещении'], ['metallic','Металлик','Металлический блеск'],
      ['high-density','Объёмная печать','Выраженный рельеф'], ['gel','Гель','Глянцевая поверхность'],
      ['reflective','Светоотражение','Отражение направленного света'],
    ].map(([id,name,description])=>({id,name,description,enabled:true,autoQuote:false,tariffExtraColors:1,extraForms:0,perPrintRub:0,percent:0,technologies:['plastisol','water','discharge'],incompatibleWith:[],visual:defaultScreenEffectVisual(id),...(id==='foil'?{variants:[{id:'foil',name:'Золото'},{id:'foil-silver',name:'Серебро',visual:{color:'#d0d5df'}}]}:{})})),
  };
}

const object=(o:unknown):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o);
const HEX=/^#[0-9a-f]{6}$/i;
const idPattern=/^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Строгий разбор: не принимаем частичные прайсы, NaN, неизвестные формы и молчаливые подстановки. */
export function parseScreenSettings(raw:unknown): {ok:true;settings:ScreenPrintingSettings}|{ok:false;errors:string[]} {
  const errors:string[]=[];
  const fail=(message:string)=>{if(errors.length<50)errors.push(message);};
  const o=object(raw)?raw:{};
  const number=(v:unknown,label:string,min:number,max:number,integer=false):number=>{
    if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max||(integer&&!Number.isInteger(v))) {fail(`${label}: число от ${min} до ${max}${integer?', целое':''}.`);return min;}
    return v;
  };
  const rub=(v:unknown,label:string,min=0)=>{
    const n=number(v,label,min,1_000_000);
    if(Math.abs(Math.round(n*100)-n*100)>1e-6)fail(`${label}: не более двух знаков после запятой.`);
    return Math.round(n*100)/100;
  };
  const label=(v:unknown,field:string,max:number,allowEmpty=false):string=>{
    if(typeof v!=='string'||(!allowEmpty&&!v.trim())||v.length>max||/[\u0000-\u001f\u007f]/.test(v)) {fail(`${field}: ${allowEmpty?'не более':'от 1 до'} ${max} символов.`);return '';}
    return v.trim();
  };
  const flag=(v:unknown,field:string):boolean=>{if(typeof v!=='boolean')fail(`${field}: укажите да или нет.`);return v===true;};
  const enabled=o.enabled===undefined?false:flag(o.enabled,'Устаревший флаг шелкографии');
  const maxForms=number(o.maxForms,'Максимум форм',1,12,true);
  const eq=object(o.equipment)?o.equipment:{};
  const equipment={widthMm:number(eq.widthMm,'Ширина оборудования, мм',1,3000),heightMm:number(eq.heightMm,'Высота оборудования, мм',1,3000)};
  const quantityTiers=Array.isArray(o.quantityTiers)&&o.quantityTiers.length>=1&&o.quantityTiers.length<=12
    ? o.quantityTiers.map((q,i)=>number(q,`Тираж ${i+1}`,1,100000,true)) : (fail('Нужно от 1 до 12 ступеней тиража.'), []);
  if(quantityTiers.some((q,i)=>i>0&&q<=quantityTiers[i-1]))fail('Ступени тиража должны строго возрастать.');
  const formatIds:ScreenFormatId[]=['a4','a3','max'];
  const formatList=Array.isArray(o.formats)&&o.formats.length===3?o.formats:(fail('Нужны три формата: А4, А3, максимальный.'),[]);
  const formats:ScreenFormat[]=formatIds.flatMap(id=>{
    const matching=formatList.filter(v=>object(v)&&v.id===id);
    if(matching.length!==1){fail(`Формат ${id} должен быть указан один раз.`);return [];}
    const f=matching[0] as Record<string,unknown>;
    const name=label(f.name,`Название формата ${id}`,40);
    const widthMm=number(f.widthMm,`${name} ширина, мм`,1,3000),heightMm=number(f.heightMm,`${name} высота, мм`,1,3000);
    if(!((widthMm<=equipment.widthMm&&heightMm<=equipment.heightMm)||(heightMm<=equipment.widthMm&&widthMm<=equipment.heightMm)))fail(`Формат ${name} не помещается на оборудовании.`);
    const rates=Array.isArray(f.rates)&&f.rates.length>=maxForms&&f.rates.length<=12
      ? f.rates.map((row,i)=>Array.isArray(row)&&row.length===quantityTiers.length
        ? row.map((v,j)=>rub(v,`${name}, ${i+1} цв., тираж ${quantityTiers[j]}`,0.01))
        : (fail(`${name}: заполните все ставки для ${i+1} цветов.`),[]))
      : (fail(`${name}: укажите не менее ${maxForms} строк тарифных цветов (максимум 12).`),[]);
    return [{id,name,widthMm,heightMm,setupRub:rub(f.setupRub,`Подготовка ${name}`),rates}];
  });
  for(let i=1;i<formats.length;i++){
    const a=formats[i-1],b=formats[i];
    if(Math.min(a.widthMm,a.heightMm)>Math.min(b.widthMm,b.heightMm)||Math.max(a.widthMm,a.heightMm)>Math.max(b.widthMm,b.heightMm)||a.widthMm*a.heightMm>=b.widthMm*b.heightMm)fail('Форматы должны строго возрастать и вмещать предыдущие форматы.');
    if(a.rates.length!==b.rates.length)fail('У всех форматов должно быть одинаковое число строк тарифа.');
  }
  const parseBook=(raw:unknown,referenceOnly:boolean):ScreenInkSample[]=>{
    const list=Array.isArray(raw)&&raw.length<=5000?raw:(fail('Допускается до 5000 образцов в книге.'),[]);
    const names=new Set<string>();
    return list.map((raw,i)=>{
      const v=object(raw)?raw:{};
      const name=label(v.name,`Название краски ${i+1}`,100);
      if(names.has(name.toLocaleLowerCase('ru')))fail(`Название краски повторяется: ${name}.`);
      names.add(name.toLocaleLowerCase('ru'));
      const hex=typeof v.hex==='string'&&HEX.test(v.hex)?v.hex.toLowerCase():(fail(`Краска ${i+1}: нужен HEX #RRGGBB.`),'#000000');
      const sample:ScreenInkSample={name,hex};
      if(v.labD50!==undefined){if(validLabD50(v.labD50)&&v.cmyk===undefined){sample.labD50=v.labD50;sample.hex=screenLabD50ToHex(v.labD50);}else fail(`Краска ${i+1}: недопустимый Lab D50.`);}
      if(v.cmyk!==undefined){if(referenceOnly&&validScreenCmyk(v.cmyk)&&v.labD50===undefined){sample.cmyk=v.cmyk;sample.hex=screenCmykToApproxHex(v.cmyk);}else fail(`Краска ${i+1}: CMYK допускается только в справочной книге.`);}
      return sample;
    });
  };
  const book=parseBook(o.book,false);
  const bookName=o.bookName===undefined?undefined:label(o.bookName,'Название активной книги',100);
  const archiveRaw=o.savedBooks===undefined?[]:o.savedBooks;
  const archiveList=Array.isArray(archiveRaw)&&archiveRaw.length<=MAX_STORED_SCREEN_BOOKS?archiveRaw:(fail('Допускается до 12 дополнительных книг.'),[]);
  const bookNames=new Set<string>();if(book.length)bookNames.add((bookName??'Текущая книга').toLocaleLowerCase('ru'));
  const savedBooks:ScreenStoredBook[]=archiveList.map((raw,i)=>{
    const v=object(raw)?raw:{};const name=label(v.name,`Название книги ${i+1}`,100),referenceOnly=flag(v.referenceOnly,`${name}: справочная книга`);
    const key=name.toLocaleLowerCase('ru');if(bookNames.has(key))fail(`Книга с таким названием уже существует: ${name}.`);bookNames.add(key);
    return {name,samples:parseBook(v.samples,referenceOnly),referenceOnly};
  });
  if(book.length+savedBooks.reduce((n,b)=>n+b.samples.length,0)>MAX_STORED_SCREEN_COLORS)fail('Суммарно допускается до 10 000 цветов во всех книгах.');
  if(new TextEncoder().encode(JSON.stringify({book,savedBooks,bookName})).length>850*1024)fail('Общий размер книг превышает 850 КБ. Удалите неиспользуемую книгу.');
  const techIds:ScreenTechnology[]=['plastisol','water','discharge'];
  const techList=Array.isArray(o.technologies)&&o.technologies.length===3?o.technologies:(fail('Нужно указать все три типа красок.'),[]);
  const technologies:ScreenTechnologySetting[]=techIds.flatMap(id=>{
    const matches=techList.filter(v=>object(v)&&v.id===id);
    if(matches.length!==1){fail(`Тип краски ${id} должен быть указан один раз.`);return [];}
    const v=matches[0] as Record<string,unknown>;
    const name=label(v.name,`Название ${id}`,80);
    return [{id,name,enabled:flag(v.enabled,`${name}: доступность`),autoQuote:flag(v.autoQuote,`${name}: авторасчёт`),tariffExtraColors:number(v.tariffExtraColors,`${name}: условная надбавка`,0,12,true)}];
  });
  const effectList=Array.isArray(o.effects)&&o.effects.length<=40?o.effects:(fail('Допускается до 40 эффектов.'),[]);
  const parentIds=new Set<string>();
  const variantIds=new Set<string>();
  const effectId=(raw:unknown,name:string)=>typeof raw==='string'&&idPattern.test(raw)?raw:(fail(`${name}: неверный идентификатор.`),'');
  const techChoice=(raw:unknown,name:string):ScreenTechnology[]=>Array.isArray(raw)&&raw.length>0&&raw.length<=techIds.length&&
    raw.every(t=>techIds.includes(t as ScreenTechnology))&&new Set(raw).size===raw.length
      ? techIds.filter(t=>raw.includes(t)) : (fail(`${name}: выберите хотя бы один допустимый тип краски без повторов.`),[]);
  const conflictChoice=(raw:unknown,name:string,id:string):string[]=>Array.isArray(raw)&&raw.length<=79&&raw.every(t=>typeof t==='string'&&idPattern.test(t)&&t!==id)&&new Set(raw).size===raw.length
      ? [...raw].sort() as string[] : (fail(`${name}: укажите уникальные идентификаторы несовместимых эффектов, исключая сам эффект.`),[]);
  const scopeChoice=(raw:unknown,name:string):'area'|'print'=>raw==='area'||raw==='print'?raw:(fail(`${name}: область запрета — цветовая область или весь принт.`),'area');
  const modeChoice=(raw:unknown,name:string):ScreenEffectMode[]=>Array.isArray(raw)&&raw.length>0&&raw.length<=SCREEN_EFFECT_MODES.length&&
    raw.every(m=>SCREEN_EFFECT_MODES.includes(m as ScreenEffectMode))&&new Set(raw).size===raw.length
      ? [...raw] as ScreenEffectMode[] : (fail(`${name}: выберите хотя бы один способ нанесения без повторов.`),[]);
  const visualChoice=(raw:unknown,name:string,partial:boolean):ScreenEffectVariantVisual=>{
    if(!object(raw)||Object.keys(raw).some(k=>!['kind','color','intensity','roughness','relief'].includes(k))){fail(`${name}: неверные параметры 3D.`);return {};}
    const v:ScreenEffectVariantVisual={};
    if(raw.kind!==undefined||!partial)v.kind=SCREEN_EFFECT_VISUAL_KINDS.includes(raw.kind as ScreenEffectVisualKind)?raw.kind as ScreenEffectVisualKind:(fail(`${name}: неизвестный вид 3D-эффекта.`),'matte');
    if(raw.color!==undefined){if(raw.color===null&&partial)v.color=null;else if(typeof raw.color==='string'&&HEX.test(raw.color))v.color=raw.color.toLowerCase();else fail(`${name}: цвет эффекта должен иметь вид #RRGGBB.`);}
    if(raw.intensity!==undefined||!partial)v.intensity=number(raw.intensity,`${name}: интенсивность 3D`,0,1);
    if(raw.roughness!==undefined||!partial)v.roughness=number(raw.roughness,`${name}: шероховатость 3D`,0,1);
    if(raw.relief!==undefined||!partial)v.relief=number(raw.relief,`${name}: рельеф 3D`,0,1);
    return v;
  };
  const effects:ScreenEffectSetting[]=effectList.map((raw,i)=>{
    const v=object(raw)?raw:{};
    const id=effectId(v.id,`Эффект ${i+1}`);
    if(parentIds.has(id))fail(`Идентификатор эффекта повторяется: ${id}.`);
    parentIds.add(id);
    const name=label(v.name,`Эффект ${i+1}`,80);
    const allowedTech=techChoice(v.technologies===undefined?techIds:v.technologies,name);
    const conflicts=conflictChoice(v.incompatibleWith===undefined?[]:v.incompatibleWith,name,id);
    const visual=v.visual===undefined?defaultScreenEffectVisual(id):{...defaultScreenEffectVisual(id),...visualChoice(v.visual,name,false)} as ScreenEffectVisual;
    // A color omitted from a complete visual recipe means use artwork color.
    if(v.visual!==undefined&&object(v.visual)&&v.visual.color===undefined)delete visual.color;
    const variants:ScreenEffectVariant[]|undefined=v.variants===undefined?undefined:
      Array.isArray(v.variants)&&v.variants.length>0&&v.variants.length<=24?v.variants.map((raw,index)=>{
        const vv=object(raw)?raw:{};
        if(!object(raw)||Object.keys(vv).some(k=>!['id','name','description','enabled','autoQuote','tariffExtraColors','extraForms','perPrintRub','percent','technologies','incompatibleWith','incompatibilityScope','applicationModes','mergeReplacementColors','visual'].includes(k)))fail(`${name}: неверный цветовой вариант ${index+1}.`);
        const variantId=effectId(vv.id,`${name} вариант ${index+1}`);
        if(variantIds.has(variantId))fail(`Идентификатор варианта повторяется: ${variantId}.`);variantIds.add(variantId);
        const title=label(vv.name,`${name}: название варианта ${index+1}`,80);
        return {id:variantId,name:title,...(vv.description===undefined?{}:{description:label(vv.description,`${title}: описание`,300,true)}),
          ...(vv.enabled===undefined?{}:{enabled:flag(vv.enabled,`${title}: доступность`)}),
          ...(vv.autoQuote===undefined?{}:{autoQuote:flag(vv.autoQuote,`${title}: авторасчёт`)}),
          ...(vv.tariffExtraColors===undefined?{}:{tariffExtraColors:number(vv.tariffExtraColors,`${title}: условная надбавка`,0,12,true)}),
          ...(vv.extraForms===undefined?{}:{extraForms:number(vv.extraForms,`${title}: дополнительные формы`,0,12,true)}),
          ...(vv.perPrintRub===undefined?{}:{perPrintRub:rub(vv.perPrintRub,`${title}: доплата`)}),
          ...(vv.percent===undefined?{}:{percent:number(vv.percent,`${title}: процент`,0,1000)}),
          ...(vv.technologies===undefined?{}:{technologies:techChoice(vv.technologies,title)}),
          ...(vv.incompatibleWith===undefined?{}:{incompatibleWith:conflictChoice(vv.incompatibleWith,title,variantId)}),
          ...(vv.incompatibilityScope===undefined?{}:{incompatibilityScope:scopeChoice(vv.incompatibilityScope,title)}),
          ...(vv.applicationModes===undefined?{}:{applicationModes:modeChoice(vv.applicationModes,title)}),
          ...(vv.mergeReplacementColors===undefined?{}:{mergeReplacementColors:flag(vv.mergeReplacementColors,`${title}: объединение форм при замене`)}),
          ...(vv.visual===undefined?{}:{visual:visualChoice(vv.visual,title,true)})};
      }):(fail(`${name}: можно задать от 1 до 24 вариантов цвета.`),[]);
    if(variants){
      if(!variants.some(variant=>variant.id===id))fail(`${name}: сохраните обязательный основной вариант.`);
      if(new Set(variants.map(variant=>variant.name.toLocaleLowerCase('ru'))).size!==variants.length)fail(`${name}: названия вариантов не должны повторяться.`);
    }
    return {id,name,visual,technologies:allowedTech,incompatibleWith:conflicts,description:label(v.description,`${name}: описание`,300,true),enabled:flag(v.enabled,`${name}: доступность`),autoQuote:flag(v.autoQuote,`${name}: авторасчёт`),
      ...(v.incompatibilityScope===undefined?{}:{incompatibilityScope:scopeChoice(v.incompatibilityScope,name)}),
      ...(v.applicationModes===undefined?{}:{applicationModes:modeChoice(v.applicationModes,name)}),
      ...(v.mergeReplacementColors===undefined?{}:{mergeReplacementColors:flag(v.mergeReplacementColors,`${name}: объединение форм при замене`)}),
      tariffExtraColors:number(v.tariffExtraColors,`${name}: условная надбавка`,0,12,true),extraForms:number(v.extraForms,`${name}: дополнительные формы`,0,12,true),perPrintRub:rub(v.perPrintRub,`${name}: доплата`),percent:number(v.percent,`${name}: процент`,0,1000),...(variants?{variants}:{})};
  });
  // Consolidate former independent foil entries, preserving selection IDs, prices,
  // enabled flags, technology compatibility and custom visual parameters.
  let foil=effects.find(e=>e.id==='foil');
  const silver=effects.find(e=>e.id==='foil-silver');
  if(silver&&foil?.variants)fail('Фольга уже содержит цветовые варианты; повторный отдельный эффект «foil-silver» недопустим.');
  if((foil&&!foil.variants)||(!foil&&silver)){
    const original=foil;
    if(!foil&&silver){
      foil={...silver,id:'foil',name:'Фольга',visual:defaultScreenEffectVisual('foil'),enabled:silver.enabled,incompatibleWith:[]};
      effects.splice(effects.indexOf(silver),0,foil);
    }
    if(foil){
      const base=foil;
      const defaultGold=!original||original.name==='Фольга'||original.name.toLocaleLowerCase('ru')==='фольга · золото';
      const originalLabel=base.name;
      base.name='Фольга';
      base.description=original?.description==='Золотистая отражающая поверхность'?'Металлическая отражающая поверхность':base.description;
      const familyIds=new Set(['foil','foil-silver']);
      // Internal family exclusions are automatic; preserve only outside-family conflicts.
      base.incompatibleWith=base.incompatibleWith?.filter(id=>!familyIds.has(id));
      base.variants=[{id:'foil',name:defaultGold?'Золото':originalLabel,...(!original||!original.enabled?{enabled:false}:{})}];
      if(silver){
        if(silver.variants)fail('Устаревший отдельный эффект «foil-silver» не может содержать вложенные варианты.');
        const different=<K extends 'autoQuote'|'tariffExtraColors'|'extraForms'|'perPrintRub'|'percent'|'technologies'|'incompatibleWith'>(key:K,value:ScreenEffectSetting[K])=>
          JSON.stringify(value)!==JSON.stringify(base[key])?{[key]:value}:{};
        const silverVisual=getScreenEffectVisual(silver),baseVisual=getScreenEffectVisual(base);
        const visual:ScreenEffectVariantVisual={};
        for(const key of ['kind','intensity','roughness','relief'] as const)if(silverVisual[key]!==baseVisual[key])Object.assign(visual,{[key]:silverVisual[key]});
        if(silverVisual.color!==baseVisual.color)visual.color=silverVisual.color??null;
        let title=silver.name.toLocaleLowerCase('ru')==='фольга · серебро'?'Серебро':silver.name;
        if(title.toLocaleLowerCase('ru')===base.variants[0].name.toLocaleLowerCase('ru'))title=title.slice(0,68)+' · серебро';
        base.variants.push({id:'foil-silver',name:title,description:silver.description,enabled:silver.enabled,
          ...different('autoQuote',silver.autoQuote),...different('tariffExtraColors',silver.tariffExtraColors),...different('extraForms',silver.extraForms),
          ...different('perPrintRub',silver.perPrintRub),...different('percent',silver.percent),...different('technologies',silver.technologies),
          ...different('incompatibleWith',silver.incompatibleWith?.filter(id=>!familyIds.has(id))),
          ...((silver.incompatibilityScope??'area')!==(base.incompatibilityScope??'area')?{incompatibilityScope:silver.incompatibilityScope??'area'}:{}),
          ...(JSON.stringify(screenEffectModes(silver))!==JSON.stringify(screenEffectModes(base))?{applicationModes:screenEffectModes(silver)}:{}),
          ...(screenEffectMergeReplacement(silver)!==screenEffectMergeReplacement(base)?{mergeReplacementColors:screenEffectMergeReplacement(silver)}:{}),visual});
        base.enabled=base.enabled||silver.enabled;
        effects.splice(effects.indexOf(silver),1);
      }else if(effectList.some(raw=>object(raw)&&raw.id==='foil'&&raw.visual===undefined)){
        base.variants.push({id:'foil-silver',name:'Серебро',autoQuote:false,visual:{color:'#d0d5df'}});
      }
    }
  }
  const choiceIds=new Set<string>();
  for(const choice of screenEffectChoices({effects})){
    if(choiceIds.has(choice.id))fail(`Идентификатор варианта/эффекта повторяется: ${choice.id}.`);
    choiceIds.add(choice.id);
  }
  if(choiceIds.size>80)fail('Допускается до 80 вариантов спецэффектов.');
  for(const effect of effects){
    if(effect.incompatibleWith?.some(id=>!choiceIds.has(id)))fail(`${effect.name}: указан неизвестный несовместимый эффект.`);
    for(const variant of effect.variants??[])if(variant.incompatibleWith?.some(id=>!choiceIds.has(id)))fail(`${variant.name}: указан неизвестный несовместимый эффект.`);
  }
  const settings:ScreenPrintingSettings={enabled,book,...(bookName?{bookName}:{}),...(savedBooks.length?{savedBooks}:{}),maxForms,equipment,formats,quantityTiers,
    hoodieMultiplier:number(o.hoodieMultiplier,'Коэффициент толстовок',1,10),minQty:number(o.minQty,'Порог минимального тиража',1,100000,true),
    minOrderRub:rub(o.minOrderRub,'Минимальная стоимость'),minRateMultiplier:number(o.minRateMultiplier,'Коэффициент минимального тарифа',0,100000),
    recommendAboveQty:number(o.recommendAboveQty,'Рекомендовать при тираже более',0,100000,true),recommendMinSavingsRub:rub(o.recommendMinSavingsRub,'Минимальная выгода'),technologies,effects};
  return errors.length?{ok:false,errors}:{ok:true,settings};
}

/** Проверка активного сочетания: запрет пары действует в обоих направлениях.
 * Отключённые эффекты не могут попасть в новые расчёты; сохранённые правила
 * конфликтов остаются в каталоге, чтобы корректно восстановить эффект позже.
 */
export function effectCompatibility(settings:Pick<ScreenPrintingSettings,'effects'>,technology:ScreenTechnology,effectIds:readonly string[]):string|undefined {
  const selected:ScreenEffectChoice[]=[];
  const choices=screenEffectChoices(settings);
  const foilProblem=foilColorConflict(effectIds,choices);if(foilProblem)return foilProblem;
  for(const id of new Set(effectIds)){
    const effect=choices.find(e=>e.id===id);
    if(!effect||!effect.enabled)return `Эффект «${effect?.name??id}» недоступен.`;
    if(effect.technologies&&!effect.technologies.includes(technology))return `Эффект «${effect.name}» несовместим с выбранным типом краски.`;
    for(const other of selected)if((effect.familyId!==undefined&&effect.familyId===other.familyId)||effect.incompatibleWith?.includes(other.id)||other.incompatibleWith?.includes(effect.id))return `Эффекты «${other.name}» и «${effect.name}» несовместимы.`;
    selected.push(effect);
  }
}

/** Validate declared color scopes. Recheck using the *resolved* source colors
 * after the artwork is analysed, because nearby stale selectors can resolve to
 * the same real ink. Different disjoint areas may use incompatible finishes. */
export function scopedEffectCompatibility(settings:Pick<ScreenPrintingSettings,'effects'>,technology:ScreenTechnology,
  legacyEffectIds:readonly string[],assignments:readonly ScreenColorEffect[]):string|undefined {
  return scopedEffectChoiceCompatibility(screenEffectChoices(settings),technology,legacyEffectIds,assignments);
}
/** The same validation for the API's flat catalog, without a second variant
 * expansion. The UI can use it without receiving internal tariff fields. */
export type ScopedEffectChoice=Pick<ScreenEffectChoice,'id'|'name'|'enabled'|'technologies'|'incompatibleWith'|'incompatibilityScope'|'familyId'|'applicationModes'>;
export function scopedEffectChoiceCompatibility(catalog:readonly ScopedEffectChoice[],technology:ScreenTechnology,
  legacyEffectIds:readonly string[],assignments:readonly ScreenColorEffect[]):string|undefined {
  const chosenIds=[...legacyEffectIds,...assignments.filter(a=>a.colors===undefined||a.colors.length>0).map(a=>a.effectId)];
  const foilProblem=foilColorConflict(chosenIds,catalog);if(foilProblem)return foilProblem;
  const selected:{effect:ScopedEffectChoice;application?:ScreenColorEffect}[]=[];
  const explicitConflict=(a:ScopedEffectChoice,b:ScopedEffectChoice)=>a.incompatibleWith?.includes(b.id)||b.incompatibleWith?.includes(a.id);
  const conflicts=(a:ScopedEffectChoice,b:ScopedEffectChoice)=>(a.familyId!==undefined&&a.familyId===b.familyId)||explicitConflict(a,b);
  for(const id of new Set(legacyEffectIds)){
    const effect=catalog.find(e=>e.id===id);
    if(!effect?.enabled)return `Эффект «${effect?.name??id}» недоступен.`;
    if(effect.technologies&&!effect.technologies.includes(technology))return `Эффект «${effect.name}» несовместим с выбранным типом краски.`;
    for(const {effect:other} of selected)if(conflicts(effect,other))return `Эффекты «${other.name}» и «${effect.name}» несовместимы.`;
    selected.push({effect});
  }
  for(const application of assignments){
    const effect=catalog.find(e=>e.id===application.effectId);
    if(!effect?.enabled)return `Эффект «${effect?.name??application.effectId}» недоступен.`;
    if(effect.technologies&&!effect.technologies.includes(technology))return `Эффект «${effect.name}» несовместим с выбранным типом краски.`;
    if(!screenEffectModes(effect).includes(application.mode))return `Способ нанесения «${effect.name}» недоступен.`;
    if(application.colors!==undefined&&(!Array.isArray(application.colors)||!application.colors.length||application.colors.some(c=>typeof c!=='string'||!HEX.test(c))))
      return `Для эффекта «${effect.name}» выберите хотя бы один исходный цвет.`;
    const targets=application.colors?.map(c=>c.toLowerCase());
    for(const {effect:other,application:otherApplication} of selected){
      const otherTargets=otherApplication?.colors?.map(c=>c.toLowerCase());
      // Explicit production conflicts may apply across disjoint color masks.
      // Other material families remain area-level; foil was checked garment-wide above.
      if((effect.incompatibilityScope==='print'||other.incompatibilityScope==='print')&&explicitConflict(effect,other))
        return `Эффекты «${other.name}» и «${effect.name}» нельзя совмещать в одном принте.`;
      if(targets&&otherTargets&&!targets.some(c=>otherTargets.includes(c)))continue;
      if(other.id===effect.id)return `Эффект «${effect.name}» назначен несколько раз на одну область.`;
      if(conflicts(effect,other))
        return `Эффекты «${other.name}» и «${effect.name}» несовместимы в одной цветовой области.`;
      // Each visible source ink can have one choice of replacement. Modifying
      // an ink that is already replaced with an unrelated recipe is also not a
      // supported automatic recipe. Independent overlays remain catalog-controlled.
      if(otherApplication&&application.mode!=='overlay'&&otherApplication.mode!=='overlay'&&
        (application.mode==='replace'||otherApplication.mode==='replace'))
        return `Нельзя заменить и одновременно изменить одну краску несколькими эффектами («${other.name}», «${effect.name}»).`;
    }
    selected.push({effect,application});
  }
}
