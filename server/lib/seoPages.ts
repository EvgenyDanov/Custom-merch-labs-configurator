import {parseSeoPages,seoPagePath,type SeoPage} from '../../shared/seoPages';
import type {Seo} from '../../shared/seo';
import type {Db} from './db';
import {HttpError} from './guards';
import {pageHtml,escapeHtml} from './seo';

const KEY='seo-pages';
export function seoPages(db:Db):SeoPage[]{
  try{return parseSeoPages(JSON.parse(db.getSetting(KEY)||'[]'));}catch{return [];}
}
export function liveSeoPages(db:Db):SeoPage[]{
  const pages=seoPages(db).filter(p=>p.published);
  if(!pages.some(p=>p.productId))return pages;
  const ids=new Set(db.listPublished().map(p=>p.id));
  return pages.filter(p=>!p.productId||ids.has(p.productId));
}
export function saveSeoPages(db:Db,raw:unknown):SeoPage[]{
  let pages:SeoPage[];
  try{pages=parseSeoPages(raw);}catch(e){throw new HttpError(400,(e as Error).message);}
  const ids=new Set(db.listPublished().map(p=>p.id));
  for(const p of pages)if(p.published&&p.productId&&!ids.has(p.productId))
    throw new HttpError(400,'Сначала опубликуйте связанное изделие или выберите общую страницу.');
  db.setSetting(KEY,JSON.stringify(pages));
  return pages;
}
export function seoNavigation(pages:SeoPage[]):string{
  if(!pages.length)return '';
  return '<nav id="seo-public-navigation" class="seo-public-navigation" aria-label="Изделия и услуги"><h2>Изделия и услуги</h2><ul>'+
    pages.map(p=>'<li><a href="'+seoPagePath(p.slug)+'">'+escapeHtml(p.h1)+'</a></li>').join('')+'</ul></nav>';
}
export function insertSeoNavigation(template:string,pages:SeoPage[],seo?:Pick<Seo,'homeHeading'|'homeIntro'>):string{
  // Preserve links in the initial response and the interactive order sidebar.
  const content=(seo?.homeHeading?'<h1>'+escapeHtml(seo.homeHeading)+'</h1>':'')+
    (seo?.homeIntro?'<p>'+escapeHtml(seo.homeIntro)+'</p>':'')+seoNavigation(pages).replace('id="seo-public-navigation" ','');
  const section=content?'<section id="seo-public-navigation" class="seo-public-navigation">'+content+'</section>':'';
  return template.replace(/(<aside\b[^>]*\bid="side"[^>]*>)(<\/aside>)/,(_,open,close)=>open+section+close);
}
export function landingHtml(page:SeoPage,seo:Seo&{origin:string},pages:SeoPage[]):string{
  const path=seoPagePath(page.slug);
  const localSeo={...seo,title:page.title,description:page.description,keywords:'',socialTitle:page.title,socialDescription:page.description,image:''};
  const link=page.productId?'/?product='+encodeURIComponent(page.productId):'/';
  const paragraphs=page.body.split(/\r?\n\s*\r?\n/).filter(Boolean).map(p=>'<p>'+escapeHtml(p)+'</p>').join('');
  const template='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title></title><link rel="icon" href="/api/branding/icon"><style>'+
    '*{box-sizing:border-box}body{margin:0;background:#eceff4;color:#182738;font:16px/1.65 system-ui,-apple-system,sans-serif}main{max-width:780px;margin:0 auto;padding:24px}article{background:white;border:1px solid #d8dfe8;border-radius:20px;padding:clamp(20px,5vw,46px);margin:24px 0;overflow-wrap:anywhere}h1{font-size:clamp(28px,5vw,43px);line-height:1.16;margin:0 0 24px}h2{font-size:20px}p{white-space:pre-line}a{color:#244166}a:focus-visible{outline:3px solid #a56300;outline-offset:3px}.cta{display:inline-block;background:#ffca60;color:#211900;border-radius:12px;padding:13px 20px;font-weight:650;text-decoration:none;margin-top:16px}.seo-public-navigation ul{padding-left:22px}li{margin:7px 0}@media(max-width:480px){main{padding:14px}article{margin:16px 0}}'+
    '</style></head><body><main><a href="/">← Конструктор</a><article><h1>'+escapeHtml(page.h1)+'</h1><p>'+escapeHtml(page.description)+'</p>'+paragraphs+
    '<a class="cta" href="'+escapeHtml(link)+'">Открыть конструктор'+(page.productId?' для этого изделия':'')+'</a></article>'+seoNavigation(pages.filter(p=>p.slug!==page.slug))+'</main></body></html>';
  return pageHtml(template,localSeo,path);
}