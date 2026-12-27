import type {DtfGroupPlan, PriceResponse, Project} from './types';
import type {ScreenGroupPlan} from './screenPricing';
import {DTF_NAME} from './dtf';
import {SCREEN_NAME} from './screenSettings';

/** Only the immutable production plan determines the label of an order; the
 * project's legacy technique field is a routing marker, not a mixed quote. */
export function hasMixedPrintPlans(price:Pick<PriceResponse,'dtfGroups'|'screenGroups'>) {
  return !!price.dtfGroups?.length && !!price.screenGroups?.length;
}
export function snapshotTechniqueLabel(project:Pick<Project,'technique'>, price:Pick<PriceResponse,'dtfGroups'|'screenGroups'>) {
  return hasMixedPrintPlans(price) ? DTF_NAME+' + '+SCREEN_NAME : project.technique;
}

/** Preserve old plan order and object identity; in mixed snapshots both plans
 * refer to original layer indices, so order groups within a size by first layer. */
export function combinedPrintPlans(price:Pick<PriceResponse,'dtfGroups'|'screenGroups'>):DtfGroupPlan[]|undefined {
  if(price.screenGroups===undefined)return price.dtfGroups;
  if(price.dtfGroups===undefined)return price.screenGroups;
  return [...price.dtfGroups,...price.screenGroups].sort((a,b)=>
    a.size.localeCompare(b.size,'ru')||(a.layerIndices[0]??Infinity)-(b.layerIndices[0]??Infinity));
}

const technologyLabels:Record<ScreenGroupPlan['technology'],string>={
  plastisol:'Пластизоль',water:'Водные краски',discharge:'Вытравка',
};
export function screenGroupTechniqueLabel(group:ScreenGroupPlan) {
  return SCREEN_NAME+' · '+(group.technologyName??technologyLabels[group.technology]??group.technology);
}
