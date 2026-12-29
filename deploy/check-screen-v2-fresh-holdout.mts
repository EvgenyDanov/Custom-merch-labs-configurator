// Secondary unseen challenge, generated independently of v2 candidate output.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {analyzeScreenRgba,screenSourceInks,screenRgbToLab,screenDeltaE2000} from '../shared/screenAnalysis.ts';
import {analyzeScreenRgbaV2} from '../shared/screenAnalysisV2.ts';
import {blindOptions} from '../server/test/screenV2BlindCorpus.ts';
import {createHash} from 'node:crypto';
type RGB=readonly [number,number,number];type G={w:number,h:number,d:Uint8ClampedArray};
const clamp=(v:number)=>Math.max(0,Math.min(255,Math.round(v))),sat=(v:number)=>Math.max(0,Math.min(1,v));
function g(w:number,h:number,p:(x:number,y:number)=>readonly number[]):G{const d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(p(x,y).map(clamp),(y*w+x)*4);return {w,h,d};}
function rnd(x:number,y:number,s:number){let k=Math.imul(x+s,0x6973d311)^Math.imul(y-s,0x85e2ca6d);k=Math.imul(k^(k>>>15),0x6a09e667);return ((k^(k>>>11))>>>0)/4294967295;}
function art(w:number,h:number,p:RGB[],accent=false):G{return g(w,h,(x,y)=>{const u=(x+.5)/w,v=(y+.5)/h;const d=Math.hypot((u-.5)/.43,(v-.5)/.43),theta=Math.atan2(v-.5,u-.5);if(d>1+.08*Math.cos(theta*7)||d<.19||Math.abs(u-.5)<.013&&v>.66)return [81,17,249,0];if(accent&&Math.abs(u-.69)<.008&&Math.abs(v-.54)<.008)return [...p[3],255];const zone=d>.77?0:u+Math.sin(v*22)*.012<.52?1:2;return [...p[zone],255];});}
async function jpegRestoreAlpha(s:G,quality:number):Promise<G>{const cv=createCanvas(s.w,s.h),ctx=cv.getContext('2d'),im=ctx.createImageData(s.w,s.h);im.data.set(s.d);ctx.putImageData(im,0,0);ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#eeeeed';ctx.fillRect(0,0,s.w,s.h);const image=await loadImage(cv.toBuffer('image/jpeg',quality)),oc=createCanvas(s.w,s.h).getContext('2d');oc.drawImage(image,0,0);const data=oc.getImageData(0,0,s.w,s.h).data;for(let i=3;i<data.length;i+=4)data[i]=s.d[i];return {w:s.w,h:s.h,d:data};}
const cases:{id:string,src:G,fabricHex:string,p?:RGB[],expect:number|'review'}[]=[];
for(const [id,p] of [['ring-a',[[35,52,84],[139,99,172],[213,166,121],[210,25,48]]],['ring-b',[[224,204,148],[93,123,128],[67,78,90],[219,53,196]]]] as [string,RGB[]][]){
 const clean=art(301,247,p,true);cases.push({id:id+'-raw',src:clean,p,expect:5,fabricHex:'#222222'});
 const jpeg=await jpegRestoreAlpha(clean,73);cases.push({id:id+'-jpg',src:jpeg,p,expect:5,fabricHex:'#222222'});
}
for(const [i,p] of ([[[64,108,119],[110,160,169],[225,186,122]],[[128,67,54],[189,107,79],[227,218,191]]] as RGB[][]).entries()){
 const s=art(283,239,p);for(let n=0;n<s.w*s.h;n++){const q=n*4;if(!s.d[q+3])continue;const x=n%s.w,y=Math.floor(n/s.w),noise=(rnd(x,y,719+i*813)-.5)*12;for(let k=0;k<3;k++)s.d[q+k]=clamp(s.d[q+k]+noise);}
 cases.push({id:'jitter-'+i,src:s,p,expect:3,fabricHex:'#ffffff'});
}
const field=g(253,217,(x,y)=>{const u=x/253,v=y/217;if(u<.06||u>.94||v<.04||v>.96)return [13,234,61,0];if(x===173&&y===93)return [241,12,74,255];return [...(v>.49?[42,139,112]:[201,181,82]),255];});cases.push({id:'singleton',src:field,p:[[42,139,112],[201,181,82],[241,12,74]],expect:3,fabricHex:'#ffffff'});
for(const [i,p] of ([[[13,94,153],[201,161,78]],[[146,58,139],[201,181,129]]] as RGB[][]).entries()){
 const s=g(267,201,(x,y)=>{const u=x/267,v=y/201;if(u<.045||u>.955||v<.055||v>.945)return [197,35,12,0];const tone=p[u<.5?0:1],r=rnd(x,y,12391+i*919),a=r<.15?0:r<.48?clamp((r-.15)/.33*220):255;return [...tone,a]});cases.push({id:'stipple-'+i,src:s,p,expect:3,fabricHex:'#333126'});
}
for(const [i,base] of ([31,191,315] as const).entries()){
 const s=g(259,223,(x,y)=>{const u=x/259,v=y/223,dx=(u-.51)/.48,dy=(v-.52)/.48,r=dx*dx+dy*dy;if(r>1.02)return [33,184,255,0];const h=(base+11*Math.sin(u*11+v*15)+7*Math.cos(u*22-v*13)+360)%360,t=sat(.55+.26*Math.sin(v*12-u*5)+.07*Math.cos(u*25+v*13)),z=sat(.23+.61*Math.sqrt(Math.max(0,1-Math.min(r,.99)))+.13*Math.cos(u*25-v*18));const f=(n:number)=>{const k=(n+h/60)%6;return 255*z*(1-t*Math.max(0,Math.min(k,4-k,1)))+5*(rnd(x,y,9143+i*333)-.5)};return [f(5),f(3),f(1),255*sat((1.02-r)*40)]});cases.push({id:'related-photo-'+i,src:s,expect:'review',fabricHex:'#222222'});
}
const digest=createHash('sha256');for(const c of cases){digest.update(JSON.stringify({...c,src:{w:c.src.w,h:c.src.h}}));digest.update(c.src.d);}console.log('manifest',digest.digest('hex'));
for(const [name,fn] of Object.entries({baseline:analyzeScreenRgba,candidate:analyzeScreenRgbaV2})){
 let exact=0,safe=0,unsafe=0,discard=0,photoWrong=0;
 for(const c of cases){const r=fn(c.src.d,c.src.w,c.src.h,{...blindOptions,fabricHex:c.fabricHex}),ink=screenSourceInks(r.inks);const errors=c.p?.map(p=>Math.min(...ink.map(a=>screenDeltaE2000(screenRgbToLab(p),screenRgbToLab([1,3,5].map(i=>parseInt(a.sourceHex.slice(i,i+2),16)) as [number,number,number])))))??[];const ok=c.expect==='review'?r.status==='manual':r.status==='ok'&&r.inks.length===c.expect&&errors.every(e=>e<=8);
  if(c.expect==='review'){if(ok)safe++;else unsafe++;}else{if(ok)exact++;if(r.status==='ok'&&!ok)unsafe++;if(r.reviewCodes?.includes('photo'))photoWrong++;}if(errors.some(e=>e>8))discard++;
  console.log(JSON.stringify({name,id:c.id,expected:c.expect,status:r.status,count:r.inks.length,unconfirmed:r.formCountsUnconfirmed,codes:r.reviewCodes,errors:errors.map(e=>+e.toFixed(2)),ok}));
 }
 console.log(JSON.stringify({name,exact,safe,unsafe,discard,photoWrong}));
}
