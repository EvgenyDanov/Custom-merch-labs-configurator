import {api,h} from './api';

export function enableProductOrder(main:HTMLElement,initial:HTMLSelectElement,toast:(msg:string,bad?:boolean)=>void) {
  const rows=()=>Array.from(main.querySelectorAll<HTMLElement>('.catalog-item'));
  const ids=(items:HTMLElement[])=>items.map(row=>row.dataset.id!);
  let busy=false;
  async function save(before:HTMLElement[]) {
    const after=rows();
    if (before.every((r,i)=>after[i]===r)) return;
    busy=true;
    try {
      await api('/api/admin/product-order',{admin:true,method:'PUT',json:{previous:ids(before),ids:ids(after)}});
      const selected=initial.value;
      const options=Array.from(initial.options);
      for (const id of ids(after)) {
        const option=options.find(o=>o.value===id);
        if (option) initial.append(option);
      }
      initial.value=selected;
      toast('Порядок изделий сохранён');
    } catch (e) {
      before[0].parentElement?.append(...before);
      toast((e as Error).message,true);
    } finally {busy=false;}
  }
  for(const row of rows()) {
    const label='Переместить '+row.querySelector('h3')?.textContent+' · потяните или нажмите ↑ ↓';
    const handle=h('button',{class:'order-grip',type:'button',title:label,'aria-label':label},h('span',{'aria-hidden':'true'}));
    row.prepend(handle);
    handle.onkeydown=e=>{
      if(busy||!['ArrowDown','ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const before=rows(), dir=e.key==='ArrowDown'?1:-1;
      const other=before[before.indexOf(row)+dir];
      if(!other)return;
      if(dir===1)other.after(row);else other.before(row);
      handle.focus();
      void save(before);
    };
    handle.onpointerdown=e=>{
      if(busy||!e.isPrimary||e.button!==0) return;
      e.preventDefault();
      const before=rows();
      const parent=row.parentElement!;
      parent.setPointerCapture(e.pointerId);
      row.classList.add('moving');
      let y=e.clientY;
      const move=()=>{
        for(const other of rows()){
          if(other===row) continue;
          const rect=other.getBoundingClientRect();
          if(y<rect.top+rect.height/2){
            if(row.nextElementSibling!==other)other.before(row);
            return;
          }
        }
        if(row.nextElementSibling)parent.append(row);
      };
      const scroll=setInterval(()=>{
        const step=y<50?-14:y>innerHeight-50?14:0;
        if(step){window.scrollBy(0,step);move();}
      },25);
      parent.onpointermove=event=>{if(event.pointerId===e.pointerId){y=event.clientY;move();}};
      const end=(event:PointerEvent)=>{
        if(event.pointerId!==e.pointerId)return;
        clearInterval(scroll);
        parent.onpointermove=parent.onpointerup=parent.onpointercancel=parent.onlostpointercapture=null;
        row.classList.remove('moving');
        if(event.type==='pointerup')void save(before);
        else parent.append(...before);
      };
      parent.onpointerup=parent.onpointercancel=parent.onlostpointercapture=end;
    };
  }
}
