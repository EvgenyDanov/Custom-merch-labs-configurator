import test from 'node:test';
import assert from 'node:assert/strict';
import { calcPrice } from '../../shared/pricing';
import { DTF_NAME, initialRates, dtfFormat } from '../../shared/dtf';
import { DEFAULT_PRICING } from '../lib/defaultPricing';
import type { Layer, Piece, Product, Project, Pricing } from '../../shared/types';

const piece=(id='front',name='Перед',over:Partial<Piece>={}):Piece=>({
  id,name,side:'front',glbKey:id,contour:[[0,0],[1000,0],[1000,900],[0,900]],width:1000,height:900,...over,
});
const product=(over:Partial<Product>={}):Product=>({
  id:'product',name:'Test',status:'published',version:1,patternId:'pattern',pieces:[piece()],
  colors:[{name:'Белый',hex:'#ffffff',dark:false}],sizes:[{name:'M',scale:1}],
  techniques:[DTF_NAME],fabric:'Футболка, хлопок',createdAt:'',updatedAt:'',...over,
});
const layer=(id:string,cx:number,cy:number,width:number,height:number,over:Partial<Layer>={}):Layer=>({
  id,pieceId:'front',type:'text',text:'Test',color:'#000000',cx,cy,width,height,rotation:0,visible:true,...over,
});
const project=(layers:Layer[],over:Partial<Project>={}):Project=>({
  id:'project',productId:'product',productVersion:1,color:'#ffffff',size:'M',technique:DTF_NAME,quantity:1,
  layers,createdAt:'',updatedAt:'',...over,
});
const quote=(layers:Layer[],opts:Partial<Project>={},p=product(),pricing:Pricing=DEFAULT_PRICING)=>
  calcPrice({product:p,project:project(layers,opts),pricing});
const rates=(over:Partial<Record<keyof typeof initialRates,number>>):Pricing=>({
  ...DEFAULT_PRICING,dtf:Object.fromEntries(Object.entries(initialRates).map(([k,row])=>[k,row.map(x=>over[k as keyof typeof initialRates]??x)])) as typeof initialRates
});

test('ДТФ: две A4 на переде с реальным промежутком помещаются в единую A3',()=>{
  const result=quote([layer('first',150,250,200,300),layer('second',365,250,200,300)]);
  const {price,dtfGroups}=result;
  assert.equal(price?.total,540);
  assert.deepEqual(price?.lines.map(x=>[x.label,x.format,x.perItemRub]),[['Перед','A3',540]]);
  assert.deepEqual(price?.lines[0].members,[
    {label:'Принт 1',widthMm:200,heightMm:300},{label:'Принт 2',widthMm:200,heightMm:300},
  ]);
  assert.deepEqual(dtfGroups,[{size:'M',pieceId:'front',layerIds:['first','second'],layerIndices:[0,1],label:'Перед',format:'A3',x0:50,y0:100,x1:465,y1:400}]);
  assert.equal(price?.lines[0].widthMm,415);
});

test('ДТФ: не объединяет разные детали, далёкие принты и невидимые слои',()=>{
  const res=quote([
    layer('a',150,250,200,300),layer('b',650,250,200,300),
    layer('c',150,250,200,300,{pieceId:'back'}),layer('hidden',150,250,100,100,{visible:false}),
    layer('off',-1,250,100,100),layer('disabled',150,150,100,100,{pieceId:'disabled'}),
  ],{},product({pieces:[piece(),piece('back','Спинка'),piece('disabled','Кант',{printable:false})]}));
  assert.equal(res.price?.total,1290);
  assert.deepEqual(res.dtfGroups?.map(g=>g.layerIndices),[[0],[1],[2]]);
  assert.equal(res.warnings.length,2);
});

test('ДТФ: дубли ID не ломают план, перекрывающиеся слои идут одним листом в исходном порядке',()=>{
  const result=quote([
    layer('same',260,250,190,290),layer('same',260,250,100,80,{rotation:90}),
    layer('same',260,250,30,30),
  ],{},product(),rates({A6:1,A4:1000}));
  assert.equal(result.price?.total,1000); // наложения нельзя разъединить ради дешевизны
  assert.deepEqual(result.dtfGroups?.[0].layerIndices,[0,1,2]);
  assert.deepEqual(result.dtfGroups?.[0].layerIds,['same','same','same']);
  assert.ok(Math.abs(result.price!.lines[0].members![1].widthMm-80)<1e-8);
});

test('ДТФ: не сливает принты, если два меньших формата дешевле, и выбирает глобально выгодную комбинацию',()=>{
  const separate=quote([layer('a',150,100,180,180),layer('b',385,100,180,180)],{},product(),rates({A4:100,max:900,A3:900}));
  assert.equal(separate.price?.total,200);
  assert.equal(separate.dtfGroups?.length,2);
  // Соседние принты 90×100: две пары требуют A5, одна пара и два одиночных —
  // дороже. A3 может быть дешевле суммы, даже если прайс нетипичный.
  const row=[layer('a',70,100,90,100),layer('b',175,100,90,100),layer('c',280,100,90,100),layer('d',385,100,90,100)];
  const combined=quote(row,{},product(),rates({A6:60,A5:70,A4:95,A3:130,max:200}));
  assert.equal(combined.price?.total,130);
  assert.equal(combined.dtfGroups?.length,1);
  const two=quote(row,{},product(),rates({A6:60,A5:70,A4:95,A3:150,max:200}));
  assert.equal(two.price?.total,140);
  assert.deepEqual(two.dtfGroups?.map(g=>g.layerIndices),[[0,1],[2,3]]);
});

test('ДТФ: точная оптимизация перебирает варианты, а не только ближайшую пару',()=>{
  // При A6=100, A5=110, A4=300, A3=400 соседняя центральная пара
  // дала бы 310, две крайние пары дают 220; средняя пара ближе.
  const row=[layer('a',60,100,70,100),layer('b',165,100,70,100),layer('c',245,100,70,100),layer('d',350,100,70,100)];
  const result=quote(row,{},product(),rates({A6:100,A5:110,A4:300,A3:400,max:600}));
  assert.equal(result.price?.total,220);
  assert.deepEqual(result.dtfGroups?.map(g=>g.layerIndices),[[0,1],[2,3]]);
});

test('ДТФ: отдельные проверенные группы на каждом размере, ставка по общему тиражу',()=>{
  const p=product({pieces:[piece('front','Перед',{width:400,height:600,contour:[[0,0],[400,0],[400,600],[0,600]]})],
    sizes:[{name:'M',scale:1,widthCm:40,lengthCm:60},{name:'L',scale:1.2,widthCm:50,lengthCm:60}]});
  const result=quote([layer('a',105,250,190,280),layer('b',305,250,190,280)],
    {quantity:10,sizeQuantities:{M:6,L:4},size:'M'},p);
  assert.equal(result.price?.qty,10);
  assert.equal(result.price?.total,6*350+4*2*250); // M:390×280→A3; L: два A4 дешевле Макс. (500 вместо 520).
  assert.deepEqual(result.price?.lines.map(l=>[l.label,l.count,l.format,l.widthMm]),[['M · Перед',6,'A3',390],['L · Перед, принт 1',4,'A4',190],['L · Перед, принт 2',4,'A4',190]]);
  assert.deepEqual(result.dtfGroups?.map(g=>[g.size,g.format,g.layerIndices]),[['M','A3',[0,1]],['L','A4',[0]],['L','A4',[1]]]);
});

test('ДТФ: безопасная зона уменьшает формат, полностью скрытый слой не оплачивается',()=>{
  const p=product({pieces:[piece('front','Перед',{width:500,height:500,contour:[[0,0],[500,0],[500,500],[0,500]]})]});
  const layers=[layer('clip',100,200,210,300),layer('hidden',2,380,4,50)];
  const result=quote(layers,{safeMarginMm:10},p);
  assert.equal(result.price?.total,430);
  assert.equal(result.price?.lines[0].format,'A4');
  assert.equal(result.price?.lines[0].widthMm,195);
  assert.deepEqual(result.dtfGroups?.map(g=>g.layerIndices),[[0]]);
  assert.match(result.warnings.join(),/полностью скрыт безопасной зоной/);
  const empty=quote([layers[1]],{safeMarginMm:10},p);
  assert.equal(empty.price,null);
  assert.deepEqual(empty.dtfGroups,[]);
  assert.match(empty.problems.join(),/нет принтов/);
});

test('ДТФ: реальная вогнутая безопасная область, поворот и legacy-масштаб',()=>{
  const p=product({pieces:[piece('front','Перед',{width:400,height:400,contour:[[0,0],[100,0],[100,100],[300,100],[300,0],[400,0],[400,400],[0,400]]})],
    sizes:[{name:'M',scale:1.5}]});
  // В горловине нет видимой части. Поворот второй надписи меняет обе стороны.
  const result=quote([layer('outside',200,40,40,40),layer('turned',200,190,90,60,{rotation:90})],
    {safeMarginMm:15},p);
  assert.deepEqual(result.dtfGroups?.map(g=>g.layerIndices),[[1]]);
  assert.equal(result.price?.lines[0].format,'A6');
  assert.ok(Math.abs(result.price!.lines[0].widthMm!-90)<1e-8);
  assert.ok(Math.abs(result.price!.lines[0].heightMm!-135)<1e-8);
  assert.match(result.warnings.join(),/полностью скрыт/);
});

test('ДТФ: больше максимального формата и ручной тираж всё равно сохраняют производственный план',()=>{
  const big=quote([layer('a',400,300,600,300)]);
  assert.equal(big.price,null);
  assert.equal(big.dtfGroups?.[0].format,undefined);
  assert.deepEqual(big.dtfGroups?.[0].layerIndices,[0]);
  assert.match(big.problems.join(),/38 × 48/);
  const order=quote([layer('a',150,250,200,300),layer('b',365,250,200,300)],{quantity:1001});
  assert.equal(order.price,null);
  assert.match(order.problems.join(),/1000/);
  assert.equal(order.dtfGroups?.[0].format,'A3');
});

test('ДТФ: пятьдесят слоёв, устойчивый результат за ограниченное время и по цене не выше раздельной печати',()=>{
  const ls=Array.from({length:50},(_,i)=>layer(String(i),30+(i%10)*45,30+Math.floor(i/10)*45,30,30));
  const started=performance.now();
  const r=quote(ls);
  const elapsed=performance.now()-started;
  assert.ok(r.price);
  assert.ok(r.price.total<=50*210);
  assert.ok(elapsed<3000,`grouping took ${elapsed} ms`);
  assert.deepEqual(r.dtfGroups?.flatMap(g=>g.layerIndices).sort((a,b)=>a-b),ls.map((_,i)=>i));
  assert.deepEqual(quote(ls).dtfGroups,r.dtfGroups);
  assert.ok(r.dtfGroups?.every(g=>dtfFormat(g.x1-g.x0,g.y1-g.y0)));
});
test('ДТФ: объединение работает для A6, A5, A4, A3 и максимального формата, за пределами максимума — раздельно',()=>{
  for(const [w,h,gap,format,cost] of [
    [40,60,5,'A6',210],
    [80,120,5,'A5',320],
    [130,180,5,'A4',430],
    [200,300,15,'A3',540],
    [200,300,60,'Макс.',650],
    [200,300,80,'Макс.',650],
  ] as const){
    const layers=[layer('a',150,250,w,h),layer('b',150+w+gap,250,w,h)];
    const result=quote(layers);
    assert.equal(result.price?.total,cost,format);
    assert.equal(result.dtfGroups?.length,1,format);
    assert.equal(result.price?.lines[0].format,format);
    assert.equal(result.price?.lines[0].widthMm,2*w+gap);
    assert.equal(result.price?.lines[0].heightMm,h);
  }
  const outside=quote([layer('a',150,250,200,300),layer('b',440,250,200,300)]);
  assert.equal(outside.price?.total,860);
  assert.deepEqual(outside.dtfGroups?.map(g=>g.format),['A4','A4']);
});
