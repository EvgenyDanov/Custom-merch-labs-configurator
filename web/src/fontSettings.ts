import { api, h, ensureTextFont, setTextFontCatalog } from './api';
import { DEFAULT_TYPOGRAPHY, typographyFontFamily, type TypographyCatalogEntry } from '../../shared/textTypography';

const URL='/api/admin/fonts';
const faceTitle = (face:{weight:'normal'|'bold';italic:boolean}) =>
  face.weight==='bold' ? (face.italic?'Полужирный курсив':'Полужирный') : (face.italic?'Курсив':'Обычный');
const errorMessage = (e:unknown) => e instanceof Error ? e.message : 'Не удалось сохранить изменения.';

export async function fontSettingsView(panel:HTMLElement) {
  let catalog=await api<TypographyCatalogEntry[]>(URL,{admin:true,cache:'no-store'});
  setTextFontCatalog(catalog);
  const list=h('div',{class:'font-list'});
  const listStatus=h('div',{role:'status',class:'small-t'});
  let changing=false;
  const report=(status:HTMLElement,message:string,error=false)=>{
    status.className=(error?'err':'ok')+' small-t';
    status.textContent=message;
  };
  function renderList() {
    list.replaceChildren(...catalog.map(entry=>{
      const sample=h('div',{class:'font-preview',hidden:true,role:'status'});
      const preview=h('button',{type:'button',class:'small'},'Пример');
      preview.onclick=async()=>{
        if (!sample.hidden) { sample.hidden=true; preview.textContent='Пример'; return; }
        preview.disabled=true;
        sample.hidden=false;
        sample.textContent='Загрузка шрифта…';
        const typography={...DEFAULT_TYPOGRAPHY,font:entry.id};
        const ok=await ensureTextFont(typography,true);
        if (!sample.isConnected) return;
        preview.disabled=false;
        preview.textContent='Скрыть пример';
        if (!ok) { sample.textContent='Не удалось загрузить шрифт'; return; }
        sample.style.fontFamily=JSON.stringify(typographyFontFamily(typography));
        sample.textContent=entry.faces.find(f=>f.weight==='normal'&&!f.italic)?.cyrillic===false?'Aa Bb 0123':'Аа Бб Вв · Aa Bb 0123';
      };
      async function change(patch:{active?:boolean;name?:string},button:HTMLButtonElement,message:(item:TypographyCatalogEntry)=>string) {
        if (changing) return;
        changing=true;
        button.disabled=true;
        listStatus.textContent='';
        try {
          const updated=await api<TypographyCatalogEntry>(URL+'/'+encodeURIComponent(entry.id),
            {method:'PATCH',admin:true,json:patch});
          catalog=catalog.map(item=>item.id===updated.id?updated:item);
          setTextFontCatalog(catalog);
          renderList();
          report(listStatus,message(updated));
        } catch(e) { report(listStatus,errorMessage(e),true); }
        finally { changing=false; button.disabled=false; }
      }
      const toggle=h('button',{type:'button',class:'small','aria-pressed':String(entry.active),
        'aria-label':(entry.active?'Скрыть шрифт ':'Показать шрифт ')+entry.name},entry.active?'Скрыть':'Показывать');
      toggle.onclick=()=>void change({active:!entry.active},toggle,
        updated=>updated.active?'Шрифт снова доступен в конструкторе.':'Шрифт скрыт. Старые макеты с этим шрифтом сохранены.');
      const rename=h('button',{type:'button',class:'small'},'Переименовать');
      const newName=h('input',{type:'text',required:true,maxLength:80,value:entry.name,'aria-label':'Новое название шрифта'});
      const saveName=h('button',{type:'submit',class:'small primary'},'Сохранить');
      const cancelName=h('button',{type:'button',class:'small'},'Отмена');
      const nameForm=h('form',{class:'font-rename-form',hidden:true},newName,h('div',{class:'row'},saveName,cancelName));
      rename.onclick=()=>{ nameForm.hidden=false; rename.disabled=true; newName.focus(); newName.select(); };
      cancelName.onclick=()=>{ nameForm.hidden=true; rename.disabled=false; newName.value=entry.name; };
      nameForm.onsubmit=e=>{
        e.preventDefault();
        if (!newName.value.trim()) { report(listStatus,'Укажите название семейства.',true); return; }
        void change({name:newName.value.trim()},saveName,updated=>'Название изменено: '+updated.name+'. Макеты сохранены.');
      };
      return h('article',{class:'font-list-item'},
        h('div',{class:'row'},h('b',{class:'grow'},entry.name),
          h('span',{class:'badge '+(entry.active?'good':'')},entry.active?'В каталоге':'Скрыт')),
        h('div',{class:'muted small-t'},entry.builtin?'Встроенный · '+entry.faces.map(faceTitle).join(', '):entry.faces.map(faceTitle).join(', ')),
        entry.faces.some(face=>face.cyrillic===false)?h('div',{class:'warn small-t'},'Неполная кириллица: '+entry.faces.filter(face=>face.cyrillic===false).map(faceTitle).join(', ')+'. Проверьте текст в конструкторе.'):null,
        h('div',{class:'row'},preview,entry.builtin?null:toggle,entry.builtin?null:rename),
        entry.builtin?null:nameForm,sample);
    }));
  }
  renderList();

  const name=h('input',{type:'text',required:true,maxLength:80,placeholder:'Название семейства',autocomplete:'off'});
  const file=(required=false)=>h('input',{type:'file',required,accept:'.ttf,.otf,font/ttf,font/otf'});
  const regular=file(true),bold=file(),italic=file(),boldItalic=file();
  const inputs=[['regular',regular],['bold',bold],['italic',italic],['boldItalic',boldItalic]] as const;
  const licensed=h('input',{type:'checkbox',required:true});
  const submit=h('button',{type:'submit',class:'primary'},'Добавить шрифт');
  const status=h('div',{role:'status',class:'small-t'});
  const field=(title:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},title),input);
  const form=h('form',{class:'card font-upload-form'},
    h('h2',{},'Добавить семейство'),
    h('p',{class:'muted small-t'},'Загрузите обычное начертание статического шрифта в TTF или OTF (до 5 МБ на файл). Вариативные (variable) шрифты не поддерживаются. Дополнительно можно указать полужирный, курсив и полужирный курсив. Не подменяйте начертания одним и тем же файлом.'),
    field('Название семейства *',name),
    field('Обычный (Regular) *',regular),
    h('div',{class:'grid2'},field('Полужирный (Bold)',bold),field('Курсив (Italic)',italic)),
    field('Полужирный курсив (Bold Italic)',boldItalic),
    h('label',{class:'font-upload-license'},licensed,h('span',{},'У меня есть право размещать эти шрифты на сайте и использовать их в коммерческом производстве.')),
    h('div',{class:'muted small-t'},'Проверьте лицензию и наличие кириллицы. Загружать можно только файлы, на использование которых у вас есть разрешение.'),
    h('div',{class:'row'},submit,status));
  form.onsubmit=async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    if (!name.value.trim()) { report(status,'Укажите название семейства.',true); return; }
    if (!regular.files?.[0] || !licensed.checked) { report(status,'Выберите обязательный файл и подтвердите права.',true); return; }
    const body=new FormData();
    body.append('name',name.value.trim());
    for (const [key,input] of inputs) {
      const f=input.files?.[0];
      if (!f) continue;
      if (!/\.(ttf|otf)$/i.test(f.name) || f.size===0 || f.size>5*1024*1024) {
        report(status,'Допустимы только TTF или OTF до 5 МБ: '+f.name,true);
        return;
      }
      body.append(key,f);
    }
    submit.disabled=true;
    report(status,'Загружаем файлы и проверяем начертания…');
    try {
      const created=await api<TypographyCatalogEntry>(URL,{method:'POST',admin:true,body});
      catalog=[...catalog,created];
      setTextFontCatalog(catalog);
      renderList();
      form.reset();
      report(status,'Шрифт «'+created.name+'» добавлен и доступен в конструкторе.');
    } catch(e) { report(status,errorMessage(e),true); }
    finally { submit.disabled=false; }
  };
  const addFont=h('button',{type:'button',class:'primary',onclick:()=>{
    form.scrollIntoView({block:'start'});
    name.focus({preventScroll:true});
  }},'＋ Добавить шрифт');
  panel.replaceChildren(h('section',{class:'card'},
    h('div',{class:'row'},h('h2',{class:'grow'},'Каталог шрифтов'),addFont),
    h('p',{class:'muted small-t'},'Шрифты доступны клиентам в редакторе надписей. Скрытые семейства не показываются для новых надписей, но продолжают работать в существующих макетах и при экспорте.'),
    list,listStatus),form);
}
