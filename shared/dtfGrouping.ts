import ClipperLib from 'clipper-lib';
import { dtfFormat, type DtfRates } from './dtf';
import { isApparel } from './productMode';
import { pointInPolygon } from './geometry';
import { CLUSTER_GAP_MM, isPrintable, isPrintPlaced, layerExtent, outsideContourRatio, type PrintGroup } from './prints';
import { printSafeZone, printTouchesMargin, type PrintSafeZone } from './printSafeZone';
import type { DtfGroupPlan, Layer, Piece, PriceLine, Product, Project, Pt } from './types';

type Bounds = Pick<DtfGroupPlan, 'x0'|'y0'|'x1'|'y1'>;
type Format = NonNullable<ReturnType<typeof dtfFormat>>;
interface Footprint extends Bounds {
  layer: Layer;
  index: number;
  member: NonNullable<PriceLine['members']>[number];
  paths: ClipperLib.Paths;
}
interface Atom extends Bounds { members: Footprint[] }
export interface DtfPrintGroup extends PrintGroup {
  plan: DtfGroupPlan;
  members: NonNullable<PriceLine['members']>;
  format?: Format;
}
interface DtfGrouping {
  prints: DtfPrintGroup[];
  outside: Array<{layer:Layer; piece:Piece; reason:'not-printable'|'off-piece'|'fully-clipped'}>;
  /** Для больших наборов, где исчерпывающий перебор слишком дорог. */
  approximate: boolean;
}

// Та же точность геометрии, что у контура безопасной зоны: 1/1000 мм.
const UNIT = 1000;
const intPath = (points: Pt[]): ClipperLib.Path => points.map(([x,y])=>({X:Math.round(x*UNIT),Y:Math.round(y*UNIT)}));
const extentWidth = (b:Bounds)=>b.x1-b.x0;
const extentHeight = (b:Bounds)=>b.y1-b.y0;
const unite = (a:Bounds,b:Bounds):Bounds=>({
  x0:Math.min(a.x0,b.x0), y0:Math.min(a.y0,b.y0),
  x1:Math.max(a.x1,b.x1), y1:Math.max(a.y1,b.y1),
});
const boundsOverlap = (a:Bounds,b:Bounds)=> a.x0<b.x1 && b.x0<a.x1 && a.y0<b.y1 && b.y0<a.y1;
const hasArea = (paths:ClipperLib.Paths)=>Math.abs(paths.reduce((sum,p)=>sum+ClipperLib.Clipper.Area(p),0))>0;

function intersection(a:ClipperLib.Paths,b:ClipperLib.Paths):ClipperLib.Paths {
  if (!a.length || !b.length) return [];
  const clipper=new ClipperLib.Clipper();
  clipper.AddPaths(a,ClipperLib.PolyType.ptSubject,true);
  clipper.AddPaths(b,ClipperLib.PolyType.ptClip,true);
  const paths:ClipperLib.Paths=[];
  clipper.Execute(ClipperLib.ClipType.ctIntersection,paths,ClipperLib.PolyFillType.pftEvenOdd,ClipperLib.PolyFillType.pftEvenOdd);
  return paths;
}

function rectangle(l:Layer):Pt[] {
  const r=l.rotation*Math.PI/180, cos=Math.cos(r), sin=Math.sin(r);
  const hw=l.width/2,hh=l.height/2;
  return ([[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]] as Pt[]).map(([x,y])=>
    [l.cx+x*cos-y*sin,l.cy+x*sin+y*cos]);
}

function footprint(layer:Layer,index:number,label:string,scale:number,zone?:PrintSafeZone,inner?:ClipperLib.Paths,forceClip=false):Footprint|undefined {
  const box=layerExtent(layer);
  if (!(extentWidth(box)>0 && extentHeight(box)>0)) return undefined;
  let paths=[intPath(rectangle(layer))], bounds=box;
  if (zone) {
    const centerInside=zone.inner.reduce((inside,path)=>inside!==pointInPolygon(layer.cx,layer.cy,path),false);
    // Внутренние слои сохраняют точные прежние габариты, в частности на границах A4/A3.
    if (forceClip || !centerInside || printTouchesMargin(zone,layer)) {
      paths=intersection(paths,inner??[]);
      if (!hasArea(paths)) return undefined;
      const rect=ClipperLib.JS.BoundsOfPaths(paths);
      const near=(v:number,edge:number)=>Math.abs(v-edge)<=1/UNIT ? edge : v;
      bounds={
        x0:Math.max(box.x0,near(rect.left/UNIT,box.x0)),
        y0:Math.max(box.y0,near(rect.top/UNIT,box.y0)),
        x1:Math.min(box.x1,near(rect.right/UNIT,box.x1)),
        y1:Math.min(box.y1,near(rect.bottom/UNIT,box.y1)),
      };
    }
  }
  if (!(extentWidth(bounds)>0 && extentHeight(bounds)>0)) return undefined;
  return {...bounds,layer,index,paths,member:{label,widthMm:extentWidth(bounds)*scale,heightMm:extentHeight(bounds)*scale}};
}

/** Компоненты связности с сохранением первого порядка. */
function components<T>(items:T[],linked:(a:T,b:T)=>boolean):T[][] {
  const parent=items.map((_,i)=>i);
  const find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]));
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++) if(find(i)!==find(j)&&linked(items[i],items[j]))parent[find(j)]=find(i);
  const groups=new Map<number,T[]>();
  items.forEach((v,i)=>{const key=find(i); const group=groups.get(key); if(group) group.push(v); else groups.set(key,[v]);});
  return [...groups.values()];
}

const toAtom=(items:Footprint[]):Atom=>({...items.reduce<Bounds>(unite,items[0]),members:items});
function merge(a:Atom,b:Atom):Atom {return {...unite(a,b),members:[...a.members,...b.members]};}
const positionKey=(a:Atom,b:Atom)=>a.y0-b.y0||a.x0-b.x0||a.members[0].index-b.members[0].index;

// Перебор всех разбиений на вмещающиеся форматы. Стоимость в целых копейках;
// при равной сумме предпочитаем меньше производственных нанесений.
const EXACT_LIMIT=13;
function exactPartition(atoms:Atom[],cost:(b:Bounds)=>number):Atom[] {
  const n=atoms.length, full=(1<<n)-1;
  const boxes:Bounds[]=new Array(full+1), costs=new Float64Array(full+1);
  for(let mask=1;mask<=full;mask++){
    const bit=mask&-mask,i=31-Math.clz32(bit),rest=mask^bit;
    boxes[mask]=rest?unite(atoms[i],boxes[rest]):atoms[i];
    costs[mask]=cost(boxes[mask]);
  }
  const score=new Float64Array(full+1).fill(Infinity), count=new Uint8Array(full+1), choice=new Uint16Array(full+1);
  score[0]=0;
  for(let mask=1;mask<=full;mask++){
    const bit=mask&-mask;
    // Только подмножества с первым элементом, чтобы одни и те же разбиения не считать дважды.
    for(let sub=mask;sub;sub=(sub-1)&mask){
      if (!(sub&bit) || !Number.isFinite(costs[sub])) continue;
      const rest=mask^sub, total=costs[sub]+score[rest], groups=count[rest]+1;
      if(total<score[mask] || (total===score[mask]&&groups<count[mask])){
        score[mask]=total;count[mask]=groups;choice[mask]=sub;
      }
    }
  }
  const result:Atom[]=[];
  for(let mask=full;mask;){
    const sub=choice[mask]; // одиночные элементы заведомо вмещаются
    if(!sub)throw new Error('Внутренняя ошибка группировки ДТФ');
    result.push({...boxes[sub],members:atoms.flatMap((a,i)=>sub&(1<<i)?a.members:[])});
    mask^=sub;
  }
  return result;
}

/** Ограниченный по времени поиск для сложных раскладок. Сравниваем с раздельной
 * печатью и объединяем только при снижении цены или равной цене и меньшем
 * числе листов. Пробуем три совместных нанесения даже тогда, когда пара невыгодна.
 */
function economicalPartition(atoms:Atom[],cost:(b:Bounds)=>number):Atom[] {
  const groups=atoms.slice();
  while(groups.length>1){
    const rates=groups.map(cost);
    let bestSaving=0, best:number[]|undefined, combined:Atom|undefined;
    const consider=(indices:number[],box:Bounds)=>{
      const saving=indices.reduce((s,i)=>s+rates[i],0)-cost(box);
      if (saving<0 || !Number.isFinite(saving)) return;
      if(!best || saving>bestSaving || (saving===bestSaving&&indices.length>best.length)){
        bestSaving=saving;best=indices;
        // Вычисляем членов только для нового лучшего варианта.
        combined={...box,members:indices.flatMap(i=>groups[i].members)};
      }
    };
    for(let i=0;i<groups.length;i++) for(let j=i+1;j<groups.length;j++){
      const box=unite(groups[i],groups[j]);
      if(!Number.isFinite(cost(box)))continue;
      consider([i,j],box);
      for(let k=j+1;k<groups.length;k++) consider([i,j,k],unite(box,groups[k]));
    }
    if(!best||!combined)break;
    const indices=best as number[];
    for(let i=indices.length-1;i>=0;i--)groups.splice(indices[i],1);
    groups.push(combined);
    groups.sort(positionKey);
    if(groups.length<=EXACT_LIMIT) return exactPartition(groups,cost);
  }
  return groups;
}

/**
 * Единый план цены и производственной выгрузки. Оптимизируем отдельно для каждой
 * детали и каждого размера; печатный формат учитывает реальное положение слоёв.
 * Перекрывающиеся рисунки — неделимые компоненты: нельзя нарушать наложение.
 */
export function planQuoteGroups(product:Pick<Product,'pieces'|'productMode'|'printMarginMm'>,
    project:Pick<Project,'layers'|'size'|'safeMarginMm'>, scale:number):DtfGrouping {
  return planDtfGroups(product,project,scale,undefined,0);
}

export function planDtfGroups(product:Pick<Product,'pieces'|'productMode'|'printMarginMm'>,project:Pick<Project,'layers'|'size'|'safeMarginMm'>,
    scale:number,rates:DtfRates|undefined,rateIndex:number):DtfGrouping {
  const result:DtfGrouping={prints:[],outside:[],approximate:false};
  const formatFor=(b:Bounds)=>rates?dtfFormat(extentWidth(b)*scale,extentHeight(b)*scale):undefined;
  const cost=(b:Bounds)=>{const f=formatFor(b);return f&&rates?Math.round(rates[f.key][rateIndex]*100):Infinity;};
  const minimumCost=rates?Math.min(...Object.values(rates).map(row=>Math.round(row[rateIndex]*100))):Infinity;
  const forceClip=!isApparel(product);
  const requestedMargin=project.safeMarginMm ?? (forceClip?product.printMarginMm:0);
  const margin=typeof requestedMargin==='number' && requestedMargin>0 ? requestedMargin/scale : 0;
  for (const piece of product.pieces) {
    const items:Footprint[]=[];
    let zone:PrintSafeZone|undefined, inner:ClipperLib.Paths|undefined;
    let ordinal=0;
    for(const [index,layer] of project.layers.entries()){
      if(layer.pieceId!==piece.id||!layer.visible)continue;
      if(!isPrintable(piece)){result.outside.push({piece,layer,reason:'not-printable'});continue;}
      if(!forceClip&&!isPrintPlaced(piece,layer)){result.outside.push({piece,layer,reason:'off-piece'});continue;}
      // На детали без размещённых видимых слоёв дорогая геометрия не нужна.
      if((forceClip||margin>0)&&!zone){zone=printSafeZone(piece.contour,margin);inner=zone.inner.map(intPath);}
      const item=footprint(layer,index,'Принт '+(++ordinal),scale,zone,inner,forceClip);
      if(item)items.push(item);
      else if(zone)result.outside.push({piece,layer,reason:'fully-clipped'});
    }
    if(!items.length)continue;
    // Компоненты реального перекрытия (не произвольный зазор из старой группировки).
    // Сохраняем исходную последовательность слоёв внутри финальной группы.
    const atoms=rates?components(items,(a,b)=>boundsOverlap(a,b)&&hasArea(intersection(a.paths,b.paths))).map(toAtom).sort(positionKey):[];
    const oversized=atoms.filter(a=>!formatFor(a));
    const fit=atoms.filter(a=>!!formatFor(a));
    const built:Atom[]=rates?[...oversized]:[toAtom(items)];
    // Если пара не помещается ни в один формат, они не могут оказаться в одной
    // группе. Независимые компоненты можно оптимизировать отдельно.
    for(const unit of rates?components(fit,(a,b)=>!!formatFor(unite(a,b))):[]){
      if(unit.length===1){built.push(unit[0]);continue;}
      const all=unit.reduce(merge);
      // Доказуемый минимум, в т.ч. при большом числе слоёв.
      if(cost(all)<=2*minimumCost){built.push(all);continue;}
      if(unit.length<=EXACT_LIMIT) built.push(...exactPartition(unit,cost));
      else {
        result.approximate=true;
        let best=economicalPartition(unit,cost);
        // Старую близкую раскладку используем как дополнительную исходную точку,
        // если её группы помещаются в формат. Не делаем новый вариант дороже неё.
        const legacy=components(unit,(a,b)=>a.x0-CLUSTER_GAP_MM<b.x1&&b.x0-CLUSTER_GAP_MM<a.x1&&a.y0-CLUSTER_GAP_MM<b.y1&&b.y0-CLUSTER_GAP_MM<a.y1)
          .flatMap(cluster=>{const box=cluster.reduce(merge);return formatFor(box)?[box]:cluster;});
        const improved=economicalPartition(legacy,cost);
        const total=(groups:Atom[])=>groups.reduce((sum,g)=>sum+cost(g),0);
        if(total(improved)<total(best)||(total(improved)===total(best)&&improved.length<best.length)) best=improved;
        built.push(...best);
      }
    }
    built.sort(positionKey);
    for(const [i,group] of built.entries()){
      const members=group.members.sort((a,b)=>a.index-b.index);
      const layers=members.map(m=>m.layer);
      const label=built.length>1?`${piece.name}, принт ${i+1}`:piece.name;
      const format=formatFor(group);
      const {x0,y0,x1,y1}=group;
      result.prints.push({
        piece,label,layers,x0,y0,x1,y1,
        outsideRatio:layers.reduce((sum,l)=>sum+outsideContourRatio(piece,l),0)/layers.length,
        format,members:members.map(m=>m.member),
        plan:{size:project.size,pieceId:piece.id,layerIds:layers.map(l=>l.id),layerIndices:members.map(m=>m.index),label,
          ...(format?{format:format.name}:{}),x0,y0,x1,y1},
      });
    }
  }
  return result;
}
