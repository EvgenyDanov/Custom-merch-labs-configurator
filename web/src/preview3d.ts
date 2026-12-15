import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { GlbBinding, Layer, MeshRole, Product } from '../../shared/types';
import { aspectMismatch, glbMeshKeys, mapUv, resolveBinding } from '../../shared/glbBinding';
import { drawLayerMm, onImageLoaded } from './api';

interface PrintZone {
  key: string;
  pieceId: string;
  meshes: THREE.Mesh[];
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
}

/** Описание меша загруженной модели: админка строит по нему таблицу привязки. */
export interface MeshInfo {
  key: string;
  name: string;
  materialName: string;
  hasUv: boolean;
  /** Размах UV-развёртки меша. */
  uvW: number;
  uvH: number;
  triangles: number;
  binding: GlbBinding;
  /** Силуэт развёртки меша (PNG data URL) для визуального сопоставления с деталью. */
  thumb: string;
  /** Пояснение, если пропорции развёртки не совпадают с выкройкой. */
  warning?: string;
}

export interface ModelReport {
  meshes: MeshInfo[];
  /** Детали с зонами печати, которым не нашёлся меш. */
  missingPieces: string[];
}

const MAX_TEX = 1536;
const TARGET_SIZE = 70;

export class Preview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private printZones: PrintZone[] = [];
  private garmentModel: THREE.Group | null = null;
  private color = '#ffffff';
  private showZones = false;
  private layers: Layer[] = [];
  private raf = 0;
  private dirty = true;
  private ro: ResizeObserver;
  private offImage: () => void;
  private glbUrl: string | null = null;
  private fabricBump: THREE.Texture | null = null;
  private product: Product | null = null;
  private errorEl: HTMLDivElement;
  private fabricMats: THREE.MeshPhysicalMaterial[] = [];
  private unitMaterials = new Map<string, THREE.MeshStandardMaterial[]>();
  private unitMeshes = new Map<string, THREE.Mesh[]>();
  private calibration = false;
  private bindingsKey = '';
  /** Вызывается после загрузки модели: список мешей и выбранные роли. */
  onModelLoaded: (r: ModelReport) => void = () => {};

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    container.append(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.errorEl = document.createElement('div');
    this.errorEl.className = 'preview-error';
    this.errorEl.hidden = true;
    container.append(this.errorEl);

    this.scene.background = new THREE.Color(0xf5f5f7);

    // HDRLoader вместо RGBELoader
    new HDRLoader()
      .setPath('https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/')
      .load('studio_small_09_1k.hdr', (texture) => {
        texture.mapping = THREE.EquirectangularReflectionMapping;
        this.scene.environment = texture;
        this.dirty = true;
      });

    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(60, 90, 120);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 500;
    key.shadow.camera.left = -100;
    key.shadow.camera.right = 100;
    key.shadow.camera.top = 100;
    key.shadow.camera.bottom = -100;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xffffff, 0.9);
    fill.position.set(-70, 30, 80);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 1.2);
    rim.position.set(-40, 60, -100);
    this.scene.add(rim);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9aa5, 1.3));

    this.scene.add(this.group);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 50;
    this.controls.maxDistance = 600;
    this.controls.addEventListener('change', () => (this.dirty = true));

    // Исправлено: стрелочная функция сохраняет контекст this
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.offImage = onImageLoaded(() => this.redrawTextures());
    this.resize();

    this.fabricBump = this.createFabricBump();

    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) {
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  // Метод resize теперь явно определён
  private resize() {
    const w = Math.max(10, this.container.clientWidth);
    const h = Math.max(10, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  async loadGarmentModel(glbUrl: string) {
    if (this.glbUrl === glbUrl && this.garmentModel) return;
    this.clearGarmentModel();
    this.glbUrl = glbUrl;
    let model: THREE.Group | null = null;
    try {
      const gltf = await new GLTFLoader().loadAsync(glbUrl);
      model = gltf.scene as THREE.Group;
      // Медленная загрузка прежнего изделия не должна затереть выбранное теперь.
      if (this.glbUrl !== glbUrl || this.product?.glbUrl !== glbUrl) {
        disposeModel(model);
        return;
      }
      const product = this.product!;
      // Единица привязки — меш glTF. CLO экспортирует деталь тремя примитивами (три Mesh в Three.js): это одна деталь.
      const json = gltf.parser.json as { meshes?: Array<{ name?: string }> };
      const keys = glbMeshKeys((json.meshes ?? []).map((m) => m.name));
      const assoc = (gltf.parser as unknown as { associations?: Map<unknown, { meshes?: number }> }).associations;
      const units = new Map<string, { index: number; name: string; meshes: THREE.Mesh[] }>();
      const byPosition = new Map<unknown, string>();
      model.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const idx = assoc?.get(m)?.meshes;
        let key: string, name: string;
        if (idx !== undefined) {
          key = keys[idx];
          name = json.meshes?.[idx]?.name || `mesh_${idx}`;
        } else {
          // запасной путь: примитивы одного меша делят один буфер позиций
          const pos = m.geometry.getAttribute('position');
          key = byPosition.get(pos) ?? m.name;
          byPosition.set(pos, key);
          name = m.name;
        }
        const u = units.get(key) ?? { index: idx ?? -1, name, meshes: [] };
        u.meshes.push(m);
        units.set(key, u);
      });
      if (!units.size) throw new Error('в файле нет ни одного меша.');

      const taken = new Set<string>();
      const infos: MeshInfo[] = [];
      for (const [key, unit] of units) {
        const mats = unit.meshes.flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material]));
        const matName = mats[0]?.name ?? '';
        let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
        let triangles = 0;
        const seen = new Set<unknown>();
        for (const m of unit.meshes) {
          const idx = m.geometry.getIndex();
          triangles += Math.round((idx ? idx.count : (m.geometry.getAttribute('position')?.count ?? 0)) / 3);
          const uv = m.geometry.getAttribute('uv');
          if (!uv || seen.has(uv)) continue;
          seen.add(uv);
          for (let i = 0; i < uv.count; i++) {
            const u = uv.getX(i), v = uv.getY(i);
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
          }
        }
        const hasUv = seen.size > 0 && maxU - minU > 1e-9 && maxV - minV > 1e-9;
        const binding = resolveBinding(product.glbBindings, key, unit.name, matName, product.pieces, taken);
        const info: MeshInfo = { key, name: unit.name, materialName: matName, hasUv, uvW: hasUv ? maxU - minU : 0, uvH: hasUv ? maxV - minV : 0, triangles, binding, thumb: hasUv ? uvThumb(unit.meshes, { minU, maxU, minV, maxV }) : '' };
        const piece = binding.role === 'print' ? product.pieces.find((p) => p.id === binding.pieceId) : undefined;
        if (piece && hasUv) {
          const mism = aspectMismatch(info.uvW, info.uvH, piece, binding.rotate);
          if (mism > 0.08) info.warning = `Пропорции развёртки отличаются от выкройки «${piece.name}» на ${Math.round(mism * 100)}%. Возможно, нужен поворот на 90° или привязана не та деталь.`;
        }
        infos.push(info);
        this.unitMeshes.set(key, unit.meshes);
        this.applyRole(key, unit.meshes, info, piece, { minU, maxU, minV, maxV });
      }

      const bound = new Set(infos.filter((i) => i.binding.role === 'print' && this.printZones.some((z) => z.key === i.key)).map((i) => i.binding.pieceId));
      const missingPieces = product.pieces.filter((p) => p.zones.length && !bound.has(p.id)).map((p) => p.name);
      model.rotation.y = THREE.MathUtils.degToRad(product.glbRotateY ?? 0);
      this.normalizeModel(model, [...this.unitMeshes.values()].flat());
      this.garmentModel = model;
      this.group.add(model);
      this.bindingsKey = JSON.stringify([product.glbBindings ?? [], product.glbRotateY ?? 0]);
      if (missingPieces.length) {
        this.errorEl.textContent = `К деталям не привязаны меши модели: ${missingPieces.join(', ')}.`;
        this.errorEl.hidden = false;
      } else this.errorEl.hidden = true;
      this.redrawTextures();
      this.frame();
      this.onModelLoaded({ meshes: infos, missingPieces });
    } catch (err) {
      console.error('Не удалось загрузить GLB:', err);
      if (this.product?.glbUrl === glbUrl && this.glbUrl === glbUrl) {
        this.clearGarmentModel();
        if (model) disposeModel(model);
        this.errorEl.textContent = `Ошибка 3D-модели: ${err instanceof Error ? err.message : 'не удалось загрузить файл.'}`;
        this.errorEl.hidden = false;
        this.dirty = true;
      }
    }
  }

  /**
   * Приводит любую модель к рабочему размеру сцены (≈ 70 единиц по большей стороне) и ставит в начало координат.
   * CLO отдаёт метры и оставляет изделие на высоте манекена; без этого камера и тени работают неверно.
   */
  private normalizeModel(model: THREE.Group, meshes: THREE.Mesh[]) {
    const bounds = () => {
      model.updateMatrixWorld(true);
      const box = new THREE.Box3();
      for (const m of meshes) if (m.visible) box.expandByObject(m);
      return box;
    };
    let box = bounds();
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    if (!(maxDim > 0)) return;
    model.scale.multiplyScalar(TARGET_SIZE / maxDim);
    box = bounds();
    model.position.sub(box.getCenter(new THREE.Vector3()));
    model.updateMatrixWorld(true);
  }

  /** Применяет роль к мешу glTF (всем его примитивам): печать, цвет ткани, без изменений или скрыть. */
  private applyRole(key: string, meshes: THREE.Mesh[], info: MeshInfo, piece: Product['pieces'][number] | undefined, uvBox: { minU: number; maxU: number; minV: number; maxV: number }) {
    const role: MeshRole = info.binding.role === 'print' && (!piece || !info.hasUv) ? 'fabric' : info.binding.role;
    for (const m of meshes) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
    if (role === 'hidden') {
      for (const m of meshes) m.visible = false;
      return;
    }
    if (role === 'static') {
      this.unitMaterials.set(key, meshes.flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]));
      return;
    }
    const first = meshes[0];
    const old = Array.isArray(first.material) ? first.material[0] : first.material;
    const oldStd = old as THREE.MeshStandardMaterial;
    const common = {
      roughness: 0.92,
      metalness: 0,
      sheen: 0.35,
      sheenColor: new THREE.Color(0xffffff),
      sheenRoughness: 0.9,
      side: THREE.DoubleSide,
      // Нормали ткани из CLO сохраняем, иначе добавляем лёгкую фактуру.
      normalMap: oldStd?.normalMap ?? null,
      bumpMap: oldStd?.normalMap ? null : this.fabricBump,
      bumpScale: 0.04,
    };
    if (role === 'fabric') {
      const mat = new THREE.MeshPhysicalMaterial({ ...common, name: old?.name, color: new THREE.Color(this.color) });
      this.fabricMats.push(mat);
      for (const m of meshes) m.material = mat;
      this.unitMaterials.set(key, [mat]);
      return;
    }
    // role === 'print': UV меша приводим к прямоугольнику выкройки, чтобы не требовать подготовки модели.
    const du = uvBox.maxU - uvBox.minU, dv = uvBox.maxV - uvBox.minV;
    const remapped = new Map<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, THREE.BufferAttribute>();
    for (const m of meshes) {
      const src = m.geometry.getAttribute('uv');
      if (!src) continue;
      let dstAttr = remapped.get(src);
      if (!dstAttr) {
        const dst = new Float32Array(src.count * 2);
        for (let i = 0; i < src.count; i++) {
          const [u, v] = mapUv((src.getX(i) - uvBox.minU) / du, (src.getY(i) - uvBox.minV) / dv, info.binding);
          dst[i * 2] = u;
          dst[i * 2 + 1] = v;
        }
        dstAttr = new THREE.BufferAttribute(dst, 2);
        remapped.set(src, dstAttr);
      }
      const geom = m.geometry.clone();
      geom.setAttribute('uv', dstAttr);
      m.geometry = geom;
    }
    const k = Math.min(1, MAX_TEX / Math.max(piece!.width, piece!.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(64, Math.round(piece!.width * k * 1.5));
    canvas.height = Math.max(64, Math.round(piece!.height * k * 1.5));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false; // v = 0 — верх детали, как в glTF
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const mat = new THREE.MeshPhysicalMaterial({ ...common, name: old?.name, map: tex });
    for (const m of meshes) m.material = mat;
    this.unitMaterials.set(key, [mat]);
    this.printZones.push({ key, pieceId: piece!.id, meshes, canvas, tex });
  }

  /** Подсветка меша в 3D при наведении на строку таблицы привязки. */
  highlightMesh(key: string | null) {
    for (const [k, mats] of this.unitMaterials) {
      for (const m of mats) {
        if (!m.emissive) continue;
        m.emissive.set(k === key ? 0xff7a00 : 0x000000);
        m.emissiveIntensity = k === key ? 0.55 : 1;
      }
    }
    this.dirty = true;
  }

  clearGarmentModel() {
    if (this.garmentModel) {
      this.group.remove(this.garmentModel);
      disposeModel(this.garmentModel);
      this.garmentModel = null;
    }
    for (const zone of this.printZones) zone.tex.dispose();
    this.printZones = [];
    this.fabricMats = [];
    this.unitMaterials.clear();
    this.unitMeshes.clear();
    this.glbUrl = null;
  }

  setProduct(product: Product, keepCamera = false) {
    const key = JSON.stringify([product.glbBindings ?? [], product.glbRotateY ?? 0]);
    // Та же модель и те же привязки (правили только зоны): не перезагружаем GLB, только перерисовываем.
    if (this.garmentModel && product.glbUrl && this.glbUrl === product.glbUrl && this.bindingsKey === key) {
      this.product = product;
      this.redrawTextures();
      return;
    }
    this.product = product;
    this.clearGarmentModel();
    this.errorEl.hidden = false;
    if (!product.glbUrl) {
      this.errorEl.textContent = 'Для изделия не загружена GLB-модель.';
    } else {
      this.errorEl.textContent = 'Загрузка 3D-модели…';
      this.loadGarmentModel(product.glbUrl);
    }
    if (!keepCamera) this.frame();
  }

  setColor(hex: string) {
    this.color = hex;
    for (const m of this.fabricMats) m.color = new THREE.Color(hex);
    this.redrawTextures();
    this.dirty = true;
  }

  /** Калибровочная сетка вместо макета: помогает подобрать отражение/поворот развёртки. */
  setCalibration(v: boolean) {
    this.calibration = v;
    this.redrawTextures();
  }

  setShowZones(v: boolean) {
    this.showZones = v;
    this.redrawTextures();
  }

  setLayers(layers: Layer[]) {
    this.layers = layers;
    this.redrawTextures();
  }

  private pending = false;
  redrawTextures() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      if (this.garmentModel) {
        for (const zone of this.printZones) this.drawPrintZone(zone);
      }
      this.dirty = true;
    });
  }

  private drawPrintZone(zone: PrintZone) {
    const { canvas, tex } = zone;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = this.color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const piece = this.product?.pieces.find((p) => p.id === zone.pieceId);
    if (!piece) {
      tex.needsUpdate = true;
      return;
    }
    // Рисуем в мм выкройки, так же как в 2D-редакторе и в экспорте: текст, повороты и пропорции совпадают.
    const sx = canvas.width / piece.width, sy = canvas.height / piece.height;
    ctx.save();
    ctx.scale(sx, sy);
    if (this.calibration) this.drawCalibration(ctx, piece);
    else for (const l of this.layers) if (l.pieceId === zone.pieceId && l.visible) drawLayerMm(ctx, l);
    if (this.showZones && !this.calibration) {
      ctx.strokeStyle = '#ff8000';
      ctx.fillStyle = 'rgba(255,128,0,0.14)';
      ctx.lineWidth = 3 / Math.min(sx, sy);
      ctx.setLineDash([12 / sx, 8 / sx]);
      for (const z of piece.zones) {
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeRect(z.x, z.y, z.w, z.h);
      }
    }
    ctx.restore();
    tex.needsUpdate = true;
  }

  /** Сетка 50 мм, красная полоса сверху, зелёная слева и буква F: по ним видно отражение и поворот. */
  private drawCalibration(ctx: CanvasRenderingContext2D, piece: { width: number; height: number; name: string }) {
    const w = piece.width, h = piece.height;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = Math.max(w, h) / 600;
    for (let x = 0; x <= w; x += 50) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 50) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    const band = Math.min(w, h) * 0.06;
    ctx.fillStyle = '#e03131'; ctx.fillRect(0, 0, w, band);
    ctx.fillStyle = '#2f9e44'; ctx.fillRect(0, 0, band, h);
    ctx.fillStyle = '#1c7ed6'; ctx.fillRect(w - band, 0, band, h);
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.min(w, h) * 0.3}px sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('F', w / 2, h / 2);
    ctx.font = `bold ${Math.min(w, h) * 0.07}px sans-serif`;
    ctx.fillText(`${piece.name}: верх ▲ (красный)`, w / 2, band * 2.2);
  }

  private createFabricBump(): THREE.Texture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 30;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    return tex;
  }

  private frame() {
    this.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.group);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const dist =
      (Math.max(size.y, size.x / Math.max(this.camera.aspect, 0.5)) /
        2 /
        Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) *
        1.25 +
      size.z / 2;
    this.camera.position.set(center.x, center.y, center.z + dist);
    this.camera.near = Math.max(0.5, dist / 50);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    this.dirty = true;
  }

  face(side: 'front' | 'back') {
    const t = this.controls.target;
    const d = this.camera.position.distanceTo(t);
    this.camera.position.set(t.x, t.y, t.z + (side === 'front' ? d : -d));
    this.controls.update();
    this.dirty = true;
  }

  snapshotHD(resolution = 2000): string {
    // WebGLRenderer.setSize принимает CSS-пиксели, а не физический размер canvas.
    const oldSize = this.renderer.getSize(new THREE.Vector2());
    const oldPixelRatio = this.renderer.getPixelRatio();
    const oldAspect = this.camera.aspect;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(resolution, resolution, false);
      this.camera.aspect = 1;
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL('image/png', 1.0);
    } finally {
      this.renderer.setPixelRatio(oldPixelRatio);
      this.renderer.setSize(oldSize.x, oldSize.y, false);
      this.camera.aspect = oldAspect;
      this.camera.updateProjectionMatrix();
      this.dirty = true;
    }
  }

  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.offImage();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.errorEl.remove();
  }
}
function disposeModel(model: THREE.Object3D) {
  model.traverse((child) => {
    const m = child as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
    else m.material.dispose();
  });
}

/** Силуэт UV-развёртки меша для миниатюры (аспект сохраняется). */
function uvThumb(meshes: THREE.Mesh[], box: { minU: number; maxU: number; minV: number; maxV: number }): string {
  const S = 72;
  const du = box.maxU - box.minU, dv = box.maxV - box.minV;
  const k = (S - 6) / Math.max(du, dv);
  const ox = (S - du * k) / 2, oy = (S - dv * k) / 2;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#8aa4c8';
  ctx.strokeStyle = '#8aa4c8';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  const seen = new Set<unknown>();
  for (const m of meshes) {
    const uv = m.geometry.getAttribute('uv');
    if (!uv) continue;
    const idx = m.geometry.getIndex();
    const key = idx ? idx : uv;
    if (seen.has(key) && seen.size > 1) continue;
    seen.add(key);
    const n = idx ? idx.count : uv.count;
    const step = Math.max(3, Math.floor(n / 3 / 4000) * 3); // не больше ~4000 треугольников на примитив
    for (let i = 0; i + 2 < n; i += step) {
      for (let j = 0; j < 3; j++) {
        const vi = idx ? idx.getX(i + j) : i + j;
        const x = ox + (uv.getX(vi) - box.minU) * k, y = oy + (uv.getY(vi) - box.minV) * k;
        if (j === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }
  }
  ctx.fill();
  ctx.stroke();
  return c.toDataURL('image/png');
}
