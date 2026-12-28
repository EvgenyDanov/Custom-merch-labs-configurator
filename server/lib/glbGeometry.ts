import { glbMeshKeys } from '../../shared/glbBinding';

/** Чтение геометрии GLB без Three.js: нужно серверу, чтобы сопоставить развёртки мешей с выкройкой. */

export interface GlbMeshGeometry {
  /** Индекс меша в glTF. */
  index: number;
  /** Ключ привязки (см. shared/glbBinding.ts → glbMeshKeys). */
  key: string;
  name: string;
  materialName: string;
  /** Треугольники в UV: [u0,v0,u1,v1,u2,v2, …], все примитивы меша. */
  tris: Float32Array;
  uvMin: [number, number];
  uvMax: [number, number];
  /** Габарит и центр вершин в мировых единицах модели (без учёта трансформаций узлов). */
  size: [number, number, number];
  center: [number, number, number];
}

type Json = {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{ mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
  buffers?: Array<{ uri?: string; byteLength: number }>;
  bufferViews?: Array<{ buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }>;
  accessors?: Array<{ bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string; sparse?: unknown }>;
  meshes?: Array<{ name?: string; primitives?: Array<{ attributes?: Record<string, number>; indices?: number; material?: number; mode?: number }> }>;
  materials?: Array<{ name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[]; roughnessFactor?:number; metallicFactor?:number };
    extensions?: { KHR_materials_clearcoat?:{clearcoatFactor?:number;clearcoatRoughnessFactor?:number}; KHR_materials_specular?:{specularFactor?:number} } }>;
};

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** Делит GLB на JSON и BIN-блок. */
export function splitGlb(buf: Buffer): { json: Json; bin: Buffer | null } {
  let off = 12;
  let json: Json | null = null;
  let bin: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    off += 8;
    if (type === 0x4e4f534a) json = JSON.parse(buf.toString('utf8', off, off + len).replace(/[\u0000\u0020]+$/g, '')) as Json;
    else if (type === 0x004e4942 && !bin) bin = buf.subarray(off, off + len);
    off += len;
  }
  if (!json) throw new Error('В GLB нет JSON-блока.');
  return { json, bin };
}

export function glbReader(buf: Buffer) {
  const { json, bin } = splitGlb(buf);
  const buffers: Array<Buffer | null> = (json.buffers ?? []).map((b, i) => {
    if (!b.uri) return i === 0 ? bin : null;
    const m = /^data:[^;,]*;base64,(.*)$/s.exec(b.uri);
    return m ? Buffer.from(m[1], 'base64') : null; // внешние файлы не поддерживаем
  });

  const read = (index: number): { data: Float64Array; n: number } | null => {
    const a = json.accessors?.[index];
    if (!a || a.sparse || a.bufferView === undefined) return null;
    const bv = json.bufferViews?.[a.bufferView];
    const src = bv ? buffers[bv.buffer] : null;
    if (!bv || !src) return null;
    const n = COMPONENTS[a.type];
    const size = BYTES[a.componentType];
    if (!n || !size) return null;
    const stride = bv.byteStride || n * size;
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    if (!Number.isSafeInteger(a.count) || a.count < 0 || stride < n * size || base < 0 ||
      base + (a.count - 1) * stride + n * size > src.length) throw new Error('Неверные границы массива GLB.');
    const out = new Float64Array(a.count * n);
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < n; c++) {
        const o = base + i * stride + c * size;
        let v: number;
        switch (a.componentType) {
          case 5126: v = src.readFloatLE(o); break;
          case 5125: v = src.readUInt32LE(o); break;
          case 5123: v = src.readUInt16LE(o); if (a.normalized) v /= 65535; break;
          case 5121: v = src.readUInt8(o); if (a.normalized) v /= 255; break;
          case 5122: v = src.readInt16LE(o); if (a.normalized) v = Math.max(v / 32767, -1); break;
          default: v = src.readInt8(o); if (a.normalized) v = Math.max(v / 127, -1);
        }
        out[i * n + c] = v;
      }
    }
    return { data: out, n };
  };

  return { json, read };
}

export function readGlbGeometry(buf: Buffer): GlbMeshGeometry[] {
  const { json, read } = glbReader(buf);
  const keys = glbMeshKeys((json.meshes ?? []).map((m) => m.name));
  const result: GlbMeshGeometry[] = [];
  (json.meshes ?? []).forEach((mesh, index) => {
    const tris: number[] = [];
    const pmin = [Infinity, Infinity, Infinity], pmax = [-Infinity, -Infinity, -Infinity];
    let materialName = '';
    for (const prim of mesh.primitives ?? []) {
      if (prim.mode !== undefined && prim.mode !== 4) continue; // только треугольники
      if (materialName === '' && prim.material !== undefined) materialName = json.materials?.[prim.material]?.name ?? '';
      const uv = prim.attributes?.TEXCOORD_0 !== undefined ? read(prim.attributes.TEXCOORD_0) : null;
      const pos = prim.attributes?.POSITION !== undefined ? read(prim.attributes.POSITION) : null;
      if (pos) {
        for (let i = 0; i < pos.data.length; i += 3) for (let c = 0; c < 3; c++) {
          pmin[c] = Math.min(pmin[c], pos.data[i + c]);
          pmax[c] = Math.max(pmax[c], pos.data[i + c]);
        }
      }
      if (!uv) continue;
      const idx = prim.indices !== undefined ? read(prim.indices) : null;
      const count = idx ? idx.data.length : uv.data.length / 2;
      for (let i = 0; i + 2 < count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = idx ? idx.data[i + k] : i + k;
          tris.push(uv.data[vi * 2], uv.data[vi * 2 + 1]);
        }
      }
    }
    const t = Float32Array.from(tris);
    const uvMin: [number, number] = [Infinity, Infinity], uvMax: [number, number] = [-Infinity, -Infinity];
    for (let i = 0; i < t.length; i += 2) {
      uvMin[0] = Math.min(uvMin[0], t[i]); uvMax[0] = Math.max(uvMax[0], t[i]);
      uvMin[1] = Math.min(uvMin[1], t[i + 1]); uvMax[1] = Math.max(uvMax[1], t[i + 1]);
    }
    const ok = Number.isFinite(pmin[0]);
    result.push({
      index, key: keys[index], name: mesh.name ?? `mesh_${index}`, materialName, tris: t, uvMin, uvMax,
      size: ok ? [pmax[0] - pmin[0], pmax[1] - pmin[1], pmax[2] - pmin[2]] : [0, 0, 0],
      center: ok ? [(pmax[0] + pmin[0]) / 2, (pmax[1] + pmin[1]) / 2, (pmax[2] + pmin[2]) / 2] : [0, 0, 0],
    });
  });
  return result;
}
