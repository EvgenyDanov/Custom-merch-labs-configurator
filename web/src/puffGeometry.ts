import * as THREE from 'three';

/** Preview-only deposit height in physical pattern mm. The admin relief and
 * intensity are already premultiplied into the foam channel. This is a
 * visualization scale, not a promise of cured ink thickness. */
export const PUFF_MAX_HEIGHT_MM=5.5;
export const PUFF_EXTRA_TRIANGLES=220_000;
export type PuffHeight={width:number;height:number;data:Uint8Array};

export function puffHeightField(surface:Uint8Array,width:number,height:number,pixelsPerMm:number,dist=new Uint16Array(width*height)):PuffHeight|undefined {
  const size=width*height;let any=false;
  for(let i=0;i<size;i++){const present=surface[i*4+3]>1;dist[i]=present?0x3fff:0;any||=present;}
  if(!any)return;
  // Chamfer distance confined to visible source-over foam, including transparent
  // holes and clipping. A narrow rounded shoulder, not a broad flat bevel.
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(!x||!y||x===width-1||y===height-1)d=Math.min(d,3);
    if(x)d=Math.min(d,dist[i-1]+3);
    if(y){d=Math.min(d,dist[i-width]+3);if(x)d=Math.min(d,dist[i-width-1]+4);if(x+1<width)d=Math.min(d,dist[i-width+1]+4);}
    dist[i]=d;
  }
  const data=new Uint8Array(size),radius=Math.max(1,pixelsPerMm*2.7);
  for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
    const i=y*width+x;let d=dist[i];if(!d)continue;
    if(x+1<width)d=Math.min(d,dist[i+1]+3);
    if(y+1<height){d=Math.min(d,dist[i+width]+3);if(x)d=Math.min(d,dist[i+width-1]+4);if(x+1<width)d=Math.min(d,dist[i+width+1]+4);}
    dist[i]=d;
    const t=Math.max(0,Math.min(1,(d/3-.35)/radius));
    data[i]=Math.round(surface[i*4+3]*Math.sqrt(t*(2-t)));
  }
  return {width,height,data};
}

/** Matches DataTexture's bilinear sampling with v=0 at the top. Outside the
 * atlas is empty, not repeated. The one-pixel apron also protects fine edges. */
export function samplePuffHeight(field:PuffHeight,u:number,v:number):number {
  if(!Number.isFinite(u)||!Number.isFinite(v)||u<0||u>1||v<0||v>1)return 0;
  const x=u*field.width-.5,y=v*field.height-.5,ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
  const at=(a:number,b:number)=>a<0||b<0||a>=field.width||b>=field.height?0:field.data[b*field.width+a];
  return ((at(ix,iy)*(1-fx)+at(ix+1,iy)*fx)*(1-fy)+(at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx)*fy)*PUFF_MAX_HEIGHT_MM/255;
}

// A conservative summed-area lookup avoids tessellating cloth outside the
// deposit. The apron includes bilinear samples along adjacent triangle edges.
function coverage(field:PuffHeight){
  const w=field.width,h=field.height,stride=w+1,t=new Uint32Array(stride*(h+1));
  for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){row+=field.data[y*w+x]?1:0;t[(y+1)*stride+x+1]=t[y*stride+x+1]+row;}}
  return (u0:number,v0:number,u1:number,v1:number)=>{
    const x0=Math.max(0,Math.min(w,Math.floor(u0*w)-2)),x1=Math.max(0,Math.min(w,Math.ceil(u1*w)+2));
    const y0=Math.max(0,Math.min(h,Math.floor(v0*h)-2)),y1=Math.max(0,Math.min(h,Math.ceil(v1*h)+2));
    return x1>x0&&y1>y0&&t[y1*stride+x1]-t[y0*stride+x1]-t[y1*stride+x0]+t[y0*stride+x0]>0;
  };
}

type Attr=THREE.BufferAttribute|THREE.InterleavedBufferAttribute;
/** Build a new geometry only for a static, UV-mapped print surface. Keep the
 * original GLB geometry untouched. A conforming subdivision factor per mesh
 * gives identical positions along common triangle edges; outside the foam
 * apron the height is exactly zero, so unsplit fabric stays unchanged.
 * The budget limits *additional* triangles; dense original models can still
 * use their existing vertices. No extra texture, mesh or renderer. */
export function makePuffGeometry(source:THREE.BufferGeometry,field:PuffHeight,piece:{width:number;height:number},extraBudget:number):THREE.BufferGeometry|undefined {
  const pos=source.getAttribute('position'),normal=source.getAttribute('normal'),uv=source.getAttribute('uv');
  if(!pos||!normal||!uv||pos.itemSize!==3||normal.itemSize!==3||uv.itemSize!==2||source.morphAttributes.position?.length||source.getAttribute('skinIndex'))return;
  const attrs=Object.entries(source.attributes) as [string,Attr][];
  if(attrs.some(([,a])=>a.count!==pos.count||a.itemSize>4))return;
  const idx=source.index,triangles=Math.floor((idx?.count??pos.count)/3);
  if(!triangles||triangles>1_000_000||!(piece.width>0&&piece.height>0))return;
  const get=(i:number)=>idx?idx.getX(i):i;
  const hit=coverage(field),selected=new Uint8Array(triangles);
  let count=0;const ratios:number[]=[],spans:number[]=[];
  const uvArea=(a:number,b:number,c:number)=>Math.abs((uv.getX(b)-uv.getX(a))*(uv.getY(c)-uv.getY(a))-(uv.getY(b)-uv.getY(a))*(uv.getX(c)-uv.getX(a)));
  for(let t=0;t<triangles;t++){
    const a=get(t*3),b=get(t*3+1),c=get(t*3+2);
    // CLO's narrow edge primitive has zero UV area. Do not inflate seams.
    if(uvArea(a,b,c)<1e-12)continue;
    const us=[uv.getX(a),uv.getX(b),uv.getX(c)],vs=[uv.getY(a),uv.getY(b),uv.getY(c)];
    if(!hit(Math.min(...us),Math.min(...vs),Math.max(...us),Math.max(...vs)))continue;
    selected[t]=1;count++;
    if(count<=512||count%32===0){
      const mm=Math.hypot((us[1]-us[0])*piece.width,(vs[1]-vs[0])*piece.height);
      const local=Math.hypot(pos.getX(b)-pos.getX(a),pos.getY(b)-pos.getY(a),pos.getZ(b)-pos.getZ(a));
      if(mm>.001&&local>0&&Number.isFinite(local/mm))ratios.push(local/mm);
      spans.push(Math.max((Math.max(...us)-Math.min(...us))*field.width,(Math.max(...vs)-Math.min(...vs))*field.height));
    }
  }
  if(!count||!ratios.length)return;
  ratios.sort((a,b)=>a-b);spans.sort((a,b)=>a-b);
  const unitsPerMm=ratios[Math.floor(ratios.length/2)];
  const n=Math.max(1,Math.min(256,Math.ceil(spans[Math.floor(spans.length*.9)]/1.5),Math.floor(Math.sqrt(1+Math.max(0,extraBudget)/count))));
  const verticesPerTriangle=n>1?(n+1)*(n+2)/2:0,totalVertices=pos.count+count*verticesPerTriangle;
  // Guard malformed or unusually large imported vertex arrays without
  // replacing the original surface. The optical relief remains available.
  if(totalVertices>300_000)return;
  const arrays=new Map(attrs.map(([name,a])=>[name,new Float32Array(totalVertices*a.itemSize)]));
  for(const [name,a] of attrs){const out=arrays.get(name)!;for(let i=0;i<a.count;i++)for(let j=0;j<a.itemSize;j++)out[i*a.itemSize+j]=a.getComponent(i,j);}
  const positions=arrays.get('position')!,normals=arrays.get('normal')!,uvs=arrays.get('uv')!;
  const displaced=new Uint8Array(pos.count);let raisedVertices=0,maxLocalOffset=0;
  const displace=(i:number)=>{
    const height=samplePuffHeight(field,uvs[i*2],uvs[i*2+1])*unitsPerMm;
    if(height<=0)return;
    const p=i*3,nx=normals[p],ny=normals[p+1],nz=normals[p+2],len=Math.hypot(nx,ny,nz);
    if(len>1e-8){positions[p]+=nx/len*height;positions[p+1]+=ny/len*height;positions[p+2]+=nz/len*height;raisedVertices++;maxLocalOffset=Math.max(maxLocalOffset,height);}
  };
  const outIndex=new Uint32Array((triangles+count*(n*n-1))*3);let cursor=0,next=pos.count;
  const emit=(a:number,b:number,c:number)=>{outIndex[cursor++]=a;outIndex[cursor++]=b;outIndex[cursor++]=c;};
  for(let t=0;t<triangles;t++){
    const a=get(t*3),b=get(t*3+1),c=get(t*3+2);
    if(!selected[t]){emit(a,b,c);continue;}
    if(n===1){for(const i of [a,b,c])if(!displaced[i]){displaced[i]=1;displace(i);}emit(a,b,c);continue;}
    const start=next;
    const at=(i:number,j:number)=>start+i*(n+1)-i*(i-1)/2+j;
    for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++){
      const vb=i/n,vc=j/n,va=1-vb-vc,v=next++;
      for(const [name,attribute] of attrs){
        const out=arrays.get(name)!;
        for(let k=0;k<attribute.itemSize;k++)out[v*attribute.itemSize+k]=attribute.getComponent(a,k)*va+attribute.getComponent(b,k)*vb+attribute.getComponent(c,k)*vc;
      }
      displace(v);
    }
    for(let i=0;i<n;i++)for(let j=0;j<n-i;j++){
      emit(at(i,j),at(i+1,j),at(i,j+1));
      if(j<n-i-1)emit(at(i+1,j),at(i+1,j+1),at(i,j+1));
    }
  }
  if(!raisedVertices)return;
  const result=new THREE.BufferGeometry();
  result.userData.puffRelief={raisedVertices,maxLocalOffset,maxHeightMm:maxLocalOffset/unitsPerMm};
  for(const [name,a] of attrs)result.setAttribute(name,new THREE.BufferAttribute(arrays.get(name)!,a.itemSize));
  result.setIndex(new THREE.BufferAttribute(outIndex,1));
  result.computeBoundingBox();result.computeBoundingSphere();
  return result;
}
