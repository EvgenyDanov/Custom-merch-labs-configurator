import { api, h } from './api';
import type { Product } from '../../shared/types';
import type { AdminSupplierPalette, SupplierPaletteDetail, SupplierPaletteScope } from '../../shared/supplierPalettes';
import { paletteColorGrid } from './supplierPalettePicker';

const URL='/api/admin/supplier-palettes';
type Patch={name?:string;supplier?:string;active?:boolean;scope?:SupplierPaletteScope[]};
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Не удалось сохранить палитру.';
const field=(name:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},name),input);
const publicLabels='Название палитры и поставщик будут видны клиенту. При необходимости укажите нейтральное название вместо названия компании.';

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
  const modal=(name:string,content:HTMLElement)=>{
    const dialog=h('dialog',{class:'supplier-palette-dialog','aria-label':name},
      h('div',{class:'row'},h('h2',{class:'grow'},name),h('button',{type:'button',class:'small','aria-label':'Закрыть',onclick:()=>dialog.close()},'✕')),content);
    dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();return dialog;
  };
  async function preview(entry:AdminSupplierPalette) {
    const content=h('div',{class:'supplier-picker-body'},h('div',{class:'muted',role:'status'},'Загружаем оттенки…'));
    const dialog=modal(entry.supplier+' · '+entry.name,content);
    try {
      const detail=await api<SupplierPaletteDetail>(URL+'/'+encodeURIComponent(entry.id),{admin:true,cache:'no-store'});
      if(!dialog.open)return;
      content.replaceChildren(h('p',{class:'muted small-t'},'Экранное приближение, не физический образец ткани.'),paletteColorGrid(detail));
    }catch(e){if(dialog.open)content.replaceChildren(h('p',{class:'err',role:'alert'},errorMessage(e)));}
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
      toggle.onclick=async()=>{
        toggle.disabled=true;
        try{await patch(entry,{active:!entry.active});report(listStatus,entry.active?'Палитра скрыта. Существующие макеты и заявки сохранены.':'Палитра доступна в конструкторе.');}
        catch(e){report(listStatus,errorMessage(e),true);}
        finally{toggle.disabled=false;}
      };
      return h('article',{class:'supplier-palette-card'},
        h('div',{class:'row'},h('b',{class:'grow'},entry.name),h('span',{class:'badge '+(entry.active?'good':'')},entry.active?'Активна':'Скрыта')),
        h('div',{class:'muted small-t'},entry.supplier+' · '+entry.colorCount.toLocaleString('ru-RU')+' оттенков'),
        entry.scope.length ? h('div',{class:'small-t'},'Доступна: '+entry.scope.map(scopeLabel).join('; ')) : h('div',{class:'small-t'},'Все изделия и варианты'),
        h('div',{class:'row'},h('button',{type:'button',class:'small',onclick:()=>void preview(entry)},'Оттенки'),
          h('button',{type:'button',class:'small',onclick:()=>edit(entry)},'Настроить'),toggle));
    }));
    if(!catalog.length)list.append(h('p',{class:'muted'},'Палитр пока нет. Импортируйте файл поставщика в формате .colors.'));
  }
  renderList();
  const supplier=h('input',{type:'text',required:true,maxLength:100,placeholder:'Название поставщика или нейтральный ярлык'});
  const name=h('input',{type:'text',required:true,maxLength:100,placeholder:'Например, Футер · коллекция 2026'});
  const file=h('input',{type:'file',required:true,accept:'.colors'});
  const submit=h('button',{type:'submit',class:'primary'},'Импортировать палитру');
  const status=h('div',{role:'status',class:'small-t'});
  const form=h('form',{class:'card supplier-palette-upload'},h('h2',{},'Импорт палитры ColorExpert'),
    h('p',{class:'muted small-t'},'Загрузите файл .colors размером до 3 МБ, не более 1000 оттенков. Для каждого оттенка сохраняются исходный код и вычисленный экранный HEX. Физический цвет ткани проверяется по образцу.'),
    field('Поставщик (видно клиенту) *',supplier),field('Название палитры (видно клиенту) *',name),field('Файл .colors *',file),
    h('p',{class:'muted small-t'},publicLabels+' После импорта палитра доступна для всех изделий; затем можно ограничить область показа или скрыть палитру в её настройках.'),
    h('div',{class:'row'},submit,status));
  form.onsubmit=async e=>{
    e.preventDefault();if(submit.disabled)return;
    const source=file.files?.[0];
    if(!supplier.value.trim()||!name.value.trim()||!source){report(status,'Заполните поставщика, название и выберите файл.',true);return;}
    if(!/\.colors$/i.test(source.name)||!source.size||source.size>3*1024*1024){report(status,'Выберите непустой файл .colors размером до 3 МБ.',true);return;}
    const body=new FormData();body.append('supplier',supplier.value.trim());body.append('name',name.value.trim());body.append('file',source);
    submit.disabled=true;report(status,'Импортируем оттенки…');
    try{
      const created=await api<AdminSupplierPalette>(URL,{admin:true,method:'POST',body});
      catalog=[created,...catalog];renderList();form.reset();report(status,'Импортировано '+created.colorCount+' оттенков.');
      if(panel.isConnected)void preview(created);
    }catch(e){report(status,errorMessage(e),true);}
    finally{submit.disabled=false;}
  };
  const jump=h('button',{type:'button',class:'primary',onclick:()=>{form.scrollIntoView({block:'start'});supplier.focus({preventScroll:true});}},'＋ Импортировать');
  panel.replaceChildren(h('section',{class:'card'},h('div',{class:'row'},h('h2',{class:'grow'},'Палитры тканей'),jump),
    h('p',{class:'muted small-t'},'Дополнительные оттенки поставщиков для пошива под заказ. Складские цвета, расценки и условия минимального тиража настраиваются отдельно.'),list,listStatus),form);
}
