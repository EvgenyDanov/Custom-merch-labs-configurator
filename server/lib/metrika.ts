import type { Db } from './db';
import { parseMetrikaCounterId, type MetrikaSettings } from '../../shared/counterSettings';
import { HttpError } from './guards';

const key='metrika-counter-id';

export function metrikaSettings(db:Db):MetrikaSettings {
  return {counterId:parseMetrikaCounterId(db.getSetting(key)) ?? ''};
}

export function saveMetrikaSettings(db:Db, raw:unknown):MetrikaSettings {
  const id=parseMetrikaCounterId(raw && typeof raw==='object' && 'counterId' in raw ? raw.counterId : null);
  if (id===null) throw new HttpError(400,'Укажите номер счётчика Яндекс Метрики (только цифры) или оставьте поле пустым.');
  db.setSetting(key,id);
  return {counterId:id};
}

export function metrikaPage(html:string,settings:MetrikaSettings):string {
  const id=parseMetrikaCounterId(settings.counterId);
  return id ? html.replace('</head>',`  <meta name="cml-metrika-counter" content="${id}">\n</head>`) : html;
}
