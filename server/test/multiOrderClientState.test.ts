import test from 'node:test';
import assert from 'node:assert/strict';
import type { Product, Project, MultiOrderDraftResponse, MultiOrderLine, MultiOrderTotals, PriceResponse } from '../../shared/types';
import { MultiOrderSession, lineFromResponse, lineProblem, restoreDesignSnapshot, type DraftRequest } from '../../web/src/multiOrderState';

const product:Product={id:'shirt',name:'Футболка',status:'published',version:2,patternId:'',pieces:[],colors:[],sizes:[{name:'M',scale:1}],techniques:['ДТФ-печать'],fabric:'',createdAt:'',updatedAt:''};
const project:Project={id:'project',productId:product.id,productVersion:2,color:'#ffffff',size:'M',technique:'ДТФ-печать',quantity:1,sizeQuantities:{M:1},
  layers:[{id:'p',pieceId:'front',type:'text',text:'Hi',color:'#123456',cx:50,cy:50,width:10,height:20,rotation:0,visible:true}],createdAt:'',updatedAt:''};
const price:PriceResponse={price:null,problems:[],warnings:[]};
const initial:MultiOrderLine={id:'line-a',product,project,price};
const response=(request:DraftRequest,revision:number):MultiOrderDraftResponse=>{
  const items=request.items.map(line=>({id:line.id,product,project:{...project,...line.project,colorwayCustomHex:line.project.colorwayCustomHex??undefined},price}));
  return {id:'draft-test',revision,items,totals:{quantity:items.reduce((n,x)=>n+x.project.quantity,0),knownTotal:0,knownPrintTotal:0,knownGarmentTotal:0,total:null,unpricedItems:items.length}};
};
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));

test('Клиент: единственная очередь сохранения не теряет изменения во время первого POST, следующий PUT использует полученную ревизию',async()=>{
  const line=lineFromResponse(initial);line.sourceProjectId='old-project';
  const session=new MultiOrderSession([line],line.id,()=>{});
  const calls:Array<{id:string|undefined,request:DraftRequest,resolve:(value:MultiOrderDraftResponse)=>void}>=[];
  const transport=(id:string|undefined,request:DraftRequest)=>new Promise<MultiOrderDraftResponse>(resolve=>calls.push({id,request,resolve}));
  const first=session.flush(transport);
  assert.equal(calls.length,1);assert.equal(calls[0].id,undefined);
  assert.equal(calls[0].request.revision,undefined);
  assert.equal(calls[0].request.items[0].sourceProjectId,'old-project');
  assert.equal(calls[0].request.items[0].project.productVersion,2);
  line.state.quantity=3;line.state.sizeQuantities={M:3};session.touch(line);
  const also=session.flush(transport);
  assert.equal(calls.length,1);
  calls[0].resolve(response(calls[0].request,1));
  await tick();
  assert.equal(calls.length,2);
  assert.equal(calls[1].id,'draft-test');
  assert.equal(calls[1].request.revision,1);
  assert.equal(calls[1].request.items[0].sourceProjectId,undefined);
  assert.equal(calls[1].request.items[0].project.quantity,3);
  assert.equal(line.state.quantity,3);
  assert.equal(session.totals,null);
  calls[1].resolve(response(calls[1].request,2));
  assert.equal((await first).revision,2);assert.equal((await also).revision,2);
  assert.equal(session.dirty,false);assert.equal((session.totals as MultiOrderTotals|null)?.quantity,3);
  assert.equal((await session.flush(transport)).revision,2);
  assert.equal(calls.length,2);
});
test('Клиент: 409 не перезаписывает несохранённые локальные данные; повтор без явного восстановления запрещён',async()=>{
  const previous=response({items:[{id:initial.id,project:{...project}}]},5);
  const line=lineFromResponse(previous.items[0]);
  const session=new MultiOrderSession([line],line.id,()=>{},previous);
  line.state.quantity=9;session.touch(line);
  let attempts=0;
  const conflict=async()=>{attempts++;throw Object.assign(new Error('Ревизия устарела'),{status:409});};
  await assert.rejects(session.flush(conflict),/Ревизия/);
  assert.equal(line.state.quantity,9);assert.equal(session.conflict,true);assert.equal(session.revision,5);
  await assert.rejects(session.flush(conflict),/Ревизия/);
  assert.equal(attempts,1);
  const fresh=new MultiOrderSession([lineFromResponse(initial)],initial.id,()=>{});
  await assert.rejects(fresh.flush(conflict),/Ревизия/);assert.equal(fresh.staleSelection,true);assert.equal(fresh.conflict,false);
});
test('Клиент: позиции имеют независимые копии макета; размер без видимого нанесения не допускается к общей заявке',()=>{
  const a=lineFromResponse(initial),b=lineFromResponse({...initial,id:'line-b'});
  a.state.layers[0].text='Другой макет';a.state.quantity=2;
  assert.equal(b.state.layers[0].text,'Hi');assert.equal(b.state.quantity,1);
  a.state.sizeQuantities={M:1,L:1};
  a.price={price:null,problems:[],warnings:[],dtfGroups:[{size:'M',pieceId:'front',layerIds:['p'],layerIndices:[0],label:'Перед',x0:1,y0:1,x1:10,y1:10}]};
  assert.match(lineProblem(a)!,/L/);
  assert.equal(lineProblem(b),undefined);
  b.state.layers[0].visible=false;assert.match(lineProblem(b)!,/видимый/);
});

test('Клиент: одинаковый белый корпус не объединяет цветовые сочетания и удаление произвольного цвета отправляется явно',async()=>{
  const mug:Product={...product,id:'mug',productMode:'volume'};
  const a=lineFromResponse({...initial,product:mug,project:{...project,productId:mug.id,optionId:'colored',colorwayId:'blue',colorwayCustomHex:'#ff0000'}});
  const b=lineFromResponse({...initial,id:'line-b',product:mug,project:{...project,productId:mug.id,optionId:'colored',colorwayId:'red'}});
  const set=new MultiOrderSession([a,b],a.id,()=>{});
  const requests:DraftRequest[]=[];
  const transport=async(_id:string|undefined,request:DraftRequest)=>{
    requests.push(request);
    const saved=response(request,requests.length);
    return {...saved,items:saved.items.map(item=>({...item,product:mug}))};
  };
  await set.flush(transport);
  assert.equal(requests[0].items[0].project.colorwayCustomHex,'#ff0000');
  assert.equal(requests[0].items[1].project.colorwayCustomHex,null);
  assert.equal(requests[0].items[0].project.color,requests[0].items[1].project.color);
  assert.notEqual(requests[0].items[0].project.colorwayId,requests[0].items[1].project.colorwayId);
  a.state.colorwayCustomHex=undefined;set.touch(a);await set.flush(transport);
  assert.equal(requests[1].items[0].project.colorwayId,'blue');
  assert.equal(requests[1].items[0].project.colorwayCustomHex,null);
  a.state.colorwayId='red';set.touch(a);await set.flush(transport);
  assert.equal(requests[2].items[0].project.colorwayId,'red');
  assert.equal(requests[2].items[0].project.colorwayCustomHex,null);
  assert.equal(b.state.colorwayId,'red');
  assert.equal(b.state.colorwayCustomHex,undefined);
  a.state.colorwayId='blue';a.state.colorwayCustomHex='#123456';set.touch(a);await set.flush(transport);
  const aRestored=lineFromResponse(set.lastResponse!.items[0]);
  assert.equal(aRestored.state.colorwayId,'blue');
  assert.equal(aRestored.state.colorwayCustomHex,'#123456');
  assert.equal(aRestored.state.color,'#ffffff');
  assert.equal(b.state.colorwayCustomHex,undefined);
});

test('Клиент: отмена и повтор восстанавливают ID исполнения и очищают собственный оттенок при возврате на складской цвет',()=>{
  const line=lineFromResponse(initial);
  const old={layers:line.state.layers,color:'#ffffff',optionId:'plain'};
  const blue={...old,optionId:'colored',colorwayId:'blue'};
  const custom={...blue,colorwayCustomHex:'#123456'};
  const red={...blue,colorwayId:'red'};
  const quantity=line.state.quantity;
  for(const snapshot of [blue,custom,red,custom,blue,old,blue,custom,red]){
    restoreDesignSnapshot(line.state,snapshot);
    assert.equal(line.state.colorwayId,('colorwayId' in snapshot?snapshot.colorwayId:undefined));
    assert.equal(line.state.colorwayCustomHex,('colorwayCustomHex' in snapshot?snapshot.colorwayCustomHex:undefined));
    assert.equal(line.state.color,'#ffffff');
    assert.equal(line.state.quantity,quantity);
    assert.deepEqual(line.state.layers,old.layers);
  }
  assert.notEqual(line.state.layers,old.layers);
});
