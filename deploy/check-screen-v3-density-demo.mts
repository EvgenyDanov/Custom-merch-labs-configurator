/** Reproducible, entirely synthetic V3 research demonstration. */
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs';
import {diagnoseScreenRgbaV3,experimentalV3References} from '../shared/screenAnalysisV3Experimental';
import {blindOptions} from '../server/test/screenV2BlindCorpus';
const side=256,levels=[255,225,199,171,141,100],pigments=[[204,83,49],[27,78,188]],options={...blindOptions,fabricHex:'#ffffff'};
const sheet=createCanvas(1600,1020),ctx=sheet.getContext('2d');
ctx.fillStyle='#e9edf3';ctx.fillRect(0,0,sheet.width,sheet.height);ctx.fillStyle='#162638';ctx.font='bold 44px sans-serif';ctx.fillText('V3 · Проверка растровой плотности',54,72);
ctx.font='23px sans-serif';ctx.fillStyle='#48586b';ctx.fillText('Синтетический контроль: две заранее заданные краски, шесть уровней прозрачности.',55,108);
function label(text:string,x:number,y:number){ctx.fillStyle='#162638';ctx.font='bold 23px sans-serif';ctx.fillText(text,x,y);}
function small(text:string,x:number,y:number){ctx.fillStyle='#48586b';ctx.font='18px sans-serif';ctx.fillText(text,x,y);}
function bitmap(data:Uint8ClampedArray,x:number,y:number){const cv=createCanvas(side,side),c=cv.getContext('2d'),im=c.createImageData(side,side);im.data.set(data);c.putImageData(im,0,0);ctx.fillStyle='#fff';ctx.fillRect(x,y,260,260);ctx.imageSmoothingEnabled=false;ctx.drawImage(cv,x,y,260,260);ctx.imageSmoothingEnabled=true;}
for(const [row,block] of [4,8].entries()){
  const top=142+row*410,d=new Uint8ClampedArray(side*side*4);
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){const a=levels[(Math.floor(x/block)+2*Math.floor(y/block))%6],c=pigments[x<side/2?0:1];d.set([...c.map(v=>Math.round(v*(.15+.85*a/255))),a],4*(y*side+x));}
  const start=performance.now(),diag=diagnoseScreenRgbaV3(d,side,side,options),ms=performance.now()-start,ref=experimentalV3References(diag,options);
  assert.equal(diag.decision,'validated-alternative',diag.reason);assert.equal(ref.inks.length,2);assert.equal(ref.formCountsUnconfirmed,true);const p=diag.selected!.validation.reconstruction!,m=p.masks!,proof=diag.selected!.validation.alternative!;
  assert.ok(p.accepted&&proof.coverage===100&&proof.largestResidual===0);
  ctx.fillStyle='#fff';ctx.beginPath();ctx.roundRect(40,top,1520,390,24);ctx.fill();
  label(`Исходник · ${block} × ${block} px`,60,top+36);bitmap(d,60,top+58);
  label(`V2: ${diag.baseline.analysis.inks.length} оттенков`,355,top+36);
  diag.baseline.analysis.inks.forEach((v,i)=>{const x=355+(i%3)*106,y=top+62+Math.floor(i/3)*68;ctx.fillStyle=v.sourceHex;ctx.beginPath();ctx.roundRect(x,y,96,44,7);ctx.fill();small(v.sourceHex,x,y+61);});
  label('V3: 2 краски',704,top+36);
  p.palette.forEach((v,i)=>{const x=704+i*120,y=top+62;ctx.fillStyle='#'+v.rgb.map(c=>c.toString(16).padStart(2,'0')).join('');ctx.beginPath();ctx.roundRect(x,y,106,65,8);ctx.fill();small(ref.inks[i].sourceHex,x,y+86);});
  small(`Покрытие: ${proof.coverage.toFixed(0)}%`,704,top+180);small(`p95 ΔE00: ${proof.p95.toFixed(2)}`,704,top+209);small(`Остаточных областей: ${proof.residualComponents}`,704,top+238);
  label('Пробные маски (не фотоплёнки)',965,top+36);
  for(let id=0;id<2;id++){const mask=new Uint8ClampedArray(d.length);for(let i=0;i<side*side;i++){const a=d[i*4+3]/255,b=m.primary[i],s=m.secondary[i],mix=m.mix[i]/255;const weight=b===id?(s>=0?1-mix:1):s===id?mix:0;const shade=Math.round(255*(1-weight*a));mask.set([shade,shade,shade,255],i*4);}bitmap(mask,965+id*280,top+58);}
  small('Визуальная модель, не гарантия печатного оттиска.',60,top+355);
  console.log(JSON.stringify({block,before:diag.baseline.analysis.inks.length,after:ref.inks.length,coverage:proof.coverage,p95:proof.p95,spatialP95:proof.spatialP95,residualComponents:proof.residualComponents,ms:Math.round(ms)}));
}
if(process.argv[2])fs.writeFileSync(process.argv[2],sheet.toBuffer('image/png'));
