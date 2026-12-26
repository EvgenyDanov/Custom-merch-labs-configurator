import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import type { Db } from './db';
import { FontCatalog } from './fonts';
import { renderScreenProxy } from './export';
import { analyzeScreenRgba } from '../../shared/screenAnalysis';
import type { ScreenJob, ScreenJobResult } from './screenQuote';

// A source identity includes the original bytes, not just the colors of the proxy.
// This prevents a visibly similar low-resolution rendering from accidentally sharing forms.
const hashes=new Map<string,string>();
function sourceIdentity(job:ScreenJob,file:string) {
  if(!/^[a-f0-9-]{36}\.(?:png|jpg|svg)$/i.test(file))throw new Error('Invalid source');
  const full=path.join(job.uploadsDir,file);
  const stat=fs.lstatSync(full);
  if(!stat.isFile()||stat.size<1||stat.size>20*1024*1024)throw new Error('Invalid source bytes');
  const key=JSON.stringify([full,stat.size,stat.mtimeMs,stat.ctimeMs]);
  return {full,key};
}
function sourceDigest(job:ScreenJob,file:string) {
  const {full,key}=sourceIdentity(job,file);
  const old=hashes.get(key);if(old)return {key,hash:old};
  const hash=crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  if(sourceIdentity(job,file).key!==key)throw new Error('Source changed');
  hashes.set(key,hash);
  if(hashes.size>256)hashes.delete(hashes.keys().next().value!);
  return {key,hash};
}

async function run(job:ScreenJob):Promise<ScreenJobResult> {
  const fontCatalog=new FontCatalog({dataDir:job.dataDir,getSetting:()=>job.fontManifest} as unknown as Db);
  // Read only trusted canonical project/group data supplied by the main process.
  const sources=job.project.layers.map(layer=>layer.type==='image'&&layer.file?sourceDigest(job,layer.file):null);
  const proxy=await renderScreenProxy(job.product,job.project,job.plan,job.uploadsDir,
    id=>fontCatalog.ensureRegistered(id),512);
  let visible=false;for(let i=3;i<proxy.rgba.length;i+=4)if(proxy.rgba[i]){visible=true;break;}
  const analysis=analyzeScreenRgba(proxy.rgba,proxy.width,proxy.height,job.options);
  if(job.project.layers.some((layer,i)=>layer.type==='image'&&layer.file&&sourceIdentity(job,layer.file).key!==sources[i]?.key))throw new Error('Source changed');
  const designKey=crypto.createHash('sha256').update(JSON.stringify([job.geometryKey,sources.map(s=>s?.hash??null)])).digest('hex');
  return {analysis,designKey,visible};
}

if(parentPort)parentPort.on('message',(job:ScreenJob)=>{
  void run(job).then(value=>parentPort!.postMessage(value),()=>parentPort!.postMessage(null));
});
