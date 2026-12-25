import { parseMetrikaCounterId } from '../../shared/counterSettings';

type Metrika = ((...args:unknown[])=>void) & {a?:IArguments[];l?:number};
const campaignParameters=new Set(['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','yclid','gclid']);

/** Не передаём идентификатор сохранённого макета (#p=...) и произвольные параметры URL. */
export function metrikaPageUrl(href:string):string {
  const url=new URL(href);
  url.hash='';
  for (const key of [...url.searchParams.keys()]) if (!campaignParameters.has(key)) url.searchParams.delete(key);
  return url.href;
}

export function startMetrika() {
  const id=parseMetrikaCounterId(document.querySelector<HTMLMetaElement>('meta[name="cml-metrika-counter"]')?.content);
  if (!id) return;
  const replay=document.querySelector<HTMLMetaElement>('meta[name="cml-metrika-webvisor"]')?.content==='1';
  // Сохранённая ссылка — доступ к макету. Не запускаем запись на такой странице.
  if (replay && location.hash) return;
  // Не запускаем сторонний скрипт во вкладке с действующей сессией администратора.
  try {if (sessionStorage.getItem('labs-admin-token')) return;} catch { /* Хранилище отключено. */ }
  const w=window as Window & {ym?:Metrika};
  if (w.ym) return;
  try {
    const ym:Metrika=function(){(ym.a ??= []).push(arguments);};
    ym.l=Date.now();
    w.ym=ym;
    const script=document.createElement('script');
    script.async=true;
    script.src='https://mc.yandex.ru/metrika/tag.js';
    script.referrerPolicy='no-referrer';
    // Базовая аналитика: не передаём контакты или данные проекта из собственного кода.
    ym(Number(id),'init',{defer:true,clickmap:false,trackLinks:false,trackHash:false,webvisor:replay,
      accurateTrackBounce:true,sendTitle:false,ecommerce:false,disableYtm:true});
    let referer='';
    try {if(document.referrer) referer=new URL(document.referrer).origin+'/';} catch { /* Некорректный referrer. */ }
    ym(Number(id),'hit',metrikaPageUrl(location.href),{referer,title:''});
    if(replay) {
      let loaded=false;
      script.addEventListener('load',()=>{loaded=true;},{once:true});
      const stop=()=>{
        // Не позволяем ожидающему загрузки init запустить запись уже после сохранения ссылки.
        if(!loaded && w.ym===ym){ym.a=[];script.remove();delete w.ym;}
        else {try {w.ym?.(Number(id),'destruct');} catch { /* Метрика не влияет на сохранение. */ }}
        window.removeEventListener('cml-before-project-link',stop);
        window.removeEventListener('hashchange',stop);
      };
      window.addEventListener('cml-before-project-link',stop,{once:true});
      window.addEventListener('hashchange',stop,{once:true});
    }
    document.head.append(script);
  } catch { /* Недоступная аналитика не должна мешать работе конструктора. */ }
}
