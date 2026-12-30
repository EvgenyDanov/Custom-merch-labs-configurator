import type { MultiOrderItemSummary, Order, OrderStatus, Piece, Pricing, Product, TelegramSettings } from '../../shared/types';
import './multiOrderAdmin.css';
import { sewingLabel, optionVisualProblems, optionVisual } from '../../shared/productOptions';
import { bundledPrintSubtotal } from '../../shared/multiOrder';
import { MAX_MESH_LABEL_LENGTH, meshDisplayName, normalizedMeshLabel } from '../../shared/meshDisplayName';
import { DTF_NAME } from '../../shared/dtf';
import { isSleeve, sleeveAxis } from '../../shared/sizing';
import { productGrid } from './productGrid';
import { isApparel, sizeMode } from '../../shared/productMode';
import { productConfigEditor, productModeLabel } from './productConfigEditor';
import { dtfEditor } from './dtfEditor';
import { telegramProfile } from '../../shared/contact';
import { ApiError, api, download, h, setAdminToken, uuid } from './api';
import { Preview3D, type MeshInfo, type ModelReport } from './preview3d';
import { layoutEditor } from './layoutEditor';
import { limits, parseNotice, type Notice } from '../../shared/notice';
import { showNotice } from './notice';
import { watchBranding } from './branding';
import { renderBrandingSettings } from './brandingSettings';
import { renderPrintSafeZoneSettings } from './printSafeZoneSettings';
import { renderLighting3DSettings } from './lighting3dSettings';
import { DEFAULT_LIGHTING_3D, normalizeLighting3D } from '../../shared/lighting3d';
import { renderMetrikaSettings } from './metrikaSettings';
import { transferView } from './transfer';
import { seoView } from './seo';
import { portView } from './port';
import { updatesView } from './updates';
import { textileEditor } from './textileEditor';
import { enableProductOrder } from './productOrder';
import { proxyView } from './telegramProxy';
import { fontSettingsView } from './fontSettings';
import { supplierPaletteSettingsView } from './supplierPaletteSettings';
import { supplierColorLabel } from '../../shared/supplierPalettes';

type AdminProduct = Product & { dirty: boolean; problems: string[] };
type PatternInfo = { id: string; originalName: string; createdAt: string; pieceCount: number };
type PatternFull = PatternInfo & { mmPerUnit: number; warnings: string[]; pieces: Array<{ name: string; contour: Array<[number, number]>; width: number; height: number }> };

const root = document.getElementById('root')!;
const TOKEN_KEY = 'labs-admin-token';
let tab: 'products' | 'pricing' | 'orders' | 'settings' = 'products';
let preview: Preview3D | null = null;
let lightingConfig={...DEFAULT_LIGHTING_3D};

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Что-то пошло не так.');
const fmtDate = (s: string) => new Date(s).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const rub = (n: number) => `${n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;

function toast(text: string, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3000);
}

function errorBlock(e: unknown): HTMLElement {
  const d = e instanceof ApiError ? e.details : [];
  return h('div', { class: 'err', role: 'alert' }, msg(e), ...(d.length ? [h('ul', {}, ...d.map((x) => h('li', {}, x)))] : []));
}

function field(label: string, input: HTMLElement) {
  return h('label', { class: 'f' }, h('span', {}, label), input);
}
function numInput(value: number, on: (v: number) => void, opts: { step?: number; min?: number; max?: number; label?: string } = {}) {
  const i = h('input', { type: 'number', value: String(value), step: opts.step ?? 1, min: opts.min, max: opts.max, 'aria-label': opts.label });
  i.addEventListener('input', () => {
    const v = Number(i.value);
    if (i.value !== '' && Number.isFinite(v)) on(v);
  });
  return i;
}
function textInput(value: string, on: (v: string) => void, label?: string, max = 120) {
  const i = h('input', { type: 'text', value, maxLength: max, 'aria-label': label });
  i.addEventListener('input', () => on(i.value));
  return i;
}

// ================= вход =================
function loginView(error = '') {
  preview?.dispose();
  preview = null;
  const token = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Токен администратора' });
  const err = h('div', { class: 'err', role: 'alert' }, error);
  const form = h('form', { class: 'card', style: { maxWidth: '380px', margin: '12vh auto 0' }, onsubmit: async (e: Event) => {
    e.preventDefault();
    setAdminToken(token.value);
    try {
      await api('/api/admin/check', { admin: true });
      try { sessionStorage.setItem(TOKEN_KEY, token.value); } catch { /* вкладка запомнит токен только до перезагрузки */ }
      shell();
    } catch (ex) {
      err.textContent = msg(ex);
    }
  } }, h('h2', {}, 'Вход в админку'), field('Токен администратора', token), err, h('button', { class: 'primary', type: 'submit' }, 'Войти'));
  root.replaceChildren(form);
  token.focus();
}

// ================= каркас =================
function shell() {
  const names: Array<[typeof tab, string]> = [['products', 'Изделия'], ['pricing', 'Нанесения'], ['orders', 'Заявки'], ['settings', 'Настройки']];
  const nav = h('nav', { class: 'nav', 'aria-label': 'Разделы' }, ...names.map(([k, n]) => h('button', { 'aria-current': String(k === tab), onclick: () => { tab = k; shell(); } }, n)));
  const main = h('main', { id: 'main' });
  root.replaceChildren(h('header', {}, h('h1', { style: { fontSize: '18px' } }, 'Конструктор: админка'), nav, h('span', { class: 'grow' }), h('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Открыть конструктор'), h('button', { class: 'small', onclick: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ничего */ } setAdminToken(''); loginView(); } }, 'Выйти')), main);
  preview?.dispose();
  preview = null;
  if (tab === 'products') productsView(main);
  else if (tab === 'pricing') pricingView(main);
  else if (tab === 'settings') settingsView(main);
  else ordersView(main);
}

async function guarded(main: HTMLElement, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return loginView('Токен не подошёл или сеанс закончился.');
    main.replaceChildren(h('div', { class: 'card' }, errorBlock(e), h('button', { onclick: () => shell() }, 'Повторить')));
  }
}

/** Мини-контур детали для таблицы привязки. */
function pieceThumb(p: Piece | undefined) {
  const box = h('span', { class: 'pthumb' });
  if (p) box.append(contourSvg(p.contour, p.width, p.height));
  return box;
}

// ================= лекала =================
function contourSvg(contour: Array<[number, number]>, w: number, h_: number) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `${-w * 0.03} ${-h_ * 0.03} ${w * 1.06} ${h_ * 1.06}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M' + contour.map(([x, y]) => `${x} ${y}`).join('L') + 'Z');
  svg.append(path);
  return svg;
}

type Attach = (patternId:string, pieceIndexes:number[]) => Promise<void>;
function patternsView(main: HTMLElement, attach: Attach, generic=()=>false) {
  const file = h('input', { type: 'file', accept: '.svg,image/svg+xml', 'aria-label': 'Файл лекал SVG' });
  const out = h('div');
  const list = h('div');
  const unitPreset = h('select', { 'aria-label': 'Единицы чертежа в файле' },
    h('option', { value: '' }, 'определить по файлу'), h('option', { value: '1' }, 'миллиметры'), h('option', { value: '10' }, 'сантиметры'),
    h('option', { value: '25.4' }, 'дюймы'), h('option', { value: String(25.4 / 96) }, 'пиксели 96 dpi'), h('option', { value: String(25.4 / 72) }, 'пункты / пиксели 72 dpi (Illustrator)'));
  const manual = h('input', { type: 'number', step: 'any', min: 0, placeholder: 'свой масштаб', 'aria-label': 'Миллиметров в единице SVG' });

  /** Разбирает файл без сохранения и показывает детали с размерами в мм. */
  async function check(mmPerUnit?: number) {
    const f = file.files?.[0];
    if (!f) return toast('Выберите файл SVG.', true);
    const fd = new FormData();
    fd.append('file', f);
    const mmv = mmPerUnit ?? (manual.value ? Number(manual.value) : unitPreset.value ? Number(unitPreset.value) : undefined);
    if (mmv) fd.append('mmPerUnit', String(mmv));
    try {
      const r = await api<PatternFull>('/api/admin/patterns/preview', { method: 'POST', body: fd, admin: true });
      out.replaceChildren(previewCard(r));
    } catch (e) {
      out.replaceChildren(errorBlock(e));
    }
  }

  function previewCard(r: PatternFull) {
    const err = h('div');
    const rows = r.pieces.map((pc) => {
      const rw = h('input', { type: 'number', step: 'any', min: 1, placeholder: 'мм', 'aria-label': `Реальная ширина «${pc.name}», мм` });
      const rh = h('input', { type: 'number', step: 'any', min: 1, placeholder: 'мм', 'aria-label': `Реальная высота «${pc.name}», мм` });
      const apply = h('button', { class: 'small', onclick: () => {
        // Масштаб один на весь чертёж: по введённой ширине или высоте любой детали пересчитываются все.
        const factor = rw.value ? Number(rw.value) / pc.width : rh.value ? Number(rh.value) / pc.height : 0;
        if (!(factor > 0) || !Number.isFinite(factor)) return toast(generic()?'Введите реальную ширину или высоту зоны в мм.':'Введите реальную ширину или высоту детали в мм.', true);
        manual.value = '';
        check(r.mmPerUnit * factor);
      } }, 'Применить');
      return h('tr', {}, h('td', {}, h('b', {}, pc.name)), h('td', {}, `${Math.round(pc.width * 10) / 10} × ${Math.round(pc.height * 10) / 10} мм`), h('td', {}, rw), h('td', {}, rh), h('td', {}, apply));
    });
    return h('div', { class: 'card', style: { background: 'var(--panel-2)' } },
      h('h2', {}, `Проверьте размеры: ${generic()?'зон':'деталей'} ${r.pieces.length}, 1 единица SVG = ${Math.round(r.mmPerUnit * 10000) / 10000} мм`),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, generic()?'Сверьте размеры областей нанесения. Если они не совпадают, введите ширину или высоту любой зоны и нажмите «Применить». Масштаб единый, пропорции контуров сохраняются.':'Сверьте габариты с реальными. Если они не совпадают, введите настоящую ширину или высоту любой детали (например, перед футболки) и нажмите «Применить»: масштаб пересчитается для всего чертежа. Масштаб единый, пропорции деталей не искажаются.'),
      ...(r.warnings.length ? [h('ul', { class: 'warn small-t', style: { margin: 0 } }, ...r.warnings.map((w) => h('li', {}, w)))] : []),
      ...(!generic()&&(r as PatternFull & { hints?: Array<{ label: string; mmPerUnit: number; biggestMm: number }> }).hints?.length
        ? [h('div', { class: 'warn small-t' }, 'Размеры деталей выглядят неправдоподобно для одежды. Возможно, чертёж сохранён с другим разрешением или в других единицах: ', ...(r as PatternFull & { hints: Array<{ label: string; mmPerUnit: number; biggestMm: number }> }).hints.map((hnt) => h('button', { class: 'small', style: { marginRight: '6px' }, onclick: () => { manual.value = ''; check(hnt.mmPerUnit); } }, `${hnt.label} (самая большая деталь ≈ ${hnt.biggestMm} мм)`)))]
        : []),
      r.pieces.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...[generic()?'Зона':'Деталь', 'Сейчас', 'Реальная ширина', 'Реальная высота', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))) : null,
      h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'primary', disabled: !r.pieces.length, onclick: async () => {
        const f = file.files?.[0];
        if (!f) return;
        const fd = new FormData();
        fd.append('file', f);
        fd.append('mmPerUnit', String(r.mmPerUnit));
        try {
          const p = await api<PatternFull>('/api/admin/patterns', { method: 'POST', body: fd, admin: true });
          out.replaceChildren(patternCard(p,attach,generic()));
          file.value = '';
          loadList();
        } catch (e) {
          err.replaceChildren(errorBlock(e));
        }
      } }, generic()?'Сохранить SVG с этими размерами':'Сохранить лекало с этими размерами')),
      err);
  }

  const uploadTitle=h('h2');
  const uploadHint=h('p',{class:'muted small-t',style:{margin:0}});
  function refreshLabels(){
    uploadTitle.textContent=generic()?'Загрузить зоны нанесения (SVG)':'Загрузить лекала (SVG)';
    uploadHint.textContent=generic()?'Каждая замкнутая фигура верхнего уровня станет зоной нанесения. Имя берётся из id или названия слоя. Укажите правильный масштаб SVG, чтобы получить производственные миллиметры.':'Каждая замкнутая фигура верхнего уровня станет деталью. Имя берётся из id или названия слоя («Перед», «Спинка», «Рукав левый»). Сначала файл разбирается без сохранения: вы увидите реальные размеры деталей и сможете их поправить.';
    file.setAttribute('aria-label',generic()?'Файл зон нанесения SVG':'Файл лекал SVG');
    const heading=list.querySelector('h2');
    if(heading)heading.textContent=generic()?'Загруженные контуры SVG':'Загруженные лекала';
    out.replaceChildren();
  }
  const upload=h('div',{class:'card'},uploadTitle,uploadHint,
    h('div', { class: 'row' }, file, h('button', { class: 'primary', onclick: () => check() }, 'Проверить размеры')),
    h('div', { class: 'grid2' }, field('Единицы чертежа в файле', unitPreset), field('или мм в одной единице SVG', manual)),
    out);
  main.replaceChildren(upload, list);

  async function loadList() {
    await guarded(main, async () => {
      const ps = await api<PatternInfo[]>('/api/admin/patterns', { admin: true });
      list.replaceChildren(h('div', { class: 'card' }, h('h2', {}, generic()?'Загруженные контуры SVG':'Загруженные лекала'), ps.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Файл'), h('th', {}, 'Деталей'), h('th', {}, 'Загружено'), h('th', {}))), h('tbody', {}, ...ps.map((p) => h('tr', {}, h('td', {}, p.originalName), h('td', {}, String(p.pieceCount)), h('td', {}, fmtDate(p.createdAt)), h('td', {}, h('button', { class: 'small', onclick: async () => { try { out.replaceChildren(patternCard(await api<PatternFull>(`/api/admin/patterns/${p.id}`, { admin: true }),attach,generic())); out.scrollIntoView({ behavior: 'smooth' }); } catch (e) { toast(msg(e), true); } } }, 'Выбрать')))))) : h('div', { class: 'muted' }, 'Пока ничего не загружено.')));
    });
  }
  refreshLabels();
  loadList();
  return refreshLabels;
}

function patternCard(p: PatternFull, attach: Attach, generic=false) {
  const checks: HTMLInputElement[] = [];
  const err = h('div');
  return h('div', { class: 'card', style: { background: 'var(--panel-2)' } },
    h('h2', {}, `Найдено ${generic?'зон':'деталей'}: ${p.pieces.length}, масштаб ${p.mmPerUnit} мм на единицу`),
    ...(p.warnings.length ? [h('ul', { class: 'warn small-t', style: { margin: 0 } }, ...p.warnings.map((w) => h('li', {}, w)))] : []),
    h('div', { class: 'pieces-pick' }, ...p.pieces.map((pc, i) => {
      const c = h('input', { type: 'checkbox', checked: true, 'aria-label': pc.name });
      checks[i] = c;
      return h('label', { class: 'piece-card' }, contourSvg(pc.contour, pc.width, pc.height), h('span', { class: 'row' }, c, h('b', {}, pc.name)), h('span', { class: 'muted small-t' }, `${Math.round(pc.width)} × ${Math.round(pc.height)} мм`));
    })),
    h('div', { class: 'row' }, h('button', { class: 'primary', style: { alignSelf: 'end' }, onclick: async () => {
      const idx = checks.map((c, i) => (c.checked ? i : -1)).filter((i) => i >= 0);
      try {
        await attach(p.id,idx);
      } catch (e) {
        err.replaceChildren(errorBlock(e));
      }
    } }, 'Применить к изделию и сохранить черновик')),
    err);
}

// ================= изделия =================
function productsView(main: HTMLElement) {
  guarded(main, async () => {
    const list = await api<(AdminProduct & {isDefault:boolean})[]>('/api/admin/products', { admin: true });
    const published=list.filter(p=>p.status==='published');
    const initial=h('select',{'aria-label':'Изделие по умолчанию',disabled:!published.length},
      h('option',{value:''},published.length?'Первое в списке':'Нет опубликованных изделий'),
      ...published.map(p=>h('option',{value:p.id,selected:p.isDefault},p.name)));
    let saved=initial.value;
    initial.onchange=async()=>{
      initial.disabled=true;
      try {
        await api('/api/admin/default-product',{method:'PUT',admin:true,json:{id:initial.value}});
        saved=initial.value;
        toast('Изделие по умолчанию сохранено');
      } catch(e) { initial.value=saved; toast(msg(e),true); }
      finally { initial.disabled=false; }
    };
    const add = h('button',{class:'primary',onclick:()=>guarded(main,async()=>{
      add.disabled = true;
      const pricing = await api<Pricing>('/api/admin/pricing',{admin:true});
      productEditor(main,{id:'',name:'',patternId:'',status:'draft',version:0,dirty:false,problems:[],pieces:[],
        techniques:[DTF_NAME],fabric:pricing.fabrics[0]?.name ?? '',sizes:[{name:'M',scale:1}],
        colors:[{name:'Белый',hex:'#ffffff',dark:false},{name:'Чёрный',hex:'#1a1a1a',dark:true}],
        createdAt:'',updatedAt:''},pricing);
    })},'＋ Добавить изделие');
    const thumbs = new IntersectionObserver(entries=>{
      for (const {target,isIntersecting} of entries) if (isIntersecting) {
        thumbs.unobserve(target);
        api<{src:string}>('/api/admin/products/'+target.getAttribute('data-product')+'/thumbnail',{admin:true})
          .then(({src})=>target.replaceChildren(h('img',{src,width:96,height:96,alt:'Вид спереди',style:{objectFit:'contain'}}))).catch(()=>{});
      }
    });
    main.replaceChildren(h('div',{class:'card'},
      h('div',{class:'row',style:{flexWrap:'wrap',gap:'16px'}},h('h2',{class:'grow'},'Изделия · '+list.length),
        h('label',{class:'f',style:{width:'260px',maxWidth:'100%'}},h('span',{},'Изделие по умолчанию'),initial),add),
      ...list.map(p=>{
        const thumb = h('div',{'data-product':p.id,style:{width:'104px',display:'grid',placeItems:'center'}},
          p.pieces.length ? pieceThumb(p.pieces.find(x=>x.side==='front') ?? p.pieces[0]) : '—');
        if (p.glbUrl) thumbs.observe(thumb);
        return h('div',{class:'row catalog-item','data-id':p.id,style:{padding:'12px 0',borderTop:'1px solid var(--line)',flexWrap:'wrap'}},thumb,
          h('div',{class:'grow',style:{flexBasis:'180px'}},h('h3',{},p.name),
            h('div',{class:'muted small-t'},[p.kind,!isApparel(p)?productModeLabel(p):'',sizeMode(p)==='fixed'?'':p.sizes.map(s=>s.name).join(' · ')].filter(Boolean).join(' / ')),
            h('div',{class:p.status==='published'?'ok':'muted'},p.status==='published'?'Опубликовано · v'+p.version+(p.dirty?' · есть правки':''):'Черновик')),
          h('button',{onclick:()=>openProduct(p.id)},'Редактировать'));
      }), !list.length && h('p',{class:'muted'},'Добавьте первое изделие. Лекала и модель можно загрузить позже.')));
    if (list.length>1) enableProductOrder(main,initial,toast);
  });
}

async function openProduct(id: string) {
  const main = document.getElementById('main')!;
  await guarded(main, async () => {
    const [p, pricing] = await Promise.all([api<AdminProduct>(`/api/admin/products/${id}`, { admin: true }), api<Pricing>('/api/admin/pricing', { admin: true })]);
    productEditor(main, p, pricing);
  });
}

function productEditor(main: HTMLElement, ed: AdminProduct, pricing: Pricing, initialSelection?: string, initialMode=0) {
  preview?.dispose();
  preview = null;
  let cur = ed.pieces.find(p=>p.id===initialSelection)?.id ?? ed.pieces[0]?.id ?? '';
  const status = h('div');
  let redraw3d = 0;
  const update3d = () => {
    clearTimeout(redraw3d);
    redraw3d = window.setTimeout(() => preview?.setProduct(ed, true), 120);
  };

  const piece = () => ed.pieces.find((p) => p.id === cur)!;
  const apparel = () => isApparel(ed);
  const layout = ed.pieces.length ? layoutEditor(ed, selectPiece) : null;

  // --- общие свойства ---
  const configuration=productConfigEditor(ed,refreshProductMode,()=>refreshMeshes());
  const fabricField=field('Ткань', (() => {
    const s = h('select', { 'aria-label':'Ткань' }, ...pricing.fabrics.map(f=>h('option',{value:f.name,selected:f.name===ed.fabric},f.name)));
    s.addEventListener('change',()=>ed.fabric=s.value);
    return s;
  })());
  const description=h('textarea',{value:ed.description??'',rows:3,maxLength:1000,
    oninput:(e:Event)=>ed.description=(e.target as HTMLTextAreaElement).value});
  const general = h('div', { class: 'card' },
    h('h2', {}, ed.id ? 'Изделие' : 'Новое изделие'),
    field('Категория изделия',h('input',{type:'text',value:ed.kind ?? '',placeholder:'Например, худи, шоппер или кружка',maxLength:60,oninput:(e:Event)=>ed.kind=(e.target as HTMLInputElement).value})),
    field('Название', textInput(ed.name, (v) => (ed.name = v), 'Название')),
    configuration.panel,
    fabricField,
    field('Описание бланка для ТЗ',description),
    // Загрузка пользовательской 3D-модели
    h('div', { class: 'field' },
      h('span', {}, '3D-модель (GLB)'),
      h('div', { class: 'row', style: { marginTop: '4px' } },
        (() => {
          const fileInput = h('input', { type: 'file', accept: '.glb', 'aria-label': 'GLB файл' });
          const status = h('span', { class: 'muted small-t', style: { marginLeft: '8px' } }, ed.glbUrl ? `Загружено: ${ed.glbUrl}` : 'Не загружено');
          const btn = h('button', { class: 'small', onclick: async () => {
            const file = fileInput.files?.[0];
            if (!file) return toast('Выберите GLB файл.', true);
            status.textContent = 'Загрузка...';
            const fd = new FormData();
            fd.append('file', file);
            try {
              const res = await api<{ url: string }>('/api/uploads/glb', { method: 'POST', body: fd, admin: true });
              ed.glbUrl = res.url;
              ed.meshTextiles=[];
              material.setMeshes([]);
              ed.glbBindings = [];
              refreshMeshes();
              report = null;
              activeMesh = null;
              renderBindings();
              status.textContent = `Загружено: ${res.url}`;
              status.style.color = 'var(--ok)';
              toast('GLB загружен. Проверьте привязку мешей ниже и сохраните изделие.');
              if (!ed.pieces.length) return;
              renderPiece();
              preview?.setProduct(ed);
              if (apparel()) await autoMatch(false);
            } catch (e) {
              status.textContent = 'Ошибка загрузки';
              status.style.color = 'var(--danger)';
              toast(msg(e), true);
            }
          } }, 'Загрузить GLB');
          return h('div', {}, fileInput, btn, status);
        })()),
    ));

  // --- размеры ---
  const {sizesBox,ratesBox,validateGrid,refreshGrid,refreshMode,refreshMeshes} = productGrid(ed,(option,hot,colorwayId)=>{
    if(!preview){toast('Сначала загрузите модель и настройте зоны нанесения.',true);return;}
    const problem=optionVisualProblems({...ed,options:[option]})[0];
    if(problem){toast(problem,true);return;}
    preview.setOption(option.id,colorwayId);
    preview.setColor(optionVisual(ed,option.id,colorwayId)?.fixedColor??option.colors[0]?.hex??'#ffffff');
    preview.setHeatPreview(hot);
    view3d.scrollIntoView({block:'center',behavior:'smooth'});
  });

  // --- детали ---
  const pieceBox = h('div', { class: 'card' });
  const view2d = h('div', { class: 'view' });
  const view3d = h('div', { class: 'view v3' });
  const fieldsBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  const pieceTabs = h('div', {class:'chips'});
  const pieceTitle=h('h2');
  const modelHint=h('div',{class:'small-t muted',style:{textAlign:'center'}});
  const caption = h('div',{class:'mesh-caption small-t','aria-live':'polite'});
  const tools = h('div',{class:'nav'});
  const bindBox = h('div',{class:'binding-panel'});
  let flash=0;
  const material=textileEditor(ed,()=>{if(material.panel.isConnected) preview?.updateTextile();},key=>{
    clearTimeout(flash);
    const model=preview;
    model?.highlightMeshes(key?[key]:[]);
    flash=window.setTimeout(()=>{if(mode===3&&model===preview)model?.highlightMeshes([]);},450);
  });
  const modes = ['Расстановка лекал','Параметры детали','Привязка к 3D','Материал'];
  let mode = initialMode;
  let activeMesh: string | null = null;
  let calibration = false;
  const modeButtons = modes.map((name,i)=>h('button',{class:'small',onclick:()=>switchMode(i)},name));
  tools.append(...modeButtons);

  function switchMode(i: number) {
    clearTimeout(flash);
    mode = i;
    modeButtons.forEach((b,j)=>b.setAttribute('aria-current',String(i===j)));
    layout?.panel.classList.toggle('hidden',i!==0);
    view2d.classList.toggle('hidden',i!==1);
    fieldsBox.classList.toggle('hidden',i!==1);
    bindBox.classList.toggle('hidden',i!==2);
    material.panel.classList.toggle('hidden',i!==3);
    pieceTabs.classList.toggle('hidden',i===3);
    if (i===3 && apparel()) preview?.setColor('#859994');
    else preview?.setColor('#ffffff');
    preview?.setCalibration(i===2 && calibration);
    activeMesh = null;
    if (i===2) renderBindings();
    highlightSelection();
  }

  function selectPiece(id: string) {
    cur = id;
    activeMesh = null;
    renderPiece();
    revealMesh();
  }

  function updateTabs() {
    pieceTabs.replaceChildren(...ed.pieces.map(p=>h('button',{class:'chip',
      'aria-pressed':String(cur===p.id),onclick:()=>selectPiece(p.id)},p.name)));
  }

  function focusMesh(m:MeshInfo) {
    activeMesh = m.key;
    const b=m.binding;
    if (b.role==='print' && b.pieceId && ed.pieces.some(p=>p.id===b.pieceId) && cur!==b.pieceId) {
      cur = b.pieceId;
      renderPiece();
    } else highlightSelection();
  }

  function revealMesh() {
    if (mode!==2) return;
    const row=bindBox.querySelector<HTMLElement>('.mesh-row.selected');
    const list=row?.parentElement;
    if (!row || !list) return;
    const offset=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
    if (offset<0 || offset+row.offsetHeight>list.clientHeight)
      list.scrollTop+=offset-(list.clientHeight-row.offsetHeight)/2;
  }

  function highlightSelection() {
    if (mode===3) {
      preview?.highlightMeshes([]);
      caption.textContent=apparel()?'Нейтральный цвет для просмотра фактуры. Приблизьте модель колёсиком.':'Просмотр исходного материала и фактуры модели.';
      return;
    }
    const meshes = report?.meshes ?? [];
    const selected = meshes.filter(m=>activeMesh !== null ? m.key===activeMesh :
      m.binding.role==='print' && m.binding.pieceId===cur);
    const visible = selected.filter(m=>m.binding.role!=='hidden').map(m=>m.key);
    const grid = mode===2 && calibration;
    preview?.highlightMeshes(grid ? [] : visible);
    caption.textContent = !report ? '' : grid ? 'Калибровка · красная полоса сверху детали' :
      visible.length ? 'Подсвечено · '+selected.map(m=>meshDisplayName(ed,m.key)).join(', ') :
      selected.length ? 'Эта часть модели скрыта' : apparel()?'У лекала нет привязки к 3D':'У зоны нет привязки к 3D';
    bindBox.querySelectorAll<HTMLElement>('[data-mesh]').forEach(row=>{
      row.classList.toggle('selected',selected.some(m=>m.key===row.dataset.mesh));
    });
  }

  /** Числовое поле, которое применяется по Enter или уходу из поля (а не на каждый символ). */
  function commitNum(value: number, on: (v: number) => void, label: string) {
    const i = h('input', { type: 'number', min: 1, step: 0.5, value: String(Math.round(value * 10) / 10), 'aria-label': label });
    i.addEventListener('change', () => { const v = Number(i.value); if (v > 0 && Math.abs(v - value) > 0.05) on(v); });
    return i;
  }

  function renderPiece() {
    refreshGrid();
    const pc = piece();
    layout?.select(cur);
    updateTabs();
    drawPieceSchema(pc);
    renderFields(pc);
    highlightSelection();
    if (preview || !layout) return;
    pieceBox.append(
      h('header',{},pieceTitle,tools),
      pieceTabs,
      h('div',{class:'pe'},
        h('div',{class:'piece-work'},layout.panel,view2d,bindBox,material.panel),
        h('div',{class:'piece-model'},view3d,caption,modelHint)),
      fieldsBox);
    switchMode(mode);
    preview = new Preview3D(view3d);
    preview.setLighting(lightingConfig);
    preview.enableMeshSelection(key=>{
      if (mode===3) {material.select(key);return;}
      const mesh=report?.meshes.find(m=>m.key===key);
      if (!mesh) return;
      if (mesh.binding.role!=='print' && mode!==2) switchMode(2);
      focusMesh(mesh);
      revealMesh();
    });
    preview.onModelLoaded = (r) => {
      report = r;
      material.setMeshes(r.meshes);
      // Автоопределённые роли сохраняем в изделии, чтобы они не менялись при смене имён и публиковались как есть.
      if (!ed.glbBindings?.length) ed.glbBindings = r.meshes.map((m) => ({ ...m.binding }));
      if(!apparel())refreshMeshes();
      renderBindings();
    };
    preview.setProduct(ed);
  }

  function renderFields(pc: Piece) {
    const sides: Array<[Piece['side'], string]> = [['front', 'Перед'], ['back', 'Спина'], ['left', apparel()?'Левый рукав':'Левая сторона'], ['right', apparel()?'Правый рукав':'Правая сторона'], ['other', apparel()?'Другое':'Произвольная зона']];
    const side = h('select', { 'aria-label': 'Сторона' }, ...sides.map(([v, n]) => h('option', { value: v, selected: v === pc.side }, n)));
    side.addEventListener('change', () => { pc.side = side.value as Piece['side']; layout?.refresh(); refreshGrid(); renderFields(pc); });
    fieldsBox.replaceChildren(
      h('div', { class:'grid2' }, field(apparel()?'Название детали':'Название зоны', textInput(pc.name,v=>{pc.name=v;updateTabs();layout?.refresh();refreshGrid();},apparel()?'Название детали':'Название зоны',80)),field('Сторона',side)),
      ...(apparel() && isSleeve(pc) ? [field('Направление длины рукава C на исходной детали',h('select',{
        onchange:(e:Event)=>{
          pc.sleeveAxis=((e.target as HTMLSelectElement).value || undefined) as Piece['sleeveAxis'];
          refreshGrid();
        }},
        h('option',{value:''},'Авто · '+(sleeveAxis({...pc,sleeveAxis:undefined},ed.sizes.find(s=>s.name===ed.baseSize)?.sleeveCm)==='x'?'по ширине':'по высоте')),
        h('option',{value:'x',selected:pc.sleeveAxis==='x'},'По ширине детали'),
        h('option',{value:'y',selected:pc.sleeveAxis==='y'},'По высоте детали')))] : []),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => duplicate(pc, false) }, '⧉ Дублировать'),
        h('button', { class:'small', title:apparel()?'Левый рукав → правый: контур и линии отражаются':'Отразить контур зоны', onclick:()=>duplicate(pc,true)},'⇋ Зеркальная копия'),
        h('button', {class:'small danger',disabled:apparel() && ed.pieces.length<=1,onclick:()=>removePiece(pc)}, apparel()?'✕ Удалить деталь':'✕ Удалить зону')),
      h('h3', {}, apparel()?'Реальный размер детали':'Реальный размер области нанесения'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, apparel()?'Потяните синий квадрат в правом нижнем углу схемы или введите размер: пропорции сохраняются, линии пересчитываются.':'Вводите ширину и высоту зоны отдельно, либо потяните угол для пропорционального масштабирования. Изменение размера зоны не изменяет габариты изделия.'),
      h('div', { class: 'grid2' },
        field('Ширина, мм', commitNum(pc.width,v=>apparel()?resizePiece(pc.id,v/pc.width):resizeZone(pc,v,pc.height), apparel()?'Ширина детали, мм':'Ширина зоны, мм')),
        field('Высота, мм', commitNum(pc.height,v=>apparel()?resizePiece(pc.id,v/pc.height):resizeZone(pc,pc.width,v), apparel()?'Высота детали, мм':'Высота зоны, мм'))),
      ...(apparel() ? [h('h3', {}, 'Контрольные линии для размерных отступов'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Линии центра детали и горловины задаются прямо на схеме: добавьте и перетащите. Центральная линия прилипает к середине детали. От них клиент видит отступы принта.'),
      h('div', { class: 'row' },
        pc.centerlineX === undefined
          ? h('button', { class: 'small', onclick: () => { pc.centerlineX = Math.round(pc.width) / 2; drawPieceSchema(pc); renderFields(pc); } }, '＋ Центральная линия')
          : h('button', { class: 'small', onclick: () => { pc.centerlineX = undefined; drawPieceSchema(pc); renderFields(pc); } }, '✕ Убрать центральную линию'),
        pc.necklineY === undefined
          ? h('button', { class: 'small', onclick: () => { pc.necklineY = Math.round(pc.height * 0.12 * 2) / 2; drawPieceSchema(pc); renderFields(pc); } }, '＋ Линия горловины')
          : h('button', { class: 'small', onclick: () => { pc.necklineY = undefined; drawPieceSchema(pc); renderFields(pc); } }, '✕ Убрать линию горловины'))] : []),
      h('h3', {}, 'Печать'),
      h('label', { class: 'row' }, (() => { const c = h('input', { type: 'checkbox', checked: pc.printable !== false, 'aria-label': 'Печать разрешена' }); c.addEventListener('change', () => { pc.printable = c.checked ? undefined : false; update3d(); }); return c; })(), apparel()?'На деталь можно ставить принты':'Печать разрешена в этой зоне'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, apparel()?'Зон печати нет: клиент свободно ставит принт в любое место детали. Отключите печать для кантов и других деталей, которые не печатают.':'Границы контура — допустимая область нанесения; дополнительный отступ задан в общих настройках изделия. Габариты изделия настраиваются отдельно.'));
  }

  /** Схема детали: зоны, линии центра и горловины двигаются мышью/пальцем, размеры видны стрелками, за угол детали меняется масштаб. */
  function drawPieceSchema(pc: Piece) {
    const ns = 'http://www.w3.org/2000/svg';
    const W = pc.width, H = pc.height, m = Math.max(W, H);
    const pad = m * 0.14;
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'zone-svg');
    svg.setAttribute('viewBox', `${-pad * 0.55} ${-pad * 0.6} ${W + pad * 1.6} ${H + pad * 1.7}`);
    const mk = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, cls = '') => {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (cls) el.setAttribute('class', cls);
      return el;
    };
    const fs = m * 0.032;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const toMm = (e: PointerEvent) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const r = pt.matrixTransform(svg.getScreenCTM()!.inverse()); return [r.x, r.y] as const; };
    /** Универсальное перетаскивание элемента: onMove(dx, dy) в мм, onEnd после отпускания. */
    const drag = (el: Element, onStart: () => void, onMove: (dx: number, dy: number, x: number, y: number) => void, onEnd: () => void) => {
      el.addEventListener('pointerdown', (ev) => {
        const e = ev as PointerEvent;
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        onStart();
        const [sx, sy] = toMm(e);
        const move = (mv: Event) => { const [x, y] = toMm(mv as PointerEvent); onMove(x - sx, y - sy, x, y); };
        const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); onEnd(); };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
    };

    // Всё, что масштабируется за угол, лежит в одной группе.
    const inner = mk('g');
    inner.append(mk('path', { d: 'M' + pc.contour.map(([x, y]) => `${x} ${y}`).join('L') + 'Z' }, 'contour'));
    svg.append(inner);

    // --- размерные стрелки габарита ---
    const dimW = mk('g', {}, 'dim'), dimH = mk('g', {}, 'dim');
    const tW = mk('text', { 'font-size': fs, 'text-anchor': 'middle' }, 'dim-t'), tH = mk('text', { 'font-size': fs, 'text-anchor': 'middle' }, 'dim-t');
    const setDims = (f: number) => {
      const yd = H * f + pad * 0.34, xd = W * f + pad * 0.34, k = fs * 0.5;
      dimW.replaceChildren(mk('line', { x1: 0, y1: yd, x2: W * f, y2: yd }), mk('polyline', { points: `${k},${yd - k * 0.6} 0,${yd} ${k},${yd + k * 0.6}` }), mk('polyline', { points: `${W * f - k},${yd - k * 0.6} ${W * f},${yd} ${W * f - k},${yd + k * 0.6}` }));
      dimH.replaceChildren(mk('line', { x1: xd, y1: 0, x2: xd, y2: H * f }), mk('polyline', { points: `${xd - k * 0.6},${k} ${xd},0 ${xd + k * 0.6},${k}` }), mk('polyline', { points: `${xd - k * 0.6},${H * f - k} ${xd},${H * f} ${xd + k * 0.6},${H * f - k}` }));
      tW.setAttribute('x', String((W * f) / 2)); tW.setAttribute('y', String(yd + fs * 1.15)); tW.textContent = `${Math.round(W * f * 10) / 10} мм`;
      tH.setAttribute('x', String(0)); tH.setAttribute('y', String(0)); tH.textContent = `${Math.round(H * f * 10) / 10} мм`;
      tH.setAttribute('transform', `translate(${xd + fs * 1.2} ${(H * f) / 2}) rotate(-90)`);
    };
    setDims(1);
    svg.append(dimW, dimH, tW, tH);

    // --- контрольные линии: тянутся мышью, у центра есть прилипание к середине детали ---
    const cap = (txt: string) => { const t = mk('text', { 'font-size': fs }, 'ctl-t'); t.textContent = txt; return t; };
    if (apparel() && pc.centerlineX !== undefined) {
      const line = mk('line', {}, 'ctl'), hit = mk('line', {}, 'hit'), knob = mk('circle', { r: m * 0.02 }, 'knob'), t = cap('');
      const set = () => {
        const x = pc.centerlineX!;
        for (const el of [line, hit]) { el.setAttribute('x1', String(x)); el.setAttribute('x2', String(x)); el.setAttribute('y1', String(-pad * 0.35)); el.setAttribute('y2', String(H)); }
        knob.setAttribute('cx', String(x)); knob.setAttribute('cy', String(-pad * 0.35));
        t.setAttribute('x', String(x + fs * 0.6)); t.setAttribute('y', String(-pad * 0.35 + fs * 0.3));
        t.textContent = `центр ${Math.round(x * 10) / 10} мм`;
      };
      set();
      let x0 = 0;
      const mv = (dx: number) => { let x = clamp(x0 + dx, 0, W); if (Math.abs(x - W / 2) < W * 0.015) x = W / 2; pc.centerlineX = Math.round(x * 2) / 2; set(); };
      for (const el of [hit, knob]) drag(el, () => { x0 = pc.centerlineX!; }, (dx) => mv(dx), () => renderFields(pc));
      inner.append(hit, line, knob, t);
    }
    if (apparel() && pc.necklineY !== undefined) {
      const line = mk('line', {}, 'ctl'), hit = mk('line', {}, 'hit'), knob = mk('circle', { r: m * 0.02 }, 'knob'), t = cap('');
      const set = () => {
        const y = pc.necklineY!;
        for (const el of [line, hit]) { el.setAttribute('y1', String(y)); el.setAttribute('y2', String(y)); el.setAttribute('x1', String(-pad * 0.35)); el.setAttribute('x2', String(W)); }
        knob.setAttribute('cx', String(-pad * 0.35)); knob.setAttribute('cy', String(y));
        t.setAttribute('x', String(W * 0.02)); t.setAttribute('y', String(y - fs * 0.35));
        t.textContent = `горловина ${Math.round(y * 10) / 10} мм от верха`;
      };
      set();
      let y0 = 0;
      for (const el of [hit, knob]) drag(el, () => { y0 = pc.necklineY!; }, (_dx, dy) => { pc.necklineY = Math.round(clamp(y0 + dy, 0, H) * 2) / 2; set(); }, () => renderFields(pc));
      inner.append(hit, line, knob, t);
    }

    // --- масштаб всей детали: тянем за правый нижний угол ---
    const corner = mk('rect', { width: m * 0.035, height: m * 0.035, x: W - m * 0.0175, y: H - m * 0.0175 }, 'scale-h');
    const title = mk('title'); title.textContent = 'Потяните, чтобы изменить реальный размер детали (пропорции сохраняются)';
    corner.append(title);
    let f = 1;
    drag(corner, () => { f = 1; }, (_dx, _dy, x, y) => {
      f = clamp((x * W + y * H) / (W * W + H * H), 0.1, 5);
      inner.setAttribute('transform', `scale(${f})`);
      setDims(f);
    }, () => {
      inner.removeAttribute('transform');
      setDims(1);
      if (Math.abs(f - 1) > 0.005) resizePiece(pc.id, f);
    });
    svg.append(corner);
    view2d.replaceChildren(svg);
  }

  // --- операции над деталями: всё сохраняется на сервере, затем детали обновляются из ответа ---
  function applyServerPieces(p: AdminProduct, select?: string) {
    ed.pieces = p.pieces;
    ed.glbBindings=p.glbBindings;
    layout?.reset();
    ed.updatedAt = p.updatedAt;
    if (select) { cur = select; activeMesh = null; }
    if (!ed.pieces.some((x) => x.id === cur)) cur = ed.pieces[0]?.id ?? '';
    renderPiece();
    renderBindings();
    update3d();
  }
  async function pieceOp(fn: () => Promise<AdminProduct>, select?: (p: AdminProduct) => string | undefined) {
    try {
      await save();
      const p = await fn();
      applyServerPieces(p, select?.(p));
    } catch (e) {
      toast(msg(e), true);
    }
  }
  const resizePiece = (id: string, factor: number) => pieceOp(() => api<AdminProduct>(`/api/admin/products/${ed.id}/pieces/${id}/resize`, { method: 'POST', admin: true, json: { factor } }));
  const resizeZone=(pc:Piece,widthMm:number,heightMm:number)=>{
    if(widthMm<1||widthMm>3000||heightMm<1||heightMm>3000)return toast('Размеры области нанесения: от 1 до 3000 мм.',true);
    return pieceOp(()=>api<AdminProduct>(`/api/admin/products/${ed.id}/pieces/${pc.id}/resize`,{method:'POST',admin:true,json:{widthMm,heightMm}}));
  };
  const rescaleAll = (factor: number) => pieceOp(() => api<AdminProduct>(`/api/admin/products/${ed.id}/rescale`, { method: 'POST', admin: true, json: { factor } }));
  async function duplicate(pc: Piece, mirror: boolean) {
    const before = new Set(ed.pieces.map((x) => x.id));
    await pieceOp(() => api<AdminProduct>(`/api/admin/products/${ed.id}/pieces/${pc.id}/duplicate`, { method: 'POST', admin: true, json: { mirror } }), (p) => p.pieces.find((x) => !before.has(x.id))?.id);
    if (ed.glbUrl && apparel()) await autoMatch(true); // копии рукава сразу находят свободный меш модели
  }
  function removePiece(pc: Piece) {
    if (!apparel()) {
      if (!confirm(`Удалить зону «${pc.name}» и её привязки только из черновика?`)) return;
      void act(async()=>{await save();return api<AdminProduct>(`/api/admin/products/${ed.id}/pieces/${pc.id}`,{method:'DELETE',admin:true});},'Зона удалена из черновика');
      return;
    }
    if (ed.pieces.length <= 1) return;
    ed.pieces = ed.pieces.filter((x) => x.id !== pc.id);
    layout?.reset();
    ed.glbBindings = (ed.glbBindings ?? []).map((b) => (b.pieceId === pc.id ? { mesh: b.mesh, role: 'fabric' as const, ...(b.label ? { label: b.label } : {}) } : b));
    activeMesh = null;
    cur = ed.pieces[0].id;
    renderPiece();
    renderBindings();
    update3d();
  }

  // --- привязка мешей 3D-модели ---
  let report: ModelReport | null = null;
  const reload3d = () => preview?.setProduct(ed, true);
  let scaleHint: { factor: number } | null = null;

  /** Сервер сопоставляет меши модели с деталями по форме развёртки; onlyFree — не трогать уже заданное. */
  async function autoMatch(onlyFree = false) {
    if (!apparel()) return;
    if (!ed.glbUrl) return toast('Сначала загрузите GLB-модель.', true);
    try {
      const r = await api<{ bindings: NonNullable<Product['glbBindings']>; matches: Array<{ mesh: string; pieceId: string; score: number }>; scale?: { factor: number }; suggestions: Array<{ pieceId: string; name?: string; side?: Piece['side'] }> }>(`/api/admin/products/${ed.id}/automatch`, { method: 'POST', admin: true, json: { glbUrl: ed.glbUrl } });
      const list = ed.glbBindings ?? [];
      if (!onlyFree) ed.glbBindings = r.bindings.map((b) => {
        const label = list.find(old => old.mesh===b.mesh)?.label;
        return { ...b, ...(label ? {label} : {}) };
      });
      else {
        for (const b of r.bindings) {
          if (b.role !== 'print') continue;
          const ex = list.find((x) => x.mesh === b.mesh);
          if (ex?.role === 'print' && ed.pieces.some((p) => p.id === ex.pieceId)) continue;
          if (list.some((x) => x.role === 'print' && x.pieceId === b.pieceId)) continue;
          if (ex) Object.assign(ex, b); else list.push({ ...b });
        }
        ed.glbBindings = list;
      }
      if (!onlyFree) {
        for (const sg of r.suggestions) {
          const pc = ed.pieces.find((p) => p.id === sg.pieceId);
          if (pc && /^(Слой|Деталь|Layer|Piece)/i.test(pc.name)) { if (sg.name) pc.name = sg.name; if (sg.side) pc.side = sg.side; }
        }
      }
      scaleHint = r.scale ?? null;
      layout?.refresh();
      renderPiece();
      reload3d();
      toast(r.matches.length ? `Привязано деталей по форме: ${r.matches.length} из ${ed.pieces.length}.` : 'Не удалось сопоставить детали по форме: привяжите вручную.', !r.matches.length);
    } catch (e) {
      toast(msg(e), true);
    }
  }

  function setBinding(info: MeshInfo, patch: Partial<MeshInfo['binding']>) {
    const list = ed.glbBindings ?? (ed.glbBindings = []);
    let b = list.find((x) => x.mesh === info.key);
    if (!b) { b = { ...info.binding }; list.push(b); }
    Object.assign(b, patch);
    if (b.role !== 'print') { delete b.pieceId; delete b.flipU; delete b.flipV; delete b.rotate; }
    else if (!b.pieceId) b.pieceId = ed.pieces.find((p) => !list.some((x) => x.role === 'print' && x.pieceId === p.id))?.id ?? ed.pieces[0]?.id;
    reload3d();
  }

  function renderBindings() {
    if (!ed.glbUrl) { bindBox.replaceChildren('Сначала загрузите GLB-модель.'); return; }
    const calib = h('input', { type:'checkbox', checked:calibration, 'aria-label':'Калибровочная сетка' });
    calib.addEventListener('change', () => {
      calibration = calib.checked;
      preview?.setCalibration(calibration);
      highlightSelection();
    });
    const rot = h('select', { 'aria-label': 'Поворот модели' }, ...([0, 90, 180, 270] as const).map((d) => h('option', { value: String(d), selected: (ed.glbRotateY ?? 0) === d }, `${d}°`)));
    rot.addEventListener('change', () => { ed.glbRotateY = Number(rot.value) as 0 | 90 | 180 | 270; reload3d(); });
    const rows = (report?.meshes ?? []).map((m) => {
      const b = m.binding;
      const chooseMesh = () => focusMesh(m);
      const displayName = h('span',{},meshDisplayName(ed,m.key));
      const nameInput = h('input',{type:'text', maxLength:MAX_MESH_LABEL_LENGTH,
        value:ed.glbBindings?.find(saved=>saved.mesh===m.key)?.label??'',
        placeholder:meshDisplayName({},m.key), 'aria-label':'Название детали '+m.key,
        title:'Техническое имя меша: '+m.key});
      // A caption is purely display metadata. Commit once on change without
      // reloading the GLB or changing the selected mesh, role, or UV mapping.
      nameInput.onchange=()=>{
        const bindings=ed.glbBindings??=[];
        let saved=bindings.find(binding=>binding.mesh===m.key);
        if(!saved){saved={...b};bindings.push(saved);}
        const label=normalizedMeshLabel(nameInput.value);
        if(label) saved.label=label; else delete saved.label;
        nameInput.value=label??'';
        displayName.textContent=meshDisplayName(ed,m.key);
        highlightSelection();
        if(!apparel())refreshMeshes();
        material.refreshMode();
      };
      const choices = [
        ['fabric',apparel()?'Только цвет ткани':'Только цвет изделия'],['static',apparel()?'Сохранить материал (фурнитура)':'Сохранить исходный материал'],['hidden',apparel()?'Скрыть (манекен)':'Скрыть часть модели']
      ] as const;
      const piece = h('select', {'aria-label':'Назначение '+m.name},
        h('optgroup',{label:apparel()?'Печать по лекалу':'Печать в зоне'},...ed.pieces.map(p=>
          h('option',{value:'print:'+p.id,selected:b.role==='print' && p.id===b.pieceId},p.name))),
        h('optgroup',{label:apparel()?'Без лекала':'Без нанесения'},...choices.map(([value,name])=>
          h('option',{value,selected:b.role===value},name))));
      piece.onchange = () => {
        activeMesh = m.key;
        const other = choices.find(([value])=>value===piece.value);
        if (other) setBinding(m,{role:other[0]});
        else {
          cur = piece.value.slice('print:'.length);
          renderPiece();
          setBinding(m,{role:'print',pieceId:cur});
        }
      };
      const flip = (label: string, key: 'flipU' | 'flipV') => { const c = h('input', { type: 'checkbox', checked: !!b[key], disabled: b.role !== 'print', 'aria-label': label }); c.addEventListener('change', () => setBinding(m, { [key]: c.checked })); return h('label', { class: 'row small-t' }, c, label); };
      const rotate = h('select', { 'aria-label': 'Поворот развёртки', disabled: b.role !== 'print' }, ...([0, 90, 180, 270] as const).map((d) => h('option', { value: String(d), selected: (b.rotate ?? 0) === d }, `${d}°`)));
      rotate.addEventListener('change', () => setBinding(m, { rotate: Number(rotate.value) as 0 | 90 | 180 | 270 }));
      const orientation = h('details',{},
        h('summary',{class:'small-t'},'Поворот и отражение'),
        h('div',{class:'row'},flip('зеркало ↔','flipU'),flip('зеркало ↕','flipV'),rotate));
      return h('div',{class:'mesh-row','data-mesh':m.key,onpointerdown:chooseMesh,onfocusin:chooseMesh},
        h('div',{class:'mesh-name'},
          h('button',{type:'button',class:'mesh-show small',onclick:chooseMesh,title:'Показать на модели · '+m.key+' · '+m.materialName+' · '+m.triangles+' треуг.'},
            m.thumb ? h('img',{src:m.thumb,alt:'',width:36,height:36}) : null,displayName),
          field('Название детали',nameInput)),
        h('div',{},piece,b.role==='print' && orientation),
        !m.hasUv && h('span',{class:'warn small-t'},'Нет UV-развёртки для печати'),
        m.warning && h('span',{class:'warn small-t'},m.warning));
    });
    const oneMesh = report?.meshes.length === 1 && ed.pieces.length > 1;
    bindBox.replaceChildren(
      h('p',{class:'muted small-t'},apparel()?'Выберите лекало или действие без печати для каждой части модели. Левый и правый рукав определяются со стороны человека в изделии.':'Назначьте зону нанесения нужной части GLB с корректной UV-развёрткой. Для кружки используйте развёртку поверхности вокруг цилиндра; ручку, дно и внутреннюю часть оставьте без печати. Проверьте ориентацию калибровочной сеткой.'),
      ...(oneMesh ? [h('div', { class: 'warn small-t' }, apparel()?'В модели один меш, а деталей выкройки несколько. Экспортируйте из CLO отдельные детали (без объединения в один объект), иначе принт нельзя разложить по деталям.':'В модели только один меш, а зон несколько. Подготовьте независимые меши или материалы с отдельной UV-развёрткой для каждой зоны нанесения.')] : []),
      ...(report?.missingPieces.length ? [h('div', { class: 'warn small-t' }, `${apparel()?'Не привязаны детали':'Не привязаны зоны'}: ${report.missingPieces.join(', ')}.`)] : []),
      ...(apparel()?[h('button', {class:'small',onclick:()=>autoMatch(false)}, 'Автопривязка по форме')]:[]),
      ...(apparel() && scaleHint ? [h('div', { class: 'warn small-t' }, `Размеры развёрток модели отличаются от лекал в ${Math.round(scaleHint.factor * 1000) / 1000} раза (развёртки CLO в метрах, у всех деталей одинаковое отношение). Скорее всего, при загрузке лекал выбраны не те единицы. `, h('button', { class: 'small', onclick: () => { const f = scaleHint!.factor; scaleHint = null; rescaleAll(f); } }, `Подогнать размеры деталей под модель (×${Math.round(scaleHint.factor * 1000) / 1000})`))] : []),
      h('div', { class: 'row' }, h('label', { class: 'row' }, calib, 'Калибровочная сетка на 3D'), h('span', { class: 'grow' }), h('label', { class: 'row small-t' }, 'Повернуть модель', rot)),
      rows.length ? h('div',{class:'mesh-list'},...rows) : 'Загрузка модели…');
    highlightSelection();
    revealMesh();
  }

  // --- сохранение и публикация ---
  const payload = () => ({
    kind: ed.kind, productMode:ed.productMode, sizeMode:ed.sizeMode, printPricing:ed.printPricing, quotePriceIncludesPrint:ed.quotePriceIncludesPrint===true,
    printTechnique:ed.printTechnique, printMarginMm:apparel()?undefined:ed.printMarginMm, screenPrinting:ed.screenPrinting,
    options:ed.options, sewingMinimum:ed.sewingMinimum ?? null, garmentRates: ed.garmentRates, garmentTierStarts:ed.garmentTierStarts??null, baseSize: ed.baseSize,
    description: ed.description ?? '',
    name: ed.name, fabric: ed.fabric, techniques: ed.techniques, sizes: ed.sizes, colors: ed.colors,
    glbUrl: ed.glbUrl, glbBindings: ed.glbBindings ?? [], glbRotateY: ed.glbRotateY ?? 0,
    textile:ed.textile??null,
    meshTextiles:ed.meshTextiles??[],
    pieces: ed.pieces.map((p) => ({ id: p.id, name: p.name, side: p.side, sleeveAxis:p.sleeveAxis ?? null, layout: p.layout ?? null, glbKey: p.glbKey, printable: p.printable, centerlineX: p.centerlineX, necklineY: p.necklineY })),
  });
  const apply = (p: AdminProduct) => productEditor(main, p, pricing);
  const act = async (fn: () => Promise<AdminProduct | null>, done: string) => {
    status.replaceChildren();
    try {
      const r = await fn();
      toast(done);
      if (r) apply(r);
      else shell();
    } catch (e) {
      status.replaceChildren(errorBlock(e));
      status.scrollIntoView({ block: 'nearest' });
    }
  };
  const save = async (extra:object={}) => {
    if (material.isBusy()) throw new ApiError('Дождитесь загрузки текстуры.');
    if (!ed.name.trim()) throw new ApiError('Введите название изделия.');
    configuration.validate();
    validateGrid();
    if (!ed.id) {
      const blank = await api<AdminProduct>('/api/admin/products',{admin:true,method:'POST',json:{blank:true,name:ed.name,productMode:ed.productMode,sizeMode:ed.sizeMode,printPricing:ed.printPricing,quotePriceIncludesPrint:ed.quotePriceIncludesPrint===true,printTechnique:ed.printTechnique,printMarginMm:apparel()?undefined:ed.printMarginMm,screenPrinting:ed.screenPrinting}});
      ed.id = blank.id;
    }
    return api<AdminProduct>('/api/admin/products/'+ed.id,{method:'PUT',admin:true,json:{...payload(),...extra}});
  };

  const bar = h('div', { class: 'card' },
    h('div', { class: 'row', style: { flexWrap: 'wrap' } },
      h('button', { onclick: () => { tab = 'products'; shell(); } }, '← К списку'),
      h('span', { class: 'grow' }),
      h('span', { class: ed.status === 'published' ? 'ok' : 'muted' }, ed.status === 'published' ? `Опубликовано, версия ${ed.version}${ed.dirty ? ', есть неопубликованные правки' : ''}` : 'Черновик'),
      h('button', { onclick: () => act(save, 'Сохранено') }, 'Сохранить черновик'),
      h('button', { class: 'primary', onclick: () => act(async () => { await save(); return api<AdminProduct>(`/api/admin/products/${ed.id}/publish`, { method: 'POST', admin: true }); }, 'Опубликовано: клиенты видят новую версию') }, ed.status === 'published' ? 'Опубликовать правки' : 'Опубликовать'),
      ...(ed.status === 'published' ? [h('button', { onclick: () => act(() => api<AdminProduct>(`/api/admin/products/${ed.id}/unpublish`, { method: 'POST', admin: true }), 'Снято с публикации') }, 'Снять с публикации')] : !ed.id ? [] : [h('button', { class: 'danger', onclick: async () => { if (!confirm(`Удалить изделие «${ed.name}» и все его сохранённые макеты? Ссылки на них перестанут работать. Если изделие входит в неотправленный набор, весь сохранённый набор, включая его остальные макеты, будет удалён. Чтобы оставить макеты, снимите изделие с публикации. Действие необратимо.`)) return; act(async () => { await api(`/api/admin/products/${ed.id}?includeProjects=true`, { method: 'DELETE', admin: true }); return null; }, 'Удалено'); } }, 'Удалить')])),
    ...(ed.problems.length ? [h('div', { class: 'warn small-t' }, 'Перед публикацией: ' + ed.problems.join(' '))] : []),
    status);

  // Прямоугольная зона сразу задаётся в производственных миллиметрах, не в размерах изделия.
  const zoneName=h('input',{type:'text',maxLength:80,placeholder:'Например, Лицевая сторона',value:ed.pieces.length?'':'Область нанесения','aria-label':'Название новой зоны'});
  const zoneWidth=h('input',{type:'number',min:1,max:3000,step:'any',placeholder:'200','aria-label':'Ширина новой зоны, мм'});
  const zoneHeight=h('input',{type:'number',min:1,max:3000,step:'any',placeholder:'90','aria-label':'Высота новой зоны, мм'});
  const zoneSide=h('select',{'aria-label':'Сторона новой зоны'},...([['other','Произвольная зона / развёртка'],['front','Перед'],['back','Спина'],['left','Левая сторона'],['right','Правая сторона']] as const).map(([v,n])=>h('option',{value:v},n)));
  const addZone=h('button',{class:'primary',type:'button',onclick:async()=>{
    const name=zoneName.value.trim(),width=zoneWidth.valueAsNumber,height=zoneHeight.valueAsNumber;
    if (!name || !Number.isFinite(width)||!Number.isFinite(height)||width<1||width>3000||height<1||height>3000)
      return toast('Введите название зоны и реальные ширину и высоту от 1 до 3000 мм.',true);
    if (ed.pieces.length>=40) return toast('Допустимо не более 40 зон.',true);
    addZone.disabled=true;
    try {
      const before=new Set(ed.pieces.map(p=>p.id));
      await save();
      const p=await api<AdminProduct>('/api/admin/products/'+ed.id+'/pieces',{admin:true,method:'POST',json:{name,widthMm:width,heightMm:height,side:zoneSide.value}});
      const selected=p.pieces.find(pc=>!before.has(pc.id))?.id;
      productEditor(main,p,pricing,selected,mode);
      toast('Зона добавлена в черновик');
    }catch(e){toast(msg(e),true);}
    finally{addZone.disabled=false;}
  }},'＋ Добавить прямоугольную зону');
  const zoneTools=h('div',{class:'card'},h('h2',{},'Добавить зону нанесения'),
    h('div',{class:'muted small-t'},'Укажите допустимую область печати в реальных миллиметрах. Это не габариты изделия. Для кружки введите ширину и высоту плоской развёртки нанесения.'),
    h('div',{class:'grid2'},field('Название зоны',zoneName),field('Сторона',zoneSide)),
    h('div',{class:'grid2'},field('Ширина зоны, мм',zoneWidth),field('Высота зоны, мм',zoneHeight)),
    h('div',{class:'row'},addZone));
  const picker=h('div'), patternTitle=h('summary',{style:{cursor:'pointer'}});
  const patterns=h('details',{class:'card',open:apparel()&&!ed.pieces.length},patternTitle,picker);
  const refreshPatterns=patternsView(picker,async(patternId,pieceIndexes)=>{
    if (!pieceIndexes.length) throw new ApiError(apparel()?'Отметьте хотя бы одну деталь.':'Отметьте хотя бы одну область нанесения.');
    if(ed.pieces.length&&!confirm(apparel()?'Заменить детали и сбросить их привязки к модели в черновике?':'Заменить текущие зоны и сбросить их привязки к модели только в черновике?')) return;
    const updated=await save({patternId,pieceIndexes});
    productEditor(main,updated,pricing);
    toast(apparel()?'Лекала добавлены в черновик':'Зоны из SVG добавлены в черновик');
  },()=>!apparel());

  function refreshProductMode(changed=true) {
    const generic=!apparel();
    // Габариты изделия и режим расчёта меняются в карточке, данные черновика не публикуются автоматически.
    if(changed) refreshMode();
    zoneTools.classList.toggle('hidden',!generic);
    fabricField.classList.toggle('hidden',generic);
    description.placeholder=generic?'Материал, объём, габариты, характеристики изделия…':'Крой, состав и плотность ткани, обработка горловины, бирки…';
    patternTitle.textContent=generic?(ed.pieces.length?'Импорт SVG · зон '+ed.pieces.length+' · Заменить':'Импорт зон нанесения из SVG'):(ed.pieces.length?'Лекала · деталей '+ed.pieces.length+' · Заменить':'Лекала базового размера');
    if(changed){patterns.open=!generic&&!ed.pieces.length;refreshPatterns();}
    pieceTitle.textContent=generic?'Зоны нанесения и 3D':'Детали и 3D';
    modelHint.textContent=generic?'Нажмите на модель для выбора зоны. Потяните, чтобы повернуть.':'Нажмите на модель для выбора детали. Потяните, чтобы повернуть.';
    modeButtons[0].textContent=generic?'Зоны нанесения':'Расстановка лекал';
    modeButtons[1].textContent=generic?'Параметры зоны':'Параметры детали';
    layout?.refresh();
    material.refreshMode();
    if(changed&&layout){renderPiece();renderBindings();switchMode(mode);reload3d();}
  }
  main.replaceChildren(bar,general,zoneTools,patterns,sizesBox,ratesBox);
  refreshProductMode(false);
  if (layout) {
    main.append(pieceBox);
    renderPiece();
    renderBindings();
    if (ed.glbUrl && apparel() && !ed.glbBindings?.length) void autoMatch();
  }
}

// ================= Нанесения =================
const applicationSections = [
  { id:'dtf', title:'ДТФ', render:(panel:HTMLElement)=>guarded(panel, async()=>{
    const pricing=await api<Pricing>('/api/admin/pricing',{admin:true});
    panel.replaceChildren(dtfEditor(pricing,errorBlock,toast));
  }) },
  { id:'screen', title:'Шелкография', render:(panel:HTMLElement)=>guarded(panel,async()=>{
    const {renderScreenPrintingSettings}=await import('./screenPrintingSettings');
    await renderScreenPrintingSettings(panel);
  }) },
  { id:'embroidery', title:'Вышивка' },
  { id:'sublimation', title:'Сублимация' },
];

function pricingView(main:HTMLElement) {
  const menu=h('nav',{class:'settings-nav application-nav','aria-label':'Технологии нанесения'});
  const content=h('div',{class:'settings-content application-content'});
  const panels=new Map(applicationSections.map(section=>[section.id,
    h('section',{'aria-label':section.title,id:'application-'+section.id,hidden:true})]));
  content.append(...panels.values());
  const rendered=new Set<string>();
  function select(section:typeof applicationSections[number]) {
    buttons.forEach((button,i)=>button.setAttribute('aria-current',String(applicationSections[i]===section)));
    const panel=panels.get(section.id)!;
    // Keep an edited DTF price list mounted while navigating within this menu.
    if(!rendered.has(section.id)) {
      rendered.add(section.id);
      if(section.render) {
        panel.append(h('div',{class:'muted'},'Загрузка…'));
        section.render(panel);
      } else {
        panel.append(h('div',{class:'card application-placeholder'},
          h('header',{},h('h2',{},section.title),h('span',{class:'application-badge'},'В разработке')),
          h('p',{class:'muted'},'Здесь появятся настройки этой технологии и её расчёта стоимости. Пока настройки недоступны.')));
      }
    }
    for(const [id,element] of panels) element.hidden=id!==section.id;
  }
  const buttons=applicationSections.map(section=>h('button',{type:'button',
    'aria-controls':'application-'+section.id,onclick:()=>select(section)},section.title,
    ...(!section.render?[h('span',{class:'application-badge'},'Скоро')]:[])));
  menu.append(h('h3',{},'Технологии нанесения'),...buttons);
  main.replaceChildren(h('div',{class:'settings-layout application-layout'},menu,content));
  select(applicationSections[0]);
}

// Новые системные настройки регистрируются в одном меню.
const settingsSections = [
  { title:'Оформление', render:(panel: HTMLElement) => guarded(panel, () => renderBrandingSettings(panel)) },
  { title:'Безопасная зона', render:(panel:HTMLElement)=>guarded(panel,()=>renderPrintSafeZoneSettings(panel)) },
  { title:'Освещение 3D', render:(panel:HTMLElement)=>guarded(panel,()=>renderLighting3DSettings(panel,s=>{lightingConfig=s;})) },
  { title:'Шрифты', render:(panel:HTMLElement)=>guarded(panel,()=>fontSettingsView(panel)) },
  { title:'Палитры тканей', render:(panel:HTMLElement)=>guarded(panel,()=>supplierPaletteSettingsView(panel)) },
  { title:'Telegram', render:telegramView },
  { title:'Яндекс Метрика', render:(panel:HTMLElement)=>guarded(panel,()=>renderMetrikaSettings(panel)) },
  { title:'Инфоокно', render:noticeView },
  { title:'SEO и индексация', render:(panel:HTMLElement)=>guarded(panel,()=>seoView(panel)) },
  { title:'Сервер и порт', render:(panel:HTMLElement)=>guarded(panel,()=>portView(panel)) },
  { title:'Обновления', render:(panel:HTMLElement)=>guarded(panel,()=>updatesView(panel)) },
  { title:'Перенос данных', render:transferView },
];
let activeSettings = settingsSections[0];

function settingsView(main: HTMLElement) {
  const menu = h('nav', { class:'settings-nav', 'aria-label':'Системные настройки' });
  const content = h('div', { class:'settings-content' });
  function select(section: typeof activeSettings) {
    activeSettings = section;
    buttons.forEach((b, i) => b.setAttribute('aria-current', String(settingsSections[i] === section)));
    // Медленный ответ предыдущего раздела не должен заменять текущее содержимое.
    const panel = h('section', { 'aria-label':section.title }, h('div', { class:'muted' }, 'Загрузка…'));
    content.replaceChildren(panel);
    section.render(panel);
  }
  const buttons = settingsSections.map(section => h('button', { type:'button', onclick:() => {
    if (section !== activeSettings) select(section);
  } }, section.title));
  menu.append(h('h3', {}, 'Системные настройки'), ...buttons);
  main.replaceChildren(h('div', { class:'settings-layout' }, menu, content));
  select(activeSettings);
}

function noticeView(main: HTMLElement) {
  guarded(main, async () => {
    const url = '/api/admin/notice';
    const initial = await api<Notice | null>(url, { admin:true });
    const enabled = h('input', { type:'checkbox' });
    const title = h('input', { type:'text', maxLength:limits.title, placeholder:'Информация' });
    const body = h('textarea', { required:true, rows:6, maxLength:limits.body, placeholder:'Что важно знать перед созданием макета?' });
    const linkUrl = h('input', { type:'text', inputMode:'url', maxLength:limits.linkUrl, placeholder:'https://…' });
    const linkText = h('input', { type:'text', maxLength:limits.linkText, placeholder:'Подробнее' });
    const closeText = h('input', { type:'text', maxLength:limits.closeText, placeholder:'Понятно' });
    const state = h('span', { class:'muted small-t' });
    const status = h('div', { role:'status', class:'small-t' });
    const preview = h('button', { type:'button' }, 'Предпросмотр');
    const save = h('button', { type:'submit', class:'primary' }, 'Сохранить');
    const remove = h('button', { type:'button', class:'danger ghost' }, 'Удалить окно');
    function load(saved: Notice | null) {
      enabled.checked = saved?.enabled ?? true;
      title.value = saved?.title ?? '';
      body.value = saved?.body ?? '';
      linkUrl.value = saved?.linkUrl ?? '';
      linkText.value = saved?.linkText ?? '';
      closeText.value = saved?.closeText ?? '';
      state.textContent = saved?.enabled ? 'Показывается' : saved ? 'Скрыто' : 'Не создано';
      state.className = saved?.enabled ? 'ok small-t' : 'muted small-t';
      remove.hidden = !saved;
    }
    const form = h('form', { class:'card notice-settings' },
      h('header', {}, h('h2', {}, 'Информационное окно'), state),
      h('label', { class:'row' }, enabled, 'Показывать при каждой загрузке конструктора'),
      field('Заголовок', title), field('Текст *', body),
      h('div', { class:'muted small-t' }, 'Выделите важное **двумя звёздочками**. Для списка начните каждую строку с дефиса и пробела.'),
      field('Ссылка (необязательно)', linkUrl),
      h('div', { class:'grid2' }, field('Подпись ссылки', linkText), field('Текст кнопки закрытия', closeText)),
      h('div', { class:'row' }, save, preview, h('span',{class:'grow'}), remove), status);
    const read = () => parseNotice({ enabled:enabled.checked, title:title.value, body:body.value,
      linkUrl:linkUrl.value, linkText:linkText.value, closeText:closeText.value });
    function error(e: unknown) {
      status.className = 'err small-t';
      status.textContent = e instanceof Error ? e.message : 'Не удалось сохранить окно.';
    }
    async function update(deleting: boolean) {
      if (save.disabled) return;
      if (deleting && !confirm('Удалить информационное окно вместе с текстом?')) return;
      const inputs = [save, remove, preview, enabled, title, body, linkUrl, linkText, closeText];
      try {
        const json = deleting ? undefined : read();
        inputs.forEach(input => input.disabled = true);
        const saved = await api<Notice | null>(url, { admin:true, method:deleting ? 'DELETE' : 'PUT', json });
        load(saved);
        status.className = 'ok small-t';
        status.textContent = !saved ? 'Окно удалено.' : saved.enabled ? 'Окно опубликовано.' : 'Текст сохранён. Окно скрыто.';
      } catch (e) { error(e); }
      finally { inputs.forEach(input => input.disabled = false); }
    }
    form.oninput = () => { status.textContent = ''; };
    form.onsubmit = e => { e.preventDefault(); void update(false); };
    remove.onclick = () => void update(true);
    preview.onclick = () => {
      try { showNotice(read()); } catch (e) { error(e); }
    };
    load(initial);
    main.replaceChildren(form);
  });
}

function telegramView(main: HTMLElement) {
  guarded(main, async () => {
    const url = '/api/admin/telegram';
    const initial = await api<TelegramSettings>(url, { admin: true });
    // Проверяем длину самого ника, чтобы при вставке ссылки браузер не отрезал её конец.
    const profileField = (kind: 'bot' | 'account', placeholder: string) => {
      const input = h('input', { type: 'text', required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, placeholder });
      input.oninput = () => input.setCustomValidity('');
      input.onchange = () => {
        const parsed = telegramProfile(input.value, kind);
        if ('error' in parsed) input.setCustomValidity(parsed.error);
        else input.value = '@' + parsed.username;
      };
      return input;
    };
    const bot = profileField('bot', '@example_bot или https://t.me/example_bot');
    const account = profileField('account', '@username или https://t.me/username');
    const token = h('input', { type: 'password', autocomplete: 'new-password', spellcheck: false, maxLength: 117 });
    const state = h('div', { role: 'status' });
    const status = h('div', { class: 'small-t', 'aria-live': 'polite' });
    const hint = h('div', { class: 'small-t muted hint' });
    const save = h('button', { type: 'submit', class: 'primary' }, 'Сохранить');
    const test = h('button', { type: 'button' }, 'Отправить тестовое сообщение');
    const reset = h('button', { type: 'button', class: 'danger small' }, 'Отключить бота');
    function show(cfg: TelegramSettings) {
      bot.setCustomValidity('');
      account.setCustomValidity('');
      bot.value = cfg.bot ? '@' + cfg.bot : '';
      account.value = cfg.account ? '@' + cfg.account : '';
      token.value = '';
      token.placeholder = cfg.hasToken ? '••••••••••••  Сохранён' : 'Токен от BotFather';
      token.required = !cfg.hasToken;
      state.className = cfg.connected ? 'ok' : 'muted';
      state.textContent = cfg.connected ? 'Подключён · @' + cfg.account : cfg.hasToken ? 'Ожидает проверки' : 'Не подключён';
      reset.hidden = !cfg.hasToken;
      hint.replaceChildren('Сохраните настройки, затем отправьте /start в личный чат с ',
        cfg.bot ? h('a', { href: 'https://t.me/' + cfg.bot, target: '_blank', rel: 'noopener noreferrer' }, '@' + cfg.bot) : 'ботом',
        ' с аккаунта получателя и нажмите кнопку теста. После успешного теста новые заявки будут приходить с ТЗ и ZIP.');
    }
    const form = h('form', { class: 'card telegram-settings' },
      h('header', {}, h('h2', {}, 'Уведомления в Telegram'), state),
      field('Ник или ссылка на бота', bot), field('Ник или ссылка на личный аккаунт получателя', account), field('Токен бота', token),
      h('div', { class: 'muted small-t' }, 'Оставьте поле токена пустым, чтобы сохранить действующий токен.'),
      h('div', { class: 'row' }, save, test), hint, status, h('div', {}, reset));
    const run = async (action: 'save' | 'test' | 'reset') => {
      if (save.disabled) return;
      if (action !== 'reset' && !form.reportValidity()) return;
      if (action === 'reset' && !confirm('Удалить настройки бота и отключить отправку новых заявок?')) return;
      const inputs = [save, test, reset, bot, account, token];
      inputs.forEach(i => i.disabled = true);
      status.textContent = action === 'test' ? 'Проверяем подключение…' : 'Сохраняем…';
      try {
        if (action === 'reset') {
          show(await api<TelegramSettings>(url, { admin: true, method: 'DELETE' }));
        } else {
          show(await api<TelegramSettings>(url, { admin: true, method: 'PUT', json: {
            bot: bot.value, account: account.value, token: token.value,
          } }));
          if (action === 'test') show(await api<TelegramSettings>(url + '/test', { admin: true, method: 'POST' }));
        }
        status.className = 'ok small-t';
        status.textContent = action === 'test' ? 'Тестовое сообщение отправлено.' : action === 'reset' ? 'Бот отключён.' : 'Настройки сохранены.';
      } catch (e) {
        status.className = 'err small-t';
        status.textContent = msg(e);
      } finally {
        inputs.forEach(i => i.disabled = false);
      }
    };
    form.onsubmit = e => { e.preventDefault(); void run('save'); };
    test.onclick = () => void run('test');
    reset.onclick = () => void run('reset');
    show(initial);
    const proxy=h('section',{});
    main.replaceChildren(form,proxy);
    await proxyView(proxy);
  });
}

// ================= заявки =================
const STATUS: Record<OrderStatus, string> = { new: 'Новая', in_work: 'В работе', done: 'Готово', cancelled: 'Отменена' };

function ordersView(main: HTMLElement) {
  guarded(main, async () => {
    const orders = await api<Order[]>('/api/admin/orders', { admin: true });
    const focus = Number(/order=(\d+)/.exec(location.hash)?.[1] ?? 0);
    const expanded=new Map(Array.from(main.querySelectorAll<HTMLDetailsElement>('details[data-order-items]'),d=>[Number(d.dataset.orderItems),d.open] as const));
    const card = h('div', { class: 'card' }, h('header', {}, h('h2', {}, 'Заявки'),
      h('button', { class: 'small', onclick: () => ordersView(main) }, 'Обновить')),
      orders.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {},
        ...['№', 'Дата', 'Клиент', 'Изделие', 'Цена', 'Статус', 'Уведомления', 'Документы'].map(t => h('th', {}, t)))),
        h('tbody', {}, ...orders.map(o => orderRow(o, main, o.id === focus,expanded.get(o.id)))))) : h('div', { class: 'muted' }, 'Заявок пока нет.'));
    main.replaceChildren(card);
    if (orders.some(o => o.telegram === 'pending' || o.telegram === 'sending')) {
      window.setTimeout(() => { if (card.isConnected) ordersView(main); }, 4000);
    }
  });
}

/** Multi-item summaries carry immutable prices and placement properties, not current product data. */
function orderItemRow(item:MultiOrderItemSummary,index:number) {
  const result=item.price.price;
  const sizes=sizeMode(item)==='fixed'?'':item.sizeQuantities
    ? Object.entries(item.sizeQuantities).filter(([,n])=>n).map(([name,n])=>name+' × '+n).join(', ')
    : item.size;
  const color=item.color.toUpperCase();
  const ordinaryName=item.colorName&&item.colorName.toUpperCase()!==color?item.colorName+' · ':'';
  const diagnostics=[
    ...item.price.problems.map(text=>h('li',{class:'warn'},text)),
    ...item.price.warnings.map(text=>h('li',{class:'warn'},text)),
  ];
  return h('section',{class:'multi-order-item'},
    h('div',{class:'multi-order-item-head'},
      h('b',{},(index+1)+'. '+item.productName),
      h('strong',{},item.quantity+' шт.')),
    item.optionLabel?h('div',{class:'small-t'},item.optionLabel):null,
    sizes?h('div',{class:'muted small-t'},'Размеры: '+sizes):null,
    item.supplierColor?h('div',{class:'small-t supplier-color-name'},'Палитра: '+supplierColorLabel(item.supplierColor)+' · '+item.supplierColor.hex.toUpperCase())
      :h('div',{class:'small-t'},'Цвет: '+ordinaryName+color),
    h('div',{class:'small-t muted'},'Нанесение: '+item.technique),
    item.madeToOrder?h('div',{class:'warn small-t'},sewingLabel(item)):item.needsApproval?h('div',{class:'warn small-t'},'Нужно согласование'):null,
    result?h('div',{class:'multi-order-item-price'},
      h('b',{},rub(result.total)),
      result.includesPrint?h('span',{class:'small-t muted'},'С нанесением'):result.garmentTotal===null?h('span',{class:'warn small-t'},'Только печать · стоимость изделия по запросу'):null)
      :h('div',{class:'warn small-t'},item.price.knownGarmentTotal!=null?'Изделия: '+rub(item.price.knownGarmentTotal)+' · нанесение по запросу':'Стоимость позиции по запросу'),
    diagnostics.length?h('details',{class:'multi-order-diagnostics'},h('summary',{class:'warn small-t'},
      'Замечаний: '+diagnostics.length),h('ul',{class:'small-t'},...diagnostics)):null);
}

function multiOrderProduct(o:Order,focused:boolean,expanded?:boolean) {
  const items=o.items!;
  const details=h('details',{class:'multi-order-items',open:expanded??(focused||items.length<=3),'data-order-items':String(o.id)},
    h('summary',{},h('b',{},'Позиций: '+items.length+' · '+(o.multiTotals?.quantity??o.quantity)+' шт.')),
    h('div',{class:'multi-order-items-list'},...items.map(orderItemRow)));
  // A collapsed long cart still identifies its first positions, never the first item as the whole order.
  return h('td',{class:'multi-order-product'},
    h('div',{class:'multi-order-overview small-t muted'},items.slice(0,2).map(item=>item.productName).join(' · ')+
      (items.length>2?' · ещё '+(items.length-2):'')),
    details);
}

function multiOrderPrice(o:Order) {
  const totals=o.multiTotals;
  const complete=totals?.total!==null&&totals?.total!==undefined;
  const included=bundledPrintSubtotal(o.items??[]);
  const blank=totals?Math.max(0,Math.round((totals.knownGarmentTotal-included)*100)/100):0;
  return h('td',{class:'multi-order-total'},
    complete?h('strong',{},rub(totals!.total!)):h('strong',{class:'warn'},'Стоимость по запросу'),
    !complete&&totals&&totals.knownTotal>0?h('div',{class:'small-t'},'Известная часть: '+rub(totals.knownTotal)):null,
    totals&&totals.knownPrintTotal>0?h('div',{class:'muted small-t'},(included?'Печать отдельно: ':'Печать: ')+rub(totals.knownPrintTotal)):null,
    blank>0?h('div',{class:'muted small-t'},(included?'Изделия без нанесения: ':'Изделия: ')+rub(blank)):null,
    included>0?h('div',{class:'muted small-t'},'Изделия с нанесением: '+rub(included)):null,
    !complete&&totals?h('div',{class:'warn small-t'},'Нужен расчёт позиций: '+totals.unpricedItems):null,
    o.warnings.length?h('div',{class:'warn small-t'},'Предупреждений: '+o.warnings.length):null);
}

function orderRow(o: Order, main: HTMLElement, focused: boolean, expanded?:boolean) {
  const sel = h('select', { 'aria-label': 'Статус' }, ...(Object.keys(STATUS) as OrderStatus[]).map((s) => h('option', { value: s, selected: s === o.status }, STATUS[s])));
  sel.addEventListener('change', async () => { try { await api(`/api/admin/orders/${o.id}`, { method: 'PATCH', admin: true, json: { status: sel.value } }); toast('Статус обновлён'); } catch (e) { toast(msg(e), true); } });
  const notice = h('div', { class: 'order-notice small-t' });
  const result = { none: 'не отправлено', pending: 'в очереди', sending: 'отправляется', sent: 'отправлено', linked:'файлы доступны по ссылкам', failed: 'ошибка' };
  const retry = (channel: 'telegram' | 'resend', label: string) => {
    const button = h('button', { class: 'small', onclick: async () => {
      button.disabled = true;
      try {
        const updated = await api<Order>(`/api/admin/orders/${o.id}/${channel}`, { method: 'POST', admin: true });
        const error = channel === 'telegram' ? updated.telegramError : updated.webhookError;
        toast(error || 'Отправлено', !!error);
        ordersView(main);
      } catch (e) { toast(msg(e), true); }
      finally { button.disabled = false; }
    } }, label);
    return button;
  };
  notice.append(h('span', { class: ['sent','linked'].includes(o.telegram) ? 'ok' : 'muted' }, 'Telegram · ' + result[o.telegram]));
  if (o.telegramError) notice.append(h('div', { class: 'err' }, o.telegramError));
  if (o.telegram === 'failed' || o.telegram === 'none') notice.append(retry('telegram', o.telegram === 'failed' ? 'Повторить отправку' : 'В Telegram'));
  if (o.telegram === 'linked') notice.append(h('div',{class:'small-t muted'},'Ссылки действуют 7 дней.'),retry('telegram','Обновить ссылки'));
  if (o.webhook !== 'none') notice.append(h('span', { class: o.webhook === 'sent' ? 'ok' : 'err' }, 'Webhook · ' + result[o.webhook]));
  if (o.webhook === 'failed') notice.append(h('div', { class: 'err' }, o.webhookError), retry('resend','Повторить webhook'));
  if(o.eskizIntake){
    const status=o.eskizIntake;
    const label=status.state==='sent'?'принято в очередь':status.state==='pending'?'приём не подтверждён':result[status.state];
    notice.append(h('span',{class:status.state==='sent'?'ok':status.state==='failed'?'err':'muted'},'ЭСКИЗ · '+label));
    if(!status.enabled)notice.append(h('div',{class:'small-t muted'},'Передача отключена.'));
    if(status.error)notice.append(h('div',{class:'small-t warn'},status.error));
    if(status.requestId)notice.append(h('div',{class:'small-t muted'},'Заявка: '+status.requestId));
    if(status.canSend){const button=h('button',{class:'small',onclick:async()=>{
      if(!confirm('Передать манифест заявки №'+o.id+' в очередь настроенного ЭСКИЗ? Заказ, счёт, оплата и производство там не создаются.'))return;
      button.disabled=true;try{const received=await api<{eskizIntake:NonNullable<Order['eskizIntake']>}>(`/api/admin/orders/${o.id}/eskiz-intake`,{method:'POST',admin:true,json:{confirm:true}});toast(received.eskizIntake.state==='sent'?'ЭСКИЗ подтвердил приём заявки.':received.eskizIntake.error||'Приём не подтверждён.',received.eskizIntake.state!=='sent');}
      catch(e){toast(msg(e),true);}finally{button.disabled=false;ordersView(main);}
    }},status.attempts?'Повторить в ЭСКИЗ':'Передать в ЭСКИЗ');notice.append(button);}
  }

  const c = o.customer;
  const contact = h('td', { class: 'order-contact' }, h('b', {}, c.name));
  for (const [label, value, href] of [
    ['Тел.', c.phone, 'tel:' + c.phone.replace(/[^0-9+]/g, '')],
    ['Telegram', c.telegram, 'https://t.me/' + c.telegram?.slice(1)],
    ['VK', c.vk, c.vk],
    ['Почта', c.email, 'mailto:' + c.email],
  ]) {
    if (value) contact.append(h('div', { class: 'small-t' }, label + ' ', h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, value)));
  }
  if (c.comment) contact.append(h('div', { class: 'muted small-t' }, c.comment));
  return h('tr', { class: focused ? 'sel' : '' },
    h('td', {}, String(o.id)), h('td', {}, fmtDate(o.createdAt)),
    contact,
    o.items?.length?multiOrderProduct(o,focused,expanded):h('td', {}, o.productName,
      o.optionLabel && h('div',{class:'small-t'},o.optionLabel),
      o.madeToOrder && h('div',{class:'warn small-t'},sewingLabel(o)+' · '+o.color.toUpperCase()),
      o.supplierColor && h('div',{class:'small-t supplier-color-name'},'Палитра: '+supplierColorLabel(o.supplierColor)+' · '+o.supplierColor.hex.toUpperCase()),
      h('div', { class: 'muted small-t' }, `${o.technique}, ${o.quantity} шт.${sizeMode(o)==='fixed'?'':' · '+(o.sizeQuantities ? Object.entries(o.sizeQuantities).filter(([,n])=>n).map(([s,n])=>s+' × '+n).join(', ') : o.size)}`)),
    o.items?.length?multiOrderPrice(o):h('td', {}, o.price ? rub(o.price.total) : h('span', { class: 'warn', title: o.problems.join(' ') }, 'уточнить'),
      o.price?.includesPrint && h('div',{class:'small-t muted'},'С нанесением'),
      o.price?.garmentTotal === null && h('div',{class:'small-t muted'},'Только печать'),
      o.knownGarmentTotal!=null&&h('div',{class:'small-t'},'Изделия: '+rub(o.knownGarmentTotal)),
      ...(o.warnings.length ? [h('div', { class: 'warn small-t' }, `предупреждений: ${o.warnings.length}`)] : [])),
    h('td', {}, sel),
    h('td', {}, notice),
    h('td', {}, h('div', { class: 'order-files' }, ...['ТЗ (PDF)', 'Файлы (ZIP)'].map((label, i) => h('button', { class: 'small', onclick: async (e: Event) => {
      const button = e.currentTarget as HTMLButtonElement;
      button.disabled = true;
      try { await download(`/api/admin/orders/${o.id}/export${i ? '' : '?format=pdf'}`, true); }
      catch (e) { toast(msg(e), true); }
      finally { button.disabled = false; }
    } }, label)), h('button',{class:'small danger',onclick:async()=>{
      const target=o.items?.length?' с '+o.items.length+' позициями':' на «'+o.productName+'»';
      if (!confirm('Удалить заявку №'+o.id+target+' вместе с контактами и ТЗ? Действие необратимо. '+(o.items?.length?'Ссылки на макеты сохранятся.':'Ссылка на макет сохранится.'))) return;
      try {
        await api('/api/admin/orders/'+o.id,{admin:true,method:'DELETE'});
        if (focused) history.replaceState(null,'',location.pathname+location.search);
        ordersView(main);
        toast('Заявка удалена');
      } catch (e) { toast(msg(e),true); }
    }},'Удалить заявку'))));
}

// ================= запуск =================
watchBranding(undefined,b=>{lightingConfig=normalizeLighting3D(b.lighting3d);preview?.setLighting(lightingConfig);});
(async () => {
  let t = '';
  try { t = sessionStorage.getItem(TOKEN_KEY) ?? ''; } catch { /* нет хранилища */ }
  if (!t) return loginView();
  setAdminToken(t);
  try {
    await api('/api/admin/check', { admin: true });
    if (/order=\d+/.test(location.hash)) tab = 'orders';
    shell();
  } catch {
    loginView();
  }
})();
