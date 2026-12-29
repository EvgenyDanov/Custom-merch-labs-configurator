/** Internal in-memory source-only extractor for the offline Python material
 * diagnosis. Stdout is a private IPC payload, never a deliverable or report.
 * Does not read reference masks, pricing or print-form files. */
import fs from 'node:fs';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {extractV2Regions} from '../shared/screenV2Regions';
import {diagnoseScreenRgbaV2} from '../shared/screenAnalysisV2';
const arg=new Map(process.argv.slice(2).map(s=>{const [key,...v]=s.split('=');return [key,v.join('=')];}));
const file=arg.get('--input'),side=Number(arg.get('--side')||512),fabric=arg.get('--fabric')||'#191919';
if(!file||!fs.statSync(file).isFile()||fs.statSync(file).size>64*1024*1024||![256,512,768].includes(side)||!/^#[0-9a-f]{6}$/i.test(fabric))throw Error('invalid local bounded source input');
const im=await loadImage(file);
if(im.width*im.height>64_000_000)throw Error('source dimensions exceed diagnostic work bound');
const w=Math.max(1,Math.round(im.width*side/Math.max(im.width,im.height))),h=Math.max(1,Math.round(im.height*side/Math.max(im.width,im.height)));
const c=createCanvas(w,h),ctx=c.getContext('2d');ctx.drawImage(im,0,0,w,h);
const d=ctx.getImageData(0,0,w,h).data,regions=extractV2Regions(d,w,h);
const result=diagnoseScreenRgbaV2(d,w,h,{fabricHex:fabric,book:[],maxForms:12,technology:'plastisol'});
const labels=Buffer.alloc(regions.labels.length*2);for(let i=0;i<regions.labels.length;i++)labels.writeInt16LE(regions.labels[i],i*2);
process.stdout.write(JSON.stringify({
  w,h,rgba:Buffer.from(d).toString('base64'),labels:labels.toString('base64'),
  candidates:regions.candidates,legacy:result.legacy.inks,
  existingDecision:result.decision,existingReviewCodes:result.analysis.reviewCodes,
}));
