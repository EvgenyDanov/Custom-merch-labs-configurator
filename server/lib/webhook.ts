import type { Order } from '../../shared/types';

export interface WebhookConfig {
  url: string;
  /** Публичный адрес сервиса, чтобы в уведомлении была ссылка на заявку в админке. */
  publicUrl?: string;
}

/** Отправляет заявку на сторонний адрес (CRM, Tilda-вебхук, бот). Возвращает текст ошибки или null. */
export async function sendOrderWebhook(cfg: WebhookConfig, order: Order): Promise<string | null> {
  try {
    const r = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event: 'order.created',
        orderId: order.id,
        createdAt: order.createdAt,
        customer: order.customer,
        ...(order.items?.length ? {
          items:order.items,
          multiTotals:order.multiTotals,
          quantity:order.multiTotals?.quantity??order.items.reduce((sum,item)=>sum+item.quantity,0),
          total:order.multiTotals?.total??null,
        }:{
          product: order.productName,
          ...(order.productMode ? {productMode:order.productMode,sizeMode:order.sizeMode} : {}),
          option: order.optionLabel,
          ...(order.colorwayId?{colorwayId:order.colorwayId,colorwayCustomHex:order.colorwayCustomHex,
            menuColor:order.menuColor,optionVisual:order.optionVisual}:{}),
          madeToOrder: order.madeToOrder,
          sewingMinimum: order.sewingMinimum,
          needsApproval: order.needsApproval,
          size: order.size,
          sizeQuantities: order.sizeQuantities,
          color: order.color,
          ...(order.supplierColor ? {colorName:order.colorName, supplierColor:order.supplierColor} : {}),
          technique: order.technique,
          quantity: order.quantity,
          total: order.price?.total ?? null,
          perItem: order.price?.perItem ?? null,
          printTotal: order.price?.printTotal,
          garmentTotal: order.price?.garmentTotal,
          ...(order.price?.includesPrint?{includesPrint:true}:{}),
          ...(order.knownGarmentTotal!==undefined?{knownGarmentTotal:order.knownGarmentTotal}:{}),
        }),
        problems: order.problems,
        warnings: order.warnings,
        adminUrl: cfg.publicUrl ? `${cfg.publicUrl.replace(/\/$/, '')}/admin.html#order=${order.id}` : null,
      }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok ? null : `Ответ ${r.status}`;
  } catch (e) {
    return (e as Error).message || 'Нет связи';
  }
}
