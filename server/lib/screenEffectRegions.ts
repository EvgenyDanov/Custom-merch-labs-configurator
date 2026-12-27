import {createCanvas,loadImage} from '@napi-rs/canvas';
import type {ScreenGroupPlan} from '../../shared/screenPricing';
import {createScreenColorClassifier,createScreenColorCoverage,screenInkColors} from '../../shared/screenColorEffects';

/** Reference-only region previews. The original full-resolution production
 * artwork is untouched; these are not halftone films or manufacturing masks. */
export interface ScreenEffectRegion {
  operationIndex:number;
  width:number;
  height:number;
  bytes?:Buffer;
  note?:string;
}
export interface ScreenRegionBudget {remainingPixels:number;remainingFiles:number}

export async function buildScreenEffectRegions(thumbnail:Buffer,group:ScreenGroupPlan,budget:ScreenRegionBudget):Promise<ScreenEffectRegion[]> {
  const ops=group.effectOperations??[];
  if(!ops.length)return [];
  const fail=(note:string)=>ops.map((_,operationIndex)=>({operationIndex,width:0,height:0,note}));
  const inks=screenInkColors(group.analysis);
  if(!inks.length)return fail('Не удалось определить исходные цветовые области.');
  try {
    // Use the existing alpha-preserving clipped composition thumbnail; do not
    // decode the large 300 dpi PNG again or allocate full-size copies per ink.
    const image=await loadImage(thumbnail);
    const scale=Math.min(1,768/Math.max(image.width,image.height));
    const width=Math.max(1,Math.round(image.width*scale)),height=Math.max(1,Math.round(image.height*scale)),n=width*height;
    if(n>budget.remainingPixels||budget.remainingFiles<=0)return fail('Лимит справочных изображений; см. выбор цветов в ТЗ.');
    const canvas=createCanvas(width,height),ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0,width,height);
    const pixels=ctx.getImageData(0,0,width,height).data;
    const classifier=createScreenColorClassifier(inks),coverage=createScreenColorCoverage(inks);
    // Two bytes per pixel, independent of the number of effects. Zero means
    // transparent/unclassified; all other indices refer only to visible inks.
    const keys=new Map(inks.map((ink,i)=>[ink.sourceHex.toLowerCase(),i+1]));
    const regions=new Uint8Array(n),alpha=new Uint8Array(n);
    for(let i=0;i<n;i++){
      const at=i*4;
      if(pixels[at+3]){
        const r=pixels[at],g=pixels[at+1],b=pixels[at+2],key=classifier(r,g,b);
        regions[i]=keys.get(key??'')??0;
        alpha[i]=Math.round(pixels[at+3]*coverage(r,g,b,key));
      }
    }
    const result:ScreenEffectRegion[]=[];
    for(const [operationIndex,op] of ops.entries()){
      if(n>budget.remainingPixels||budget.remainingFiles<=0){
        result.push({operationIndex,width:0,height:0,note:'Лимит справочных изображений; см. выбор цветов в ТЗ.'});continue;
      }
      budget.remainingPixels-=n;budget.remainingFiles--;
      const selected=new Set(op.colors.map(s=>keys.get(s.toLowerCase())).filter((v):v is number=>!!v));
      const data=ctx.createImageData(width,height);let visible=false;
      for(let i=0;i<n;i++)if(selected.has(regions[i])){
        data.data[i*4+3]=alpha[i];visible ||= alpha[i]>0;
      }
      if(!visible){result.push({operationIndex,width,height,note:'Область слишком мала или не распознана в справочном разрешении; см. оригинал и ТЗ.'});continue;}
      ctx.putImageData(data,0,0);
      result.push({operationIndex,width,height,bytes:canvas.toBuffer('image/png')});
    }
    return result;
  } catch {
    // Optional bounded reference masks must not stop the actual original ZIP.
    return fail('Справочная область недоступна; см. исходный цвет и ТЗ.');
  }
}
