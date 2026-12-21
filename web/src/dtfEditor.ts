import { dtfFormat, formats, initialRates, maxQty, qtySteps, tier, validRub } from '../../shared/dtf';
import type { Pricing, Product } from '../../shared/types';
import { api, h } from './api';

const rub = (v:number) => v.toLocaleString('ru-RU', { maximumFractionDigits:2 }) + ' ₽';
const ranges = qtySteps.map((from,i) => from + '–' + ((qtySteps[i+1] ?? maxQty+1)-1));

export function dtfEditor(pricing: Pricing, products: Product[], errorBlock:(e:unknown)=>HTMLElement, toast:(s:string)=>void) {
  const rates = pricing.dtf ?? structuredClone(initialRates);
  const garments = pricing.garments ?? {};
  const status = h('div', { class:'muted small-t', role:'status' });
  const result = h('div', { class:'dtf-result', 'aria-live':'polite' });
  const matrix = h('div', { class:'dtf-scroll' });
  const save = h('button', { type:'submit', class:'primary', disabled:true }, 'Сохранить цены');
  const body = h('fieldset', { class:'dtf-fields' });
  const form = h('form', { class:'dtf-editor', noValidate:true }, body);
  const dimensions = (label:string, value:number, step:number) => h('input', {
    type:'number', value, min:step, step, 'aria-label':label, oninput:preview,
  });
  const width = dimensions('Ширина, см',16,0.01);
  const height = dimensions('Высота, см',21,0.01);
  const qty = dimensions('Тираж, шт.',50,1);
  function preview() {
    matrix.querySelector('.chosen')?.classList.remove('chosen');
    const f = dtfFormat(width.valueAsNumber*10,height.valueAsNumber*10);
    const count = qty.valueAsNumber, i = tier(count);
    if (!width.checkValidity() || !height.checkValidity() || !width.value || !height.value || count < 1 || !Number.isInteger(count)) {
      result.textContent = 'Проверьте размеры и тираж';
      return;
    }
    if (!f || i < 0) {
      result.textContent = 'По запросу · ' + (!f ? 'больше 38 × 48 см' : 'свыше 1000 шт.');
      return;
    }
    matrix.querySelector('#rate-'+f.key+'-'+i)?.classList.add('chosen');
    const rate = rates[f.key][i];
    if (!validRub(rate)) { result.textContent = 'Проверьте ставку'; return; }
    result.replaceChildren(h('strong',{},rub(rate*count)), h('span',{class:'small-t'},f.name+' · '+rub(rate)+' × '+count+' шт.'));
  }
  function cell(row:(number|null)[], i:number, label:string, key?:string) {
    const input = h('input',{ type:'text', inputMode:'decimal', value:row[i]?.toString().replace('.',',') ?? '', placeholder:'—',
      'aria-label':label+', '+ranges[i]+' шт., ₽', required:!!key, autocomplete:'off' });
    input.oninput = () => {
      const raw = input.value.trim().replace(',','.');
      const v = raw === '' && !key ? null : /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
      input.setCustomValidity(v === null || validRub(v) ? '' : 'Введите сумму от 0,01 до 1 000 000 ₽ с точностью до копейки.');
      row[i] = v;
      save.disabled = false;
      status.textContent = 'Есть несохранённые изменения';
      preview();
    };
    return h('td',{ id:key ? 'rate-'+key+'-'+i : undefined },input);
  }
  function table(first:string, rows:HTMLElement[]) {
    return h('table',{ class:'t dtf-table' },
      h('thead',{},h('tr',{},h('th',{scope:'col'},first),...ranges.map(r=>h('th',{scope:'col'},r)))),
      h('tbody',{},...rows));
  }
  matrix.append(table('Формат', formats.map(f=>h('tr',{},
    h('th',{scope:'row'},f.name,h('div',{class:'muted small-t'},f.w/10+' × '+f.h/10+' см')),
    ...ranges.map((_,i)=>cell(rates[f.key],i,f.name,f.key))))));
  const models = products.map(p=>{
    const row = garments[p.id] ??= qtySteps.map(()=>null);
    return h('tr',{},h('th',{scope:'row'},p.name),...ranges.map((_,i)=>cell(row,i,p.name)));
  });
  const field = (label:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},label),input);
  body.append(
    h('div',{class:'card'},h('header',{},h('h2',{},'ДТФ-печать'),h('span',{class:'muted small-t'},'₽ за одно нанесение')),
      h('div',{class:'muted'},'Столбцы — тираж в штуках. Для каждого принта выбирается наименьший подходящий формат с учётом поворота.'),
      matrix,
      h('div',{class:'dtf-check'},h('div',{},h('h3',{},'Проверить цену'),h('span',{class:'small-t muted'},'Одно нанесение без изделия')),
        field('Ширина, см',width),field('Высота, см',height),field('Тираж, шт.',qty),result)),
    h('details',{class:'card dtf-models'},h('summary',{},'Изделия без печати · ₽ за штуку'),
      h('p',{class:'muted'},'Если цена для тиража не задана, клиент увидит только стоимость печати.'),
      models.length ? h('div',{class:'dtf-scroll'},table('Модель',models)) : h('p',{},'Сначала добавьте изделие.')),
    h('div',{class:'row dtf-save'},save,status));
  preview();
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled || body.disabled) return;
    const invalid = form.querySelector<HTMLInputElement>('.dtf-table input:invalid');
    if (invalid) {
      const section = invalid.closest('details');
      if (section) section.open = true;
      invalid.reportValidity();
      return;
    }
    body.disabled = true;
    try {
      const filled = Object.fromEntries(Object.entries(garments).filter(([,row])=>row.some(v=>v!==null)));
      await api('/api/admin/pricing',{admin:true,method:'PUT',json:{...pricing,dtf:rates,garments:filled}});
      save.disabled = true;
      status.textContent = 'Цены сохранены';
      toast('Прайс обновлён. Цены в оформленных заявках сохранены.');
    } catch (error) {status.replaceChildren(errorBlock(error));}
    finally {body.disabled = false;}
  };
  return form;
}
