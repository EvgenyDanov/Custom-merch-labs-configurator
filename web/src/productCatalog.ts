import type { Product, ProductOption } from '../../shared/types';
import { catalogCategory, catalogProductPrice, catalogVariantPrice, matchesCatalogQuery, productCatalogText, variantCatalogText } from '../../shared/productCatalog';
import { productMode, quotePriceIncludesPrint } from '../../shared/productMode';
import { optionMenuColor } from '../../shared/productOptions';
import { h } from './api';
import './productCatalog.css';

type Kind='product'|'variant';
type Choice=(id:string)=>void|boolean;
const PAGE_SIZE=18;
let serial=0;
let activeCatalog:HTMLDialogElement|undefined;
const fmt=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});

function icon(name:'grid'|'options'|'chevron'|'search'|'close'|'box'):SVGSVGElement {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','1.65');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  const path=document.createElementNS(svg.namespaceURI,'path');
  const paths={
    grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    options:'M4 5h16M4 12h16M4 19h16M8 3v4M16 10v4M10 17v4',
    chevron:'m9 6 6 6-6 6',
    search:'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 4 4',
    close:'m6 6 12 12M18 6 6 18',
    box:'m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M4 7.5 12 12v9m-4-15.75 8 4.5',
  };
  path.setAttribute('d',paths[name]);
  svg.append(path);
  return svg;
}

/** Compact summary: the expensive visual catalog is constructed only on click. */
export function catalogTrigger(kind:Kind,name:string,onOpen:()=>void,detail?:string):HTMLButtonElement {
  return h('button',{type:'button',class:'catalog-trigger','data-catalog-kind':kind,
    'aria-haspopup':'dialog','aria-label':kind==='product'?'Выбрать изделие':'Выбрать вариант изделия',onclick:onOpen},
    h('span',{class:'catalog-trigger-icon'},icon(kind==='product'?'grid':'options')),
    h('span',{class:'catalog-trigger-copy'},h('strong',{},name),
      detail ? h('span',{class:'catalog-trigger-detail'},detail) : null),
    h('span',{class:'catalog-trigger-chevron'},icon('chevron')));
}

function fallbackVisual(product:Product) {
  // For a cylindrical/other three-dimensional object the flat print outline is not its appearance.
  // Never imply that a print rectangle depicts a mug; use a neutral object glyph instead.
  const contour=productMode(product)==='volume'?undefined:
    [...product.pieces].filter(p=>p.printable!==false&&p.width>0&&p.height>0&&p.contour.length>2)
      .sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const host=h('span',{class:'catalog-fallback','aria-hidden':'true'});
  if(!contour) {host.append(icon('box'));return host;}
  const points=contour.contour;
  const stride=Math.max(1,Math.ceil(points.length/220));
  const usable=points.filter((p,i)=>i%stride===0&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1]));
  if(usable.length<3){host.append(icon('box'));return host;}
  const scale=76/Math.max(contour.width,contour.height);
  const x=(100-contour.width*scale)/2,y=(100-contour.height*scale)/2;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 100 100');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',usable.map(([u,v],i)=>(i?'L':'M')+(x+u*scale).toFixed(2)+' '+(y+v*scale).toFixed(2)).join(' ')+'Z');
  path.setAttribute('fill','currentColor');path.setAttribute('fill-opacity','.18');
  path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.1');path.setAttribute('stroke-linejoin','round');
  svg.append(path);host.append(svg);return host;
}

function productPicture(product:Product) {
  const tile=h('span',{class:'catalog-product-image'},fallbackVisual(product));
  // Exactly one server-rendered, revision-keyed raster per product in the active page.
  // No GLB, texture or image requests are made by the collapsed trigger.
  if(product.glbUrl) {
    const image=h('img',{alt:'',loading:'lazy',decoding:'async',draggable:false});
    image.onload=()=>tile.dataset.loaded='true';
    image.onerror=()=>image.remove();
    image.src='/api/products/'+encodeURIComponent(product.id)+'/thumbnail?v='+encodeURIComponent(String(product.version));
    tile.append(image);
  }
  return tile;
}

const selectionTag=()=>h('span',{class:'catalog-selection'},'✓ Выбрано');
function cardPrice(unit:number|null,from=false,partial=false,included=false) {
  return h('span',{class:'catalog-card-price'},
    unit===null ? h('strong',{},'По запросу') : h('strong',{},(from?'от ':'')+fmt(unit)+' ₽ / шт.'),
    h('span',{class:'catalog-price-note'},(included?'С нанесением':'Без нанесения')+(partial?' · часть цен по запросу':'')));
}

function productCard(product:Product,selected:boolean,choose:()=>void) {
  const price=catalogProductPrice(product);
  return h('button',{type:'button',class:'catalog-card catalog-product-card','aria-pressed':String(selected),
    'data-catalog-id':product.id,onclick:choose},
    productPicture(product),
    h('span',{class:'catalog-product-card-content'},
      h('span',{class:'catalog-card-overline'},catalogCategory(product),selected?selectionTag():null),
      h('strong',{class:'catalog-card-name'},product.name),
      product.description ? h('span',{class:'catalog-card-description',title:product.description},product.description) : null,
      product.options?.length ? h('span',{class:'catalog-card-info'},'Вариантов: '+product.options.length) : null,
      cardPrice(price.unit,price.from,price.partial,quotePriceIncludesPrint(product))));
}

function variantCard(product:Product,option:ProductOption,quantity:number,selected:boolean,choose:()=>void) {
  const visual=productMode(product)==='volume'?option.visual:undefined;
  const display=optionMenuColor(product,option.id);
  const grouped=productMode(product)==='volume'&&!!option.colorways?.length;
  const valid=grouped?option.colorways!.map(c=>({...optionMenuColor(product,option.id,c.id),hex:optionMenuColor(product,option.id,c.id)?.hex??c.visual.fixedColor??'#ffffff',name:c.name})):display?[display]:option.colors.filter(c=>/^#[0-9a-f]{6}$/i.test(c.hex));
  const swatches=valid.slice(0,8).map(c=>h('span',{class:'catalog-option-swatch',style:{backgroundColor:c.hex},title:c.name+' · '+c.hex,'aria-hidden':'true'}));
  const colors=h('span',{class:'catalog-option-colors',role:'img','aria-label':grouped?'Цветовые исполнения: '+valid.map(c=>c.name).join(', '):display?'Цвет варианта: '+display.name+' · '+display.hex:valid.length?'Складские цвета: '+valid.map(c=>c.name).join(', '):'Складские цвета не указаны'},
    ...swatches,valid.length>8?h('span',{class:'catalog-option-more-color'},'+'+(valid.length-8)):null,
    !valid.length?h('span',{class:'catalog-card-info'},'Цвета по запросу'):null);
  return h('button',{type:'button',class:'catalog-card catalog-variant-card','aria-pressed':String(selected),
    'data-catalog-id':option.id,onclick:choose},
    h('span',{class:'catalog-variant-heading'},h('strong',{class:'catalog-card-name'},option.name),selected?selectionTag():null),
    option.properties.length ? h('span',{class:'catalog-properties'},...option.properties.map(prop=>
      h('span',{class:'catalog-property'},h('span',{},prop.name),h('strong',{},prop.value)))) : null,
    colors,
    grouped?h('span',{class:'catalog-card-info catalog-colorway-names'},valid.map(c=>c.name).join(', ')):null,
    (visual?.heatReveal||grouped&&option.colorways?.some(c=>c.visual.heatReveal))?h('span',{class:'catalog-card-info'},'♨ Проявляется при нагреве'):null,
    (visual?.glitter||grouped&&option.colorways?.some(c=>c.visual.glitter))?h('span',{class:'catalog-card-info'},'✧ Глиттер'):null,
    cardPrice(catalogVariantPrice(product,option.id,quantity),false,false,quotePriceIncludesPrint(product)));
}

type Entry={id:string;text:string;category?:string;card:(selected:boolean,choose:()=>void)=>HTMLButtonElement};
function openCatalog(kind:Kind,title:string,subtitle:string,entries:Entry[],selectedId:string|undefined,onSelect:Choice) {
  if(activeCatalog?.open) return;
  const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const titleId='cml-catalog-title-'+(++serial);
  const search=h('input',{type:'search',class:'catalog-search ym-disable-keys',autocomplete:'off',spellcheck:false,
    placeholder:kind==='product'?'Название, категория или характеристика':'Название, материал или характеристика',
    'aria-label':kind==='product'?'Поиск изделий':'Поиск вариантов'});
  const clear=h('button',{type:'button',class:'catalog-search-clear',title:'Очистить поиск','aria-label':'Очистить поиск',hidden:true,onclick:()=>{
    search.value='';render(true);search.focus();
  }},icon('close'));
  const close=h('button',{type:'button',class:'catalog-close','aria-label':'Закрыть',onclick:()=>dialog.close()},icon('close'));
  const status=h('div',{class:'catalog-status',role:'status','aria-live':'polite'});
  const grid=h('div',{class:'catalog-grid'});
  const results=h('div',{class:'catalog-results'},grid);
  const prev=h('button',{type:'button',class:'small',onclick:()=>{page--;render();}},'‹ Назад');
  const next=h('button',{type:'button',class:'small',onclick:()=>{page++;render();}},'Далее ›');
  const footer=h('div',{class:'catalog-footer'},status,h('span',{class:'catalog-pagination'},prev,next));
  const categories=[...new Set(entries.map(e=>e.category).filter((x):x is string=>!!x))];
  const categoryFilter=h('div',{class:'catalog-filters',role:'group','aria-label':'Категория изделия'});
  const categoryButtons=new Map<string,HTMLButtonElement>();
  let filter='',page=0;
  if(categories.length>1) {
    if(categories.length<=9) {
      for(const value of ['',...categories]) {
        const button=h('button',{type:'button',class:'small chip','aria-pressed':String(!value),onclick:()=>{
          filter=value;
          for(const [key,b] of categoryButtons)b.setAttribute('aria-pressed',String(key===filter));
          render(true);
        }},value||'Все');
        categoryButtons.set(value,button);categoryFilter.append(button);
      }
    } else {
      const select=h('select',{'aria-label':'Фильтр по категории',onchange:()=>{filter=select.value;render(true)}},
        h('option',{value:''},'Все категории'),...categories.map(v=>h('option',{value:v},v)));
      categoryFilter.append(select);
    }
  } else categoryFilter.hidden=true;
  const ordered=[...entries].sort((a,b)=>Number(b.id===selectedId)-Number(a.id===selectedId));
  const dialog=h('dialog',{class:'catalog-dialog','data-catalog-kind':kind,'aria-labelledby':titleId},
    h('header',{class:'catalog-header'},
      h('div',{},h('h2',{id:titleId},title),h('p',{},subtitle)),close),
    h('div',{class:'catalog-search-bar'},icon('search'),search,clear),
    categoryFilter,results,footer);
  function choose(id:string) {
    if(id===selectedId){dialog.close();return;}
    if(onSelect(id)!==false)dialog.close();
  }
  function render(reset=false) {
    if(reset)page=0;
    clear.hidden=!search.value;
    const matches=ordered.filter(e=>(!filter||e.category===filter)&&matchesCatalogQuery(e.text,search.value));
    const maxPage=Math.max(0,Math.ceil(matches.length/PAGE_SIZE)-1);
    page=Math.max(0,Math.min(maxPage,page));
    const start=page*PAGE_SIZE,shown=matches.slice(start,start+PAGE_SIZE);
    grid.replaceChildren(...shown.map(e=>e.card(e.id===selectedId,()=>choose(e.id))));
    if(!shown.length)grid.append(h('div',{class:'catalog-empty'},
      icon('search'),h('strong',{},'Ничего не найдено'),h('span',{},'Попробуйте изменить запрос или фильтр.')));
    results.scrollTop=0;
    status.textContent=matches.length?'Показано '+(start+1)+'–'+(start+shown.length)+' из '+matches.length.toLocaleString('ru-RU'):'0 результатов';
    prev.disabled=page===0;next.disabled=page===maxPage;
    const pagination=footer.querySelector<HTMLElement>('.catalog-pagination')!;
    pagination.hidden=maxPage===0;
  }
  search.oninput=()=>render(true);
  search.onkeydown=e=>{
    if(e.key==='ArrowDown' || (e.key==='Enter'&&grid.querySelector('button'))) {
      e.preventDefault();grid.querySelector<HTMLButtonElement>('button')?.focus();
    }
  };
  dialog.addEventListener('keydown',e=>{
    if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight'&&e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
    if(!(e.target instanceof HTMLButtonElement)||!e.target.classList.contains('catalog-card'))return;
    const cards=[...grid.querySelectorAll<HTMLButtonElement>('.catalog-card')];
    const index=cards.indexOf(e.target),rowBreak=cards.findIndex((c,i)=>i>0&&c.offsetTop!==cards[0].offsetTop);
    const cols=rowBreak>0?rowBreak:cards.length;
    const step=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:e.key==='ArrowUp'?-cols:cols;
    const target=cards[index+step];if(target){e.preventDefault();target.focus();}
  });
  // Only a genuinely exterior click, not a click in the dialog padding, dismisses.
  let beganOutside=false;
  const outside=(e:PointerEvent|MouseEvent)=>{const r=dialog.getBoundingClientRect();return e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)};
  dialog.addEventListener('pointerdown',e=>beganOutside=outside(e));
  dialog.addEventListener('click',e=>{if(beganOutside&&outside(e))dialog.close();beganOutside=false;});
  dialog.addEventListener('close',()=>{
    dialog.remove();if(activeCatalog===dialog)activeCatalog=undefined;
    const replacement=document.querySelector<HTMLElement>('button.catalog-trigger[data-catalog-kind="'+kind+'"]');
    (opener?.isConnected?opener:replacement)?.focus({preventScroll:true});
  },{once:true});
  activeCatalog=dialog;document.body.append(dialog);render(true);dialog.showModal();
  // On touch phones, do not immediately cover the grid with the virtual keyboard.
  if(matchMedia('(pointer:coarse)').matches || innerWidth<640)close.focus({preventScroll:true});
  else search.focus({preventScroll:true});
}

export function openProductCatalog(products:Product[], selectedId:string,onSelect:Choice) {
  openCatalog('product','Выберите изделие','Сравните модели. Цена за 1 шт.; условия нанесения указаны в карточках.',
    products.map(p=>({id:p.id,text:productCatalogText(p),category:catalogCategory(p),card:(selected,choose)=>productCard(p,selected,choose)})),
    selectedId,onSelect);
}

export function openVariantCatalog(product:Product,currentId:string|undefined,qty:number,onSelect:Choice) {
  const quantity=Math.max(1,Math.floor(qty)||1);
  openCatalog('variant','Выберите вариант',product.name+' · цена '+(quotePriceIncludesPrint(product)?'с нанесением':'без нанесения')+' за штуку при тираже '+quantity.toLocaleString('ru-RU')+' шт.',
    (product.options??[]).map(o=>({id:o.id,text:variantCatalogText(o),card:(selected,choose)=>variantCard(product,o,quantity,selected,choose)})),
    currentId,onSelect);
}
