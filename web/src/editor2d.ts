import Konva from 'konva';
import type { Layer, Piece, Product } from '../../shared/types';
import { getImage, onImageLoaded, renderTextCanvas } from './api';

interface View {
  piece: Piece;
  group: Konva.Group;
  gx: number;
  gy: number;
}

const GAP_MM = 40;

/** Холст выкройки: детали в масштабе, зоны печати, слои с перетаскиванием и трансформером. Единицы слоёв — мм детали. */
export class Editor2D {
  private stage: Konva.Stage;
  private layer = new Konva.Layer();
  private tr = new Konva.Transformer({
    rotateEnabled: true,
    rotationSnaps: [0, 90, 180, 270],
    rotationSnapTolerance: 4,
    anchorSize: 9,
    borderStroke: '#d6402c',
    anchorStroke: '#d6402c',
    anchorFill: '#fff',
    ignoreStroke: true,
  });
  private views: View[] = [];
  private nodes = new Map<string, Konva.Shape>();
  private product: Product | null = null;
  private color = '#ffffff';
  private layers: Layer[] = [];
  private k = 1;
  private zoom = 1;
  private garmentScale = 1;
  private measurementUnit: 'mm' | 'cm' | 'in' = 'mm';
  private measurementFactor = 1;
  private readonly minZoom = 0.25;
  private readonly maxZoom = 4;
  onViewChange: (zoom: number, view?: { x: number; y: number; scale: number; pxPerMm: number }) => void = () => {};
  private tool: 'select' | 'pan' = 'select';
  private panning = false;
  private panStart = { x: 0, y: 0 };
  private panOrigin = { x: 0, y: 0 };
  selectedId: string | null = null;
  activePieceId: string | null = null;

  onChange: (final: boolean) => void = () => {};
  onSelect: (id: string | null) => void = () => {};
  onPiece: (pieceId: string) => void = () => {};

  private ro: ResizeObserver;
  private offImage: () => void;

  constructor(private container: HTMLElement) {
    this.stage = new Konva.Stage({ container: container as HTMLDivElement, width: Math.max(10, container.clientWidth), height: Math.max(10, container.clientHeight) });
    this.stage.add(this.layer);
    this.layer.on('dragmove dragend', () => this.onViewChange(this.zoom, this.viewState()));
    this.stage.on('mousedown touchstart', (e) => {
      if (this.tool === 'pan') {
        const pointer = this.stage.getPointerPosition();
        if (!pointer) return;
        this.panning = true;
        this.panStart = pointer;
        this.panOrigin = { x: this.layer.x(), y: this.layer.y() };
        this.stage.container().style.cursor = 'grabbing';
        return;
      }
      if (e.target === this.stage) {
        this.select(null);
        // Пустое место холста можно перетаскивать левой кнопкой мыши.
        this.layer.startDrag();
      }
    });
    this.stage.on('mousemove touchmove', () => {
      if (!this.panning) return;
      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;
      this.layer.position({ x: this.panOrigin.x + pointer.x - this.panStart.x, y: this.panOrigin.y + pointer.y - this.panStart.y });
      this.layer.batchDraw();
      this.onViewChange(this.zoom, this.viewState());
    });
    this.stage.on('mouseup touchend', () => {
      if (!this.panning) return;
      this.panning = false;
      this.stage.container().style.cursor = this.tool === 'pan' ? 'grab' : 'default';
      this.onViewChange(this.zoom, this.viewState());
    });
    this.stage.on('wheel', (e) => {
      e.evt.preventDefault();
      const pointer = this.stage.getPointerPosition();
      if (!pointer) return;
      const oldScale = this.layer.scaleX();
      const direction = e.evt.deltaY > 0 ? -1 : 1;
      const nextScale = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * (direction > 0 ? 1.12 : 1 / 1.12)));
      const point = {
        x: (pointer.x - this.layer.x()) / oldScale,
        y: (pointer.y - this.layer.y()) / oldScale,
      };
      this.zoom = nextScale;
      this.layer.scale({ x: nextScale, y: nextScale });
      this.layer.position({ x: pointer.x - point.x * nextScale, y: pointer.y - point.y * nextScale });
      this.layer.batchDraw();
      this.onViewChange(this.zoom, this.viewState());
    });
    this.ro = new ResizeObserver(() => {
      const w = Math.max(10, container.clientWidth), hh = Math.max(10, container.clientHeight);
      if (w !== this.stage.width() || hh !== this.stage.height()) {
        this.stage.size({ width: w, height: hh });
        this.build();
      }
    });
    this.ro.observe(container);
    this.offImage = onImageLoaded(() => this.build());
  }

  setProduct(p: Product) {
    this.product = p;
    this.activePieceId = p.pieces[0]?.id ?? null;
    this.selectedId = null;
    this.build();
  }

  setColor(hex: string) {
    this.color = hex;
    this.build();
  }

  setLayers(layers: Layer[]) {
    this.layers = layers;
    if (this.selectedId && !layers.some((l) => l.id === this.selectedId)) this.selectedId = null;
    this.build();
  }

  /** Привязать к месту после изменения чисел в панели. */
  refresh() {
    this.build();
  }

  setActivePiece(id: string) {
    this.activePieceId = id;
    this.build();
  }

  select(id: string | null) {
    this.selectedId = id;
    this.build();
    this.onSelect(id);
  }

  setGarmentScale(value: number) {
    this.garmentScale = Number.isFinite(value) && value > 0 ? value : 1;
    this.build();
  }

  setMeasurementUnit(unit: 'mm' | 'cm' | 'in', factor: number) {
    this.measurementUnit = unit;
    this.measurementFactor = factor;
    this.build();
  }

  setTool(tool: 'select' | 'pan') {
    this.tool = tool;
    this.panning = false;
    this.stage.container().style.cursor = tool === 'pan' ? 'grab' : 'default';
  }

  private viewState() {
    return { x: this.layer.x(), y: this.layer.y(), scale: this.zoom, pxPerMm: this.k * this.zoom };
  }

  pxPerMm() {
    return this.k;
  }

  /** Масштаб рабочей области; размеры слоёв в мм не меняются. */
  zoomBy(factor: number) {
    const center = { x: this.stage.width() / 2, y: this.stage.height() / 2 };
    const oldScale = this.layer.scaleX();
    const nextScale = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const point = { x: (center.x - this.layer.x()) / oldScale, y: (center.y - this.layer.y()) / oldScale };
    this.zoom = nextScale;
    this.layer.scale({ x: nextScale, y: nextScale });
    this.layer.position({ x: center.x - point.x * nextScale, y: center.y - point.y * nextScale });
    this.layer.batchDraw();
    this.onViewChange(this.zoom, this.viewState());
  }

  resetView() {
    this.zoom = 1;
    this.layer.scale({ x: 1, y: 1 });
    this.layer.position({ x: 0, y: 0 });
    this.build();
    this.onViewChange(this.zoom, this.viewState());
  }

  private computeLayout(): { k: number; pos: Array<[number, number]> } {
    const pieces = this.product?.pieces ?? [];
    const W = this.stage.width() - 24, H = this.stage.height() - 24;
    const place = (k: number) => {
      const maxW = W / k;
      let x = 0, y = 0, rowH = 0, tot = 0;
      const pos: Array<[number, number]> = [];
      for (const p of pieces) {
        if (x > 0 && x + p.width > maxW) {
          x = 0;
          y += rowH + GAP_MM;
          rowH = 0;
        }
        pos.push([x, y]);
        x += p.width + GAP_MM;
        rowH = Math.max(rowH, p.height);
        tot = y + rowH;
      }
      return { pos, height: tot };
    };
    let k = 1.5;
    let r = place(k);
    for (let i = 0; i < 80 && (r.height * k > H || pieces.some((p) => p.width * k > W)); i++) {
      k *= 0.93;
      r = place(k);
    }
    return { k, pos: r.pos };
  }

  private build() {
    this.tr.nodes([]);
    this.layer.destroyChildren();
    this.views = [];
    this.nodes.clear();
    if (!this.product) return this.layer.draw();
    const { k, pos } = this.computeLayout();
    this.k = k;
    this.layer.scale({ x: this.zoom, y: this.zoom });
    const mmToPx = k;
    // Сдвиг, чтобы раскладка стояла по центру холста.
    let totW = 0, totH = 0;
    this.product.pieces.forEach((p, i) => {
      totW = Math.max(totW, pos[i][0] + p.width);
      totH = Math.max(totH, pos[i][1] + p.height);
    });
    const offX = Math.max(12, (this.stage.width() - totW * mmToPx) / 2);
    const offY = Math.max(12, (this.stage.height() - totH * mmToPx) / 2);

    this.product.pieces.forEach((piece, i) => {
      const gx = offX + pos[i][0] * mmToPx, gy = offY + pos[i][1] * mmToPx;
      const group = new Konva.Group({ x: gx, y: gy, scaleX: k, scaleY: k });
      const active = piece.id === this.activePieceId;
      const poly = new Konva.Line({
        points: piece.contour.flat(),
        closed: true,
        fill: this.color,
        stroke: active ? '#d6402c' : '#555',
        strokeWidth: active ? 2 : 1,
        strokeScaleEnabled: false,
      });
      poly.on('mousedown touchstart', () => {
        this.activePieceId = piece.id;
        this.select(null);
        this.onPiece(piece.id);
        this.build();
      });
      group.add(poly);
      for (const z of piece.zones) {
        group.add(
          new Konva.Rect({
            x: z.x,
            y: z.y,
            width: z.w,
            height: z.h,
            stroke: active ? '#d6402c' : '#8a8a8a',
            strokeWidth: 1,
            dash: [6, 5],
            strokeScaleEnabled: false,
            listening: false,
            opacity: 0.8,
          }),
        );
      }
      this.layer.add(group);
      this.layer.add(
        new Konva.Text({
          x: gx,
          y: gy - 17,
          text: piece.name,
          fontSize: 12,
          fill: active ? '#d6402c' : '#6a6a6a',
          listening: false,
          fontFamily: 'system-ui, sans-serif',
        }),
      );
      const view: View = { piece, group, gx, gy };
      this.views.push(view);

      for (const l of this.layers) {
        if (l.pieceId !== piece.id || !l.visible) continue;
        const node = this.makeLayerNode(l);
        group.add(node);
        this.nodes.set(l.id, node);
        if (l.id === this.selectedId) this.drawMeasurements(piece, l, group);
      }
    });
    this.layer.add(this.tr);
    this.attachTransformer();
    this.layer.batchDraw();
    this.onViewChange(this.zoom, this.viewState());
  }

  private makeLayerNode(l: Layer): Konva.Shape {
    let node: Konva.Shape;
    const common = { x: l.cx, y: l.cy, width: l.width, height: l.height, offsetX: l.width / 2, offsetY: l.height / 2, rotation: l.rotation, draggable: true };
    if (l.type === 'text') {
      node = new Konva.Image({ ...common, image: renderTextCanvas(l, Math.min(6, Math.max(1, this.k * 2))) });
    } else {
      const img = l.file ? getImage(l.file) : null;
      node = img ? new Konva.Image({ ...common, image: img }) : new Konva.Rect({ ...common, fill: 'rgba(120,120,120,0.25)' });
    }
    node.on('click tap', (e: any) => {
      e.cancelBubble = true;
      this.activePieceId = l.pieceId;
      this.select(l.id);
    });
    node.on('dragmove', () => {
      l.cx = node.x();
      l.cy = node.y();
      this.onChange(false);
    });
    node.on('dragend', () => {
      l.cx = node.x();
      l.cy = node.y();
      this.onChange(true);
    });
    node.on('transformend', () => {
      const w = Math.max(1, node.width() * node.scaleX());
      const hh = Math.max(1, node.height() * node.scaleY());
      node.scale({ x: 1, y: 1 });
      l.width = w;
      l.height = hh;
      l.rotation = node.rotation();
      l.cx = node.x();
      l.cy = node.y();
      this.onChange(true);
      this.build();
    });
    return node;
  }


  /** Размерные обозначения в миллиметрах для выбранного принта. */
  private drawMeasurements(piece: Piece, l: Layer, group: Konva.Group) {
    const rad = (l.rotation * Math.PI) / 180;
    const corners = [[-l.width / 2, -l.height / 2], [l.width / 2, -l.height / 2], [l.width / 2, l.height / 2], [-l.width / 2, l.height / 2]]
      .map(([x, y]) => [l.cx + x * Math.cos(rad) - y * Math.sin(rad), l.cy + x * Math.sin(rad) + y * Math.cos(rad)] as [number, number]);
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const inv = 1 / Math.max(this.k * this.zoom, 0.001);
    const stroke = 1.1 * inv;
    const font = 12 * inv;
    const arrow = (points: number[], label: string, tx: number, ty: number) => {
      group.add(new Konva.Arrow({ points, stroke: '#c92d20', fill: '#c92d20', strokeWidth: stroke, pointerLength: 5 * inv, pointerWidth: 5 * inv, pointerAtBeginning: true, listening: false }));
      group.add(new Konva.Text({ x: tx, y: ty, text: label, fontSize: font, fill: '#a51f16', fontStyle: 'bold', padding: 2 * inv, listening: false, align: 'center' }));
    };
    const unitLabel = this.measurementUnit === 'mm' ? 'мм' : this.measurementUnit === 'cm' ? 'см' : 'дюйм';
    const mm = (v: number) => `${Math.round((Math.abs(v) * this.garmentScale / this.measurementFactor) * 100) / 100} ${unitLabel}`;

    if (piece.necklineY !== undefined) group.add(new Konva.Line({ points: [0, piece.necklineY, piece.width, piece.necklineY], stroke: '#2476c7', strokeWidth: stroke, dash: [5 * inv, 4 * inv], opacity: 0.7, listening: false }));
    if (piece.centerlineX !== undefined) group.add(new Konva.Line({ points: [piece.centerlineX, 0, piece.centerlineX, piece.height], stroke: '#2476c7', strokeWidth: stroke, dash: [5 * inv, 4 * inv], opacity: 0.7, listening: false }));

    const widthDx = corners[1][0] - corners[0][0], widthDy = corners[1][1] - corners[0][1];
    const widthLen = Math.hypot(widthDx, widthDy) || 1;
    const widthNx = widthDy / widthLen, widthNy = -widthDx / widthLen;
    const w0: [number, number] = [corners[0][0] + widthNx * 12 * inv, corners[0][1] + widthNy * 12 * inv];
    const w1: [number, number] = [corners[1][0] + widthNx * 12 * inv, corners[1][1] + widthNy * 12 * inv];
    arrow([w0[0], w0[1], w1[0], w1[1]], mm(l.width), (w0[0] + w1[0]) / 2 - 18 * inv, (w0[1] + w1[1]) / 2 - 16 * inv);
    const heightDx = corners[3][0] - corners[0][0], heightDy = corners[3][1] - corners[0][1];
    const heightLen = Math.hypot(heightDx, heightDy) || 1;
    const heightNx = -heightDy / heightLen, heightNy = heightDx / heightLen;
    const h0: [number, number] = [corners[0][0] + heightNx * 12 * inv, corners[0][1] + heightNy * 12 * inv];
    const h1: [number, number] = [corners[3][0] + heightNx * 12 * inv, corners[3][1] + heightNy * 12 * inv];
    arrow([h0[0], h0[1], h1[0], h1[1]], mm(l.height), (h0[0] + h1[0]) / 2 - 25 * inv, (h0[1] + h1[1]) / 2 - 7 * inv);

    if (piece.necklineY !== undefined) {
      const x = Math.min(right, Math.max(left, l.cx));
      const y1 = piece.necklineY;
      const y2 = top;
      group.add(new Konva.Line({ points: [x - 5 * inv, y1, x + 5 * inv, y1], stroke: '#2476c7', strokeWidth: stroke, listening: false }));
      arrow([x + 8 * inv, y1, x + 8 * inv, y2], mm(y2 - y1), x + 11 * inv, (y1 + y2) / 2 - 7 * inv);
    }

    if (piece.centerlineX !== undefined) {
      const cx = piece.centerlineX;
      const edge = cx < l.cx ? left : right;
      const y = Math.min(bottom, Math.max(top, l.cy));
      group.add(new Konva.Line({ points: [cx, y - 5 * inv, cx, y + 5 * inv], stroke: '#2476c7', strokeWidth: stroke, listening: false }));
      arrow([cx, y + 9 * inv, edge, y + 9 * inv], mm(edge - cx), (cx + edge) / 2 - 18 * inv, y + 11 * inv);
    }
  }

  private attachTransformer() {
    const node = this.selectedId ? this.nodes.get(this.selectedId) : null;
    const l = this.layers.find((x) => x.id === this.selectedId);
    if (node && l) {
      this.tr.enabledAnchors(l.type === 'image' ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right', 'top-center', 'bottom-center']);
      this.tr.keepRatio(l.type === 'image');
      this.tr.nodes([node]);
    } else this.tr.nodes([]);
    this.layer.batchDraw();
  }

  /** Центр и размер зоны активной детали (мм), чтобы поставить новый слой. */
  activeZone(): { piece: Piece; x: number; y: number; w: number; h: number } | null {
    const piece = this.product?.pieces.find((p) => p.id === this.activePieceId) ?? this.product?.pieces[0];
    if (!piece) return null;
    const z = piece.zones[0] ?? { x: 0, y: 0, w: piece.width, h: piece.height };
    return { piece, x: z.x, y: z.y, w: z.w, h: z.h };
  }

  dispose() {
    this.ro.disconnect();
    this.offImage();
    this.stage.destroy();
  }
}
