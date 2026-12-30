import type { Layer, PriceResponse, PrintApplication, Project } from '../../shared/types';
import type { ScreenGroupPlan } from '../../shared/screenPricing';
import { h } from './api';
import { layerApplication, hasScreenLayers } from '../../shared/printApplications';
import { SCREEN_EFFECT_MODE_LABELS, scopedEffectChoiceCompatibility, type ScreenEffectVisual } from '../../shared/screenSettings';
import { normalizedColorEffects, resolveScreenColorTargets, screenInkColors, isFluorescentSourceColor, type ScreenColorEffect, type ScreenEffectMode } from '../../shared/screenColorEffects';
import type { ScreenInk } from '../../shared/screenAnalysis';
import { DTF_NAME } from '../../shared/dtf';
import {screenTonalRoleLabel} from '../../shared/screenTonalLabels';

// Only the public, deliberately small part of the server settings is sent here.
export type ScreenTechnologyId='plastisol'|'water'|'discharge';
export interface ScreenEquipment {widthMm:number;heightMm:number}
export interface ScreenPublicEffect {id:string;label:string;description?:string;enabled:boolean;technologies?:ScreenTechnologyId[];incompatibleWith?:string[];visual?:ScreenEffectVisual;familyId?:string;familyName?:string;variantName?:string;applicationModes?:ScreenEffectMode[];mergeReplacementColors?:boolean;incompatibilityScope?:'area'|'print';}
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
  return !!groups?.length&&groups.every(g=>!g.effectPlanProblem&&g.hasVisibleArtwork!==undefined&&!!g.formatId&&(!strict||(g.hasVisibleArtwork===true&&g.analysis?.status!=='empty')))&&
    sizes.every(size=>groups.some(g=>g.size===size&&g.hasVisibleArtwork===true&&g.analysis?.status!=='empty'));
}
/** Small order guidance: identical forms can share an actual production run across items. */
export function screenSmallRunWarning(quantity:number, minimum:number, groups:readonly Pick<ScreenGroupPlan,'sharedRunQty'|'quantity'>[]|undefined):boolean {
  if(!Number.isFinite(quantity)||!Number.isFinite(minimum)||quantity<=0||quantity>=minimum)return false;
  return !groups?.length||groups.some(group=>(group.sharedRunQty??group.quantity)<minimum);
}
/** Recommendations must point to the exact visible screen composition of the
 * accepted server quote. IDs alone are not sufficient for older layouts with
 * duplicate IDs; the original layer indices, piece and current ink must agree. */
function currentScreenGroup(g:ScreenGroupPlan,state:ApplicationState):boolean {
  return g.quantity>0&&g.layerIndices.length>0&&
    g.layerIndices.length===g.layerIds.length&&new Set(g.layerIndices).size===g.layerIndices.length&&g.layerIndices.every((i,k)=>{
      const l=state.layers[i];
      if(!l?.visible||l.id!==g.layerIds[k]||l.pieceId!==g.pieceId)return false;
      const app=layerApplication(state,l);
      return app.technique==='screen'&&app.technology===g.technology;
    });
}
function currentWarningGroup(g:ScreenGroupPlan,state:ApplicationState):boolean {
  return g.hasVisibleArtwork===true&&currentScreenGroup(g,state);
}
/** The server did not complete analysis: a retry does not imply a form count,
 * confirmed visible artwork, or eligibility to submit a screen order. */
export function screenAnalysisRetryGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState):ScreenGroupPlan|undefined {
  return groups?.find(g=>g.hasVisibleArtwork===undefined&&g.analysis?.status==='manual'&&g.analysis.workerUnavailable===true&&
    !g.analysis.inks.length&&currentScreenGroup(g,state));
}
/** A failed photographic-model suitability check is not a press-limit estimate.
 * Prefer an affected selected layer; never fabricate the number of forms. */
export function screenPhotoReviewGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState,selectedId?:string):ScreenGroupPlan|undefined {
  const valid=(groups??[]).filter(g=>g.analysis?.reviewCodes?.includes('photo')&&currentWarningGroup(g,state));
  const affected=selectedId?valid.filter(g=>g.layerIds.includes(selectedId)):valid;
  return (affected.length?affected:valid)[0];
}
/** Use only the server's final grouped quote and its physical press limit.
 * A missing/stale quote, hidden print or unrelated manual reason is not an
 * equipment warning. Prefer a selected affected print, then the worst group. */
export function screenFormLimitGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState,maxForms:number,selectedId?:string):ScreenGroupPlan|undefined {
  const valid=(groups??[]).filter(g=>!g.analysis?.reviewCodes?.includes('photo')&&g.analysis?.formCountsUnconfirmed!==true&&g.formLimit?.maxForms===maxForms&&
    g.formLimit.estimatedForms>maxForms&&currentWarningGroup(g,state));
  const affected=selectedId?valid.filter(g=>g.layerIds.includes(selectedId)):valid;
  return (affected.length?affected:valid).sort((a,b)=>b.formLimit!.estimatedForms-a.formLimit!.estimatedForms)[0];
}
/** An excessive number of unconfirmed reference positions warrants offering
 * DTF, not claiming a physical stencil count. The analysis list already has
 * a single underbase row (including any whiteArtwork); do not add another. */
export function screenComplexReferenceGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState,maxForms:number,selectedId?:string):ScreenGroupPlan|undefined {
  if(!Number.isInteger(maxForms)||maxForms<=0)return undefined;
  const valid=(groups??[]).filter(g=>g.analysis?.status==='manual'&&g.analysis.formCountsUnconfirmed===true&&
    g.analysis.reviewCodes?.includes('complex')&&!g.analysis.reviewCodes.includes('photo')&&
    g.analysis.inks.length>maxForms&&currentWarningGroup(g,state));
  const affected=selectedId?valid.filter(g=>g.layerIds.includes(selectedId)):valid;
  return (affected.length?affected:valid).sort((a,b)=>b.analysis!.inks.length-a.analysis!.inks.length)[0];
}
/** The selected affected print wins over another group's problem; otherwise
 * prefer photo, then confirmed equipment overflow, then provisional complexity. */
export function screenDtfReviewGroup(groups:readonly ScreenGroupPlan[]|undefined,state:ApplicationState,maxForms:number,selectedId?:string):{group:ScreenGroupPlan;reason:'photo'|'form-limit'|'complex-references'}|undefined {
  const photo=screenPhotoReviewGroup(groups,state,selectedId);
  const over=screenFormLimitGroup(groups,state,maxForms,selectedId);
  const complex=screenComplexReferenceGroup(groups,state,maxForms,selectedId);
  const candidates=[...(photo?[{group:photo,reason:'photo' as const}]:[]),
    ...(over?[{group:over,reason:'form-limit' as const}]:[]),
    ...(complex?[{group:complex,reason:'complex-references' as const}]:[])];
  return candidates.find(c=>selectedId&&c.group.layerIds.includes(selectedId))??candidates[0];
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
/** The public catalog is deliberately free of tariff/accounting details.
 * Scoped and legacy choices are validated together by the same catalog helper
 * used by the server, not by the former whole-print conflict test. */
export function screenScopedEffectProblem(catalog:readonly ScreenPublicEffect[],technology:ScreenTechnologyId,
  legacy:readonly string[],assignments:readonly ScreenColorEffect[],inks?:readonly ScreenInk[]):string|null {
  if(inks){
    const explicit=[...new Set(assignments.flatMap(a=>a.colors??[]))];
    if(explicit.length&&resolveScreenColorTargets({effectId:'preview',mode:'modify',colors:explicit},inks).missing.length)
      return 'Некоторые выбранные цвета больше не обнаружены или совпали. Выберите область заново.';
  }
  if(inks)for(const a of assignments){
    const material=catalog.find(e=>e.id===a.effectId);
    if(material?.visual?.kind==='fluorescent'||(!material?.visual&&material?.id==='fluorescent')){
      const {colors}=resolveScreenColorTargets(a,inks),eligible=colors.filter(isFluorescentSourceColor);
      if(!eligible.length||a.colors!==undefined&&eligible.length!==colors.length)
        return 'Для флуоресцентной краски выберите цветные области. Белый, серый и чёрный не имеют исходного неонового тона.';
    }
  }
  const resolved=assignments.map(a=>{
    if(a.colors===undefined||!inks)return a;
    return {...a,colors:resolveScreenColorTargets(a,inks).colors};
  });
  const compatibility=scopedEffectChoiceCompatibility(catalog.map(effect=>({...effect,name:effect.label})),technology,legacy,resolved);
  if(compatibility)return compatibility;
  return null;
}
export function scopedAssignmentKey(a:ScreenColorEffect):string {
  return JSON.stringify(normalizedColorEffects([a])[0]??a);
}
export function appendScopedEffect(catalog:readonly ScreenPublicEffect[],technology:ScreenTechnologyId,
  legacy:readonly string[],existing:readonly ScreenColorEffect[],choice:ScreenColorEffect,editingKey?:string,legacyEditingId?:string,
  inks?:readonly ScreenInk[]):{ok:true;effects:string[];colorEffects:ScreenColorEffect[]}|{ok:false;reason:string} {
  if(editingKey!==undefined&&!existing.some(a=>scopedAssignmentKey(a)===editingKey))return {ok:false,reason:'Выбранный спецэффект уже изменён. Откройте настройки заново.'};
  if(legacyEditingId!==undefined&&!legacy.includes(legacyEditingId))return {ok:false,reason:'Сохранённый спецэффект уже изменён. Откройте настройки заново.'};
  if((choice.colors!==undefined&&!choice.colors.length))return {ok:false,reason:'Выберите хотя бы один цвет или весь принт.'};
  // Merge only identical recipes. Distinct modes/variants remain independent and
  // are validated per affected source region; never silently replace another.
  const effects=legacy.filter(id=>id!==legacyEditingId);
  const colorEffects=normalizedColorEffects([...existing.filter(a=>editingKey===undefined||scopedAssignmentKey(a)!==editingKey),choice]);
  if(effects.length+colorEffects.length>16)return {ok:false,reason:'Можно выбрать не более 16 спецэффектов.'};
  if(colorEffects.some(a=>(a.colors?.length??0)>32)||colorEffects.reduce((n,a)=>n+(a.colors?.length??0),0)>128)
    return {ok:false,reason:'Слишком много цветовых назначений. Сократите число областей или выберите весь принт.'};
  const reason=screenScopedEffectProblem(catalog,technology,effects,colorEffects,inks);
  return reason?{ok:false,reason}:{ok:true,effects,colorEffects};
}
/** Selection is the currently chosen area, not the last catalog button. A
 * partially covered selection is mixed; a whole-print recipe is distinct from
 * a finite list of today's inks (new source colors may appear later). */
export function scopedEffectSelection(existing:readonly ScreenColorEffect[],effectId:string,colors:string[]|undefined,
  inks?:readonly ScreenInk[]):'true'|'false'|'mixed' {
  const same=existing.filter(a=>a.effectId===effectId);
  if(!same.length)return 'false';
  if(colors===undefined)return same.some(a=>a.colors===undefined)?'true':'mixed';
  if(!colors.length||!inks)return 'false';
  const covered=new Set(same.flatMap(a=>resolveScreenColorTargets(a,inks).colors));
  const count=colors.filter(c=>covered.has(c)).length;
  return count===colors.length?'true':count?'mixed':'false';
}
/** A catalog click immediately adds the missing coverage or removes exactly
 * the selected coverage. It never removes another effect, and never treats an
 * empty selection as the entire artwork. Explicit saved anchors that cannot
 * be remapped stay intact until the user edits them separately. */
export function toggleScopedEffect(catalog:readonly ScreenPublicEffect[],technology:ScreenTechnologyId,
  legacy:readonly string[],existing:readonly ScreenColorEffect[],choice:ScreenColorEffect,inks?:readonly ScreenInk[]):
  {ok:true;effects:string[];colorEffects:ScreenColorEffect[];removing:boolean}|{ok:false;reason:string} {
  if(choice.colors!==undefined){
    if(!inks||!choice.colors.length)return {ok:false,reason:'Выберите хотя бы один цвет или весь принт.'};
    const resolved=resolveScreenColorTargets(choice,inks);
    if(resolved.missing.length)return {ok:false,reason:'Выбранные цвета больше не обнаружены. Выберите область заново.'};
    choice={...choice,colors:resolved.colors};
  }
  const active=scopedEffectSelection(existing,choice.effectId,choice.colors,inks);
  const same=existing.filter(a=>a.effectId===choice.effectId);
  if(active==='true'){
    const targets=choice.colors&&new Set(choice.colors);
    const next=existing.flatMap(a=>{
      if(a.effectId!==choice.effectId)return [a];
      if(!targets)return [];
      if(a.colors===undefined){
        const colors=resolveScreenColorTargets(a,inks!).colors.filter(c=>!targets.has(c));
        return colors.length?[{...a,colors}]:[];
      }
      const resolved=resolveScreenColorTargets(a,inks!),known=new Set(resolved.colors);
      const colors=a.colors.filter(c=>{
        if(resolved.missing.includes(c))return true;
        const key=resolveScreenColorTargets({...a,colors:[c]},inks!).colors[0];
        return !known.has(key)||!targets.has(key);
      });
      return colors.length?[{...a,colors}]:[];
    });
    return {ok:true,effects:[...legacy],colorEffects:normalizedColorEffects(next),removing:true};
  }
  // When expanding a previously configured effect, keep its mode if all
  // existing regions agree. Otherwise default only the new, uncovered colors.
  if(same.length===1)choice={...choice,mode:same[0].mode};
  if(choice.colors!==undefined){
    const covered=new Set(same.flatMap(a=>resolveScreenColorTargets(a,inks!).colors));
    choice={...choice,colors:choice.colors.filter(c=>!covered.has(c))};
  }
  const result=appendScopedEffect(catalog,technology,legacy,existing,choice,undefined,undefined,inks);
  return result.ok?{...result,removing:false}:result;
}
/** Change the mode of an existing recipe in place, or split off a selected
 * subset of its color coverage. This keeps independent operations on disjoint
 * colors possible even though a click combines identical recipes by default. */
export function changeScopedEffectMode(catalog:readonly ScreenPublicEffect[],technology:ScreenTechnologyId,
  legacy:readonly string[],existing:readonly ScreenColorEffect[],key:string,mode:ScreenEffectMode,colors:string[]|undefined,
  inks?:readonly ScreenInk[]):{ok:true;effects:string[];colorEffects:ScreenColorEffect[]}|{ok:false;reason:string} {
  const a=existing.find(a=>scopedAssignmentKey(a)===key);
  if(!a)return {ok:false,reason:'Выбранный спецэффект уже изменён. Откройте настройки заново.'};
  if(colors===undefined)return appendScopedEffect(catalog,technology,legacy,existing,{...a,mode},key,undefined,inks);
  if(!inks||!colors.length)return {ok:false,reason:'Выберите хотя бы один цвет или весь принт.'};
  const choice={...a,colors};
  const {colors:requested,missing}=resolveScreenColorTargets(choice,inks);
  const covered=new Set(resolveScreenColorTargets(a,inks).colors);
  if(missing.length||requested.some(c=>!covered.has(c)))return {ok:false,reason:'Выбранные цвета больше не обнаружены. Выберите область заново.'};
  const remainder=toggleScopedEffect(catalog,technology,[],[a],{...choice,colors:requested},inks);
  if(!remainder.ok)return remainder;
  if(!remainder.removing)return {ok:false,reason:'Выбранная область уже изменена.'};
  return appendScopedEffect(catalog,technology,legacy,[...existing.filter(a=>scopedAssignmentKey(a)!==key),...remainder.colorEffects],{effectId:a.effectId,mode,colors:requested},undefined,undefined,inks);
}
/** A new client must explicitly clear an optional persisted scoped field after
 * Undo; omission is reserved for old clients incapable of editing this field. */
export function retainScopedClearMarkers(next:Layer[],previous:readonly Layer[],legacy?:Pick<Project,'technique'|'screenPrinting'>):void {
  const applied=new Set(previous.filter(l=>l.application?.technique==='screen'&&l.application.colorEffects!==undefined).map(l=>l.id));
  for(const l of next)if(applied.has(l.id)){
    // Undo may restore an actual pre-migration project layer. Resolve it
    // against its restored piece rules (NOT the previous explicit choice).
    // For such layers the server otherwise keeps the explicit saved app.
    if(!l.application&&legacy)l.application=layerApplication(legacy,l);
    if(l.application?.technique==='screen'&&l.application.colorEffects===undefined)l.application.colorEffects=[];
  }
}
/** Preview-only source-color mask, indexed by actual layout layer rather than
 * selected layer or Pantone match. The same group palette is used for every
 * member so merged print colors highlight across the correct composition. */
export interface ScreenHighlightTarget {layerId:string;layerIndex:number;color:string;inks:readonly ScreenInk[]}
type HighlightLayout=Pick<Project,'layers'|'technique'|'screenPrinting'|'size'>;
export function screenGroupHighlightTargets(group:ScreenGroupPlan,ink:ScreenInk,layout:HighlightLayout,
  price:Pick<PriceResponse,'screenGroups'|'screenPalettes'>):ScreenHighlightTarget[] {
  if(ink.role!=='ink'||group.hasVisibleArtwork!==true||!group.layerIndices.length||
    group.layerIndices.length!==group.layerIds.length||new Set(group.layerIndices).size!==group.layerIndices.length)return [];
  const color=ink.sourceHex.toLowerCase();
  if(!screenInkColors(group.analysis).some(i=>i.sourceHex===color))return [];
  const members=group.layerIndices.map((index,i)=>({index,layer:layout.layers[index],id:group.layerIds[i]}));
  if(members.some(({layer,id})=>!layer||!layer.visible||layer.id!==id||layer.pieceId!==group.pieceId||
    (()=>{const app=layerApplication(layout,layer);return app.technique!=='screen'||app.technology!==group.technology;})()))return [];
  const match=(inks:readonly ScreenInk[])=>inks.find(i=>i.sourceHex===color)?.sourceHex??resolveScreenColorTargets({effectId:'highlight',mode:'overlay',colors:[color]},inks).colors[0];
  // The viewed size may not coincide with a row of a mixed-size order. Prefer
  // the exact visible composition of that same group; otherwise only use a
  // matching source anchor from each member's current-size server palette.
  const sameMembers=(g:ScreenGroupPlan)=>g.pieceId===group.pieceId&&g.technology===group.technology&&
    g.layerIndices.length===members.length&&members.every(({index,id})=>g.layerIds[g.layerIndices.indexOf(index)]===id);
  const current=group.size===layout.size?group:price.screenGroups?.find(g=>g.size===layout.size&&g.hasVisibleArtwork===true&&sameMembers(g));
  const currentInks=screenInkColors(current?.analysis),currentColor=currentInks.length?match(currentInks):undefined;
  if(currentInks.length)return currentColor?members.map(({index,id})=>({layerId:id,layerIndex:index,color:currentColor,inks:currentInks})):[];
  return members.flatMap(({index,id})=>{
    const palette=price.screenPalettes?.find(p=>p.layerIndex===index&&p.layerId===id);
    const inks=screenInkColors(palette?.analysis),target=match(inks);
    return target?[{layerId:id,layerIndex:index,color:target,inks}]:[];
  });
}
export interface ScreenInkHighlightBindings {enter:(row:HTMLElement)=>void;leave:(row:HTMLElement)=>void}
const fmt=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});
function swatch(hex:string,label:string) {
  return h('span',{class:'screen-ink-swatch',title:label,'aria-label':label,style:{backgroundColor:/^#[0-9a-f]{6}$/i.test(hex)?hex:'transparent'}});
}
export function screenInkDetails(group:ScreenGroupPlan,highlight?:(ink:ScreenInk)=>ScreenInkHighlightBindings|undefined) {
  const a=group.analysis;
  const node=h('div',{class:'screen-ink-details ym-hide-content'});
  if(!a){node.append(h('div',{class:'muted small-t'},'Анализ красок пока недоступен.'));return node;}
  const photo=!!a.reviewCodes?.includes('photo');
  const unconfirmed=photo||a.formCountsUnconfirmed===true;
  node.append(h('div',{class:'screen-ink-heading'},h('b',{},a.workerUnavailable?'Анализ не завершён':unconfirmed?'Требуется цветоделение':group.formBreakdown?`${group.forms===undefined?'Оценка: ':''}${group.formBreakdown.total} печатных форм`:a.status==='ok'?`${group.forms??a.inks.length} печатных форм`:'Предварительный подбор'),
    h('span',{class:'muted'},group.technologyName??SCREEN_TECHNOLOGY_LABELS[group.technology]??group.technology)));
  if(photo)node.append(h('div',{class:'warn small-t'},'Найденные оттенки — только цветовые ориентиры, не подтверждённый список печатных форм. Для сохранения полутонов рекомендуем ДТФ.'));
  else if(unconfirmed)node.append(h('div',{class:'warn small-t'},'Найденные оттенки — цветовые ориентиры. Число печатных форм не подтверждено и требует проверки технологом.'));
  else if(a.mode==='tonal')node.append(h('div',{class:'muted small-t'},'Растровое нанесение · предварительный подбор форм'));
  if(group.effectNames?.length)node.append(h('div',{class:'muted small-t'},'Спецэффекты: '+group.effectNames.join(', ')));
  if(!unconfirmed&&group.formBreakdown){
    const b=group.formBreakdown;
    const parts=[b.ordinary?b.ordinary+' обычн.':null,b.underbase?b.underbase+' подложка':null,b.replacement?b.replacement+' замена':null,b.overlay?b.overlay+' поверх':null,b.extra?b.extra+' доп.':null].filter(Boolean);
    node.append(h('div',{class:'screen-physical-forms'},h('b',{},`Формы: ${b.original} → ${b.total}`),h('span',{class:'muted small-t'},parts.join(' · '))));
  }
  if(group.effectOperations?.length)node.append(h('div',{class:'screen-effect-operations'},...group.effectOperations.map(op=>{
    const named=screenInkColors(a);
    const colors=op.colors.map(hex=>named.find(ink=>ink.sourceHex===hex)?.name||hex.toUpperCase());
    const change=op.formsAdded-op.formsRemoved+op.extraForms;
    return h('div',{class:'screen-effect-operation'},
      h('strong',{},op.name),h('span',{class:'muted small-t'},SCREEN_EFFECT_MODE_LABELS[op.mode]+(unconfirmed?' · формы уточнит технолог':change?` · ${change>0?'+':''}${change} форм`:' · без доп. форм')),
      h('span',{class:'screen-op-colors'},...op.colors.map((hex,i)=>swatch(hex,colors[i])),h('span',{class:'muted small-t'},colors.join(', '))));
  })));
  if(group.effectPlanProblem)node.append(h('div',{class:'warn small-t'},group.effectPlanProblem));
  const reducedLimitOnly=!unconfirmed&&a.status==='manual'&&!!a.reviewCodes?.length&&a.reviewCodes.every(code=>code==='form-limit')&&
    group.formBreakdown&&group.formBreakdown.total<group.formBreakdown.original&&!group.formLimit&&!group.effectPlanProblem;
  if((a.status!=='ok'||a.reason)&&!reducedLimitOnly)node.append(h('div',{class:'warn small-t'},a.reason||'Необходимо согласование с технологом.'));
  if(reducedLimitOnly)node.append(h('div',{class:'muted small-t'},'После замены число форм укладывается в лимит оборудования.'));
  for(const ink of a.inks){
    const under=ink.role==='underbase';
    const replacement=!under?group.effectOperations?.find(op=>op.mode==='replace'&&op.colors.includes(ink.sourceHex.toLowerCase())):undefined;
    const visibleWhite=under&&ink.whiteArtwork?screenInkColors(a).find(i=>i.sourceHex===ink.whiteArtwork!.sourceHex):undefined;
    const bindings=highlight&&(visibleWhite||!under)?highlight(visibleWhite??ink):undefined;
    const hoverHex=visibleWhite?.sourceHex??ink.sourceHex;
    const row=h('div',{class:'screen-ink-row'+(bindings?' screen-ink-row--highlight':''),
      ...(bindings?{tabIndex:0,role:'group','aria-label':`Подсветить исходный цвет ${hoverHex.toUpperCase()}`,'data-price-ink':hoverHex.toLowerCase(),
        onpointerenter:(event:Event)=>bindings.enter(event.currentTarget as HTMLElement),onpointerleave:(event:Event)=>bindings.leave(event.currentTarget as HTMLElement),
        onfocus:(event:Event)=>bindings.enter(event.currentTarget as HTMLElement),onblur:(event:Event)=>bindings.leave(event.currentTarget as HTMLElement)}:{})},
      h('div',{class:'screen-ink-colors'},under?null:swatch(ink.sourceHex,'Исходный оттенок '+ink.sourceHex),
        under||replacement?null:h('span',{class:'muted','aria-hidden':'true'},'→'),replacement?null:swatch(ink.hex,'Образец краски '+ink.hex)),
      h('div',{class:'screen-ink-label'},h('strong',{},under?(ink.name||'Белая подложка'):replacement?'Исходный цвет '+ink.sourceHex.toUpperCase():ink.name||'Смесевая краска'),
        replacement?h('span',{class:'muted small-t'},'Заменяется эффектом «'+replacement.name+'»'):null,
        visibleWhite?h('span',{class:'muted small-t'},'Белые области принта · одна форма'):null,
        visibleWhite&&group.effectOperations?.some(op=>op.mode==='replace'&&op.colors.includes(visibleWhite.sourceHex))?h('span',{class:'muted small-t'},'Белые области заменяются эффектом; подложка сохраняется'):null,
        !under&&ink.tonalRole?h('span',{class:'muted small-t'},screenTonalRoleLabel(ink.tonalRole)):null,
        !under&&!replacement&&h('span',{class:'muted small-t'},`${ink.sourceHex.toUpperCase()} → ${ink.hex.toUpperCase()}`)),
      !under&&!replacement&&ink.matchPercent!=null&&h('span',{class:'screen-match',title:ink.deltaE==null?'Приблизительная оценка совпадения':`Оценка совпадения по ΔE: ${fmt(ink.deltaE)}`},`${fmt(ink.matchPercent)}%`));
    node.append(row);
  }
  if(a.inks.some(ink=>ink.role==='ink'&&ink.matchPercent!=null))node.append(h('div',{class:'muted small-t'},'Цвета и процент совпадения приблизительные. Реальный оттиск зависит от ткани и красок.'));
  return node;
}
