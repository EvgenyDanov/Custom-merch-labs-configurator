import type { ScreenInkSample } from '../../shared/screenAnalysis';
import {screenLabD50ToHex,screenCmykToApproxHex,type ScreenLab,type ScreenCmyk} from '../../shared/screenColorLab';

export interface AcbBook { name:string;samples:ScreenInkSample[];referenceOnly:boolean;space:'LAB'|'RGB'|'CMYK'; }
/** Adobe Color Book v1 (8BCB), big endian UTF-16 strings. No code, network or ICC profiles are executed. */
export function parseAcbBook(buffer:ArrayBuffer,filename:string):AcbBook {
  if(buffer.byteLength<20||buffer.byteLength>750*1024)throw new Error('Некорректный размер ACB (до 750 КБ).');
  const view=new DataView(buffer);let pos=0;
  const need=(n:number)=>{if(n<0||pos+n>view.byteLength)throw new Error('Файл ACB обрезан или повреждён.');};
  const u16=()=>{need(2);const n=view.getUint16(pos);pos+=2;return n;};
  const u32=()=>{need(4);const n=view.getUint32(pos);pos+=4;return n;};
  const byte=()=>{need(1);return view.getUint8(pos++);};
  const str=()=>{const n=u32();if(n>4096)throw new Error('Слишком длинная строка ACB.');need(n*2);const chars:number[]=[];for(let i=0;i<n;i++)chars.push(u16());return String.fromCharCode(...chars);};
  const local=(s:string)=>s.replace(/^\$\$\$\/[^=]*=/,'').replace(/\^R/g,'®').replace(/\^C/g,'©').replace(/\^T/g,'™');
  if(u32()!==0x38424342||u16()!==1)throw new Error('Поддерживается Adobe Color Book версии 1 (.acb).');
  u16();str();const prefix=local(str()),suffix=local(str());str();
  const count=u16(),perPage=u16(),selector=u16(),mode=u16();
  if(count<1||count>8000||perPage<1||perPage>9||selector>perPage)throw new Error('Некорректный заголовок ACB.');
  if(mode!==0&&mode!==2&&mode!==7)throw new Error('Поддерживаются ACB с RGB, Lab и CMYK.');
  const space=mode===7?'LAB':mode===2?'CMYK':'RGB';
  const seen=new Set<string>();const samples:ScreenInkSample[]=[];
  for(let i=0;i<count;i++){
    const raw=local(str()).trim();need(6);pos+=6;const rgb=[byte(),byte(),byte()];const k=mode===2?byte():0;
    if(!raw)continue; // Adobe permits unnamed padding records.
    const name=(prefix+raw+suffix).trim();
    if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||seen.has(name.toLocaleLowerCase('ru')))throw new Error('Недопустимое или повторяющееся название краски: '+name);
    seen.add(name.toLocaleLowerCase('ru'));
    if(mode===7){const labD50:ScreenLab=[Math.round(rgb[0]*100/255*10000)/10000,rgb[1]-128,rgb[2]-128];samples.push({name,hex:screenLabD50ToHex(labD50),labD50});}
    else if(mode===2){const cmyk=[...rgb,k].map(v=>Math.round((255-v)*100/255*100)/100) as ScreenCmyk;samples.push({name,hex:screenCmykToApproxHex(cmyk),cmyk});}
    else samples.push({name,hex:'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('')});
  }
  // Newer books may end in the Adobe spot/process marker. Reject any other unexpected data.
  const remaining=view.byteLength-pos;let trailer='';if(remaining===8)for(let i=0;i<8;i++)trailer+=String.fromCharCode(byte());
  if(remaining!==0&&!(remaining===8&&['spflspot','spflproc'].includes(trailer)))throw new Error('Неизвестные данные в конце ACB.');
  if(!samples.length||samples.length>5000)throw new Error('Книга должна содержать от 1 до 5000 именованных цветов.');
  const name=filename.replace(/\.acb$/i,'').trim().slice(0,100)||'Книга ACB';
  return {name,samples,space,referenceOnly:mode===2||trailer==='spflproc'||/\b(CMYK|Color Bridge|Extended Gamut|Metallic|Metallics|Pastels|Neons|SkinTone|FHI|nylon brights)\b/i.test(name)};
}
