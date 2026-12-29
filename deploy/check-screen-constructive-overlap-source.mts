/** Native RGBA source-only anchors for independent overlap validation.
 * This intentionally does not read latent masks or reference labels. */
import fs from 'node:fs';
import {extractV2Regions} from '../shared/screenV2Regions';
const [path,w,h]=process.argv.slice(2);
const d=fs.readFileSync(path),width=Number(w),height=Number(h);
if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||d.length!==width*height*4||width*height>512*512)throw Error('invalid native source');
const r=extractV2Regions(d,width,height);
process.stdout.write(JSON.stringify(r.candidates));
