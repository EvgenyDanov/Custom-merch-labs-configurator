import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {AddressInfo} from 'node:net';
import {once} from 'node:events';
import * as THREE from 'three';
import {StudioLighting} from '../../web/src/studioLighting';
import {DEFAULT_LIGHTING_3D, normalizeLighting3D, STATIC_LIGHTING_3D} from '../../shared/lighting3d';
import {defaultBranding} from '../../shared/branding';
import {createApp} from '../app';

test('3D lighting: dynamic camera rotation changes directions and static restores the original studio exactly',()=>{
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const lights=new StudioLighting(scene);
  function face(x:number,y:number,z:number){
    camera.position.set(x,y,z);camera.lookAt(0,0,0);lights.syncCamera(camera);scene.updateMatrixWorld(true);
    return lights.key.getWorldPosition(new THREE.Vector3()).toArray();
  }
  assert.deepEqual(face(0,0,100),[60,90,120]);
  const back=face(0,0,-100);
  assert.ok(Math.abs(back[0]+60)<1e-8 && Math.abs(back[1]-90)<1e-8 && Math.abs(back[2]+120)<1e-8);
  assert.ok(Math.abs(scene.environmentRotation.y)>0.01 || Math.abs(scene.environmentRotation.x)>0.01);
  const side=face(100,0,0);
  assert.ok(Math.abs(side[0]-120)<1e-8 && Math.abs(side[2]+60)<1e-8);
  const customized={...DEFAULT_LIGHTING_3D,keyIntensity:2,fillIntensity:0.2,rimIntensity:1.55,
    ambientIntensity:0.35,environmentIntensity:0.55,exposure:1.1,angle:20,elevation:-10};
  assert.equal(lights.configure(customized),1.1);
  assert.equal(lights.key.intensity,2);
  assert.equal(lights.fill.intensity,0.2);
  assert.equal(lights.rim.intensity,1.55);
  assert.equal(lights.hemisphere.intensity,0.35);
  assert.equal(scene.environmentIntensity,0.55);
  assert.notDeepEqual(face(0,0,100),[60,90,120]);
  lights.configure({...DEFAULT_LIGHTING_3D,elevation:15});
  assert.ok(face(0,0,100)[1]>90,'positive elevation lifts the main lamp');
  assert.equal(lights.configure({...customized,mode:'static'}),STATIC_LIGHTING_3D.exposure);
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
  for(const payload of [{...config,mode:'other'},{...config,keyIntensity:3.01},{...config,fillIntensity:-0.1},{...config,exposure:'0.73'},
    {...config,angle:46},{...config,elevation:-26},{...config,environmentIntensity:null},{...config,extra:1},{mode:'dynamic'}])
    assert.equal((await request(s.base,payload)).status,400,JSON.stringify(payload));
  assert.deepEqual((await read(s.base)).lighting3d,DEFAULT_LIGHTING_3D);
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
  const form=new FormData();form.set('action','import');form.set('file',new Blob([await exported.arrayBuffer()]),'lighting.cmlabs');
  const send=()=>fetch(dst.base+transfer,{method:'POST',headers:{'x-admin-token':TOKEN},body:form});
  assert.equal((await send()).status,200);
  assert.deepEqual((await read(dst.base)).lighting3d,original);
  form.set('settings','true');assert.equal((await send()).status,200);
  assert.deepEqual((await read(dst.base)).lighting3d,config);
});