import type { Layer, Project } from './types';
import { SCREEN_NAME, foilColorConflict, type FoilEffectReference, type ScreenTechnology } from './screenSettings';
import { hexToRgb } from './colors';
import { normalizedColorEffects, type ScreenColorEffect } from './screenColorEffects';
import { screenRgbToLabD50 } from './screenColorLab';

/** Exact problem marker returned by the canonical overlap planner. */
export const MIXED_APPLICATION_OVERLAP='Нанесения разными технологиями или спецэффектами перекрываются. Разнесите их или выберите одинаковое нанесение.';

export type ResolvedPrintApplication = {technique:'dtf'} | {technique:'screen';technology:ScreenTechnology;effects:string[];colorEffects?:ScreenColorEffect[]};
type LegacyApplication = Pick<Project,'technique'|'screenPrinting'>;
type AppProject = LegacyApplication & Pick<Project,'layers'>;

/** A missing per-layer choice keeps the original behaviour of old projects.
 * Call this for modern DTF/screen-capable products, not arbitrary quote-only
 * products whose legacy technique label happens to equal SCREEN_NAME. */
export function layerApplication(project:LegacyApplication, layer:Layer):ResolvedPrintApplication {
  const app=layer.application;
  if(app?.technique==='dtf')return {technique:'dtf'};
  if(app?.technique==='screen')return {technique:'screen',technology:app.technology,effects:[...new Set(app.effects??[])].sort(),...(app.colorEffects===undefined?{}:{colorEffects:normalizedColorEffects(app.colorEffects)})};
  if(project.technique===SCREEN_NAME){
    const old=project.screenPrinting?.pieces?.[layer.pieceId];
    return {technique:'screen',technology:old?.technology??'plastisol',effects:[...new Set(old?.effects??[])].sort()};
  }
  return {technique:'dtf'};
}
export function isScreenLayer(project:LegacyApplication,layer:Layer):boolean {return layerApplication(project,layer).technique==='screen';}
/** Hidden layers retain their choice and may be exposed again later. */
export function hasScreenLayers(project:AppProject):boolean{return project.layers.some(l=>isScreenLayer(project,l));}

export type ScreenFabricTone='light'|'medium'|'dark'|'unknown';
/** Conservative textile classification using perceptual lightness rather than
 * a single RGB channel. Middle tones are deliberately not auto-approved for
 * either chemistry. This is eligibility, not a dye/discharge compatibility test. */
export function screenFabricTone(color:string):ScreenFabricTone {
  if(!/^#[\da-f]{6}$/i.test(color))return 'unknown';
  const [light]=screenRgbToLabD50(hexToRgb(color));
  return light>=70?'light':light<50?'dark':'medium';
}
export function screenTechnologyAllowed(technology:ScreenTechnology,color:string):boolean {
  if(technology==='plastisol')return true;
  const tone=screenFabricTone(color);
  return technology==='water'?tone==='light':technology==='discharge'&&tone==='dark';
}
/** The entire item must share the same screen ink chemistry. DTF is a separate
 * application and may coexist at non-overlapping positions. Hidden artwork is
 * ignored until it is visible; a historical order isn't rewritten. */
export function printApplicationConflict(project:AppProject & Pick<Project,'color'>,catalog?:readonly FoilEffectReference[]):string|undefined {
  const screen=project.layers.filter(l=>l.visible).map(l=>layerApplication(project,l)).filter((a):a is Extract<ResolvedPrintApplication,{technique:'screen'}>=>a.technique==='screen');
  if(screen.some(a=>a.technology==='water'&&!screenTechnologyAllowed(a.technology,project.color)))return 'Водные краски доступны только на белых и светлых тканях.';
  if(screen.some(a=>a.technology==='discharge'&&!screenTechnologyAllowed(a.technology,project.color)))return 'Вытравка доступна только на тёмных тканях.';
  if(new Set(screen.map(a=>a.technology)).size>1)return 'На одном изделии нельзя смешивать разные типы шелкографических красок: у них разные режимы сушки. Выберите один тип краски.';
  const effectIds=(a:typeof screen[number])=>[...a.effects,...(a.colorEffects??[]).filter(effect=>effect.colors===undefined||effect.colors.length>0).map(effect=>effect.effectId)];
  return foilColorConflict(screen.flatMap(effectIds),catalog);
}
