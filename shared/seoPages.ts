export const seoPageLimits={slug:80,title:100,h1:120,description:320,body:12000};
export type SeoPage={slug:string;title:string;h1:string;description:string;body:string;productId:string;published:boolean};
export const seoPagePath=(slug:string)=>'/info/'+slug;
export const validSeoSlug=(slug:string)=>/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)&&slug.length<=seoPageLimits.slug;
export function parseSeoPages(raw:unknown):SeoPage[]{
  if(!Array.isArray(raw)||raw.length>40)throw new Error('Допустимо не более 40 информационных страниц.');
  const slugs=new Set<string>(),titles=new Set<string>();
  return raw.map(item=>{
    if(!item||typeof item!=='object'||typeof item.published!=='boolean'||typeof item.productId!=='string'||item.productId.length>128)
      throw new Error('Проверьте параметры страницы.');
    const page:SeoPage={slug:'',title:'',h1:'',description:'',body:'',published:item.published,productId:item.productId};
    for(const key of Object.keys(seoPageLimits) as Array<keyof typeof seoPageLimits>){
      const value=item[key];
      if(typeof value!=='string'||value.length>seoPageLimits[key]||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))throw new Error('Проверьте длину и содержимое полей страницы.');
      page[key]=value.trim();
    }
    if(!validSeoSlug(page.slug)||slugs.has(page.slug))throw new Error('Укажите уникальный адрес латиницей: буквы, цифры и дефисы.');
    slugs.add(page.slug);
    if(page.published){
      if(!page.title||!page.h1||!page.description||!page.body)throw new Error('Перед публикацией заполните все поля страницы.');
      const title=page.title.toLocaleLowerCase('ru').replace(/\s+/g,' ');
      if(titles.has(title))throw new Error('Опубликованные страницы должны иметь разные заголовки.');
      titles.add(title);
    }
    return page;
  });
}