import type { Db } from './db';
import { parseMetrikaCounterId, type MetrikaSettings } from '../../shared/counterSettings';
import { HttpError } from './guards';

const key='metrika-counter-id';
const replayKey='metrika-webvisor';

export function metrikaSettings(db:Db):MetrikaSettings {
  const counterId=parseMetrikaCounterId(db.getSetting(key)) ?? '';
  return {counterId,webvisor:!!counterId && db.getSetting(replayKey)==='1'};
}

export function saveMetrikaSettings(db:Db, raw:unknown):MetrikaSettings {
  const obj=raw&&typeof raw==='object' ? raw as Record<string,unknown> : {};
  const id=parseMetrikaCounterId(obj.counterId);
  if (id===null) throw new HttpError(400,'Укажите номер счётчика Яндекс Метрики (только цифры) или оставьте поле пустым.');
  if (obj.webvisor!==undefined && typeof obj.webvisor!=='boolean') throw new HttpError(400,'Проверьте настройку Вебвизора.');
  const current=metrikaSettings(db);
  // Старому клиенту, который не передаёт флаг, не включаем запись на новом счётчике.
  const webvisor=!!id && (typeof obj.webvisor==='boolean' ? obj.webvisor : id===current.counterId&&current.webvisor);
  db.db.transaction(()=>{
    db.setSetting(key,id);
    db.setSetting(replayKey,webvisor?'1':'0');
  })();
  return {counterId:id,webvisor};
}

export function metrikaPage(html:string,settings:MetrikaSettings):string {
  const id=parseMetrikaCounterId(settings.counterId);
  return id ? html.replace('</head>',`  <meta name="cml-metrika-counter" content="${id}">${settings.webvisor===true?'\n  <meta name="cml-metrika-webvisor" content="1">':''}\n</head>`) : html;
}
