import type { Product, Project, Layer, Piece, SizeOption } from './types';
import { sizeMode, FIXED_SIZE } from './productMode';

export function baseSize(p:Product) {
  return (p.sizes.find(s=>s.name===p.baseSize) ?? p.sizes.find(s=>s.scale===1) ?? p.sizes[0])?.name ?? '';
}

export const measures = ['widthCm','lengthCm','sleeveCm'] as const;
export const isSleeve = (p:Piece) => p.side==='left' || p.side==='right' || (p.side==='other' && /рукав|sleeve/i.test(p.name));

// У рукава с прямым нижним срезом ищем протяжённый край напротив оката.
// Ось задаётся в координатах SVG, независимо от поворота детали на экране.
export function sleeveAxis(p:Piece, lengthCm?:number):'x'|'y' {
  if (p.sleeveAxis) return p.sleeveAxis;
  const spans = [0,0,0,0];
  for (let i=0;i<p.contour.length;i++) {
    const [x,y]=p.contour[i], [u,v]=p.contour[(i+1)%p.contour.length];
    if (Math.max(x,u)<p.width*.025) spans[0]+=Math.abs(y-v)/p.height;
    if (Math.min(x,u)>p.width*.975) spans[1]+=Math.abs(y-v)/p.height;
    if (Math.max(y,v)<p.height*.025) spans[2]+=Math.abs(x-u)/p.width;
    if (Math.min(y,v)>p.height*.975) spans[3]+=Math.abs(x-u)/p.width;
  }
  const vertical=Math.max(spans[0],spans[1]), horizontal=Math.max(spans[2],spans[3]);
  if (Math.abs(vertical-horizontal)>.25) return vertical>horizontal ? 'x':'y';
  return lengthCm && Math.abs(p.width-lengthCm*10)<Math.abs(p.height-lengthCm*10) ? 'x':'y';
}

export function referenceMeasures(p:Product,base:SizeOption) {
  // Product dimensions are not the dimensions of the printable zone.
  if(sizeMode(p)!=='apparel') return {widthCm:base?.widthCm,lengthCm:base?.lengthCm,sleeveCm:undefined};
  const body=p.pieces.find(pc=>pc.side==='front') ?? p.pieces.find(pc=>pc.side==='back')
    ?? p.pieces.filter(pc=>!isSleeve(pc)).sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const arm=p.pieces.find(isSleeve);
  return {
    widthCm:base.widthCm ?? (body && body.width/10),
    lengthCm:base.lengthCm ?? (body && body.height/10),
    sleeveCm:base.sleeveCm ?? (arm && (sleeveAxis(arm)==='x'?arm.width:arm.height)/10),
  };
}

export function ratios(p:Product,base:SizeOption,row:SizeOption) {
  if(sizeMode(p)==='fixed') return {width:1,length:1,sleeve:undefined};
  const ref=referenceMeasures(p,base);
  const ratio=(key:typeof measures[number])=>row===base && ref[key] ? 1 :
    row[key] && ref[key] ? row[key]/ref[key] : undefined;
  return {width:ratio('widthCm'),length:ratio('lengthCm'),sleeve:sizeMode(p)==='apparel'?ratio('sleeveCm'):undefined};
}

export function gridProblem(p:Product,base:SizeOption,publishing=false) {
  const mode=sizeMode(p);
  if(mode==='fixed') {
    if(publishing && (p.sizes.length!==1 || p.sizes[0]?.name!==FIXED_SIZE || p.sizes[0].scale!==1))
      return 'Для изделия без размерной сетки должен быть один фиксированный размер.';
    return;
  }
  if(mode==='dimensions') {
    for(const row of p.sizes) {
      const k=ratios(p,base,row);
      for(const [field,label,scale] of [['widthCm','Ширина',k.width],['lengthCm','Высота',k.length]] as const) {
        const n=row[field];
        if(n!==undefined && !(n>=.1 && n<=1000)) return row.name+' — проверьте поле «'+label+'».';
        if(scale!==undefined && !(scale>=.3&&scale<=3)) return row.name+' — '+label+' вне диапазона 30–300% от базы.';
        if(publishing && (n===undefined||scale===undefined)) return row.name+' — заполните поле «'+label+'» в габаритах изделия.';
      }
    }
    return;
  }
  const sleeves=p.pieces.some(isSleeve);
  if (publishing && !sleeves && p.sizes.some(row=>row.sleeveCm)) return 'Укажите левый или правый рукав в разделе «Детали и 3D» либо уберите мерку C.';
  const dimensions=['ширина','длина','длина рукава'];
  for (const row of p.sizes) {
    const factors=Object.values(ratios(p,base,row));
    for (const [i,key] of measures.entries()) {
      const n=row[key], k=factors[i];
      if (n!==undefined && !(n>=.1 && n<=1000)) return row.name+' — проверьте поле «'+dimensions[i]+'».';
      if (k!==undefined && !(k>=.3 && k<=3)) return row.name+' — '+dimensions[i]+' вне диапазона 30–300% от базы.';
      if (publishing && p.sizes.length>1 && !k && (i<2 || sleeves)) return row.name+' — заполните поле «'+dimensions[i]+'» в размерной сетке.';
    }
  }
}

function factors(p:Product,size:string) {
  const mode=sizeMode(p);
  const base=p.sizes.find(s=>s.name===baseSize(p));
  if(mode==='fixed'||!base) return (_pc:Piece)=>({x:1,y:1});
  const row=p.sizes.find(s=>s.name===size) ?? base;
  const k=ratios(p,base,row);
  const width=k.width ?? 1, length=k.length ?? 1;
  return (pc:Piece)=>{
    if (mode!=='apparel'||!isSleeve(pc)) return {x:width,y:length};
    const sleeve=k.sleeve ?? 1;
    return sleeveAxis(pc,base.sleeveCm)==='x' ? {x:sleeve,y:width} : {x:width,y:sleeve};
  };
}

// Геометрия проекции уже в миллиметрах выбранного размера. Исходную версию не меняем.
export function sizedProduct(p:Product,size:string):Product {
  const forPiece=factors(p,size);
  return {...p,sizes:p.sizes.map(s=>({...s,scale:1})), pieces:p.pieces.map(pc=>{
    const {x,y}=forPiece(pc);
    const sideways=pc.layout?.rotation===90 || pc.layout?.rotation===270;
    return {...pc,width:pc.width*x,height:pc.height*y,
      centerlineX:pc.centerlineX===undefined ? undefined : pc.centerlineX*x,
      necklineY:pc.necklineY===undefined ? undefined : pc.necklineY*y,
      layout:pc.layout && {...pc.layout,x:pc.layout.x*(sideways?y:x),y:pc.layout.y*(sideways?x:y)},
      contour:pc.contour.map(([u,v])=>[u*x,v*y])};
  })};
}

// В проекте со смешанным тиражом все слои записаны в реальных мм на размере предпросмотра.
export function moveLayers(p:Product,layers:Layer[],from:string,to:string):Layer[] {
  const a=factors(p,from), b=factors(p,to);
  return layers.map(l=>{
    const piece=p.pieces.find(pc=>pc.id===l.pieceId);
    if (!piece) return {...l};
    const old=a(piece), next=b(piece);
    return {...l,cx:l.cx*(next.x/old.x),cy:l.cy*(next.y/old.y)};
  });
}

export function variants(p:Product,project:Project) {
  if (!project.sizeQuantities) return [{product:sizeMode(p)==='dimensions'?sizedProduct(p,project.size):p,project,count:project.quantity}];
  return p.sizes.flatMap(({name})=>{
    const count=project.sizeQuantities![name];
    if (!count) return [];
    return [{product:sizedProduct(p,name),count,project:{...project,size:name,
      layers:moveLayers(p,project.layers,project.size,name)}}];
  });
}
