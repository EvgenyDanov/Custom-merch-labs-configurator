import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import type {Product} from '../../shared/types';
import {FIXED_SIZE} from '../../shared/productMode';
import {studioFinish,studioLight} from '../lib/volumeStudioLighting';
import {garmentViews} from '../lib/garmentViews';
import {mugGlb} from './universalFixtures';

test('Студийный блик непрерывен и зависит от шероховатости GLB, а не от оттенка принта',()=>{
  const smooth=studioFinish(.19,0,.38,.1,.68),matte=studioFinish(.9,0,0,0,1);
  const a=new Float64Array(2),b=new Float64Array(2);
  studioLight(a,-.48,-.015,.877,smooth);studioLight(b,-.48,-.015,.877,matte);
  assert.ok(a[1]>.10&&a[1]<.34);
  assert.ok(b[1]<.01);
  const original=a[1];
  studioLight(a,-.481,-.015,.877,smooth);
  assert.ok(Math.abs(a[1]-original)<.005);
  studioLight(a,NaN,NaN,NaN,studioFinish(NaN,Infinity,-20,undefined,null));
  assert.ok([...a].every(Number.isFinite));
});

test('Объёмное изделие без вариантов: два наклонённых ракурса с точным расположением принта',async()=>{
  const p:Product={id:'mug',name:'Кружка',status:'published',version:1,patternId:'',createdAt:'',updatedAt:'',
    productMode:'volume',sizeMode:'fixed',baseSize:FIXED_SIZE,printPricing:'quote',fabric:'',techniques:[],
    sizes:[{name:FIXED_SIZE,scale:1}],colors:[{name:'Белый',hex:'#ffffff',dark:false}],
    pieces:[{id:'p',glbKey:'p',name:'Развёртка',side:'other',width:200,height:85,contour:[[0,0],[200,0],[200,85],[0,85]]}],
    glbBindings:[{mesh:'mug_print',role:'print',pieceId:'p'}]};
  const art=createCanvas(400,170),ctx=art.getContext('2d');
  ctx.fillStyle='#ff0000';ctx.fillRect(0,0,200,170);
  ctx.fillStyle='#0000ff';ctx.fillRect(200,0,200,170);
  const glb=mugGlb(),textures=new Map([['p',art]]);
  const straight=await loadImage(garmentViews(glb,{...p,productMode:'flat'},'#ffffff',textures)[0]);
  const studio=await Promise.all(garmentViews(glb,p,'#ffffff',textures).map(png=>loadImage(png)));
  assert.equal(studio.length,2);
  assert.ok(studio[0].height>straight.height*1.04,'elevation must reveal the top');
  assert.equal(studio[0].height,studio[1].height);
  const colors:number[][]=[];
  for(const img of studio){
    const c=createCanvas(img.width,img.height),cx=c.getContext('2d');cx.drawImage(img,0,0);
    const px=cx.getImageData(0,0,img.width,img.height).data;
    let red=0,blue=0;
    for(let i=0;i<px.length;i+=4)if(px[i+3]){
      if(px[i]>100&&px[i]>2*px[i+2]&&px[i]>2*px[i+1])red++;
      if(px[i+2]>100&&px[i+2]>2*px[i]&&px[i+2]>2*px[i+1])blue++;
    }
    colors.push([red,blue]);
  }
  assert.ok(colors[0][0]+colors[1][0]>10000);
  assert.ok(colors[0][1]+colors[1][1]>10000);
  // Opposite views must not duplicate the same side or mirror source art.
  assert.ok((colors[0][0]-colors[0][1])*(colors[1][0]-colors[1][1])<0);
});
