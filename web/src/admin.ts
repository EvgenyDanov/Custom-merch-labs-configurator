import type { ColorOption, Order, OrderStatus, Piece, Pricing, Product, SizeOption } from '../../shared/types';
import { isDarkColor } from '../../shared/colors';
import { ApiError, api, download, h, setAdminToken, uuid } from './api';
import { Preview3D } from './preview3d';

type AdminProduct = Product & { dirty: boolean; problems: string[] };
type PatternInfo = { id: string; originalName: string; createdAt: string; pieceCount: number };
type PatternFull = PatternInfo & { mmPerUnit: number; warnings: string[]; pieces: Array<{ name: string; contour: Array<[number, number]>; width: number; height: number }> };

const root = document.getElementById('root')!;
const TOKEN_KEY = 'labs-admin-token';
let tab: 'products' | 'patterns' | 'pricing' | 'orders' = 'products';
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
  const names: Array<[typeof tab, string]> = [['products', 'Изделия'], ['patterns', 'Лекала'], ['pricing', 'Цены'], ['orders', 'Заявки']];
  const nav = h('nav', { class: 'nav', 'aria-label': 'Разделы' }, ...names.map(([k, n]) => h('button', { 'aria-current': String(k === tab), onclick: () => { tab = k; shell(); } }, n)));
  const main = h('main', { id: 'main' });
  root.replaceChildren(h('header', {}, h('h1', { style: { fontSize: '18px' } }, 'Конструктор: админка'), nav, h('span', { class: 'grow' }), h('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Открыть конструктор'), h('button', { class: 'small', onclick: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ничего */ } setAdminToken(''); loginView(); } }, 'Выйти')), main);
  preview?.dispose();
  preview = null;
  if (tab === 'products') productsView(main);
  else if (tab === 'patterns') patternsView(main);
  else if (tab === 'pricing') pricingView(main);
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
  const mm = h('input', { type: 'number', step: 'any', min: 0, placeholder: 'авто', 'aria-label': 'Миллиметров в единице SVG' });
  const out = h('div');
  const list = h('div');
  const upload = h('div', { class: 'card' },
    h('h2', {}, 'Загрузить лекала (SVG)'),
    h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Каждая замкнутая фигура верхнего уровня станет деталью. Имя детали берётся из id или названия слоя («Перед», «Спинка», «Рукав левый»). Масштаб определяется по width/viewBox; если в файле нет единиц, укажите, сколько миллиметров в одной единице.'),
    h('div', { class: 'row' }, file, h('div', { style: { width: '150px' } }, field('мм в единице', mm)), h('button', { class: 'primary', onclick: async () => {
      const f = file.files?.[0];
      if (!f) return toast('Выберите файл SVG.', true);
      const fd = new FormData();
      fd.append('file', f);
      if (mm.value) fd.append('mmPerUnit', mm.value);
      try {
        const p = await api<PatternFull>('/api/admin/patterns', { method: 'POST', body: fd, admin: true });
        out.replaceChildren(patternCard(p));
        file.value = '';
        loadList();
      } catch (e) {
        out.replaceChildren(errorBlock(e));
      }
    } }, 'Загрузить')),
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
  let selZone = 0;
  const status = h('div');
  let redraw3d = 0;
  const update3d = () => {
    clearTimeout(redraw3d);
    redraw3d = window.setTimeout(() => preview?.setProduct(ed, true), 120);
  };

  const piece = () => ed.pieces.find((p) => p.id === cur)!;
  const frontOf = () => ed.pieces.find((p) => p.side === 'front') ?? ed.pieces[0];

    // --- общие свойства ---
  const general = h('div', { class: 'card' },
    h('h2', {}, 'Изделие'),
    h('div', { class: 'grid2' }, field('Название', textInput(ed.name, (v) => (ed.name = v), 'Название')),
      field('Ткань (из прайса)', (() => { const s = h('select', { 'aria-label': 'Ткань' }, ...pricing.fabrics.map((f) => h('option', { value: f.name, selected: f.name === ed.fabric }, `${f.name} (×${f.coef})`))); s.addEventListener('change', () => (ed.fabric = s.value)); return s; })())),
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
              status.textContent = `Загружено: ${res.url}`;
              status.style.color = 'var(--ok)';
              toast('GLB загружен. Сохраните изделие.');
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
  const view3d = h('div', { class: 'view' });
  const fieldsBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

  const renderPieceTabs = () => h('div', { class: 'chips', role: 'tablist' }, ...ed.pieces.map((p) => h('button', { class: 'chip', role: 'tab', 'aria-pressed': String(p.id === cur), onclick: () => { cur = p.id; selZone = 0; renderPiece(); } }, p.name)));

  function renderPiece() {
  const pc = piece();
  pieceBox.replaceChildren(
    h('h2', {}, 'Детали, зоны печати и 3D'),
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
  drawZones(pc);
  renderFields(pc);
  if (!preview) {
    preview = new Preview3D(view3d);
    preview.setShowZones(true);
    preview.setProduct(ed);
  }
}

  function renderFields(pc: Piece) {
    const sides: Array<[Piece['side'], string]> = [['front', 'Перед'], ['back', 'Спина'], ['left', 'Левый рукав'], ['right', 'Правый рукав'], ['other', 'Другое']];
    const side = h('select', { 'aria-label': 'Сторона' }, ...sides.map(([v, n]) => h('option', { value: v, selected: v === pc.side }, n)));
    side.addEventListener('change', () => { pc.side = side.value as Piece['side']; });
    const zone = pc.zones[selZone];
    const zonesTable = h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['Зона', 'x, мм', 'y, мм', 'ширина', 'высота', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...pc.zones.map((z, i) => {
      const refresh = () => { drawZones(pc); update3d(); };
      return h('tr', { class: i === selZone ? 'sel' : '', onclick: () => { selZone = i; drawZones(pc); } },
        h('td', {}, textInput(z.label, (v) => (z.label = v), 'Название зоны', 80)),
        h('td', {}, numInput(Math.round(z.x), (v) => { z.x = v; refresh(); }, { label: 'x' })),
        h('td', {}, numInput(Math.round(z.y), (v) => { z.y = v; refresh(); }, { label: 'y' })),
        h('td', {}, numInput(Math.round(z.w), (v) => { z.w = v; refresh(); }, { label: 'ширина' })),
        h('td', {}, numInput(Math.round(z.h), (v) => { z.h = v; refresh(); }, { label: 'высота' })),
        h('td', {}, h('button', { class: 'small danger', 'aria-label': 'Удалить зону', onclick: (e: Event) => { e.stopPropagation(); pc.zones.splice(i, 1); selZone = 0; renderFields(pc); drawZones(pc); update3d(); } }, '✕')));
    })));
    fieldsBox.replaceChildren(
      h('div', { class: 'grid2' }, field('Название детали', textInput(pc.name, (v) => (pc.name = v), 'Название детали', 80)), field('Сторона', side)),
      field('Ключ детали в GLB', h('input', { type: 'text', value: pc.glbKey, readOnly: true, 'aria-label': 'Ключ детали в GLB' })),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, `Габарит детали ${Math.round(pc.width)} × ${Math.round(pc.height)} мм. Зоны можно двигать и менять размер на схеме. Принт вне зон не печатается.`),
      h('h3', {}, 'Контрольные линии для размерных отступов'),
      h('p', { class: 'muted small-t', style: { margin: 0 } }, 'Укажите координаты линии центра детали и контрольной линии горловины в системе координат лекала. Эти линии используются в размерных обозначениях выбранного принта.'),
      h('div', { class: 'grid2' },
        field('Центральная линия X, мм', (() => { const i = h('input', { type: 'number', min: 0, max: pc.width, step: 0.5, value: pc.centerlineX === undefined ? '' : String(pc.centerlineX), 'aria-label': 'Центральная линия X' }); i.addEventListener('input', () => { pc.centerlineX = i.value === '' ? undefined : Number(i.value); }); return i; })()),
        field('Контрольная линия горловины Y, мм', (() => { const i = h('input', { type: 'number', min: 0, max: pc.height, step: 0.5, value: pc.necklineY === undefined ? '' : String(pc.necklineY), 'aria-label': 'Контрольная линия горловины Y' }); i.addEventListener('input', () => { pc.necklineY = i.value === '' ? undefined : Number(i.value); }); return i; })())),
      h('div', { class: 'scroll-x' }, zonesTable),
      h('div', {}, h('button', { class: 'small', disabled: pc.zones.length >= 10, onclick: () => { pc.zones.push({ id: uuid(), label: `Зона ${pc.zones.length + 1}`, x: Math.round(pc.width * 0.2), y: Math.round(pc.height * 0.2), w: Math.round(pc.width * 0.6), h: Math.round(pc.height * 0.4) }); selZone = pc.zones.length - 1; renderFields(pc); drawZones(pc); update3d(); } }, '＋ Зона')),
      ...(zone ? [] : [h('div', { class: 'warn small-t' }, 'У детали нет зон печати.')]));
  }

  /** Схема детали с зонами: зоны двигаются мышью/пальцем, за угол меняется размер. */
  function drawZones(pc: Piece) {
    const ns = 'http://www.w3.org/2000/svg';
    const pad = Math.max(pc.width, pc.height) * 0.04;
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'zone-svg');
    svg.setAttribute('viewBox', `${-pad} ${-pad} ${pc.width + 2 * pad} ${pc.height + 2 * pad}`);
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'contour');
    path.setAttribute('d', 'M' + pc.contour.map(([x, y]) => `${x} ${y}`).join('L') + 'Z');
    svg.append(path);
    const toMm = (e: PointerEvent) => { const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; const m = svg.getScreenCTM()!.inverse(); const r = pt.matrixTransform(m); return [r.x, r.y] as const; };
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    pc.zones.forEach((z, i) => {
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('class', 'zone' + (i === selZone ? ' on' : ''));
      const set = () => { rect.setAttribute('x', String(z.x)); rect.setAttribute('y', String(z.y)); rect.setAttribute('width', String(z.w)); rect.setAttribute('height', String(z.h)); };
      set();
      const hr = Math.max(pc.width, pc.height) * 0.018;
      const handle = document.createElementNS(ns, 'circle');
      handle.setAttribute('class', 'handle');
      handle.setAttribute('r', String(hr));
      const setH = () => { handle.setAttribute('cx', String(z.x + z.w)); handle.setAttribute('cy', String(z.y + z.h)); };
      setH();
      /** Тянем элемент: onMove получает сдвиг в мм и снимок зоны на момент нажатия. */
      const drag = (el: Element, onMove: (dx: number, dy: number, start: { x: number; y: number; w: number; h: number }) => void) => {
        el.addEventListener('pointerdown', (ev) => {
          const e = ev as PointerEvent;
          e.preventDefault();
          e.stopPropagation();
          el.setPointerCapture(e.pointerId);
          if (selZone !== i) {
            selZone = i;
            svg.querySelectorAll('.zone').forEach((r, k) => r.classList.toggle('on', k === i));
          }
          const [sx, sy] = toMm(e);
          const start = { x: z.x, y: z.y, w: z.w, h: z.h };
          const move = (m: Event) => {
            const [x, y] = toMm(m as PointerEvent);
            onMove(x - sx, y - sy, start);
            set();
            setH();
            update3d();
          };
          const up = () => {
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
            el.removeEventListener('pointercancel', up);
            renderFields(pc);
          };
          el.addEventListener('pointermove', move);
          el.addEventListener('pointerup', up);
          el.addEventListener('pointercancel', up);
        });
      };
      drag(rect, (dx, dy, s0) => { z.x = Math.round(clamp(s0.x + dx, 0, pc.width - z.w)); z.y = Math.round(clamp(s0.y + dy, 0, pc.height - z.h)); });
      drag(handle, (dx, dy, s0) => { z.w = Math.round(clamp(s0.w + dx, 5, pc.width - z.x)); z.h = Math.round(clamp(s0.h + dy, 5, pc.height - z.y)); });
      svg.append(rect, handle);
    });
    view2d.replaceChildren(svg);
  }

  // --- сохранение и публикация ---
  const payload = () => ({
    name: ed.name, fabric: ed.fabric, techniques: ed.techniques, sizes: ed.sizes, colors: ed.colors,
    glbUrl: ed.glbUrl,
    pieces: ed.pieces.map((p) => ({ id: p.id, name: p.name, side: p.side, glbKey: p.glbKey, zones: p.zones, centerlineX: p.centerlineX, necklineY: p.necklineY })),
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

  main.replaceChildren(bar, general, sizesBox, colorsBox, pieceBox);
  renderPiece();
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

// ================= заявки =================
const STATUS: Record<OrderStatus, string> = { new: 'Новая', in_work: 'В работе', done: 'Готово', cancelled: 'Отменена' };

function ordersView(main: HTMLElement) {
  guarded(main, async () => {
    const orders = await api<Order[]>('/api/admin/orders', { admin: true });
    const focus = Number(/order=(\d+)/.exec(location.hash)?.[1] ?? 0);
    main.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Заявки'),
      orders.length ? h('div', { class: 'scroll-x' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ...['№', 'Дата', 'Клиент', 'Изделие', 'Цена', 'Статус', 'Уведомление', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...orders.map((o) => orderRow(o, main, o.id === focus))))) : h('div', { class: 'muted' }, 'Заявок пока нет.')));
  });
}

function orderRow(o: Order, main: HTMLElement, focused: boolean) {
  const sel = h('select', { 'aria-label': 'Статус' }, ...(Object.keys(STATUS) as OrderStatus[]).map((s) => h('option', { value: s, selected: s === o.status }, STATUS[s])));
  sel.addEventListener('change', async () => { try { await api(`/api/admin/orders/${o.id}`, { method: 'PATCH', admin: true, json: { status: sel.value } }); toast('Статус обновлён'); } catch (e) { toast(msg(e), true); } });
  const hook = o.webhook === 'sent' ? h('span', { class: 'ok' }, 'отправлено') : o.webhook === 'failed' ? h('span', { class: 'err', title: o.webhookError }, 'ошибка') : h('span', { class: 'muted' }, '—');
  return h('tr', { class: focused ? 'sel' : '' },
    h('td', {}, String(o.id)), h('td', {}, fmtDate(o.createdAt)),
    h('td', {}, h('b', {}, o.customer.name), h('div', { class: 'small-t' }, [o.customer.phone, o.customer.email].filter(Boolean).join(', ')), ...(o.customer.comment ? [h('div', { class: 'muted small-t' }, o.customer.comment)] : [])),
    h('td', {}, o.productName, h('div', { class: 'muted small-t' }, `${o.technique}, ${o.size}, ${o.quantity} шт.`)),
    h('td', {}, o.price ? rub(o.price.total) : h('span', { class: 'warn', title: o.problems.join(' ') }, 'уточнить'), ...(o.warnings.length ? [h('div', { class: 'warn small-t' }, `предупреждений: ${o.warnings.length}`)] : [])),
    h('td', {}, sel),
    h('td', {}, hook, ...(o.webhook === 'failed' ? [h('div', { class: 'small-t err' }, o.webhookError), h('button', { class: 'small', onclick: async () => { try { await api(`/api/admin/orders/${o.id}/resend`, { method: 'POST', admin: true }); toast('Отправлено повторно'); ordersView(main); } catch (e) { toast(msg(e), true); } } }, 'Повторить')] : [])),
    h('td', {}, h('button', { class: 'small', onclick: async () => { try { await download(`/api/admin/orders/${o.id}/export`, true); } catch (e) { toast(msg(e), true); } } }, 'Файлы')));
}

// ================= запуск =================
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
