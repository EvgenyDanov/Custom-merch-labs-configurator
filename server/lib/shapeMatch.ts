import { aspectMismatch, mapUv } from '../../shared/glbBinding';
import type { GlbBinding, Piece } from '../../shared/types';
import type { GlbMeshGeometry } from './glbGeometry';

/**
 * Автоматическое сопоставление мешей модели с деталями выкройки по форме.
 * Силуэт развёртки меша приводится к единичному квадрату, перебираются 8 ориентаций (4 поворота × отражение),
 * выбирается лучшее пересечение с контуром детали (IoU). Масштаб при этом не важен.
 */

const N = 96;

/** Силуэт детали по контуру (мм, от левого верхнего угла габарита). */
export function rasterPiece(piece: Pick<Piece, 'contour' | 'width' | 'height'>): Uint8Array {
  const g = new Uint8Array(N * N);
  const pts = piece.contour.map(([x, y]) => [x / piece.width, y / piece.height] as const);
  for (let r = 0; r < N; r++) {
    const y = (r + 0.5) / N;
    for (let c = 0; c < N; c++) {
      const x = (c + 0.5) / N;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) g[r * N + c] = 1;
    }
  }
  return g;
}

/** Силуэт развёртки меша: все треугольники в нормализованных UV (строка = v вниз, как в mapUv). */
export function rasterMesh(m: Pick<GlbMeshGeometry, 'tris' | 'uvMin' | 'uvMax'>): Uint8Array {
  const g = new Uint8Array(N * N);
  const du = m.uvMax[0] - m.uvMin[0], dv = m.uvMax[1] - m.uvMin[1];
  if (!(du > 0 && dv > 0)) return g;
  const t = m.tris;
  for (let i = 0; i + 5 < t.length; i += 6) {
    const ax = ((t[i] - m.uvMin[0]) / du) * N, ay = ((t[i + 1] - m.uvMin[1]) / dv) * N;
    const bx = ((t[i + 2] - m.uvMin[0]) / du) * N, by = ((t[i + 3] - m.uvMin[1]) / dv) * N;
    const cx = ((t[i + 4] - m.uvMin[0]) / du) * N, cy = ((t[i + 5] - m.uvMin[1]) / dv) * N;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-12) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(N - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(N - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den;
        const w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den;
        const w3 = 1 - w1 - w2;
        if (w1 >= -0.02 && w2 >= -0.02 && w3 >= -0.02) g[y * N + x] = 1;
      }
    }
  }
  return g;
}

export type Orient = Pick<GlbBinding, 'flipU' | 'flipV' | 'rotate'>;

/** Растр после применения ориентации: ячейка (c, r) → mapUv — это биекция сетки. */
function orient(src: Uint8Array, o: Orient): Uint8Array {
  const out = new Uint8Array(N * N);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (!src[r * N + c]) continue;
      const [u, v] = mapUv((c + 0.5) / N, (r + 0.5) / N, o);
      out[Math.min(N - 1, Math.floor(v * N)) * N + Math.min(N - 1, Math.floor(u * N))] = 1;
    }
  }
  return out;
}

const iou = (a: Uint8Array, b: Uint8Array) => {
  let i = 0, u = 0;
  for (let k = 0; k < a.length; k++) {
    if (a[k] && b[k]) i++;
    if (a[k] || b[k]) u++;
  }
  return u ? i / u : 0;
};

const ORIENTS: Orient[] = [];
for (const rotate of [0, 90, 180, 270] as const) for (const flipU of [false, true]) ORIENTS.push({ rotate, flipU, flipV: false });

export interface Candidate { score: number; orient: Orient }

/** Лучшая ориентация меша для детали; пропорции развёртки и выкройки должны совпадать (допуск 12%). */
export function bestOrientation(mesh: GlbMeshGeometry, meshRaster: Uint8Array, piece: Piece, pieceRaster: Uint8Array): Candidate | null {
  const uvW = mesh.uvMax[0] - mesh.uvMin[0], uvH = mesh.uvMax[1] - mesh.uvMin[1];
  let best: Candidate | null = null;
  for (const o of ORIENTS) {
    if (aspectMismatch(uvW, uvH, piece, o.rotate) > 0.12) continue;
    const s = iou(orient(meshRaster, o), pieceRaster);
    // при равенстве (симметричная деталь) остаётся первый вариант: без отражения и с меньшим поворотом
    if (!best || s > best.score + 0.003) best = { score: s, orient: o };
  }
  return best;
}

export interface MatchResult {
  bindings: GlbBinding[];
  /** Для каждого сопоставленного меша: деталь и уверенность 0..1. */
  matches: Array<{ mesh: string; pieceId: string; score: number }>;
  /** Рекомендуемый коэффициент масштаба выкройки, если развёртки модели в метрах (CLO) и сходятся между деталями. */
  scale?: { factor: number; spread: number };
  /** Подсказки по названию и стороне деталей. */
  suggestions: Array<{ pieceId: string; name?: string; side?: Piece['side'] }>;
}

const MIN_SCORE = 0.8;

export function matchMeshesToPieces(meshes: GlbMeshGeometry[], pieces: Piece[]): MatchResult {
  const usable = meshes.filter((m) => m.tris.length >= 6 && m.uvMax[0] > m.uvMin[0] && m.uvMax[1] > m.uvMin[1]);
  const mr = new Map(usable.map((m) => [m.key, rasterMesh(m)]));
  const pr = new Map(pieces.map((p) => [p.id, rasterPiece(p)]));
  const pairs: Array<{ mesh: GlbMeshGeometry; piece: Piece; cand: Candidate }> = [];
  for (const m of usable) for (const p of pieces) {
    const cand = bestOrientation(m, mr.get(m.key)!, p, pr.get(p.id)!);
    if (cand && cand.score >= MIN_SCORE) pairs.push({ mesh: m, piece: p, cand });
  }
  // Жадное назначение по убыванию уверенности: одна деталь — один меш.
  pairs.sort((a, b) => b.cand.score - a.cand.score);
  const usedMesh = new Set<string>(), usedPiece = new Set<string>();
  const bindings: GlbBinding[] = [];
  const matches: MatchResult['matches'] = [];
  const chosen: typeof pairs = [];
  for (const x of pairs) {
    if (usedMesh.has(x.mesh.key) || usedPiece.has(x.piece.id)) continue;
    usedMesh.add(x.mesh.key);
    usedPiece.add(x.piece.id);
    chosen.push(x);
    const b: GlbBinding = { mesh: x.mesh.key, role: 'print', pieceId: x.piece.id };
    if (x.cand.orient.flipU) b.flipU = true;
    if (x.cand.orient.rotate) b.rotate = x.cand.orient.rotate;
    bindings.push(b);
    matches.push({ mesh: x.mesh.key, pieceId: x.piece.id, score: Number(x.cand.score.toFixed(3)) });
  }
  // Остальные меши: ткань (манекен скрывает админ или имя).
  for (const m of meshes) if (!usedMesh.has(m.key)) bindings.push({ mesh: m.key, role: /avatar|mannequin|manikin|аватар|манекен|skin|head/i.test(m.name) ? 'hidden' : 'fabric' });

  // Масштаб: в CLO развёртка в метрах. Если отношение «мм модели / мм выкройки» одинаково у всех деталей, предложим его.
  let scale: MatchResult['scale'];
  if (chosen.length >= 2) {
    const ratios = chosen.map((x) => {
      const o = x.cand.orient;
      const swap = o.rotate === 90 || o.rotate === 270;
      const uvW = (x.mesh.uvMax[0] - x.mesh.uvMin[0]) * 1000, uvH = (x.mesh.uvMax[1] - x.mesh.uvMin[1]) * 1000;
      return ((swap ? uvH : uvW) / x.piece.width + (swap ? uvW : uvH) / x.piece.height) / 2;
    });
    const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    const spread = (Math.max(...ratios) - Math.min(...ratios)) / mean;
    if (spread < 0.03 && Math.abs(mean - 1) > 0.02) scale = { factor: Number(mean.toFixed(5)), spread: Number(spread.toFixed(4)) };
  }

  // Подсказки: из двух похожих крупных деталей глубже вырез горловины у переда.
  const suggestions: MatchResult['suggestions'] = [];
  const neck = (p: Piece) => neckDepth(pr.get(p.id)!);
  const big = [...pieces].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 2);
  if (big.length === 2 && Math.abs(big[0].width / big[1].width - 1) < 0.1 && Math.abs(big[0].height / big[1].height - 1) < 0.1) {
    const [d0, d1] = [neck(big[0]), neck(big[1])];
    if (Math.abs(d0 - d1) > 0.02) {
      const [front, back] = d0 > d1 ? [big[0], big[1]] : [big[1], big[0]];
      suggestions.push({ pieceId: front.id, name: 'Перед', side: 'front' }, { pieceId: back.id, name: 'Спинка', side: 'back' });
    }
  }
  // Узкая длинная полоска (кант, резинка) — не рукав.
  for (const p of pieces) if (Math.min(p.width, p.height) < 80 && Math.max(p.width, p.height) > 250 && !suggestions.some((s) => s.pieceId === p.id)) suggestions.push({ pieceId: p.id, name: 'Кант', side: 'other' });
  const taken = new Set(suggestions.map((s) => s.pieceId));
  const sleeves = pieces.filter((p) => !taken.has(p.id) && Math.min(p.width, p.height) < 0.5 * Math.max(...pieces.map((q) => Math.min(q.width, q.height))) && Math.max(p.width, p.height) > 150 && Math.min(p.width, p.height) > 100);
  sleeves.forEach((p, i) => suggestions.push({ pieceId: p.id, name: `Рукав ${i + 1}`, side: i === 0 ? 'left' : 'right' }));
  return { bindings, matches, scale, suggestions };
}

/** Глубина выреза сверху: насколько середина верхней границы ниже самой высокой точки (доля высоты). */
export function neckDepth(g: Uint8Array): number {
  const top = (c: number) => { for (let r = 0; r < N; r++) if (g[r * N + c]) return r; return N; };
  let min = N;
  for (let c = 0; c < N; c++) min = Math.min(min, top(c));
  let mid = 0;
  for (let c = Math.floor(N * 0.4); c < Math.floor(N * 0.6); c++) mid += top(c);
  mid /= Math.floor(N * 0.6) - Math.floor(N * 0.4);
  return (mid - min) / N;
}
