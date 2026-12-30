/** ICC PCS uses D50/2°. Convert native Lab to an approximate screen sRGB swatch,
 * and compare in the same white point without clipping the stored Lab values. */
export type ScreenLab = [number,number,number];
export type ScreenCmyk = [number,number,number,number];
export const validLabD50=(v:unknown):v is ScreenLab=>Array.isArray(v)&&v.length===3&&v.every((n,i)=>typeof n==='number'&&Number.isFinite(n)&&(i===0?n>=0&&n<=100:n>=-128&&n<=127));
export const validScreenCmyk=(v:unknown):v is ScreenCmyk=>Array.isArray(v)&&v.length===4&&v.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100);
const linear=(v:number)=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const hex=(rgb:readonly number[])=>'#'+rgb.map(v=>Math.max(0,Math.min(255,Math.round(v*255))).toString(16).padStart(2,'0')).join('');
const f=(t:number)=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116;
const inv=(t:number)=>t>6/29?t**3:(116*t-16)*27/24389;
const encode=(v:number)=>v<=.0031308?12.92*v:1.055*Math.max(0,v)**(1/2.4)-.055;
/** Digital linear-light interpolation witness, not a physical ink model.
 * Same sRGB transfer and strict byte error as the source-literal ambiguity veto.
 * Only callers with independent spatial conflict may revoke form certainty. */
export function screenLinearRgbChord(p:readonly [number,number,number],a:readonly [number,number,number],b:readonly [number,number,number]){
  const x=a.map(c=>linear(c/255)),y=b.map(c=>linear(c/255)),q=p.map(c=>linear(c/255)),v=y.map((c,k)=>c-x[k]);
  const den=v.reduce((n,c)=>n+c*c,0);if(!den)return undefined;
  const t=v.reduce((n,c,k)=>n+c*(q[k]-x[k]),0)/den;
  if(t<=0||t>=1)return undefined;
  const color=x.map((c,k)=>255*encode(c+t*v[k])) as [number,number,number];
  return {t,color,error:Math.max(...p.map((c,k)=>Math.abs(c-color[k])))};
}
// Bradford-adapted sRGB -> XYZ D50 (ICC), then Lab.
export function screenRgbToLabD50(rgb:readonly [number,number,number]):ScreenLab {
  const [r,g,b]=rgb.map(v=>linear(v/255));
  const x=f((.4360747*r+.3850649*g+.1430804*b)/.96422),y=f(.2225045*r+.7168786*g+.0606169*b),z=f((.0139322*r+.0971045*g+.7141733*b)/.82521);
  return [116*y-16,500*(x-y),200*(y-z)];
}
export function screenLabD50ToRgb([l,a,b]:ScreenLab):{rgb:[number,number,number];clipped:boolean} {
  const fy=(l+16)/116, x=.96422*inv(fy+a/500),y=inv(fy),z=.82521*inv(fy-b/200);
  const channels=[3.1338561*x-1.6168667*y-.4906146*z,-.9787684*x+1.9161415*y+.033454*z,.0719453*x-.2289914*y+1.4052427*z];
  return {rgb:channels.map(v=>Math.max(0,Math.min(255,Math.round(encode(v)*255)))) as [number,number,number],clipped:channels.some(v=>v < -1e-5 || v > 1+1e-5)};
}
export function screenLabD50ToHex(lab:ScreenLab):string {
  return '#'+screenLabD50ToRgb(lab).rgb.map(v=>v.toString(16).padStart(2,'0')).join('');
}
/** Reference display only: a device-dependent process CMYK book has no supplied ICC profile. */
export function screenCmykToApproxHex([c,m,y,k]:ScreenCmyk):string {
  return hex([c,m,y].map(v=>(1-v/100)*(1-k/100)));
}
