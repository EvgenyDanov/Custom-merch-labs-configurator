import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { validTextile,validMeshTextiles,type Textile,type MeshTextile } from '../shared/textile';
import type { Customer, Layer, Order, OrderStatus, Pattern, Piece, Product, Project } from '../shared/types';
import { isMultiOrderSnapshot, summarizeMultiOrderLine } from '../shared/multiOrder';
import { parseContacts } from '../shared/contact';
import { FontCatalog, FONT_FILE_LIMIT } from './lib/fonts';
import { SupplierPalettes, PALETTE_FILE_LIMIT } from './lib/supplierPalettes';
import type { TypographyFontId } from '../shared/textTypography';
import { parseNotice } from '../shared/notice';
import { iconPath, logoMaxBytes } from '../shared/branding';
import { defaultIcon, getBranding, saveBranding, savePrintSafeZone, saveLighting3D } from './lib/branding';
import { Telegram } from './lib/telegram';
import { garmentViews } from './lib/garmentViews';
import { CatalogThumbnails } from './lib/catalogThumbnails';
import { gridProblem, measures, variants } from '../shared/sizing';
import { calcPrice, parsePricing } from '../shared/pricing';
import { validRow, validGarmentTierStarts, optionProblem, selectedOption, stockColors, validMinimum, garmentPrice, normalizedOptionVisual, optionVisualProblems, fixedOptionColor, selectedColorway, colorwayCustomProblem, normalizedColorways, normalizedColorwaySettings } from '../shared/productOptions';
import { DTF_NAME, forConstructor } from '../shared/dtf';
import { SCREEN_NAME, getScreenEffectVisual, screenEffectChoices, screenEffectModes, screenEffectMergeReplacement } from '../shared/screenSettings';
import { layerApplication, printApplicationConflict } from '../shared/printApplications';
import { seedScreenBooks } from './lib/screenBookSeed';
import { getScreenSettings, saveScreenSettings, screenEnabledFor, ScreenQuoteEngine, screenProjectTechnique, normalizeScreenProject, screenPrintsPresent, isScreenProject, screenWorkBudget, verifyScreenSources } from './lib/screenQuote';
import { FIXED_SIZE, effectiveSafeMargin, isApparel, productMode, sizeMode, printPricingMode, printTechniqueName } from '../shared/productMode';
import { groupPrints } from '../shared/prints';
import { guessSide } from '../shared/geometry';
import { parsePatternSvg } from './lib/svgPattern';
import { validateProductGlb } from './lib/glb';
import { readGlbGeometry } from './lib/glbGeometry';
import { matchMeshesToPieces } from './lib/shapeMatch';
import { duplicatePiece, scalePiece } from './lib/pieceOps';
import { Db } from './lib/db';
import { downloadPage, downloadScript, downloadStyles, downloadErrorPage, downloadPageCsp } from './lib/orderDownloads';
import { OrderArchiveBrowser, MAX_BROWSER_ARCHIVE_BYTES, validArchivePath, staleArchive, archiveAttachment } from './lib/orderArchiveBrowser';
import {readArchivedPreview,previewMedia} from './lib/orderFilePreview';
import { pipeline } from 'node:stream/promises';
import { OrderDrafts, draftRevision } from './lib/orderDrafts';
import { buildMultiOrderPdf, buildMultiOrderExport } from './lib/multiOrderExport';
import { exportCatalog, importCatalog, transferLimit } from './lib/transfer';
import { buildExport, buildPdf, slug, uploadPath } from './lib/export';
import { analyzePalette } from './lib/palette';
import { trimPrint } from './lib/trimPrint';
import {makeUploadOpacityProof} from './lib/uploadOpacityProof';
import { MAX_PRINT_UPLOAD_MB,MAX_PRINT_UPLOAD_BYTES } from '../shared/printUpload';
import { sniffImage,preflightPrintRaster,validatePrintDimensions } from './lib/printUpload';
import { HttpError, limiter, rateLimit, uploadSlots, webGuard, webCsp } from './lib/guards';
import { pageHtml, saveSeo, seoSettings, escapeHtml } from './lib/seo';
import { seoPages, saveSeoPages, liveSeoPages, landingHtml, insertSeoNavigation } from './lib/seoPages';
import { seoPagePath } from '../shared/seoPages';
import { metrikaPage, metrikaSettings, saveMetrikaSettings } from './lib/metrika';
import { sendOrderWebhook, type WebhookConfig } from './lib/webhook';
import { EskizIntakeDelivery, type EskizIntakeConfig } from './lib/eskizIntake';
import { contentKey, HEX, nowIso, num, publishProblems, productModeProblem, sanitizeBindings, sanitizeColors, sanitizeLayerApplication, sanitizeNames, sanitizeSizes, str, uuid } from './lib/sanitize';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export { HttpError };

export interface AppOptions {
  updates?: ReturnType<typeof import('./lib/updates').updates>;
  network?: ReturnType<typeof import('./lib/listener').listener>;
  proxyIp?: string;
  publicUrl?: string;
  dataDir: string;
  adminToken: string;
  orderWebhook?: WebhookConfig;
  eskizIntake?: EskizIntakeConfig;
  eskizIntakeSetupError?: boolean;
  eskizFetch?: typeof fetch;
  telegramFetch?: typeof fetch;
  /** Сколько дней хранить проекты без заявок. */
  projectTtlDays?: number;
  /** Значение express «trust proxy», если сервис стоит за nginx. */
  trustProxy?: string | number | boolean;
}

const ORDER_STATUSES: OrderStatus[] = ['new', 'in_work', 'done', 'cancelled'];
const DAY = 86_400_000;


export function createApp(opts: AppOptions) {
  if (!opts.adminToken || opts.adminToken.length < 12) throw new Error('ADMIN_TOKEN обязателен и должен быть не короче 12 символов.');
  const db = new Db(opts.dataDir);
  const eskizIntake = new EskizIntakeDelivery(db,opts.eskizIntake,opts.eskizFetch,opts.eskizIntakeSetupError);
  seedScreenBooks(db);
  const fonts = new FontCatalog(db);
  const supplierPalettes = new SupplierPalettes(db);
  const screenQuotes = new ScreenQuoteEngine(db);
  const app = express();
  const thumbnails=new CatalogThumbnails(db.uploadsDir,(id,version)=>db.getPublished(id)?.version===version);
  const exportSlot = limiter(2);
  const orderArchives=new OrderArchiveBrowser();
  const telegram = new Telegram(db, opts.adminToken, opts.telegramFetch);
  const deliverySlot = limiter(1);
  let closed = false;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1, fields:8, fieldSize:4096 } });
  // Busboy marks the file truncated at its byte limit; admit the exact
  // advertised limit and explicitly reject any extra byte below.
  const printUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PRINT_UPLOAD_BYTES+1, files: 1, fields:8, fieldSize:4096 } });
  const maxPrintUploads=3;let printDecodes=0;
  const ttlDays = opts.projectTtlDays ?? 180;

  app.disable('x-powered-by');
  app.use(webGuard(opts.proxyIp,opts.publicUrl));
  if (opts.proxyIp) app.set('trust proxy',opts.proxyIp);
  else if (opts.trustProxy !== undefined) app.set('trust proxy', opts.trustProxy);
  app.use(express.json({ limit: '1mb', inflate:false }));

  // ---- админ-доступ ----
  const tokenHash = crypto.createHash('sha256').update(opts.adminToken).digest();
  const adminFails = rateLimit({ windowMs: 15 * 60_000, max: 10, message: 'Слишком много неверных попыток. Подождите 15 минут.', countOnlyFailures: true });
  function admin(req: Request, _res: Response, next: NextFunction) {
    const got = crypto.createHash('sha256').update(String(req.header('x-admin-token') ?? '')).digest();
    if (!crypto.timingSafeEqual(got, tokenHash)) return next(new HttpError(401, 'Неверный токен администратора.'));
    next();
  }
  const adminGuard = [adminFails, admin];

  // ---- проекты ----
  /** Проверяет и нормализует проект из тела запроса относительно снимка изделия. */
  function buildProject(body: any, product: Product, existing?: Project): Project {
    const layersRaw = Array.isArray(body?.layers) ? body.layers : [];
    if (layersRaw.length > 50) throw new HttpError(400, 'Слишком много слоёв (максимум 50).');
    const oldLayers=new Map(existing?.layers.map(layer=>[layer.id,layer]));
    const layers: Layer[] = layersRaw.map((l: any) => {
      const piece = product.pieces.find((p) => p.id === l?.pieceId);
      if (!piece) throw new HttpError(409, 'Изделие обновилось: перезагрузите страницу.');
      const type = l?.type === 'text' ? 'text' : 'image';
      const layer: Layer = {
        id: str(l?.id, 64) || uuid(),
        pieceId: piece.id,
        type,
        cx: num(l?.cx, -5000, 5000, 0),
        cy: num(l?.cy, -5000, 5000, 0),
        width: num(l?.width, 1, 3000, 100),
        height: num(l?.height, 1, 3000, 100),
        rotation: num(l?.rotation, -360, 360, 0),
        visible: l?.visible !== false,
      };
      const previousLayer=oldLayers.get(layer.id);
      const previousApplication=previousLayer?.application;
      const application=l?.application===undefined?previousApplication:l.application;
      if(application!==undefined) {
        if(printPricingMode(product)!=='dtf')throw new HttpError(400,'Выбор технологии нанесения недоступен для этого изделия.');
        const prior=previousApplication??(previousLayer&&existing&&printPricingMode(product)==='dtf'?layerApplication(existing,previousLayer):undefined);
        layer.application=sanitizeLayerApplication(application,getScreenSettings(db),prior);
      }
      if (type === 'image') {
        const file = str(l?.file, 80);
        const up = uploadPath(db.uploadsDir, file) && db.getUpload(file);
        if (!up || !fs.existsSync(path.join(db.uploadsDir, file))) throw new HttpError(400, 'Файл слоя не найден: загрузите изображение заново.');
        layer.file = file;
        layer.srcWidthPx = up.widthPx;
        layer.srcHeightPx = up.heightPx;
        layer.palette = up.palette;
      } else {
        layer.text = str(l?.text, 100);
        layer.color = HEX.test(l?.color ?? '') ? String(l.color).toLowerCase() : '#000000';
        const typography = fonts.normalize(l?.typography);
        if (typography) layer.typography = typography;
      }
      return layer;
    });
    const optionId = body?.optionId ?? existing?.optionId ?? product.options?.[0]?.id;
    if (optionId!==undefined && !selectedOption(product,optionId)) throw new HttpError(400,'Выберите доступный вариант изделия.');
    const option=selectedOption(product,optionId);
    const sameOption=existing?.optionId===optionId;
    let colorwayId:string|undefined, colorwayCustomHex:string|undefined;
    if(option?.colorways?.length){
      const requested=body?.colorwayId!==undefined?body.colorwayId:sameOption?existing?.colorwayId:undefined;
      const way=typeof requested==='string'||requested===undefined?selectedColorway(product,optionId,requested):undefined;
      if(!way)throw new HttpError(400,'Выберите доступное сочетание цветов.');
      colorwayId=way.id;
      const custom=body?.colorwayCustomHex!==undefined?body.colorwayCustomHex:
        sameOption&&existing?.colorwayId===way.id?existing?.colorwayCustomHex:undefined;
      if(custom!==undefined&&custom!==null){
        if(typeof custom!=='string'||!HEX.test(custom))throw new HttpError(400,'Укажите HEX произвольного цвета.');
        const problem=colorwayCustomProblem(product,optionId,colorwayId,custom);
        if(problem)throw new HttpError(400,problem);
        colorwayCustomHex=custom.toLowerCase();
      }
    }else if(body?.colorwayId!==undefined||body?.colorwayCustomHex!=null){
      throw new HttpError(400,'Сочетания цветов недоступны для этого варианта.');
    }
    if (body?.supplierColor!=null && (typeof body.color!=='string' || !HEX.test(body.color))) throw new HttpError(400,'Укажите HEX выбранного цвета поставщика.');
    const fixedColor=fixedOptionColor(product,optionId,colorwayId,colorwayCustomHex);
    if((fixedColor||colorwayId)&&body?.supplierColor!=null)throw new HttpError(400,'Цвет этого варианта задан производителем.');
    const color = fixedColor ?? (HEX.test(body?.color ?? '') ? String(body.color).toLowerCase() : stockColors(product,optionId)[0]?.hex ?? '#ffffff');
    const supplierColor = fixedColor?undefined:supplierPalettes.normalize(body?.supplierColor, product.id, optionId, color.toLowerCase(), existing);
    const fixed=sizeMode(product)==='fixed';
    const size = fixed ? FIXED_SIZE : (product.sizes.find((s) => s.name === (body?.size ?? (sizeMode(product)!=='apparel'?existing?.size:undefined)))?.name ?? product.sizes[0]?.name ?? '');
    let quantity = Math.round(num(body?.quantity, 1, 100000, 1));
    let sizeQuantities: Record<string, number> | undefined;
    const counts = body?.sizeQuantities;
    if (counts !== undefined) {
      if (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
          Object.keys(counts).some(key => !product.sizes.some(s => s.name === key))) {
        throw new HttpError(400, 'Проверьте размеры изделия.');
      }
      sizeQuantities = Object.fromEntries(product.sizes.map(({name}) => {
        const n = Object.hasOwn(counts, name) ? counts[name] : 0;
        if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, 'Количество должно быть целым числом от 0 до 100 000.');
        return [name,n];
      }));
      quantity = Object.values(sizeQuantities).reduce((a,b) => a+b, 0);
      if (quantity > 100000) throw new HttpError(400, 'Общий тираж не должен превышать 100 000 шт.');
    }
    if ((fixed || sizeMode(product)==='dimensions' || !isApparel(product)) && counts===undefined) {
      // Если клиент передал обычное количество, переводим его в размерный ряд, чтобы
      // масштаб габаритов и расчёт печати использовали именно выбранную модель.
      const n=body?.quantity===undefined ? existing?.quantity ?? 1 : body.quantity;
      if (!Number.isInteger(n) || n<0 || n>100000) throw new HttpError(400,'Количество должно быть целым числом от 0 до 100 000.');
      quantity=n;
      sizeQuantities=Object.fromEntries(product.sizes.map(row=>[row.name,row.name===size?quantity:0]));
    }
    const individual=layers.some(layer=>layer.application!==undefined);
    if(individual&&new Set(layers.map(l=>l.id)).size!==layers.length)
      throw new HttpError(400,'Идентификаторы принтов не должны повторяться.');
    // The global technique in the payload is a legacy default for layers that
    // do not have a per-print selection. Derive the marker from actual layers.
    let technique=(!individual||layers.some(l=>!l.application))?screenProjectTechnique(body,product,existing,db):printTechniqueName(product);
    let screenPrinting=technique===SCREEN_NAME&&printPricingMode(product)==='dtf'?normalizeScreenProject(body,product,existing,getScreenSettings(db)):undefined;
    if(individual) {
      // Freeze every application before changing the project marker. Otherwise a
      // DTF layer without an explicit assignment would become screen on reload.
      const fallback={technique,screenPrinting};
      for(const layer of layers)if(!layer.application) {
        const resolved=layerApplication(fallback,layer);
        const previous=oldLayers.get(layer.id);
        layer.application=sanitizeLayerApplication(resolved,getScreenSettings(db),existing&&previous?layerApplication(existing,previous):undefined);
      }
      const hasScreen=layers.some(l=>l.application?.technique==='screen');
      if(hasScreen) {
        const settings=getScreenSettings(db);
        if(!screenEnabledFor(product,settings)&&layers.some(l=>l.application?.technique==='screen'&&
          !(existing&&oldLayers.has(l.id)&&layerApplication(existing,oldLayers.get(l.id)!).technique==='screen')))
          throw new HttpError(400,'Шелкография недоступна для этого изделия.');
      }
      technique=hasScreen?SCREEN_NAME:printTechniqueName(product);
      screenPrinting=hasScreen?{}:undefined;
    }
    if(screenPrinting)screenWorkBudget({layers,quantity,sizeQuantities});
    const t = nowIso();
    const project:Project={
      id: existing?.id ?? uuid(),
      productId: product.id,
      productVersion: product.version,
      color,
      ...(supplierColor ? { supplierColor } : {}),
      size,
      technique,
      ...(screenPrinting?{screenPrinting}:{}),
      quantity, sizeQuantities, optionId,
      ...(colorwayId?{colorwayId}:{}),...(colorwayCustomHex?{colorwayCustomHex}:{}),
      layers,
      createdAt: existing?.createdAt ?? t,
      updatedAt: t,
      orderedAt: existing?.orderedAt,
    };
    if(screenPrinting) {
      const settings=getScreenSettings(db);
      for(const layer of project.layers) {
        const selected=layerApplication(project,layer);
        if(selected.technique!=='screen'||settings.technologies.some(t=>t.enabled&&t.id===selected.technology))continue;
        const previous=oldLayers.get(layer.id);
        const previousChoice=previous&&existing?layerApplication(existing,previous):undefined;
        if(previousChoice?.technique!=='screen'||previousChoice.technology!==selected.technology)
          throw new HttpError(400,'Краска для этого принта недоступна.');
      }
      const conflict=printApplicationConflict(project,screenEffectChoices(settings));
      // Old drafts can still be opened and corrected in-place. New/changed
      // invalid choices cannot be saved, and checkout revalidates unconditionally.
      if(conflict) {
        const activeChoices=(pr:Project)=>JSON.stringify(pr.layers.filter(l=>l.visible).map(l=>({id:l.id,application:layerApplication(pr,l)}))
          .filter(l=>l.application.technique==='screen').sort((a,b)=>a.id.localeCompare(b.id)));
        const unchanged=!!existing&&project.color===existing.color&&printApplicationConflict(existing,screenEffectChoices(settings))===conflict&&activeChoices(project)===activeChoices(existing);
        if(!unchanged)throw new HttpError(422,conflict);
      }
    }
    return project;
  }
  const latestProduct = (id: unknown): Product => {
    const p = db.getPublished(String(id ?? ''));
    if (!p) throw new HttpError(404, 'Изделие не найдено или снято с публикации.');
    return forConstructor(p);
  };
  const projectProduct = (pr: Project): Product => {
    const p = db.getProductVersion(pr.productId, pr.productVersion);
    if (!p) throw new HttpError(404, 'Изделие проекта не найдено.');
    return forConstructor(p);
  };

  const orderDrafts=new OrderDrafts(db,buildProject,latestProduct,projectProduct,screenQuotes,id=>fonts.ensureRegistered(id));

  // ================= публичный API =================
  app.get('/api/health', (_req, res) => {
    db.db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.get('/api/fonts', (_req, res) => res.set('Cache-Control','no-store').json(fonts.list()));
  function paletteTarget(req: Request) {
    if (typeof req.query.productId!=='string' || !req.query.productId) throw new HttpError(400,'Выберите изделие для палитры.');
    const product=latestProduct(req.query.productId);
    if (req.query.optionId!==undefined && typeof req.query.optionId!=='string') throw new HttpError(400,'Выберите вариант изделия.');
    const optionId=(req.query.optionId || product.options?.[0]?.id) as string|undefined;
    if (optionId!==undefined && !selectedOption(product,optionId)) throw new HttpError(400,'Выберите доступный вариант изделия.');
    return {productId:product.id,optionId};
  }
  app.get('/api/supplier-palettes', (req,res)=>{
    const {productId,optionId}=paletteTarget(req);
    res.set('Cache-Control','no-store').json(supplierPalettes.list(productId,optionId));
  });
  app.get('/api/supplier-palettes/:id', (req,res)=>{
    const {productId,optionId}=paletteTarget(req);
    res.set('Cache-Control','no-store').json(supplierPalettes.detail(String(req.params.id),productId,optionId));
  });
  app.get('/api/branding', (_req, res) => {
    res.set('Cache-Control', 'no-store').json(getBranding(db));
  });
  app.get([iconPath, '/favicon.ico'], (req, res) => {
    const png = req.query.default === '1' ? null : db.getSetting('branding-logo');
    res.set({ 'Cache-Control':'no-cache', 'X-Content-Type-Options':'nosniff' });
    if (png) res.type('image/png').send(Buffer.from(png, 'base64'));
    else res.type('image/svg+xml').send(defaultIcon);
  });

  app.get('/api/notice', (_req, res) => {
    const notice = db.getNotice();
    res.set('Cache-Control', 'no-store').json(notice?.enabled ? notice : null);
  });

  /** Только стоимость изделия без нанесения при 1 штуке; исторические глобальные
   * ставки остаются на сервере, DTO не изменяет сохраняемые снимки. */
  function catalogProduct(product:Product,pricing=db.getPricing()) {
    const rates=product.options?.length
      ? product.options.map(option=>garmentPrice(product,{optionId:option.id},1,pricing))
      : [garmentPrice(product,{},1,pricing)];
    const known=rates.filter((rate):rate is number=>rate!==null);
    return {...forConstructor(product),catalogPriceRub:known.length?Math.min(...known):null};
  }

  app.get('/api/products', (_req, res) => {
    const selected=db.getSetting('default-product'),pricing=db.getPricing();
    res.json(db.listPublished().map(p=>({...catalogProduct(p,pricing),isDefault:p.id===selected})));
  });

  app.get('/api/products/:id', (req, res) => {
    res.json(catalogProduct(latestProduct(String(req.params.id))));
  });

  // Генерируется только открытая версия изделия, запрошенная карточкой каталога.
  // Старый URL не выдаёт новую модель и не раскрывает черновики/старые снимки.
  app.get('/api/products/:id/thumbnail', rateLimit({ windowMs:60_000,max:240,message:'Слишком много запросов миниатюр.' }), async (req,res)=>{
    const id=String(req.params.id),v=req.query.v;
    if(!/^[a-f0-9-]{36}$/i.test(id)||typeof v!=='string'||!/^([1-9][0-9]{0,14})$/.test(v))
      throw new HttpError(404,'Миниатюра не найдена.');
    const product=db.getPublished(id);
    if(!product || String(product.version)!==v)throw new HttpError(404,'Миниатюра не найдена.');
    const png=await thumbnails.get(product);
    if(!png || db.getPublished(id)?.version!==product.version)throw new HttpError(404,'Миниатюра недоступна.');
    // ETag экономит передачу при повторном открытии; обязательная ревалидация
    // не позволяет HTTP-кэшу выдавать устаревшие или снятые с публикации превью.
    res.set('Cache-Control','public, max-age=0, must-revalidate').type('image/png').send(png);
  });

  app.post('/api/uploads', rateLimit({ windowMs: 3600_000, max: 120, message: 'Слишком много загрузок. Попробуйте позже.' }), uploadSlots(maxPrintUploads), printUpload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Файл не передан.');
    if(req.file.buffer.length>MAX_PRINT_UPLOAD_BYTES)throw new HttpError(400,`Файл больше ${MAX_PRINT_UPLOAD_MB} МБ.`);
    const kind = sniffImage(req.file.buffer);
    if (!kind) throw new HttpError(400, 'Допустимы PNG, JPG, WebP и SVG.');
    const dimensions=preflightPrintRaster(req.file.buffer,kind);
    if (kind==='svg' && /<!ENTITY|<(?:script|foreignObject)\b|\son\w+\s*=|\bhref\s*=\s*["'](?!#|data:image\/(?:png|jpeg);base64,)|@import|url\(\s*["']?\s*(?:https?:|file:|\/\/)/i.test(req.file.buffer.toString('utf8')))
      throw new HttpError(400,'Удалите скрипты и внешние ссылки из SVG.');
    // The request slot is released on disconnect; keep an independent
    // processing slot until the asynchronous decoder actually finishes.
    // Do not queue completed upload buffers when all decoder slots are busy.
    if(printDecodes>=maxPrintUploads)throw new HttpError(429,'Сервер обрабатывает файлы. Повторите загрузку позже.');
    printDecodes++;
    let full:string|undefined,created=false;
    try {
      const original = await loadImage(req.file.buffer);
      validatePrintDimensions(original);
      // The WebP canvas must match its sole still-image frame. JPEG EXIF
      // orientation may legitimately exchange width/height.
      if(kind==='webp'&&dimensions&&(original.width!==dimensions.width||original.height!==dimensions.height))
        throw new HttpError(400,'Не удалось прочитать размеры WebP.');
      const { image:img, bytes, opaqueWebp } = await trimPrint(original,req.file.buffer,kind);
      validatePrintDimensions(img);
      // Native untrimmed WebP bytes are preserved. Cropping transparent
      // margins uses the existing lossless PNG path, never a lossy WebP
      // re-encode or a PNG payload with a misleading .webp extension.
      const storedKind=kind==='webp'&&bytes?'png':kind,stored=bytes??req.file.buffer;
      if(stored.length>MAX_PRINT_UPLOAD_BYTES)throw new HttpError(400,`Изображение после обрезки больше ${MAX_PRINT_UPLOAD_MB} МБ. Уменьшите разрешение или обрежьте прозрачные края перед загрузкой.`);
      const name=`${uuid()}.${storedKind}`;
      full=path.join(db.uploadsDir,name);
      const { palette } = analyzePalette(img);
      const fd=fs.openSync(full,'wx');created=true;
      try{fs.writeFileSync(fd,stored);}finally{fs.closeSync(fd);}
      const opacity=opaqueWebp&&kind==='webp'&&storedKind==='webp'&&!bytes?makeUploadOpacityProof(name,stored,img.width,img.height):undefined;
      db.insertUpload({ file: name, widthPx: img.width, heightPx: img.height, palette, createdAt: nowIso() },opacity);
      res.json({ file: name, url: `/uploads/${name}`, widthPx: img.width, heightPx: img.height, kind:storedKind, palette, trimmed:!!bytes });
    } catch (e) {
      if(full&&created)fs.rmSync(full, { force: true });
      throw e instanceof HttpError ? e : new HttpError(400, 'Не удалось прочитать изображение.');
    }finally{printDecodes--;}
  });

  app.post('/api/admin/textile',...adminGuard,uploadSlots(1),upload.single('file'),async(req,res)=>{
    const bytes=req.file?.buffer;
    if (!bytes || !['jpg','png'].includes(sniffImage(bytes)??'')) throw new HttpError(400,'Выберите JPG или PNG.');
    const image=await loadImage(bytes).catch(()=>null);
    if (!image || !image.width || !image.height || Math.max(image.width,image.height)>4096)
      throw new HttpError(400,'Используйте изображение до 4096 пикселей по стороне.');
    const side=Math.min(1024,Math.max(image.width,image.height));
    const canvas=createCanvas(side,side);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#808080';
    ctx.fillRect(0,0,side,side);
    ctx.drawImage(image,0,0,side,side);
    const name=uuid()+'.jpg';
    await fs.promises.writeFile(path.join(db.uploadsDir,name),await canvas.encode('jpeg',94),{flag:'wx'});
    res.json({url:'/uploads/'+name});
  });

  const glbUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } });
  app.post('/api/uploads/glb', ...adminGuard, glbUpload.single('file'), (req, res) => {
    if (!req.file) throw new HttpError(400, 'Файл не передан.');
    if (!req.file.originalname?.toLowerCase().endsWith('.glb') || req.file.buffer.length < 12 ||
        req.file.buffer.toString('ascii', 0, 4) !== 'glTF' ||
        req.file.buffer.readUInt32LE(4) !== 2 ||
        req.file.buffer.readUInt32LE(8) !== req.file.buffer.length) {
      throw new HttpError(400, 'Нужен корректный бинарный файл GLB 2.0.');
    }
    const name = `${uuid()}.glb`;
    const full = path.join(db.uploadsDir, name);
    fs.writeFileSync(full, req.file.buffer);
    res.json({ file: name, url: `/uploads/${name}` });
  });

  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      next();
    },
    express.static(db.uploadsDir, { index: false, dotfiles: 'deny', maxAge: '1h' }),
  );

  // Цена живого проекта использует тот же актуальный безопасный отступ, что и новая заявка.
  const livePrice = async (project: Project, product: Product) => {
    const safeMarginMm=effectiveSafeMargin(product,getBranding(db).safeMarginMm);
    const pricing=db.getPricing(),screen=isScreenProject(product,project);
    if(!screen)return calcPrice({project:{...project,safeMarginMm},product,pricing});
    const settings=getScreenSettings(db);
    const result=await screenQuotes.price(product,{...project,safeMarginMm},pricing,settings);
    if(settings!==getScreenSettings(db)||JSON.stringify(pricing)!==JSON.stringify(db.getPricing())||
       safeMarginMm!==effectiveSafeMargin(product,getBranding(db).safeMarginMm))
      throw new HttpError(409,'Настройки расчёта изменились. Повторите расчёт.');
    return result;
  };

  app.get('/api/screen-printing',(_req,res)=>{
    const s=getScreenSettings(db);
    res.json({enabled:s.technologies.some(t=>t.enabled),equipment:s.equipment,maxForms:s.maxForms,recommendAboveQty:s.recommendAboveQty,minQty:s.minQty,
      technologies:s.technologies.map(({id,name,enabled})=>({id,label:name,name,enabled})),
      effects:screenEffectChoices(s).map(effect=>{const {id,name,description,enabled,technologies,incompatibleWith,familyId,familyName,variantName}=effect;return {id,label:name,name,description,enabled,technologies,incompatibleWith,familyId,familyName,variantName,visual:getScreenEffectVisual(effect),applicationModes:screenEffectModes(effect),mergeReplacementColors:screenEffectMergeReplacement(effect),incompatibilityScope:effect.incompatibilityScope??'area'};})});
  });
  // Bounded on-demand source palette for a selected screen layer when a
  // large grouped quote could not include every palette. It is not a quote
  // or a new saved project; quantity does not affect the palette.
  app.post('/api/screen-printing/palette',rateLimit({windowMs:60_000,max:30,message:'Слишком частые запросы подбора цветов.'}),async(req,res)=>{
    const body=req.body??{},settings=getScreenSettings(db),target=body.targetLayerId;
    if(typeof target!=='string'||!target||target.length>64)throw new HttpError(400,'Проверьте принт для подбора цветов.');
    let source:Project|undefined;
    if(body.orderDraftId!==undefined||body.orderLineId!==undefined){
      if(typeof body.orderDraftId!=='string'||typeof body.orderLineId!=='string')throw new HttpError(400,'Проверьте позицию набора.');
      source=db.getOrderDraft(body.orderDraftId)?.items.find(item=>item.id===body.orderLineId)?.project;
      if(!source)throw new HttpError(404,'Позиция набора не найдена.');
    }else if(body.projectId!==undefined){
      if(typeof body.projectId!=='string')throw new HttpError(400,'Проверьте ссылку на макет.');
      source=db.getProject(body.projectId)??undefined;
      if(!source)throw new HttpError(404,'Макет не найден.');
    }
    const product=source?projectProduct(source):latestProduct(body.productId);
    if(body.productId!==product.id||(body.productVersion!==undefined&&body.productVersion!==product.version))
      throw new HttpError(409,'Изделие изменилось. Обновите макет.');
    if(!screenEnabledFor(product,settings))return res.json({palette:null});
    const project={...buildProject(body,product,source),safeMarginMm:effectiveSafeMargin(product,getBranding(db).safeMarginMm)};
    const matches=project.layers.map((l,i)=>({l,i})).filter(({l})=>l.id===target);
    if(matches.length!==1||!matches[0].l.visible||layerApplication(project,matches[0].l).technique!=='screen')return res.json({palette:null});
    const palette=await screenQuotes.palette(product,project,matches[0].i,settings);
    if(settings!==getScreenSettings(db)||(!source&&db.getPublished(product.id)?.version!==product.version)||
       project.safeMarginMm!==effectiveSafeMargin(product,getBranding(db).safeMarginMm))throw new HttpError(409,'Настройки подбора цветов изменились. Повторите запрос.');
    return res.json({palette});
  });
  // Recommendation is a separate, bounded request. Ordinary DTF price polling
  // never invokes the color engine. Resolve pinned saved versions when provided.
  app.post('/api/screen-printing/recommendation',rateLimit({windowMs:60_000,max:30,message:'Слишком частые запросы рекомендации.'}),async(req,res)=>{
    const body=req.body??{},settings=getScreenSettings(db);
    const none={eligible:false,price:null,savingsRub:null};
    if(!settings.book.length) return res.json(none);
    let source:Project|undefined;
    if(body.orderDraftId!==undefined||body.orderLineId!==undefined) {
      if(typeof body.orderDraftId!=='string'||typeof body.orderLineId!=='string')throw new HttpError(400,'Проверьте позицию набора.');
      source=db.getOrderDraft(body.orderDraftId)?.items.find(item=>item.id===body.orderLineId)?.project;
      if(!source)throw new HttpError(404,'Позиция набора не найдена.');
    }else if(body.projectId!==undefined){
      if(typeof body.projectId!=='string')throw new HttpError(400,'Проверьте ссылку на макет.');
      source=db.getProject(body.projectId)??undefined;
      if(!source)throw new HttpError(404,'Макет не найден.');
    }
    const product=source?projectProduct(source):latestProduct(body.productId);
    if(body.productId!==product.id||(body.productVersion!==undefined&&body.productVersion!==product.version))
      throw new HttpError(409,'Изделие изменилось. Обновите макет.');
    if(!screenEnabledFor(product,settings)||!settings.technologies.some(t=>t.id==='plastisol'&&t.enabled&&t.autoQuote))return res.json(none);
    const project={...buildProject(body,product,source),safeMarginMm:effectiveSafeMargin(product,getBranding(db).safeMarginMm)};
    if(project.quantity<=settings.recommendAboveQty||!project.layers.some(l=>l.visible))return res.json(none);
    const target=body.targetLayerId;
    if(target!==undefined&&(typeof target!=='string'||!target||target.length>64))throw new HttpError(400,'Проверьте принт для рекомендации.');
    const matches=target===undefined?[]:project.layers.filter(l=>l.id===target);
    const selected=matches.length===1&&matches[0].visible&&layerApplication(project,matches[0]).technique==='dtf'?matches[0]:undefined;
    if(target!==undefined&&!selected)return res.json(none);
    // Old clients requested a whole-project switch. Only offer that when the
    // project is still entirely DTF. The new UI can target just one print.
    if(target===undefined&&project.technique!==DTF_NAME)return res.json(none);
    const pricing=db.getPricing(),dtf=await screenQuotes.price(product,project,pricing,settings,false);
    if(!dtf.price||dtf.price.printTotal===undefined)return res.json(none);
    const individual=!!selected||project.layers.some(l=>l.application!==undefined);
    const suggested:Project={...project,technique:SCREEN_NAME,screenPrinting:{},
      ...(individual?{layers:project.layers.map(l=>({...l,application:(selected?l.id===selected.id:l.visible)
        ?{technique:'screen',technology:'plastisol'}:layerApplication(project,l)}))}:{})};
    if(printApplicationConflict(suggested,screenEffectChoices(settings)))return res.json(none);
    const screen=await screenQuotes.price(product,suggested,pricing,settings,false);
    // Weak Pantone matches are sufficient for a preliminary price, not
    // sufficient to proactively recommend another technology to a customer.
    if(!screen.price||screen.problems.length||screen.price.printTotal===undefined||screen.screenGroups?.some(g=>g.analysis?.reason))return res.json(none);
    const savingsRub=Math.round((dtf.price.printTotal-screen.price.printTotal)*100)/100;
    // Re-evaluate the current settings before offering a stale recommendation.
    if(savingsRub<=0||savingsRub<settings.recommendMinSavingsRub||settings!==getScreenSettings(db)||
       JSON.stringify(pricing)!==JSON.stringify(db.getPricing())||(!source&&db.getPublished(product.id)?.version!==product.version)||project.safeMarginMm!==effectiveSafeMargin(product,getBranding(db).safeMarginMm))return res.json(none);
    return res.json({eligible:true,price:screen,savingsRub});
  });

  // Цена по текущему состоянию макета, без сохранения.
  app.post('/api/price', rateLimit({ windowMs: 60_000, max: 240, message: 'Слишком частые запросы цены.' }), async (req, res) => {
    const product = latestProduct(req.body?.productId);
    const project = buildProject(req.body, product);
    const price=await livePrice(project, product);
    if(isScreenProject(product,project)&&db.getPublished(product.id)?.version!==product.version)throw new HttpError(409,'Изделие изменилось. Обновите макет.');
    res.json(price);
  });

  app.post('/api/projects', rateLimit({ windowMs: 3600_000, max: 120, message: 'Слишком много проектов. Попробуйте позже.' }), async (req, res) => {
    const product = latestProduct(req.body?.productId);
    const project = buildProject(req.body, product);
    db.insertProject(project);
    res.status(201).json({ project, product:catalogProduct(product), ...await livePrice(project, product) });
  });

  // Обновление проекта по его исходной версии изделия. Нельзя перескакивать на новую опубликованную версию.
  app.put('/api/projects/:id', rateLimit({ windowMs: 60_000, max: 240, message: 'Слишком частые изменения проекта.' }), async (req, res) => {
    const current = db.getProject(String(req.params.id));
    if (!current) throw new HttpError(404, 'Проект не найден.');
    const product = projectProduct(current);
    const project = buildProject(req.body, product, current);
    db.saveProject(project);
    res.json({ project, product:catalogProduct(product), ...await livePrice(project, product) });
  });

  const screenReadLimit=rateLimit({windowMs:60_000,max:60,message:'Слишком частые запросы макета шелкографии.'});
  app.get('/api/projects/:id', async (req, res) => {
    const project = db.getProject(String(req.params.id));
    if (!project) throw new HttpError(404, 'Проект не найден.');
    const product = projectProduct(project);
    if(isScreenProject(product,project))await new Promise<void>((resolve,reject)=>screenReadLimit(req,res,e=>e?reject(e):resolve()));
    else project.technique=printTechniqueName(product);
    res.json({ project, product:catalogProduct(product), ...await livePrice(project, product) });
  });

  // Набор хранится отдельно от одиночных проектов. Каждая строка имеет
  // независимый макет, исходную версию изделия и собственный расчёт.
  app.post('/api/order-drafts',rateLimit({windowMs:3600_000,max:120,message:'Слишком много новых наборов.'}),async(req,res)=>{
    const draft=orderDrafts.prepare(req.body);
    const response=await orderDrafts.response(draft);
    db.insertOrderDraft(draft);
    res.status(201).json(response);
  });
  function readDraft(id:string) {
    const draft=db.getOrderDraft(id);
    if(!draft)throw new HttpError(404,'Набор изделий не найден.');
    return draft;
  }
  app.get('/api/order-drafts/:id',rateLimit({windowMs:60_000,max:120,message:'Слишком частые запросы набора.'}),async(req,res)=>{
    res.json(await orderDrafts.response(readDraft(String(req.params.id))));
  });
  app.put('/api/order-drafts/:id',rateLimit({windowMs:60_000,max:120,message:'Слишком частые изменения набора.'}),async(req,res)=>{
    const current=readDraft(String(req.params.id)),revision=draftRevision(req.body?.revision);
    if(current.revision!==revision)throw new HttpError(409,'Набор уже изменился. Обновите страницу, чтобы не потерять изменения.');
    const draft=orderDrafts.prepare(req.body,current);
    const response=await orderDrafts.response(draft);
    if(!db.updateOrderDraft(draft,revision))throw new HttpError(409,'Набор уже изменился. Обновите страницу, чтобы не потерять изменения.');
    res.json(response);
  });

  // Производственные файлы строятся только по неизменяемому снимку заявки.
  function exportOptions(order: Order) {
    const snap = db.getStoredOrderSnapshot(order.id);
    if (!snap) throw new HttpError(404, 'Заявка не найдена.');
    const logo=db.getSetting('pdf-logo');
    const checkedFonts=new Set<TypographyFontId>();
    const registerCustomFont=(id:TypographyFontId)=>{
      if (!checkedFonts.has(id)) {fonts.ensureRegistered(id);checkedFonts.add(id);}
    };
    const common={registerCustomFont,pdfLogo:logo ? Buffer.from(logo,'base64') : undefined,pricing:db.getPricing(),uploadsDir:db.uploadsDir,
      order:{id:order.id,date:order.createdAt,comment:order.customer.comment}};
    if(isMultiOrderSnapshot(snap))return {kind:'multi' as const,options:{snapshot:snap,...common}};
    const planned=!isApparel(snap.product)||printPricingMode(snap.product)==='quote'||snap.price.screenGroups!==undefined||snap.price.dtfGroups!==undefined;
    if (planned ? !(snap.price.dtfGroups?.length||snap.price.screenGroups?.length) : !variants(snap.product,snap.project).some(row=>groupPrints(row.product,row.project).prints.length))
      throw new HttpError(422, 'В заявке нет принтов.');
    return {kind:'legacy' as const,options:{...snap,...common}};
  }
  const exportName = (order: Order) => `labs-${slug(order.productName)}-order-${order.id}`;

  function deliverTelegram(id: number) {
    return deliverySlot(async () => {
      if (closed || !db.claimTelegram(id)) return;
      try {
        const order = db.getOrder(id)!;
        const linked=await telegram.deliver(order, () => exportSlot(async () => {
          const source=exportOptions(order);
          const {pdf,zip,preview}=source.kind==='multi'
            ? await buildMultiOrderExport({...source.options,includePreview:true})
            : await buildExport({...source.options,includePreview:true});
          return { pdf, zip, preview, basename: exportName(order) };
        }),format=>{
          // Only the configured, validated HTTPS public origin. Never derive
          // an unattended outbound link from an inbound Host header.
          const origin=seoSettings(db,opts.publicUrl).origin;
          if(!origin)return undefined;
          return origin+'/download-order#'+db.issueOrderDownload(order.id,format);
        },()=>exportSlot(async()=>{
          const source=exportOptions(order);
          const {pdf,preview}=source.kind==='multi'
            ? await buildMultiOrderPdf({...source.options,includePreview:true})
            : await buildPdf({...source.options,includePreview:true});
          return {pdf,preview,basename:exportName(order)};
        }));
        if (!closed) db.finishTelegram(id,'',linked);
      } catch (e) {
        if (!closed) db.finishTelegram(id, e instanceof HttpError ? e.message : 'Не удалось отправить заявку в Telegram.');
      }
    });
  }

  function enqueue(id: number) {
    setImmediate(() => void deliverTelegram(id).catch(() => console.error('Ошибка очереди Telegram, заявка №', id)));
  }
  for (const id of db.recoverTelegram()) enqueue(id);

  async function deliverWebhook(order: Order) {
    if (!opts.orderWebhook) return;
    const err = await sendOrderWebhook(opts.orderWebhook, order);
    db.setOrderWebhook(order.id, err ? 'failed' : 'sent', err ?? '');
  }

  app.post('/api/projects/:id/order', rateLimit({ windowMs: 3600_000, max: 10, message: 'Слишком много заявок с вашего адреса.' }), async (req, res) => {
    const cur = db.getProject(String(req.params.id));
    if (!cur) throw new HttpError(404, 'Проект не найден.');
    let customer: Customer;
    try {
      customer = parseContacts(req.body ?? {});
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : 'Проверьте контактные данные.');
    }
    const product = projectProduct(cur);
    // Заявка берёт актуальное состояние макета, которое клиент видит на экране.
    const safeMarginMm = effectiveSafeMargin(product,getBranding(db).safeMarginMm);
    if (req.body?.safeMarginMm !== undefined && req.body.safeMarginMm !== safeMarginMm)
      throw new HttpError(409, 'Настройка безопасной зоны изменилась. Обновите страницу и проверьте макет.');
    const project = req.body?.layers ? buildProject(req.body, product, cur) : isScreenProject(product,cur)?buildProject(cur,product,cur): { ...cur, technique: isScreenProject(product,cur)?SCREEN_NAME:printTechniqueName(product) };
    project.safeMarginMm = safeMarginMm;
    if (!project.quantity) throw new HttpError(400, sizeMode(product)==='fixed'?'Укажите количество изделий.':'Укажите количество хотя бы для одного размера.');
    const sizeLabel=(size:string)=>sizeMode(product)==='fixed'?'':' Размер '+size+'.';
    if (!isScreenProject(product,project) && isApparel(product) && printPricingMode(product)==='dtf') for (const row of variants(product,project)) {
      if (!groupPrints(row.product,row.project).prints.length) throw new HttpError(422, 'В макете нет принтов внутри зон печати. Размер '+row.project.size);
    }
    const pricing = db.getPricing();
    const screenSettings=isScreenProject(product,project)?getScreenSettings(db):undefined;
    const price=await screenQuotes.price(product,project,pricing,screenSettings,false);
    if(isScreenProject(product,project)) {
      const conflict=printApplicationConflict(project,screenEffectChoices(screenSettings!));if(conflict)throw new HttpError(422,conflict);
      screenPrintsPresent(product,project,price,screenSettings!);
      verifyScreenSources(db,project,id=>fonts.ensureRegistered(id));
      if(screenSettings!==getScreenSettings(db)||JSON.stringify(pricing)!==JSON.stringify(db.getPricing())||
         safeMarginMm!==effectiveSafeMargin(product,getBranding(db).safeMarginMm)||JSON.stringify(cur)!==JSON.stringify(db.getProject(cur.id)))
        throw new HttpError(409,'Макет или настройки расчёта изменились. Обновите страницу.');
    }
    if (!isScreenProject(product,project) && (price.dtfGroups || !isApparel(product) || printPricingMode(product)==='quote')) for (const row of variants(product,project)) {
      if (!price.dtfGroups?.some(group=>group.size===row.project.size))
        throw new HttpError(422, isApparel(product)?'На размере '+row.project.size+' нет видимых принтов в безопасной зоне. Переместите принты внутрь лекала.':
          'Нет видимых принтов внутри безопасной зоны нанесения.'+sizeLabel(row.project.size)+' Переместите принты внутрь зоны.');
    }
    project.orderedAt = nowIso();
    db.saveProject(project);
    const notify = telegram.settings().connected;
    const id = db.insertOrder(project.id, customer, { project, product, price }, nowIso(), notify);
    if (notify) enqueue(id);
    const order = db.getOrder(id)!;
    await deliverWebhook(order);
    res.status(201).json({ orderId: id, price: price.price, problems: price.problems, ...(price.knownGarmentTotal!==undefined?{knownGarmentTotal:price.knownGarmentTotal}:{}) });
  });

  function submittedDraftResponse(orderId:number,customer:Customer) {
    const snapshot=db.getStoredOrderSnapshot(orderId),order=db.getOrder(orderId);
    if(!snapshot||!isMultiOrderSnapshot(snapshot)||!order)throw new HttpError(404,'Заявка набора не найдена.');
    // Повтор отправки не должен незаметно отбросить контакты другого покупателя
    // или исправленный комментарий. Не раскрываем предыдущие данные/номер.
    if((['name','phone','email','telegram','vk','comment'] as const).some(key=>(order.customer[key]??'')!==(customer[key]??'')))
      throw new HttpError(409,'Эта версия набора уже отправлена с другими контактами или комментарием. Создайте новый набор для новой заявки.');
    return {orderId,totals:snapshot.totals,items:snapshot.items.map(summarizeMultiOrderLine)};
  }
  app.post('/api/order-drafts/:id/order',rateLimit({windowMs:3600_000,max:10,message:'Слишком много заявок с вашего адреса.'}),async(req,res)=>{
    const draft=readDraft(String(req.params.id)),revision=draftRevision(req.body?.revision);
    let customer:Customer;
    try{customer=parseContacts(req.body??{});}
    catch(e){throw new HttpError(400,e instanceof Error?e.message:'Проверьте контактные данные.');}
    // Даже если после отправки пользователь уже изменил набор, повтор доставки
    // того же запроса с теми же контактами возвращает тот же номер заявки.
    const previous=db.getDraftSubmission(draft.id,revision);
    if(previous!==null)return res.json(submittedDraftResponse(previous,customer));
    if(draft.revision!==revision)throw new HttpError(409,'Набор изменился. Обновите страницу и проверьте позиции перед отправкой.');
    const snapshot=await orderDrafts.snapshot(draft,req.body?.safeMargins);
    const notify=telegram.settings().connected;
    const saved=db.insertMultiOrder(draft.id,revision,customer,snapshot,nowIso(),notify);
    if(!saved)throw new HttpError(409,'Набор изменился. Обновите страницу и проверьте позиции перед отправкой.');
    if(saved.created) {
      if(notify)enqueue(saved.orderId);
      const order=db.getOrder(saved.orderId)!;
      await deliverWebhook(order);
    }
    res.status(saved.created?201:200).json(submittedDraftResponse(saved.orderId,customer));
  });

  // ================= админ API =================
  app.get('/api/admin/fonts', ...adminGuard, (_req,res)=>res.set('Cache-Control','no-store').json(fonts.list()));
  const fontUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:FONT_FILE_LIMIT,files:4,fields:1,fieldSize:512,parts:6}}).fields([
    {name:'regular',maxCount:1},{name:'bold',maxCount:1},{name:'italic',maxCount:1},{name:'boldItalic',maxCount:1},
  ]);
  app.post('/api/admin/fonts', ...adminGuard, uploadSlots(1), fontUpload, (req,res)=>{
    const files=Array.isArray(req.files)?undefined:req.files;
    res.status(201).json(fonts.create(req.body?.name,files));
  });
  app.patch('/api/admin/fonts/:id', ...adminGuard, (req,res)=>res.json(fonts.update(String(req.params.id),req.body)));

  app.get('/api/admin/supplier-palettes', ...adminGuard, (_req,res)=>res.set('Cache-Control','no-store').json(supplierPalettes.listAdmin()));
  app.get('/api/admin/supplier-palettes/:id', ...adminGuard, (req,res)=>res.set('Cache-Control','no-store').json(supplierPalettes.detailAdmin(String(req.params.id))));
  const supplierUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:PALETTE_FILE_LIMIT,files:1,fields:2,fieldSize:512,parts:4}}).single('file');
  const paletteUploadSlot=uploadSlots(1);
  app.post('/api/admin/supplier-palettes', ...adminGuard, paletteUploadSlot, supplierUpload, (req,res)=>{
    if(req.is('multipart/form-data') && !req.file) throw new HttpError(400,'Выберите файл палитры.');
    res.status(201).json(supplierPalettes.create(req.body?.name,req.body?.supplier,req.file));
  });
  app.patch('/api/admin/supplier-palettes/:id', ...adminGuard,(req,res)=>res.json(supplierPalettes.update(String(req.params.id),req.body)));
  app.post('/api/admin/supplier-palettes/:id/import', ...adminGuard, paletteUploadSlot, supplierUpload, (req,res)=>{
    res.json(supplierPalettes.import(String(req.params.id),req.file));
  });
  app.get('/api/admin/supplier-palettes/:id/export', ...adminGuard, (req,res)=>{
    if(req.query.format!==undefined && typeof req.query.format!=='string') throw new HttpError(400,'Некорректный формат экспорта.');
    const file=supplierPalettes.export(String(req.params.id),(req.query.format as string|undefined)??'json');
    res.set('Cache-Control','no-store').attachment('palette-'+String(req.params.id)+'.'+file.extension).type(file.contentType).send(file.buffer);
  });
  app.delete('/api/admin/supplier-palettes/:id', ...adminGuard,(req,res)=>{
    supplierPalettes.delete(String(req.params.id));res.json({ok:true});
  });
  app.post('/api/admin/supplier-palettes/:id/colors', ...adminGuard,(req,res)=>{
    res.status(201).json(supplierPalettes.addColor(String(req.params.id),req.body));
  });
  app.patch('/api/admin/supplier-palettes/:id/colors/:colorId', ...adminGuard,(req,res)=>{
    res.json(supplierPalettes.editColor(String(req.params.id),String(req.params.colorId),req.body));
  });
  app.delete('/api/admin/supplier-palettes/:id/colors/:colorId', ...adminGuard,(req,res)=>{
    res.json(supplierPalettes.deleteColor(String(req.params.id),String(req.params.colorId)));
  });

  const transferUrl = '/api/admin/transfer';
  const transferUpload = multer({limits:{fileSize:transferLimit, files:1, fields:6, fieldSize:128}}).single('file');
  const transferSlot=uploadSlots(1);
  app.get(transferUrl, ...adminGuard, transferSlot, (_req,res)=>{
    const bytes = exportCatalog(db);
    const name='custom-merch-'+nowIso().slice(0,10)+'.cmlabs';
    res.set({'Cache-Control':'no-store','Content-Type':'application/octet-stream',
      'Content-Disposition':'attachment; filename="'+name+'"'}).send(bytes);
  });
  app.post(transferUrl, ...adminGuard, transferSlot, transferUpload, async (req,res)=>{
    if (!req.file) throw new HttpError(400,'Выберите файл переноса.');
    res.json(await importCatalog(db,req.file.buffer,req.body));
  });

  app.get('/api/admin/check', ...adminGuard, (_req, res) => {
    res.json({ ok: true, webhook: !!opts.orderWebhook });
  });

  const updater=opts.updates;
  const updateUrl='/api/admin/updates';
  const updateLimit=rateLimit({windowMs:60000,max:10,message:'Повторите проверку через минуту.'});
  app.get(updateUrl,...adminGuard,(_req,res)=>res.json(updater?.status()??{enabled:false}));
  if (updater) {
    app.post(updateUrl+'/check',...adminGuard,updateLimit,async(_req,res)=>res.json(await updater.check()));
    app.post(updateUrl,...adminGuard,updateLimit,async(req,res)=>res.status(202).json(await updater.start(req.body?.target)));
  }
  const network=opts.network;
  if (network) {
    app.get('/api/admin/port', ...adminGuard, (_req,res)=>res.json({port:network.current()}));
    app.put('/api/admin/port', ...adminGuard, async (req,res)=>{
      if (updater?.status().pending) throw new HttpError(409,'Дождитесь окончания обновления.');
      await network.bind(app,req.body?.port);
      res.set('Connection','close').json({port:network.current()});
    });
  }
  app.get('/api/admin/seo/pages', ...adminGuard, (_req,res)=>res.json({pages:seoPages(db),products:db.listPublished().map(p=>({id:p.id,name:p.name}))}));
  app.put('/api/admin/seo/pages', ...adminGuard, (req,res)=>res.json({pages:saveSeoPages(db,req.body),products:db.listPublished().map(p=>({id:p.id,name:p.name}))}));
  app.get('/api/admin/seo', ...adminGuard, (_req,res)=>res.json(seoSettings(db,opts.publicUrl)));
  app.put('/api/admin/seo', ...adminGuard, (req,res)=>res.json(saveSeo(db,req.body,opts.publicUrl)));

  app.get('/api/admin/metrika', ...adminGuard, (_req,res)=>res.json(metrikaSettings(db)));
  app.put('/api/admin/metrika', ...adminGuard, (req,res)=>res.json(saveMetrikaSettings(db,req.body)));

  app.get('/api/admin/branding/pdf-logo', ...adminGuard, (_req,res)=>{
    const logo=db.getSetting('pdf-logo');
    res.set('Cache-Control','no-store').json(logo ? 'data:image/png;base64,'+logo : null);
  });
  const brandUpload=multer({ storage:multer.memoryStorage(),limits:{fileSize:logoMaxBytes,files:2} });
  app.put('/api/admin/branding', ...adminGuard, brandUpload.fields([
    {name:'logo',maxCount:1},{name:'pdfLogo',maxCount:1}
  ]), async (req, res) => {
    const files=Array.isArray(req.files) ? undefined : req.files;
    res.json(await saveBranding(db, req.body ?? {}, files?.logo?.[0]?.buffer, files?.pdfLogo?.[0]?.buffer));
  });

  app.put('/api/admin/lighting-3d', ...adminGuard, (req,res)=>{
    res.set('Cache-Control','no-store').json(saveLighting3D(db,req.body));
  });
  app.put('/api/admin/print-safe-zone', ...adminGuard, (req,res)=>{
    res.set('Cache-Control','no-store').json(savePrintSafeZone(db,req.body));
  });

  app.get('/api/admin/notice', ...adminGuard, (_req, res) => {
    res.set('Cache-Control', 'no-store').json(db.getNotice());
  });
  app.put('/api/admin/notice', ...adminGuard, (req, res) => {
    let notice;
    try { notice = parseNotice(req.body); }
    catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Проверьте поля окна.'); }
    db.setNotice(notice);
    res.json(notice);
  });
  app.delete('/api/admin/notice', ...adminGuard, (_req, res) => {
    db.setNotice(null);
    res.json(null);
  });

  const telegramLimit = rateLimit({ windowMs: 60_000, max: 10, message: 'Повторите попытку через минуту.' });
  const proxyRoute='/api/admin/telegram/proxy';
  app.get(proxyRoute,...adminGuard,(_req,res)=>res.json(telegram.proxySettings()));
  app.put(proxyRoute,...adminGuard,telegramLimit,(req,res)=>res.json(telegram.proxySettings(req.body ?? {})));
  app.post(proxyRoute+'/test',...adminGuard,telegramLimit,uploadSlots(3),async(req,res)=>res.json(await telegram.checkProxy(req.body)));
  app.get('/api/admin/telegram', ...adminGuard, (_req, res) => {
    res.set('Cache-Control', 'no-store').json(telegram.settings());
  });
  app.put('/api/admin/telegram', ...adminGuard, telegramLimit, (req, res) => {
    res.json(telegram.save(req.body ?? {}));
  });
  app.delete('/api/admin/telegram', ...adminGuard, (_req, res) => {
    res.json(telegram.disconnect());
  });
  app.post('/api/admin/telegram/test', ...adminGuard, telegramLimit, async (_req, res) => {
    res.json(await telegram.test());
  });
  app.post('/api/admin/orders/:id/telegram', ...adminGuard, telegramLimit, async (req, res) => {
    const order = db.getOrder(Number(req.params.id));
    if (!order) throw new HttpError(404, 'Заявка не найдена.');
    if (!telegram.settings().connected) throw new HttpError(409, 'Откройте «Настройки» → «Telegram» и подключите бота.');
    if (!['none','failed','linked'].includes(order.telegram)) throw new HttpError(409, 'Заявка уже отправлена или отправляется.');
    await deliverTelegram(order.id);
    res.json(db.getOrder(order.id));
  });

  app.get('/api/admin/screen-printing', ...adminGuard, (_req,res)=>res.json({settings:getScreenSettings(db)}));
  app.put('/api/admin/screen-printing', ...adminGuard, (req,res)=>res.json({settings:saveScreenSettings(db,req.body?.settings)}));

  app.get('/api/admin/pricing', ...adminGuard, (_req, res) => {
    res.json(db.getPricing());
  });

  app.put('/api/admin/pricing', ...adminGuard, (req, res) => {
    const r = parsePricing(req.body);
    if (!r.ok) throw new HttpError(422, 'Прайс заполнен неверно.', r.errors);
    // Нельзя убрать технику или ткань, на которые ссылаются изделия.
    const broken: string[] = [];
    for (const p of db.listProducts()) {
      for (const t of p.techniques) if (!r.pricing.techniques.some((x) => x.name === t)) broken.push(`Техника «${t}» используется изделием «${p.name}».`);
      if (!r.pricing.fabrics.some((f) => f.name === p.fabric)) broken.push(`Ткань «${p.fabric}» используется изделием «${p.name}».`);
    }
    if (broken.length) throw new HttpError(422, 'Сначала поправьте изделия, которые используют удаляемые позиции.', broken);
    r.pricing.dtf ??= db.getPricing().dtf;
    r.pricing.garments ??= db.getPricing().garments;
    db.setPricing(r.pricing);
    res.json(r.pricing);
  });

  app.get('/api/admin/patterns', ...adminGuard, (_req, res) => {
    res.json(db.listPatterns());
  });

  /** Разбор SVG из запроса; масштаб можно задать числом (мм в единице SVG). */
  function parseUploadedPattern(req: express.Request) {
    if (!req.file) throw new HttpError(400, 'Файл не передан.');
    if (sniffImage(req.file.buffer) !== 'svg') throw new HttpError(400, 'Нужен файл SVG.');
    const mm = req.body?.mmPerUnit ? Number(req.body.mmPerUnit) : undefined;
    if (mm !== undefined && !(mm > 0 && mm < 1000)) throw new HttpError(400, 'Некорректный масштаб.');
    try {
      return { file: req.file, parsed: parsePatternSvg(req.file.buffer.toString('utf8'), { mmPerUnit: mm }) };
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  }

  /** Типичные разрешения/единицы: какой масштаб даёт правдоподобные размеры одежды (самая большая деталь ≈ 0,3–1,3 м). */
  function scaleHints(parsed: { mmPerUnit: number; pieces: Array<{ width: number; height: number }> }) {
    const biggest = Math.max(0, ...parsed.pieces.map((p) => Math.max(p.width, p.height)));
    if (!biggest || (biggest >= 300 && biggest <= 1300)) return [];
    const cands: Array<[string, number]> = [['мм', 1], ['см', 10], ['дюймы', 25.4], ['72 dpi', 25.4 / 72], ['96 dpi', 25.4 / 96], ['150 dpi', 25.4 / 150], ['200 dpi', 25.4 / 200], ['300 dpi', 25.4 / 300], ['600 dpi', 25.4 / 600]];
    return cands
      .map(([label, mm]) => ({ label, mmPerUnit: mm, biggestMm: Math.round((biggest / parsed.mmPerUnit) * mm) }))
      .filter((c) => c.biggestMm >= 300 && c.biggestMm <= 1300 && Math.abs(c.mmPerUnit - parsed.mmPerUnit) > 1e-9)
      .sort((a, b) => Math.abs(a.biggestMm - 800) - Math.abs(b.biggestMm - 800))
      .slice(0, 3);
  }

  /** Предпросмотр без сохранения: админ сверяет размеры деталей с реальными и подбирает масштаб. */
  app.post('/api/admin/patterns/preview', ...adminGuard, upload.single('file'), (req, res) => {
    const { file, parsed } = parseUploadedPattern(req);
    res.json({ originalName: path.basename(String(file.originalname ?? 'pattern.svg')).slice(0, 120), ...parsed, hints: scaleHints(parsed) });
  });

  app.post('/api/admin/patterns', ...adminGuard, upload.single('file'), (req, res) => {
    const { parsed } = parseUploadedPattern(req);
    req.file = req.file!;
    const pattern: Pattern = {
      id: uuid(),
      originalName: path.basename(String(req.file.originalname ?? 'pattern.svg')).slice(0, 120),
      mmPerUnit: parsed.mmPerUnit,
      pieces: parsed.pieces,
      warnings: parsed.warnings,
      createdAt: nowIso(),
    };
    fs.writeFileSync(path.join(db.patternsDir, `${pattern.id}.svg`), req.file.buffer);
    db.insertPattern(pattern);
    res.status(201).json(pattern);
  });

  app.get('/api/admin/patterns/:id', ...adminGuard, (req, res) => {
    const p = db.getPattern(String(req.params.id));
    if (!p) throw new HttpError(404, 'Лекало не найдено.');
    res.json(p);
  });

  /** Изделие для админки: рабочая копия, есть ли правки после публикации. */
  function adminView(p: Product) {
    const snap = p.version > 0 ? db.getProductVersion(p.id, p.version) : null;
    return { ...p, dirty: !snap || contentKey(snap) !== contentKey(p), problems: publishProblems(p, db.getPricing()) };
  }

  app.get('/api/admin/products', ...adminGuard, (_req, res) => {
    const selected=db.getSetting('default-product');
    res.json(db.listProducts().map(p=>({...adminView(p),isDefault:p.id===selected})));
  });

  app.put('/api/admin/product-order', ...adminGuard, (req,res)=>{
    const ids:unknown=req.body?.ids;
    const current=db.listProducts().map(p=>p.id);
    if (!Array.isArray(ids) || ids.length!==current.length || new Set(ids).size!==ids.length ||
        JSON.stringify(req.body?.previous)!==JSON.stringify(current) || !current.every(id=>ids.includes(id)))
      throw new HttpError(409,'Список изделий изменился. Обновите страницу и повторите сортировку.');
    db.setSetting('product-order',JSON.stringify(ids));
    res.json({ok:true});
  });

  app.put('/api/admin/default-product', ...adminGuard, (req,res)=>{
    const id=req.body?.id;
    if (typeof id!=='string' || (id!=='' && !db.getPublished(id)))
      throw new HttpError(400,'Выберите опубликованное изделие.');
    db.setSetting('default-product',id);
    res.json({id});
  });

  app.get('/api/admin/products/:id', ...adminGuard, (req, res) => {
    const p = db.getProduct(String(req.params.id));
    if (!p) throw new HttpError(404, 'Изделие не найдено.');
    res.json(adminView(p));
  });

  app.get('/api/admin/products/:id/thumbnail', ...adminGuard, async (req,res) => {
    const p = db.getProduct(String(req.params.id));
    if (!p?.glbUrl) throw new HttpError(404,'Нет модели');
    const glb = await fs.promises.readFile(path.join(db.uploadsDir,path.basename(p.glbUrl)));
    const [image] = garmentViews(glb,p,stockColors(p,p.options?.[0]?.id)[0]?.hex ?? '#ffffff',new Map(),true);
    res.json({src:'data:image/png;base64,'+image.toString('base64')});
  });

  function patternParts(body: any, apparel=true) {
    const pattern = db.getPattern(String(body?.patternId ?? ''));
    if (!pattern) throw new HttpError(404, 'Лекало не найдено.');
    const chosen: number[] = Array.isArray(body?.pieceIndexes)
      ? body.pieceIndexes.filter((i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < pattern.pieces.length)
      : pattern.pieces.map((_, i) => i);
    if (chosen.length>40 || new Set(chosen).size!==chosen.length) throw new HttpError(400,'Выберите до 40 разных деталей.');
    if (!chosen.length) throw new HttpError(400, 'Не выбрано ни одной детали.');
    const sideCounts = new Map<string, number>();
    const pieces: Piece[] = chosen.map((pi) => {
      const src = pattern.pieces[pi];
      if (!apparel && ![src.width,src.height].every(n=>Number.isFinite(n) && n>=1 && n<=3000))
        throw new HttpError(400,'Габариты каждой зоны SVG должны быть от 1 до 3000 мм.');
      const side = apparel ? guessSide(src.name) : 'other';
      const sideIndex = (sideCounts.get(side) ?? 0) + 1;
      sideCounts.set(side, sideIndex);
      return {
        id: uuid(),
        name: src.name,
        side,
        glbKey: `${side}-${sideIndex}`,
        contour: src.contour,
        width: src.width,
        height: src.height,
        // Узкие полоски (кант, резинка) по умолчанию без печати; включается в админке.
        ...(apparel && Math.min(src.width, src.height) < 80 ? { printable: false } : {}),
      };
    });
    return {pattern, pieces};
  }

  function applyModeSettings(product:Product,b:any) {
    const problem=productModeProblem(b);
    if (problem) throw new HttpError(400,problem);
    const changed=b.productMode!==undefined && b.productMode!==productMode(product);
    if (b.productMode!==undefined) product.productMode=b.productMode;
    if (b.sizeMode!==undefined || changed) product.sizeMode=b.sizeMode;
    if (b.printPricing!==undefined || changed) product.printPricing=b.printPricing;
    // The checkbox is only meaningful in the non-apparel manual-print mode.
    const canIncludePrint=!isApparel(product)&&printPricingMode(product)==='quote';
    if(b.quotePriceIncludesPrint===true&&!canIncludePrint)
      throw new HttpError(400,'Цена с нанесением доступна для изделий, кроме одежды, в режиме расчёта нанесения по запросу.');
    if(!canIncludePrint||b.quotePriceIncludesPrint===false)delete product.quotePriceIncludesPrint;
    else if(b.quotePriceIncludesPrint===true)product.quotePriceIncludesPrint=true;
    if (b.printTechnique!==undefined) product.printTechnique=b.printTechnique.trim() || undefined;
    if (b.printMarginMm!==undefined) product.printMarginMm=b.printMarginMm;
    if(b.screenPrinting!==undefined)product.screenPrinting={...b.screenPrinting};
    if(product.screenPrinting?.enabled===true&&(productMode(product)==='volume'||printPricingMode(product)!=='dtf')) {
      if(b.screenPrinting?.enabled===true)throw new HttpError(400,'Шелкография доступна только для изделий с плоскими зонами и ДТФ-прайсом.');
      product.screenPrinting={...product.screenPrinting,enabled:false};
    }
    return changed;
  }

  function readProductSizes(product:Product, raw:unknown) {
    if (Array.isArray(raw)) for (const s of raw) for (const key of measures) {
      const n=s?.[key];
      if (n!=null && (!Number.isFinite(n) || n<0.1 || n>1000)) throw new HttpError(400,'Мерки должны быть от 0,1 до 1000 см.');
    }
    const sizes=sanitizeSizes(raw);
    if (!Array.isArray(raw) || sizes.length!==raw.length || (sizeMode(product)==='dimensions' && !sizes.length))
      throw new HttpError(400,'Проверьте названия и количество размеров.');
    return sizes;
  }

  function normalizeProductModes(product:Product, changed=false) {
    const mode=sizeMode(product);
    if (mode==='fixed') {
      product.sizes=[{name:FIXED_SIZE,scale:1}];
      product.baseSize=FIXED_SIZE;
    } else if (mode==='dimensions') {
      for (const row of product.sizes) { delete row.sleeveCm; row.scale=1; }
      if (!product.baseSize) product.baseSize=product.sizes[0]?.name;
    }
    if (!isApparel(product) || changed || product.printPricing!==undefined) product.techniques=[printTechniqueName(product)];
  }

  app.post('/api/admin/products', ...adminGuard, (req, res) => {
    const body=req.body ?? {};
    const problem=productModeProblem(body);
    if (problem) throw new HttpError(400,problem);
    const {pattern, pieces} = body.blank === true ? {pattern:null, pieces:[]} : patternParts(body,isApparel(body));
    const pricing = db.getPricing();
    const t = nowIso();
    const product: Product = {
      id: uuid(),
      name: str(req.body?.name, 120) || pattern?.originalName.replace(/\.svg$/i, '') || 'Новое изделие',
      status: 'draft',
      version: 0,
      patternId: pattern?.id ?? '',
      pieces,
      colors: sanitizeColors([{ name: 'Белый', hex: '#ffffff' }, { name: 'Чёрный', hex: '#1a1a1a' }]),
      sizes: [{ name: 'M', scale: 1 }],
      techniques: pricing.techniques.slice(0, 1).map((x) => x.name),
      fabric: pricing.fabrics[0]?.name ?? '',
      createdAt: t,
      updatedAt: t,
    };
    const changed=applyModeSettings(product,body);
    if (sizeMode(product)==='dimensions') product.sizes=[{name:'Размер 1',scale:1}];
    if (body.sizes!==undefined && (!isApparel(product)||product.sizeMode!==undefined)) {
      product.sizes=readProductSizes(product,body.sizes);
      if (body.baseSize!==undefined) product.baseSize=str(body.baseSize,20);
    }
    normalizeProductModes(product,changed);
    if (product.baseSize && !product.sizes.some(s=>s.name===product.baseSize)) throw new HttpError(400,'Выберите базовый размер.');
    if (product.baseSize) {
      const problem=gridProblem(product,product.sizes.find(s=>s.name===product.baseSize)!);
      if (problem) throw new HttpError(400,problem);
    }
    db.insertProduct(product);
    res.status(201).json(adminView(product));
  });

  app.put('/api/admin/products/:id', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    const b = req.body ?? {};
    const changed=applyModeSettings(product,b);
    product.name = str(b.name, 120) || product.name;
    if (b.kind !== undefined) product.kind = str(b.kind, 60);
    if(b.garmentTierStarts!==undefined){
      if(b.garmentTierStarts!==null&&!validGarmentTierStarts(b.garmentTierStarts))
        throw new HttpError(400,'Границы тиража: от 1 до 12 строго возрастающих целых значений, начиная с 1, до 100 000.');
      product.garmentTierStarts=b.garmentTierStarts===null?undefined:[...b.garmentTierStarts];
    }
    const starts=product.garmentTierStarts;
    if (b.garmentRates !== undefined) {
      if (!validRow(b.garmentRates,starts)) throw new HttpError(400, 'Проверьте цены изделия. Укажите по одной положительной цене или пустой ячейке для каждого тиража.');
      product.garmentRates = b.garmentRates;
    }
    if (b.options!==undefined) {
      const problem=optionProblem(b.options,starts);
      if (problem) throw new HttpError(400,problem);
      product.options=(b.options as NonNullable<Product['options']>).map(o=>({
        id:o.id,name:o.name.trim(),rates:o.rates,colors:sanitizeColors(o.colors),sewingMinimum:o.sewingMinimum ?? undefined,
        properties:o.properties.map(a=>({name:a.name.trim(),value:a.value.trim()})),
        visual:normalizedOptionVisual(o.visual),
        ...(o.colorways?{colorways:normalizedColorways(o.colorways)}:{}),
        ...(o.colorwaySettings?{colorwaySettings:normalizedColorwaySettings(o.colorwaySettings)}:{}),
      }));
    }
    if(b.garmentTierStarts!==undefined || starts!==undefined){
      if(product.garmentRates!==undefined&&!validRow(product.garmentRates,starts))
        throw new HttpError(400,'Количество цен изделия должно совпадать с количеством тиражных диапазонов.');
      const problem=optionProblem(product.options??[],starts);
      if(problem)throw new HttpError(400,problem);
    }
    const visualProblem=optionVisualProblems(product,false)[0];
    if(visualProblem)throw new HttpError(400,visualProblem);
    if (b.sewingMinimum!==undefined) {
      const n=b.sewingMinimum;
      if (!validMinimum(n)) throw new HttpError(400,'Минимальный тираж пошива должен быть целым числом от 1 до 100 000.');
      product.sewingMinimum=n ?? undefined;
    }
    if (b.description !== undefined) product.description = str(b.description, 1000) || undefined;
    product.fabric = str(b.fabric, 60) || product.fabric;
    const checkedTextile=(t:Textile):Textile=>{
      if (!validTextile(t) || (t.image && !fs.existsSync(path.join(db.uploadsDir,path.basename(t.image)))))
        throw new HttpError(400,'Проверьте параметры материала или загрузите текстуру заново.');
      return {kind:t.kind,size:t.size,strength:t.strength,image:t.image,normal:t.normal,crosswise:t.crosswise};
    };
    if (b.textile!==undefined) product.textile=b.textile===null?undefined:checkedTextile(b.textile);
    if (b.glbUrl !== undefined) {
      const modelUrl = str(b.glbUrl, 200);
      if (modelUrl && !/^\/uploads\/[a-f0-9-]{36}\.glb$/i.test(modelUrl)) {
        throw new HttpError(400, 'Некорректный адрес 3D-модели.');
      }
      if (modelUrl!==product.glbUrl) {
        product.meshTextiles=undefined;
        if (!isApparel(product)) product.glbBindings=[];
      }
      product.glbUrl = modelUrl || undefined;
    }
    if (b.meshTextiles!==undefined) {
      if (!validMeshTextiles(b.meshTextiles)) throw new HttpError(400,'Проверьте материалы деталей.');
      product.meshTextiles=b.meshTextiles.map(({mesh,textile}:MeshTextile)=>({mesh,textile:textile?checkedTextile(textile):null}));
    }
    if (b.colors !== undefined) product.colors = sanitizeColors(b.colors);
    if (b.sizes !== undefined) {
      product.sizes=readProductSizes(product,b.sizes);
      if (sizeMode(product)==='dimensions' && b.baseSize===undefined && !product.sizes.some(row=>row.name===product.baseSize))
        product.baseSize=product.sizes[0]?.name;
    }
    if (b.techniques !== undefined) product.techniques = sanitizeNames(b.techniques);
    if (b.baseSize !== undefined) product.baseSize = str(b.baseSize, 20);
    normalizeProductModes(product,changed);
    if (product.baseSize || b.baseSize !== undefined) {
      if (!product.sizes.some(s=>s.name===product.baseSize)) throw new HttpError(400,'Выберите базовый размер.');
      for (const s of product.sizes) s.scale=1;
    }
    const replacing = b.patternId && (b.patternId !== product.patternId || Array.isArray(b.pieceIndexes));
    if (replacing) {
      const {pattern, pieces} = patternParts(b,isApparel(product));
      product.patternId = pattern.id;
      product.pieces = pieces;
      product.glbBindings = [];
    } else if (Array.isArray(b.pieces) && product.pieces.length) {
      const next: Piece[] = [];
      for (const raw of b.pieces) {
        const cur = product.pieces.find((p) => p.id === raw?.id);
        if (!cur) continue;
        if (next.some((p) => p.id === cur.id)) throw new HttpError(400, 'Деталь повторяется.');
        const layout = raw.layout === undefined ? cur.layout : raw.layout;
        if (layout != null && (![layout.x, layout.y].every((v) => Number.isFinite(v) && Math.abs(v) <= 100000) ||
          ![0, 90, 180, 270].includes(layout.rotation))) throw new HttpError(400, 'Некорректная расстановка лекал.');
        next.push({
          id: cur.id,
          sleeveAxis: raw.sleeveAxis===undefined ? cur.sleeveAxis : raw.sleeveAxis==='x' || raw.sleeveAxis==='y' ? raw.sleeveAxis : undefined,
          layout: layout ? { x: layout.x, y: layout.y, rotation: layout.rotation } : undefined,
          name: str(raw.name, 80) || cur.name,
          side: ['front', 'back', 'left', 'right', 'other'].includes(raw.side) ? raw.side : cur.side,
          glbKey: str(raw.glbKey, 64) || cur.glbKey,
          contour: cur.contour,
          width: cur.width,
          height: cur.height,
          ...(raw.printable === false ? { printable: false } : {}),
          centerlineX: !isApparel(product) && raw.centerlineX===undefined ? cur.centerlineX : raw.centerlineX === null || raw.centerlineX === undefined ? undefined : num(raw.centerlineX, 0, cur.width, cur.width / 2),
          necklineY: !isApparel(product) && raw.necklineY===undefined ? cur.necklineY : raw.necklineY === null || raw.necklineY === undefined ? undefined : num(raw.necklineY, 0, cur.height, 0),
        });
      }
      if (isApparel(product) && !next.length) throw new HttpError(400, 'У изделия должна остаться хотя бы одна деталь.');
      if (!isApparel(product) && next.length!==product.pieces.length) throw new HttpError(409,'Список зон изменился. Обновите карточку изделия или воспользуйтесь удалением зоны.');
      product.pieces = next;
    }
    if (product.baseSize) {
      const problem=gridProblem(product,product.sizes.find(s=>s.name===product.baseSize)!);
      if (problem) throw new HttpError(400,problem);
    }
    if (!replacing && b.glbBindings !== undefined) product.glbBindings = sanitizeBindings(b.glbBindings, product.pieces);
    else if (b.glbUrl !== undefined && product.glbBindings) product.glbBindings = sanitizeBindings(product.glbBindings, product.pieces);
    if (b.glbRotateY !== undefined) product.glbRotateY = ([90, 180, 270].includes(Number(b.glbRotateY)) ? Number(b.glbRotateY) : 0) as 0 | 90 | 180 | 270;
    product.updatedAt = nowIso();
    db.saveProduct(product);
    res.json(adminView(product));
  });

  /** Автопривязка мешей GLB к деталям по форме развёртки + подсказки по масштабу и названиям. */
  app.post('/api/admin/products/:id/automatch', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    // Модель могла быть только что загружена и ещё не сохранена в изделии.
    if (!isApparel(product)) throw new HttpError(409,'Для универсальных изделий настройте UV-привязку зон к мешам вручную.');
    const url = typeof req.body?.glbUrl === 'string' && /^\/uploads\/[a-f0-9-]{36}\.glb$/i.test(req.body.glbUrl) ? req.body.glbUrl : product.glbUrl;
    if (!url) throw new HttpError(400, 'Сначала загрузите GLB-модель.');
    const file = path.join(db.uploadsDir, path.basename(url));
    if (!fs.existsSync(file)) throw new HttpError(404, 'Файл GLB не найден на сервере.');
    let meshes;
    try {
      meshes = readGlbGeometry(fs.readFileSync(file));
    } catch (e) {
      throw new HttpError(422, `Не удалось прочитать GLB: ${(e as Error).message}`);
    }
    res.json(matchMeshesToPieces(meshes, product.pieces));
  });

  /** Масштаб всех деталей (исправить ошибочные единицы лекал). */
  app.post('/api/admin/products/:id/rescale', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    const f = Number(req.body?.factor);
    if (!(f >= 0.02 && f <= 50)) throw new HttpError(400, 'Коэффициент масштаба должен быть от 0,02 до 50.');
    if (!isApparel(product) && product.pieces.some(p=>![p.width*f,p.height*f].every(n=>n>=1 && n<=3000))) throw new HttpError(400,'После изменения габариты каждой зоны должны быть от 1 до 3000 мм.');
    product.pieces = product.pieces.map((p) => ({
      ...scalePiece(p, f),
      layout: p.layout && { ...p.layout, x: p.layout.x * f, y: p.layout.y * f },
    }));
    product.updatedAt = nowIso();
    db.saveProduct(product);
    res.json(adminView(product));
  });

  /** Масштаб одной детали (поправить реальный размер, например рукава). */
  app.post('/api/admin/products/:id/pieces', ...adminGuard, (req,res)=>{
    const product=db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404,'Изделие не найдено.');
    if (isApparel(product)) throw new HttpError(400,'Прямоугольные зоны создаются только для универсальных изделий.');
    if (product.pieces.length>=40) throw new HttpError(409,'Слишком много зон нанесения.');
    const b=req.body ?? {};
    const name=typeof b.name==='string'?b.name.trim():'';
    if (!name || name.length>80 || /[\x00-\x1f\x7f]/.test(name)) throw new HttpError(400,'Укажите название зоны (до 80 символов).');
    const width=b.widthMm,height=b.heightMm;
    if (![width,height].every(n=>typeof n==='number' && Number.isFinite(n) && n>=1 && n<=3000))
      throw new HttpError(400,'Ширина и высота зоны должны быть от 1 до 3000 мм.');
    const side=b.side===undefined?'other':b.side;
    if (!['front','back','left','right','other'].includes(side)) throw new HttpError(400,'Проверьте сторону зоны.');
    const id=uuid();
    const piece:Piece={id,name,side,glbKey:'zone-'+id,contour:[[0,0],[width,0],[width,height],[0,height]],width,height};
    product.pieces.push(piece);
    product.updatedAt=nowIso();
    db.saveProduct(product);
    res.status(201).json(adminView(product));
  });

  app.delete('/api/admin/products/:id/pieces/:pid', ...adminGuard, (req,res)=>{
    const product=db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404,'Изделие не найдено.');
    if (isApparel(product)) throw new HttpError(400,'Этот способ удаления доступен только для универсальных изделий.');
    const pid=String(req.params.pid);
    if (!product.pieces.some(piece=>piece.id===pid)) throw new HttpError(404,'Зона не найдена.');
    product.pieces=product.pieces.filter(piece=>piece.id!==pid);
    if (product.glbBindings) product.glbBindings=product.glbBindings.filter(binding=>binding.pieceId!==pid);
    product.updatedAt=nowIso();
    db.saveProduct(product);
    res.json(adminView(product));
  });

  app.post('/api/admin/products/:id/pieces/:pid/resize', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    const piece=product.pieces.find(p=>p.id===req.params.pid);
    if (!piece) throw new HttpError(404, 'Деталь не найдена.');
    const body=req.body ?? {};
    if (body.widthMm!==undefined || body.heightMm!==undefined) {
      if (isApparel(product)) throw new HttpError(400,'Независимые габариты доступны только для зон универсальных изделий.');
      const width=body.widthMm,height=body.heightMm;
      if (![width,height].every(n=>typeof n==='number' && Number.isFinite(n) && n>=1 && n<=3000))
        throw new HttpError(400,'Ширина и высота зоны должны быть от 1 до 3000 мм.');
      const x=width/piece.width,y=height/piece.height;
      product.pieces=product.pieces.map(p=>p.id!==piece.id?p:{...p,width,height,contour:p.contour.map(([u,v])=>[u*x,v*y]),
        centerlineX:p.centerlineX===undefined?undefined:p.centerlineX*x,necklineY:p.necklineY===undefined?undefined:p.necklineY*y});
    } else {
      const f=Number(body.factor);
      if (!(f>=0.02 && f<=50)) throw new HttpError(400,'Коэффициент масштаба должен быть от 0,02 до 50.');
      if (!isApparel(product) && ![piece.width*f,piece.height*f].every(n=>n>=1 && n<=3000)) throw new HttpError(400,'После изменения габариты зоны должны быть от 1 до 3000 мм.');
      product.pieces=product.pieces.map(p=>p.id===piece.id?scalePiece(p,f):p);
    }
    product.updatedAt = nowIso();
    db.saveProduct(product);
    res.json(adminView(product));
  });

  /** Копия детали, при mirror — зеркальная (второй рукав из первого). */
  app.post('/api/admin/products/:id/pieces/:pid/duplicate', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    const src = product.pieces.find((p) => p.id === req.params.pid);
    if (!src) throw new HttpError(404, 'Деталь не найдена.');
    if (product.pieces.length >= 40) throw new HttpError(409, 'Слишком много деталей.');
    product.pieces.push(duplicatePiece(src, product.pieces, req.body?.mirror === true));
    product.updatedAt = nowIso();
    db.saveProduct(product);
    res.json(adminView(product));
  });

  app.post('/api/admin/products/:id/publish', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    const problems = publishProblems(product, db.getPricing(),true);
    if (product.glbUrl) {
      const file = path.basename(product.glbUrl);
      problems.push(...validateProductGlb(path.join(db.uploadsDir, file), product));
    }
    if (problems.length) throw new HttpError(422, 'Изделие нельзя опубликовать.', problems);
    const published=db.publishProduct(product, nowIso());
    thumbnails.invalidate(product.id);
    res.json(adminView(published));
  });

  app.post('/api/admin/products/:id/unpublish', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    product.status = 'draft';
    product.updatedAt = nowIso();
    if (db.getSetting('default-product')===product.id) db.setSetting('default-product','');
    db.saveProduct(product);
    thumbnails.invalidate(product.id);
    res.json(adminView(product));
  });

  app.delete('/api/admin/products/:id', ...adminGuard, (req, res) => {
    const product = db.getProduct(String(req.params.id));
    if (!product) throw new HttpError(404, 'Изделие не найдено.');
    if (product.status === 'published') throw new HttpError(409, 'Сначала снимите изделие с публикации.');
    const result=db.deleteProduct(product.id, req.query.includeProjects==='true');
    if (result.error) throw new HttpError(409,result.error);
    thumbnails.invalidate(product.id);
    res.json({ ok: true });
  });

  const adminOrder=(order:Order)=>{const status=eskizIntake.status(order);return status?{...order,eskizIntake:status}:order;};
  app.get('/api/admin/orders', ...adminGuard, (_req, res) => {
    res.json(db.listOrders().map(adminOrder));
  });

  app.get('/api/admin/orders/:id', ...adminGuard, (req, res) => {
    const o = db.getOrder(Number(String(req.params.id)));
    if (!o) throw new HttpError(404, 'Заявка не найдена.');
    res.json(adminOrder(o));
  });

  app.delete('/api/admin/orders/:id', ...adminGuard, (req,res)=>{
    const id=Number(req.params.id);
    if (!Number.isSafeInteger(id) || !db.getOrder(id)) throw new HttpError(404,'Заявка не найдена.');
    if(eskizIntake.isSending(id))throw new HttpError(409,'Идёт передача заявки в ЭСКИЗ. Дождитесь окончания.');
    if (!db.deleteOrder(id)) throw new HttpError(409,'Идёт отправка в Telegram. Дождитесь завершения и повторите удаление.');
    orderArchives.delete(id);
    res.json({ok:true});
  });

  app.patch('/api/admin/orders/:id', ...adminGuard, (req, res) => {
    const id = Number(String(req.params.id));
    if (!db.getOrder(id)) throw new HttpError(404, 'Заявка не найдена.');
    if(req.body?.status==='cancelled'&&eskizIntake.isSending(id))throw new HttpError(409,'Идёт передача заявки в ЭСКИЗ. Дождитесь окончания.');
    if (!ORDER_STATUSES.includes(req.body?.status)) throw new HttpError(400, 'Неизвестный статус.');
    db.setOrderStatus(id, req.body.status);
    res.json(db.getOrder(id));
  });

  app.post('/api/admin/orders/:id/resend', ...adminGuard, async (req, res) => {
    const order = db.getOrder(Number(String(req.params.id)));
    if (!order) throw new HttpError(404, 'Заявка не найдена.');
    if (!opts.orderWebhook) throw new HttpError(409, 'Адрес для отправки заявок (ORDER_WEBHOOK_URL) не настроен.');
    await deliverWebhook(order);
    res.json(db.getOrder(order.id));
  });

  // Separate explicit administrator operation; the customer submission and the
  // existing generic webhook remain untouched. Only exact archived root bytes.
  app.post('/api/admin/orders/:id/eskiz-intake', ...adminGuard, rateLimit({windowMs:60_000,max:10,message:'Слишком много попыток передачи в ЭСКИЗ.'}),async(req,res)=>{
    const raw=String(req.params.id),id=Number(raw);
    if(!/^[1-9]\d*$/.test(raw)||!Number.isSafeInteger(id)||!db.getOrder(id))throw new HttpError(404,'Заявка не найдена.');
    if(!req.body||Object.keys(req.body).length!==1||req.body.confirm!==true)throw new HttpError(400,'Подтвердите передачу корневого манифеста в настроенный ЭСКИЗ.');
    const status=await eskizIntake.submit(id,()=>exportSlot(async()=>{
      const current=db.getOrder(id);if(!current)throw new HttpError(404,'Заявка не найдена.');
      const source=exportOptions(current);
      if(source.kind!=='multi')throw new HttpError(422,'Старый одиночный заказ не содержит корневого manifest.json.');
      const result=await buildMultiOrderExport(source.options);
      return result.manifest;
    }));
    // An unsuccessful outbound delivery is not a successful local submission.
    if(status.state==='failed')return res.status(502).json({error:status.error,eskizIntake:status});
    res.json({eskizIntake:status});
  });

  app.get('/api/admin/orders/:id/export', ...adminGuard, rateLimit({ windowMs: 60_000, max: 20, message: 'Слишком много запросов на экспорт.' }), async (req, res) => {
    const order = db.getOrder(Number(req.params.id));
    if (!order) throw new HttpError(404, 'Заявка не найдена.');
    const pdfOnly = req.query.format === 'pdf';
    const result=await exportOrderDocument(order,pdfOnly);
    sendExportDocument(res,order,pdfOnly,result);
  });

  function exportOrderDocument(order:Order,pdfOnly:boolean){
    return exportSlot(async()=>{
      const source=exportOptions(order);
      return source.kind==='multi'?(pdfOnly?await buildMultiOrderPdf(source.options):await buildMultiOrderExport(source.options))
        :(pdfOnly?await buildPdf(source.options):await buildExport(source.options));
    });
  }
  function sendExportDocument(res:Response,order:Order,pdfOnly:boolean,result:Awaited<ReturnType<typeof exportOrderDocument>>){
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Content-Type',pdfOnly?'application/pdf':'application/zip');
    res.setHeader('Content-Disposition',`attachment; filename="${exportName(order)}.${pdfOnly?'pdf':'zip'}"`);
    res.setHeader('X-Export-Warnings',String(result.warnings.length));
    res.send(pdfOnly?Buffer.from(result.pdf):('zip' in result?result.zip:Buffer.from(result.pdf)));
  }

  // The fragment is visible only to the browser. The capability is never in
  // an HTTP request URL (reverse-proxy access logs, link crawlers, referrers).
  const downloadHeaders=(res:Response)=>res.set({
    'Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow, noarchive',
    'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':downloadPageCsp,
  });
  app.get('/download-order',(_req,res)=>{
    downloadHeaders(res).type('html').send(downloadPage(getBranding(db).title));
  });
  app.get('/download-order.js',(_req,res)=>{
    downloadHeaders(res).type('application/javascript').send(downloadScript);
  });
  app.get('/download-order.css',(_req,res)=>{
    downloadHeaders(res).type('text/css').send(downloadStyles);
  });
  const downloadForm=express.urlencoded({extended:false,limit:'256b',parameterLimit:1,inflate:false});
  const archiveForm=express.urlencoded({extended:false,limit:'8kb',parameterLimit:3,inflate:false});
  const unavailableDownload=()=>new HttpError(404,'Ссылка недействительна или истекла. Попросите обновить её в админке.');
  const parseDownloadForm=(req:Request,res:Response,next:NextFunction)=>{
    if(!req.is('application/x-www-form-urlencoded'))return next(unavailableDownload());
    // Do not allow the parser's raw error/body to reach the general logger.
    downloadForm(req,res,err=>err?next(unavailableDownload()):next());
  };
  const parseArchiveForm=(req:Request,res:Response,next:NextFunction)=>{
    if(!req.is('application/x-www-form-urlencoded'))return next(unavailableDownload());
    archiveForm(req,res,err=>err?next(unavailableDownload()):next());
  };
  const grantForZip=(token:unknown)=>{
    const grant=db.resolveOrderDownload(token);
    if(!grant||grant.format!=='zip')throw unavailableDownload();
    const order=db.getOrder(grant.orderId);
    if(!order)throw unavailableDownload();
    return {grant,order};
  };
  const loadBrowserArchive=(order:Order,token:unknown)=>orderArchives.load(order.id,()=>exportSlot(async()=>{
    const source=exportOptions(order);
    return source.kind==='multi'?await buildMultiOrderExport(source.options):
      await buildExport({...source.options,maxArchiveBytes:MAX_BROWSER_ARCHIVE_BYTES});
  }),()=>{
    const grant=db.resolveOrderDownload(token);
    return !!(grant&&grant.format==='zip'&&grant.orderId===order.id&&db.getOrder(order.id));
  });
  const archivedRequest=(req:Request)=>{
    const {order}=grantForZip(req.body?.token);
    const revision=req.body?.revision;
    if(typeof revision!=='string'||!/^([a-f0-9]{64})$/.test(revision))throw unavailableDownload();
    const archive=orderArchives.get(order.id,revision);
    if(!archive)throw staleArchive();
    return {order,archive};
  };
  const archiveSlots=uploadSlots(2);
  const archiveRate=rateLimit({windowMs:60_000,max:30,message:'Слишком много попыток. Повторите через минуту.'});
  const archiveHeaders=(_req:Request,res:Response,next:NextFunction)=>{downloadHeaders(res);next();};
  app.post('/api/order-download/browse',archiveHeaders,archiveRate,parseDownloadForm,archiveSlots,async(req,res)=>{
    const {order}=grantForZip(req.body?.token);
    const archive=await loadBrowserArchive(order,req.body?.token);
    // Expiry and deletion are rechecked after expensive generation.
    if(grantForZip(req.body?.token).order.id!==order.id)throw unavailableDownload();
    res.json({revision:archive.revision,size:archive.bytes.length,items:archive.items});
  });
  app.post('/api/order-download/archive',archiveHeaders,archiveRate,parseArchiveForm,archiveSlots,(req,res)=>{
    if(Object.keys(req.body??{}).length!==2)throw unavailableDownload();
    const {order,archive}=archivedRequest(req);
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition',`attachment; filename="${exportName(order)}.zip"`);
    res.setHeader('X-Export-Warnings',String(archive.warnings.length));
    res.send(archive.bytes);
  });
  app.post('/api/order-download/file',archiveHeaders,archiveRate,parseArchiveForm,archiveSlots,async(req,res)=>{
    if(Object.keys(req.body??{}).length!==3||!validArchivePath(req.body?.entry))throw unavailableDownload();
    const {archive}=archivedRequest(req);
    // Exact match in this specific validated ZIP, not a path on the server.
    const file=archive.files.get(req.body.entry);
    if(!file)throw unavailableDownload();
    res.setHeader('Content-Type','application/octet-stream');
    res.setHeader('Content-Disposition',archiveAttachment(req.body.entry));
    res.setHeader('Content-Length',String(file.size));
    try{await pipeline(file.entry.nodeStream('nodebuffer'),res);}
    catch{if(!res.headersSent)throw new HttpError(500,'Не удалось скачать файл.');res.destroy();}
  });
  const previewRate=rateLimit({windowMs:60_000,max:30,message:'Слишком много попыток просмотра. Повторите через минуту.'});
  function sendPreview(res:Response,name:string,preview:{mime:string;bytes:Buffer}){
    // API navigation itself always downloads. The browser workspace displays
    // the validated MIME in a bounded blob image/native PDF frame or as text.
    res.setHeader('Content-Type',preview.mime);
    res.setHeader('Content-Disposition',archiveAttachment(name));
    res.setHeader('X-Content-Type-Options','nosniff');
    res.send(preview.bytes);
  }
  app.post('/api/order-download/preview',archiveHeaders,previewRate,parseArchiveForm,archiveSlots,async(req,res)=>{
    if(Object.keys(req.body??{}).length!==3||!validArchivePath(req.body?.entry))throw unavailableDownload();
    const {order,archive}=archivedRequest(req);
    const file=archive.files.get(req.body.entry);
    if(!file)throw unavailableDownload();
    const preview=await readArchivedPreview(req.body.entry,file);
    // Recheck expiry/deletion/revision after asynchronous decompression.
    if(archivedRequest(req).order.id!==order.id)throw unavailableDownload();
    sendPreview(res,req.body.entry,preview);
  });
  app.post('/api/order-download/document-preview',archiveHeaders,previewRate,parseDownloadForm,archiveSlots,async(req,res)=>{
    const grant=db.resolveOrderDownload(req.body?.token);
    if(!grant||grant.format!=='pdf')throw unavailableDownload();
    const order=db.getOrder(grant.orderId);
    if(!order)throw unavailableDownload();
    const result=await exportOrderDocument(order,true);
    const current=db.resolveOrderDownload(req.body?.token);
    if(!current||current.orderId!==order.id||current.format!=='pdf'||!db.getOrder(order.id))throw unavailableDownload();
    const name=exportName(order)+'.pdf';
    sendPreview(res,name,previewMedia(name,Buffer.from(result.pdf)));
  });
  // Only metadata for the exact valid grant, never orders, customer details,
  // other documents, prices, or an estimated size for an unbuilt export.
  app.post('/api/order-download/metadata',
    (_req,res,next)=>{downloadHeaders(res);next();},
    rateLimit({windowMs:60_000,max:24,message:'Слишком много попыток. Повторите через минуту.'}),
    parseDownloadForm,
    (req,res)=>{
      const grant=db.resolveOrderDownloadDetails(req.body?.token);
      if(!grant)throw unavailableDownload();
      const order=db.getOrder(grant.orderId);
      if(!order)throw unavailableDownload();
      res.json({filename:exportName(order)+'.'+grant.format,format:grant.format,expiresAt:grant.expiresAt});
    });
  app.post('/api/order-download',
    (_req,res,next)=>{downloadHeaders(res);next();},
    rateLimit({windowMs:60_000,max:12,message:'Слишком много попыток скачивания. Повторите через минуту.'}),
    parseDownloadForm,
    (req,res,next)=>{
      const grant=db.resolveOrderDownload(req.body?.token);
      if(!grant||!db.getOrder(grant.orderId))return next(unavailableDownload());
      res.locals.downloadGrant=grant;next();
    },
    uploadSlots(2),
    async(req,res)=>{
      const grant=res.locals.downloadGrant as NonNullable<ReturnType<Db['resolveOrderDownload']>>;
      const order=db.getOrder(grant.orderId);
      if(!order)throw unavailableDownload();
      const pdfOnly=grant.format==='pdf';
      // A regular archive download made during browsing reuses the same
      // private production bytes. If browsing was refused for size, keep
      // the original direct download path and its existing protective caps.
      if(!pdfOnly){
        const cached=orderArchives.existing(order.id);
        if(cached){
          let archive:Awaited<ReturnType<OrderArchiveBrowser['load']>>|undefined;
          try{archive=await cached;}catch(e){if(!(e instanceof HttpError)||e.status!==413)throw e;}
          if(archive){
            if(grantForZip(req.body?.token).order.id!==order.id)throw unavailableDownload();
            res.setHeader('Content-Type','application/zip');
            res.setHeader('Content-Disposition',`attachment; filename="${exportName(order)}.zip"`);
            res.setHeader('X-Export-Warnings',String(archive.warnings.length));
            res.send(archive.bytes);return;
          }
        }
      }
      const result=await exportOrderDocument(order,pdfOnly);
      // The order may have been deleted, or the token expired, during export.
      const current=db.resolveOrderDownload(req.body?.token);
      if(!current||current.orderId!==grant.orderId||current.format!==grant.format||!db.getOrder(grant.orderId))throw unavailableDownload();
      sendExportDocument(res,order,pdfOnly,result);
    }
  );
  // Browser-friendly expired/invalid/export error without reflecting any token
  // or logging a request body. A leaked URL cannot reveal an order ID.
  app.use('/api/order-download',(err:unknown,_req:Request,res:Response,next:NextFunction)=>{
    if(res.headersSent)return next(err);
    const status=err instanceof HttpError?err.status:500;
    const message=status===404?'Ссылка недействительна или истекла. Попросите обновить её в админке.':
      status===429?'Слишком много попыток. Повторите скачивание позже.':
      status===413?'Файл превышает безопасный размер экспорта. Обратитесь к администратору.':
      status===409?'Список файлов устарел. Откройте ссылку из Telegram заново.':
      status===415?'Этот формат нельзя безопасно просмотреть. Скачайте оригинал.':
      'Не удалось скачать файл. Попробуйте позже или обратитесь к администратору.';
    downloadHeaders(res).status(status).type('html').send(downloadErrorPage(message,getBranding(db).title));
  });

  // Шрифт, которым сервер рисует надписи в принтах: тот же отдаём в превью, чтобы совпадала ширина.
  app.get('/fonts/custom/:id/:file', (req,res)=>{
    const filename=String(req.params.file);
    const data=fonts.publicFile(String(req.params.id),filename);
    if (!data) return res.sendStatus(404);
    res.set('Cache-Control','public, max-age=31536000, immutable').type(filename.endsWith('.ttf')?'font/ttf':'font/otf').send(data);
  });
  app.use('/fonts', express.static(path.join(HERE, 'assets', 'fonts'), { index: false, dotfiles: 'deny', maxAge: '7d' }));

  // ---- клиент (сборка Vite) ----
  const dist = path.join(HERE, '..', 'web', 'dist');
  app.get('/robots.txt',(_req,res)=>{
    const seo=seoSettings(db,opts.publicUrl);
    res.set('Cache-Control','no-cache').type('text').send('User-agent: *\nAllow: /\n'+
      (seo.indexing?'Sitemap: '+seo.origin+'/sitemap.xml\n':''));
  });
  app.get('/sitemap.xml',(_req,res)=>{
    const seo=seoSettings(db,opts.publicUrl);
    res.set('Cache-Control','no-cache');
    if (!seo.indexing) return res.sendStatus(404);
    res.type('application/xml').send('<?xml version="1.0" encoding="UTF-8"?>\n'+
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+['/',...liveSeoPages(db).map(p=>seoPagePath(p.slug))].map(p=>'<url><loc>'+escapeHtml(seo.origin+p)+'</loc></url>').join('')+'</urlset>');
  });
  app.get('/info/:slug',(req,res)=>{
    const seo=seoSettings(db,opts.publicUrl),pages=liveSeoPages(db);
    const page=pages.find(p=>p.slug===req.params.slug);
    res.set('Cache-Control','no-cache');
    if(!page)return res.sendStatus(404);
    const canonical=seoPagePath(page.slug);
    if(req.path!==canonical)return res.redirect(301,canonical);
    if(seo.indexing)res.removeHeader('X-Robots-Tag');
    res.type('html').send(landingHtml(page,seo,pages));
  });
  const home=path.join(dist,'index.html');
  if (fs.existsSync(home)) {
    const template=fs.readFileSync(home,'utf8');
    app.get('/index.html',(_req,res)=>res.redirect(301,'/'));
    app.get('/',(req,res)=>{
      const seo=seoSettings(db,opts.publicUrl);
      if (!seo.indexing || Object.keys(req.query).length) res.set('X-Robots-Tag','noindex, nofollow');
      const metrika=metrikaSettings(db);
      if (metrika.counterId) {
        res.set('Content-Security-Policy',webCsp(true,metrika.webvisor));
        // XFO DENY блокирует воспроизведение. Ограничение для всех прочих
        // источников сохраняет точный список frame-ancestors данной страницы.
        if (metrika.webvisor) res.removeHeader('X-Frame-Options');
      }
      res.set('Cache-Control','no-cache').type('html').send(metrikaPage(pageHtml(insertSeoNavigation(template,liveSeoPages(db),seo),{...seo,indexing:seo.indexing&&!Object.keys(req.query).length}),metrika));
    });
    app.get('/admin.html',(_req,res)=>res.sendFile(path.join(dist,'admin.html')));
    app.use('/licenses',express.static(path.join(dist,'licenses'),{index:false}));
    app.use('/assets',express.static(path.join(dist,'assets'),{index:false,immutable:true,maxAge:'1y'}));
  }

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Не найдено.')));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details });
    } else if (err instanceof multer.MulterError) {
      const limit = _req.path === '/api/uploads' ? MAX_PRINT_UPLOAD_MB : _req.path === transferUrl ? 256 : _req.path === '/api/admin/fonts' ? 5 : _req.path.startsWith('/api/admin/supplier-palettes') ? 3 : 20;
      res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Файл больше '+limit+' МБ.' : 'Ошибка загрузки файла.' });
    } else if ((err as any)?.type === 'entity.too.large') {
      res.status(413).json({error:'Превышен размер запроса.'});
    } else if ((err as any)?.type === 'encoding.unsupported') {
      res.status(415).json({error:'Неподдерживаемое сжатие запроса.'});
    } else if ((err as any)?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Некорректный JSON.' });
    } else {
      console.error(err);
      res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
    }
  });

  // ---- уборка ----
  /** Удаляет старые неоформленные проекты и загрузки, на которые никто не ссылается. */
  function housekeeping(): { projects: number; uploads: number } {
    db.purgeOrderDownloads();
    const projects = db.purgeProjects(new Date(Date.now() - ttlDays * DAY).toISOString());
    const used = db.referencedUploads();
    const cutoff = Date.now() - DAY;
    let uploads = 0;
    for (const u of db.allUploads()) {
      if (used.has(u.file) || Date.parse(u.createdAt) > cutoff) continue;
      fs.rmSync(path.join(db.uploadsDir, u.file), { force: true });
      db.deleteUpload(u.file);
      uploads++;
    }
    // Файлы без записи (сбой посреди загрузки).
    for (const f of fs.readdirSync(db.uploadsDir)) {
      const full = path.join(db.uploadsDir, f);
      if (!used.has(f) && !db.getUpload(f) && fs.statSync(full).mtimeMs < cutoff) {
        fs.rmSync(full, { force: true });
        uploads++;
      }
    }
    return { projects, uploads };
  }
  const timer = setInterval(() => {
    try {
      housekeeping();
    } catch (e) {
      console.error('housekeeping', e);
    }
  }, 6 * 3600_000);
  timer.unref();

  return {
    app,
    db,
    housekeeping,
    close() {
      closed = true;
      clearInterval(timer);
      thumbnails.close();
      screenQuotes.close();
      orderArchives.close();
      db.close();
    },
  };
}
