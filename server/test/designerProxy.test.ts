import {test} from 'node:test';
import assert from 'node:assert/strict';
import {alphaRegistration,createDesignerProxy,proxyDesignerMask,digitalAssignmentMasks} from '../../deploy/lib/designerProxy';
import type {ScreenAnalysis} from '../../shared/screenAnalysis';
import type {V2Reconstruction} from '../../shared/screenV2Reconstruction';
test('designer proxy registers source and film by identical alpha crop, no center stretching or second alpha',()=>{
  const w=6,h=4,rgba=new Uint8ClampedArray(w*h*4),mask=new Uint8Array(w*h);
  for(let y=1;y<3;y++)for(let x=2;x<4;x++){let p=y*w+x;rgba.set([255,0,0,128],p*4);mask[p]=128;}
  assert.deepEqual(alphaRegistration(rgba,w,h),{x:2,y:1,width:2,height:2,sourceWidth:6,sourceHeight:4});
  const p=createDesignerProxy(rgba,w,h,4,'nearest');const m=proxyDesignerMask(mask,p.registration,p.width,p.height);
  assert.equal(p.width,4);assert.equal(p.height,4);assert.ok(m.every(v=>v===128));assert.ok(p.rgba.every((v,i)=>i%4!==3||v===128));
  assert.throws(()=>proxyDesignerMask(mask.subarray(0,3),p.registration,p.width,p.height));
});
test('area coverage from mask uses linear density and actual registration',()=>{
  const mask=Uint8Array.of(255,0,0,0);assert.deepEqual(proxyDesignerMask(mask,{x:0,y:0,width:2,height:2,sourceWidth:2,sourceHeight:2},1,1),Uint8Array.of(64));
});
test('digital assignment preserves source roles without fabricating underbase or normalizing physical masks',()=>{
  const proxy={rgba:Uint8ClampedArray.of(255,0,0,128,100,100,100,255),width:2,height:1,registration:{x:0,y:0,width:2,height:1,sourceWidth:2,sourceHeight:1},sample:'nearest' as const};
  const ink=(role:'ink'|'underbase',sourceHex:string)=>({role,sourceHex,hex:sourceHex,name:sourceHex,coverage:50,deltaE:0,matchPercent:100});
  const a:ScreenAnalysis={status:'ok',inks:[ink('underbase','#ffffff'),ink('ink','#ff0000'),ink('ink','#0000ff')]};
  const proof={accepted:true,palette:[{rgb:[255,0,0]},{rgb:[0,0,255]}],masks:{primary:Int16Array.of(0,0),secondary:Int16Array.of(-1,1),mix:Uint8Array.of(0,128),background:[255,255,255]}} as unknown as V2Reconstruction;
  const result=digitalAssignmentMasks(a,proof,proxy);assert.equal(result.has(0),false);assert.deepEqual(result.get(1),Uint8Array.of(128,127));assert.deepEqual(result.get(2),Uint8Array.of(0,128));
});
