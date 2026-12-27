import type { ScreenInkSample } from '../../shared/screenAnalysis';
import {validLabD50,validScreenCmyk,screenLabD50ToHex,screenCmykToApproxHex} from '../../shared/screenColorLab';

export const MAX_SCREEN_BOOK_COLORS=5000;
export const MAX_SCREEN_BOOK_BYTES=750*1024;
const HEX=/^#[0-9a-f]{6}$/i;
const fmtName=(s:unknown)=>typeof s==='string'?s.trim():'';
function colorHex(value:unknown,rgb?:unknown):string|null {
  const fromRgb=Array.isArray(rgb)&&rgb.length===3&&rgb.every(v=>Number.isInteger(v)&&v>=0&&v<=255)
    ? '#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase() : null;
  if(value!==undefined&&value!==null&&value!=='') {
    if(typeof value!=='string')return null;
    const v=value.trim(), hex=(v.startsWith('#')?v:'#'+v).toUpperCase();
    return HEX.test(hex)&&(rgb===undefined||rgb===null||fromRgb===hex)?hex:null;
  }
  return fromRgb;
}

/** Bounded, strict CSV reader, including quoted names and escaped quotation marks. */
function csvRows(value:string):string[][] {
  const first=value.split(/\r?\n/,1)[0];
  const delimiter=first.includes('\t')?'\t':first.includes(';')?';':',';
  const rows:string[][]=[];
  let row:string[]=[], cell='', quoted=false, finishedQuote=false;
  const pushCell=()=>{row.push(cell.trim());cell='';finishedQuote=false;if(row.length>16)throw new Error('В таблице слишком много столбцов.');};
  const pushRow=()=>{pushCell();if(row.some(Boolean))rows.push(row);row=[];if(rows.length>MAX_SCREEN_BOOK_COLORS+1)throw new Error('В книге не может быть больше '+MAX_SCREEN_BOOK_COLORS+' цветов.');};
  for(let i=0;i<value.length;i++){
    const c=value[i];
    if(quoted){
      if(c==='"'&&value[i+1]==='"'){cell+='"';i++;}
      else if(c==='"'){quoted=false;finishedQuote=true;}
      else cell+=c;
      continue;
    }
    if(c===delimiter){pushCell();continue;}
    if(c==='\n'||c==='\r'){if(c==='\r'&&value[i+1]==='\n')i++;pushRow();continue;}
    if(c==='"'&&!cell.trim()&&!finishedQuote){cell='';quoted=true;continue;}
    if(c==='"'||(finishedQuote&&!/\s/.test(c)))throw new Error('Проверьте кавычки в CSV.');
    if(!finishedQuote)cell+=c;
  }
  if(quoted)throw new Error('Незакрытые кавычки в CSV.');
  pushRow();return rows;
}

/** Accept only actual user-supplied sample data, never synthesize Pantone identifiers. */
export function parseScreenBook(text:string,filename:string):ScreenInkSample[] {
  if(new TextEncoder().encode(text).length>MAX_SCREEN_BOOK_BYTES)throw new Error('Файл книги красок должен быть не больше 750 КБ.');
  const clean=text.replace(/^\uFEFF/,'').trim();
  if(!clean)throw new Error('Файл пуст.');
  let entries:unknown;
  if(filename.toLowerCase().endsWith('.json')){
    let value:any;
    try{value=JSON.parse(clean);}catch{throw new Error('Некорректный JSON.');}
    entries=Array.isArray(value)?value:value?.samples??value?.book??value?.colors;
  }else if(filename.toLowerCase().endsWith('.csv')){
    const [header,...rows]=csvRows(clean);
    const names=header?.map(v=>v.toLocaleLowerCase().trim())??[];
    const index=(...options:string[])=>names.findIndex(v=>options.includes(v));
    const name=index('name','название','pantone','код'),hex=index('hex','цвет');
    const rgb=[index('r'),index('g'),index('b')];
    if(name<0||(hex<0&&rgb.some(i=>i<0)))throw new Error('CSV должен содержать заголовки name и hex (либо name, r, g, b).');
    entries=rows.map((row,i)=>{
      if(row.length!==names.length)throw new Error('Строка '+(i+2)+': неверное количество столбцов.');
      return {name:row[name],hex:row[hex],rgb:rgb.every(i=>i>=0)?rgb.map(i=>row[i]!==undefined&&/^\d{1,3}$/.test(row[i])?Number(row[i]):NaN):undefined};
    });
  }else throw new Error('Поддерживаются файлы JSON и CSV.');
  if(!Array.isArray(entries)||!entries.length||entries.length>MAX_SCREEN_BOOK_COLORS)throw new Error('Нужен список от 1 до '+MAX_SCREEN_BOOK_COLORS+' цветов.');
  const used=new Set<string>();
  return entries.map((entry,i)=>{
    const sample=entry as {name?:unknown;hex?:unknown;rgb?:unknown;labD50?:unknown;cmyk?:unknown}|null;
    const name=fmtName(sample?.name),hex=colorHex(sample?.hex,sample?.rgb);
    if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||!hex)throw new Error('Цвет №'+(i+1)+': укажите название и корректный HEX/RGB.');
    const key=name.toLocaleLowerCase('ru');
    if(used.has(key))throw new Error('Повторяющийся цвет: '+name);
    used.add(key);
    if(sample?.labD50!==undefined){if(!validLabD50(sample.labD50)||sample.cmyk!==undefined)throw new Error('Цвет №'+(i+1)+': некорректный Lab D50.');return {name,hex:screenLabD50ToHex(sample.labD50),labD50:sample.labD50};}
    if(sample?.cmyk!==undefined){if(!validScreenCmyk(sample.cmyk))throw new Error('Цвет №'+(i+1)+': некорректный CMYK.');return {name,hex:screenCmykToApproxHex(sample.cmyk),cmyk:sample.cmyk};}
    return {name,hex};
  });
}
