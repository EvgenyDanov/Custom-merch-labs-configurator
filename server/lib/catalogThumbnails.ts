import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Product, Piece } from '../../shared/types';
import { stockColors } from '../../shared/productOptions';
import { HttpError } from './guards';

export type ThumbnailProduct=Pick<Product,'productMode'|'glbBindings'|'glbRotateY'> & {
  options?: Product['options'];
  pieces:Pick<Piece,'id'|'name'|'glbKey'|'side'>[];
};
export interface ThumbnailInput {file:string;product:ThumbnailProduct;color:string}
interface Entry {productId:string; bytes:Buffer|null; until:number}
interface Job {key:string;productId:string;version:number;input:ThumbnailInput;resolve:(value:Buffer|null)=>void}
const modelUrl=/^\/uploads\/[a-f0-9-]{36}\.glb$/i;
const maxEntries=128, maxBytes=12*1024*1024, maxPending=32, maxPng=256*1024;

/** Один worker обслуживает промахи кэша последовательно.
 * LRU ограничивает память; короткий отрицательный кэш не даёт бесконечно
 * пересчитывать опубликованные модели, для которых безопасный рендер невозможен. */
export class CatalogThumbnails {
  private cache=new Map<string,Entry>();
  private bytes=0;
  private pending=new Map<string,Promise<Buffer|null>>();
  private queue:Job[]=[];
  private running=false;
  private closed=false;
  private worker?:Worker;
  private workerJobs=0;

  constructor(private uploadsDir:string,private isCurrent:(id:string,version:number)=>boolean) {}

  get(p:Product):Promise<Buffer|null> {
    if(this.closed || p.status!=='published' || p.version<1 || !p.glbUrl || !modelUrl.test(p.glbUrl) || !this.isCurrent(p.id,p.version))return Promise.resolve(null);
    const color=stockColors(p,p.options?.[0]?.id)[0]?.hex ?? '#ffffff';
    const key=`${p.id}:${p.version}:${p.glbUrl}:${color}`;
    const entry=this.cache.get(key);
    if(entry) {
      this.drop(key);
      if(entry.until>Date.now()) {
        this.put(key,entry);
        return Promise.resolve(entry.bytes);
      }
    }
    const waiting=this.pending.get(key);
    if(waiting)return waiting;
    if(this.pending.size>=maxPending)
      return Promise.reject(new HttpError(429,'Каталог готовит миниатюры. Повторите запрос позже.'));
    let resolve!:(value:Buffer|null)=>void;
    const promise=new Promise<Buffer|null>(r=>{resolve=r;});
    this.pending.set(key,promise);
    // Снимок для worker содержит только то, что нужно рендеру; большие SVG-контуры
    // и коммерческие поля в очередь не копируются.
    const input:ThumbnailInput={
      file:path.join(this.uploadsDir,path.basename(p.glbUrl)),
      color,
      product:{productMode:p.productMode,glbBindings:p.glbBindings,glbRotateY:p.glbRotateY,
        ...(p.options?.[0]?.visual?{options:[p.options[0]]}:{}),
        pieces:p.pieces.map(({id,name,glbKey,side})=>({id,name,glbKey,side}))},
    };
    this.queue.push({key,productId:p.id,version:p.version,input,resolve});
    void this.drain();
    return promise;
  }

  invalidate(productId:string) {
    for(const [key,entry] of this.cache) if(entry.productId===productId)this.drop(key);
  }

  close() {
    this.closed=true;
    this.worker?.terminate().catch(()=>{});
    for(const job of this.queue) {this.pending.delete(job.key);job.resolve(null);}
    this.queue=[];
    this.cache.clear();
    this.bytes=0;
  }

  private drop(key:string) {
    const old=this.cache.get(key);
    if(!old)return;
    this.cache.delete(key);
    this.bytes-=old.bytes?.length??0;
  }

  private put(key:string,entry:Entry) {
    this.drop(key);
    this.cache.set(key,entry);
    this.bytes+=entry.bytes?.length??0;
    while(this.cache.size>maxEntries || this.bytes>maxBytes)this.drop(this.cache.keys().next().value!);
  }

  private async drain() {
    if(this.running || this.closed)return;
    this.running=true;
    try {
      while(!this.closed && this.queue.length) {
        const job=this.queue.shift()!;
        let png:Buffer|null=null;
        try {
          if(this.isCurrent(job.productId,job.version)) {
            png=await this.render(job.input);
            if(!this.closed && this.isCurrent(job.productId,job.version))
              this.put(job.key,{productId:job.productId,bytes:png,until:png?Number.POSITIVE_INFINITY:Date.now()+5*60_000});
            else png=null;
          }
        } catch {png=null;}
        finally {this.pending.delete(job.key);job.resolve(png);}
      }
    } finally {this.running=false;}
  }

  private getWorker() {
    if(this.worker)return this.worker;
    // tsx уже является обязательной runtime-зависимостью приложения.
    const worker=new Worker(new URL('./catalogThumbnailWorker.ts',import.meta.url),{
      execArgv:['--import','tsx'],resourceLimits:{maxOldGenerationSizeMb:160,stackSizeMb:4},
    });
    this.worker=worker;
    this.workerJobs=0;
    // Ошибка без активного запроса не должна завершить основной сервер.
    worker.on('error',()=>{});
    worker.on('exit',()=>{if(this.worker===worker)this.worker=undefined;});
    worker.unref();
    return worker;
  }

  private async render(input:ThumbnailInput):Promise<Buffer|null> {
    const worker=this.getWorker();
    worker.ref();
    let timer:ReturnType<typeof setTimeout>|undefined;
    let broken=false;
    let complete!:(png:Buffer|null)=>void;
    const message=(value:unknown)=>{
      if(value instanceof Uint8Array && value.byteLength<=maxPng &&
        value[0]===0x89 && value[1]===0x50 && value[2]===0x4e && value[3]===0x47)
        complete(Buffer.from(value));
      else complete(null);
    };
    const failed=()=>{broken=true;complete(null);};
    try {
      return await new Promise<Buffer|null>(resolve=>{
        complete=resolve;
        timer=setTimeout(failed,8_000);
        worker.once('message',message);
        worker.once('error',failed);
        worker.once('exit',failed);
        try {worker.postMessage(input);} catch {failed();}
      });
    } finally {
      if(timer)clearTimeout(timer);
      worker.off('message',message);
      worker.off('error',failed);
      worker.off('exit',failed);
      if(broken || this.closed || ++this.workerJobs>=32) {
        // Не начинаем следующий рендер, пока зависший/перегруженный worker не завершён.
        await worker.terminate().catch(()=>{});
        if(this.worker===worker)this.worker=undefined;
      } else worker.unref();
    }
  }
}
