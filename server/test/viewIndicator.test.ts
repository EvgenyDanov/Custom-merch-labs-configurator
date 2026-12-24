import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orientationForYaw, projectViewPoint } from '../../web/src/viewIndicator';

test('3D indicator: canonical front, back and both sides follow the camera', () => {
  for (const [yaw, sector] of [[0,'front'],[Math.PI/2,'right'],[Math.PI,'back'],[-Math.PI/2,'left'],[2*Math.PI,'front']] as const)
    assert.equal(orientationForYaw(yaw).sector,sector);
});

test('3D indicator: face turns continuously and vanishes behind the head', () => {
  const face=[0,13,7] as const;
  assert.ok(projectViewPoint(face,0).depth>0);
  assert.ok(projectViewPoint(face,Math.PI).depth<0);
  assert.ok(projectViewPoint(face,Math.PI/2).x<36);
  assert.ok(projectViewPoint(face,-Math.PI/2).x>36);
  assert.ok(Math.abs(projectViewPoint(face,2*Math.PI).x-projectViewPoint(face,0).x)<1e-10);
  const left=[-7,25,0] as const,right=[7,25,0] as const;
  assert.ok(projectViewPoint(right,Math.PI/2).depth>projectViewPoint(left,Math.PI/2).depth);
});
