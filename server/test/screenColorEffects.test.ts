import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  createScreenColorClassifier,normalizedColorEffects,resolveScreenColorTargets,
  screenInkColors,screenColorMask,type ScreenColorEffect
} from '../../shared/screenColorEffects';
import {analyzeScreenRgba,type ScreenInk} from '../../shared/screenAnalysis';

const ink=(sourceHex:string,extras:Partial<ScreenInk>={}):ScreenInk=>({
  role:'ink',sourceHex,hex:'#123456',name:'TEST PANTONE',coverage:25,matchPercent:90,deltaE:2,...extras
});
const effect=(colors?:string[]):ScreenColorEffect=>({effectId:'puff',mode:'modify',...(colors!==undefined?{colors}:{})});

test('Цветовые эффекты: канонический порядок, объединение одинаковых операций, весь принт не получается из пустого массива',()=>{
  const choices:ScreenColorEffect[]=[
    ...[effect(['#FF0000','#00ff00','#ff0000']),effect(['#0000ff'])],
    {effectId:'foil-silver',mode:'replace',colors:['#ffffff']},
    {effectId:'foil',mode:'replace',colors:['#f0a012']},
    {effectId:'puff',mode:'overlay',colors:[]}
  ];
  const before=structuredClone(choices);
  const a=normalizedColorEffects(choices),b=normalizedColorEffects(choices.slice().reverse());
  assert.deepEqual(a,b);assert.deepEqual(choices,before);
  assert.deepEqual(a,[{effectId:'foil',mode:'replace',colors:['#f0a012']},
    {effectId:'foil-silver',mode:'replace',colors:['#ffffff']},
    effect(['#0000ff','#00ff00','#ff0000']),{effectId:'puff',mode:'overlay',colors:[]}]);
  assert.deepEqual(normalizedColorEffects([effect(['#ff0000']),effect()]),[effect()]);
  assert.deepEqual(normalizedColorEffects([effect(['invalid'])]),[effect([])]);
});

test('Цветовые эффекты: белая подложка не доступна как цвет рисунка, но явный белый и микроскопический акцент доступны',()=>{
  const inks=[
    ink('#FFFFFF',{role:'underbase',coverage:100,name:'Подложка'}),
    ink('#ff0000'),ink('#FF0000'),ink('#00ff00',{coverage:0}),ink('#FFFFFF',{name:'Белая краска'})
  ];
  assert.deepEqual(screenInkColors({status:'ok',inks}).map(i=>[i.sourceHex,i.name]),[
    ['#ff0000','TEST PANTONE'],['#00ff00','TEST PANTONE'],['#ffffff','Белая краска']
  ]);
  assert.equal(screenInkColors(undefined).length,0);
  assert.deepEqual(resolveScreenColorTargets(effect(),inks),{colors:['#ff0000','#00ff00','#ffffff'],missing:[]});
});

test('Цветовые эффекты: точные ключи и однозначная малозаметная коррекция цвета; два старых цвета нельзя объединить молча',()=>{
  const inks=[ink('#ff0000'),ink('#00ff00'),ink('#110033')];
  assert.deepEqual(resolveScreenColorTargets(effect(['#FF0000','#00ff00']),inks),{colors:['#00ff00','#ff0000'],missing:[]});
  assert.deepEqual(resolveScreenColorTargets(effect(['#fc0000']),inks),{colors:['#ff0000'],missing:[]});
  assert.deepEqual(resolveScreenColorTargets(effect(['#fc0000','#ff0000']),inks),{colors:['#ff0000'],missing:['#fc0000']});
  assert.deepEqual(resolveScreenColorTargets(effect(['#fc0000','#fd0101']),inks),{colors:[],missing:['#fc0000','#fd0101']});
  assert.deepEqual(resolveScreenColorTargets(effect(['#ffff00']),inks),{colors:[],missing:['#ffff00']});
  assert.deepEqual(resolveScreenColorTargets(effect([]),inks),{colors:[],missing:[]});
  assert.deepEqual(resolveScreenColorTargets(effect(['#fe0100']),[ink('#ff0000'),ink('#fd0000')]),{colors:[],missing:['#fe0100']});
});

test('Цветовые эффекты: маски логотипа сохраняют исходную альфу, отдельные цвета, прозрачные отверстия и крошечный опознанный акцент',()=>{
  const rgba=Uint8ClampedArray.from([
    255,0,0,255,   248,3,2,127,   255,0,0,0,
    0,0,255,255,   3,4,245,80,    248,4,0,16,
    0,255,0,255,   255,255,255,255, 0,0,0,255
  ]);
  const original=rgba.slice();
  const colors=[ink('#ff0000'),ink('#0000ff'),ink('#00ff00',{coverage:0}),ink('#ffffff'),ink('#000000'),ink('#ffffff',{role:'underbase'})];
  assert.deepEqual([...screenColorMask(rgba,colors,['#ff0000'])],[255,127,0,0,0,16,0,0,0]);
  assert.deepEqual([...screenColorMask(rgba,colors,['#0000ff','#00ff00'])],[0,0,0,255,80,0,255,0,0]);
  assert.deepEqual([...screenColorMask(rgba,colors,['#ffffff'])],[0,0,0,0,0,0,0,255,0]);
  assert.deepEqual([...screenColorMask(rgba,colors)],[255,127,0,255,80,16,255,255,255]);
  assert.deepEqual([...screenColorMask(rgba,colors,[])],Array(9).fill(0));
  assert.deepEqual([...screenColorMask(rgba,colors,['#00ffff'])],Array(9).fill(0));
  assert.deepEqual(rgba,original);
});

test('Цветовые эффекты: близкие источниковые цвета остаются отдельными даже в одном грубом RGB-бине',()=>{
  const a=createScreenColorClassifier([ink('#a08060'),ink('#a48060'),ink('#ffffff')]);
  const b=createScreenColorClassifier([ink('#ffffff'),ink('#a48060'),ink('#a08060')]);
  assert.equal(a(160,128,96),'#a08060');
  assert.equal(a(164,128,96),'#a48060');
  for(let n=158;n<=166;n++){
    assert.equal(a(n,128,96),b(n,128,96));
  }
  assert.equal(a(161,128,96),'#a08060');
  assert.equal(a(163,128,96),'#a48060');
});

test('Цветовые эффекты: основные и теневые цветовые тональности следуют границе анализатора, серые и отдельные пятна сохраняются',()=>{
  const palette=[
    ink('#fe291f',{tonalRole:'main'}),ink('#761010',{tonalRole:'shadow'}),
    ink('#151515',{tonalRole:'black'}),ink('#838383',{tonalRole:'neutral'}),
    ink('#30dd66'),ink('#f5f5f5'),
  ];
  const c=createScreenColorClassifier(palette);
  assert.equal(c(250,37,29),'#fe291f');
  assert.equal(c(230,40,30),'#fe291f');
  assert.equal(c(116,22,18),'#761010');
  assert.equal(c(65,13,12),'#761010');
  assert.equal(c(20,20,20),'#151515');
  assert.equal(c(70,70,70),'#838383');
  assert.equal(c(48,221,102),'#30dd66');
  assert.equal(c(245,245,245),'#f5f5f5');
});

test('Цветовые эффекты: реальные выходы анализатора для многокрасочного PNG используются без пересчета Pantone и не теряют исходные пятна',()=>{
  const w=60,h=40,data=new Uint8ClampedArray(w*h*4);
  const swatches=[[255,40,20],[0,180,60],[30,40,235 ]] as const;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const [r,g,b]=swatches[Math.floor(x/20)],i=(y*w+x)*4;
    data.set([r,g,b,y===0?0:255],i);
  }
  const analysis=analyzeScreenRgba(data,w,h,{fabricHex:'#191919',maxForms:6,book:[
    {name:'Red',hex:'#ff2814'},{name:'Green',hex:'#00b43c'},{name:'Blue',hex:'#1e28eb'}
  ],technology:'plastisol'});
  assert.equal(analysis.status,'ok');assert.equal(analysis.inks.length,4);
  const inks=screenInkColors(analysis);
  assert.deepEqual(inks.map(i=>i.sourceHex).sort(),['#00b43c','#1e28eb','#ff2814']);
  const masks=inks.map(i=>screenColorMask(data,analysis.inks,[i.sourceHex]));
  for(let i=0;i<w*h;i++)assert.equal(masks.reduce((sum,m)=>sum+m[i],0),data[i*4+3]);
  for(const mask of masks)assert.equal(mask.reduce((sum,value)=>sum+value,0),20*(h-1)*255);
});

test('Цветовые эффекты: белый конец однокрасочного растра не превращается в сплошную фольгу или пафф; полутона сохраняют плотность',async()=>{
  const {createScreenColorCoverage}=await import('../../shared/screenColorEffects');
  const w=256,h=20,data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set([255,x,x,255],(y*w+x)*4);
  const analysis=analyzeScreenRgba(data,w,h,{fabricHex:'#ffffff',maxForms:6,book:[{name:'Red',hex:'#ff0000'}],technology:'plastisol'});
  assert.equal(analysis.status,'ok');assert.equal(analysis.inks.length,1);assert.equal(analysis.inks[0].sourceHex,'#ff0000');
  const classifier=createScreenColorClassifier(analysis.inks),coverage=createScreenColorCoverage(analysis.inks);
  assert.equal(classifier(255,255,255),undefined);
  assert.equal(coverage(255,255,255,undefined),0);
  assert.equal(classifier(255,128,128),'#ff0000');
  assert.ok(Math.abs(coverage(255,128,128,'#ff0000')-.5)<.004);
  assert.equal(coverage(255,0,0,'#ff0000'),1);
  const mask=screenColorMask(data,analysis.inks,['#ff0000']);
  assert.equal(mask[0],255);assert.equal(mask[128],127);assert.equal(mask[255],0);
  for(let x=1;x<256;x++)assert.ok(mask[x]<=mask[x-1]);
  // Explicit white is still an independently selectable ink even if there
  // is a white underbase, and a light top-white swatch retains its density.
  const actual=[ink('#ffffff',{role:'underbase'}),ink('#ff0000'),ink('#fafafa')];
  const white=createScreenColorClassifier(actual);
  assert.equal(white(255,255,255),'#fafafa');
  assert.equal(createScreenColorCoverage(actual)(255,255,255,'#fafafa'),1);
});

test('source mask of shared white highlights artwork only, never the entire base or transparent margins',()=>{
  const data=Uint8ClampedArray.from([255,255,255,255,255,0,0,255,255,255,255,0,255,255,255,128]);
  const a=analyzeScreenRgba(data,4,1,{fabricHex:'#191919',technology:'plastisol',maxForms:2,book:[{name:'Red',hex:'#ff0000'}]});
  assert.equal(a.inks.length,2);assert.deepEqual(screenInkColors(a).map(i=>i.sourceHex).sort(),['#ff0000','#ffffff']);
  assert.deepEqual([...screenColorMask(data,a.inks,['#ffffff'])],[255,0,0,128]);
});
