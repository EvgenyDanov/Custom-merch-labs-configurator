import ClipperLib from 'clipper-lib';
import type { DtfGroupPlan, Layer, PriceLine, PriceResponse, Pricing, Product, Project, Pt } from './types';
import type { ScreenAnalysis } from './screenAnalysis';
import { effectCompatibility, screenEffectChoice, type ScreenFormat, type ScreenPrintingSettings, type ScreenTechnology } from './screenSettings';
import { garmentPrice } from './productOptions';
import { variants } from './sizing';
import { isApparel, sizeMode, supportsScreenPrinting } from './productMode';
import { isPrintable, isPrintPlaced, layerExtent, outsideContourRatio, sizeScale } from './prints';
import { printSafeZone, printTouchesMargin, type PrintSafeZone } from './printSafeZone';
import { pointInPolygon } from './geometry';
import { DTF_NAME } from './dtf';
import { calcPrice } from './pricing';
import { layerApplication, isScreenLayer, printApplicationConflict, screenTechnologyAllowed, MIXED_APPLICATION_OVERLAP } from './printApplications';

export interface ScreenFormLimit {estimatedForms:number;maxForms:number;atLeast:boolean}
export interface ScreenGroupPlan extends DtfGroupPlan {
  quantity:number;
  widthMm:number;
  heightMm:number;
  technology:ScreenTechnology;
  effects:string[];
  technologyName?:string;
  effectNames?:string[];
  members:NonNullable<PriceLine['members']>;
  formatId?:string;
  /** Только серверный анализ фактически печатаемой композиции. */
  analysis?:ScreenAnalysis;
  /** Сервер подтвердил альфа-видимость композиции (отдельно от пригодности цвета). */
  hasVisibleArtwork?:boolean;
  /** Идентичность точной композиции в физических мм определяет сервер. */
  designKey?:string;
  /** Размер комплекта одинаковых форм и количество проходов, включая смежные позиции. */
  sharedRunQty?:number;
  forms?:number;
  /** Предварительная оценка превышения физического лимита, даже без цены. */
  formLimit?:ScreenFormLimit;
  setupRub?:number;
  printRub?:number;
  minimumAdjustmentRub?:number;
}
export interface ScreenGroupPlanning {groups:ScreenGroupPlan[];warnings:string[];problems:string[]}
export interface ScreenOrderInput {
  id:string; product:Product; project:Project; planning:ScreenGroupPlanning;
  /** Pre-calculated current DTF plan shared across screen grouping alternatives. */
  dtf?:PriceResponse|null;
}

const EPS=1e-6;
const UNIT=1000;
const cents=(rub:number)=>Math.round(rub*100);
const rub=(kop:number)=>kop/100;
type Bounds=Pick<DtfGroupPlan,'x0'|'y0'|'x1'|'y1'>;
const width=(b:Bounds)=>b.x1-b.x0;
const height=(b:Bounds)=>b.y1-b.y0;
const area=(b:Bounds)=>width(b)*height(b);
const unite=(a:Bounds,b:Bounds):Bounds=>({x0:Math.min(a.x0,b.x0),y0:Math.min(a.y0,b.y0),x1:Math.max(a.x1,b.x1),y1:Math.max(a.y1,b.y1)});
const overlaps=(a:Bounds,b:Bounds)=>a.x0<b.x1 && b.x0<a.x1 && a.y0<b.y1 && b.y0<a.y1;
const intPath=(points:Pt[]):ClipperLib.Path=>points.map(([x,y])=>({X:Math.round(x*UNIT),Y:Math.round(y*UNIT)}));
function intersection(a:ClipperLib.Paths,b:ClipperLib.Paths):ClipperLib.Paths {
  if(!a.length||!b.length)return [];
  const clipper=new ClipperLib.Clipper();
  clipper.AddPaths(a,ClipperLib.PolyType.ptSubject,true);
  clipper.AddPaths(b,ClipperLib.PolyType.ptClip,true);
  const paths:ClipperLib.Paths=[];
  clipper.Execute(ClipperLib.ClipType.ctIntersection,paths,ClipperLib.PolyFillType.pftEvenOdd,ClipperLib.PolyFillType.pftEvenOdd);
  return paths;
}
const hasArea=(paths:ClipperLib.Paths)=>Math.abs(paths.reduce((sum,p)=>sum+ClipperLib.Clipper.Area(p),0))>0;
function rectangle(l:Layer):Pt[] {
  const r=l.rotation*Math.PI/180, cos=Math.cos(r),sin=Math.sin(r),hw=l.width/2,hh=l.height/2;
  return ([[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]] as Pt[]).map(([x,y])=>[l.cx+x*cos-y*sin,l.cy+x*sin+y*cos]);
}
/** Максимум определяется осями оборудования. Поворот размера допустим только при выборе тарифа. */
export function screenFitsEquipment(settings:ScreenPrintingSettings,w:number,h:number):boolean {
  return Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0&&w<=settings.equipment.widthMm+EPS&&h<=settings.equipment.heightMm+EPS;
}
export function screenFormat(settings:ScreenPrintingSettings,w:number,h:number):ScreenFormat|undefined {
  if(!screenFitsEquipment(settings,w,h))return undefined;
  return settings.formats.find(f=>(w<=f.widthMm+EPS&&h<=f.heightMm+EPS)||(h<=f.widthMm+EPS&&w<=f.heightMm+EPS));
}
export function nearestScreenTier(quantity:number,tiers:readonly number[]):number {
  let best=0;
  for(let i=1;i<tiers.length;i++) if(Math.abs(tiers[i]-quantity)<Math.abs(tiers[best]-quantity))best=i;
  return best;
}
interface Footprint extends Bounds {layer:Layer;index:number;paths:ClipperLib.Paths;member:NonNullable<PriceLine['members']>[number]}
function footprint(layer:Layer,index:number,label:string,scale:number,zone?:PrintSafeZone,inner?:ClipperLib.Paths,forceClip=false):Footprint|undefined {
  const box=layerExtent(layer);
  if(!(width(box)>0&&height(box)>0))return undefined;
  let paths=[intPath(rectangle(layer))], bounds=box;
  if(zone){
    const centerInside=zone.inner.reduce((inside,path)=>inside!==pointInPolygon(layer.cx,layer.cy,path),false);
    if(forceClip||!centerInside||printTouchesMargin(zone,layer)){
      paths=intersection(paths,inner??[]);
      if(!hasArea(paths))return undefined;
      const rect=ClipperLib.JS.BoundsOfPaths(paths);
      // Та же точность границ, что при расчёте ДТФ/экспорте.
      const near=(v:number,edge:number)=>Math.abs(v-edge)<=1/UNIT?edge:v;
      bounds={x0:Math.max(box.x0,near(rect.left/UNIT,box.x0)),y0:Math.max(box.y0,near(rect.top/UNIT,box.y0)),
        x1:Math.min(box.x1,near(rect.right/UNIT,box.x1)),y1:Math.min(box.y1,near(rect.bottom/UNIT,box.y1))};
    }
  }
  if(!(width(bounds)>0&&height(bounds)>0))return undefined;
  return {...bounds,paths,layer,index,member:{label,widthMm:width(bounds)*scale,heightMm:height(bounds)*scale}};
}
interface Atom extends Bounds {members:Footprint[]}
const atom=(items:Footprint[]):Atom=>({...items.reduce<Bounds>(unite,items[0]),members:items});
const merge=(a:Atom,b:Atom):Atom=>({...unite(a,b),members:[...a.members,...b.members]});
const position=(a:Atom,b:Atom)=>a.y0-b.y0||a.x0-b.x0||a.members[0].index-b.members[0].index;
function overlappingAtoms(items:Footprint[]):Atom[] {
  const parent=items.map((_,i)=>i);
  const find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]));
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)if(find(i)!==find(j)&&overlaps(items[i],items[j])&&hasArea(intersection(items[i].paths,items[j].paths)))parent[find(i)]=find(j);
  const groups=new Map<number,Footprint[]>();
  items.forEach((v,i)=>{const k=find(i),g=groups.get(k);if(g)g.push(v);else groups.set(k,[v]);});
  return [...groups.values()].map(atom).sort(position);
}
/**
 * Сначала неделимые фактические перекрытия, затем ближайшие размещения в пределах
 * оборудования. Не переносим слои между деталями или за пределы формата. Состав
 * разных размеров рассчитан отдельно; общий тираж возникает после точного
 * сравнения отрисованных композиций сервером.
 */
/** Different production passes cannot safely preserve overprinted layers.
 * Test the rotated, clipped printable footprint rather than the enclosing box;
 * transparency is not a production mask, so potentially overprinted artwork
 * still requires the customer to move it or choose the same application. */
export { MIXED_APPLICATION_OVERLAP } from './printApplications';

function applicationKey(application:ReturnType<typeof layerApplication>) {
  return application.technique==='dtf'?'dtf':JSON.stringify([application.technology,[...new Set(application.effects)].sort()]);
}
export function planScreenGroups(product:Product,project:Project,settings:ScreenPrintingSettings,options:{mergeNearby?:boolean}={}):ScreenGroupPlanning {
  const result:ScreenGroupPlanning={groups:[],warnings:[],problems:[]};
  const conflict=printApplicationConflict(project);
  if(conflict)result.problems.push(conflict);
  const wantsScreen=project.layers.some(l=>l.visible&&isScreenLayer(project,l));
  const wantsDtf=project.layers.some(l=>l.visible&&!isScreenLayer(project,l));
  // A remembered but hidden screen choice cannot burden a large active DTF-only
  // layout with a second geometry pass or require a working book.
  if(!wantsScreen&&wantsDtf)return result;
  for(const row of variants(product,project)){
    if(!row.count)continue;
    const scale=sizeScale(row.product,row.project.size);
    const prefix=sizeMode(product)==='fixed'?'':row.project.size+' · ';
    const forceClip=!isApparel(row.product);
    const margin=(row.project.safeMarginMm??(forceClip?row.product.printMarginMm:0)??0)/scale;
    const before=result.groups.length;
    for(const piece of row.product.pieces){
      const buckets=new Map<string,{technology:ScreenTechnology;effects:string[];items:Footprint[]}>();
      const footprints:{key:string;item:Footprint}[]=[];
      let zone:PrintSafeZone|undefined,inner:ClipperLib.Paths|undefined,ordinal=0;
      for(const [index,layer] of row.project.layers.entries()){
        if(!layer.visible||layer.pieceId!==piece.id)continue;
        const application=layerApplication(row.project,layer),screen=application.technique==='screen';
        if(!isPrintable(piece)){
          if(screen)result.warnings.push(prefix+`На детали «${piece.name}» печать отключена.`);
          continue;
        }
        if(!forceClip&&!isPrintPlaced(piece,layer)){
          if(screen)result.warnings.push(prefix+`Принт на детали «${piece.name}» находится за пределами детали.`);
          continue;
        }
        if(screen){
          const raw=layerExtent(layer);
          if(!screenFitsEquipment(settings,width(raw)*scale,height(raw)*scale))
            result.problems.push(prefix+`Принт на детали «${piece.name}» превышает габариты оборудования ${settings.equipment.widthMm/10} × ${settings.equipment.heightMm/10} см.`);
        }
        if((forceClip||margin>0)&&!zone){zone=printSafeZone(piece.contour,margin);inner=zone.inner.map(intPath);}
        const item=footprint(layer,index,'Принт '+(++ordinal),scale,zone,inner,forceClip);
        if(!item){
          if(screen)result.warnings.push(prefix+`Принт на детали «${piece.name}» полностью скрыт безопасной зоной.`);
          continue;
        }
        const key=applicationKey(application);
        footprints.push({key,item});
        if(!screen)continue;
        const effects=[...new Set(application.effects)].sort();
        let bucket=buckets.get(key);
        if(!bucket){bucket={technology:application.technology,effects,items:[]};buckets.set(key,bucket);}
        bucket.items.push(item);
        const outside=outsideContourRatio(piece,layer);
        if(outside>.05)result.warnings.push(prefix+`Принт на детали «${piece.name}» частично выходит за контур (${Math.round(outside*100)}%).`);
      }
      // Only real intersecting rotated rectangles (after the same safe-zone
      // clipping used for pricing/exports), not overlapping group envelopes.
      // Bounding boxes cannot establish absence of material overlap in alpha
      // images, so we never automatically approve a potentially overprinted
      // second pass even when it may be transparent in some pixels.
      let incompatibleOverlap=false;
      for(let i=0;i<footprints.length&&!incompatibleOverlap;i++)for(let j=i+1;j<footprints.length;j++){
        const a=footprints[i],b=footprints[j];
        if(a.key!==b.key&&overlaps(a.item,b.item)&&hasArea(intersection(a.item.paths,b.item.paths))){incompatibleOverlap=true;break;}
      }
      if(incompatibleOverlap)result.problems.push(prefix+`«${piece.name}»: ${MIXED_APPLICATION_OVERLAP}`);
      const built:{group:Atom;technology:ScreenTechnology;effects:string[]}[]=[];
      const fit=(b:Bounds)=>screenFormat(settings,width(b)*scale,height(b)*scale);
      for(const {technology,effects,items} of buckets.values()){
        const atoms=overlappingAtoms(items);
        // Same physical technology + effect selection only; independent
        // bucket composition never merges across production passes.
        while(options.mergeNearby!==false&&atoms.length>1){
          let best:{i:number;j:number;group:Atom;formatArea:number;extra:number}|undefined;
          for(let i=0;i<atoms.length;i++)for(let j=i+1;j<atoms.length;j++){
            const box=unite(atoms[i],atoms[j]),f=fit(box);
            if(!f)continue;
            const formatArea=f.widthMm*f.heightMm,extra=area(box)-area(atoms[i])-area(atoms[j]);
            if(!best||formatArea<best.formatArea||(formatArea===best.formatArea&&extra<best.extra))best={i,j,group:merge(atoms[i],atoms[j]),formatArea,extra};
          }
          if(!best)break;
          atoms.splice(best.j,1);atoms.splice(best.i,1,best.group);
        }
        built.push(...atoms.map(group=>({group,technology,effects})));
      }
      built.sort((a,b)=>position(a.group,b.group));
      for(const [i,{group:g,technology,effects}] of built.entries()){
        const members=g.members.sort((a,b)=>a.index-b.index),format=fit(g);
        const label=built.length>1?`${piece.name}, принт ${i+1}`:piece.name;
        if(!format)result.problems.push(prefix+`Нанесение «${label}» не помещается в доступные форматы шелкографии.`);
        result.groups.push({size:row.project.size,pieceId:piece.id,label,quantity:row.count,technology,effects:effects.slice(),
          technologyName:settings.technologies.find(t=>t.id===technology)?.name??technology,
          effectNames:effects.map(id=>screenEffectChoice(settings,id)?.name??id),
          layerIds:members.map(m=>m.layer.id),layerIndices:members.map(m=>m.index),members:members.map(m=>m.member),
          x0:g.x0,y0:g.y0,x1:g.x1,y1:g.y1,widthMm:width(g)*scale,heightMm:height(g)*scale,
          ...(format?{format:format.name,formatId:format.id}:{})});
      }
    }
    if(result.groups.length===before&&(wantsScreen||!wantsDtf))result.problems.push(prefix+'В макете нет принтов внутри зоны печати.');
  }
  return result;
}

/** Reuse the unchanged DTF engine, then restore ORIGINAL indices after
 * filtering. This makes production export independent of IDs (legacy imports
 * may have duplicate IDs), and preserves the same ordered-size tariff. */
export function mixedDtfPrice(product:Product,project:Project,pricing:Pricing):PriceResponse|undefined {
  const indices=project.layers.flatMap((layer,i)=>isScreenLayer(project,layer)?[]:[i]);
  if(!indices.some(i=>project.layers[i].visible))return undefined;
  const response=calcPrice({product,pricing,project:{...project,technique:DTF_NAME,screenPrinting:undefined,layers:indices.map(i=>project.layers[i])}});
  return {...response,dtfGroups:response.dtfGroups?.map(group=>({...group,layerIndices:group.layerIndices.map(i=>indices[i])}))};
}

interface TariffInput {widthMm:number;heightMm:number;quantity:number;forms:number;technology:ScreenTechnology;effects?:string[];hoodie?:boolean}
interface TariffParts {format:ScreenFormat;rate:number;tariffColors:number;physicalForms:number;setupRub:number}
function tariffParts(settings:ScreenPrintingSettings,input:TariffInput):({ok:true}&TariffParts)|{ok:false;reason:string} {
  if(!Number.isSafeInteger(input.quantity)||input.quantity<=0||input.quantity>5_000_000)return {ok:false,reason:'Укажите положительный целый тираж.'};
  const format=screenFormat(settings,input.widthMm,input.heightMm);
  if(!format)return {ok:false,reason:'Нанесение превышает доступный физический формат.'};
  const technology=settings.technologies.find(t=>t.id===input.technology&&t.enabled);
  if(!technology||!technology.autoQuote)return {ok:false,reason:'Стоимость выбранного типа краски уточнит менеджер.'};
  const effectIds=[...new Set(input.effects??[])];
  const incompatible=effectCompatibility(settings,input.technology,effectIds);
  if(incompatible)return {ok:false,reason:incompatible};
  const effects=effectIds.map(id=>screenEffectChoice(settings,id));
  if(effects.some(e=>!e?.enabled||!e.autoQuote))return {ok:false,reason:'Стоимость выбранного спецэффекта уточнит менеджер.'};
  const selected=effects.filter((e):e is NonNullable<typeof e>=>!!e);
  const physicalForms=input.forms+selected.reduce((sum,e)=>sum+e.extraForms,0);
  if(!Number.isInteger(input.forms)||input.forms<1||physicalForms>settings.maxForms)return {ok:false,reason:`Нужно ${physicalForms} форм, оборудование допускает не более ${settings.maxForms}.`};
  // Историческое правило: условные цвета тарифа (надбавки) не являются формами.
  const tariffColors=Math.min(format.rates.length,physicalForms+technology.tariffExtraColors+Math.max(0,...selected.map(e=>e.tariffExtraColors)));
  const base=format.rates[tariffColors-1]?.[nearestScreenTier(input.quantity,settings.quantityTiers)];
  if(!Number.isFinite(base)||base<=0)return {ok:false,reason:'Прайс выбранного формата не настроен.'};
  const rate=rub(cents(base*(1+selected.reduce((sum,e)=>sum+e.percent,0)/100)+selected.reduce((sum,e)=>sum+e.perPrintRub,0)));
  return {ok:true,format,rate,tariffColors,physicalForms,setupRub:rub(cents(format.setupRub*physicalForms))};
}
const floorRub=(settings:ScreenPrintingSettings,qty:number,rate:number)=>qty<settings.minQty?Math.max(settings.minOrderRub,rate*settings.minRateMultiplier):0;

/** Проверка прайса в админке, не требует загруженной книги красок. */
export function screenTariff(settings:ScreenPrintingSettings,input:TariffInput):
  ({ok:true}&TariffParts&{total:number;perItemRub:number;minimumRub:number})|{ok:false;reason:string} {
  const parts=tariffParts(settings,input);
  if(!parts.ok)return parts;
  const factor=input.hoodie?settings.hoodieMultiplier:1;
  const minimumRub=rub(cents(floorRub(settings,input.quantity,parts.rate)));
  const setupCents=cents(parts.setupRub*factor),variableCents=cents(parts.rate*input.quantity*factor);
  const totalCents=Math.max(setupCents+variableCents,cents(minimumRub));
  if(!Number.isSafeInteger(totalCents))return {ok:false,reason:'Сумма превышает допустимый диапазон расчёта.'};
  const total=rub(totalCents);
  return {...parts,setupRub:rub(setupCents),total,perItemRub:rub(cents(total/input.quantity)),minimumRub};
}

/** Один источник выбора тарифа — существующее поле ткани изделия.
 * Устаревший флаг hoodie в опубликованных карточках больше не используется. */
export function screenHoodie(product:Product):boolean {
  return isApparel(product)&&/толстовк|свитшот|худи|футер|hoodie|sweatshirt/i.test(product.fabric);
}

/** Распределение строго в копейках, остатки в порядке дробной части и исходных позиций. */
function allocate(total:number,weights:readonly number[]):number[]{
  const sum=weights.reduce((a,b)=>a+b,0);
  if(!(sum>0))return weights.map(()=>0);
  const ideal=weights.map(w=>total*w/sum),out=ideal.map(x=>Math.floor(x));
  const rank=ideal.map((v,i)=>({i,f:v-out[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
  let remainder=total-out.reduce((a,b)=>a+b,0);
  for(let i=0;remainder>0;i++,remainder--)out[rank[i%rank.length].i]++;
  // При очень больших допустимых суммах плавающая точка может дать лишнюю
  // копейку. Корректируем остаток также в обратную сторону.
  for(let i=rank.length-1;remainder<0;i=(i+rank.length-1)%rank.length){
    const j=rank[i].i;if(out[j]>0){out[j]--;remainder++;}
  }
  return out;
}
interface ItemWork { input:ScreenOrderInput; response:PriceResponse; dtf?:PriceResponse; lines:PriceLine[]; printCents:number;notes:string[] }
interface GroupWork { item:ItemWork; group:ScreenGroupPlan; index:number; multiplier:number;forms:number }

/** Один расчёт смешанного заказа. Суммы тиражей складываются только при общей точной форме. */
export function calcScreenOrder(items:readonly ScreenOrderInput[],pricing:Pricing,settings:ScreenPrintingSettings):Map<string,PriceResponse> {
  const work:ItemWork[]=items.map(input=>{
    const dtf=input.dtf===undefined?mixedDtfPrice(input.product,input.project,pricing):input.dtf??undefined;
    return {input,dtf,response:{price:null,problems:[...input.planning.problems,...dtf?.problems??[]],warnings:[...input.planning.warnings,...dtf?.warnings??[]],
      ...(dtf?{dtfGroups:dtf.dtfGroups??[]}:{}),
      screenGroups:input.planning.groups.map(({sharedRunQty:_,forms:__,formLimit:_limit,setupRub:___,printRub:____,minimumAdjustmentRub:_____,...g})=>({...g,effects:g.effects.slice(),members:g.members.slice(),layerIds:g.layerIds.slice(),layerIndices:g.layerIndices.slice(),
        ...(g.analysis?{analysis:{...g.analysis,inks:g.analysis.inks.map(c=>({...c}))}}:{})}))},lines:[],printCents:0,notes:[]};
  });
  const runs=new Map<string,GroupWork[]>();
  for(const item of work){
    const {project,product}=item.input;
    if(!project.quantity)continue;
    const groups=item.response.screenGroups!;
    const expectsScreen=groups.length>0||project.layers.some(l=>l.visible&&isScreenLayer(project,l))||!item.dtf;
    const conflict=printApplicationConflict(project);
    if(conflict&&!item.response.problems.includes(conflict))item.response.problems.push(conflict);
    // A hidden screen layer is still preserved in the saved design; it does
    // not require a separate visible artwork proof or Pantone book.
    if(expectsScreen&&!supportsScreenPrinting(product))item.response.problems.push('Шелкография недоступна для этого изделия.');
    if(expectsScreen&&!settings.book.length)item.response.problems.push('Книга красок не настроена: стоимость уточнит менеджер.');
    if(expectsScreen&&!groups.length&&!item.response.problems.length)item.response.problems.push('В макете нет принтов внутри зоны печати.');
    for(const [index,g] of groups.entries()){
      const label=(sizeMode(product)==='fixed'?'':g.size+' · ')+g.label;
      if(!screenTechnologyAllowed(g.technology,project.color)){
        item.response.problems.push(`${label}: выбранный тип краски недоступен для цвета ткани.`);continue;
      }
      if(g.hasVisibleArtwork===false||g.analysis?.status==='empty'){
        item.response.problems.push(`${label}: нет видимых печатных красок.`);continue;
      }
      const inks=g.analysis?.inks??[];
      const forms=inks.length;
      // Physical screens, not unique Pantone names or tariff-only surcharges.
      // Report even when the quote is manual; consult only real analysis, not a
      // generic failure or an empty raster. The underbase is already in inks.
      const limitCode=g.analysis?.reviewCodes?.includes('form-limit')??false;
      if(g.hasVisibleArtwork===true&&forms&&(g.analysis?.status==='ok'||limitCode)){
        const extra=[...new Set(g.effects)].reduce((sum,id)=>{
          const effect=screenEffectChoice(settings,id);
          return sum+(effect?.enabled?effect.extraForms:0);
        },0);
        const estimate=Math.max(forms,limitCode?settings.maxForms+1:0)+extra;
        if(estimate>settings.maxForms)g.formLimit={estimatedForms:estimate,maxForms:settings.maxForms,
          atLeast:(limitCode&&forms<=settings.maxForms)||!!g.analysis?.reviewCodes?.includes('complex')};
      }
      if(g.analysis?.status!=='ok'||!forms){
        item.response.problems.push(`${label}: ${g.analysis?.reason??'Не удалось подтвердить необходимое количество форм. Стоимость уточнит менеджер.'}`);continue;
      }
      if(g.technology==='plastisol'&&project.color.toLowerCase()!=='#ffffff'&&!inks.some(i=>i.role==='underbase')){
        item.response.problems.push(`${label}: требуется проверка белой подложки на цветной ткани.`);continue;
      }
      // Проверяем отдельно: отсутствующий/устаревший формат, неутверждённая
      // технология и лишние физические формы никогда не получают цену.
      const check=tariffParts(settings,{widthMm:g.widthMm,heightMm:g.heightMm,quantity:g.quantity,forms,technology:g.technology,effects:g.effects});
      if(!check.ok){item.response.problems.push(`${label}: ${check.reason}`);continue;}
      g.forms=check.physicalForms;
      if(item.response.problems.length)continue;
      // Не доверяем совпадению маленьких изображений. Нужен канонический ключ
      // серверного рендера с точными физическими габаритами и clipping.
      // Технология, набор красок, ткань и эффекты также обязаны совпадать.
      const key=g.designKey?JSON.stringify([g.designKey,Math.round(g.widthMm*UNIT),Math.round(g.heightMm*UNIT),check.format.id,
        project.color.toLowerCase(),g.technology,[...g.effects].sort(),inks.map(i=>[i.role,i.name,i.hex,i.sourceHex])]):
        JSON.stringify(['unique',item.input.id,index]);
      const entry={item,group:g,index,multiplier:screenHoodie(product)?settings.hoodieMultiplier:1,forms};
      const existing=runs.get(key);if(existing)existing.push(entry);else runs.set(key,[entry]);
    }
  }
  for(const entries of runs.values()){
    // Если иной принт делает позицию непригодной для авторасчёта, не используем
    // её тираж для скидки другим позициям, которые можно посчитать автоматически.
    const valid=entries.filter(e=>!e.item.response.problems.length);
    if(!valid.length)continue;
    const first=valid[0],qty=valid.reduce((sum,e)=>sum+e.group.quantity,0);
    const parts=tariffParts(settings,{widthMm:first.group.widthMm,heightMm:first.group.heightMm,quantity:qty,forms:first.forms,
      technology:first.group.technology,effects:first.group.effects});
    if(!parts.ok){for(const e of valid)e.item.response.problems.push(parts.reason);continue;}
    const weights=valid.map(e=>e.group.quantity*e.multiplier);
    const weightedQty=weights.reduce((a,b)=>a+b,0);
    const setupTotal=Math.round(cents(parts.setupRub)*weightedQty/qty),variableTotal=Math.round(cents(parts.rate)*weightedQty);
    const minimumTotal=cents(floorRub(settings,qty,parts.rate));
    if(!Number.isSafeInteger(Math.max(setupTotal+variableTotal,minimumTotal))){
      for(const e of valid)e.item.response.problems.push('Сумма превышает допустимый диапазон расчёта.');
      continue;
    }
    const setup=allocate(setupTotal,weights);
    // Для переменной части округляем полную сумму с коэффициентом, а не
    // сначала рубли на штуку (иначе дробные копейки завышают итог тиража).
    const variable=allocate(variableTotal,weights);
    const rawTotal=setup.reduce((a,b)=>a+b,0)+variable.reduce((a,b)=>a+b,0);
    const minExtra=allocate(Math.max(0,minimumTotal-rawTotal),valid.map(e=>e.group.quantity));
    valid.forEach((e,i)=>{
      const g=e.group,unit=rub(cents(parts.rate*e.multiplier)),total=setup[i]+variable[i]+minExtra[i];
      g.sharedRunQty=qty;g.forms=parts.physicalForms;g.setupRub=rub(setup[i]);g.printRub=rub(total);g.minimumAdjustmentRub=rub(minExtra[i]);
      e.item.printCents+=total;
      if(minExtra[i]>0)e.item.notes.push(`«${g.label}»: доплата до минимальной стоимости тиража ${rub(minExtra[i])} ₽.`);
      const prefix=sizeMode(e.item.input.product)==='fixed'?'':g.size+' · ';
      e.item.lines.push({label:prefix+g.label,count:g.quantity,format:g.format,widthMm:g.widthMm,heightMm:g.heightMm,members:g.members,
        areaMm2:Math.round(g.widthMm*g.heightMm),colors:parts.physicalForms,setupRub:rub(setup[i]),perItemRub:unit,
        screenGroup:{groupIndex:e.index,runQty:qty,forms:parts.physicalForms,setupRub:rub(setup[i])}});
    });
  }
  for(const item of work){
    const {project,product}=item.input,qty=project.quantity;
    if(!qty||item.response.problems.length||(!item.lines.length&&!item.dtf?.price)||(item.dtf&&!item.dtf.price))continue;
    // Independent decoration totals; blank garment charged exactly once.
    // Unknown garment cost stays null even for mixed designs.
    const garment=garmentPrice(product,project,qty,pricing);
    const garmentTotal=garment===null?null:rub(cents(garment*qty));
    const printCents=item.printCents+cents(item.dtf?.price?.printTotal??0);
    const totalCents=printCents+cents(garmentTotal??0);
    if(!Number.isSafeInteger(totalCents)){item.response.problems.push('Сумма превышает допустимый диапазон расчёта.');continue;}
    const total=rub(totalCents);
    item.lines.sort((a,b)=>a.screenGroup!.groupIndex-b.screenGroup!.groupIndex);
    const mixed=!!item.dtf?.dtfGroups?.length&&item.lines.length>0;
    const dtfLines=(item.dtf?.price?.lines??[]).map(line=>mixed?{...line,label:'ДТФ · '+line.label}:line);
    const screenLines=item.lines.map(line=>mixed?{...line,label:'Шелкография · '+line.label}:line);
    item.response.price={qty,total,perItem:rub(cents(total/qty)),printTotal:rub(printCents),garmentTotal,
      lines:[...dtfLines,...screenLines],notes:[...item.dtf?.price?.notes??[],...item.notes]};
  }
  return new Map(work.map(item=>[item.input.id,item.response]));
}
