import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { GlbBinding, Layer, MeshRole, Product, Project } from '../../shared/types';
import { aspectMismatch, glbMeshKeys, mapUv, resolveBinding } from '../../shared/glbBinding';
import { drawLayerMm, onImageLoaded, textFontEpoch } from './api';
import { TextileMap } from './textileMap';
import { forMesh } from '../../shared/textile';
import { ViewIndicator } from './viewIndicator';
import { isPrintPlaced } from '../../shared/prints';
import { getSafePreview } from './printSafeZonePreview';
import { DEFAULT_SAFE_MARGIN_MM, validSafeMargin } from '../../shared/printSafeZoneSettings';
import { isApparel, productMode } from '../../shared/productMode';
import { StudioLighting } from './studioLighting';
import { installClothFacingNormals } from './clothFacingNormals';
import { EffectMaps, EffectMaterial, EffectPainter, effectRecipeForLayer, hasPrintEffect, type EffectCatalog } from './screenEffectPreview';
import './screenEffectPreview.css';
import { PreviewFlashlight } from './previewFlashlight';
import { ReflectiveBloom } from './reflectiveBloom';
import { makePuffGeometry, PUFF_EXTRA_TRIANGLES, type PuffHeight } from './puffGeometry';
import { screenInkColors, type ScreenLayerPalette } from '../../shared/screenColorEffects';
import type { ScreenInk } from '../../shared/screenAnalysis';
import type { ScreenHighlightTarget } from './screenPrintingClient';

interface PrintZone {
  key: string;
  pieceId: string;
  meshes: THREE.Mesh[];
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  mat: THREE.MeshPhysicalMaterial;
  /** Облегчённая текстура на время перетаскивания: в 10–20 раз меньше данных на кадр. */
  lowCanvas: HTMLCanvasElement;
  lowTex: THREE.CanvasTexture;
  fullSig?: string;
  lowSig?: string;
  fullMaterialSig?:string;
  lowMaterialSig?:string;
  effectFailed?:boolean;
  effectMaterial?: EffectMaterial;
  fullEffects?: EffectMaps;
  lowEffects?: EffectMaps;
  puffMeshes?: Map<THREE.Mesh,THREE.BufferGeometry>;
  puffField?: PuffHeight;
  puffBudget?:number;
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

type SurfaceStyle=Pick<THREE.MeshPhysicalMaterial,'roughness'|'metalness'|'specularIntensity'|'sheen'|'sheenColor'|'sheenRoughness'|'side'|'clearcoat'|'clearcoatRoughness'>;
const MAX_TEX = 1536;
const TARGET_SIZE = 70;

export class Preview3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 2000);
  private controls: OrbitControls;
  private lighting:StudioLighting;
  private environmentTarget:THREE.WebGLRenderTarget;
  private viewIndicator?: ViewIndicator;
  private group = new THREE.Group();
  private printZones: PrintZone[] = [];
  private garmentModel: THREE.Group | null = null;
  private color = '#ffffff';
  private layers: Layer[] = [];
  private effectCatalog:EffectCatalog=[];
  private effectLegacy:Pick<Project,'technique'|'screenPrinting'>={technique:''};
  private effectKey='';
  private screenPalettes=new Map<string,{layerIndex:number;inks:ScreenInk[];sourceKey?:string}>();
  private paletteKey='';
  private colorHighlights:ScreenHighlightTarget[]=[];
  private effectDarkPreview=false;
  private flashlight:PreviewFlashlight;
  private reflectiveBloom?:ReflectiveBloom;
  private bloomAvailable=true;
  private bloomRendering=false;
  private bloomShaderFailed=false;
  private effectShadersAvailable=true;
  private effectShaderFailed=false;
  private clothFacingAvailable=true;
  private clothFacingFailed=false;
  private readonly clothFacingRestorers=new Map<THREE.MeshPhysicalMaterial,()=>void>();
  private disposed=false;
  private readonly darkPreviewBackground=new THREE.Color(0x090d18);
  private effectPainter=new EffectPainter();
  private effectFullLimit=768;
  private effectLowLimit=256;
  private puffTriangleBudget=PUFF_EXTRA_TRIANGLES;
  private safeMarginMm = 0;
  private raf = 0;
  private dirty = true;
  private ro: ResizeObserver;
  private offImage: () => void;
  private glbUrl: string | null = null;
  private product: Product | null = null;
  private errorEl: HTMLDivElement;
  private effectWarning:HTMLDivElement;
  private fabricMats: THREE.MeshPhysicalMaterial[] = [];
  private genericSurfaces=new Map<string,{mat:THREE.MeshPhysicalMaterial;original:SurfaceStyle;cloth:boolean}>();
  private readonly originalMaterials = new Map<THREE.Mesh, THREE.Mesh['material']>();
  private highlight?: THREE.MeshStandardMaterial;
  private loadVersion = 0;
  private unitMeshes = new Map<string, THREE.Mesh[]>();
  private calibration = false;
  private interacting = false;
  private imageEpoch = 0;
  private garmentMats: THREE.MeshPhysicalMaterial[] = [];
  private textileMaps=new Map<string,TextileMap>();
  private bindingsKey = '';
  /** Вызывается после загрузки модели: список мешей и выбранные роли. */
  onModelLoaded: (r: ModelReport) => void = () => {};
  onEffectPreviewUnavailable:()=>void=()=>{};
  get effectsPreviewAvailable(){return this.effectShadersAvailable;}

  constructor(private container: HTMLElement, showViewIndicator = false) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{
      const log=[gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment)].filter(Boolean).join('\n');
      if(this.bloomRendering){
        this.bloomShaderFailed=true;console.warn('Оптический ореол светоотражения недоступен на этом устройстве; сохраняем основное нанесение.',log);
      }else if(gl.getShaderSource(fragment)?.includes('cmlEffectActive')){
        this.effectShaderFailed=true;
        console.warn('Спецэффекты 3D недоступны на этом устройстве; сохраняем обычный вид.',log);
      }else if(gl.getShaderSource(fragment)?.includes('cmlClothFacingNormal')){
        this.clothFacingFailed=true;
        console.warn('Коррекция нормалей 3D недоступна на этом устройстве; сохраняем исходное освещение.',log);
      }else console.error('Ошибка шейдера 3D',log);
    };
    this.renderer.setClearColor(0x000000, 0); // фон даёт страница, снимки рисуются на светлой подложке
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Тени отключены: самозатенение многослойной модели из CLO давало полосы, а проход теней удваивал стоимость кадра.
    this.renderer.shadowMap.enabled = false;
    // Сохраняем детали тёмной ткани, оставляя запас по яркости для белой.
    this.renderer.toneMapping = THREE.LinearToneMapping;
    this.renderer.toneMappingExposure = 0.73;
    container.append(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.errorEl = document.createElement('div');
    this.errorEl.className = 'preview-error';
    this.errorEl.hidden = true;
    container.append(this.errorEl);
    this.effectWarning=document.createElement('div');this.effectWarning.className='preview-effects-status';this.effectWarning.hidden=true;
    this.effectWarning.setAttribute('role','status');this.effectWarning.textContent='Спецэффекты 3D недоступны на этом устройстве. На заказ и расчёт это не влияет.';
    container.append(this.effectWarning);

    // Окружение «студия» строится в браузере: без загрузки HDR из сети, работает офлайн.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room=new RoomEnvironment();
    try {
      this.environmentTarget=pmrem.fromScene(room,0.04);
      this.scene.environment=this.environmentTarget.texture;
    }finally {
      room.dispose();
      pmrem.dispose();
    }
    this.scene.environmentIntensity = 0.25;

    this.lighting=new StudioLighting(this.scene);

    this.scene.add(this.group);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 50;
    this.controls.maxDistance = 600;
    this.flashlight=new PreviewFlashlight(this.scene,container,this.renderer.domElement,this.controls,()=>{this.dirty=true;});
    if (showViewIndicator) this.viewIndicator = new ViewIndicator(container);
    this.controls.addEventListener('change', () => {
      this.dirty = true;
      this.viewIndicator?.update(this.controls.getAzimuthalAngle());
    });
    this.controls.addEventListener('start', () => this.viewIndicator?.start());
    this.controls.addEventListener('end', () => this.viewIndicator?.end());

    // Исправлено: стрелочная функция сохраняет контекст this
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.offImage = onImageLoaded(() => {
      this.imageEpoch++;
      this.redrawTextures();
    });
    this.resize();


    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) {
        this.dirty = false;
        this.renderFrame();
      }
    };
    loop();
  }

  /** Settings are visual only: neither textures nor model geometry are regenerated. */
  setLighting(raw:unknown) {
    this.renderer.toneMappingExposure=this.lighting.configure(raw);
    this.dirty=true;
  }

  /** A preview-only dark studio illustrates luminescence. Snapshots always use the
   * configured regular lighting, and the lighting settings themselves stay untouched. */
  setEffectDarkPreview(dark:boolean){
    dark=dark&&this.effectShadersAvailable;
    if(dark){this.flashlight.setActive(false);this.releaseReflectiveBloom();if(this.effectShadersAvailable&&!this.bloomAvailable)this.effectWarning.hidden=true;}
    if(this.effectDarkPreview===dark)return;
    this.effectDarkPreview=dark;this.dirty=true;
  }
  /** Interactive torch is a separate, unsaved demonstration mode. */
  setEffectFlashlightPreview(active:boolean){
    active=active&&this.effectShadersAvailable;
    if(active)this.effectDarkPreview=false;
    this.flashlight.setActive(active);if(!active){this.releaseReflectiveBloom();if(this.effectShadersAvailable&&!this.bloomAvailable)this.effectWarning.hidden=true;}this.dirty=true;
  }
  private renderFrame(dark=this.effectDarkPreview,flash=this.flashlight.active) {
    this.flushTextureUpdates();
    flash=flash&&this.flashlight.active&&this.effectShadersAvailable;
    dark=dark||flash;
    this.lighting.syncCamera(this.camera);
    this.flashlight.sync(this.camera,this.controls.target,flash);
    for(const zone of this.printZones)zone.effectMaterial?.setDark(dark,flash?this.flashlight.gain:1);
    if(!dark){this.renderScene();return;}
    const lamps=[this.lighting.key,this.lighting.fill,this.lighting.rim,this.lighting.oppositeKey,this.lighting.oppositeFill,this.lighting.oppositeRim,this.lighting.hemisphere];
    const intensities=lamps.map(l=>l.intensity),environment=this.scene.environmentIntensity,background=this.scene.background;
    let failed=false;
    try{
      lamps.forEach(l=>{l.intensity*=.045;});this.scene.environmentIntensity*=.05;
      this.scene.background=flash?null:this.darkPreviewBackground;
      failed=this.renderScene(flash,true);
    }finally{
      lamps.forEach((l,i)=>{l.intensity=intensities[i];});this.scene.environmentIntensity=environment;this.scene.background=background;
    }
    if(failed)this.renderScene();
  }

  /** Shader compilation failure is recoverable: the cloth and source artwork must
   * stay visible. A driver that rejects the custom shader falls back for this
   * viewer session (not the saved design or calculated effects). */
  private releaseReflectiveBloom(){this.reflectiveBloom?.dispose();this.reflectiveBloom=undefined;}
  private renderScene(flash=false,dark=false){
    // Either optional shader can fail independently. Repaint with the failing
    // hook removed, without losing original color maps or geometry.
    let effectsFailed=false;
    for(let attempt=0;;attempt++){
      try{this.renderer.render(this.scene,this.camera);}
      catch(error){if(!this.effectShaderFailed&&!this.clothFacingFailed)throw error;}
      if(!this.effectShaderFailed&&!this.clothFacingFailed)break;
      if(attempt>=2)throw new Error('Не удалось восстановить исходный 3D-материал.');
      if(this.effectShaderFailed){
        this.effectShaderFailed=false;this.effectShadersAvailable=false;this.effectDarkPreview=false;this.flashlight.setActive(false);
        effectsFailed=true;
      }
      this.releaseReflectiveBloom();
      // EffectMaterial captured the base compile hook: dispose it before
      // restoring the cloth hook, and recreate it only if effects remain supported.
      for(const zone of this.printZones){this.releaseZoneEffects(zone,true);zone.fullSig=zone.lowSig=undefined;}
      if(this.clothFacingFailed){
        this.clothFacingFailed=false;this.clothFacingAvailable=false;
        for(const restore of this.clothFacingRestorers.values())restore();
        this.clothFacingRestorers.clear();
      }
      this.updateTextures();
      if(effectsFailed)this.onEffectPreviewUnavailable();
      else for(const zone of this.printZones)zone.effectMaterial?.setDark(dark,flash?this.flashlight.gain:1);
    }
    if(effectsFailed)return true;
    if(flash&&this.garmentModel&&this.bloomAvailable){
      const sources=new Map<THREE.Material,EffectMaterial>();
      for(const zone of this.printZones)if(zone.effectMaterial?.reflectiveBloomSource)sources.set(zone.mat,zone.effectMaterial);
      if(sources.size){
        this.bloomRendering=true;this.bloomShaderFailed=false;
        try{
          this.reflectiveBloom??=new ReflectiveBloom();
          this.reflectiveBloom.render(this.renderer,this.scene,this.camera,this.garmentModel,sources);
        }catch(error){this.bloomShaderFailed=true;console.warn('Не удалось показать оптический ореол светоотражения.',error);}
        finally{this.bloomRendering=false;}
        if(this.bloomShaderFailed){
          this.bloomAvailable=false;this.releaseReflectiveBloom();
          this.effectWarning.hidden=false;this.effectWarning.textContent='Оптический ореол 3D недоступен на этом устройстве; светоотражение сохранено.';
          // Repaint the valid ordinary flashlight frame; no material or model
          // change from a failed, optional optical post-process.
          this.renderer.render(this.scene,this.camera);
        }
      }else this.releaseReflectiveBloom();
    }
    return false;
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

  /** Выбор в админке. Поворот и жесты масштабирования не меняют деталь. */
  enableMeshSelection(select: (key:string)=>void) {
    const canvas = this.renderer.domElement;
    let start: PointerEvent | undefined;
    canvas.addEventListener('pointerdown', e=>{
      start = e.isPrimary && e.button===0 ? e : undefined;
    });
    canvas.addEventListener('pointermove', e=>{
      if (start && Math.hypot(e.clientX-start.clientX,e.clientY-start.clientY)>5) start=undefined;
    });
    canvas.addEventListener('pointercancel', ()=>{ start=undefined; });
    canvas.addEventListener('pointerup', e=>{
      if (!start || e.pointerId!==start.pointerId) return;
      start=undefined;
      const rect=canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(
        2*(e.clientX-rect.left)/rect.width-1, 1-2*(e.clientY-rect.top)/rect.height
      ), this.camera);
      const meshes=[...this.unitMeshes.values()].flat().filter(m=>m.visible);
      const hit=ray.intersectObjects(meshes,false)[0];
      if (!hit) return;
      for (const [key, parts] of this.unitMeshes) {
        if (parts.some(m=>m===hit.object)) return select(key);
      }
    });
  }

  async loadGarmentModel(glbUrl: string, keepCamera = false) {
    if (this.glbUrl === glbUrl && this.garmentModel) return;
    this.clearGarmentModel();
    const version = this.loadVersion;
    this.glbUrl = glbUrl;
    let model: THREE.Group | null = null;
    try {
      const gltf = await new GLTFLoader().loadAsync(glbUrl);
      model = gltf.scene as THREE.Group;
      // Медленная загрузка прежнего изделия не должна затереть выбранное теперь.
      if (version !== this.loadVersion || this.glbUrl !== glbUrl || this.product?.glbUrl !== glbUrl) {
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
        const binding = isApparel(product) ? resolveBinding(product.glbBindings, key, unit.name, matName, product.pieces, taken) :
          (product.glbBindings?.find(b=>b.mesh===key) ?? {mesh:key,role:'static'} as GlbBinding);
        const info: MeshInfo = { key, name: unit.name, materialName: matName, hasUv, uvW: hasUv ? maxU - minU : 0, uvH: hasUv ? maxV - minV : 0, triangles, binding, thumb: hasUv ? uvThumb(unit.meshes, { minU, maxU, minV, maxV }) : '' };
        const piece = binding.role === 'print' ? product.pieces.find((p) => p.id === binding.pieceId) : undefined;
        if (isApparel(product) && piece && hasUv) {
          const mism = aspectMismatch(info.uvW, info.uvH, piece, binding.rotate);
          if (mism > 0.08) info.warning = `Пропорции развёртки отличаются от выкройки «${piece.name}» на ${Math.round(mism * 100)}%. Возможно, нужен поворот на 90° или привязана не та деталь.`;
        }
        infos.push(info);
        this.unitMeshes.set(key, unit.meshes);
        this.applyRole(key, unit.meshes, info, piece, { minU, maxU, minV, maxV });
      }

      const bound = new Set(infos.filter((i) => i.binding.role === 'print' && this.printZones.some((z) => z.key === i.key)).map((i) => i.binding.pieceId));
      const missingPieces = product.pieces.filter((p) => p.printable !== false && !bound.has(p.id)).map((p) => p.name);
      model.rotation.y = THREE.MathUtils.degToRad(product.glbRotateY ?? 0);
      this.normalizeModel(model, [...this.unitMeshes.values()].flat());
      this.garmentModel = model;
      this.updateTextile();
      this.group.add(model);
      this.bindingsKey = JSON.stringify([product.glbBindings ?? [], product.glbRotateY ?? 0,productMode(product)]);
      if (missingPieces.length) {
        this.errorEl.textContent = `К деталям не привязаны меши модели: ${missingPieces.join(', ')}.`;
        this.errorEl.hidden = false;
      } else this.errorEl.hidden = true;
      this.redrawTextures();
      if (!keepCamera) this.frame();
      this.onModelLoaded({ meshes: infos, missingPieces });
    } catch (err) {
      console.error('Не удалось загрузить GLB:', err);
      if (version === this.loadVersion && this.product?.glbUrl === glbUrl && this.glbUrl === glbUrl) {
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

      return;
    }
    const first = meshes[0];
    const old = Array.isArray(first.material) ? first.material[0] : first.material;
    const oldStd = old as THREE.MeshStandardMaterial;
    const generic=!!this.product&&!isApparel(this.product);
    const cloth=!generic || !!forMesh(this.product!,key);
    // Сохраняем исходные параметры glTF, чтобы отключение текстуры в админке
    // мгновенно возвращало характер керамики/пластика и не требовало загрузки модели.
    const oldPhysical=old as THREE.MeshPhysicalMaterial;
    const original:SurfaceStyle={
      roughness:oldStd?.roughness ?? 0.5,
      metalness:oldStd?.metalness ?? 0,
      specularIntensity:oldPhysical?.specularIntensity ?? 1,
      sheen:oldPhysical?.sheen ?? 0,
      sheenColor:oldPhysical?.sheenColor?.clone() ?? new THREE.Color(0),
      sheenRoughness:oldPhysical?.sheenRoughness ?? 1,
      side:old?.side ?? THREE.DoubleSide,
      clearcoat:oldPhysical?.clearcoat ?? 0,
      clearcoatRoughness:oldPhysical?.clearcoatRoughness ?? 0,
    };
    const common = cloth ? this.clothStyle() : original;
    const remember=(mat:THREE.MeshPhysicalMaterial)=>{
      if(generic) this.genericSurfaces.set(key,{mat,original,cloth});
      else if(this.clothFacingAvailable)this.clothFacingRestorers.set(mat,installClothFacingNormals(mat));
    };
    if (role === 'fabric') {
      // Деталь без печати (кант) остаётся в исходных UV: нормали ткани из CLO здесь корректны.
      const mat = new THREE.MeshPhysicalMaterial({ ...common, name: old?.name, color: new THREE.Color(this.color), normalMap: oldStd?.normalMap ?? null });
      remember(mat);
      this.fabricMats.push(mat);
      if (info.hasUv) this.textileMaps.set(key,new TextileMap(mat));
      this.garmentMats.push(mat);
      for (const m of meshes) m.material = mat;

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
    // Нормали и цветовой атлас CLO содержат контуры всех деталей в исходных UV; на растянутой развёртке они
    // давали «выдавленные лекала», поэтому для печатных деталей не используются.
    const k = Math.min(1, MAX_TEX / Math.max(piece!.width, piece!.height));
    const make = (scale: number, mip: boolean) => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(32, Math.round(piece!.width * k * scale));
      canvas.height = Math.max(32, Math.round(piece!.height * k * scale));
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false; // v = 0 — верх детали, как в glTF
      tex.anisotropy = mip ? this.renderer.capabilities.getMaxAnisotropy() : 1;
      if (!mip) {
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
      }
      return { canvas, tex };
    };
    const full = make(1.5, true);
    const low = make(0.5, false);
    const mat = new THREE.MeshPhysicalMaterial({ ...common, name: old?.name, map: full.tex });
    remember(mat);
    this.textileMaps.set(key,new TextileMap(mat,piece!.id));
    this.garmentMats.push(mat);
    for (const m of meshes) m.material = mat;

    this.printZones.push({ key, pieceId: piece!.id, meshes, canvas: full.canvas, tex: full.tex, mat, lowCanvas: low.canvas, lowTex: low.tex });
  }

  /** Цвет блеска ткани: тёмная ткань не должна «седеть» от белого глянца. */
  private clothStyle():SurfaceStyle {
    return {roughness:0.98,metalness:0,specularIntensity:.14,sheen:.025,
      sheenColor:this.sheenFor(this.color),sheenRoughness:1,side:THREE.DoubleSide,
      clearcoat:0,clearcoatRoughness:0};
  }

  private sheenFor(hex: string): THREE.Color {
    return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), 0.06);
  }

  /** Временная подсветка в редакторе, в том числе для мешей с общим материалом. */
  highlightMeshes(keys: string[]) {
    for (const [mesh, material] of this.originalMaterials) mesh.material = material;
    this.originalMaterials.clear();
    for (const key of keys) {
      for (const mesh of this.unitMeshes.get(key) ?? []) {
        this.originalMaterials.set(mesh, mesh.material);
        mesh.material = this.highlight ??= new THREE.MeshStandardMaterial({
          color: 0xff790e, emissive: 0xff5400, emissiveIntensity: 0.32,
          roughness: 1, side: THREE.DoubleSide,
        });
      }
    }
    this.dirty = true;
  }

  clearGarmentModel() {
    this.releaseReflectiveBloom();
    for (const map of this.textileMaps.values()) map.dispose();
    this.textileMaps.clear();
    this.loadVersion++;
    this.highlightMeshes([]);
    this.highlight?.dispose();
    this.highlight = undefined;
    if(this.textureRaf){cancelAnimationFrame(this.textureRaf);this.textureRaf=0;}
    for (const zone of this.printZones) this.releaseZoneEffects(zone,true);
    this.clothFacingRestorers.clear();
    if (this.garmentModel) {
      this.group.remove(this.garmentModel);
      disposeModel(this.garmentModel);
      this.garmentModel = null;
    }
    for (const zone of this.printZones) {
      zone.tex.dispose();
      zone.lowTex.dispose();
    }
    this.printZones = [];
    this.effectWarning.hidden=true;
    this.effectPainter.clear();
    this.fabricMats = [];
    this.garmentMats = [];
    this.genericSurfaces.clear();

    this.unitMeshes.clear();
    this.glbUrl = null;
  }

  setProduct(product: Product, keepCamera = false) {
    if(this.product?.id!==product.id){this.screenPalettes.clear();this.paletteKey='';this.colorHighlights=[];}
    const key = JSON.stringify([product.glbBindings ?? [], product.glbRotateY ?? 0,productMode(product)]);
    this.viewIndicator?.setGeneric(!isApparel(product));
    // Та же модель и те же привязки (правили только зоны): не перезагружаем GLB, только перерисовываем.
    if (this.garmentModel && product.glbUrl && this.glbUrl === product.glbUrl && this.bindingsKey === key) {
      this.product = product;
      this.updateTextile();
      this.redrawTextures();
      return;
    }
    const sameModel = !!this.garmentModel && this.glbUrl === product.glbUrl;
    this.product = product;
    this.clearGarmentModel();
    this.errorEl.hidden = false;
    if (!product.glbUrl) {
      this.errorEl.textContent = 'Для изделия не загружена GLB-модель.';
    } else {
      this.errorEl.textContent = 'Загрузка 3D-модели…';
      this.loadGarmentModel(product.glbUrl, keepCamera && sameModel);
    }
    if (!keepCamera) this.frame();
  }

  updateTextile() {
    if (!this.product || !this.garmentModel) return;
    for(const [key,surface] of this.genericSurfaces) {
      const cloth=!!forMesh(this.product,key);
      if(cloth===surface.cloth) continue;
      surface.cloth=cloth;
      Object.assign(surface.mat,cloth?this.clothStyle():{...surface.original,sheenColor:surface.original.sheenColor.clone()});
      surface.mat.needsUpdate=true;
      this.dirty=true;
    }
    for(const [key,map] of this.textileMaps)
      map.update(forMesh(this.product,key),this.product.pieces,()=>this.redrawTextures(),()=>{
        this.imageEpoch++;
        this.updateTextile();
      });
  }

  setColor(hex: string) {
    this.color = hex;
    this.flashlight.setFabricColor(hex);
    for (const m of this.fabricMats) m.color = new THREE.Color(hex);
    if(!this.product || isApparel(this.product)) {
      for (const m of this.garmentMats) m.sheenColor = this.sheenFor(hex);
    } else for(const s of this.genericSurfaces.values()) {
      if(s.cloth) s.mat.sheenColor = this.sheenFor(hex);
    }
    this.redrawTextures();
    this.dirty = true;
  }

  /** Калибровочная сетка вместо макета: помогает подобрать отражение/поворот развёртки. */
  setCalibration(v: boolean) {
    this.calibration = v;
    this.redrawTextures();
  }


  // Без подсветки: только та же маска нанесения, что и на лекале.
  setSafeMargin(value:unknown) {
    const margin=validSafeMargin(value)?value:DEFAULT_SAFE_MARGIN_MM;
    if (this.safeMarginMm===margin) return;
    this.safeMarginMm=margin;
    this.redrawTextures();
  }

  /** Visual settings only. Historical projects keep per-piece effect choices. */
  setPrintEffects(effects:EffectCatalog,legacy:Pick<Project,'technique'|'screenPrinting'>={technique:''}) {
    const key=JSON.stringify([effects.map(e=>[e.id,e.visual,e.enabled]),legacy.technique,legacy.screenPrinting]);
    if(this.effectKey===key)return;
    this.effectKey=key;
    this.effectCatalog=effects;
    this.effectLegacy=legacy;
    this.redrawTextures();
  }

  /** Server source-color palette, not displayed Pantone colors. No client
   * analysis/texture work on ordinary price updates with the same palette. */
  private sourceKey(layer:Layer){return JSON.stringify([layer.type,layer.file,layer.text,layer.color,layer.typography]);}
  setScreenPalettes(palettes:readonly ScreenLayerPalette[],sourceLayers:readonly Layer[]=this.layers) {
    // The caller can supply the next immutable layout before setLayers(), so
    // a new upload with identical ink anchors does not keep a stale binding.
    const next=palettes.map(p=>({layerId:p.layerId,layerIndex:p.layerIndex,inks:screenInkColors(p.analysis),
      sourceKey:sourceLayers[p.layerIndex]?.id===p.layerId?this.sourceKey(sourceLayers[p.layerIndex]):undefined}));
    const key=JSON.stringify(next.map(p=>[p.layerId,p.layerIndex,p.sourceKey,p.inks.map(ink=>[ink.sourceHex,ink.role,ink.tonalRole])]));
    if(this.paletteKey===key)return;
    this.paletteKey=key;
    this.screenPalettes=new Map(next.map(p=>[p.layerId,{layerIndex:p.layerIndex,inks:p.inks,sourceKey:p.sourceKey}]));
    this.redrawTextures();
  }
  setScreenColorHighlight(layerId:string|null,sourceHex?:string){
    const layerIndex=layerId===null?-1:this.layers.findIndex(l=>l.id===layerId&&l.visible);
    const layer=this.layers[layerIndex],inks=layer?this.layerInks(layer):[];
    this.setScreenColorHighlights(layerId&&sourceHex&&inks.length?[{layerId,layerIndex,color:sourceHex.toLowerCase(),inks}]:[]);
  }
  setScreenColorHighlights(targets:readonly ScreenHighlightTarget[]){
    const next=targets.filter(t=>this.layers[t.layerIndex]?.id===t.layerId&&this.layers[t.layerIndex].visible&&t.inks.length);
    if(JSON.stringify(next)===JSON.stringify(this.colorHighlights))return;
    this.colorHighlights=next;this.redrawTextures();
  }
  private layerInks(layer:Layer):readonly ScreenInk[] {
    const palette=this.screenPalettes.get(layer.id);
    if(!palette||this.layers[palette.layerIndex]!==layer)return [];
    const source=this.sourceKey(layer);
    if(palette.sourceKey===undefined)palette.sourceKey=source;
    return palette.sourceKey===source?palette.inks:[];
  }
  private recipeForLayer(layer:Layer){
    return effectRecipeForLayer(layer,this.effectLegacy,this.effectCatalog,this.layerInks(layer));
  }
  private highlightForLayer(layer:Layer){
    const index=this.layers.indexOf(layer),target=this.colorHighlights.find(t=>t.layerIndex===index&&t.layerId===layer.id);
    return target?{color:target.color,inks:target.inks}:undefined;
  }
  private releaseZoneEffects(zone:PrintZone,destroyController=false) {
    // Keep shader uniforms/controller alive while Three caches this material's
    // program variants. Only the model teardown destroys the shader hook.
    if(destroyController){zone.effectMaterial?.dispose();zone.effectMaterial=undefined;}
    else zone.effectMaterial?.deactivate();
    this.releasePuffGeometry(zone);
    zone.fullEffects?.dispose();zone.fullEffects=undefined;
    zone.lowEffects?.dispose();zone.lowEffects=undefined;
    zone.fullMaterialSig=zone.lowMaterialSig=undefined;
  }

  setLayers(layers: Layer[]) {
    this.layers = layers;
    if(this.colorHighlights.some(h=>layers[h.layerIndex]?.id!==h.layerId||!layers[h.layerIndex].visible))this.colorHighlights=[];
    this.redrawTextures();
  }

  /** Режим перетаскивания: пока тянут принт, текстуры рисуются в низком разрешении, по отпусканию — в полном. */
  setInteracting(v: boolean) {
    if (this.interacting === v) return;
    this.interacting = v;
    if (!v) this.redrawTextures();
  }

  private textureRaf=0;
  redrawTextures() {
    if(this.disposed||this.textureRaf)return;
    this.textureRaf=requestAnimationFrame(()=>{this.textureRaf=0;this.updateTextures();});
  }
  private flushTextureUpdates(){
    if(!this.textureRaf)return;
    cancelAnimationFrame(this.textureRaf);this.textureRaf=0;this.updateTextures();
  }
  private updateTextures(){
    if(this.disposed)return;
    if(this.garmentModel){
      // Bound total texture memory even if imported models use hundreds of print surfaces.
      const pieces=new Set(this.layers.filter(l=>l.visible&&hasPrintEffect(this.recipeForLayer(l))).map(l=>l.pieceId));
      const activeZones=this.printZones.filter(z=>pieces.has(z.pieceId)).length;
      const active=Math.max(1,activeZones);
      this.effectFullLimit=Math.max(32,Math.min(768,Math.floor(Math.sqrt(2_000_000/active))));
      this.effectLowLimit=Math.max(32,Math.min(256,Math.floor(Math.sqrt(320_000/active))));
      const puffPieces=new Set(this.layers.filter(l=>l.visible&&this.recipeForLayer(l).surface[3]>0).map(l=>l.pieceId));
      const puffMeshes=this.printZones.filter(z=>puffPieces.has(z.pieceId)).reduce((n,z)=>n+z.meshes.length,0);
      this.puffTriangleBudget=Math.floor(PUFF_EXTRA_TRIANGLES/Math.max(1,puffMeshes));
      for(const zone of this.printZones)this.updateZone(zone);
      const hasRasterFailure=this.printZones.some(z=>z.effectFailed);
      const bloomWarning=this.flashlight.active&&this.effectShadersAvailable&&!this.bloomAvailable&&this.printZones.some(z=>z.effectMaterial?.reflectiveBloomSource);
      this.effectWarning.hidden=(!activeZones||this.effectShadersAvailable)&&!hasRasterFailure&&!bloomWarning;
      this.effectWarning.textContent=bloomWarning?'Оптический ореол 3D недоступен на этом устройстве; светоотражение сохранено.':hasRasterFailure&&this.effectShadersAvailable?'Часть спецэффектов не показана в 3D. На заказ и расчёт это не влияет.':'Спецэффекты 3D недоступны на этом устройстве. На заказ и расчёт это не влияет.';
      if(!activeZones||!this.effectShadersAvailable)this.effectPainter.clear();
    }
    this.dirty=true;
  }

  /** Подпись содержимого детали: перерисовываем только те детали, где что-то изменилось. */
  private zoneSignature(zone: PrintZone): string {
    const piece = this.product?.pieces.find((p) => p.id === zone.pieceId);
    const layers = this.layers.filter((l) => l.pieceId === zone.pieceId && l.visible);
    const recipes=layers.map(l=>this.recipeForLayer(l));
    const ls = layers.map((l,i) => [l.id, l.cx, l.cy, l.width, l.height, l.rotation, l.type, l.file, l.text, l.color, l.typography, recipes[i]]);
    const effectLimits=recipes.some(hasPrintEffect)?[this.effectFullLimit,this.effectLowLimit]:undefined;
    const mask=piece && layers.length && !this.calibration ? getSafePreview(piece,this.safeMarginMm,!!this.product&&!isApparel(this.product)) : undefined;
    return JSON.stringify([this.color, this.calibration, piece?.width, piece?.height, mask?.id, ls, effectLimits, recipes.some(r=>r.surface[3]>0)?this.puffTriangleBudget:undefined, this.imageEpoch, layers.some(l=>l.typography) ? textFontEpoch() : 0, this.product&&forMesh(this.product,zone.key)]);
  }

  private updateZone(zone: PrintZone) {
    const materialSig = this.zoneSignature(zone);
    // Hover/focus highlight affects only the baked color texture, never the
    // two packed data maps or raised puff geometry. Keep their signatures
    // separate so sweeping over swatches is responsive and allocation-free.
    const highlight=this.layers.filter(l=>l.pieceId===zone.pieceId&&l.visible).map(l=>this.highlightForLayer(l));
    const sig=JSON.stringify([materialSig,highlight]);
    if (this.interacting) {
      if (zone.lowSig !== sig||zone.lowMaterialSig!==materialSig) {
        this.drawPrintZone(zone, zone.lowCanvas, zone.lowTex,zone.lowMaterialSig!==materialSig);
        zone.lowSig = sig;
        zone.lowMaterialSig=zone.effectFailed?undefined:materialSig;
      }
      zone.mat.map = zone.lowTex;
      this.applyZoneEffects(zone,zone.lowEffects);
    } else {
      if (zone.fullSig !== sig||zone.fullMaterialSig!==materialSig) {
        this.drawPrintZone(zone, zone.canvas, zone.tex,zone.fullMaterialSig!==materialSig);
        zone.fullSig = sig;
        zone.fullMaterialSig=zone.effectFailed?undefined:materialSig;
      }
      zone.mat.map = zone.tex;
      this.applyZoneEffects(zone,zone.fullEffects);
    }
  }

  private applyZoneEffects(zone:PrintZone,maps:EffectMaps|undefined) {
    const piece=this.product?.pieces.find(p=>p.id===zone.pieceId);
    if(maps&&piece){
      zone.effectMaterial??=new EffectMaterial(zone.mat);
      zone.effectMaterial.apply(maps,piece);
      // During print dragging the existing small optical map provides instant
      // feedback. Build the actual raised surface once on release; camera
      // rotations reuse the geometry, not a per-frame CPU operation.
      if(!this.interacting&&maps.puffHeight)this.applyPuffGeometry(zone,maps.puffHeight,piece);
      else this.releasePuffGeometry(zone);
    }else{zone.effectMaterial?.deactivate();this.releasePuffGeometry(zone);}
  }

  private releasePuffGeometry(zone:PrintZone){
    if(zone.puffMeshes)for(const [mesh,source] of zone.puffMeshes){
      const raised=mesh.geometry;mesh.geometry=source;raised.dispose();
    }
    zone.puffMeshes=undefined;zone.puffField=undefined;zone.puffBudget=undefined;
  }

  private applyPuffGeometry(zone:PrintZone,field:PuffHeight,piece:{width:number;height:number}){
    if(zone.puffField===field&&zone.puffBudget===this.puffTriangleBudget)return;
    this.releasePuffGeometry(zone);
    zone.puffField=field;zone.puffBudget=this.puffTriangleBudget;
    zone.puffMeshes=new Map();
    try{
      for(const mesh of zone.meshes){
        if(!mesh.visible||(mesh as THREE.SkinnedMesh).isSkinnedMesh)continue;
        const source=mesh.geometry;
        const raised=makePuffGeometry(source,field,piece,this.puffTriangleBudget);
        if(raised){zone.puffMeshes.set(mesh,source);mesh.geometry=raised;}
      }
    }catch(error){
      this.releasePuffGeometry(zone);zone.puffField=field;zone.puffBudget=this.puffTriangleBudget;
      console.warn('Не удалось построить объём паффа; сохранён оптический рельеф.',error);
    }
  }

  private drawPrintZone(zone:PrintZone,canvas:HTMLCanvasElement,tex:THREE.CanvasTexture,materialDirty=true){
    zone.effectFailed=false;
    try{this.paintPrintZone(zone,canvas,tex,this.effectShadersAvailable,materialDirty);}
    catch(error){
      // One bad/unsupported artwork mask must never abort the redraw of other
      // zones or erase the garment. Keep the original application artwork.
      zone.effectFailed=true;this.releaseZoneEffects(zone);console.warn('Не удалось показать спецэффект 3D',error);
      try{this.paintPrintZone(zone,canvas,tex,false);}catch(fallback){
        console.warn('Не удалось показать принт 3D',fallback);
        const ctx=canvas.getContext('2d')!;ctx.setTransform(1,0,0,1,0,0);
        ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle=this.color;ctx.fillRect(0,0,canvas.width,canvas.height);tex.needsUpdate=true;
      }
    }
  }

  private paintPrintZone(zone: PrintZone, canvas: HTMLCanvasElement, tex: THREE.CanvasTexture, effects:boolean,materialDirty=true) {
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = this.color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const piece = this.product?.pieces.find((p) => p.id === zone.pieceId);
    if (!piece) {
      this.releaseZoneEffects(zone);
      tex.needsUpdate = true;
      return;
    }
    // Рисуем в мм выкройки, так же как в 2D-редакторе и в экспорте: текст, повороты и пропорции совпадают.
    const sx = canvas.width / piece.width, sy = canvas.height / piece.height;
    ctx.save();
    try{
      ctx.scale(sx, sy);
      const textile=this.product&&forMesh(this.product,zone.key);
      if (textile && !this.calibration) this.textileMaps.get(zone.key)?.draw(ctx,textile,piece.width,piece.height);
      if (this.calibration) {this.releaseZoneEffects(zone);this.drawCalibration(ctx, piece);}
      else {
        const layers=this.layers.filter(l=>l.pieceId===zone.pieceId && l.visible);
        if (layers.length) {
          const mask=getSafePreview(piece,this.safeMarginMm,!!this.product&&!isApparel(this.product));
          const recipes=layers.filter(l=>!mask||(this.product&&!isApparel(this.product))||isPrintPlaced(piece,l))
            .map(layer=>({layer,recipe:this.recipeForLayer(layer)}));
          ctx.save();
          try{
            if (mask) ctx.clip(mask.inner,'evenodd');
            for (const {layer,recipe} of recipes) {
              const highlight=this.highlightForLayer(layer);
              if(effects&&(highlight||recipe.regions&&(recipe.tint||recipe.fluorescent))){
                // The regional summary may contain a tint from another color;
                // only the source pixel's own resolved recipe mutates preview RGB.
                this.effectPainter.visual(ctx,layer,piece,canvas.width,canvas.height,drawLayerMm,recipe,highlight);
              }
              else if(effects&&!recipe.regions&&recipe.fluorescent)this.effectPainter.fluorescent(ctx,layer,piece,canvas.width,canvas.height,drawLayerMm,recipe.fluorescent,recipe.tint);
              else if(effects&&!recipe.regions&&recipe.tint)this.effectPainter.tint(ctx,layer,piece,canvas.width,canvas.height,drawLayerMm,recipe.tint);
              else drawLayerMm(ctx,layer);
            }
          }finally{ctx.restore();}
          if(!materialDirty&&effects){/* transient color tint only: reuse packed maps and puff geometry */}
          else if(effects&&recipes.some(x=>hasPrintEffect(x.recipe))) {
            // Auxiliary maps are at most 768px; while dragging at most 256px.
            // They follow the same piece mask, UV mapping, layer order, and image readiness.
            const slot=canvas===zone.lowCanvas?'lowEffects':'fullEffects';
            const limit=slot==='lowEffects'?this.effectLowLimit:this.effectFullLimit;
            const k=limit/Math.max(piece.width,piece.height);
            if(zone[slot]&&(zone[slot]!.width!==Math.max(16,Math.round(piece.width*k))||zone[slot]!.height!==Math.max(16,Math.round(piece.height*k)))){zone[slot]!.dispose();zone[slot]=undefined;}
            const maps=zone[slot]??=new EffectMaps(piece,limit,slot==='fullEffects');
            maps.draw(this.effectPainter,piece,recipes,drawLayerMm,mask?.inner);
          }else this.releaseZoneEffects(zone);
        }else this.releaseZoneEffects(zone);
      }
    }finally{ctx.restore();tex.needsUpdate=true;}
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

  face(side: 'front' | 'back' | 'left' | 'right') {
    this.viewIndicator?.pulse();
    const t = this.controls.target;
    const d = this.camera.position.distanceTo(t);
    if(side==='left' || side==='right') this.camera.position.set(t.x+(side==='right'?d:-d),t.y,t.z);
    else this.camera.position.set(t.x, t.y, t.z + (side === 'front' ? d : -d));
    this.controls.update();
    this.dirty = true;
  }

  /** Снимок рисуется на светлой подложке, а не на прозрачном фоне. */
  private withBackdrop<T>(fn: () => T): T {
    this.scene.background = new THREE.Color(0xf3f4f8);
    const highlight=this.colorHighlights;
    if(highlight.length){this.colorHighlights=[];this.redrawTextures();}
    try {
      return fn();
    } finally {
      this.scene.background = null;
      if(highlight.length){this.colorHighlights=highlight;this.redrawTextures();}
    }
  }

  snapshotHD(resolution = 2000): string {
    return this.withBackdrop(() => this.snapshotHDRaw(resolution));
  }

  private snapshotHDRaw(resolution: number): string {
    // WebGLRenderer.setSize принимает CSS-пиксели, а не физический размер canvas.
    const oldSize = this.renderer.getSize(new THREE.Vector2());
    const oldPixelRatio = this.renderer.getPixelRatio();
    const oldAspect = this.camera.aspect;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(resolution, resolution, false);
      this.camera.aspect = 1;
      this.camera.updateProjectionMatrix();
      this.renderFrame(false,false);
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
    try{return this.withBackdrop(() => {
      this.renderFrame(false,false);
      return this.renderer.domElement.toDataURL('image/png');
    });}finally{this.dirty=true;}
  }

  dispose() {
    this.disposed=true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.offImage();
    this.flashlight.dispose();
    this.controls.dispose();
    this.viewIndicator?.dispose();
    this.clearGarmentModel();
    this.scene.environment=null;
    this.environmentTarget.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.errorEl.remove();this.effectWarning.remove();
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
