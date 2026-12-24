import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SafeZonePulse } from '../../web/src/safeZonePulse';

test('Предупреждение плавно появляется, держится 5 секунд и гаснет без повторного срабатывания',()=>{
  const pulse=new SafeZonePulse();
  assert.equal(pulse.update(['a'],0,5),true);
  assert.equal(pulse.opacity(0),0);
  assert.ok(pulse.opacity(100)>0 && pulse.opacity(100)<1);
  assert.equal(pulse.opacity(300),1);
  assert.equal(pulse.nextWake(300),4700);
  assert.equal(pulse.update(['a'],4500,5),false);
  assert.equal(pulse.opacity(4900),1);
  assert.ok(pulse.opacity(5150)>0 && pulse.opacity(5150)<1);
  assert.equal(pulse.opacity(5400),0);
  assert.equal(pulse.nextWake(5400),Infinity);
  assert.equal(pulse.update(['a'],6000,5),false);
  assert.equal(pulse.opacity(6000),0);
  assert.equal(pulse.update([],6100,5),false);
  assert.equal(pulse.update(['a'],6200,5),true);
  assert.equal(pulse.opacity(6500),1);
});

test('При выходе из зоны предупреждение плавно исчезает, а новое пересечение продлевает показ',()=>{
  const pulse=new SafeZonePulse();
  pulse.update(['a'],100,2);
  assert.equal(pulse.opacity(400),1);
  pulse.update([],500,2);
  assert.ok(pulse.opacity(660)>0 && pulse.opacity(660)<1);
  assert.equal(pulse.opacity(900),0);
  pulse.update(['a'],1000,2);
  pulse.update(['a','b'],2000,2);
  assert.equal(pulse.opacity(2000),1);
  assert.equal(pulse.opacity(3999),1);
  assert.equal(pulse.opacity(4400),0);
});

test('При уменьшении движения используется показ без анимации, а таймер сохраняется',()=>{
  const pulse=new SafeZonePulse();
  pulse.update(['a'],100,1,true);
  assert.equal(pulse.opacity(100,true),1);
  assert.equal(pulse.nextWake(200,true),900);
  assert.equal(pulse.opacity(1100,true),0);
  assert.equal(pulse.nextWake(1100,true),Infinity);
});
