import { MIXED_APPLICATION_OVERLAP, isScreenLayer, printApplicationConflict } from '../../shared/printApplications';
import { FOIL_COLOR_CONFLICT } from '../../shared/screenSettings';
import { supportsScreenPrinting } from '../../shared/productMode';
import { screenGroupsReady, retainScopedClearMarkers } from './screenPrintingClient';
import type { MultiOrderDraftResponse, MultiOrderLine, MultiOrderTotals, PriceResponse, Product, Project } from '../../shared/types';

export type ConfigState=Pick<Project,'optionId'|'colorwayId'|'colorwayCustomHex'|'color'|'supplierColor'|'size'|'technique'|'quantity'|'sizeQuantities'|'layers'|'screenPrinting'>;
export type DesignSnapshot=Pick<ConfigState,'layers'|'color'|'optionId'|'colorwayId'|'colorwayCustomHex'|'supplierColor'|'screenPrinting'> & Partial<Pick<ConfigState,'technique'>>;
/** Undo/redo must clear optional selection fields missing from an older
 * snapshot, rather than inheriting the latest custom color. */
export function restoreDesignSnapshot(state:ConfigState,next:DesignSnapshot) {
  Object.assign(state,structuredClone(next));
  state.colorwayId=next.colorwayId;
  state.colorwayCustomHex=next.colorwayCustomHex;
  state.screenPrinting=next.screenPrinting?structuredClone(next.screenPrinting):undefined;
}


export interface LocalOrderLine {
  id:string;
  product:Product; // original, unsized, pinned product version
  state:ConfigState;
  price:PriceResponse|null;
  stamp:number;
  sourceProjectId?:string;
  sourceLineId?:string;
  savedProject?:Project;
  labels:Array<[string,string]>;
  edits:DesignSnapshot[];
  cursor:number;
  selectedId?:string|null;
  activePieceId?:string|null;
  zoom?:number;
  panel?:string;
}
export interface DraftLineRequest {
  id:string;
  project:{productId:string;productVersion:number}&Omit<ConfigState,'colorwayCustomHex'>&{colorwayCustomHex?:string|null};
  sourceProjectId?:string;
  sourceLineId?:string;
}
const screenLine=(line:LocalOrderLine)=>(line.state.technique==='Шелкография'||line.state.layers.some(l=>l.application?.technique==='screen'))&&(supportsScreenPrinting(line.product)||!!line.state.screenPrinting);
export interface DraftRequest { items:DraftLineRequest[]; revision?:number }
export type DraftTransport=(id:string|undefined,request:DraftRequest)=>Promise<MultiOrderDraftResponse>;

export function stateFromProject(project:Project):ConfigState {
  const {color,supplierColor,optionId,colorwayId,colorwayCustomHex,size,technique,quantity,sizeQuantities,layers,screenPrinting}=project;
  return structuredClone({color,supplierColor,optionId,...(colorwayId?{colorwayId}:{}),...(colorwayCustomHex?{colorwayCustomHex}:{}),size,technique,quantity,sizeQuantities,layers,...(screenPrinting?{screenPrinting}:{})});
}
export function lineFromResponse(line:MultiOrderLine):LocalOrderLine {
  return {id:line.id,product:line.product,state:stateFromProject(line.project),price:line.price,stamp:0,savedProject:line.project,
    labels:line.project.layers.flatMap(l=>l.file?[[l.file,'Изображение'] as [string,string]]:[]),edits:[],cursor:-1};
}
export function lineProblem(line:LocalOrderLine,catalog?:readonly {id:string;familyId?:string}[]):string|undefined {
  if(line.state.quantity<=0)return 'Укажите количество изделий.';
  if(!line.state.layers.some(layer=>layer.visible))return 'Добавьте видимый принт.';
  if(screenLine(line)&&(!line.state.layers.length||line.state.layers.some(l=>l.visible&&isScreenLayer(line.state,l)))){
    const conflict=printApplicationConflict(line.state,catalog);if(conflict)return conflict;
    const foilProblem=line.price?.problems.find(p=>p.includes(FOIL_COLOR_CONFLICT));if(foilProblem)return foilProblem;
    const sizes=line.state.sizeQuantities?Object.entries(line.state.sizeQuantities).filter(([,n])=>n>0).map(([name])=>name):[line.state.size];
    if(!screenGroupsReady(line.price?.screenGroups,sizes,line.state.layers.some(l=>!!l.application)))return 'Дождитесь проверки видимых нанесений для шелкографии или скорректируйте макет.';
  }
  if(screenLine(line)&&line.state.layers.some(l=>l.visible&&!isScreenLayer(line.state,l))){
    const sizes=line.state.sizeQuantities?Object.entries(line.state.sizeQuantities).filter(([,n])=>n>0).map(([name])=>name):[line.state.size];
    if(!sizes.every(size=>line.price?.dtfGroups?.some(g=>g.size===size)))return 'Нет видимых принтов ДТФ для некоторых размеров. Переместите принты в зону нанесения.';
  }
  const overlap=line.price?.problems.find(p=>p.includes(MIXED_APPLICATION_OVERLAP));if(overlap)return overlap;
  if(line.price?.screenGroups || line.price?.dtfGroups) {
    const groups=[...(line.price.screenGroups??[]),...(line.price.dtfGroups??[])];
    const sizes=line.state.sizeQuantities?Object.entries(line.state.sizeQuantities).filter(([,n])=>n>0).map(([name])=>name):[line.state.size];
    if(!groups.length)return 'Нет принта, попадающего в область нанесения.';
    const missing=sizes.find(size=>!groups.some(group=>group.size===size));
    if(missing)return 'Проверьте нанесение для размера «'+missing+'».';
  }
}

/** A single revision-aware save queue; edits during a request become the next snapshot, not racing PUTs. */
export class MultiOrderSession {
  id?:string;
  revision=0;
  generation=0;
  savedGeneration=-1;
  totals:MultiOrderTotals|null=null;
  error='';
  conflict=false;
  staleSelection=false;
  saving:Promise<MultiOrderDraftResponse>|null=null;
  lastResponse?:MultiOrderDraftResponse;
  constructor(public items:LocalOrderLine[],public activeId:string,private notify:()=>void,previous?:MultiOrderDraftResponse) {
    if(previous) {
      this.id=previous.id;
      this.revision=previous.revision;
      this.savedGeneration=0;
      this.totals=previous.totals;
      this.lastResponse=previous;
    }
  }
  get active(){return this.items.find(line=>line.id===this.activeId)}
  get dirty(){return !this.id||this.generation!==this.savedGeneration}
  touch(line?:LocalOrderLine) {
    this.generation++;
    if(line){line.stamp++;line.price=null;}
    // Shared screen form runs may change rates/setup for other positions as
    // well. Never display their old numbers while a new combined quote is pending.
    for(const other of this.items)if(screenLine(other))other.price=null;
    this.totals=null;
    if(!this.conflict&&!this.staleSelection)this.error='';
  }
  async flush(transport:DraftTransport):Promise<MultiOrderDraftResponse> {
    if(this.conflict||this.staleSelection)throw new Error(this.error||'Заказ изменился. Обновите сохранённую версию или каталог.');
    if(this.saving)return this.saving;
    if(!this.dirty&&this.lastResponse)return this.lastResponse;
    this.error='';
    const task=this.run(transport);
    this.saving=task;
    this.notify();
    try{return await task;}
    catch(error) {
      const status=error && typeof error==='object' && 'status' in error ? error.status : undefined;
      this.error=error instanceof Error?error.message:'Не удалось сохранить заказ.';
      // A stale revision must never be retried silently with another revision and overwrite data.
      this.conflict=status===409 && !!this.id;
      this.staleSelection=status===409 && !this.id;
      throw error;
    }finally{
      if(this.saving===task)this.saving=null;
      this.notify();
    }
  }
  private async run(transport:DraftTransport):Promise<MultiOrderDraftResponse> {
    do {
      const generation=this.generation;
      const stamps=new Map(this.items.map(line=>[line.id,line.stamp]));
      const request:DraftRequest={items:this.items.map(line=>{
        const project=structuredClone({productId:line.product.id,productVersion:line.product.version,...line.state});
        // Preserve explicit clear markers through undo on each independent line.
        // Old projects that have never had scoped effects retain their legacy shape.
        retainScopedClearMarkers(project.layers,[...(line.savedProject?.layers??[]),...line.edits.flatMap(edit=>edit.layers)],project);
        return {id:line.id,project:{...project,...(project.colorwayId?{colorwayCustomHex:project.colorwayCustomHex??null}:{})},...(line.sourceProjectId?{sourceProjectId:line.sourceProjectId}:{}),...(line.sourceLineId?{sourceLineId:line.sourceLineId}:{})};
      }),...(this.id?{revision:this.revision}:{})};
      const response=await transport(this.id,request);
      this.id=response.id;this.revision=response.revision;this.lastResponse=response;
      this.savedGeneration=generation;
      for(const saved of response.items) {
        const line=this.items.find(item=>item.id===saved.id);
        if(!line)continue;
        // The server accepted this line; future PUTs identify it directly, not by source.
        line.sourceLineId=undefined;line.sourceProjectId=undefined;line.savedProject=saved.project;
        if(stamps.get(line.id)!==line.stamp) {
          if(line.product.version!==saved.product.version)throw Object.assign(new Error('Изделие изменилось в каталоге во время сохранения. Загрузите сохранённую версию.'),{status:409});
          continue;
        }
        line.price=this.generation!==generation&&screenLine(line)?null:saved.price;
        // A newly added card may have been republished after the catalog opened. If there
        // were no concurrent local edits, safely adopt the actual published version.
        if(saved.product.version!==line.product.version) {
          line.product=saved.product;line.state=stateFromProject(saved.project);
          line.edits=[];line.cursor=-1;line.selectedId=null;line.activePieceId=null;
        }else line.product=saved.product;
      }
      this.totals=this.generation===generation?response.totals:null;
      this.notify();
    }while(this.dirty);
    return this.lastResponse!;
  }
}
