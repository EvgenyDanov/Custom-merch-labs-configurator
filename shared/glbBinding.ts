import type { GlbBinding, MeshRole, Piece } from './types';

/**
 * Привязка мешей GLB к деталям выкройки.
 * Модель из CLO 3D, Blender и т.п. не нужно готовить под сервис: каждый меш — это деталь модели,
 * сервис сам нормализует его UV-развёртку в прямоугольник выкройки, а админ только указывает,
 * какой меш какой детали соответствует (и при необходимости отражает/поворачивает развёртку).
 */

/** Ключ меша. Одинаковые имена различаются суффиксом по порядку обхода сцены. */
export const meshKey = (name: string, occurrence: number): string => {
  const base = name || 'mesh';
  return occurrence > 0 ? `${base}#${occurrence}` : base;
};

/**
 * Ключи мешей glTF (по индексу меша в файле): имя, для повторов суффикс #N, без имени — mesh_<индекс>.
 * Одинаково считается на сервере и в браузере. Меш с несколькими примитивами — один ключ (так экспортирует CLO).
 */
export function glbMeshKeys(names: Array<string | undefined>): string[] {
  const seen = new Map<string, number>();
  return names.map((n, i) => {
    const base = n || `mesh_${i}`;
    const k = seen.get(base) ?? 0;
    seen.set(base, k + 1);
    return k > 0 ? `${base}#${k}` : base;
  });
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const HIDDEN_RE = /avatar|mannequin|manikin|аватар|манекен|skin|head|голова|shoe|hair|eyes?|teeth|lash/i;

const SIDE_WORDS: Array<[Piece['side'], RegExp]> = [
  ['front', /front|перед|грудь|forward/i],
  ['back', /back|спин|зад/i],
  ['left', /(sleeve|рукав).*(l\b|left|лев)|(left|лев).*(sleeve|рукав)/i],
  ['right', /(sleeve|рукав).*(r\b|right|прав)|(right|прав).*(sleeve|рукав)/i],
];

/** Подбор детали по имени меша и материалу. null — не нашли. */
export function guessPiece(meshName: string, materialName: string, pieces: Piece[], taken: Set<string>): Piece | null {
  const free = pieces.filter((p) => !taken.has(p.id));
  if (materialName.startsWith('print_')) {
    const k = materialName.slice('print_'.length);
    const hit = free.find((p) => p.glbKey === k || p.id === k);
    if (hit) return hit;
  }
  const n = norm(meshName);
  if (n.length >= 3) {
    let best: Piece | null = null;
    let bestLen = 0;
    for (const p of free) {
      for (const cand of [norm(p.name), norm(p.glbKey)]) {
        if (cand.length < 3) continue;
        if ((n.includes(cand) || cand.includes(n)) && cand.length > bestLen) {
          best = p;
          bestLen = cand.length;
        }
      }
    }
    if (best) return best;
  }
  for (const [side, re] of SIDE_WORDS) {
    if (!re.test(meshName)) continue;
    const same = free.filter((p) => p.side === side);
    if (same.length === 1) return same[0];
  }
  return null;
}

/** Итоговая роль меша: сохранённая в изделии или автоматическая. */
export function resolveBinding(saved: GlbBinding[] | undefined, key: string, meshName: string, materialName: string, pieces: Piece[], taken: Set<string>): GlbBinding {
  const hit = saved?.find((b) => b.mesh === key);
  if (hit) {
    if (hit.role === 'print' && hit.pieceId) taken.add(hit.pieceId);
    return hit;
  }
  if (materialName === 'fabric') return { mesh: key, role: 'fabric' };
  const piece = guessPiece(meshName, materialName, pieces, taken);
  if (piece) {
    taken.add(piece.id);
    return { mesh: key, role: 'print', pieceId: piece.id };
  }
  if (HIDDEN_RE.test(meshName)) return { mesh: key, role: 'hidden' };
  return { mesh: key, role: 'fabric' };
}

/** Ориентация: сначала отражения, потом поворот. Вход и выход — нормализованные UV (0..1), v = 0 — верх детали. */
export function mapUv(nu: number, nv: number, b: Pick<GlbBinding, 'flipU' | 'flipV' | 'rotate'>): [number, number] {
  if (b.flipU) nu = 1 - nu;
  if (b.flipV) nv = 1 - nv;
  switch (b.rotate ?? 0) {
    case 90: return [nv, 1 - nu];
    case 180: return [1 - nu, 1 - nv];
    case 270: return [1 - nv, nu];
    default: return [nu, nv];
  }
}

/** Насколько пропорции развёртки меша отличаются от выкройки (0 — совпадают). */
export function aspectMismatch(uvW: number, uvH: number, piece: Pick<Piece, 'width' | 'height'>, rotate: GlbBinding['rotate'] = 0): number {
  if (!(uvW > 0 && uvH > 0)) return Infinity;
  const swap = rotate === 90 || rotate === 270;
  const a = swap ? uvH / uvW : uvW / uvH;
  const b = piece.width / piece.height;
  return Math.abs(a / b - 1);
}

export const MESH_ROLES: Array<[MeshRole, string]> = [
  ['print', 'Печать на детали'],
  ['fabric', 'Цвет ткани'],
  ['static', 'Не менять (фурнитура)'],
  ['hidden', 'Скрыть (манекен)'],
];
