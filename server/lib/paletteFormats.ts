import * as XLSX from 'xlsx';
import { HttpError } from './guards';
import {
  COLOR_EXPERT_COLOR_LIMIT, COLOR_EXPERT_FILE_LIMIT, parseColorExpert, spectrumToHex,
  type ImportedSupplierColor,
} from './colorExpert';

/** Отображаемые данные отделены от неизменяемого оригинального измерения. */
export interface ImportedPaletteColor {
  code: string;
  hex: string;
  name?: string;
  description?: string;
  lab?: ImportedSupplierColor['lab'];
  spectrum?: ImportedSupplierColor['spectrum'];
  measuredHex?: string;
}
export interface PaletteFile { originalname: string; buffer: Buffer }
type PaletteInfo = { name: string; supplier: string };
type Cell = string | number | null | undefined;
type Table = Cell[][];
const ROW_LIMIT = COLOR_EXPERT_COLOR_LIMIT + 1;
const COL_LIMIT = 128;
const UTF8 = new TextDecoder('utf-8', { fatal: true });
const fail = (msg: string): never => { throw new HttpError(400,msg); };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (v:unknown,min:number,max:number):v is number=>typeof v==='number' && Number.isFinite(v) && v>=min && v<=max;
const HEX = /^#[0-9a-f]{6}$/i;
const isBlank = (v: Cell) => v == null || (typeof v === 'string' && !v.trim());
const wavelengths = Array.from({length:31},(_,i)=>400+i*10);
const padding = [360,370,380,390,710,720,730,740,750,760,770,780];

function checkedText(value:unknown, max:number, field:string, required=false, multiline=false): string|undefined {
  const pattern=multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  if(value==null) { if(required) return fail('Укажите '+field+'.'); return; }
  if(typeof value!=='string' || value.length>max || pattern.test(value)) return fail('Некорректное поле «'+field+'» (до '+max+' символов).');
  const str=value.trim();
  if(required&&!str) return fail('Укажите '+field+'.');
  return str || undefined;
}
function checkedHex(v:unknown, field='HEX'): string {
  if(typeof v!=='string' || !HEX.test(v.trim())) return fail('Некорректный '+field+' (формат #RRGGBB).');
  return v.trim().toLowerCase();
}
function checkedLab(v:unknown):ImportedPaletteColor['lab'] {
  if(!object(v) || !number(v.l,0,100) || !number(v.a,-200,200) || !number(v.b,-200,200)
    || !number(v.lightSource,0,1000) || !Number.isInteger(v.lightSource) || (v.angle!==2 && v.angle!==10))
    return fail('Некорректные данные LAB или условия измерения.');
  return {l:v.l,a:v.a,b:v.b,lightSource:v.lightSource,angle:v.angle};
}
function checkedSpectrum(v:unknown):ImportedPaletteColor['spectrum'] {
  if(!object(v) || v.start!==400 || v.step!==10 || !Array.isArray(v.values) || v.values.length!==31
    || !v.values.every(x=>number(x,0,200))) return fail('Некорректный спектр отражения 400–700 нм (31 значение).');
  return {start:400,step:10,values:v.values};
}
function checkedColor(v:unknown):ImportedPaletteColor {
  if(!object(v)) return fail('Некорректная запись цвета.');
  const result: ImportedPaletteColor = {
    code:checkedText(v.code,80,'артикул',true)!,
    hex:checkedHex(v.hex),
  };
  const name=checkedText(v.name,100,'название');
  const description=checkedText(v.description,500,'описание',false,true);
  if(name) result.name=name;
  if(description) result.description=description;
  if(v.lab!==undefined) result.lab=checkedLab(v.lab);
  if(v.spectrum!==undefined) result.spectrum=checkedSpectrum(v.spectrum);
  if(v.measuredHex!==undefined) result.measuredHex=checkedHex(v.measuredHex,'измеренный HEX');
  else if(result.spectrum) result.measuredHex=spectrumToHex(result.spectrum.values);
  return result;
}
function checkedList(raw:unknown):ImportedPaletteColor[] {
  if(!Array.isArray(raw)||raw.length>COLOR_EXPERT_COLOR_LIMIT) return fail('Допустимо до 1000 цветов в одном файле.');
  const seen=new Set<string>();
  return raw.map((v,i)=>{
    try{
      const color=checkedColor(v);
      const key=color.code.toLowerCase();
      if(seen.has(key)) fail('Повторяется артикул «'+color.code+'».');
      seen.add(key);
      return color;
    } catch(e) { if(e instanceof HttpError) return fail('Цвет № '+(i+1)+': '+e.message); throw e; }
  });
}
function parseJson(bytes:Buffer):ImportedPaletteColor[] {
  let raw:unknown;
  try { raw=JSON.parse(UTF8.decode(bytes)); } catch { return fail('Файл JSON повреждён или имеет неверную кодировку.'); }
  if(!object(raw)||raw.format!=='cmlabs-palette'||raw.version!==1) return fail('Неизвестный формат JSON палитры Custom Merch Labs.');
  return checkedList(raw.colors);
}
function decodeNumber(v:Cell):number {
  if(typeof v==='number') return v;
  if(typeof v==='string' && /^[+-]?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(v.trim()))
    return Number(v.trim().replace(',','.'));
  return NaN;
}
function cellText(v:Cell):string|undefined {
  return v==null ? undefined : String(v);
}
function normHeader(v:Cell):string {
  return String(v??'').trim().toLowerCase().replace(/\s+/g,' ');
}

/** BIFF8, только таблица; формулы не вычисляются, VBA и ссылки не импортируются. */
function readXls(bytes:Buffer): Table {
  if(bytes.length<512 || !bytes.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')))
    return fail('Ожидается файл Excel 97–2003 (.xls).');
  try {
    const book=XLSX.read(bytes,{type:'buffer',dense:true,sheets:0,sheetRows:ROW_LIMIT+1,cellFormula:true,cellHTML:false,bookVBA:false});
    const sheet=book.Sheets[book.SheetNames[0]];
    if(!sheet || !sheet['!ref']) return fail('В файле Excel нет таблицы.');
    const range=XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
    if(range.s.r!==0 || range.s.c!==0 || range.e.r>=ROW_LIMIT || range.e.c>=COL_LIMIT)
      return fail('Таблица Excel должна начинаться с A1 и содержать не более 1000 цветов и 128 столбцов.');
    const dense=sheet['!data'] as (XLSX.CellObject|undefined)[][]|undefined;
    return Array.from({length:range.e.r+1},(_,r)=>
      Array.from({length:range.e.c+1},(_,c)=>{
        const cell=dense?.[r]?.[c];
        if(!cell || cell.t==='z') return undefined;
        if(cell.f!==undefined || cell.F!==undefined) return fail('Формулы в таблице цветов не поддерживаются.');
        if(typeof cell.v!=='string' && typeof cell.v!=='number') return fail('В таблице цветов допустимы только числа и текст.');
        return cell.v;
      }));
  } catch(e) {
    if(e instanceof HttpError) throw e;
    return fail('Не удалось прочитать таблицу Excel 97–2003. Проверьте файл.');
  }
}
/** UTF-8 CSV с запятой, точкой с запятой или табуляцией, кавычки RFC 4180. */
function readCsv(bytes:Buffer):Table {
  let str:string;
  try { str=UTF8.decode(bytes); } catch { return fail('Файл CSV должен быть в кодировке UTF-8.'); }
  if(!str.trim()) return fail('В файле CSV нет таблицы.');
  const first=str.split(/\r?\n/,1)[0].replace(/"(?:""|[^"])*"/g,'');
  const candidates=[',',';','\t'].map(delimiter=>({delimiter,count:first.split(delimiter).length}));
  const sep=candidates.sort((a,b)=>b.count-a.count)[0].delimiter;
  const rows:Table=[];
  let row:Cell[]=[], field='', quoted=false, closed=false;
  const append=()=>{ if(row.length>=COL_LIMIT) fail('Слишком много столбцов CSV.'); row.push(field); field='';closed=false; };
  const finish=()=>{ append(); if(row.some(v=>!isBlank(v))){ if(rows.length>=ROW_LIMIT) fail('Допустимо до 1000 цветов в одном файле.');rows.push(row); } row=[]; };
  for(let i=0;i<str.length;i++){
    const ch=str[i];
    if(quoted){
      if(ch==='"' && str[i+1]==='"'){field+='"';i++;}
      else if(ch==='"'){quoted=false;closed=true;}
      else field+=ch;
    } else if(ch===sep) append();
    else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&str[i+1]==='\n')i++;finish();}
    else if(ch==='"'&&!field&&!closed) quoted=true;
    else if(ch==='"'||closed) return fail('Некорректные кавычки в CSV.');
    else field+=ch;
  }
  if(quoted) return fail('Незакрытые кавычки в CSV.');
  if(row.length||field||closed) finish();
  return rows;
}

const CSV_MARKER='CMLABS-CSV-V1';
/** Excel и другие таблицы не должны интерпретировать пользовательские строки как формулы. */
function csvText(v:string):string {
  return /^[\s]*[=+\-@]|^[\t\r\n']/.test(v) ? "'"+v : v;
}
function csvUnescape(v:Cell):Cell {
  return typeof v==='string'&&v.startsWith("'")&&csvText(v.slice(1))===v ? v.slice(1) : v;
}
function parseTable(table:Table):ImportedPaletteColor[] {
  if(!table.length) return fail('В файле нет таблицы цветов.');
  const columns=table[0].map(normHeader);
  const index=(...aliases:string[])=>columns.findIndex(v=>aliases.includes(v));
  const codeCol=index('артикул','код','code');
  const nameCol=index('имя','название','name');
  const descriptionCol=index('примечания','описание','description','notes');
  const hexCol=index('hex','#rrggbb');
  const measuredHexCol=index('измеренный hex','measuredhex');
  const lightCol=index('источник света (код)','источник света','light source','lightsource');
  const angleCol=index('угол','angle');
  const labCols=[index('l','l*'),index('a','a*'),index('b','b*'),lightCol,angleCol];
  const spectralCols=wavelengths.map(w=>index(w+'nm',w+' nm',w+' нм',String(w)));
  const padCols=padding.map(w=>index(w+'nm',w+' nm',w+' нм',String(w))).filter(c=>c>=0);
  const marker=index(CSV_MARKER.toLowerCase());
  if(codeCol<0&&nameCol<0) return fail('Не найден заголовок «Артикул» или «Имя».');
  if(hexCol<0&&!spectralCols.every(c=>c>=0)) return fail('В таблице нужен HEX или полный спектр 400–700 нм.');
  const colors:ImportedPaletteColor[]=[];
  for(let r=1;r<table.length;r++){
    const row=table[r];
    if(!row.some(v=>!isBlank(v))) continue;
    try{
      const get=(col:number):Cell=>col<0?undefined:row[col];
      const text=(col:number)=>cellText(marker>=0&&get(marker)==='1'?csvUnescape(get(col)):get(col));
      const code=text(codeCol<0?nameCol:codeCol);
      const value:Record<string,unknown>={code,name:text(nameCol),description:text(descriptionCol)};
      const spectrumPresent=spectralCols.some(c=>!isBlank(get(c)));
      if(spectrumPresent){
        if(!spectralCols.every(c=>c>=0) || padCols.some(c=>!isBlank(get(c))&&decodeNumber(get(c))!==0))
          fail('Поддерживается спектр 400–700 нм; за его пределами допустимы лишь нулевые заполнители.');
        const spectrum=checkedSpectrum({start:400,step:10,values:spectralCols.map(c=>decodeNumber(get(c)))})!;
        value.spectrum=spectrum;
        value.measuredHex=spectrumToHex(spectrum.values);
      }
      if(labCols.some(c=>!isBlank(get(c)))){
        const light=get(lightCol);
        // ColorExpert .colors хранит D65 как числовой код 4.
        value.lab=checkedLab({l:decodeNumber(get(labCols[0])),a:decodeNumber(get(labCols[1])),b:decodeNumber(get(labCols[2])),
          lightSource: typeof light==='string'&&light.trim().toUpperCase()==='D65'?4:decodeNumber(light),angle:decodeNumber(get(angleCol))});
      }
      if(!isBlank(get(measuredHexCol))) value.measuredHex=checkedHex(get(measuredHexCol),'измеренный HEX');
      value.hex=!isBlank(get(hexCol))?get(hexCol):value.measuredHex;
      colors.push(checkedColor(value));
    } catch(e) { if(e instanceof HttpError) return fail('Строка № '+(r+1)+': '+e.message); throw e; }
  }
  if(codeCol>=0) return checkedList(colors);
  // ColorExpert Excel не содержит отдельного артикула. Имя сохраняем, одинаковые
  // полные записи объединяем, разные измерения с тем же именем получают уникальный артикул.
  const seen=new Set<string>(), reserved=new Set(colors.map(c=>c.code.toLowerCase())), used=new Set<string>();
  return colors.flatMap(color=>{
    const fingerprint=JSON.stringify({...color,code:color.code.toLowerCase()});
    if(seen.has(fingerprint)) return [];
    seen.add(fingerprint);
    if(used.has(color.code.toLowerCase())){
      const base=color.code;
      for(let i=2;;i++){
        const suffix=' ('+i+')', next=base.slice(0,80-suffix.length)+suffix;
        if(!reserved.has(next.toLowerCase())&&!used.has(next.toLowerCase())){color.code=next;break;}
      }
    }
    used.add(color.code.toLowerCase());
    return [color];
  });
}
export function parsePalette(file:PaletteFile):ImportedPaletteColor[] {
  if(!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length || file.buffer.length>COLOR_EXPERT_FILE_LIMIT)
    return fail('Выберите файл палитры объёмом до 3 МБ.');
  const ext=file.originalname.toLowerCase().match(/\.[a-z]+$/)?.[0];
  switch(ext){
    case '.colors': return parseColorExpert(file.buffer).map(c=>({...c,measuredHex:c.hex}));
    case '.json': return parseJson(file.buffer);
    case '.xls': return parseTable(readXls(file.buffer));
    case '.csv': return parseTable(readCsv(file.buffer));
    default: return fail('Поддерживаются файлы .colors, .xls, .csv и .json.');
  }
}
function exportTable(colors:ImportedPaletteColor[]):Table {
  return [
    ['Артикул','Имя','Примечания','HEX','Измеренный HEX','L','a','b','Источник света (код)','Угол',...wavelengths.map(w=>w+'nm')],
    ...colors.map(c=>[c.code,c.name??'',c.description??'',c.hex,c.measuredHex??'',
      c.lab?.l,c.lab?.a,c.lab?.b,c.lab?.lightSource,c.lab?.angle,...(c.spectrum?.values??[])]),
  ];
}
export function exportPalette(format:string,palette:PaletteInfo,colors:ImportedPaletteColor[]):{buffer:Buffer;extension:string;contentType:string} {
  const safe=checkedList(colors);
  switch(format.toLowerCase()){
    case 'json': return {buffer:Buffer.from(JSON.stringify({format:'cmlabs-palette',version:1,name:palette.name,supplier:palette.supplier,colors:safe}),'utf8'),extension:'json',contentType:'application/json; charset=utf-8'};
    case 'xls': {
      const book=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(exportTable(safe)),'result');
      return {buffer:XLSX.write(book,{type:'buffer',bookType:'xls'}),extension:'xls',contentType:'application/vnd.ms-excel'};
    }
    case 'csv': {
      const rows=exportTable(safe);
      // Явная версия позволяет восстановить защитные апострофы только в нашем CSV.
      // Все 41 столбец присутствуют даже в строках без измерений.
      const fields=rows[0].length;
      const body=rows.map((row,i)=>Array.from({length:fields+1},(_,c)=>{
        const v=c===fields?(i===0?CSV_MARKER:'1'):row[c];
        const str=typeof v==='string'?csvText(v):String(v??'');
        return '"'+str.replace(/"/g,'""')+'"';
      }).join(';')).join('\r\n');
      return {buffer:Buffer.from('\uFEFF'+body+'\r\n','utf8'),extension:'csv',contentType:'text/csv; charset=utf-8'};
    }
    default: return fail('Неизвестный формат экспорта палитры.');
  }
}
