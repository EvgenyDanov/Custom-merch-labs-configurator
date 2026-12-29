import { optionVisuals } from '../../shared/productOptions';
import fs from 'node:fs';
import { glbMeshKeys } from '../../shared/glbBinding';
import type { Product } from '../../shared/types';
import { isApparel } from '../../shared/productMode';
import { glbReader } from './glbGeometry';

type GlbJson = {
  asset?: { version?: string };
  materials?: Array<{ name?: string }>;
  nodes?: Array<{ name?: string; mesh?: number }>;
  meshes?: Array<{ name?: string; primitives?: Array<{ attributes?: Record<string, number>; material?: number }> }>;
};


/** Читает JSON chunk GLB 2.0 и проверяет контракт материалов/UV без подмены полноценной загрузки Three.js. */
export function inspectGlb(buffer: Buffer): { json: GlbJson; errors: string[] } {
  const errors: string[] = [];
  if (buffer.length < 20 || buffer.toString('ascii', 0, 4) !== 'glTF' || buffer.readUInt32LE(4) !== 2 || buffer.readUInt32LE(8) !== buffer.length) {
    return { json: {}, errors: ['Файл не является корректным бинарным GLB 2.0.'] };
  }
  let offset = 12;
  let json: GlbJson | null = null;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    offset += 8;
    if (length % 4 !== 0 || offset + length > buffer.length) {
      errors.push('Повреждена структура GLB: неверная длина блока.');
      break;
    }
    if (type === 0x4e4f534a) {
      try {
        json = JSON.parse(buffer.toString('utf8', offset, offset + length).replace(/[\u0000\u0020]+$/g, '')) as GlbJson;
      } catch {
        errors.push('В GLB отсутствует корректный JSON-блок glTF.');
      }
      break;
    }
    offset += length;
  }
  if (!json && !errors.length) errors.push('В GLB не найден JSON-блок.');
  if (json && json.asset?.version !== '2.0') errors.push('В GLB ожидается asset.version = "2.0".');
  return { json: json ?? {}, errors };
}

export function validateProductGlb(filePath: string, product: Product): string[] {
  if (!fs.existsSync(filePath)) return ['Файл GLB изделия не найден на сервере.'];
  const buffer=fs.readFileSync(filePath);
  const { json, errors } = inspectGlb(buffer);
  if (errors.length) return errors;
  if (!(json.meshes ?? []).length) return ['В GLB нет ни одного меша.'];
  if (product.glbBindings?.length) {
    const issues=validateBindings(json,product);
    if (isApparel(product) || issues.length) return issues;
    return validateGenericGeometry(buffer,product);
  }
  if (!isApparel(product)) return ['Для зон нанесения настройте явную привязку к мешам GLB с UV-развёрткой.'];
  // Старый формат без привязок: материалы fabric и print_<ключ>.
  const materials = json.materials ?? [];
  const materialIndexes = new Map(materials.map((m, i) => [m.name ?? '', i]));
  const required = ['fabric', ...product.pieces.map((p) => `print_${p.glbKey || p.id}`)];
  const missing = required.filter((name) => !materialIndexes.has(name));
  if (missing.length) errors.push(`В GLB отсутствуют обязательные материалы: ${missing.join(', ')}.`);

  const used = new Set<number>();
  const withUv = new Set<number>();
  const withPosition = new Set<number>();
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      if (primitive.material === undefined) continue;
      used.add(primitive.material);
      if (primitive.attributes && Number.isInteger(primitive.attributes.TEXCOORD_0)) withUv.add(primitive.material);
      if (primitive.attributes && Number.isInteger(primitive.attributes.POSITION)) withPosition.add(primitive.material);
    }
  }
  for (const name of required) {
    const index = materialIndexes.get(name);
    if (index === undefined) continue;
    if (!used.has(index)) errors.push(`Материал ${name} не назначен ни одному мешу GLB.`);
    if (!withUv.has(index)) errors.push(`У геометрии материала ${name} отсутствует UV-атрибут TEXCOORD_0.`);
    if (!withPosition.has(index)) errors.push(`У геометрии материала ${name} отсутствует атрибут вершин POSITION.`);
  }
  return errors;
}

/** Проверяем содержимое развёрток и присутствие печатных мешей в выбранной сцене.
 * Только для универсальных изделий, где совпадение имён ничего не говорит о геометрии зоны. */
function validateGenericGeometry(buffer:Buffer, product:Product):string[] {
  try {
    const {json,read}=glbReader(buffer);
    const keys=glbMeshKeys((json.meshes??[]).map(mesh=>mesh.name));
    const reachable=new Set<number>(),seen=new Set<number>();
    const roots=json.scenes?.[json.scene??0]?.nodes??[];
    if ((json.nodes?.length??0)>100_000 || (json.meshes?.length??0)>10_000 || roots.length>100_000)
      throw new Error('В GLB слишком много узлов или мешей.');
    const stack=[...roots];
    let edges=0;
    while(stack.length) {
      const index=stack.pop()!;
      if(seen.has(index))continue;
      seen.add(index);
      const node=json.nodes?.[index];
      if(node?.mesh!==undefined)reachable.add(node.mesh);
      if(node?.children)for(const child of node.children) {
        if(++edges>200_000)throw new Error('В GLB слишком много связей между узлами.');
        stack.push(child);
      }
    }
    const issues:string[]=[];
    const visualKeys=new Set((product.options??[]).flatMap(o=>[
      ...optionVisuals(o).flatMap(v=>[...(v.meshColors??[]).map(c=>c.meshKey),...(v.heatReveal?.meshKeys??[]),...(v.glitter?.meshKeys??[])]),
      ...(o.colorwaySettings?.customTargets?.meshKeys??[])
    ]));
    for(const key of visualKeys)if(!reachable.has(keys.indexOf(key)))
      issues.push(`Меш варианта «${key}» отсутствует в основной сцене GLB.`);
    const verified=new Map<string,boolean>();
    const componentBytes:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
    const accessorFits=(accessor:NonNullable<typeof json.accessors>[number],n:number)=>{
      if(!Number.isInteger(accessor.bufferView)||accessor.sparse) return false;
      const view=json.bufferViews?.[accessor.bufferView!];
      if(!view||!Number.isInteger(view.buffer))return false;
      const declared=json.buffers?.[view.buffer]?.byteLength;
      const bytes=componentBytes[accessor.componentType];
      if(!bytes)return false;
      const stride=view.byteStride??n*bytes,offset=accessor.byteOffset??0,viewOffset=view.byteOffset??0;
      if(![stride,offset,viewOffset,view.byteLength,declared].every(Number.isSafeInteger))return false;
      return stride>=n*bytes && offset>=0 && viewOffset>=0 && view.byteLength>0 &&
        offset+(accessor.count-1)*stride+n*bytes<=view.byteLength && viewOffset+view.byteLength<=declared!;
    };
    let coordinates=0;
    for(const binding of product.glbBindings??[]) if(binding.role==='print') {
      const idx=keys.indexOf(binding.mesh);
      if(!reachable.has(idx)) {
        issues.push(`Печатный меш «${binding.mesh}» отсутствует в основной сцене GLB.`);
        continue;
      }
      const valid=(json.meshes?.[idx]?.primitives??[]).every(primitive=>{
        if(primitive.mode!==undefined && primitive.mode!==4)return false;
        const uvIndex=primitive.attributes?.TEXCOORD_0,posIndex=primitive.attributes?.POSITION;
        const key=uvIndex+':'+posIndex+':'+primitive.indices;
        if(verified.has(key))return verified.get(key)!;
        const uvAccess=uvIndex!==undefined?json.accessors?.[uvIndex]:undefined;
        const posAccess=posIndex!==undefined?json.accessors?.[posIndex]:undefined;
        let ok=false;
        if(uvIndex!==undefined && posIndex!==undefined && uvAccess?.type==='VEC2' && posAccess?.type==='VEC3' &&
            Number.isSafeInteger(uvAccess.count) && uvAccess.count>=3 && uvAccess.count===posAccess.count) {
          coordinates+=uvAccess.count*5;
          if(coordinates>16_000_000) throw new Error('Слишком много координат печатных мешей. Упростите GLB.');
          const uv=accessorFits(uvAccess,2)?read(uvIndex):null,pos=accessorFits(posAccess,3)?read(posIndex):null;
          if(uv && pos && uv.data.every(Number.isFinite) && pos.data.every(Number.isFinite)) {
            let minU=Infinity,minV=Infinity,maxU=-Infinity,maxV=-Infinity;
            for(let i=0;i<uv.data.length;i+=2) {
              minU=Math.min(minU,uv.data[i]);maxU=Math.max(maxU,uv.data[i]);
              minV=Math.min(minV,uv.data[i+1]);maxV=Math.max(maxV,uv.data[i+1]);
            }
            const indicesAccess=primitive.indices===undefined?undefined:json.accessors?.[primitive.indices];
            let indices:Float64Array|undefined;
            if(primitive.indices!==undefined) {
              if(indicesAccess?.type!=='SCALAR'||![5121,5123,5125].includes(indicesAccess.componentType)||
                  !Number.isSafeInteger(indicesAccess.count)||indicesAccess.count<3||indicesAccess.normalized||!accessorFits(indicesAccess,1))return false;
              coordinates+=indicesAccess.count;
              if(coordinates>16_000_000) throw new Error('Слишком много координат печатных мешей. Упростите GLB.');
              indices=read(primitive.indices)?.data;
              if(!indices)return false;
            }
            const count=indices?.length??uvAccess.count;
            let surface=false;
            if(count%3!==0)return false;
            for(let i=0;i<count;i+=3) {
              const a=indices?.[i]??i,b=indices?.[i+1]??i+1,c=indices?.[i+2]??i+2;
              if(![a,b,c].every(v=>Number.isSafeInteger(v)&&v>=0&&v<uvAccess.count))return false;
              const ax=uv.data[a*2],ay=uv.data[a*2+1],bx=uv.data[b*2],by=uv.data[b*2+1],cx=uv.data[c*2],cy=uv.data[c*2+1];
              if(Math.abs((bx-ax)*(cy-ay)-(by-ay)*(cx-ax))>1e-12)surface=true;
            }
            ok=surface && maxU-minU>1e-8 && maxV-minV>1e-8;
          }
        }
        verified.set(key,ok);
        return ok;
      });
      if(!valid)issues.push(`Меш «${binding.mesh}» не имеет корректной UV-развёртки. Проверьте POSITION и TEXCOORD_0.`);
    }
    return issues;
  } catch(e) {
    return ['Не удалось проверить печатные UV-развёртки GLB: '+(e instanceof Error?e.message:'неверная геометрия')];
  }
}


/** Привязки мешей: каждая деталь с зоной печати имеет меш с UV, а меши из привязок есть в файле. */
function validateBindings(json: GlbJson, product: Product): string[] {
  const errors: string[] = [];
  const meshes = json.meshes ?? [];
  const keys = glbMeshKeys(meshes.map((m) => m.name));
  const hasUv = (i: number) => {
    const primitives=meshes[i]?.primitives ?? [];
    // У универсального изделия нельзя угадать область нанесения из части меша;
    // каждый примитив привязанного меша должен иметь геометрию и UV.
    return isApparel(product) ? primitives.some(p=>Number.isInteger(p.attributes?.TEXCOORD_0)) :
      primitives.length>0 && primitives.every(p=>Number.isInteger(p.attributes?.POSITION) && Number.isInteger(p.attributes?.TEXCOORD_0));
  };
  if (!isApparel(product)) {
    const seen=new Set<string>();
    for (const binding of product.glbBindings!) {
      if (!keys.includes(binding.mesh)) errors.push(`Меш «${binding.mesh}» не найден в GLB.`);
      if (seen.has(binding.mesh)) errors.push(`Меш «${binding.mesh}» привязан несколько раз.`);
      seen.add(binding.mesh);
      if (!['print','fabric','static','hidden'].includes(binding.role)) errors.push(`Проверьте роль меша «${binding.mesh}».`);
      if (binding.role==='print' && !product.pieces.some(piece=>piece.id===binding.pieceId && piece.printable!==false)) errors.push(`Меш «${binding.mesh}» должен ссылаться на существующую зону нанесения.`);
    }
  }
  const find = (key: string) => {
    const i = keys.indexOf(key);
    return i < 0 ? undefined : hasUv(i);
  };
  for (const piece of product.pieces) {
    if (piece.printable === false) continue;
    const b = product.glbBindings!.filter((x) => x.role === 'print' && x.pieceId === piece.id);
    if (!b.length) errors.push(`Деталь «${piece.name}» не привязана к мешу GLB (раздел «Привязка мешей»).`);
    for (const x of b) {
      const uv = find(x.mesh);
      if (uv === undefined) errors.push(`Меш «${x.mesh}» не найден в GLB. Загрузите модель заново или поправьте привязку.`);
      else if (!uv) errors.push(`У меша «${x.mesh}» нет UV-развёртки (TEXCOORD_0): печать на нём невозможна.`);
    }
  }
  return errors;
}
