import type { Layer, PriceResponse, PrintApplication, Product, Project, MultiOrderDraftResponse, MultiOrderTotals } from '../../shared/types';
import { effectiveDpi, sizeScale } from '../../shared/prints';
import { baseSize, moveLayers, referenceMeasures, sizedProduct } from '../../shared/sizing';
import { printMetrics } from '../../shared/measure';
import { defaultRotation } from '../../shared/layout';
import { garmentPrice, selectedOption, sewing, stockColors, optionLabel, fixedOptionColor, optionVisual, optionMenuColor, selectedColorway, colorwayCustomProblem } from '../../shared/productOptions';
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
import { cropPng, uploadPrint, PRINT_UPLOAD_ACCEPT, PRINT_UPLOAD_FORMATS } from './printUpload';
import { croppedPlacement } from '../../shared/printBounds';
import type { Notice } from '../../shared/notice';
import { supplierColorLabel, type SupplierColorSelection } from '../../shared/supplierPalettes';
import { openSupplierPalettePicker } from './supplierPalettePicker';
import { catalogTrigger, openProductCatalog, openVariantCatalog } from './productCatalog';
import { MultiOrderSession, lineFromResponse, lineProblem, restoreDesignSnapshot, type LocalOrderLine } from './multiOrderState';
import { orderPanel, linePriceText, multiTotalsText } from './multiOrder';
import { MAX_ORDER_DRAFT_ITEMS, MAX_ORDER_DRAFT_LAYERS } from '../../shared/multiOrder';
import { DEFAULT_PRINT_SAFE_ZONE_SETTINGS, normalizePrintSafeZoneSettings } from '../../shared/printSafeZoneSettings';
import { DEFAULT_LIGHTING_3D, normalizeLighting3D } from '../../shared/lighting3d';
import { isApparel, productMode, sizeMode, printPricingMode, printTechniqueName, effectiveSafeMargin, supportsScreenPrinting, quotePriceIncludesPrint } from '../../shared/productMode';
import { DTF_NAME } from '../../shared/dtf';
import { MIXED_APPLICATION_OVERLAP, layerApplication, isScreenLayer, hasScreenLayers, printApplicationConflict, screenTechnologyAllowed, screenFabricTone, type ResolvedPrintApplication } from '../../shared/printApplications';
import { SCREEN_TECHNIQUE, SCREEN_TECHNOLOGY_LABELS, DEFAULT_SCREEN_EQUIPMENT, screenFits, screenGroupsReady, screenResizeAllowed, screenLimitText, screenInkDetails, screenGroupHighlightTargets, screenEffectProblem, screenSmallRunWarning, screenDtfReviewGroup, screenAnalysisRetryGroup, materializePrintApplications, updatePrintApplicationMarker, assignPrintApplications, screenEffectDisplayGroups, screenScopedEffectProblem, appendScopedEffect, scopedAssignmentKey, scopedEffectSelection, toggleScopedEffect, changeScopedEffectMode, retainScopedClearMarkers, type ScreenHighlightTarget, type ScreenPublicEffect, type ScreenEquipment, type ScreenPublicSettings, type ScreenRecommendation, type ScreenTechnologyId } from './screenPrintingClient';
import type { ScreenGroupPlan } from '../../shared/screenPricing';
import { SCREEN_EFFECT_MODE_LABELS, screenEffectModes, isFoilEffect, FOIL_COLOR_CONFLICT, foilColorConflict } from '../../shared/screenSettings';
import { screenInkColors, resolveScreenColorTargets, type ScreenColorEffect, type ScreenEffectMode, type ScreenLayerPalette } from '../../shared/screenColorEffects';
import './screenPrintingClient.css';

// Не связываем критический код конструктора со сторонней аналитикой:
// блокировщик может не пропустить как библиотеку Метрики, так и её загрузчик.
if (document.querySelector('meta[name="cml-metrika-counter"]')) {
  void import('./metrika').then(m=>m.startMetrika()).catch(()=>{});
}

interface State {
  optionId?: string;
  colorwayId?: string;
  colorwayCustomHex?: string;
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
const noun=(n:number,forms:readonly[string,string,string])=>forms[n%100>=11&&n%100<=14?2:n%10===1?0:n%10>=2&&n%10<=4?1:2];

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
  acceptScreenPalettes(priceResp);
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
  acceptScreenPalettes(priceResp);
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
  if(!multi||multi.conflict||multi.staleSelection||multi.items.some(line=>activeApplicationProblem(line.state,line.product)))return;
  priceTimer=window.setTimeout(()=>void refreshMulti(),delay);
}
async function refreshMulti(requireSave=false):Promise<MultiOrderDraftResponse|undefined> {
  const session=multi;
  if(!session)return;
  captureActive();
  const problem=session.items.map(line=>activeApplicationProblem(line.state,line.product)).find(Boolean);
  if(problem){if(requireSave)throw new ApiError(problem);return undefined;}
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
  highlightQuote=null;highlightQuoteKey='';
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
  return !multi||multi.dirty||!!multi.saving||!!multi.error||multi.items.some(line=>!!activeApplicationProblem(line.state,line.product)||!!lineProblem(line,screenConfig?.effects)||
    (modernApplicationProduct(line.product,line.state)&&line.state.layers.some(l=>l.visible&&isScreenLayer(line.state,l))&&
     (!screenConfig?.enabled||!supportsScreenPrinting(line.product)||line.state.layers.some(l=>{
       if(!l.visible)return false;
       const app=layerApplication(line.state,l);if(app.technique!=='screen')return false;
       return !screenConfig!.technologies.some(t=>t.enabled&&t.id===app.technology)||app.effects.some(id=>screenEffectProblem(screenConfig?.effects??[],id,app.technology,app.effects))||
         (line.product.pieces.some(p=>p.id===l.pieceId&&p.printable!==false)&&!screenFits(l,equipment()));
     }))));
}
function multiCheckoutSummary() {
  const session=multi!;
  return h('div',{class:'multi-order-checkout-summary ym-hide-content'},
    h('strong',{},'Позиций: '+session.items.length+' · '+session.items.reduce((n,l)=>n+l.state.quantity,0)+' шт.'),
    ...session.items.map((line,index)=>h('div',{class:'multi-order-checkout-line'},
      h('strong',{},(index+1)+'. '+line.product.name),
      h('span',{},line.state.quantity+' шт. · '+linePriceText(line.price,line.state.quantity)),
      optionLabel(line.product,line.state.optionId,line.state.colorwayId,line.state.colorwayCustomHex)?h('span',{},optionLabel(line.product,line.state.optionId,line.state.colorwayId,line.state.colorwayCustomHex)!):null)),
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
const modernApplicationProduct=(p:Product|null,s:State=state)=>!!p&&(supportsScreenPrinting(p)||!!s.screenPrinting||s.layers.some(l=>l.application?.technique==='screen'))&&printPricingMode(p)==='dtf';
const isScreen=()=>modernApplicationProduct(product)&&hasScreenLayers(state);
const visibleScreen=()=>isScreen()&&state.layers.some(l=>l.visible&&isScreenLayer(state,l));
const printUsesScreen=(layer:Layer)=>modernApplicationProduct(product)&&isScreenLayer(state,layer);
const equipment=():ScreenEquipment=>screenConfig?.equipment??DEFAULT_SCREEN_EQUIPMENT;
function reportScreenLimit(){
  const now=Date.now();if(now-lastScreenLimitNotice<2200)return;
  lastScreenLimitNotice=now;toast(screenLimitText(equipment()),true);
}
function updateEditorScreenLimit(){editor?.setPrintSizeLimit(modernApplicationProduct(product)?equipment():null,printUsesScreen);}
type EffectPreviewMode='normal'|'dark'|'flashlight';
let effectPreviewMode:EffectPreviewMode='normal';
/** The effect preview mode is transient viewer state. It is not part of State,
 * never saved with a print, and never sent to the pricing API. */
function effectPreviewCapabilities(){
  const kinds=new Set<string>();
  if(preview?.effectsPreviewAvailable!==false&&modernApplicationProduct(product)){
    for(const layer of state.layers){
      if(!layer.visible)continue;
      const app=screenApplication(layer);
      for(const id of [...(app?.effects??[]),...(app?.colorEffects??[]).map(a=>a.effectId)]){
        const effect=screenConfig?.effects?.find(e=>e.id===id);
        kinds.add(effect?.visual?.kind??id);
      }
    }
  }
  return {glow:kinds.has('glow'),reflective:kinds.has('reflective')};
}
function applyEffectPreviewMode(mode:EffectPreviewMode){
  if(effectPreviewMode===mode)return;
  // Deactivate both first. The two preview lights must never be active together.
  preview?.setEffectDarkPreview(false);
  preview?.setEffectFlashlightPreview(false);
  effectPreviewMode=mode;
  if(mode==='dark')preview?.setEffectDarkPreview(true);
  if(mode==='flashlight')preview?.setEffectFlashlightPreview(true);
}
function updateEffectPreviewControls(){
  const {glow,reflective}=effectPreviewCapabilities();
  if((effectPreviewMode==='dark'&&!glow)||(effectPreviewMode==='flashlight'&&!reflective))
    applyEffectPreviewMode('normal');
  const normal=document.getElementById('effect-preview-mode-normal') as HTMLButtonElement|null;
  const dark=document.getElementById('effect-dark-mode') as HTMLButtonElement|null;
  const torch=document.getElementById('effect-flashlight-mode') as HTMLButtonElement|null;
  const wrapper=document.getElementById('effect-preview-controls');
  const hint=document.getElementById('effect-preview-hint');
  if(wrapper)wrapper.hidden=!glow&&!reflective;
  if(normal){normal.disabled=!glow&&!reflective;normal.setAttribute('aria-pressed',String(effectPreviewMode==='normal'));}
  if(dark){dark.hidden=!glow;dark.disabled=!glow;dark.setAttribute('aria-pressed',String(effectPreviewMode==='dark'&&glow));}
  if(torch){torch.hidden=!reflective;torch.disabled=!reflective;torch.setAttribute('aria-pressed',String(effectPreviewMode==='flashlight'&&reflective));}
  if(hint){
    hint.hidden=effectPreviewMode==='normal';
    const touch=window.matchMedia('(pointer:coarse)').matches;
    const message=effectPreviewMode==='dark'?'Предпросмотр свечения люминофора в темноте.':
      effectPreviewMode==='flashlight'?(touch?'Проведите пальцем по изделию. Чтобы вращать модель, выключите фонарик.':'Наведите курсор на изделие. Выберите область модели клавишей Tab, стрелки перемещают свет, Home — центр.'):'';
    if(hint.textContent!==message)hint.textContent=message;
  }
  return {glow,reflective};
}
function chooseEffectPreviewMode(mode:EffectPreviewMode){
  const capabilities=updateEffectPreviewControls();
  if((mode==='dark'&&!capabilities.glow)||(mode==='flashlight'&&!capabilities.reflective))return;
  applyEffectPreviewMode(mode===effectPreviewMode?'normal':mode);
  updateEffectPreviewControls();
}
function updateHeatPreviewControls(){
  const configured=!!(product&&optionVisual(product,state.optionId,state.colorwayId,state.colorwayCustomHex)?.heatReveal);
  const wrapper=document.getElementById('heat-preview-controls');
  const cold=document.getElementById('heat-preview-cold') as HTMLButtonElement|null;
  const hot=document.getElementById('heat-preview-hot') as HTMLButtonElement|null;
  if(wrapper)wrapper.hidden=!configured||preview?.heatPreviewAvailable===false;
  const isHot=!!preview?.heatPreviewHot;
  if(cold)cold.setAttribute('aria-pressed',String(!isHot));
  if(hot)hot.setAttribute('aria-pressed',String(isHot));
}
function chooseHeatPreview(hot:boolean){
  if(!product||!optionVisual(product,state.optionId,state.colorwayId,state.colorwayCustomHex)?.heatReveal)return;
  preview.setHeatPreview(hot,!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  updateHeatPreviewControls();
}
function updatePreviewEffects(){
  updateEffectPreviewControls();
  preview?.setPrintEffects(screenConfig?.effects??[],modernApplicationProduct(product)?{technique:state.technique,screenPrinting:state.screenPrinting}:undefined);
  preview?.setScreenPalettes(currentScreenPalettes(),state.layers);
}
function loadScreenConfig(force=false){
  if(!(product&&supportsScreenPrinting(product))&&!isScreen()&&!multi?.items.some(line=>modernApplicationProduct(line.product,line.state)&&hasScreenLayers(line.state)))return;
  if(screenSettingsRequest||(!force&&screenConfig))return;
  screenSettingsRequest=api<ScreenPublicSettings>('/api/screen-printing',{cache:'no-store'}).then(config=>{
    const changed=!!screenConfig&&JSON.stringify(screenConfig)!==JSON.stringify(config);
    screenConfig=config;
    if(changed){clearRecommendation();screenPaletteCache.clear();screenSourcePalettes.clear();paletteFailures.clear();cancelPaletteRequest();}
    updateEditorScreenLimit();updatePreviewEffects();renderTechnique();renderLayers();renderProps();renderActions();
    if(changed&&isScreen())schedulePrice();else updateRecommendation();
  }).catch(()=>{/* Optional feature: do not prevent DTF use if its settings are unavailable. */})
    .finally(()=>{screenSettingsRequest=null;});
}
function screenLayoutFits(){return !product||!state.layers.some(l=>l.visible&&printUsesScreen(l)&&product!.pieces.some(p=>p.id===l.pieceId&&p.printable!==false)&&!screenFits(l,equipment()));}
function screenAvailable(){return !!product&&supportsScreenPrinting(product)&&!!screenConfig?.enabled&&screenConfig.technologies.some(t=>t.enabled&&screenTechnologyAllowed(t.id,state.color));}
function availableInks(){return screenConfig?.technologies.filter(t=>t.enabled&&screenTechnologyAllowed(t.id,state.color))??[];}
function foilRuleProblem(reason:string){return reason===FOIL_COLOR_CONFLICT;}
function activeApplicationProblem(s:State=state,p:Product|null=product){return modernApplicationProduct(p,s)?printApplicationConflict(s,screenConfig?.effects):undefined;}
function currentScreenReady(){
  const sizes=Object.entries(state.sizeQuantities??{[state.size]:state.quantity}).filter(([,n])=>n>0).map(([name])=>name);
  const wantsDtf=state.layers.some(l=>l.visible&&!printUsesScreen(l));
  if(wantsDtf&&!sizes.every(size=>priceResp?.dtfGroups?.some(g=>g.size===size)))return false;
  if(!visibleScreen())return true;
  const compatible=state.layers.filter(l=>l.visible&&printUsesScreen(l)).every(l=>{
    const app=screenApplication(l)!;
    return !!screenConfig?.technologies.some(t=>t.enabled&&t.id===app.technology)&&
      !screenScopedEffectProblem(screenConfig?.effects??[],app.technology,app.effects,app.colorEffects??[],undefined);
  });
  return !!screenConfig?.enabled&&!!product&&supportsScreenPrinting(product)&&compatible&&!activeApplicationProblem()&&screenLayoutFits()&&!priceResp?.problems.some(p=>p.includes(MIXED_APPLICATION_OVERLAP))&&screenGroupsReady(priceResp?.screenGroups,sizes,state.layers.some(l=>!!l.application));
}
function screenApplication(layer:Layer):Extract<ResolvedPrintApplication,{technique:'screen'}>|undefined {
  const app=layerApplication(state,layer);return app.technique==='screen'?app:undefined;
}
/** Use the other visible screen prints' ink by default. Hidden prints do not
 * constrain the new print, and can be reconfigured before revealing. */
function defaultInk(layer:Layer) {
  const other=state.layers.find(l=>l!==layer&&l.visible&&printUsesScreen(l));
  const preferred=other&&screenApplication(other)?.technology;
  const inks=availableInks();
  return (preferred?inks.find(t=>t.id===preferred):undefined)?.id??inks.find(t=>t.id==='plastisol')?.id??inks[0]?.id;
}
function proposeApplications(changes:ReadonlyMap<number,PrintApplication>):string|undefined {
  const candidate=structuredClone(state);
  assignPrintApplications(candidate,changes);
  return activeApplicationProblem(candidate);
}
function applyPrintChanges(changes:ReadonlyMap<number,PrintApplication>,allowConflictReduction=false){
  if(!changes.size||[...changes.keys()].some(i=>!Number.isInteger(i)||i<0||i>=state.layers.length))return false;
  const conflict=proposeApplications(changes);
  if(conflict&&!allowConflictReduction){toast(conflict,true);return false;}
  assignPrintApplications(state,changes);
  updateEditorScreenLimit();
  sync();
  return true;
}
function choosePrintTechnique(layer:Layer,technique:'dtf'|'screen'){
  if(!product||busy||interacting||!state.layers.includes(layer)||!modernApplicationProduct(product))return;
  if(layerApplication(state,layer).technique===technique)return;
  if(technique==='dtf'){
    applyPrintChanges(new Map([[state.layers.indexOf(layer),{technique:'dtf'}]]),true);
    return;
  }
  if(!screenAvailable())return;
  if(!screenFits(layer,equipment())){reportScreenLimit();return;}
  const technology=defaultInk(layer);
  if(!technology){toast('Для этой ткани нет доступных шелкографических красок.',true);return;}
  applyPrintChanges(new Map([[state.layers.indexOf(layer),{technique:'screen',technology,effects:[],colorEffects:[]}]]));
}
function changePrintInk(layer:Layer,technology:ScreenTechnologyId){
  if(!state.layers.includes(layer)||busy||interacting)return;
  if(!availableInks().some(t=>t.id===technology))return;
  const current=screenApplication(layer);if(!current||current.technology===technology)return;
  const targets=state.layers.filter(l=>l===layer||(layer.visible&&l.visible&&printUsesScreen(l)));
  const others=targets.filter(l=>l!==layer&&screenApplication(l)?.technology!==technology);
  const changes=new Map<number,PrintApplication>();
  let removedEffects=0;
  for(const l of targets){
    const old=screenApplication(l)!;
    const retained=old.effects.filter(id=>!screenEffectProblem(screenConfig?.effects??[],id,technology,old.effects));
    const catalog=screenConfig?.effects??[];
    // Keep independently scoped choices unless the new chemistry disallows
    // them. Any removal must be confirmed, including a historical recipe.
    const colorEffects:ScreenColorEffect[]=[];
    for(const choice of old.colorEffects??[]){
      if(!screenScopedEffectProblem(catalog,technology,retained,[...colorEffects,choice],undefined))
        colorEffects.push(choice);
    }
    removedEffects+=old.effects.length-retained.length+(old.colorEffects?.length??0)-colorEffects.length;
    changes.set(state.layers.indexOf(l),{technique:'screen',technology,effects:retained,
      ...(old.colorEffects!==undefined?{colorEffects}:{})});
  }
  if((others.length||removedEffects)&&!confirm([
    others.length?'Выбранная краска должна использоваться на всех видимых принтах шелкографии этого изделия. Изменить также '+others.length+' '+noun(others.length,['другой принт','других принта','других принтов'])+'?':'Изменить тип краски?',
    removedEffects?'Несовместимые спецэффекты будут сняты. Изображения и размещение сохранятся.':''
  ].filter(Boolean).join(' '))){renderProps();return;}
  applyPrintChanges(changes);
}
function repairApplicationColors(){
  const technology=availableInks().find(t=>t.id==='plastisol')?.id??availableInks()[0]?.id;
  if(!technology){toast('Нет совместимой краски для выбранной ткани. Выберите ДТФ для принтов.',true);return;}
  const screen=state.layers.filter(l=>l.visible&&printUsesScreen(l));
  const layer=screen.find(l=>screenApplication(l)?.technology!==technology);
  if(!layer)return;
  changePrintInk(layer,technology);
}
function goToPrint(layer?:Layer){
  const target=layer??state.layers.find(l=>l.visible)??state.layers[0];
  showPanel('design');
  if(target){editor.setActivePiece(target.pieceId);editor.select(target.id);renderProps();requestAnimationFrame(()=>document.querySelector('.print-application-panel')?.scrollIntoView({block:'nearest'}));}
}
function applicationBadge(layer:Layer){
  const screen=screenApplication(layer);
  return h('button',{type:'button',class:'print-method-badge print-method-badge-button '+(screen?'print-method-badge--screen':''),
    'aria-label':'Настроить нанесение: '+layerTitle(layer),title:'Настроить нанесение · '+(screen?SCREEN_TECHNOLOGY_LABELS[screen.technology]:'ДТФ'),onclick:(e:Event)=>{e.stopPropagation();goToPrint(layer);}},screen?'Шелкография ›':'ДТФ ›');
}
/** Order-side overview directs the customer to the correct editor; no global
 * technique dropdown that could silently change every print in the order. */
function techniqueBlock():HTMLElement {
  const p=product!;
  if(!modernApplicationProduct(p))return h('div',{id:'screen-technique',class:'row small-t'},
    h('span',{class:'muted grow'},isApparel(p)?'Техника печати':'Техника нанесения'),h('strong',{},state.technique));
  const shown=state.layers.filter(l=>l.visible);
  const screens=shown.filter(l=>printUsesScreen(l)).length;
  const dtf=shown.length-screens;
  const conflict=activeApplicationProblem();
  const block=h('div',{id:'screen-technique',class:'screen-application-overview sec'},
    h('div',{class:'row'},h('h3',{class:'grow'},'Нанесения'),
      shown.length?h('span',{class:'muted small-t'},shown.length+' '+noun(shown.length,['принт','принта','принтов'])):null),
    !shown.length?h('p',{class:'muted small-t'},'Добавьте принты и выберите способ печати для каждого.'):
      h('div',{class:'print-method-tally'},
        dtf?h('span',{class:'print-method-badge'},'ДТФ · '+dtf):null,
        screens?h('span',{class:'print-method-badge print-method-badge--screen'},'Шелкография · '+screens):null),
    !shown.length?null:h('p',{class:'muted small-t'},'Технология и эффекты настраиваются отдельно у каждого принта.'),
    conflict?h('div',{class:'application-warning',role:'status'},h('strong',{},foilRuleProblem(conflict)?'Проверьте нанесение фольги':'Проверьте краски'),h('span',{},conflict),
      !foilRuleProblem(conflict)&&availableInks().length?h('button',{type:'button',class:'small',onclick:repairApplicationColors},'Выбрать совместимую краску'):null):null,
    visibleScreen()&&!screenAvailable()?h('div',{class:'warn small-t'},'Шелкография сейчас недоступна для выбранного изделия или ткани.'):null,
    h('button',{type:'button',class:'application-edit-button',onclick:()=>goToPrint()},shown.length?'Настроить принты →':'Перейти к дизайну →'));
  return block;
}
const effectDisclosure=new Map<string,boolean>();
type ScopedDraft={colors?:string[];editingKey?:string;legacyEditingId?:string};
const scopedDrafts=new Map<string,ScopedDraft>();
const screenPaletteCache=new Map<string,ScreenLayerPalette>();
const screenSourcePalettes=new Map<string,ScreenLayerPalette>();
const paletteFailures=new Set<string>();
let paletteRequest:{key:string;controller:AbortController}|undefined;
let paletteTimer=0,highlightTimer=0;
let highlightOwner:HTMLElement|undefined,highlightKind:'scope'|'price'|undefined;
let highlightQuote:PriceResponse|null=null,highlightQuoteKey='';
function quoteHighlightKey(){return JSON.stringify([activeLineId(),product?.id,product?.version,currentMargin(),state]);}
function layerEditorKey(layer:Layer){return activeLineId()+':'+state.layers.indexOf(layer)+':'+layer.id;}
function paletteKey(layer:Layer){
  const app=screenApplication(layer);
  const {application:_,...art}=layer;
  // Effects do not change the analysed source. All geometry, source text/file,
  // fabric, pinned card, viewing size and clipping parameters do.
  return JSON.stringify([layerEditorKey(layer),product?.id,product?.version,state.size,state.optionId,state.color,currentMargin(),screenConfig?.maxForms??6,app?.technology,art]);
}
function paletteSourceKey(layer:Layer){
  return JSON.stringify([layerEditorKey(layer),product?.id,product?.version,state.optionId,state.color,screenApplication(layer)?.technology,
    layer.type,layer.file,layer.text,layer.color,layer.fontFamily,layer.typography,layer.srcWidthPx,layer.srcHeightPx]);
}
function cacheScreenPalette(palette:ScreenLayerPalette){
  const layer=state.layers[palette.layerIndex];
  if(!layer||layer.id!==palette.layerId||!layer.visible||!screenApplication(layer))return;
  const key=paletteKey(layer);
  if(screenPaletteCache.size>=128&&!screenPaletteCache.has(key))screenPaletteCache.delete(screenPaletteCache.keys().next().value!);
  screenPaletteCache.set(key,palette);paletteFailures.delete(key);
  const sourceKey=paletteSourceKey(layer);
  if(screenSourcePalettes.size>=128&&!screenSourcePalettes.has(sourceKey))screenSourcePalettes.delete(screenSourcePalettes.keys().next().value!);
  screenSourcePalettes.set(sourceKey,palette);
}
function paletteFor(layer:Layer){return screenPaletteCache.get(paletteKey(layer));}
function currentScreenPalettes():ScreenLayerPalette[]{
  if(!product)return [];
  return state.layers.flatMap(layer=>{
    const p=layer.visible&&screenApplication(layer)?paletteFor(layer)??screenSourcePalettes.get(paletteSourceKey(layer)):undefined;
    return p?[p]:[];
  });
}
function clearScreenColorHighlight(owner?:HTMLElement){
  if(owner&&highlightOwner!==owner)return;
  window.clearTimeout(highlightTimer);highlightTimer=0;highlightOwner=undefined;highlightKind=undefined;
  editor?.setScreenColorHighlights([]);preview?.setScreenColorHighlights([]);
}
function showScreenColorHighlights(targets:readonly ScreenHighlightTarget[],kind:'scope'|'price',owner?:HTMLElement){
  if(!targets.length||owner&&!owner.isConnected)return;
  window.clearTimeout(highlightTimer);highlightTimer=0;highlightOwner=owner;highlightKind=kind;
  editor.setScreenColorHighlights(targets);preview.setScreenColorHighlights(targets);
  // Clicking a source swatch after re-rendering leaves a brief visual hint;
  // actual pointer/focus preview remains until leaving that particular row.
  if(!owner)highlightTimer=window.setTimeout(clearScreenColorHighlight,2000);
}
function highlightScreenColor(layer:Layer,color:string,owner?:HTMLElement){
  const palette=paletteFor(layer),index=state.layers.indexOf(layer);
  if(!palette||editor.selectedId!==layer.id||index<0||!layer.visible){clearScreenColorHighlight(owner);return;}
  showScreenColorHighlights([{layerId:layer.id,layerIndex:index,color,inks:screenInkColors(palette.analysis)}],'scope',owner);
}
function priceGroupInkDetails(group:ScreenGroupPlan,response:PriceResponse){
  const currentQuote=highlightQuote===response&&highlightQuoteKey===quoteHighlightKey();
  const line=activeLineId(),productId=product?.id,version=product?.version;
  return screenInkDetails(group,ink=>{
    // Only make rows focusable when the quoted ink can be safely traced to the
    // currently visible layout. A technical underbase has no source region.
    if(!currentQuote||!screenGroupHighlightTargets(group,ink,state,response).length)return undefined;
    return {enter:row=>{
      // A detached price row or a response from another order line must never
      // tint the newly selected print. Do not fetch a palette on pointer move.
      if(!row.isConnected||priceResp!==response||highlightQuote!==response||highlightQuoteKey!==quoteHighlightKey()||activeLineId()!==line||product?.id!==productId||product?.version!==version||busy||interacting)return;
      const targets=screenGroupHighlightTargets(group,ink,state,response);
      if(targets.length)showScreenColorHighlights(targets,'price',row);
    },leave:row=>clearScreenColorHighlight(row)};
  });
}
function effectDraft(layer:Layer):ScopedDraft{
  const key=layerEditorKey(layer),existing=scopedDrafts.get(key);
  if(existing)return existing;
  if(scopedDrafts.size>=128)scopedDrafts.clear();
  const draft:ScopedDraft={};scopedDrafts.set(key,draft);return draft;
}
function cancelPaletteRequest(){
  clearTimeout(paletteTimer);paletteTimer=0;
  paletteRequest?.controller.abort();paletteRequest=undefined;
}
/** Only the selected, visible screen print may request a missing palette.
 * Never repeat a failed lookup automatically; a fresh quote or Retry clears it.
 * Do not launch an analysis on pointer movement. */
function ensureScreenPalette(layer:Layer,retry=false){
  if(!product||!layer.visible||!screenApplication(layer)||interacting||!screenConfig)return;
  const key=paletteKey(layer);
  if(retry)paletteFailures.delete(key);
  if(paletteFor(layer)||paletteFailures.has(key)||paletteRequest?.key===key)return;
  cancelPaletteRequest();
  paletteTimer=window.setTimeout(async()=>{
    paletteTimer=0;
    if(!product||interacting||editor.selectedId!==layer.id||!state.layers.includes(layer)||key!==paletteKey(layer)||paletteFor(layer))return;
    const controller=new AbortController();paletteRequest={key,controller};
    try{
      const response=await api<{palette:ScreenLayerPalette|null}>('/api/screen-printing/palette',{method:'POST',signal:controller.signal,
        json:{...body(),targetLayerId:layer.id,productVersion:product.version,...(projectId?{projectId}:{}),...(multi?.id?{orderDraftId:multi.id,orderLineId:multi.activeId}:{})}});
      if(controller.signal.aborted||!state.layers.includes(layer)||key!==paletteKey(layer))return;
      if(response.palette)cacheScreenPalette(response.palette);
      else paletteFailures.add(key);
    }catch{if(!controller.signal.aborted)paletteFailures.add(key);}
    finally{
      if(paletteRequest?.controller===controller)paletteRequest=undefined;
      if(!controller.signal.aborted&&state.layers.includes(layer)&&key===paletteKey(layer)){
        updatePreviewEffects();refreshSelectedEffects();
      }
    }
  },retry?0:450);
}
function acceptScreenPalettes(response:PriceResponse|null){
  highlightQuote=response;highlightQuoteKey=response?quoteHighlightKey():'';
  // Call only at an accepted quote boundary, never after editing a layer with
  // an old quote still in memory. Do not retain a palette from another line.
  for(const palette of response?.screenPalettes??[])cacheScreenPalette(palette);
  updatePreviewEffects();refreshSelectedEffects();
}
function effectPreviewSwatch(effect:ScreenPublicEffect){
  const visual=effect.visual;
  if(!visual)return null;
  const style=visual.color&&!['glow','reflective','fluorescent'].includes(visual.kind)?{backgroundColor:visual.color}:undefined;
  return h('span',{class:'application-effect-swatch','data-effect-kind':visual.kind,style,'aria-hidden':'true'});
}
/** Resolve the target against live state, not the snapshot held by a replaced
 * control. A fast click from a detached panel must never modify another item. */
function liveEffectApplication(layer:Layer,line:string){
  return activeLineId()===line&&state.layers.includes(layer)&&!busy&&!interacting?screenApplication(layer):undefined;
}
function refreshSelectedEffects(){
  const layer=state.layers.find(l=>l.id===editor?.selectedId);
  const old=document.querySelector<HTMLElement>('[data-print-effects]');
  if(!layer||!old||old.dataset.printEffects!==layer.id)return;
  const app=screenApplication(layer);if(!app)return;
  const focused=(document.activeElement as HTMLElement)?.dataset?.scopedControl;
  if(highlightOwner&&old.contains(highlightOwner))clearScreenColorHighlight(highlightOwner);
  const next=screenScopedEffectsBlock(layer,app);
  old.replaceWith(next);
  if(focused)Array.from(next.querySelectorAll<HTMLElement>('[data-scoped-control]')).find(el=>el.dataset.scopedControl===focused)?.focus({preventScroll:true});
}
function screenColorChip(hex:string,name?:string){
  return h('span',{class:'screen-region-chip'},h('i',{style:{backgroundColor:/^#[0-9a-f]{6}$/i.test(hex)?hex:'transparent'},'aria-hidden':'true'}),name??hex.toUpperCase());
}
function screenScopedEffectsBlock(layer:Layer,screen:Extract<ResolvedPrintApplication,{technique:'screen'}>){
  const line=activeLineId(),key=layerEditorKey(layer),draft=effectDraft(layer),palette=paletteFor(layer),inks=screenInkColors(palette?.analysis);
  const catalog=screenConfig?.effects??[],chosen=screen.colorEffects??[],legacy=screen.effects;
  const selectedIds=[...legacy,...chosen.map(a=>a.effectId)];
  const groups=screenEffectDisplayGroups(catalog,selectedIds);
  const redraw=()=>refreshSelectedEffects();
  const open=effectDisclosure.get(key)??!!selectedIds.length;
  const edited=chosen.find(a=>scopedAssignmentKey(a)===draft.editingKey);
  const editedLegacy=legacy.find(id=>id===draft.legacyEditingId);
  // Undo, a server response, or removal can invalidate the editing target.
  // The chosen area is still only a UI filter, never a new saved assignment.
  if(draft.editingKey&&!edited)delete draft.editingKey;
  if(draft.legacyEditingId&&!editedLegacy)delete draft.legacyEditingId;
  const editingId=edited?.effectId??editedLegacy;
  const editing=editingId!==undefined;
  const otherPrintFoils=layer.visible?state.layers.flatMap(l=>{
    if(l===layer||!l.visible)return [];
    const app=screenApplication(l);
    return [...(app?.effects??[]),...(app?.colorEffects??[]).map(a=>a.effectId)].filter(id=>isFoilEffect(id,catalog));
  }):[];
  const otherFoils=[...otherPrintFoils,...selectedIds.filter(id=>isFoilEffect(id,catalog))];
  const details=h('details',{class:'application-effects screen-scoped-effects','data-print-effects':layer.id,open,
    ontoggle:()=>{if(!details.isConnected)return;if(effectDisclosure.size>=128)effectDisclosure.clear();effectDisclosure.set(key,details.open);if(details.open)ensureScreenPalette(layer);else clearScreenColorHighlight();}},
    h('summary',{},h('span',{},'Спецэффекты'),h('span',{class:'effect-count'},selectedIds.length?String(selectedIds.length):'＋')),
    h('p',{class:'muted small-t'},'Выберите область, затем нажмите на спецэффект. Он применится сразу; повторное нажатие снимет его с выбранной области.'));
  const commit=(effects:string[],colorEffects:ScreenColorEffect[],nextDraft:ScopedDraft={colors:draft.colors},allowReduction=false,afterConfirmedConversion=false)=>{
    const prior=liveEffectApplication(layer,line);
    if((!details.isConnected&&!afterConfirmedConversion)||!prior)return false;
    const change=new Map<number,PrintApplication>([[state.layers.indexOf(layer),{technique:'screen',technology:prior.technology,effects,colorEffects}]]);
    const conflict=proposeApplications(change);
    if(conflict&&!allowReduction){toast(conflict,true);return false;}
    // sync() replaces the whole properties panel. Preserve focus and the
    // chosen area without persisting transient editor selection in the design.
    const focused=(document.activeElement as HTMLElement)?.dataset?.scopedControl;
    effectDisclosure.set(key,true);clearScreenColorHighlight();scopedDrafts.set(key,nextDraft);
    if(!applyPrintChanges(change,allowReduction))return false;
    if(focused)Array.from(document.querySelectorAll<HTMLElement>('[data-print-effects] [data-scoped-control]')).find(el=>el.dataset.scopedControl===focused)?.focus({preventScroll:true});
    return true;
  };
  function updateAssignment(choice:ScreenColorEffect,editingKey?:string,legacyId?:string,keepEditing=false){
    const prior=liveEffectApplication(layer,line);if(!prior||!details.isConnected)return false;
    const livePalette=paletteFor(layer);
    if(choice.colors!==undefined&&!livePalette){toast('Дождитесь анализа выбранных цветов.',true);return false;}
    const actual=appendScopedEffect(screenConfig?.effects??[],prior.technology,prior.effects,prior.colorEffects??[],choice,editingKey,legacyId,livePalette?screenInkColors(livePalette.analysis):undefined);
    if(!actual.ok){toast(actual.reason,true);return false;}
    const result=actual.colorEffects.find(a=>a.effectId===choice.effectId&&a.mode===choice.mode);
    const nextDraft:ScopedDraft={colors:keepEditing?result?.colors:choice.colors,...(keepEditing&&result?{editingKey:scopedAssignmentKey(result)}:{})};
    if(legacyId){
      const conflict=proposeApplications(new Map([[state.layers.indexOf(layer),{technique:'screen',technology:prior.technology,effects:actual.effects,colorEffects:actual.colorEffects}]]));
      if(conflict){toast(conflict,true);return false;}
      const before=JSON.stringify(prior);
      if(!confirm('Заменить прежнее нанесение новым цветовым спецэффектом? Число форм и стоимость будут рассчитаны заново.'))return false;
      // A pending quote can replace the panel during confirmation; require the
      // same live print and unchanged application, not the old DOM node.
      const latest=liveEffectApplication(layer,line);
      if(!latest||JSON.stringify(latest)!==before){toast('Назначение изменилось. Повторите выбор спецэффекта.',true);return false;}
      return commit(actual.effects,actual.colorEffects,nextDraft,false,true);
    }
    return commit(actual.effects,actual.colorEffects,nextDraft);
  }
  function setScope(colors:string[]|undefined){
    if(!details.isConnected||!liveEffectApplication(layer,line))return false;
    if(editing){
      if(colors!==undefined&&!colors.length){toast('Оставьте хотя бы один цвет или снимите эффект.',true);return false;}
      const effect=catalog.find(e=>e.id===editingId);
      const mode=edited?.mode??(effect?screenEffectModes(effect)[0]:undefined);
      if(!mode||!editingId)return false;
      return updateAssignment({effectId:editingId,mode,...(colors!==undefined?{colors}:{})},draft.editingKey,draft.legacyEditingId,true);
    }
    draft.colors=colors;clearScreenColorHighlight();redraw();return true;
  }
  const scope=h('div',{class:'screen-effect-scope'},h('div',{class:'screen-scope-heading'},h('b',{},editing?'Область · '+(catalog.find(e=>e.id===editingId)?.label??editingId):'Область нанесения'),
    editing?h('button',{type:'button',class:'small','data-scoped-control':'done',onclick:()=>{delete draft.editingKey;delete draft.legacyEditingId;redraw();}},'Готово'):null),
    editing?h('span',{class:'muted small-t'},editedLegacy?'Выберите новую область; прежний расчёт заменится после подтверждения.':'Изменения выбранной области применяются сразу.'):null,
    h('button',{type:'button',class:'screen-region-all','aria-pressed':String(draft.colors===undefined),'data-scoped-control':'scope:all',onclick:()=>setScope(undefined)},'Весь принт',h('span',{class:'muted small-t'},'Все видимые цвета')),
    h('span',{class:'muted small-t'},'Или выберите один или несколько исходных цветов. Наведение показывает область на лекале и в 3D.'));
  if(inks.length){
    const resolvedDraft=draft.colors!==undefined?resolveScreenColorTargets({effectId:'preview',mode:'modify',colors:draft.colors},inks):undefined;
    const picked=resolvedDraft?.colors??[];
    scope.append(h('div',{class:'screen-region-grid','aria-label':'Цветовые области принта',role:'group'},
      ...inks.map(ink=>{
        const active=draft.colors!==undefined&&picked.includes(ink.sourceHex);
        const card=h('button',{type:'button',class:'screen-region-card','data-scoped-control':'color:'+ink.sourceHex,'data-screen-source-color':ink.sourceHex,
          'aria-pressed':String(active),'aria-label':(ink.name||ink.sourceHex)+' · '+ink.sourceHex+' · '+fmt(ink.coverage)+'% площади',
          title:ink.sourceHex.toUpperCase()+' → '+ink.hex.toUpperCase()+' · Площадь: '+fmt(ink.coverage)+'%'+(ink.matchPercent!=null?' · Совпадение: '+fmt(ink.matchPercent)+'%':''),
          onpointerenter:(event:Event)=>highlightScreenColor(layer,ink.sourceHex,event.currentTarget as HTMLElement),onpointerleave:(event:Event)=>clearScreenColorHighlight(event.currentTarget as HTMLElement),onfocus:(event:Event)=>highlightScreenColor(layer,ink.sourceHex,event.currentTarget as HTMLElement),onblur:(event:Event)=>clearScreenColorHighlight(event.currentTarget as HTMLElement),
          onclick:()=>{
            if(!details.isConnected||!liveEffectApplication(layer,line))return;
            const next=new Set(picked);
            // An unselected draft deliberately does not inherit "all" here.
            if(next.has(ink.sourceHex))next.delete(ink.sourceHex);else next.add(ink.sourceHex);
            if(setScope([...next]))highlightScreenColor(layer,ink.sourceHex);
          }},
          h('span',{class:'screen-region-samples'},h('i',{style:{backgroundColor:ink.sourceHex},title:'Исходный оттенок'}),h('i',{style:{backgroundColor:ink.hex},title:'Подобранная краска'})),
          h('strong',{},ink.name||ink.sourceHex.toUpperCase()),h('span',{class:'screen-region-hex muted small-t'},ink.sourceHex.toUpperCase()),h('span',{class:'muted small-t'},fmt(ink.coverage)+'% площади'));
        return card;
      })));
    if(resolvedDraft?.missing.length)scope.append(h('p',{class:'warn small-t'},'Некоторые ранее выбранные цвета не обнаружены. Выберите область заново.'));
    scope.append(h('p',{class:'muted small-t'},palette?.analysis.status==='manual'?'Цвета предварительные; пригодность расчёта проверяется по каждой форме. Выбираются только видимые цвета, включая белый цвет рисунка.':'Исходный цвет и подобранный образец. Техническая подложка отдельно не выбирается.'));
  }else if(palette||paletteFailures.has(paletteKey(layer))){
    scope.append(h('p',{class:'muted small-t'},palette?'Цветовые области не определены. Можно применить эффект ко всему принту.':'Не удалось получить цветовые области. Можно применить эффект ко всему принту.'));
    if(!palette)scope.append(h('button',{type:'button',class:'small',onclick:()=>{ensureScreenPalette(layer,true);redraw();}},'Повторить анализ'));
  }else scope.append(h('p',{class:'muted small-t',role:'status'},layer.visible?'Определяем цветовые области…':'Покажите принт для анализа отдельных цветов.'));
  details.append(scope);
  const cards=h('div',{class:'screen-scoped-catalog',role:'group','aria-label':'Спецэффекты для выбранной области'});
  const liveScope=()=>draft.colors!==undefined?(palette?resolveScreenColorTargets({effectId:'preview',mode:'modify',colors:draft.colors},inks):undefined):undefined;
  function effectButton(e:ScreenPublicEffect,label=e.label){
    const modes=screenEffectModes(e),scope=liveScope();
    const selected=draft.colors===undefined?undefined:scope?.colors;
    const scopeReady=draft.colors===undefined||!!scope?.colors.length&&!scope.missing.length;
    const legacySelected=legacy.includes(e.id);
    const pressed=legacySelected?(draft.colors===undefined?'true':'mixed'):scopeReady?scopedEffectSelection(chosen,e.id,selected,inks):'false';
    const isRemoval=pressed==='true';
    const foilConflict=isFoilEffect(e.id,catalog)?foilColorConflict([...otherFoils,e.id],catalog):undefined;
    const choice:ScreenColorEffect={effectId:e.id,mode:modes[0],...(selected!==undefined?{colors:selected}:{})};
    const proposal=scopeReady&&modes.length&&!legacySelected?toggleScopedEffect(catalog,screen.technology,legacy,chosen,choice,palette?inks:undefined):undefined;
    const reason=!scopeReady?'Выберите хотя бы один цвет или весь принт.':isRemoval?undefined:foilConflict??(!e.enabled||e.technologies&&!e.technologies.includes(screen.technology)||!modes.length?'Недоступно для выбранной краски':undefined)??(proposal&&!proposal.ok?proposal.reason:undefined);
    return h('button',{type:'button',class:'screen-scoped-effect-option'+(label.length>10?' screen-effect-option-wide':''),'data-scoped-control':'effect:'+e.id,'data-effect-variant':e.id,
      'aria-pressed':pressed,disabled:!!reason,title:reason??(pressed==='true'?'Снять с выбранной области':legacySelected?'Изменить область прежнего эффекта':e.description??'Применить к выбранной области'),onclick:()=>{
        const prior=liveEffectApplication(layer,line);if(!prior||!details.isConnected)return;
        const p=paletteFor(layer),liveInks=p?screenInkColors(p.analysis):undefined;
        if(draft.colors!==undefined&&!liveInks)return;
        if(prior.effects.includes(e.id)){
          if(draft.colors===undefined){commit(prior.effects.filter(id=>id!==e.id),prior.colorEffects??[],{colors:draft.colors},true);return;}
          // Converting an existing whole-print legacy effect is a distinct
          // physical recipe and must never be silently inferred from a click.
          updateAssignment(choice,undefined,e.id);return;
        }
        const actual=toggleScopedEffect(screenConfig?.effects??[],prior.technology,prior.effects,prior.colorEffects??[],choice,liveInks);
        if(!actual.ok){toast(actual.reason,true);return;}
        commit(actual.effects,actual.colorEffects,{colors:draft.colors},actual.removing);
      }},h('span',{class:'screen-effect-option-check','aria-hidden':'true'},pressed==='true'?'✓':pressed==='mixed'?'−':''),effectPreviewSwatch(e),h('span',{class:'screen-effect-option-label'},label));
  }
  for(const group of groups){
    if(group.kind==='single')cards.append(effectButton(group.effect));
    else cards.append(h('div',{class:'screen-scoped-family','data-effect-family':group.id},h('b',{},group.name),
      h('div',{class:'screen-scoped-variants'},...group.variants.map(e=>effectButton(e,e.variantName??e.label))),
      group.variants.some(e=>isFoilEffect(e.id,catalog))?h('p',{class:'muted small-t'},otherFoils.length?'Один цвет фольги на изделие. Чтобы сменить цвет, снимите остальные назначения фольги.':'На одном изделии доступен только один цвет фольги.'):null));
  }
  details.append(cards);
  if(draft.colors!==undefined&&!draft.colors.length)details.append(h('p',{class:'muted small-t'},'Выберите хотя бы один цвет или весь принт.'));
  if(selectedIds.length){
    const assigned=h('div',{class:'screen-assigned-effects'},h('b',{},'Назначенные эффекты'));
    function beginEdit(next:ScopedDraft){
      if(!liveEffectApplication(layer,line))return;
      scopedDrafts.set(key,next);redraw();
      document.querySelector<HTMLElement>('[data-print-effects] .screen-effect-scope')?.scrollIntoView({block:'nearest'});
    }
    for(const old of legacy){
      const e=catalog.find(e=>e.id===old);
      assigned.append(h('article',{class:'screen-assignment screen-assignment--legacy'},
        h('div',{class:'screen-assignment-name'},e?effectPreviewSwatch(e):null,h('strong',{},e?.label??old)),
        h('span',{class:'muted small-t'},'Весь принт · прежний способ расчёта'),
        h('div',{class:'screen-assignment-buttons'},
          h('button',{type:'button',class:'small',disabled:!e?.enabled,'data-scoped-control':'legacy-edit:'+old,onclick:()=>beginEdit({legacyEditingId:old})},'Изменить область'),
          h('button',{type:'button',class:'small','aria-label':'Удалить '+(e?.label??old),onclick:()=>{
            const prior=liveEffectApplication(layer,line);if(prior)commit(prior.effects.filter(id=>id!==old),prior.colorEffects??[],{colors:draft.colors},true);
          }},'Снять'))));
    }
    for(const a of chosen){
      const e=catalog.find(e=>e.id===a.effectId),aKey=scopedAssignmentKey(a),modes=e?screenEffectModes(e):[];
      const resolved=palette?resolveScreenColorTargets(a,inks):undefined;
      const colors=a.colors===undefined?undefined:resolved?.colors??a.colors;
      // A color subset selected in the scope picker can have a different mode
      // without changing the others in the merged assignment. Editing the
      // assignment itself remains an explicit operation on its entire area.
      const selectedScope=liveScope();
      const modeColors=!editing&&selectedScope&&!selectedScope.missing.length?selectedScope.colors.filter(c=>resolved?.colors.includes(c)):undefined;
      const subset=modeColors?.length&&(modeColors.length!==(resolved?.colors.length??0)||a.colors===undefined||!!resolved?.missing.length)?modeColors:undefined;
      const captions:Record<ScreenEffectMode,string>={modify:'Сохраняет цвет, меняет свойства краски.',replace:'Этот цвет заменяется эффектом.',overlay:'Сохраняет цвет и добавляет отдельное нанесение поверх.'};
      assigned.append(h('article',{class:'screen-assignment','data-scoped-assignment':a.effectId,'data-scoped-editing':String(aKey===draft.editingKey)},
        h('div',{class:'screen-assignment-name'},e?effectPreviewSwatch(e):null,h('strong',{},e?.label??a.effectId)),
        modes.length>1&&modes.includes(a.mode)?h('label',{class:'f'},h('span',{},subset?'Способ для выбранных цветов':'Способ нанесения'),h('select',{'aria-label':'Режим спецэффекта '+(e?.label??a.effectId),'data-scoped-control':'mode:'+aKey,disabled:!e?.enabled,onchange:(ev:Event)=>{
          const select=ev.target as HTMLSelectElement,mode=select.value as ScreenEffectMode;
          if(!modes.includes(mode)){select.value=a.mode;return;}
          if(subset){
            const prior=liveEffectApplication(layer,line),p=paletteFor(layer);
            if(!prior||!p||!details.isConnected){select.value=a.mode;return;}
            const actual=changeScopedEffectMode(screenConfig?.effects??[],prior.technology,prior.effects,prior.colorEffects??[],aKey,mode,subset,screenInkColors(p.analysis));
            if(!actual.ok){toast(actual.reason,true);select.value=a.mode;return;}
            if(!commit(actual.effects,actual.colorEffects,{colors:draft.colors}))select.value=a.mode;
          }else if(!updateAssignment({...a,mode},aKey,undefined,aKey===draft.editingKey))select.value=a.mode;
        }},...modes.map(mode=>h('option',{value:mode,selected:a.mode===mode},SCREEN_EFFECT_MODE_LABELS[mode])))):
          h('span',{class:'muted small-t'},SCREEN_EFFECT_MODE_LABELS[a.mode]),
        h('span',{class:'muted small-t'},captions[a.mode]),
        colors===undefined?h('span',{class:'screen-region-whole'},'Весь принт'):h('div',{class:'screen-region-chips'},...colors.map(c=>screenColorChip(c,inks.find(i=>i.sourceHex===c)?.name||c.toUpperCase()))),
        resolved?.missing.length?h('div',{class:'warn small-t'},'Цвета больше не обнаружены: '+resolved.missing.join(', ')+'. Выберите область заново.'):null,
        !e?.enabled?h('div',{class:'warn small-t'},'Эффект недоступен.'):null,
        e?.visual?.kind==='glow'?h('p',{class:'muted small-t'},'Светлые участки светятся ярче; в 3D выберите «Темнота».'):
        e?.visual?.kind==='reflective'?h('p',{class:'muted small-t'},'В 3D включите «Фонарик» и наведите свет на принт.'):e?.visual?.kind==='fluorescent'?h('p',{class:'muted small-t'},'Неоновая краска подбирается по исходному цветовому тону; белый, серый и чёрный сохраняются.'):null,
        h('div',{class:'screen-assignment-buttons'},
          h('button',{type:'button',class:'small',disabled:!e?.enabled,'data-scoped-control':'edit:'+aKey,onclick:()=>beginEdit({colors:a.colors&&[...a.colors],editingKey:aKey})},'Изменить область'),
          h('button',{type:'button',class:'small','aria-label':'Удалить '+(e?.label??a.effectId)+' '+(a.colors?.join(', ')??'весь принт'),onclick:()=>{
            const prior=liveEffectApplication(layer,line);if(prior)commit(prior.effects,(prior.colorEffects??[]).filter(a=>scopedAssignmentKey(a)!==aKey),{colors:draft.colors},true);
          }},'Снять'))));
    }
    details.append(assigned);
  }
  if(open&&!palette)queueMicrotask(()=>{if(details.isConnected)ensureScreenPalette(layer);});
  return details;
}
function printApplicationPanel(layer:Layer):HTMLElement|false{
  if(!modernApplicationProduct(product))return false;
  const current=layerApplication(state,layer);
  const screen=current.technique==='screen'?current:undefined;
  const inks=availableInks(),registered=screenConfig?.technologies.filter(t=>t.enabled)??[];
  const panel=h('div',{class:'print-application-panel','data-print-application':layer.id},
    h('div',{class:'print-application-heading'},h('b',{},'Способ нанесения'),h('span',{class:'muted small-t'},'Только для этого принта')),
    h('div',{class:'print-method-switch',role:'group','aria-label':'Способ нанесения для принта'},
      h('button',{type:'button','data-application-method':'dtf','aria-pressed':String(!screen),onclick:()=>choosePrintTechnique(layer,'dtf')},h('strong',{},'ДТФ'),h('span',{},'Любые цвета и тираж')),
      h('button',{type:'button','data-application-method':'screen','aria-pressed':String(!!screen),disabled:!screenAvailable()&&!screen,onclick:()=>choosePrintTechnique(layer,'screen')},h('strong',{},'Шелкография'),h('span',{},'Смесевые краски и эффекты'))));
  if(!screen){
    if(screenAvailable()&&!screenFits(layer,equipment()))panel.append(h('div',{class:'muted small-t'},'Для шелкографии уменьшите этот принт. '+screenLimitText(equipment())));
    return panel;
  }
  panel.append(h('div',{class:'muted small-t'},screenLimitText(equipment())));
  if(!screenAvailable())panel.append(h('div',{class:'application-warning'},'Шелкография сейчас недоступна. Можно оставить макет или выбрать ДТФ.'));
  const technology=h('select',{'aria-label':'Краска для выбранного принта','data-print-ink':layer.id,onchange:()=>{
    if(!technology.isConnected)return;
    changePrintInk(layer,technology.value as ScreenTechnologyId);
    if(technology.isConnected)technology.value=screenApplication(layer)?.technology??screen.technology;
  }},...registered.map(t=>h('option',{value:t.id,selected:screen.technology===t.id,disabled:!screenTechnologyAllowed(t.id,state.color)},t.label??SCREEN_TECHNOLOGY_LABELS[t.id])));
  if(!registered.some(t=>t.id===screen.technology))technology.prepend(h('option',{value:screen.technology,selected:true,disabled:true},SCREEN_TECHNOLOGY_LABELS[screen.technology]+' (недоступно)'));
  const fabricTone=screenFabricTone(state.color);
  panel.append(h('label',{class:'f'},h('span',{},'Тип краски'),technology),
    h('p',{class:'muted small-t'},fabricTone==='light'?'На светлой ткани доступны водные краски и пластизоль.':fabricTone==='dark'?'На тёмной ткани доступны вытравка и пластизоль.':'Для ткани среднего тона доступна пластизоль.'),
    h('p',{class:'muted small-t'},'Все принты шелкографии одного изделия должны использовать совместимый тип краски.'));
  const conflict=activeApplicationProblem();
  if(conflict)panel.append(h('div',{class:'application-warning',role:'status'},conflict));
  if((screenConfig?.effects?.length??0)||screen.effects.length||screen.colorEffects?.length)panel.append(screenScopedEffectsBlock(layer,screen));
  return panel;
}
function renderTechnique(){
  const old=document.getElementById('screen-technique');if(!old||!product)return;
  old.replaceWith(techniqueBlock());
}
function clearRecommendation(){
  if(!recommendationKey&&!recommendationAbort&&!recommendationTimer&&!recommendationResult)return;
  recommendationSeq++;clearTimeout(recommendationTimer);recommendationTimer=0;recommendationAbort?.abort();recommendationAbort=null;
  recommendationKey='';recommendationResult=null;document.getElementById('screen-recommendation')?.remove();
}
function smallRunMinimum(){return screenConfig?.minQty??50;}
function requiredDtfRecommendation(){
  if(!product||!screenConfig||!modernApplicationProduct(product)||printTechniqueName(product)!==DTF_NAME||
    (multi&&(multi.dirty||multi.saving))||state.quantity<=0||!priceResp||highlightQuote!==priceResp||highlightQuoteKey!==quoteHighlightKey())return undefined;
  return screenDtfReviewGroup(priceResp?.screenGroups,state,screenConfig.maxForms,editor?.selectedId??undefined);
}
function recommendationTarget(){
  const review=requiredDtfRecommendation();
  if(review)return state.layers[review.group.layerIndices[0]];
  if(!product||!screenAvailable()||activeApplicationProblem())return undefined;
  const visible=state.layers.filter(l=>l.visible);
  const selected=visible.find(l=>l.id===editor?.selectedId);
  // Do not change another layer because the customer selected the current one.
  return selected??(visible.length===1?visible[0]:undefined);
}
function needsSmallRunRecommendation(target=recommendationTarget()){
  if(!target||!printUsesScreen(target)||!screenAvailable()||!product||printTechniqueName(product)!==DTF_NAME)return false;
  const groups=priceResp?.screenGroups?.filter(g=>g.layerIds.includes(target.id));
  return screenSmallRunWarning(state.quantity,smallRunMinimum(),groups);
}
function recommendationScope(target:Layer){
  return activeLineId()+':'+target.id+':'+(printUsesScreen(target)?'dtf':'screen');
}
function currentRecommendationKey(){
  const target=recommendationTarget();
  if(!target||!product||(multi&&(multi.dirty||multi.saving)))return '';
  const review=requiredDtfRecommendation();
  if(review)
    return JSON.stringify([review.reason,activeLineId(),product.id,product.version,review.group.layerIndices,review.group.size,review.group.formLimit,currentMargin(),state]);
  if(needsSmallRunRecommendation(target))
    return JSON.stringify(['small-run',activeLineId(),product.id,product.version,target.id,smallRunMinimum(),state.quantity]);
  if(printUsesScreen(target)||state.quantity<=(screenConfig?.recommendAboveQty??50)||
    !priceResp?.price||!screenFits(target,equipment())||defaultInk(target)!=='plastisol')return '';
  return JSON.stringify([activeLineId(),product.id,product.version,target.id,currentMargin(),state]);
}
function paintRecommendation(){
  const existing=document.getElementById('screen-recommendation');
  if(existing)existing.remove();
  const r=recommendationResult, key=currentRecommendationKey(), target=recommendationTarget();
  if(!target||!key||key!==recommendationKey)return;
  const scope=recommendationScope(target);
  if(declinedRecommendations.get(scope)===key)return;
  const decline=()=>{
    if(currentRecommendationKey()!==key)return;
    if(declinedRecommendations.size>=32)declinedRecommendations.clear();
    declinedRecommendations.set(scope,key);document.getElementById('screen-recommendation')?.remove();
  };
  const review=requiredDtfRecommendation();
  if(review){
    const over=review.group,photo=review.reason==='photo',complex=review.reason==='complex-references',limit=review.reason==='form-limit'?over.formLimit:undefined,indices=over.layerIndices,group=indices.length>1;
    const names=indices.map(i=>layerTitle(state.layers[i])).join(', ');
    const effects=indices.some(i=>{const app=screenApplication(state.layers[i]);return !!(app?.effects.length||app?.colorEffects?.length);});
    const offer=h('div',{id:'screen-recommendation',class:'screen-recommendation screen-recommendation--small-run ym-hide-content',role:'region','aria-label':photo?'Рекомендация ДТФ: сложное полноцветное изображение':complex?'Рекомендация ДТФ: сложное цветоделение':'Рекомендация ДТФ: превышен лимит форм'},
      h('div',{class:'screen-recommend-heading'},
        h('strong',{},photo?'Для этого изображения лучше ДТФ':complex?'Сложное цветоделение — рекомендуем ДТФ':'Слишком много цветов для шелкографии'),
        h('span',{class:'screen-recommend-target'},names),
        photo?h('span',{class:'muted small-t'},'Сложное полноцветное изображение'):complex?h('span',{class:'muted small-t'},'Число форм требует проверки'):limit?h('span',{class:'screen-small-run-threshold'},(limit.atLeast?'От ':'')+fmt(limit.estimatedForms)+' / '+fmt(limit.maxForms)+' форм'):null),
      h('span',{class:'muted screen-recommend-note'},(photo?'Непрерывные полутона и множество оттенков требуют отдельного цветоделения. Число печатных форм и качество шелкографии подтвердить автоматически нельзя. ДТФ лучше сохранит детали и переходы цвета.':complex?'Предварительный список цветовых позиций больше лимита оборудования, но это не число печатных форм. Количество форм и пригодность шелкографии уточнит технолог. ДТФ передаст принт без ограничения по числу форм.':'По предварительному расчёту требуется больше печатных форм, чем позволяет оборудование. ДТФ передаст многоцветный принт без ограничения по числу форм.')+
        (group?' Рекомендация относится к указанной группе принтов.':'')+(effects?' Спецэффекты шелкографии будут сняты.':'')),
      h('div',{class:'screen-recommend-actions'},h('button',{class:'primary',type:'button','aria-label':'Перейти на ДТФ',onclick:()=>{
        if(currentRecommendationKey()!==key||busy||interacting)return;
        if(group)applyPrintChanges(new Map(indices.map(i=>[i,{technique:'dtf'} as PrintApplication])),true);
        else choosePrintTechnique(target,'dtf');
      }},group?'Перевести '+fmt(indices.length)+' в ДТФ':'Перейти на ДТФ'),h('button',{type:'button',onclick:decline},'Остаться')));
    $('pane2d').append(offer);return;
  }
  if(needsSmallRunRecommendation(target)){
    const offer=h('div',{id:'screen-recommendation',class:'screen-recommendation screen-recommendation--small-run ym-hide-content',role:'region','aria-label':'Рекомендация ДТФ для малого тиража'},
      h('div',{class:'screen-recommend-heading'},
        h('strong',{},'Малый тираж для шелкографии'),
        h('span',{class:'screen-recommend-target'},layerTitle(target)),
        h('span',{class:'screen-small-run-threshold'},'От '+fmt(smallRunMinimum())+' шт.')),
      h('span',{class:'muted screen-recommend-note'},'Подготовка форм увеличивает цену за штуку. Рекомендуем ДТФ для этого принта.'+
        ((screenApplication(target)?.effects.length||screenApplication(target)?.colorEffects?.length)?' Спецэффекты шелкографии будут сняты.':'')),
      h('div',{class:'screen-recommend-actions'},h('button',{class:'primary',type:'button','aria-label':'Перейти на ДТФ',onclick:()=>{
        if(currentRecommendationKey()===key)choosePrintTechnique(target,'dtf');
      }},'Перейти на ДТФ'),h('button',{type:'button',onclick:decline},'Остаться')));
    $('pane2d').append(offer);return;
  }
  if(!r?.eligible||!r.price?.price||r.savingsRub==null||r.savingsRub<=0)return;
  const offer=h('div',{id:'screen-recommendation',class:'screen-recommendation ym-hide-content',role:'region','aria-label':'Предложение шелкографии'},
    h('div',{class:'screen-recommend-heading'},
      h('strong',{},'Шелкография выгоднее'),
      h('span',{class:'screen-recommend-target'},layerTitle(target)),
      h('span',{class:'screen-savings'},'−'+rub(r.savingsRub))),
    h('dl',{class:'screen-recommend-prices'},
      h('dt',{},'Сейчас'),h('dd',{},rub(priceResp!.price!.printTotal??priceResp!.price!.total)),
      h('dt',{},'После замены'),h('dd',{},rub(r.price.price.printTotal??r.price.price.total))),
    h('span',{class:'muted screen-recommend-note'},'Печать за тираж. Меняется только указанный принт. Цена предварительная.'),
    h('div',{class:'screen-recommend-actions'},h('button',{class:'primary',type:'button','aria-label':'Перейти на шелкографию',onclick:()=>{
      if(currentRecommendationKey()!==key)return;
      choosePrintTechnique(target,'screen');
    }},'Перейти'),h('button',{type:'button',onclick:decline},'Оставить ДТФ')));
  $('pane2d').append(offer);
}
function updateRecommendation(){
  const key=currentRecommendationKey(),target=recommendationTarget();
  if(!key||!target||interacting){if(recommendationKey)clearRecommendation();return;}
  if(declinedRecommendations.get(recommendationScope(target))===key){if(recommendationKey!==key)clearRecommendation();return;}
  if(key===recommendationKey)return;
  clearRecommendation();recommendationKey=key;
  if(requiredDtfRecommendation()||needsSmallRunRecommendation(target)){paintRecommendation();return;}
  const seq=recommendationSeq,targetLayerId=target.id;
  // Heavy colour analysis is not on the pointer-move/price request path. Only run
  // after a valid quote settles; never show stale async results for another print.
  recommendationTimer=window.setTimeout(async()=>{
    recommendationTimer=0;
    if(seq!==recommendationSeq||currentRecommendationKey()!==key)return;
    const controller=new AbortController();recommendationAbort=controller;
    try{
      const r=await api<ScreenRecommendation>('/api/screen-printing/recommendation',{method:'POST',signal:controller.signal,
        json:{...body(),targetLayerId,productVersion:product!.version,...(projectId?{projectId}:{}),...(multi?.id?{orderDraftId:multi.id,orderLineId:multi.activeId}:{})}});
      if(seq!==recommendationSeq||currentRecommendationKey()!==key||interacting)return;
      recommendationResult=r;paintRecommendation();
    }catch{/* Recommendation is optional; current price stays intact. */}
    finally{if(recommendationAbort===controller)recommendationAbort=null;}
  },500);
}

// ---------- цена и автосохранение ----------
function body() {
  const layers=state.layers.map(layer=>layer.application?.technique==='screen'?{
    ...layer,application:{...layer.application,colorEffects:layer.application.colorEffects??[]}
  }:layer);
  return { productId: product!.id, ...state,layers, ...(state.colorwayId?{colorwayCustomHex:state.colorwayCustomHex??null}:{}) };
}

function schedulePrice() {
  highlightQuote=null;highlightQuoteKey='';
  if(highlightKind==='price')clearScreenColorHighlight();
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
    renderActions();
  }
  if(activeApplicationProblem()){renderPrice();renderActions();return;}
  priceTimer = window.setTimeout(refreshPrice, 350);
  if(orderPanelExpanded)renderMultiPanel();
}

async function refreshPrice(requireSave = false) {
  if(multi){await refreshMulti(requireSave);return;}
  if (!product) return;
  const conflict=activeApplicationProblem();
  if(conflict){if(requireSave)throw new ApiError(conflict);renderPrice();renderActions();return;}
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
  acceptScreenPalettes(priceResp);
  renderPrice();
  if(product) renderActions();
  if(orderPanelExpanded)renderMultiPanel();
  updateRecommendation();
}

// ---------- действия ----------
// Одна запись на завершённый жест или редактирование поля. Тираж и просмотр вне истории.
type Design = Pick<State,'layers'|'color'|'optionId'|'supplierColor'|'screenPrinting'|'colorwayId'|'colorwayCustomHex'> & Partial<Pick<State,'technique'>>;
const edits: Design[] = [];
let cursor = -1;
let interacting = false;
function rememberDesign() {
  const {layers,color,optionId,colorwayId,colorwayCustomHex,supplierColor,technique,screenPrinting} = state;
  const design = {layers,color,optionId,colorwayId,colorwayCustomHex,supplierColor,technique,screenPrinting};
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
  const previousLayers=state.layers;
  restoreDesignSnapshot(state,next);
  retainScopedClearMarkers(state.layers,[...previousLayers,...edits.flatMap(edit=>edit.layers)],state);
  updateEditorScreenLimit();
  editor.setColor(state.color);
  editor.setLayers(state.layers);
  if (changed?.visible) {
    editor.setActivePiece(changed.pieceId);
    editor.select(changed.id);
  }
  preview.setOption(state.optionId,state.colorwayId,state.colorwayCustomHex);
  preview.setColor(state.color);
  updateHeatPreviewControls();
  renderSide();
  sync();
}

let propsRaf = 0;
function sync(final = true) {
  if(highlightKind==='price')clearScreenColorHighlight();
  updatePreviewEffects();
  preview.setLayers(state.layers);
  if (final) {
    rememberDesign();
    renderLayers();
    renderProps();
    renderActions();
    renderTechnique();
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
  if(modernApplicationProduct(product)){
    materializePrintApplications(state);
    // New artwork defaults to DTF independently of older prints.
    layer.application={technique:'dtf'};
  }
  state.layers.push(layer);
  if(modernApplicationProduct(product))updatePrintApplicationMarker(state);
  updateEditorScreenLimit();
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
  const modern=modernApplicationProduct(product);
  if(modern)materializePrintApplications(state);
  state.layers = state.layers.filter((l) => l.id !== id);
  if(modern)updatePrintApplicationMarker(state);
  updateEditorScreenLimit();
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
  const conflict=activeApplicationProblem();if(conflict)throw new ApiError(conflict);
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
  acceptScreenPalettes(priceResp);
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
              if(combined.items.some(line=>!!lineProblem(line,screenConfig?.effects)))throw new ApiError('Укажите количество и видимый принт для каждой позиции.');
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
          : 'Ориентировочно ' + rub(priceResp.price.total)+(priceResp.price.includesPrint?' · с нанесением':'')),
        priceResp?.knownGarmentTotal!=null&&h('div',{},'Изделия без нанесения: '+rub(priceResp.knownGarmentTotal)+'. Стоимость нанесения по запросу.')),
      !combined && optionLabel(product!,state.optionId,state.colorwayId,state.colorwayCustomHex) && h('div',{class:'small-t'},optionLabel(product!,state.optionId,state.colorwayId,state.colorwayCustomHex)),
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
        preview.setOption(state.optionId,state.colorwayId,state.colorwayCustomHex);
        preview.setColor(state.color);
        updateHeatPreviewControls();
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
      state.colorwayId=undefined;state.colorwayCustomHex=undefined;
      resolveColorwayState(p,state);
      const fixed=fixedOptionColor(p,id,state.colorwayId,state.colorwayCustomHex);
      if(fixed)state.color=fixed;
      preview.setOption(id,state.colorwayId,state.colorwayCustomHex);
      editor.setColor(state.color);
      preview.setColor(state.color);
      updateHeatPreviewControls();
      rememberDesign();
      // У обычных вариантов оттенок остаётся частью макета; склад и условия пересчитываются.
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
    b.setAttribute('aria-pressed',String(b.dataset.colorwayId!==undefined?
      b.dataset.colorwayId===state.colorwayId&&!state.colorwayCustomHex:b.dataset.hex===state.color.toLowerCase())));
  const colorwayName=document.getElementById('colorway-name');
  if(colorwayName) {
    const display=optionMenuColor(product,state.optionId,state.colorwayId,state.colorwayCustomHex);
    colorwayName.textContent=state.colorwayCustomHex?'Свой цвет · '+state.colorwayCustomHex.toUpperCase():display?.name??'';
  }
  const representative=document.getElementById('colorway-representative');
  if(representative)representative.style.background=optionMenuColor(product,state.optionId,state.colorwayId,state.colorwayCustomHex)?.hex??state.color;
}

/** Normalize the identity independently from the body HEX. Two schemes may
 * have exactly the same printable body and deliberately different accents. */
function resolveColorwayState(p:Product,s:State) {
  const option=productMode(p)==='volume'?selectedOption(p,s.optionId):undefined;
  const ways=option?.colorways;
  if(!ways?.length){s.colorwayId=undefined;s.colorwayCustomHex=undefined;return;}
  const selected=ways.find(way=>way.id===s.colorwayId);
  if(!selected){s.colorwayId=ways[0].id;s.colorwayCustomHex=undefined;}
  if(s.colorwayCustomHex&&(option?.colorwaySettings?.locked!==false||
      colorwayCustomProblem(p,s.optionId,s.colorwayId,s.colorwayCustomHex)))s.colorwayCustomHex=undefined;
  s.supplierColor=undefined;
  s.color=fixedOptionColor(p,s.optionId,s.colorwayId,s.colorwayCustomHex)??'#ffffff';
}
function colorwaySection(p:Product) {
  const option=selectedOption(p,state.optionId)!;
  const ways=option.colorways!;
  const selected=selectedColorway(p,state.optionId,state.colorwayId)??ways[0];
  const display=optionMenuColor(p,state.optionId,state.colorwayId,state.colorwayCustomHex);
  const originalItem=activeLineId(),originalOption=state.optionId,originalProduct=p.id,originalVersion=p.version;
  const current=()=>activeLineId()===originalItem&&state.optionId===originalOption&&
    product?.id===originalProduct&&product?.version===originalVersion;
  const apply=(wayId:string,customHex?:string)=>{
    state.colorwayId=wayId;state.colorwayCustomHex=customHex;
    resolveColorwayState(p,state);
    preview.setOption(state.optionId,state.colorwayId,state.colorwayCustomHex);
    editor.setColor(state.color);preview.setColor(state.color);updateHeatPreviewControls();
  };
  const customAllowed=option.colorwaySettings?.locked===false;
  const targets=option.colorwaySettings?.customTargets;
  const initialCustom=state.colorwayCustomHex??
    (targets?.body?selected.visual.fixedColor:undefined)??
    (targets?.glitter?selected.visual.glitter?.color:undefined)??
    selected.visual.meshColors?.find(c=>targets?.meshKeys?.includes(c.meshKey))?.color??
    display?.hex??state.color;
  const customInput=customAllowed?h('input',{type:'color',value:initialCustom,'aria-label':'Свой цвет исполнения',
    oninput:(e:Event)=>{
      if(!current()||busy)return;
      const hex=(e.target as HTMLInputElement).value;
      const problem=colorwayCustomProblem(p,state.optionId,state.colorwayId,hex);
      if(problem){toast(problem,true);return;}
      apply(state.colorwayId??selected.id,hex);updateColorInfo();renderTechnique();renderProps();renderActions();schedulePrice();
    },
    onchange:()=>{if(current()){rememberDesign();renderSide();schedulePrice();}}
  }):null;
  return section('Цвет изделия',
    h('div',{class:'swatches',role:'group','aria-label':'Складские цвета'},
      ...ways.map(way=>{
        const color=optionMenuColor(p,state.optionId,way.id)?.hex??way.visual.fixedColor??'#ffffff';
        return h('button',{type:'button',class:'sw','data-colorway-id':way.id,title:way.name,
          'aria-label':way.name,'aria-pressed':String(way.id===state.colorwayId&&!state.colorwayCustomHex),
          style:{background:color},onclick:()=>{
            if(!current()||busy)return;
            apply(way.id);rememberDesign();renderSide();schedulePrice();
          }});
      })),
    h('div',{class:'row'},h('span',{id:'colorway-representative',class:'sw option-menu-swatch',
      style:{background:display?.hex??state.color},'aria-hidden':'true'}),
      h('span',{class:'small-t',id:'colorway-name'},state.colorwayCustomHex?'Свой цвет · '+state.colorwayCustomHex.toUpperCase():selected.name)),
    customInput?h('div',{class:'row'},h('label',{class:'f grow'},h('span',{},'Свой цвет'),customInput)):null,
    h('div',{class:'sewing-info small-t',id:'sewing-info',role:'status'}));
}

const seoPublicNavigation=document.getElementById('seo-public-navigation');
function renderSide() {
  const side = $('side');
  side.replaceChildren();
  if (!product) return;
  const p = product;
  const fixed=fixedOptionColor(p,state.optionId,state.colorwayId,state.colorwayCustomHex);
  const display=optionMenuColor(p,state.optionId,state.colorwayId,state.colorwayCustomHex);

  side.append(
    h('header',{},brand),
    section('Изделие',productCatalogTrigger(p)),
    optionSection(p),
    productMode(p)==='volume'&&selectedOption(p,state.optionId)?.colorways?.length ? colorwaySection(p) : fixed ? section('Цвет изделия',h('div',{class:'row'},h('span',{class:'sw option-menu-swatch',style:{background:display?.hex??fixed},'aria-hidden':'true'}),h('span',{class:'small-t'},display?.name??'Цвет задан вариантом'))) : section('Цвет изделия',
      ...(display?[h('div',{class:'row'},h('span',{class:'sw option-menu-swatch',style:{background:display.hex},'aria-hidden':'true'}),h('span',{class:'small-t'},display.name)),h('div',{class:'muted small-t'},'Цвет корпуса')]:[]),
      h('div', { class: 'swatches', role: 'group', 'aria-label': 'Цвет' }, ...stockColors(p,state.optionId,state.colorwayId,state.colorwayCustomHex).map((c) =>
        h('button', { class: 'sw', 'data-hex':c.hex.toLowerCase(), title: c.name, 'aria-label': c.name, 'aria-pressed': String(c.hex.toLowerCase() === state.color.toLowerCase()), style: { background: c.hex }, onclick: () => { state.color = c.hex; state.supplierColor=undefined; rememberDesign(); editor.setColor(c.hex); preview.setColor(c.hex); renderSide(); schedulePrice(); } }))),
      h('div', { class: 'row' }, h('label', { class: 'f grow' }, h('span', {}, 'Свой цвет'), h('input', { type: 'color', value: state.color, 'aria-label': 'Произвольный цвет изделия', onchange: rememberDesign, oninput: (e: Event) => { state.color = (e.target as HTMLInputElement).value; state.supplierColor=undefined; editor.setColor(state.color); preview.setColor(state.color); updateColorInfo(); renderTechnique();renderProps();renderActions(); schedulePrice(); } })),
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
    ...(seoPublicNavigation?[seoPublicNavigation]:[]),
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
  const file = h('input', { type: 'file', accept: PRINT_UPLOAD_ACCEPT, class: 'hidden ym-disable-keys ym-hide-content', onchange: () => { const f = file.files?.[0]; file.value = ''; if (f) addImage(f); } });
  const addTextButton=h('button',{type:'button',class:'print-text-add',disabled:true,onclick:()=>{
    if(addText(textIn.value,colorIn.value)){textIn.value='';addTextButton.disabled=true;}
  }},'Добавить надпись');
  textIn.addEventListener('input',()=>{addTextButton.disabled=!textIn.value.trim();});
  return section('Принты',
    h('button', { type:'button', class: 'primary print-image-upload', onclick: () => file.click() }, '＋ Загрузить изображение'), file,
    h('div', { class: 'muted small-t' }, product && !isApparel(product) ? `${PRINT_UPLOAD_FORMATS} Нажмите на зону в рабочей области или перетащите на неё файл. Для чёткой печати нужно 300 dpi.` : `${PRINT_UPLOAD_FORMATS} Можно перетащить файл на выкройку. Для чёткой печати нужно 300 dpi.`),
    h('div', { class: 'new-text-print' }, h('label',{class:'f new-text-print-field'},h('span',{},'Надпись'),textIn), h('div', { class: 'row' }, colorIn, addTextButton)),
    modernApplicationProduct(product)?h('p',{class:'application-layer-hint muted small-t'},'У каждого принта свой способ печати. Нажмите на метку ДТФ или Шелкография, чтобы изменить нанесение.'):null,
    h('div', { class: 'layers', id: 'layers', role: 'listbox', 'aria-label': 'Слои' }));
}

function layerTitle(l: Layer): string {
  return l.type === 'text' ? `«${(l.text ?? '').replace(/\s+/g,' ')}»` : (l.file && labels.get(l.file)) || 'Изображение';
}

function renderLayers() {
  const box = document.getElementById('layers');
  if (!box || !product) return;
  box.replaceChildren();
  if (!state.layers.length) box.append(h('div', { class: 'muted small-t' }, 'Пока пусто. Добавьте изображение или надпись.'));
  // сверху списка — верхний слой
  for (const l of [...state.layers].reverse()) {
    const piece = product.pieces.find((p) => p.id === l.pieceId);
    box.append(h('div', { class: 'layer', role: 'option', tabIndex: 0, 'aria-selected': String(editor.selectedId === l.id), onclick: () => { editor.setActivePiece(l.pieceId); editor.select(l.id); }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') editor.select(l.id); } },
      h('div', { class: 'name ym-hide-content' }, layerTitle(l), h('div', { class: 'piece' }, piece?.name ?? ''),modernApplicationProduct(product)?applicationBadge(l):null),
      h('button', { title: l.visible ? 'Скрыть' : 'Показать', 'aria-label': 'Показать или скрыть', onclick: (e: Event) => { e.stopPropagation(); if(!l.visible&&printUsesScreen(l)){if(!screenFits(l,equipment())){reportScreenLimit();return;} const check=structuredClone(state);check.layers[state.layers.indexOf(l)].visible=true;const conflict=activeApplicationProblem(check);if(conflict){toast(conflict,true);return;}} l.visible = !l.visible; editor.setLayers(state.layers); sync(); } }, l.visible ? '👁' : '🚫'),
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
  clearScreenColorHighlight();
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
    if(printUsesScreen(l)&&(key==='w'||key==='h'||key==='rot'))input.onblur=()=>input.value=String(Number((key==='rot'?l.rotation:(key==='w'?l.width:l.height)*k/unitFactor()).toFixed(unitDigits())));
    propInputs[key] = input;
    return h('label', { class: 'f' }, h('span', {}, label), input);
  };
  const apply = () => { editor.refresh(); sync(false); };
  const applyDimensions=(patch:Partial<Pick<Layer,'width'|'height'|'rotation'>>)=>{
    const next={...l,...patch};
    if(printUsesScreen(l)&&!screenResizeAllowed(l,next,equipment())){reportScreenLimit();return;}
    Object.assign(l,patch);apply();
  };
  const unitSelect = h('select', { 'aria-label': 'Единицы измерения', 'data-unit': '1', onchange: (e: Event) => setDisplayUnit((e.target as HTMLSelectElement).value as typeof displayUnit) },
    ...([['mm', 'мм'], ['cm', 'см'], ['in', 'дюймы']] as const).map(([v, label]) => h('option', { value: v, selected: v === displayUnit }, label)));
  const title = h('b',{class:'grow layer-title ym-hide-content'},layerTitle(l));
  box.append(h('div', { class: 'props', onchange: rememberDesign },
    h('div', { class: 'row' }, title, dpiBadge = h('span', { class: 'badge' })),
    printApplicationPanel(l),
    /\.(?:png|webp)$/i.test(l.file??'') ? h('button',{class:'small',type:'button',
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
  if(highlightKind==='price')clearScreenColorHighlight();
  const box = document.getElementById('price');
  if (!box) return;
  box.replaceChildren();
  const r = priceResp;
  const canRetryAnalysis=()=>!!r&&r===priceResp&&highlightQuote===r&&highlightQuoteKey===quoteHighlightKey()&&
    !busy&&!interacting&&!(multi&&(multi.dirty||multi.saving))&&!!screenAnalysisRetryGroup(r.screenGroups,state);
  const card = h('div', { class: 'price', 'aria-live': 'polite' });
  const applicationProblem=activeApplicationProblem();
  if(applicationProblem)card.append(h('div',{class:'application-warning',role:'status'},h('strong',{},foilRuleProblem(applicationProblem)?'Проверьте нанесение фольги':'Выберите совместимую краску'),applicationProblem));
  else if (!state.quantity) card.append(h('div',{class:'muted'},product && sizeMode(product)==='fixed'?'Укажите количество для расчёта цены.':'Укажите тираж по размерам для расчёта цены.'));
  else if (priceError) card.append(h('div', { class: 'err' }, priceError));
  else if (!r) card.append(h('div', { class: 'muted' }, 'Считаем…'));
  else if (r.price?.includesPrint) {
    const p=r.price;
    card.append(h('strong',{},'Итого с нанесением'),h('div',{class:'total'},rub(p.total)),
      h('div',{class:'muted small-t'},`В среднем ${rub(p.perItem)}/шт. · ${p.qty} шт.`),
      h('div',{class:'small-t'},state.technique+' · нанесение включено в стоимость изделия'),
      h('div',{class:'muted small-t'},'Итоговую стоимость подтвердит менеджер.'));
  }
  else if (r.price) {
    const p = r.price;
    const printOnly = p.garmentTotal == null;
    card.append(
      h('strong',{},printOnly ? 'Печать за тираж' : 'Итого за тираж'),
      h('div', { class: 'total' }, rub(p.total)),
      h('div', { class: 'muted small-t' }, `В среднем ${rub(p.perItem)}/шт. · ${p.qty} шт.`),
      h('table', {class:'breakdown'}, h('tbody',{},
        h('tr',{},h('td',{},'Изделия'),h('td',{},printOnly ? 'по запросу' : rub(p.garmentTotal!))),
        h('tr',{},h('td',{},r.screenGroups?.length&&r.dtfGroups?.length?'Нанесения':r.dtfGroups?.length&&!r.screenGroups?.length?DTF_NAME:state.technique),h('td',{},rub(p.printTotal ?? p.total))),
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
                group?priceGroupInkDetails(group,r):null))];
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
    if(visibleScreen()){
      const retry=canRetryAnalysis();
      card.append(h('strong',{},retry?'Автоматический анализ не завершён':r.dtfGroups?.length?'Стоимость нанесений по запросу':'Стоимость шелкографии по запросу'),h('div',{class:'muted small-t'},retry?
        'Пока не подтверждены видимость принта и число форм. Повторите анализ, не изменяя макет.':currentScreenReady()?
        'Отправьте макет для проверки технологом.':'Проверьте габариты и положение принтов. Если расчёт недоступен, сохраните ссылку на макет и обратитесь к менеджеру.'));
      if(retry)card.append(h('button',{type:'button','data-screen-analysis-retry':'true',onclick:(event:Event)=>{
        if(!canRetryAnalysis())return;
        (event.currentTarget as HTMLButtonElement).disabled=true;
        // Same saved design/line and same revision-aware quote path as an edit.
        // No re-upload, new project, or automatic technology switch.
        schedulePrice();
      }},'Повторить анализ'));
      const unit=product&&garmentPrice(product,state,state.quantity);
      if(unit!=null)card.append(h('div',{class:'muted small-t'},'Изделия без печати: '+rub(unit*state.quantity)));
      if(r.dtfGroups?.length)card.append(h('div',{class:'muted small-t'},'ДТФ · '+r.dtfGroups.length+' '+noun(r.dtfGroups.length,['группа нанесений','группы нанесений','групп нанесений'])));
      for(const group of r.screenGroups??[])card.append(h('div',{class:'screen-quote-group'},h('b',{},group.label),
        h('div',{class:'muted small-t'},fmt(group.widthMm/10)+' × '+fmt(group.heightMm/10)+' см · '+group.quantity+' шт.'),priceGroupInkDetails(group,r)));
    } else if (product && quotePriceIncludesPrint(product)) {
      card.append(h('strong',{},'Стоимость изделия с нанесением по запросу'),
        h('div',{class:'muted small-t'},'Для выбранного тиража цена не задана. Менеджер уточнит общую стоимость.'));
    } else if (product && printPricingMode(product)==='quote' && !r.problems.length) {
      card.append(h('strong',{},r.knownGarmentTotal!=null?'Изделия без нанесения':'Стоимость по запросу'),
        ...(r.knownGarmentTotal!=null?[h('div',{class:'total'},rub(r.knownGarmentTotal))]:[]),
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
    (!isScreen() ? (!product || isApparel(product) || !priceResp?.dtfGroups || priceResp.dtfGroups.length>0) : currentScreenReady());
  box.replaceChildren(
    h('button', { class: 'primary', disabled: busy || (multi?multiCheckoutDisabled():!hasPrints || !state.quantity||!!activeApplicationProblem()), onclick: orderDialog }, approval ? 'Отправить на согласование' : multi?'Оставить заявку на весь заказ':'Оставить заявку'),
    h('button', { disabled: busy||!!activeApplicationProblem()||!!multi?.items.some(line=>activeApplicationProblem(line.state,line.product)), onclick: () => guard(copyLink) }, multi?'Скопировать ссылку на заказ':'Скопировать ссылку'),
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
  cancelPaletteRequest();clearScreenColorHighlight();
  clearRecommendation();
  applyEffectPreviewMode('normal');
  product = p;
  state = s;
  if (state.layers.some(l=>l.type==='text'&&l.visible&&normalizeTypography(l.typography)&&!getTextFontEntry(normalizeTypography(l.typography)!.font))) {
    toast('Некоторые шрифты макета недоступны. Проверьте надписи перед отправкой заявки.',true);
  }
  if (!selectedOption(p,state.optionId)) {
    const optionId=p.options?.[0]?.id;
    if(state.optionId!==optionId)state.supplierColor=undefined;
    state.optionId=optionId;
    state.colorwayId=undefined;state.colorwayCustomHex=undefined;
  }
  resolveColorwayState(p,state);
  const fixed=fixedOptionColor(p,state.optionId,state.colorwayId,state.colorwayCustomHex);
  if(fixed){state.color=fixed;state.supplierColor=undefined;}
  if (!/^#[a-f0-9]{6}$/i.test(state.color)) {state.color = stockColors(p,state.optionId,state.colorwayId,state.colorwayCustomHex)[0]?.hex ?? '#ffffff';state.supplierColor=undefined;}
  if(state.supplierColor && (typeof state.supplierColor.hex!=='string'||state.supplierColor.hex.toLowerCase()!==state.color.toLowerCase())) state.supplierColor=undefined;
  if (!p.sizes.some((x) => x.name === state.size)) state.size = baseSize(p);
  if(modernApplicationProduct(p)&&state.layers.some(l=>l.application))materializePrintApplications(state);
  else if(!isScreen())state.technique=printTechniqueName(p);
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
  preview.setOption(state.optionId,state.colorwayId,state.colorwayCustomHex);
  preview.setHeatPreview(false,false);
  updateHeatPreviewControls();
  const apparel=isApparel(product);
  $('face-front').textContent=apparel?'Перед':'Спереди';
  $('face-back').textContent=apparel?'Спина':'Сзади';
  $('face-left').hidden=apparel;
  $('face-right').hidden=apparel;
  const mobile2d=$('tabs-m').querySelector('button');
  if(mobile2d) mobile2d.textContent=apparel?'Выкройка':'Зоны';
  preview.setColor(state.color);
  updatePreviewEffects();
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
  preview.onEffectPreviewUnavailable=()=>{effectPreviewMode='normal';updateEffectPreviewControls();};
  preview.onHeatPreviewUnavailable=()=>{updateHeatPreviewControls();toast('Не удалось показать эффект нагрева. Макет и цена не изменились.',true);};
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
    if(active){clearScreenColorHighlight();clearRecommendation();}else updateRecommendation();
    if (!active && textFontRefreshPending) { textFontRefreshPending=false; editor.refresh(); }
    if(!active&&multi)renderMultiPanel();
  };
  editor.onSelect = () => { cancelPaletteRequest();renderLayers(); renderProps(); updateRecommendation(); };
  editor.onPiece = () => { renderProps(); };
  preview.enableMeshSelection(key=>{
    if(!product || isApparel(product))return;
    const binding=product.glbBindings?.find(b=>b.mesh===key && b.role==='print');
    if(binding?.pieceId){editor.setActivePiece(binding.pieceId);editor.select(null);}
  });
  window.addEventListener('blur',()=>clearScreenColorHighlight());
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
  // Separate, preview-only lighting controls stay out of the model's rotation
  // area; front/back controls remain available while aiming the flashlight.
  $('pane3d').append(h('div',{class:'effect-preview-controls',hidden:true,id:'effect-preview-controls'},
    h('div',{class:'effect-preview-toolbar',role:'group','aria-label':'Освещение предпросмотра спецэффектов'},
      h('button',{class:'small chip',type:'button',id:'effect-preview-mode-normal','aria-pressed':'true',title:'Обычное освещение',onclick:()=>chooseEffectPreviewMode('normal')},'Обычный свет'),
      h('button',{class:'small chip',type:'button',hidden:true,id:'effect-dark-mode','aria-pressed':'false',title:'Предпросмотр люминофора в темноте',onclick:()=>chooseEffectPreviewMode('dark')},'Темнота'),
      h('button',{class:'small chip',type:'button',hidden:true,id:'effect-flashlight-mode','aria-pressed':'false',title:'Направить свет на светоотражающий принт',onclick:()=>chooseEffectPreviewMode('flashlight')},'Фонарик')),
    h('p',{class:'effect-preview-hint',id:'effect-preview-hint',hidden:true,role:'status'})));

  $('pane3d').append(h('div',{class:'effect-preview-controls',hidden:true,id:'heat-preview-controls'},
    h('div',{class:'effect-preview-toolbar',role:'group','aria-label':'Термохромное покрытие'},
      h('button',{class:'small chip',type:'button',id:'heat-preview-cold','aria-pressed':'true',onclick:()=>chooseHeatPreview(false)},'Холодная'),
      h('button',{class:'small chip',type:'button',id:'heat-preview-hot','aria-pressed':'false',onclick:()=>chooseHeatPreview(true)},'♨ Налить кипяток')),
    h('p',{class:'effect-preview-hint'},'Демонстрация нагрева · не меняет макет и стоимость.')));

  // переключатель 2D/3D на телефоне
  const tabs = $('tabs-m');
  const panes = [['Выкройка', $('pane2d')], ['3D', $('pane3d')]] as const;
  const viewButtons=panes.map(([name,pane],i)=>h('button',{class:'small chip','aria-pressed':String(i===0),onclick:()=>{
    panes.forEach(([,p],index)=>{
      p.classList.toggle('on',p===pane);
      viewButtons[index].setAttribute('aria-pressed',String(i===index));
    });
    if (i===1){updatePreviewEffects();preview.setLayers(state.layers);}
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
      setProduct(r.product, { color: pr.color, supplierColor:pr.supplierColor, optionId:pr.optionId, colorwayId:pr.colorwayId, colorwayCustomHex:pr.colorwayCustomHex, size: pr.size, technique: pr.technique, quantity: pr.quantity, sizeQuantities:pr.sizeQuantities, layers: pr.layers,screenPrinting:pr.screenPrinting });
      for (const l of pr.layers as Layer[]) if (l.file) labels.set(l.file, 'Изображение');
      priceResp = r;
      acceptScreenPalettes(priceResp);
      renderPrice();updateRecommendation();
      return;
    }
    const catalog=await api<(Product & {isDefault:boolean})[]>('/api/products');
    products = catalog;
    publishedCatalog=catalog;
    if (!products.length) {
      side.replaceChildren(brand, h('p', {}, 'Пока нет доступных изделий. Загляните позже.'), ...(seoPublicNavigation?[seoPublicNavigation]:[]));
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
