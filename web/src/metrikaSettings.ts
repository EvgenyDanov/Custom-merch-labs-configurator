import { api, h, ApiError } from './api';
import { parseMetrikaCounterId, type MetrikaSettings } from '../../shared/counterSettings';

export async function renderMetrikaSettings(panel:HTMLElement) {
  const endpoint='/api/admin/metrika';
  let saved=await api<MetrikaSettings>(endpoint,{admin:true,cache:'no-store'});
  const input=h('input',{type:'text',inputMode:'numeric',maxLength:16,autocomplete:'off',spellcheck:false,
    placeholder:'Например, 12345678',value:saved.counterId});
  const replay=h('input',{type:'checkbox',checked:saved.webvisor===true});
  const save=h('button',{type:'submit',class:'primary'},'Сохранить');
  const clear=h('button',{type:'button',class:'ghost'},'Отключить счётчик');
  const status=h('div',{role:'status',class:'small-t'});
  const state=h('div',{class:'muted small-t'});
  function draw() {
    input.value=saved.counterId;
    replay.checked=!!saved.counterId && saved.webvisor;
    state.textContent=saved.counterId ? 'Настроен счётчик № '+saved.counterId+(saved.webvisor?' · Вебвизор включён':' · Вебвизор выключен') : 'Счётчик отключён.';
    clear.disabled=!saved.counterId;
    replay.disabled=!saved.counterId;
  }
  async function persist(value:string) {
    if(save.disabled) return;
    const id=parseMetrikaCounterId(value);
    if(id===null) {
      status.className='err small-t';
      status.textContent='Укажите номер счётчика (только цифры).';
      return;
    }
    const webvisor=!!id&&replay.checked;
    input.disabled=save.disabled=clear.disabled=replay.disabled=true;
    status.className='muted small-t';
    status.textContent='Сохраняем…';
    try {
      saved=await api<MetrikaSettings>(endpoint,{method:'PUT',admin:true,json:{counterId:id,webvisor}});
      draw();
      status.className='ok small-t';
      status.textContent=id ? 'Сохранено. Настройки применятся при следующем открытии конструктора.' : 'Счётчик отключён для новых загрузок конструктора.';
    } catch (error) {
      status.className='err small-t';
      status.textContent=error instanceof ApiError || error instanceof Error ? error.message : 'Не удалось сохранить настройки.';
    } finally {input.disabled=save.disabled=false;clear.disabled=!saved.counterId;replay.disabled=!parseMetrikaCounterId(input.value);}
  }
  const form=h('form',{class:'card safe-zone-settings'},
    h('h2',{},'Яндекс Метрика'),
    h('div',{class:'muted small-t'},'Статистика посещений конструктора. Административная панель не учитывается.'),
    state,
    h('label',{class:'f'},h('span',{},'Номер счётчика'),input,
      h('span',{class:'muted small-t'},'Достаточно номера счётчика из Яндекс Метрики. Код вставлять не нужно. Пустое поле отключает аналитику.')),
    h('label',{class:'row'},replay,h('strong',{},'Включить Вебвизор')),
    h('div',{class:'muted small-t'},'Запись действий в публичном конструкторе. Контактные поля, пользовательские надписи и имена файлов отмечены как скрытые. Запись не запускается на сохранённых макетах и завершается при появлении ссылки на макет. Содержимое окон 2D и 3D (canvas) Вебвизор не воспроизводит.'),
    h('div',{class:'row'},save,clear),
    status,
    h('div',{class:'muted small-t'},'Для записи включите Вебвизор также в кабинете Яндекс Метрики и отключите «Записывать все поля». Автоматические цели, сбор контактных данных и Advanced Matching рекомендуем отключить. Проверьте политику конфиденциальности и необходимость согласия на аналитику. Карта кликов и внешние ссылки кодом не включаются.'),
    h('a',{href:'https://metrika.yandex.ru/',target:'_blank',rel:'noopener noreferrer'},'Открыть Яндекс Метрику ↗'),
    h('a',{href:'https://yandex.ru/support/metrica/ru/webvisor/settings',target:'_blank',rel:'noopener noreferrer'},'Как настроить Вебвизор ↗'));
  form.onsubmit=e=>{e.preventDefault();void persist(input.value);};
  clear.onclick=()=>void persist('');
  input.oninput=()=>{status.textContent='';replay.disabled=!parseMetrikaCounterId(input.value);};
  replay.onchange=()=>{status.textContent='';};
  draw();
  panel.replaceChildren(form);
}
