import {createHash} from 'node:crypto';
import JSZip from 'jszip';
import {HttpError} from './guards';

export const MAX_BROWSER_ARCHIVE_BYTES=256*1024*1024;
const MAX_ENTRIES=10_000;
const CACHE_TTL_MS=15*60_000;
type ArchiveSource={zip:Buffer;warnings:string[]};
export interface ArchiveItem {path:string;kind:'folder'|'file';size?:number}
type ZipEntry=JSZip.JSZipObject;
const tooLarge=()=>new HttpError(413,'Архив слишком большой для просмотра папок.');
export const staleArchive=()=>new HttpError(409,'Список файлов устарел. Откройте ссылку из Telegram заново.');

export function validArchivePath(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.length<=1024&&
    !/[\\\x00-\x1f\x7f]/.test(value)&&value.split('/').length<=16&&
    value.split('/').every(part=>part!==''&&part!=='.'&&part!=='..');
}
export interface BrowserArchive {
  revision:string;
  bytes:Buffer;
  warnings:string[];
  items:ArchiveItem[];
  files:Map<string,{entry:ZipEntry;size:number}>;
}
export async function inspectOrderArchive(source:ArchiveSource):Promise<BrowserArchive> {
  if(!Buffer.isBuffer(source.zip)||source.zip.length>MAX_BROWSER_ARCHIVE_BYTES)throw tooLarge();
  // Only ZIPs created by the application's production exporter, not uploaded
  // archives. Validate exact relative names and actual uncompressed sizes
  // before making any entry accessible or decompressing a file.
  const zip=await JSZip.loadAsync(source.zip);
  const items=new Map<string,ArchiveItem>();
  const files=new Map<string,{entry:ZipEntry;size:number}>();
  let total=0;
  const folder=(name:string)=>{
    if(!validArchivePath(name)||items.get(name)?.kind==='file')throw new HttpError(422,'Недопустимый путь в архиве.');
    if(!items.has(name))items.set(name,{path:name,kind:'folder'});
  };
  if(Object.keys(zip.files).length>MAX_ENTRIES)throw tooLarge();
  for(const entry of Object.values(zip.files)){
    const name=entry.dir?entry.name.replace(/\/$/,''):entry.name;
    if(!validArchivePath(name)||(!entry.dir&&entry.unsafeOriginalName!==undefined&&entry.unsafeOriginalName!==entry.name))
      throw new HttpError(422,'Недопустимый путь в архиве.');
    const parts=name.split('/');
    for(let i=1;i<parts.length;i++)folder(parts.slice(0,i).join('/'));
    if(entry.dir)folder(name);
    else{
      if(items.has(name))throw new HttpError(422,'Конфликт имён файлов в архиве.');
      const size=(entry as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize;
      if(typeof size!=='number'||!Number.isSafeInteger(size)||size<0)throw new HttpError(422,'Не удалось определить размер файла.');
      total+=size;
      if(total>MAX_BROWSER_ARCHIVE_BYTES)throw tooLarge();
      items.set(name,{path:name,kind:'file',size});
      files.set(name,{entry,size});
    }
    if(items.size>MAX_ENTRIES)throw tooLarge();
  }
  return {revision:createHash('sha256').update(source.zip).digest('hex'),bytes:source.zip,warnings:source.warnings,items:[...items.values()],files};
}
export function archiveAttachment(name:string){
  const basename=name.split('/').at(-1)!;
  // ASCII fallback and RFC 5987 filename. No user-derived headers are
  // emitted until the exact entry is validated, and no CR/LF is admitted.
  const ascii=basename.replace(/[^A-Za-z0-9._-]/g,'_')||'file';
  const encoded=encodeURIComponent(basename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return 'attachment; filename="'+ascii+'"; filename*=UTF-8\'\''+encoded;
}

// One bounded private cache, shared by valid ZIP grants to the same order.
// It stores exactly the production ZIP viewed, never raw capability tokens,
// and keeps no public files on disk. A revision prevents downloading from a
// regenerated/different archive while the user is looking at an old list.
export class OrderArchiveBrowser {
  private cache=new Map<number,{archive:BrowserArchive;until:number}>();
  private pending=new Map<number,Promise<BrowserArchive>>();
  private closed=false;
  private timer=setInterval(()=>this.purge(),60_000).unref();
  private purge(){
    const now=Date.now();
    for(const [id,value] of this.cache)if(value.until<=now)this.cache.delete(id);
  }
  private total(){return [...this.cache.values()].reduce((sum,v)=>sum+v.archive.bytes.length,0);}
  get(id:number,revision?:string):BrowserArchive|undefined{
    this.purge();
    const value=this.cache.get(id);
    if(!value||(revision!==undefined&&revision!==value.archive.revision))return;
    this.cache.delete(id);this.cache.set(id,{...value,until:Date.now()+CACHE_TTL_MS});
    return value.archive;
  }
  existing(id:number){return this.get(id)??this.pending.get(id);}
  async load(id:number,generate:()=>Promise<ArchiveSource>,stillValid:()=>boolean):Promise<BrowserArchive>{
    if(this.closed||!stillValid())throw new HttpError(404,'Заявка или ссылка недоступна.');
    const existing=this.existing(id);
    if(existing){
      const archive=await existing;
      if(this.closed||!stillValid())throw new HttpError(404,'Заявка или ссылка недоступна.');
      return archive;
    }
    if(this.pending.size>=1)throw new HttpError(429,'Сервер подготавливает архив. Повторите через минуту.');
    // Avoid holding more than half the cache while beginning a new big export.
    while(this.total()>MAX_BROWSER_ARCHIVE_BYTES/2)this.cache.delete(this.cache.keys().next().value!);
    const task=(async()=>{
      const archive=await inspectOrderArchive(await generate());
      if(this.closed||!stillValid())throw new HttpError(404,'Заявка или ссылка недоступна.');
      while(this.cache.size>=2||this.total()+archive.bytes.length>MAX_BROWSER_ARCHIVE_BYTES)
        this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(id,{archive,until:Date.now()+CACHE_TTL_MS});
      return archive;
    })();
    this.pending.set(id,task);
    try{return await task;}finally{this.pending.delete(id);}
  }
  delete(id:number){this.cache.delete(id);}
  close(){this.closed=true;clearInterval(this.timer);this.cache.clear();}
}
