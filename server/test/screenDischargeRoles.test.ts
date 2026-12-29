import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgba,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import {prepareTonalContext} from '../../shared/screenTonalContext';
const opts:ScreenAnalysisOptions={technology:'discharge',fabricHex:'#191919',maxForms:12,book:[{name:'black',hex:'#000000'},{name:'gray',hex:'#737373'},{name:'light gray',hex:'#c8c8c8'},{name:'white',hex:'#ffffff'},{name:'ochre',hex:'#af966a'}]};
function artwork(warm:boolean,black=false,accent=false,matte=true){
  const w=256,h=224,d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4;
    if(x<26||x>=w-26||y<28||y>=h-28){d.set([0,0,0,matte?255:0],i);continue;}
    if(black&&x>=90&&x<122&&y>=95&&y<120){d.set([0,0,0,255],i);continue;}
    if(accent&&x>=96&&x<106&&y>=92&&y<102){d.set([25,112,215,255],i);continue;}
    const n=((x*43+y*71+x*y*11)%101)/100;
    const wave=(Math.sin(x*.078)+Math.cos(y*.11)+2)/4;
    let t=Math.round(17+212*Math.pow(.55*wave+.45*n,1.45));
    if(x>150&&y<65){t=214+(x*19+y*13)%31;}
    let g=t,b=t;
    if(warm){const c=Math.min(t*.36,(245-t)*.65);g=Math.round(t-c*.4);b=Math.round(t-c);}
    d.set([t,g,b,255],i);
  }
  return {d,w,h};
}
const run=(o:Partial<ScreenAnalysisOptions>,warm=false,black=false,accent=false,matte=true)=>{const a=artwork(warm,black,accent,matte);return analyzeScreenRgba(a.d,a.w,a.h,{...opts,...o});};
test('discharge tonal substrate model has neutral and single warm-axis hypotheses, no white underbase',()=>{
  for(const warm of [false,true]){
    const a=run({},warm);
    assert.equal(a.status,'ok',JSON.stringify(a));
    assert.equal(a.inks.length,warm?2:3,JSON.stringify(a));
    assert.ok(a.inks.every(i=>i.role==='ink'));
    assert.match(a.reason!,/фон предварительно принят за цвет ткани/);
    assert.ok(a.inks.some(i=>parseInt(i.sourceHex.slice(1,3),16)>=205));
  }
});
test('disconnected exact black on same artwork is not merged with opaque border matte',()=>{
  const {d,w,h}=artwork(false,true);const ctx=prepareTonalContext(d,w,h);
  assert.ok(ctx?.spots.some(s=>s.matte&&s.rgb.every(v=>v===0)));
  assert.ok(ctx?.spots.some(s=>!s.matte&&s.rgb.every(v=>v===0)));
  const a=run({},false,true);
  assert.ok(a.inks.some(i=>i.sourceHex==='#000000'),JSON.stringify(a));
  assert.doesNotMatch(a.reason??'',/фон предварительно принят/);
});
test('no background omission on plastisol, different cloth, transparent frame or unrelated spot',()=>{
  for(const a of [run({technology:'plastisol'}),run({fabricHex:'#25391f'}),run({},true,false,true),run({},true,false,false,false)]){
    assert.doesNotMatch(a.reason??'',/фон предварительно принят/);
  }
});
test('true white on a discharge ramp stays a physical ink and is not an implicit underbase',()=>{
  const {d,w,h}=artwork(false);for(let y=90;y<118;y++)for(let x=102;x<126;x++)d.set([255,255,255,255],(y*w+x)*4);
  const a=analyzeScreenRgba(d,w,h,opts);
  assert.ok(a.inks.some(i=>i.sourceHex==='#ffffff'&&i.role==='ink'),JSON.stringify(a));
  assert.ok(a.inks.every(i=>i.role!=='underbase'));
});
test('frame-proven matte shares byte-neighbor noisy black without deleting coverage; separate near-black flat remains',()=>{
  const w=180,h=150;
  for(const technology of ['plastisol','discharge','water'] as const)for(const flat of [false,true]){
    const d=new Uint8ClampedArray(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(y*w+x)*4;
      if(x<22||x>=w-22||y<20||y>=h-20){d.set([0,0,0,255],i);continue;}
      if(x>65&&x<120&&y>55&&y<95){d.set(flat?[1,0,0,255]:[1+(x+y)%2,(x*13+y)%2,(x+y*11)%2,255],i);continue;}
      const n=70+(x*19+y*41)%170;d.set([n,Math.round(n*.17),Math.round(n*.12),255],i);
    }
    const a=analyzeScreenRgba(d,w,h,{...opts,technology,fabricHex:technology==='water'?'#ffffff':'#191919'});
    const black=a.inks.filter(i=>i.role==='ink'&&[1,3,5].every(n=>parseInt(i.sourceHex.slice(n,n+2),16)<=2));
    assert.equal(black.length,flat?2:1,JSON.stringify(a));
    assert.ok(black.some(i=>i.sourceHex==='#000000'));
    assert.ok(Math.abs(black.reduce((s,i)=>s+i.coverage,0)-52.39)<.1,JSON.stringify(a));
    assert.equal(a.inks.filter(i=>i.role==='underbase').length,technology==='plastisol'?1:0);
    if(flat)assert.ok(a.evidence?.independentSpots.includes('#010000'));
  }
});
