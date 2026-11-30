import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { Layer, Piece, Product } from '../../shared/types';
import { drawLayerMm, onImageLoaded } from './api';

interface PieceMesh {
  piece: Piece;
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  scale: number;
}

interface PrintZone {
  materialName: string;
  pieceId: string;
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
}

export class Preview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private pieces: PieceMesh[] = [];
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
  private imageCache = new Map<string, HTMLImageElement>();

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
    this.glbUrl = glbUrl;

    if (this.garmentModel) {
      this.group.remove(this.garmentModel);
      this.garmentModel.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
          else child.material.dispose();
        }
      });
      this.garmentModel = null;
      this.printZones = [];
    }

    const loader = new GLTFLoader();
    try {
      const gltf = await new Promise<any>((resolve, reject) =>
        loader.load(glbUrl, resolve, undefined, reject),
      );
      const model = gltf.scene;

      model.traverse((child: THREE.Object3D) => {
        if (child instanceof THREE.Mesh) {
          const matName = child.material?.name ?? '';
          if (matName.startsWith('print_')) {
            const pieceId = matName.replace('print_', '');
            const canvas = document.createElement('canvas');
            canvas.width = 1024;
            canvas.height = 1024;
            const tex = new THREE.CanvasTexture(canvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

            const newMat = new THREE.MeshPhysicalMaterial({
              map: tex,
              bumpMap: this.fabricBump,
              bumpScale: 0.04,
              roughness: 0.92,
              metalness: 0.0,
              sheen: 0.35,
              sheenColor: new THREE.Color(0xffffff),
              sheenRoughness: 0.9,
              clearcoat: 0.0,
              side: THREE.DoubleSide,
            });
            child.material = newMat;
            child.castShadow = true;
            child.receiveShadow = true;

            this.printZones.push({
              materialName: matName,
              pieceId,
              mesh: child,
              canvas,
              tex,
            });
          } else {
            const mat = child.material as THREE.MeshPhysicalMaterial;
            if (mat) {
              mat.color = new THREE.Color(this.color);
              mat.roughness = 0.95;
              mat.metalness = 0.0;
              mat.bumpMap = this.fabricBump;
              mat.bumpScale = 0.04;
              mat.sheen = 0.3;
              mat.sheenColor = new THREE.Color(0xffffff);
              mat.sheenRoughness = 0.9;
            }
            child.castShadow = true;
            child.receiveShadow = true;
          }
        }
      });

      this.garmentModel = model;
      this.group.add(model);
      this.redrawTextures();
      this.frame();
    } catch (err) {
      console.error('Не удалось загрузить GLB:', err);
    }
  }

  clearGarmentModel() {
    if (this.garmentModel) {
      this.group.remove(this.garmentModel);
      this.garmentModel = null;
      this.printZones = [];
      this.glbUrl = null;
    }
  }

setProduct(product: Product, keepCamera = false) {
  this.product = product;
  const glbUrl = product.glbUrl ?? null;

  if (glbUrl) {
    this.clearGarmentModel();
    this.pieces = [];
    this.loadGarmentModel(glbUrl);
  } else {
    // GLB не загружен — очищаем сцену и показываем заглушку
    this.clearGarmentModel();
    for (const p of this.pieces) {
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.tex.dispose();
      this.group.remove(p.mesh);
    }
    this.pieces = [];
    this.dirty = true;
  }

  if (!keepCamera) this.frame();
}

  private setProceduralPieces(product: Product) {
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
      const mat = new THREE.MeshPhysicalMaterial({
        map: tex,
        bumpMap: this.fabricBump,
        bumpScale: 0.04,
        side: THREE.DoubleSide,
        roughness: 0.95,
        metalness: 0,
        sheen: 0.3,
        sheenColor: new THREE.Color(0xffffff),
        sheenRoughness: 0.9,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pl.x, pl.y, pl.z);
      mesh.rotation.set(
        THREE.MathUtils.degToRad(pl.rotX),
        THREE.MathUtils.degToRad(pl.rotY),
        THREE.MathUtils.degToRad(pl.rotZ),
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.pieces.push({ piece, mesh, canvas, tex, scale });
    }
    this.redrawTextures();
  }

  setColor(hex: string) {
    this.color = hex;
    if (this.garmentModel) {
      this.garmentModel.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          const matName = child.material?.name ?? '';
          if (!matName.startsWith('print_')) {
            const mat = child.material as THREE.MeshPhysicalMaterial;
            if (mat) mat.color = new THREE.Color(hex);
          }
        }
      });
    } else {
      this.redrawTextures();
    }
    this.dirty = true;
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
        for (const zone of this.printZones) {
          this.drawPrintZone(zone);
        }
      } else {
        for (const pm of this.pieces) this.drawPiece(pm);
      }
      this.dirty = true;
    });
  }

  private drawPrintZone(zone: PrintZone) {
    const { canvas, tex } = zone;
    const ctx = canvas.getContext('2d')!;
    const size = canvas.width;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);

    ctx.fillStyle = this.color;
    ctx.fillRect(0, 0, size, size);

    const piece = this.product?.pieces.find((p) => p.id === zone.pieceId);
    if (!piece) {
      tex.needsUpdate = true;
      return;
    }

    const scaleX = size / piece.width;
    const scaleY = size / piece.height;

    for (const l of this.layers) {
      if (l.pieceId !== zone.pieceId || !l.visible) continue;
      ctx.save();
      ctx.translate(l.cx * scaleX, l.cy * scaleY);
      ctx.rotate(THREE.MathUtils.degToRad(l.rotation));
      ctx.translate(-l.cx * scaleX, -l.cy * scaleY);

      if (l.type === 'text' && l.text) {
        const fontSizePx = Math.max(8, (l.height ?? 20) * scaleY);
        ctx.font = `${fontSizePx}px "DejaVu Sans", system-ui, sans-serif`;
        ctx.fillStyle = l.color ?? '#000000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(l.text, l.cx * scaleX, l.cy * scaleY);
      } else if (l.type === 'image' && l.file) {
        const img = this.getCachedImage(l.file);
        if (img) {
          const w = (l.width ?? 100) * scaleX;
          const h = (l.height ?? 100) * scaleY;
          ctx.drawImage(img, (l.cx - l.width / 2) * scaleX, (l.cy - l.height / 2) * scaleY, w, h);
        }
      }
      ctx.restore();
    }

    if (this.showZones && piece.zones.length) {
      ctx.save();
      ctx.strokeStyle = '#ff8000';
      ctx.fillStyle = 'rgba(255,128,0,0.14)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 8]);
      for (const z of piece.zones) {
        ctx.fillRect(z.x * scaleX, z.y * scaleY, z.w * scaleX, z.h * scaleY);
        ctx.strokeRect(z.x * scaleX, z.y * scaleY, z.w * scaleX, z.h * scaleY);
      }
      ctx.restore();
    }

    tex.needsUpdate = true;
  }

  private getCachedImage(file: string): HTMLImageElement | null {
    if (this.imageCache.has(file)) return this.imageCache.get(file)!;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = `/uploads/${file}`;
    img.onload = () => {
      this.imageCache.set(file, img);
      this.redrawTextures();
    };
    return null;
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
    ctx.beginPath();
    piece.contour.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1.2 / scale;
    ctx.stroke();
    tex.needsUpdate = true;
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
    const oldW = this.renderer.domElement.width;
    const oldH = this.renderer.domElement.height;
    const oldAspect = this.camera.aspect;
    this.renderer.setSize(resolution, resolution, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    const dataUrl = this.renderer.domElement.toDataURL('image/png', 1.0);
    this.renderer.setSize(oldW, oldH, false);
    this.camera.aspect = oldAspect;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
    return dataUrl;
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