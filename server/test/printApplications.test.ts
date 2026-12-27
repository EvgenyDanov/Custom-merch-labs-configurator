import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Layer,Project} from '../../shared/types';
import {layerApplication,hasScreenLayers,screenFabricTone,screenTechnologyAllowed,printApplicationConflict} from '../../shared/printApplications';
const layer=(id:string,application?:Layer['application'],visible=true):Layer=>({id,pieceId:'front',type:'text',text:'x',cx:30,cy:40,width:10,height:20,rotation:0,visible,application});
const project=(layers:Layer[],color='#ffffff',technique='ДТФ',screenPrinting?:Project['screenPrinting'])=>({layers,color,technique,screenPrinting});
test('legacy and explicit choices retain individual ink and effect assignments',()=>{
 const p=project([layer('a'),layer('b',{technique:'dtf'}),layer('c',{technique:'screen',technology:'plastisol',effects:['puff','foil','puff']})],'#ffffff','Шелкография',{pieces:{front:{technology:'water',effects:['gel']}}});
 assert.deepEqual(layerApplication(p,p.layers[0]),{technique:'screen',technology:'water',effects:['gel']});
 assert.deepEqual(layerApplication(p,p.layers[1]),{technique:'dtf'});
 assert.deepEqual(layerApplication(p,p.layers[2]),{technique:'screen',technology:'plastisol',effects:['foil','puff']});
 assert.equal(hasScreenLayers(p),true);assert.equal(hasScreenLayers(project([layer('a')])),false);
 assert.equal(hasScreenLayers(project([layer('a',{technique:'screen',technology:'plastisol'},false)])),true);
});
test('water only light, discharge only dark; midpoint and unknown are not approved',()=>{
 for(const c of ['#ffffff','#f0e2d0','#dddddd']){assert.equal(screenFabricTone(c),'light');assert.equal(screenTechnologyAllowed('water',c),true);assert.equal(screenTechnologyAllowed('discharge',c),false);}
 for(const c of ['#000000','#191919','#171d46']){assert.equal(screenFabricTone(c),'dark');assert.equal(screenTechnologyAllowed('water',c),false);assert.equal(screenTechnologyAllowed('discharge',c),true);}
 assert.equal(screenFabricTone('#999999'),'medium');for(const t of ['water','discharge'] as const){assert.equal(screenTechnologyAllowed(t,'#999999'),false);assert.equal(screenTechnologyAllowed(t,''),false);}
 assert.equal(screenTechnologyAllowed('plastisol','#000000'),true);
});
test('ink compatibility is item-wide, DTF is independent and hidden choices remain stored',()=>{
 const water=layer('a',{technique:'screen',technology:'water'}),plastisol=layer('b',{technique:'screen',technology:'plastisol'}),dtf=layer('c',{technique:'dtf'});
 assert.equal(printApplicationConflict(project([water,dtf])),undefined);
 assert.match(printApplicationConflict(project([water,plastisol,dtf]))!,/нельзя смешивать/);
 assert.match(printApplicationConflict(project([water,dtf],'#000000'))!,/Водные/);
 assert.equal(printApplicationConflict(project([water,{...plastisol,visible:false},dtf])),undefined);
 assert.match(printApplicationConflict(project([layer('d',{technique:'screen',technology:'discharge'})]))!,/Вытравка/);
});

test('fabric rules are shared with the color analyzer and discharge preview is approximate',async()=>{
 const {analyzeScreenRgba}=await import('../../shared/screenAnalysis');
 const rgba=new Uint8Array(16*16*4);for(let i=0;i<rgba.length;i+=4){rgba[i]=240;rgba[i+1]=20;rgba[i+2]=20;rgba[i+3]=255;}
 const book=[{name:'Red',hex:'#f01414'}];
 const run=(technology:'water'|'discharge',fabricHex:string)=>analyzeScreenRgba(rgba,16,16,{book,maxForms:6,technology,fabricHex});
 const water=run('water','#eee2cc'); assert.equal(water.status,'ok');assert.equal(water.inks.length,1);
 const discharge=run('discharge','#181818');assert.equal(discharge.status,'ok');assert.match(discharge.reason!,/красителя ткани/);assert.equal(discharge.inks.length,1);
 assert.equal(run('discharge','#ffffff').status,'manual');assert.equal(run('water','#191919').status,'manual');
});
