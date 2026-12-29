import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {screenTonalRoleDensity as d,buildScreenTonalRoleDiagnostic as build,type ScreenTonalRoleGate,type ScreenTonalCurveRole,type ScreenTonalRoleControls} from '../../shared/screenTonalRoleCurves';
const light={recipe:'light-neutral'} as const,dark={recipe:'dark-neutral'} as const;
const curve=(k:ScreenTonalCurveRole,o:ScreenTonalRoleControls)=>Array.from({length:256},(_,i)=>d(k,i/255,o));
const monotone=(x:number[],direction:number)=>x.slice(1).every((v,i)=>direction*(v-x[i])>=-1e-10);
const gate:ScreenTonalRoleGate={status:'quality-preferred',phenotype:'broad-neutral-tone',physicalInkCountCertified:false,evidence:{neutralCoverage:1,opaqueCoverage:1,toneBands:16,graySpan:160,textureCoverage:.5,texturedTiles:16,significantTiles:16,coarseStructureCoverage:.5,coarseToFineVariation:1,rawPigmentBands:16}};
test('black, white monotone bounded; independent midtone humps; dark K attenuation',()=>{
  assert.equal(curve('black',light)[0],1);assert.equal(curve('black',light)[255],0);
  assert(monotone(curve('black',light),-1));assert(monotone(curve('black',dark),-1));
  assert(monotone(curve('white-base',dark),1));assert.equal(d('white-base',0,dark),0);
  assert(d('white-base',1,dark)>.99);assert.equal(d('white-base',.6,light),0);
  for(const k of ['light-midtone','dark-gray'] as const){
    const c=curve(k,light),i=c.indexOf(Math.max(...c));assert(i>15&&i<245);assert(monotone(c.slice(0,i+1),1));assert(monotone(c.slice(i),-1));
  }
  assert(d('black',.3,dark)<d('black',.3,light));assert(d('dark-gray',.35,light)+d('light-midtone',.35,light)+d('black',.35,light)>1);
  assert.equal(d('black',.5,{recipe:'light-neutral',levels:{black:{strength:.5}}}),d('black',.5,light)*.5);
});
function scene(w=160,h=144){const data=new Uint8Array(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=4*(y*w+x);const g=Math.round(255*(.45+.2*Math.sin(x*.15)+.15*Math.sin(y*.16)));data.set([g,g,g,255],i);}return data;}
test('diagnostic overlap & role order, no physical certification, alpha/foreground only',()=>{
  const w=160,h=144,data=scene(w,h),before=data.slice(),fg=new Uint8Array(w*h).fill(255);
  // Hidden RGB arbitrary, verified foreground removes exactly one other pixel.
  data.set([7,230,99,0],0);data.set([0,0,0,255],4);data.set([95,95,95,128],8);fg[3]=0;
  const out=build(data,w,h,{controls:dark,quality:gate,fabricHex:'#000000',verifiedForeground:fg,includeMasks:true});
  assert.equal(out.status,'diagnostic');if(out.status!=='diagnostic')return;
  assert.deepEqual(out.roles.map(v=>v.role),['white-base','light-midtone','dark-gray','black']);
  assert.equal(out.physicalInkCountCertified,false);assert.equal(out.productionPlateCertified,false);assert.equal(out.roleOrderIsPressOrder,false);
  assert(out.illustrativeOverlapOver10>.20);assert(out.roles.every(r=>r.diagnosticMask?.[0]===0&&r.diagnosticMask?.[3]===0));
  assert.equal(out.roles.find(r=>r.role==='black')!.diagnosticMask![1],255); // no implicit black knockout
  assert.equal(out.roles.find(r=>r.role==='dark-gray')!.diagnosticMask![2],Math.round(128*d('dark-gray',95/255,dark)));
  const snapshot=data.slice();
  const lightOut=build(data,w,h,{controls:light,quality:gate,fabricHex:'#ffffff'});
  assert.equal(lightOut.status,'diagnostic');if(lightOut.status==='diagnostic'){assert.equal(lightOut.roles.length,3);assert(lightOut.roles.every(r=>r.diagnosticMask===undefined));}
  assert.deepEqual(data,snapshot);
  assert.equal(build(data,w,h,{controls:dark,quality:gate,fabricHex:'#ffffff'}).status,'not-applicable');
  assert.equal(build(data,w,h,{controls:dark,quality:gate,fabricHex:'#000000',verifiedForeground:new Uint8Array(4)}).status,'not-applicable');
});
test('refuse unsupported source/gate/authorial transparent material',()=>{
  const w=160,h=144,data=scene(w,h);
  assert.equal(build(data,w,h,{controls:light,quality:{...gate,status:'ambiguous'},fabricHex:'#ffffff'}).status,'not-applicable');
  const flat=new Uint8Array(data.length).fill(255);assert.equal(build(flat,w,h,{controls:light,quality:gate,fabricHex:'#ffffff'}).status,'not-applicable');
  for(let i=0;i<data.length;i+=4){data[i]=0;data[i+1]=0;data[i+2]=0;data[i+3]=(i>>2)%255;}
  assert.equal(build(data,w,h,{controls:light,quality:gate,fabricHex:'#ffffff'}).status,'not-applicable');
});
test('held-out native public PSD role-shape regression (private fixtures, no vendor code)',{skip:!process.env.TONAL_ROLE_PRIVATE_CASES},()=>{
  const rows=JSON.parse(fs.readFileSync(process.env.TONAL_ROLE_PRIVATE_CASES!,'utf8'));
  for(const row of rows){
    for(let j=0;j<row.roles.length;j++){
      const role=row.roles[j] as ScreenTonalCurveRole,controls={recipe:row.recipe} as ScreenTonalRoleControls;
      let abs=0;for(let i=0;i<row.tone.length;i++)abs+=Math.abs(d(role,row.tone[i]/255,controls)*255-row.actual[i][j]);
      const mae=abs/row.tone.length;
      assert(mae<3.0,`${row.name}/${role}: MAE ${mae}`);console.log(row.name,role,mae.toFixed(3));
    }
  }
});
