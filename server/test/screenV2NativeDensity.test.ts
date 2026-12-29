import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeScreenRgbaV2,diagnoseScreenRgbaV2} from '../../shared/screenAnalysisV2';
import {screenSourceInks,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';
const colors=[[204,83,49],[27,78,188],[47,178,65],[255,255,255]] as const,levels=[255,225,199,171,141,100];
const book=colors.map((c,i)=>({name:'Test '+i,hex:'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('')}));
function density(n=2,b=4,w=256,h=256){
 const d=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=levels[(Math.floor(x/b)+2*Math.floor(y/b))%6],c=colors[Math.floor(x*n/w)],t=c[0]===255?1:1-.85*(1-a/255);
  d.set([...c.map(v=>Math.round(t*v)),a],4*(y*w+x));
 }
 return d;
}
const opts:ScreenAnalysisOptions={fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book};
test('existing estimator uses positive raw alpha-density evidence for two literal source pigments independent of cap',()=>{
 const d=density(),old=d.slice(),outputs=[1,6,12].map(maxForms=>analyzeScreenRgbaV2(d,256,256,{...opts,maxForms}));
 assert.deepEqual(d,old);
 for(const a of outputs){assert.equal(a.formCountsUnconfirmed,undefined);assert.deepEqual(screenSourceInks(a.inks).map(c=>c.sourceHex).sort(),['#1b4ebc','#cc5331']);}
 assert.ok(outputs[0].reviewCodes?.includes('form-limit'));assert.equal(outputs[1].status,'ok');assert.equal(outputs[2].status,'ok');
});
test('existing engine counts explicit white once on dark plastisol and separate on white; cream not merged',()=>{
 const d=density(4,4),a=analyzeScreenRgbaV2(d,256,256,{...opts,fabricHex:'#191919'}),b=analyzeScreenRgbaV2(d,256,256,opts);
 assert.equal(a.inks.length,4);assert.equal(a.inks[0].role,'underbase');assert.equal(a.inks[0].whiteArtwork?.sourceHex,'#ffffff');
 assert.equal(b.inks.length,4);assert.ok(b.inks.some(x=>x.role==='ink'&&x.sourceHex==='#ffffff'));
});
test('no raw-density confirmation erases a true low-opacity separate line or source opacity',()=>{
 const d=density();for(let y=23;y<113;y++)for(let x=25;x<33;x++)d.set([26,230,30,15],4*(y*256+x));
 const old=d.slice(),a=diagnoseScreenRgbaV2(d,256,256,opts);assert.deepEqual(d,old);
 assert.ok(a.analysis.formCountsUnconfirmed||screenSourceInks(a.analysis.inks).length!==2||a.reconstruction?.reason!=='All visible source pixels explained by independently verified opacity-linked RGB.');
});
test('exact interleaved apparent mixture cannot skip the independent regional suitability check',()=>{
 const w=120,h=96,d=new Uint8ClampedArray(w*h*4),a=[200,60,30],b=[30,120,190],c=[115,90,110];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set([...[a,b,c][(Math.floor(x/4)+2*Math.floor(y/4))%3],255],4*(y*w+x));
 const r=analyzeScreenRgbaV2(d,w,h,opts),q=diagnoseScreenRgbaV2(d,w,h,opts).analysis;
 assert.deepEqual(r,q);
});
