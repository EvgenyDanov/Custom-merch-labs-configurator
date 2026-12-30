import {test} from 'node:test';
import assert from 'node:assert/strict';
import {screenPhotographicRisk} from '../../shared/screenPhotoSuitability';
import {analyzeScreenRgba,screenSourceInks,type ScreenAnalysisOptions} from '../../shared/screenAnalysis';

type RGB=readonly [number,number,number];
const clamp=(v:number)=>Math.round(Math.max(0,Math.min(255,v)));
function hsv(h:number,s:number,v:number):RGB{
  const c=v*s,x=c*(1-Math.abs(((h/60)%2+2)%2-1)),m=v-c;
  const [r,g,b]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
  return [clamp((r+m)*255),clamp((g+m)*255),clamp((b+m)*255)];
}
const hex=(rgb:RGB)=>'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
function image(w:number,h:number,fn:(x:number,y:number)=>readonly number[]){
  const d=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),(y*w+x)*4);
  return d;
}
// A curved, smoothly lit object with independently varying material hue,
// chroma and illumination. No source artwork, preset photograph, or fixed
// color family. The hue can remain inside a single histogram peak.
function surface(x:number,y:number,w:number,h:number,base:number){
  const u=x/w,v=y/h;
  const smoothA=Math.sin(u*19+Math.cos(v*10)*1.5),smoothB=Math.cos(v*15+Math.sin(u*8)*1.8);
  const t=.5+.24*Math.sin(u*5+v*6)+.16*Math.cos(v*11-u*3);
  const hue=(base+360+12*smoothA+5*Math.sin(v*9))%360;
  const sat=.62+.18*smoothB-.14*t,light=.36+.55*t+.06*smoothA;
  return hsv(hue,sat,light);
}
const book=Array.from({length:36},(_,i)=>({hex:hex(hsv(i*10,.7,.8)),name:'TEST '+i})).concat([{hex:'#ffffff',name:'TEST white'},{hex:'#111111',name:'TEST black'}]);
const options:ScreenAnalysisOptions={maxForms:6,technology:'plastisol',fabricHex:'#191919',book};
test('photographic suitability: narrow hue still has independent low-frequency color dimensions',()=>{
  for(const [w,h] of [[144,112],[256,208],[512,376]]){
    for(const hue of [20,85,155,242,325]){
      const d=image(w,h,(x,y)=>[...surface(x,y,w,h,hue),255]);
      const plausible=[{sourceHex:hex(hsv(hue,.7,.8)),tonalRole:'main' as const},{sourceHex:hex(hsv((hue+8)%360,.7,.4)),tonalRole:'shadow' as const}];
      assert.ok(screenPhotographicRisk(d,w,h,plausible),`missed continuous surface ${hue}/${w}`);
      for(const fabricHex of ['#ffffff','#191919']){
        const a=analyzeScreenRgba(d,w,h,{...options,fabricHex});
        assert.equal(a.status,'manual',JSON.stringify({hue,w,fabricHex,a}));
        assert.ok(a.reviewCodes?.includes('photo'),JSON.stringify({hue,w,fabricHex,a}));
        assert.equal(a.resampleEligible,false);
        assert.ok(screenSourceInks(a.inks).length>0,'source regions remain available');
      }
    }
  }
});
test('photographic suitability: embedded smaller continuous RGB region survives flat surround',()=>{
  const w=384,h=320,outer=hsv(210,.9,.9),base=32;
  for(const left of [35,49,61]){
    const d=image(w,h,(x,y)=>x>=left&&x<left+112&&y>=81&&y<193?
      [...surface(x-left,y-81,112,112,base),255]:[...outer,255]);
    assert.ok(screenPhotographicRisk(d,w,h,[{sourceHex:hex(outer)},{sourceHex:hex(hsv(base,.7,.8))}]));
  }
});
test('photographic suitability: a true tint axis, monochrome image, and disjoint toned inks do not make a color-photo warning',()=>{
  const w=256,h=224,anchors:[[RGB,RGB],[RGB,RGB]]=[[[210,35,100],[45,167,210]],[[160,140,100],[35,80,40]]];
  for(const colors of anchors){
    for(const monochrome of [true,false]){
      const d=image(w,h,(x,y)=>{
        const local=x<w/2?x:x-w/2;
        const ink=monochrome?[40,40,40]:colors[x<w/2?0:1];
        const shade=.5+.28*Math.sin(local*.111+Math.cos(y*.14))+ .19*Math.cos(y*.1);
        const t=Math.max(0,Math.min(1,shade));
        const values=t>.5?ink.map(v=>clamp(v+(255-v)*(t-.5)*1.9)):ink.map(v=>clamp(v*(.2+1.6*t)));
        return [...values,(x===w/2||y%61===0)?0:255];
      });
      const spots=colors.map(source=>({sourceHex:hex(source)}));
      assert.equal(screenPhotographicRisk(d,w,h,monochrome?[{sourceHex:'#282828'}]:spots),false);
    }
  }
});
test('photographic suitability: holes, flat edges and transparent RGB noise do not establish continuous photo evidence',()=>{
  const w=240,h=208,color=hsv(15,.8,.8);
  const d=image(w,h,(x,y)=>{
    if(x===104&&y===76)return [0,220,210,255];
    if(x<12||x>220||y<8||y>198)return [...surface(x,y,w,h,230),0];
    const isHole=(x+y)%5===0||(x%29===0&&y%17===0);
    return [...color,isHole?0:255];
  });
  assert.equal(screenPhotographicRisk(d,w,h,[{sourceHex:hex(color)}]),false);
});

test('photographic suitability: constant semi-opacity is not a loophole, alpha fringes are ignored',()=>{
  const w=256,h=224,base=130;
  const d=image(w,h,(x,y)=>x<15||x>w-15||y<8||y>h-8?[255,0,180,0]:[...surface(x,y,w,h,base),142]);
  assert.ok(screenPhotographicRisk(d,w,h,[{sourceHex:hex(hsv(base,.7,.8))}]));
  const a=analyzeScreenRgba(d,w,h,options);
  assert.equal(a.status,'manual');
  assert.ok(a.reviewCodes?.includes('photo'),JSON.stringify(a));
});

test('photographic suitability: exact alpha cutoff retains independent surface evidence at the first valid opacity',()=>{
  const w=256,h=224,base=130,inks=[{sourceHex:hex(hsv(base,.7,.8))}];
  for(const alpha of [95,96,97,142]){
    const d=image(w,h,(x,y)=>[...surface(x,y,w,h,base),alpha]);
    const untouched=d.slice();
    assert.equal(screenPhotographicRisk(d,w,h,inks),alpha>=96,`alpha ${alpha}`);
    assert.deepEqual(d,untouched);
  }
});
