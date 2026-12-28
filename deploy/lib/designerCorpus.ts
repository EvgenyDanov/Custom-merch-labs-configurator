/**
 * Explicit offline paired-artwork corpus. No directory discovery or implicit
 * extraction of channels; only files named in a trusted, locally curated manifest.
 * All coverage arrays are physical film coverage (0 empty, 255 full).
 */
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

export type DesignerProvenance = 'designer-approved' | 'studio-generated' | 'unverified';
export type DesignerTechnology = 'plastisol' | 'water' | 'discharge';
export type DesignerRole = 'ink' | 'underbase' | 'underbase-white' | 'top-white' | 'process' | 'unknown' | 'special-effect';
export type DesignerMaskEncoding = 'black-on-white' | 'white-on-black' | 'alpha';
export interface DesignerMask { path: string; encoding: DesignerMaskEncoding; alphaBaked: boolean }
export interface DesignerForm {
  id: string;
  role: DesignerRole;
  /** Reference physical ink (not necessarily the RGB of source pixels). */
  referenceHex?: string;
  /** Representative RGB of the source artwork (not a measured ink swatch). */
  sourceHex?: string;
  mask?: DesignerMask;
}
export interface DesignerStudio {
  style: 'auto' | 'spot' | 'flat' | 'process';
  base: 'auto' | 'solid' | 'tonal' | 'none';
  limit: number;
  cut: number;
  extra: boolean;
  key: 'auto' | 'ink' | 'fabric';
}
export interface DesignerJob {
  id: string;
  family: string;
  source: string;
  provenance: DesignerProvenance;
  fabricHex: string;
  technology: DesignerTechnology;
  style: 'spot' | 'process';
  canvas: { width: number; height: number };
  /** Independently recorded decision only; no inference from the plate count. */
  expectedSuitability?: 'spot' | 'review';
  studio?: DesignerStudio;
  physicalForms: DesignerForm[];
}
export interface DesignerManifest { schemaVersion: 1; jobs: DesignerJob[] }
export interface LoadedDesignerForm { form: DesignerForm; coverage?: Uint8Array; maskSha256?: string }
export interface LoadedDesignerJob {
  job: DesignerJob;
  source: { width: number; height: number; rgba: Uint8ClampedArray };
  forms: LoadedDesignerForm[];
  sourceSha256: string;
}

export const DESIGNER_CORPUS_LIMITS = {
  manifestBytes: 1024 * 1024,
  fileBytes: 32 * 1024 * 1024,
  jobs: 64,
  forms: 32,
  imagePixels: 16_000_000,
  imageSide: 8192,
  jobRetainedBytes: 128 * 1024 * 1024,
  corpusRetainedBytes: 192 * 1024 * 1024,
} as const;

const fail = (at: string, reason: string): never => { throw new Error(`${at}: ${reason}`); };
function object(value: unknown, at: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(at, 'expected object');
  const obj = value as Record<string, unknown>;
  for (const key of required) if (!Object.hasOwn(obj, key)) fail(at, `missing ${key}`);
  for (const key of Object.keys(obj)) if (!required.includes(key) && !optional.includes(key)) fail(at, `unknown field ${key}`);
  return obj;
}
function member<T extends string>(value: unknown, at: string, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) return fail(at, `expected one of ${choices.join(', ')}`);
  return value as T;
}
function id(value: unknown, at: string): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(value)) return fail(at, 'invalid id');
  return value;
}
function hex(value: unknown, at: string): string {
  if (typeof value !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(value)) return fail(at, 'expected #RRGGBB');
  return value.toLowerCase();
}
function relativeFile(value: unknown, at: string): string {
  if (typeof value !== 'string' || !value || value.length > 1024 || /[\\:\u0000-\u001f\u007f]/.test(value)
      || value.split('/').some(part => !part || part === '.' || part === '..')) return fail(at, 'expected canonical relative path (slash-delimited)');
  return value;
}
function integer(value: unknown, at: string, lo: number, hi: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < lo || value > hi) return fail(at, `expected integer ${lo}..${hi}`);
  return value;
}
function boolean(value: unknown, at: string): boolean {
  if (typeof value !== 'boolean') return fail(at, 'expected explicit boolean');
  return value;
}
function dimensions(width: number, height: number, at: string): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
      || width > DESIGNER_CORPUS_LIMITS.imageSide || height > DESIGNER_CORPUS_LIMITS.imageSide
      || width * height > DESIGNER_CORPUS_LIMITS.imagePixels) fail(at, 'canvas exceeds image size budget');
}
function form(value: unknown, at: string): DesignerForm {
  const x = object(value, at, ['id', 'role'], ['referenceHex', 'sourceHex', 'mask']);
  const out: DesignerForm = {
    id: id(x.id, at+'.id'),
    role: member(x.role, at+'.role', ['ink','underbase','underbase-white','top-white','process','unknown','special-effect']),
  };
  if (Object.hasOwn(x,'referenceHex')) out.referenceHex = hex(x.referenceHex, at+'.referenceHex');
  if (Object.hasOwn(x,'sourceHex')) out.sourceHex = hex(x.sourceHex, at+'.sourceHex');
  if (Object.hasOwn(x,'mask')) {
    const m = object(x.mask, at+'.mask', ['path','encoding','alphaBaked']);
    out.mask = { path: relativeFile(m.path, at+'.mask.path'),
      encoding: member(m.encoding, at+'.mask.encoding', ['black-on-white','white-on-black','alpha']),
      alphaBaked: boolean(m.alphaBaked, at+'.mask.alphaBaked') };
  }
  return out;
}
function jobRetainedBytes(job: DesignerJob): number {
  return job.canvas.width * job.canvas.height * (4 + job.physicalForms.filter(f => f.mask).length);
}
function job(value: unknown, at: string): DesignerJob {
  const x = object(value, at, ['id','family','source','provenance','fabricHex','technology','style','canvas','physicalForms'], ['expectedSuitability','studio']);
  const c = object(x.canvas, at+'.canvas', ['width','height']);
  const width = integer(c.width, at+'.canvas.width', 1, DESIGNER_CORPUS_LIMITS.imageSide);
  const height = integer(c.height, at+'.canvas.height', 1, DESIGNER_CORPUS_LIMITS.imageSide);
  dimensions(width,height,at+'.canvas');
  const out: DesignerJob = {
    id: id(x.id, at+'.id'), family: id(x.family, at+'.family'),
    source: relativeFile(x.source, at+'.source'),
    provenance: member(x.provenance, at+'.provenance', ['designer-approved','studio-generated','unverified']),
    fabricHex: hex(x.fabricHex, at+'.fabricHex'),
    technology: member(x.technology, at+'.technology', ['plastisol','water','discharge']),
    style: member(x.style, at+'.style', ['spot','process']),
    canvas: {width,height},
    physicalForms: [],
  };
  if (Object.hasOwn(x,'expectedSuitability')) out.expectedSuitability = member(x.expectedSuitability, at+'.expectedSuitability', ['spot','review'] as const);
  if (Object.hasOwn(x,'studio')) {
    const s = object(x.studio, at+'.studio', ['style','base','limit','cut','extra','key']);
    out.studio = {
      style:member(s.style, at+'.studio.style',['auto','spot','flat','process']),
      base:member(s.base, at+'.studio.base',['auto','solid','tonal','none']),
      limit:integer(s.limit,at+'.studio.limit',1,7),
      cut:integer(s.cut,at+'.studio.cut',1,99),
      extra:boolean(s.extra,at+'.studio.extra'),
      key:member(s.key,at+'.studio.key',['auto','ink','fabric'])
    };
  }
  if (!Array.isArray(x.physicalForms) || x.physicalForms.length > DESIGNER_CORPUS_LIMITS.forms)
    return fail(at+'.physicalForms', 'invalid form list or form budget exceeded');
  out.physicalForms=x.physicalForms.map((v,i)=>form(v,`${at}.physicalForms[${i}]`));
  if (new Set(out.physicalForms.map(f=>f.id)).size !== out.physicalForms.length) fail(at+'.physicalForms','duplicate physical form id');
  if (!out.physicalForms.length && !(out.provenance==='unverified' || out.expectedSuitability==='review'))
    fail(at+'.physicalForms','explicit physical forms required for confirmed plate-reference jobs');
  if (out.style==='spot' && out.physicalForms.some(f => f.role==='process')) fail(at,'.process form requires process style');
  if (jobRetainedBytes(out)>DESIGNER_CORPUS_LIMITS.jobRetainedBytes) fail(at,'job retained-pixel budget exceeded');
  return out;
}

async function corpusRoot(corpusDir: string): Promise<string> {
  const root = await realpath(corpusDir);
  if (!(await stat(root)).isDirectory()) fail('corpusDir','not a directory');
  return root;
}
async function boundedRead(root: string, relative: string, limit: number, at: string): Promise<Buffer> {
  const resolved = await realpath(path.resolve(root,relativeFile(relative,at)));
  const rel = path.relative(root,resolved);
  if (!rel || path.isAbsolute(rel) || rel==='..' || rel.startsWith('..'+path.sep)) return fail(at,'path escapes corpus root');
  const info=await stat(resolved);
  if (!info.isFile() || info.size<1 || info.size>limit) return fail(at,'not a regular nonempty file within byte budget');
  // Open the canonical target; never scan neighboring directories or files.
  const bytes=await readFile(resolved);
  if (bytes.length!==info.size || bytes.length>limit) return fail(at,'size changed while reading or byte budget exceeded');
  return bytes;
}
export async function readDesignerCorpusManifest(corpusDir:string,manifestFile:string):Promise<DesignerManifest>{
  const root=await corpusRoot(corpusDir);
  const bytes=await boundedRead(root,manifestFile,DESIGNER_CORPUS_LIMITS.manifestBytes,'manifest');
  let value: unknown;
  try { value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)); } catch { return fail('manifest','invalid UTF-8 JSON'); }
  const m=object(value,'manifest',['schemaVersion','jobs']);
  if(m.schemaVersion!==1) return fail('manifest.schemaVersion','unsupported schema version');
  if(!Array.isArray(m.jobs) || m.jobs.length>DESIGNER_CORPUS_LIMITS.jobs) return fail('manifest.jobs','invalid job list or job budget exceeded');
  const jobs=m.jobs.map((v,i)=>job(v,`manifest.jobs[${i}]`));
  if(new Set(jobs.map(x=>x.id)).size!==jobs.length) fail('manifest.jobs','duplicate job id');
  return {schemaVersion:1,jobs};
}

// Header checks happen before the native decoder allocates a raster.
function preflight(bytes:Buffer,at:string,mask:boolean):{width:number;height:number;hasAlpha:boolean}{
  if(bytes.length>=33 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      && bytes.readUInt32BE(8)===13 && bytes.toString('ascii',12,16)==='IHDR'){
    const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
    dimensions(width,height,at);
    // Exact 8bit coverage only; lossy, 16-bit and animated masks are not guessed.
    if(mask && bytes[24]!==8) fail(at,'exact masks require an 8-bit PNG');
    // Reject animation even if the decoder would silently choose one frame.
    let hasAlpha = bytes[25]===4 || bytes[25]===6;
    for(let i=8;i+12<=bytes.length;){
      const size=bytes.readUInt32BE(i);
      if(size>bytes.length-i-12) fail(at,'truncated PNG chunk');
      const kind=bytes.toString('ascii',i+4,i+8);
      if(kind==='acTL') fail(at,'animated PNG unsupported');
      i+=size+12;
      if(kind==='tRNS') hasAlpha=true;
      if(kind==='IEND') return {width,height,hasAlpha};
    }
    return fail(at,'PNG lacks IEND');
  }
  if(mask) return fail(at,'exact masks must be PNG');
  if(bytes.length>=4 && bytes[0]===0xff && bytes[1]===0xd8){
    for(let p=2;p<bytes.length;){
      if(bytes[p++]!==0xff) break;
      while(bytes[p]===0xff)p++;
      const marker=bytes[p++];
      if(marker===0xd9||marker===0xda) break;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7)) continue;
      if(p+2>bytes.length) break;
      const len=bytes.readUInt16BE(p);
      if(len<2||p+len>bytes.length) break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
        if(len<8) break;
        const height=bytes.readUInt16BE(p+3),width=bytes.readUInt16BE(p+5);
        dimensions(width,height,at);
        return {width,height,hasAlpha:false};
      }
      p+=len;
    }
    return fail(at,'invalid JPEG header');
  }
  return fail(at,'source must be PNG or JPEG');
}
const sha256=(b:Buffer):string=>createHash('sha256').update(b).digest('hex');
async function raster(root:string,file:string,canvas:{width:number;height:number},at:string,mask:boolean,requireAlpha=false){
  const bytes=await boundedRead(root,file,DESIGNER_CORPUS_LIMITS.fileBytes,at);
  const checked=preflight(bytes,at,mask);
  if(requireAlpha&&!checked.hasAlpha) fail(at,'alpha mask requires an explicit PNG alpha channel or transparency table');
  if(checked.width!==canvas.width||checked.height!==canvas.height) fail(at,'unaligned dimensions; no implicit resizing');
  const image=await loadImage(bytes);
  if(image.width!==canvas.width||image.height!==canvas.height) fail(at,'decoder dimensions differ; no implicit resizing');
  const c=createCanvas(canvas.width,canvas.height),ctx=c.getContext('2d');
  ctx.drawImage(image,0,0);
  return {rgba:ctx.getImageData(0,0,canvas.width,canvas.height).data,sha256:sha256(bytes)};
}
export async function loadDesignerJob(corpusDir:string,input:DesignerJob):Promise<LoadedDesignerJob>{
  const j=job(input,'job');
  const root=await corpusRoot(corpusDir);
  const src=await raster(root,j.source,j.canvas,`job ${j.id} source`,false);
  const forms: LoadedDesignerForm[]=[];
  for(const f of j.physicalForms){
    if(!f.mask){ forms.push({form:f}); continue; }
    const at=`job ${j.id} form ${f.id}`;
    const decoded=await raster(root,f.mask.path,j.canvas,at,true,f.mask.encoding==='alpha');
    const coverage=new Uint8Array(j.canvas.width*j.canvas.height);
    for(let i=0;i<coverage.length;i++){
      const k=i*4,[r,g,b,a]=[decoded.rgba[k],decoded.rgba[k+1],decoded.rgba[k+2],decoded.rgba[k+3]];
      let v=a;
      if(f.mask.encoding!=='alpha'){
        if(r!==g||r!==b||a!==255) fail(at,'luminance mask requires opaque grayscale pixels (no guessed color or alpha)');
        v=f.mask.encoding==='black-on-white'?255-r:r;
      }
      coverage[i]=f.mask.alphaBaked?v:Math.round(v*src.rgba[k+3]/255);
    }
    forms.push({form:f,coverage,maskSha256:decoded.sha256});
  }
  return {job:j,source:{...j.canvas,rgba:src.rgba},forms,sourceSha256:src.sha256};
}
export async function loadDesignerCorpus(corpusDir:string,manifestFile:string):Promise<LoadedDesignerJob[]>{
  const {jobs}=await readDesignerCorpusManifest(corpusDir,manifestFile);
  if(jobs.reduce((sum,j)=>sum+jobRetainedBytes(j),0)>DESIGNER_CORPUS_LIMITS.corpusRetainedBytes)
    fail('manifest.jobs','corpus retained-pixel budget exceeded; stream checked jobs individually');
  const loaded:LoadedDesignerJob[]=[];
  for(const j of jobs) loaded.push(await loadDesignerJob(corpusDir,j));
  return loaded;
}
