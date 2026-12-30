import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { Customer, MultiOrderSnapshot, Order, OrderSnapshot, OrderStatus, Pattern, Pricing, Product, Project } from '../../shared/types';
import { isMultiOrderSnapshot, summarizeMultiOrderLine, colorwayOrderDetails } from '../../shared/multiOrder';
import type { OrderDraftRecord } from './orderDrafts';
import { DEFAULT_PRICING } from './defaultPricing';
import { optionLabel, sewing } from '../../shared/productOptions';
import { productMode, sizeMode } from '../../shared/productMode';
import { supplierColorLabel } from '../../shared/supplierPalettes';
import { snapshotTechniqueLabel } from '../../shared/printPlanLabels';
import { DTF_NAME, initialRates } from '../../shared/dtf';
import type { Notice } from '../../shared/notice';
import {checkedUploadOpacityProof,type UploadOpacityProof} from './uploadOpacityProof';

/** Миграции применяются по порядку; номер = PRAGMA user_version. Менять уже выпущенные нельзя, только добавлять. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE patterns (
    id TEXT PRIMARY KEY,
    original_name TEXT NOT NULL,
    mm_per_unit REAL NOT NULL,
    pieces TEXT NOT NULL,
    warnings TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    version INTEGER NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE product_versions (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    data TEXT NOT NULL,
    published_at TEXT NOT NULL,
    PRIMARY KEY (product_id, version)
  );
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ordered_at TEXT
  );
  CREATE INDEX projects_updated ON projects(updated_at);
  CREATE TABLE uploads (
    file TEXT PRIMARY KEY,
    width_px INTEGER NOT NULL,
    height_px INTEGER NOT NULL,
    palette TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    status TEXT NOT NULL,
    customer TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    webhook TEXT NOT NULL,
    webhook_error TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
  ALTER TABLE orders ADD COLUMN telegram TEXT NOT NULL DEFAULT 'none';
  ALTER TABLE orders ADD COLUMN telegram_error TEXT NOT NULL DEFAULT '';
  `,
  `ALTER TABLE orders ADD COLUMN telegram_preview TEXT;`,
  `
  CREATE TABLE order_drafts (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX order_drafts_updated ON order_drafts(updated_at);
  CREATE INDEX orders_project_id ON orders(project_id);
  CREATE TABLE order_draft_submissions (
    draft_id TEXT NOT NULL REFERENCES order_drafts(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
    PRIMARY KEY (draft_id, revision)
  );
  `,
  `
  CREATE TABLE upload_opacity_proofs (
    file TEXT PRIMARY KEY REFERENCES uploads(file) ON DELETE CASCADE,
    revision TEXT NOT NULL CHECK(length(revision)>0 AND length(revision)<=128),
    sha256 TEXT NOT NULL CHECK(length(sha256)=64),
    byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 41943040),
    width_px INTEGER NOT NULL CHECK(width_px BETWEEN 1 AND 12000),
    height_px INTEGER NOT NULL CHECK(height_px BETWEEN 1 AND 12000),
    CHECK(width_px*height_px>4000000 AND width_px*height_px<=40000000)
  );
  `,
  `
  ALTER TABLE orders ADD COLUMN telegram_progress TEXT;
  CREATE TABLE order_download_links (
    digest TEXT PRIMARY KEY CHECK(length(digest)=64),
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    format TEXT NOT NULL CHECK(format IN ('pdf','zip')),
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX order_download_links_expiry ON order_download_links(expires_at);
  `,
  `
  CREATE TABLE eskiz_intake_deliveries (
    order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,source_label TEXT NOT NULL,manifest BLOB NOT NULL CHECK(length(manifest) BETWEEN 1 AND 524288),
    sha256 TEXT NOT NULL CHECK(length(sha256)=64),state TEXT NOT NULL CHECK(state IN ('pending','sent','failed')),
    request_id TEXT,error_code TEXT CHECK(error_code IS NULL OR error_code IN ('auth','conflict','large','invalid','busy','unknown','response','rejected')),attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),created_at TEXT NOT NULL,last_attempt TEXT,
    CHECK((state='sent' AND request_id IS NOT NULL AND error_code IS NULL) OR (state='failed' AND request_id IS NULL AND error_code IS NOT NULL) OR (state='pending' AND request_id IS NULL AND error_code IS NULL))
  );
  CREATE TRIGGER eskiz_intake_pin BEFORE UPDATE OF order_id,origin,source_label,manifest,sha256,created_at ON eskiz_intake_deliveries
    BEGIN SELECT RAISE(ABORT,'Eskiz manifest is immutable'); END;
  CREATE TRIGGER eskiz_intake_sent BEFORE UPDATE ON eskiz_intake_deliveries WHEN OLD.state='sent'
    BEGIN SELECT RAISE(ABORT,'Eskiz receipt is immutable'); END;
  `,
  `
  ALTER TABLE eskiz_intake_deliveries ADD COLUMN key_fingerprint TEXT CHECK(key_fingerprint IS NULL OR length(key_fingerprint)=64);
  CREATE TRIGGER eskiz_intake_key_required BEFORE INSERT ON eskiz_intake_deliveries WHEN NEW.key_fingerprint IS NULL
    BEGIN SELECT RAISE(ABORT,'Eskiz credential fingerprint required'); END;
  CREATE TRIGGER eskiz_intake_key_pin BEFORE UPDATE OF key_fingerprint ON eskiz_intake_deliveries
    BEGIN SELECT RAISE(ABORT,'Eskiz credential binding is immutable'); END;
  CREATE TRIGGER eskiz_intake_unique_receipt BEFORE UPDATE OF request_id ON eskiz_intake_deliveries
    WHEN NEW.request_id IS NOT NULL AND EXISTS(SELECT 1 FROM eskiz_intake_deliveries d WHERE d.origin=NEW.origin AND lower(d.request_id)=lower(NEW.request_id) AND d.order_id!=NEW.order_id)
    BEGIN SELECT RAISE(ABORT,'Eskiz receipt already belongs to another order'); END;
  CREATE TRIGGER eskiz_intake_unique_receipt_insert BEFORE INSERT ON eskiz_intake_deliveries
    WHEN NEW.request_id IS NOT NULL AND EXISTS(SELECT 1 FROM eskiz_intake_deliveries d WHERE d.origin=NEW.origin AND lower(d.request_id)=lower(NEW.request_id) AND d.order_id!=NEW.order_id)
    BEGIN SELECT RAISE(ABORT,'Eskiz receipt already belongs to another order'); END;
  `,
];

export type OrderDownloadFormat = 'pdf' | 'zip';
export const ORDER_DOWNLOAD_LINK_TTL_MS = 7 * 86400_000;
export interface TelegramDeliveryProgress {
  bot:string;
  chatId:number;
  header?:boolean;
  pdf?:boolean;
  zip?:boolean;
  pdfLink?:number; // expiry in epoch ms
  zipLink?:number;
}
const digestDownloadToken=(token:string)=>createHash('sha256').update(token,'ascii').digest('hex');

export interface UploadRow {
  file: string;
  widthPx: number;
  heightPx: number;
  palette: string[];
  createdAt: string;
}

export class Db {
  readonly db: Database.Database;
  readonly uploadsDir: string;
  readonly patternsDir: string;

  constructor(public dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.patternsDir = path.join(dataDir, 'patterns');
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.patternsDir, { recursive: true });
    this.db = new Database(path.join(dataDir, 'labs.db'));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
    if (!this.getSetting('pricing')) this.setSetting('pricing', JSON.stringify(DEFAULT_PRICING));
  }

  private migrate() {
    const current = this.db.pragma('user_version', { simple: true }) as number;
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v]);
        this.db.pragma(`user_version = ${v + 1}`);
      })();
    }
  }

  close() {
    this.db.close();
  }

  // ---- настройки ----
  getSetting(key: string): string | null {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }
  setSetting(key: string, value: string) {
    this.db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
  getNotice(): Notice | null {
    const raw = this.getSetting('notice');
    return raw ? JSON.parse(raw) : null;
  }
  setNotice(notice: Notice | null) {
    if (notice) this.setSetting('notice', JSON.stringify(notice));
    else this.db.prepare("DELETE FROM settings WHERE key='notice'").run();
  }
  getPricing(): Pricing {
    const pricing = JSON.parse(this.getSetting('pricing')!) as Pricing;
    pricing.dtf ??= structuredClone(initialRates);
    // Новые карточки начинают с ДТФ. Старые техники сохраняют ссылки на свои тарифы.
    pricing.techniques = [
      {name:DTF_NAME, mode:'full', coef:1, underbase:false, extraColors:0},
      ...pricing.techniques.filter(t => t.name !== DTF_NAME),
    ];
    return pricing;
  }
  setPricing(p: Pricing) {
    this.setSetting('pricing', JSON.stringify(p));
  }

  // ---- лекала ----
  insertPattern(p: Pattern) {
    this.db
      .prepare('INSERT INTO patterns(id, original_name, mm_per_unit, pieces, warnings, created_at) VALUES(?,?,?,?,?,?)')
      .run(p.id, p.originalName, p.mmPerUnit, JSON.stringify(p.pieces), JSON.stringify(p.warnings), p.createdAt);
  }
  private patternRow(r: any): Pattern {
    return { id: r.id, originalName: r.original_name, mmPerUnit: r.mm_per_unit, pieces: JSON.parse(r.pieces), warnings: JSON.parse(r.warnings), createdAt: r.created_at };
  }
  getPattern(id: string): Pattern | null {
    const r = this.db.prepare('SELECT * FROM patterns WHERE id = ?').get(id);
    return r ? this.patternRow(r) : null;
  }
  listPatterns(): Array<Pick<Pattern, 'id' | 'originalName' | 'createdAt'> & { pieceCount: number }> {
    return (this.db.prepare('SELECT * FROM patterns ORDER BY created_at DESC').all() as any[]).map((r) => ({
      id: r.id,
      originalName: r.original_name,
      createdAt: r.created_at,
      pieceCount: JSON.parse(r.pieces).length,
    }));
  }

  // ---- изделия ----
  private normalizeProduct(raw: Product): Product {
    const counts = new Map<string, number>();
    raw.pieces = (raw.pieces ?? []).map((piece) => {
      if (piece.glbKey) return piece;
      const n = (counts.get(piece.side) ?? 0) + 1;
      counts.set(piece.side, n);
      return { ...piece, glbKey: `${piece.side}-${n}` };
    });
    return raw;
  }

  insertProduct(p: Product) {
    this.db.prepare('INSERT INTO products(id, status, version, data, created_at, updated_at) VALUES(?,?,?,?,?,?)').run(p.id, p.status, p.version, JSON.stringify(p), p.createdAt, p.updatedAt);
  }
  saveProduct(p: Product) {
    this.db.prepare('UPDATE products SET status = ?, version = ?, data = ?, updated_at = ? WHERE id = ?').run(p.status, p.version, JSON.stringify(p), p.updatedAt, p.id);
  }
  getProduct(id: string): Product | null {
    const r = this.db.prepare('SELECT data FROM products WHERE id = ?').get(id) as { data: string } | undefined;
    return r ? this.normalizeProduct(JSON.parse(r.data) as Product) : null;
  }
  private catalogOrder(products:Product[],labels?:Map<string,string>) {
    const ids:string[]=JSON.parse(this.getSetting('product-order')??'[]');
    const rank=new Map(ids.map((id,i)=>[id,i]));
    return products.sort((a,b)=>(rank.get(a.id)??ids.length)-(rank.get(b.id)??ids.length)
      || (labels?.get(a.id)??a.name).localeCompare(labels?.get(b.id)??b.name,'ru') || a.id.localeCompare(b.id));
  }
  listProducts(): Product[] {
    return this.catalogOrder((this.db.prepare('SELECT data FROM products').all() as Array<{data:string}>).map(r=>this.normalizeProduct(JSON.parse(r.data) as Product)));
  }
  /** Публикация: версия растёт, рабочая копия сохраняется как неизменяемый снимок. */
  publishProduct(p: Product, at: string): Product {
    return this.db.transaction(() => {
      const next: Product = { ...p, status: 'published', version: p.version + 1, updatedAt: at };
      this.saveProduct(next);
      this.db.prepare('INSERT INTO product_versions(product_id, version, data, published_at) VALUES(?,?,?,?)').run(next.id, next.version, JSON.stringify(next), at);
      return next;
    })();
  }
  /** Версия изделия, на которой сделан проект. */
  getProductVersion(productId: string, version: number): Product | null {
    const r = this.db.prepare('SELECT data FROM product_versions WHERE product_id = ? AND version = ?').get(productId, version) as { data: string } | undefined;
    return r ? (JSON.parse(r.data) as Product) : null;
  }
  /** Опубликованные изделия для пользователей — всегда последняя опубликованная версия. */
  listPublished(): Product[] {
    const rows=this.db.prepare(`SELECT v.data, json_extract(p.data,'$.name') AS label
      FROM products p JOIN product_versions v ON p.id=v.product_id AND p.version=v.version
      WHERE p.status='published'`).all() as {data:string;label:string}[];
    const published=rows.map(row=>JSON.parse(row.data) as Product);
    const labels=new Map(published.map((p,i)=>[p.id,rows[i].label]));
    return this.catalogOrder(published,labels);
  }
  getPublished(id: string): Product | null {
    const p = this.getProduct(id);
    return p && p.status === 'published' ? this.getProductVersion(id, p.version) : null;
  }
  deleteProduct(id: string, includeProjects: boolean) {
    return this.db.transaction(() => {
      const order = this.db.prepare('SELECT o.id FROM orders o JOIN projects p ON p.id=o.project_id WHERE p.product_id=? LIMIT 1').get(id) as {id:number}|undefined;
      if (order) return {error:'С изделием связана заявка №'+order.id+'. Сначала удалите её в разделе «Заявки».'};
      // Состав отправленного набора может отличаться от живого черновика.
      // Проверяем именно неизменяемые снимки всех заявок, а не только первую позицию.
      const multi=this.db.prepare(`SELECT o.id FROM orders o WHERE json_extract(o.snapshot,'$.kind')='multi'
        AND EXISTS(SELECT 1 FROM json_each(o.snapshot,'$.items') i WHERE json_extract(i.value,'$.project.productId')=?) LIMIT 1`).get(id) as {id:number}|undefined;
      if(multi)return {error:'С изделием связана заявка №'+multi.id+'. Сначала удалите её в разделе «Заявки».'};
      const draftOrder=this.db.prepare(`SELECT o.id FROM orders o JOIN order_drafts d ON d.id=o.project_id
        WHERE EXISTS(SELECT 1 FROM json_each(d.data) i WHERE json_extract(i.value,'$.project.productId')=?) LIMIT 1`).get(id) as {id:number}|undefined;
      if(draftOrder)return {error:'Изделие входит в сохранённый набор, связанный с заявкой №'+draftOrder.id+'. Сначала исключите изделие из набора или удалите заявку.'};
      const draft=this.db.prepare(`SELECT 1 FROM order_drafts d WHERE EXISTS(SELECT 1 FROM json_each(d.data) i
        WHERE json_extract(i.value,'$.project.productId')=?) LIMIT 1`).get(id);
      if (!includeProjects && draft) return {error:'Подтвердите удаление сохранённых макетов изделия (в том числе наборов).'};
      if (!includeProjects && this.db.prepare('SELECT 1 FROM projects WHERE product_id=? LIMIT 1').get(id)) {
        return {error:'Подтвердите удаление сохранённых макетов изделия.'};
      }
      this.db.prepare('DELETE FROM projects WHERE product_id=?').run(id);
      // Подтверждённое удаление сохранённых макетов удаляет черновик набора
      // целиком, не превращая его незаметно в другую композицию.
      this.db.prepare(`DELETE FROM order_drafts WHERE EXISTS(SELECT 1 FROM json_each(order_drafts.data) i
        WHERE json_extract(i.value,'$.project.productId')=?)`).run(id);
      this.db.prepare('DELETE FROM products WHERE id=?').run(id);
      return {ok:true};
    })();
  }

  deleteOrder(id:number) {
    return this.db.prepare("DELETE FROM orders WHERE id=? AND telegram!='sending'").run(id).changes;
  }

  // ---- проекты ----
  insertProject(p: Project) {
    this.db.prepare('INSERT INTO projects(id, product_id, data, created_at, updated_at) VALUES(?,?,?,?,?)').run(p.id, p.productId, JSON.stringify(p), p.createdAt, p.updatedAt);
  }
  saveProject(p: Project) {
    this.db.prepare('UPDATE projects SET data = ?, updated_at = ?, ordered_at = ? WHERE id = ?').run(JSON.stringify(p), p.updatedAt, p.orderedAt ?? null, p.id);
  }
  getProject(id: string): Project | null {
    const r = this.db.prepare('SELECT data, ordered_at FROM projects WHERE id = ?').get(id) as { data: string; ordered_at: string | null } | undefined;
    return r ? (JSON.parse(r.data) as Project) : null;
  }

  // ---- наборы изделий ----
  insertOrderDraft(draft:OrderDraftRecord) {
    this.db.prepare('INSERT INTO order_drafts(id,revision,data,created_at,updated_at) VALUES(?,?,?,?,?)')
      .run(draft.id,draft.revision,JSON.stringify(draft.items),draft.createdAt,draft.updatedAt);
  }
  getOrderDraft(id:string):OrderDraftRecord|null {
    const row=this.db.prepare('SELECT * FROM order_drafts WHERE id=?').get(id) as
      {id:string;revision:number;data:string;created_at:string;updated_at:string}|undefined;
    return row?{id:row.id,revision:row.revision,items:JSON.parse(row.data),createdAt:row.created_at,updatedAt:row.updated_at}:null;
  }
  updateOrderDraft(draft:OrderDraftRecord,previousRevision:number):boolean {
    return this.db.prepare('UPDATE order_drafts SET revision=?, data=?, updated_at=? WHERE id=? AND revision=?')
      .run(draft.revision,JSON.stringify(draft.items),draft.updatedAt,draft.id,previousRevision).changes===1;
  }
  getDraftSubmission(draftId:string,revision:number):number|null {
    const row=this.db.prepare('SELECT order_id FROM order_draft_submissions WHERE draft_id=? AND revision=?')
      .get(draftId,revision) as {order_id:number}|undefined;
    return row?.order_id??null;
  }
  /** Снимок заказа и ключ идемпотентности одной версии создаются в одной транзакции. */
  insertMultiOrder(draftId:string,revision:number,customer:Customer,snapshot:MultiOrderSnapshot,at:string,queueTelegram=false):
    {orderId:number;created:boolean}|null {
    return this.db.transaction(()=>{
      const previous=this.getDraftSubmission(draftId,revision);
      if(previous!==null)return {orderId:previous,created:false};
      const current=this.db.prepare('SELECT revision FROM order_drafts WHERE id=?').get(draftId) as {revision:number}|undefined;
      if(!current||current.revision!==revision)return null;
      const orderId=this.insertOrder(draftId,customer,snapshot,at,queueTelegram);
      this.db.prepare('INSERT INTO order_draft_submissions(draft_id,revision,order_id) VALUES(?,?,?)').run(draftId,revision,orderId);
      return {orderId,created:true};
    }).immediate();
  }

  // ---- загрузки ----
  insertUpload(u: UploadRow, opacity?:UploadOpacityProof) {
    const insert=()=>this.db.prepare('INSERT INTO uploads(file, width_px, height_px, palette, created_at) VALUES(?,?,?,?,?)').run(u.file, u.widthPx, u.heightPx, JSON.stringify(u.palette), u.createdAt);
    if(!opacity){insert();return;}
    const p=checkedUploadOpacityProof(opacity);
    if(!p||p.file!==u.file||p.widthPx!==u.widthPx||p.heightPx!==u.heightPx)throw new Error('Invalid upload opacity provenance');
    this.db.transaction(()=>{
      insert();
      this.db.prepare('INSERT INTO upload_opacity_proofs(file,revision,sha256,byte_length,width_px,height_px) VALUES(?,?,?,?,?,?)').run(p.file,p.revision,p.sha256,p.byteLength,p.widthPx,p.heightPx);
    })();
  }
  /** Internal-only proof: never serialized as part of UploadRow/project. */
  getUploadOpacityProof(file:string):UploadOpacityProof|undefined {
    const r=this.db.prepare('SELECT file,revision,sha256,byte_length AS byteLength,width_px AS widthPx,height_px AS heightPx FROM upload_opacity_proofs WHERE file=?').get(file);
    return checkedUploadOpacityProof(r);
  }
  getUpload(file: string): UploadRow | null {
    const r = this.db.prepare('SELECT * FROM uploads WHERE file = ?').get(file) as any;
    return r ? { file: r.file, widthPx: r.width_px, heightPx: r.height_px, palette: JSON.parse(r.palette), createdAt: r.created_at } : null;
  }

  // ---- заявки ----
  insertOrder(projectId: string, customer: Customer, snapshot: OrderSnapshot|MultiOrderSnapshot, at: string, queueTelegram = false): number {
    return Number(
      this.db
        .prepare("INSERT INTO orders(project_id, status, customer, snapshot, webhook, webhook_error, created_at, telegram) VALUES(?, 'new', ?, ?, 'none', '', ?, ?)")
        .run(projectId, JSON.stringify(customer), JSON.stringify(snapshot), at, queueTelegram ? 'pending' : 'none').lastInsertRowid,
    );
  }
  private orderRow(r: any): Order {
    const s = JSON.parse(r.snapshot) as OrderSnapshot|MultiOrderSnapshot;
    if(isMultiOrderSnapshot(s)) {
      const items=s.items.map(summarizeMultiOrderLine);
      const messages=(kind:'problems'|'warnings')=>s.items.flatMap((item,i)=>
        item.price[kind].map(message=>'Позиция '+(i+1)+' «'+item.product.name+'»: '+message));
      return {
        id:r.id,projectId:r.project_id,customer:JSON.parse(r.customer),status:r.status,
        productName:'Набор изделий ('+items.length+' поз.)',items,multiTotals:s.totals,
        size:'',color:'',technique:'',quantity:s.totals.quantity,price:null,
        problems:messages('problems'),warnings:messages('warnings'),
        ...(items.some(item=>item.needsApproval)?{needsApproval:true}:{}),
        webhook:r.webhook,webhookError:r.webhook_error,telegram:r.telegram,telegramError:r.telegram_error,createdAt:r.created_at,
      };
    }
    const info=sewing(s.product,s.project);
    const colorway=colorwayOrderDetails(s.product,s.project);
    return {
      id: r.id,
      projectId: r.project_id,
      customer: JSON.parse(r.customer),
      status: r.status,
      productName: s.product.name,
      ...(s.product.productMode||s.product.sizeMode ? {productMode:productMode(s.product),sizeMode:sizeMode(s.product)} : {}),
      ...colorway, optionLabel: optionLabel(s.product,s.project.optionId,colorway.colorwayId,s.project.colorwayCustomHex),
      madeToOrder: !info.stock,
      sewingMinimum: info.minimum,
      needsApproval: info.needsApproval,
      size: s.project.size,
      sizeQuantities: s.project.sizeQuantities,
      color: s.project.color,
      colorName: s.project.supplierColor ? supplierColorLabel(s.project.supplierColor) : colorway.colorwayId?undefined:info.stock?.name,
      ...(s.project.supplierColor ? {supplierColor:s.project.supplierColor} : {}),
      technique: snapshotTechniqueLabel(s.project,s.price),
      quantity: s.project.quantity,
      price: s.price.price,
      ...(s.price.knownGarmentTotal!==undefined?{knownGarmentTotal:s.price.knownGarmentTotal}:{}),
      problems: s.price.problems,
      warnings: s.price.warnings,
      webhook: r.webhook,
      webhookError: r.webhook_error,
      telegram: r.telegram,
      telegramError: r.telegram_error,
      createdAt: r.created_at,
    };
  }
  listOrders(limit = 200): Order[] {
    return (this.db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT ?').all(limit) as any[]).map((r) => this.orderRow(r));
  }
  getOrder(id: number): Order | null {
    const r = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    return r ? this.orderRow(r) : null;
  }
  getStoredOrderSnapshot(id:number):OrderSnapshot|MultiOrderSnapshot|null {
    const r=this.db.prepare('SELECT snapshot FROM orders WHERE id=?').get(id) as {snapshot:string}|undefined;
    return r?JSON.parse(r.snapshot) as OrderSnapshot|MultiOrderSnapshot:null;
  }
  // Тип старого метода оставляем прежним; набор читается через union-метод.
  getOrderSnapshot(id: number): OrderSnapshot | null {
    const snapshot=this.getStoredOrderSnapshot(id);
    return snapshot&&!isMultiOrderSnapshot(snapshot)?snapshot:null;
  }
  setOrderStatus(id: number, status: OrderStatus) {
    this.db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
  }
  setOrderWebhook(id: number, state: 'sent' | 'failed', error: string) {
    this.db.prepare('UPDATE orders SET webhook = ?, webhook_error = ? WHERE id = ?').run(state, error.slice(0, 300), id);
  }

  recoverTelegram() {
    this.db.prepare("UPDATE orders SET telegram='failed', telegram_error='Отправка прервана. Проверьте чат перед повтором.' WHERE telegram='sending'").run();
    return (this.db.prepare("SELECT id FROM orders WHERE telegram='pending' ORDER BY id").all() as { id: number }[]).map(r => r.id);
  }
  claimTelegram(id: number) {
    return this.db.transaction(()=>{
      const previous=this.db.prepare('SELECT telegram FROM orders WHERE id=?').get(id) as {telegram:string}|undefined;
      const claimed=this.db.prepare("UPDATE orders SET telegram='sending', telegram_error='' WHERE id=? AND telegram IN ('pending','none','failed','linked')").run(id).changes>0;
      // Deliberate renewal of links after a successful linked delivery. Keep
      // confirmed document/preview notifications, and issue fresh link tokens.
      if(claimed&&previous?.telegram==='linked'){
        const progress=this.getTelegramProgress(id);
        if(progress)this.setTelegramProgress(id,{...progress,pdfLink:undefined,zipLink:undefined});
      }
      return claimed;
    })();
  }
  // Если после отправки фото не дошёл архив, повторяем только отправку документов.
  getTelegramPreview(id: number): { bot: string; chatId: number; messageId: number } | null {
    const row = this.db.prepare('SELECT telegram_preview FROM orders WHERE id=?').get(id) as { telegram_preview: string | null } | undefined;
    return row?.telegram_preview ? JSON.parse(row.telegram_preview) : null;
  }
  setTelegramPreview(id: number, bot: string, chatId: number, messageId: number) {
    this.db.prepare('UPDATE orders SET telegram_preview=? WHERE id=?').run(JSON.stringify({bot, chatId, messageId}), id);
  }
  getTelegramProgress(id:number):TelegramDeliveryProgress|null {
    const row=this.db.prepare('SELECT telegram_progress FROM orders WHERE id=?').get(id) as {telegram_progress:string|null}|undefined;
    return row?.telegram_progress?JSON.parse(row.telegram_progress):null;
  }
  setTelegramProgress(id:number,progress:TelegramDeliveryProgress){
    this.db.prepare('UPDATE orders SET telegram_progress=? WHERE id=?').run(JSON.stringify(progress),id);
  }
  finishTelegram(id:number,error='',linked=false) {
    const status=error?'failed':linked?'linked':'sent';
    const clear=status==='sent';
    this.db.prepare('UPDATE orders SET telegram=?, telegram_error=?, telegram_preview=CASE WHEN ? THEN NULL ELSE telegram_preview END, telegram_progress=CASE WHEN ? THEN NULL ELSE telegram_progress END WHERE id=?')
      .run(status,error,clear?1:0,clear?1:0,id);
  }

  issueOrderDownload(orderId:number,format:OrderDownloadFormat,now=Date.now()):string {
    const token=randomBytes(32).toString('base64url');
    this.db.transaction(()=>{
      this.purgeOrderDownloads(now);
      this.db.prepare('INSERT INTO order_download_links(digest,order_id,format,expires_at) VALUES(?,?,?,?)')
        .run(digestDownloadToken(token),orderId,format,now+ORDER_DOWNLOAD_LINK_TTL_MS);
    })();
    return token;
  }
  resolveOrderDownload(token:unknown,now=Date.now()):{orderId:number;format:OrderDownloadFormat}|null {
    const row=this.resolveOrderDownloadDetails(token,now);
    return row?{orderId:row.orderId,format:row.format}:null;
  }
  resolveOrderDownloadDetails(token:unknown,now=Date.now()):{orderId:number;format:OrderDownloadFormat;expiresAt:number}|null {
    if(typeof token!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(token))return null;
    const row=this.db.prepare('SELECT order_id AS orderId, format, expires_at AS expiresAt FROM order_download_links WHERE digest=? AND expires_at>?')
      .get(digestDownloadToken(token),now) as {orderId:number;format:OrderDownloadFormat;expiresAt:number}|undefined;
    return row??null;
  }
  purgeOrderDownloads(now=Date.now()){
    return this.db.prepare('DELETE FROM order_download_links WHERE expires_at<=?').run(now).changes;
  }

  // ---- уборка ----
  /** Удаляет неоформленные проекты, не менявшиеся дольше срока; проекты с заявками не трогает. Возвращает число удалённых. */
  purgeProjects(olderThanIso: string): number {
    return this.db.transaction(()=>{
      const projects=this.db.prepare('DELETE FROM projects WHERE updated_at < ? AND id NOT IN (SELECT project_id FROM orders)')
        .run(olderThanIso).changes;
      const drafts=this.db.prepare('DELETE FROM order_drafts WHERE updated_at < ? AND id NOT IN (SELECT project_id FROM orders)')
        .run(olderThanIso).changes;
      return projects+drafts;
    })();
  }
  /** Имена файлов, на которые ещё ссылаются проекты или заявки. */
  referencedUploads(): Set<string> {
    const used = new Set<string>();
    const re = /[a-f0-9-]{36}\.(?:png|jpg|svg|webp|glb)/gi;
    for (const table of ['projects', 'order_drafts', 'orders', 'products', 'product_versions'] as const) {
      const col = table === 'orders' ? 'snapshot' : 'data';
      for (const r of this.db.prepare(`SELECT ${col} AS t FROM ${table}`).iterate() as Iterable<{ t: string }>) {
        for (const m of r.t.matchAll(re)) used.add(m[0]);
      }
    }
    return used;
  }
  allUploads(): UploadRow[] {
    return (this.db.prepare('SELECT * FROM uploads').all() as any[]).map((r) => ({ file: r.file, widthPx: r.width_px, heightPx: r.height_px, palette: JSON.parse(r.palette), createdAt: r.created_at }));
  }
  deleteUpload(file: string) {
    this.db.prepare('DELETE FROM uploads WHERE file = ?').run(file);
  }
}
