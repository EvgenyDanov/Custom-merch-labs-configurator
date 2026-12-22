import { api, h } from './api';

export async function portView(panel:HTMLElement) {
  const url='/api/admin/port';
  const {port}=await api<{port:number}>(url,{admin:true});
  const input=h('input',{type:'number',min:1024,max:65535,step:1,required:true,value:String(port)});
  const submit=h('button',{class:'primary',type:'submit'},'Изменить порт');
  const status=h('div',{role:'status'});
  const form=h('form',{class:'card'},h('h2',{},'Сервер и порт'),
    h('div',{class:'muted'},'У каждого экземпляра свой порт и папка данных. После сохранения сервер сразу перейдёт на новый порт.'),
    h('label',{class:'f'},h('span',{},'Порт этого экземпляра'),input),
    h('div',{class:'warn'},'Заранее разрешите новый порт в локальной сети. Если используете Nginx, обновите proxy_pass и перезагрузите его конфигурацию.'),
    submit,status);
  form.onsubmit=async e=>{
    e.preventDefault();
    const next=input.valueAsNumber;
    if (submit.disabled || next===port || !confirm('Сменить порт '+port+' на '+next+'? Старый адрес перестанет принимать подключения.')) return;
    submit.disabled=input.disabled=true;
    try {
      await api(url,{method:'PUT',admin:true,json:{port:next}});
      status.className='ok';
      status.textContent='Установлен порт '+next+'. В Nginx укажите этот порт после локального IP конструктора. ';
      if (location.protocol==='http:' && Number(location.port)===port) {
        const link=new URL('/admin.html',location.href);
        link.port=String(next);
        status.append(h('a',{href:link.href},'Открыть админку на новом порту'));
      }
    } catch (e) {
      submit.disabled=input.disabled=false;
      status.className='err';
      status.textContent=(e as Error).message;
    }
  };
  panel.replaceChildren(form);
}
