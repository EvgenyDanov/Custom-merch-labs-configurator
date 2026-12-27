import fs from 'node:fs';
import path from 'node:path';
import type {Db} from './db';
import {SCREEN_SETTINGS_KEY} from './screenQuote';
import {defaultScreenSettings,parseScreenSettings,type ScreenPrintingSettings} from '../../shared/screenSettings';
import {parseAcbBook} from '../../shared/screenAcbImport';

/** Operator supplies their authorized ACB files outside the public source tree. No network calls. */
export const BASE_SCREEN_BOOK_FILES=[
  'PANTONE Solid Coated-V4.acb','PANTONE Solid Uncoated-V4.acb',
  'PANTONE Metallics Solid Coated.acb','PANTONE Pastels & Neons Coated.acb',
] as const;
const SEED_KEY='screen-printing-base-books-v1';
const limit=750*1024;
const key=(name:string)=>name.toLocaleLowerCase('ru');

/** Idempotent, transactional initial import. A seeded or already present book is never restored
 * after deletion, nor replaced after an administrator edits it. Product availability is never modified. */
export function seedScreenBooks(db:Db, warn:(message:string)=>void=message=>console.warn(message)):string[] {
  const dir=path.join(db.dataDir,'screen-books');
  if(!fs.existsSync(dir))return [];
  try{
    const dirStat=fs.lstatSync(dir);
    if(!dirStat.isDirectory()||dirStat.isSymbolicLink()){warn('Шелкография: screen-books должна быть обычной папкой в DATA_DIR.');return [];}
    return db.db.transaction(()=>{
      const marker=db.getSetting(SEED_KEY),raw=db.getSetting(SCREEN_SETTINGS_KEY);
      let seeded=new Set<string>();let settings:ScreenPrintingSettings=defaultScreenSettings();
      try{
        if(marker){const parsed:unknown=JSON.parse(marker);if(!Array.isArray(parsed)||parsed.some(v=>!BASE_SCREEN_BOOK_FILES.includes(v)))throw new Error('marker');seeded=new Set(parsed);}
        if(raw){const parsed=parseScreenSettings(JSON.parse(raw));if(!parsed.ok)throw new Error('settings');settings=parsed.settings;}
      }catch{warn('Шелкография: автозагрузка пропущена, проверьте сохранённые настройки.');return [];}
      const imported:string[]=[];let changed=false,markerChanged=false;
      for(const filename of BASE_SCREEN_BOOK_FILES){
        if(seeded.has(filename))continue;
        const file=path.join(dir,filename),bookName=filename.slice(0,-4),nameKey=key(bookName);
        if(!fs.existsSync(file))continue;
        // Preserve an existing book with the same name, even if its colors were edited manually.
        if((settings.book.length&&key(settings.bookName??'Текущая книга')===nameKey)||settings.savedBooks?.some(b=>key(b.name)===nameKey)){
          seeded.add(filename);markerChanged=true;continue;
        }
        try{
          const stat=fs.lstatSync(file);
          if(!stat.isFile()||stat.isSymbolicLink()||stat.size<20||stat.size>limit)throw new Error('недопустимый тип или размер файла');
          const bytes=fs.readFileSync(file);if(bytes.byteLength>limit)throw new Error('файл слишком большой');
          const parsed=parseAcbBook(Uint8Array.from(bytes).buffer,filename);
          const candidate=structuredClone(settings);
          if(filename===BASE_SCREEN_BOOK_FILES[0]&&!parsed.referenceOnly&&!candidate.book.length){candidate.book=parsed.samples;candidate.bookName=parsed.name;}
          else candidate.savedBooks=[...(candidate.savedBooks??[]),{name:parsed.name,samples:parsed.samples,referenceOnly:parsed.referenceOnly}];
          const checked=parseScreenSettings(candidate);
          if(!checked.ok)throw new Error(checked.errors[0]??'проверьте библиотеку');
          settings=checked.settings;seeded.add(filename);markerChanged=true;changed=true;imported.push(parsed.name);
        }catch(e){warn('Шелкография: не удалось загрузить '+filename+': '+(e instanceof Error?e.message:'ошибка чтения'));}
      }
      if(changed)db.setSetting(SCREEN_SETTINGS_KEY,JSON.stringify(settings));
      if(markerChanged)db.setSetting(SEED_KEY,JSON.stringify([...seeded]));
      return imported;
    })();
  }catch{warn('Шелкография: автозагрузка базовых книг пропущена, существующие настройки сохранены.');return [];}
}
