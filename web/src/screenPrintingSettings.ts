import { api, h, uuid } from './api';
import { parseScreenSettings, type ScreenPrintingSettings, type ScreenTechnology, type ScreenTechnologySetting, type ScreenEffectSetting } from '../../shared/screenSettings';
import { screenTariff } from '../../shared/screenPricing';
import { parseScreenBook, MAX_SCREEN_BOOK_BYTES, MAX_SCREEN_BOOK_COLORS } from './screenBookImport';
import './screenPrintingSettings.css';

const URL='/api/admin/screen-printing';
const MAX_BOOK=MAX_SCREEN_BOOK_COLORS;
const MAX_FILE=MAX_SCREEN_BOOK_BYTES;
const PAGE_SIZE=24;
const rub=(v:number)=>v.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽';
const message=(e:unknown)=>e instanceof Error?e.message:'Не удалось обработать файл.';
const field=(label:string,input:HTMLElement,hint?:string)=>h('label',{class:'f'},h('span',{},label),input,hint?h('small',{class:'muted'},hint):null);
const grid=(...children:HTMLElement[])=>h('div',{class:'screen-fields-grid'},...children);
const check=(label:string,value:boolean,onChange:(checked:boolean)=>void)=>h('label',{class:'screen-check'},h('input',{type:'checkbox',checked:value,onchange:(e:Event)=>onChange((e.target as HTMLInputElement).checked)}),h('span',{},label));
const card=(title:string,description:string,...children:HTMLElement[])=>h('section',{class:'card screen-settings-card'},h('h2',{},title),h('p',{class:'muted'},description),...children);
export async function renderScreenPrintingSettings(panel:HTMLElement) {
  let saved=(await api<{settings:ScreenPrintingSettings}>(URL,{admin:true,cache:'no-store'})).settings;
  let draft=structuredClone(saved);
  let dirty=false,busy=false,bookPage=0;
  let previewTechnology:ScreenTechnology='plastisol',previewEffects:string[]=[];
  const controls=h('fieldset',{class:'screen-settings-fields'});
  const form=h('form',{class:'screen-settings',noValidate:true},controls);
  const status=h('div',{class:'small-t muted',role:'status'});
  const save=h('button',{type:'submit',class:'primary',disabled:true},'Сохранить настройки');
  const cancel=h('button',{type:'button',class:'ghost',disabled:true},'Отменить правки');
  const bookStatus=h('div',{class:'small-t',role:'status'});
  const availability=h('p',{class:'screen-hint'});
  const bookGrid=h('div',{class:'screen-book-grid'});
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
    availability.classList.toggle('screen-hint-warn',!bookReady||!draft.enabled);
    availability.textContent=!bookReady
      ? 'Книга красок не загружена. Автоматический подбор и расчёт цены для клиента недоступны; можно настроить тарифы заранее.'
      : draft.enabled?'Шелкография разрешена. Настройки также должны быть включены в карточках подходящих изделий.':'Шелкография пока скрыта от клиентов.';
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
    previewEffects=previewEffects.filter(id=>draft.effects.some(e=>e.id===id&&e.enabled));
    previewEffectList.replaceChildren(...draft.effects.filter(e=>e.enabled).map(e=>check(e.name,previewEffects.includes(e.id),value=>{
      previewEffects=value?[...previewEffects,e.id]:previewEffects.filter(v=>v!==e.id);preview();
    })));
    preview();
  }
  function redrawBook(reset=false) {
    if(reset)bookPage=0;
    const q=bookSearch.value.trim().toLocaleLowerCase();
    const matches=draft.book.filter(c=>!q||c.name.toLocaleLowerCase().includes(q)||c.hex.toLocaleLowerCase().includes(q));
    const pages=Math.max(1,Math.ceil(matches.length/PAGE_SIZE));
    bookPage=Math.min(bookPage,pages-1);
    const visible=matches.slice(bookPage*PAGE_SIZE,(bookPage+1)*PAGE_SIZE);
    bookGrid.replaceChildren(...visible.map(c=>h('article',{class:'screen-book-card'},
      h('div',{class:'screen-book-swatch',style:{backgroundColor:c.hex},'aria-hidden':'true'}),
      h('div',{class:'screen-book-name'},h('b',{},c.name),h('span',{class:'muted small-t'},c.hex)),
      h('button',{type:'button',class:'small danger','aria-label':'Удалить краску '+c.name,onclick:()=>{
        draft.book=draft.book.filter(s=>s!==c);touched();redrawBook();
      }},'Удалить'))));
    bookPrev.disabled=bookPage<=0;bookNext.disabled=bookPage>=pages-1;
    bookCount.textContent=!draft.book.length?'Книга пуста':!matches.length?'Ничего не найдено':(bookPage*PAGE_SIZE+1)+'–'+(bookPage*PAGE_SIZE+visible.length)+' из '+matches.length.toLocaleString('ru-RU')+' · всего '+draft.book.length.toLocaleString('ru-RU');
  }
  function bookCard(){
    const file=h('input',{type:'file',accept:'.json,.csv','aria-label':'Файл книги красок'});
    const importButton=h('button',{type:'button',onclick:async()=>{
      const selected=file.files?.[0];
      if(!selected||!selected.size||selected.size>MAX_FILE){report(bookStatus,'Выберите непустой JSON или CSV до 750 КБ.',true);return;}
      if(busy)return;
      busy=true;updateButtons();
      try{
        const book=parseScreenBook(await selected.text(),selected.name);
        if(draft.book.length&&!confirm('Заменить текущую книгу из '+draft.book.length+' цветов новой книгой из '+book.length+' цветов? Изменения вступят в силу после сохранения.'))return;
        draft.book=book;bookSearch.value='';redrawBook(true);file.value='';touched();
        report(bookStatus,'Загружено '+book.length.toLocaleString('ru-RU')+' цветов. Сохраните настройки для применения.');
      }catch(e){report(bookStatus,message(e),true);}
      finally{busy=false;updateButtons();}
    }},'Импортировать книгу');
    const exportButton=h('button',{type:'button',onclick:()=>{
      if(!draft.book.length){report(bookStatus,'Книга пуста.',true);return;}
      const url=globalThis.URL.createObjectURL(new Blob([JSON.stringify({samples:draft.book},null,2)],{type:'application/json'}));
      const a=h('a',{href:url,download:'screen-ink-book.json'});document.body.append(a);a.click();a.remove();
      setTimeout(()=>globalThis.URL.revokeObjectURL(url),1000);
    }},'Экспорт JSON');
    const name=h('input',{type:'text',maxLength:100,placeholder:'Название из вашей книги','aria-label':'Название краски'});
    const hex=h('input',{type:'text',maxLength:7,placeholder:'#RRGGBB','aria-label':'HEX краски'});
    const add=h('button',{type:'button',onclick:()=>{
      if(draft.book.length>=MAX_BOOK){report(bookStatus,'Книга уже содержит '+MAX_BOOK+' цветов.',true);return;}
      try{
        const [sample]=parseScreenBook(JSON.stringify([{name:name.value,hex:hex.value}]),'color.json');
        if(draft.book.some(c=>c.name.toLocaleLowerCase()===sample.name.toLocaleLowerCase()))throw new Error('Краска с таким названием уже существует.');
        draft.book.push(sample);name.value='';hex.value='';bookSearch.value='';bookPage=Math.floor((draft.book.length-1)/PAGE_SIZE);touched();redrawBook();
        report(bookStatus,'Краска добавлена в черновик.');
      }catch(e){report(bookStatus,message(e),true);}
    }},'＋ Добавить');
    const clear=h('button',{type:'button',class:'danger ghost',onclick:()=>{
      if(draft.book.length&&confirm('Очистить книгу красок? Автоматический подбор станет недоступен. Изменения вступят в силу после сохранения.')){
        draft.book=[];draft.enabled=false;draw();touched();report(bookStatus,'Книга очищена, шелкография отключена в черновике.');
      }
    }},'Очистить книгу');
    bookSearch.oninput=()=>redrawBook(true);bookPrev.onclick=()=>{bookPage--;redrawBook();};bookNext.onclick=()=>{bookPage++;redrawBook();};
    redrawBook();
    return card('Книга красок','Загрузите разрешённые для работы экранные образцы из вашей книги Pantone или собственной палитры смесевых красок. Названия и цветовые значения должны соответствовать реальным образцам; совпадение на экране не гарантирует цвет оттиска.',
      h('div',{class:'screen-import'},h('div',{class:'small-t muted'},'JSON: массив объектов {name, hex}, либо {samples:[…]}. Поддерживается rgb: [R,G,B]. CSV UTF-8: name;hex или name;r;g;b. До 5 000 образцов.'),
        file,h('div',{class:'row'},importButton,exportButton,clear)),
      h('div',{class:'screen-inline-add'},field('Название или код',name),field('HEX',hex),add),
      bookStatus,bookSearch,bookGrid,h('div',{class:'screen-pagination'},bookCount,h('div',{class:'row'},bookPrev,bookNext)));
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
      t.id==='water'||t.id==='discharge'?h('p',{class:'muted small-t'},'Включайте автоматический расчёт только после проверки материалов и совместимости.') : null);
  }
  function redrawTechnologies(){techList.replaceChildren(...draft.technologies.map(technologyEditor));}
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
    const conflicts=draft.effects.filter(other=>other.id!==e.id);
    const conflictChecks=conflicts.map(other=>{
      const checked=(e.incompatibleWith??[]).includes(other.id)||(other.incompatibleWith??[]).includes(e.id);
      const control=check(other.name+(other.enabled?'':' · отключен'),checked,v=>{
        const set=(effect:ScreenEffectSetting,id:string)=>{
          effect.incompatibleWith=v?[...new Set([...(effect.incompatibleWith??[]),id])]: (effect.incompatibleWith??[]).filter(key=>key!==id);
        };
        set(e,other.id);set(other,e.id);
        // Keep the reverse checkbox current without removing the focused control.
        effectsList.querySelectorAll<HTMLInputElement>('input[data-conflict-own]').forEach(input=>{
          if(input.dataset.conflictOwn===other.id&&input.dataset.conflictOther===e.id)input.checked=v;
        });
        touched();
      });
      const input=control.querySelector('input')!;
      input.dataset.conflictOwn=e.id;input.dataset.conflictOther=other.id;
      return control;
    });
    body.replaceChildren(h('b',{},'Допустимые краски'),h('div',{class:'screen-compatibility-grid'},...technologyChecks),hint,
      h('b',{},'Не совмещать со спецэффектами'),conflictChecks.length?h('div',{class:'screen-compatibility-grid'},...conflictChecks):h('span',{class:'muted small-t'},'Других эффектов пока нет.'));
  }
  function refreshOpenCompatibility(){
    effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-id][open]').forEach(details=>{
      const e=draft.effects.find(effect=>effect.id===details.dataset.effectId);
      const body=details.querySelector<HTMLElement>('.screen-compatibility-body');
      if(e&&body)renderEffectCompatibility(e,body);
    });
  }
  function effectEditor(e:ScreenEffectSetting,open=false){
    const label='Эффект '+e.name;
    const compatible=h('div',{class:'screen-compatibility-body'});
    const details=h('details',{class:'screen-compatibility',open,'data-effect-id':e.id},
      h('summary',{},'Совместимость'),compatible);
    details.ontoggle=()=>{if(details.open)renderEffectCompatibility(e,compatible);else compatible.replaceChildren();};
    if(open)renderEffectCompatibility(e,compatible);
    return h('article',{class:'screen-option-card'},
      h('div',{class:'row'},field('Название эффекта',str(e.name,label+' название',80,v=>{e.name=v;refreshPreviewOptions();refreshOpenCompatibility();})),
        h('button',{type:'button',class:'small danger','aria-label':'Удалить эффект '+e.name,onclick:()=>{
          if(!confirm('Удалить эффект «'+e.name+'» из настроек? Он станет недоступен в новых расчётах.'))return;
          draft.effects=draft.effects.filter(x=>x!==e);
          for(const other of draft.effects)if(other.incompatibleWith)other.incompatibleWith=other.incompatibleWith.filter(id=>id!==e.id);
          redrawEffects();refreshPreviewOptions();touched();
        }},'Удалить')),
      field('Описание для клиента',h('textarea',{rows:2,maxLength:300,value:e.description,'aria-label':label+' описание',oninput:(event:Event)=>{
        e.description=(event.target as HTMLTextAreaElement).value;touched();
      }})),
      h('div',{class:'screen-inline-checks'},
        check('Доступен',e.enabled,v=>{e.enabled=v;touched();refreshPreviewOptions();refreshOpenCompatibility();}),
        check('Автоматический расчёт',e.autoQuote,v=>{e.autoQuote=v;touched();})),
      grid(field('Доп. тарифных цветов',num(e.tariffExtraColors,0,12,1,label+' доп. тарифных цветов',v=>e.tariffExtraColors=v)),
        field('Доп. физических форм',num(e.extraForms,0,12,1,label+' доп. форм',v=>e.extraForms=v)),
        field('Надбавка за одно нанесение, ₽',num(e.perPrintRub,0,1000000,.01,label+' наценка руб.',v=>e.perPrintRub=v)),
        field('Наценка, %',num(e.percent,0,1000,.01,label+' наценка %',v=>e.percent=v))),
      details);
  }
  function redrawEffects(){
    const open=new Set([...effectsList.querySelectorAll<HTMLDetailsElement>('details[data-effect-id][open]')].map(d=>d.dataset.effectId));
    effectsList.replaceChildren(...draft.effects.map(e=>effectEditor(e,open.has(e.id))));
  }
  function draw(){
    const enabled=check('Разрешить шелкографию клиентам',draft.enabled,v=>{draft.enabled=v;touched();});
    refreshAvailability();redrawTiers();redrawRates();redrawTechnologies();redrawEffects();refreshPreviewOptions();
    controls.replaceChildren(
      card('Шелкография','Прайс, технологические ограничения и книга красок. Новая технология не изменяет настройки ДТФ.',enabled,availability),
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
      card('Краски и совместимость','Водные и вытравные краски не смешиваются с пластизольными на одной детали. На разных деталях можно выбрать отдельные технологии; подготовка рассчитывается отдельно.',techList),
      card('Спецэффекты','Выберите доступные специальные эффекты и наценки. Незнакомые технологические сочетания лучше оставить на согласование.',
        h('p',{class:'screen-hint'},'Дополнительные тарифные цвета эффектов не суммируются между собой (берётся максимальная надбавка); дополнительные физические формы и денежные надбавки учитываются отдельно. В каждом эффекте можно указать допустимые краски и несовместимые эффекты.'),
        effectsList,h('button',{type:'button',onclick:()=>{
          if(draft.effects.length>=40){report(status,'Допускается до 40 эффектов.',true);return;}
          draft.effects.push({id:'custom-'+uuid().replace(/-/g,'').slice(0,12),name:'Новый эффект',description:'',enabled:true,autoQuote:false,tariffExtraColors:0,extraForms:0,perPrintRub:0,percent:0,technologies:draft.technologies.map(t=>t.id),incompatibleWith:[]});
          redrawEffects();refreshPreviewOptions();touched();
        }},'＋ Добавить спецэффект')),
      bookCard(),
      card('Рекомендация шелкографии','Подсказка появляется для подходящего ДТФ-макета, только если тираж выше порога, автоматический расчёт возможен и есть экономия.',
        grid(field('Предлагать при тираже более, шт.',num(draft.recommendAboveQty,0,100000,1,'Порог рекомендации',v=>draft.recommendAboveQty=v)),
          field('Минимальная экономия, ₽',num(draft.recommendMinSavingsRub,0,1000000,.01,'Минимальная экономия',v=>draft.recommendMinSavingsRub=v)))),
      card('Проверка тарифа вручную','Не включает стоимость изделия, определение красок или производственное согласование. Используйте для проверки изменённых ставок.',
        grid(field('Ширина, мм',previewW),field('Высота, мм',previewH),field('Тираж, шт.',previewQty),field('Формы, включая подложку',previewForms),field('Краска',previewTech),
          h('label',{class:'screen-check'},previewHoodie,h('span',{},'Толстовка'))),
        h('div',{},h('h3',{},'Дополнительные эффекты'),previewEffectList),result),
      h('div',{class:'card screen-save'},h('div',{class:'row'},save,cancel),status));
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
      const details=invalid.closest('details');if(details)details.open=true;invalid.focus();invalid.reportValidity();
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
