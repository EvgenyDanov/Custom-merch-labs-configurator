import { api, download, h } from './api';
import type { Product } from '../../shared/types';
import type { AdminSupplierPalette, SupplierPaletteColor, SupplierPaletteDetail, SupplierPaletteScope } from '../../shared/supplierPalettes';
import { openPaletteColorEditor } from './paletteColorEditor';
import './supplierPaletteSettings.css';

const URL='/api/admin/supplier-palettes';
type Patch={name?:string;supplier?:string;active?:boolean;scope?:SupplierPaletteScope[]};
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Не удалось сохранить палитру.';
const field=(name:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},name),input);
const IMPORT_EXTENSIONS=['.colors','.xls','.json','.csv'];
const EXPORT_FORMATS=[['json','JSON (полная палитра)'],['xls','Excel (.xls)'],['csv','CSV (таблица цветов)']];
const MAX_FILE_BYTES=3*1024*1024;
const IMPORT_LABEL=IMPORT_EXTENSIONS.join(', ');
const fileValid=(file:File)=>file.size>0&&file.size<=MAX_FILE_BYTES&&IMPORT_EXTENSIONS.some(ext=>file.name.toLowerCase().endsWith(ext));
const entryUrl=(id:string)=>URL+'/'+encodeURIComponent(id);
type AdminDetail=AdminSupplierPalette&SupplierPaletteDetail;
const publicLabels='Название палитры, поставщик, названия и описания цветов будут видны клиенту. При необходимости укажите нейтральное название вместо названия компании.';

export async function supplierPaletteSettingsView(panel:HTMLElement) {
  let [catalog,products]=await Promise.all([
    api<AdminSupplierPalette[]>(URL,{admin:true,cache:'no-store'}),
    api<Product[]>('/api/admin/products',{admin:true,cache:'no-store'}),
  ]);
  const list=h('div',{class:'supplier-palette-list'});
  const listStatus=h('div',{role:'status',class:'small-t'});
  const report=(status:HTMLElement,message:string,error=false)=>{
    status.className=(error?'err':'ok')+' small-t';status.textContent=message;
  };
  function scopeLabel(scope:SupplierPaletteScope) {
    const p=products.find(product=>product.id===scope.productId);
    const option=scope.optionId?p?.options?.find(o=>o.id===scope.optionId):undefined;
    return (p?.name??'Удалённое изделие')+' · '+(scope.optionId?(option?.name??'Удалённый вариант'):'Все варианты');
  }
  async function patch(entry:AdminSupplierPalette, changes:Patch) {
    const updated=await api<AdminSupplierPalette>(URL+'/'+encodeURIComponent(entry.id),{admin:true,method:'PATCH',json:changes});
    catalog=catalog.map(item=>item.id===updated.id?updated:item);renderList();return updated;
  }
  const modal=(name:string,content:HTMLElement,wide=false)=>{
    const dialog=h('dialog',{class:'supplier-palette-dialog'+(wide?' supplier-palette-manage-dialog':''),'aria-label':name},
      h('div',{class:'row'},h('h2',{class:'grow'},name),h('button',{type:'button',class:'small','aria-label':'Закрыть',onclick:()=>{if(dialog.dataset.busy!=='true')dialog.close();}},'✕')),content);
    dialog.oncancel=e=>{if(dialog.dataset.busy==='true')e.preventDefault();};
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();return dialog;
  };
  function updateCatalog(detail:AdminDetail) {
    // Каталожные метаданные не содержат массива цветов.
    const {colors:_,...entry}=detail;
    catalog=catalog.map(item=>item.id===entry.id?entry:item);renderList();
  }
  async function manage(entry:AdminSupplierPalette) {
    let detail:AdminDetail|undefined;
    let busy=false,shown=60;
    const status=h('div',{class:'small-t',role:'status'});
    const grid=h('div',{class:'supplier-manage-colors'});
    const count=h('div',{class:'muted small-t',role:'status'});
    const search=h('input',{type:'text',placeholder:'Поиск по названию, коду, описанию или HEX','aria-label':'Поиск цвета в палитре'});
    const more=h('button',{type:'button',class:'small'},'Показать ещё');
    const addColor=h('button',{type:'button',class:'primary'},'＋ Добавить цвет');
    const importFile=h('input',{type:'file',required:true,accept:IMPORT_EXTENSIONS.join(','),'aria-label':'Файл для добавления цветов'});
    const importBtn=h('button',{type:'submit',class:'small'},'Импортировать цвета');
    const exportFormat=h('select',{'aria-label':'Формат экспорта'},...EXPORT_FORMATS.map(([value,label])=>h('option',{value},label)));
    const exportBtn=h('button',{type:'button',class:'small'},'Скачать');
    const importForm=h('form',{class:'supplier-manage-import'},h('b',{},'Добавить из файла'),
      h('p',{class:'muted small-t'},IMPORT_LABEL+' · до 3 МБ и 1000 цветов в палитре. Названия и описания из файла видны клиенту.'),
      importFile,importBtn);
    const controls=h('div',{class:'supplier-manage-controls'},
      h('div',{class:'supplier-manage-hint'},h('p',{class:'muted small-t'},'Изменяйте названия, описания и экранные оттенки (видно клиенту). Ранее сохранённые макеты и заявки сохраняют выбранный цвет. Точный цвет проверяется по физическому образцу.'),addColor),
      importForm,
      h('div',{class:'supplier-manage-export'},h('b',{},'Экспорт палитры'),exportFormat,exportBtn),status);
    const content=h('div',{class:'supplier-picker-body'},h('div',{class:'muted',role:'status'},'Загружаем оттенки…'));
    const dialog=modal(entry.supplier+' · '+entry.name,content,true);
    function lock(value:boolean) {
      busy=value;dialog.dataset.busy=String(value);
      if(!dialog.open)return;
      addColor.disabled=importFile.disabled=importBtn.disabled=exportFormat.disabled=exportBtn.disabled=value;
      for(const button of grid.querySelectorAll('button'))button.disabled=value;
      const close=dialog.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]');
      if(close)close.disabled=value;
    }
    function applyDetail(updated:AdminDetail) {
      detail=updated;updateCatalog(updated);
      if(dialog.open)renderGrid();
    }
    function renderGrid(reset=false) {
      if(reset)shown=60;
      if(!detail)return;
      const query=search.value.trim().toLocaleLowerCase();
      const matches=detail.colors.filter(c=>!query||[c.code,c.name,c.description,c.hex].some(v=>v?.toLocaleLowerCase().includes(query)));
      if(query)matches.sort((a,b)=>Number(b.code.toLocaleLowerCase()===query)-Number(a.code.toLocaleLowerCase()===query));
      const visible=matches.slice(0,shown);
      grid.replaceChildren(...visible.map(color=>colorCard(color)));
      more.hidden=shown>=matches.length;
      count.textContent=matches.length?`Показано ${visible.length} из ${matches.length.toLocaleString('ru-RU')} цветов`
        : query?'По этому запросу ничего не найдено.':'В палитре пока нет цветов. Добавьте вручную или импортируйте файл.';
    }
    function colorCard(color:SupplierPaletteColor) {
      const title=color.name||color.code;
      const editBtn=h('button',{type:'button',class:'supplier-manage-color-edit',disabled:busy,title:color.code+' · '+color.hex.toUpperCase(),
        'aria-label':'Изменить цвет '+title,onclick:()=>void editColor(color)},
        h('span',{class:'supplier-color-sample',style:{backgroundColor:color.hex},'aria-hidden':'true'}),
        h('b',{class:'supplier-manage-color-name'},title),
        color.name&&color.name!==color.code?h('span',{class:'small-t muted'},color.code):null,
        h('span',{class:'supplier-manage-color-hex'},color.hex.toUpperCase()),
        color.description?h('span',{class:'small-t muted supplier-manage-color-description',title:color.description},color.description):null);
      const remove=h('button',{type:'button',class:'small supplier-manage-remove-color',disabled:busy,'aria-label':'Удалить цвет '+title,onclick:async()=>{
        if(busy||!confirm('Удалить цвет «'+title+'» из палитры? Сохранённые макеты и заявки останутся без изменений.'))return;
        lock(true);report(status,'Удаляем цвет…');
        try {
          applyDetail(await api<AdminDetail>(entryUrl(entry.id)+'/colors/'+encodeURIComponent(color.id),{admin:true,method:'DELETE'}));
          report(status,'Цвет удалён.');
        }catch(e){report(status,errorMessage(e),true);}
        finally{lock(false);}
      }},'Удалить');
      return h('article',{class:'supplier-manage-color-card'},editBtn,remove);
    }
    async function editColor(color?:SupplierPaletteColor) {
      if(busy)return;
      await openPaletteColorEditor(color,async value=>{
        lock(true);
        try {
          const url=entryUrl(entry.id)+'/colors'+(color?'/'+encodeURIComponent(color.id):'');
          const updated=await api<AdminDetail>(url,{admin:true,method:color?'PATCH':'POST',json:value});
          if(!color)search.value=updated.colorCount>shown?value.code:'';
          else if(search.value.trim())search.value=value.code;
          applyDetail(updated);
          report(status,color?'Изменения цвета сохранены.':'Цвет добавлен.');
        }finally{lock(false);}
      });
    }
    addColor.onclick=()=>void editColor();
    search.oninput=()=>renderGrid(true);more.onclick=()=>{shown+=60;renderGrid();};
    importForm.onsubmit=async e=>{
      e.preventDefault();if(busy)return;
      const file=importFile.files?.[0];
      if(!file||!fileValid(file)){report(status,'Выберите непустой файл '+IMPORT_LABEL+' размером до 3 МБ.',true);return;}
      const body=new FormData();body.append('file',file);lock(true);report(status,'Импортируем цвета…');
      const before=detail?.colorCount??0;
      try {
        const updated=await api<AdminDetail>(entryUrl(entry.id)+'/import',{admin:true,method:'POST',body});
        search.value='';applyDetail(updated);importForm.reset();report(status,'Импортировано '+(updated.colorCount-before)+' цветов.');
      }catch(e){report(status,errorMessage(e),true);}
      finally{lock(false);}
    };
    exportBtn.onclick=async()=>{
      if(busy)return;lock(true);report(status,'Подготавливаем файл…');
      try {await download(entryUrl(entry.id)+'/export?format='+encodeURIComponent(exportFormat.value),true);report(status,'Файл передан браузеру.');}
      catch(e){report(status,errorMessage(e),true);}
      finally{lock(false);}
    };
    async function load() {
      content.replaceChildren(h('div',{class:'muted',role:'status'},'Загружаем оттенки…'));
      try {
        detail=await api<AdminDetail>(entryUrl(entry.id),{admin:true,cache:'no-store'});
        if(!dialog.open)return;
        content.replaceChildren(controls,field('Поиск цвета',search),count,grid,more);renderGrid(true);
      }catch(e){if(dialog.open)content.replaceChildren(h('p',{class:'err',role:'alert'},errorMessage(e)),
        h('button',{type:'button',class:'small',onclick:()=>void load()},'Повторить'));}
    }
    await load();
  }
  function edit(entry:AdminSupplierPalette) {
    const name=h('input',{type:'text',required:true,value:entry.name,maxLength:100});
    const supplier=h('input',{type:'text',required:true,value:entry.supplier,maxLength:100});
    const active=h('input',{type:'checkbox',checked:entry.active});
    let scope=entry.scope.map(item=>({...item}));
    const scopeRows=h('div',{class:'supplier-scope-list'});
    const product=h('select',{'aria-label':'Изделие для палитры'},...products.map(p=>h('option',{value:p.id},p.name+(p.status==='draft'?' (черновик)':''))));
    const variant=h('select',{'aria-label':'Вариант изделия для палитры'});
    const add=h('button',{type:'button',class:'small'},'Добавить ограничение');
    const scopeStatus=h('div',{class:'small-t muted',role:'status'});
    function updateVariants() {
      const selected=products.find(p=>p.id===product.value);
      variant.replaceChildren(h('option',{value:''},'Все варианты изделия'),...(selected?.options??[]).map(o=>h('option',{value:o.id},o.name)));
      variant.disabled=!(selected?.options?.length);add.disabled=!selected;
    }
    function renderScope() {
      scopeRows.replaceChildren(...scope.map((item,index)=>h('div',{class:'supplier-scope-row row'},
        h('span',{class:'grow'},scopeLabel(item)),h('button',{type:'button',class:'small','aria-label':'Убрать ограничение '+scopeLabel(item),onclick:()=>{
          scope=scope.filter((_,i)=>i!==index);scopeStatus.textContent='';renderScope();
        }},'✕'))));
      if(!scope.length)scopeRows.append(h('p',{class:'muted small-t'},'Все изделия и варианты. Чтобы ограничить доступность, добавьте хотя бы одно ограничение.'));
    }
    product.onchange=updateVariants;updateVariants();renderScope();
    add.onclick=()=>{
      const productId=product.value,optionId=variant.value||undefined;
      if(!products.some(p=>p.id===productId))return;
      if(scope.some(item=>item.productId===productId&&(!item.optionId||item.optionId===optionId))) {
        scopeStatus.textContent='Такое ограничение уже добавлено.';return;
      }
      const nextScope=optionId?scope:scope.filter(item=>item.productId!==productId);
      if(nextScope.length>=200){scopeStatus.textContent='Допустимо не более 200 изделий или вариантов.';return;}
      scope=nextScope;
      scope.push({productId,...(optionId?{optionId}:{})});scopeStatus.textContent='';renderScope();
    };
    const save=h('button',{type:'submit',class:'primary'},'Сохранить');
    const status=h('div',{class:'small-t',role:'status'});
    const form=h('form',{class:'supplier-palette-edit'},field('Название палитры (видно клиенту)',name),field('Поставщик (видно клиенту)',supplier),
      h('p',{class:'muted small-t'},publicLabels),h('label',{class:'row'},active,'Показывать в конструкторе'),
      h('h3',{},'Для каких изделий доступна'),scopeRows,
      products.length?h('div',{class:'supplier-scope-controls'},field('Изделие',product),field('Вариант',variant),add):h('p',{class:'muted small-t'},'Пока нет изделий для ограничения.'),scopeStatus,
      h('p',{class:'muted small-t'},'Скрытие или изменение зоны доступности не удаляет оттенки из существующих макетов и заявок.'),
      h('div',{class:'row'},save,h('button',{type:'button',onclick:()=>dialog.close()},'Отмена')),status);
    const dialog=modal('Настройки палитры',form);
    form.onsubmit=async e=>{
      e.preventDefault();if(save.disabled)return;
      if(!name.value.trim()||!supplier.value.trim()){report(status,'Заполните название палитры и поставщика.',true);return;}
      save.disabled=true;
      try{await patch(entry,{name:name.value.trim(),supplier:supplier.value.trim(),active:active.checked,scope});
        dialog.close();report(listStatus,'Настройки палитры сохранены.');}
      catch(e){report(status,errorMessage(e),true);}
      finally{save.disabled=false;}
    };
  }
  function renderList(){
    list.replaceChildren(...catalog.map(entry=>{
      const toggle=h('button',{type:'button',class:'small','aria-label':(entry.active?'Скрыть ':'Показать ')+entry.name},entry.active?'Скрыть':'Показать');
      const colors=h('button',{type:'button',class:'small',onclick:()=>void manage(entry)},'Цвета · '+entry.colorCount);
      const settings=h('button',{type:'button',class:'small',onclick:()=>edit(entry)},'Настроить');
      const remove=h('button',{type:'button',class:'small supplier-palette-remove','aria-label':'Удалить палитру '+entry.name},'Удалить');
      const lock=(value:boolean)=>{colors.disabled=settings.disabled=toggle.disabled=remove.disabled=value;};
      toggle.onclick=async()=>{
        lock(true);
        try{await patch(entry,{active:!entry.active});report(listStatus,entry.active?'Палитра скрыта. Существующие макеты и заявки сохранены.':'Палитра доступна в конструкторе.');}
        catch(e){report(listStatus,errorMessage(e),true);}
        finally{lock(false);}
      };
      remove.onclick=async()=>{
        if(!confirm('Удалить палитру «'+entry.name+'» со всеми цветами? Это действие нельзя отменить. Сохранённые макеты и заявки сохранят прежние оттенки. При необходимости сначала скачайте экспорт.'))return;
        lock(true);
        try {
          await api(entryUrl(entry.id),{admin:true,method:'DELETE'});
          catalog=catalog.filter(item=>item.id!==entry.id);renderList();report(listStatus,'Палитра удалена. Существующие макеты и заявки сохранены.');
        }catch(e){report(listStatus,errorMessage(e),true);}
        finally{lock(false);}
      };
      return h('article',{class:'supplier-palette-card'},
        h('div',{class:'row'},h('b',{class:'grow'},entry.name),h('span',{class:'badge '+(entry.active?'good':'')},entry.active?'Активна':'Скрыта')),
        h('div',{class:'muted small-t'},entry.supplier+' · '+entry.colorCount.toLocaleString('ru-RU')+' цветов'),
        entry.scope.length ? h('div',{class:'small-t'},'Доступна: '+entry.scope.map(scopeLabel).join('; ')) : h('div',{class:'small-t'},'Все изделия и варианты'),
        h('div',{class:'row supplier-palette-card-actions'},colors,settings,toggle,remove));
    }));
    if(!catalog.length)list.append(h('p',{class:'muted'},'Палитр пока нет. Создайте свою палитру или импортируйте файл поставщика.'));
  }
  renderList();
  const supplier=h('input',{type:'text',required:true,maxLength:100,placeholder:'Название поставщика или нейтральный ярлык'});
  const name=h('input',{type:'text',required:true,maxLength:100,placeholder:'Например, Футер · коллекция 2026'});
  const file=h('input',{type:'file',accept:IMPORT_EXTENSIONS.join(',')});
  const fileField=field('Файл палитры *',file);
  const submit=h('button',{type:'submit',class:'primary'},'Импортировать палитру');
  const status=h('div',{role:'status',class:'small-t'});
  let mode:'import'|'manual'='import';
  const importMode=h('button',{type:'button','aria-pressed':'true'},'Импорт из файла');
  const manualMode=h('button',{type:'button','aria-pressed':'false'},'Создать вручную');
  const hint=h('p',{class:'muted small-t'});
  function setMode(next:typeof mode) {
    mode=next;const importing=mode==='import';
    fileField.hidden=!importing;file.disabled=!importing;file.required=importing;
    importMode.setAttribute('aria-pressed',String(importing));manualMode.setAttribute('aria-pressed',String(!importing));
    submit.textContent=importing?'Импортировать палитру':'Создать палитру';
    hint.textContent=importing?'Загрузите файл '+IMPORT_LABEL+' размером до 3 МБ, не более 1000 цветов.':'Создайте пустую палитру, затем добавляйте цвета по одному или импортируйте файл.';
    if(!importing){file.value='';if(!supplier.value.trim())supplier.value='Собственная';}
    status.textContent='';
  }
  importMode.onclick=()=>setMode('import');manualMode.onclick=()=>setMode('manual');setMode('import');
  const form=h('form',{class:'card supplier-palette-upload'},h('h2',{},'Новая палитра'),
    h('div',{class:'row supplier-palette-mode','aria-label':'Способ создания палитры'},importMode,manualMode),hint,
    field('Поставщик (видно клиенту) *',supplier),field('Название палитры (видно клиенту) *',name),fileField,
    h('p',{class:'muted small-t'},publicLabels+' После создания палитра доступна для всех изделий; затем можно ограничить область показа или скрыть палитру в её настройках.'),
    h('div',{class:'row'},submit,status));
  form.onsubmit=async e=>{
    e.preventDefault();if(submit.disabled)return;
    const source=file.files?.[0],importing=mode==='import';
    if(!supplier.value.trim()||!name.value.trim()){report(status,'Заполните поставщика и название.',true);return;}
    if(importing&&(!source||!fileValid(source))){report(status,'Выберите непустой файл '+IMPORT_LABEL+' размером до 3 МБ.',true);return;}
    const fields={supplier:supplier.value.trim(),name:name.value.trim()};
    submit.disabled=manualMode.disabled=importMode.disabled=true;report(status,importing?'Импортируем оттенки…':'Создаём палитру…');
    try{
      let created:AdminSupplierPalette;
      if(importing&&source){
        const body=new FormData();body.append('supplier',fields.supplier);body.append('name',fields.name);body.append('file',source);
        created=await api<AdminSupplierPalette>(URL,{admin:true,method:'POST',body});
      }else created=await api<AdminSupplierPalette>(URL,{admin:true,method:'POST',json:fields});
      catalog=[created,...catalog];renderList();form.reset();setMode(mode);
      report(status,importing?'Импортировано '+created.colorCount+' цветов.':'Палитра создана.');
      if(panel.isConnected)void manage(created);
    }catch(e){report(status,errorMessage(e),true);}
    finally{submit.disabled=manualMode.disabled=importMode.disabled=false;}
  };
  const jump=(next:typeof mode)=>{if(submit.disabled)return;setMode(next);form.scrollIntoView({block:'start'});supplier.focus({preventScroll:true});};
  panel.replaceChildren(h('section',{class:'card'},h('div',{class:'row supplier-palette-heading'},h('h2',{class:'grow'},'Палитры тканей'),
    h('button',{type:'button',class:'primary',onclick:()=>jump('manual')},'＋ Создать вручную'),h('button',{type:'button',onclick:()=>jump('import')},'＋ Импортировать')),
    h('p',{class:'muted small-t'},'Дополнительные оттенки для пошива под заказ. Складские цвета, расценки и условия минимального тиража настраиваются отдельно.'),list,listStatus),form);
}
