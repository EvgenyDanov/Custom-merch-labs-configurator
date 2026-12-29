/** Offline source-only rotation probe. Inputs prepared by the companion
 * Python script, no production geometry or physical ink count asserted. */
import {findGrayPlateaus} from '../shared/screenGrayPlateaus';
import {loadImage,createCanvas} from '@napi-rs/canvas';
import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.argv[2];if(!root)throw Error('Usage: node --import tsx deploy/check-screen-gray-plateau-rotation.mts TEMP_IMAGES');
for(const f of (await fs.readdir(root)).filter(f=>f.endsWith('.png')).sort()){
 const im=await loadImage(path.join(root,f)),c=createCanvas(im.width,im.height),ctx=c.getContext('2d');
 ctx.drawImage(im,0,0);
 const m=findGrayPlateaus(ctx.getImageData(0,0,im.width,im.height).data,im.width,im.height,()=>true);
 console.log(JSON.stringify({f,w:im.width,h:im.height,m}));
}
