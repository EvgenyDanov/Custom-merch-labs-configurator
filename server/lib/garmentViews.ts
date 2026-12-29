import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { Box3, Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { glbMeshKeys, mapUv, resolveBinding } from '../../shared/glbBinding';
import type { Product, GlbBinding } from '../../shared/types';
import { isApparel, productMode } from '../../shared/productMode';
import { optionVisual } from '../../shared/productOptions';
import { glbReader } from './glbGeometry';
import { studioFinish, studioLight, studioGlitter, type StudioFinish } from './volumeStudioLighting';

type Texture = ReturnType<ReturnType<Canvas['getContext']>['getImageData']>;
interface Surface {
  pieceId?: string;
  base?: number[];
  pos: Float64Array;
  normals?: Float64Array;
  uv?: Float64Array;
  indices?: Float64Array;
  texture?: Texture;
  finish?:StudioFinish;
  glitter?:number[];
}

/** Два ортографических вида из снимка заявки, без браузера и внешних ресурсов. */
export function garmentViews(glb: Buffer, product: Product, color: string, textures: Map<string, Canvas>, thumbnail = false, optionId?:string, colorwayId?:string, colorwayCustomHex?:string) {
  // Каталог показывает первый складской вариант в холодном состоянии,
  // производственный снимок — выбранный вариант в полностью проявленном.
  const selected=optionId??(thumbnail?product.options?.[0]?.id:undefined);
  // У объёмного варианта слегка приподнимаем оба ракурса, чтобы цвет
  // внутренней поверхности/ободка был виден в карточке и ТЗ. Для прежних
  // моделей и одежды остаются исходные ортографические виды.
  if(productMode(product)==='volume'){
    const front=renderViews(glb,product,color,textures,thumbnail,false,selected,true,colorwayId,colorwayCustomHex);
    if(thumbnail)return front.map(view=>view.png);
    const back=renderViews(glb,{...product,glbRotateY:((product.glbRotateY??0)+180)%360 as Product['glbRotateY']},
      color,textures,false,false,selected,true,colorwayId,colorwayCustomHex);
    return [...front,...back].map(view=>view.png);
  }
  return renderViews(glb,product,color,textures,thumbnail,false,selected,false,colorwayId,colorwayCustomHex).map(view=>view.png);
}

/** У названия лекала и поля side могут быть разные стороны. Выбираем вид по видимости привязанного меша. */
export function garmentSideViews(glb:Buffer, product:Product, color:string, textures:Map<string,Canvas>) {
  const glbRotateY = ((product.glbRotateY ?? 0)+270)%360 as Product['glbRotateY'];
  const [a,b] = renderViews(glb,{...product,glbRotateY},color,textures,false,true);
  const result = new Map<string,Buffer>();
  for (const id of textures.keys()) {
    const first = a.visible.get(id) ?? 0, second = b.visible.get(id) ?? 0;
    if (first || second) result.set(id, first >= second ? a.png : b.png);
  }
  return result;
}

function renderViews(glb:Buffer, product:Product, color:string, textures:Map<string,Canvas>, thumbnail:boolean, trackPieces:boolean, optionId?:string, elevated=false,colorwayId?:string,colorwayCustomHex?:string) {
  const visual=optionVisual(product,optionId,colorwayId,colorwayCustomHex);
  const studio=productMode(product)==='volume';
  const meshColors=new Map((visual?.meshColors??[]).map(entry=>[entry.meshKey,entry.color]));
  const heatKeys=new Set(visual?.heatReveal?.meshKeys??[]);
  const hexRgb=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const glitterKeys=new Set(visual?.glitter?.meshKeys??[]);
  const glitterColor=studio&&visual?.glitter?hexRgb(visual.glitter.color):undefined;
  const glitterFinish=glitterColor?studioFinish(.31,.28,.22,.24,1):undefined;
  const { json, read } = glbReader(glb);
  const keys = glbMeshKeys((json.meshes ?? []).map(m => m.name));
  const taken = new Set<string>();
  const mapped = new Set<string>();
  const surfaces: Surface[] = [];
  const bounds = new Box3();
  const vertex = new Vector3();
  const seen = new Set<number>();
  let total = 0;
  function visit(id: number, parent: Matrix4) {
    const node = json.nodes?.[id];
    if (!node || seen.has(id)) return;
    seen.add(id);
    const world = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3().fromArray(node.translation ?? [0,0,0]),
      new Quaternion().fromArray(node.rotation ?? [0,0,0,1]),
      new Vector3().fromArray(node.scale ?? [1,1,1]));
    world.premultiply(parent);
    for (const child of node.children ?? []) visit(child, world);
    if (node.mesh === undefined) return;
    const mesh = json.meshes?.[node.mesh];
    if (!mesh?.primitives) return;
    const key = keys[node.mesh];
    const material = json.materials?.[mesh.primitives[0]?.material ?? -1]?.name ?? '';
    const meshBinding:GlbBinding = isApparel(product)
      ? resolveBinding(product.glbBindings, key, mesh.name ?? '', material, product.pieces, taken)
      : product.glbBindings?.find(b=>b.mesh===key) ?? {mesh:key,role:'static'};
    if (meshBinding.role === 'hidden') return;
    const normalMatrix = new Matrix3().getNormalMatrix(world);
    // В ранних GLB один меш мог содержать сразу несколько материалов print_<ключ>.
    const legacy = isApparel(product) && !product.glbBindings?.length && mesh.primitives.some(p =>
      json.materials?.[p.material ?? -1]?.name?.startsWith('print_'));
    const batches = legacy ? mesh.primitives.map(p => [p]) : [mesh.primitives];
    for (const primitives of batches) {
      const binding = legacy ? resolveBinding(undefined, key, '', json.materials?.[primitives[0].material ?? -1]?.name ?? '', product.pieces, new Set()) : meshBinding;
      const batch: Surface[] = [];
      let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
      for (const prim of primitives) {
        const attr = prim.attributes;
        if (!attr || attr.POSITION === undefined || (prim.mode ?? 4) !== 4) continue;
        const pos = read(attr.POSITION)?.data;
        if (!pos) continue;
        const indices = prim.indices === undefined ? undefined : read(prim.indices)?.data;
        total += indices?.length ?? pos.length / 3;
        if (total > 6000000) throw new Error('Слишком много треугольников для ТЗ.');
        const normals = attr.NORMAL === undefined ? undefined : read(attr.NORMAL)?.data;
        const uv = attr.TEXCOORD_0 === undefined ? undefined : read(attr.TEXCOORD_0)?.data;
        for (let i = 0; i < pos.length; i += 3) {
          vertex.fromArray(pos, i).applyMatrix4(world).toArray(pos, i);
          bounds.expandByPoint(vertex);
          if (normals) vertex.fromArray(normals, i).applyNormalMatrix(normalMatrix).toArray(normals, i);
        }
        if (uv) for (let i = 0; i < uv.length; i += 2) {
          u0 = Math.min(u0, uv[i]); u1 = Math.max(u1, uv[i]);
          v0 = Math.min(v0, uv[i+1]); v1 = Math.max(v1, uv[i+1]);
        }
        const glitter=glitterColor&&glitterKeys.has(key)?glitterColor:undefined;
        const override=glitter?visual!.glitter!.color:visual?.heatReveal&&heatKeys.has(key)
          ? (thumbnail?visual.heatReveal.coldColor:visual.heatReveal.hotColor) : meshColors.get(key);
        const base=override?hexRgb(override):
          binding.role === 'static' ? (json.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [1,1,1])
            .map(n => Math.pow(n,1/2.2)*255) : undefined;
        const mat=json.materials?.[prim.material??-1];
        const coat=mat?.extensions?.KHR_materials_clearcoat;
        const finish=glitter?glitterFinish:studio?studioFinish(mat?.pbrMetallicRoughness?.roughnessFactor,mat?.pbrMetallicRoughness?.metallicFactor,
          coat?.clearcoatFactor,coat?.clearcoatRoughnessFactor,mat?.extensions?.KHR_materials_specular?.specularFactor):undefined;
        batch.push({ pos, normals, uv, indices, base,finish,glitter });
      }
      const canvas = binding.role === 'print' && binding.pieceId ? textures.get(binding.pieceId) : undefined;
      if (canvas && u1 > u0 && v1 > v0) {
        const texture = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        for (const s of batch) {
          const uv = s.uv;
          if (!uv) continue;
          s.texture = texture;
          s.pieceId = binding.pieceId;
          mapped.add(binding.pieceId!);
          for (let i = 0; i < uv.length; i += 2) {
            const [u,v] = mapUv((uv[i]-u0)/(u1-u0), (uv[i+1]-v0)/(v1-v0), binding);
            uv[i] = u * (canvas.width - 1);
            uv[i+1] = v * (canvas.height - 1);
          }
        }
      }
      surfaces.push(...batch);
    }
  }
  const rotation = new Matrix4().makeRotationY((product.glbRotateY ?? 0) * Math.PI / 180);
  if(elevated) rotation.premultiply(new Matrix4().makeRotationX(Math.PI/12));
  for (const root of json.scenes?.[json.scene ?? 0]?.nodes ?? []) visit(root, rotation);
  if ([...textures.keys()].some(id => !mapped.has(id))) throw new Error('В модели нет привязки для нанесения.');
  const size = bounds.getSize(new Vector3());
  if (!(size.x > 0 && size.y > 0)) throw new Error('Нет объёмной модели.');
  const k = (thumbnail ? 180 : 1200) / Math.max(size.x, size.y);
  const width = Math.ceil(size.x * k) + 8, height = Math.ceil(size.y * k) + 8;
  const fabric = hexRgb(visual?.fixedColor??color);
  for (const {pos} of surfaces) {
    for (let i = 0; i < pos.length; i += 3) {
      pos[i] = (pos[i] - bounds.min.x) * k + 4;
      pos[i+1] = (bounds.max.y - pos[i+1]) * k + 4;
    }
  }

  // Буфер глубины оставляет только ближайшую к камере часть каждой складки.
  function render(side: 1 | -1) {
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d'), frame = ctx.createImageData(width, height);
    const depth = new Float64Array(width * height).fill(-Infinity);
    // Учитываем только окончательно видимые пиксели после проверки глубины.
    const owner = trackPieces||studio ? new Uint32Array(width*height) : undefined;
    // Defer material lighting to final visible fragments. This avoids
    // shading occluded wall/interior/handle triangles repeatedly; the extra
    // buffers are bounded by the existing maximum view dimensions.
    const fragments=studio?new Uint32Array(width*height):undefined;
    const barycentric=studio?new Float32Array(width*height*2):undefined;
    let pixels = 0, budget = 100000000;
    const lighting=new Float64Array(2);
    for (const [index,{pos, normals, indices, uv, texture, base}] of surfaces.entries()) {
      const light = new Float32Array(studio?0:pos.length / 3).fill(0.9);
      if (!studio&&normals) for (let i = 0; i < normals.length; i += 3) {
        const dot = -0.35 * side * normals[i] + 0.53 * normals[i+1] + 0.77 * side * normals[i+2];
        light[i/3] = 0.64 + 0.39 * Math.max(0, dot);
      }
      const count = indices?.length ?? pos.length / 3;
      for (let i = 0; i + 2 < count; i += 3) {
        const a = indices?.[i] ?? i, b = indices?.[i+1] ?? i+1, c = indices?.[i+2] ?? i+2;
        const ax = pos[3*a], ay = pos[3*a+1], bx = pos[3*b], by = pos[3*b+1], cx = pos[3*c], cy = pos[3*c+1];
        const det = (by-cy)*(ax-cx) + (cx-bx)*(ay-cy);
        if (Math.abs(det) < 1e-8) continue;
        const x0 = Math.ceil(Math.min(ax,bx,cx)), x1 = Math.floor(Math.max(ax,bx,cx));
        const y0 = Math.ceil(Math.min(ay,by,cy)), y1 = Math.floor(Math.max(ay,by,cy));
        budget -= (x1-x0+1)*(y1-y0+1);
        if (budget < 0) throw new Error('Слишком сложная геометрия для ТЗ.');
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const wa = ((by-cy)*(x-cx) + (cx-bx)*(y-cy)) / det;
          const wb = ((cy-ay)*(x-cx) + (ax-cx)*(y-cy)) / det;
          const wc = 1-wa-wb;
          if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
          const z = side * (wa*pos[3*a+2] + wb*pos[3*b+2] + wc*pos[3*c+2]);
          const dst = y * width + (side === 1 ? x : width-1-x);
          if (z <= depth[dst]) continue;
          depth[dst] = z;
          if (owner) owner[dst] = index+1;
          pixels++;
          if(fragments&&barycentric){
            fragments[dst]=i;barycentric[dst*2]=wa;barycentric[dst*2+1]=wb;
          }else{
            const shade = wa*light[a] + wb*light[b] + wc*light[c];
            let src = 0;
            if(texture&&uv){
              const u=Math.round(wa*uv[2*a]+wb*uv[2*b]+wc*uv[2*c]);
              const v=Math.round(wa*uv[2*a+1]+wb*uv[2*b+1]+wc*uv[2*c+1]);
              src=(v*texture.width+u)*4;
            }
            for(let ch=0;ch<3;ch++){
              const value=texture?.data[src+ch]??base?.[ch]??fabric[ch];
              frame.data[dst*4+ch]=value*shade+(shade-.62)*32*(1-value/255);
            }
          }
          frame.data[dst*4+3] = 255;
        }
      }
    }
    if (!pixels) throw new Error('Пустой ракурс.');
    if(studio&&owner&&fragments&&barycentric)for(let dst=0;dst<owner.length;dst++){
      if(!owner[dst])continue;
      const {normals,indices,uv,texture,base,finish,glitter}=surfaces[owner[dst]-1];
      const i=fragments[dst],a=indices?.[i]??i,b=indices?.[i+1]??i+1,c=indices?.[i+2]??i+2;
      const wa=barycentric[dst*2],wb=barycentric[dst*2+1],wc=1-wa-wb;
      // Interpolate true normals so softbox reflections remain continuous
      // across triangle boundaries, and use bilinear texture sampling.
      studioLight(lighting,
        normals?side*(wa*normals[3*a]+wb*normals[3*b]+wc*normals[3*c]):0,
        normals?(wa*normals[3*a+1]+wb*normals[3*b+1]+wc*normals[3*c+1]):0,
        normals?side*(wa*normals[3*a+2]+wb*normals[3*b+2]+wc*normals[3*c+2]):1,finish!);
      if(texture&&uv){
        const u=Math.max(0,Math.min(texture.width-1,wa*uv[2*a]+wb*uv[2*b]+wc*uv[2*c]));
        const v=Math.max(0,Math.min(texture.height-1,wa*uv[2*a+1]+wb*uv[2*b+1]+wc*uv[2*c+1]));
        const x0=Math.floor(u),y0=Math.floor(v),x1=Math.min(texture.width-1,x0+1),y1=Math.min(texture.height-1,y0+1);
        const fx=u-x0,fy=v-y0,t=texture.data,tw=texture.width;
        for(let ch=0;ch<3;ch++){
          const raw=(t[(y0*tw+x0)*4+ch]*(1-fx)+t[(y0*tw+x1)*4+ch]*fx)*(1-fy)
            +(t[(y1*tw+x0)*4+ch]*(1-fx)+t[(y1*tw+x1)*4+ch]*fx)*fy;
          const shaded=raw*lighting[0];
          frame.data[dst*4+ch]=shaded+(255-shaded)*lighting[1]+raw*lighting[1]*.23;
        }
      }else for(let ch=0;ch<3;ch++){
        const raw=base?.[ch]??fabric[ch],shaded=raw*lighting[0];
        frame.data[dst*4+ch]=shaded+(255-shaded)*lighting[1]+raw*lighting[1]*.23;
      }
      if(glitter)studioGlitter(frame.data,dst*4,dst,Math.imul(owner[dst],0x9e3779b9),glitter,lighting[0],lighting[1]);
    }
    if(studio){
      // Tiny screen-space approximation of cavity/contact shading. Opposite
      // depth samples cancel a plain slope and most convex surfaces; a nearby
      // recess or attachment receives less ambient light. No dark outline is
      // painted on the silhouette, and neither dimensions nor art are changed.
      const radius=Math.max(2,Math.round(Math.max(width,height)*.019));
      const offsets=[[radius,0],[0,radius],[radius,radius],[radius,-radius],
        [radius*2,0],[0,radius*2],[radius*2,radius*2],[radius*2,-radius*2]];
      const step=Math.max(2,Math.round(radius/4));
      const aw=Math.ceil(width/step),ah=Math.ceil(height/step),occlusion=new Float32Array(aw*ah);
      for(let gy=0;gy<ah;gy++)for(let gx=0;gx<aw;gx++){
        const x=gx*step,y=gy*step,i=y*width+x,z=depth[i];if(!Number.isFinite(z))continue;
        let obscured=0;
        for(const [dx,dy] of offsets){
          if(x+dx>=width||x-dx<0||y+dy>=height||y+dy<0||y-dy>=height||y-dy<0)continue;
          const a=depth[i+dy*width+dx],b=depth[i-dy*width-dx];
          if(!Number.isFinite(a)||!Number.isFinite(b))continue;
          const concavity=((a+b)/2-z)*k;
          if(concavity>1)obscured+=Math.min(1,(concavity-1)/radius);
        }
        occlusion[gy*aw+gx]=Math.min(.15,obscured*.034);
      }
      // Softly filter the sparse occlusion map twice, removing stepped bands
      // at a cavity lip or contact point. This is intentionally only a subtle
      // broad ambient shadow, not a crisp cast shadow on the print.
      const temp=new Float32Array(aw*ah);
      for(let pass=0;pass<2;pass++){
        for(let y=0;y<ah;y++)for(let x=0;x<aw;x++){
          const i=y*aw+x;
          temp[i]=(.25*occlusion[y*aw+Math.max(0,x-2)]+.75*occlusion[y*aw+Math.max(0,x-1)]
            +occlusion[i]+.75*occlusion[y*aw+Math.min(aw-1,x+1)]+.25*occlusion[y*aw+Math.min(aw-1,x+2)])/3;
        }
        for(let y=0;y<ah;y++)for(let x=0;x<aw;x++){
          const i=y*aw+x;
          occlusion[i]=(.25*temp[Math.max(0,y-2)*aw+x]+.75*temp[Math.max(0,y-1)*aw+x]+temp[i]
            +.75*temp[Math.min(ah-1,y+1)*aw+x]+.25*temp[Math.min(ah-1,y+2)*aw+x])/3;
        }
      }
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const i=y*width+x;if(!Number.isFinite(depth[i]))continue;
        const gx=x/step,gy=y/step,x0=Math.floor(gx),y0=Math.floor(gy),x1=Math.min(aw-1,x0+1),y1=Math.min(ah-1,y0+1);
        const fx=gx-x0,fy=gy-y0;
        const amount=(occlusion[y0*aw+x0]*(1-fx)+occlusion[y0*aw+x1]*fx)*(1-fy)
          +(occlusion[y1*aw+x0]*(1-fx)+occlusion[y1*aw+x1]*fx)*fy;
        if(amount>0)for(let ch=0;ch<3;ch++)frame.data[i*4+ch]*=1-amount;
      }
    }
    ctx.putImageData(frame, 0, 0);
    const visible = new Map<string,number>();
    if (trackPieces&&owner) {
      const counts = new Uint32Array(surfaces.length+1);
      for (const index of owner) counts[index]++;
      surfaces.forEach(({pieceId},i)=>{
        if (pieceId) visible.set(pieceId,(visible.get(pieceId) ?? 0)+counts[i+1]);
      });
    }
    return {png:canvas.toBuffer('image/png'),visible};
  }
  return thumbnail || elevated ? [render(1)] : [render(1), render(-1)];
}
