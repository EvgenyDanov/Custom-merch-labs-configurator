import fs from 'node:fs';
import { glbMeshKeys } from '../../shared/glbBinding';
import type { Product } from '../../shared/types';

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
  const { json, errors } = inspectGlb(fs.readFileSync(filePath));
  if (errors.length) return errors;
  if (!(json.meshes ?? []).length) return ['В GLB нет ни одного меша.'];
  if (product.glbBindings?.length) return validateBindings(json, product);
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

/** Привязки мешей: каждая деталь с зоной печати имеет меш с UV, а меши из привязок есть в файле. */
function validateBindings(json: GlbJson, product: Product): string[] {
  const errors: string[] = [];
  const meshes = json.meshes ?? [];
  const keys = glbMeshKeys(meshes.map((m) => m.name));
  const hasUv = (i: number) => (meshes[i]?.primitives ?? []).some((p) => Number.isInteger(p.attributes?.TEXCOORD_0));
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
