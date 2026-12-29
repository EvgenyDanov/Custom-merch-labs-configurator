/** Test-only clock perturbation in the actual worker. Simulates advancing
 * monotonic time between two elapsed-clock samples without CPU contention or
 * sleeps. Does not alter timers, production options, inputs or renderer. */
import {parentPort,workerData} from 'node:worker_threads';
import type {ScreenJob} from '../../lib/screenQuote';
const realNow=performance.now.bind(performance);
let offset=0,reads=-1;
parentPort!.on('message',(job:ScreenJob)=>{
 const layers=job.plan.layerIndices.map(i=>job.project.layers[i]);
 reads=workerData==='svg'&&layers.length===1&&layers[0]?.file?.endsWith('.svg')||
       workerData==='text'&&layers.length>0&&layers.every(l=>l.type==='text')?0:-1;
});
Object.defineProperty(performance,'now',{configurable:true,value:()=>{
 if(reads>=0&&reads++===1){offset+=2000;reads=-1;}
 return realNow()+offset;
}});

// Register the clock listener before the actual handler, and announce
// readiness only after the actual module has installed its own listener.
await import('../../lib/screenWorker');
parentPort!.postMessage('ready');
