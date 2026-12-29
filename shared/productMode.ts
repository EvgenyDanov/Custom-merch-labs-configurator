import type { Product, ProductMode, SizeMode, PrintPricingMode } from './types';
import { DTF_NAME } from './dtf';

export const productMode=(p:Pick<Product,'productMode'>):ProductMode=>p.productMode==='flat'||p.productMode==='volume'?p.productMode:'apparel';
export const isApparel=(p:Pick<Product,'productMode'>)=>productMode(p)==='apparel';
export const sizeMode=(p:Pick<Product,'productMode'|'sizeMode'>):SizeMode=>p.sizeMode==='apparel'||p.sizeMode==='dimensions'||p.sizeMode==='fixed'?p.sizeMode:productMode(p)==='flat'?'dimensions':productMode(p)==='volume'?'fixed':'apparel';
export const printPricingMode=(p:Pick<Product,'productMode'|'printPricing'>):PrintPricingMode=>p.printPricing==='dtf'||p.printPricing==='quote'?p.printPricing:productMode(p)==='volume'?'quote':'dtf';
/** Old and incompatible catalog records always retain the original pricing behavior. */
export const quotePriceIncludesPrint=(p:Pick<Product,'productMode'|'printPricing'|'quotePriceIncludesPrint'>):boolean=>
  p.quotePriceIncludesPrint===true && !isApparel(p) && printPricingMode(p)==='quote';
export const printTechniqueName=(p:Pick<Product,'productMode'|'printPricing'|'printTechnique'>)=>printPricingMode(p)==='dtf'?DTF_NAME:(p.printTechnique?.trim()||'Нанесение по запросу');
/** Screen printing is opt-in and limited to products with flat, printable details. */
export const supportsScreenPrinting=(p:Pick<Product,'productMode'|'printPricing'|'screenPrinting'>):boolean=>
  p.screenPrinting?.enabled===true && productMode(p)!=='volume' && printPricingMode(p)==='dtf';
export const FIXED_SIZE='Единый';
export function effectiveSafeMargin(p:Pick<Product,'productMode'|'printMarginMm'>, garmentMargin:number):number {
  if(isApparel(p))return garmentMargin;
  return Number.isInteger(p.printMarginMm)&&p.printMarginMm!>=0&&p.printMarginMm!<=50?p.printMarginMm!:0;
}
