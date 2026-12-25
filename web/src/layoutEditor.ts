import type { Placement, Product } from '../../shared/types';
import { arrange, box } from '../../shared/layout';
import { isApparel } from '../../shared/productMode';
import { h } from './api';

export function layoutEditor(product: Product, onSelect: (id: string) => void) {
  const panel = h('div', {});
  const canvas = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  canvas.setAttribute('class', 'layout-board');
  const toolbar = h('div', { class: 'row layout-tools' });
  const status = h('div', { class: 'small-t muted', 'aria-live': 'polite' });
  const hint=h('p',{class:'muted small-t'});
  let selected = product.pieces[0].id;
  let previous: Map<string, Placement | undefined> | undefined;
  let drag: { id: number; x: number; y: number; origin: Placement; node: SVGGElement } | undefined;
  function remember() {
    previous = new Map(product.pieces.map(p => [p.id, p.layout]));
  }
  function commit(value: Placement) {
    remember();
    for (const { piece, x, y, rotation } of arrange(product.pieces,isApparel(product)).items) {
      piece.layout = piece.id === selected ? value : { x, y, rotation };
    }
    refresh();
  }
  function point(e: PointerEvent) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(canvas.getScreenCTM()!.inverse());
  }
  function move(e: PointerEvent): Placement {
    const p = point(e), { origin, x, y } = drag!;
    const snap = (n: number) => Math.round(n / 5) * 5;
    return { x: snap(origin.x + p.x - x), y: snap(origin.y + p.y - y), rotation: origin.rotation };
  }
  canvas.onpointermove = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const { x, y } = move(e);
    drag.node.setAttribute('transform', `translate(${x} ${y})`);
  };
  canvas.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const { x, y } = point(e);
    const changed = Math.hypot(x - drag.x, y - drag.y) > 2;
    const next = move(e);
    drag = undefined;
    if (changed) commit(next);
    else refresh();
  };
  canvas.onpointercancel = () => { drag = undefined; refresh(); };

  function refresh() {
    const { items, left, top, width, height } = arrange(product.pieces,isApparel(product));
    const active = items.find(t => t.piece.id === selected) ?? items[0];
    selected = active.piece.id;
    const pad = Math.max(width, height) * 0.1;
    const font = pad * 0.32;
    canvas.setAttribute('viewBox', `${left - pad} ${top - pad} ${width + 2 * pad} ${height + 2 * pad}`);
    canvas.replaceChildren();
    for (const t of items) {
      const group = document.createElementNS(canvas.namespaceURI!, 'g') as SVGGElement;
      group.setAttribute('transform', `translate(${t.x} ${t.y})`);
      group.classList.toggle('picked', t === active);
      const poly = document.createElementNS(canvas.namespaceURI!, 'polygon');
      poly.setAttribute('points', t.piece.contour.map(pt => pt.join(',')).join(' '));
      poly.setAttribute('transform', `translate(${t.dx} ${t.dy}) rotate(${t.rotation})`);
      const label = document.createElementNS(canvas.namespaceURI!, 'text');
      label.setAttribute('x', String(t.w / 2));
      label.setAttribute('y', String(-font * 0.35));
      label.setAttribute('font-size', String(font));
      label.textContent = t.piece.name.length > 21 ? t.piece.name.slice(0, 20) + '…' : t.piece.name;
      group.append(poly, label);
      group.onpointerdown = e => {
        if (e.button || drag) return;
        e.preventDefault();
        selected = t.piece.id;
        onSelect(selected);
        const { x, y } = point(e);
        drag = { id: e.pointerId, x, y, node: group, origin: { x: t.x, y: t.y, rotation: t.rotation } };
        canvas.querySelector('.picked')?.classList.remove('picked');
        group.classList.add('picked');
        canvas.append(group);
        canvas.setPointerCapture(e.pointerId);
      };
      canvas.append(group);
    }
    const rotate = (by: number) => {
      const rotation = (active.rotation + by + 360) % 360 as Placement['rotation'];
      const { w, h } = box(active.piece, rotation);
      commit({ x: active.x + (active.w - w) / 2, y: active.y + (active.h - h) / 2, rotation });
    };
    toolbar.replaceChildren(
      h('button', { class: 'small', onclick: () => rotate(-90) }, '↶ 90°'),
      h('button', { class: 'small', onclick: () => rotate(90) }, '↷ 90°'),
      h('span', { class: 'grow' }),
      h('button', { class: 'small', disabled: !previous, onclick: () => {
        for (const p of product.pieces) p.layout = previous!.get(p.id);
        previous = undefined;
        refresh();
      } }, 'Отменить'),
      h('button', { class: 'small', onclick: () => {
        remember();
        for (const p of product.pieces) delete p.layout;
        refresh();
      } }, 'Авторасстановка'));
    const overlap = items.some((a,i) => items.slice(i+1).some(b =>
      a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    status.classList.toggle('warn', overlap);
    hint.textContent=isApparel(product)?'Перетаскивайте детали с шагом 5 мм. Поворот меняет только вид раскладки в конструкторе и ТЗ. Размеры и привязка к 3D сохраняются.':'Перетаскивайте зоны с шагом 5 мм. Поворот меняет только расположение на плоском холсте и в ТЗ. Размеры и привязка к 3D сохраняются.';
    status.textContent = overlap ? (isApparel(product)?'Габариты деталей пересекаются. Проверьте раскладку перед публикацией.':'Габариты зон пересекаются. Разместите их отдельно перед публикацией.') :
      (items.some(t => t.piece.layout) ? 'Ручная расстановка' : 'Автоматическая расстановка') + ' · Для обновления конструктора опубликуйте правки.';
  }
  panel.append(hint, toolbar, canvas, status);
  refresh();
  return { panel, refresh, select(id: string) { if (selected !== id) { selected = id; refresh(); } }, reset() { previous = undefined; refresh(); } };
}
