// A standalone, strictly same-origin delivery page. Do not load analytics,
// remote fonts, images, or the ordinary constructor app on capability pages.
// A normal form submission streams the attachment without a large JS Blob.
import {defaultBranding,brandLimits} from '../../shared/branding';
export const downloadPageCsp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
const svg=(body:string,size=24)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const logo=svg('<path d="M7.5 4.5 3 7l2.5 4 2-1.1V20h9V9.9l2 1.1L21 7l-4.5-2.5M7.5 4.5c1.9 2 7.1 2 9 0"/>',26);
const lock=svg('<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2"/>',18);
const downloadIcon=svg('<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',22);
const paper=svg('<path d="M6 3.5h8l5 5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5V9h5M8.5 12h7m-7 3.5h7"/>',42);
const alert=svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.2v5.5m0 4h.01"/>',42);
const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const brandName=(title:unknown)=>{
  const raw=typeof title==='string'?title.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,brandLimits.title):'';
  return escape(raw||defaultBranding.title);
};
const shell=(body:string,title:unknown,script=false)=>{
  const brand=brandName(title);
  return `<!doctype html>
<html lang="ru"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><title>${brand} · Файлы заявки</title>
<link rel="stylesheet" href="/download-order.css"></head>
<body><main class="delivery">
<header class="brand"><div class="brand-mark">${logo}</div><div><div class="brand-name">${brand==='Custom Merch Labs'?'Custom Merch <span>Labs</span>':brand}</div><div class="brand-caption">Передача файлов</div></div></header>
${body}
<footer class="footer">${brand} <span aria-hidden="true">·</span> Файлы для производства</footer>
</main>${script?'<script src="/download-order.js" defer></script>':''}</body></html>`;
};
export const downloadPage=(title:unknown)=>shell(`<section class="card" id="card" aria-labelledby="heading">
  <div class="badge" id="badge">${lock}<span>Защищённая ссылка</span></div>
  <div id="error-icon" class="error-icon" hidden>${alert}</div>
  <h1 id="heading">Скачать файл заявки</h1>
  <p class="lead" id="lead">Документы для производства, без входа в аккаунт.</p>
  <div class="file-row" id="file-row">
    <div class="file-icon" id="file-icon">${paper}<span id="file-extension">ФАЙЛ</span></div>
    <div class="file-info"><div class="filename" id="filename">Файл заявки</div><div class="file-type" id="file-type">Проверяем ссылку…</div></div>
  </div>
  <form id="download" action="/api/order-download" method="post">
    <input id="token" name="token" type="hidden"><input id="archive-revision" name="revision" type="hidden" disabled>
    <button id="submit" class="primary" disabled type="submit">${downloadIcon}<span id="submit-label">Скачать файл</span></button>
  </form>
  <section class="browser" id="archive-browser" aria-labelledby="archive-title" hidden>
    <div class="browser-head"><div><h2 id="archive-title">Содержимое архива</h2><p id="archive-size">Подготавливаем список файлов…</p></div><button id="refresh-list" type="button" class="secondary" hidden>Обновить список</button></div>
    <nav id="breadcrumbs" class="breadcrumbs" aria-label="Путь к папке"></nav>
    <div id="browser-status" class="browser-status" role="status">Подготавливаем список файлов…</div>
    <div id="file-list" class="file-list" role="list" aria-label="Файлы и папки"></div>
  </section>
  <form id="file-download" action="/api/order-download/file" method="post" hidden>
    <input name="token" type="hidden"><input name="revision" type="hidden"><input name="entry" type="hidden">
  </form>
  <div class="notice" id="notice"><div class="notice-dot" aria-hidden="true"></div><p id="status" role="status">Подготавливаем скачивание…</p></div>
  <div class="expiry" id="expiry"><div class="expiry-icon">${lock}</div><div><strong id="expiry-date">Ссылка действует 7 дней</strong><p>Не пересылайте её посторонним. Доступ к файлу есть у каждого, кто получил ссылку.</p></div></div>
  <noscript><p class="noscript">Включите JavaScript и откройте ссылку из Telegram заново.</p></noscript>
</section>`,title,true);
export function downloadErrorPage(message:string,title:unknown){
  return shell(`<section class="card" data-state="error" aria-labelledby="heading">
    <div class="error-icon">${alert}</div>
    <h1 id="heading">Файл недоступен</h1>
    <p class="lead">${escape(message)}</p>
    <div class="notice"><div class="notice-dot" aria-hidden="true"></div><p>Откройте свежую ссылку из Telegram или обратитесь к администратору.</p></div>
  </section>`,title);
}
export const downloadStyles=`
:root{color-scheme:light;--text:#202733;--muted:#667184;--line:#e2e7ef;--yellow:#ffc85b;--yellow-hover:#ffbd3e;--accent-ink:#372604;--blue:#4977b6;--surface:#f3f6fa;--danger:#a4432d}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{min-height:100%}
body{margin:0;min-height:100vh;min-height:100dvh;background:radial-gradient(ellipse at 50% 12%,#fff 0%,transparent 49%),#eef1f6;color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; -webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;display:grid;place-items:center}
.delivery{width:min(100%,580px);padding:36px 22px 30px}
.brand{display:flex;align-items:center;gap:12px;margin:0 0 22px 4px}
.brand-mark{width:46px;height:46px;flex-shrink:0;display:grid;place-items:center;border-radius:15px;background:#ffca66;color:#704b08;box-shadow:0 4px 10px rgba(139,100,26,.14),inset 0 1px 0 rgba(255,255,255,.55)}
.brand-name{font-weight:750;font-size:19px;letter-spacing:-.035em;line-height:1.2;overflow-wrap:anywhere}
.brand-name span{color:#94620c}
.brand-caption{color:var(--muted);font-size:12px;margin-top:3px}
.card{background:#fff;border:1px solid rgba(202,211,224,.8);border-radius:26px;padding:34px;box-shadow:0 24px 70px rgba(37,54,75,.09),0 4px 14px rgba(37,54,75,.04)}
.badge{display:inline-flex;align-items:center;gap:7px;padding:5px 10px;margin-bottom:14px;border:1px solid #dfe9e4;background:#f2f7f4;color:#3b7052;border-radius:100px;font-size:12px;font-weight:650;line-height:1.45}
.badge svg{flex-shrink:0}
h1{font-size:clamp(25px,4.6vw,32px);line-height:1.13;letter-spacing:-.045em;margin:0 0 10px;font-weight:760}
.lead{margin:0;color:var(--muted);font-size:14px;line-height:1.55}
.file-row{display:flex;align-items:center;gap:16px;margin:27px 0 22px;padding:17px;border-radius:17px;background:#f6f8fb;border:1px solid var(--line);min-width:0}
.file-icon{position:relative;display:grid;place-items:center;width:76px;height:78px;border:1px solid #dee5ef;background:#e8eef8;color:#5576ac;border-radius:15px;flex-shrink:0}
.file-icon svg{transform:translateY(-5px)}
.file-icon span{position:absolute;bottom:7px;left:50%;transform:translateX(-50%);white-space:nowrap;padding:1px 7px;background:#5576ac;color:#fff;border-radius:5px;font-size:10px;font-weight:800;letter-spacing:.04em}
.file-icon[data-format=pdf]{color:#a65043;background:#fff0eb;border-color:#f4d8cf}
.file-icon[data-format=pdf] span{background:#a65043}
.file-icon[data-format=zip]{color:#926013;background:#fff4d8;border-color:#f3e2b4}
.file-icon[data-format=zip] span{background:#926013}
.file-info{min-width:0;flex:1}
.filename{font-size:16px;line-height:1.35;font-weight:720;overflow-wrap:anywhere;letter-spacing:-.012em}
.file-type{font-size:13px;color:var(--muted);margin-top:5px;line-height:1.4}
.primary{width:100%;border:1px solid #f0ad2f;border-radius:14px;display:flex;align-items:center;justify-content:center;gap:10px;min-height:57px;padding:13px 15px;background:linear-gradient(180deg,#ffd478,var(--yellow));color:var(--accent-ink);font:inherit;font-weight:740;font-size:16px;cursor:pointer;box-shadow:0 5px 12px rgba(174,118,8,.13),inset 0 1px 0 rgba(255,255,255,.45);transition:background .15s,transform .15s,box-shadow .15s;-webkit-tap-highlight-color:transparent}
.primary:hover:not(:disabled){background:var(--yellow-hover);box-shadow:0 7px 16px rgba(174,118,8,.18)}
.primary:active:not(:disabled){transform:translateY(1px);box-shadow:0 2px 6px rgba(174,118,8,.13)}
.primary:focus-visible{outline:3px solid #b87300;outline-offset:3px}
.primary:disabled{background:#e8ebef;border-color:#dbe0e6;color:#677485;box-shadow:none;cursor:default}
.primary svg{flex-shrink:0}
.notice{display:flex;align-items:flex-start;gap:9px;margin:16px 2px 0;padding:0 1px;font-size:13px;color:var(--muted);line-height:1.55}
.notice-dot{width:7px;height:7px;flex-shrink:0;background:#c08a20;border-radius:50%;margin:7px 0 0}
.notice p,.expiry p{margin:0}
.expiry{display:flex;align-items:flex-start;gap:10px;border-top:1px solid var(--line);margin-top:25px;padding-top:20px;font-size:12px;color:var(--muted);line-height:1.55}
.expiry-icon{background:#eef1f5;color:#6b7584;width:32px;height:32px;display:grid;place-items:center;border-radius:10px;flex-shrink:0}
.expiry strong{display:block;color:#434f5e;font-weight:650;font-size:13px;margin:0 0 3px}
.footer{margin:22px 0 0;text-align:center;color:#6b7584;font-size:12px;line-height:1.45}
.footer span{padding:0 4px}
.error-icon{display:grid;place-items:center;margin-bottom:19px;width:72px;height:72px;background:#fff0eb;color:#a65043;border-radius:21px}
.card[data-state=error] .notice{background:#f8f6f4;border:1px solid #eee6e0;border-radius:14px;padding:13px;margin:20px 0 0}
.card[data-state=error] .notice-dot{background:#bd7559}
.noscript{margin:16px 0 0;color:var(--danger);font-size:13px}
@media(max-width:480px){body{place-items:start center}.delivery{padding:26px 15px 24px;min-height:100dvh;display:flex;flex-direction:column;justify-content:center}.brand{margin:0 0 16px 3px}.brand-name{font-size:18px}.brand-mark{width:43px;height:43px;border-radius:13px}.card{padding:24px 19px;border-radius:22px}.file-row{gap:12px;padding:13px;margin:22px 0 19px}.file-icon{width:62px;height:68px;border-radius:12px}.file-icon svg{width:36px;height:36px}.filename{font-size:15px}.lead{font-size:14px}.expiry{margin-top:21px;padding-top:16px}.footer{margin-top:18px}.primary{min-height:54px}.notice{font-size:12.5px}}
.delivery.archive-mode{width:min(100%,900px)}
.browser{margin:26px 0 0;border:1px solid var(--line);border-radius:17px;overflow:hidden;background:#fff}
.browser-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:17px 18px 13px;background:#f7f9fc}
.browser-head h2{margin:0;font-size:18px;font-weight:720;letter-spacing:-.025em}
.browser-head p{margin:3px 0 0;color:var(--muted);font-size:12px}
.secondary,.crumb,.entry-action{border:1px solid #d5deeb;background:#fff;color:#37485a;border-radius:10px;font:inherit;font-size:13px;font-weight:650;cursor:pointer;min-height:36px;padding:6px 12px}
.secondary:hover,.crumb:hover,.entry-action:hover{background:#edf2f8}
.secondary:focus-visible,.crumb:focus-visible,.entry-action:focus-visible,.folder-row:focus-visible{outline:2px solid #b87300;outline-offset:2px}
.breadcrumbs{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:9px 16px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);min-height:45px}
.breadcrumbs:empty{display:none}
.crumb{display:inline-flex;align-items:center;min-height:29px;padding:3px 8px;max-width:100%;overflow-wrap:anywhere}
.crumb[aria-current=page]{border-color:transparent;background:#eef2f6;color:#394b5e;cursor:default}
.crumb-divider{font-size:15px;color:#8f9aab}
.browser-status{padding:15px 18px;font-size:13px;color:var(--muted)}
.browser-status:empty{display:none}
.file-list{max-height:450px;overflow-y:auto;overscroll-behavior:contain}
.folder-row,.entry-row{width:100%;display:flex;align-items:center;gap:11px;padding:12px 16px;border:0;border-bottom:1px solid #edf0f4;background:#fff;color:var(--text);text-align:left;font:inherit;min-width:0;min-height:66px}
.folder-row{cursor:pointer}
.folder-row:hover,.entry-row:hover{background:#f8fafc}
.file-list>[role=listitem]:last-child .folder-row,.file-list>[role=listitem]:last-child.entry-row{border-bottom:0}
.entry-icon{width:42px;height:42px;border-radius:10px;display:grid;place-items:center;flex-shrink:0;background:#e8eef8;color:#5576ac;font-size:9px;font-weight:800;letter-spacing:.025em}
.entry-icon.file-pdf{background:#fff0eb;color:#a65043}
.entry-icon.file-png,.entry-icon.file-jpg,.entry-icon.file-webp,.entry-icon.file-svg{background:#e8f4ec;color:#4b7958}
.folder-glyph{display:block;width:28px;height:20px;position:relative;background:#f4bd55;border:1px solid #e6a841;border-radius:4px;color:#9e6917}
.folder-glyph::before{content:'';position:absolute;left:1px;top:-5px;width:13px;height:6px;background:#f4bd55;border:1px solid #e6a841;border-bottom:0;border-radius:3px 3px 0 0}
.entry-icon.folder{background:#fff4db}
.entry-info{flex:1;min-width:0}
.entry-name{font-weight:650;font-size:14px;line-height:1.35;overflow-wrap:anywhere}
.entry-detail{font-size:12px;color:var(--muted);margin-top:3px;line-height:1.35}
.chevron{font-size:24px;color:#78869b;flex-shrink:0}
.entry-action{flex-shrink:0;min-height:36px;padding:6px 12px}
@media(max-width:480px){.browser{margin-top:21px;border-radius:14px}.browser-head{padding:14px 12px 11px}.browser-head h2{font-size:16px}.browser-head p{font-size:11.5px}.secondary{font-size:12px;padding:5px 8px}.breadcrumbs{padding:7px 10px}.folder-row,.entry-row{padding:10px;gap:8px;min-height:62px}.entry-icon{width:34px;height:38px;border-radius:9px;font-size:8px}.folder-glyph{width:23px;height:17px}.entry-name{font-size:13px}.entry-detail{font-size:11px}.entry-action{font-size:12px;padding:5px 8px;min-height:34px}.file-list{max-height:none}.delivery.archive-mode{justify-content:flex-start}.browser-status{padding:12px;font-size:12px}}
@media(prefers-reduced-motion:reduce){.primary{transition:none}}
`;
export const downloadScript=`'use strict';
const byId=id=>document.getElementById(id);
const status=byId('status');
const token=location.hash.slice(1);
const form=byId('download');
const fileForm=byId('file-download');
const submit=byId('submit');
const zipFormRevision=byId('archive-revision');
const make=(tag,cls,label)=>{
  const el=document.createElement(tag);if(cls)el.className=cls;if(label!==undefined)el.textContent=label;return el;
};
const humanSize=size=>{
  if(size<1024)return size+' Б';
  if(size<1048576)return (size/1024).toLocaleString('ru-RU',{maximumFractionDigits:1})+' КБ';
  return (size/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
};
const submitForm=f=>{if(typeof f.requestSubmit==='function')f.requestSubmit();else f.submit();};
function invalidLink(){
  byId('card').dataset.state='error';
  byId('badge').hidden=true;
  byId('error-icon').hidden=false;
  byId('heading').textContent='Файл недоступен';
  byId('lead').textContent='Ссылка недействительна или истекла.';
  byId('file-row').hidden=true;
  form.hidden=true;submit.disabled=true;
  byId('archive-browser').hidden=true;
  byId('file-list').replaceChildren();byId('breadcrumbs').replaceChildren();
  byId('expiry').hidden=true;
  status.textContent='Откройте свежую ссылку из Telegram или попросите администратора обновить её.';
}
function post(url,signal){
  return fetch(url,{method:'POST',body:new URLSearchParams({token}),credentials:'omit',
    cache:'no-store',redirect:'error',signal});
}
let revision='',format='',requested=false,currentFolder='';
let folders=new Map();
const parentOf=path=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
const basename=path=>path.slice(path.lastIndexOf('/')+1);
const extension=path=>{
  const n=basename(path),i=n.lastIndexOf('.');
  return i>0&&i<n.length-1?n.slice(i+1).toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5):'';
};
function renderFolder(path){
  currentFolder=path;
  const crumbs=byId('breadcrumbs'),list=byId('file-list');
  crumbs.replaceChildren();list.replaceChildren();
  const segments=path?path.split('/'):[];
  let full='';
  const crumb=(label,dest,active)=>{
    const button=make('button','crumb',label);button.type='button';
    if(active)button.setAttribute('aria-current','page');
    else button.addEventListener('click',()=>renderFolder(dest));
    crumbs.append(button);
  };
  crumb('Архив','',!path);
  for(let i=0;i<segments.length;i++){
    crumbs.append(make('span','crumb-divider','›'));
    full+=(i?'/':'')+segments[i];crumb(segments[i],full,i===segments.length-1);
  }
  const children=folders.get(path)||[];
  byId('browser-status').textContent=children.length?'':'В этой папке пока нет файлов.';
  for(const entry of children){
    const folder=entry.kind==='folder',name=basename(entry.path),ext=extension(entry.path);
    const icon=make('div','entry-icon '+(folder?'folder':ext?'file-'+ext:''));
    if(folder)icon.append(make('span','folder-glyph'));
    else icon.textContent=ext?ext.toUpperCase():'ФАЙЛ';
    icon.setAttribute('aria-hidden','true');
    const info=make('div','entry-info');
    info.append(make('div','entry-name',name),make('div','entry-detail',
      folder?'Папка':(ext?ext.toUpperCase()+' · ':'')+humanSize(entry.size)));
    if(folder){
      const wrap=make('div');wrap.setAttribute('role','listitem');
      const open=make('button','folder-row');open.type='button';open.append(icon,info,make('span','chevron','›'));
      open.setAttribute('aria-label','Открыть папку '+name);
      open.addEventListener('click',()=>renderFolder(entry.path));wrap.append(open);list.append(wrap);
    }else{
      const row=make('div','entry-row');row.setAttribute('role','listitem');row.append(icon,info);
      const button=make('button','entry-action','Скачать');button.type='button';
      button.setAttribute('aria-label','Скачать '+name);
      button.addEventListener('click',()=>{
        fileForm.elements.token.value=token;
        fileForm.elements.revision.value=revision;
        fileForm.elements.entry.value=entry.path;
        submitForm(fileForm);
        status.textContent='Подготавливаем выбранный файл. Если скачивание не началось, повторите попытку.';
      });
      row.append(button);list.append(row);
    }
  }
  list.scrollTop=0;
}
async function loadArchive(){
  const refresh=byId('refresh-list'),loading=byId('browser-status');
  refresh.hidden=true;revision='';zipFormRevision.disabled=true;form.action='/api/order-download';
  byId('archive-size').textContent='Подготавливаем список файлов…';
  byId('file-list').replaceChildren();byId('breadcrumbs').replaceChildren();
  loading.textContent='Создаём список папок и файлов. Это может занять некоторое время.';
  try{
    const response=await post('/api/order-download/browse');
    if(response.status===404){invalidLink();return;}
    if(response.status===413){loading.textContent='Архив слишком большой для просмотра папок. Вы можете скачать его целиком.';byId('archive-size').textContent='Просмотр папок недоступен';return;}
    if(!response.ok)throw Error('listing failed');
    const data=await response.json();
    if(!/^[a-f0-9]{64}$/.test(data.revision)||!Array.isArray(data.items)||data.items.length>10000||!Number.isSafeInteger(data.size)||data.size<0)throw Error('invalid listing');
    const next=new Map();
    for(const entry of data.items){
      if(!entry||typeof entry.path!=='string'||(entry.kind!=='folder'&&entry.kind!=='file')||
        (entry.kind==='file'&&(!Number.isSafeInteger(entry.size)||entry.size<0)))throw Error('invalid entry');
      const parent=parentOf(entry.path);
      if(!next.has(parent))next.set(parent,[]);
      next.get(parent).push(entry);
    }
    for(const values of next.values())values.sort((a,b)=>
      (a.kind==='folder'?0:1)-(b.kind==='folder'?0:1)||basename(a.path).localeCompare(basename(b.path),'ru',{numeric:true}));
    folders=next;revision=data.revision;
    zipFormRevision.value=revision;zipFormRevision.disabled=false;form.action='/api/order-download/archive';
    byId('archive-size').textContent=humanSize(data.size)+' · '+data.items.filter(x=>x.kind==='file').length+' файлов';
    refresh.hidden=false;
    renderFolder(folders.has(currentFolder)?currentFolder:'');
    status.textContent='Откройте папку, скачайте отдельный файл или весь архив целиком.';
  }catch{
    loading.textContent='Не удалось получить список файлов. Попробуйте обновить список или скачайте архив целиком.';
    byId('archive-size').textContent='Список недоступен';refresh.hidden=false;
  }
}
if(/^[A-Za-z0-9_-]{43}$/.test(token)){
  form.elements.token.value=token;
  form.addEventListener('submit',()=>{
    requested=true;
    status.textContent=format==='zip'?'Подготавливаем архив для скачивания…':
      'Файл подготавливается. Если скачивание не началось, нажмите кнопку ещё раз или откройте ссылку во внешнем браузере.';
  });
  byId('refresh-list').addEventListener('click',()=>{void loadArchive();});
  async function start(){
    // Keep fragment: Telegram's webview may require opening this same
    // link in an external browser. It is not sent in HTTP requests.
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),3000);
    try{
      const response=await post('/api/order-download/metadata',controller.signal);
      if(response.status===404){invalidLink();return;}
      if(response.ok){
        const info=await response.json();
        if((info.format==='pdf'||info.format==='zip')&&typeof info.filename==='string'&&
          Number.isFinite(info.expiresAt)&&info.expiresAt>Date.now()){
          format=info.format;
          byId('filename').textContent=info.filename;
          byId('file-type').textContent=format==='pdf'?'PDF · Техническое задание':'ZIP · Архив файлов для печати';
          byId('file-icon').dataset.format=format;
          byId('file-extension').textContent=format.toUpperCase();
          byId('expiry-date').textContent='Доступно до '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short'}).format(new Date(info.expiresAt));
        }
      }
    }catch{}finally{clearTimeout(timeout);}
    submit.disabled=false;
    if(format==='zip'){
      document.querySelector('.delivery').classList.add('archive-mode');
      byId('heading').textContent='Файлы для печати';
      byId('lead').textContent='Открывайте папки, скачивайте отдельные файлы или архив целиком.';
      byId('submit-label').textContent='Скачать архивом';
      byId('archive-browser').hidden=false;
      status.textContent='Архив доступен без входа в аккаунт.';
      void loadArchive(); // Only PDF auto-downloads; ZIP is a file manager.
    }else if(format==='pdf'&&!requested){
      submitForm(form);
    }else{
      // Do not auto-download if the metadata request failed: we cannot know
      // whether this is a PDF or a ZIP. Manual download remains available.
      byId('file-type').textContent='Документ для производства';
      status.textContent='Не удалось проверить тип файла. Можно скачать его напрямую или обновить страницу, чтобы открыть список папок.';
    }
  }
  void start();
}else invalidLink();
`;
