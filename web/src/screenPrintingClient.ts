import type { Layer, PriceResponse, PrintApplication, Project } from '../../shared/types';
import type { ScreenGroupPlan } from '../../shared/screenPricing';
import { h } from './api';
import { layerApplication, hasScreenLayers } from '../../shared/printApplications';
import type { ScreenEffectVisual } from '../../shared/screenSettings';
import { DTF_NAME } from '../../shared/dtf';
import {screenTonalRoleLabel} from '../../shared/screenTonalLabels';

// Only the public, deliberately small part of the server settings is sent here.
export type ScreenTechnologyId='plastisol'|'water'|'discharge';
export interface ScreenEquipment {widthMm:number;heightMm:number}
export interface ScreenPublicEffect {id:string;label:string;description?:string;enabled:boolean;technologies?:ScreenTechnologyId[];incompatibleWith?:string[];visual?:ScreenEffectVisual;familyId?:string;familyName?:string;variantName?:string;}
export interface ScreenPublicSettings {
  enabled:boolean;
  equipment:ScreenEquipment;
  maxForms:number;
  recommendAboveQty:number;
  minQty?:number;
  technologies:{id:ScreenTechnologyId;label:string;enabled:boolean}[];
  effects?:ScreenPublicEffect[];
}
export interface ScreenRecommendation {price:PriceResponse|null;savingsRub:number|null;eligible:boolean}
export const SCREEN_TECHNIQUE='Шелкография';
export const DEFAULT_SCREEN_EQUIPMENT:ScreenEquipment={widthMm:380,heightMm:480};
export const SCREEN_TECHNOLOGY_LABELS:Record<ScreenTechnologyId,string>={plastisol:'Пластизоль',water:'Водные краски',discharge:'Вытравка'};

type ApplicationState=Pick<Project,'technique'|'screenPrinting'|'layers'>;
/** Turn a legacy per-detail selection into explicit per-print choices before
 * changing the project marker. Never change placement, visibility or artwork. */
export function materializePrintApplications(state:ApplicationState):void {
  const resolved=state.layers.map(layer=>layerApplication(state,layer));
  state.layers.forEach((layer,index)=>{layer.application=resolved[index];});
  updatePrintApplicationMarker(state);
}
export function updatePrintApplicationMarker(state:ApplicationState):void {
  // Call only after all missing choices have been resolved against legacy state.
  const anyScreen=hasScreenLayers(state);
  state.technique=anyScreen?SCREEN_TECHNIQUE:DTF_NAME;
  state.screenPrinting=anyScreen?{}:undefined;
}
/** Apply explicit choices only to the caller's targeted indices, preserving
 * legacy choices on every other layer. Index distinguishes old duplicate IDs. */
export function assignPrintApplications(state:ApplicationState,changes:ReadonlyMap<number,PrintApplication>):void {
  materializePrintApplications(state);
  state.layers.forEach((layer,index)=>{
    const choice=changes.get(index);
    if(choice)layer.application=structuredClone(choice);
  });
  updatePrintApplicationMarker(state);
}

type Shape=Pick<Layer,'width'|'height'|'rotation'>;
/** The press does not rotate. A price format may rotate; the actual equipment axes may not. */
export function screenFitRatio(shape:Shape, equipment:ScreenEquipment):number {
  if(!Number.isFinite(shape.width)||!Number.isFinite(shape.height)||!Number.isFinite(shape.rotation)||shape.width<=0||shape.height<=0)return Infinity;
  const angle=shape.rotation*Math.PI/180;
  const c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
  const w=c*shape.width+s*shape.height,hh=s*shape.width+c*shape.height;
  return Math.max(w/equipment.widthMm,hh/equipment.heightMm);
}
export function screenFits(shape:Shape,equipment:ScreenEquipment):boolean {
  return screenFitRatio(shape,equipment)<=1+1e-8;
}
/** An old design that exceeds a subsequently changed equipment limit must still be editable. */
export function screenResizeAllowed(previous:Shape,next:Shape,equipment:ScreenEquipment):boolean {
  return screenFits(next,equipment)||screenFitRatio(next,equipment)<screenFitRatio(previous,equipment)-1e-8;
}
export function screenInitialFit(shape:Shape,equipment:ScreenEquipment):number|null {
  const maxFactor=1/screenFitRatio(shape,equipment),minFactor=Math.max(1/shape.width,1/shape.height);
  if(!Number.isFinite(minFactor)||minFactor>maxFactor+1e-10)return null;
  return Math.max(Math.min(1,maxFactor),minFactor);
}
export function screenGroupsReady(groups:readonly ScreenGroupPlan[]|undefined,sizes:readonly string[],strict=false):boolean {
  return !!groups?.length&&groups.every(g=>g.hasVisibleArtwork!==undefined&&!!g.formatId&&(!strict||(g.hasVisibleArtwork===true&&g.analysis?.status!=='empty')))&&
    sizes.every(size=>groups.some(g=>g.size===size&&g.hasVisibleArtwork===true&&g.analysis?.status!=='empty'));
}
/** Small order guidance: identical forms can share an actual production run across items. */
export function screenSmallRunWarning(quantity:number, minimum:number, groups:readonly Pick<ScreenGroupPlan,'sharedRunQty'|'quantity'>[]|undefined):boolean {
  if(!Number.isFinite(quantity)||!Number.isFinite(minimum)||quantity<=0||quantity>=minimum)return false;
  return !groups?.length||groups.some(group=>(group.sharedRunQty??group.quantity)<minimum);
}
/** Use only the server's final grouped quote and its physical press limit.
 * A missing/stale quote, hidden print or unrelated manual reason is not an
 * equipment warning. Prefer a selected affected print, then the worst group. */
export function screenFormLimitGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState,maxForms:number,selectedId?:string):ScreenGroupPlan|undefined {
  const valid=(groups??[]).filter(g=>g.hasVisibleArtwork===true&&g.quantity>0&&g.formLimit?.maxForms===maxForms&&
    g.formLimit.estimatedForms>maxForms&&g.layerIndices.length>0&&g.layerIndices.every((i,k)=>{
      const l=state.layers[i];
      return !!l?.visible&&l.id===g.layerIds[k]&&layerApplication(state,l).technique==='screen';
    }));
  const affected=selectedId?valid.filter(g=>g.layerIds.includes(selectedId)):valid;
  return (affected.length?affected:valid).sort((a,b)=>b.formLimit!.estimatedForms-a.formLimit!.estimatedForms)[0];
}
export function screenLimitText(equipment:ScreenEquipment):string {
  return `Максимум для шелкографии: ${equipment.widthMm/10} × ${equipment.heightMm/10} см (ширина × высота с учётом поворота).`;
}
/**
 * A variant remains an independently priced/stored effect ID. Its family is
 * only the customer's grouping. Legacy foil IDs work before config loads,
 * and custom colors are grouped through the server's family metadata.
 */
export function screenEffectFamilyId(effects:readonly ScreenPublicEffect[],id:string):string|undefined {
  return effects.find(effect=>effect.id===id)?.familyId??(id==='foil'||id==='foil-silver'?'foil':undefined);
}
function displayEffect(effect:ScreenPublicEffect):ScreenPublicEffect {
  if(effect.familyId||!(effect.id==='foil'||effect.id==='foil-silver'))return effect;
  return {...effect,familyId:'foil',familyName:'Фольга',variantName:effect.id==='foil'?'Золото':'Серебро'};
}
export type ScreenEffectDisplayGroup={kind:'single';effect:ScreenPublicEffect}|{kind:'family';id:string;name:string;variants:ScreenPublicEffect[]};
/** Preserve server order and any selected historical ID, including disabled
 * variants; do not silently substitute another color after a catalog change. */
export function screenEffectDisplayGroups(catalog:readonly ScreenPublicEffect[],chosen:readonly string[]):ScreenEffectDisplayGroup[] {
  const effects=catalog.filter(effect=>effect.enabled||chosen.includes(effect.id)).map(displayEffect);
  for(const id of chosen)if(!effects.some(e=>e.id===id))effects.push(displayEffect({id,label:id,enabled:false}));
  const groups:ScreenEffectDisplayGroup[]=[];
  const families=new Map<string,Extract<ScreenEffectDisplayGroup,{kind:'family'}>>();
  for(const effect of effects){
    if(!effect.familyId){groups.push({kind:'single',effect});continue;}
    const current=families.get(effect.familyId);
    if(current){current.variants.push(effect);continue;}
    const family={kind:'family' as const,id:effect.familyId,name:effect.familyName??effect.label,variants:[effect]};
    groups.push(family);families.set(family.id,family);
  }
  return groups;
}
/** Remove a family's old variant(s) before checking a replacement. This
 * preserves independently selected other effects, while ensuring only one
 * variant counts as a physical/priced effect. */
export function chooseScreenEffectVariant(catalog:readonly ScreenPublicEffect[],chosen:readonly string[],technology:ScreenTechnologyId,family:string,id?:string):
  {ok:true;effects:string[]}|{ok:false;reason:string} {
  const rest=[...new Set(chosen)].filter(other=>screenEffectFamilyId(catalog,other)!==family);
  if(id===undefined)return {ok:true,effects:rest.sort()};
  if(screenEffectFamilyId(catalog,id)!==family)return {ok:false,reason:'Этот вариант не относится к выбранному спецэффекту.'};
  const reason=screenEffectProblem(catalog,id,technology,rest);
  if(reason)return {ok:false,reason};
  if(rest.length>=16)return {ok:false,reason:'Можно выбрать не более 16 спецэффектов.'};
  return {ok:true,effects:[...rest,id].sort()};
}
/** Check both directions: the admin may mark an incompatibility on either effect. */
export function screenEffectProblem(effects:readonly ScreenPublicEffect[],id:string,technology:ScreenTechnologyId,chosen:readonly string[]):string|null {
  const effect=effects.find(e=>e.id===id);
  if(!effect?.enabled)return 'Эффект недоступен.';
  if(effect.technologies&&!effect.technologies.includes(technology))return 'Несовместим с выбранной краской.';
  const family=screenEffectFamilyId(effects,id);
  if(family&&chosen.some(other=>other!==id&&screenEffectFamilyId(effects,other)===family))return 'Выберите только один цвет или вариант этого спецэффекта.';
  const conflict=chosen.find(other=>other!==id&&(effect.incompatibleWith?.includes(other)||effects.find(e=>e.id===other)?.incompatibleWith?.includes(id)));
  return conflict?'Несовместим с эффектом «'+(effects.find(e=>e.id===conflict)?.label??conflict)+'».':null;
}
const fmt=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});
function swatch(hex:string,label:string) {
  return h('span',{class:'screen-ink-swatch',title:label,'aria-label':label,style:{backgroundColor:/^#[0-9a-f]{6}$/i.test(hex)?hex:'transparent'}});
}
export function screenInkDetails(group:ScreenGroupPlan) {
  const a=group.analysis;
  const node=h('div',{class:'screen-ink-details ym-hide-content'});
  if(!a){node.append(h('div',{class:'muted small-t'},'Анализ красок пока недоступен.'));return node;}
  node.append(h('div',{class:'screen-ink-heading'},h('b',{},a.status==='ok'?`${group.forms??a.inks.length} печатных форм`:'Предварительный подбор'),
    h('span',{class:'muted'},group.technologyName??SCREEN_TECHNOLOGY_LABELS[group.technology]??group.technology)));
  if(a.mode==='tonal')node.append(h('div',{class:'muted small-t'},'Растровое нанесение · предварительный подбор форм'));
  if(group.effectNames?.length)node.append(h('div',{class:'muted small-t'},'Спецэффекты: '+group.effectNames.join(', ')));
  if(a.status!=='ok'||a.reason)node.append(h('div',{class:'warn small-t'},a.reason||'Необходимо согласование с технологом.'));
  for(const ink of a.inks){
    const under=ink.role==='underbase';
    node.append(h('div',{class:'screen-ink-row'},
      h('div',{class:'screen-ink-colors'},under?null:swatch(ink.sourceHex,'Исходный оттенок '+ink.sourceHex),
        under?null:h('span',{class:'muted','aria-hidden':'true'},'→'),swatch(ink.hex,'Образец краски '+ink.hex)),
      h('div',{class:'screen-ink-label'},h('strong',{},under?(ink.name||'Белая подложка'):ink.name||'Смесевая краска'),
        !under&&ink.tonalRole?h('span',{class:'muted small-t'},screenTonalRoleLabel(ink.tonalRole)):null,
        !under&&h('span',{class:'muted small-t'},`${ink.sourceHex.toUpperCase()} → ${ink.hex.toUpperCase()}`)),
      !under&&ink.matchPercent!=null&&h('span',{class:'screen-match',title:ink.deltaE==null?'Приблизительная оценка совпадения':`Оценка совпадения по ΔE: ${fmt(ink.deltaE)}`},`${fmt(ink.matchPercent)}%`)));
  }
  if(a.inks.some(ink=>ink.role==='ink'&&ink.matchPercent!=null))node.append(h('div',{class:'muted small-t'},'Цвета и процент совпадения приблизительные. Реальный оттиск зависит от ткани и красок.'));
  return node;
}
