import { api, h } from './api';
import { seoPagesView } from './seoPages';
import { parseSeo, seoLimits, siteOrigin, type Seo } from '../../shared/seo';

export async function seoView(panel:HTMLElement) {
  const url='/api/admin/seo';
  const saved=await api<Seo & {origin:string}>(url,{admin:true});
  const indexing=h('input',{type:'checkbox',checked:saved.indexing});
  const origin=h('input',{type:'url',value:saved.origin,placeholder:'https://merch.example.org',maxLength:280});
  const field=(key:keyof typeof seoLimits,title:string,placeholder='')=>{
    const params={name:key,value:saved[key],maxLength:seoLimits[key],placeholder,required:key==='title'||key==='description'};
    const count=h('small',{class:'muted'});
    const input=(key.toLowerCase().endsWith('description')||key==='homeIntro')?
      h('textarea',{...params,rows:3}):h('input',{...params,type:key==='image'?'url':'text'});
    const update=()=>{count.textContent=' · '+input.value.length+' / '+params.maxLength;};
    input.oninput=update;
    update();
    return h('label',{class:'f'},h('span',{},title,count),input);
  };
  const submit=h('button',{class:'primary',type:'submit'},'Сохранить SEO');
  const status=h('div',{role:'status'});
  const map=h('a',{href:'/sitemap.xml',target:'_blank',rel:'noopener',hidden:!saved.indexing},'sitemap.xml');
  const search=h('div',{class:'seo-preview'});
  const social=h('div',{class:'seo-preview'});
  const form=h('form',{class:'seo-form'},
    h('section',{class:'card'},
      h('h2',{},'SEO и индексация'),
      h('label',{class:'f'},h('span',{},'Основной адрес сайта · canonical'),origin),
      h('div',{class:'muted small-t'},'Укажите домен с HTTPS без пути. Он попадёт в карту сайта и ссылки для соцсетей. Домен и сертификат подключаются на сервере.'),
      h('label',{class:'row'},indexing,'Разрешить индексацию главной страницы'),
      h('div',{class:'muted small-t'},'Админка, API и загрузки всегда помечены noindex.'),
      h('div',{class:'row'},h('a',{href:'/robots.txt',target:'_blank',rel:'noopener'},'robots.txt'),map)),
    h('section',{class:'card'},
      h('h2',{},'Вид в поиске'),search,
      field('title','Заголовок страницы'),field('description','Описание для поиска'),
      field('keywords','Ключевые слова','Через запятую')),
    h('section',{class:'card'},
      h('h2',{},'Видимый текст конструктора'),
      h('p',{class:'muted small-t'},'Необязательно. Отображается внизу панели заказа и доступен без JavaScript. Напишите коротко и по существу.'),
      field('homeHeading','Заголовок H1'),field('homeIntro','Описание конструктора')),
    h('details',{class:'card'},h('summary',{},'Социальные сети и мессенджеры'),
      field('socialTitle','Заголовок карточки','Как в поиске'),field('socialDescription','Описание карточки','Как в поиске'),
      field('image','Ссылка на обложку','https://…'),social),
    h('details',{class:'card'},h('summary',{},'Подтверждение прав на сайт'),
      h('p',{class:'muted small-t'},'Вставьте значение content из метатега без кавычек.'),
      field('google','Google Search Console'),field('yandex','Яндекс Вебмастер')),
    h('div',{class:'row'},submit,status));
  const preview=()=>{
    const data=new FormData(form);
    const value=(key:string)=>String(data.get(key)||'').trim();
    const address=origin.value||'Адрес сайта';
    search.replaceChildren(h('small',{},address),h('strong',{},value('title')),value('description'));
    social.replaceChildren(h('small',{},address),h('strong',{},value('socialTitle')||value('title')),
      value('socialDescription')||value('description'),h('small',{},value('image')||'Без обложки'));
  };
  form.oninput=()=>{preview();status.textContent='';};
  preview();
  form.onsubmit=async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled=true;
    try {
      const seo=parseSeo({...Object.fromEntries(new FormData(form)),indexing:indexing.checked});
      const json={...seo,origin:siteOrigin(origin.value.trim())};
      if (seo.indexing&&!json.origin) throw new Error('Для индексации укажите адрес сайта с HTTPS.');
      const result=await api<typeof json>(url,{admin:true,json,method:'PUT'});
      origin.value=result.origin;
      map.hidden=!result.indexing;
      preview();
      status.className='ok';
      status.textContent=result.indexing?'Сохранено. Индексация разрешена.':'Сохранено. Индексация выключена.';
    } catch(e) {
      status.className='err';
      status.textContent=(e as Error).message;
    } finally { submit.disabled=false; }
  };
  const pages=h('div',{class:'seo-page-editor'});
  panel.replaceChildren(form,pages);
  try{await seoPagesView(pages);}catch(e){pages.replaceChildren(h('p',{class:'err'},(e as Error).message));}
}
