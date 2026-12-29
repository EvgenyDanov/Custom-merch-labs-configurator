import type { Product, ProductOption } from './types';
import { productMode } from './productMode';
import { garmentPrice } from './productOptions';

const modeLabel={apparel:'Одежда',flat:'Плоские изделия',volume:'Объёмные изделия'} as const;

/** A configured category takes priority; old products without a category still have a useful filter. */
export function catalogCategory(product:Product):string {
  return product.kind?.trim() || modeLabel[productMode(product)];
}

/** Normalize Cyrillic, ё/е and dimensional separators without interpreting input as regexp. */
export function catalogSearchText(values:unknown[]):string {
  return values.map(v=>typeof v==='string'?v.normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').replace(/×/g,'x'):'').join(' ');
}

export function matchesCatalogQuery(haystack:string,query:string):boolean {
  const tokens=catalogSearchText([query]).trim().split(/\s+/).filter(Boolean);
  return tokens.every(token=>haystack.includes(token));
}

export function variantCatalogText(option:ProductOption):string {
  return catalogSearchText([option.name,...option.properties.flatMap(p=>[p.name,p.value]),...option.colors.flatMap(c=>[c.name,c.hex]),...(option.colorways??[]).map(c=>c.name)]);
}

export function productCatalogText(product:Product):string {
  return catalogSearchText([product.name,product.description,catalogCategory(product),modeLabel[productMode(product)],
    product.fabric,...product.sizes.map(s=>s.name),...product.colors.flatMap(c=>[c.name,c.hex]),
    ...(product.options??[]).map(variantCatalogText)]);
}

const knownPrice=(value:number|null|undefined):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>0;

export interface ProductCatalogPrice { unit:number|null; from:boolean; partial:boolean }

/** Display only prices in the public product data; absent rates must not be interpreted as zero. */
export function catalogProductPrice(product:Product & {catalogPriceRub?:number|null}):ProductCatalogPrice {
  if(product.options?.length) {
    const known=product.options.map(o=>garmentPrice(product,{optionId:o.id},1)).filter(knownPrice);
    return {unit:known.length?Math.min(...known):null,from:product.options.length>1&&known.length>0,partial:known.length<product.options.length&&known.length>0};
  }
  const rate=product.garmentRates===undefined?product.catalogPriceRub:garmentPrice(product,{},1);
  return {unit:knownPrice(rate)?rate:null,from:false,partial:false};
}

export function catalogVariantPrice(product:Product,optionId:string,quantity:number):number|null {
  const rate=garmentPrice(product,{optionId},Math.max(1,Math.floor(quantity)||1));
  return knownPrice(rate)?rate:null;
}
