/** Read-only inventory of a user-authorized Studio project root. Lists only
 * bounded relevant file metadata; no decoding, no auto approval/mapping,
 * no external upload, no changes to project files. */
import fs from 'node:fs/promises';import path from 'node:path';
const rootArg=process.argv[2];if(!rootArg)throw Error('Usage: node deploy/check-screen-studio-inventory.mjs /path/to/authorized/studio [--depth=4]');
const depthArg=process.argv.find(a=>a.startsWith('--depth=')),maxDepth=depthArg?Number(depthArg.slice(8)):4;
if(!Number.isInteger(maxDepth)||maxDepth<0||maxDepth>8)throw Error('Depth must be 0..8');
const root=await fs.realpath(rootArg);if(!(await fs.stat(root)).isDirectory())throw Error('Not a directory');
const allowed=new Set(['.png','.jpg','.jpeg','.tif','.tiff','.psd','.xcf','.json','.pdf','.ora','.webp','.svg','.sep','.zip','.bmp']);
const ignore=new Set(['.git','node_modules','dist','build','.cache','.next','__pycache__']);
const folders=[],files=[];let visited=0,truncated=false;
async function walk(dir,depth){const entries=await fs.readdir(dir,{withFileTypes:true});for(const e of entries){
 if(++visited>6000){truncated=true;return;}
 if(e.isSymbolicLink()||ignore.has(e.name)||e.name.startsWith('.'))continue;
 const p=path.join(dir,e.name);if(e.isDirectory()){if(depth<maxDepth)await walk(p,depth+1);if(truncated)return;continue;}
 if(!e.isFile()||!allowed.has(path.extname(e.name).toLowerCase()))continue;
 if(files.length>=1000){truncated=true;return;}
 const relative=path.relative(root,p).split(path.sep).join('/'),s=await fs.stat(p);files.push({path:relative,extension:path.extname(e.name).toLowerCase(),bytes:s.size});
}}
await walk(root,0);
const groups=new Map();for(const f of files){const dir=path.posix.dirname(f.path),a=groups.get(dir)??[];a.push(f);groups.set(dir,a)};
for(const [directory,list] of groups)folders.push({directory,files:list});
console.log(JSON.stringify({version:1,visited,files:files.length,truncated,folders,
 note:'Inventory metadata only. No file pairing, physical form roles, provenance or approval inferred. Review actual project references before writing validation manifest.'},null,2));
