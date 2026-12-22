import { api, ApiError, h } from './api';
import { parseSeo, seoLimits, type Seo } from '../../shared/seo';

export async function seoView(panel:HTMLElement) {
  const url='/api/admin/seo';
  const saved=await api<Seo & {origin:string}>(url,{admin:true});
  const indexing=h('input',{type:'checkbox',checked:saved.indexing,disabled:!saved.origin});
  const field=(key:keyof typeof seoLimits,title:string,placeholder='')=>{
    const params={name:key,value:saved[key],maxLength:seoLimits[key],placeholder,required:key==='title'||key==='description'};
    return h('label',{class:'f'},h('span',{},title),key==='description'?
      h('textarea',{...params,rows:4}):h('input',{...params,type:key==='image'?'url':'text'}));
  };
  const submit=h('button',{class:'primary',type:'submit'},'Сохранить SEO');
  const status=h('div',{role:'status'});
  const map=h('a',{href:'/sitemap.xml',target:'_blank',rel:'noopener',hidden:!saved.indexing},'sitemap.xml');
  const form=h('form',{class:'card'},
    h('h2',{},'SEO и индексация'),
    h('div',{class:saved.origin?'muted':'warn'},saved.origin?'Публичный адрес — '+saved.origin:
      'Для включения индексации задайте PUBLIC_URL с https:// в окружении сервера и перезапустите его.'),
    h('label',{class:'row'},indexing,'Разрешить индексацию главной страницы'),
    h('div',{class:'muted small-t'},'Админка, API и загруженные файлы всегда помечены noindex. Для проверки метатегов откройте сайт через сервер конструктора.'),
    field('title','Заголовок страницы'),field('description','Описание для поиска'),
    field('image','Обложка для соцсетей и мессенджеров','https://…'),
    h('h3',{},'Подтверждение прав на сайт'),
    h('div',{class:'muted small-t'},'Вставьте значение content из метатега без кавычек. Эти поля можно оставить пустыми.'),
    field('google','Google Search Console'),field('yandex','Яндекс Вебмастер'),
    h('div',{class:'row',style:{flexWrap:'wrap'}},submit,h('a',{href:'/robots.txt',target:'_blank',rel:'noopener'},'robots.txt'),map),status);
  form.onsubmit=async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled=true;
    try {
      const json=parseSeo({...Object.fromEntries(new FormData(form)),indexing:indexing.checked});
      const result=await api<Seo>(url,{admin:true,json,method:'PUT'});
      map.hidden=!result.indexing;
      status.className='ok';
      status.textContent=result.indexing?'Сохранено. Индексация разрешена.':'Сохранено. Для главной страницы задан noindex.';
    } catch(e) {
      status.className='err';
      status.textContent=e instanceof ApiError || e instanceof Error ? e.message : 'Не удалось сохранить SEO.';
    } finally { submit.disabled=false; }
  };
  panel.replaceChildren(form);
}
