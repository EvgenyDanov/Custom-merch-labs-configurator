// A standalone, strictly same-origin delivery page. Do not load analytics,
// remote fonts, images, or the ordinary constructor app on capability pages.
// A normal form submission streams the attachment without a large JS Blob.
import {defaultBranding,brandLimits} from '../../shared/branding';
export const downloadPageCsp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src blob:; frame-src blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
const svg=(body:string,size=24)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const logo=svg('<path d="M7.5 4.5 3 7l2.5 4 2-1.1V20h9V9.9l2 1.1L21 7l-4.5-2.5M7.5 4.5c1.9 2 7.1 2 9 0"/>',26);
const lock=svg('<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2"/>',18);
const downloadIcon=svg('<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',22);
const paper=svg('<path d="M6 3.5h8l5 5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5V9h5M8.5 12h7m-7 3.5h7"/>',42);
const alert=svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.2v5.5m0 4h.01"/>',42);
const eye=svg('<path d="M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/>',21);
const closeIcon=svg('<path d="m6 6 12 12M18 6 6 18"/>',22);
const folderIcon=svg('<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 10h18"/>',48);
const pictureIcon=svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m4 17 5-5 4 3 3-4 5 5"/>',44);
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
  <div class="explorer-top"><div class="intro">
  <div class="badge" id="badge">${lock}<span>Защищённая ссылка</span></div>
  <div id="error-icon" class="error-icon" hidden>${alert}</div>
  <h1 id="heading">Скачать файл заявки</h1>
  <p class="lead" id="lead">Документы для производства, без входа в аккаунт.</p></div><div class="delivery-actions">
  <div class="file-row" id="file-row">
    <div class="file-icon" id="file-icon">${paper}<span id="file-extension">ФАЙЛ</span></div>
    <div class="file-info"><div class="filename" id="filename">Файл заявки</div><div class="file-type" id="file-type">Проверяем ссылку…</div></div>
  </div>
  <form id="download" action="/api/order-download" method="post">
    <input id="token" name="token" type="hidden"><input id="archive-revision" name="revision" type="hidden" disabled>
    <button id="submit" class="primary" disabled type="submit">${downloadIcon}<span id="submit-label">Скачать файл</span></button>
    <button id="direct-preview" type="button" class="secondary preview-direct" hidden>${eye}<span>Просмотреть PDF</span></button>
  </form></div></div>
  <section class="browser" id="archive-browser" aria-labelledby="archive-title" hidden>
    <aside class="sidebar" id="sidebar" aria-label="Папки архива">
      <div class="side-label">Папки</div><div id="folder-tree" class="folder-tree"></div>
      <div class="side-foot">${lock}<span>Только файлы этой заявки</span></div>
    </aside>
    <div class="explorer-main">
      <div class="pathbar">
        <button id="toggle-folders" class="icon-button mobile-folders" type="button" aria-expanded="false" aria-controls="sidebar" title="Папки">${folderIcon}</button>
        <nav id="breadcrumbs" class="breadcrumbs" aria-label="Путь к папке"></nav>
      </div>
      <div class="browser-head"><div><h2 id="archive-title">Содержимое архива</h2><p id="archive-size">Подготавливаем список файлов…</p></div><button id="refresh-list" type="button" class="secondary refresh" hidden title="Обновить список">${svg('<path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/>',17)}<span>Обновить</span></button></div>
      <div class="toolbar" id="browser-toolbar" hidden>
        <label class="search">${svg('<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',19)}<input id="file-search" type="search" placeholder="Поиск по архиву" aria-label="Поиск по архиву"></label>
        <div class="view-controls">
          <label class="sort"><span class="sr-only">Сортировка</span><select id="sort-files"><option value="name">По имени</option><option value="size">По размеру</option><option value="type">По типу</option></select></label>
          <div class="view-switch" role="group" aria-label="Режим просмотра">
            <button type="button" class="view-button" id="grid-view" aria-label="Плитка" aria-pressed="true" title="Плитка">${svg('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',19)}</button>
            <button type="button" class="view-button" id="list-view" aria-label="Список" aria-pressed="false" title="Список">${svg('<path d="M5 6h2m4 0h8M5 12h2m4 0h8M5 18h2m4 0h8"/>',20)}</button>
          </div>
        </div>
      </div>
      <div id="browser-status" class="browser-status" role="status">Подготавливаем список файлов…</div>
      <div id="file-list" class="file-list grid-view" role="list" aria-label="Файлы и папки"></div>
    </div>
  </section>
  <form id="file-download" action="/api/order-download/file" method="post" hidden>
    <input name="token" type="hidden"><input name="revision" type="hidden"><input name="entry" type="hidden">
  </form>
  <div class="notice" id="notice"><div class="notice-dot" aria-hidden="true"></div><p id="status" role="status">Подготавливаем скачивание…</p></div>
  <div class="expiry" id="expiry"><div class="expiry-icon">${lock}</div><div><strong id="expiry-date">Ссылка действует 7 дней</strong><p>Не пересылайте её посторонним. Доступ к файлу есть у каждого, кто получил ссылку.</p></div></div>
  <noscript><p class="noscript">Включите JavaScript и откройте ссылку из Telegram заново.</p></noscript>
</section>
<dialog id="preview-dialog" class="preview-dialog" aria-labelledby="preview-title">
  <header class="preview-header"><div class="preview-titlebox"><h2 id="preview-title">Предпросмотр</h2><p id="preview-detail"></p></div>
    <div class="preview-actions"><a class="secondary open-separate" id="preview-separate" target="_blank" rel="noopener noreferrer" hidden>Открыть PDF</a>
      <button type="button" id="preview-download" class="primary preview-save">${downloadIcon}<span>Скачать</span></button>
      <button type="button" id="preview-close" class="icon-button" aria-label="Закрыть просмотр" title="Закрыть">${closeIcon}</button></div>
  </header>
  <div class="preview-stage" id="preview-stage" aria-live="polite"></div>
  <div class="preview-caption" id="preview-caption" role="status">Подготавливаем просмотр…</div>
</dialog>
<template id="folder-template">${folderIcon}</template><template id="picture-template">${pictureIcon}</template><template id="paper-template">${paper}</template><template id="row-download-template">${downloadIcon}</template>
`,title,true);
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

/* Cloud-drive workspace: navigation logic like an explorer, visual language
   stays in the constructor's cool, rounded, light UI. */
.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
body.explorer-page{display:block;background:radial-gradient(ellipse at 50% 0%,#fff 0%,transparent 44%),#eef1f6}
.delivery.archive-mode{width:min(100%,1510px);padding:23px 34px 22px;margin:0 auto}
.archive-mode .brand{margin:0 0 18px 4px}
.archive-mode .card{padding:25px 27px 23px;border-radius:23px}
.archive-mode .explorer-top{display:flex;align-items:center;justify-content:space-between;gap:25px;margin-bottom:24px}
.archive-mode .intro{flex:1;min-width:0}
.archive-mode .badge{margin-bottom:8px;font-size:11px;padding:4px 8px}
.archive-mode h1{font-size:30px;margin-bottom:5px}
.archive-mode .delivery-actions{display:flex;align-items:center;gap:13px;min-width:0}
.archive-mode .file-row{margin:0;max-width:310px;padding:0;border:0;background:none;gap:9px}
.archive-mode .file-icon{width:45px;height:47px;border-radius:12px}
.archive-mode .file-icon svg{width:27px;height:27px;transform:translateY(-4px)}
.archive-mode .file-icon span{font-size:8px;padding:1px 5px;bottom:4px}
.archive-mode .filename{font-size:13px;max-width:250px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.archive-mode .file-type{font-size:11px;margin-top:3px}
.archive-mode #submit{width:auto;min-height:46px;font-size:14px;white-space:nowrap;padding:10px 15px}
.preview-direct{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:9px;min-height:46px}
.browser{display:grid;grid-template-columns:230px minmax(0,1fr);align-items:stretch;border:1px solid var(--line);border-radius:18px;overflow:hidden;background:#fff;min-height:490px;margin:0}
.sidebar{background:#f6f8fb;border-right:1px solid var(--line);padding:17px 12px;min-width:0;display:flex;flex-direction:column}
.side-label{font-size:11px;font-weight:750;letter-spacing:.06em;text-transform:uppercase;color:#7a8494;padding:1px 12px 12px}
.folder-tree{flex:1;max-height:620px;overflow:auto;scrollbar-width:thin}
.tree-row{display:flex;align-items:center;gap:2px;border-radius:10px;margin:2px 0;padding:2px 3px;min-width:0}
.tree-row[data-depth="1"]{margin-left:7px}.tree-row[data-depth="2"]{margin-left:14px}.tree-row[data-depth="3"]{margin-left:21px}.tree-row[data-depth="4"]{margin-left:28px}.tree-row[data-depth="5"]{margin-left:35px}.tree-row[data-deep="true"]{margin-left:42px}
.tree-row:hover{background:#eaf0f7}.tree-row.active{background:#fff2d6;color:#77530d}
.tree-toggle,.tree-open{border:0;background:none;cursor:pointer;color:inherit;min-width:0}
.tree-toggle{flex:0 0 22px;width:22px;height:29px;font-size:16px;padding:0;line-height:1}
.tree-open{display:flex;align-items:center;gap:7px;text-align:left;flex:1;font-size:13px;font-weight:600;min-height:36px;padding:3px 4px}
.tree-open svg{width:18px;height:18px;flex-shrink:0;color:#c48b21}.tree-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.side-foot{display:flex;align-items:center;gap:7px;color:#7a8594;font-size:11px;padding:12px 7px 0;border-top:1px solid var(--line);margin-top:15px}.side-foot svg{flex-shrink:0}
.explorer-main{min-width:0;padding:19px 21px 21px}
.pathbar{display:flex;align-items:center;gap:8px;min-height:32px;margin-bottom:11px}
.breadcrumbs{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0;padding:0;border:0;min-height:29px}
.crumb{border:0;background:transparent;border-radius:8px;min-height:30px;padding:5px 8px;max-width:100%;overflow-wrap:anywhere;font-weight:620;font-size:13px}
.crumb[aria-current=page]{background:#edf2f6;color:#37485b;cursor:default}
.crumb-divider{font-size:17px;color:#a3adba}
.mobile-folders{display:none;padding:6px;min-width:36px;min-height:36px}
.mobile-folders svg{width:22px;height:22px;color:#a97618}
.browser-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;padding:0;background:transparent}
.browser-head h2{margin:0;font-size:22px;font-weight:740;letter-spacing:-.035em;line-height:1.2}
.browser-head p{margin:4px 0 0;color:var(--muted);font-size:12px}
.refresh{min-height:35px;padding:7px 11px;font-size:12px;flex-shrink:0;display:flex;align-items:center;gap:5px}
.toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:19px}
.search{display:flex;align-items:center;gap:8px;min-height:41px;padding:8px 12px;border:1px solid #dfe5ee;border-radius:11px;background:#f7f9fc;color:#77869b;min-width:0;width:min(100%,360px)}
.search:focus-within{border-color:#b78a33;background:#fff}.search svg{flex-shrink:0}
.search input{border:0;background:none;min-width:0;width:100%;font-size:13px;color:var(--text);outline:none}
.view-controls{display:flex;align-items:center;gap:9px;flex-shrink:0}
.sort select{border:1px solid #dfe5ee;background:#fff;color:#435368;font-size:12px;font-weight:600;border-radius:11px;padding:9px 10px;max-width:130px}
.view-switch{display:flex;background:#f0f3f7;border-radius:10px;padding:3px;gap:2px}
.icon-button,.view-button{border:1px solid #dce3ed;background:#fff;color:#405066;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:7px}
.view-button{border:0;background:transparent;min-height:34px;height:34px;min-width:35px;padding:5px 7px;border-radius:8px;color:#657288}.view-button[aria-pressed="true"]{background:#fff;color:#805713;box-shadow:0 1px 5px rgba(36,52,77,.13)}
.mobile-folders{display:none}
.browser-status{padding:16px 10px;font-size:13px;color:var(--muted);line-height:1.5}.browser-status:empty{display:none}
.file-list{min-width:0;max-height:none;overflow:visible}
.grid-view{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:13px;align-content:start}
.tile,.folder-card{background:#fff;border:1px solid var(--line);border-radius:16px;min-width:0;position:relative;transition:border-color .15s,box-shadow .15s,transform .15s}
.tile:hover,.folder-card:hover,.tile.selected{border-color:#e5c27d;box-shadow:0 5px 18px rgba(69,78,101,.08)}
.tile-open,.folder-open{display:flex;flex-direction:column;text-align:left;border:0;background:none;color:var(--text);cursor:pointer;padding:9px;width:100%;min-width:0;border-radius:15px;gap:9px;font:inherit}
.tile-art{height:104px;width:100%;border-radius:11px;background:#eff3f9;color:#6784ad;display:grid;place-items:center;position:relative}
.tile-art svg{width:42px;height:42px}.tile-art.folder-art{background:#fff3db;color:#c38a22}.tile-art.folder-art svg{width:50px;height:50px;fill:rgba(255,200,91,.16)}
.tile-art.pdf-art{background:#fff0ec;color:#b76a5b}.tile-art.image-art{background:#e9f4ed;color:#5a9a72}
.tile-art .ext-badge{position:absolute;bottom:9px;right:9px;border-radius:6px;padding:2px 7px;background:rgba(255,255,255,.82);font-size:9px;font-weight:800;letter-spacing:.03em;color:inherit}
.entry-info{width:100%;padding:0 3px;min-width:0}.entry-name{display:block;font-weight:650;font-size:13px;line-height:1.35;overflow-wrap:anywhere;max-height:2.7em;overflow:hidden}.entry-detail{font-size:11px;color:var(--muted);margin-top:4px;line-height:1.35;overflow-wrap:anywhere}
.tile .tile-open{padding-bottom:32px}.tile .entry-action{position:absolute;bottom:9px;right:9px;border:0;background:#f1f4f8;font-size:11px;min-height:25px;height:27px;padding:3px 8px;border-radius:7px;display:flex;align-items:center;gap:5px}.tile .entry-action svg{width:14px;height:14px}.tile .entry-action:hover{background:#ffeac0;color:#79510b}
.folder-card .folder-open{padding-bottom:13px}
.list-view{border:1px solid var(--line);border-radius:13px;overflow:hidden;display:block}.list-view .tile,.list-view .folder-card{border:0;border-bottom:1px solid #edf0f4;border-radius:0;display:flex;align-items:center;gap:9px}.list-view .tile:last-child,.list-view .folder-card:last-child{border-bottom:0}
.list-view .tile-open,.list-view .folder-open{flex:1;flex-direction:row;align-items:center;gap:12px;padding:10px 12px;border-radius:0}.list-view .entry-info{flex:1;width:auto}
.list-view .tile-art{width:44px;height:44px;flex-shrink:0;border-radius:10px}.list-view .tile-art svg{width:25px;height:25px}.list-view .tile-art.folder-art svg{width:28px;height:28px}.list-view .ext-badge{display:none}
.list-view .entry-name{font-size:14px;max-height:none}.list-view .entry-detail{font-size:12px}.list-view .entry-action{position:static;margin-right:12px;border:1px solid var(--line);background:#fff;min-height:34px;height:34px;padding:5px 10px;font-size:12px}
.archive-mode .notice{margin:16px 2px 0}.archive-mode .expiry{margin-top:15px;padding-top:14px}.archive-mode .footer{margin-top:17px}
.preview-dialog{width:min(1120px,calc(100vw - 42px));max-width:none;max-height:calc(100dvh - 42px);border:1px solid #dce3ed;border-radius:20px;padding:0;overflow:hidden;color:var(--text);background:#fff;box-shadow:0 24px 90px rgba(22,33,51,.24)}
.preview-dialog[open]{display:flex;flex-direction:column;height:min(84dvh,920px)}.preview-dialog::backdrop{background:rgba(36,49,69,.55);backdrop-filter:blur(4px)}
.preview-header{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:17px 20px;border-bottom:1px solid var(--line)}
.preview-titlebox{min-width:0;flex:1}.preview-titlebox h2{font-size:18px;line-height:1.3;letter-spacing:-.02em;overflow-wrap:anywhere;margin:0}.preview-titlebox p{font-size:12px;color:var(--muted);overflow-wrap:anywhere;margin:3px 0 0}
.preview-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}.preview-save{width:auto;min-height:39px;font-size:13px;padding:7px 11px;border-radius:10px}.preview-save svg{width:18px;height:18px}
.preview-actions .icon-button{width:40px;height:40px;padding:7px}.open-separate{text-decoration:none;padding:8px 10px}
.preview-stage{display:flex;align-items:center;justify-content:center;min-height:0;height:auto;overflow:auto;background:#edf1f6;flex:1;position:relative}
.preview-stage.image-stage{background-color:#f8fafc;background-image:linear-gradient(45deg,#e9edf3 25%,transparent 25%),linear-gradient(-45deg,#e9edf3 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#e9edf3 75%),linear-gradient(-45deg,transparent 75%,#e9edf3 75%);background-size:22px 22px;background-position:0 0,0 11px,11px -11px,-11px 0}
.preview-image{display:block;object-fit:contain;max-width:calc(100% - 35px);max-height:calc(100% - 35px);margin:auto}
.preview-pdf{border:0;width:100%;height:100%;min-height:0;display:block;background:#f4f6fa}
.preview-stage.text-stage{align-items:flex-start;justify-content:flex-start;background:#f8fafc;padding:22px}
.preview-text{margin:0;color:#263344;font:13px/1.65 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;min-width:0;width:100%}
.preview-message{max-width:420px;padding:26px;color:#657288;text-align:center;line-height:1.6}.preview-message strong{display:block;color:#354457;font-size:17px;margin-bottom:7px}
.preview-caption{padding:11px 20px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);line-height:1.45}
@media(min-width:1200px){.grid-view{grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}}
@media(max-width:980px){.delivery.archive-mode{padding:18px 18px}.archive-mode .card{padding:21px}.archive-mode .explorer-top{align-items:flex-start}.archive-mode .delivery-actions{flex-direction:column;align-items:flex-end;gap:8px}.archive-mode .file-row{max-width:240px}.browser{grid-template-columns:190px minmax(0,1fr)}.explorer-main{padding:16px}.grid-view{grid-template-columns:repeat(auto-fill,minmax(135px,1fr))}}
@media(max-width:680px){
  body.explorer-page{background:#eef1f6}.delivery.archive-mode{padding:15px 12px}.archive-mode .card{padding:16px 13px;border-radius:19px}
  .archive-mode .explorer-top{display:block;margin-bottom:17px}.archive-mode .intro{margin-bottom:14px}
  .archive-mode h1{font-size:25px}.archive-mode .delivery-actions{display:flex;flex-direction:row;align-items:center;gap:10px}
  .archive-mode .file-row{flex:1;max-width:none}.archive-mode #submit{min-height:44px;font-size:12px;padding:8px 10px;gap:6px}.archive-mode #submit svg{width:18px;height:18px}
  .archive-mode .filename{font-size:11px}.archive-mode .file-type{font-size:10px}.archive-mode .file-icon{width:38px;height:42px}
  .browser{display:block;min-height:400px;border-radius:15px}.sidebar{display:none;border-right:0;border-bottom:1px solid var(--line);max-height:270px;padding:10px}
  .browser.show-folders .sidebar{display:flex}.folder-tree{max-height:190px}.side-foot{display:none}.side-label{padding:4px 6px 5px}
  .mobile-folders{display:inline-flex;flex-shrink:0}.explorer-main{padding:13px 10px}.pathbar{gap:4px;margin-bottom:9px}
  .crumb{font-size:11px;padding:4px 6px;min-height:27px}.browser-head h2{font-size:18px}.browser-head p{font-size:11px}
  .refresh{padding:6px 8px;gap:4px;font-size:11px;min-height:33px}.refresh svg{width:14px;height:14px}
  .toolbar{gap:8px;flex-wrap:wrap;margin-bottom:12px}.search{width:100%;min-height:38px}.view-controls{width:100%;justify-content:space-between}
  .sort select{font-size:12px;min-width:125px}.grid-view{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .tile-art{height:86px}.tile-art svg{width:36px;height:36px}.tile-art.folder-art svg{width:43px;height:43px}
  .tile-open,.folder-open{padding:7px;gap:7px}.entry-name{font-size:12px}.entry-detail{font-size:10px}.tile .entry-action{right:7px;bottom:7px}
  .list-view .tile-open,.list-view .folder-open{padding:8px;gap:8px}.list-view .entry-name{font-size:12px}.list-view .entry-detail{font-size:10px}
  .list-view .entry-action{padding:5px 7px;margin-right:8px;min-height:32px;font-size:11px}
  .preview-dialog{width:calc(100vw - 16px);max-height:calc(100dvh - 18px);border-radius:15px}
  .preview-header{display:block;padding:13px}.preview-titlebox{margin-bottom:11px}.preview-titlebox h2{font-size:16px}
  .preview-actions{justify-content:flex-end;gap:6px}.preview-actions .secondary{font-size:12px;padding:6px 9px;min-height:35px}
  .preview-save{font-size:12px;min-height:35px;padding:6px 9px}.preview-actions .icon-button{width:35px;min-height:35px;height:35px}
  .preview-dialog[open]{height:calc(100dvh - 18px)}.preview-stage{height:auto;min-height:0}.preview-stage.text-stage{padding:13px}.preview-text{font-size:12px}.preview-caption{padding:9px 13px}
}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #a76b00;outline-offset:3px}
/* An image/text preview fits the content instead of leaving a PDF-sized
   blank canvas around a small landscape print. The native PDF fills the
   larger workspace to make page navigation and reading comfortable. */
.preview-dialog[data-kind=image][open],.preview-dialog[data-kind=text][open],.preview-dialog[data-kind=message][open]{height:fit-content}
.preview-dialog[data-kind=image] .preview-stage{flex:none;padding:17px;min-height:180px;max-height:70dvh}
.preview-dialog[data-kind=image] .preview-image{max-width:100%;max-height:min(65dvh,700px);width:auto;height:auto}
.preview-dialog[data-kind=text] .preview-stage{flex:none;min-height:170px;max-height:65dvh}
.preview-dialog[data-kind=message] .preview-stage{flex:none;min-height:190px}
@media(max-width:680px){.preview-dialog[data-kind=image] .preview-stage{padding:10px;min-height:150px}.preview-dialog[data-kind=image] .preview-image{max-height:58dvh}}
@media(prefers-reduced-motion:reduce){.tile,.folder-card{transition:none}}
`;
export const downloadScript=`'use strict';
const byId=id=>document.getElementById(id);
const status=byId('status'),token=location.hash.slice(1),form=byId('download'),fileForm=byId('file-download');
const submit=byId('submit'),zipFormRevision=byId('archive-revision'),dialog=byId('preview-dialog'),stage=byId('preview-stage');
const make=(tag,cls,label)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(label!==undefined)el.textContent=label;return el;};
const icon=(name)=>byId(name+'-template').content.cloneNode(true);
const humanSize=size=>size<1024?size+' Б':size<1048576?(size/1024).toLocaleString('ru-RU',{maximumFractionDigits:1})+' КБ':(size/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
const submitForm=f=>{if(typeof f.requestSubmit==='function')f.requestSubmit();else f.submit();};
const post=(url,signal,fields={})=>fetch(url,{method:'POST',body:new URLSearchParams({token,...fields}),credentials:'omit',cache:'no-store',redirect:'error',signal});
let revision='',format='',requested=false,currentFolder='',currentFilename='Файл заявки';
let folders=new Map(),entries=[],expanded=new Set(['']),view='grid',visibleCount=300,archiveInfo='';
const parentOf=path=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
const basename=path=>path.slice(path.lastIndexOf('/')+1);
const extension=path=>{const n=basename(path),i=n.lastIndexOf('.');return i>0&&i<n.length-1?n.slice(i+1).toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5):'';};
const isImage=ext=>['png','jpg','jpeg','webp','gif','svg'].includes(ext);
const selectableMime=new Set(['image/png','image/jpeg','image/webp','image/gif','image/svg+xml','application/pdf','text/plain']);
let previewAbort=null,previewUrl='',previewSerial=0,previewEntry=null,selectedTile=null;
function downloadEntry(entry){
  fileForm.elements.token.value=token;fileForm.elements.revision.value=revision;fileForm.elements.entry.value=entry.path;
  submitForm(fileForm);status.textContent='Подготавливаем выбранный файл. Если скачивание не началось, повторите попытку.';
}
function cleanupPreview(){
  previewSerial++;
  if(previewAbort)previewAbort.abort();previewAbort=null;
  stage.replaceChildren();stage.className='preview-stage';dialog.dataset.kind='message';
  const sep=byId('preview-separate');sep.hidden=true;sep.removeAttribute('href');
  if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl='';
  if(selectedTile)selectedTile.classList.remove('selected');selectedTile=null;
}
function closePreview(){
  if(typeof dialog.close==='function')dialog.close();else{dialog.removeAttribute('open');cleanupPreview();}
}
dialog.addEventListener('close',cleanupPreview);
dialog.addEventListener('click',e=>{if(e.target===dialog)closePreview();});
byId('preview-close').addEventListener('click',closePreview);
byId('preview-download').addEventListener('click',()=>{if(previewEntry)downloadEntry(previewEntry);else submitForm(form);});
function previewMessage(title,message){
  dialog.dataset.kind='message';stage.className='preview-stage';const box=make('div','preview-message');box.append(make('strong','',title),make('div','',message));stage.replaceChildren(box);
}
async function openPreview(entry,tile){
  cleanupPreview();previewEntry=entry||null;selectedTile=tile||null;
  if(selectedTile)selectedTile.classList.add('selected');
  const name=entry?basename(entry.path):currentFilename;
  byId('preview-title').textContent=name;
  byId('preview-detail').textContent=entry?entry.path+' · '+humanSize(entry.size):'PDF · Техническое задание';
  byId('preview-caption').textContent='Подготавливаем просмотр…';
  previewMessage('Загружаем файл','Подождите немного, не закрывая страницу.');
  if(typeof dialog.showModal==='function'){if(!dialog.open)dialog.showModal();}else dialog.setAttribute('open','');
  const serial=previewSerial;previewAbort=new AbortController();
  const fail=(title,message)=>{previewMessage(title,message);byId('preview-caption').textContent='Оригинал можно скачать кнопкой вверху.';};
  try{
    const response=await post(entry?'/api/order-download/preview':'/api/order-download/document-preview',previewAbort.signal,entry?{revision,entry:entry.path}:{});
    if(serial!==previewSerial)return;
    if(!response.ok){
      if(response.status===415)fail('Просмотр недоступен','Этот формат нельзя безопасно открыть в браузере. Скачайте оригинал.');
      else if(response.status===413)fail('Файл слишком большой','Для предпросмотра действует ограничение размера. Оригинал доступен для скачивания.');
      else if(response.status===404||response.status===409)fail('Ссылка или список устарели','Откройте свежую ссылку из Telegram или обновите список файлов.');
      else if(response.status===429)fail('Сервер занят','Повторите просмотр немного позже.');
      else fail('Не удалось открыть файл','Повторите попытку или скачайте оригинал.');
      return;
    }
    const mime=(response.headers.get('content-type')||'').split(';')[0].trim();
    if(!selectableMime.has(mime)){fail('Просмотр недоступен','Скачайте файл, чтобы открыть его в подходящей программе.');return;}
    if(mime==='text/plain'){
      const value=await response.text();if(serial!==previewSerial)return;
      dialog.dataset.kind='text';stage.className='preview-stage text-stage';stage.replaceChildren(make('pre','preview-text',value));
      byId('preview-caption').textContent='Текстовый просмотр · файл не изменён';return;
    }
    const blob=await response.blob();if(serial!==previewSerial)return;
    if(blob.size>64*1024*1024||blob.type.split(';')[0]!==mime){fail('Просмотр недоступен','Скачайте оригинал.');return;}
    previewUrl=URL.createObjectURL(blob);
    if(mime==='application/pdf'){
      dialog.dataset.kind='pdf';
      const frame=make('iframe','preview-pdf');frame.title='Предпросмотр PDF';frame.referrerPolicy='no-referrer';
      // Chromium blocks its native PDF plugin in a sandboxed iframe. This
      // frame can receive only a validated application/pdf blob generated by
      // our production exporter, not any uploaded SVG/HTML/text. Chromium
      // opens the native isolated PDF viewer. All document APIs themselves
      // are attachment-only; the separate viewer link has noopener.
      frame.src=previewUrl;
      stage.className='preview-stage';stage.replaceChildren(frame);
      const sep=byId('preview-separate');sep.href=previewUrl;sep.hidden=false;
      byId('preview-caption').textContent='PDF в браузере · если просмотр не отображается, откройте PDF отдельно.';
    }else{
      // SVG is always rendered as an IMAGE. Do not mount it as HTML or allow
      // top-level navigation to its blob URL, where script semantics differ.
      dialog.dataset.kind='image';
      const img=make('img','preview-image');img.alt=name;
      img.addEventListener('load',()=>{if(serial===previewSerial)byId('preview-caption').textContent=mime.split('/')[1].toUpperCase()+' · '+img.naturalWidth+' × '+img.naturalHeight+' px · оригинал';});
      img.addEventListener('error',()=>{if(serial===previewSerial)fail('Изображение не открылось','Скачайте оригинал.');});
      stage.className='preview-stage image-stage';stage.replaceChildren(img);img.src=previewUrl;
    }
  }catch(e){if(serial===previewSerial&&e?.name!=='AbortError')fail('Не удалось открыть файл','Проверьте соединение и повторите попытку.');}
}
function invalidLink(){
  if(dialog.open)closePreview();
  document.body.classList.remove('explorer-page');document.querySelector('.delivery').classList.remove('archive-mode');
  byId('card').dataset.state='error';byId('badge').hidden=true;byId('error-icon').hidden=false;
  byId('heading').textContent='Файл недоступен';byId('lead').textContent='Ссылка недействительна или истекла.';
  byId('file-row').hidden=true;form.hidden=true;submit.disabled=true;
  byId('archive-browser').hidden=true;byId('file-list').replaceChildren();byId('breadcrumbs').replaceChildren();
  byId('expiry').hidden=true;status.textContent='Откройте свежую ссылку из Telegram или попросите администратора обновить её.';
}
function navigate(path){
  currentFolder=path;visibleCount=300;byId('file-search').value='';
  let current=path;while(current){expanded.add(current);current=parentOf(current);}expanded.add('');
  if(innerWidth<=680){byId('archive-browser').classList.remove('show-folders');byId('toggle-folders').setAttribute('aria-expanded','false');}
  render();
}
function renderTree(){
  const tree=byId('folder-tree');tree.replaceChildren();let count=0;
  function branch(path,depth){
    if(count++>=1000)return;
    const children=(folders.get(path)||[]).filter(x=>x.kind==='folder');
    const row=make('div','tree-row'+(path===currentFolder?' active':''));row.dataset.depth=String(depth);if(depth>5)row.dataset.deep='true';
    const toggle=make('button','tree-toggle',children.length?(expanded.has(path)?'⌄':'›'):'');toggle.type='button';toggle.disabled=!children.length;
    toggle.setAttribute('aria-label',(expanded.has(path)?'Свернуть ':'Развернуть ')+(path?basename(path):'Архив'));
    toggle.setAttribute('aria-expanded',String(expanded.has(path)));
    toggle.addEventListener('click',()=>{if(expanded.has(path))expanded.delete(path);else expanded.add(path);renderTree();});
    const open=make('button','tree-open');open.type='button';open.append(icon('folder'),make('span','tree-name',path?basename(path):'Архив'));
    open.title=path?basename(path):'Архив';
    if(path===currentFolder)open.setAttribute('aria-current','page');
    open.addEventListener('click',()=>navigate(path));row.append(toggle,open);tree.append(row);
    if(expanded.has(path))for(const child of children)branch(child.path,depth+1);
  }
  branch('',0);
}
function sorted(values){
  const sort=byId('sort-files').value;
  return [...values].sort((a,b)=>{
    const kind=(a.kind==='folder'?0:1)-(b.kind==='folder'?0:1);if(kind)return kind;
    if(sort==='size'&&a.kind==='file'&&b.size!==a.size)return b.size-a.size;
    if(sort==='type'&&a.kind==='file'){const d=extension(a.path).localeCompare(extension(b.path),'ru');if(d)return d;}
    return basename(a.path).localeCompare(basename(b.path),'ru',{numeric:true});
  });
}
function render(){
  const crumbs=byId('breadcrumbs'),list=byId('file-list'),search=byId('file-search').value.trim().toLocaleLowerCase('ru');
  list.className='file-list '+(view==='grid'?'grid-view':'list-view');crumbs.replaceChildren();list.replaceChildren();
  const segments=currentFolder?currentFolder.split('/'):[];
  let full='';
  const crumb=(label,dest,active)=>{
    const button=make('button','crumb',label);button.type='button';
    if(active)button.setAttribute('aria-current','page');else button.addEventListener('click',()=>navigate(dest));crumbs.append(button);
  };
  crumb('Архив','',!currentFolder&&!search);
  if(search)crumbs.append(make('span','crumb-divider','›'),make('span','crumb','Поиск'));
  else for(let i=0;i<segments.length;i++){crumbs.append(make('span','crumb-divider','›'));full+=(i?'/':'')+segments[i];crumb(segments[i],full,i===segments.length-1);}
  const children=sorted(search?entries.filter(e=>e.path.toLocaleLowerCase('ru').includes(search)):(folders.get(currentFolder)||[]));
  byId('archive-title').textContent=search?'Результаты поиска':currentFolder?basename(currentFolder):'Содержимое архива';
  byId('archive-size').textContent=archiveInfo+(search?' · найдено '+children.length:currentFolder?' · объектов: '+children.length:'');
  byId('browser-status').textContent=children.length?'':search?'Ничего не найдено. Попробуйте другое название.':'В этой папке пока нет файлов.';
  for(const entry of children.slice(0,visibleCount)){
    const folder=entry.kind==='folder',name=basename(entry.path),ext=extension(entry.path);
    const tile=make('div',folder?'folder-card':'tile');tile.setAttribute('role','listitem');
    const open=make('button',folder?'folder-open':'tile-open');open.type='button';open.title=name;
    open.setAttribute('aria-label',(folder?'Открыть папку ':'Просмотреть ')+name);
    const art=make('span','tile-art'+(folder?' folder-art':ext==='pdf'?' pdf-art':isImage(ext)?' image-art':''));
    art.append(icon(folder?'folder':isImage(ext)?'picture':'paper'));
    if(!folder)art.append(make('span','ext-badge',ext?ext.toUpperCase():'ФАЙЛ'));
    art.setAttribute('aria-hidden','true');
    const info=make('span','entry-info');
    const detail=folder?'Папка · '+(folders.get(entry.path)||[]).length+' объектов':(ext?ext.toUpperCase()+' · ':'')+humanSize(entry.size);
    info.append(make('span','entry-name',name),make('span','entry-detail',detail+(search&&parentOf(entry.path)?' · '+parentOf(entry.path):'')));
    open.append(art,info);tile.append(open);
    if(folder)open.addEventListener('click',()=>navigate(entry.path));
    else{
      open.addEventListener('click',()=>{void openPreview(entry,tile);});
      const button=make('button','entry-action');button.type='button';button.setAttribute('aria-label','Скачать '+name);
      button.append(icon('row-download'),make('span','','Скачать'));button.addEventListener('click',()=>downloadEntry(entry));tile.append(button);
    }
    list.append(tile);
  }
  if(children.length>visibleCount){
    const more=make('button','secondary','Показать ещё '+Math.min(300,children.length-visibleCount));more.type='button';
    more.addEventListener('click',()=>{visibleCount+=300;render();});list.append(more);
  }
  renderTree();
}
async function loadArchive(){
  const refresh=byId('refresh-list'),loading=byId('browser-status');
  refresh.hidden=true;revision='';zipFormRevision.disabled=true;form.action='/api/order-download';
  byId('browser-toolbar').hidden=true;byId('archive-size').textContent='Подготавливаем список файлов…';
  byId('file-list').replaceChildren();byId('breadcrumbs').replaceChildren();byId('folder-tree').replaceChildren();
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
      if(!entry||typeof entry.path!=='string'||(entry.kind!=='folder'&&entry.kind!=='file')||(entry.kind==='file'&&(!Number.isSafeInteger(entry.size)||entry.size<0)))throw Error('invalid entry');
      const parent=parentOf(entry.path);if(!next.has(parent))next.set(parent,[]);next.get(parent).push(entry);
    }
    for(const values of next.values())values.sort((a,b)=>(a.kind==='folder'?0:1)-(b.kind==='folder'?0:1)||basename(a.path).localeCompare(basename(b.path),'ru',{numeric:true}));
    folders=next;entries=data.items;revision=data.revision;
    zipFormRevision.value=revision;zipFormRevision.disabled=false;form.action='/api/order-download/archive';
    archiveInfo=humanSize(data.size)+' · '+entries.filter(x=>x.kind==='file').length+' файлов';
    byId('browser-toolbar').hidden=false;refresh.hidden=false;
    navigate(folders.has(currentFolder)?currentFolder:'');
    status.textContent='Выберите файл для просмотра, скачайте его отдельно или архив целиком.';
  }catch{
    loading.textContent='Не удалось получить список файлов. Попробуйте обновить список или скачайте архив целиком.';
    byId('archive-size').textContent='Список недоступен';refresh.hidden=false;
  }
}
function setView(value){
  view=value;byId('grid-view').setAttribute('aria-pressed',String(value==='grid'));byId('list-view').setAttribute('aria-pressed',String(value==='list'));render();
}
byId('grid-view').addEventListener('click',()=>setView('grid'));byId('list-view').addEventListener('click',()=>setView('list'));
byId('sort-files').addEventListener('change',()=>{visibleCount=300;render();});
let searchTimer;byId('file-search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{visibleCount=300;render();},100);});
byId('toggle-folders').addEventListener('click',()=>{const show=byId('archive-browser').classList.toggle('show-folders');byId('toggle-folders').setAttribute('aria-expanded',String(show));});
byId('direct-preview').addEventListener('click',()=>{void openPreview(null);});
if(/^[A-Za-z0-9_-]{43}$/.test(token)){
  form.elements.token.value=token;
  form.addEventListener('submit',()=>{requested=true;status.textContent=format==='zip'?'Подготавливаем архив для скачивания…':'Файл подготавливается. Если скачивание не началось, нажмите кнопку ещё раз или откройте ссылку во внешнем браузере.';});
  byId('refresh-list').addEventListener('click',()=>{void loadArchive();});
  async function start(){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3000);
    try{
      const response=await post('/api/order-download/metadata',controller.signal);
      if(response.status===404){invalidLink();return;}
      if(response.ok){
        const info=await response.json();
        if((info.format==='pdf'||info.format==='zip')&&typeof info.filename==='string'&&Number.isFinite(info.expiresAt)&&info.expiresAt>Date.now()){
          format=info.format;currentFilename=info.filename;
          byId('filename').textContent=info.filename;
          byId('file-type').textContent=format==='pdf'?'PDF · Техническое задание':'ZIP · Архив файлов для печати';
          byId('file-icon').dataset.format=format;byId('file-extension').textContent=format.toUpperCase();
          byId('expiry-date').textContent='Доступно до '+new Intl.DateTimeFormat('ru-RU',{dateStyle:'long',timeStyle:'short'}).format(new Date(info.expiresAt));
        }
      }
    }catch{}finally{clearTimeout(timeout);}
    submit.disabled=false;
    if(format==='zip'){
      document.body.classList.add('explorer-page');document.querySelector('.delivery').classList.add('archive-mode');
      byId('heading').textContent='Файлы для печати';byId('lead').textContent='Просматривайте документы и изображения, скачивайте файлы или весь архив.';
      byId('submit-label').textContent='Скачать архивом';byId('archive-browser').hidden=false;status.textContent='Архив доступен без входа в аккаунт.';
      void loadArchive();
    }else if(format==='pdf'){
      byId('direct-preview').hidden=false;if(!requested)submitForm(form);
    }else{
      byId('file-type').textContent='Документ для производства';status.textContent='Не удалось проверить тип файла. Можно скачать его напрямую или обновить страницу, чтобы открыть список папок.';
    }
  }
  void start();
}else invalidLink();
`;
