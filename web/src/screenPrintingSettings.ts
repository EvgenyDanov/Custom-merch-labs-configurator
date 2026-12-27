import type {ScreenInkSample} from "../../shared/screenAnalysis";
import { api, h, uuid } from './api';
import { parseScreenSettings, defaultScreenEffectVisual, getScreenEffectVisual, screenEffectChoices, screenEffectChoice, screenEffectModes, screenEffectMergeReplacement, SCREEN_EFFECT_MODES, SCREEN_EFFECT_MODE_LABELS, type ScreenEffectVariant, type ScreenEffectChoice, SCREEN_EFFECT_VISUAL_KINDS, type ScreenEffectVisual, type ScreenEffectVisualKind, MAX_STORED_SCREEN_BOOKS, MAX_STORED_SCREEN_COLORS, type ScreenStoredBook, type ScreenPrintingSettings, type ScreenTechnology, type ScreenTechnologySetting, type ScreenEffectSetting } from '../../shared/screenSettings';
import { screenTariff } from '../../shared/screenPricing';
import type { ScreenEffectMode } from '../../shared/screenColorEffects';
import { parseScreenBook, MAX_SCREEN_BOOK_BYTES, MAX_SCREEN_BOOK_COLORS } from './screenBookImport';
import {parseAcbBook} from './screenAcbImport';
import {openPaletteColorEditor} from './paletteColorEditor';
import './supplierPaletteSettings.css';
import './screenPrintingSettings.css';

const URL='/api/admin/screen-printing';
const MAX_BOOK=MAX_SCREEN_BOOK_COLORS;
const MAX_FILE=MAX_SCREEN_BOOK_BYTES;
const PAGE_SIZE=24;
const VISUAL_LABELS:Record<ScreenEffectVisualKind,string>={
  matte:'Без спецэффекта',foil:'Фольга',puff:'Пафф',glitter:'Глиттер',glow:'Люминофор',
  fluorescent:'Флуоресцентные краски',metallic:'Металлик','high-density':'Объёмная печать',gel:'Гель',reflective:'Светоотражение',
};
function priceStatus(e:ScreenEffectSetting){
  const enabled=screenEffectChoices({effects:[e]}).filter(choice=>choice.enabled);
  if(!enabled.length)return {text:'Отключён',className:'screen-effect-badge is-off'};
  if(enabled.every(choice=>choice.autoQuote))return {text:'Расчёт по тарифу',className:'screen-effect-badge is-auto'};
  return {text:enabled.some(choice=>choice.autoQuote)?'Зависит от цвета':'Цена по запросу',className:'screen-effect-badge'};
}
function updateEffectSample(sample:HTMLElement,visual:ScreenEffectVisual) {
  sample.dataset.kind=visual.intensity<=0?'matte':visual.kind;
  sample.style.setProperty('--effect-tint',visual.intensity>0&&visual.kind!=='matte'?visual.color??'#d0d5df':'#d0d5df');
  sample.style.setProperty('--effect-intensity',String(visual.intensity));
  sample.style.setProperty('--effect-shine',String(visual.intensity*(1-visual.roughness)));
  sample.style.setProperty('--effect-depth',`${Math.round(visual.intensity*visual.relief*5)}px`);
  sample.style.setProperty('--effect-glow',`${Math.round(visual.intensity*14)}px`);
}
function effectSample(e:ScreenEffectSetting,large=false) {
  const sample=h('span',{class:'screen-effect-sample'+(large?' screen-effect-sample-large':''),'aria-hidden':'true'},h('span',{},'Aa'));
  updateEffectSample(sample,getScreenEffectVisual(e));return sample;
}
const rub=(v:number)=>v.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
const message=(e:unknown)=>e instanceof Error?e.message:'Не удалось обработать файл.';
const field=(label:string,input:HTMLElement,hint?:string)=>h('label',{class:'f'},h('span',{},label),input,hint?h('small',{class:'muted'},hint):null);
const grid=(...children:HTMLElement[])=>h('div',{class:'screen-fields-grid'},...children);
const check=(label:string,value:boolean,onChange:(checked:boolean)=>void)=>h('label',{class:'screen-check'},h('input',{type:'checkbox',checked:value,onchange:(e:Event)=>onChange((e.target as HTMLInputElement).checked)}),h('span',{},label));
const card=(title:string,description:string,...children:HTMLElement[])=>h('section',{class:'card screen-settings-card'},h('h2',{},title),h('p',{class:'muted'},description),...children);
export async function renderScreenPrintingSettings(panel:HTMLElement) {
  let saved=(await api<{settings:ScreenPrintingSettings}>(URL,{admin:true,cache:'no-store'})).settings;
  let draft=structuredClone(saved);
  let dirty=false,busy=false,bookPage=0,viewedBook='';
  let previewTechnology:ScreenTechnology='plastisol',previewEffects:string[]=[];
  const controls=h('fieldset',{class:'screen-settings-fields'});
  const form=h('form',{class:'screen-settings',noValidate:true},controls);
  const status=h('div',{class:'small-t muted',role:'status'});
  const save=h('button',{type:'submit',class:'primary',disabled:true},'Сохранить настройки');
  const cancel=h('button',{type:'button',class:'ghost',disabled:true},'Отменить правки');
  const bookStatus=h('div',{class:'small-t',role:'status'});
  const availability=h('p',{class:'screen-hint'});
  const bookGrid=h('div',{class:'screen-book-grid supplier-manage-colors'});
  const bookCount=h('span',{class:'muted small-t'});
  const bookSearch=h('input',{type:'text',placeholder:'Поиск по названию или HEX','aria-label':'Поиск краски'});
  const bookPrev=h('button',{type:'button',class:'small'},'← Назад');
  const bookNext=h('button',{type:'button',class:'small'},'Далее →');
  const rateList=h('div',{class:'screen-format-list'});
  const tierList=h('div',{class:'screen-tier-list'});
  const techList=h('div',{class:'screen-tech-list'});
  const effectsList=h('div',{class:'screen-effect-list'});
  const result=h('div',{class:'screen-preview-result','aria-live':'polite'});
  const previewInput=(label:string,value:number,step:number,min:number,max:number)=>h('input',{type:'number',value,step,min,max,'aria-label':label,oninput:preview});
  const previewW=previewInput('Ширина нанесения, мм',200,1,1,3000);
  const previewH=previewInput('Высота нанесения, мм',280,1,1,3000);
  const previewQty=previewInput('Тираж для проверки',100,1,1,100000);
  const previewForms=previewInput('Число физических форм, включая подложку',3,1,1,12);
  const previewHoodie=h('input',{type:'checkbox',onchange:preview});
  const previewTech=h('select',{'aria-label':'Краска для проверки',onchange:()=>{
    previewTechnology=previewTech.value as ScreenTechnology;preview();
  }});
  const previewEffectList=h('div',{class:'screen-preview-effects'});

  function updateButtons(){save.disabled=busy||!dirty;cancel.disabled=busy||!dirty;controls.disabled=busy;}
  function report(target:HTMLElement,value:string,error=false){target.className=(error?'err':'ok')+' small-t';target.textContent=value;}
  function touched(){
    dirty=true;status.className='muted small-t';status.textContent='Есть несохранённые изменения';
    updateButtons();refreshAvailability();preview();
  }
  function num(value:number,min:number,max:number,step:number,label:string,write:(v:number)=>void,onCommit?:()=>void) {
    const el=h('input',{type:'number',value:Number.isFinite(value)?String(value):'',min,max,step,required:true,'aria-label':label});
    el.oninput=()=>{write(el.valueAsNumber);touched();};
    el.onchange=()=>onCommit?.();return el;
  }
  function str(value:string,label:string,maxLength:number,write:(value:string)=>void){
    const el=h('input',{type:'text',value,maxLength,required:true,'aria-label':label});
    el.oninput=()=>{write(el.value);touched();};return el;
  }
  function refreshAvailability(){
    const bookReady=draft.book.length>0;
    const technologyReady=draft.technologies.some(t=>t.enabled);
    availability.classList.toggle('screen-hint-warn',!bookReady||!technologyReady);
    availability.textContent=!technologyReady?'Все типы красок отключены. Для расчёта включите хотя бы один тип краски.':!bookReady
      ? 'Книга красок не загружена. Автоматический подбор и расчёт цены для клиента недоступны; можно настроить тарифы заранее.'
      : 'Доступность шелкографии задаётся в карточках изделий.';
  }
  function preview(){
    const values=[previewW,previewH,previewQty,previewForms];
    if(values.some(el=>!el.value||!el.checkValidity())){
      result.textContent='Проверьте габариты, тираж и количество форм.';return;
    }
    try{
      // This is a manual tariff check, not an automatic artwork or Pantone analysis.
      const quote=screenTariff(draft,{widthMm:previewW.valueAsNumber,heightMm:previewH.valueAsNumber,quantity:previewQty.valueAsNumber,forms:previewForms.valueAsNumber,technology:previewTechnology,effects:previewEffects,hoodie:previewHoodie.checked});
      if(!quote.ok){result.replaceChildren(h('b',{},'По запросу'),h('span',{class:'muted'},quote.reason));return;}
      if(![quote.total,quote.rate,quote.setupRub,quote.perItemRub,quote.physicalForms,quote.tariffColors,quote.minimumRub].every(Number.isFinite)){
        result.textContent='Проверьте ставки и настройки.';return;
      }
      result.replaceChildren(h('strong',{},rub(quote.total)),h('span',{},quote.format.name+' · '+rub(quote.perItemRub)+' / шт.'),
        h('span',{class:'muted small-t'},quote.physicalForms+' форм · '+quote.tariffColors+' тарифных цветов · ставка '+rub(quote.rate)),
        h('span',{class:'muted small-t'},'Подготовка: '+rub(quote.setupRub)+(quote.minimumRub>0?' · минимум: '+rub(quote.minimumRub):'')));
    }catch{result.textContent='Проверьте ставки и настройки.';}
  }
  function refreshPreviewOptions(){
    const options=draft.technologies.filter(t=>t.enabled);
    if(options.length&&!options.some(t=>t.id===previewTechnology))previewTechnology=options[0].id;
    previewTech.replaceChildren(...options.map(t=>h('option',{value:t.id},t.name)));
    previewTech.value=previewTechnology;
    const choices=screenEffectChoices(draft).filter(e=>e.enabled),seen=new Set<string>();
    previewEffects=previewEffects.filter(id=>choices.some(e=>e.id===id));
    previewEffectList.replaceChildren(...choices.flatMap(e=>{
      if(!e.familyId)return [check(e.name,previewEffects.includes(e.id),value=>{
        previewEffects=value?[...previewEffects,e.id]:previewEffects.filter(v=>v!==e.id);preview();
      })];
      if(seen.has(e.familyId))return [];seen.add(e.familyId);
      const group=choices.filter(x=>x.familyId===e.familyId);
      const select=h('select',{'aria-label':e.familyName+' цвет для проверки'},h('option',{value:''},'Не выбрано'),
        ...group.map(choice=>h('option',{value:choice.id},choice.variantName??choice.name)));
      select.value=group.find(choice=>previewEffects.includes(choice.id))?.id??'';
      select.onchange=()=>{previewEffects=previewEffects.filter(id=>!group.some(x=>x.id===id));if(select.value)previewEffects.push(select.value);preview();};
      return [field(e.familyName??e.name,select)];
    }));
    preview();
  }
  const activeBookName=()=>draft.bookName??'Текущая книга';
  const archive=()=>draft.savedBooks??(draft.savedBooks=[]);
  const currentBook=():ScreenStoredBook=>archive().find(b=>b.name===viewedBook)??{name:activeBookName(),samples:draft.book,referenceOnly:false};
  const bookChoice=h('select',{'aria-label':'Библиотека красок'});
  const activateBook=h('button',{type:'button',class:'primary'},'Использовать для подбора');
  const bookInfo=h('span',{class:'small-t muted'});
  function updateBookChoice(){
    if(viewedBook&&!archive().some(b=>b.name===viewedBook))viewedBook='';
    bookChoice.replaceChildren(h('option',{value:''},activeBookName()+' · активная ('+draft.book.length+')'),...archive().map(b=>h('option',{value:b.name},b.name+' · '+b.samples.length+(b.referenceOnly?' · справочная':''))));
    bookChoice.value=viewedBook;const current=currentBook();activateBook.hidden=!viewedBook;activateBook.disabled=!viewedBook||current.referenceOnly||!current.samples.length;
    bookInfo.textContent=current.referenceOnly?'Справочная книга: не участвует в автоматическом подборе обычных смесевых красок.':viewedBook?'Включите эту книгу для подбора; текущая сохранится в списке.':'Только активная книга используется для автоматического подбора красок.';
  }
  function storageCheck(book:ScreenInkSample[],books:ScreenStoredBook[],bookName?:string){
    if(books.length>MAX_STORED_SCREEN_BOOKS||book.length+books.reduce((n,b)=>n+b.samples.length,0)>MAX_STORED_SCREEN_COLORS||new TextEncoder().encode(JSON.stringify({book,savedBooks:books,bookName})).length>850*1024)throw new Error('Достигнут лимит хранения книг (10 000 цветов / 850 КБ). Удалите неиспользуемую книгу.');
  }
  function redrawBook(reset=false) {
    if(reset)bookPage=0;updateBookChoice();const selected=currentBook().samples;
    const q=bookSearch.value.trim().toLocaleLowerCase();
    const matches=selected.filter(c=>!q||c.name.toLocaleLowerCase().includes(q)||c.hex.toLocaleLowerCase().includes(q));
    const pages=Math.max(1,Math.ceil(matches.length/PAGE_SIZE));
    bookPage=Math.min(bookPage,pages-1);
    const visible=matches.slice(bookPage*PAGE_SIZE,(bookPage+1)*PAGE_SIZE);
    bookGrid.replaceChildren(...visible.map(c=>h('article',{class:'screen-book-card supplier-manage-color-card'},
      h('button',{type:'button',class:'supplier-manage-color-edit',title:c.name+' · '+c.hex.toUpperCase(),'aria-label':'Изменить цвет '+c.name,onclick:()=>void editBookColor(c)},
        h('span',{class:'screen-book-swatch supplier-color-sample',style:{backgroundColor:c.hex},'aria-hidden':'true'}),
        h('b',{class:'supplier-manage-color-name'},c.name),
        h('span',{class:'supplier-manage-color-hex'},c.hex.toUpperCase()),
        c.labD50?h('span',{class:'muted small-t'},'Lab D50 '+c.labD50.map(x=>Math.round(x*10)/10).join(' / ')):c.cmyk?h('span',{class:'muted small-t'},'CMYK '+c.cmyk.join(' / ')+' %'):null),
      h('button',{type:'button',class:'small supplier-manage-remove-color','aria-label':'Удалить краску '+c.name,onclick:()=>{
        const idx=selected.indexOf(c);if(idx>=0)selected.splice(idx,1);touched();redrawBook();
      }},'Удалить'))));
    bookPrev.disabled=bookPage<=0;bookNext.disabled=bookPage>=pages-1;
    bookCount.textContent=!selected.length?'Книга пуста':!matches.length?'Ничего не найдено':(bookPage*PAGE_SIZE+1)+'–'+(bookPage*PAGE_SIZE+visible.length)+' из '+matches.length.toLocaleString('ru-RU')+' · всего '+selected.length.toLocaleString('ru-RU');
  }
  async function editBookColor(color?:ScreenInkSample){
    if(busy)return;
    const selected=currentBook();
    if(!color&&selected.samples.length>=MAX_BOOK){report(bookStatus,'Книга уже содержит '+MAX_BOOK+' цветов.',true);return;}
    await openPaletteColorEditor(color,async value=>{
      // Imported native Lab/CMYK survive a rename or a no-op save; manual screen edits are RGB.
      const [sample]=parseScreenBook(JSON.stringify([{name:value.name,hex:value.hex,labD50:value.labD50,cmyk:value.cmyk}]),'color.json');
      const idx=color?selected.samples.indexOf(color):selected.samples.length;
      if(color&&idx<0)throw new Error('Цвет уже удалён. Откройте редактор снова.');
      if(selected.samples.some((c,i)=>i!==idx&&c.name.toLocaleLowerCase('ru')===sample.name.toLocaleLowerCase('ru')))throw new Error('Краска с таким названием уже существует.');
      const previous=selected.samples[idx];selected.samples[idx]=sample;
      try{storageCheck(draft.book,archive(),draft.bookName);}catch(e){if(previous)selected.samples[idx]=previous;else selected.samples.pop();throw e;}
      if(!color){bookSearch.value='';bookPage=Math.floor(idx/PAGE_SIZE);}
      else if(bookSearch.value.trim()){bookSearch.value=sample.name;bookPage=0;}
      touched();redrawBook();report(bookStatus,color?'Цвет изменён в черновике.':'Краска добавлена в черновик.');
    },{screen:{referenceOnly:selected.referenceOnly}});
  }
  function bookCard(){
    const file=h('input',{type:'file',accept:'.acb,.json,.csv','aria-label':'Файл книги красок'});
    const importButton=h('button',{type:'button',onclick:async()=>{
      const selected=file.files?.[0];
      if(!selected||!selected.size||selected.size>MAX_FILE){report(bookStatus,'Выберите непустой ACB, JSON или CSV до 750 КБ.',true);return;}
      if(busy)return;
      busy=true;updateButtons();
      try{
        let incoming:ScreenStoredBook;
        if(/\.acb$/i.test(selected.name)){const acb=parseAcbBook(await selected.arrayBuffer(),selected.name);incoming={name:acb.name,samples:acb.samples,referenceOnly:acb.referenceOnly};}
        else {const text=await selected.text();const samples=parseScreenBook(text,selected.name);const meta=/\.json$/i.test(selected.name)?JSON.parse(text.replace(/^\uFEFF/,'')):null;const name=typeof meta?.name==='string'?meta.name.trim():selected.name.replace(/\.(json|csv)$/i,'').trim();incoming={name:name.slice(0,100)||'Книга красок',samples,referenceOnly:meta?.referenceOnly===true||samples.some(s=>s.cmyk!==undefined)};}
        const key=incoming.name.toLocaleLowerCase('ru'),existing=archive().find(b=>b.name.toLocaleLowerCase('ru')===key);
        if(/[\u0000-\u001f\u007f]/.test(incoming.name))throw new Error('Недопустимое название книги.');
        if(draft.book.length&&activeBookName().toLocaleLowerCase('ru')===key){
          if(incoming.referenceOnly)throw new Error('Справочная книга не может заменить активную.');
          if(!confirm('Заменить активную книгу «'+activeBookName()+'»?'))return;
          storageCheck(incoming.samples,archive(),incoming.name);draft.book=incoming.samples;draft.bookName=incoming.name;viewedBook='';
        }else if(!draft.book.length&&!incoming.referenceOnly){
          const books=archive().filter(b=>b!==existing);if(existing&&!confirm('Заменить сохранённую книгу «'+existing.name+'»?'))return;
          storageCheck(incoming.samples,books,incoming.name);draft.book=incoming.samples;draft.bookName=incoming.name;draft.savedBooks=books;viewedBook='';
        }else{
          if(existing&&!confirm('Заменить сохранённую книгу «'+existing.name+'»?'))return;
          const books=[...archive().filter(b=>b!==existing),incoming];storageCheck(draft.book,books,draft.bookName);draft.savedBooks=books;viewedBook=incoming.name;
        }
        bookSearch.value='';redrawBook(true);file.value='';touched();
        report(bookStatus,'Загружено '+incoming.samples.length.toLocaleString('ru-RU')+' цветов. '+(incoming.referenceOnly?'Справочная книга. ':'')+'Сохраните настройки для применения.');
      }catch(e){report(bookStatus,message(e),true);}
      finally{busy=false;updateButtons();}
    }},'Импортировать книгу');
    bookChoice.onchange=()=>{viewedBook=bookChoice.value;bookSearch.value='';redrawBook(true);};
    activateBook.onclick=()=>{
      const selected=archive().find(b=>b.name===viewedBook);if(!selected||selected.referenceOnly||!selected.samples.length)return;
      const books=archive().filter(b=>b!==selected);if(draft.book.length)books.push({name:activeBookName(),samples:draft.book,referenceOnly:false});
      try{storageCheck(selected.samples,books,selected.name);draft.book=selected.samples;draft.bookName=selected.name;draft.savedBooks=books;viewedBook='';bookSearch.value='';redrawBook(true);touched();report(bookStatus,'Книга выбрана для подбора. Сохраните настройки.');}catch(e){report(bookStatus,message(e),true);}
    };
    const exportButton=h('button',{type:'button',onclick:()=>{
      const selected=currentBook();if(!selected.samples.length){report(bookStatus,'Книга пуста.',true);return;}
      const url=globalThis.URL.createObjectURL(new Blob([JSON.stringify({name:selected.name,referenceOnly:selected.referenceOnly,samples:selected.samples})],{type:'application/json'}));
      const a=h('a',{href:url,download:selected.name.replace(/[\\/:*?"<>|]/g,'-')+'.json'});document.body.append(a);a.click();a.remove();setTimeout(()=>globalThis.URL.revokeObjectURL(url),1000);
    }},'Экспорт JSON');
    const add=h('button',{type:'button',class:'primary',onclick:()=>void editBookColor()},'＋ Добавить цвет');
    const clear=h('button',{type:'button',class:'danger ghost',onclick:()=>{
      const selected=currentBook();if(!selected.samples.length&&!viewedBook)return;
      if(!confirm('Удалить книгу «'+selected.name+'»? Изменения вступят в силу после сохранения.'))return;
      if(viewedBook){draft.savedBooks=archive().filter(b=>b.name!==viewedBook);viewedBook='';}else{draft.book=[];delete draft.bookName;}
      draw();touched();report(bookStatus,'Книга удалена в черновике.');
    }},'Удалить книгу');
    bookSearch.oninput=()=>redrawBook(true);bookPrev.onclick=()=>{bookPage--;redrawBook();};bookNext.onclick=()=>{bookPage++;redrawBook();};redrawBook();
    return card('Библиотеки красок','Загрузите разрешённые для работы книги Pantone или собственные палитры. Для обычной шелкографии рекомендуем Solid Coated. Исходные Lab из ACB используются при сравнении цветов; HEX служит только для предпросмотра. CMYK без ICC — справочная книга. Совпадение на экране не гарантирует цвет оттиска.',
      h('div',{class:'screen-import'},h('div',{class:'small-t muted'},'ACB (Lab, RGB, CMYK), JSON: {name, samples:[{name, hex, labD50?}]}, CSV UTF-8: name;hex или name;r;g;b. До 5 000 образцов в книге.'),file,h('div',{class:'row'},importButton,exportButton,clear)),
      field('Выбранная библиотека',bookChoice),h('div',{class:'row'},activateBook,bookInfo),
      h('div',{class:'row'},add,h('span',{class:'muted small-t'},'Нажмите на образец, чтобы настроить цвет.')),bookStatus,bookSearch,bookGrid,h('div',{class:'screen-pagination'},bookCount,h('div',{class:'row'},bookPrev,bookNext)));
  }
  function redrawRates(){
    const open=new Set([...rateList.querySelectorAll<HTMLDetailsElement>('details[open]')].map(e=>e.dataset.format));
    const isFirst=!rateList.childElementCount;
    rateList.replaceChildren(...draft.formats.map((format,index)=>{
      const rows=format.rates.map((row,i)=>h('tr',{},
        h('th',{scope:'row'},String(i+1)+(i>=draft.maxForms?' · резерв':'')),
        ...draft.quantityTiers.map((_,j)=>{
          const input=num(row[j],0.01,1000000,.01,format.name+', '+(i+1)+' форм, '+draft.quantityTiers[j]+' шт., ₽',v=>row[j]=v);
          return h('td',{},input);
        })));
      const table=h('table',{class:'t screen-rate-table'},
        h('thead',{},h('tr',{},h('th',{scope:'col'},'Цвета'),...draft.quantityTiers.map(t=>h('th',{scope:'col',class:'screen-tier-header'},Number.isFinite(t)?t.toLocaleString('ru-RU'):'—')))),
        h('tbody',{},...rows));
      const summary=()=>format.name+' · '+format.widthMm+' × '+format.heightMm+' мм';
      const title=h('summary',{},summary());
      const wrap=h('details',{open:isFirst?index===0:open.has(format.id),'data-format':format.id},title,
        grid(field('Название формата',str(format.name,'Название '+format.id,40,v=>{format.name=v;title.textContent=summary();})),
          field('Ширина, мм',num(format.widthMm,1,3000,1,format.name+' ширина',v=>{format.widthMm=v;title.textContent=summary();})),
          field('Высота, мм',num(format.heightMm,1,3000,1,format.name+' высота',v=>{format.heightMm=v;title.textContent=summary();})),
          field('Подготовка одной формы, ₽',num(format.setupRub,0,1000000,.01,format.name+' подготовка',v=>format.setupRub=v))),
        h('div',{class:'screen-scroll',tabIndex:0,'aria-label':'Таблица ставок '+format.name},table));
      return wrap;
    }));
  }
  function expandRates(){
    if(!Number.isInteger(draft.maxForms)||draft.maxForms<1||draft.maxForms>12)return;
    for(const f of draft.formats)while(f.rates.length<draft.maxForms)f.rates.push(Array(draft.quantityTiers.length).fill(NaN));
    // Keep saved reserve rates; cancel newly added, entirely empty rows when lowering the limit.
    const existingRows=Math.max(...saved.formats.map(f=>f.rates.length));
    while(draft.formats.every(f=>f.rates.length>Math.max(draft.maxForms,existingRows)&&f.rates.at(-1)!.every(v=>!Number.isFinite(v)))) {
      draft.formats.forEach(f=>f.rates.pop());
    }
    redrawRates();preview();
  }
  function redrawTiers(){
    tierList.replaceChildren(...draft.quantityTiers.map((tier,index)=>h('div',{class:'screen-tier'},
      field('Тираж '+(index+1),num(tier,1,100000,1,'Тарифный тираж '+(index+1),v=>{
        draft.quantityTiers[index]=v;
        rateList.querySelectorAll('.screen-rate-table').forEach(t=>{const th=t.querySelectorAll('.screen-tier-header')[index];if(th)th.textContent=Number.isFinite(v)?v.toLocaleString('ru-RU'):'—';});
      })),
      h('button',{type:'button',class:'small danger','aria-label':'Удалить тарифный тираж '+(index+1),disabled:draft.quantityTiers.length===1,onclick:()=>{
        if(draft.quantityTiers.length<=1||!confirm('Удалить тарифный тираж и все его ставки?'))return;
        draft.quantityTiers.splice(index,1);draft.formats.forEach(f=>f.rates.forEach(r=>r.splice(index,1)));redrawTiers();redrawRates();touched();
      }},'×'))),
      h('button',{type:'button',disabled:draft.quantityTiers.length>=12,onclick:()=>{
        draft.quantityTiers.push(NaN);draft.formats.forEach(f=>f.rates.forEach(row=>row.push(NaN)));redrawTiers();redrawRates();touched();
      }},'＋ Тираж'));
  }
  function technologyEditor(t:ScreenTechnologySetting){
    const edit=(label:string,val:boolean,key:'enabled'|'autoQuote')=>check(label,val,v=>{
      t[key]=v;touched();refreshPreviewOptions();refreshOpenCompatibility();
    });
    return h('article',{class:'screen-option-card'},
      field('Название краски',str(t.name,'Название краски '+t.id,80,v=>{t.name=v;refreshPreviewOptions();refreshOpenCompatibility();})),
      h('div',{class:'screen-inline-checks'},edit('Доступна',t.enabled,'enabled'),edit('Автоматический расчёт',t.autoQuote,'autoQuote')),
      field('Доп. тарифных цветов',num(t.tariffExtraColors,0,12,1,t.name+' надбавка в цветах',v=>t.tariffExtraColors=v)),
      h('p',{class:'muted small-t'},t.id==='water'?'Только белые и светлые ткани.':t.id==='discharge'?'Только тёмные ткани; не на белых.':'Подходит для светлых и тёмных тканей.'),
      t.id==='water'||t.id==='discharge'?h('p',{class:'muted small-t'},'Включайте автоматический расчёт только после испытаний ваших материалов.') : null);
  }
  function redrawTechnologies(){techList.replaceChildren(...draft.technologies.map(technologyEditor));}
  function conflictScopeControl(value:'area'|'print'|undefined,onChange:(value:'area'|'print')=>void){
    const select=h('select',{'aria-label':'Область запрета несовместимых эффектов',onchange:(e:Event)=>{
      const value=(e.target as HTMLSelectElement).value;if(value==='area'||value==='print')onChange(value);
    }},h('option',{value:'area'},'На одной цветовой области'),h('option',{value:'print'},'На всём принте'));
    select.value=value??'area';
    return field('Область технологического запрета',select,'Если хотя бы у одного из двух несовместимых эффектов указан весь принт, они запрещены даже на разных цветах. Для фольги действует отдельный технологический запрет: только один её цвет на всё изделие.');
  }
  /** Compatibility editor is lazy: a large effects catalogue need not mount an O(n²) checkbox grid. */
  function renderEffectCompatibility(e:ScreenEffectSetting,body:HTMLElement){
    const allowed=e.technologies??draft.technologies.map(t=>t.id);
    const hint=h('span',{class:'small-t err',role:'status'});
    const technologyChecks=draft.technologies.map(t=>{
      const control=check(t.name+(t.enabled?'':' · отключена'),allowed.includes(t.id),v=>{
        const current=e.technologies??draft.technologies.map(item=>item.id);
        if(!v&&current.length<=1){control.querySelector('input')!.checked=true;hint.textContent='Выберите хотя бы одну допустимую краску.';return;}
        hint.textContent='';
        e.technologies=v?[...new Set([...current,t.id])]:current.filter(id=>id!==t.id);
        touched();
      });
      const input=control.querySelector('input')!;
      input.dataset.effectTechnology=e.id;input.dataset.technologyId=t.id;
      return control;
    });
    const choices=screenEffectChoices(draft);
    const own=choices.filter(choice=>choice.id===e.id||choice.familyId===e.id);
    const conflicts=choices.filter(other=>!own.some(choice=>choice.id===other.id));
    const conflictChecks=conflicts.map(other=>{
      const conflictsWith=(choice:ScreenEffectChoice)=>choice.incompatibleWith?.includes(other.id)||other.incompatibleWith?.includes(choice.id);
      const checked=own.every(conflictsWith),mixed=own.some(conflictsWith)&&!checked;
      const control=check(other.name+(other.enabled?'':' · отключен'),checked,v=>{
        const set=(ids:string[]|undefined,id:string)=>v?[...new Set([...(ids??[]),id])]: (ids??[]).filter(key=>key!==id);
        e.incompatibleWith=set(e.incompatibleWith,other.id);
        for(const variant of e.variants??[])if(variant.incompatibleWith!==undefined)variant.incompatibleWith=set(variant.incompatibleWith,other.id);
        const reverse=draft.effects.find(effect=>effect.id===(other.familyId??other.id));
        if(reverse){
          if(other.familyId){
            const variant=reverse.variants?.find(variant=>variant.id===other.id);
            if(variant){let refs=other.incompatibleWith;for(const choice of own)refs=set(refs,choice.id);variant.incompatibleWith=refs;}
          }else for(const choice of own)reverse.incompatibleWith=set(reverse.incompatibleWith,choice.id);
        }
        touched();refreshOpenCompatibility();
      });
      const input=control.querySelector('input')!;
      input.indeterminate=mixed;input.dataset.conflictOwn=e.id;input.dataset.conflictOther=other.id;
      return control;
    });
    body.replaceChildren(h('b',{},'Допустимые краски'),h('div',{class:'screen-compatibility-grid'},...technologyChecks),hint,
      conflictScopeControl(e.incompatibilityScope,value=>{e.incompatibilityScope=value;touched();refreshOpenCompatibility();}),
      h('b',{},'Несовместимые эффекты'),conflictChecks.length?h('div',{class:'screen-compatibility-grid'},...conflictChecks):h('span',{class:'muted small-t'},'Других эффектов пока нет.'));
  }
  function refreshOpenCompatibility(){
    effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-id][open]').forEach(details=>{
      const e=draft.effects.find(effect=>effect.id===details.dataset.effectId);
      const body=details.querySelector<HTMLElement>('.screen-compatibility-body');
      if(e&&body)renderEffectCompatibility(e,body);
    });
    effectsList.querySelectorAll<HTMLElement>('.screen-variant-compatibility').forEach(body=>body.dispatchEvent(new Event('refreshcompat')));
  }
  function removeEffectReferences(ids:readonly string[]){
    for(const other of draft.effects){
      if(other.incompatibleWith)other.incompatibleWith=other.incompatibleWith.filter(id=>!ids.includes(id));
      for(const variant of other.variants??[])if(variant.incompatibleWith)variant.incompatibleWith=variant.incompatibleWith.filter(id=>!ids.includes(id));
    }
  }
  const overridePriceKeys=['autoQuote','tariffExtraColors','extraForms','perPrintRub','percent'] as const;

  const modeHints:Record<ScreenEffectMode,string>={
    modify:'Сохраняет цвет исходной краски и её форму.',
    replace:'Вместо исходной краски наносится спецматериал.',
    overlay:'Новая форма поверх выбранных цветов; исходные краски остаются.',
  };
  /** Scope controls are separate from the visual simulation: changing texture
   * must not silently change the manufacturer's physical process. */
  function applicationModeFields(current:()=>Pick<ScreenEffectSetting,'id'|'applicationModes'|'mergeReplacementColors'> & {familyId?:string},
    writeModes:(modes:ScreenEffectMode[])=>void,writeMerge:(merge:boolean)=>void){
    const body=h('div',{class:'screen-effect-mode-editor'});
    const error=h('small',{class:'err',role:'status'});
    function draw(){
      const effect=current(),active=screenEffectModes(effect);
      const controls=SCREEN_EFFECT_MODES.map(mode=>{
        const item=check(SCREEN_EFFECT_MODE_LABELS[mode],active.includes(mode),value=>{
          const before=screenEffectModes(current());
          const next=value?[...before,mode]:before.filter(m=>m!==mode);
          if(!next.length){item.querySelector('input')!.checked=true;error.textContent='Выберите хотя бы один способ нанесения.';return;}
          error.textContent='';writeModes(next);draw();
        });
        item.querySelector('input')!.dataset.applicationMode=mode;
        return h('div',{class:'screen-effect-mode-choice'},item,h('small',{class:'muted'},modeHints[mode]));
      });
      body.replaceChildren(h('b',{},'Допустимые способы нанесения'),h('div',{class:'screen-compatibility-grid'},...controls),error,
        ...(active.includes('replace')?[check('Объединять заменяемые цвета в одну форму одного материала',screenEffectMergeReplacement(effect),value=>{writeMerge(value);draw();}),
        h('small',{class:'muted'},'Например, золотая фольга на красном и жёлтом: общая форма клея. Для оттеночных красок, например флюра, отключите — каждому исходному цвету нужна своя форма.')]:[]));
    }
    draw();return body;
  }
  function variantEditor(parent:ScreenEffectSetting,variant:ScreenEffectVariant,onChange:()=>void){
    const sample=effectSample(screenEffectChoice(draft,variant.id)??parent);
    const variantName=h('strong',{},variant.name);
    const variantColor=h('span',{class:'muted small-t screen-effect-variant-color'},getScreenEffectVisual(screenEffectChoice(draft,variant.id)??parent).color?.toUpperCase()??'Цвет принта');
    const stateBadge=h('span',{class:'screen-effect-badge is-off',hidden:variant.enabled!==false},'Отключён');
    const changed=()=>{
      const effective=screenEffectChoice(draft,variant.id)??parent;
      updateEffectSample(sample,getScreenEffectVisual(effective));
      variantName.textContent=variant.name||'Вариант';stateBadge.hidden=variant.enabled!==false;
      variantColor.textContent=getScreenEffectVisual(effective).color?.toUpperCase()??'Цвет принта';
      onChange();touched();refreshPreviewOptions();
    };
    const effective=()=>screenEffectChoice(draft,variant.id)??parent;
    const initial=getScreenEffectVisual(effective());
    const color=h('input',{type:'color',value:initial.color??'#d0d5df','aria-label':'Цвет варианта '+variant.name,disabled:!initial.color,oninput:(event:Event)=>{
      variant.visual={...variant.visual,color:(event.target as HTMLInputElement).value};changed();
    }});
    const priceFields=h('div',{class:'screen-effect-variant-fields'});
    function drawPrices(){
      const own=overridePriceKeys.some(key=>variant[key]!==undefined),current=effective();
      const toggle=check('Индивидуальный тариф',own,value=>{
        if(value)for(const key of overridePriceKeys)Object.assign(variant,{[key]:current[key]});
        else for(const key of overridePriceKeys)delete variant[key];
        changed();drawPrices();
      });
      priceFields.replaceChildren(toggle,own?h('div',{class:'screen-effect-variant-pricing'},
        check('Автоматический расчёт для этого цвета',current.autoQuote,v=>{variant.autoQuote=v;changed();}),
        grid(field('Доп. тарифных цветов',num(current.tariffExtraColors,0,12,1,variant.name+' доп. тарифных цветов',v=>{variant.tariffExtraColors=v;})),
          field('Доп. физических форм',num(current.extraForms,0,12,1,variant.name+' доп. форм',v=>{variant.extraForms=v;}),'Сверх стандартной операции для цветовых назначений.'),
          field('Надбавка за одно нанесение, ₽',num(current.perPrintRub,0,1000000,.01,variant.name+' наценка руб.',v=>{variant.perPrintRub=v;})),
          field('Наценка, %',num(current.percent,0,1000,.01,variant.name+' наценка %',v=>{variant.percent=v;})))):h('small',{class:'muted'},'Наследует стоимость основного эффекта.'));
    }
    const visualFields=h('div',{class:'screen-effect-variant-fields'});
    function drawVariantVisual(){
      const own=['kind','intensity','roughness','relief'].some(key=>key in (variant.visual??{}));
      visualFields.replaceChildren(check('Индивидуальное отображение в 3D',own,value=>{
        if(value){const current=getScreenEffectVisual(effective());variant.visual={...variant.visual,kind:current.kind,intensity:current.intensity,roughness:current.roughness,relief:current.relief};}
        else {const tint=variant.visual?.color;variant.visual=tint===undefined?undefined:{color:tint};}
        changed();drawVariantVisual();
      }),own?effectVisualEditor(effective(),sample,()=>{},next=>{variant.visual={...next,color:next.color??null};changed();}):h('small',{class:'muted'},'Наследует основные параметры внешнего вида.'));
    }
    const compatFields=h('div',{class:'screen-effect-variant-fields screen-variant-compatibility'});
    compatFields.addEventListener('refreshcompat',()=>drawVariantCompatibility());
    function drawVariantCompatibility(){
      const own=variant.technologies!==undefined||variant.incompatibleWith!==undefined||variant.incompatibilityScope!==undefined,current=effective();
      const toggle=check('Индивидуальная совместимость',own,value=>{
        if(value){variant.technologies=[...(current.technologies??draft.technologies.map(t=>t.id))];variant.incompatibleWith=[...(current.incompatibleWith??[])];variant.incompatibilityScope=current.incompatibilityScope??'area';}
        else {delete variant.technologies;delete variant.incompatibleWith;delete variant.incompatibilityScope;}
        changed();refreshOpenCompatibility();
      });
      const compatibleTech=(current.technologies??draft.technologies.map(t=>t.id));
      const compatibleOther=screenEffectChoices(draft).filter(other=>other.familyId!==parent.id&&other.id!==parent.id);
      compatFields.replaceChildren(toggle,own?h('div',{class:'screen-effect-variant-fields'},
        h('b',{},'Допустимые краски'),h('div',{class:'screen-compatibility-grid'},...draft.technologies.map(t=>{
          const control=check(t.name,compatibleTech.includes(t.id),v=>{
            const ids=variant.technologies??compatibleTech;
            if(!v&&ids.length===1){control.querySelector('input')!.checked=true;return;}
            variant.technologies=v?[...new Set([...ids,t.id])]:ids.filter(id=>id!==t.id);changed();
          });return control;
        })),
        conflictScopeControl(current.incompatibilityScope,value=>{variant.incompatibilityScope=value;changed();refreshOpenCompatibility();}),
        h('b',{},'Несовместимые эффекты'),h('div',{class:'screen-compatibility-grid'},...compatibleOther.map(other=>{
          const direct=(current.incompatibleWith??[]).includes(other.id),reverse=(other.incompatibleWith??[]).includes(variant.id);
          return check(other.name,direct||reverse,v=>{
            const ids=variant.incompatibleWith??current.incompatibleWith??[];
            const set=(items:readonly string[],id:string)=>v?[...new Set([...items,id])]:items.filter(x=>x!==id);
            variant.incompatibleWith=set(ids,other.id);
            // The reverse relationship also blocks selection. Update that one
            // precise choice, not every sibling color of the other effect.
            const target=draft.effects.find(effect=>effect.id===(other.familyId??other.id));
            if(target){
              if(other.familyId){
                const targetVariant=target.variants?.find(c=>c.id===other.id);
                if(targetVariant&&(v||reverse))targetVariant.incompatibleWith=set(other.incompatibleWith??[],variant.id);
              }else if(v||reverse)target.incompatibleWith=set(target.incompatibleWith??[],variant.id);
            }
            changed();refreshOpenCompatibility();
          });
        })),h('small',{class:'muted'},'Запрет действует в обе стороны в выбранной области. Для старого режима «весь принт» запрет всегда действует на весь принт.')):h('small',{class:'muted'},'Наследует ограничения основного эффекта; обратные запреты других эффектов также действуют.'));
    }
    const modeFields=h('div',{class:'screen-effect-variant-fields screen-variant-application-modes'});
    modeFields.addEventListener('refreshscope',()=>drawVariantModes());
    function drawVariantModes(){
      const own=variant.applicationModes!==undefined||variant.mergeReplacementColors!==undefined;
      const toggle=check('Индивидуальные способы нанесения',own,value=>{
        if(value){const now=effective();variant.applicationModes=screenEffectModes(now);variant.mergeReplacementColors=screenEffectMergeReplacement(now);}
        else {delete variant.applicationModes;delete variant.mergeReplacementColors;}
        changed();drawVariantModes();
      });
      modeFields.replaceChildren(toggle,own?applicationModeFields(effective,modes=>{variant.applicationModes=modes;changed();},merge=>{variant.mergeReplacementColors=merge;changed();})
        :h('small',{class:'muted'},'Наследует технологию нанесения основного эффекта: '+screenEffectModes(effective()).map(mode=>SCREEN_EFFECT_MODE_LABELS[mode]).join(', ')+'.'));
    }
    drawPrices();drawVariantVisual();drawVariantCompatibility();drawVariantModes();
    const advanced=h('details',{class:'screen-compatibility'},h('summary',{},'Индивидуальные настройки'),priceFields,visualFields,compatFields,modeFields);
    const details=h('details',{class:'screen-effect-variant-card','data-effect-variant':variant.id},
      h('summary',{class:'screen-effect-variant-summary'},sample,h('span',{class:'screen-effect-heading'},variantName,variantColor),
        stateBadge),
      h('div',{class:'screen-effect-variant-body'},
        field('Название цвета',str(variant.name,'Название цвета '+variant.name,80,v=>{variant.name=v;changed();})),
        h('div',{class:'screen-effect-color-control'},check('Задать цвет',!!initial.color,value=>{
          color.disabled=!value;variant.visual={...variant.visual,color:value?color.value:null};changed();
        }),color),
        check('Доступен клиенту',variant.enabled!==false,v=>{variant.enabled=v;changed();}),
        advanced,variant.id!==parent.id?h('button',{type:'button',class:'small danger',onclick:()=>{
          if(!confirm('Удалить вариант «'+variant.name+'»? Он станет недоступен для новых расчётов.'))return;
          parent.variants=parent.variants?.filter(v=>v!==variant);
          removeEffectReferences([variant.id]);redrawEffects(parent.id);changed();
        }},'Удалить вариант'):h('p',{class:'muted small-t'},'Основной вариант можно отключить, не меняя сохранённые проекты.')));
    return details;
  }
  function variantsEditor(e:ScreenEffectSetting,onChange:()=>void){
    const entries=h('div',{class:'screen-effect-variant-list'},...(e.variants??[]).map(v=>variantEditor(e,v,onChange)));
    const add=h('button',{type:'button',class:'small',onclick:()=>{
      if((e.variants?.length??0)>=24||screenEffectChoices(draft).length>=80){report(status,'Достигнут предел вариантов.',true);return;}
      const id=e.id.slice(0,40)+'-'+uuid().replace(/-/g,'').slice(0,12);
      let n=1;while(e.variants?.some(v=>v.name.toLocaleLowerCase('ru')===('Новый цвет '+n).toLocaleLowerCase('ru')))n++;
      (e.variants??(e.variants=[])).push({id,name:'Новый цвет '+n,visual:{color:'#d0d5df'}});
      redrawEffects(e.id);const el=effectsList.querySelector<HTMLDetailsElement>('details[data-effect-variant="'+id+'"]');if(el){el.open=true;el.scrollIntoView({block:'nearest'});}touched();refreshPreviewOptions();
    }},'＋ Добавить цвет');
    return h('section',{class:'screen-effect-variants'},h('h3',{},'Цветовые варианты'),
      h('p',{class:'muted small-t'},(e.id==='foil'?'На всём изделии разрешён только один цвет фольги (из-за дополнительного нагрева). Один вариант можно наносить на разные участки в сочетании с обычными красками. ':'Клиент может выбрать разные варианты на непересекающихся цветах. ')+'Цена, способы нанесения и параметры наследуются; при необходимости задайте отдельные условия. При отключении спецэффекта недоступны все его варианты.'),entries,add);
  }
  function effectVisualEditor(e:ScreenEffectSetting,summarySample:HTMLElement,onVisualChange:()=>void,saveOverride?:(next:ScreenEffectVisual)=>void) {
    const initial=getScreenEffectVisual(e);
    const sample=effectSample(e,true);
    const panel=h('div',{class:'screen-effect-visual-controls'});
    const editor=h('section',{class:'screen-effect-visual-editor'},
      h('div',{class:'screen-effect-visual-preview'},sample,h('small',{class:'muted'},'Условный образец материала')),panel);
    function saveVisual(next:ScreenEffectVisual){
      e.visual=next;saveOverride?.(next);
      updateEffectSample(sample,next);updateEffectSample(summarySample,next);onVisualChange();touched();
    }
    function drawVisual(visual:ScreenEffectVisual){
      const kind=h('select',{'aria-label':'Тип 3D-эффекта '+e.name},...SCREEN_EFFECT_VISUAL_KINDS.map(k=>h('option',{value:k},VISUAL_LABELS[k])));
      kind.value=visual.kind;
      kind.onchange=()=>{
        // Choosing a profile offers sensible visual defaults, not a change to the tariff.
        const next=defaultScreenEffectVisual(kind.value);saveVisual(next);drawVisual(next);
      };
      const tint=h('input',{type:'color',value:visual.color??'#d0d5df',disabled:!visual.color,'aria-label':'Цвет 3D-эффекта '+e.name});
      const tintCheck=check('Задать цвет эффекта',!!visual.color,enabled=>{
        tint.disabled=!enabled;
        const next=getScreenEffectVisual(e);if(enabled)next.color=tint.value;else delete next.color;
        saveVisual(next);
      });
      tint.oninput=()=>saveVisual({...getScreenEffectVisual(e),color:tint.value});
      const slider=(key:'intensity'|'roughness'|'relief',name:string,hint:string)=>{
        const output=h('output',{class:'screen-slider-value'},Math.round(visual[key]*100)+'%');
        const el=h('input',{type:'range',min:0,max:1,step:.01,value:visual[key],'aria-label':name+' '+e.name});
        el.oninput=()=>{
          output.textContent=Math.round(el.valueAsNumber*100)+'%';
          saveVisual({...getScreenEffectVisual(e),[key]:el.valueAsNumber});
        };
        return h('label',{class:'screen-effect-slider'},h('span',{class:'screen-slider-label'},name,output),el,h('small',{class:'muted'},hint));
      };
      panel.replaceChildren(field('Вид в 3D',kind),...(e.variants?.length||visual.kind==='glow'||visual.kind==='fluorescent'?[]:[h('div',{class:'screen-effect-color-control'},tintCheck,tint)]),
        ...(visual.kind==='glow'?[h('p',{class:'screen-hint small-t'},'Бирюзово-зелёное свечение: белые участки ярче, тёмные слабее. Днём цвет принта не меняется.')]:[]),
        ...(visual.kind==='fluorescent'?[h('p',{class:'screen-hint small-t'},'Усиливает исходные цветные оттенки, сохраняя белые, серые и чёрные элементы. Кислотный эффект проявляется при освещении, а не светится самостоятельно в темноте. Экран не передаёт точный цвет флуоресцентной краски.')]:[]),
        slider('intensity','Выраженность','Сила визуального эффекта. 0% отключает отображение.'),
        slider('roughness','Шероховатость','0% — зеркальный блеск, 100% — матовая поверхность.'),
        slider('relief','Рельеф','Для паффа — высота округлого 3D-рельефа; для других эффектов — оптический объём. Это не производственная толщина.'),
        h('button',{type:'button',class:'small ghost',onclick:()=>{
          const profile=getScreenEffectVisual(e).kind,original=defaultScreenEffectVisual(e.id);
          const next=original.kind===profile?original:defaultScreenEffectVisual(profile);saveVisual(next);drawVisual(next);
        }},'Сбросить вид в 3D'));
    }
    drawVisual(initial);
    return editor;
  }
  function effectEditor(e:ScreenEffectSetting,open=false,compatOpen=false){
    const label='Эффект '+e.name;
    const compatible=h('div',{class:'screen-compatibility-body'});
    const details=h('details',{class:'screen-compatibility',open:compatOpen,'data-effect-id':e.id},
      h('summary',{},'Совместимость красок и эффектов'),compatible);
    details.ontoggle=()=>{if(details.open)renderEffectCompatibility(e,compatible);else compatible.replaceChildren();};
    if(compatOpen)renderEffectCompatibility(e,compatible);
    const name=h('strong',{class:'screen-effect-title'},e.name);
    const subtitle=h('small',{class:'muted'},e.variants?.length?e.variants.map(v=>v.name).join(' · '):e.description||VISUAL_LABELS[getScreenEffectVisual(e).kind]);
    const initialStatus=priceStatus(e);const badge=h('span',{class:initialStatus.className},initialStatus.text);
    const swatch=effectSample(screenEffectChoice(draft,e.id)??e);
    function refreshSummary(){
      name.textContent=e.name||'Новый эффект';subtitle.textContent=e.variants?.length?e.variants.map(v=>v.name).join(' · '):e.description||VISUAL_LABELS[getScreenEffectVisual(e).kind];
      const currentStatus=priceStatus(e);badge.textContent=currentStatus.text;badge.className=currentStatus.className;
      if(e.variants?.length){
        const primary=screenEffectChoice(draft,e.id);
        if(primary)updateEffectSample(swatch,getScreenEffectVisual(primary));
        for(const node of body.querySelectorAll<HTMLElement>('[data-effect-variant]')){
          const choice=screenEffectChoice(draft,node.dataset.effectVariant??'');
          if(!choice)continue;
          const visual=getScreenEffectVisual(choice),smallSample=node.querySelector<HTMLElement>('.screen-effect-variant-summary .screen-effect-sample');
          if(smallSample)updateEffectSample(smallSample,visual);
          const display=node.querySelector<HTMLElement>('.screen-effect-variant-color');if(display)display.textContent=visual.color?.toUpperCase()??'Цвет принта';
        }
      }
    }
    function scopeChanged(){
      touched();refreshSummary();
      for(const field of body.querySelectorAll<HTMLElement>('.screen-variant-application-modes'))field.dispatchEvent(new Event('refreshscope'));
    }
    const body=h('div',{class:'screen-effect-body'},
      h('div',{class:'row'},field('Название эффекта',str(e.name,label+' название',80,v=>{e.name=v;refreshSummary();refreshPreviewOptions();refreshOpenCompatibility();})),
        h('button',{type:'button',class:'small danger','aria-label':'Удалить эффект '+e.name,onclick:()=>{
          if(!confirm('Удалить эффект «'+e.name+'» из настроек? Он станет недоступен в новых расчётах.'))return;
          draft.effects=draft.effects.filter(x=>x!==e);
          removeEffectReferences([e.id,...(e.variants??[]).map(v=>v.id)]);
          redrawEffects();refreshPreviewOptions();touched();
        }},'Удалить')),
      field('Описание для клиента',h('textarea',{rows:2,maxLength:300,value:e.description,'aria-label':label+' описание',oninput:(event:Event)=>{
        e.description=(event.target as HTMLTextAreaElement).value;refreshSummary();touched();
      }})),
      h('div',{class:'screen-inline-checks'},
        check('Показывать клиенту',e.enabled,v=>{e.enabled=v;refreshSummary();touched();refreshPreviewOptions();refreshOpenCompatibility();}),
        check('Автоматический расчёт',e.autoQuote,v=>{e.autoQuote=v;refreshSummary();touched();})),
      h('h3',{},'Внешний вид'),
      effectVisualEditor(e,swatch,refreshSummary),
      h('details',{class:'screen-compatibility screen-effect-scope'},h('summary',{},'Нанесение на отдельные цвета'),
        applicationModeFields(()=>e,modes=>{e.applicationModes=modes;scopeChanged();},merge=>{e.mergeReplacementColors=merge;scopeChanged();})),
      ...(e.variants?.length?[variantsEditor(e,refreshSummary)]:[]),
      h('p',{class:'screen-hint small-t'},'Вид в 3D приблизительный: он зависит от освещения, экрана и цвета ткани. Это не меняет цвет исходника, формы, цену или ТЗ.'),
      h('details',{class:'screen-compatibility screen-effect-pricing'},h('summary',{},'Стоимость и подготовка'),
        grid(field('Доп. тарифных цветов',num(e.tariffExtraColors,0,12,1,label+' доп. тарифных цветов',v=>e.tariffExtraColors=v)),
          field('Доп. физических форм',num(e.extraForms,0,12,1,label+' доп. форм',v=>e.extraForms=v),'Сверх стандартной операции: наложение уже добавляет одну форму.'),
          field('Надбавка за одно нанесение, ₽',num(e.perPrintRub,0,1000000,.01,label+' наценка руб.',v=>e.perPrintRub=v)),
          field('Наценка, %',num(e.percent,0,1000,.01,label+' наценка %',v=>e.percent=v)))),
      details);
    return h('details',{class:'screen-option-card screen-effect-card',open,'data-effect-card':e.id},
      h('summary',{class:'screen-effect-header'},swatch,h('span',{class:'screen-effect-heading'},name,subtitle),badge),body);
  }
  function redrawEffects(openId?:string){
    const open=new Set([...effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-card][open]')].map(d=>d.dataset.effectCard));
    const compat=new Set([...effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-id][open]')].map(d=>d.dataset.effectId));
    const variants=new Set([...effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-variant][open]')].map(d=>d.dataset.effectVariant));
    if(openId)open.add(openId);
    effectsList.replaceChildren(...draft.effects.map(e=>effectEditor(e,open.has(e.id),compat.has(e.id))));
    effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-variant]').forEach(el=>{if(variants.has(el.dataset.effectVariant))el.open=true;});
  }
  function draw(){
    refreshAvailability();redrawTiers();redrawRates();redrawTechnologies();redrawEffects();refreshPreviewOptions();
    controls.replaceChildren(
      card('Шелкография','Прайс, технологические ограничения и книга красок. Новая технология не изменяет настройки ДТФ.',availability),
      card('Оборудование и форматы','Физический предел учитывается по ширине и высоте изделия независимо от поворота принта. Форматы прайса определяются по размеру нанесения с учётом поворота.',
        grid(field('Максимум физических форм (включая подложку)',num(draft.maxForms,1,12,1,'Максимум физических форм',v=>draft.maxForms=v,expandRates)),
          field('Максимальная ширина печати, мм',num(draft.equipment.widthMm,1,3000,1,'Максимальная ширина печати',v=>draft.equipment.widthMm=v)),
          field('Максимальная высота печати, мм',num(draft.equipment.heightMm,1,3000,1,'Максимальная высота печати',v=>draft.equipment.heightMm=v))),
        h('p',{class:'screen-hint'},'При увеличении количества форм заполните новые строки цен каждого формата. Подложка и дополнительные физические формы учитываются в общем лимите.'),
        h('h3',{},'Тарифные тиражи (шт.)'),h('p',{class:'muted small-t'},'Тариф выбирается по ближайшему тиражу. При одинаковой разнице применяется меньший.'),
        tierList,rateList),
      card('Наценки и минимум','Стоимость печати меньше минимального тиража ограничена нижней границей. Цена изделия задаётся отдельно в его карточке.',
        grid(field('Множитель для толстовок',num(draft.hoodieMultiplier,1,10,.01,'Множитель для толстовок',v=>draft.hoodieMultiplier=v),'1,5 = +50%'),
          field('Граница малого тиража, шт.',num(draft.minQty,1,100000,1,'Граница малого тиража',v=>draft.minQty=v)),
          field('Минимальная стоимость, ₽',num(draft.minOrderRub,0,1000000,.01,'Минимальная стоимость',v=>draft.minOrderRub=v)),
          field('Множитель шт. для минимальной ставки',num(draft.minRateMultiplier,0,100000,.01,'Множитель минимальной ставки',v=>draft.minRateMultiplier=v),'Например 150 × базовая ставка.'))),
      card('Краски и совместимость','Водная краска только на светлой ткани (светлота L* от 70), вытравка только на тёмной (L* ниже 50); на ткани среднего тона доступна пластизоль. Шкала L*: 0 — чёрный, 100 — белый. Разные типы красок шелкографии не смешиваются на одном изделии, даже на разных деталях.',techList),
      card('Спецэффекты','Выберите эффекты для всего принта, отдельных красок или их групп. Откройте карточку для настройки способа нанесения, внешнего вида, цены и совместимости.',
        h('p',{class:'screen-hint'},'Условные тарифные цвета не являются физическими формами (берётся максимальная надбавка). Наложение добавляет форму, добавка/замена используют исходную форму, если не настроено иначе. Доп. формы в тарифе учитываются сверх стандартной операции, денежные наценки — отдельно. Совместимость проверяется для пересекающихся областей или всего принта по выбранному технологическому правилу.'),
        effectsList,h('button',{type:'button',onclick:()=>{
          if(draft.effects.length>=40){report(status,'Допускается до 40 эффектов.',true);return;}
          const id='custom-'+uuid().replace(/-/g,'').slice(0,12);
          draft.effects.push({id,name:'Новый эффект',description:'',enabled:true,autoQuote:false,tariffExtraColors:0,extraForms:0,perPrintRub:0,percent:0,technologies:draft.technologies.map(t=>t.id),incompatibleWith:[],visual:defaultScreenEffectVisual(id)});
          redrawEffects(id);refreshPreviewOptions();touched();
        }},'＋ Добавить спецэффект')),
      bookCard(),
      card('Рекомендация шелкографии','Подсказка появляется для подходящего ДТФ-макета, только если тираж выше порога, автоматический расчёт возможен и есть экономия.',
        grid(field('Предлагать при тираже более, шт.',num(draft.recommendAboveQty,0,100000,1,'Порог рекомендации',v=>draft.recommendAboveQty=v)),
          field('Минимальная экономия, ₽',num(draft.recommendMinSavingsRub,0,1000000,.01,'Минимальная экономия',v=>draft.recommendMinSavingsRub=v)))),
      card('Проверка тарифа вручную','Ручной тест прежнего тарифа целого принта; не включает стоимость изделия, цветоделение или производственное согласование. Для цветовых назначений фактические формы вычисляются автоматически в макете.',
        grid(field('Ширина, мм',previewW),field('Высота, мм',previewH),field('Тираж, шт.',previewQty),field('Формы, включая подложку',previewForms),field('Краска',previewTech),
          h('label',{class:'screen-check'},previewHoodie,h('span',{},'Толстовка'))),
        h('div',{},h('h3',{},'Дополнительные эффекты'),previewEffectList),result),
      h('div',{class:'card screen-save'},h('div',{class:'row'},save,cancel),status));
    const sections=[...controls.querySelectorAll<HTMLElement>('.screen-settings-card')].slice(1);
    const shortcuts=['Оборудование и прайс','Наценки','Краски','Спецэффекты','Книга красок','Рекомендации','Тест тарифа'];
    const nav=h('nav',{class:'screen-settings-nav','aria-label':'Разделы настроек шелкографии'},...sections.map((section,i)=>h('button',{type:'button',class:'small ghost',onclick:()=>section.scrollIntoView({block:'start',behavior:'smooth'})},shortcuts[i]??section.querySelector('h2')?.textContent??'Настройки')));
    controls.firstElementChild?.append(nav);
    updateButtons();preview();
  }
  cancel.onclick=()=>{
    if(!dirty||busy||!confirm('Отменить все несохранённые настройки шелкографии?'))return;
    draft=structuredClone(saved);dirty=false;bookStatus.textContent=status.textContent='';draw();
  };
  form.onsubmit=async event=>{
    event.preventDefault();if(!dirty||busy)return;
    expandRates();
    const invalid=Array.from(form.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>('.screen-settings-card input:invalid,.screen-settings-card select:invalid,.screen-settings-card textarea:invalid')).find(el=>![previewW,previewH,previewQty,previewForms,previewTech].some(input=>input===el));
    if(invalid){
      for(let element:HTMLElement|null=invalid.parentElement;element;element=element.parentElement)if(element instanceof HTMLDetailsElement)element.open=true;invalid.focus();invalid.reportValidity();
      report(status,'Проверьте заполнение настроек.',true);return;
    }
    // Shared parser is the authoritative schema used by the server.
    const parsed=parseScreenSettings(draft);
    if(!parsed.ok){
      status.className='err small-t';status.replaceChildren(h('b',{},'Проверьте настройки'),h('ul',{},...parsed.errors.map(e=>h('li',{},e))));return;
    }
    if(new TextEncoder().encode(JSON.stringify({settings:parsed.settings})).length>950000){report(status,'Книга слишком велика для сохранения. Сократите названия или количество образцов.',true);return;}
    busy=true;updateButtons();status.className='muted small-t';status.textContent='Сохраняем…';
    try{
      const data=await api<{settings:ScreenPrintingSettings}>(URL,{admin:true,method:'PUT',json:{settings:parsed.settings}});
      saved=data.settings;draft=structuredClone(saved);dirty=false;bookStatus.textContent='';draw();
      report(status,'Настройки сохранены. Уже оформленные заявки не изменены.');
    }catch(e){
      if(e instanceof Error&&'details' in e&&Array.isArray(e.details)&&e.details.length){
        status.className='err small-t';status.replaceChildren(h('b',{},message(e)),h('ul',{},...e.details.map(v=>h('li',{},String(v)))));
      }else report(status,message(e),true);
    }finally{busy=false;updateButtons();}
  };
  draw();panel.replaceChildren(form);
}
