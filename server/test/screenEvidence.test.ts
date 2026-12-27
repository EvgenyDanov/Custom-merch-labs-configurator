import {test} from 'node:test';
import assert from 'node:assert/strict';
import {screenRescueConsistent,screenSamplesAgree,screenProtectedSpotsFit} from '../../shared/screenEvidence';
import type {ScreenAnalysis,ScreenInk} from '../../shared/screenAnalysis';
const ink=(hex:string,tonalRole?:ScreenInk['tonalRole']):ScreenInk=>({sourceHex:hex,hex,name:hex,role:'ink',coverage:25,matchPercent:100,deltaE:0,...(tonalRole?{tonalRole}:{})});
const base={...ink('#ffffff'),role:'underbase' as const,coverage:100};
const analysis=(...inks:ScreenInk[]):ScreenAnalysis=>({status:'ok',inks});
test('independent source samplings agree on physical roles, not exact Pantone names or order',()=>{
  const a=analysis(base,ink('#00a752','main'),ink('#004624','shadow'),ink('#2c2c2c','neutral'));
  const b=analysis(base,ink('#303030','neutral'),ink('#00a459','main'),ink('#004a28','shadow'));
  assert.equal(screenSamplesAgree(a,b),true);
  assert.equal(screenSamplesAgree(a,analysis(base,ink('#00a752','main'),ink('#00a752','main'),ink('#2c2c2c','neutral'))),false);
  assert.equal(screenSamplesAgree(a,analysis(ink('#00a752','main'),ink('#004624','shadow'),ink('#2c2c2c','neutral'),ink('#ffffff'))),false);
});
test('fallback preserves distinct chromatic accents and independent flat swatches',()=>{
  const other=analysis(base,ink('#9659bd','main'),ink('#443260','shadow'),ink('#303030','neutral'));
  const primary:ScreenAnalysis={status:'manual',resampleEligible:true,inks:[base,ink('#a676cf'),ink('#78539c'),ink('#221e26'),ink('#d0d0d0')]};
  assert.equal(screenRescueConsistent(primary,other),true);
  assert.equal(screenRescueConsistent({...primary,inks:[...primary.inks,{...ink('#00f900'),coverage:.001}]},other),false);
  assert.equal(screenRescueConsistent(primary,other,['#ffffff']),false);
  assert.equal(screenRescueConsistent(primary,other,['#303030']),true);
  assert.equal(screenRescueConsistent({...primary,resampleEligible:false},other),false);
  assert.equal(screenProtectedSpotsFit(other,['#303030','#343434']),false);
});
