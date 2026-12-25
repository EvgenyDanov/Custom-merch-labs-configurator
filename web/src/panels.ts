import { h } from './api';

const paths = {
  panel:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M9 3v18m7-12-3 3 3 3',
  shirt:'M8 3 2 6l2 5 3-1v11h10V10l3 1 2-5-6-3a4 4 0 0 1-8 0Z',
  color:'M12 3a9 9 0 1 0 0 18c4 0-1-6 4-6h1a4 4 0 0 0 4-4c0-4-4-8-9-8ZM7 12h.2M10 8h.2M15 8h.2M17 11h.2',
  sizes:'M3 5h18v14H3zM3 10h18M3 15h18M14 5v14',
  order:'M4 6h16l-1 15H5L4 6ZM9 9V5a3 3 0 0 1 6 0v4M9 14l2 2 4-4',
  image:'M3 3h18v18H3zM3 17l5-5 4 4 4-6 5 6M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  text:'M5 7V4h14v3M12 4v16M8 20h8',
  layers:'M2 7l10-5 10 5-10 5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  props:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h5m4 0h9M8 4h4v4H8zM14 10h4v4h-4zM8 16h4v4H8z',
  feedback:'M4 4h16v13H9l-5 4V4ZM8 9h8M8 13h5',
};

function icon(key:keyof typeof paths) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',paths[key]);
  svg.append(path);
  return svg;
}

const label='Пожелания для доработки';
const link=h('a',{class:'feedback-link',target:'_blank',rel:'noopener noreferrer',hidden:true},icon('feedback'),label);
const compact=h('a',{class:'panel-icon',title:label,'aria-label':label,target:'_blank',rel:'noopener noreferrer',hidden:true},icon('feedback'));

export function feedbackLink(url:string) {
  for (const a of [link,compact]) {
    a.hidden=!url;
    if (url) a.href=url;
    else a.removeAttribute('href');
  }
}

type Shortcut=[keyof typeof paths,string,string];
const order:Shortcut[]=[
  ['shirt','Изделие','select'],['color','Цвет изделия','.swatches'],['sizes','Размеры и тираж','.qty-row input'],['order','Стоимость и заявка','#price'],
];
const design:Shortcut[]=[
  ['image','Загрузить изображение','.print-image-upload'],['text','Надпись','textarea.new-print-text'],['layers','Слои','#layers'],['props','Параметры принта и детали','#props'],
];

export function panelControls(panel:HTMLElement, heading:HTMLElement) {
  const left=panel.id==='side';
  const position=left?'левую':'правую';
  const app=document.getElementById('app')!;
  const flag=panel.id+'-collapsed';
  const preference='labs-'+flag;
  function button(key:keyof typeof paths,title:string,onclick:()=>void) {
    return h('button',{class:'panel-icon',type:'button',title,'aria-label':title,onclick},icon(key));
  }
  function toggle(collapsed:boolean) {
    app.classList.toggle(flag,collapsed);
    try { localStorage.setItem(preference,String(collapsed)); } catch { /* Хранилище отключено. */ }
    panel.scrollTop=0;
    (collapsed?expand:collapse).focus({preventScroll:true});
  }
  try { app.classList.toggle(flag,localStorage.getItem(preference)==='true'); } catch { /* Используем текущее состояние. */ }
  const collapse=button('panel','Свернуть '+position+' панель',()=>toggle(true));
  const expand=button('panel','Развернуть '+position+' панель',()=>toggle(false));
  collapse.setAttribute('aria-expanded','true');
  expand.setAttribute('aria-expanded','false');
  heading.classList.add('panel-heading');
  heading.append(collapse);
  const rail=h('nav',{class:'panel-rail','aria-label':panel.getAttribute('aria-label')},expand);
  for (const [key,title,selector] of left?order:design) {
    rail.append(button(key,title,()=>{
      toggle(false);
      const target=panel.querySelector<HTMLElement>(selector);
      if (!target) return;
      if (target.tabIndex<0) target.tabIndex=-1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest'});
      if (key==='image') target.click();
    }));
  }
  if (left) { panel.append(link); rail.append(compact); }
  panel.append(rail);
}
