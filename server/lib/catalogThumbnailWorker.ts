import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';
import type { Product } from '../../shared/types';
import type { ThumbnailInput } from './catalogThumbnails';
import { splitGlb } from './glbGeometry';
import { garmentViews } from './garmentViews';

const maxFile=50*1024*1024;
const maxCoordinates=8_000_000;
// Dense real garment GLBs can contain 460k+ triangles while still being
// lightweight enough to rasterize at 180px. Keep the independent decoded
// coordinate, file, raster and worker-time caps; only relax this early test.
const maxTriangles=1_000_000;
const bytesByComponent:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};

/** Проверка до любых декодирований accessor и до CPU-растеризации. Для публичной
 * миниатюры ограничение намеренно строже производственного ТЗ: неподходящая
 * модель по-прежнему работает в конструкторе, а карточка показывает заглушку. */
export function thumbnailGeometryAllowed(buffer:Buffer) {
  if(buffer.length<20||buffer.length>maxFile||buffer.toString('ascii',0,4)!=='glTF'||
    buffer.readUInt32LE(4)!==2||buffer.readUInt32LE(8)!==buffer.length)return false;
  let off=12;
  while(off+8<=buffer.length) {
    const length=buffer.readUInt32LE(off);
    if(length%4||off+8+length>buffer.length)return false;
    off+=8+length;
  }
  if(off!==buffer.length)return false;
  try {
    const {json}=splitGlb(buffer);
    const nodes=json.nodes??[],meshes=json.meshes??[],accessors=json.accessors??[],views=json.bufferViews??[],buffers=json.buffers??[];
    if(!Array.isArray(nodes)||!Array.isArray(meshes)||!Array.isArray(accessors)||!Array.isArray(views)||!Array.isArray(buffers)||
      nodes.length>20_000||meshes.length>10_000||accessors.length>100_000||views.length>100_000||buffers.length>128)return false;
    const roots=json.scenes?.[json.scene??0]?.nodes??[];
    if(!Array.isArray(roots)||!roots.length||roots.length>20_000)return false;
    const seen=new Set<number>(),stack=roots.map(id=>({id,depth:1}));
    let coordinates=0,triangles=0,edges=0,primitives=0;
    function accessor(index:number,n:number,expectedCount?:number) {
      const a=accessors[index],v=a?.bufferView===undefined?undefined:views[a.bufferView];
      const bytes=bytesByComponent[a?.componentType],declared=v===undefined?undefined:buffers[v.buffer]?.byteLength;
      if(!a||!v||!bytes||a.sparse||!Number.isSafeInteger(a.count)||a.count<1||
          (expectedCount!==undefined&&a.count!==expectedCount)||a.type!==(n===1?'SCALAR':'VEC'+n))return null;
      const stride=v.byteStride??n*bytes,offset=a.byteOffset??0,viewOffset=v.byteOffset??0;
      if(![stride,offset,viewOffset,v.byteLength,declared].every(Number.isSafeInteger)||
          stride<n*bytes||offset<0||viewOffset<0||v.byteLength<=0||
          offset+(a.count-1)*stride+n*bytes>v.byteLength||viewOffset+v.byteLength>declared!)return null;
      coordinates+=a.count*n;
      if(coordinates>maxCoordinates)return null;
      return a.count;
    }
    while(stack.length) {
      const {id,depth}=stack.pop()!;
      if(depth>128||!Number.isInteger(id)||!nodes[id])return false;
      if(seen.has(id))continue;
      seen.add(id);
      const node=nodes[id];
      if(node.children) {
        if(!Array.isArray(node.children))return false;
        for(const child of node.children) {
          if(++edges>40_000)return false;
          stack.push({id:child,depth:depth+1});
        }
      }
      if(node.mesh===undefined)continue;
      const mesh=meshes[node.mesh];
      if(!mesh||!Array.isArray(mesh.primitives))return false;
      for(const prim of mesh.primitives) {
        if(++primitives>10_000)return false;
        if(!prim.attributes||prim.attributes.POSITION===undefined||(prim.mode??4)!==4)continue;
        const pos=accessor(prim.attributes.POSITION,3);
        if(!pos||pos<3)return false;
        const count=prim.indices===undefined?pos:accessor(prim.indices,1);
        if(!count||count%3)return false;
        triangles+=count/3;
        if(triangles>maxTriangles)return false;
        if(prim.attributes.NORMAL!==undefined&&!accessor(prim.attributes.NORMAL,3,pos))return false;
        if(prim.attributes.TEXCOORD_0!==undefined&&!accessor(prim.attributes.TEXCOORD_0,2,pos))return false;
      }
    }
    return triangles>0;
  } catch {return false;}
}

function render(input:ThumbnailInput):Buffer|null {
  try {
    const info=fs.lstatSync(input.file);
    if(!info.isFile()||info.size<20||info.size>maxFile)return null;
    const buffer=fs.readFileSync(input.file);
    if(!thumbnailGeometryAllowed(buffer))return null;
    // Рендер использует только список лёгких деталей, роли мешей, тип и ориентацию.
    const [image]=garmentViews(buffer,input.product as Product,input.color,new Map(),true);
    return image??null;
  } catch {return null;}
}

if(parentPort)parentPort.on('message',(input:ThumbnailInput)=>parentPort!.postMessage(render(input)));
