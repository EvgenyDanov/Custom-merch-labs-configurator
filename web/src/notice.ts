import type { Notice } from '../../shared/notice';
import { h } from './api';

/** Разрешаем абзацы, списки и жирный текст. HTML из редактора не исполняется. */
function noticeText(body: string) {
  const content = h('div', { class: 'notice-body', id: 'notice-body' });
  let list: HTMLUListElement | undefined;
  for (const line of body.split(/\r?\n/)) {
    const bullet = /^\s*[-•]\s+/.exec(line);
    if (!bullet) list = undefined;
    if (bullet && !list) {
      list = h('ul', {});
      content.append(list);
    }
    const row = list ? h('li', {}) : h('p', {});
    const parts = line.slice(bullet?.[0].length ?? 0).split(/\*\*([^*]+)\*\*/g);
    parts.forEach((s, i) => row.append(i % 2 ? h('strong', {}, s) : s));
    (list ?? content).append(row);
  }
  return content;
}

export function showNotice(notice: Notice) {
  const dialog = h('dialog', { class: 'notice-dialog', 'aria-labelledby': 'notice-title', 'aria-describedby': 'notice-body' });
  const close = () => dialog.close();
  dialog.append(
    h('header', {}, h('h2', { id: 'notice-title' }, notice.title || 'Информация'),
      h('button', { type:'button', class: 'ghost', 'aria-label':'Закрыть', onclick:close }, '×')),
    noticeText(notice.body),
    h('footer', {},
      notice.linkUrl && h('a', { href:notice.linkUrl, target:'_blank', rel:'noopener noreferrer' }, notice.linkText + ' ↗'),
      h('button', { type:'button', class:'primary', autofocus:true, onclick:close }, notice.closeText)),
  );
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  document.body.append(dialog);
  dialog.showModal();
}
