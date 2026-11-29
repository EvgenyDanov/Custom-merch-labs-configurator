import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Layer, Piece, Product } from '../../shared/types';
import { drawLayerMm, onImageLoaded } from './api';

/**
 * Лёгкое 3D-превью без готовой модели: каждая деталь лекала — это поверхность с текстурой
 * (цвет ткани + принты), её изгиб и положение задаёт админ (placement.bendDeg и координаты).
 * Положение принта на детали в мм совпадает с экспортом.
 */

/** Делит треугольники, сохраняя UV. Нужна плотная сетка для плавного рельефа ткани. */
function subdivideGeometry(source: THREE.BufferGeometry, iterations = 3): THREE.BufferGeometry {
  const sourcePosition = source.getAttribute('position') as THREE.BufferAttribute;
  const sourceUv = source.getAttribute('uv') as THREE.BufferAttribute;
  const sourceIndex = source.getIndex();
  let vertices: Array<{ p: THREE.Vector3; uv: THREE.Vector2 }> = [];
  const count = sourceIndex ? sourceIndex.count : sourcePosition.count;
  for (let i = 0; i < count; i++) {
    const index = sourceIndex ? sourceIndex.getX(i) : i;
    vertices.push({
      p: new THREE.Vector3().fromBufferAttribute(sourcePosition, index),
      uv: new THREE.Vector2().fromBufferAttribute(sourceUv, index),
    });
  }
  for (let pass = 0; pass < iterations; pass++) {
    const next: typeof vertices = [];
    const midpoint = (a: typeof vertices[number], b: typeof vertices[number]) => ({
      p: a.p.clone().add(b.p).multiplyScalar(0.5),
      uv: a.uv.clone().add(b.uv).multiplyScalar(0.5),
    });
    for (let i = 0; i + 2 < vertices.length; i += 3) {
      const a = vertices[i], b = vertices[i + 1], c = vertices[i + 2];
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    vertices = next;
  }
  const positions = new Float32Array(vertices.length * 3);
  const uvs = new Float32Array(vertices.length * 2);
  vertices.forEach((v, i) => {
    positions.set([v.p.x, v.p.y, v.p.z], i * 3);
    uvs.set([v.uv.x, v.uv.y], i * 2);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

interface PieceMesh {
  piece: Piece;
  mesh: THREE.Mesh;
  seams: THREE.Object3D[];
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  scale: number;
}

export class Preview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private pieces: PieceMesh[] = [];
  private color = '#ffffff';
  private showZones = false;
  private layers: Layer[] = [];
  private raf = 0;
  private dirty = true;
  private ro: ResizeObserver;
  private offImage: () => void;
  private fabricBump!: THREE.CanvasTexture;
  private ground: THREE.Mesh | null = null;
  private keyLight!: THREE.DirectionalLight;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.append(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';

    this.scene.background = new THREE.Color(0x25282c);
    this.scene.add(new THREE.HemisphereLight(0xf5f7fa, 0x4b5057, 1.45));
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.35);
    this.keyLight.position.set(55, 85, 75);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 350;
    this.keyLight.shadow.camera.left = -100;
    this.keyLight.shadow.camera.right = 100;
    this.keyLight.shadow.camera.top = 120;
    this.keyLight.shadow.camera.bottom = -100;
    this.keyLight.shadow.bias = -0.00015;
    this.keyLight.shadow.normalBias = 0.025;
    this.scene.add(this.keyLight);
    const fill = new THREE.DirectionalLight(0xdce7f5, 0.85);
    fill.position.set(-70, 30, -80);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.65);
    rim.position.set(-20, 70, -100);
    this.scene.add(rim);
    this.scene.add(this.group);
    this.fabricBump = this.createFabricBump();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => (this.dirty = true));

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.offImage = onImageLoaded(() => this.redrawTextures());
    this.resize();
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

  /** Мелкая направленная фактура хлопкового полотна для bump mapping. */
  private createFabricBump(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(canvas.width, canvas.height);
    // Детерминированный шум: тонкие волокна ориентированы преимущественно по вертикали.
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const wave = 128 + Math.sin(x * 1.7 + Math.sin(y * .12) * 2) * 9 + Math.sin(y * .42 + x * .08) * 4;
      const noise = ((x * 17 + y * 31 + (x * y) % 23) % 13) - 6;
      const v = Math.max(0, Math.min(255, wave + noise));
      const i = (y * canvas.width + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = v; image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(3, 5);
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  }

  private resize() {
    const w = Math.max(10, this.container.clientWidth), hgt = Math.max(10, this.container.clientHeight);
    this.renderer.setSize(w, hgt, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  setProduct(product: Product, keepCamera = false) {
    for (const p of this.pieces) {
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.seams.forEach((seam) => {
        seam.traverse((child) => {
          const object = child as THREE.Mesh;
          if (object.geometry) object.geometry.dispose();
          if (object.material) {
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            materials.forEach((material) => material.dispose());
          }
        });
        this.group.remove(seam);
      });
      p.tex.dispose();
      this.group.remove(p.mesh);
    }
    this.pieces = [];
    for (const piece of product.pieces) {
      if (!Array.isArray(piece.contour) || piece.contour.length < 3 || !Number.isFinite(piece.width) || !Number.isFinite(piece.height) || piece.width <= 0 || piece.height <= 0) continue;
      const wCm = piece.width / 10, hCm = piece.height / 10;
      const raw = piece.placement ?? ({} as Piece['placement']);
      const pl = { x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0, bendDeg: 0, ...raw };
      for (const k of ['x', 'y', 'z', 'rotX', 'rotY', 'rotZ', 'bendDeg'] as const) if (!Number.isFinite(pl[k])) pl[k] = 0;
      const bend = THREE.MathUtils.degToRad(pl.bendDeg);
      const radius = bend > 0 ? wCm / bend : 0;

      // Геометрия строится по реальному контуру детали, а не по прямоугольнику.
      // Это убирает визуальные «плоские карточки» за пределами выкройки.
      const shape = new THREE.Shape();
      piece.contour.forEach(([x, y], i) => {
        const px = x / 10 - wCm / 2;
        const py = hCm / 2 - y / 10;
        if (i === 0) shape.moveTo(px, py); else shape.lineTo(px, py);
      });
      shape.closePath();
      const baseGeometry = new THREE.ShapeGeometry(shape, 16);
      // 3 итерации дают 64 микротреугольника на исходный треугольник.
      // UV сохраняются, поэтому печать остаётся в координатах лекала.
      const geo = subdivideGeometry(baseGeometry, 2);
      baseGeometry.dispose();
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      const position = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i), y = position.getY(i);
        // UV остаются в координатах исходной выкройки: принт не меняет размер.
        uv.setXY(i, (x + wCm / 2) / wCm, (y + hCm / 2) / hCm);
        // Сдержанные складки: вертикальные заломы полотна и мягкое провисание
        // ближе к бокам. Амплитуда намеренно мала, чтобы не искажать принт.
        const edge = Math.pow(Math.min(1, Math.abs(x) / Math.max(1, wCm * 0.5)), 2);
        const waist = Math.exp(-Math.pow((y + hCm * 0.12) / Math.max(1, hCm * 0.42), 2));
        // Несколько масштабов складок: крупные мягкие волны и мелкие заломы у боков.
        // Амплитуда в сантиметрах, поэтому рельеф остаётся видимым, но не ломает принт.
        const drape = (0.075 * Math.sin(x * 0.72 + Math.sin(y * 0.13) * 1.8)
          + 0.026 * Math.sin(x * 2.25 - y * 0.19)
          + 0.012 * Math.sin(x * 5.1 + y * 0.31)) * (0.22 + edge * 0.78)
          + 0.038 * Math.sin(y * 0.34 + x * 0.12) * waist;
        if (radius > 0) {
          const theta = x / radius;
          position.setXYZ(i, radius * Math.sin(theta), y, radius * (1 - Math.cos(theta)) + drape);
        } else {
          position.setZ(i, drape);
        }
      }
      geo.computeVertexNormals();
      uv.needsUpdate = true;
      position.needsUpdate = true;

      const scale = Math.min(2, 2048 / Math.max(piece.width, piece.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.round(piece.width * scale));
      canvas.height = Math.max(2, Math.round(piece.height * scale));
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const mat = new THREE.MeshPhysicalMaterial({
        map: tex,
        bumpMap: this.fabricBump,
        bumpScale: 0.042,
        side: THREE.DoubleSide,
        roughness: 0.97,
        metalness: 0,
        sheen: 0.42,
        sheenColor: new THREE.Color(0xffffff),
        sheenRoughness: 0.92,
        clearcoat: 0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pl.x, pl.y, pl.z);
      mesh.rotation.set(THREE.MathUtils.degToRad(pl.rotX), THREE.MathUtils.degToRad(pl.rotY), THREE.MathUtils.degToRad(pl.rotZ));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      // Контурный шов подчёркивает край детали и помогает читать форму выкройки в 3D.
      const seamPoints = piece.contour.map(([x, y]) => {
        const px = x / 10 - wCm / 2;
        const py = hCm / 2 - y / 10;
        let pz = 0.012 + 0.035 * Math.sin(py * 2.2 + px * 0.8) * Math.sin(py * 0.75);
        let sx = px;
        if (radius > 0) {
          const theta = px / radius;
          sx = radius * Math.sin(theta);
          pz += radius * (1 - Math.cos(theta));
        }
        return new THREE.Vector3(sx, py, pz);
      });
      seamPoints.push(seamPoints[0].clone());
      const seamCurve = new THREE.CatmullRomCurve3(seamPoints, true, 'centripetal');
      const seamGroup = new THREE.Group();
      // Тонкая окантовка края даёт ощущение толщины полотна, не меняя размеры лекала.
      const seamGeometry = new THREE.TubeGeometry(seamCurve, Math.max(64, piece.contour.length * 8), 0.009, 5, true);
      const seamMaterial = new THREE.MeshStandardMaterial({ color: 0x343638, roughness: 0.96, transparent: true, opacity: 0.48 });
      seamGroup.add(new THREE.Mesh(seamGeometry, seamMaterial));
      // Частая пунктирная строчка по краю детали.
      const stitchGeometry = new THREE.BufferGeometry().setFromPoints(seamPoints);
      const stitchMaterial = new THREE.LineDashedMaterial({ color: 0x777777, dashSize: 0.075, gapSize: 0.055, transparent: true, opacity: 0.5 });
      const stitches = new THREE.LineLoop(stitchGeometry, stitchMaterial);
      stitches.computeLineDistances();
      seamGroup.add(stitches);

      // Более выраженная отделка горловины и низа. Это визуальные линии шва/резинки,
      // а не отдельные производственные детали лекала.
      const addTrim = (points: THREE.Vector3[], radius: number, color: number, opacity: number) => {
        if (points.length < 3) return;
        const ordered = points.slice().sort((a, b) => a.x - b.x);
        const curve = new THREE.CatmullRomCurve3(ordered, false, 'centripetal');
        const trim = new THREE.Mesh(
          new THREE.TubeGeometry(curve, Math.max(24, ordered.length * 6), radius, 6, false),
          new THREE.MeshStandardMaterial({ color, roughness: 0.96, transparent: true, opacity }),
        );
        seamGroup.add(trim);
      };
      const isTorso = piece.side === 'front' || piece.side === 'back';
      if (isTorso) {
        const neck = seamPoints.filter((_, i) => piece.contour[i][1] <= piece.height * 0.2);
        addTrim(neck, 0.045, 0x777777, 0.58);
        const hem = seamPoints.filter((_, i) => piece.contour[i][1] >= piece.height * 0.94);
        addTrim(hem, 0.028, 0x444444, 0.5);
      } else if (piece.side === 'left' || piece.side === 'right') {
        const cuff = seamPoints.filter((_, i) => piece.contour[i][1] >= piece.height * 0.88);
        addTrim(cuff, 0.035, 0x555555, 0.5);
      }
      seamGroup.position.copy(mesh.position);
      seamGroup.rotation.copy(mesh.rotation);
      this.group.add(seamGroup);
      this.pieces.push({ piece, mesh, seams: [seamGroup], canvas, tex, scale });
    }
    this.redrawTextures();
    if (!keepCamera) this.frame();
    this.dirty = true;
  }

  setColor(hex: string) {
    this.color = hex;
    this.redrawTextures();
  }

  /** Подсветить зоны печати на деталях (для админки). */
  setShowZones(v: boolean) {
    this.showZones = v;
    this.redrawTextures();
  }

  setLayers(layers: Layer[]) {
    this.layers = layers;
    this.redrawTextures();
  }

  private pending = false;
  /** Перерисовка откладывается до следующего кадра: за один кадр ползунок может дёрнуть её много раз. */
  redrawTextures() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      for (const pm of this.pieces) this.drawPiece(pm);
      this.dirty = true;
    });
  }

  private drawPiece(pm: PieceMesh) {
    const { piece, canvas, tex, scale } = pm;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.save();
    ctx.beginPath();
    piece.contour.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = this.color;
    ctx.fillRect(0, 0, piece.width, piece.height);
    for (const l of this.layers) if (l.pieceId === piece.id && l.visible) drawLayerMm(ctx, l);
    ctx.restore();
    if (this.showZones) {
      ctx.save();
      ctx.strokeStyle = '#ff8000';
      ctx.fillStyle = 'rgba(255,128,0,0.14)';
      ctx.lineWidth = 2 / scale;
      ctx.setLineDash([8 / scale, 6 / scale]);
      for (const z of piece.zones) {
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeRect(z.x, z.y, z.w, z.h);
      }
      ctx.restore();
    }
    // шов по контуру
    ctx.beginPath();
    piece.contour.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1.2 / scale;
    ctx.stroke();
    tex.needsUpdate = true;
  }

  private frame() {
    this.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.group);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    if (!this.ground) {
      const groundGeo = new THREE.PlaneGeometry(1, 1);
      const groundMat = new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.24 });
      this.ground = new THREE.Mesh(groundGeo, groundMat);
      this.ground.rotation.x = -Math.PI / 2;
      this.ground.receiveShadow = true;
      this.scene.add(this.ground);
    }
    this.ground.position.set(center.x, box.min.y - 0.025, center.z);
    this.ground.scale.set(Math.max(size.x * 2.8, 80), Math.max(size.z * 2.8, 80), 1);
    this.ground.updateMatrixWorld(true);
    const dist = (Math.max(size.y, size.x / Math.max(this.camera.aspect, 0.5)) / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.25 + size.z / 2;
    this.camera.position.set(center.x, center.y, center.z + dist);
    this.camera.near = Math.max(0.5, dist / 50);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.controls.update();
    this.dirty = true;
  }

  /** Повернуть камеру на перед или спину. */
  face(side: 'front' | 'back') {
    const t = this.controls.target, d = this.camera.position.distanceTo(t);
    this.camera.position.set(t.x, t.y, t.z + (side === 'front' ? d : -d));
    this.controls.update();
    this.dirty = true;
  }

  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.offImage();
    this.fabricBump.dispose();
    if (this.ground) { this.ground.geometry.dispose(); (this.ground.material as THREE.Material).dispose(); }
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
