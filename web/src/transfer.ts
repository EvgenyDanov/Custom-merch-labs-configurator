import { api, ApiError, download, h } from './api';

const url = '/api/admin/transfer';
type Summary = {createdAt:string; products:number; patterns:number; models:number; published:number; title:string; notice:boolean};

export function transferView(panel: HTMLElement) {
  function message(e:unknown) {
    return h('div',{class:'err',role:'alert'},e instanceof ApiError ? [e.message,...e.details].join(' ') : 'Не удалось перенести данные.');
  }
  const save = h('button',{class:'primary'},'Скачать файл переноса');
  const progress = h('div',{role:'status'});
  save.onclick = async () => {
    save.disabled=true;
    progress.textContent='Собираем каталог…';
    try { await download(url,true); progress.textContent='Файл передан браузеру.'; }
    catch (e) { progress.replaceChildren(message(e)); }
    finally { save.disabled=false; }
  };
  const input = h('input',{type:'file',accept:'.cmlabs,.zip',hidden:true});
  const pick = h('button',{onclick:()=>input.click()},'Выбрать файл .cmlabs');
  const result = h('div',{role:'status',class:'transfer-result'});
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value='';
    if (!file) return;
    if (file.size>256*1024*1024) { result.textContent='Выберите файл до 256 МБ.'; return; }
    const body = new FormData();
    body.set('file',file);
    body.set('action','preview');
    const send = () => api<Summary>(url,{admin:true,method:'POST',body});
    pick.disabled=true;
    result.textContent='Проверяем файл…';
    try {
      const s = await send();
      const pricing = h('input',{type:'checkbox'});
      const settings = h('input',{type:'checkbox'});
      const publish = h('input',{type:'checkbox'});
      const apply = h('button',{class:'primary'},'Импортировать');
      const info = h('div',{role:'status'});
      result.replaceChildren(
        h('strong',{},file.name+' · '+new Date(s.createdAt).toLocaleString('ru-RU')),
        h('div',{},'Изделий — '+s.products+' · Лекал — '+s.patterns+' · 3D-моделей — '+s.models),
        h('div',{class:'muted'},'Изделия добавятся как новые черновики со своими ценами. Существующие карточки сохранятся. Повторный импорт создаст ещё одну копию.'),
        h('label',{},pricing,' Заменить общий прайс, включая ДТФ'),
        h('label',{},settings,' Заменить оформление, оба логотипа и '+(s.notice ? 'инфоокно':'очистить инфоокно')),
        ...(s.published ? [h('label',{},publish,' Сразу опубликовать ранее доступные изделия ('+s.published+')')] : []),
        h('div',{class:'row'},apply),info);
      apply.onclick=async()=>{
        if ((pricing.checked || settings.checked || publish.checked) &&
          !confirm('Применить выбранные изменения? Они будут видны клиентам.')) return;
        apply.disabled=pick.disabled=pricing.disabled=settings.disabled=publish.disabled=true;
        info.textContent='Импортируем данные…';
        body.set('action','import');
        body.set('pricing',String(pricing.checked));
        body.set('settings',String(settings.checked));
        body.set('publish',String(publish.checked));
        try {
          await send();
          result.replaceChildren(h('strong',{},'Импорт завершён. Добавлено изделий — '+s.products+', опубликовано — '+(publish.checked?s.published:0)+'.'),
            h('div',{class:'row'},h('button',{onclick:()=>location.reload()},'Обновить конструктор')));
        } catch(e) { info.replaceChildren(message(e)); }
        finally { apply.disabled=pick.disabled=pricing.disabled=settings.disabled=publish.disabled=false; }
      };
    } catch(e) { result.replaceChildren(message(e)); }
    finally { pick.disabled=false; }
  };
  panel.replaceChildren(h('div',{class:'transfer-panel'},
    h('section',{class:'card'},h('h2',{},'Экспорт данных'),
      h('div',{},'В одном файле сохранятся изделия и варианты, размеры, цены, лекала, 3D-модели с привязками, оформление, логотипы и инфоокно.'),
      h('div',{class:'muted small-t'},'Заявки, клиентские макеты, пароли и настройки Telegram останутся на этом сервере.'),
      h('div',{class:'row'},save),progress),
    h('section',{class:'card'},h('h2',{},'Импорт данных'),
      h('div',{class:'muted'},'Выберите файл из доверенной установки конструктора до 256 МБ. Перед импортом вы увидите состав файла и выберете настройки.'),
      h('div',{class:'row'},pick,input),result)));
}
