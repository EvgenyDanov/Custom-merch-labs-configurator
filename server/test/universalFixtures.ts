import { BoxGeometry, PlaneGeometry, CylinderGeometry, TorusGeometry, RingGeometry, type BufferGeometry } from 'three';

/**
 * Small self-contained synthetic models for regression tests. Positions in meters, a
 * dedicated print mesh with non-overlapping rectangular UVs in each printable area.
 * GLB is built directly without browser APIs or copyrighted source assets.
 */
function glb(parts:Array<{name:string;geometry:BufferGeometry;color?:number[];roughness?:number}>) {
  const buffers:Buffer[]=[];
  const views:Array<{buffer:number;byteOffset:number;byteLength:number;target:number}>=[];
  const accessors:Record<string,unknown>[]=[];
  const meshes:Record<string,unknown>[]=[];
  const nodes:Record<string,unknown>[]=[];
  const materials:Record<string,unknown>[]=[];
  let offset=0;
  function append(array:ArrayBufferView,target:number) {
    const bytes=Buffer.from(array.buffer,array.byteOffset,array.byteLength);
    const index=views.length;
    views.push({buffer:0,byteOffset:offset,byteLength:bytes.length,target});
    buffers.push(bytes);
    offset+=bytes.length;
    const pad=(4-offset%4)%4;
    if(pad) {buffers.push(Buffer.alloc(pad));offset+=pad;}
    return index;
  }
  for(const {name,geometry,color,roughness} of parts) {
    const attributes:Record<string,number>={};
    for(const [key,semantic,size] of [['position','POSITION',3],['normal','NORMAL',3],['uv','TEXCOORD_0',2]] as const) {
      const attr=geometry.getAttribute(key);
      const data=Float32Array.from(attr.array);
      const a:Record<string,unknown>={bufferView:append(data,34962),componentType:5126,count:attr.count,type:'VEC'+size};
      if(key==='position') {
        geometry.computeBoundingBox();
        a.min=geometry.boundingBox!.min.toArray();
        a.max=geometry.boundingBox!.max.toArray();
      }
      attributes[semantic]=accessors.length;accessors.push(a);
    }
    const index=geometry.getIndex()!;
    const indexArray=Uint32Array.from(index.array);
    const indices=accessors.length;
    accessors.push({bufferView:append(indexArray,34963),componentType:5125,count:index.count,type:'SCALAR'});
    const material=materials.length;
    materials.push({name:name+'_material',pbrMetallicRoughness:{baseColorFactor:color??[1,1,1,1],metallicFactor:0,roughnessFactor:roughness??0.75},doubleSided:true});
    const mesh=meshes.length;
    meshes.push({name,primitives:[{attributes,indices,material,mode:4}]});
    nodes.push({name,mesh});
    geometry.dispose();
  }
  const bin=Buffer.concat(buffers);
  const json=Buffer.from(JSON.stringify({asset:{version:'2.0',generator:'Custom Merch synthetic test fixture'},scene:0,
    scenes:[{nodes:nodes.map((_,i)=>i)}],nodes,meshes,materials,buffers:[{byteLength:bin.length}],bufferViews:views,accessors}));
  const paddedJson=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,0x20)]);
  const header=Buffer.alloc(12);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(12+8+paddedJson.length+8+bin.length,8);
  const chunk=(len:number,type:number)=>{const h=Buffer.alloc(8);h.writeUInt32LE(len,0);h.writeUInt32LE(type,4);return h;};
  return Buffer.concat([header,chunk(paddedJson.length,0x4e4f534a),paddedJson,chunk(bin.length,0x004e4942),bin]);
}

/** CLO-like dense printable mesh: 460,800 real triangles, not repeated references. */
export function densePanelGlb():Buffer {
  return glb([{name:'dense_panel',geometry:new PlaneGeometry(.60,.70,480,480)}]);
}

/** A 38×42 cm tote, 30×36 cm separate front/back print surfaces, handles not printable. */
export function toteGlb():Buffer {
  return glb([
    {name:'tote_body',geometry:new BoxGeometry(.38,.42,.08)},
    {name:'tote_front',geometry:new PlaneGeometry(.30,.36).translate(0,0,.0403)},
    {name:'tote_back',geometry:new PlaneGeometry(.30,.36).rotateY(Math.PI).translate(0,0,-.0403)},
    {name:'tote_handle_front',geometry:new TorusGeometry(.075,.008,8,24,Math.PI).translate(0,.21,.038)},
    {name:'tote_handle_back',geometry:new TorusGeometry(.075,.008,8,24,Math.PI).translate(0,.21,-.038)},
  ]);
}

/** A cylindrical mug, wall UVs unwrap to 200 × 85 mm; exclude handle gap / rim / bottom. */
export function mugGlb():Buffer {
  const radius=.041, printRadius=.0412, sweep=.2/printRadius, start=Math.PI/2+(2*Math.PI-sweep)/2;
  return glb([
    {name:'mug_body',geometry:new CylinderGeometry(radius,radius,.095,48,1,true),roughness:.2},
    {name:'mug_print',geometry:new CylinderGeometry(printRadius,printRadius,.085,48,1,true,start,sweep),roughness:.2},
    {name:'mug_handle',geometry:new TorusGeometry(.031,.006,12,32).translate(.062,0,0),roughness:.2},
    {name:'mug_rim',geometry:new TorusGeometry(.039,.002,12,48).rotateX(Math.PI/2).translate(0,.0475,0),roughness:.2},
    {name:'mug_bottom',geometry:new CylinderGeometry(.04,.04,.004,48).translate(0,-.0455,0),roughness:.2},
    {name:'mug_inner',geometry:new CylinderGeometry(.037,.037,.091,48,1,true),roughness:.2,color:[.9,.9,.9,1]},
  ]);
}
