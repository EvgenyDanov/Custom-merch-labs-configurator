export const seoLimits={title:100,description:320,image:2048,google:160,yandex:160,keywords:300,socialTitle:100,socialDescription:320,homeHeading:120,homeIntro:800};
export type Seo = Record<keyof typeof seoLimits,string> & {indexing:boolean};
export const defaultSeo:Seo={
  indexing:false,
  title:'Конструктор мерча — Custom Merch',
  description:'Создайте макет мерча, разместите принты на изделии, проверьте результат в 3D и рассчитайте стоимость заказа по размерам.',
  image:'',google:'',yandex:'',keywords:'',socialTitle:'',socialDescription:'',homeHeading:'',homeIntro:'',
};

export function siteOrigin(value:string|undefined) {
  if (!value) return '';
  const url=URL.parse(value);
  if (typeof value!=='string'|| !/^https:\/\/[^/?#\s]+\/?$/i.test(value) || !url || url.protocol!=='https:' || url.username || url.password || url.pathname!=='/' || url.search || url.hash)
    throw new Error('Укажите адрес сайта с https:// без пути, параметров и пароля.');
  return url.origin;
}

export function parseSeo(raw:unknown):Seo {
  if (!raw || typeof raw!=='object' || !('indexing' in raw) || typeof raw.indexing!=='boolean')
    throw new Error('Проверьте переключатель индексации.');
  const result={...defaultSeo,indexing:raw.indexing};
  for (const key of Object.keys(seoLimits) as Array<keyof typeof seoLimits>) {
    const value=(raw as Record<string,unknown>)[key] ?? '';
    if (typeof value!=='string' || value.length>seoLimits[key]) throw new Error('Проверьте длину полей SEO.');
    result[key]=value.trim();
  }
  if (!result.title || !result.description) throw new Error('Заполните заголовок и описание.');
  if (result.image) {
    const u=URL.parse(result.image);
    if (!u || u.protocol!=='https:' || u.username || u.password || /\s/.test(result.image))
      throw new Error('Для обложки нужна полная HTTPS-ссылка на изображение.');
  }
  if (![result.google,result.yandex].every(s=>/^[\w=-]*$/.test(s)))
    throw new Error('Вставьте только код подтверждения без HTML-тега.');
  return result;
}
