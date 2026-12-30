import { defaultSeo, parseSeo, siteOrigin, type Seo } from '../../shared/seo';
import type { Db } from './db';
import { HttpError } from './guards';

export function seoSettings(db:Db, publicUrl?:string) {
  const saved=db.getSetting('seo');
  const seo:Seo=saved ? {...defaultSeo,...JSON.parse(saved)} : defaultSeo;
  // Не переносим разрешение индексировать сайт на другой домен или тестовый стенд.
  let origin='';
  try { origin=siteOrigin(db.getSetting('seo-domain')||publicUrl); } catch { /* Нет корректного публичного HTTPS-адреса. */ }
  return { ...seo,origin,indexing:!!origin && origin===db.getSetting('seo-origin') && seo.indexing };
}

export function saveSeo(db:Db,raw:unknown,publicUrl?:string) {
  let {origin}=seoSettings(db,publicUrl);
  let seo:Seo;
  try {
    seo=parseSeo(raw);
    if (raw && typeof raw==='object' && 'origin' in raw) {
      if (typeof raw.origin!=='string') throw new Error('Проверьте адрес сайта.');
      origin=siteOrigin(raw.origin.trim() || publicUrl);
    }
  }
  catch(e) { throw new HttpError(400,(e as Error).message); }
  if (seo.indexing && !origin) throw new HttpError(400,'Для индексации укажите адрес сайта с HTTPS.');
  db.db.transaction(()=>{
    db.setSetting('seo',JSON.stringify(seo));
    db.setSetting('seo-origin',origin);
    db.setSetting('seo-domain',origin===publicUrl?.replace(/\/$/,'')?'':origin);
  })();
  return {...seo,origin};
}

export function escapeHtml(value:string) {
  return value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}

export function pageHtml(template:string,seo:Seo & {origin:string},canonicalPath='/') {
  const title=escapeHtml(seo.title), description=escapeHtml(seo.description);
  const socialTitle=escapeHtml(seo.socialTitle||seo.title), socialDescription=escapeHtml(seo.socialDescription||seo.description);
  const canonical=seo.origin && escapeHtml(seo.origin+canonicalPath);
  const tags=[
    '<title>'+title+'</title>',
    '<meta name="description" content="'+description+'">',
    '<meta name="robots" content="'+(seo.indexing?'index,follow':'noindex,nofollow')+'">',
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="ru_RU">',
    seo.keywords && '<meta name="keywords" content="'+escapeHtml(seo.keywords)+'">',
    '<meta property="og:title" content="'+socialTitle+'">',
    '<meta property="og:description" content="'+socialDescription+'">',
    '<meta name="twitter:title" content="'+socialTitle+'">',
    '<meta name="twitter:description" content="'+socialDescription+'">',
    canonical && '<link rel="canonical" href="'+canonical+'">',
    canonical && '<meta property="og:url" content="'+canonical+'">',
    seo.image && '<meta property="og:image" content="'+escapeHtml(seo.image)+'">',
    '<meta name="twitter:card" content="'+(seo.image?'summary_large_image':'summary')+'">',
    seo.google && '<meta name="google-site-verification" content="'+escapeHtml(seo.google)+'">',
    seo.yandex && '<meta name="yandex-verification" content="'+escapeHtml(seo.yandex)+'">',
  ];
  return template.replace(/<title>.*?<\/title>/,()=>tags.filter(Boolean).join('\n  '));
}
