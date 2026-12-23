import {api,h} from './api';
import {waitTimes,type ProxySettings,type ProxyItem} from '../../shared/telegramProxy';

export async function proxyView(panel:HTMLElement) {
  const url='/api/admin/telegram/proxy';
  let cfg=await api<ProxySettings>(url,{admin:true});
  const status=h('div',{role:'status'});
  let busy=false;
  const report=(message:string,style='muted')=>{
    status.className=style;
    status.textContent=message;
  };
  async function run(action:()=>Promise<void>,target:HTMLElement=status) {
    if (busy) return;
    busy=true;
    const controls=panel.querySelectorAll<HTMLInputElement>('input,button,select');
    controls.forEach(c=>c.disabled=true);
    target.className='muted';
    target.textContent='Подождите…';
    try { await action(); }
    catch(e) { target.className='err';target.textContent=(e as Error).message; }
    finally { busy=false;controls.forEach(c=>c.disabled=false); }
  }
  const check=(target:HTMLElement,item?:ProxyItem)=>run(async()=>{
    const {ms}=await api<{ms:number}>(url+'/test',{admin:true,method:'POST',json:{...cfg,items:item?[item]:[]}});
    target.className='ok';
    target.textContent='Доступен · '+ms+' мс';
  },target);
  function draw() {
    const button=(text:string,onclick:()=>void)=>h('button',{type:'button',class:'small',onclick},text);
    const add=()=>{
      cfg.items.push({type:'socks5',host:'',port:1080,login:'',password:''});
      draw();report('Есть несохранённые изменения.');
    };
    const modes=([['off','Без прокси'],['system','Системный прокси'],['custom','Свой прокси']] as const)
      .map(([mode,title])=>h('label',{class:'row'},h('input',{type:'radio',name:'proxy-mode',checked:cfg.mode===mode,
        onchange:()=>{cfg.mode=mode;if(mode==='custom'&&!cfg.items.length)add();else draw();}}),title));
    const list=cfg.items.map((item,i)=>{
      const result=h('div',{role:'status',class:'muted'});
      const field=(title:string,control:HTMLElement)=>h('label',{class:'f'},h('span',{},title),control);
      const type=h('select',{},...['socks5','https','http'].map(t=>h('option',{value:t,selected:item.type===t},t.toUpperCase())));
      type.onchange=()=>{item.type=type.value as ProxyItem['type'];};
      const input=(key:'host'|'login'|'password'|'port',placeholder='')=>{
        const el=h('input',{type:key==='port'?'number':key==='password'?'password':'text',value:item[key]??'',placeholder,
          autocomplete:key==='password'?'new-password':'off',min:1,max:65535});
        el.oninput=()=>{if(key==='port')item.port=el.valueAsNumber;else item[key]=el.value;};
        return el;
      };
      const row=h('div',{class:'proxy-item'},
        h('div',{class:'row'},h('strong',{},i?'Резервный '+i:'Основной'),i?button('Сделать основным',()=>{
          cfg.items.unshift(...cfg.items.splice(i,1));draw();report('Есть несохранённые изменения.');
        }):null,button('Удалить',()=>{cfg.items.splice(i,1);if(!cfg.items.length)cfg.mode='off';draw();report('Есть несохранённые изменения.');})),
        h('div',{class:'proxy-address'},field('Протокол',type),field('Сервер',input('host','IP или домен')),field('Порт',input('port'))),
        h('div',{class:'grid2'},field('Логин',input('login','Необязательно')),field('Пароль',input('password',item.hasPassword?'••••••  Сохранён':'Необязательно'))),
        h('div',{class:'row'},button('Проверить',()=>void check(result,item)),item.hasPassword?button('Очистить пароль',()=>{
          item.password='';item.hasPassword=false;draw();report('Есть несохранённые изменения.');
        }):null,result));
      row.oninput=()=>{result.textContent='';};
      return row;
    });
    const toggle=(key:'auto'|'ipv6',label:string)=>h('label',{class:'row'},h('input',{type:'checkbox',checked:cfg[key],
      onchange:(e:Event)=>{cfg[key]=(e.target as HTMLInputElement).checked;}}),label);
    const custom=cfg.mode==='custom';
    const timeout=h('select',{},...waitTimes.map(s=>h('option',{value:s,selected:cfg.timeout===s},s+' с')));
    timeout.onchange=()=>{cfg.timeout=Number(timeout.value);};
    const save=h('button',{type:'button',class:'primary',onclick:()=>void run(async()=>{
      cfg=await api<ProxySettings>(url,{method:'PUT',json:cfg,admin:true});
      draw();report('Настройки соединения сохранены.','ok');
    })},'Сохранить соединение');
    const card=h('div',{class:'card telegram-settings'},
      h('h2',{},'Прокси Telegram'),h('div',{class:'row'},...modes),
      cfg.mode==='system'?h('div',{class:'muted'},'Используются переменные службы HTTPS_PROXY, ALL_PROXY и NO_PROXY.'):null,
      custom?h('div',{class:'muted small-t'},'Для Bot API подходят SOCKS5 и HTTP(S) с CONNECT. MTProto не поддерживается. При смене адреса или логина введите пароль заново.'):null,
      toggle('ipv6','Предпочитать IPv6 при наличии'),custom?toggle('auto','Переходить к резервному прокси при сбое подключения'):null,
      h('label',{class:'row'},'Ожидание соединения',timeout),
      ...(custom?list:[]),custom&&list.length<5?h('div',{class:'row'},button('+ Добавить прокси',add)):null,
      h('div',{class:'muted small-t'},'Проверка обращается к Telegram без токена и сообщений. Изменения применятся после сохранения.'),
      h('div',{class:'row'},save,custom?null:button('Проверить соединение',()=>void check(status))),status);
    card.oninput=()=>report('Есть несохранённые изменения.');
    panel.replaceChildren(card);
  }
  draw();
}
