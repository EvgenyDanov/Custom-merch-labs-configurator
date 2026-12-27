import type { Layer, PriceResponse, Product, Project, MultiOrderDraftResponse, MultiOrderTotals } from '../../shared/types';
import { effectiveDpi, sizeScale } from '../../shared/prints';
import { baseSize, moveLayers, referenceMeasures, sizedProduct } from '../../shared/sizing';
import { printMetrics } from '../../shared/measure';
import { defaultRotation } from '../../shared/layout';
import { garmentPrice, selectedOption, sewing, stockColors, optionLabel } from '../../shared/productOptions';
import { isDarkColor } from '../../shared/colors';
import { ApiError, api, h, uuid, ensureTextFont, onTextFontLoaded, getTextFontCatalog, getTextFontEntry, refreshTextFontCatalog } from './api';
import { DEFAULT_TYPOGRAPHY, normalizeTypography, typographyFontCss, typographyFontFamily, withSupportedTypography, type TextTypography, type TypographyFontId } from '../../shared/textTypography';
import { channels, channelKeys, contactProblem, formatPhone, telegramProfile, type Channel } from '../../shared/contact';
import { Editor2D, type ViewState } from './editor2d';
import { Preview3D } from './preview3d';
import { showNotice } from './notice';
import { watchBranding } from './branding';
import { defaultBranding, parsePrivacyPolicyUrl } from '../../shared/branding';
import { feedbackLink, panelControls } from './panels';
import { cropPng, uploadPrint } from './printUpload';
import { croppedPlacement } from '../../shared/printBounds';
import type { Notice } from '../../shared/notice';
import { supplierColorLabel, type SupplierColorSelection } from '../../shared/supplierPalettes';
import { openSupplierPalettePicker } from './supplierPalettePicker';
import { catalogTrigger, openProductCatalog, openVariantCatalog } from './productCatalog';
import { MultiOrderSession, lineFromResponse, lineProblem, type LocalOrderLine } from './multiOrderState';
import { orderPanel, linePriceText, multiTotalsText } from './multiOrder';
import { MAX_ORDER_DRAFT_ITEMS, MAX_ORDER_DRAFT_LAYERS } from '../../shared/multiOrder';
import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, normalizePrintSafeZoneSettings } from '../../shared/printSafeZoneSettings';
import { DEFAULT_LIGHTING_3D, normalizeLighting3D } from '../../shared/lighting3d';
import { isApparel, productMode, sizeMode, printPricingMode, printTechniqueName, effectiveSafeMargin, supportsScreenPrinting } from '../../shared/productMode';
import { DTF_NAME } from '../../shared/dtf';
import { SCREEN_TECHNIQUE, SCREEN_TECHNOLOGY_LABELS, DEFAULT_SCREEN_EQUIPMENT, screenFits, screenInitialFit, screenGroupsReady, screenResizeAllowed, screenLimitText, screenInkDetails, screenEffectProblem, screenSmallRunWarning, type ScreenEquipment, type ScreenPublicSettings, type ScreenRecommendation, type ScreenTechnologyId } from './screenPrintingClient';
import './screenPrintingClient.css';

// Не связываем критический код конструктора со сторонней аналитикой:
// блокировщик может не пропустить как библиотеку Метрики, так и её загрузчик.
if (document.querySelector('meta[name="cml-metrika-counter"]')) {
  void import('./metrika').then(m=>m.startMetrika()).catch(()=>{});
}

interface State {
  optionId?: string;
  color: string;
  supplierColor?: SupplierColorSelection;
  size: string;
  technique: string;
  quantity: number;
  sizeQuantities?: Record<string,number>;
  layers: Layer[];
  screenPrinting?: Project['screenPrinting'];
}

const DRAFT_KEY = 'labs-draft-sizes';
const brand = h('div', {});
const offerNote = h('div', { class: 'offer-note muted small-t' }, 'Сайт не является публичной офертой');
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let products: Product[] = [];
// Сохранённый макет продолжает использовать свою опубликованную версию.
// Актуальный каталог для него загружается только при открытии выбора.
let publishedCatalog: Product[]|null=null;
let product: Product | null = null;
let state: State = { color: '', size: '', technique: '', quantity: 0, layers: [] };
let projectId: string | null = null;
let priceResp: PriceResponse | null = null;
let priceError = '';
let busy = false;
const labels = new Map<string, string>(); // подписи слоёв-изображений: имя файла, как загрузил клиент

let safeZoneConfig={...DEFAULT_PRINT_SAFE_ZONE_SETTINGS};
let lightingConfig={...DEFAULT_LIGHTING_3D};
const currentMargin=()=>product ? effectiveSafeMargin(product,safeZoneConfig.safeMarginMm) : safeZoneConfig.safeMarginMm;
function applySafeZoneSettings() {
  const margin=currentMargin();
  const generic=product && !isApparel(product);
  editor?.setSafeZoneSettings({...safeZoneConfig,safeMarginMm:margin,
    ...(generic ? {safeZoneMessage:'Принт выходит за границы зоны нанесения. Часть изображения будет обрезана.'} : {})});
  preview?.setSafeMargin(margin);
}
let privacyPolicyUrl=defaultBranding.privacyPolicyUrl;
let editor: Editor2D;
let preview: Preview3D;
let priceTimer = 0;
let priceSeq = 0;
let lastView: ViewState | undefined;
const RULER_LEFT = 32, RULER_TOP = 26;

// ---------- вспомогательное ----------
function toast(msg: string, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
const scale = () => (product ? sizeScale(product, state.size) : 1);
const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const rub = (n: number) => `${fmt(n)} ₽`;

function saveDraft() {
  if (!product || projectId || multi) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ productId: product.id, version: product.version, state, labels: [...labels] }));
  } catch {
    /* хранилище недоступно: черновик просто не сохранится */
  }
}
function loadDraft(): { productId: string; version: number; state: State; labels: Array<[string, string]> } | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ничего */
  }
}

// ---------- multi-item order draft ----------
// A single configured product remains the legacy project until the customer explicitly adds a line.
const SINGLE_LINE='current';
let multi:MultiOrderSession|null=null;
let orderPanelExpanded=false;
const activeLineId=()=>multi?.activeId??SINGLE_LINE;
const originalProduct=(p:Product)=>multi?.active?.product??products.find(x=>x.id===p.id&&x.version===p.version)??p;
const otherQuantity=()=>multi?multi.items.reduce((sum,line)=>sum+(line.id===multi!.activeId?0:line.state.quantity),0):0;
const allLayerCount=()=>multi?multi.items.reduce((sum,line)=>sum+line.state.layers.length,0):state.layers.length;
const currentQuantityLimit=()=>Math.max(0,100000-otherQuantity());
const canAddLayer=()=>!multi||allLayerCount()<MAX_ORDER_DRAFT_LAYERS;

function singleLine(id=SINGLE_LINE):LocalOrderLine {
  return {id,product:originalProduct(product!),state:structuredClone(state),price:priceResp,stamp:0,
    ...(projectId?{sourceProjectId:projectId}:{}),labels:[...labels],edits:structuredClone(edits),cursor,
    selectedId:editor.selectedId,activePieceId:editor.activePieceId,zoom:lastView?.scale??1,panel:$('app').dataset.panel};
}
function captureActive() {
  const line=multi?.active;
  if(!line)return;
  line.state=state;
  line.labels=[...labels];
  line.edits=structuredClone(edits);
  line.cursor=cursor;
  line.selectedId=editor.selectedId;
  line.activePieceId=editor.activePieceId;
  line.zoom=lastView?.scale??1;
  line.panel=$('app').dataset.panel;
}
function blankLine(p:Product):LocalOrderLine {
  return {id:uuid(),product:p,state:{color:'',size:baseSize(p),technique:printTechniqueName(p),quantity:0,layers:[]},
    price:null,stamp:0,labels:[],edits:[],cursor:-1,panel:'order',zoom:1};
}
function cloneLine(line:LocalOrderLine,sourceLineId?:string):LocalOrderLine {
  return {id:uuid(),product:line.product,state:structuredClone(line.state),price:line.price,stamp:0,
    ...(sourceLineId?{sourceLineId}:line.sourceProjectId?{sourceProjectId:line.sourceProjectId}:{}),
    labels:structuredClone(line.labels),edits:[],cursor:-1,
    selectedId:line.selectedId,activePieceId:line.activePieceId,zoom:line.zoom,panel:line.panel};
}
function activateOrderLine(id:string,capture=true) {
  const session=multi, line=session?.items.find(item=>item.id===id);
  if(!session||!line)return;
  if(capture&&id===session.activeId)return;
  if(capture)captureActive();
  session.activeId=id;
  labels.clear();for(const [file,name] of line.labels)labels.set(file,name);
  setProduct(line.product,line.state,false);
  line.state=state;
  if(line.edits.length){edits.splice(0,edits.length,...structuredClone(line.edits));cursor=Math.min(line.cursor,edits.length-1);}
  editor.resetView();
  if(line.zoom&&line.zoom!==1)editor.zoomBy(line.zoom);
  if(line.activePieceId&&product?.pieces.some(p=>p.id===line.activePieceId))editor.setActivePiece(line.activePieceId);
  if(line.selectedId&&state.layers.some(l=>l.id===line.selectedId))editor.select(line.selectedId);
  showPanel(line.panel??'order');
  priceResp=line.price;priceError='';
  renderPrice();renderActions();renderMultiPanel();updateRecommendation();
}
function multiUpdated() {
  const session=multi;
  if(!session)return;
  if(session.id&&location.hash!=='#order='+session.id) {
    // Stop optional replay before putting the private order capability in the address.
    window.dispatchEvent(new Event('cml-before-project-link'));
    history.replaceState(null,'','#order='+session.id);
    clearDraft();
  }
  const line=session.active;
  // Only an untouched new line may adopt a newly published version from the server.
  if(line&&state!==line.state){activateOrderLine(line.id,false);return;}
  priceResp=line?.price??null;
  priceError='';
  renderPrice();renderActions();renderMultiPanel();updateRecommendation();
}
function installMulti(response:MultiOrderDraftResponse) {
  clearTimeout(priceTimer);priceSeq++;projectId=null;
  const items=response.items.map(lineFromResponse);
  if(!items.length)throw new ApiError('Заказ не содержит позиций.');
  multi=new MultiOrderSession(items,items[0].id,multiUpdated,response);
  orderPanelExpanded=true;
  products=items.map(line=>line.product);
  activateOrderLine(items[0].id,false);
}
function startMulti(first:LocalOrderLine,next:LocalOrderLine) {
  clearTimeout(priceTimer);priceSeq++;
  // Copy the current legacy project; never PUT it as part of conversion.
  projectId=null;
  multi=new MultiOrderSession([first,next],next.id,multiUpdated);
  orderPanelExpanded=true;
  activateOrderLine(next.id,false);
  queueMultiSave(0);
}
function queueMultiSave(delay=350) {
  clearTimeout(priceTimer);
  if(!multi||multi.conflict||multi.staleSelection)return;
  priceTimer=window.setTimeout(()=>void refreshMulti(),delay);
}
async function refreshMulti(requireSave=false):Promise<MultiOrderDraftResponse|undefined> {
  const session=multi;
  if(!session)return;
  captureActive();
  try {
    return await session.flush((id,payload)=>api<MultiOrderDraftResponse>(id?'/api/order-drafts/'+encodeURIComponent(id):'/api/order-drafts',
      {method:id?'PUT':'POST',json:payload}));
  } catch(error) {
    if(requireSave)throw error;
    return undefined;
  }
}
function markMultiChanged(line?:LocalOrderLine,delay=350) {
  if(!multi)return;
  clearRecommendation();
  multi.touch(line);
  if(line?.id===multi.activeId){priceResp=null;priceError='';}
  renderPrice();renderActions();renderMultiPanel();queueMultiSave(delay);
}
async function ensureMultiSaved() {
  if(!multi)throw new ApiError('Сначала добавьте изделие.');
  clearTimeout(priceTimer);captureActive();
  await verifyVisibleTextFonts();
  const response=await refreshMulti(true);
  if(!response||!multi||multi.dirty)throw new ApiError('Заказ ещё не сохранён. Повторите попытку.');
  return response;
}
async function chooseOrderAddition() {
  const anchor=activeLineId();
  if(!product||busy||interacting)return;
  const productId=product.id,version=product.version;
  if(multi&&multi.items.length>=MAX_ORDER_DRAFT_ITEMS)return toast('В заказе может быть не более 10 позиций.',true);
  try{
    if(!publishedCatalog)publishedCatalog=await api<Product[]>('/api/products');
    if(anchor!==activeLineId()||product?.id!==productId||product.version!==version)return;
    if(!publishedCatalog.length)return toast('Нет доступных изделий для добавления.',true);
    openProductCatalog(publishedCatalog,'',id=>{
      const p=publishedCatalog?.find(item=>item.id===id);
      if(!p||!product||anchor!==activeLineId()||busy||interacting)return false;
      const next=blankLine(p);
      if(!multi){startMulti(singleLine(uuid()),next);return;}
      if(multi.items.length>=MAX_ORDER_DRAFT_ITEMS)return false;
      captureActive();
      multi.items.push(next);orderPanelExpanded=true;
      activateOrderLine(next.id,false);
      markMultiChanged(next,0);
    });
  }catch(error){toast(error instanceof ApiError?error.message:'Не удалось загрузить каталог.',true);}
}
async function duplicateOrderLine(id:string) {
  if(busy||interacting)return;
  if(!multi){
    if(!product)return;
    const first=singleLine(uuid());
    if(first.state.layers.length*2>MAX_ORDER_DRAFT_LAYERS || first.state.quantity*2>100000)
      return toast('Дублирование превысит лимит слоёв или количества в заказе.',true);
    startMulti(first,cloneLine(first));return;
  }
  const session=multi;
  if(session.items.length>=MAX_ORDER_DRAFT_ITEMS)return;
  captureActive();
  const line=session.items.find(item=>item.id===id);
  if(!line)return;
  if(allLayerCount()+line.state.layers.length>MAX_ORDER_DRAFT_LAYERS || session.items.reduce((n,x)=>n+x.state.quantity,0)+line.state.quantity>100000)
    return toast('Дублирование превысит лимит слоёв или количества в заказе.',true);
  // A new copied item must refer to an already accepted draft line so its original
  // published version is retained even if the catalog has since changed.
  await guard(async()=>{
    await refreshMulti(true);
    if(multi!==session||!session.items.includes(line))return;
    captureActive();
    const next=cloneLine(line,line.id);
    session.items.splice(session.items.indexOf(line)+1,0,next);
    orderPanelExpanded=true;
    activateOrderLine(next.id,false);
    markMultiChanged(next,0);
  });
}
function moveOrderLine(id:string,delta:-1|1) {
  if(!multi||busy||interacting)return;
  const items=multi.items,index=items.findIndex(line=>line.id===id),target=index+delta;
  if(index<0||target<0||target>=items.length)return;
  captureActive();
  [items[index],items[target]]=[items[target],items[index]];
  markMultiChanged(undefined,0);
}
function removeOrderLine(id:string) {
  if(!multi||multi.items.length<=1||busy||interacting)return;
  const index=multi.items.findIndex(line=>line.id===id);
  if(index<0)return;
  const line=multi.items[index];
  if(!confirm('Удалить позицию «'+line.product.name+'» вместе с её макетом и количеством?'))return;
  captureActive();
  multi.items.splice(index,1);
  if(multi.activeId===id)activateOrderLine(multi.items[Math.min(index,multi.items.length-1)].id,false);
  markMultiChanged(undefined,0);
}
function replaceOrderLine(p:Product) {
  if(!multi)return;
  captureActive();
  const index=multi.items.findIndex(line=>line.id===multi!.activeId);
  if(index<0)return;
  const next=blankLine(p);
  multi.items.splice(index,1,next);
  activateOrderLine(next.id,false);
  markMultiChanged(next,0);
}
async function reloadOrderDraft() {
  if(!multi)return;
  if(multi.id){
    if(!confirm('Загрузить сохранённую версию заказа? Несохранённые изменения в этой вкладке будут потеряны.'))return;
    const id=multi.id;
    await guard(async()=>installMulti(await api<MultiOrderDraftResponse>('/api/order-drafts/'+encodeURIComponent(id))));
    return;
  }
  // An initial draft has no saved version to reload. Refresh the public catalog;
  // never reinterpret layers from an old geometry as if they were made on a new one.
  const session=multi;
  await guard(async()=>{
    publishedCatalog=await api<Product[]>('/api/products');
    const changed=session.items.filter(line=>!line.sourceProjectId&&!publishedCatalog!.some(p=>p.id===line.product.id&&p.version===line.product.version));
    const unavailable=changed.filter(line=>!publishedCatalog!.some(p=>p.id===line.product.id));
    if(unavailable.length)throw new ApiError('Эти изделия больше недоступны: '+unavailable.map(line=>line.product.name).join(', ')+'. Удалите или замените соответствующие позиции.');
    if(changed.length&&!confirm('Обновились изделия: '+changed.map(line=>line.product.name).join(', ')+'. Заменить только эти позиции на актуальные версии без макетов и количества?'))return;
    captureActive();
    let nextActive=session.activeId;
    for(const line of changed) {
      const current=publishedCatalog.find(p=>p.id===line.product.id)!;
      const next=blankLine(current);
      session.items.splice(session.items.indexOf(line),1,next);
      if(nextActive===line.id)nextActive=next.id;
    }
    session.staleSelection=false;
    session.error='';
    if(nextActive!==session.activeId)activateOrderLine(nextActive,false);
    markMultiChanged(undefined,0);
  });
}
function renderMultiPanel() {
  const box=document.getElementById('multi-order-host');
  if(!box||!product)return;
  const scroll=box.querySelector<HTMLElement>('.multi-order-lines')?.scrollTop??0;
  const focused=box.contains(document.activeElement)?document.activeElement as HTMLElement:null;
  const action=focused?.dataset.orderAction,lineId=focused?.closest<HTMLElement>('[data-line-id]')?.dataset.lineId;
  const thumbnails=new Map([...box.querySelectorAll<HTMLElement>('[data-line-id]')].flatMap(row=>{
    const thumb=row.querySelector<HTMLElement>('.multi-order-thumb');
    return thumb&&row.dataset.lineId?[[row.dataset.lineId,thumb] as [string,HTMLElement]]:[];
  }));
  const lightweight:LocalOrderLine={id:SINGLE_LINE,product:originalProduct(product),state,price:priceResp,stamp:0,labels:[],edits:[],cursor:-1};
  box.replaceChildren(orderPanel(multi?.items??[lightweight],activeLineId(),multi,orderPanelExpanded,busy||interacting,{
    toggle:()=>{orderPanelExpanded=!orderPanelExpanded;renderMultiPanel()},
    add:()=>void chooseOrderAddition(),
    edit:id=>{if(multi&&id!==multi.activeId&&!busy&&!interacting)activateOrderLine(id);},
    duplicate:id=>void duplicateOrderLine(id),
    move:moveOrderLine,remove:removeOrderLine,
    retry:()=>void refreshMulti(),reload:()=>void reloadOrderDraft()
  },thumbnails));
  const list=box.querySelector<HTMLElement>('.multi-order-lines');if(list)list.scrollTop=scroll;
  if(action){
    const row=lineId?[...box.querySelectorAll<HTMLElement>('[data-line-id]')].find(el=>el.dataset.lineId===lineId):box;
    [...(row?.querySelectorAll<HTMLButtonElement>('[data-order-action]')??[])].find(el=>el.dataset.orderAction===action&&!el.disabled)?.focus({preventScroll:true});
  }
}
function multiCheckoutDisabled() {
  return !multi||multi.dirty||!!multi.saving||!!multi.error||multi.items.some(line=>!!lineProblem(line)||
    (line.state.technique===SCREEN_TECHNIQUE&&(supportsScreenPrinting(line.product)||!!line.state.screenPrinting)&&
     (!screenConfig?.enabled||line.state.layers.some(l=>l.visible&&line.product.pieces.some(p=>p.id===l.pieceId&&p.printable!==false)&&!screenFits(l,equipment())))));
}
function multiCheckoutSummary() {
  const session=multi!;
  return h('div',{class:'multi-order-checkout-summary ym-hide-content'},
    h('strong',{},'Позиций: '+session.items.length+' · '+session.items.reduce((n,l)=>n+l.state.quantity,0)+' шт.'),
    ...session.items.map((line,index)=>h('div',{class:'multi-order-checkout-line'},
      h('strong',{},(index+1)+'. '+line.product.name),
      h('span',{},line.state.quantity+' шт. · '+linePriceText(line.price,line.state.quantity)),
      optionLabel(line.product,line.state.optionId)?h('span',{},optionLabel(line.product,line.state.optionId)!):null)),
    session.totals?h('strong',{},multiTotalsText(session.totals)):null);
}

// ---------- шелкография: настройки загружаются только для доступных изделий ----------
let screenConfig:ScreenPublicSettings|null=null;
let screenSettingsRequest:Promise<void>|null=null;
let lastScreenLimitNotice=0;
let recommendationSeq=0;
let recommendationTimer=0;
let recommendationAbort:AbortController|null=null;
let recommendationKey='';
let recommendationResult:ScreenRecommendation|null=null;
const declinedRecommendations=new Map<string,string>();
const isScreen=()=>state.technique===SCREEN_TECHNIQUE&&!!product&&(supportsScreenPrinting(product)||!!state.screenPrinting);
const equipment=():ScreenEquipment=>screenConfig?.equipment??DEFAULT_SCREEN_EQUIPMENT;
function reportScreenLimit(){
  const now=Date.now();if(now-lastScreenLimitNotice<2200)return;
  lastScreenLimitNotice=now;toast(screenLimitText(equipment()),true);
}
function updateEditorScreenLimit(){editor?.setPrintSizeLimit(isScreen()?equipment():null);}
function loadScreenConfig(force=false){
  if(!(product&&supportsScreenPrinting(product))&&!isScreen()&&!multi?.items.some(line=>line.state.technique===SCREEN_TECHNIQUE&&(supportsScreenPrinting(line.product)||!!line.state.screenPrinting)))return;
  if(screenSettingsRequest||(!force&&screenConfig))return;
  screenSettingsRequest=api<ScreenPublicSettings>('/api/screen-printing',{cache:'no-store'}).then(config=>{
    const changed=!!screenConfig&&JSON.stringify(screenConfig)!==JSON.stringify(config);
    screenConfig=config;
    if(changed)clearRecommendation();
    updateEditorScreenLimit();renderTechnique();renderActions();
    if(changed&&isScreen())schedulePrice();else updateRecommendation();
  }).catch(()=>{/* Optional feature: do not prevent DTF use if its settings are unavailable. */})
    .finally(()=>{screenSettingsRequest=null;});
}
function screenLayoutFits(){return !product||!state.layers.some(l=>l.visible&&product!.pieces.some(p=>p.id===l.pieceId&&p.printable!==false)&&!screenFits(l,equipment()));}
function screenAvailable(){return !!product&&supportsScreenPrinting(product)&&!!screenConfig?.enabled&&screenConfig.technologies.some(t=>t.enabled);}
function currentScreenReady(){
  const sizes=Object.entries(state.sizeQuantities??{[state.size]:state.quantity}).filter(([,n])=>n>0).map(([name])=>name);
  return !!screenConfig?.enabled&&!!product&&supportsScreenPrinting(product)&&screenLayoutFits()&&screenGroupsReady(priceResp?.screenGroups,sizes);
}
function chooseTechnique(technique:string,recommended=false){
  if(!product||busy||interacting||technique===state.technique)return;
  if(technique===SCREEN_TECHNIQUE){
    if(!screenAvailable())return;
    if(!screenLayoutFits()){
      reportScreenLimit();renderTechnique();return;
    }
  }else if(technique!==printTechniqueName(product))return;
  if(technique===SCREEN_TECHNIQUE){
    const techs=screenConfig!.technologies.filter(t=>t.enabled);
    const fallback=techs.find(t=>t.id==='plastisol')?.id??techs[0].id;
    const prior=state.screenPrinting?.pieces??{};
    const invalid=Object.entries(prior).some(([id,choice])=>!product!.pieces.some(p=>p.id===id)||!techs.some(t=>t.id===choice.technology)||
      (choice.effects??[]).some(effect=>screenEffectProblem(screenConfig?.effects??[],effect,choice.technology,choice.effects??[])));
    if(invalid&&!recommended&&!confirm('Некоторые ранее выбранные краски или спецэффекты теперь недоступны. Сбросить только настройки нанесения?')){renderTechnique();return;}
    // Recommendation is evaluated using default plastisol, not old effect choices.
    // An ordinary manual toggle retains previously selected compatible choices.
    const reset=recommended||invalid;
    state.screenPrinting={pieces:Object.fromEntries(product.pieces.filter(p=>p.printable!==false).map(p=>[p.id,
      !reset&&prior[p.id]?prior[p.id]:{technology:fallback}]))};
  }
  state.technique=technique;
  // Keep the original layers, quantity and fabric.
  updateEditorScreenLimit();rememberDesign();renderTechnique();sync();
}
function techniqueBlock():HTMLElement {
  const p=product!;
  // The disabled default renders precisely the original compact technique row.
  if(!screenAvailable()&&!isScreen())return h('div',{id:'screen-technique',class:'row small-t'},
    h('span',{class:'muted grow'},isApparel(p)?'Техника печати':'Техника нанесения'),h('strong',{},state.technique));
  const defaultTechnique=printTechniqueName(p);
  const select=h('select',{'aria-label':'Техника печати','data-print-technique':'1',onchange:(e:Event)=>{
    chooseTechnique((e.target as HTMLSelectElement).value);(e.target as HTMLSelectElement).value=state.technique;
  }}, h('option',{value:defaultTechnique,selected:!isScreen()},defaultTechnique),
    h('option',{value:SCREEN_TECHNIQUE,selected:isScreen(),disabled:!screenAvailable()&&!isScreen()},SCREEN_TECHNIQUE));
  const block=h('div',{id:'screen-technique',class:'screen-technique sec'},h('label',{class:'f'},h('span',{},'Техника печати'),select));
  if(!isScreen())return block;
  block.append(h('div',{class:'muted small-t'},screenLimitText(equipment())));
  if(!screenAvailable())block.append(h('div',{class:'warn small-t'},'Шелкография сейчас недоступна. Можно сохранить ссылку на макет, обратиться к менеджеру или вернуться к ДТФ.'));
  const available=screenConfig?.technologies.filter(t=>t.enabled)??[];
  if(!available.length)return block;
  const pieces=p.pieces.filter(piece=>piece.printable!==false&&state.layers.some(l=>l.pieceId===piece.id&&l.visible));
  if(!pieces.length)return block;
  const rows=h('div',{class:'screen-piece-inks'},h('div',{class:'muted small-t'},'Краски по деталям. Для одной детали выбирается одна технология.'));
  for(const piece of pieces){
    const selected=state.screenPrinting?.pieces?.[piece.id]?.technology??'plastisol';
    const technology=h('select',{'aria-label':'Краски: '+piece.name,'data-screen-piece':piece.id,onchange:()=>{
      const next=technology.value as ScreenTechnologyId;
      if(!available.some(t=>t.id===next))return;
      const chosen=state.screenPrinting?.pieces?.[piece.id]?.effects??[];
      if(chosen.some(id=>screenEffectProblem(screenConfig?.effects??[],id,next,chosen))){
        technology.value=state.screenPrinting?.pieces?.[piece.id]?.technology??selected;
        toast('Снимите несовместимые спецэффекты перед сменой типа красок.',true);return;
      }
      state.screenPrinting={...state.screenPrinting,pieces:{...state.screenPrinting?.pieces,[piece.id]:{technology:next,effects:state.screenPrinting?.pieces?.[piece.id]?.effects??[]}}};
      rememberDesign();renderTechnique();schedulePrice();renderActions();
    }},...available.map(t=>h('option',{value:t.id,selected:selected===t.id},t.label??SCREEN_TECHNOLOGY_LABELS[t.id])));
    if(!available.some(t=>t.id===selected))technology.prepend(h('option',{value:selected,selected:true,disabled:true},(SCREEN_TECHNOLOGY_LABELS[selected]??selected)+' (недоступно)'));
    const pieceBox=h('div',{class:'screen-piece-option'},h('label',{class:'small-t'},h('span',{},piece.name),technology));
    const selectedEffects=state.screenPrinting?.pieces?.[piece.id]?.effects??[];
    const effects=(screenConfig?.effects??[]).filter(effect=>effect.enabled||selectedEffects.includes(effect.id));
    for(const id of selectedEffects)if(!effects.some(e=>e.id===id))effects.push({id,label:id,enabled:false});
    if(effects.length){
      const details=h('details',{class:'screen-effects','data-screen-effects':piece.id,open:!!selectedEffects.length},h('summary',{},'Спецэффекты'+(selectedEffects.length?' · '+selectedEffects.length:'')),
        h('div',{class:'muted small-t'},'В предварительном просмотре спецэффекты пока не отображаются.'));
      for(const effect of effects){
        const reason=screenEffectProblem(effects,effect.id,selected,selectedEffects);
        const check=h('input',{type:'checkbox',checked:selectedEffects.includes(effect.id),disabled:!!reason&&!selectedEffects.includes(effect.id),'aria-label':`${piece.name}: ${effect.label}`});
        check.onchange=()=>{
          const prior=state.screenPrinting?.pieces?.[piece.id];
          const ids=new Set(prior?.effects??[]);
          if(check.checked){const problem=screenEffectProblem(effects,effect.id,prior?.technology??selected,[...ids]);if(problem||ids.size>=16){check.checked=false;toast(problem??'Можно выбрать не более 16 доступных спецэффектов.',true);return;}ids.add(effect.id);}
          else ids.delete(effect.id);
          state.screenPrinting={...state.screenPrinting,pieces:{...state.screenPrinting?.pieces,[piece.id]:{technology:prior?.technology??selected,effects:[...ids].sort()}}};
          rememberDesign();renderTechnique();renderActions();schedulePrice();
        };
        details.append(h('label',{class:'screen-effect-choice'},check,h('span',{},effect.label+(!effect.enabled?' (недоступно)':''),effect.description?h('span',{class:'muted small-t'},effect.description):null,reason?h('span',{class:'warn small-t'},reason):null)));
      }
      pieceBox.append(details);
    }
    rows.append(pieceBox);
  }
  block.append(rows);return block;
}
function renderTechnique(){
  const old=document.getElementById('screen-technique');if(!old||!product)return;
  const open=new Set([...old.querySelectorAll<HTMLDetailsElement>('details[data-screen-effects][open]')].map(e=>e.dataset.screenEffects));
  const next=techniqueBlock();
  for(const detail of next.querySelectorAll<HTMLDetailsElement>('details[data-screen-effects]'))if(open.has(detail.dataset.screenEffects))detail.open=true;
  old.replaceWith(next);
}
function clearRecommendation(){
  if(!recommendationKey&&!recommendationAbort&&!recommendationTimer&&!recommendationResult)return;
  recommendationSeq++;clearTimeout(recommendationTimer);recommendationTimer=0;recommendationAbort?.abort();recommendationAbort=null;
  recommendationKey='';recommendationResult=null;document.getElementById('screen-recommendation')?.remove();
}
function smallRunMinimum(){return screenConfig?.minQty??50;}
function needsSmallRunRecommendation(){
  return !!product&&screenAvailable()&&isScreen()&&printTechniqueName(product)===DTF_NAME&&
    screenSmallRunWarning(state.quantity,smallRunMinimum(),priceResp?.screenGroups);
}
function currentRecommendationKey(){
  if(needsSmallRunRecommendation()&&!(multi&&(multi.dirty||multi.saving)))
    return JSON.stringify(['small-run',activeLineId(),product!.id,product!.version,smallRunMinimum(),state.quantity]);
  if(!product||!screenAvailable()||state.technique!==DTF_NAME||state.quantity<=(screenConfig?.recommendAboveQty??50)||
    !priceResp?.price||!state.layers.some(l=>l.visible)||!screenLayoutFits()||
    (multi&&(multi.dirty||multi.saving)))return '';
  return JSON.stringify([activeLineId(),product.id,product.version,currentMargin(),state]);
}
function paintRecommendation(){
  const existing=document.getElementById('screen-recommendation');
  if(existing)existing.remove();
  const r=recommendationResult, key=currentRecommendationKey();
  if(!key||key!==recommendationKey||declinedRecommendations.get(activeLineId())===key)return;
  const pos=activeLineId();
  const decline=()=>{
    if(currentRecommendationKey()!==key)return;
    if(declinedRecommendations.size>=32)declinedRecommendations.clear();
    declinedRecommendations.set(pos,key);document.getElementById('screen-recommendation')?.remove();
  };
  if(needsSmallRunRecommendation()){
    const offer=h('div',{id:'screen-recommendation',class:'screen-recommendation screen-recommendation--small-run ym-hide-content',role:'region','aria-label':'Рекомендация ДТФ для малого тиража'},
      h('div',{class:'screen-recommend-heading'},
        h('strong',{},'Малый тираж для шелкографии'),
        h('span',{class:'screen-small-run-threshold'},'От '+fmt(smallRunMinimum())+' шт.')),
      h('span',{class:'muted screen-recommend-note'},'При меньшем тираже подготовка форм увеличивает цену за штуку. Рекомендуем ДТФ.'),
      h('div',{class:'screen-recommend-actions'},h('button',{class:'primary',type:'button','aria-label':'Перейти на ДТФ',onclick:()=>{
        if(currentRecommendationKey()===key)chooseTechnique(DTF_NAME,true);
      }},'Перейти на ДТФ'),h('button',{type:'button',onclick:decline},'Остаться')));
    $('pane2d').append(offer);return;
  }
  if(!r?.eligible||!r.price?.price||r.savingsRub==null||r.savingsRub<=0)return;
  const offer=h('div',{id:'screen-recommendation',class:'screen-recommendation ym-hide-content',role:'region','aria-label':'Предложение шелкографии'},
    h('div',{class:'screen-recommend-heading'},
      h('strong',{},'Шелкография выгоднее'),
      h('span',{class:'screen-savings'},'−'+rub(r.savingsRub))),
    h('dl',{class:'screen-recommend-prices'},
      h('dt',{},'ДТФ'),h('dd',{},rub(priceResp!.price!.printTotal??priceResp!.price!.total)),
      h('dt',{},'Шелкография'),h('dd',{},rub(r.price.price.printTotal??r.price.price.total))),
    h('span',{class:'muted screen-recommend-note'},'Печать за тираж. Смесевые краски; цена предварительная.'),
    h('div',{class:'screen-recommend-actions'},h('button',{class:'primary',type:'button','aria-label':'Перейти на шелкографию',onclick:()=>{
      if(currentRecommendationKey()!==key)return;
      chooseTechnique(SCREEN_TECHNIQUE,true);
    }},'Перейти'),h('button',{type:'button',onclick:decline},'Оставить ДТФ')));
  $('pane2d').append(offer);
}
function updateRecommendation(){
  const key=currentRecommendationKey();
  if(!key||interacting){if(recommendationKey)clearRecommendation();return;}
  if(declinedRecommendations.get(activeLineId())===key)return;
  if(key===recommendationKey)return;
  clearRecommendation();recommendationKey=key;
  if(needsSmallRunRecommendation()){paintRecommendation();return;}
  const seq=recommendationSeq;
  // Heavy colour analysis is not on the pointer-move/price request path. Only run
  // after a valid DTF quote has settled, and never show stale async results.
  recommendationTimer=window.setTimeout(async()=>{
    recommendationTimer=0;
    if(seq!==recommendationSeq||currentRecommendationKey()!==key)return;
    const controller=new AbortController();recommendationAbort=controller;
    try{
      const r=await api<ScreenRecommendation>('/api/screen-printing/recommendation',{method:'POST',signal:controller.signal,
        json:{...body(),productVersion:product!.version,...(projectId?{projectId}:{}),...(multi?.id?{orderDraftId:multi.id,orderLineId:multi.activeId}:{})}});
      if(seq!==recommendationSeq||currentRecommendationKey()!==key||interacting)return;
      recommendationResult=r;paintRecommendation();
    }catch{/* Recommendation is optional; current DTF price stays intact. */}
    finally{if(recommendationAbort===controller)recommendationAbort=null;}
  },500);
}

// ---------- цена и автосохранение ----------
function body() {
  return { productId: product!.id, ...state };
}

function schedulePrice() {
  clearRecommendation();
  if(multi) {
    // The active state object belongs only to its own line. No single-project save here.
    const line=multi.active;
    if(line)line.state=state;
    // Drag/resize can fire every animation frame. Keep the queue dirty, but don't
    // rebuild the order list or reset buttons repeatedly while its price is pending.
    if(interacting&&multi.dirty&&line&&!line.price){multi.touch(line);queueMultiSave();return;}
    markMultiChanged(line);
    return;
  }
  saveDraft();
  clearTimeout(priceTimer);
  // Не показываем цену предыдущего тиража во время ожидания нового расчёта.
  priceSeq++;
  if (priceResp || priceError) {
    priceResp = null;
    priceError = '';
    renderPrice();
    if(isScreen())renderActions();
  }
  priceTimer = window.setTimeout(refreshPrice, 350);
  if(orderPanelExpanded)renderMultiPanel();
}

async function refreshPrice(requireSave = false) {
  if(multi){await refreshMulti(requireSave);return;}
  if (!product) return;
  const seq = ++priceSeq;
  try {
    // Сохранённый проект автосохраняется и считается по своей версии изделия; несохранённый — просто считается.
    const r = projectId
      ? await api<{ project: unknown } & PriceResponse>(`/api/projects/${projectId}`, { method: 'PUT', json: body() })
      : await api<PriceResponse>('/api/price', { method: 'POST', json: body() });
    if (seq !== priceSeq) return;
    priceResp = r;
    priceError = '';
  } catch (e) {
    if (requireSave) throw e;
    if (seq !== priceSeq) return;
    priceResp = null;
    priceError = e instanceof ApiError ? e.message : 'Не удалось посчитать цену.';
  }
  renderPrice();
  if(product && (!isApparel(product)||isScreen())) renderActions();
  if(orderPanelExpanded)renderMultiPanel();
  updateRecommendation();
}

// ---------- действия ----------
// Одна запись на завершённый жест или редактирование поля. Тираж и просмотр вне истории.
type Design = Pick<State,'layers'|'color'|'optionId'|'supplierColor'|'screenPrinting'> & Partial<Pick<State,'technique'>>;
const edits: Design[] = [];
let cursor = -1;
let interacting = false;
function rememberDesign() {
  const {layers,color,optionId,supplierColor,technique,screenPrinting} = state;
  const design = {layers,color,optionId,supplierColor,technique,screenPrinting};
  if (JSON.stringify(edits[cursor]) === JSON.stringify(design)) return;
  edits.splice(cursor+1);
  edits.push(structuredClone(design));
  if (edits.length>101) edits.shift();
  cursor = edits.length-1;
}

function stepDesign(direction: -1|1) {
  const next=edits[cursor+direction];
  if (!next || interacting) return;
  cursor+=direction;
  const changed=next.layers.find(l=>JSON.stringify(l)!==JSON.stringify(state.layers.find(old=>old.id===l.id)));
  Object.assign(state,structuredClone(next));
  if(!next.screenPrinting)state.screenPrinting=undefined;
  updateEditorScreenLimit();
  editor.setColor(state.color);
  editor.setLayers(state.layers);
  if (changed?.visible) {
    editor.setActivePiece(changed.pieceId);
    editor.select(changed.id);
  }
  preview.setColor(state.color);
  renderSide();
  sync();
}

let propsRaf = 0;
function sync(final = true) {
  preview.setLayers(state.layers);
  if (final) {
    rememberDesign();
    renderLayers();
    renderProps();
    renderActions();
    if(isScreen())renderTechnique();
  } else if (!propsRaf) {
    // при перетаскивании панель обновляется не чаще одного раза за кадр
    propsRaf = requestAnimationFrame(() => {
      propsRaf = 0;
      renderPropsValues();
    });
  }
  schedulePrice();
}

function addLayer(l: Omit<Layer, 'id' | 'visible' | 'rotation'> & Partial<Layer>) {
  // Новые слои чуть сдвигаются, чтобы не ложиться ровно друг на друга.
  const n = state.layers.filter((x) => x.pieceId === l.pieceId).length % 6;
  l = { ...l, cx: l.cx + n * 10, cy: l.cy + n * 10 };
  const piece = product?.pieces.find(p => p.id === l.pieceId);
  const angle = piece ? piece.layout?.rotation ?? defaultRotation(piece,!product||isApparel(product)) : 0;
  const layer: Layer = { id: uuid(), visible: true, rotation: angle === 270 ? 90 : -angle, ...l } as Layer;
  if(isScreen()){
    const fit=screenInitialFit(layer,equipment());
    if(fit===null){toast('Пропорции принта не помещаются на станке. Уменьшите длинную сторону исходника.',true);return;}
    if(fit!==1){layer.width*=fit;layer.height*=fit;reportScreenLimit();}
  }
  state.layers.push(layer);
  editor.setLayers(state.layers);
  editor.select(layer.id);
  showPanel('design');
  sync();
}

async function addImage(file: File) {
  if (!product || !editor.placementArea()) return;
  if(!canAddLayer())return toast('В заказе может быть не более 150 слоёв.',true);
  const targetLine=activeLineId();
  const targetProduct=product;
  const targetZone=!isApparel(product)?editor.placementArea()?.piece.id:undefined;
  if (state.layers.length >= 50) return toast('Слишком много слоёв (максимум 50).', true);
  try {
    const up = await uploadPrint(file);
    if(targetLine!==activeLineId() || !product || product.id!==targetProduct.id || product.version!==targetProduct.version)
      return toast('Позиция была изменена во время загрузки. Выберите нужную позицию и добавьте изображение повторно.',true);
    if(!canAddLayer()||state.layers.length>=50)return toast('Достигнут лимит слоёв.',true);
    const z = editor.placementArea(targetZone);
    if (!z) return;
    const ratio = up.heightPx / up.widthPx;
    const sideways = (z.piece.layout?.rotation ?? defaultRotation(z.piece,!product||isApparel(product))) % 180 !== 0;
    const w = Math.min((sideways ? z.h : z.w)*0.7, (sideways ? z.w : z.h)*0.9/ratio);
    labels.set(up.file, file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Изображение');
    addLayer({ pieceId: z.piece.id, type: 'image', file: up.file, cx: z.x + z.w / 2, cy: z.y + z.h / 2, width: w, height: w * ratio, srcWidthPx: up.widthPx, srcHeightPx: up.heightPx });
    if (up.trimmed) toast('Прозрачные поля обрезаны · '+up.widthPx+' × '+up.heightPx+' px');
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'Не удалось загрузить файл.', true);
  }
}

async function trimLayer(layer:Layer,button:HTMLButtonElement) {
  const file=layer.file;
  if (!file) return;
  button.disabled=true;
  try {
    const response=await fetch('/uploads/'+encodeURIComponent(file));
    if (!response.ok) throw new ApiError('Исходное изображение недоступно.');
    const result=await cropPng(await response.blob());
    if (!state.layers.includes(layer) || layer.file!==file) return;
    if (!result) return toast('В этом принте нет прозрачных полей.');
    const {crop,upload}=result;
    const placement=croppedPlacement(layer,crop);
    if (Math.min(placement.width,placement.height)<1) throw new ApiError('Увеличьте принт перед обрезкой до размера от 1 мм.');
    labels.set(upload.file,layerTitle(layer));
    Object.assign(layer,placement,{file:upload.file,srcWidthPx:upload.widthPx,srcHeightPx:upload.heightPx,palette:upload.palette});
    editor.refresh();
    sync();
    toast('Прозрачные поля обрезаны · '+upload.widthPx+' × '+upload.heightPx+' px');
  } catch(e) {
    toast(e instanceof ApiError ? e.message : 'Не удалось обрезать принт.',true);
  } finally { button.disabled=false; }
}

function addText(text: string, color: string) {
  if(!canAddLayer()){toast('В заказе может быть не более 150 слоёв.',true);return false;}
  const z = editor.placementArea();
  text = text.trim();
  if (!z || !text) return false;
  if (state.layers.length >= 50) { toast('Слишком много слоёв (максимум 50).', true); return false; }
  const c = document.createElement('canvas').getContext('2d')!;
  const sideways = (z.piece.layout?.rotation ?? defaultRotation(z.piece,!product||isApparel(product))) % 180 !== 0;
  const typography = {...DEFAULT_TYPOGRAPHY};
  const lines = text.split(/\r?\n/);
  const lineCount = 1 + (lines.length - 1) * typography.lineHeight;
  const hMm = Math.max(1, Math.min(30 * lineCount, (sideways ? z.w : z.h) * 0.8, (sideways ? z.w : z.h) * 0.2 * lineCount));
  c.font = typographyFontCss(typography, hMm / lineCount);
  const wMm = Math.max(1, Math.min(Math.max(...lines.map(line => c.measureText(line).width), 5), (sideways ? z.h : z.w) * 0.9));
  addLayer({ pieceId: z.piece.id, type: 'text', text, color, typography, cx: z.x + z.w / 2, cy: z.y + z.h / 2, width: wMm, height: hMm });
  return true;
}

function removeLayer(id: string) {
  state.layers = state.layers.filter((l) => l.id !== id);
  editor.setLayers(state.layers);
  sync();
}

function moveLayer(id: string, dir: -1 | 1) {
  const i = state.layers.findIndex((l) => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= state.layers.length) return;
  [state.layers[i], state.layers[j]] = [state.layers[j], state.layers[i]];
  editor.setLayers(state.layers);
  sync();
}

async function verifyVisibleTextFonts() {
  const fonts=()=>(multi?multi.items.flatMap(line=>line.state.layers):state.layers).flatMap(l=>{
    const t=l.type==='text'&&l.visible&&l.text?normalizeTypography(l.typography):undefined;
    return t?[t]:[];
  });
  // Пока загружаются шрифты, пользователь может успеть изменить слой.
  // Проверяем текущую версию видимых надписей, а не только снимок в начале.
  for (;;) {
    const current=fonts(), signature=JSON.stringify(current);
    if (!current.length) return;
    if (current.some(t=>!getTextFontEntry(t.font))) await refreshTextFontCatalog();
    const results=await Promise.all(current.map(t=>ensureTextFont(t,true)));
    if (signature!==JSON.stringify(fonts())) continue;
    const failed=current.find((_,i)=>!results[i]);
    if (failed) throw new ApiError('Шрифт «'+(getTextFontEntry(failed.font)?.name??'недоступный')+'» не загружен. Выберите другой шрифт или повторите попытку после восстановления соединения.');
    return;
  }
}

async function ensureSaved(): Promise<string> {
  await verifyVisibleTextFonts();
  if (projectId) {
    clearTimeout(priceTimer);
    await refreshPrice(true);
    return projectId;
  }
  const r = await api<{ project: { id: string } } & PriceResponse>('/api/projects', { method: 'POST', json: body() });
  projectId = r.project.id;
  window.dispatchEvent(new Event('cml-before-project-link'));
  history.replaceState(null, '', `#p=${projectId}`);
  clearDraft();
  priceResp = r;
  renderAll();
  return projectId;
}

async function guard(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  renderActions();renderMultiPanel();
  try {
    await fn();
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'Что-то пошло не так.', true);
  } finally {
    busy = false;
    renderActions();renderMultiPanel();
  }
}

async function copyLink() {
  const id=multi?(await ensureMultiSaved()).id:await ensureSaved();
  const url = `${location.origin}${location.pathname}#${multi?'order':'p'}=${id}`;
  try {
    await navigator.clipboard.writeText(url);
    toast(multi?'Ссылка на весь заказ скопирована.':'Ссылка скопирована. По ней макет откроется на любом устройстве.');
  } catch {
    window.prompt('Скопируйте ссылку на макет:', url);
  }
}

function phoneField() {
  const phone = h('input', { type: 'tel', name: 'phone', class:'ym-disable-keys', required: true, autocomplete: 'tel', inputMode: 'tel', placeholder: '+7 (900) 123-45-67' });
  // При удалении рядом с разделителем захватываем цифру, иначе маска вернёт разделитель на место.
  phone.onbeforeinput = e => {
    const pos = phone.selectionStart;
    if (pos == null || pos !== phone.selectionEnd || !phone.value.startsWith('+7')) return;
    if (e.inputType === 'deleteContentBackward') {
      const start = phone.value.slice(0, pos).search(/\d\D*$/);
      if (start >= 0) phone.setSelectionRange(start === 1 ? 0 : start, pos);
    } else if (e.inputType === 'deleteContentForward') {
      const next = phone.value.slice(pos).search(/\d/);
      if (next >= 0) phone.setSelectionRange(pos, pos + next + 1);
    }
  };
  phone.oninput = () => {
    const raw = phone.value, formatted = formatPhone(raw);
    if (formatted === raw) return;
    let remaining = raw.slice(phone.selectionStart ?? raw.length).replace(/\D/g, '').length;
    let pos = formatted.length;
    while (pos && remaining) if (/\d/.test(formatted[--pos])) remaining--;
    phone.value = formatted;
    phone.setSelectionRange(pos, pos);
  };
  return phone;
}

function orderDialog() {
  if(multi && multiCheckoutDisabled()){toast('Проверьте количество и нанесения всех позиций и дождитесь сохранения.',true);return;}
  const combined=multi;
  const err = h('div', { class: 'err small-t', role: 'alert' });
  const name = h('input', { type: 'text', name: 'name', class:'ym-disable-keys', required: true, autocomplete: 'name', maxLength: 100, placeholder: 'Как к вам обращаться' });
  const phone = phoneField();
  let selected: Channel = 'telegram';
  const drafts = new Map<Channel, string>();
  const contact = h('input', { class:'ym-disable-keys', spellcheck: false, autocapitalize: 'none' });
  contact.onchange = () => {
    if (selected !== 'telegram') return;
    const profile = telegramProfile(contact.value, 'customer');
    if ('username' in profile) contact.value = '@' + profile.username;
  };
  const hint = h('span', {});
  function selectChannel(key: Channel) {
    drafts.set(selected, contact.value);
    selected = key;
    hint.textContent = channels[key].hint;
    contact.name = key;
    contact.type = key === 'email' ? 'email' : 'text';
    contact.inputMode = key === 'vk' ? 'url' : contact.type;
    contact.autocomplete = key === 'email' ? 'email' : 'off';
    contact.placeholder = channels[key].example;
    contact.value = drafts.get(key) ?? '';
    err.textContent = '';
  }
  selectChannel(selected);
  const contacts = channelKeys.map(key => h('label', { 'data-channel': key },
    h('input', { type: 'radio', name: 'channel', value: key, checked: key === selected, onchange: () => selectChannel(key) }),
    channels[key].label,
  ));
  const comment = h('textarea', { name: 'comment', class:'ym-disable-keys', maxLength: 2000, placeholder: 'Сроки, пожелания, вопросы' });
  const send = h('button', { type: 'submit', class: 'primary' }, 'Отправить заявку');
  const dlg = h(
    'dialog',
    {},
    h(
      'form',
      {
        method: 'dialog', class:'ym-disable-submit ym-hide-content', noValidate: true,
        oninput: () => { err.textContent = ''; },
        onsubmit: async (e: Event) => {
          e.preventDefault();
          if (send.disabled) return;
          const values: Record<string,string> = {};
          for (const [key, input] of [['name', name], ['phone', phone], [selected, contact]] as const) {
            if (input === contact && !input.value.trim()) continue;
            const error = contactProblem(key,input.value);
            if (error) {
              input.focus();
              err.textContent = error;
              return;
            }
            values[key] = input.value.trim();
          }
          send.disabled = true;
          send.textContent = 'Отправляем…';
          err.textContent = '';
          try {
            if(combined){
              if(multi!==combined)throw new ApiError('Заказ был изменён. Откройте форму ещё раз.');
              const response=await ensureMultiSaved();
              if(combined.items.some(line=>!!lineProblem(line)))throw new ApiError('Укажите количество и видимый принт для каждой позиции.');
              const safeMargins=Object.fromEntries(combined.items.map(line=>[line.id,effectiveSafeMargin(line.product,safeZoneConfig.safeMarginMm)]));
              const r=await api<{orderId:number;totals:MultiOrderTotals}>('/api/order-drafts/'+encodeURIComponent(response.id)+'/order',{
                method:'POST',json:{revision:response.revision,safeMargins,...values,comment:comment.value}
              });
              dlg.close();dlg.remove();
              toast(`Заявка №${r.orderId} отправлена. Мы свяжемся с вами${r.totals.total!==null?'':' и уточним стоимость'}.`);
            }else{
              const id = await ensureSaved();
              const r = await api<{ orderId: number; price: { total: number } | null }>(`/api/projects/${id}/order`, {
                method: 'POST',
                json: { ...body(), safeMarginMm:currentMargin(), ...values, comment: comment.value },
              });
              dlg.close();dlg.remove();
              toast(`Заявка №${r.orderId} отправлена. Мы свяжемся с вами${r.price ? '' : ' и уточним стоимость'}.`);
            }
          } catch (ex) {
            err.textContent = ex instanceof ApiError ? ex.message : 'Не удалось отправить заявку.';
            send.disabled = false;
            send.textContent = 'Отправить заявку';
          }
        },
      },
      h('h2', {}, 'Оставить заявку'),
      combined?multiCheckoutSummary():h('p', { class: 'muted small-t' }, `${product!.name} · ${state.quantity} шт.${sizeMode(product!)==='fixed'?'':' · '+sizeSummary()}`,
        priceResp?.price && h('div', {}, priceResp.price.garmentTotal === null
          ? 'Печать — ' + rub(priceResp.price.total) + '. Стоимость изделий уточнит менеджер.'
          : 'Ориентировочно ' + rub(priceResp.price.total))),
      !combined && optionLabel(product!,state.optionId) && h('div',{class:'small-t'},optionLabel(product!,state.optionId)),
      !combined && sewing(product!,state).message && h('div',{class:'warn small-t'},sewing(product!,state).message),
      h('div', { class: 'grid2 order-required' },
        h('label', { class: 'f' }, h('span', {}, 'Имя *'), name),
        h('label', { class: 'f' }, h('span', {}, 'Телефон *'), phone)),
      h('div', { class: 'muted small-t', id: 'channel-title' }, 'Как вам удобнее получить ответ?'),
      h('div', { class: 'contact-options', role: 'radiogroup', 'aria-labelledby': 'channel-title' }, ...contacts),
      h('label', { class: 'f' }, hint, contact),
      h('label', { class: 'f' }, h('span', {}, 'Комментарий'), comment),
      h('div', { class: 'muted small-t privacy-note' }, 'Заполняя форму, вы даете согласие на ',
        h('a', { href: privacyPolicyUrl, target: '_blank', rel: 'noopener noreferrer' },
          h('strong', {}, 'обработку персональных данных и соглашаетесь с политикой конфиденциальности'))),
      err,
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => { dlg.close(); dlg.remove(); } }, 'Отмена'), h('span', { class: 'grow' }), send),
    ),
  );
  dlg.addEventListener('close', () => dlg.remove(), { once: true });
  document.body.append(dlg);
  dlg.showModal();
}

// ---------- отрисовка панели ----------
function renderAll() {
  renderSide();
}

function sizeSummary() {
  return Object.entries(state.sizeQuantities ?? {}).filter(([,n])=>n).map(([s,n])=>s+' × '+n).join(', ');
}

function quantityTable(p:Product) {
  const counts=state.sizeQuantities!;
  const total=h('strong',{class:'qty-total','aria-live':'polite'});
  const table=h('div',{class:'qty-table'});
  function update() {
    state.quantity=Object.values(counts).reduce((a,b)=>a+b,0);
    total.textContent='Итого '+state.quantity.toLocaleString('ru-RU')+' шт.';
    updateColorInfo();
    renderActions();
    schedulePrice();
    renderPrice();
  }
  if (sizeMode(p)==='fixed') {
    const input=h('input',{type:'number',min:0,max:100000,step:1,inputMode:'numeric',
      value:state.quantity,'aria-label':'Количество изделий'});
    input.onfocus=()=>input.select();
    input.oninput=()=>{
      const n=Math.min(currentQuantityLimit(),Math.max(0,Math.floor(Number(input.value)||0)));
      if (input.value!=='' && Number(input.value)!==n) input.value=String(n);
      counts[state.size]=n;
      update();
    };
    input.onblur=()=>input.value=String(state.quantity);
    total.textContent='Итого '+state.quantity.toLocaleString('ru-RU')+' шт.';
    return section('Параметры заказа',h('div',{class:'qty-table'},h('label',{class:'qty-row'},
      h('span',{},'Количество, шт.'),input),total));
  }
  const dimensions=sizeMode(p)==='dimensions';
  const sizeTitle=dimensions?'Габариты изделия':'Размерная сетка';
  const buttons=new Map<string,HTMLButtonElement>();
  const base=p.sizes.find(s=>s.name===baseSize(p))!;
  const ref=referenceMeasures(p,base);
  const measures=p.sizes.map(s=>s===base && p.sizes.length>1 ? ref : s);
  const columns=([
    ['widthCm','Ширина'],['lengthCm','Длина'],['sleeveCm','Рукав']
  ] as const).filter(([key])=>(!dimensions || key!=='sleeveCm') && measures.some(s=>s[key])).map(([key,title])=>[key,dimensions&&key==='lengthCm'?'Высота':title] as const);
  function showGrid() {
    let estimated=false;
    const body=p.sizes.map((s,i)=>h('tr',{class:s.name===state.size?'current':''},
      h('th',{scope:'row'},s.name),...columns.map(([key])=>{
        const value=measures[i][key];
        const approx=!!value && !s[key];
        if (approx) estimated=true;
        return h('td',{},value ? (approx?'≈ ':'')+fmt(value) : '—');
      })));
    const dialog=h('dialog',{class:'size-chart','aria-label':sizeTitle},
      h('div',{class:'row'},h('h2',{class:'grow'},sizeTitle),
        h('button',{class:'small','aria-label':'Закрыть',onclick:()=>dialog.close()},'✕')),
      h('p',{class:'muted'},p.name+(dimensions?' · габариты в см':' · мерки в см')),
      h('table',{},h('thead',{},h('tr',{},h('th',{},'Размер'),...columns.map(([,title])=>h('th',{},title)))),
        h('tbody',{},...body)),
      estimated && h('p',{class:'small-t muted'},dimensions?'≈ Приблизительные габариты.':'≈ Приблизительные мерки по лекалам.'));
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }
  const rows=p.sizes.map(s=>{
    const input=h('input',{type:'number',min:0,max:100000,step:1,inputMode:'numeric',
      value:counts[s.name] ?? 0,'aria-label':'Количество '+s.name});
    input.onfocus=()=>input.select();
    input.oninput=()=>{
      const available=currentQuantityLimit()-state.quantity+(counts[s.name] ?? 0);
      const n=Math.min(available,Math.max(0,Math.floor(Number(input.value)||0)));
      if (input.value!=='' && Number(input.value)!==n) input.value=String(n);
      counts[s.name]=n;
      update();
    };
    input.onblur=()=>input.value=String(counts[s.name] ?? 0);
    const button=h('button',{class:'chip','aria-pressed':String(s.name===state.size),
      'aria-label':'Просмотреть макет в размере '+s.name,title:'Просмотреть макет в этом размере',
      onclick:()=>{
        if (s.name===state.size) return;
        const selected=editor.selectedId, active=editor.activePieceId;
        for (const edit of edits) edit.layers=moveLayers(p,edit.layers,state.size,s.name);
        state.layers=moveLayers(p,state.layers,state.size,s.name);
        state.size=s.name;
        product=sizedProduct(p,s.name);
        editor.setProduct(product);
        editor.setLayers(state.layers);
        if (active) editor.setActivePiece(active);
        if (selected) editor.select(selected);
        preview.setProduct(product,true);
        for (const [name,b] of buttons) b.setAttribute('aria-pressed',String(name===state.size));
        sync();
        redrawRulers();
      }},s.name);
    buttons.set(s.name,button);
    return h('div',{class:'qty-row'},button,input);
  });
  total.textContent='Итого '+state.quantity.toLocaleString('ru-RU')+' шт.';
  table.append(h('div',{class:'qty-row small-t muted'},h('span',{},dimensions?'Габариты':'Размер'),h('span',{},'Количество, шт.')),...rows,total);
  const block=section('Параметры заказа',table,h('div',{class:'muted small-t'},dimensions?'Нажмите на вариант габаритов для просмотра макета. Размеры принта сохранятся.':'Нажмите на размер для просмотра макета. Габариты принта сохранятся.'));
  if (columns.length) table.prepend(h('button',{class:'size-link',onclick:showGrid},sizeTitle));
  return block;
}

function showPanel(panel:string) {
  $('app').dataset.panel=panel;
  $('panel-tabs').replaceChildren(...['order','design'].map(key=>h('button',{class:'chip',
    'aria-pressed':String(key===panel),onclick:()=>showPanel(key)},key==='order'?'Изделие и заказ':'Дизайн')));
}

function optionSection(p:Product) {
  if (!p.options?.length) return document.createDocumentFragment();
  const selected=selectedOption(p,state.optionId);
  const itemId=activeLineId();
  const trigger=catalogTrigger('variant',selected?.name??'Выбрать вариант',()=>{
    openVariantCatalog(p,state.optionId,state.quantity,id=>{
      if(itemId!==activeLineId()||!product || product.id!==p.id || product.version!==p.version || !selectedOption(product,id))return false;
      if(state.optionId===id)return;
      if(busy){toast('Дождитесь завершения текущего действия.',true);return false;}
      state.optionId=id;
      state.supplierColor=undefined;
      rememberDesign();
      // Оттенок остаётся частью макета. Склад и условия пересчитываем по новому варианту.
      renderSide();
      schedulePrice();
    });
  });
  return section('Вариант изделия',trigger,...(selected?.properties ?? []).map(a=>
    h('div',{class:'small-t option-info'},h('span',{class:'muted'},a.name),h('strong',{},a.value))));
}

function productCatalogTrigger(p:Product) {
  const trigger=catalogTrigger('product',p.name,()=>void chooseProduct(),p.kind||undefined);
  async function chooseProduct() {
    if(trigger.disabled)return;
    const itemId=activeLineId(), original=originalProduct(p);
    if(!publishedCatalog) {
      trigger.disabled=true;trigger.setAttribute('aria-busy','true');
      try{publishedCatalog=await api<Product[]>('/api/products');}
      catch(e){toast('Не удалось загрузить каталог. Доступно текущее изделие.',true);}
      finally{trigger.disabled=false;trigger.removeAttribute('aria-busy');}
    }
    if(!trigger.isConnected||itemId!==activeLineId()||product?.id!==p.id||product.version!==p.version)return;
    const available=publishedCatalog??products;
    // В диалоге текущий сохранённый макет остаётся на своей версии, даже если
    // товар был обновлён или снят с публикации после создания ссылки.
    const catalog=(projectId||multi)?[original,...available.filter(x=>x.id!==original.id)]:available;
    openProductCatalog(catalog,p.id,id=>{
      if(id===p.id)return;
      if(itemId!==activeLineId()||!product || product.id!==p.id || product.version!==p.version || !available.some(x=>x.id===id))return false;
      if(busy){toast('Дождитесь завершения текущего действия.',true);return false;}
      if(multi) {
        if((state.layers.length>0||state.quantity>0)&&!confirm('Заменить эту позицию? Её макет и количество будут удалены; другие позиции сохранятся.'))return false;
        replaceOrderLine(available.find(x=>x.id===id)!);
        return;
      }
      if((state.layers.length>0 || state.quantity>0) && !confirm(projectId
        ?'Перейти к другому изделию? Текущий сохранённый макет останется доступен по своей ссылке.'
        :'Перейти к другому изделию? Текущий несохранённый макет и тираж будут заменены.'))return false;
      products=available;
      void switchProduct(id);
    });
  }
  return trigger;
}

function updateColorInfo() {
  const box=document.getElementById('sewing-info');
  if (!product || !box) return;
  const info=sewing(product,state);
  box.hidden=!info.message;
  box.textContent=info.message;
  const name=document.getElementById('color-name');
  if (name) name.textContent=info.stock?.name ?? state.color.toUpperCase();
  const supplier=document.getElementById('supplier-color-name');
  if (supplier) {
    const source=state.supplierColor;
    supplier.hidden=!source;
    supplier.textContent=source?supplierColorLabel(source):'';
    supplier.title=source?.description??'';
  }
  document.querySelectorAll<HTMLButtonElement>('.swatches .sw').forEach(b=>
    b.setAttribute('aria-pressed',String(b.dataset.hex===state.color.toLowerCase())));
}

function renderSide() {
  const side = $('side');
  side.replaceChildren();
  if (!product) return;
  const p = product;

  side.append(
    h('header',{},brand),
    section('Изделие',productCatalogTrigger(p)),
    optionSection(p),
    section('Цвет изделия',
      h('div', { class: 'swatches', role: 'group', 'aria-label': 'Цвет' }, ...stockColors(p,state.optionId).map((c) =>
        h('button', { class: 'sw', 'data-hex':c.hex.toLowerCase(), title: c.name, 'aria-label': c.name, 'aria-pressed': String(c.hex.toLowerCase() === state.color.toLowerCase()), style: { background: c.hex }, onclick: () => { state.color = c.hex; state.supplierColor=undefined; rememberDesign(); editor.setColor(c.hex); preview.setColor(c.hex); renderSide(); schedulePrice(); } }))),
      h('div', { class: 'row' }, h('label', { class: 'f grow' }, h('span', {}, 'Свой цвет'), h('input', { type: 'color', value: state.color, 'aria-label': 'Произвольный цвет изделия', onchange: rememberDesign, oninput: (e: Event) => { state.color = (e.target as HTMLInputElement).value; state.supplierColor=undefined; editor.setColor(state.color); preview.setColor(state.color); updateColorInfo(); renderActions(); schedulePrice(); } })),
        h('span', { class: 'muted small-t',id:'color-name' })),
      productMode(p)!=='volume' && h('button',{type:'button',class:'small supplier-palette-button',onclick:()=>{
        const productId=p.id, optionId=state.optionId, itemId=activeLineId();
        openSupplierPalettePicker(productId,optionId,state.supplierColor,source=>{
          if(itemId!==activeLineId()||product?.id!==productId||state.optionId!==optionId)return;
          state.color=source.hex;state.supplierColor=source;rememberDesign();
          editor.setColor(state.color);preview.setColor(state.color);renderSide();schedulePrice();
        });
      }},'Палитра ткани'),
      h('div',{class:'small-t muted supplier-color-name',id:'supplier-color-name',hidden:true}),
      h('div',{class:'sewing-info small-t',id:'sewing-info',role:'status'})),
    quantityTable(originalProduct(p)),
    techniqueBlock(),
    h('div',{id:'multi-order-host',class:'ym-hide-content'}),
    h('div', { id: 'price' }),
    offerNote,
    h('div', { class: 'actions', id: 'actions' }),
  );
  $('design').replaceChildren(layersSection(),h('div',{id:'props'}));
  panelControls(side,side.querySelector('header')!);
  panelControls($('design'),$('design').querySelector('h3')!);
  showPanel($('app').dataset.panel ?? 'order');
  updateColorInfo();
  renderLayers();
  renderProps();
  renderPrice();
  renderActions();
  renderMultiPanel();
}

function section(title: string, ...children: Array<Node | string | null | false>) {
  return h('div', { class: 'sec' }, h('h3', {}, title), ...children);
}

function layersSection() {
  const textIn = h('textarea', { class: 'new-print-text ym-hide-content ym-disable-keys', rows: 2, placeholder: 'Введите текст', maxLength: 100, 'aria-label': 'Текст надписи' });
  const garment = state.color;
  const colorIn = h('input', { type: 'color', value: isDarkColor(garment) ? '#ffffff' : '#111111', 'aria-label': 'Цвет надписи' });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/svg+xml', class: 'hidden ym-disable-keys ym-hide-content', onchange: () => { const f = file.files?.[0]; file.value = ''; if (f) addImage(f); } });
  const addTextButton=h('button',{type:'button',class:'print-text-add',disabled:true,onclick:()=>{
    if(addText(textIn.value,colorIn.value)){textIn.value='';addTextButton.disabled=true;}
  }},'Добавить надпись');
  textIn.addEventListener('input',()=>{addTextButton.disabled=!textIn.value.trim();});
  return section('Принты',
    product && !isApparel(product) ? h('div',{id:'zone-picker'}) : null,
    h('button', { type:'button', class: 'primary print-image-upload', onclick: () => file.click() }, '＋ Загрузить изображение'), file,
    h('div', { class: 'muted small-t' }, product && !isApparel(product) ? 'PNG, JPG или SVG, до 20 МБ. Выберите зону нанесения или перетащите на неё файл. Для чёткой печати нужно 300 dpi.' : 'PNG, JPG или SVG, до 20 МБ. Можно перетащить файл на выкройку. Для чёткой печати нужно 300 dpi.'),
    h('div', { class: 'new-text-print' }, h('label',{class:'f new-text-print-field'},h('span',{},'Надпись'),textIn), h('div', { class: 'row' }, colorIn, addTextButton)),
    h('div', { class: 'layers', id: 'layers', role: 'listbox', 'aria-label': 'Слои' }));
}

function layerTitle(l: Layer): string {
  return l.type === 'text' ? `«${(l.text ?? '').replace(/\s+/g,' ')}»` : (l.file && labels.get(l.file)) || 'Изображение';
}

function renderZonePicker() {
  const box=document.getElementById('zone-picker');
  if(!box || !product) return;
  const zones=product.pieces.filter(piece=>piece.printable!==false);
  box.replaceChildren(h('div',{class:'muted small-t'},'Зона нанесения'),
    h('div',{style:{display:'flex',flexWrap:'wrap',gap:'4px',marginTop:'4px'},role:'group','aria-label':'Зоны нанесения'},
      ...zones.map(piece=>h('button',{class:'small chip',type:'button','aria-pressed':String(piece.id===editor.activePieceId),onclick:()=>{
        editor.setActivePiece(piece.id);
        editor.select(null);
      }},piece.name))));
}

function renderLayers() {
  renderZonePicker();
  const box = document.getElementById('layers');
  if (!box || !product) return;
  box.replaceChildren();
  if (!state.layers.length) box.append(h('div', { class: 'muted small-t' }, 'Пока пусто. Добавьте изображение или надпись.'));
  // сверху списка — верхний слой
  for (const l of [...state.layers].reverse()) {
    const piece = product.pieces.find((p) => p.id === l.pieceId);
    box.append(h('div', { class: 'layer', role: 'option', tabIndex: 0, 'aria-selected': String(editor.selectedId === l.id), onclick: () => { editor.setActivePiece(l.pieceId); editor.select(l.id); }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') editor.select(l.id); } },
      h('div', { class: 'name ym-hide-content' }, layerTitle(l), h('div', { class: 'piece' }, piece?.name ?? '')),
      h('button', { title: l.visible ? 'Скрыть' : 'Показать', 'aria-label': 'Показать или скрыть', onclick: (e: Event) => { e.stopPropagation(); if(!l.visible&&isScreen()&&!screenFits(l,equipment())){reportScreenLimit();return;} l.visible = !l.visible; editor.setLayers(state.layers); sync(); } }, l.visible ? '👁' : '🚫'),
      h('button', { title: 'Выше', 'aria-label': 'Выше', onclick: (e: Event) => { e.stopPropagation(); moveLayer(l.id, 1); } }, '↑'),
      h('button', { title: 'Ниже', 'aria-label': 'Ниже', onclick: (e: Event) => { e.stopPropagation(); moveLayer(l.id, -1); } }, '↓'),
      h('button', { title: 'Удалить', 'aria-label': 'Удалить слой', class: 'danger', onclick: (e: Event) => { e.stopPropagation(); removeLayer(l.id); } }, '✕')));
  }
}

let propInputs: Partial<Record<'w' | 'h' | 'rot' | 'x' | 'y', HTMLInputElement>> = {};
let dpiBadge: HTMLElement | null = null;
let displayUnit: 'mm' | 'cm' | 'in' = 'mm';
let redrawRulers: (view?: ViewState) => void = () => {};
const unitFactor = () => displayUnit === 'cm' ? 10 : displayUnit === 'in' ? 25.4 : 1;
const unitLabel = () => displayUnit === 'mm' ? 'мм' : displayUnit === 'cm' ? 'см' : 'дюйм';
const unitDigits = () => (displayUnit === 'mm' ? 1 : 2);
/** Значение в реальных мм изделия → строка в выбранных единицах. */
const fmtU = (mmReal: number) => `${Number((mmReal / unitFactor()).toFixed(unitDigits()))} ${unitLabel()}`;

/** Единицы общие для панели, размерных линий и линеек. */
function setDisplayUnit(u: 'mm' | 'cm' | 'in') {
  displayUnit = u;
  document.querySelectorAll<HTMLSelectElement>('select[data-unit]').forEach((sel) => { sel.value = u; });
  editor.setMeasurementUnit(u, unitFactor());
  renderProps();
  redrawRulers();
}

function setFontOptions(select:HTMLSelectElement, id:TypographyFontId) {
  const entries=getTextFontCatalog().filter(entry=>entry.active||entry.id===id);
  select.replaceChildren(...entries.map(entry=>h('option',{value:entry.id,selected:entry.id===id},entry.name+(entry.active?'':' (скрыт)'))));
  if (!entries.some(entry=>entry.id===id)) select.append(h('option',{value:id,selected:true},'Шрифт недоступен'));
  select.value=id;
}

function textControls(l: Layer, apply: () => void, title:HTMLElement) {
  let t = normalizeTypography(l.typography) ?? {...DEFAULT_TYPOGRAPHY};
  const getEntry = () => getTextFontEntry(t.font);
  const hasFace = (weight:TextTypography['weight'],italic:boolean) => !!getEntry()?.faces.some(face=>face.weight===weight&&face.italic===italic);
  const buttons: Array<{button:HTMLButtonElement; active:() => boolean; enabled:()=>boolean}> = [];
  const sample=h('div',{class:'text-font-sample','aria-label':'Пример шрифта'},'');
  let sampleSeq=0;
  const coverage=h('div',{class:'warn small-t',hidden:true});
  const refreshSample = (retry=false) => {
    const seq=++sampleSeq, current={...t}, entry=getEntry();
    sample.style.fontFamily='';
    sample.style.fontWeight='';
    sample.style.fontStyle='';
    sample.textContent=entry?'Загрузка шрифта…':'Шрифт недоступен';
    coverage.hidden=true;
    if (!entry) return;
    const supported=withSupportedTypography(current,entry);
    const cyrillic=entry.faces.find(face=>face.weight===supported.weight&&face.italic===supported.italic)?.cyrillic;
    coverage.hidden=cyrillic!==false;
    coverage.textContent='У этого начертания неполная кириллица. Проверьте надпись или выберите другой шрифт.';
    void ensureTextFont(supported,retry).then(ok=>{
      if (seq!==sampleSeq || !sample.isConnected) return;
      if (!ok) { sample.textContent='Не удалось загрузить шрифт'; return; }
      sample.style.fontFamily=JSON.stringify(typographyFontFamily(supported));
      sample.style.fontWeight=supported.weight;
      sample.style.fontStyle=supported.italic?'italic':'normal';
      sample.textContent=cyrillic===false?'Aa Bb 123':'Аа Бб Aa 123';
    });
  };
  const update = (patch:Partial<TextTypography>) => {
    const next={...t, ...patch};
    const entry=getTextFontEntry(next.font);
    if (!entry) return;
    t=withSupportedTypography(next,entry);
    l.typography = t;
    void ensureTextFont(t,true);
    apply();
    rememberDesign();
    setFontOptions(family,t.font);
    updateControls();
    refreshSample(true);
  };
  const button = (label:string, caption:string, active:() => boolean, patch:() => Partial<TextTypography>, cls='', enabled=()=>true) => {
    const b = h('button',{type:'button',class:'chip text-style-button '+cls,title:label,'aria-label':label,'aria-pressed':String(active()),onclick:()=>update(patch())},caption);
    buttons.push({button:b,active,enabled});
    return b;
  };
  const family = h('select',{'aria-label':'Шрифт','data-text-font':'1',onchange:(e:Event)=>update({font:(e.target as HTMLSelectElement).value as TypographyFontId})});
  setFontOptions(family,t.font);
  const catalogChanged=()=>{
    if (family.isConnected) { setFontOptions(family,t.font); updateControls(); refreshSample(true); }
  };
  family.addEventListener('fontcatalogchange',catalogChanged);
  family.addEventListener('focus',()=>void refreshTextFontCatalog().then(catalogChanged));
  // Редкое семейство с одним Regular и одним Bold Italic не позволяет
  // включить комбинированное начертание через отдельные кнопки.
  const combination=h('button',{type:'button',class:'small',onclick:()=>update({weight:t.weight==='bold'?'normal':'bold',italic:t.weight!=='bold'}),'aria-label':'Комбинированное начертание'},'');
  function updateControls() {
    for (const {button,active,enabled} of buttons) {
      button.setAttribute('aria-pressed',String(active()));
      button.disabled=!enabled();
    }
    const comboOnly=hasFace('bold',true)&&!hasFace('bold',false)&&!hasFace('normal',true);
    combination.hidden=!comboOnly;
    combination.textContent=t.weight==='bold'?'Обычное начертание':'Полужирный курсив';
  }
  const number = (label:string, key:'lineHeight'|'letterSpacing', min:number,max:number,step:number) => {
    const input = h('input',{type:'number','aria-label':label,min,max,step,value:t[key],onchange:()=>{
      if (!input.value.trim() || !Number.isFinite(input.valueAsNumber)) { input.value=String(t[key]); return; }
      const n = Math.round(Math.max(min, Math.min(max,input.valueAsNumber))*100)/100;
      input.value=String(n);
      update({[key]:n});
    }});
    return h('label',{class:'f'},h('span',{},label),input);
  };
  const text = h('textarea',{class:'ym-disable-keys ym-hide-content',rows:3,maxLength:100,value:l.text??'','aria-label':'Текст',oninput:(e:Event)=>{
    l.text=(e.target as HTMLTextAreaElement).value;
    if (/\n/.test(l.text) && !normalizeTypography(l.typography)) {
      l.typography={...t};
      void ensureTextFont(t);
    }
    title.textContent=layerTitle(l);
    apply();
    renderLayers();
  }});
  const controls=h('div',{class:'text-controls'},
    h('label',{class:'f'},h('span',{},'Текст'),text),
    h('div',{class:'row'},h('label',{class:'f grow'},h('span',{},'Шрифт'),family),
      h('label',{class:'f'},h('span',{},'Цвет'),h('input',{type:'color',value:l.color??'#000000','aria-label':'Цвет',oninput:(e:Event)=>{l.color=(e.target as HTMLInputElement).value;apply();}}))),
    sample,coverage,
    h('div',{class:'text-style-buttons',role:'group','aria-label':'Начертание и выравнивание'},
      button('Полужирный','Ж',()=>t.weight==='bold',()=>({weight:t.weight==='bold'?'normal':'bold'}),'text-style-bold',()=>hasFace(t.weight==='bold'?'normal':'bold',t.italic)),
      button('Курсив','К',()=>t.italic,()=>({italic:!t.italic}),'text-style-italic',()=>hasFace(t.weight,!t.italic)),
      button('По левому краю текста','≡',()=>t.align==='left',()=>({align:'left'}),'text-align-left'),
      button('По центру текста','≡',()=>t.align==='center',()=>({align:'center'}),'text-align-center'),
      button('По правому краю текста','≡',()=>t.align==='right',()=>({align:'right'}),'text-align-right')),
    combination,
    h('div',{class:'grid2'},number('Интервал строк','lineHeight',1,2,0.1),number('Межбуквенный (em)','letterSpacing',0,0.3,0.01)),
    h('div',{class:'muted small-t'},'Размер надписи для печати задаётся шириной и высотой ниже. Выравнивание влияет на строки внутри надписи. Не все шрифты имеют полужирное или курсивное начертание.'));
  updateControls();
  refreshSample(true);
  return controls;
}

function renderProps() {
  const box = document.getElementById('props');
  if (!box) return;
  box.replaceChildren();
  propInputs = {};
  dpiBadge = null;
  const l = state.layers.find((x) => x.id === editor.selectedId);
  if (!product) return;
  if (!l) {
    box.append(pieceInfo());
    return;
  }
  const k = scale();
  const piece = product.pieces.find((p) => p.id === l.pieceId)!;
  const ratio = l.height / l.width;
  const num = (key: 'w' | 'h' | 'rot' | 'x' | 'y', label: string, on: (v: number) => void) => {
    const input = h('input', { type: 'number', step: key === 'rot' ? 1 : displayUnit === 'mm' ? 0.5 : 0.05, 'aria-label': label, oninput: () => { const v = Number(input.value); if (Number.isFinite(v)) on(key === 'rot' ? v : v * unitFactor()); } });
    if(isScreen()&&(key==='w'||key==='h'||key==='rot'))input.onblur=()=>input.value=String(Number((key==='rot'?l.rotation:(key==='w'?l.width:l.height)*k/unitFactor()).toFixed(unitDigits())));
    propInputs[key] = input;
    return h('label', { class: 'f' }, h('span', {}, label), input);
  };
  const apply = () => { editor.refresh(); sync(false); };
  const applyDimensions=(patch:Partial<Pick<Layer,'width'|'height'|'rotation'>>)=>{
    const next={...l,...patch};
    if(isScreen()&&!screenResizeAllowed(l,next,equipment())){reportScreenLimit();return;}
    Object.assign(l,patch);apply();
  };
  const unitSelect = h('select', { 'aria-label': 'Единицы измерения', 'data-unit': '1', onchange: (e: Event) => setDisplayUnit((e.target as HTMLSelectElement).value as typeof displayUnit) },
    ...([['mm', 'мм'], ['cm', 'см'], ['in', 'дюймы']] as const).map(([v, label]) => h('option', { value: v, selected: v === displayUnit }, label)));
  const title = h('b',{class:'grow layer-title ym-hide-content'},layerTitle(l));
  box.append(h('div', { class: 'props', onchange: rememberDesign },
    h('div', { class: 'row' }, title, dpiBadge = h('span', { class: 'badge' })),
    l.file?.endsWith('.png') ? h('button',{class:'small',type:'button',
      onclick:(event:Event)=>trimLayer(l,event.currentTarget as HTMLButtonElement)},'Обрезать прозрачные поля') : null,
    h('label', { class: 'f' }, h('span', {}, 'Единицы отображения'), unitSelect),
    h('div', { class: 'muted small-t' }, 'Тяните за угол рамки, чтобы изменить размер, за оранжевый круг — чтобы повернуть принт. Alt отключает привязку к центру. Ctrl+Z — отменить, Ctrl+Shift+Z — повторить.'),
    l.type === 'text' ? textControls(l,apply,title) : null,
    h('div', { class: 'grid2' },
      num('w', `Ширина, ${unitLabel()}`, (v) => { if(v<1)return;applyDimensions({width:v/k,...(l.type==='image'?{height:v/k*ratio}:{})}); }),
      num('h', `Высота, ${unitLabel()}`, (v) => { if(v<1)return;applyDimensions({height:v/k,...(l.type==='image'?{width:v/k/ratio}:{})}); }),
      num('x', `Центр от края ${isApparel(product)?'детали':'зоны'}, ${unitLabel()}`, (v) => { l.cx = v / k; apply(); }),
      num('y', `Центр от верха ${isApparel(product)?'детали':'зоны'}, ${unitLabel()}`, (v) => { l.cy = v / k; apply(); })),
    h('div', { class: 'grid2' }, num('rot', 'Поворот, °', (v) => { applyDimensions({rotation:v}); })),
    h('div', { id: 'metrics', class: 'metrics', 'aria-live': 'polite' }),
    h('div', { class: 'row' },
      h('button', { class: 'small grow', onclick: () => { l.cx = piece.centerlineX ?? piece.width / 2; apply(); rememberDesign(); renderPropsValues(); } }, isApparel(product)?'По центру детали ↔':'По центру зоны ↔'),
      h('button', { class: 'small grow', onclick: () => { l.cx = piece.centerlineX ?? piece.width / 2; l.cy = piece.height / 2; apply(); rememberDesign(); renderPropsValues(); } }, isApparel(product)?'В центр детали':'В центр зоны'))));
  renderPropsValues();
}

function renderPropsValues() {
  const l = state.layers.find((x) => x.id === editor.selectedId);
  if (!l) return;
  const k = scale();
  const set = (i: HTMLInputElement | undefined, v: number) => { if (i && document.activeElement !== i) i.value = String(Number(v.toFixed(unitDigits()))); };
  const display = (mm: number) => mm / unitFactor();
  set(propInputs.w, display(l.width * k));
  set(propInputs.h, display(l.height * k));
  set(propInputs.x, display(l.cx * k));
  set(propInputs.y, display(l.cy * k));
  set(propInputs.rot, l.rotation);
  renderMetrics(l);
  if (dpiBadge) {
    if (l.type === 'image' && l.srcWidthPx && !/\.svg$/.test(l.file ?? '')) {
      const dpi = effectiveDpi(l.srcWidthPx, l.width * k);
      dpiBadge.textContent = `${dpi} dpi`;
      dpiBadge.className = 'badge ' + (dpi >= 300 ? 'good' : dpi >= 150 ? 'mid' : 'bad');
      dpiBadge.title = dpi >= 300 ? 'Разрешение достаточное' : dpi >= 150 ? 'Печать может быть мягче' : 'Слишком низкое разрешение';
    } else {
      dpiBadge.textContent = l.type === 'text' ? 'текст' : 'вектор';
      dpiBadge.className = 'badge good';
    }
  }
}

/** Сведения о детали, пока принт не выбран: реальные габариты и зоны печати. */
function pieceInfo(): HTMLElement {
  const piece = product?.pieces.find((p) => p.id === editor.activePieceId) ?? product?.pieces[0];
  if (!piece) return h('div');
  const k = scale();
  return h('div', { class: 'props' },
    h('label', { class: 'f' }, h('span', {}, 'Единицы отображения'), unitSelectEl()),
    h('b', {}, `${product && !isApparel(product)?'Зона':'Деталь'} «${piece.name}»${product && sizeMode(product)==='fixed'?'':', размер '+state.size}`),
    h('div', { class: 'metrics' },
      metricRow(product && !isApparel(product)?'Габарит зоны':'Габарит детали', `${fmtU(piece.width * k)} × ${fmtU(piece.height * k)}`),
      ...(piece.centerlineX === undefined && (product && !isApparel(product) || piece.necklineY === undefined) ? [] : [metricRow('Контрольные линии', [(product && isApparel(product) && piece.necklineY !== undefined) ? `горловина на ${fmtU(piece.necklineY * k)} от верха` : '', piece.centerlineX !== undefined ? `центр на ${fmtU(piece.centerlineX * k)} от края` : ''].filter(Boolean).join('; '))])),
    h('div', { class: 'muted small-t' }, 'Нажмите на принт, чтобы изменить размер и угол поворота. Перетащите сам принт, чтобы переместить его.'));
}
function unitSelectEl() {
  return h('select', { 'aria-label': 'Единицы измерения', 'data-unit': '1', onchange: (e: Event) => setDisplayUnit((e.target as HTMLSelectElement).value as typeof displayUnit) },
    ...([['mm', 'мм'], ['cm', 'см'], ['in', 'дюймы']] as const).map(([v, label]) => h('option', { value: v, selected: v === displayUnit }, label)));
}
const metricRow = (name: string, value: string, cls = '') => h('div', { class: 'mrow ' + cls }, h('span', { class: 'muted' }, name), h('b', {}, value));

/** Размеры и отступы выбранного принта: всегда в реальных мм изделия выбранного размера. */
function renderMetrics(l: Layer) {
  const box = document.getElementById('metrics');
  if (!box || !product) return;
  const piece = product.pieces.find((p) => p.id === l.pieceId);
  if (!piece) return;
  const k = scale();
  const m = printMetrics(piece, l);
  const generic=!isApparel(product);
  const rows: HTMLElement[] = [metricRow('Размер принта', `${fmtU(l.width * k)} × ${fmtU(l.height * k)}`)];
  if (Math.abs(l.rotation % 90) > 0.01) rows.push(metricRow('Габарит с поворотом', `${fmtU(m.width * k)} × ${fmtU(m.height * k)}`));
  if (!generic && m.neckline) rows.push(metricRow('От линии горловины до верха', `${fmtU(Math.abs(m.neckline.distance) * k)}${m.neckline.distance < -0.05 ? ' (выше линии)' : m.neckline.distance > 0.05 ? ' (ниже линии)' : ' (на линии)'}`));
  if (m.center) {
    rows.push(m.center.straddles
      ? metricRow(generic?'От центра зоны':'От центра детали', `слева ${fmtU(m.center.toLeft * k)}, справа ${fmtU(m.center.toRight * k)}${Math.abs(m.center.offset) < 0.05 ? ' — по центру' : ''}`)
      : metricRow('От центра до края принта', `${fmtU(m.center.nearest * k)} (${m.center.side === 'right' ? 'правее' : 'левее'} центра)`));
  }
  rows.push(metricRow(generic?'До краёв зоны':'До краёв детали', `слева ${fmtU(m.gaps.left * k)}, сверху ${fmtU(m.gaps.top * k)}, справа ${fmtU(m.gaps.right * k)}, снизу ${fmtU(m.gaps.bottom * k)}`));
  if (m.overhang > 0) rows.push(metricRow('Положение', `принт выступает за ${generic?'зону':'деталь'} на ${fmtU(m.overhang * k)}`, 'bad'));
  else if (m.outsideRatio > 0.05) rows.push(metricRow('Положение', `${Math.round(m.outsideRatio * 100)}% принта вне контура ${generic?'зоны':'детали'}`, 'bad'));
  else rows.push(metricRow('Положение', generic?'в пределах контура зоны':'в пределах контура детали', 'good'));
  box.replaceChildren(...rows);
}

function renderPrice() {
  const box = document.getElementById('price');
  if (!box) return;
  box.replaceChildren();
  const r = priceResp;
  const card = h('div', { class: 'price', 'aria-live': 'polite' });
  if (!state.quantity) card.append(h('div',{class:'muted'},product && sizeMode(product)==='fixed'?'Укажите количество для расчёта цены.':'Укажите тираж по размерам для расчёта цены.'));
  else if (priceError) card.append(h('div', { class: 'err' }, priceError));
  else if (!r) card.append(h('div', { class: 'muted' }, 'Считаем…'));
  else if (r.price) {
    const p = r.price;
    const printOnly = p.garmentTotal == null;
    card.append(
      h('strong',{},printOnly ? 'Печать за тираж' : 'Итого за тираж'),
      h('div', { class: 'total' }, rub(p.total)),
      h('div', { class: 'muted small-t' }, `В среднем ${rub(p.perItem)}/шт. · ${p.qty} шт.`),
      h('table', {class:'breakdown'}, h('tbody',{},
        h('tr',{},h('td',{},'Изделия'),h('td',{},printOnly ? 'по запросу' : rub(p.garmentTotal!))),
        h('tr',{},h('td',{},state.technique),h('td',{},rub(p.printTotal ?? p.total))),
        ...p.lines.flatMap(l=>{
          const dims=fmt(l.widthMm!/10)+' × '+fmt(l.heightMm!/10)+' см';
          if(l.screenGroup){
            const group=r.screenGroups?.[l.screenGroup.groupIndex];
            const count=l.count??p.qty;
            return [h('tr',{class:'price-print-group'},h('td',{},h('b',{},l.label+(l.format?' · '+l.format:'')),
              h('div',{class:'muted price-group-dims'},dims+' · '+count+' шт.'),
              h('div',{class:'muted'},`${l.screenGroup.forms} форм · тариф по тиражу ${l.screenGroup.runQty} шт.`)),
              h('td',{},rub(l.perItemRub)+'/шт.',h('div',{class:'muted small-t'},'Подготовка '+rub(l.setupRub)))),
              h('tr',{},h('td',{colSpan:2,class:'price-members-cell'},
                l.members?.length?h('ul',{class:'price-members','aria-label':'Принты в одном нанесении'},
                  ...l.members.map(m=>h('li',{},h('span',{class:'price-member-label'},m.label),h('span',{class:'price-member-dims'},fmt(m.widthMm/10)+' × '+fmt(m.heightMm/10)+' см')))):null,
                group?.minimumAdjustmentRub?h('div',{class:'muted small-t'},'Минимальный тираж: доплата '+rub(group.minimumAdjustmentRub)):null,
                group?screenInkDetails(group):null))];
          }
          // Старые ответы сервера и одиночные нанесения сохраняют прежнюю компактную строку.
          if (!l.members || l.members.length < 2) return [
            h('tr',{class:'muted'},h('td',{},l.label+' · '+l.format,h('div',{},dims)),h('td',{},rub(l.perItemRub)+'/шт.'))
          ];
          return [
            h('tr',{class:'price-print-group'},h('td',{},h('b',{},l.label+' · '+l.format),
              h('div',{class:'muted price-group-dims'},dims,l.count!==undefined && l.count!==p.qty ? ' · '+l.count+' шт.' : '')),
              h('td',{},rub(l.perItemRub)+'/шт.')),
            h('tr',{},h('td',{colSpan:2,class:'price-members-cell'},
              h('ul',{class:'price-members','aria-label':'Принты в одном нанесении'},
                ...l.members.map(m=>h('li',{},h('span',{class:'price-member-label'},m.label),
                  h('span',{class:'price-member-dims'},fmt(m.widthMm/10)+' × '+fmt(m.heightMm/10)+' см'))))))
          ];
        }))),
      ...p.notes.map((n) => h('div', { class: 'muted small-t' }, n)),
      h('div', { class: 'muted small-t' }, printOnly ? 'Стоимость изделий не включена. Её уточнит менеджер.' : 'Итоговую стоимость подтвердит менеджер.'));
  } else {
    if(isScreen()){
      card.append(h('strong',{},'Стоимость шелкографии по запросу'),h('div',{class:'muted small-t'},currentScreenReady()?
        'Отправьте макет для проверки технологом.':'Проверьте габариты и положение принтов. Если расчёт недоступен, сохраните ссылку на макет и обратитесь к менеджеру.'));
      const unit=product&&garmentPrice(product,state,state.quantity);
      if(unit!=null)card.append(h('div',{class:'muted small-t'},'Изделия без печати: '+rub(unit*state.quantity)));
      for(const group of r.screenGroups??[])card.append(h('div',{class:'screen-quote-group'},h('b',{},group.label),
        h('div',{class:'muted small-t'},fmt(group.widthMm/10)+' × '+fmt(group.heightMm/10)+' см · '+group.quantity+' шт.'),screenInkDetails(group)));
    } else if (product && printPricingMode(product)==='quote' && !r.problems.length) {
      card.append(h('strong',{},'Стоимость по запросу'),
        h('div',{class:'muted small-t'},state.technique+' · '+state.quantity+' шт.'),
        h('div',{class:'muted small-t'},'Отправьте макет, менеджер рассчитает итоговую стоимость.'));
    } else {
      const unit=product && garmentPrice(product,state,state.quantity);
      if (unit) card.append(h('strong',{},'Изделия без печати'),h('div',{class:'total'},rub(unit*state.quantity)),
        h('div',{class:'muted small-t'},rub(unit)+' × '+state.quantity+' шт. · Печать рассчитывается отдельно.'));
      else card.append(h('div', { class: 'muted' }, 'Цена не рассчитана'));
    }
  }
  const msgs = [...(r?.problems ?? []).map((m) => ['err', m]), ...(r?.warnings ?? []).map((m) => ['warn', m])];
  if (msgs.length) card.append(h('div', { class: 'msgs' }, ...msgs.map(([c, m]) => h('div', { class: c }, m))));
  box.append(card);
}

function renderActions() {
  const box = document.getElementById('actions');
  if (!box) return;
  const approval=multi?multi.items.some(line=>sewing(line.product,line.state).needsApproval||line.state.technique===SCREEN_TECHNIQUE&&(supportsScreenPrinting(line.product)||!!line.state.screenPrinting)&&!line.price?.price):product && (sewing(product,state).needsApproval||isScreen()&&!priceResp?.price);
  const hasPrints = state.layers.some((l) => l.visible) &&
    (!isScreen() ? (!product || isApparel(product) || !priceResp?.dtfGroups || priceResp.dtfGroups.length>0) :
      currentScreenReady());
  box.replaceChildren(
    h('button', { class: 'primary', disabled: busy || (multi?multiCheckoutDisabled():!hasPrints || !state.quantity), onclick: orderDialog }, approval ? 'Отправить на согласование' : multi?'Оставить заявку на весь заказ':'Оставить заявку'),
    h('button', { disabled: busy, onclick: () => guard(copyLink) }, multi?'Скопировать ссылку на заказ':'Скопировать ссылку'),
  );
}

// ---------- загрузка ----------
async function switchProduct(id: string) {
  const p = products.find((x) => x.id === id);
  if (!p) return;
  if (projectId) {
    projectId = null;
    history.replaceState(null, '', location.pathname);
  }
  setProduct(p, { color: '', size: baseSize(p), technique: printTechniqueName(p), quantity: 0, layers: [] });
}

function setProduct(p: Product, s: State, save=true) {
  clearRecommendation();
  product = p;
  state = s;
  if (state.layers.some(l=>l.type==='text'&&l.visible&&normalizeTypography(l.typography)&&!getTextFontEntry(normalizeTypography(l.typography)!.font))) {
    toast('Некоторые шрифты макета недоступны. Проверьте надписи перед отправкой заявки.',true);
  }
  if (!selectedOption(p,state.optionId)) {
    const optionId=p.options?.[0]?.id;
    if(state.optionId!==optionId)state.supplierColor=undefined;
    state.optionId=optionId;
  }
  if (!/^#[a-f0-9]{6}$/i.test(state.color)) {state.color = stockColors(p,state.optionId)[0]?.hex ?? '#ffffff';state.supplierColor=undefined;}
  if(state.supplierColor && (typeof state.supplierColor.hex!=='string'||state.supplierColor.hex.toLowerCase()!==state.color.toLowerCase())) state.supplierColor=undefined;
  if (!p.sizes.some((x) => x.name === state.size)) state.size = baseSize(p);
  if(!isScreen())state.technique=printTechniqueName(p);
  updateEditorScreenLimit();
  state.sizeQuantities=Object.fromEntries(p.sizes.map(s=>[s.name,state.sizeQuantities?.[s.name] ?? (sizeMode(p)==='fixed'?state.quantity:0)]));
  state.quantity=Object.values(state.sizeQuantities).reduce((a,b)=>a+b,0);
  product=sizedProduct(p,state.size);
  edits.length=0;
  cursor=-1;
  rememberDesign();
  editor.setProduct(product);
  applySafeZoneSettings();
  editor.setMeasurementUnit(displayUnit, unitFactor());
  editor.setGarmentScale(1);
  editor.setColor(state.color);
  editor.setLayers(state.layers);
  preview.setProduct(product);
  const apparel=isApparel(product);
  $('face-front').textContent=apparel?'Перед':'Спереди';
  $('face-back').textContent=apparel?'Спина':'Сзади';
  $('face-left').hidden=apparel;
  $('face-right').hidden=apparel;
  const mobile2d=$('tabs-m').querySelector('button');
  if(mobile2d) mobile2d.textContent=apparel?'Выкройка':'Зоны';
  preview.setColor(state.color);
  preview.setLayers(state.layers);
  priceResp = null;
  priceError = '';
  renderAll();
  loadScreenConfig();
  if(save)schedulePrice();
}

async function boot() {
  const side = $('side');
  try {
    await Promise.all([document.fonts.load('30px "DejaVu Sans"', 'Аа'), refreshTextFontCatalog()]);
    if (!await ensureTextFont(DEFAULT_TYPOGRAPHY)) toast('Не удалось загрузить шрифт. Проверьте соединение и обновите страницу.',true);
  } catch {
    /* шрифт подтянется позже */
  }
  editor = new Editor2D($('host2d'));
  preview = new Preview3D($('host3d'), true);
  preview.setLighting(lightingConfig);
  editor.setSafeZoneSettings(safeZoneConfig);
  preview.setSafeMargin(safeZoneConfig.safeMarginMm);
  // Инструменты масштаба располагаются поверх рабочей области, не перекрывая лекала.
  // Линейки и панель инструментов 2D-редактора.
  const ruler = h('canvas', { class: 'ruler-overlay', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  $('pane2d').append(ruler);
  const drawRulers = (view?: ViewState) => {
    const pane = $('pane2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = pane.clientWidth, hh = pane.clientHeight;
    ruler.width = Math.max(1, Math.round(w * dpr));
    ruler.height = Math.max(1, Math.round(hh * dpr));
    ruler.style.width = `${w}px`; ruler.style.height = `${hh}px`;
    const ctx = ruler.getContext('2d'); if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    const left = RULER_LEFT, top = RULER_TOP;
    const css = getComputedStyle(document.documentElement);
    const rbg = css.getPropertyValue('--ruler-bg').trim() || 'rgba(238,241,248,.92)', rfg = css.getPropertyValue('--ruler-fg').trim() || '#6b7384', rline = css.getPropertyValue('--ruler-line').trim() || '#9aa3b5';
    ctx.fillStyle = rbg; ctx.fillRect(0, 0, w, top); ctx.fillRect(0, 0, left, hh);
    ctx.fillStyle = rfg; ctx.font = '10px system-ui'; ctx.strokeStyle = rline; ctx.lineWidth = 1;
    // Ноль линеек стоит в левом верхнем углу активной детали; цифры — реальные размеры изделия выбранного размера.
    const v = view ?? lastView;
    if (!v) return;
    lastView = v;
    const pxPerUnit = Math.max(0.001, v.pxPerRealMm * unitFactor());
    const rawStep = 58 / pxPerUnit;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(rawStep, 0.0001))));
    const norm = rawStep / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    const fmtTick = (n: number) => String(Number((n * step).toFixed(3)));
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.beginPath();
    for (let i = Math.ceil((left - v.ox) / pxPerUnit / step); v.ox + i * step * pxPerUnit < w; i++) {
      const x = v.ox + i * step * pxPerUnit;
      if (x < left) continue;
      ctx.moveTo(Math.round(x) + .5, top - 7); ctx.lineTo(Math.round(x) + .5, top);
      ctx.fillText(fmtTick(i), x, 5);
    }
    for (let i = Math.ceil((top - v.oy) / pxPerUnit / step); v.oy + i * step * pxPerUnit < hh; i++) {
      const y = v.oy + i * step * pxPerUnit;
      if (y < top) continue;
      ctx.moveTo(left - 7, Math.round(y) + .5); ctx.lineTo(left, Math.round(y) + .5);
      ctx.save(); ctx.translate(4, y); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'right'; ctx.fillText(fmtTick(i), 0, 0); ctx.restore();
    }
    ctx.stroke();
    ctx.fillStyle = rfg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(unitLabel(), left / 2, top / 2);
  };
  redrawRulers = drawRulers;
  const toolBar = h('div', { class: 'editor-tools', 'aria-label': 'Инструменты рабочей области' });
  const selectTool = h('button', { type: 'button', class: 'small active', title: 'Выбор и редактирование', 'aria-label': 'Выбор' }, '↖');
  const panTool = h('button', { type: 'button', class: 'small', title: 'Перемещение рабочей области', 'aria-label': 'Рука' }, '✋');
  const unitSelect = h('select', { class: 'ruler-unit', 'aria-label': 'Единицы измерения', 'data-unit': '1' },
    h('option', { value: 'mm', selected: true }, 'мм'), h('option', { value: 'cm' }, 'см'), h('option', { value: 'in' }, 'дюйм')) as HTMLSelectElement;
  selectTool.addEventListener('click', () => { editor.setTool('select'); selectTool.classList.add('active'); panTool.classList.remove('active'); });
  panTool.addEventListener('click', () => { editor.setTool('pan'); panTool.classList.add('active'); selectTool.classList.remove('active'); });
  unitSelect.addEventListener('change', () => setDisplayUnit(unitSelect.value as typeof displayUnit));
  toolBar.append(selectTool, panTool, unitSelect);
  $('pane2d').append(toolBar);

  const viewTools = h('div', { class: 'view-tools', 'aria-label': 'Управление рабочей областью' });
  const zoomOut = h('button', { type: 'button', class: 'small', title: 'Уменьшить масштаб', 'aria-label': 'Уменьшить масштаб' }, '−');
  const zoomLabel = h('span', { class: 'zoom-label', 'aria-live': 'polite' }, '100%');
  const zoomIn = h('button', { type: 'button', class: 'small', title: 'Увеличить масштаб', 'aria-label': 'Увеличить масштаб' }, '+');
  const zoomReset = h('button', { type: 'button', class: 'small', title: 'Сбросить вид', 'aria-label': 'Сбросить вид' }, 'Вписать');
  zoomOut.addEventListener('click', () => editor.zoomBy(1 / 1.2));
  zoomIn.addEventListener('click', () => editor.zoomBy(1.2));
  zoomReset.addEventListener('click', () => editor.resetView());
  viewTools.append(zoomOut, zoomLabel, zoomIn, zoomReset);
  $('pane2d').append(viewTools);
  editor.onViewChange = (zoom, view) => { zoomLabel.textContent = `${Math.round(zoom * 100)}%`; drawRulers(view); };
  new ResizeObserver(() => drawRulers()).observe($('pane2d'));
  drawRulers();
  window.addEventListener('appearancechange',()=>{
    if (product && !interacting) editor.refresh();
    drawRulers();
  });
  editor.setInsets(RULER_LEFT, RULER_TOP + 44); // ниже панели инструментов
  if (new URLSearchParams(location.search).has('debug')) Object.defineProperty(window, '__cm', { get: () => ({ editor, preview, state, multi }) });
  editor.onChange = (final) => sync(final);
  editor.onPrintSizeLimit=reportScreenLimit;
  let textFontRefreshPending = false;
  onTextFontLoaded(ok => {
    if (!ok) { toast('Не удалось загрузить шрифт. Проверьте соединение и обновите страницу.',true); return; }
    if (!product) return;
    if (interacting) textFontRefreshPending=true;
    else editor.refresh();
    preview.redrawTextures();
  });
  editor.onInteract = (active) => {
    interacting=active; preview.setInteracting(active);
    if(active)clearRecommendation();else updateRecommendation();
    if (!active && textFontRefreshPending) { textFontRefreshPending=false; editor.refresh(); }
    if(!active&&multi)renderMultiPanel();
  };
  editor.onSelect = () => { renderLayers(); renderProps(); };
  editor.onPiece = () => { renderZonePicker(); renderProps(); };
  preview.enableMeshSelection(key=>{
    if(!product || isApparel(product))return;
    const binding=product.glbBindings?.find(b=>b.mesh===key && b.role==='print');
    if(binding?.pieceId){editor.setActivePiece(binding.pieceId);editor.select(null);}
  });
  window.addEventListener('focus',()=>loadScreenConfig(true));
  window.addEventListener('focus',()=>void refreshTextFontCatalog().then(changed=>{
    if (!changed) return;
    const select=document.querySelector<HTMLSelectElement>('select[data-text-font]');
    select?.dispatchEvent(new Event('fontcatalogchange'));
    if (product && !interacting) editor.refresh();
    else if (product) textFontRefreshPending=true;
    preview.redrawTextures();
  }));
  $('face-front').onclick = () => preview.face('front');
  $('face-back').onclick = () => preview.face('back');
  $('face-back').after(
    h('button',{class:'small',type:'button',hidden:true,id:'face-left',onclick:()=>preview.face('left')},'Слева'),
    h('button',{class:'small',type:'button',hidden:true,id:'face-right',onclick:()=>preview.face('right')},'Справа'));

  // переключатель 2D/3D на телефоне
  const tabs = $('tabs-m');
  const panes = [['Выкройка', $('pane2d')], ['3D', $('pane3d')]] as const;
  const viewButtons=panes.map(([name,pane],i)=>h('button',{class:'small chip','aria-pressed':String(i===0),onclick:()=>{
    panes.forEach(([,p],index)=>{
      p.classList.toggle('on',p===pane);
      viewButtons[index].setAttribute('aria-pressed',String(i===index));
    });
    if (i===1) preview.setLayers(state.layers);
  }},name));
  tabs.append(...viewButtons);

  // перетаскивание файла на выкройку
  const pane2d = $('pane2d');
  let depth = 0;
  pane2d.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; pane2d.classList.add('dragging'); });
  pane2d.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; pane2d.classList.remove('dragging'); } });
  pane2d.addEventListener('dragover', (e) => e.preventDefault());
  pane2d.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; pane2d.classList.remove('dragging'); const f = e.dataTransfer?.files?.[0]; if (f) {
    if(product && !isApparel(product)) {
      const zone=editor.pieceAtScreenPoint(e.clientX,e.clientY);
      if(zone){editor.setActivePiece(zone);editor.select(null);}
    }
    addImage(f);
  } });

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code==='KeyZ' && product) {
      e.preventDefault();
      stepDesign(e.shiftKey ? 1 : -1);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && editor.selectedId) { e.preventDefault(); removeLayer(editor.selectedId); }
  });
  window.addEventListener('hashchange', () => location.reload());
  window.addEventListener('beforeunload',event=>{
    if(multi?.dirty){event.preventDefault();event.returnValue='';}
  });

  try {
    const draftLink=/^#order=([\w-]{8,64})$/.exec(location.hash);
    if(draftLink) {
      const response=await api<MultiOrderDraftResponse>('/api/order-drafts/'+encodeURIComponent(draftLink[1]));
      installMulti(response);
      return;
    }
    const m = /^#p=([\w-]{8,64})$/.exec(location.hash);
    if (m) {
      const r = await api<{ project: any; product: Product } & PriceResponse>(`/api/projects/${m[1]}`);
      projectId = r.project.id;
      products = [r.product];
      const pr = r.project;
      setProduct(r.product, { color: pr.color, supplierColor:pr.supplierColor, optionId:pr.optionId, size: pr.size, technique: pr.technique, quantity: pr.quantity, sizeQuantities:pr.sizeQuantities, layers: pr.layers,screenPrinting:pr.screenPrinting });
      for (const l of pr.layers as Layer[]) if (l.file) labels.set(l.file, 'Изображение');
      priceResp = r;
      renderPrice();updateRecommendation();
      return;
    }
    const catalog=await api<(Product & {isDefault:boolean})[]>('/api/products');
    products = catalog;
    publishedCatalog=catalog;
    if (!products.length) {
      side.replaceChildren(brand, h('p', {}, 'Пока нет доступных изделий. Загляните позже.'));
      return;
    }
    const draft = loadDraft();
    const wanted = new URLSearchParams(location.search).get('product');
    const dp = draft && products.find((x) => x.id === draft.productId && x.version === draft.version);
    // Автосохранение создаёт и пустой черновик при первом открытии сайта.
    // Сохраняем приоритет реального макета, но не пустой страницы.
    const resume=dp && draft && (draft.state.layers.length || draft.state.quantity>0);
    const p = (wanted && products.find(x=>x.id===wanted)) || (resume && dp) ||
      catalog.find(x=>x.isDefault) || products[0];
    if (draft && dp && p.id === dp.id) {
      for (const [f, n] of draft.labels ?? []) labels.set(f, n);
      setProduct(p, draft.state);
    } else {
      setProduct(p, { color: '', size: baseSize(p), technique: printTechniqueName(p), quantity: 0, layers: [] });
    }
  } catch (e) {
    side.replaceChildren(brand, h('p', { class: 'err' }, e instanceof ApiError ? e.message : 'Не удалось загрузить конструктор.'), h('p', {}, h('a', { href: location.pathname }, 'Начать заново')));
  }
}

// Окно не блокирует загрузку модели, в том числе при открытии сохранённого макета.
void api<Notice | null>('/api/notice', { cache:'no-store' }).then(notice => {
  if (notice?.enabled && !document.querySelector('dialog[open]')) showNotice(notice);
}).catch(() => console.warn('Не удалось загрузить информационное окно.'));
// Первичный расчёт уже использует текущие настройки сервера. Повторный нужен лишь при смене отступа.
let brandingLoaded=false;
watchBranding(brand, b => {
  lightingConfig=normalizeLighting3D(b.lighting3d);
  preview?.setLighting(lightingConfig);
  feedbackLink(b.feedbackUrl);
  privacyPolicyUrl=parsePrivacyPolicyUrl(b.privacyPolicyUrl) ?? defaultBranding.privacyPolicyUrl;
  document.querySelectorAll<HTMLAnchorElement>('.privacy-note a').forEach(a=>a.href=privacyPolicyUrl);
  const next=normalizePrintSafeZoneSettings(b);
  const marginChanged=brandingLoaded && (multi?multi.items.some(line=>isApparel(line.product)):!product||isApparel(product)) && next.safeMarginMm!==safeZoneConfig.safeMarginMm;
  brandingLoaded=true;
  safeZoneConfig=next;
  applySafeZoneSettings();
  if (marginChanged && product) {
    if(multi)for(const line of multi.items)if(line.id!==multi.activeId&&isApparel(line.product))multi.touch(line);
    schedulePrice();
  }
  offerNote.replaceChildren(b.offerUrl
    ? h('a', { href: b.offerUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Публичная оферта')
    : 'Сайт не является публичной офертой');
});
boot();
