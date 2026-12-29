/** Offline comparison on explicitly registered source manifests. Reference
 * counts are diagnostic only. No raw artwork/film in output. */
import {readDesignerCorpusManifest,loadDesignerJob} from './lib/designerCorpus';
import {createDesignerProxy} from './lib/designerProxy';
import {diagnoseScreenRgbaV4Experimental} from '../shared/screenAnalysisV4Experimental';
import {blindOptions} from '../server/test/screenV2BlindCorpus';
import {screenSourceInks} from '../shared/screenAnalysis';
import {createV4RegisteredPrimary} from '../shared/screenV4HighRes';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
const args=process.argv.slice(2),root=args[0],mf=args[1]??'manifest.json',all=args.includes('--all-samples'),multi=args.includes('--multi-proxy'),registered=args.includes('--registered-primary'),filter=args.find(x=>x.startsWith('--filter='))?.slice(9),output=args.find(x=>x.startsWith('--out='))?.slice(6);
if(!root)throw Error('Usage: node --import tsx deploy/check-screen-v4-real.mts ROOT manifest.json [--multi-proxy] [--all-samples] [--filter=...] [--out=...]');
const manifest=await readDesignerCorpusManifest(root,mf),rows=[];
for(const job of manifest.jobs.filter(j=>!filter||j.id.includes(filter))){
 const l=await loadDesignerJob(root,job),source=l.source, original512=createDesignerProxy(source.rgba,source.width,source.height,512,'smooth'),p1024=createDesignerProxy(source.rgba,source.width,source.height,1024,'smooth');const canonical=registered?createV4RegisteredPrimary({data:p1024.rgba,width:p1024.width,height:p1024.height,name:'smooth1024'},512):undefined,p512=canonical?{rgba:canonical.data,width:canonical.width,height:canonical.height}:original512;
 const samples=[{name:'canonical512',p:p512},...(all?[{name:'nearest512',p:createDesignerProxy(source.rgba,source.width,source.height,512,'nearest')},{name:'smooth1024',p:p1024}]:[])];
 const o={...blindOptions,fabricHex:job.fabricHex,technology:job.technology};
 for(const {name,p} of samples){
  const before=createHash('sha256').update(p.rgba).digest('hex'),start=performance.now(),d=diagnoseScreenRgbaV4Experimental(p.rgba,p.width,p.height,o,multi?{comparisonSamples:[{data:p1024.rgba,width:p1024.width,height:p1024.height,name:'smooth1024'}]}:{}),ms=performance.now()-start;
  const simple=(a:typeof d.analysis)=>({count:a.inks.length,status:a.status,codes:a.reviewCodes??[],unconfirmed:!!a.formCountsUnconfirmed,palette:screenSourceInks(a.inks).map(c=>({hex:c.sourceHex,coverage:c.coverage}))});
  const row={job:job.id,provenance:job.provenance,style:job.style,technology:job.technology,expected:job.physicalForms.length,sample:name,multi,registered,ms:Math.round(ms),baseline:simple(d.baseline),v4:simple(d.analysis),decision:d.decision,mutated:before!==createHash('sha256').update(p.rgba).digest('hex'),trials:d.trials.map(t=>({method:t.method,sourceRgb:t.sourceRgb,accepted:t.accepted,reason:t.reason,coverage:t.modeledCoverage,p95:t.p95}))};rows.push(row);console.log(JSON.stringify(row));
 }
}
const summary={count:rows.length,verified:rows.filter(r=>r.decision!=='baseline'&&r.decision!=='photo-retained'&&r.decision!=='conflict').length,correctBaseline:rows.filter(r=>r.baseline.count===r.expected&&r.baseline.status==='ok'&&!r.baseline.unconfirmed).length,correctV4:rows.filter(r=>r.v4.count===r.expected&&r.v4.status==='ok'&&!r.v4.unconfirmed).length,wrongBaseline:rows.filter(r=>r.baseline.count!==r.expected&&r.baseline.status==='ok'&&!r.baseline.unconfirmed).length,wrongV4:rows.filter(r=>r.v4.count!==r.expected&&r.v4.status==='ok'&&!r.v4.unconfirmed).length,mutated:rows.filter(r=>r.mutated).length};console.log(JSON.stringify({summary}));if(output)await fs.writeFile(output,JSON.stringify({rows,summary},null,2),{flag:'wx'});
