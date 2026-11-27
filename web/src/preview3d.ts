import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Layer, Piece, Product } from '../../shared/types';
import { drawLayerMm, onImageLoaded } from './api';

/**
 * Лёгкое 3D-превью без готовой модели: каждая деталь лекала — это поверхность с текстурой
 * (цвет ткани + принты), её изгиб и положение задаёт админ (placement.bendDeg и координаты).
 * Положение принта на детали в мм совпадает с экспортом.
 */
interface PieceMesh {
  piece: Piece;
  mesh: THREE.Mesh;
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

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.append(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9aa5, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(60, 90, 120);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.8);
    rim.position.set(-80, 40, -100);
    this.scene.add(rim);
    this.scene.add(this.group);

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
      p.tex.dispose();
      this.group.remove(p.mesh);
    }
    this.pieces = [];
    for (const piece of product.pieces) {
      const wCm = piece.width / 10, hCm = piece.height / 10;
      const pl = piece.placement;
      const bend = THREE.MathUtils.degToRad(pl.bendDeg);
      const segX = bend > 0 ? Math.min(90, Math.max(8, Math.ceil(pl.bendDeg / 5))) : 2;
      const geo = new THREE.PlaneGeometry(wCm, hCm, segX, 2);
      if (bend > 0) {
        // Деталь огибает вертикальную ось: длина дуги = ширина детали, радиус = ширина / угол.
        const R = wCm / bend;
        const pos = geo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const theta = pos.getX(i) / R;
          pos.setX(i, R * Math.sin(theta));
          pos.setZ(i, R * Math.cos(theta));
        }
        geo.computeVertexNormals();
      }
      const scale = Math.min(2, 2048 / Math.max(piece.width, piece.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(2, Math.round(piece.width * scale));
      canvas.height = Math.max(2, Math.round(piece.height * scale));
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.92, metalness: 0 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pl.x, pl.y, pl.z);
      mesh.rotation.set(THREE.MathUtils.degToRad(pl.rotX), THREE.MathUtils.degToRad(pl.rotY), THREE.MathUtils.degToRad(pl.rotZ));
      this.group.add(mesh);
      this.pieces.push({ piece, mesh, canvas, tex, scale });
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
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
