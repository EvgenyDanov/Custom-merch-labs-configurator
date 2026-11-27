import type { Pricing } from '../../shared/types';

/**
 * Начальный прайс для новой установки: только то, что владелец уже решил для custom-merch.ru.
 * Всё редактируется в админке («Цены»), здесь — стартовая точка, а не жёсткие значения.
 *  - наценка за тираж: 105.11 / тираж + 2.4; +3% к переменной части за каждый цвет сверх первого;
 *  - тёмная ткань: подложка = +1 цвет; водные краски и вытравка: +1 цвет; толстовки ×1.5;
 *  - формы: 750 руб/цвет (до 28×41 см), 2750 руб/цвет (до 38×48 см);
 *  - тираж меньше 50 шт: не меньше 4000 руб.
 * Цена за мм² подобрана так, чтобы 100 шт, А4, 4 цвета с подложкой давали ≈133 руб/шт, как в действующем прайсе.
 */
export const DEFAULT_PRICING: Pricing = {
  baseRubPerMm2: 0.00056,
  markupShape: 105.11,
  markupFloor: 2.4,
  colorStep: 0.03,
  maxSpotColors: 6,
  techniques: [
    { name: 'Шелкография, пластизоль', coef: 1, mode: 'spot', underbase: true, extraColors: 0 },
    { name: 'Шелкография, водные краски', coef: 1, mode: 'spot', underbase: true, extraColors: 1 },
    { name: 'Шелкография, вытравка', coef: 1, mode: 'spot', underbase: false, extraColors: 1 },
  ],
  fabrics: [
    { name: 'Футболка, хлопок', coef: 1 },
    { name: 'Толстовка', coef: 1.5 },
  ],
  formTiers: [
    { maxAreaMm2: 280 * 410, rub: 750 },
    { maxAreaMm2: 380 * 480, rub: 2750 },
  ],
  minOrderRub: 4000,
  minOrderBelowQty: 50,
};
