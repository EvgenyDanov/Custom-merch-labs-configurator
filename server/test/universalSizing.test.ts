import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Piece,Product,Layer,Project} from '../../shared/types';
import {baseSize,gridProblem,moveLayers,ratios,referenceMeasures,sizedProduct,variants} from '../../shared/sizing';
import {effectiveSafeMargin,FIXED_SIZE,productMode,sizeMode,printPricingMode,printTechniqueName} from '../../shared/productMode';
import { DTF_NAME } from '../../shared/dtf';
import {sewing,sewingLabel} from '../../shared/productOptions';
import {arrange,defaultRotation} from '../../shared/layout';
const rect:Piece={id:'zone',name:'Боковая поверхность',side:'left',glbKey:'side-1',contour:[[0,0],[300,0],[300,200],[0,200]],width:300,height:200};
const base:Product={id:'test',name:'Тест',status:'published',version:1,patternId:'',pieces:[rect],colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:'M',scale:1}],techniques:[DTF_NAME],fabric:'',createdAt:'',updatedAt:''};
const layer:Layer={id:'print',type:'text',pieceId:'zone',cx:100,cy:80,width:40,height:30,rotation:0,visible:true,text:'TEST'};
test('Универсальные изделия: старые записи остаются одеждой, новые режимы независимы',()=>{
  assert.equal(productMode(base),'apparel');
  assert.equal(sizeMode(base),'apparel');
  assert.equal(printPricingMode(base),'dtf');
  assert.equal(effectiveSafeMargin(base,12),12);
  const flat={...base,productMode:'flat' as const};
  const volume={...base,productMode:'volume' as const};
  assert.equal(sizeMode(flat),'dimensions');
  assert.equal(printPricingMode(flat),'dtf');
  assert.equal(effectiveSafeMargin(flat,12),0);
  assert.equal(sizeMode(volume),'fixed');
  assert.equal(printPricingMode(volume),'quote');
  assert.equal(printTechniqueName({...volume,printTechnique:'Сублимация'}),'Сублимация');
  assert.equal(effectiveSafeMargin({...volume,printMarginMm:2},12),2);
  assert.equal(effectiveSafeMargin({...volume,printMarginMm:99},12),0);
  assert.equal(sizeMode({...flat,sizeMode:'fixed'}),'fixed');
  assert.equal(sewing(flat,{color:'#123456',quantity:1}).message,'Этот цвет доступен только под заказ.');
  assert.equal(sewingLabel({madeToOrder:true,productMode:'volume'}),'Под заказ');
});
test('Габариты: размеры зоны отличаются от изделия, шкала только по явной ширине/высоте',()=>{
  const p:Product={...base,productMode:'flat',sizeMode:'dimensions',baseSize:'38×42',sizes:[
    {name:'38×42',widthCm:38,lengthCm:42,scale:1},
    {name:'57×63',widthCm:57,lengthCm:63,scale:1},
  ]};
  assert.equal(baseSize(p),'38×42');
  assert.deepEqual(referenceMeasures(p,p.sizes[0]),{widthCm:38,lengthCm:42,sleeveCm:undefined});
  assert.deepEqual(ratios(p,p.sizes[0],p.sizes[1]),{width:1.5,length:1.5,sleeve:undefined});
  assert.equal(gridProblem(p,p.sizes[0],true),undefined);
  assert.deepEqual([sizedProduct(p,'38×42').pieces[0].width,sizedProduct(p,'38×42').pieces[0].height],[300,200]);
  assert.deepEqual([sizedProduct(p,'57×63').pieces[0].width,sizedProduct(p,'57×63').pieces[0].height],[450,300]);
  const next=moveLayers(p,[layer],'38×42','57×63')[0];
  assert.deepEqual([next.cx,next.cy,next.width,next.height],[150,120,40,30]);
  assert.deepEqual(moveLayers(p,[next],'57×63','38×42')[0],layer);
  const project:Project={id:'p',productId:p.id,productVersion:1,color:'#ffffff',size:'57×63',technique:DTF_NAME,
    quantity:3,layers:[next],createdAt:'',updatedAt:''};
  assert.equal(variants(p,project)[0].product.pieces[0].width,450);
  assert.deepEqual(variants(p,project)[0].project.layers,[next]);
  const missing={...p,sizes:[{name:'Основной',scale:1}]};
  assert.equal(gridProblem(missing,missing.sizes[0]),undefined);
  assert.ok(gridProblem(missing,missing.sizes[0],true));
  const tooBig={...p,sizes:[p.sizes[0],{name:'Слишком большой',widthCm:200,lengthCm:42,scale:1}]};
  assert.ok(gridProblem(tooBig,tooBig.sizes[0],true));
});
test('Фиксированное изделие: размеры и координаты не меняются, тираж без размерной сетки',()=>{
  const p:Product={...base,productMode:'volume',sizeMode:'fixed',baseSize:FIXED_SIZE,sizes:[{name:FIXED_SIZE,scale:1}]};
  assert.equal(gridProblem(p,p.sizes[0],true),undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(sizedProduct(p,FIXED_SIZE).pieces)),[rect]);
  assert.deepEqual(moveLayers(p,[layer],FIXED_SIZE,FIXED_SIZE),[layer]);
  const project:Project={id:'p',productId:p.id,productVersion:1,color:'#ffffff',size:FIXED_SIZE,technique:'Сублимация',quantity:12,layers:[layer],createdAt:'',updatedAt:''};
  assert.equal(variants(p,project)[0].count,12);
  assert.ok(gridProblem({...p,sizes:[{name:'M',scale:1}]},p.sizes[0],true));
});

test('Универсальная раскладка не предполагает рукава и сохраняет ручной поворот',()=>{
  const tall={...rect,name:'Левая сторона',width:40,height:200,side:'left' as const};
  const front={...rect,id:'front',side:'front' as const};
  assert.equal(defaultRotation(tall),90);
  assert.equal(defaultRotation(tall,false),0);
  assert.equal(arrange([tall,front],false).items[0].rotation,0);
  assert.equal(arrange([{...tall,layout:{x:10,y:20,rotation:90}},front],false).items[0].rotation,90);
});