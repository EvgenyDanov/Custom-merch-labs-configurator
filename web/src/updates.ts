import {api,h} from './api';

interface Version {
  enabled:boolean;
  current:string;
  latest?:string;
  pending:boolean;
  stage:string;
}
const progress:Record<string,string>={
  checking:'Проверяем версию…', building:'Собираем и проверяем приложение. Сайт продолжает работать.',
  backup:'Создаём резервную копию…', restarting:'Запускаем новую версию…',
};
export async function updatesView(panel:HTMLElement) {
  const url='/api/admin/updates';
  const initial=await api<Version>(url,{admin:true});
  const card=h('section',{class:'card'},h('h2',{},'Обновления конструктора'));
  panel.replaceChildren(card);
  if (!initial.enabled) {
    card.append('Управление обновлениями доступно на сервере после установки через deploy/install.sh с systemd.');
    return;
  }
  const current=h('strong',{}),latest=h('strong',{},'Не проверено');
  const message=h('div',{role:'status'});
  const check=h('button',{type:'button'},'Проверить обновления');
  const install=h('button',{type:'button',class:'primary',hidden:true},'Установить обновление');
  const reload=h('button',{type:'button',hidden:true,onclick:()=>location.reload()},'Перезагрузить страницу');
  card.append(h('div',{class:'row'},'Установлено',current),h('div',{class:'row'},'GitHub · main',latest),
    h('div',{class:'muted'},'Перед переключением сохраняем копию данных. Во время перезапуска сайт ненадолго станет недоступен. Сохраните открытые макеты и правки.'),
    h('div',{class:'row'},check,install,reload),message);
  let target='';
  const started=Date.now();
  function show(v:Version) {
    current.textContent=v.current.slice(0,8)||'Ручная установка';
    check.disabled=v.pending;
    install.hidden=true;
    message.className='muted';
    if (v.pending) {
      message.textContent=progress[v.stage]||'Ожидаем запуска службы…';
      setTimeout(poll,2500);
    } else if (v.latest) {
      target=v.latest;
      latest.textContent=target.slice(0,8);
      install.hidden=target===v.current;
      message.textContent=install.hidden?'Установлена актуальная версия.':'Доступно обновление.';
    } else if (v.stage==='failed'||v.stage==='reverted') {
      message.className='err';
      message.textContent=v.stage==='reverted'?'Новая версия не запустилась. Возвращена предыдущая сборка.':'Обновление не завершено. Проверьте журнал службы custom-merch-update.';
    } else if(v.stage==='done') {
      message.className='ok';
      message.textContent='Обновление установлено.';
      reload.hidden=v.current===initial.current&&!target;
    }
  }
  async function poll() {
    if(!card.isConnected) return;
    if(Date.now()-started>25*60_000) { message.textContent='Обновите страницу для проверки состояния службы.';reload.hidden=false;return; }
    try { show(await api<Version>(url,{admin:true})); }
    catch { message.textContent='Ожидаем восстановления соединения…';setTimeout(poll,3000); }
  }
  async function run(apply:boolean) {
    if (apply&&!confirm('Обновить конструктор до '+target.slice(0,8)+'? Служба будет перезапущена.')) return;
    check.disabled=true; install.hidden=true;
    message.textContent='Проверяем GitHub…';
    try { show(await api<Version>(url+(apply?'':'/check'),{admin:true,method:'POST',json:apply?{target}:{}})); }
    catch(e) { message.className='err';message.textContent=(e as Error).message;check.disabled=false; }
  }
  check.onclick=()=>void run(false);
  install.onclick=()=>void run(true);
  show(initial);
}
