import { MAX_PRINT_UPLOAD_BYTES } from '../../shared/printUpload';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import ClipperLib from 'clipper-lib';
import type { Db } from './db';
import type { PriceResponse, Pricing, Product, Project } from '../../shared/types';
import { calcPrice } from '../../shared/pricing';
import { supportsScreenPrinting, printPricingMode, printTechniqueName, sizeMode } from '../../shared/productMode';
import { variants } from '../../shared/sizing';
import { sizeScale, layerExtent, isPrintable } from '../../shared/prints';
import { screenGroupCrop } from './export';
import { CUSTOM_FONT_ID } from '../../shared/textTypography';
import { SCREEN_NAME, defaultScreenSettings, parseScreenSettings, effectCompatibility, scopedEffectCompatibility, screenEffectChoice, screenEffectChoices, type ScreenPrintingSettings, type ScreenTechnology } from '../../shared/screenSettings';
import { planScreenGroups, calcScreenOrder, type ScreenGroupPlanning, type ScreenGroupPlan, screenFitsEquipment, screenFormat, MIXED_APPLICATION_OVERLAP, mixedDtfPrice } from '../../shared/screenPricing';
import { hasScreenLayers, isScreenLayer, layerApplication, printApplicationConflict } from '../../shared/printApplications';
import type { ScreenAnalysis, ScreenInkSample } from '../../shared/screenAnalysis';
import { normalizedColorEffects, screenInkColors, type ScreenLayerPalette } from '../../shared/screenColorEffects';
import { HttpError } from './guards';
import {matchingUploadOpacityProof,type UploadOpacityProof} from './uploadOpacityProof';

export const SCREEN_SETTINGS_KEY='screen-printing-v1';
const settingKey=SCREEN_SETTINGS_KEY;
export const screenEnabledFor=(product:Product,settings:ScreenPrintingSettings)=>
  supportsScreenPrinting(product) && settings.technologies.some(t=>t.enabled);
const settingsCache=new WeakMap<Db,{raw:string|null;settings:ScreenPrintingSettings}>();
export function getScreenSettings(db:Db):ScreenPrintingSettings {
  const raw=db.getSetting(settingKey),cached=settingsCache.get(db);
  if(cached?.raw===raw)return cached.settings;
  let settings=defaultScreenSettings();
  if(raw)try {
    const parsed=parseScreenSettings(JSON.parse(raw));
    if(parsed.ok)settings=parsed.settings;
  }catch{/* malformed data cannot activate automatic printing */}
  settingsCache.set(db,{raw,settings});return settings;
}
export function saveScreenSettings(db:Db,raw:unknown):ScreenPrintingSettings {
  const parsed=parseScreenSettings(raw);
  if(!parsed.ok)throw new HttpError(422,'Проверьте настройки шелкографии.',parsed.errors);
  db.setSetting(settingKey,JSON.stringify(parsed.settings));
  return parsed.settings;
}

const record=(o:unknown):o is Record<string,unknown>=>!!o&&typeof o==='object'&&!Array.isArray(o);
/** Quote-only products may have a legacy arbitrary technique label.
 * Recognize explicit per-layer applications and the historical pure-screen
 * project marker, never the label alone on an old quote product. Hidden
 * screen layers keep their routing so an unhidden layer is revalidated. */
export const isScreenProject=(product:Product,project:Project)=>
  printPricingMode(product)==='dtf'&&
  (project.layers.some(l=>l.application!==undefined)?hasScreenLayers(project):
    project.technique===SCREEN_NAME&&project.screenPrinting!==undefined);

export function screenProjectTechnique(body:any,product:Product,existing:Project|undefined,db:Db) {
  const historical=existing!==undefined&&isScreenProject(product,existing);
  const requested=body?.technique===SCREEN_NAME||(body?.technique===undefined&&historical);
  if(!requested||printPricingMode(product)!=='dtf')return printTechniqueName(product);
  if(!historical&&!screenEnabledFor(product,getScreenSettings(db)))throw new HttpError(400,'Шелкография недоступна для этого изделия.');
  return SCREEN_NAME;
}

export function normalizeScreenProject(body:any,product:Product,existing:Project|undefined,settings:ScreenPrintingSettings):NonNullable<Project['screenPrinting']> {
  const historical=existing!==undefined&&isScreenProject(product,existing);
  const old=historical?existing.screenPrinting?.pieces:undefined;
  const raw=body?.screenPrinting===undefined?(historical?existing.screenPrinting:undefined):body.screenPrinting;
  if(raw==null)return {};
  if(!record(raw)||Object.keys(raw).some(k=>k!=='pieces')||(raw.pieces!==undefined&&!record(raw.pieces)))throw new HttpError(400,'Проверьте параметры шелкографии.');
  const pieces:NonNullable<NonNullable<Project['screenPrinting']>['pieces']>=Object.create(null);
  for(const [id,value] of Object.entries(raw.pieces??{})) {
    if(!product.pieces.some(p=>p.id===id)||!record(value)||Object.keys(value).some(k=>!['technology','effects'].includes(k)))throw new HttpError(400,'Проверьте технику детали.');
    const technology=value.technology as ScreenTechnology;
    if(!['plastisol','water','discharge'].includes(technology)||(!settings.technologies.some(t=>t.id===technology&&t.enabled)&&old?.[id]?.technology!==technology))
      throw new HttpError(400,'Краска для этой детали недоступна.');
    const effects=value.effects??[];
    if(!Array.isArray(effects)||effects.length>16||new Set(effects).size!==effects.length||effects.some(e=>typeof e!=='string'||e.length>64||(!screenEffectChoice(settings,e)?.enabled&&!old?.[id]?.effects?.includes(e))))
      throw new HttpError(400,'Проверьте выбранные спецэффекты.');
    const sorted=[...effects].sort();
    const incompatibility=effectCompatibility(settings,technology,sorted);
    const unchanged=old?.[id]?.technology===technology&&JSON.stringify([...(old[id]?.effects??[])].sort())===JSON.stringify(sorted);
    if(incompatibility&&!unchanged)throw new HttpError(422,incompatibility);
    pieces[id]={technology,...(sorted.length?{effects:sorted}:{} )};
  }
  return Object.keys(pieces).length?{pieces}:{};
}

export function screenWorkBudget(project:Pick<Project,'layers'|'quantity'|'sizeQuantities'>) {
  // Explicit choices canonicalize every layer. If every visible layer is DTF,
  // no screen worker or cross-production overlap pass will run.
  if(project.layers.some(l=>l.application!==undefined)&&!project.layers.some(l=>l.visible&&l.application?.technique!=='dtf'))return;
  const active=project.sizeQuantities?Object.values(project.sizeQuantities).filter(n=>n>0).length:project.quantity>0?1:0;
  if(active*project.layers.length>maxWork)throw new HttpError(422,'Слишком много размеров и нанесений для шелкографии. Разделите заказ.');
}

export function screenPrintsPresent(product:Product,project:Project,price:PriceResponse,settings:ScreenPrintingSettings) {
  const wantsScreen=project.layers.some(l=>l.visible&&isScreenLayer(project,l));
  const wantsDtf=project.layers.some(l=>l.visible&&!isScreenLayer(project,l));
  const conflict=printApplicationConflict(project,screenEffectChoices(settings));
  if(conflict)throw new HttpError(422,conflict);
  const overlap=price.problems.find(problem=>problem.includes(MIXED_APPLICATION_OVERLAP));
  if(overlap)throw new HttpError(422,overlap);
  if(wantsScreen&&!screenEnabledFor(product,settings))throw new HttpError(422,'Шелкография временно отключена. Выберите ДТФ или обратитесь к менеджеру.');
  for(const layer of project.layers){
    if(!layer.visible)continue;
    const application=layerApplication(project,layer);
    if(application.technique!=='screen')continue;
    if(!settings.technologies.some(t=>t.enabled&&t.id===application.technology))throw new HttpError(422,'Выбранный тип краски временно недоступен. Выберите другой.');
    const incompatible=scopedEffectCompatibility(settings,application.technology,application.effects,application.colorEffects??[]);
    if(incompatible)throw new HttpError(422,incompatible);
  }
  for(const row of variants(product,project).filter(r=>r.count>0)) {
    const groups=price.screenGroups?.filter(g=>g.size===row.project.size)??[];
    const sizeLabel=sizeMode(product)==='fixed'?'':' Размер '+row.project.size+'.';
    if(wantsDtf&&!price.dtfGroups?.some(group=>group.size===row.project.size))
      throw new HttpError(422,'Нет видимых принтов ДТФ в безопасной зоне.'+sizeLabel+' Переместите принты внутрь зоны.');
    if(!wantsScreen&&wantsDtf)continue;
    if(!groups.some(g=>g.hasVisibleArtwork===true&&g.analysis?.status!=='empty'))
      throw new HttpError(422,'Не удалось подтвердить видимый принт для шелкографии. Переместите принт внутрь зоны или выберите ДТФ.'+sizeLabel);
    if(groups.some(g=>g.hasVisibleArtwork===undefined))
      throw new HttpError(422,'Не удалось проверить все нанесения. Упростите макет или повторите расчёт.');
    // An order priced by hand may legitimately exceed the press limit, but
    // must not silently apply an invalid/missing selected color region.
    const scopedProblem=groups.find(g=>g.effectPlanProblem)?.effectPlanProblem;
    if(scopedProblem)throw new HttpError(422,scopedProblem+sizeLabel);
    for(const [index,layer] of row.project.layers.entries()){
      const a=layerApplication(row.project,layer);
      if(!layer.visible||a.technique!=='screen'||!a.colorEffects?.length)continue;
      const proof=groups.find(g=>g.layerIndices.length===1&&g.layerIndices[0]===index);
      if(!proof||proof.hasVisibleArtwork!==true||!proof.effectOperations?.length||!screenInkColors(proof.analysis).length)
        throw new HttpError(422,'Не удалось подтвердить области выбранных спецэффектов. Проверьте принт и повторите расчёт.'+sizeLabel);
    }
    // New individual choices cannot quietly omit an entirely blank screen
    // group while accepting a different visible DTF/spot group.
    if(project.layers.some(l=>l.application!==undefined)&&groups.some(g=>!g.hasVisibleArtwork||g.analysis?.status==='empty'))
      throw new HttpError(422,'Одно из нанесений шелкографией не содержит видимых печатных красок.'+sizeLabel);
    const scale=sizeScale(row.product,row.project.size);
    // Raw rotated screen-layer bounds must fit fixed axes. DTF retains its
    // existing physical tariff and quote-only policy; no screen axis leak.
    if(row.project.layers.some(l=>l.visible&&isScreenLayer(row.project,l)&&row.product.pieces.some(p=>p.id===l.pieceId&&isPrintable(p))&&(()=>{
      const b=layerExtent(l);return !screenFitsEquipment(settings,(b.x1-b.x0)*scale,(b.y1-b.y0)*scale);
    })())||groups.some(g=>!screenFormat(settings,g.widthMm,g.heightMm)))
      throw new HttpError(422,`Принт превышает доступный формат шелкографии ${settings.equipment.widthMm/10} × ${settings.equipment.heightMm/10} см. Уменьшите принт или выберите ДТФ.`);
  }
}

export function verifyScreenSources(db:Db,project:Project,ensureFont:(id:import('../../shared/textTypography').TypographyFontId)=>void) {
  const fonts=new Set<import('../../shared/textTypography').TypographyFontId>();
  for(const layer of project.layers){
    if(layer.type==='image'&&(!layer.file||!db.getUpload(layer.file)||!fs.existsSync(path.join(db.uploadsDir,layer.file))))
      throw new HttpError(422,'Файл слоя не найден: загрузите изображение заново.');
    if(layer.typography&&CUSTOM_FONT_ID.test(layer.typography.font))fonts.add(layer.typography.font);
  }
  for(const id of fonts)ensureFont(id);
}

interface QuoteItem {id:string; product:Product;project:Project}
export interface ScreenJob {
  dataDir:string;uploadsDir:string;fontManifest:string|null;
  product:Product;project:Project;plan:ScreenGroupPlan;
  geometryKey:string;
  /** Internal server-derived evidence, never copied from a Layer/request. */
  opaqueUploadProof?:UploadOpacityProof;
  options:{fabricHex:string;maxForms:number;book:readonly ScreenInkSample[];technology:'plastisol'|'water'|'discharge'};
}
export interface ScreenJobResult {analysis:ScreenAnalysis;designKey:string;visible:boolean}
interface Queued {key:string;input:ScreenJob;cache:boolean;expiresAt:number;resolve:(result:ScreenJobResult|null)=>void}
const maxCache=256,maxPending=8,maxGroups=32,maxWork=400,maxSourcePixels=80_000_000;
const manual=(reason:string):ScreenAnalysis=>({status:'manual',inks:[],reason});
const WORKER_UNAVAILABLE='Автоматический анализ не завершён. Повторите анализ; если ошибка повторится, сохраните ссылку для менеджера.';
const workerUnavailable=():ScreenAnalysis=>({...manual(WORKER_UNAVAILABLE),workerUnavailable:true});
const checksum=(raw:string)=>crypto.createHash('sha256').update(raw).digest('hex');
// Та же геометрическая точность, что у лекал и Clipper (1 мкм).
const mm=(v:number)=>Math.round(v*1e3)/1e3;

/** Production identity of relative geometry; excludes label, piece ID, size name,
 * and order position. Different clipping contours cannot accidentally share forms. */
function groupGeometry(product:Product,project:Project,g:ScreenGroupPlan,layers:Project['layers']) {
  const scale=sizeScale(product,project.size);
  const zone=screenGroupCrop(product,project,g);
  let crop:unknown;
  if(zone) {
    // Only the intersection with the rendered group can affect physical artwork.
    // A generic print zone's outer contour must not prevent identical uncut art
    // from sharing forms across different sized zones or positions.
    const int=(x:number,y:number)=>({X:Math.round(x*1000),Y:Math.round(y*1000)});
    const rect=[int(g.x0,g.y0),int(g.x1,g.y0),int(g.x1,g.y1),int(g.x0,g.y1)];
    const clip=new ClipperLib.Clipper();
    clip.AddPaths(zone.inner.map(r=>r.map(([x,y])=>int(x,y))),ClipperLib.PolyType.ptSubject,true);
    clip.AddPath(rect,ClipperLib.PolyType.ptClip,true);
    const paths:ClipperLib.Paths=[];
    clip.Execute(ClipperLib.ClipType.ctIntersection,paths,ClipperLib.PolyFillType.pftEvenOdd,ClipperLib.PolyFillType.pftEvenOdd);
    const area=Math.abs(paths.reduce((sum,r)=>sum+ClipperLib.Clipper.Area(r),0)),full=Math.abs(ClipperLib.Clipper.Area(rect));
    if(!full||area!==full) {
      // Canonical starting vertex and direction under even-odd fill.
      crop=paths.map(ring=>{
        const points=ring.map(({X,Y})=>[mm((X/1000-g.x0)*scale),mm((Y/1000-g.y0)*scale)]);
        const normalize=(p:number[][])=>{
          let start=0;
          for(let i=1;i<p.length;i++)if(p[i][0]<p[start][0]||(p[i][0]===p[start][0]&&p[i][1]<p[start][1]))start=i;
          return JSON.stringify([...p.slice(start),...p.slice(0,start)]);
        };
        return [normalize(points),normalize(points.slice().reverse())].sort()[0];
      }).sort();
    }
  }
  return JSON.stringify({width:mm(g.widthMm),height:mm(g.heightMm),fabric:project.color.toLowerCase(),technology:g.technology,
    effects:[...g.effects].sort(),...(g.colorEffects?.length?{colorEffects:normalizedColorEffects(g.colorEffects)}:{}),crop,layers:layers.map(l=>({type:l.type,
      text:l.type==='text'?l.text:undefined,color:l.type==='text'?l.color:undefined,typography:l.typography,
      x:mm((l.cx-g.x0)*scale),y:mm((l.cy-g.y0)*scale),width:mm(l.width*scale),height:mm(l.height*scale),rotation:l.rotation}))});
}

/** One worker and bounded LRU. A miss cannot block the HTTP event loop while
 * rasterizing/analysing colors. Promise coalescing serves repeated price polls. */
export class ScreenQuoteEngine {
  private cache=new Map<string,ScreenJobResult>();
  private pending=new Map<string,Promise<ScreenJobResult|null>>();
  private queue:Queued[]=[];
  private worker?:Worker;
  private jobs=0;private running=false;private closed=false;
  constructor(private db:Db){}

  close() {
    this.closed=true;
    if(this.worker)void this.worker.terminate().catch(()=>{});
    for(const job of this.queue){this.pending.delete(job.key);job.resolve(null);}
    this.queue=[];this.cache.clear();
  }
  private async drain() {
    if(this.running||this.closed)return;
    this.running=true;
    try {
      while(this.queue.length&&!this.closed) {
        const job=this.queue.shift()!;
        let result:ScreenJobResult|null=null;
        try {
          if(Date.now()<job.expiresAt)result=await this.render(job.input);
          if(result&&job.cache&&!this.closed) {
            this.cache.set(job.key,result);
            while(this.cache.size>maxCache)this.cache.delete(this.cache.keys().next().value!);
          }
        }catch{/* automatic calculation is unavailable */}
        finally {this.pending.delete(job.key);job.resolve(result);}
      }
    }finally{this.running=false;}
  }
  private async render(input:ScreenJob):Promise<ScreenJobResult|null> {
    if(!this.worker) {
      const worker=new Worker(new URL('./screenWorker.ts',import.meta.url),{
        execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:180,stackSizeMb:4}
      });
      worker.on('error',()=>{});
      worker.on('exit',()=>{if(this.worker===worker)this.worker=undefined;});
      this.worker=worker;this.jobs=0;
    }
    const worker=this.worker;worker.ref();
    let timer:ReturnType<typeof setTimeout>|undefined,broken=false;
    let finish!:(result:ScreenJobResult|null)=>void;
    const failed=()=>{broken=true;finish(null);};
    const message=(v:unknown)=>{
      const result=v as ScreenJobResult|null;
      finish(result&&typeof result.designKey==='string'&&/^[a-f0-9]{64}$/.test(result.designKey)&&typeof result.visible==='boolean'&&result.analysis&&Array.isArray(result.analysis.inks)?result:null);
    };
    try {
      return await new Promise<ScreenJobResult|null>(resolve=>{
        finish=resolve;worker.once('message',message);worker.once('error',failed);worker.once('exit',failed);
        timer=setTimeout(failed,6_000);
        try{worker.postMessage(input);}catch{failed();}
      });
    }finally{
      if(timer)clearTimeout(timer);
      worker.off('message',message);worker.off('error',failed);worker.off('exit',failed);
      if(broken||this.closed||++this.jobs>=16) {
        await worker.terminate().catch(()=>{});if(this.worker===worker)this.worker=undefined;
      }else worker.unref();
    }
  }
  private enqueue(key:string,input:ScreenJob,cache:boolean) {
    if(this.closed)return Promise.resolve(null);
    if(cache&&this.cache.has(key)) {
      const result=this.cache.get(key)!;this.cache.delete(key);this.cache.set(key,result);
      return Promise.resolve(result);
    }
    if(this.pending.has(key))return this.pending.get(key)!;
    if(this.pending.size>=maxPending)return Promise.resolve(null);
    let resolve!:(result:ScreenJobResult|null)=>void;
    const promise=new Promise<ScreenJobResult|null>(r=>{resolve=r;});
    this.pending.set(key,promise);this.queue.push({key,input,cache,expiresAt:Date.now()+6000,resolve});void this.drain();
    return promise;
  }
  private async group(item:QuoteItem,group:ScreenGroupPlan,row:ReturnType<typeof variants>[number],settings:ScreenPrintingSettings,bookKey:string) {
    const layers=group.layerIndices.map(i=>row.project.layers[i]);
    if(layers.some(l=>!l))return manual('Не удалось проверить состав макета.');
    // Limit native decoder allocations independently of the 512px proxy.
    let totalPx=0;const statKeys:unknown[]=[];let opaqueUploadProof:UploadOpacityProof|undefined;
    for(const l of layers)if(l.type==='image') {
      if(!l.file||!l.srcWidthPx||!l.srcHeightPx)return manual('Не удалось проверить исходное изображение.');
      try {
        const full=path.join(this.db.uploadsDir,l.file);
        const stat=fs.lstatSync(full);
        if(!stat.isFile()||stat.size>MAX_PRINT_UPLOAD_BYTES)return manual('Исходное изображение недоступно для анализа.');
        // Strict proxy keeps only a bounded decoded image cache. Count repeat
        // decodes conservatively even when the file is referenced by many layers.
        totalPx+=l.srcWidthPx*l.srcHeightPx;
        statKeys.push([l.file,stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs]);
        // Only a single eligible image group can consume this witness.
        if(layers.length===1&&l.file.endsWith('.webp')){
          opaqueUploadProof=matchingUploadOpacityProof(this.db.getUploadOpacityProof(l.file),l.file,l.srcWidthPx,l.srcHeightPx,stat.size);
        }
      }catch{return manual('Исходное изображение не найдено.');}
    }
    if(totalPx>maxSourcePixels)return manual('Слишком большой объём исходных изображений для автоматического анализа. Уменьшите суммарный размер макета или сохраните ссылку для менеджера.');
    let geometryKey:string;
    try{geometryKey=groupGeometry(row.product,row.project,{...group,colorEffects:undefined},layers);}
    catch{return manual('Не удалось проверить точную обрезку макета.');}
    const customFonts=layers.some(l=>l.typography&&CUSTOM_FONT_ID.test(l.typography.font));
    const fontManifest=customFonts?this.db.getSetting('custom-typography-fonts-v1'):null;
    // The property is server-only and changes the analysis cache identity.
    // Absence retains the canonical older key; physical designKey is unchanged.
    const proofKey=opaqueUploadProof?[opaqueUploadProof.revision,opaqueUploadProof.sha256,opaqueUploadProof.byteLength,opaqueUploadProof.widthPx,opaqueUploadProof.heightPx]:undefined;
    const key=checksum(JSON.stringify([bookKey,geometryKey,statKeys,fontManifest,...(proofKey?[proofKey]:[])]));
    const input:ScreenJob={dataDir:this.db.dataDir,uploadsDir:this.db.uploadsDir,fontManifest,
      product:{...row.product,pieces:row.product.pieces.filter(p=>p.id===group.pieceId)},project:{...row.project,layers},
      plan:{...group,layerIndices:layers.map((_,i)=>i),layerIds:layers.map(l=>l.id)},geometryKey,
      ...(opaqueUploadProof?{opaqueUploadProof}:{}),
      options:{fabricHex:item.project.color,maxForms:settings.maxForms,book:settings.book,technology:group.technology}};
    const result=await this.enqueue(key,input,!customFonts);
    if(!result)return workerUnavailable();
    // The source raster does not depend on scoped treatment. Reuse its bounded
    // analysis cache, but derive an independent production identity including
    // the exact selected effect modes and regions.
    group.designKey=group.colorEffects?.length?checksum(JSON.stringify([result.designKey,normalizedColorEffects(group.colorEffects)])):result.designKey;
    group.hasVisibleArtwork=result.visible;
    return result.analysis;
  }

  private palettePlan(item:QuoteItem,settings:ScreenPrintingSettings,index?:number){
    const project:Project={...item.project,quantity:1,
      ...(item.project.sizeQuantities?{sizeQuantities:{[item.project.size]:1}}:{}),
      ...(index!==undefined?{layers:item.project.layers.map((l,i)=>i===index?l:{...l,visible:false})}:{})};
    const rows=variants(item.product,project).filter(r=>r.count>0);
    const row=rows.find(r=>r.project.size===project.size)??rows[0];
    const planning=planScreenGroups(item.product,project,settings,{mergeNearby:false,individualPalettes:true});
    return {project,row,groups:planning.groups};
  }
  /** Optional, one-layer preview even before entering a quantity. The real
   * order calculation remains unchanged and proof is required for every size. */
  async palette(product:Product,project:Project,index:number,settings=getScreenSettings(this.db)):Promise<ScreenLayerPalette|null>{
    const l=project.layers[index];
    if(!l?.visible||!isScreenLayer(project,l)||!screenEnabledFor(product,settings))return null;
    const item={id:project.id,product,project},plan=this.palettePlan(item,settings,index);
    const row=plan.row,group=plan.groups.find(g=>g.layerIndices.length===1&&g.layerIndices[0]===index&&g.size===row?.project.size);
    if(!row||!group)return null;
    const analysis=await this.group(item,group,row,settings,checksum(JSON.stringify([settings.book,settings.maxForms])));
    return group.hasVisibleArtwork===true?{layerId:l.id,layerIndex:index,analysis}:null;
  }
  async prices(items:QuoteItem[],pricing:Pricing,settings?:ScreenPrintingSettings,includePalettes=true):Promise<Map<string,PriceResponse>> {
    const output=new Map<string,PriceResponse>();
    const screen=items.filter(item=>isScreenProject(item.product,item.project));
    for(const item of items)if(!isScreenProject(item.product,item.project))output.set(item.id,calcPrice({...item,pricing,project:item.project.layers.some(l=>l.application!==undefined)?{...item.project,technique:printTechniqueName(item.product)}:item.project}));
    if(!screen.length)return output;
    settings??=getScreenSettings(this.db);
    const prepared:{id:string;product:Product;project:Project;planning:ScreenGroupPlanning;rows:ReturnType<typeof variants>;dtf:PriceResponse|null}[]=[];
    let groupCount=0;
    for(const item of screen) {
      const rows=variants(item.product,item.project).filter(r=>r.count>0);
      screenWorkBudget(item.project);
      const planning=planScreenGroups(item.product,item.project,settings);
      groupCount+=planning.groups.length;
      prepared.push({...item,planning,rows,dtf:mixedDtfPrice(item.product,item.project,pricing)??null});
    }
    const bookKey=checksum(JSON.stringify([settings.book,settings.maxForms]));
    const deadline=Date.now()+10_000;
    const analyse=async(item:typeof prepared[number],group:ScreenGroupPlan)=>{
      const row=item.rows.find(r=>r.project.size===group.size);
      if(!screenEnabledFor(item.product,settings!))group.analysis=manual('Шелкография для этого изделия пока недоступна.');
      else if(!row)group.analysis=manual('Не удалось проверить размер изделия.');
      else if(groupCount>maxGroups)group.analysis=manual('Слишком много групп нанесения для автоматического анализа. Разделите заказ или сохраните ссылку для менеджера.');
      else if(Date.now()>deadline)group.analysis=workerUnavailable();
      else group.analysis=await this.group(item,group,row,settings!,bookKey);
    };
    for(const item of prepared)for(const group of item.planning.groups)await analyse(item,group);
    let chosen=prepared.slice();
    let result=calcScreenOrder(chosen,pricing,settings);
    // Nearby but disjoint artwork may need fewer forms when printed separately.
    // For ordinary small layouts compare the independent overlap atoms against
    // merged groups; never split a true overlap or exceed the analysis budget.
    let alternativeBudget=6;
    for(let i=0;i<prepared.length&&Date.now()<deadline&&alternativeBudget>0;i++) {
      const item=chosen[i];
      if(!screenEnabledFor(item.product,settings)||!settings.book.length||groupCount>maxGroups||!item.planning.groups.some(g=>g.layerIndices.length>1))continue;
      const planning=planScreenGroups(item.product,item.project,settings,{mergeNearby:false});
      if(planning.groups.length<=item.planning.groups.length||planning.groups.length>alternativeBudget)continue;
      const candidate={...item,planning};
      for(const group of planning.groups) {
        const old=item.planning.groups.find(g=>g.size===group.size&&g.pieceId===group.pieceId&&
          g.layerIndices.length===group.layerIndices.length&&g.layerIndices.every((id,k)=>id===group.layerIndices[k]));
        if(old){group.analysis=old.analysis;group.designKey=old.designKey;group.hasVisibleArtwork=old.hasVisibleArtwork;}
        else {alternativeBudget--;await analyse(candidate,group);}
      }
      const alternatives=chosen.slice();alternatives[i]=candidate;
      const compared=calcScreenOrder(alternatives,pricing,settings);
      const before=[...result].filter(([,p])=>p.price),after=[...compared].filter(([,p])=>p.price);
      const preserve=before.every(([id])=>!!compared.get(id)?.price);
      const total=(rows:typeof before)=>rows.reduce((sum,[,p])=>sum+Math.round((p.price?.printTotal??0)*100),0);
      if(preserve&&(after.length>before.length||(after.length===before.length&&total(after)<total(before)))) {
        chosen=alternatives;result=compared;
      }
    }
    let paletteBudget=8,recoveredAuthoritativeGroup=false;
    const palettesByItem=new Map<string,ScreenLayerPalette[]>();
    for(const item of chosen){
      const price=result.get(item.id)!;
      if(!includePalettes||!screenEnabledFor(item.product,settings))continue;
      const palettes:ScreenLayerPalette[]=[],indices=item.project.layers.flatMap((layer,i)=>layer.visible&&isScreenLayer(item.project,layer)?[i]:[]);
      let plan:ReturnType<ScreenQuoteEngine['palettePlan']>|undefined;
      for(const index of indices){
        const layer=item.project.layers[index];
        const existing=price.screenGroups?.find(g=>g.size===item.project.size&&g.layerIndices.length===1&&g.layerIndices[0]===index);
        if(existing?.hasVisibleArtwork===true&&existing.analysis){palettes.push({layerId:layer.id,layerIndex:index,analysis:existing.analysis});continue;}
        if(paletteBudget<=0||Date.now()>deadline||groupCount>maxGroups)continue;
        // A temporary worker failure can leave the priced group empty, then
        // the optional one-layer palette render succeeds moments later.
        // Retry the EXACT authoritative selected-size singleton instead of
        // doing a separate preview and returning a contradictory manual quote.
        // Never substitute a palette from a different size, clipped shape,
        // overlapping group or content/ink/effect scheme. No extra job: use
        // the existing optional palette budget and the normal source checks.
        const failed=item.planning.groups.find(g=>g.size===item.project.size&&g.layerIndices.length===1&&g.layerIndices[0]===index&&
          g.hasVisibleArtwork===undefined&&g.analysis?.status==='manual'&&!g.analysis.inks.length&&g.analysis.workerUnavailable===true);
        const exactRow=failed?item.rows.find(r=>r.project.size===failed.size):undefined;
        if(failed&&exactRow){
          paletteBudget--;
          const analysis=await this.group(item,failed,exactRow,settings,bookKey);
          failed.analysis=analysis;
          if(failed.hasVisibleArtwork!==undefined){
            recoveredAuthoritativeGroup=true;
            if(failed.hasVisibleArtwork===true)palettes.push({layerId:layer.id,layerIndex:index,analysis});
          }
          continue;
        }
        plan??=this.palettePlan(item,settings);
        const row=plan.row,group=plan.groups.find(g=>g.layerIndices.length===1&&g.layerIndices[0]===index&&g.size===row?.project.size);
        if(!row||!group)continue;
        paletteBudget--;
        const analysis=await this.group(item,group,row,settings,bookKey);
        if(group.hasVisibleArtwork===true)palettes.push({layerId:layer.id,layerIndex:index,analysis});
      }
      if(palettes.length)palettesByItem.set(item.id,palettes);
    }
    // A real retry is an ordinary server-certified analysis. Recompute the
    // entire chosen order once so shared-run pricing, physical limits and
    // all existing problem/visibility/technology guards stay authoritative.
    if(recoveredAuthoritativeGroup)result=calcScreenOrder(chosen,pricing,settings);
    for(const [id,palettes] of palettesByItem){const price=result.get(id);if(price)price.screenPalettes=palettes;}
    for(const [id,price] of result)output.set(id,price);
    return output;
  }
  async price(product:Product,project:Project,pricing:Pricing,settings?:ScreenPrintingSettings,includePalettes=true) {
    if(!isScreenProject(product,project))return calcPrice({product,project:project.layers.some(l=>l.application!==undefined)?{...project,technique:printTechniqueName(product)}:project,pricing});
    return (await this.prices([{id:project.id,product,project}],pricing,settings,includePalettes)).get(project.id)!;
  }
}
