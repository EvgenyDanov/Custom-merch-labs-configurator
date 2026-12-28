/** Explicit diagnostic entry point for the SAME rendered group the server
 * uses. Not imported by the screen quote/worker/routes; does not price, save
 * orders, touch effect masks or send a customer-facing response. */
import type {DtfGroupPlan,Product,Project} from '../../shared/types';
import type {TypographyFontId} from '../../shared/textTypography';
import {renderScreenProxy} from './export';
import type {Image} from '@napi-rs/canvas';
import type {ScreenAnalysisOptions} from '../../shared/screenAnalysis';
import {diagnoseScreenRgbaV4Experimental,diagnoseScreenRgbaV4Registered} from '../../shared/screenAnalysisV4Experimental';
export async function inspectScreenV4ComposedGroup(product:Product,project:Project,plan:DtfGroupPlan,uploadsDir:string,options:ScreenAnalysisOptions,registerCustomFont?:(id:TypographyFontId)=>void){
 const imageCache=new Map<string,Image>();
 const direct=await renderScreenProxy(product,project,plan,uploadsDir,registerCustomFont,512,{imageCache,imageSmoothingEnabled:true});
 const shadow=diagnoseScreenRgbaV4Experimental(direct.rgba,direct.width,direct.height,options);
 const genuineHigher=plan.layerIndices.some(i=>{const l=project.layers[i];return l?.type==='image'&&l.visible!==false&&Math.max(l.srcWidthPx??0,l.srcHeightPx??0)>512;});
 const high=genuineHigher?await renderScreenProxy(product,project,plan,uploadsDir,registerCustomFont,1024,{imageCache,imageSmoothingEnabled:true}):undefined;
 const registered=high?diagnoseScreenRgbaV4Registered({data:high.rgba,width:high.width,height:high.height,name:'composed-high'},options):undefined;
 return {diagnosticOnly:true as const,canPrice:false as const,dimensions:[direct.width,direct.height] as const,referenceProxy:shadow.baseline,directShadow:shadow,registeredShadow:registered};
}
