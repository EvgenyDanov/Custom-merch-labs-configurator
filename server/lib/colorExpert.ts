import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './guards';

/** Данные измерения сохраняются независимо от экранной аппроксимации. */
export interface ImportedSupplierColor {
  code: string;
  hex: string;
  lab: { l:number; a:number; b:number; lightSource:number; angle:number };
  spectrum: { start:number; step:number; values:number[] };
}

export const COLOR_EXPERT_FILE_LIMIT = 3 * 1024 * 1024;
export const COLOR_EXPERT_COLOR_LIMIT = 1000;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const here = path.dirname(fileURLToPath(import.meta.url));
// Отдельный набор производных коэффициентов CIE под CC BY-SA 4.0, см. атрибуцию в JSON.
const weights: number[][] = JSON.parse(fs.readFileSync(path.join(here, '..', 'assets', 'colorimetry', 'd65-cie1931-10nm.json'), 'utf8')).weights;
if (weights.length !== 31 || weights.some(row=>row.length !== 3 || row.some(x=>!Number.isFinite(x)))) throw new Error('Некорректная таблица CIE.');

/** Экранный sRGB (D65, наблюдатель 2°), линейная интерполяция измеренного спектра.
 * Вне измеренного диапазона не выдумываем данные; каналы нормированы на белый рассеиватель.
 * Это визуальный ориентир, не допуск на физическое совпадение ткани. */
export function spectrumToHex(values: readonly number[]): string {
  if (values.length!==31 || values.some(v=>!Number.isFinite(v) || v<0 || v>200)) throw new HttpError(400,'Некорректный спектр отражения.');
  const xyz=weights.reduce((sum,w,i)=>sum.map((x,j)=>x+w[j]*values[i]/100), [0,0,0]);
  const x=xyz[0]*0.95047, y=xyz[1], z=xyz[2]*1.08883;
  const linear = [3.2404542*x-1.5371385*y-0.4985314*z, -0.9692660*x+1.8760108*y+0.0415560*z, 0.0556434*x-0.2040259*y+1.0572252*z];
  return '#'+linear.map(v=>{
    const s=v<=0.0031308 ? 12.92*v : 1.055*Math.pow(v,1/2.4)-0.055;
    return Math.round(255*Math.max(0,Math.min(1,s))).toString(16).padStart(2,'0');
  }).join('');
}
const invalid = (msg:string):never => { throw new HttpError(400,msg); };
const object=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==='object' && !Array.isArray(value);
const number=(value:unknown,min:number,max:number):value is number=>typeof value==='number' && Number.isFinite(value) && value>=min && value<=max;

/** ColorExpert экспортирует Base64 JSON-массив, затем отдельную строку «1» (маркер формата,
 * не число цветов). У спектра 400–700/10 нм 31 значение; экспорт может иметь нулевые
 * заполнители по краям (360–390 и 710–780). Никакие идентификаторы пользователя, устройства
 * или облачного аккаунта не попадают в наш каталог. */
export function parseColorExpert(bytes:Buffer): ImportedSupplierColor[] {
  if(!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>COLOR_EXPERT_FILE_LIMIT) invalid('Выберите файл .colors объёмом до 3 МБ.');
  let lines:string[];
  try { lines=UTF8.decode(bytes).replace(/^\uFEFF/,'').trim().split(/\r?\n/); } catch { return invalid('Файл .colors имеет неверную кодировку.'); }
  if(lines.length<1 || lines.length>2 || (lines.length===2 && lines[1].trim()!=='1')) invalid('Неизвестный формат файла ColorExpert.');
  const base64=lines[0].trim();
  if(!base64 || base64.length%4!==0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) invalid('Файл .colors повреждён или имеет неверный формат.');
  let raw:unknown;
  try {
    const decoded=Buffer.from(base64,'base64');
    if(decoded.toString('base64')!==base64) invalid('Файл .colors повреждён.');
    raw=JSON.parse(UTF8.decode(decoded));
  } catch { return invalid('Не удалось прочитать данные ColorExpert.'); }
  if(!Array.isArray(raw) || !raw.length || raw.length>COLOR_EXPERT_COLOR_LIMIT) invalid('Допустимо от 1 до 1000 цветов в одном файле.');
  const seen=new Set<string>();
  return (raw as unknown[]).map((item,i)=>{
    const fail=(reason:string):never=>invalid(`Цвет № ${i+1}: ${reason}.`);
    if(!object(item)) return fail('некорректная запись');
    if(item.deleted_at!=null) return fail('запись помечена удалённой');
    if(typeof item.name!=='string' || !item.name.trim() || item.name.trim().length>80 || /[\u0000-\u001f\u007f]/.test(item.name)) return fail('отсутствует или некорректен артикул');
    const code=item.name.trim(), dedupe=code.toLowerCase();
    if(seen.has(dedupe)) return fail(`повторяется артикул «${code}»`);
    seen.add(dedupe);
    const l=item.lab_data_l,a=item.lab_data_a,b=item.lab_data_b,lightSource=item.lab_light_source,angle=item.lab_angle;
    if(!number(l,0,100)||!number(a,-200,200)||!number(b,-200,200)||!number(lightSource,0,1000)||!Number.isInteger(lightSource)||(angle!==2&&angle!==10)) return fail('некорректные данные LAB или условия измерения');
    let sp:unknown;
    try { if(typeof item.spectral_info!=='string') return fail('нет спектральных данных'); sp=JSON.parse(item.spectral_info); } catch { return fail('не удалось прочитать спектр'); }
    if(!object(sp) || sp.lab_only===true || sp.wave_start!==400 || sp.wave_interval!==10 || sp.wave_number!==31 || !Array.isArray(sp.spectral_data)) return fail('нужен спектр 400–700 нм с шагом 10 нм');
    const values=sp.spectral_data;
    const measured=values.length===31?values:values.length===43 && values.slice(0,4).every(v=>v===0) && values.slice(35).every(v=>v===0)?values.slice(4,35):undefined;
    if(!measured || !measured.every(v=>number(v,0,200))) return fail('некорректные значения спектра отражения');
    return {code,hex:spectrumToHex(measured),lab:{l,a,b,lightSource,angle},spectrum:{start:400,step:10,values:measured}};
  });
}
