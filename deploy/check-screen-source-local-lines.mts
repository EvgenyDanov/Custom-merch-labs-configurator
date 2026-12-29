/** Offline-only, aggregate output. Manifest is private input, never committed. */
import fs from 'node:fs';
import {inspectOfflineSourceLocalLines} from './screen-source-local-line-proof.mts';
const args=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')||'1'];}));
const manifest=args.get('--manifest');if(!manifest)throw Error('Use --manifest=<local JSON> [--cases=id,...] [--transforms]');
const selected=args.get('--cases')?.split(',')??[],rows=JSON.parse(fs.readFileSync(manifest,'utf8'));
if(!Array.isArray(rows)||rows.length>128)throw Error('manifest-budget');
for(const f of rows){if(selected.length&&!selected.includes(f.id))continue;const bytes=fs.readFileSync(f.file);const variants=args.has('--transforms')?[[0,0],[17,0],[0,150],[17,150]]:[[0,0]];for(const [rotation,shift] of variants)console.log(JSON.stringify(await inspectOfflineSourceLocalLines(f.id,bytes,f.fabric,f.technology,rotation,shift)));}
