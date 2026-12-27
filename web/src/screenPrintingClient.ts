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
export interface ScreenPublicEffect {id:string;label:string;description?:string;enabled:boolean;technologies?:ScreenTechnologyId[];incompatibleWith?:string[];visual?:ScreenEffectVisual;}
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
export function screenLimitText(equipment:ScreenEquipment):string {
  return `Максимум для шелкографии: ${equipment.widthMm/10} × ${equipment.heightMm/10} см (ширина × высота с учётом поворота).`;
}
/** Check both directions: the admin may mark an incompatibility on either effect. */
export function screenEffectProblem(effects:readonly ScreenPublicEffect[],id:string,technology:ScreenTechnologyId,chosen:readonly string[]):string|null {
  const effect=effects.find(e=>e.id===id);
  if(!effect?.enabled)return 'Эффект недоступен.';
  if(effect.technologies&&!effect.technologies.includes(technology))return 'Несовместим с выбранной краской.';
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
