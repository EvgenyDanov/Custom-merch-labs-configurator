import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {diagnoseV4Roles,type V4RolesOptions} from '../../shared/screenV4Roles';
import type {V2Rgb} from '../../shared/screenV2Regions';
import type {V4TonalFamily} from '../../shared/screenV4Tonal';

const C=(r:number,g:number,b:number):V2Rgb=>[r,g,b];
const gray=(v:number)=>C(v,v,v),white=gray(255),black=gray(0),red=C(181,35,29),cream=C(247,238,218);
function fixture(w:number,h:number,fn:(x:number,y:number)=>[V2Rgb,number]){const data=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const [c,a]=fn(x,y);data.set([...c,a],4*(y*w+x));}return {data,w,h};}
const opts=(fabricHex:string,technology:V4RolesOptions['technology'],colors:V2Rgb[],extra:Partial<V4RolesOptions>={}):V4RolesOptions=>({fabricHex,technology,palette:colors.map(rgb=>({rgb})),...extra});
const estimate=(f:ReturnType<typeof fixture>,o:V4RolesOptions)=>diagnoseV4Roles(f.data,f.w,f.h,o);
const family=(a:V2Rgb,b:V2Rgb,whiteLike=true,substrateLike=false):V4TonalFamily=>({anchorIndices:[0,1],endpointRgbs:[a,b],candidateIndices:[2],witnessedIndices:[],incompleteIndices:[2],hue:'neutral',substrateLikeEndpoint:substrateLike,whiteLikeEndpoint:whiteLike,sourcePixels:1000,witnessedPixels:900,physicalRoleAmbiguous:true,localOnlyIndices:[2]});

test('visible white artwork on white cloth is a real counted source color, never a technical underbase',()=>{
  const f=fixture(64,48,(x,y)=>x>=8&&x<40&&y>=10&&y<37?[x<24?white:red,255]:[black,0]);
  const out=estimate(f,opts('#ffffff','plastisol',[white,red]));assert.equal(out.defaultPlan.forms,2);assert.equal(out.estimatedCount.default,2);
  assert.ok(out.white.sourceVisible&&out.white.independentlyObserved);assert.ok(out.defaultPlan.roles.some(r=>r.role==='visible-white'&&r.physicalForms===1));assert.ok(out.defaultPlan.roles.every(r=>!r.role.includes('underbase')));assert.equal(out.alternativePlans.length,0);
});
test('color/dark plastisol combines visible neutral white with the single technical base; cream stays an independent ink',()=>{
  const f=fixture(64,48,(x,y)=>x>=6&&x<58&&y>=8&&y<40?[x<22?white:x<42?cream:red,255]:[black,0]);
  for(const fabric of ['#191919','#d24a62','#fdfdfd']){const out=estimate(f,opts(fabric,'plastisol',[white,cream,red]));
    assert.equal(out.defaultPlan.forms,3);assert.equal(out.defaultPlan.roles.filter(r=>r.role==='underbase-visible-white').length,1);assert.deepEqual(out.defaultPlan.roles.find(r=>r.role==='underbase-visible-white')!.paletteIndices,[0]);assert.ok(out.defaultPlan.roles.some(r=>r.role==='ink'&&r.paletteIndices[0]===1));assert.ok(!out.defaultPlan.roles.some(r=>r.role==='visible-white'));}
});
test('dark plastisol underbase exists by rule even without visible white; no top-white is invented from tonal white-like RGB',()=>{
  const f=fixture(80,48,(x,y)=>x>=8&&x<72&&y>=6&&y<42?[gray(Math.round(42+198*(x-8)/63)),255]:[black,0]);
  const o=opts('#191919','plastisol',[gray(80),gray(160)],{tonalFamilies:[family(gray(42),gray(240),true)]});
  const out=estimate(f,o);assert.equal(out.defaultPlan.forms,3);assert.equal(out.defaultPlan.roles.filter(r=>r.role==='underbase').length,1);assert.equal(out.white.sourceVisible,false);assert.equal(out.alternativePlans.some(p=>p.id==='separate-top-white'),false);assert.ok(out.roleAmbiguities.includes('tonal-white-not-proven'));assert.deepEqual(out.neutralPaletteIndices,[0,1]);
});
test('grayscale tone family does not force additional or virtual gray inks on white or dark fabric',()=>{
  const f=fixture(100,50,(x,y)=>[gray(Math.round(20+210*x/99)),255]);const colors=[gray(70),gray(150)];
  for(const [fabric,count] of [['#ffffff',2],['#191919',3]] as const){const out=estimate(f,opts(fabric,'plastisol',colors,{tonalFamilies:[family(gray(20),gray(230),false,true)]}));assert.equal(out.defaultPlan.forms,count);assert.equal(out.estimatedCount.max,count);assert.ok(out.roleAmbiguities.includes('tonal-gray-plates'));assert.equal(out.defaultPlan.roles.filter(r=>r.role==='ink').length,2);}
});
test('discharge has no automatic underbase; actual white/light artwork remains a source role, dye response ambiguous',()=>{
  const f=fixture(48,48,(x,y)=>x>=6&&x<42&&y>=6&&y<42?[x<24?white:gray(140),255]:[black,0]);
  const out=estimate(f,opts('#1b1b1b','discharge',[white,gray(140)]));assert.equal(out.defaultPlan.forms,2);assert.ok(out.defaultPlan.roles.some(r=>r.role==='discharge-light'));assert.ok(out.defaultPlan.roles.every(r=>!r.role.includes('underbase')));assert.ok(out.roleAmbiguities.includes('discharge-dye-dependent'));assert.ok(out.defaultPlan.requiresPrintDecision);assert.equal(out.alternativePlans.length,0);
});
test('water on white has no automatic underbase, actual white remains a counted visible color',()=>{
  const f=fixture(48,48,(x,y)=>[x<24?white:red,255]),out=estimate(f,opts('#ffffff','water',[white,red]));assert.equal(out.defaultPlan.forms,2);assert.ok(out.defaultPlan.roles.some(r=>r.role==='visible-white'));assert.ok(out.defaultPlan.roles.every(r=>!r.role.includes('underbase')));
});
test('opaque black artwork on dark cloth is retained even when exactly matching known fabric RGB',()=>{
  const f=fixture(64,48,(x,y)=>x>=8&&x<56&&y>=8&&y<40?[x<30?black:red,255]:[white,0]);
  const out=estimate(f,opts('#000000','plastisol',[black,red]));assert.equal(out.defaultPlan.forms,3);assert.ok(out.defaultPlan.roles.some(r=>r.role==='ink'&&r.paletteIndices[0]===0));assert.equal(out.blackMatte.frameMatteObserved,false);assert.equal(out.alternativePlans.some(r=>r.id==='matte-as-fabric'),false);assert.ok(out.roleAmbiguities.includes('fabric-colored-source'));
});
test('border-connected opaque black matte on black cloth is only a conditional knockout alternative; default retains the black ink',()=>{
  const f=fixture(80,64,(x,y)=>x>=20&&x<60&&y>=20&&y<46?[red,255]:[black,255]);
  const out=estimate(f,opts('#191919','plastisol',[black,red]));assert.equal(out.defaultPlan.forms,3);assert.ok(out.blackMatte.frameMatteObserved);assert.ok(out.blackMatte.fabricPlausiblyMatches);assert.equal(out.blackMatte.outsideMatteBlackPixels,0);assert.equal(out.blackMatte.possibleConnectedLinePixels,0);assert.ok(out.blackMatte.knockoutAlternativeSupported);
  const alt=out.alternativePlans.find(p=>p.id==='matte-as-fabric');assert.ok(alt);assert.equal(alt.forms,2);assert.ok(alt.conditional&&alt.requiresPrintDecision);assert.deepEqual(out.estimatedCount,{default:3,min:2,max:3});assert.equal(out.physicalInkCountCertified,false);
});
test('matte cannot erase an independent black outline or separate black spot within an opaque colored patch',()=>{
  const f=fixture(80,64,(x,y)=>x>=12&&x<68&&y>=10&&y<54?[x>=36&&x<40&&y>=20&&y<44?black:red,255]:[black,255]);
  const out=estimate(f,opts('#191919','plastisol',[black,red]));assert.ok(out.blackMatte.frameMatteObserved);assert.ok(out.blackMatte.outsideMatteOpaqueBlackPixels>0);assert.ok(!out.blackMatte.knockoutAlternativeSupported);assert.equal(out.alternativePlans.some(p=>p.id==='matte-as-fabric'),false);assert.equal(out.defaultPlan.forms,3);
});
test('a narrow black stripe connected to the matte still blocks full black knockout',()=>{
  const f=fixture(80,64,(x,y)=>x>=12&&x<68&&y>=10&&y<54?[x>=38&&x<40?black:red,255]:[black,255]);
  const out=estimate(f,opts('#000000','plastisol',[black,red]));assert.ok(out.blackMatte.frameMatteObserved);assert.equal(out.blackMatte.outsideMatteOpaqueBlackPixels,0);assert.ok(out.blackMatte.possibleConnectedLinePixels>0);assert.ok(!out.blackMatte.knockoutAlternativeSupported);assert.equal(out.defaultPlan.forms,3);
});
test('black matte on colored or white cloth cannot even conditionally be treated as matching substrate',()=>{
  const f=fixture(80,64,(x,y)=>x>=20&&x<60&&y>=20&&y<46?[red,255]:[black,255]);
  for(const fabric of ['#ffffff','#123e60','#a73825']){const out=estimate(f,opts(fabric,'plastisol',[black,red]));assert.ok(out.blackMatte.frameMatteObserved);assert.ok(!out.blackMatte.fabricPlausiblyMatches);assert.ok(out.alternativePlans.every(p=>p.id!=='matte-as-fabric'));}
});
test('embedded visible white makes a separate top-white operation plausible on dark plastisol only; default stays combined',()=>{
  const f=fixture(80,64,(x,y)=>x>=8&&x<72&&y>=8&&y<56?[x>=31&&x<49&&y>=25&&y<39?white:red,255]:[black,0]);
  const out=estimate(f,opts('#191919','plastisol',[red,white]));assert.equal(out.defaultPlan.forms,2);assert.ok(out.white.embeddedComponentCount>0);assert.ok(out.roleAmbiguities.includes('white-layer-order'));assert.ok(out.defaultPlan.roles.some(r=>r.role==='underbase-visible-white'));
  const alt=out.alternativePlans.find(p=>p.id==='separate-top-white');assert.ok(alt);assert.equal(alt.forms,3);assert.ok(alt.conditional&&alt.requiresPrintDecision);assert.ok(alt.roles.some(r=>r.role==='top-white'));assert.deepEqual(out.estimatedCount,{default:2,min:2,max:3});
  assert.equal(estimate(f,opts('#191919','discharge',[red,white])).alternativePlans.some(p=>p.id==='separate-top-white'),false);
});
test('actual tiny independent white missing from the source palette can be witnessed, without inventing white from hidden alpha',()=>{
  const f=fixture(32,32,(x,y)=>[x===15&&y===16?white:red,255]);
  const out=estimate(f,opts('#ffffff','plastisol',[red]));assert.ok(out.white.independentlyObserved);assert.ok(out.roleAmbiguities.includes('source-white-not-in-palette'));assert.equal(out.defaultPlan.forms,2);assert.ok(out.defaultPlan.roles.some(r=>r.role==='visible-white'&&r.paletteIndices.length===0));
  const g=fixture(32,32,(x,y)=>x===15&&y===16?[white,0]:[red,255]),other=estimate(g,opts('#ffffff','plastisol',[red]));assert.equal(other.white.sourceVisible,false);assert.equal(other.defaultPlan.forms,1);
});
test('white-only visible artwork remains white even if no palette white candidate was supplied',()=>{
  const f=fixture(32,32,()=>[white,255]);assert.equal(estimate(f,opts('#ffffff','plastisol',[])).defaultPlan.forms,1);assert.equal(estimate(f,opts('#191919','plastisol',[])).defaultPlan.forms,1);
});
test('explicit process mode has no fabricated physical count or CMYK channel count',()=>{
  const f=fixture(32,32,(x,y)=>[C(x*7,y*7,((x+y)%16)*15),255]),out=estimate(f,opts('#191919','plastisol',[red,white,gray(80)],{style:'process'}));
  assert.equal(out.defaultPlan.forms,null);assert.deepEqual(out.estimatedCount,{default:null,min:null,max:null});assert.ok(out.roleAmbiguities.includes('process-unknown-plates'));assert.equal(out.alternativePlans.length,0);
});
test('an empty visible-color palette does not yield a fake zero-form estimate for real artwork; budget and invalid input explicit',()=>{
  const f=fixture(48,48,()=>[red,255]);assert.equal(estimate(f,opts('#ffffff','plastisol',[])).defaultPlan.forms,null);
  const out=estimate(f,opts('#ffffff','plastisol',[red],{maxWork:100}));assert.equal(out.reason,'work-limit');assert.deepEqual(out.estimatedCount,{default:null,min:null,max:null});
  assert.equal(diagnoseV4Roles(f.data,0,f.h,opts('#ffffff','plastisol',[red])).reason,'invalid-input');
  const transparent=fixture(48,48,()=>[white,0]);assert.equal(estimate(transparent,opts('#191919','plastisol',[white])).defaultPlan.forms,0);
});

test('only the brightest observed white merges with the base, while an independently supplied near-white shade survives',()=>{
  const w=60,h=42,near=gray(248),f=fixture(w,h,(x,y)=>x>=8&&x<52&&y>=6&&y<36?[x<20?near:x<35?white:red,255]:[black,0]);
  const out=estimate(f,opts('#191919','plastisol',[near,white,red]));assert.equal(out.defaultPlan.forms,3);assert.deepEqual(out.defaultPlan.roles.find(r=>r.role==='underbase-visible-white')!.paletteIndices,[1]);assert.ok(out.defaultPlan.roles.some(r=>r.role==='ink'&&r.paletteIndices[0]===0));
  const g=fixture(w,h,(x,y)=>x>=8&&x<52&&y>=6&&y<36?[x<35?white:red,255]:[black,0]);
  const unmatched=estimate(g,opts('#191919','plastisol',[near,red]));assert.ok(unmatched.roleAmbiguities.includes('palette-white-unobserved'));assert.ok(unmatched.roleAmbiguities.includes('source-white-not-in-palette'));
  assert.deepEqual(unmatched.defaultPlan.roles.find(r=>r.role==='underbase-visible-white')!.paletteIndices,[]);assert.ok(unmatched.defaultPlan.roles.some(r=>r.role==='ink'&&r.paletteIndices[0]===0));
});

test('strong white witness distinguishes a coherent line from a one-sided light halo and an isolated plausible white point',()=>{
  const line=fixture(48,40,(x,y)=>[x===24&&y>=8&&y<32?white:red,255]),l=estimate(line,opts('#ffffff','plastisol',[red]));assert.ok(l.white.independentlyObserved&&l.white.strongArtworkWitness&&l.white.coherentArtworkPixels>=20);
  const halo=fixture(48,40,(x,y)=>[x===24&&y>=8&&y<32?white:x>24?gray(238):gray(25),255]),h=estimate(halo,opts('#ffffff','plastisol',[gray(238),gray(25)]));assert.ok(h.white.sourceVisible);assert.equal(h.white.strongArtworkWitness,false);assert.equal(h.white.independentlyObserved,false);
  const tiny=fixture(48,40,(x,y)=>[x===24&&y===20?white:red,255]),t=estimate(tiny,opts('#ffffff','plastisol',[red]));assert.ok(t.white.independentlyObserved);assert.equal(t.white.strongArtworkWitness,false);assert.equal(t.white.isolatedPointWitnesses,1);
});

test('actual low-quality JPEG overshoot from an authored two-gray graphic is not strong white artwork evidence',async()=>{
  const w=120,h=96;let overshootCases=0,coherentArtifactCases=0;
  for(const light of [230,238,244,246])for(const quality of [12,20,35,60]){
    const canvas=createCanvas(w,h),ctx=canvas.getContext('2d'),im=ctx.createImageData(w,h);
    // There are exactly TWO authored colors, none white. A slanted boundary
    // and isolated gray stipple create realistic codec ringing/clipping.
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const v=((x>15+Math.round(y/7)&&x<100-Math.round(y/9)&&y>12&&y<83)||((x+y*2)%17===0))?light:24;
      im.data.set([v,v,v,255],(y*w+x)*4);
    }
    ctx.putImageData(im,0,0);const decoded=await loadImage(canvas.encodeSync('jpeg',quality));ctx.drawImage(decoded,0,0);
    const d=ctx.getImageData(0,0,w,h).data,out=diagnoseV4Roles(d,w,h,opts('#ffffff','plastisol',[gray(light),gray(24)]));
    if(out.white.sourceVisible)overshootCases++;if(out.white.coherentArtworkPixels>0)coherentArtifactCases++;
    assert.equal(out.white.strongArtworkWitness,false,`Decoded JPEG white overshoot ${light}/${quality} is not clean independent art`);
  }
  assert.ok(overshootCases>=8);assert.ok(coherentArtifactCases>=1);
});
