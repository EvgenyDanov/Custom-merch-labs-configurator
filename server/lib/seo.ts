import { defaultSeo, parseSeo, siteOrigin, type Seo } from '../../shared/seo';
import type { Db } from './db';
import { HttpError } from './guards';

export function seoSettings(db:Db, publicUrl?:string) {
  const saved=db.getSetting('seo');
  const seo:Seo=saved ? JSON.parse(saved) : defaultSeo;
  // Не переносим разрешение индексировать сайт на другой домен или тестовый стенд.
  let origin='';
  try { origin=siteOrigin(publicUrl); } catch { /* Нет корректного публичного HTTPS-адреса. */ }
  return { ...seo,origin,indexing:!!origin && origin===db.getSetting('seo-origin') && seo.indexing };
}

export function saveSeo(db:Db,raw:unknown,publicUrl?:string) {
  const {origin}=seoSettings(db,publicUrl);
  let seo:Seo;
  try { seo=parseSeo(raw); }
  catch(e) { throw new HttpError(400,(e as Error).message); }
  if (seo.indexing && !origin) throw new HttpError(400,'Сначала задайте PUBLIC_URL с HTTPS на сервере.');
  db.db.transaction(()=>{
    db.setSetting('seo',JSON.stringify(seo));
    db.setSetting('seo-origin',origin);
  })();
  return {...seo,origin};
}

function escape(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export function pageHtml(template:string,seo:Seo & {origin:string}) {
  const title=escape(seo.title), description=escape(seo.description);
  const canonical=seo.origin && escape(seo.origin+'/');
  const tags=[
    '<title>'+title+'</title>',
    '<meta name="description" content="'+description+'">',
    '<meta name="robots" content="'+(seo.indexing?'index,follow':'noindex,nofollow')+'">',
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="ru_RU">',
    '<meta property="og:title" content="'+title+'">',
    '<meta property="og:description" content="'+description+'">',
    canonical && '<link rel="canonical" href="'+canonical+'">',
    canonical && '<meta property="og:url" content="'+canonical+'">',
    seo.image && '<meta property="og:image" content="'+escape(seo.image)+'">',
    '<meta name="twitter:card" content="'+(seo.image?'summary_large_image':'summary')+'">',
    seo.google && '<meta name="google-site-verification" content="'+escape(seo.google)+'">',
    seo.yandex && '<meta name="yandex-verification" content="'+escape(seo.yandex)+'">',
  ];
  return template.replace(/<title>.*?<\/title>/,()=>tags.filter(Boolean).join('\n  '));
}
