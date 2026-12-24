import Konva from 'konva';
import type { Layer, Piece, Product } from '../../shared/types';
import { printMetrics } from '../../shared/measure';
import { arrange } from '../../shared/layout';
import { getImage, onImageLoaded, renderTextCanvas } from './api';
import { printSafeZone, printTouchesMargin, type PrintSafeZone } from '../../shared/printSafeZone';
import { DEFAULT_SAFE_MARGIN_MM, validSafeMargin } from '../../shared/printSafeZoneSettings';

interface SafePreview {
  margin: number;
  zone: PrintSafeZone;
  inner: Path2D;
  ring: Path2D;
}

function addOutlines(path:Path2D,outlines:PrintSafeZone['outer']) {
  for (const outline of outlines) {
    if (!outline.length) continue;
    path.moveTo(...outline[0]);
    for (let i=1;i<outline.length;i++) path.lineTo(...outline[i]);
    path.closePath();
  }
}

interface View {
  piece: Piece;
  group: Konva.Group;
  gx: number;
  gy: number;
  safe?: SafePreview;
  seam?: Konva.Shape;
}

const cssVar = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export interface ViewState {
  x: number;
  y: number;
  scale: number;
  /** Экранных пикселей в одном мм лекала. */
  pxPerMm: number;
  /** Экранных пикселей в одном реальном мм изделия выбранного размера. */
  pxPerRealMm: number;
  /** Экранное положение левого верхнего угла активной детали (начало линеек). */
  ox: number;
  oy: number;
}

/** Холст выкройки: детали в масштабе, зоны печати, слои с перетаскиванием и трансформером. Единицы слоёв — мм детали. */
export class Editor2D {
  private stage: Konva.Stage;
  private layer = new Konva.Layer();
  // Рамка живёт в экранных координатах и не уничтожается при перестроении лекал.
  private controls = new Konva.Layer();
  private tr = new Konva.Transformer({
    rotateEnabled: true,
    rotationSnaps: [0, 90, 180, 270],
    rotationSnapTolerance: 4,
    flipEnabled: false,
    keepRatio: true,
    anchorSize: 11,
    anchorCornerRadius: 3,
    anchorStrokeWidth: 2,
    borderStroke: '#ef741a',
    borderStrokeWidth: 1.5,
    anchorStroke: '#ef741a',
    anchorFill: '#fff',
    rotateAnchorOffset: 42,
    rotateLineVisible: false,
    anchorStyleFunc: (anchor) => {
      anchor.hitStrokeWidth(10);
      if (anchor.hasName('rotater')) {
        anchor.setAttrs({ width:16, height:16, offsetX:8, offsetY:8, cornerRadius:8, fill:'#ff801f', stroke:'#fff' });
      }
    },
    boundBoxFunc: (oldBox, next) => {
      if (this.tr.getActiveAnchor() === 'rotater') return next;
      const px = this.k * this.zoom;
      return Math.min(next.width,next.height) < px || Math.max(next.width,next.height) > 3000 * px ? oldBox : next;
    },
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
  private safeMarginMm = DEFAULT_SAFE_MARGIN_MM;
  private safeCache = new WeakMap<Piece['contour'],SafePreview>();
  private measurementUnit: 'mm' | 'cm' | 'in' = 'mm';
  private measurementFactor = 1;
  private insetL = 0;
  private insetT = 0;
  private measureGroup: Konva.Group | null = null;
  private measureRaf = 0;
  /** Начало и конец перетаскивания/трансформации: 3D переходит в облегчённый режим. */
  onInteract: (active: boolean) => void = () => {};
  private readonly minZoom = 0.25;
  private readonly maxZoom = 4;
  onViewChange: (zoom: number, view?: ViewState) => void = () => {};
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
    this.stage.add(this.layer, this.controls);
    this.controls.add(this.tr);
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
      this.updateMeasurements();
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
    this.activePieceId = (p.pieces.find(t => t.side === 'front' && t.printable !== false)
      ?? p.pieces.find(t => t.printable !== false) ?? p.pieces[0])?.id ?? null;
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

  setSafeMargin(value:unknown) {
    const margin=validSafeMargin(value) ? value : DEFAULT_SAFE_MARGIN_MM;
    if (margin===this.safeMarginMm) return;
    this.safeMarginMm=margin;
    this.build();
  }

  private safePreview(piece:Piece):SafePreview|undefined {
    if (!this.safeMarginMm || piece.printable===false) return;
    // В современной размерной сетке контур уже дан в мм выбранного размера.
    const margin=this.safeMarginMm/this.garmentScale;
    const cached=this.safeCache.get(piece.contour);
    if (cached?.margin===margin) return cached;
    const zone=printSafeZone(piece.contour,margin);
    const inner=new Path2D(),ring=new Path2D();
    addOutlines(inner,zone.inner);
    addOutlines(ring,zone.outer);
    addOutlines(ring,zone.inner);
    const result={margin,zone,inner,ring};
    this.safeCache.set(piece.contour,result);
    return result;
  }

  private updateSeam(view:View) {
    if (!view.safe || !view.seam) return;
    view.seam.visible(this.layers.some(l=>l.visible && l.pieceId===view.piece.id && printTouchesMargin(view.safe!.zone,l)));
  }

  setMeasurementUnit(unit: 'mm' | 'cm' | 'in', factor: number) {
    this.measurementUnit = unit;
    this.measurementFactor = factor;
    this.build();
  }

  setTool(tool: 'select' | 'pan') {
    this.tool = tool;
    this.panning = false;
    this.layer.listening(tool === 'select');
    this.controls.visible(tool === 'select');
    this.updateMeasurements();
    this.stage.container().style.cursor = tool === 'pan' ? 'grab' : 'default';
  }

  private viewState(): ViewState {
    const active = this.views.find((v) => v.piece.id === this.activePieceId) ?? this.views[0];
    const x = this.layer.x(), y = this.layer.y();
    return {
      x,
      y,
      scale: this.zoom,
      pxPerMm: this.k * this.zoom,
      pxPerRealMm: (this.k * this.zoom) / this.garmentScale,
      ox: x + (active?.gx ?? 0) * this.zoom,
      oy: y + (active?.gy ?? 0) * this.zoom,
    };
  }

  /** Поля под линейки: раскладка деталей не должна уезжать под них. */
  setInsets(left: number, top: number) {
    this.insetL = left;
    this.insetT = top;
    this.build();
  }

  /** Длина в мм лекала → реальная длина изделия выбранного размера в выбранных единицах, с подписью. */
  private fmtLen(mmPattern: number): string {
    const v = (Math.abs(mmPattern) * this.garmentScale) / this.measurementFactor;
    const digits = this.measurementUnit === 'mm' ? 1 : 2;
    const unit = this.measurementUnit === 'mm' ? 'мм' : this.measurementUnit === 'cm' ? 'см' : 'дюйм';
    return `${Number(v.toFixed(digits))} ${unit}`;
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
    this.updateMeasurements();
    this.onViewChange(this.zoom, this.viewState());
  }

  resetView() {
    this.zoom = 1;
    this.layer.scale({ x: 1, y: 1 });
    this.layer.position({ x: 0, y: 0 });
    this.build();
    this.onViewChange(this.zoom, this.viewState());
  }

  private build() {
    this.tr.nodes([]);
    this.layer.destroyChildren();
    this.measureGroup = null;
    this.views = [];
    this.nodes.clear();
    if (!this.product) return this.layer.draw();
    const layout = arrange(this.product.pieces);
    const W = Math.max(1, this.stage.width() - this.insetL - 24);
    const H = Math.max(1, this.stage.height() - this.insetT - 144);
    const k = this.k = Math.min(W / layout.width, H / layout.height);
    this.layer.scale({ x: this.zoom, y: this.zoom });
    const offX = this.insetL + 12 + (W - layout.width * k) / 2;
    const offY = this.insetT + 76 + (H - layout.height * k) / 2;
    layout.items.forEach(({ piece, x, y, w, h, dx, dy, rotation }) => {
      const gx = offX + (x - layout.left) * k, gy = offY + (y - layout.top) * k;
      const group = new Konva.Group({ x: gx + dx * k, y: gy + dy * k, rotation, scaleX: k, scaleY: k });
      const active = piece.id === this.activePieceId;
      const poly = new Konva.Line({
        points: piece.contour.flat(),
        closed: true,
        fill: this.color,
        opacity: piece.printable === false ? 0.55 : 1,
        stroke: active ? '#d6402c' : cssVar('--ruler-line', '#555'),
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
      // Контрольные линии видны всегда, не только при выделенном принте.
      if (piece.necklineY !== undefined) group.add(new Konva.Line({ points: [0, piece.necklineY, piece.width, piece.necklineY], stroke: '#2476c7', strokeWidth: 1, strokeScaleEnabled: false, dash: [5, 4], opacity: active ? 0.7 : 0.35, listening: false }));
      if (piece.centerlineX !== undefined) group.add(new Konva.Line({ points: [piece.centerlineX, 0, piece.centerlineX, piece.height], stroke: '#2476c7', strokeWidth: 1, strokeScaleEnabled: false, dash: [5, 4], opacity: active ? 0.7 : 0.35, listening: false }));
      this.layer.add(group);
      const gap = Math.min(34, ...layout.items.filter(t => t.x < x+w && t.x+t.w > x && t.y < y)
        .map(t => (y-t.y-t.h)*k));
      const full = gap >= 29 && k * layout.width >= 345;
      if (gap >= 14) this.layer.add(
        new Konva.Text({
          x: gx,
          y: gy - (full ? 27 : 14),
          width: w * k,
          align: 'center',
          wrap: 'none',
          ellipsis: true,
          text: `${piece.name}${piece.printable === false ? ' · без печати' : ''}` +
            (full ? `\n${this.fmtLen(w)} × ${this.fmtLen(h)}` : ''),
          fontSize: 11,
          fill: active ? '#d6402c' : cssVar('--muted', '#6a6a6a'),
          listening: false,
          fontFamily: 'system-ui, sans-serif',
        }),
      );
      const view: View = { piece, group, gx, gy };
      this.views.push(view);

      const prints=this.layers.filter(l=>l.pieceId===piece.id && l.visible);
      if (prints.length) {
        const safe=view.safe=this.safePreview(piece);
        if (safe) {
          view.seam=new Konva.Shape({
            listening:false, visible:false,
            sceneFunc:context=>{
              context.setAttr('fillStyle','rgba(226,62,60,0.28)');
              context.fill(safe.ring,'evenodd');
            },
          });
          group.add(view.seam);
        }
        for (const l of prints) {
          const node=this.makeLayerNode(l,safe);
          group.add(node);
          this.nodes.set(l.id,node);
        }
        this.updateSeam(view);
      }
    });
    this.attachTransformer();
    this.updateMeasurements();
    this.layer.batchDraw();
    this.onViewChange(this.zoom, this.viewState());
  }

  private makeLayerNode(l: Layer, safe?:SafePreview): Konva.Shape {
    let node: Konva.Shape;
    const common = { x: l.cx, y: l.cy, width: l.width, height: l.height, offsetX: l.width / 2, offsetY: l.height / 2, rotation: l.rotation, draggable: true };
    if (l.type === 'text') {
      node = new Konva.Image({ ...common, image: renderTextCanvas(l, Math.min(6, Math.max(1, this.k * 2))) });
    } else {
      const img = l.file ? getImage(l.file) : null;
      node = img ? new Konva.Image({ ...common, image: img }) : new Konva.Rect({ ...common, fill: 'rgba(120,120,120,0.25)' });
    }
    if (safe) {
      // Только сцена: исходный слой, размеры и hit-box остаются полными.
      // Даже целиком скрытый принт можно захватить или выбрать в списке слоёв.
      const draw=node.getSceneFunc();
      node.sceneFunc((context,shape)=>{
        const transform=node.getTransform();
        const inverse=transform.copy().invert().getMatrix();
        const m=transform.getMatrix();
        context.save();
        try {
          context.transform(inverse[0],inverse[1],inverse[2],inverse[3],inverse[4],inverse[5]);
          context.clip(safe.inner,'evenodd');
          context.transform(m[0],m[1],m[2],m[3],m[4],m[5]);
          draw.call(node,context,shape);
        } finally { context.restore(); }
      });
      // Явная hit-функция не применяет визуальный клип к области перетаскивания.
      node.hitFunc((context,shape)=>{
        context.beginPath();
        context.rect(0,0,node.width(),node.height());
        context.closePath();
        context.fillStrokeShape(shape);
      });
    }
    node.on('click tap', (e: any) => {
      e.cancelBubble = true;
      this.activePieceId = l.pieceId;
      this.select(l.id);
    });
    /** Центр принта остаётся в пределах детали; рядом с центральной линией принт прилипает к ней. */
    const guides = new Konva.Group({listening:false});
    const constrain = (free:boolean) => {
      guides.destroyChildren();
      const piece = this.views.find((v) => v.piece.id === l.pieceId)?.piece;
      let x = node.x(), y = node.y();
      if (piece) {
        x = Math.min(piece.width, Math.max(0, x));
        y = Math.min(piece.height, Math.max(0, y));
        const cx = piece.centerlineX ?? piece.width/2, cy = piece.height/2;
        const tolerance = free ? 0 : 7 / Math.max(this.k*this.zoom,0.001);
        const guide = (points:number[]) => guides.add(new Konva.Line({
          points, stroke:'#ff781f',strokeWidth:2,strokeScaleEnabled:false,listening:false,
        }));
        if (Math.abs(x-cx)<tolerance) {
          x=cx;
          guide([cx,0,cx,piece.height]);
        }
        if (Math.abs(y-cy)<tolerance) {
          y=cy;
          guide([0,cy,piece.width,cy]);
        }
      }
      node.position({ x, y });
      l.cx = x;
      l.cy = y;
    };
    node.on('dragstart transformstart', () => {
      if (this.selectedId !== l.id) {
        this.activePieceId = l.pieceId;
        this.selectedId = l.id;
        this.attachTransformer();
        this.onSelect(l.id);
      }
      this.onInteract(true);
    });
    node.on('dragstart', () => node.getParent()?.add(guides));
    node.on('dragmove', e => {
      constrain(e.evt.altKey);
      this.scheduleMeasurements();
      this.onChange(false);
    });
    node.on('dragend', e => {
      constrain(e.evt.altKey);
      guides.remove();
      this.updateMeasurements();
      this.onChange(true);
      this.onInteract(false);
    });
    const readTransform = () => {
      // Konva меняет масштаб узла. В проекте храним размеры в мм в координатах детали.
      l.width = Math.max(1, node.width() * Math.abs(node.scaleX()));
      l.height = Math.max(1, node.height() * Math.abs(node.scaleY()));
      l.rotation = node.rotation();
      l.cx = node.x();
      l.cy = node.y();
    };
    node.on('transform', () => {
      readTransform();
      this.scheduleMeasurements();
      this.onChange(false);
    });
    node.on('transformend', () => {
      readTransform();
      this.build();
      this.onChange(true);
      this.onInteract(false);
    });
    return node;
  }


  /** Размерные линии не чаще одного раза за кадр: на быстрых движениях мыши событий больше, чем кадров. */
  private scheduleMeasurements() {
    if (this.measureRaf) return;
    this.measureRaf = requestAnimationFrame(() => {
      this.measureRaf = 0;
      this.updateMeasurements();
    });
  }

  /** Пересоздаёт размерные линии выбранного принта. Дёшево, поэтому вызывается при каждом движении, повороте, зуме. */
  private updateMeasurements() {
    if (this.measureRaf) {
      cancelAnimationFrame(this.measureRaf);
      this.measureRaf = 0;
    }
    this.measureGroup?.destroy();
    this.measureGroup = null;
    const l = this.selectedId ? this.layers.find((x) => x.id === this.selectedId) : undefined;
    const view = l && l.visible ? this.views.find((v) => v.piece.id === l.pieceId) : undefined;
    if (l && view) {
      this.updateSeam(view);
      const g = new Konva.Group({ listening: false });
      view.group.add(g);
      this.measureGroup = g;
      this.drawMeasurements(view.piece, l, g);
    }
    this.layer.batchDraw();
  }

  /** Размерные обозначения выбранного принта в реальных размерах изделия выбранного размера. */
  private drawMeasurements(piece: Piece, l: Pick<Layer, 'cx' | 'cy' | 'width' | 'height' | 'rotation'>, g: Konva.Group) {
    const m = printMetrics(piece, l);
    const rad = (l.rotation * Math.PI) / 180;
    const corners = [[-l.width / 2, -l.height / 2], [l.width / 2, -l.height / 2], [l.width / 2, l.height / 2], [-l.width / 2, l.height / 2]]
      .map(([x, y]) => [l.cx + x * Math.cos(rad) - y * Math.sin(rad), l.cy + x * Math.sin(rad) + y * Math.cos(rad)] as [number, number]);
    const inv = 1 / Math.max(this.k * this.zoom, 0.001); // экранный пиксель в единицах группы (мм лекала)
    const stroke = 1.1 * inv;
    const font = 12 * inv;
    const RED = '#c92d20', BLUE = '#2476c7';

    const label = (text: string, x: number, y: number, color = RED) => {
      const lab = new Konva.Label({ x, y, rotation: -g.getAbsoluteRotation(), listening: false });
      lab.add(new Konva.Tag({ fill: 'rgba(255,255,255,0.94)', stroke: color, strokeWidth: 0.8 * inv, cornerRadius: 3 * inv }));
      const t = new Konva.Text({ text, fontSize: font, fill: color, fontStyle: 'bold', padding: 3 * inv, fontFamily: 'system-ui, sans-serif' });
      lab.add(t);
      lab.offsetX(t.width() / 2);
      lab.offsetY(t.height() / 2);
      g.add(lab);
    };
    const dim = (x1: number, y1: number, x2: number, y2: number, text: string, color = RED) => {
      g.add(new Konva.Arrow({ points: [x1, y1, x2, y2], stroke: color, fill: color, strokeWidth: stroke, pointerLength: 5 * inv, pointerWidth: 5 * inv, pointerAtBeginning: true, listening: false }));
      label(text, (x1 + x2) / 2, (y1 + y2) / 2, color);
    };
    const guide = (x1: number, y1: number, x2: number, y2: number, color = RED) =>
      g.add(new Konva.Line({ points: [x1, y1, x2, y2], stroke: color, strokeWidth: 0.8 * inv, dash: [3 * inv, 3 * inv], opacity: 0.8, listening: false }));

    // Габарит с учётом поворота (если слой повёрнут, измерения привязаны к нему).
    const rotated = Math.abs(l.rotation % 90) > 0.01;
    if (rotated) g.add(new Konva.Rect({ x: m.left, y: m.top, width: m.width, height: m.height, stroke: RED, strokeWidth: 0.8 * inv, dash: [4 * inv, 3 * inv], opacity: 0.6, listening: false }));

    // Ширина и высота самого принта вдоль его сторон.
    const side = (a: [number, number], b: [number, number], offset: number, text: string) => {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = (dy / len) * offset, ny = (-dx / len) * offset;
      dim(a[0] + nx, a[1] + ny, b[0] + nx, b[1] + ny, text);
    };
    // Рисуем соединитель под размерной подписью, чтобы не перечёркивать цифры.
    if (this.tool === 'select') {
      const x = (corners[0][0]+corners[1][0])/2, y = (corners[0][1]+corners[1][1])/2;
      const length = this.tr.rotateAnchorOffset() * inv;
      g.add(new Konva.Line({ points:[x,y,x+Math.sin(rad)*length,y-Math.cos(rad)*length],
        stroke:this.tr.borderStroke(), strokeWidth:1.5*inv, listening:false }));
    }
    side(corners[0], corners[1], 18 * inv, this.fmtLen(l.width));
    side(corners[3], corners[0], 37 * inv, this.fmtLen(l.height));

    // Отступ от линии горловины до верха принта.
    if (m.neckline) {
      const topCorner = rotated ? corners.reduce((a, c) => (c[1] < a[1] ? c : a)) : null;
      const x = topCorner ? topCorner[0] : l.cx;
      const y1 = m.neckline.y, y2 = m.top;
      guide(x - 6 * inv, y1, x + 6 * inv, y1, BLUE);
      if (rotated) guide(x, y2, x + 18 * inv, y2);
      const ax = x + 12 * inv;
      if (Math.abs(y2 - y1) > 0.05) dim(ax, y1, ax, y2, this.fmtLen(y2 - y1) + (y2 < y1 ? ' выше линии' : ''), BLUE);
      else label('на линии горловины', ax, y1, BLUE);
      label('горловина', piece.width - 28 * inv, y1 - 9 * inv, BLUE);
    }

    // Расстояние от центральной линии.
    if (m.center) {
      const c = m.center;
      if (c.straddles) {
        // Линия проходит через принт: показываем обе стороны, равные числа = принт по центру.
        const y = m.bottom + 14 * inv;
        guide(c.x, m.bottom, c.x, y + 6 * inv, BLUE);
        dim(c.x, y, m.left, y, this.fmtLen(c.toLeft), BLUE);
        dim(c.x, y, m.right, y, this.fmtLen(c.toRight), BLUE);
      } else {
        const y = Math.min(m.bottom, Math.max(m.top, l.cy));
        const edge = c.side === 'right' ? m.left : m.right;
        guide(c.x, y - 6 * inv, c.x, y + 6 * inv, BLUE);
        dim(c.x, y, edge, y, this.fmtLen(c.nearest), BLUE);
      }
      label('центр', c.x, 10 * inv, BLUE);
    }
  }

  private attachTransformer() {
    const node = this.selectedId ? this.nodes.get(this.selectedId) : null;
    const l = this.layers.find((x) => x.id === this.selectedId);
    if (node && l) {
      this.tr.enabledAnchors(l.type === 'image' ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'middle-left', 'middle-right', 'top-center', 'bottom-center']);
      this.tr.nodes([node]);
    } else this.tr.nodes([]);
    this.layer.batchDraw();
  }

  /** Экранные координаты центра слоя (для тестов и подсказок). */
  screenPointOf(id: string): { x: number; y: number } | null {
    const node = this.nodes.get(id);
    if (!node) return null;
    const r = this.stage.container().getBoundingClientRect();
    const p = node.getAbsolutePosition();
    return { x: r.left + p.x, y: r.top + p.y };
  }

  /**
   * Область для первого размещения нового слоя: центр по центральной линии (или детали), ниже горловины.
   * Это только стартовая точка: принт потом можно поставить в любое место детали.
   */
  placementArea(): { piece: Piece; x: number; y: number; w: number; h: number } | null {
    const printable = (this.product?.pieces ?? []).filter((p) => p.printable !== false);
    const piece = printable.find((p) => p.id === this.activePieceId) ?? printable[0];
    if (!piece) return null;
    const top = piece.necklineY !== undefined ? piece.necklineY + piece.height * 0.04 : piece.height * 0.1;
    const w = piece.width * 0.8;
    const h = Math.max(piece.height * 0.2, (piece.height - top) * 0.6);
    const cx = piece.centerlineX ?? piece.width / 2;
    return { piece, x: cx - w / 2, y: top, w, h };
  }

  dispose() {
    cancelAnimationFrame(this.measureRaf);
    this.ro.disconnect();
    this.offImage();
    this.stage.destroy();
  }
}
