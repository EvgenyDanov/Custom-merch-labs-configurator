import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makePuffGeometry, puffHeightField, samplePuffHeight, PUFF_MAX_HEIGHT_MM } from '../../web/src/puffGeometry';

const field=(w=128,h=128)=>{
  const data=new Uint8Array(w*h*4);
  for(let y=24;y<h-24;y++)for(let x=24;x<w-24;x++)if(!(x>48&&x<80&&y>48&&y<80))data[(y*w+x)*4+3]=170;
  return {data,w,h};
};
test('physical puff height follows alpha, rounded shoulders and holes without altering original mask',()=>{
  const {w,h,data}=field(),source=data.slice(),height=puffHeightField(data,w,h,1)!;
  assert.ok(height);
  const at=(x:number,y:number)=>samplePuffHeight(height,(x+.5)/w,(y+.5)/h);
  assert.equal(at(8,8),0);assert.equal(at(64,64),0);
  assert.ok(at(24,40)>0&&at(24,40)<at(27,40));
  assert.ok(Math.abs(at(32,40)-170/255*PUFF_MAX_HEIGHT_MM)<1e-6);
  assert.equal(at(32,40),at(95,40));assert.deepEqual(data,source);
  assert.equal(puffHeightField(new Uint8Array(4*w*h),w,h,1),undefined);
});
test('coarse static surface gains true raised vertices, preserved holes and exact original geometry',()=>{
  const original=new THREE.PlaneGeometry(128,128),before=Array.from(original.getAttribute('position').array);
  const {w,h,data}=field(),height=puffHeightField(data,w,h,1)!;
  const raised=makePuffGeometry(original,height,{width:128,height:128},32000)!;
  const uv=raised.getAttribute('uv'),pos=raised.getAttribute('position');
  let raisedCount=0,flatCount=0,edgeCount=0;
  for(let i=0;i<pos.count;i++){
    const expected=samplePuffHeight(height,uv.getX(i),uv.getY(i));
    assert.ok(Math.abs(pos.getZ(i)-expected)<1e-4);
    if(expected>3)raisedCount++;
    if(uv.getX(i)>.45&&uv.getX(i)<.55&&uv.getY(i)>.45&&uv.getY(i)<.55){assert.equal(pos.getZ(i),0);flatCount++;}
    if(expected>0&&expected<2)edgeCount++;
  }
  assert.ok(raisedCount>100&&flatCount>30&&edgeCount>10);
  assert.ok(raised.index!.count/3<=original.index!.count/3+32000);
  assert.deepEqual(Array.from(original.getAttribute('position').array),before);
  assert.ok(raised.boundingBox!.max.z>3);
  raised.dispose();original.dispose();
});
test('budget applies to extra geometry, including zero-budget dense input; degenerate UVs never inflate seams',()=>{
  const original=new THREE.PlaneGeometry(.128,.128,32,32),{w,h,data}=field(),height=puffHeightField(data,w,h,1)!;
  const raised=makePuffGeometry(original,height,{width:128,height:128},0)!;
  assert.equal(raised.index!.count,original.index!.count);
  assert.ok(raised.boundingBox!.max.z>0&&raised.boundingBox!.max.z<.0055);
  const uv=original.getAttribute('uv');for(let i=0;i<uv.count;i++)uv.setXY(i,.25,.25);
  assert.equal(makePuffGeometry(original,height,{width:128,height:128},1000),undefined);
  raised.dispose();original.dispose();
});
test('common subdivided triangle edge has identical positions even when winding differs',()=>{
  const original=new THREE.PlaneGeometry(128,128),{w,h,data}=field(),height=puffHeightField(data,w,h,1)!;
  const raised=makePuffGeometry(original,height,{width:128,height:128},4000)!;
  const positions=raised.getAttribute('position'),uv=raised.getAttribute('uv'),seen=new Map<string,number[]>();let duplicates=0;
  for(let i=4;i<positions.count;i++){
    const key=[uv.getX(i),uv.getY(i)].map(x=>x.toFixed(5)).join(',');
    const p=[positions.getX(i),positions.getY(i),positions.getZ(i)];
    if(seen.has(key)){duplicates++;assert.deepEqual(p.map(x=>+x.toFixed(4)),seen.get(key)!.map(x=>+x.toFixed(4)));}
    else seen.set(key,p);
  }
  assert.ok(duplicates>10);raised.dispose();original.dispose();
});
