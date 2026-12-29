/** Source-only recurrent narrow gray-tone plateau evidence, not physical ink proof.
 * Evaluates samples belonging to the caller's existing neutral tonal family.
 * Ordinary continuous ramps have no repeated narrow flat cores. Do not infer
 * pigment identities from the peak alone or use equipment cap to choose it. */
export type GrayPlateau = {tone:number;rgb:readonly [number,number,number];corePixels:number;bandPixels:number;components:number;prominence:number};
export function findGrayPlateaus(data:Uint8Array|Uint8ClampedArray,w:number,h:number,inFamily:(i:number)=>boolean):GrayPlateau[]{
  const n=w*h,side=Math.max(w,h);
  if(w<12||h<12||n>1048576||data.length!==n*4)return [];
  const radius=Math.max(1,Math.round(side/256)),tone=new Int16Array(n),flat=new Uint8Array(n),hist=new Float64Array(256),bands=new Uint32Array(256);
  tone.fill(-1);let active=0,flatCount=0;
  for(let p=0;p<n;p++){
    const i=p*4,r=data[i],g=data[i+1],b=data[i+2];
    if(data[i+3]<246||Math.max(r,g,b)-Math.min(r,g,b)>=18||!inFamily(i))continue;
    const t=Math.round((r+g+b)/3);
    if(t<=15||t>=245)continue;
    tone[p]=t;bands[t]++;active++;
  }
  if(active<128)return [];
  for(let y=radius;y<h-radius;y++)for(let x=radius;x<w-radius;x++){
    const p=y*w+x,t=tone[p];if(t<0)continue;
    let lo=t,hi=t,ok=true;
    for(let dy=-radius;dy<=radius&&ok;dy++)for(let dx=-radius;dx<=radius;dx++){
      const v=tone[p+dy*w+dx];
      if(v<0){ok=false;break;}lo=Math.min(lo,v);hi=Math.max(hi,v);
      if(hi-lo>8){ok=false;break;}
    }
    if(ok){flat[p]=1;hist[t]++;flatCount++;}
  }
  if(flatCount<active*.01)return [];
  const gaussian=Array.from({length:17},(_,i)=>Math.exp(-((i-8)**2)/8)),sum=gaussian.reduce((a,b)=>a+b,0);
  const smooth=Array.from(hist,(_,t)=>gaussian.reduce((v,k,j)=>v+k*(hist[t+j-8]??0),0)/sum);
  const maxRange=(a:number,b:number)=>Math.max(0,...smooth.slice(Math.max(0,a),Math.min(256,b)));
  const peaks:number[]=[];
  for(let t=50;t<=225;t++){
    if(smooth[t]<Math.max(3,flatCount*.005)||smooth[t]<smooth[t-1]||smooth[t]<=smooth[t+1])continue;
    const shoulder=(maxRange(t-14,t-7)+maxRange(t+7,t+14))/2;
    if(smooth[t]/Math.max(shoulder,1)<10)continue;
    let core=0,band=0;for(let j=t-5;j<=t+5;j++){core+=hist[j];band+=bands[j];}
    if(core<active*.01||band<active*.04)continue;
    peaks.push(t);
  }
  const out:GrayPlateau[]=[];
  const minComponent=Math.max(4,Math.round(16*(side/512)**2));
  for(const t of peaks.sort((a,b)=>smooth[b]-smooth[a])){
    if(out.some(p=>Math.abs(p.tone-t)<14))continue;
    const visited=new Uint8Array(n),queue=new Int32Array(n);let components=0,corePixels=0,bandPixels=0,rs=0,gs=0,bs=0;
    for(let p=0;p<n;p++){
      if(Math.abs(tone[p]-t)<=5)bandPixels++;
      if(!flat[p]||Math.abs(tone[p]-t)>5||visited[p])continue;
      let end=1;queue[0]=p;visited[p]=1;
      for(let j=0;j<end;j++){
        const q=queue[j],x=q%w,y=Math.floor(q/w);
        for(const z of [x>0?q-1:-1,x<w-1?q+1:-1,y>0?q-w:-1,y<h-1?q+w:-1]){
          if(z<0||visited[z]||!flat[z]||Math.abs(tone[z]-t)>5)continue;
          visited[z]=1;queue[end++]=z;
        }
      }
      if(end<minComponent)continue;
      components++;corePixels+=end;
      for(let j=0;j<end;j++){const i=queue[j]*4;rs+=data[i];gs+=data[i+1];bs+=data[i+2];}
    }
    if(components<4||corePixels<active*.008)continue;
    out.push({tone:t,rgb:[Math.round(rs/corePixels),Math.round(gs/corePixels),Math.round(bs/corePixels)],corePixels,bandPixels,components,prominence:smooth[t]/Math.max(1,(maxRange(t-14,t-7)+maxRange(t+7,t+14))/2)});
  }
  return out;
}
