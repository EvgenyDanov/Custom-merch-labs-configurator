import * as THREE from 'three';

/**
 * Imported cloth can have globally reversed triangle winding relative to its
 * smooth vertex normals. Make one conservative decision at load time across
 * the complete garment, rather than flipping shading normals per fragment.
 * The latter produces obvious discontinuities where an interpolated normal
 * crosses a grazing triangle. Mixed/ambiguous garments are left unchanged.
 */
const MAX_TRIANGLES=2_000_000,MAX_SAMPLES=120_000;
type Evidence={area:number;opposite:number;dot:number};
type MeshGroup=readonly THREE.Mesh[];
const triangles=(m:THREE.Mesh)=>(m.geometry.index?.count??m.geometry.getAttribute('position')?.count??0)/3;

function evidence(mesh:THREE.Mesh,rate:number):Evidence|undefined {
  const geo=mesh.geometry,pos=geo.getAttribute('position'),normal=geo.getAttribute('normal'),index=geo.index,n=triangles(mesh);
  if(!pos||!normal||pos.itemSize!==3||normal.itemSize!==3||normal.count!==pos.count||
    !Number.isInteger(n)||n<=0||geo.morphAttributes.position?.length||geo.morphAttributes.normal?.length||
    geo.getAttribute('skinIndex')||(mesh as THREE.SkinnedMesh).isSkinnedMesh||(mesh as THREE.InstancedMesh).isInstancedMesh)return;
  // Measure area in the common model coordinates, so a scaled small trim or
  // a very finely triangulated panel cannot dominate the orientation decision.
  const e=mesh.matrixWorld.elements,det=mesh.matrixWorld.determinant();
  if(!Number.isFinite(det)||Math.abs(det)<1e-30)return;
  const samples=Math.min(n,Math.max(32,Math.ceil(n*rate))),weight=n/samples;
  const get=(i:number)=>index?index.getX(i):i;
  let area=0,opposite=0,dot=0;
  for(let i=0;i<samples;i++){
    const t=Math.floor((i+.5)*n/samples)*3,a=get(t),b=get(t+1),c=get(t+2);
    if(![a,b,c].every(x=>Number.isInteger(x)&&x>=0&&x<pos.count))return;
    const ux=pos.getX(b)-pos.getX(a),uy=pos.getY(b)-pos.getY(a),uz=pos.getZ(b)-pos.getZ(a);
    const vx=pos.getX(c)-pos.getX(a),vy=pos.getY(c)-pos.getY(a),vz=pos.getZ(c)-pos.getZ(a);
    const fx=uy*vz-uz*vy,fy=uz*vx-ux*vz,fz=ux*vy-uy*vx;
    const len=Math.hypot(fx,fy,fz);
    if(!Number.isFinite(len))return;
    if(len<=1e-20)continue;
    const nx=normal.getX(a)+normal.getX(b)+normal.getX(c),ny=normal.getY(a)+normal.getY(b)+normal.getY(c),nz=normal.getZ(a)+normal.getZ(b)+normal.getZ(c);
    const nl=Math.hypot(nx,ny,nz);
    if(!Number.isFinite(nl))return;
    const wx=e[0]*ux+e[4]*uy+e[8]*uz,wy=e[1]*ux+e[5]*uy+e[9]*uz,wz=e[2]*ux+e[6]*uy+e[10]*uz;
    const tx=e[0]*vx+e[4]*vy+e[8]*vz,ty=e[1]*vx+e[5]*vy+e[9]*vz,tz=e[2]*vx+e[6]*vy+e[10]*vz;
    const w=Math.hypot(wy*tz-wz*ty,wz*tx-wx*tz,wx*ty-wy*tx)*weight;
    if(!Number.isFinite(w))return;
    const d=nl>1e-10?Math.max(-1,Math.min(1,(fx*nx+fy*ny+fz*nz)/(len*nl))):0;
    area+=w;dot+=w*d;
    // Near perpendicular smooth normals at folds are not reliable evidence.
    if(d<-.15)opposite+=w;
  }
  return {area,opposite,dot};
}

/** All substantial cloth panels must corroborate the inversion. Failing any
 * condition is intentionally a no-op, not an instruction to repair a model. */
export function shouldReverseClothWinding(groups:readonly MeshGroup[]):boolean {
  const meshes=groups.flat();
  if(!meshes.length||meshes.length>1024)return false;
  const total=meshes.reduce((s,m)=>s+triangles(m),0);
  if(!Number.isFinite(total)||total<=0||total>MAX_TRIANGLES)return false;
  const rate=Math.min(1,MAX_SAMPLES/total),panels:Evidence[]=[],parts:Evidence[]=[];
  for(const group of groups){
    const panel={area:0,opposite:0,dot:0};
    for(const mesh of group){
      const result=evidence(mesh,rate);
      if(!result)return false;
      parts.push(result);
      panel.area+=result.area;panel.opposite+=result.opposite;panel.dot+=result.dot;
    }
    panels.push(panel);
  }
  const area=panels.reduce((s,p)=>s+p.area,0);
  if(!(area>0)||panels.reduce((s,p)=>s+p.opposite,0)<area*.75||
    panels.reduce((s,p)=>s+p.dot,0)>-area*.35)return false;
  // Mixed orientation on a material panel is not safely fixable by a single
  // garment-wide change. Ignore only negligible degenerate/edge panels.
  return panels.every(p=>p.area<area*.0005||(p.opposite>=p.area*.5&&p.dot<=-p.area*.08))&&
    // A significant separately wound primitive must not contradict its panel.
    parts.every(p=>p.area<area*.005||p.dot<=p.area*.08);
}

/** Reverse only the copied render index. Vertex normals (used also for puff
 * displacement), positions, UVs and production files remain untouched.
 * Standard Three DoubleSide, tangent-frame and effect shaders then see the
 * appropriate face orientation without any custom normal shader. */
export function reverseClothIndex(geometry:THREE.BufferGeometry):void {
  const source=geometry.index,num=source?.count??geometry.getAttribute('position').count;
  const index=source?source.clone():new THREE.BufferAttribute(
    num>65535?new Uint32Array(num):new Uint16Array(num),1);
  if(!source)for(let i=0;i<num;i++)index.setX(i,i);
  for(let i=0;i+2<num;i+=3){const b=index.getX(i+1),c=index.getX(i+2);index.setX(i+1,c);index.setX(i+2,b);}
  geometry.setIndex(index);
}
