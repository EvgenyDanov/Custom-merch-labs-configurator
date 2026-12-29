import type { MultiOrderItemSummary, MultiOrderLine, MultiOrderSnapshot, MultiOrderTotals, OrderSnapshot } from './types';
import { optionLabel, sewing, selectedColorway, optionMenuColor, optionVisual } from './productOptions';
import { productMode, sizeMode } from './productMode';
import { supplierColorLabel } from './supplierPalettes';
import { snapshotTechniqueLabel } from './printPlanLabels';

/** Keep the multi-item envelope bounded without changing existing per-project limits. */
export const MAX_ORDER_DRAFT_ITEMS=10;
export const MAX_ORDER_DRAFT_LAYERS=150;

/** All arithmetic uses integer kopecks, with each position priced independently by calcPrice. */
export function aggregateMultiOrder(items: readonly MultiOrderLine[]): MultiOrderTotals {
  let quantity=0, knownTotal=0, knownPrintTotal=0, knownGarmentTotal=0, unpricedItems=0;
  const kopecks=(value:number)=>Math.round(value*100);
  for(const {project,price} of items) {
    quantity+=project.quantity;
    const result=price.price;
    if(!result || project.quantity<=0) {
      unpricedItems++;
      if(project.quantity>0&&price.knownGarmentTotal!==undefined){
        const blank=kopecks(price.knownGarmentTotal);
        knownGarmentTotal+=blank;
        knownTotal+=blank;
      }
      continue;
    }
    knownTotal+=kopecks(result.total);
    knownPrintTotal+=kopecks(result.printTotal ?? result.total-(result.garmentTotal??0));
    knownGarmentTotal+=kopecks(result.garmentTotal??0);
    if(result.garmentTotal===null)unpricedItems++;
  }
  return {quantity,knownTotal:knownTotal/100,knownPrintTotal:knownPrintTotal/100,
    knownGarmentTotal:knownGarmentTotal/100,total:unpricedItems || !items.length ? null : knownTotal/100,unpricedItems};
}

/** Portion of knownGarmentTotal which already includes the printing charge.
 * Derived from immutable position prices, not from mutable catalogue settings. */
export function bundledPrintSubtotal(items: readonly Pick<MultiOrderLine,'price'>[]):number {
  return items.reduce((sum,item)=>sum+(item.price.price?.includesPrint?Math.round(item.price.price.total*100):0),0)/100;
}

/** Preserve the actual manufacturing body HEX separately from the display swatch. */
export function colorwayOrderDetails(product:MultiOrderLine['product'], project:MultiOrderLine['project']):Pick<MultiOrderItemSummary,'colorwayId'|'colorwayCustomHex'|'menuColor'|'optionVisual'> {
  const way=selectedColorway(product,project.optionId,project.colorwayId);
  if(!way)return {};
  const effectiveVisual=optionVisual(product,project.optionId,way.id,project.colorwayCustomHex);
  return {colorwayId:way.id,...(project.colorwayCustomHex!==undefined?{colorwayCustomHex:project.colorwayCustomHex}:{}),
    menuColor:optionMenuColor(product,project.optionId,way.id,project.colorwayCustomHex),optionVisual:effectiveVisual};
}

export function summarizeMultiOrderLine(line: MultiOrderLine): MultiOrderItemSummary {
  const {id,product,project,price}=line;
  const info=sewing(product,project);
  const colorway=colorwayOrderDetails(product,project);
  return {id,productName:product.name,
    ...(product.productMode || product.sizeMode ? {productMode:productMode(product),sizeMode:sizeMode(product)}:{}),
    ...colorway,optionLabel:optionLabel(product,project.optionId,colorway.colorwayId,project.colorwayCustomHex),madeToOrder:!info.stock,
    sewingMinimum:info.minimum,needsApproval:info.needsApproval,size:project.size,
    color:project.color,colorName:project.supplierColor?supplierColorLabel(project.supplierColor):colorway.colorwayId?undefined:info.stock?.name,
    ...(project.supplierColor?{supplierColor:project.supplierColor}:{}),technique:snapshotTechniqueLabel(project,price),
    quantity:project.quantity,sizeQuantities:project.sizeQuantities,price};
}

export function isMultiOrderSnapshot(snapshot: OrderSnapshot|MultiOrderSnapshot): snapshot is MultiOrderSnapshot {
  return 'kind' in snapshot && snapshot.kind==='multi';
}
