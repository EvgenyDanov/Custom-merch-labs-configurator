import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {StudioLighting} from '../../web/src/studioLighting';
import {DEFAULT_LIGHTING_3D, normalizeLighting3D, OFF_LIGHTING_3D} from '../../shared/lighting3d';
import {defaultBranding} from '../../shared/branding';
import {createApp} from '../app';

test('3D static lighting: all four cardinal visible surfaces receive the same balanced camera-relative light',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const lights=new StudioLighting(scene);
  const position=(lamp:THREE.DirectionalLight)=>lamp.getWorldPosition(new THREE.Vector3());
  function face(x:number,y:number,z:number){
    camera.position.set(x,y,z);camera.lookAt(0,0,0);lights.syncCamera(camera);scene.updateMatrixWorld(true);
    const normal=camera.position.clone().normalize();
    const direct=[lights.key,lights.fill,lights.rim].reduce((sum,lamp)=>sum+lamp.intensity*Math.max(0,position(lamp).normalize().dot(normal)),0);
    return {key:position(lights.key).toArray(),direct};
  }
  const front=face(0,0,100),back=face(0,0,-100),left=face(-100,0,0),right=face(100,0,0);
  assert.deepEqual(front.key,[0,64,140]);
  assert.ok(Math.abs(back.key[0])<1e-8 && Math.abs(back.key[1]-64)<1e-8 && Math.abs(back.key[2]+140)<1e-8);
  assert.ok(Math.abs(left.key[0]+140)<1e-8 && Math.abs(right.key[0]-140)<1e-8);
  assert.ok(front.direct>1.5,'front-facing surface is not illuminated by a grazing side lamp');
  for(const view of [back,left,right])assert.ok(Math.abs(view.direct-front.direct)<1e-8,'same illumination at every cardinal yaw');
  assert.ok(Math.abs(scene.environmentRotation.y)>0.01 || Math.abs(scene.environmentRotation.x)>0.01);
  const customized={...DEFAULT_LIGHTING_3D,keyIntensity:2,fillIntensity:0.2,rimIntensity:1.55,
    ambientIntensity:0.35,environmentIntensity:0.55,exposure:1.1,angle:20,elevation:-10};
  assert.equal(lights.configure(customized),1.1);
  assert.equal(lights.key.intensity,2);
  assert.equal(lights.fill.intensity,0.2);
  assert.equal(lights.rim.intensity,1.55);
  assert.equal(lights.hemisphere.intensity,0.35);
  assert.equal(scene.environmentIntensity,0.55);
  assert.notDeepEqual(face(0,0,100).key,front.key);
  lights.configure({...DEFAULT_LIGHTING_3D,elevation:15});
  assert.ok(face(0,0,100).key[1]>64,'positive elevation lifts the main lamp relative to viewer');
});

test('3D dynamic light stays fixed to the world; off restores the exact historical studio including exposure',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const lights=new StudioLighting(scene);
  function face(x:number,y:number,z:number){
    camera.position.set(x,y,z);camera.lookAt(0,0,0);lights.syncCamera(camera);scene.updateMatrixWorld(true);
    return lights.key.getWorldPosition(new THREE.Vector3()).toArray();
  }
  const customized={...DEFAULT_LIGHTING_3D,mode:'dynamic' as const,keyIntensity:2,fillIntensity:0.2,rimIntensity:1.55,
    ambientIntensity:0.35,environmentIntensity:0.55,exposure:1.1,angle:20,elevation:-10};
  assert.equal(lights.configure(customized),1.1);
  assert.equal(lights.key.intensity,2);
  const key=face(0,0,100),env=scene.environmentRotation.toArray().slice(0,3);
  assert.notDeepEqual(key,[60,90,120]);
  assert.deepEqual(face(100,0,0),key);
  assert.deepEqual(face(0,0,-100),key);
  assert.deepEqual(scene.environmentRotation.toArray().slice(0,3),env);
  lights.configure({...DEFAULT_LIGHTING_3D,mode:'dynamic',elevation:15});
  assert.ok(face(0,0,100)[1]>90,'positive dynamic elevation lifts source in world');
  lights.configure(DEFAULT_LIGHTING_3D);
  face(100,0,0);
  assert.equal(lights.configure({...customized,mode:'off'}),OFF_LIGHTING_3D.exposure);
  assert.deepEqual(face(0,0,100),[60,90,120]);
  assert.deepEqual(face(0,0,-100),[60,90,120]);
  assert.deepEqual(lights.fill.getWorldPosition(new THREE.Vector3()).toArray(),[-80,20,70]);
  assert.deepEqual(lights.rim.getWorldPosition(new THREE.Vector3()).toArray(),[-40,60,-100]);
  assert.deepEqual([lights.key.intensity,lights.fill.intensity,lights.rim.intensity,lights.hemisphere.intensity,scene.environmentIntensity],
    [1.35,0.45,0.8,0.75,0.25]);
  assert.deepEqual(scene.environmentRotation.toArray().slice(0,3),[0,0,0]);
  assert.equal(lights.key.color.getHex(),0xfff4ea);
  assert.equal(lights.fill.color.getHex(),0xe8f0ff);
  assert.equal(lights.rim.color.getHex(),0xffffff);
});

test('Static two-sided studio illuminates both normal orientations continuously without modifying a material',()=>{
  const scene=new THREE.Scene(),rig=new StudioLighting(scene);
  const camera=new THREE.PerspectiveCamera();camera.position.set(0,0,100);camera.lookAt(0,0,0);rig.syncCamera(camera);scene.updateMatrixWorld(true);
  const lamps=[rig.key,rig.fill,rig.rim,rig.oppositeKey,rig.oppositeFill,rig.oppositeRim];
  const pairs=[[rig.key,rig.oppositeKey],[rig.fill,rig.oppositeFill],[rig.rim,rig.oppositeRim]];
  for(const [a,b] of pairs){
    assert.equal(b.visible,true);assert.equal(a.intensity,b.intensity);
    assert.ok(a.getWorldPosition(new THREE.Vector3()).add(b.getWorldPosition(new THREE.Vector3())).length()<1e-8);
  }
  function irradiance(n:THREE.Vector3){return lamps.filter(l=>l.visible).reduce((sum,lamp)=>sum+lamp.intensity*Math.max(0,lamp.getWorldPosition(new THREE.Vector3()).normalize().dot(n)),0);}
  let previous:number|undefined;
  for(let i=0;i<=720;i++){
    const angle=i*Math.PI/360,n=new THREE.Vector3(Math.sin(angle),0,Math.cos(angle));
    const value=irradiance(n);
    assert.ok(Math.abs(value-irradiance(n.clone().negate()))<1e-8,'inward/outward normal has equal diffuse light');
    if(previous!==undefined)assert.ok(Math.abs(value-previous)<.03,'no light jump when passing a grazing angle');
    previous=value;
  }
  assert.equal(rig.hemisphere.groundColor.getHex(),0xffffff);
  // Configuration never rewrites model geometry or material shaders, and disabling
  // the new lamps restores exactly the previous light set and hemisphere.
  const geometry=new THREE.SphereGeometry(1,16,8),material=new THREE.MeshPhysicalMaterial({color:0xabcdef,roughness:.98});
  const mesh=new THREE.Mesh(geometry,material);scene.add(mesh);
  const normals=geometry.getAttribute('normal').array.slice(),materialVersion=material.version,onCompile=material.onBeforeCompile;
  for(const mode of ['off','dynamic','static'] as const){
    rig.configure({...DEFAULT_LIGHTING_3D,mode});
    assert.deepEqual(geometry.getAttribute('normal').array,normals);
    assert.equal(material.version,materialVersion);assert.equal(material.onBeforeCompile,onCompile);
    for(const [,opposite] of pairs)assert.equal(opposite.visible,mode==='static');
    assert.equal(rig.hemisphere.groundColor.getHex(),mode==='static'?0xffffff:0xbfc2ca);
  }
  mesh.geometry.dispose();material.dispose();
});

test('3D lighting v1 names migrate by behavior and retain all saved values',()=>{
  const {schemaVersion,...old}=OFF_LIGHTING_3D;
  const legacy={...old,mode:'dynamic',keyIntensity:2.1,angle:-25,exposure:1.1};
  assert.deepEqual(normalizeLighting3D(legacy),{...legacy,schemaVersion:2,mode:'static'});
  assert.deepEqual(normalizeLighting3D({...legacy,mode:'static'}),{...legacy,schemaVersion:2,mode:'off'});
  assert.deepEqual(normalizeLighting3D({ ...legacy,schemaVersion:2 }),{...legacy,schemaVersion:2,mode:'dynamic'});
  assert.deepEqual(normalizeLighting3D(normalizeLighting3D(legacy)),normalizeLighting3D(legacy));
});

const TOKEN='test-lighting-token-123';
const headers={'x-admin-token':TOKEN,'content-type':'application/json'};
const settingsUrl='/api/admin/lighting-3d';
async function startServer(){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'cml-lighting-test-'));
  const instance=createApp({dataDir,adminToken:TOKEN});
  const server=instance.app.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {base:'http://127.0.0.1:'+(server.address() as AddressInfo).port,db:instance.db,
    close:()=>{server.close();instance.close();const real=fs.realpathSync(dataDir);assert.equal(path.dirname(real).toLowerCase(),fs.realpathSync(os.tmpdir()).toLowerCase());fs.rmSync(real,{recursive:true,force:true});}};
}
const config={...DEFAULT_LIGHTING_3D,mode:'static' as const,keyIntensity:2.1,exposure:1.1,angle:-25};
const request=(base:string,json:unknown,url=settingsUrl)=>fetch(base+url,{method:'PUT',headers,body:JSON.stringify(json)});
const read=(base:string)=>fetch(base+'/api/branding').then(r=>r.json());

test('3D lighting settings: legacy defaults, authentication, strict bounds, independent saving',async t=>{
  const s=await startServer();t.after(s.close);
  const {lighting3d,...legacy}=defaultBranding;
  s.db.setSetting('branding',JSON.stringify({...legacy,title:'Local title',safeMarginMm:12}));
  assert.deepEqual((await read(s.base)).lighting3d,DEFAULT_LIGHTING_3D);
  assert.equal((await fetch(s.base+settingsUrl,{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(config)})).status,401);
  for(const payload of [{...config,mode:'other'},{...config,schemaVersion:3},{...config,keyIntensity:3.01},{...config,fillIntensity:-0.1},{...config,exposure:'0.73'},
    {...config,angle:46},{...config,elevation:-26},{...config,environmentIntensity:null},{...config,extra:1},{mode:'dynamic'}])
    assert.equal((await request(s.base,payload)).status,400,JSON.stringify(payload));
  assert.deepEqual((await read(s.base)).lighting3d,DEFAULT_LIGHTING_3D);
  const {schemaVersion,...legacyLighting}=config;
  const migrated=await request(s.base,{...legacyLighting,mode:'static'});assert.equal(migrated.status,200);
  assert.deepEqual((await migrated.json()).lighting3d,{...config,mode:'off'});
  const response=await request(s.base,config);assert.equal(response.status,200);
  assert.deepEqual((await response.json()).lighting3d,config);
  assert.equal((await read(s.base)).title,'Local title');
  assert.equal((await read(s.base)).safeMarginMm,12);
  assert.equal((await request(s.base,{title:'Changed',subtitle:legacy.subtitle},'/api/admin/branding')).status,200);
  assert.deepEqual((await read(s.base)).lighting3d,config);
  assert.equal((await request(s.base,{safeMarginMm:15,safeZoneColor:'#ab0123',safeZoneMessage:'Check',safeZoneSeconds:7},'/api/admin/print-safe-zone')).status,200);
  assert.deepEqual((await read(s.base)).lighting3d,config);
  s.db.setSetting('branding',JSON.stringify({...legacy,lighting3d:{mode:'broken',exposure:-5,keyIntensity:1.7}}));
  assert.deepEqual((await read(s.base)).lighting3d,{...DEFAULT_LIGHTING_3D,keyIntensity:1.7});
  assert.deepEqual(normalizeLighting3D(null),DEFAULT_LIGHTING_3D);
});

test('3D lighting settings roundtrip with selected catalog transfer; excluded settings unchanged',async t=>{
  const src=await startServer(),dst=await startServer();t.after(()=>{src.close();dst.close();});
  assert.equal((await request(src.base,config)).status,200);
  const original={...DEFAULT_LIGHTING_3D,fillIntensity:0.7};
  assert.equal((await request(dst.base,original)).status,200);
  const transfer='/api/admin/transfer';
  await fetch(src.base+'/api/admin/products',{method:'POST',headers,body:JSON.stringify({blank:true})});
  const exported=await fetch(src.base+transfer,{headers});assert.equal(exported.status,200);
  const sourceBytes=Buffer.from(await exported.arrayBuffer());
  const form=new FormData();form.set('action','import');form.set('file',new Blob([sourceBytes]),'lighting.cmlabs');
  const send=()=>fetch(dst.base+transfer,{method:'POST',headers:{'x-admin-token':TOKEN},body:form});
  assert.equal((await send()).status,200);
  assert.deepEqual((await read(dst.base)).lighting3d,original);
  form.set('settings','true');assert.equal((await send()).status,200);
  assert.deepEqual((await read(dst.base)).lighting3d,config);
  // Rebuild an actual format-v1 catalog with old lighting semantics, preserving the file bytes and hash.
  const len=sourceBytes.readUInt32LE(8),dataStart=12+len;
  const catalog=JSON.parse(sourceBytes.subarray(12,dataStart).toString('utf8'));
  const {schemaVersion,...legacyLighting}=config;
  catalog.branding.lighting3d={...legacyLighting,mode:'dynamic'};
  const json=Buffer.from(JSON.stringify(catalog)),header=Buffer.from(sourceBytes.subarray(0,12));
  header.writeUInt32LE(json.length,8);
  const payload=Buffer.concat([header,json,sourceBytes.subarray(dataStart,sourceBytes.length-32)]);
  const legacyFile=Buffer.concat([payload,createHash('sha256').update(payload).digest()]);
  form.set('file',new Blob([legacyFile]),'legacy-lighting.cmlabs');
  assert.equal((await send()).status,200);
  assert.deepEqual((await read(dst.base)).lighting3d,{...config,mode:'static'});
});