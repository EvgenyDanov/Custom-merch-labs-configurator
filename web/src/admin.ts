import type { ColorOption, Order, OrderStatus, Piece, Pricing, Product, SizeOption, TelegramSettings } from '../../shared/types';
import { isDarkColor } from '../../shared/colors';
import { telegramProfile } from '../../shared/contact';
import { ApiError, api, download, h, setAdminToken, uuid } from './api';
import { Preview3D, type MeshInfo, type ModelReport } from './preview3d';
import { MESH_ROLES } from '../../shared/glbBinding';
import { layoutEditor } from './layoutEditor';
import { limits, parseNotice, type Notice } from '../../shared/notice';
import { showNotice } from './notice';
import { watchBranding } from './branding';
import { renderBrandingSettings } from './brandingSettings';

type AdminProduct = Product & { dirty: boolean; problems: string[] };
type PatternInfo = { id: string; originalName: string; createdAt: string; pieceCount: number };
type PatternFull = PatternInfo & { mmPerUnit: number; warnings: string[]; pieces: Array<{ name: string; contour: Array<[number, number]>; width: number; height: number }> };

const root = document.getElementById('root')!;
const TOKEN_KEY = 'labs-admin-token';
let tab: 'products' | 'patterns' | 'pricing' | 'orders' | 'settings' = 'products';
let preview: Preview3D | null = null;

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
  const names: Array<[typeof tab, string]> = [['products', 'Изделия'], ['patterns', 'Лекала'], ['pricing', 'Цены'], ['orders', 'Заявки'], ['settings', 'Настройки']];
  const nav = h('nav', { class: 'nav', 'aria-label': 'Разделы' }, ...names.map(([k, n]) => h('button', { 'aria-current': String(k === tab), onclick: () => { tab = k; shell(); } }, n)));
  const main = h('main', { id: 'main' });
  root.replaceChildren(h('header', {}, h('h1', { style: { fontSize: '18px' } }, 'Конструктор: админка'), nav, h('span', { class: 'grow' }), h('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Открыть конструктор'), h('button', { class: 'small', onclick: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ничего */ } setAdminToken(''); loginView(); } }, 'Выйти')), main);
  preview?.dispose();
  preview = null;
  if (tab === 'products') productsView(main);
  else if (tab === 'patterns') patternsView(main);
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

function patternsView(main: HTMLElement) {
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
        if (!(factor > 0) || !Number.isFinite(factor)) return toast('Введите реальную ширину или высоту детали в мм.', true);
        manual.value = '';
        check(r.mmPerUnit * factor);
      } }, 'Применить');
      return h('tr', {}, h('td', {}, h('b', {}, pc.name)), h('td', {}, `${Math.round(pc.width * 10) / 10} × ${Math.round(pc.height * 10) / 10} мм`), h('td', {}, rw), h('td', {}, rh), h('td', {}, apply));
    });
    return h('div', { class: 'card', style: { background: 'var(--panel-2)' } },
      h('h2', {}, `Проверьте размеры: деталей ${r.pieces.length}, 1 единица SVG = ${Math.round(r.mmPerUnit * 10000) / 10000} мм`),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Сверьте габариты с реальными. Если они не совпадают, введите настоящую ширину или высоту любой детали (например, перед футболки) и нажмите «Применить»: масштаб пересчитается для всего чертежа. Масштаб единый, пропорции деталей не искажаются.'),
      ...(r.warnings.length ? [h('ul', { class: 'warn small-t', style: { margin: 0 } }, ...r.warnings.map((w) => h('li', {}, w)))] : []),
      ...((r as PatternFull & { hints?: Array<{ label: string; mmPerUnit: number; biggestMm: number }> }).hints?.length
        ? [h('div', { class: 'warn small-t' }, 'Размеры деталей выглядят неправдоподобно для одежды. Возможно, чертёж сохранён с другим разрешением или в других единицах: ', ...(r as PatternFull & { hints: Array<{ label: string; mmPerUnit: number; biggestMm: number }> }).hints.map((hnt) => h('button', { class: 'small', style: { marginRight: '6px' }, onclick: () => { manual.value = ''; check(hnt.mmPerUnit); } }, `${hnt.label} (самая большая деталь ≈ ${hnt.biggestMm} мм)`)))]
        : []),
      r.pieces.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['Деталь', 'Сейчас', 'Реальная ширина', 'Реальная высота', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))) : null,
      h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'primary', disabled: !r.pieces.length, onclick: async () => {
        const f = file.files?.[0];
        if (!f) return;
        const fd = new FormData();
        fd.append('file', f);
        fd.append('mmPerUnit', String(r.mmPerUnit));
        try {
          const p = await api<PatternFull>('/api/admin/patterns', { method: 'POST', body: fd, admin: true });
          out.replaceChildren(patternCard(p));
          file.value = '';
          loadList();
        } catch (e) {
          err.replaceChildren(errorBlock(e));
        }
      } }, 'Сохранить лекало с этими размерами')),
      err);
  }

  const upload = h('div', { class: 'card' },
    h('h2', {}, 'Загрузить лекала (SVG)'),
    h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Каждая замкнутая фигура верхнего уровня станет деталью. Имя берётся из id или названия слоя («Перед», «Спинка», «Рукав левый»). Сначала файл разбирается без сохранения: вы увидите реальные размеры деталей и сможете их поправить.'),
    h('div', { class: 'row' }, file, h('button', { class: 'primary', onclick: () => check() }, 'Проверить размеры')),
    h('div', { class: 'grid2' }, field('Единицы чертежа в файле', unitPreset), field('или мм в одной единице SVG', manual)),
    out);
  main.replaceChildren(upload, list);

  async function loadList() {
    await guarded(main, async () => {
      const ps = await api<PatternInfo[]>('/api/admin/patterns', { admin: true });
      list.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Загруженные лекала'), ps.length ? h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Файл'), h('th', {}, 'Деталей'), h('th', {}, 'Загружено'), h('th', {}))), h('tbody', {}, ...ps.map((p) => h('tr', {}, h('td', {}, p.originalName), h('td', {}, String(p.pieceCount)), h('td', {}, fmtDate(p.createdAt)), h('td', {}, h('button', { class: 'small', onclick: async () => { try { out.replaceChildren(patternCard(await api<PatternFull>(`/api/admin/patterns/${p.id}`, { admin: true }))); out.scrollIntoView({ behavior: 'smooth' }); } catch (e) { toast(msg(e), true); } } }, 'Создать изделие')))))) : h('div', { class: 'muted' }, 'Пока ничего не загружено.')));
    });
  }
  loadList();
}

function patternCard(p: PatternFull) {
  const checks: HTMLInputElement[] = [];
  const name = h('input', { type: 'text', value: p.originalName.replace(/\.svg$/i, ''), maxLength: 120, 'aria-label': 'Название изделия' });
  const err = h('div');
  return h('div', { class: 'card', style: { background: 'var(--panel-2)' } },
    h('h2', {}, `Найдено деталей: ${p.pieces.length}, масштаб ${p.mmPerUnit} мм на единицу`),
    ...(p.warnings.length ? [h('ul', { class: 'warn small-t', style: { margin: 0 } }, ...p.warnings.map((w) => h('li', {}, w)))] : []),
    h('div', { class: 'pieces-pick' }, ...p.pieces.map((pc, i) => {
      const c = h('input', { type: 'checkbox', checked: true, 'aria-label': pc.name });
      checks[i] = c;
      return h('label', { class: 'piece-card' }, contourSvg(pc.contour, pc.width, pc.height), h('span', { class: 'row' }, c, h('b', {}, pc.name)), h('span', { class: 'muted small-t' }, `${Math.round(pc.width)} × ${Math.round(pc.height)} мм`));
    })),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, field('Название изделия', name)), h('button', { class: 'primary', style: { alignSelf: 'end' }, onclick: async () => {
      const idx = checks.map((c, i) => (c.checked ? i : -1)).filter((i) => i >= 0);
      try {
        const prod = await api<AdminProduct>('/api/admin/products', { method: 'POST', admin: true, json: { patternId: p.id, name: name.value, pieceIndexes: idx } });
        tab = 'products';
        shell();
        openProduct(prod.id);
      } catch (e) {
        err.replaceChildren(errorBlock(e));
      }
    } }, 'Создать изделие')),
    err);
}

// ================= изделия =================
function productsView(main: HTMLElement) {
  guarded(main, async () => {
    const list = await api<AdminProduct[]>('/api/admin/products', { admin: true });
    main.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Изделия'),
      list.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['Название', 'Статус', 'Версия', 'Замечания', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...list.map((p) => h('tr', {},
        h('td', {}, h('b', {}, p.name)),
        h('td', {}, p.status === 'published' ? h('span', { class: 'ok' }, 'опубликовано') : h('span', { class: 'muted' }, 'черновик'), ...(p.status === 'published' && p.dirty ? [h('div', { class: 'warn small-t' }, 'есть неопубликованные правки')] : [])),
        h('td', {}, p.version ? String(p.version) : '—'),
        h('td', { class: 'small-t' }, p.problems.length ? h('span', { class: 'warn' }, p.problems.join(' ')) : h('span', { class: 'muted' }, 'нет')),
        h('td', {}, h('button', { class: 'small', onclick: () => openProduct(p.id) }, 'Открыть'))))))) : h('div', { class: 'muted' }, 'Изделий пока нет. Загрузите лекала на вкладке «Лекала» и создайте изделие.')));
  });
}

async function openProduct(id: string) {
  const main = document.getElementById('main')!;
  await guarded(main, async () => {
    const [p, pricing] = await Promise.all([api<AdminProduct>(`/api/admin/products/${id}`, { admin: true }), api<Pricing>('/api/admin/pricing', { admin: true })]);
    productEditor(main, p, pricing);
  });
}

function productEditor(main: HTMLElement, ed: AdminProduct, pricing: Pricing) {
  preview?.dispose();
  preview = null;
  let cur = ed.pieces[0]?.id ?? '';
  const status = h('div');
  let redraw3d = 0;
  const update3d = () => {
    clearTimeout(redraw3d);
    redraw3d = window.setTimeout(() => preview?.setProduct(ed, true), 120);
  };

  const piece = () => ed.pieces.find((p) => p.id === cur)!;
  const frontOf = () => ed.pieces.find((p) => p.side === 'front') ?? ed.pieces[0];
  const layout = layoutEditor(ed);

    // --- общие свойства ---
  const general = h('div', { class: 'card' },
    h('h2', {}, 'Изделие'),
    h('div', { class: 'grid2' }, field('Название', textInput(ed.name, (v) => (ed.name = v), 'Название')),
      field('Ткань (из прайса)', (() => { const s = h('select', { 'aria-label': 'Ткань' }, ...pricing.fabrics.map((f) => h('option', { value: f.name, selected: f.name === ed.fabric }, `${f.name} (×${f.coef})`))); s.addEventListener('change', () => (ed.fabric = s.value)); return s; })())),
    field('Описание бланка для ТЗ', h('textarea', { value: ed.description ?? '', rows: 3, maxLength: 1000,
      placeholder: 'Крой, состав и плотность ткани, обработка горловины, бирки…',
      oninput: (e: Event) => { ed.description = (e.target as HTMLTextAreaElement).value; } })),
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
              ed.glbBindings = [];
              status.textContent = `Загружено: ${res.url}`;
              status.style.color = 'var(--ok)';
              toast('GLB загружен. Проверьте привязку мешей ниже и сохраните изделие.');
              renderPiece();
              preview?.setProduct(ed);
              await autoMatch(false);
            } catch (e) {
              status.textContent = 'Ошибка загрузки';
              status.style.color = 'var(--danger)';
              toast(msg(e), true);
            }
          } }, 'Загрузить GLB');
          return h('div', {}, fileInput, btn, status);
        })()),
    ),
    h('h3', {}, 'Техники печати'),
    h('div', { class: 'chips' }, ...pricing.techniques.map((t) => { const c = h('input', { type: 'checkbox', checked: ed.techniques.includes(t.name) }); c.addEventListener('change', () => { ed.techniques = c.checked ? [...ed.techniques, t.name] : ed.techniques.filter((x) => x !== t.name); }); return h('label', { class: 'row' }, c, t.name); })),
    ...(ed.techniques.filter((t) => !pricing.techniques.some((x) => x.name === t)).length ? [h('div', { class: 'warn small-t' }, 'В изделии есть техники, которых нет в прайсе: они не пройдут публикацию.')] : []));

  // --- размеры ---
  const sizesBox = h('div');
  const renderSizes = () => sizesBox.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Размеры'),
    h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Коэффициент — во сколько раз изделие этого размера больше лекал. Для размера, на который нарисованы лекала, он равен 1. Он меняет габариты принтов, цену и файлы.'),
    h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Размер'), h('th', {}, 'Коэффициент'), h('th', {}))), h('tbody', {}, ...ed.sizes.map((s, i) => h('tr', {}, h('td', {}, textInput(s.name, (v) => (s.name = v), 'Размер', 20)), h('td', {}, numInput(s.scale, (v) => (s.scale = v), { step: 0.01, min: 0.3, max: 3, label: 'Коэффициент' })), h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить размер', onclick: () => { ed.sizes.splice(i, 1); renderSizes(); } }, '✕')))))),
    h('div', {}, h('button', { class: 'small', onclick: () => { ed.sizes.push({ name: '', scale: 1 } as SizeOption); renderSizes(); } }, '＋ Размер'))));
  renderSizes();

  // --- цвета ---
  const colorsBox = h('div');
  const renderColors = () => colorsBox.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Цвета изделия'),
    h('p', { class: 'muted small-t', style: { margin: 0 } }, '«Тёмный» включает подложку под краску: в цене это ещё один цвет.'),
    h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Цвет'), h('th', {}, 'Название'), h('th', {}, 'Тёмный'), h('th', {}))), h('tbody', {}, ...ed.colors.map((c, i) => {
      const dark = h('input', { type: 'checkbox', checked: c.dark, 'aria-label': 'Тёмный' });
      dark.addEventListener('change', () => (c.dark = dark.checked));
      const pick = h('input', { type: 'color', value: c.hex, 'aria-label': 'Цвет' });
      pick.addEventListener('input', () => { c.hex = pick.value; c.dark = isDarkColor(c.hex); dark.checked = c.dark; });
      return h('tr', {}, h('td', {}, pick), h('td', {}, textInput(c.name, (v) => (c.name = v), 'Название цвета', 40)), h('td', {}, dark), h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить цвет', onclick: () => { ed.colors.splice(i, 1); renderColors(); } }, '✕')));
    }))),
    h('div', {}, h('button', { class: 'small', onclick: () => { ed.colors.push({ name: 'Новый цвет', hex: '#808080', dark: false } as ColorOption); renderColors(); } }, '＋ Цвет'))));
  renderColors();

  // --- детали ---
  const pieceBox = h('div', { class: 'card' });
  const view2d = h('div', { class: 'view' });
  const view3d = h('div', { class: 'view v3' });
  const fieldsBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  const renderPieceTabs = () => h('div', { class: 'chips', role: 'tablist' }, ...ed.pieces.map((p) => h('button', { class: 'chip', role: 'tab', 'aria-pressed': String(p.id === cur), onclick: () => { cur = p.id; renderPiece(); } }, p.name)));

  /** Числовое поле, которое применяется по Enter или уходу из поля (а не на каждый символ). */
  function commitNum(value: number, on: (v: number) => void, label: string) {
    const i = h('input', { type: 'number', min: 1, step: 0.5, value: String(Math.round(value * 10) / 10), 'aria-label': label });
    i.addEventListener('change', () => { const v = Number(i.value); if (v > 0 && Math.abs(v - value) > 0.05) on(v); });
    return i;
  }

  function renderPiece() {
  const pc = piece();
  pieceBox.replaceChildren(
    h('h2', {}, 'Детали и 3D'),
    renderPieceTabs(),
    h('div', { class: 'pe' },
  h('div', {}, view2d),
  h('div', { style: { position: 'relative' } },
    view3d,
    !ed.glbUrl ? h('div', {
      style: {
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(27,29,33,0.75)',
        color: 'var(--muted)',
        fontSize: '13px',
        textAlign: 'center',
        padding: '16px',
        zIndex: 2,
        borderRadius: '10px',
        pointerEvents: 'none',
      }
    }, '3D-превью недоступно.\nЗагрузите GLB-модель изделия.') : null
  )
    ),
    fieldsBox
  );
  drawPieceSchema(pc);
  renderFields(pc);
  if (!preview) {
    preview = new Preview3D(view3d);
    preview.onModelLoaded = (r) => {
      report = r;
      // Автоопределённые роли сохраняем в изделии, чтобы они не менялись при смене имён и публиковались как есть.
      if (!ed.glbBindings?.length) ed.glbBindings = r.meshes.map((m) => ({ ...m.binding }));
      renderBindings();
    };
    preview.setProduct(ed);
  }
}

  function renderFields(pc: Piece) {
    const sides: Array<[Piece['side'], string]> = [['front', 'Перед'], ['back', 'Спина'], ['left', 'Левый рукав'], ['right', 'Правый рукав'], ['other', 'Другое']];
    const side = h('select', { 'aria-label': 'Сторона' }, ...sides.map(([v, n]) => h('option', { value: v, selected: v === pc.side }, n)));
    side.addEventListener('change', () => { pc.side = side.value as Piece['side']; layout.refresh(); });
    fieldsBox.replaceChildren(
      h('div', { class: 'grid2' }, field('Название детали', textInput(pc.name, (v) => { pc.name = v; layout.refresh(); }, 'Название детали', 80)), field('Сторона', side)),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => duplicate(pc, false) }, '⧉ Дублировать'),
        h('button', { class: 'small', title: 'Левый рукав → правый: контур и линии отражаются', onclick: () => duplicate(pc, true) }, '⇋ Зеркальная копия'),
        h('button', { class: 'small danger', disabled: ed.pieces.length <= 1, onclick: () => removePiece(pc) }, '✕ Удалить деталь')),
      h('h3', {}, 'Реальный размер детали'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Потяните синий квадрат в правом нижнем углу схемы или введите размер: пропорции сохраняются, линии пересчитываются.'),
      h('div', { class: 'grid2' },
        field('Ширина, мм', commitNum(pc.width, (v) => resizePiece(pc.id, v / pc.width), 'Ширина детали, мм')),
        field('Высота, мм', commitNum(pc.height, (v) => resizePiece(pc.id, v / pc.height), 'Высота детали, мм'))),
      h('h3', {}, 'Контрольные линии для размерных отступов'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Линии центра детали и горловины задаются прямо на схеме: добавьте и перетащите. Центральная линия прилипает к середине детали. От них клиент видит отступы принта.'),
      h('div', { class: 'row' },
        pc.centerlineX === undefined
          ? h('button', { class: 'small', onclick: () => { pc.centerlineX = Math.round(pc.width) / 2; drawPieceSchema(pc); renderFields(pc); } }, '＋ Центральная линия')
          : h('button', { class: 'small', onclick: () => { pc.centerlineX = undefined; drawPieceSchema(pc); renderFields(pc); } }, '✕ Убрать центральную линию'),
        pc.necklineY === undefined
          ? h('button', { class: 'small', onclick: () => { pc.necklineY = Math.round(pc.height * 0.12 * 2) / 2; drawPieceSchema(pc); renderFields(pc); } }, '＋ Линия горловины')
          : h('button', { class: 'small', onclick: () => { pc.necklineY = undefined; drawPieceSchema(pc); renderFields(pc); } }, '✕ Убрать линию горловины')),
      h('h3', {}, 'Печать'),
      h('label', { class: 'row' }, (() => { const c = h('input', { type: 'checkbox', checked: pc.printable !== false, 'aria-label': 'Печать разрешена' }); c.addEventListener('change', () => { pc.printable = c.checked ? undefined : false; update3d(); }); return c; })(), 'На деталь можно ставить принты'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Зон печати нет: клиент свободно ставит принт в любое место детали. Отключите печать для кантов и других деталей, которые не печатают.'));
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
    if (pc.centerlineX !== undefined) {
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
    if (pc.necklineY !== undefined) {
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
    layout.reset();
    ed.updatedAt = p.updatedAt;
    if (select) cur = select;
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
  const rescaleAll = (factor: number) => pieceOp(() => api<AdminProduct>(`/api/admin/products/${ed.id}/rescale`, { method: 'POST', admin: true, json: { factor } }));
  async function duplicate(pc: Piece, mirror: boolean) {
    const before = new Set(ed.pieces.map((x) => x.id));
    await pieceOp(() => api<AdminProduct>(`/api/admin/products/${ed.id}/pieces/${pc.id}/duplicate`, { method: 'POST', admin: true, json: { mirror } }), (p) => p.pieces.find((x) => !before.has(x.id))?.id);
    if (ed.glbUrl) await autoMatch(true); // копии рукава сразу находят свободный меш модели
  }
  function removePiece(pc: Piece) {
    if (ed.pieces.length <= 1) return;
    ed.pieces = ed.pieces.filter((x) => x.id !== pc.id);
    layout.reset();
    ed.glbBindings = (ed.glbBindings ?? []).map((b) => (b.pieceId === pc.id ? { mesh: b.mesh, role: 'fabric' as const } : b));
    cur = ed.pieces[0].id;
    renderPiece();
    renderBindings();
    update3d();
  }

  // --- привязка мешей 3D-модели ---
  const bindBox = h('div', { class: 'card' });
  let report: ModelReport | null = null;
  const reload3d = () => preview?.setProduct(ed, true);
  let scaleHint: { factor: number } | null = null;

  /** Сервер сопоставляет меши модели с деталями по форме развёртки; onlyFree — не трогать уже заданное. */
  async function autoMatch(onlyFree = false) {
    if (!ed.glbUrl) return toast('Сначала загрузите GLB-модель.', true);
    try {
      const r = await api<{ bindings: NonNullable<Product['glbBindings']>; matches: Array<{ mesh: string; pieceId: string; score: number }>; scale?: { factor: number }; suggestions: Array<{ pieceId: string; name?: string; side?: Piece['side'] }> }>(`/api/admin/products/${ed.id}/automatch`, { method: 'POST', admin: true, json: { glbUrl: ed.glbUrl } });
      const list = ed.glbBindings ?? [];
      if (!onlyFree) ed.glbBindings = r.bindings.map((b) => ({ ...b }));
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
      layout.refresh();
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
    if (!ed.glbUrl) { bindBox.replaceChildren(h('h2', {}, 'Привязка мешей 3D-модели'), h('div', { class: 'muted small-t' }, 'Сначала загрузите GLB-модель.')); return; }
    const calib = h('input', { type: 'checkbox', 'aria-label': 'Калибровочная сетка' });
    calib.addEventListener('change', () => preview?.setCalibration(calib.checked));
    const rot = h('select', { 'aria-label': 'Поворот модели' }, ...([0, 90, 180, 270] as const).map((d) => h('option', { value: String(d), selected: (ed.glbRotateY ?? 0) === d }, `${d}°`)));
    rot.addEventListener('change', () => { ed.glbRotateY = Number(rot.value) as 0 | 90 | 180 | 270; reload3d(); });
    const rows = (report?.meshes ?? []).map((m) => {
      const b = m.binding;
      const role = h('select', { 'aria-label': `Роль меша ${m.name}` }, ...MESH_ROLES.map(([v, n]) => h('option', { value: v, selected: v === b.role }, n)));
      role.addEventListener('change', () => setBinding(m, { role: role.value as typeof b.role }));
      const piece = h('select', { 'aria-label': `Деталь для меша ${m.name}`, disabled: b.role !== 'print' }, ...ed.pieces.map((p) => h('option', { value: p.id, selected: p.id === b.pieceId }, p.name)));
      piece.addEventListener('change', () => setBinding(m, { pieceId: piece.value }));
      const flip = (label: string, key: 'flipU' | 'flipV') => { const c = h('input', { type: 'checkbox', checked: !!b[key], disabled: b.role !== 'print', 'aria-label': label }); c.addEventListener('change', () => setBinding(m, { [key]: c.checked })); return h('label', { class: 'row small-t' }, c, label); };
      const rotate = h('select', { 'aria-label': 'Поворот развёртки', disabled: b.role !== 'print' }, ...([0, 90, 180, 270] as const).map((d) => h('option', { value: String(d), selected: (b.rotate ?? 0) === d }, `${d}°`)));
      rotate.addEventListener('change', () => setBinding(m, { rotate: Number(rotate.value) as 0 | 90 | 180 | 270 }));
      const row = h('tr', { onmouseenter: () => preview?.highlightMesh(m.key), onmouseleave: () => preview?.highlightMesh(null) },
        h('td', { class: 'thumbs' }, ...(m.thumb ? [h('img', { src: m.thumb, alt: `Развёртка ${m.name}`, width: 48, height: 48 })] : []), ...(b.role === 'print' && b.pieceId ? [h('span', { class: 'muted' }, '→'), pieceThumb(ed.pieces.find((p) => p.id === b.pieceId))] : [])),
        h('td', {}, h('b', {}, m.name), h('div', { class: 'muted small-t' }, `${m.materialName || 'без материала'} · ${m.triangles} треуг.${m.hasUv ? '' : ' · нет UV'}`), ...(m.warning ? [h('div', { class: 'warn small-t' }, m.warning)] : [])),
        h('td', {}, role), h('td', {}, piece), h('td', {}, flip('зеркало ↔', 'flipU'), flip('зеркало ↕', 'flipV')), h('td', {}, rotate));
      return row;
    });
    const oneMesh = (report?.meshes.length ?? 0) <= 1 && ed.pieces.length > 1;
    bindBox.replaceChildren(
      h('h2', {}, 'Привязка мешей 3D-модели'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Модель не нужно готовить под сервис: загрузите GLB из CLO 3D, Blender и т.п. Каждый меш (деталь модели) привяжите к детали выкройки, остальное — цвет ткани, фурнитура или скрыть (манекен). Развёртку сервис приводит к выкройке сам. Если принт на модели повёрнут или зеркален, переключите «зеркало»/«поворот» и сверьтесь с калибровочной сеткой: красная полоса должна быть сверху детали.'),
      ...(oneMesh ? [h('div', { class: 'warn small-t' }, 'В модели один меш, а деталей выкройки несколько. Экспортируйте из CLO отдельные детали (без объединения в один объект), иначе принт нельзя разложить по деталям.')] : []),
      ...(report?.missingPieces.length ? [h('div', { class: 'warn small-t' }, `Не привязаны детали: ${report.missingPieces.join(', ')}.`)] : []),
      h('div', { class: 'row' }, h('button', { class: 'primary small', onclick: () => autoMatch(false) }, '✨ Авто-привязка по форме'), h('span', { class: 'muted small-t' }, 'Сервис сравнит силуэты развёрток модели и деталей и сам подберёт поворот и отражение.')),
      ...(scaleHint ? [h('div', { class: 'warn small-t' }, `Размеры развёрток модели отличаются от лекал в ${Math.round(scaleHint.factor * 1000) / 1000} раза (развёртки CLO в метрах, у всех деталей одинаковое отношение). Скорее всего, при загрузке лекал выбраны не те единицы. `, h('button', { class: 'small', onclick: () => { const f = scaleHint!.factor; scaleHint = null; rescaleAll(f); } }, `Подогнать размеры деталей под модель (×${Math.round(scaleHint.factor * 1000) / 1000})`))] : []),
      h('div', { class: 'row' }, h('label', { class: 'row' }, calib, 'Калибровочная сетка на 3D'), h('span', { class: 'grow' }), h('label', { class: 'row small-t' }, 'Повернуть модель', rot)),
      rows.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['Развёртка → деталь', 'Меш модели', 'Роль', 'Деталь выкройки', 'Ориентация', 'Поворот'].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))) : h('div', { class: 'muted small-t' }, 'Загрузка модели…'));
  }

  // --- сохранение и публикация ---
  const payload = () => ({
    description: ed.description ?? '',
    name: ed.name, fabric: ed.fabric, techniques: ed.techniques, sizes: ed.sizes, colors: ed.colors,
    glbUrl: ed.glbUrl, glbBindings: ed.glbBindings ?? [], glbRotateY: ed.glbRotateY ?? 0,
    pieces: ed.pieces.map((p) => ({ id: p.id, name: p.name, side: p.side, layout: p.layout ?? null, glbKey: p.glbKey, printable: p.printable, centerlineX: p.centerlineX, necklineY: p.necklineY })),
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
  const save = () => api<AdminProduct>(`/api/admin/products/${ed.id}`, { method: 'PUT', admin: true, json: payload() });

  const bar = h('div', { class: 'card' },
    h('div', { class: 'row', style: { flexWrap: 'wrap' } },
      h('button', { onclick: () => { tab = 'products'; shell(); } }, '← К списку'),
      h('span', { class: 'grow' }),
      h('span', { class: ed.status === 'published' ? 'ok' : 'muted' }, ed.status === 'published' ? `Опубликовано, версия ${ed.version}${ed.dirty ? ', есть неопубликованные правки' : ''}` : 'Черновик'),
      h('button', { onclick: () => act(save, 'Сохранено') }, 'Сохранить'),
      h('button', { class: 'primary', onclick: () => act(async () => { await save(); return api<AdminProduct>(`/api/admin/products/${ed.id}/publish`, { method: 'POST', admin: true }); }, 'Опубликовано: клиенты видят новую версию') }, ed.status === 'published' ? 'Опубликовать правки' : 'Опубликовать'),
      ...(ed.status === 'published' ? [h('button', { onclick: () => act(() => api<AdminProduct>(`/api/admin/products/${ed.id}/unpublish`, { method: 'POST', admin: true }), 'Снято с публикации') }, 'Снять с публикации')] : [h('button', { class: 'danger', onclick: async () => { if (!confirm(`Удалить изделие «${ed.name}»?`)) return; act(async () => { await api(`/api/admin/products/${ed.id}`, { method: 'DELETE', admin: true }); return null; }, 'Удалено'); } }, 'Удалить')])),
    ...(ed.problems.length ? [h('div', { class: 'warn small-t' }, 'Перед публикацией: ' + ed.problems.join(' '))] : []),
    status);

  main.replaceChildren(bar, general, sizesBox, colorsBox, layout.panel, pieceBox, bindBox);
  renderPiece();
  renderBindings();
}

// ================= цены =================
function pricingView(main: HTMLElement) {
  guarded(main, async () => {
    const p = await api<Pricing>('/api/admin/pricing', { admin: true });
    const status = h('div');
    const n = (label: string, key: 'baseRubPerMm2' | 'markupShape' | 'markupFloor' | 'colorStep' | 'maxSpotColors' | 'minOrderRub' | 'minOrderBelowQty', hint: string, step: string | number = 'any') => {
      const i = h('input', { type: 'number', step: String(step), value: String(p[key]), 'aria-label': label });
      i.addEventListener('input', () => ((p as any)[key] = i.value === '' ? NaN : Number(i.value)));
      return h('label', { class: 'f' }, h('span', {}, label), i, h('span', { class: 'muted small-t' }, hint));
    };
    const techBox = h('div'), fabBox = h('div'), formBox = h('div');
    const renderTech = () => techBox.replaceChildren(h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['Техника', 'Коэфф.', 'Печать', 'Подложка на тёмном', 'Доп. цвета', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...p.techniques.map((t, i) => {
      const mode = h('select', { 'aria-label': 'Способ печати' }, h('option', { value: 'spot', selected: t.mode === 'spot' }, 'по цветам (формы)'), h('option', { value: 'full', selected: t.mode === 'full' }, 'полноцвет'));
      mode.addEventListener('change', () => (t.mode = mode.value as 'spot' | 'full'));
      const ub = h('input', { type: 'checkbox', checked: t.underbase, 'aria-label': 'Подложка' });
      ub.addEventListener('change', () => (t.underbase = ub.checked));
      return h('tr', {}, h('td', {}, textInput(t.name, (v) => (t.name = v), 'Техника', 60)), h('td', {}, numInput(t.coef, (v) => (t.coef = v), { step: 0.01, label: 'Коэффициент' })), h('td', {}, mode), h('td', {}, ub), h('td', {}, numInput(t.extraColors, (v) => (t.extraColors = v), { min: 0, max: 5, label: 'Доп. цвета' })), h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить', onclick: () => { p.techniques.splice(i, 1); renderTech(); } }, '✕')));
    }))), h('div', {}, h('button', { class: 'small', onclick: () => { p.techniques.push({ name: '', coef: 1, mode: 'spot', underbase: false, extraColors: 0 }); renderTech(); } }, '＋ Техника')));
    const renderFab = () => fabBox.replaceChildren(h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Ткань / изделие'), h('th', {}, 'Коэфф.'), h('th', {}))), h('tbody', {}, ...p.fabrics.map((f, i) => h('tr', {}, h('td', {}, textInput(f.name, (v) => (f.name = v), 'Ткань', 60)), h('td', {}, numInput(f.coef, (v) => (f.coef = v), { step: 0.01, label: 'Коэффициент' })), h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить', onclick: () => { p.fabrics.splice(i, 1); renderFab(); } }, '✕')))))), h('div', {}, h('button', { class: 'small', onclick: () => { p.fabrics.push({ name: '', coef: 1 }); renderFab(); } }, '＋ Ткань')));
    const renderForm = () => formBox.replaceChildren(h('table', { class: 't' }, h('thead', {}, h('tr', {}, h('th', {}, 'Принт до, мм²'), h('th', {}, 'Форма на 1 цвет, ₽'), h('th', {}))), h('tbody', {}, ...p.formTiers.map((t, i) => h('tr', {}, h('td', {}, numInput(t.maxAreaMm2, (v) => (t.maxAreaMm2 = v), { label: 'Площадь' })), h('td', {}, numInput(t.rub, (v) => (t.rub = v), { label: 'Цена формы' })), h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить', onclick: () => { p.formTiers.splice(i, 1); renderForm(); } }, '✕')))))), h('div', {}, h('button', { class: 'small', onclick: () => { p.formTiers.push({ maxAreaMm2: 100000, rub: 0 }); renderForm(); } }, '＋ Формат')));
    renderTech(); renderFab(); renderForm();
    main.replaceChildren(
      h('div', { class: 'card' }, h('h2', {}, 'Формула цены'),
        h('p', { class: 'muted small-t', style: { margin: 0 } }, 'На изделие = площадь принта × цена за мм² × (форма кривой ÷ тираж + пол) × коэфф. техники × коэфф. ткани × (1 + надбавка × (цветов − 1)). Формы — отдельно: цветов × цена формы формата. Цвета: краски принта, +1 подложка на тёмной ткани (если техника с подложкой), + доп. цвета техники.'),
        h('div', { class: 'grid2' }, n('Цена за мм², ₽', 'baseRubPerMm2', 'пластизоль на белой ткани, до наценки'), n('Форма кривой тиража', 'markupShape', 'константа кривой (в таблице — 105.11)'), n('Пол наценки', 'markupFloor', 'наценка при очень большом тираже'), n('Надбавка за цвет', 'colorStep', '0.03 = +3% за каждый цвет сверх первого', 0.01), n('Максимум цветов красками', 'maxSpotColors', 'больше — только полноцвет', 1), n('Минимальный заказ, ₽', 'minOrderRub', '0 — не применять'), n('…для тиража меньше, шт', 'minOrderBelowQty', 'например 50', 1))),
      h('div', { class: 'card' }, h('h2', {}, 'Техники'), techBox),
      h('div', { class: 'card' }, h('h2', {}, 'Ткани и изделия'), fabBox),
      h('div', { class: 'card' }, h('h2', {}, 'Формы'), h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Форма выбирается по площади принта (габарит принта на изделии, мм²; для справки: А4 ≈ 62 000, 28×41 см = 114 800, 38×48 см = 182 400). Принт больше последнего формата не рассчитывается.'), formBox),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => {
        status.replaceChildren();
        try {
          Object.assign(p, await api<Pricing>('/api/admin/pricing', { method: 'PUT', admin: true, json: p }));
          toast('Прайс сохранён. Новые цены действуют сразу.');
        } catch (e) { status.replaceChildren(errorBlock(e)); }
      } }, 'Сохранить прайс')), status));
  });
}

// Новые системные настройки регистрируются в одном меню.
const settingsSections = [
  { title:'Оформление', render:(panel: HTMLElement) => guarded(panel, () => renderBrandingSettings(panel)) },
  { title:'Telegram', render:telegramView },
  { title:'Инфоокно', render:noticeView },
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
    main.replaceChildren(form);
  });
}

// ================= заявки =================
const STATUS: Record<OrderStatus, string> = { new: 'Новая', in_work: 'В работе', done: 'Готово', cancelled: 'Отменена' };

function ordersView(main: HTMLElement) {
  guarded(main, async () => {
    const orders = await api<Order[]>('/api/admin/orders', { admin: true });
    const focus = Number(/order=(\d+)/.exec(location.hash)?.[1] ?? 0);
    const card = h('div', { class: 'card' }, h('header', {}, h('h2', {}, 'Заявки'),
      h('button', { class: 'small', onclick: () => ordersView(main) }, 'Обновить')),
      orders.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {},
        ...['№', 'Дата', 'Клиент', 'Изделие', 'Цена', 'Статус', 'Уведомления', 'Документы'].map(t => h('th', {}, t)))),
        h('tbody', {}, ...orders.map(o => orderRow(o, main, o.id === focus))))) : h('div', { class: 'muted' }, 'Заявок пока нет.'));
    main.replaceChildren(card);
    if (orders.some(o => o.telegram === 'pending' || o.telegram === 'sending')) {
      window.setTimeout(() => { if (card.isConnected) ordersView(main); }, 4000);
    }
  });
}

function orderRow(o: Order, main: HTMLElement, focused: boolean) {
  const sel = h('select', { 'aria-label': 'Статус' }, ...(Object.keys(STATUS) as OrderStatus[]).map((s) => h('option', { value: s, selected: s === o.status }, STATUS[s])));
  sel.addEventListener('change', async () => { try { await api(`/api/admin/orders/${o.id}`, { method: 'PATCH', admin: true, json: { status: sel.value } }); toast('Статус обновлён'); } catch (e) { toast(msg(e), true); } });
  const notice = h('div', { class: 'order-notice small-t' });
  const result = { none: 'не отправлено', pending: 'в очереди', sending: 'отправляется', sent: 'отправлено', failed: 'ошибка' };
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
  notice.append(h('span', { class: o.telegram === 'sent' ? 'ok' : 'muted' }, 'Telegram · ' + result[o.telegram]));
  if (o.telegramError) notice.append(h('div', { class: 'err' }, o.telegramError));
  if (o.telegram === 'failed' || o.telegram === 'none') notice.append(retry('telegram', o.telegram === 'failed' ? 'Повторить отправку' : 'В Telegram'));
  if (o.webhook !== 'none') notice.append(h('span', { class: o.webhook === 'sent' ? 'ok' : 'err' }, 'Webhook · ' + result[o.webhook]));
  if (o.webhook === 'failed') notice.append(h('div', { class: 'err' }, o.webhookError), retry('resend','Повторить webhook'));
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
    h('td', {}, o.productName, h('div', { class: 'muted small-t' }, `${o.technique}, ${o.size}, ${o.quantity} шт.`)),
    h('td', {}, o.price ? rub(o.price.total) : h('span', { class: 'warn', title: o.problems.join(' ') }, 'уточнить'), ...(o.warnings.length ? [h('div', { class: 'warn small-t' }, `предупреждений: ${o.warnings.length}`)] : [])),
    h('td', {}, sel),
    h('td', {}, notice),
    h('td', {}, h('div', { class: 'order-files' }, ...['ТЗ (PDF)', 'Файлы (ZIP)'].map((label, i) => h('button', { class: 'small', onclick: async (e: Event) => {
      const button = e.currentTarget as HTMLButtonElement;
      button.disabled = true;
      try { await download(`/api/admin/orders/${o.id}/export${i ? '' : '?format=pdf'}`, true); }
      catch (e) { toast(msg(e), true); }
      finally { button.disabled = false; }
    } }, label)))));
}

// ================= запуск =================
watchBranding();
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
