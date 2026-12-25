import { api, h, ApiError } from './api';
import { parseMetrikaCounterId, type MetrikaSettings } from '../../shared/counterSettings';

export async function renderMetrikaSettings(panel:HTMLElement) {
  const endpoint='/api/admin/metrika';
  const saved=await api<MetrikaSettings>(endpoint,{admin:true,cache:'no-store'});
  const input=h('input',{type:'text',inputMode:'numeric',maxLength:16,autocomplete:'off',spellcheck:false,
    placeholder:'Например, 12345678',value:saved.counterId});
  const save=h('button',{type:'submit',class:'primary'},'Сохранить');
  const clear=h('button',{type:'button',class:'ghost'},'Отключить счётчик');
  const status=h('div',{role:'status',class:'small-t'});
  const state=h('div',{class:'muted small-t'});
  function draw(id:string) {
    input.value=id;
    state.textContent=id ? 'Настроен счётчик № '+id : 'Счётчик отключён.';
    clear.disabled=!id;
  }
  async function persist(value:string) {
    if(save.disabled) return;
    const id=parseMetrikaCounterId(value);
    if(id===null) {
      status.className='err small-t';
      status.textContent='Укажите номер счётчика (только цифры).';
      return;
    }
    input.disabled=save.disabled=clear.disabled=true;
    status.className='muted small-t';
    status.textContent='Сохраняем…';
    try {
      const current=await api<MetrikaSettings>(endpoint,{method:'PUT',admin:true,json:{counterId:id}});
      saved.counterId=current.counterId;
      draw(current.counterId);
      status.className='ok small-t';
      status.textContent=id ? 'Сохранено. Счётчик подключится при следующем открытии конструктора.' : 'Счётчик отключён для новых загрузок конструктора.';
    } catch (error) {
      status.className='err small-t';
      status.textContent=error instanceof ApiError || error instanceof Error ? error.message : 'Не удалось сохранить настройки.';
    } finally {input.disabled=save.disabled=false;clear.disabled=!saved.counterId;}
  }
  const form=h('form',{class:'card safe-zone-settings'},
    h('h2',{},'Яндекс Метрика'),
    h('div',{class:'muted small-t'},'Статистика посещений конструктора. Административная панель не учитывается.'),
    state,
    h('label',{class:'f'},h('span',{},'Номер счётчика'),input,
      h('span',{class:'muted small-t'},'Достаточно номера счётчика из Яндекс Метрики. Код вставлять не нужно. Пустое поле отключает аналитику.')),
    h('div',{class:'row'},save,clear),
    status,
    h('div',{class:'muted small-t'},'Вебвизор, карта кликов и отслеживание внешних ссылок не включаются. Перед подключением отключите автоматические цели, сбор контактных данных и Advanced Matching в кабинете Метрики. Проверьте политику конфиденциальности и необходимость согласия на аналитику.'),
    h('a',{href:'https://metrika.yandex.ru/',target:'_blank',rel:'noopener noreferrer'},'Открыть Яндекс Метрику ↗'),
    h('a',{href:'https://yandex.ru/support/metrica/ru/general/creating-counter',target:'_blank',rel:'noopener noreferrer'},'Как создать счётчик ↗'));
  form.onsubmit=e=>{e.preventDefault();void persist(input.value);};
  clear.onclick=()=>void persist('');
  input.oninput=()=>{status.textContent='';};
  draw(saved.counterId);
  panel.replaceChildren(form);
}
