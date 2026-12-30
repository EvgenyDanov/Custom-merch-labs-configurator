import {api,h} from './api';
import {parseSeoPages,seoPageLimits,seoPagePath,validSeoSlug,type SeoPage} from '../../shared/seoPages';

type Catalog={pages:SeoPage[];products:{id:string;name:string}[]};
const endpoint='/api/admin/seo/pages';
export async function seoPagesView(panel:HTMLElement){
  let saved=await api<Catalog>(endpoint,{admin:true});
  const list=h('div',{class:'seo-page-editor'});
  const editor=h('div',{class:'seo-page-editor'});
  const status=h('div',{role:'status'});
  const refreshList=()=>{
    list.replaceChildren(...saved.pages.map((p,i)=>{
      const available=!p.productId||saved.products.some(x=>x.id===p.productId);
      return h('div',{class:'card'},
        h('div',{class:'row'},h('strong',{class:'grow'},p.h1||p.slug),
          h('span',{class:'muted small-t'},p.published?(available?'Опубликована':'Изделие недоступно'):'Черновик')),
        h('p',{class:'muted small-t'},seoPagePath(p.slug)),
        h('div',{class:'row'},h('button',{type:'button',class:'small',onclick:()=>edit(i)},'Редактировать'),
          p.published&&available?h('a',{href:seoPagePath(p.slug),target:'_blank',rel:'noopener'},'Открыть'):null));
    }));
    if(!saved.pages.length)list.append(h('p',{class:'muted'},'Пока нет информационных страниц.'));
  };
  const persist=async(pages:SeoPage[])=>{
    saved=await api<Catalog>(endpoint,{admin:true,method:'PUT',json:parseSeoPages(pages)});
    refreshList();
  };
  const edit=(index:number)=>{
    const original=saved.pages[index]??{slug:'',title:'',h1:'',description:'',body:'',published:false,productId:''};
    const values={...original};
    const slug=h('input',{value:values.slug,maxLength:seoPageLimits.slug,required:true,placeholder:'futbolki-s-printom'});
    const title=h('input',{value:values.title,maxLength:seoPageLimits.title,placeholder:'Заголовок в поиске'});
    const h1=h('input',{value:values.h1,maxLength:seoPageLimits.h1,placeholder:'Основной заголовок страницы'});
    const description=h('textarea',{value:values.description,maxLength:seoPageLimits.description,rows:3});
    const body=h('textarea',{value:values.body,maxLength:seoPageLimits.body,rows:9,placeholder:'Расскажите о технологии, материале, заказе и особенностях изделия. Разделяйте абзацы пустой строкой.'});
    const product=h('select',{},h('option',{value:''},'Общая услуга / конструктор'),...saved.products.map(p=>h('option',{value:p.id},p.name)));
    if(values.productId&&!saved.products.some(p=>p.id===values.productId))product.append(h('option',{value:values.productId},'Недоступное изделие (снимите публикацию или замените)'));
    product.value=values.productId;
    const publish=h('input',{type:'checkbox',checked:values.published});
    const preview=h('div',{class:'seo-preview'});
    const submit=h('button',{type:'submit',class:'primary'},'Сохранить страницу');
    const F=(label:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},label),input);
    const form=h('form',{class:'card seo-page-editor'},
      h('h3',{},index<0?'Новая страница':'Редактирование страницы'),
      F('Адрес (латиница, цифры и дефисы)',slug),
      index>=0&&original.published?h('p',{class:'muted small-t'},'Изменение адреса делает прежнюю ссылку недоступной.'):null,
      F('Связанное изделие / услуга',product),
      F('SEO-заголовок',title),F('Видимый заголовок H1',h1),F('Краткое описание',description),
      F('Полезный текст страницы',body),
      h('label',{class:'row'},publish,'Опубликовать для посетителей'),
      h('p',{class:'muted small-t'},'После публикации появится ссылка в конструкторе. В карту сайта попадут только доступные страницы при включённой индексации. Текст отображается посетителям, а не только поисковым роботам.'),
      h('details',{},h('summary',{},'Предпросмотр'),preview),
      h('div',{class:'row'},submit,h('button',{type:'button',onclick:()=>editor.replaceChildren()},'Отмена'),
        index>=0?h('button',{type:'button',class:'small danger',onclick:async()=>{
          if(!window.confirm('Удалить эту страницу? Её адрес перестанет открываться.'))return;
          status.textContent='';
          try{await persist(saved.pages.filter((_,i)=>i!==index));editor.replaceChildren();status.textContent='Страница удалена.';}
          catch(e){status.className='err';status.textContent=(e as Error).message;}
        }},'Удалить'):null));
    const refresh=()=>{
      preview.replaceChildren(h('small',{},validSeoSlug(slug.value)?seoPagePath(slug.value):'Адрес страницы'),
        h('strong',{},title.value),h('p',{},description.value),h('h3',{},h1.value),h('p',{},body.value),
        h('span',{class:'muted'},product.value?'Открыть конструктор для этого изделия':'Открыть конструктор'));
    };
    form.oninput=refresh;
    form.onsubmit=async e=>{
      e.preventDefault();submit.disabled=true;status.textContent='';status.className='';
      const changed:SeoPage={slug:slug.value,title:title.value,h1:h1.value,description:description.value,body:body.value,productId:product.value,published:publish.checked};
      try{
        const pages=saved.pages.slice();if(index<0)pages.push(changed);else pages[index]=changed;
        await persist(pages);editor.replaceChildren();
        status.className='ok';status.textContent=changed.published?'Страница опубликована.':'Черновик сохранён.';
      }catch(e){status.className='err';status.textContent=(e as Error).message;}
      finally{submit.disabled=false;}
    };
    refresh();editor.replaceChildren(form);
  };
  panel.replaceChildren(h('section',{class:'card seo-page-editor'},
    h('h2',{},'Страницы изделий и услуг'),
    h('p',{class:'muted small-t'},'Добавляйте отдельные страницы с уникальным полезным содержанием. Они открываются без JavaScript и ведут к нужному изделию. Для каждой установки настройки и публикация независимы.'),
    h('button',{type:'button',class:'primary',onclick:()=>edit(-1)},'+ Новая страница'),status,list,editor));
  refreshList();
}