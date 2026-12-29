import type { MultiOrderDraftResponse, MultiOrderLine, MultiOrderSnapshot, Product, Project } from '../../shared/types';
import { aggregateMultiOrder, MAX_ORDER_DRAFT_ITEMS, MAX_ORDER_DRAFT_LAYERS } from '../../shared/multiOrder';
import { ScreenQuoteEngine, getScreenSettings, isScreenProject, screenPrintsPresent, verifyScreenSources } from './screenQuote';
import { effectiveSafeMargin, isApparel, printPricingMode, printTechniqueName, sizeMode } from '../../shared/productMode';
import { variants } from '../../shared/sizing';
import { groupPrints } from '../../shared/prints';
import { printApplicationConflict } from '../../shared/printApplications';
import { screenEffectChoices } from '../../shared/screenSettings';
import type { Db } from './db';
import { getBranding } from './branding';
import { HttpError } from './guards';
import { nowIso, uuid } from './sanitize';

export interface OrderDraftItem { id:string; project:Project }
export interface OrderDraftRecord { id:string; revision:number; items:OrderDraftItem[]; createdAt:string; updatedAt:string }
type InputItem={id:string;project:Record<string,unknown>;sourceProjectId?:string;sourceLineId?:string};
const uuidRe=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxQuantity=100_000,maxSizeRows=40,maxWorkUnits=400;

function object(raw:unknown):raw is Record<string,unknown> {
  return !!raw && typeof raw==='object' && !Array.isArray(raw);
}
export function draftRevision(raw:unknown):number {
  if(typeof raw!=='number'||!Number.isSafeInteger(raw)||raw<1)throw new HttpError(400,'Проверьте версию набора.');
  return raw;
}
function parseItems(raw:unknown):InputItem[] {
  if(!Array.isArray(raw)||raw.length<1||raw.length>MAX_ORDER_DRAFT_ITEMS)
    throw new HttpError(400,'В наборе должно быть от 1 до '+MAX_ORDER_DRAFT_ITEMS+' позиций.');
  const ids=new Set<string>();
  let totalLayers=0;
  return raw.map((item,i)=>{
    const prefix='Позиция '+(i+1)+': ';
    if(!object(item)||typeof item.id!=='string'||!uuidRe.test(item.id)||ids.has(item.id.toLowerCase()))
      throw new HttpError(400,prefix+'некорректный или повторяющийся идентификатор позиции.');
    ids.add(item.id.toLowerCase());
    if(!object(item.project)||typeof item.project.productId!=='string'||!item.project.productId||item.project.productId.length>80)
      throw new HttpError(400,prefix+'выберите изделие.');
    if(item.sourceProjectId!==undefined&&(typeof item.sourceProjectId!=='string'||!/^[-\w]{8,64}$/.test(item.sourceProjectId)))
      throw new HttpError(400,prefix+'некорректная ссылка на исходный макет.');
    if(item.sourceLineId!==undefined&&(typeof item.sourceLineId!=='string'||!uuidRe.test(item.sourceLineId)||item.sourceLineId===item.id))
      throw new HttpError(400,prefix+'некорректная исходная позиция.');
    if(item.sourceLineId!==undefined&&item.sourceProjectId!==undefined)
      throw new HttpError(400,prefix+'выберите только один источник копирования.');
    if(item.project.layers!==undefined) {
      if(!Array.isArray(item.project.layers)||item.project.layers.length>50)throw new HttpError(400,prefix+'доступно до 50 слоёв.');
      totalLayers+=item.project.layers.length;
      if(totalLayers>MAX_ORDER_DRAFT_LAYERS)throw new HttpError(400,'Слишком много слоёв во всём наборе (максимум '+MAX_ORDER_DRAFT_LAYERS+').');
    }
    const n=item.project.quantity;
    if(n!==undefined&&(typeof n!=='number'||!Number.isInteger(n)||n<0||n>maxQuantity))
      throw new HttpError(400,prefix+'количество должно быть целым числом от 0 до 100 000.');
    const version=item.project.productVersion;
    if(version!==undefined&&(typeof version!=='number'||!Number.isSafeInteger(version)||version<1))
      throw new HttpError(400,prefix+'проверьте версию изделия.');
    return {id:item.id,project:item.project,sourceLineId:item.sourceLineId,sourceProjectId:item.sourceProjectId} as InputItem;
  });
}
function checkBudget(items:readonly OrderDraftItem[]) {
  let qty=0,layers=0,sizeRows=0,work=0;
  for(const {project} of items) {
    qty+=project.quantity;
    layers+=project.layers.length;
    const active=project.sizeQuantities?Object.values(project.sizeQuantities).filter(n=>n>0).length:project.quantity>0?1:0;
    sizeRows+=active;
    work+=Math.max(1,active)*project.layers.length;
  }
  if(qty>maxQuantity)throw new HttpError(400,'Общий тираж набора не должен превышать 100 000 шт.');
  if(layers>MAX_ORDER_DRAFT_LAYERS)throw new HttpError(400,'Слишком много слоёв во всём наборе (максимум '+MAX_ORDER_DRAFT_LAYERS+').');
  if(sizeRows>maxSizeRows||work>maxWorkUnits)
    throw new HttpError(400,'Слишком много размеров и нанесений в одном наборе. Разделите его на несколько заявок.');
}
function positionError(index:number,e:unknown):never {
  if(e instanceof HttpError)throw new HttpError(e.status,'Позиция '+(index+1)+': '+e.message,e.details);
  throw e;
}

export class OrderDrafts {
  constructor(private db:Db,private buildProject:(body:any,product:Product,existing?:Project)=>Project,
    private latestProduct:(id:unknown)=>Product,private projectProduct:(project:Project)=>Product,private screenQuotes:ScreenQuoteEngine,private ensureFont:(id:import('../../shared/textTypography').TypographyFontId)=>void) {}

  prepare(raw:unknown,existing?:OrderDraftRecord):OrderDraftRecord {
    if(!object(raw))throw new HttpError(400,'Проверьте состав набора.');
    const incoming=parseItems(raw.items);
    const previous=new Map(existing?.items.map(item=>[item.id,item])??[]);
    const requested=new Map(incoming.map((item,index)=>[item.id,{item,index}]));
    const built=new Map<string,OrderDraftItem>(),resolving=new Set<string>();
    const build=(item:InputItem,index:number):OrderDraftItem=>{
      const done=built.get(item.id);
      if(done)return done;
      if(resolving.has(item.id))throw new HttpError(400,'Циклическая ссылка между позициями набора.');
      resolving.add(item.id);
      try {
        const old=previous.get(item.id);
        const same=old&&old.project.productId===item.project.productId?old.project:undefined;
        let source:Project|undefined=same;
        if(!same&&item.sourceLineId) {
          const ref=requested.get(item.sourceLineId);
          // Если исходная строка присутствует в новом составе, её актуальные
          // данные важнее старого черновика; если удалена — допустима прежняя копия.
          source=ref?build(ref.item,ref.index).project:previous.get(item.sourceLineId)?.project;
          if(!source)throw new HttpError(404,'Исходная позиция не найдена в этом наборе.');
        }
        if(!same&&item.sourceProjectId) {
          source=this.db.getProject(item.sourceProjectId)??undefined;
          if(!source)throw new HttpError(404,'Исходный макет не найден.');
        }
        if(source&&source.productId!==item.project.productId)
          throw new HttpError(409,'Исходный макет принадлежит другому изделию.');
        const product=source?this.projectProduct(source):this.latestProduct(item.project.productId);
        if(item.project.productVersion!==undefined&&item.project.productVersion!==product.version)
          throw new HttpError(409,'Версия изделия изменилась. Обновите карточку и проверьте размещение принта.');
        // Полное состояние, присланное клиентом, не наследует скрытые поля
        // автоматически (например, пользователь мог снять цвет поставщика).
        const partialCopy=item.project.layers===undefined&&!!source;
        const state:Record<string,unknown>=partialCopy?{...source,...item.project}:{...item.project};
        if(partialCopy&&Object.hasOwn(item.project,'quantity')&&!Object.hasOwn(item.project,'sizeQuantities'))
          delete state.sizeQuantities;
        if(partialCopy&&source&&!Object.hasOwn(item.project,'supplierColor')&&
          ((Object.hasOwn(item.project,'color')&&state.color!==source.color)||(Object.hasOwn(item.project,'optionId')&&state.optionId!==source.optionId)))
          delete state.supplierColor;
        // An inherited design keeps its selected stock scheme and custom tint
        // only while the same product option/scheme is still selected.
        if(partialCopy&&source&&Object.hasOwn(item.project,'optionId')&&state.optionId!==source.optionId){
          if(!Object.hasOwn(item.project,'colorwayId'))delete state.colorwayId;
          if(!Object.hasOwn(item.project,'colorwayCustomHex'))delete state.colorwayCustomHex;
        }else if(partialCopy&&source&&Object.hasOwn(item.project,'colorwayId')&&state.colorwayId!==source.colorwayId&&
          !Object.hasOwn(item.project,'colorwayCustomHex'))delete state.colorwayCustomHex;
        if(!Array.isArray(state.layers))state.layers=[];
        if(source)state.layers=(state.layers as unknown[]).map((layer,i)=>{
          const oldLayer=source?.layers[i];
          // Старые API-клиенты могут не передавать ID слоя. Явные ID остаются
          // авторитетными; при повторе той же позиции сохраняем серверный ID.
          return object(layer)&&(layer.id===undefined||typeof layer.id==='string'&&!layer.id.trim())&&
            oldLayer&&oldLayer.pieceId===layer.pieceId&&oldLayer.type===(layer.type==='text'?'text':'image')
            ? {...layer,id:oldLayer.id}:layer;
        });
        if(state.quantity===0&&state.sizeQuantities===undefined)
          state.sizeQuantities=Object.fromEntries(product.sizes.map(row=>[row.name,0]));
        const canonical=this.buildProject(state,product,source);
        const t=nowIso();
        const project={...canonical,
          ...(same?{}:{id:uuid(),createdAt:t,orderedAt:undefined}),
          safeMarginMm:effectiveSafeMargin(product,getBranding(this.db).safeMarginMm),
        };
        const line={id:item.id,project};
        built.set(item.id,line);
        return line;
      } catch(e) {positionError(index,e);}
      finally {resolving.delete(item.id);}
    };
    const items=incoming.map(build);
    checkBudget(items);
    const t=nowIso();
    // Сохранение неизменившегося состава не создаёт новую заявку при повторе
    // после потери сетевого ответа. Живая цена и глобальные отступы не являются
    // изменениями, внесёнными клиентом в макет.
    const semantic=(lines:readonly OrderDraftItem[])=>JSON.stringify(lines.map(({id,project:{updatedAt:_,safeMarginMm:__,orderedAt:___,...state}})=>({id,project:state})));
    const same=!!existing&&semantic(items)===semantic(existing.items);
    return {id:existing?.id??uuid(),revision:existing?existing.revision+(same?0:1):1,items,createdAt:existing?.createdAt??t,updatedAt:t};
  }

  async response(draft:OrderDraftRecord):Promise<MultiOrderDraftResponse> {
    const pricing=this.db.getPricing(),globalMargin=getBranding(this.db).safeMarginMm;
    const prepared=draft.items.map(({id,project:stored},i)=>{
      try {
        const product=this.projectProduct(stored);
        const project={...stored,technique:isScreenProject(product,stored)?stored.technique:printTechniqueName(product),safeMarginMm:effectiveSafeMargin(product,globalMargin)};
        return {id,project,product};
      }catch(e){positionError(i,e);}
    });
    const hasScreen=prepared.some(({project,product})=>isScreenProject(product,project));
    const settings=hasScreen?getScreenSettings(this.db):undefined;
    const prices=await this.screenQuotes.prices(prepared,pricing,settings);
    if(hasScreen&&(settings!==getScreenSettings(this.db)||JSON.stringify(pricing)!==JSON.stringify(this.db.getPricing())||
       prepared.some(({product,project})=>project.safeMarginMm!==effectiveSafeMargin(product,getBranding(this.db).safeMarginMm))))
      throw new HttpError(409,'Настройки расчёта изменились. Обновите набор и проверьте цену.');
    const items:MultiOrderLine[]=prepared.map(item=>({...item,price:prices.get(item.id)!}));
    return {id:draft.id,revision:draft.revision,items,totals:aggregateMultiOrder(items)};
  }

  async snapshot(draft:OrderDraftRecord,safeMargins:unknown):Promise<MultiOrderSnapshot> {
    checkBudget(draft.items);
    if(!object(safeMargins)||Object.keys(safeMargins).length!==draft.items.length||
      !draft.items.every(item=>Object.hasOwn(safeMargins,item.id)&&typeof safeMargins[item.id]==='number'&&
        Number.isInteger(safeMargins[item.id])&&Number(safeMargins[item.id])>=0&&Number(safeMargins[item.id])<=50))
      throw new HttpError(400,'Проверьте безопасные зоны всех позиций набора.');
    const pricing=this.db.getPricing(),globalMargin=getBranding(this.db).safeMarginMm,orderedAt=nowIso();
    const prepared=draft.items.map(({id,project:stored},i)=>{
      try {
        const product=this.projectProduct(stored);
        const safeMarginMm=effectiveSafeMargin(product,globalMargin);
        if(safeMargins[id]!==safeMarginMm)
          throw new HttpError(409,'Настройка безопасной зоны изменилась. Обновите набор и проверьте макет.');
        // Повторно проверяем загрузки, шрифты и доступность исходной версии
        // непосредственно перед сохранением полной неизменяемой заявки.
        const project={...this.buildProject(stored,product,stored),safeMarginMm,orderedAt};
        if(!project.quantity)throw new HttpError(400,'Укажите количество изделий.');
        const rows=variants(product,project);
        if(!rows.length)throw new HttpError(400,'Укажите количество изделий.');
        if(!isScreenProject(product,project)&&isApparel(product)&&printPricingMode(product)==='dtf')for(const row of rows)
          if(!groupPrints(row.product,row.project).prints.length)
            throw new HttpError(422,'В макете нет принтов внутри зон печати. Размер '+row.project.size);
        return {id,project,product,rows};
      }catch(e){positionError(i,e);}
    });
    const hasScreen=prepared.some(({project,product})=>isScreenProject(product,project));
    const screenSettings=hasScreen?getScreenSettings(this.db):undefined;
    // Identical physical screen-form runs can span different sizes and positions.
    // DTF is deliberately still priced independently for each order item.
    const prices=await this.screenQuotes.prices(prepared,pricing,screenSettings,false);
    const items:MultiOrderLine[]=prepared.map(({id,project,product,rows},i)=>{
      try {
        const price=prices.get(id)!;
        if(isScreenProject(product,project)){
          const conflict=printApplicationConflict(project,screenEffectChoices(screenSettings!));if(conflict)throw new HttpError(422,conflict);
          screenPrintsPresent(product,project,price,screenSettings!);verifyScreenSources(this.db,project,this.ensureFont);
        }
        else if(price.dtfGroups||!isApparel(product)||printPricingMode(product)==='quote')for(const row of rows)
          if(!price.dtfGroups?.some(group=>group.size===row.project.size))
            throw new HttpError(422,'Нет видимых принтов внутри безопасной зоны нанесения.'+
              (sizeMode(product)==='fixed'?'':' Размер '+row.project.size+'.')+' Переместите принты внутрь зоны.');
        return {id,project,product,price};
      }catch(e){positionError(i,e);}
    });
    if(hasScreen&&(screenSettings!==getScreenSettings(this.db)||JSON.stringify(pricing)!==JSON.stringify(this.db.getPricing())||
       prepared.some(({product,project})=>project.safeMarginMm!==effectiveSafeMargin(product,getBranding(this.db).safeMarginMm))))
      throw new HttpError(409,'Настройки расчёта изменились. Обновите набор и проверьте цену.');
    return {kind:'multi',draftId:draft.id,items,totals:aggregateMultiOrder(items)};
  }
}
