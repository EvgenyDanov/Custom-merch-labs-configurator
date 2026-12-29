import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decideScreenV5Pilot,type V5SourceEvidence} from '../../shared/screenV5PilotDecision';
import type {ScreenAnalysis,ScreenAnalysisOptions} from '../../shared/screenAnalysis';
const options:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book:[{name:'Red',hex:'#c83232'},{name:'Cream',hex:'#eeddba'},{name:'White',hex:'#ffffff'}]};
const baseline:ScreenAnalysis={status:'manual',inks:[],formCountsUnconfirmed:true,reviewCodes:['complex']};
const proof:V5SourceEvidence={route:'svg-authored',complete:true,visibilityComplete:true,replayComplete:true,palette:[{rgb:[200,50,50],coverage:50},{rgb:[238,221,186],coverage:30},{rgb:[255,255,255],coverage:20}]};
test('source-supported independent proposal keeps white plus cream, shared base, cap invariant; never actual price',()=>{
 const rows=[2,6,12].map(maxForms=>decideScreenV5Pilot(baseline,{...options,maxForms},[proof]));
 for(const r of rows){assert.equal(r.decision,'source-supported');assert.equal(r.physicalFormEstimate,3);assert.equal(r.canPrice,false);assert.equal(r.candidate.inks.length,3);assert.equal(r.diagnosticOnly,true);}
 assert.deepEqual(rows.map(r=>r.wouldAutoQuote),[false,true,true]);
 const dark=decideScreenV5Pilot(baseline,{...options,fabricHex:'#191919'},[proof]);assert.equal(dark.physicalFormEstimate,3);assert.equal(dark.candidate.inks[0].role,'underbase');assert.equal(dark.candidate.inks[0].whiteArtwork?.sourceHex,'#ffffff');
 assert.deepEqual(dark.sourcePalette,rows[0].sourcePalette);
});
test('photo, unknown profile, partial proof and incompatible technology do not get newly approved',()=>{
 for(const a of [{...baseline,reviewCodes:['photo'] as const},{...baseline,continuousToneUnconfirmed:true as const}]){const r=decideScreenV5Pilot(a as ScreenAnalysis,options,[proof]);assert.equal(r.decision,'photo-retained');assert.equal(r.wouldAutoQuote,false);assert.equal(r.physicalFormEstimate,null);}
 for(const key of ['complete','visibilityComplete','replayComplete'] as const)assert.equal(decideScreenV5Pilot(baseline,options,[{...proof,[key]:false}]).decision,'baseline');
 assert.equal(decideScreenV5Pilot(baseline,{...options,technology:'discharge'},[proof]).decision,'unsupported-technology');
});
test('disagreement does not trim palette or retain a cheaper successful count',()=>{
 const a:ScreenAnalysis={status:'ok',inks:[{name:'Red',sourceHex:'#c83232',hex:'#c83232',role:'ink',coverage:100,deltaE:0,matchPercent:100}]};
 const r=decideScreenV5Pilot(a,options,[proof,{...proof,route:'png-alpha-density',palette:proof.palette.slice(0,2)}]);
 assert.equal(r.decision,'source-conflict');assert.equal(r.wouldAutoQuote,false);assert.equal(r.physicalFormEstimate,null);assert.equal(r.candidate.formCountsUnconfirmed,true);
});
test('invalid duplicates/zero support never become proof; source-over alone stays diagnostic',()=>{
 for(const palette of [[...proof.palette,proof.palette[0]],[{rgb:[200,50,50] as const,coverage:0}]])assert.equal(decideScreenV5Pilot(baseline,options,[{...proof,palette}]).decision,'baseline');
 assert.equal(decideScreenV5Pilot(baseline,options,[{...proof,route:'png-source-over'}]).decision,'baseline');
});
test('missing ink book never yields an automatic quote; no arbitrary same-as-fabric removal',()=>{
 const a=decideScreenV5Pilot(baseline,{...options,book:[]},[proof]);assert.equal(a.wouldAutoQuote,false);assert.ok(a.candidate.reviewCodes?.includes('book'));
 const b=decideScreenV5Pilot(baseline,{...options,fabricHex:'#c83232'},[proof]);assert.equal(b.wouldAutoQuote,false);assert.equal(b.physicalFormEstimate,3);assert.ok(b.candidate.reviewCodes?.includes('fabric'));
});
