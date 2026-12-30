import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import JSZip from 'jszip';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { orderPreview } from '../lib/orderPreview';
import { buildExport } from '../lib/export';
import { croppedPlacement } from '../../shared/printBounds';
import { defaultBranding, iconPath } from '../../shared/branding';
import { PDFDocument } from 'pdf-lib';
import { createApp } from '../app';
import { parsePatternSvg } from '../lib/svgPattern';
import http from 'node:http';
import { garmentPrice, sewing } from '../../shared/productOptions';
import { orderCaption } from '../lib/telegram';
import { calcPrice } from '../../shared/pricing';
import { DTF_NAME, dtfFormat, initialRates, validRates } from '../../shared/dtf';
import { gridProblem, moveLayers, ratios, sizedProduct } from '../../shared/sizing';
import { effectiveDpi } from '../../shared/prints';
import { DEFAULT_PRICING } from '../lib/defaultPricing';
import type { Layer, Product, Project } from '../../shared/types';
import { fakeColorExpert, fakeColorExpertRecord } from './supplier-fixture';

const ROOT = path.join(import.meta.dirname, '..', '..');
const TOKEN = 'test-token-123456';

function startServer(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labs-test-'));
  const { app, db, housekeeping, close } = createApp({ dataDir, adminToken: TOKEN, ...extra });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    db,
    housekeeping,
    dataDir,
    close: () => {
      server.close();
      close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

test('Перенос каталога защищён, сохраняет местные данные и выборочно заменяет настройки', async t=>{
  const src=startServer(), dst=startServer();
  t.after(()=>{src.close();dst.close();});
  const admin={'x-admin-token':TOKEN};
  const url='/api/admin/transfer';
  assert.equal((await fetch(src.base+url)).status,401);
  assert.equal((await fetch(dst.base+url,{method:'POST'})).status,401);
  src.db.setSetting('telegram','private-secret');
  dst.db.setSetting('telegram','local-secret');
  src.db.setSetting('metrika-counter-id','12345678');
  dst.db.setSetting('metrika-counter-id','87654321');
  src.db.setSetting('metrika-webvisor','1');
  dst.db.setSetting('metrika-webvisor','0');
  const rates=src.db.getPricing();
  rates.dtf!.A6[0]=333;
  src.db.setPricing(rates);
  const notice={enabled:true,title:'Окно',body:'Информация',closeText:'ОК',linkUrl:'',linkText:''};
  src.db.setNotice(notice);
  src.db.setSetting('branding',JSON.stringify({...defaultBranding,title:'Проверка',appearance:'bento',offerUrl:'https://example.org/offer',privacyPolicyUrl:'https://example.org/privacy',safeMarginMm:12}));
  dst.db.setSetting('branding',JSON.stringify({...defaultBranding,privacyPolicyUrl:'https://example.net/privacy'}));
  src.db.setSetting('pdf-logo',testPng(200,100).toString('base64'));
  const make=async (base:string)=>fetch(base+'/api/admin/products',{method:'POST',
    headers:{...admin,'content-type':'application/json'},body:JSON.stringify({blank:true})}).then(r=>r.json());
  const original=await make(dst.base);
  const source=await make(src.base);
  const product=src.db.getProduct(source.id)!;
  const tile=new FormData();
  tile.set('file',new Blob([new Uint8Array(testPng(128,128))]),'cotton.png');
  const uploaded=await fetch(src.base+'/api/admin/textile',{method:'POST',headers:admin,body:tile});
  assert.equal(uploaded.status,200);
  const image=(await uploaded.json()).url;
  product.textile={kind:'custom',image,size:24,strength:40};
  product.meshTextiles=[{mesh:'rib',textile:{kind:'custom',image,size:10,strength:60,crosswise:true}}];
  product.garmentRates=[500,400,300,200];
  src.db.saveProduct(product);
  const get=await fetch(src.base+url,{headers:admin});
  assert.match(get.headers.get('content-disposition')!,/filename="custom-merch-[\d-]+\.cmlabs"/);
  assert.equal(get.headers.get('content-type'),'application/octet-stream');
  const file=Buffer.from(await get.arrayBuffer());
  assert.ok(!file.includes('private-secret') && !file.includes(TOKEN));
  const form=new FormData();
  const send=()=>fetch(dst.base+url,{headers:admin,method:'POST',body:form});
  form.set('action','import');
  form.set('file',new Blob([file.subarray(0,-1)]),'bad.cmlabs');
  assert.equal((await send()).status,422);
  assert.equal(dst.db.listProducts().length,1);
  form.set('file',new Blob([file]),'good.cmlabs');
  assert.equal((await send()).status,200);
  assert.equal(dst.db.listProducts().length,2);
  assert.notEqual(dst.db.getPricing().dtf!.A6[0],333);
  assert.equal(dst.db.getNotice(),null);
  assert.equal(dst.db.getSetting('pdf-logo'),null);
  assert.equal(JSON.parse(dst.db.getSetting('branding')!).privacyPolicyUrl,'https://example.net/privacy');
  form.set('pricing','true');
  form.set('settings','true');
  assert.equal((await send()).status,200);
  assert.equal(dst.db.listProducts().length,3);
  assert.deepEqual(dst.db.getNotice(),notice);
  assert.equal(dst.db.getPricing().dtf!.A6[0],333);
  assert.equal(dst.db.getSetting('telegram'),'local-secret');
  assert.equal(dst.db.getSetting('metrika-counter-id'),'87654321');
  assert.equal(dst.db.getSetting('metrika-webvisor'),'0');
  assert.equal(JSON.parse(dst.db.getSetting('branding')!).appearance,'bento');
  assert.equal(JSON.parse(dst.db.getSetting('branding')!).offerUrl,'https://example.org/offer');
  assert.equal(JSON.parse(dst.db.getSetting('branding')!).privacyPolicyUrl,'https://example.org/privacy');
  assert.equal(JSON.parse(dst.db.getSetting('branding')!).safeMarginMm,12);
  assert.ok(dst.db.getSetting('pdf-logo'));
  assert.ok(dst.db.getProduct(original.id));
  for (const p of dst.db.listProducts().filter(p=>p.id!==original.id)) {
    assert.notEqual(p.id,source.id);
    assert.deepEqual(p.garmentRates,product.garmentRates);
    assert.equal(p.textile?.size,24);
    assert.notEqual(p.textile?.image,image);
    assert.equal(p.meshTextiles?.[0].textile?.image,p.textile?.image);
    assert.equal(p.meshTextiles?.[0].textile?.crosswise,true);
    assert.equal((await fetch(dst.base+p.textile!.image)).status,200);
    assert.ok(dst.db.referencedUploads().has(path.basename(p.textile!.image!)));
  }
});

test('Обрезка сохраняет положение рисунка с несимметричными полями и поворотом',()=>{
  const layer={width:200,height:100,cx:50,cy:100,rotation:90};
  const crop={sourceWidth:400,sourceHeight:200,left:80,top:40,width:160,height:80};
  assert.deepEqual(croppedPlacement(layer,crop),{width:80,height:40,cx:60,cy:80});
  const blue=croppedPlacement({...layer,rotation:0,width:193.7,height:274},
    {sourceWidth:2480,sourceHeight:3508,left:42,top:955,width:2397,height:1569});
  assert.equal(dtfFormat(layer.width,274)?.key,'A4');
  assert.equal(dtfFormat(blue.width,blue.height)?.key,'A5');
});

test('Прозрачные поля PNG и SVG обрезаются до видимого рисунка перед расчётом ДТФ',async t=>{
  const {base,db,close}=startServer();
  t.after(close);
  async function send(bytes:Buffer,ext='png') {
    const form=new FormData();
    form.set('file',new Blob([new Uint8Array(bytes)]),'art.'+ext);
    return j(await fetch(base+'/api/uploads',{method:'POST',body:form}));
  }
  const canvas=createCanvas(400,600);
  const ctx=canvas.getContext('2d');
  assert.equal((await send(canvas.toBuffer('image/png'))).status,400);
  ctx.fillStyle='#fff';
  ctx.fillRect(40,245,80,120);
  ctx.fillStyle='rgba(255,0,0,.2)';
  ctx.fillRect(39,245,1,1);
  const png=await send(canvas.toBuffer('image/png'));
  const svg=await send(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 40 60"><rect x="4" y="25" width="8" height="12" fill="red"/></svg>'),'svg');
  for (const [result,w] of [[png,81],[svg,80]] as const) {
    assert.equal(result.status,200,JSON.stringify(result.body));
    const {file,widthPx,heightPx,trimmed}=result.body;
    assert.deepEqual([trimmed,widthPx,heightPx],[true,w,120]);
    assert.equal(db.getUpload(file)?.widthPx,w);
    const img=await loadImage(path.join(db.uploadsDir,file));
    assert.deepEqual([img.width,img.height],[w,120]);
    const check=createCanvas(w,120).getContext('2d');
    check.drawImage(img,0,0);
    assert.equal(check.getImageData(w-1,119,1,1).data[3],255);
    assert.ok(check.getImageData(0,0,1,1).data[3]>0);
    assert.equal(dtfFormat(widthPx,heightPx)?.key,'A6');
  }
  const full=testPng(150,100);
  const plain=await send(full);
  assert.equal(plain.body.trimmed,false);
  assert.ok(fs.readFileSync(path.join(db.uploadsDir,plain.body.file)).equals(full));
});

function testPng(w: number, h: number): Buffer {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e11';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.fillRect(w / 4, h / 4, w / 2, h / 2);
  return c.toBuffer('image/png');
}

test('parser: масштаб, имена, пропуск меток и вспомогательных элементов', () => {
  const svg = fs.readFileSync(path.join(ROOT, 'examples', 'test-tshirt-synthetic.svg'), 'utf8');
  const r = parsePatternSvg(svg);
  assert.equal(r.mmPerUnit, 1);
  const names = r.pieces.map((p) => p.name).sort();
  assert.deepEqual(names, ['Перед', 'Рукав левый', 'Рукав правый', 'Спинка'].sort());
  const front = r.pieces.find((p) => p.name === 'Перед')!;
  assert.ok(Math.abs(front.width - 420) < 1.5, `ширина переда ${front.width}`);
  assert.ok(Math.abs(front.height - 700) < 1.5, `высота переда ${front.height}`);
  // круг радиусом 4 мм и линия-метка не стали деталями, defs тоже
  assert.equal(r.pieces.length, 4);
  assert.ok(r.warnings.some((w) => w.includes('Масштаб')));
});

test('parser: мусор и единицы', () => {
  assert.throws(() => parsePatternSvg('<html></html>'), /не похож на SVG/);
  const cm = parsePatternSvg('<svg xmlns="http://www.w3.org/2000/svg" width="20cm" height="20cm" viewBox="0 0 20 20"><rect x="0" y="0" width="10" height="10"/></svg>');
  assert.equal(cm.mmPerUnit, 10);
  assert.equal(cm.pieces[0].width, 100);
  const forced = parsePatternSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100"/></svg>', { mmPerUnit: 2 });
  assert.equal(forced.pieces[0].width, 200);
});


// ---------- цена ----------
const mkProduct = (over: Partial<Product> = {}): Product => ({
  id: 'prod', name: 'Тест', status: 'published', version: 1, patternId: 'pat',
  pieces: [{ id: 'p1', name: 'Перед', side: 'front', glbKey: 'front-1', centerlineX: 200, necklineY: 0, contour: [[0, 0], [400, 0], [400, 500], [0, 500]], width: 400, height: 500 }],
  colors: [{ name: 'Белый', hex: '#ffffff', dark: false }, { name: 'Чёрный', hex: '#111111', dark: true }],
  sizes: [{ name: 'M', scale: 1 }, { name: 'L', scale: 1.1 }],
  techniques: DEFAULT_PRICING.techniques.map((t) => t.name), fabric: 'Футболка, хлопок', createdAt: '', updatedAt: '', ...over,
});
const imgLayer = (over: Partial<Layer> = {}): Layer => ({ id: 'l', pieceId: 'p1', type: 'image', file: 'x', cx: 200, cy: 150, width: 210, height: 300, rotation: 0, visible: true, palette: ['#ff0000', '#00ff00', '#0000ff'], ...over });
const mkProject = (layers: Layer[], over: Partial<Project> = {}): Project => ({ id: 'pr', productId: 'prod', productVersion: 1, color: '#111111', size: 'M', technique: 'Шелкография, пластизоль', quantity: 100, layers, createdAt: '', updatedAt: '', ...over });

test('ДТФ: все 35 ставок калькулятора, обе границы каждого тиража и поворот', () => {
  const product = mkProduct();
  for (const [width, height, expected] of [
    [100,150,[210,195,130,110,104,100,90]],
    [150,200,[320,200,165,150,145,140,120]],
    [200,300,[430,250,220,200,200,175,175]],
    [300,420,[540,350,300,300,275,265,230]],
    [380,480,[650,520,500,475,440,420,385]],
  ] as const) {
    for (const [i,quantity] of [1,9,10,25,26,50,51,100,101,300,301,500,501,1000].entries()) {
      const project = mkProject([imgLayer({width,height,cy:250,rotation:i%2*90})],{quantity,technique:DTF_NAME});
      const {price} = calcPrice({product,project,pricing:DEFAULT_PRICING});
      assert.equal(price?.total,expected[Math.floor(i/2)]*quantity);
      assert.equal(price?.garmentTotal,null);
    }
  }
});

test('ДТФ: 25 шт. — второй тариф, 26 и 27 шт. — третий; прежний прайс изделий не меняется', () => {
  const product=mkProduct();
  const pricing={...DEFAULT_PRICING,
    dtf:{...initialRates,A4:[431,251,221,201,199,176,174]},
    garments:{prod:[800,700,600,500,400,300,200]}};
  for (const [quantity,dtf,garment] of [[25,251,700],[26,221,700],[27,221,600]]) {
    const project=mkProject([imgLayer({width:200,height:300,cy:250})],{quantity,technique:DTF_NAME});
    const {price}=calcPrice({product,project,pricing});
    assert.equal(price?.lines[0].perItemRub,dtf);
    assert.equal(price?.printTotal,dtf*quantity);
    assert.equal(price?.garmentTotal,garment*quantity);
    assert.equal(price?.total,(dtf+garment)*quantity);
  }
  // Новый тариф применяется также к общему тиражу смешанного заказа.
  const mixed=mkProject([imgLayer({width:200,height:300,cy:250})],
    {quantity:26,sizeQuantities:{M:25,L:1},technique:DTF_NAME});
  const result=calcPrice({product,project:mixed,pricing});
  assert.equal(result.price?.qty,26);
  assert.deepEqual(result.price?.lines.map(l=>l.perItemRub),[221,221]);
  assert.equal(result.price?.printTotal,26*221);
});

test('ДТФ: формат по двум сторонам, масштаб изделия и нестандартный заказ', () => {
  assert.equal(dtfFormat(160,210)?.name,'A4');
  assert.equal(dtfFormat(151,50)?.name,'A5');
  assert.equal(dtfFormat(480,380)?.name,'Макс.');
  assert.equal(dtfFormat(481,10),undefined);
  const quote = (width:number, quantity:number) => calcPrice({product:mkProduct(),
    project:mkProject([imgLayer({width,height:100})],{quantity,size:'L',technique:DTF_NAME}),pricing:DEFAULT_PRICING});
  assert.equal(quote(150,50).price?.total,165*50);
  assert.equal(quote(120,1001).price,null);
  assert.equal(quote(440,50).price,null);
  assert.equal(validRates({...initialRates,A3:[0,1,1,1,1,1,1]}),false);
  assert.equal(validRates({...initialRates,A4:[1.111,1,1,1,1,1,1]}),false);
});

test('ДТФ: два нанесения и одна футболка на изделие, без доплат за цвета, ткань и формы', () => {
  const product = mkProduct({fabric:'Толстовка'});
  const project = mkProject([imgLayer({width:160,height:210,cy:120}),imgLayer({width:100,height:150,cy:380})],
    {quantity:50,technique:DTF_NAME});
  const pricing = {...DEFAULT_PRICING,garments:{prod:[null,null,500,null,null,null,null]}};
  const {price} = calcPrice({product,project,pricing});
  assert.deepEqual(price?.lines.map(l=>l.format),['A4','A6']);
  assert.equal(price?.printTotal,17500);
  assert.equal(price?.garmentTotal,25000);
  assert.equal(price?.perItem,850);
  assert.equal(price?.total,42500);
});

test('price: контрольная точка прайса — 100 шт, А4, 3 цвета + подложка ≈ 133 руб/шт, формы 4×750', () => {
  const r = calcPrice({ project: mkProject([imgLayer()]), product: mkProduct(), pricing: DEFAULT_PRICING });
  assert.ok(r.price, r.problems.join());
  assert.equal(r.price.lines[0].colors, 4);
  assert.ok(Math.abs(r.price.lines[0].perItemRub - 133) < 1.5, `на изделие ${r.price.lines[0].perItemRub}`);
  assert.equal(r.price.lines[0].setupRub, 3000);
  assert.equal(r.price.total, Math.round(r.price.lines[0].perItemRub * 100 + 3000));
});

test('price: ткань, размер, тёмная ткань, минимум и ограничения', () => {
  const base = calcPrice({ project: mkProject([imgLayer()]), product: mkProduct(), pricing: DEFAULT_PRICING }).price!;
  const hood = calcPrice({ project: mkProject([imgLayer()]), product: mkProduct({ fabric: 'Толстовка' }), pricing: DEFAULT_PRICING }).price!;
  assert.ok(Math.abs(hood.lines[0].perItemRub / base.lines[0].perItemRub - 1.5) < 0.01);
  // светлая ткань: без подложки на один цвет меньше
  const light = calcPrice({ project: mkProject([imgLayer()], { color: '#ffffff' }), product: mkProduct(), pricing: DEFAULT_PRICING }).price!;
  assert.equal(light.lines[0].colors, 3);
  // размер L больше на 10%: площадь на 21%
  const big = calcPrice({ project: mkProject([imgLayer()], { size: 'L' }), product: mkProduct(), pricing: DEFAULT_PRICING }).price!;
  assert.ok(Math.abs(big.lines[0].areaMm2 / base.lines[0].areaMm2 - 1.21) < 0.01);
  // тираж меньше 50: не меньше 4000
  const few = calcPrice({ project: mkProject([imgLayer({ width: 20, height: 20 })], { quantity: 10 }), product: mkProduct(), pricing: DEFAULT_PRICING }).price!;
  assert.equal(few.total, 4000);
  assert.ok(few.notes.length === 1);
  // фотография: слишком много цветов для красок, но полноцветная техника считает
  const photo = imgLayer({ palette: ['#100000', '#001000', '#000010', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#888888'] });
  const bad = calcPrice({ project: mkProject([photo]), product: mkProduct(), pricing: DEFAULT_PRICING });
  assert.equal(bad.price, null);
  assert.match(bad.problems[0], /не больше 6/);
  const full = { ...DEFAULT_PRICING, techniques: [...DEFAULT_PRICING.techniques, { name: 'DTF', coef: 1.4, mode: 'full' as const, underbase: false, extraColors: 0 }] };
  const dtf = calcPrice({ project: mkProject([photo], { technique: 'DTF' }), product: mkProduct({ techniques: ['DTF'] }), pricing: full }).price!;
  assert.equal(dtf.lines[0].setupRub, 0);
  // принт больше максимального формата формы
  const huge = calcPrice({ project: mkProject([imgLayer({ width: 400, height: 500, cy: 250 })]), product: mkProduct(), pricing: DEFAULT_PRICING });
  assert.match(huge.problems.join(), /больше максимального формата/);
  // пустой макет
  assert.equal(calcPrice({ project: mkProject([]), product: mkProduct(), pricing: DEFAULT_PRICING }).price, null);
  assert.equal(effectiveDpi(3000, 254), 300);
});

// ---------- сервер ----------
const JSON_H = { 'content-type': 'application/json' };
const admin = { 'x-admin-token': TOKEN };
const j = async (res: Response) => ({ status: res.status, body: (await res.json().catch(() => null)) as any });

async function upPng(base: string, w = 1500, h = 1000) {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(testPng(w, h))], { type: 'image/png' }), 'logo.png');
  return j(await fetch(`${base}/api/uploads`, { method: 'POST', body: fd }));
}

async function upGlb(base: string, product: any) {
  const materials = [{ name: 'fabric' }, ...product.pieces.map((p: any) => ({ name: `print_${p.glbKey}` }))];
  const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const uvs = Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1]).buffer);
  const binary = Buffer.concat([positions, uvs]);
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: materials.map((_, material) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material })) }],
    materials,
    buffers: [{ byteLength: binary.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }, { buffer: 0, byteOffset: 36, byteLength: 24, target: 34962 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2', min: [0, 0], max: [1, 1] },
    ],
  }));
  const jsonPadding = (4 - (json.length % 4)) % 4;
  const binPadding = (4 - (binary.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPadding, 0x20)]);
  const binChunk = Buffer.concat([binary, Buffer.alloc(binPadding)]);
  const total = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8); jsonHeader.writeUInt32LE(jsonChunk.length, 0); jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8); binHeader.writeUInt32LE(binChunk.length, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(glb)], { type: 'model/gltf-binary' }), 'test.glb');
  return j(await fetch(`${base}/api/uploads/glb`, { method: 'POST', headers: admin, body: fd }));
}

test('Ставки изделия меняются на 26, 101 и 301 шт. независимо от тарифа ДТФ',()=>{
  const product=mkProduct({garmentRates:[400,350,300,250]});
  for (const [quantity,expected] of [[1,400],[10,400],[25,400],[26,350],[27,350],[100,350],[101,300],[300,300],[301,250],[501,250],[1001,250]]) {
    assert.equal(garmentPrice(product,{},quantity),expected);
    if (quantity<=1000) {
      const project=mkProject([imgLayer({width:50,height:50})],{quantity,technique:DTF_NAME});
      const result=calcPrice({project,product,pricing:DEFAULT_PRICING});
      assert.equal(result.price?.garmentTotal,quantity*expected);
    }
  }
});

test('Настраиваемая сетка цен изделий не меняет тиражные тарифы печати и старые семь ставок',()=>{
  const cost=[700,600,500,400,300,200,100];
  const legacy=mkProduct({garmentRates:cost});
  assert.deepEqual([1,9,10,26,27,50,51,100,101,300,301,500,501,1001].map(q=>garmentPrice(legacy,{},q)),
    [700,700,600,600,500,500,400,400,300,300,200,200,100,null]);
  const tiers=mkProduct({garmentTierStarts:[1,5,10,20,50,100,500],garmentRates:cost});
  assert.deepEqual([1,4,5,9,10,19,20,49,50,99,100,499,500,1001].map(q=>garmentPrice(tiers,{},q)),
    [700,700,600,600,500,500,400,400,300,300,200,200,100,100]);
  for(const quantity of [4,5,9,10,19,20,25,26,49,50,99,100,500]){
    const project=mkProject([imgLayer({width:50,height:50})],{quantity,technique:DTF_NAME});
    const result=calcPrice({project,product:tiers,pricing:DEFAULT_PRICING});
    const original=calcPrice({project,product:legacy,pricing:DEFAULT_PRICING});
    assert.equal(result.price?.printTotal,original.price?.printTotal);
    assert.equal(result.price?.garmentTotal,quantity*garmentPrice(tiers,{},quantity)!);
  }
  assert.equal(garmentPrice({...tiers,garmentRates:[10,20]}, {},5),null);
  assert.equal(garmentPrice({...tiers,garmentTierStarts:[1,5,5,20,50,100,500]}, {},5),null);
  assert.equal(garmentPrice({...tiers,garmentTierStarts:[1],garmentRates:[123]}, {},1000),123);
});

test('Вариант, свойства и пошив сохраняются в ссылке и заявке. Малый тираж можно согласовать',async t=>{
  const {base,close}=startServer();
  t.after(close);
  const post=(path:string,data:object,method='POST')=>fetch(base+path,{method,headers:{...admin,...JSON_H},body:JSON.stringify(data)}).then(j);
  const {product}=await makePublished(base);
  const draft='/api/admin/products/'+product.id;
  const options=[
    {id:'thin',name:'Лёгкая',properties:[{name:'Ткань',value:'Хлопок'}],colors:[{name:'Белый',hex:'#ffffff'}],sewingMinimum:10,rates:[400,350,300,250]},
    {id:'heavy',name:'Плотная',properties:[{name:'Плотность',value:'220 г/м²'}],colors:[{name:'Синий',hex:'#ABCDEF'}],sewingMinimum:30,rates:[600,550,null,450]}
  ];
  for (const invalid of [{sewingMinimum:0},{sewingMinimum:1.5},{rates:[100]},{colors:[{hex:'blue'}]},{id:'thin'},{properties:[{name:'',value:'x'}]}]) {
    assert.equal((await post(draft,{options:[options[0],{...options[1],...invalid}]},'PUT')).status,400);
  }
  assert.equal((await post(draft,{options},'PUT')).status,200);
  const pub=(await post(draft+'/publish',{})).body;
  assert.equal(pub.options[1].colors[0].hex,'#abcdef');
  const body={productId:product.id,optionId:'heavy',size:'M',sizeQuantities:{M:13,L:13},color:'#FFFFFF',
    layers:[{type:'text',text:'Merch',pieceId:product.pieces[0].id,cx:200,cy:200,width:60,height:25}]};
  assert.equal((await post('/api/price',{...body,optionId:'missing'})).status,400);
  assert.equal((await post('/api/price',{...body,optionId:'thin'})).body.price.garmentTotal,26*350);
  assert.equal((await post('/api/price',{...body,sizeQuantities:{M:101}})).body.price.garmentTotal,null);
  const saved=(await post('/api/projects',body)).body;
  assert.equal(saved.price.garmentTotal,26*550);
  const path='/api/projects/'+saved.project.id;
  const linked=await j(await fetch(base+path));
  assert.equal(linked.body.project.optionId,'heavy');
  const pr=linked.body.project;
  assert.equal(sewing(pub,pr).needsApproval,true);
  assert.equal(sewing(pub,{...pr,quantity:30}).needsApproval,false);
  assert.equal(sewing(pub,{...pr,color:'#AbCdEf'}).message,'');
  assert.equal(sewing(pub,{...pr,optionId:'thin'}).message,'');
  const sub=await post(path+'/order',{name:'Иван',phone:'+7 900 123-45-67'});
  assert.equal(sub.status,201);
  const order=(await j(await fetch(base+'/api/admin/orders/'+sub.body.orderId,{headers:admin}))).body;
  assert.equal(order.needsApproval,true);
  assert.equal(order.sewingMinimum,30);
  assert.match(orderCaption(order),/Плотная · Плотность — 220/);
  assert.match(orderCaption(order),/Нужно согласовать тираж/);
  assert.equal((await fetch(base+'/api/admin/orders/'+order.id+'/export?format=pdf',{headers:admin})).status,200);
});

test('Сетка изделия вычисляет A, B, C по лекалам в обе стороны, поворот раскладки не меняет ось рукава',()=>{
  const p=mkProduct({baseSize:'M',sizes:[
    {name:'XS',scale:1,widthCm:36,lengthCm:45,sleeveCm:16},
    {name:'M',scale:1},
    {name:'2XL',scale:1,widthCm:48,lengthCm:55,sleeveCm:25},
  ]});
  p.pieces.push({id:'arm',side:'left',name:'Рукав',glbKey:'left',width:200,height:440,
    layout:{x:520,y:0,rotation:90},contour:[[0,200],[40,0],[200,40],[200,400],[40,440]]});
  const [xs,m,big]=p.sizes;
  assert.deepEqual(ratios(p,m,big),{width:1.2,length:1.1,sleeve:1.25});
  assert.deepEqual(ratios(p,m,xs),{width:.9,length:.9,sleeve:.8});
  assert.equal(gridProblem(p,m,true),undefined);
  const [body,arm]=sizedProduct(p,'2XL').pieces;
  assert.deepEqual([body.width,body.height,arm.width,arm.height],[480,550,250,528]);
  const layer=imgLayer({pieceId:'arm',cx:100,cy:220,width:80,height:50});
  const [scaled]=moveLayers(p,[layer],'M','2XL');
  assert.deepEqual([scaled.cx,scaled.cy,scaled.width,scaled.height],[125,264,80,50]);
  assert.deepEqual(moveLayers(p,[scaled],'2XL','M'),[layer]);
  m.widthCm=45;
  m.sleeveCm=22;
  assert.equal(ratios(p,m,big).width,48/45);
  assert.equal(ratios(p,m,big).sleeve,25/22);
  assert.equal(sizedProduct(p,'M').pieces[1].width,200);
  p.pieces[1].sleeveAxis='y';
  assert.equal(sizedProduct(p,'2XL').pieces[1].height,440*(25/22));
  delete xs.sleeveCm;
  assert.match(gridProblem(p,m,true)!,/рукава/);
  assert.equal(gridProblem(p,m),undefined);
  p.pieces.pop();
  delete m.sleeveCm; delete big.sleeveCm;
  assert.equal(gridProblem(p,m,true),undefined);
});

test('Карточка изделия, черновик, замена лекал и смешанный тираж с одним форматом печати',async t=>{
  const {base,close}=startServer();
  t.after(close);
  const post = (url:string,body:object,method='POST')=>fetch(base+url,{method,headers:{...admin,...JSON_H},body:JSON.stringify(body)}).then(j);
  const path='/api/admin/products';
  const blank=await post(path,{blank:true,name:'Худи'});
  assert.equal(blank.status,201);
  const url=path+'/'+blank.body.id;
  assert.equal((await post(url+'/publish',{})).status,422);
  const {product,pat}=await makePublished(base);
  const attached=await post(url,{patternId:pat.id,pieceIndexes:[0,1]},'PUT');
  assert.equal(attached.body.pieces.length,2);
  assert.equal((await post(url,{patternId:pat.id,pieceIndexes:[0]},'PUT')).body.pieces.length,1);
  const draft=path+'/'+product.id;
  const sizes=[{name:'XS',scale:1,widthCm:45,lengthCm:56,sleeveCm:19},{name:'M',scale:1,widthCm:50,lengthCm:70,sleeveCm:22}];
  const prices=[750,620,600,580];
  const put=await post(draft,{baseSize:'M',sizes,garmentRates:prices},'PUT');
  assert.equal(put.status,200);
  const published=(await post(draft+'/publish',{})).body;
  assert.equal(published.baseSize,'M');
  assert.equal(published.sizes[0].sleeveCm,19);
  assert.equal((await post(draft,{sizes:[{...sizes[0],sleeveCm:-1},sizes[1]]},'PUT')).status,400);
  const front=published.pieces.find((p:any)=>p.side==='front');
  const xs=sizedProduct(published,'XS').pieces.find(p=>p.id===front.id)!;
  assert.equal(xs.width,front.width*0.9);
  assert.equal(xs.height,front.height*0.8);
  const layer={pieceId:front.id,type:'text',text:'Merch',cx:200,cy:200,width:100,height:40} as Layer;
  const [smaller]=moveLayers(published,[layer],'M','XS');
  assert.deepEqual([smaller.cx,smaller.cy,smaller.width],[180,160,100]);
  const body={productId:product.id,size:'M',quantity:1,layers:[layer]};
  for (const counts of [{S:1},{M:-1},{M:0.5}]) assert.equal((await post('/api/price',{...body,sizeQuantities:counts})).status,400);
  const zero=(await post('/api/projects',{...body,sizeQuantities:{}})).body;
  assert.equal(zero.project.quantity,0);
  assert.equal(zero.price,null);
  const contact={name:'Иван',phone:'+7 900 123-45-67'};
  assert.equal((await post('/api/projects/'+zero.project.id+'/order',contact)).status,400);
  await post(draft,{garmentRates:prices.map(v=>v*2)},'PUT');
  const counts={XS:6,M:4};
  const result=(await post('/api/projects',{...body,sizeQuantities:counts})).body;
  assert.equal(result.project.quantity,10);
  assert.equal(result.price.total,10*(750+195));
  const other=(await post('/api/price',{...body,size:'XS',layers:[smaller],sizeQuantities:counts})).body;
  assert.equal(other.price.total,result.price.total);
  const submission=await post('/api/projects/'+result.project.id+'/order',contact);
  assert.equal(submission.status,201);
  const orders=await j(await fetch(base+'/api/admin/orders',{headers:admin}));
  assert.deepEqual(orders.body[0].sizeQuantities,counts);
  const zip=await fetch(base+'/api/admin/orders/'+submission.body.orderId+'/export',{headers:admin});
  assert.equal(zip.status,200);
  const archive=await JSZip.loadAsync(await zip.arrayBuffer());
  assert.equal(archive.file(/^prints\/.+\.png$/).length,1);
  const pdf=await PDFDocument.load(await archive.file('techcard.pdf')!.async('uint8array'));
  // Общий обзор, одна раскладка и один лист нанесения сразу для XS и M.
  assert.equal(pdf.getPageCount(),3);
  // Два независимых принта по разным сторонам оси получают один лист с двумя парами замеров.
  const pairProduct={...published,glbUrl:undefined};
  const pairProject={...result.project,layers:[-90,110].map((dx,i)=>({...result.project.layers[0],id:'pair'+i,
    cx:(front.centerlineX ?? front.width/2)+dx,cy:200+i*40,width:60,height:40}))};
  // Исторический снимок не содержит плана: прежние два отдельных PNG и общий лист сохраняются.
  const {dtfGroups:_,...legacyPrice}=calcPrice({project:pairProject,product:pairProduct,pricing:DEFAULT_PRICING});
  const pair=await buildExport({product:pairProduct,pricing:DEFAULT_PRICING,project:pairProject,price:legacyPrice,uploadsDir:''});
  assert.equal(pair.prints.length,2);
  assert.equal((await PDFDocument.load(pair.pdf)).getPageCount(),3);
  // Внешний габарит одинаков, но при градации маленькая надпись внутри смещается.
  const second={...result.project.layers[0],id:'second',cx:220,width:20,height:15,text:'CM'};
  const mixed=await buildExport({product:{...published,glbUrl:undefined},pricing:DEFAULT_PRICING,
    project:{...result.project,layers:[...result.project.layers,second]},uploadsDir:''});
  assert.equal(mixed.prints.length,2);
  assert.notEqual(mixed.prints[0].name,mixed.prints[1].name);
  assert.ok(!mixed.prints[0].png.equals(mixed.prints[1].png));
  const orderUrl=base+'/api/admin/orders/'+submission.body.orderId;
  const del=(url:string)=>fetch(url,{method:'DELETE',headers:admin});
  const full=base+draft+'?includeProjects=true';
  assert.equal((await post(draft+'/unpublish',{})).status,200);
  assert.equal((await del(full)).status,409);
  assert.equal((await fetch(orderUrl,{method:'DELETE'})).status,401);
  assert.equal((await del(orderUrl)).status,200);
  assert.equal((await del(orderUrl)).status,404);
  assert.equal((await fetch(orderUrl+'/export',{headers:admin})).status,404);
  assert.equal((await del(base+draft)).status,409);
  assert.equal((await fetch(base+'/api/projects/'+result.project.id)).status,200);
  assert.equal((await del(full)).status,200);
  assert.equal((await fetch(base+'/api/projects/'+result.project.id)).status,404);
  assert.equal((await fetch(base+url,{headers:admin})).status,200);
});

test('Стартовое изделие сохраняется при добавлении моделей и сбрасывается при снятии с публикации',async t=>{
  const {base,close}=startServer();
  t.after(close);
  const url=base+'/api/admin/default-product';
  const select=(id:string)=>fetch(url,{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({id})});
  const products=base+'/api/admin/products/';
  const publish=(id:string)=>fetch(products+id+'/publish',{headers:admin,method:'POST'});
  const first=(await makePublished(base)).product;
  assert.equal((await fetch(url,{method:'PUT'})).status,401);
  assert.equal((await select(first.id)).status,400);
  assert.equal((await publish(first.id)).status,200);
  assert.equal((await select(first.id)).status,200);
  const second=(await makePublished(base)).product;
  await fetch(products+second.id,{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({name:'Свитшот'})});
  assert.equal((await publish(second.id)).status,200);
  const catalog=async()=>await (await fetch(base+'/api/products')).json();
  assert.deepEqual((await catalog()).map((p:any)=>[p.id,p.isDefault]),[[second.id,false],[first.id,true]]);
  const order=base+'/api/admin/product-order';
  const previous=[second.id,first.id];
  const reorder=(ids:string[])=>fetch(order,{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({ids,previous})});
  assert.equal((await fetch(order,{method:'PUT'})).status,401);
  assert.equal((await reorder([first.id,first.id])).status,409);
  assert.equal((await reorder([first.id,second.id])).status,200);
  assert.equal((await reorder(previous)).status,409);
  assert.deepEqual((await catalog()).map((p:any)=>[p.id,p.isDefault]),[[first.id,true],[second.id,false]]);
  assert.equal((await select('')).status,200);
  assert.ok(!(await catalog()).some((p:any)=>p.isDefault));
  await select(first.id);
  await fetch(products+first.id+'/unpublish',{headers:admin,method:'POST'});
  assert.deepEqual((await catalog()).map((p:any)=>[p.id,p.isDefault]),[[second.id,false]]);
  await publish(first.id);
  assert.ok(!(await catalog()).some((p:any)=>p.isDefault));
});

async function makePublished(base: string) {
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(fs.readFileSync(path.join(ROOT, 'examples', 'test-tshirt-synthetic.svg')))], { type: 'image/svg+xml' }), 'tee.svg');
  const pat = await j(await fetch(`${base}/api/admin/patterns`, { method: 'POST', headers: admin, body: fd }));
  assert.equal(pat.status, 201);
  assert.equal(pat.body.pieces.length, 4);
  const prod = await j(await fetch(`${base}/api/admin/products`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ patternId: pat.body.id, name: 'Футболка тест' }) }));
  assert.equal(prod.status, 201);
  const glb = await upGlb(base, prod.body);
  assert.equal(glb.status, 200);
  const put = await j(await fetch(`${base}/api/admin/products/${prod.body.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ glbUrl: glb.body.url, sizes: [{ name: 'M', scale: 1 }, { name: 'L', scale: 1.1 }], pieces: prod.body.pieces.map((p: any) => ({ id: p.id, name: p.name, side: p.side, glbKey: p.glbKey, centerlineX: p.width / 2, necklineY: 0 })) }) }));
  assert.equal(put.status, 200);
  return { pat: pat.body, product: put.body };
}

test('e2e: лекало → изделие → версии → проект → цена → экспорт', async (t) => {
  const { base, close } = startServer();
  t.after(close);
  assert.equal((await fetch(`${base}/api/admin/products`)).status, 401);

  const { product: draft } = await makePublished(base);
  assert.equal(draft.status, 'draft');
  const front0 = draft.pieces.find((p: any) => p.name === 'Перед');
  assert.equal(front0.side, 'front');
  assert.equal((await j(await fetch(`${base}/api/products`))).body.length, 0);
  assert.equal((await fetch(`${base}/api/products/${draft.id}`)).status, 404);

  // публикация: версия 1, правок нет
  const pub = await j(await fetch(`${base}/api/admin/products/${draft.id}/publish`, { method: 'POST', headers: admin }));
  assert.equal(pub.status, 200);
  assert.equal(pub.body.version, 1);
  assert.equal(pub.body.dirty, false);
  const product = pub.body;
  const front = product.pieces.find((p: any) => p.name === 'Перед');

  // загрузки: подделка отклоняется, настоящий png даёт палитру
  const bad = new FormData();
  bad.append('file', new Blob(['not an image at all'], { type: 'image/png' }), 'x.png');
  assert.equal((await fetch(`${base}/api/uploads`, { method: 'POST', body: bad })).status, 400);
  const up = await upPng(base);
  assert.equal(up.status, 200);
  assert.equal(up.body.widthPx, 1500);
  assert.equal(up.body.palette.length, 2);

  const mid = front.width / 2;
  const body = {
    productId: product.id, color: '#1a1a1a', size: 'L', technique: product.techniques[0], quantity: 100,
    layers: [
      { pieceId: front.id, type: 'image', file: up.body.file, cx: mid, cy: 120, width: 250, height: 167, rotation: 0, palette: ['#000000'] },
      { pieceId: front.id, type: 'text', text: 'Тест привет', color: '#112233', cx: mid, cy: 230, width: 200, height: 30, rotation: 0 },
      { pieceId: front.id, type: 'image', file: up.body.file, cx: 5000, cy: 5000, width: 50, height: 50, rotation: 0 },
    ],
  };
  const created = await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) }));
  assert.equal(created.status, 201);
  const price = created.body.price;
  assert.ok(price && price.total > 0, JSON.stringify(created.body.problems));
  assert.deepEqual(created.body.product.techniques,['ДТФ-печать']);
  assert.equal(price.lines[0].colors, 0);
  assert.equal(price.lines[0].setupRub, 0);
  assert.equal(price.garmentTotal,null);
  assert.equal(price.printTotal,price.total);
  assert.deepEqual(created.body.project.layers[0].palette,up.body.palette);
  assert.ok(created.body.warnings.some((w: string) => /за её пределами/.test(w)));
  // «живая» цена без сохранения совпадает
  const live = await j(await fetch(`${base}/api/price`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) }));
  assert.equal(live.body.price.total, price.total);

  // Сохранённый проект обновляется по своей версии изделия.
  const updated = await j(await fetch(`${base}/api/projects/${created.body.project.id}`, { method: 'PUT', headers: JSON_H, body: JSON.stringify(body) }));
  assert.equal(updated.status, 200);
  assert.equal(updated.body.project.id, created.body.project.id);
  assert.equal(updated.body.project.productVersion, 1);
  assert.equal(updated.body.price.total, price.total);

  const evil = { ...body, layers: [{ ...body.layers[0], file: '../../etc/passwd' }] };
  assert.equal((await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify(evil) })).status, 400);

  // экспорт размера L: размеры в мм = лекало × 1.1
  const projectUrl = `${base}/api/projects/${created.body.project.id}`;
  for (const suffix of ['/export','/export?format=pdf']) assert.equal((await fetch(projectUrl+suffix)).status,404);
  const submission = await j(await fetch(projectUrl+'/order', { method:'POST', headers:JSON_H,
    body:JSON.stringify({name:'Иван',phone:'+7 900 123-45-67'}) }));
  assert.equal(submission.status,201);
  const exportUrl = `${base}/api/admin/orders/${submission.body.orderId}/export`;
  assert.equal((await fetch(exportUrl)).status,401);
  const ex = await fetch(exportUrl, {headers:admin});
  assert.equal(ex.status, 200);
  const zip = await JSZip.loadAsync(Buffer.from(await ex.arrayBuffer()));
  const files = Object.keys(zip.files);
  const pngs = files.filter((f) => f.startsWith('prints/') && f.endsWith('.png'));
  assert.equal(pngs.length, 1, files.join(', '));
  assert.ok(files.includes('techcard.pdf'));
  assert.match(await zip.file('warnings.txt')!.async('string'), /за её пределами/);
  const png = await zip.file(pngs[0])!.async('nodebuffer');
  const m = /_(\d+)x(\d+)mm\.png$/.exec(pngs[0])!;
  assert.ok(Math.abs(Number(m[1]) - 275) <= 1, `ширина ${m[1]} мм`);
  assert.ok(Math.abs(Number(m[2]) - 229) <= 1.5, `высота ${m[2]} мм`);
  assert.ok(Math.abs(png.readUInt32BE(16) - Number(m[1]) * (300 / 25.4)) <= 6.5);
  assert.ok(Math.abs(png.readUInt32BE(20) - Number(m[2]) * (300 / 25.4)) <= 6.5);
  const phys = png.indexOf(Buffer.from('pHYs'));
  assert.ok(phys > 0 && png.readUInt32BE(phys + 4) === Math.round(300 / 0.0254));
  const pdf = await PDFDocument.load(await zip.file('techcard.pdf')!.async('nodebuffer'));
  assert.ok(pdf.getPageCount() >= 3);
  assert.ok(pdf.getPage(0).getWidth() > pdf.getPage(0).getHeight());
  assert.ok(pdf.getPage(1).node.Resources()?.toString().includes('/Image'));
  const direct = await fetch(exportUrl+'?format=pdf', {headers:admin});
  assert.match(direct.headers.get('content-type')!, /application\/pdf/);
  assert.equal((await PDFDocument.load(await direct.arrayBuffer())).getPageCount(), pdf.getPageCount());

  // правка изделия: админ видит неопубликованные изменения, клиенты — прежнюю версию
  const edit = JSON.parse(JSON.stringify(product));
  edit.pieces[0].centerlineX = 123;
  edit.description = 'Хлопок, 240 г/м²';
  edit.pieces[0].layout = { x: -110, y: 30, rotation: 90 };
  const put = await j(await fetch(`${base}/api/admin/products/${product.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify(edit) }));
  assert.equal(put.body.dirty, true);
  const pubList = (await j(await fetch(`${base}/api/products`))).body;
  assert.notEqual(pubList[0].pieces[0].centerlineX, 123);
  const pub2 = await j(await fetch(`${base}/api/admin/products/${product.id}/publish`, { method: 'POST', headers: admin }));
  assert.equal(pub2.body.version, 2);
  assert.deepEqual(pub2.body.pieces[0].layout,edit.pieces[0].layout);
  assert.equal(pub2.body.description,edit.description);
  edit.pieces[0].layout.rotation = 12;
  assert.equal((await fetch(`${base}/api/admin/products/${product.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify(edit) })).status,400);
  // старый проект остаётся на версии 1 и считается как раньше
  const again = await j(await fetch(`${base}/api/projects/${created.body.project.id}`));
  assert.equal(again.body.project.productVersion, 1);
  assert.equal(again.body.product.pieces[0].layout, undefined);
  assert.equal(again.body.price.total, price.total);
  assert.equal((await fetch(exportUrl, {headers:admin})).status, 200);
  const fresh = await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ ...body, layers: [] }) }));
  assert.equal(fresh.body.project.productVersion, 2);
});

test('e2e: прайс в админке, публикация проверяет прайс', async (t) => {
  const { base, close } = startServer();
  t.after(close);
  const { product } = await makePublished(base);
  const pr = await j(await fetch(`${base}/api/admin/pricing`, { headers: admin }));
  assert.equal(pr.body.markupFloor, 2.4);
  // нельзя убрать технику, которую использует изделие
  const noTech = { ...pr.body, techniques: pr.body.techniques.slice(1) };
  const rej = await j(await fetch(`${base}/api/admin/pricing`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify(noTech) }));
  assert.equal(rej.status, 422);
  assert.match(rej.body.details[0], /используется изделием/);
  // неверные числа
  const wrong = await j(await fetch(`${base}/api/admin/pricing`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ ...pr.body, baseRubPerMm2: -1 }) }));
  assert.equal(wrong.status, 422);
  // публикация с техникой не из прайса отклоняется
  await fetch(`${base}/api/admin/products/${product.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ techniques: ['Несуществующая'] }) });
  const bad = await j(await fetch(`${base}/api/admin/products/${product.id}/publish`, { method: 'POST', headers: admin }));
  assert.equal(bad.status, 422);
  assert.match(bad.body.details.join(), /нет в прайсе/);
  // изменение прайса меняет цену
  await fetch(`${base}/api/admin/products/${product.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ techniques: [pr.body.techniques[0].name] }) });
  const pub = await j(await fetch(`${base}/api/admin/products/${product.id}/publish`, { method: 'POST', headers: admin }));
  assert.equal(pub.status, 200);
  const up = await upPng(base);
  const front = pub.body.pieces.find((p: any) => p.side === 'front');
  const body = { productId: product.id, quantity: 100, layers: [{ pieceId: front.id, type: 'image', file: up.body.file, cx: 200, cy: 200, width: 150, height: 100, rotation: 0 }] };
  const p1 = (await j(await fetch(`${base}/api/price`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) }))).body.price.total;
  assert.equal(p1,11000);
  const putRates = (rates:unknown) => fetch(base+'/api/admin/pricing',{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify(rates)});
  assert.equal((await putRates({...pr.body,dtf:{...pr.body.dtf,A6:[0]}})).status,422);
  pr.body.dtf.A6[3] = 125.5;
  assert.equal((await putRates(pr.body)).status,200);
  const p2 = (await j(await fetch(`${base}/api/price`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) }))).body.price.total;
  assert.equal(p2,12550);
  const garments = { [product.id]:[null,null,null,500,null,null,null] };
  assert.equal((await putRates({...pr.body,garments})).status,200);
  const withGarment = await j(await fetch(base+'/api/price',{method:'POST',headers:JSON_H,body:JSON.stringify({...body,technique:'Шелкография, пластизоль'})}));
  assert.equal(withGarment.body.price.total,62550);
  assert.equal(withGarment.body.price.garmentTotal,50000);
  const post = (url:string, data:unknown) => fetch(base+url,{method:'POST',headers:JSON_H,body:JSON.stringify(data)}).then(j);
  const project = (await post('/api/projects',body)).body.project;
  const saved = await post('/api/projects/'+project.id+'/order',{name:'Иван',phone:'+79001234567'});
  assert.equal(saved.body.price.total,62550);
  pr.body.dtf.A6[3] = 150;
  assert.equal((await putRates({...pr.body,garments})).status,200);
  assert.equal((await post('/api/price',body)).body.price.total,65000);
  const orders = (await j(await fetch(base+'/api/admin/orders',{headers:admin}))).body;
  assert.equal(orders[0].price.total,62550);
  assert.equal(orders[0].technique,DTF_NAME);
});

test('e2e: заявка, вебхук, повторная отправка, экспорт из снимка', async (t) => {
  const received: any[] = [];
  let failNext = false;
  const hook = http.createServer((req, res) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => {
      received.push(JSON.parse(d));
      res.statusCode = failNext ? 500 : 200;
      res.end('ok');
    });
  }).listen(0);
  const hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`;
  const { base, close } = startServer({ orderWebhook: { url: hookUrl, publicUrl: 'https://labs.example' } });
  t.after(() => {
    hook.close();
    close();
  });
  const { product: draft } = await makePublished(base);
  const product = (await j(await fetch(`${base}/api/admin/products/${draft.id}/publish`, { method: 'POST', headers: admin }))).body;
  const front = product.pieces.find((p: any) => p.side === 'front');
  const up = await upPng(base);
  const body = { productId: product.id, quantity: 60, layers: [{ pieceId: front.id, type: 'image', file: up.body.file, cx: 200, cy: 200, width: 150, height: 100, rotation: 0 }] };
  const created = (await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) }))).body;
  const url = `${base}/api/projects/${created.project.id}/order`;

  assert.equal((await fetch(url, { method: 'POST', headers: JSON_H, body: JSON.stringify({ name: 'Иван' }) })).status, 400);
  assert.equal((await fetch(url, { method: 'POST', headers: JSON_H, body: JSON.stringify({ name: 'Иван', phone: '123' }) })).status, 400);
  const ok = await j(await fetch(url, { method: 'POST', headers: JSON_H, body: JSON.stringify({ name: 'Иван', phone: '+7 900 123-45-67', comment: 'Срочно' }) }));
  assert.equal(ok.status, 201);
  assert.equal(received.length, 1);
  assert.equal(received[0].orderId, ok.body.orderId);
  assert.equal(received[0].customer.name, 'Иван');
  assert.equal(received[0].adminUrl, `https://labs.example/admin.html#order=${ok.body.orderId}`);

  const list = await j(await fetch(`${base}/api/admin/orders`, { headers: admin }));
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].webhook, 'sent');
  assert.equal(list.body[0].status, 'new');
  assert.equal((await fetch(`${base}/api/admin/orders`)).status, 401);

  // сбой получателя фиксируется, повтор уходит
  failNext = true;
  await fetch(`${base}/api/admin/orders/${ok.body.orderId}/resend`, { method: 'POST', headers: admin });
  assert.equal((await j(await fetch(`${base}/api/admin/orders/${ok.body.orderId}`, { headers: admin }))).body.webhook, 'failed');
  failNext = false;
  const again = await j(await fetch(`${base}/api/admin/orders/${ok.body.orderId}/resend`, { method: 'POST', headers: admin }));
  assert.equal(again.body.webhook, 'sent');

  const st = await j(await fetch(`${base}/api/admin/orders/${ok.body.orderId}`, { method: 'PATCH', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ status: 'in_work' }) }));
  assert.equal(st.body.status, 'in_work');
  const ex = await fetch(`${base}/api/admin/orders/${ok.body.orderId}/export`, { headers: admin });
  assert.equal(ex.status, 200);
  const urlPdf = `${base}/api/admin/orders/${ok.body.orderId}/export?format=pdf`;
  assert.equal((await fetch(urlPdf)).status,401);
  const orderPdf = await fetch(urlPdf, { headers: admin });
  assert.match(orderPdf.headers.get('content-disposition')!,/order-\d+\.pdf/);
  assert.ok((await PDFDocument.load(await orderPdf.arrayBuffer())).getPageCount() >= 3);
  assert.ok(Object.keys((await JSZip.loadAsync(Buffer.from(await ex.arrayBuffer()))).files).some((f) => f.endsWith('.png')));
});

test('Telegram: привязка по полной ссылке, сохранение привязки и защита от обрезанного ника', async t => {
  const account = 'sample_sample_merch_merch';
  const link = 'https://t.me/' + account;
  const { base, close } = startServer({telegramFetch: async (url, opts) => {
    const method = String(url).split('/').pop();
    if (method === 'getMe') return Response.json({ok:true, result:{username:'Example_bot'}});
    if (method === 'getUpdates') return Response.json({ok:true, result:[{message:{
      text:'/start', chat:{id:123456, type:'private'}, from:{id:123456, username:account, is_bot:false},
    }}]});
    assert.equal(method, 'sendMessage');
    assert.equal(JSON.parse(String(opts?.body)).chat_id, 123456);
    return Response.json({ok:true, result:{}});
  }});
  t.after(close);
  const settings = base + '/api/admin/telegram';
  const put = (body:unknown) => fetch(settings, {method:'PUT', headers:{...admin,...JSON_H}, body:JSON.stringify(body)});
  const bot = 'https://t.me/Example_bot';
  const saved = await j(await put({bot, account:link, token:'123456:' + 'X'.repeat(35)}));
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, {bot:'example_bot', account, hasToken:true, connected:false});
  const connected = await j(await fetch(settings + '/test', {method:'POST', headers:admin}));
  assert.equal(connected.body.connected, true);
  assert.deepEqual((await j(await put({bot:'@example_bot', account:'@'+account, token:''}))).body, connected.body);
  const short = await j(await put({bot, account:link.slice(0,33)}));
  assert.equal(short.status, 400);
  assert.match(short.body.error, /обрезан/);
  assert.equal((await put({bot, account:'@example_bot'})).status, 400);
  assert.deepEqual((await j(await fetch(settings, {headers:admin}))).body, connected.body);
});

test('Оформление: SVG, favicon, растровая замена, сохранение текста и возврат к стандартным настройкам', async t => {
  const {base, db, close, housekeeping, dataDir} = startServer();
  t.after(close);
  const url = base + '/api/admin/branding';
  const read = () => fetch(base + '/api/branding').then(r=>r.json());
  const put = (body: object) => fetch(url,{method:'PUT', headers:{...admin,...JSON_H}, body:JSON.stringify(body)});
  const upload = (bytes: Buffer, ext = 'svg') => {
    const body = new FormData();
    body.set('title','  Моя студия  ');
    body.set('subtitle','Макет\nна ткани');
    body.set('logo',new Blob([new Uint8Array(bytes)]), 'logo.' + ext);
    return fetch(url,{method:'PUT', headers:admin, body});
  };
  assert.deepEqual(await read(),defaultBranding);
  assert.equal((await put({...defaultBranding,feedbackUrl:'javascript:alert(1)'})).status,400);
  assert.equal((await put({...defaultBranding,feedbackUrl:'https://example.org/feedback'})).status,200);
  assert.equal((await read()).feedbackUrl,'https://example.org/feedback');
  assert.equal((await fetch(url, {method:'PUT'})).status,401);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 32"><rect width="64" height="32" fill="#ff0000"/></svg>');
  const saved = await j(await upload(svg));
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal(saved.body.title,'Моя студия');
  assert.equal(saved.body.subtitle,'Макет\nна ткани');
  assert.ok(saved.body.logoUrl.startsWith(iconPath+'?v='));
  assert.deepEqual(await read(),saved.body);
  const pdfLogoUrl=url+'/pdf-logo';
  const pdfLogo=()=>fetch(pdfLogoUrl,{headers:admin}).then(r=>r.json());
  assert.equal((await fetch(pdfLogoUrl)).status,401);
  assert.equal(await pdfLogo(),null);
  const pdfForm=new FormData();
  pdfForm.set('title',saved.body.title);
  pdfForm.set('subtitle',saved.body.subtitle);
  pdfForm.set('pdfLogo',new Blob([svg]),'mark.svg');
  assert.equal((await fetch(url,{method:'PUT',headers:admin,body:pdfForm})).status,200);
  assert.deepEqual(await read(),saved.body);
  const mark=await loadImage(Buffer.from((await pdfLogo()).split(',')[1],'base64'));
  assert.equal(mark.width/mark.height,2);
  assert.equal((await put({...saved.body,resetPdfLogo:true})).status,200);
  assert.equal(await pdfLogo(),null);
  const logo = await fetch(base + saved.body.logoUrl);
  assert.equal(logo.headers.get('content-type'),'image/png');
  const bytes = Buffer.from(await logo.arrayBuffer());
  assert.deepEqual(Buffer.from(await (await fetch(base+'/favicon.ico')).arrayBuffer()),bytes);
  const img = await loadImage(bytes);
  assert.deepEqual([img.width,img.height],[256,256]);
  const ctx = createCanvas(256,256).getContext('2d');
  ctx.drawImage(img,0,0);
  assert.equal(ctx.getImageData(128,12,1,1).data[3],0);
  assert.deepEqual([...ctx.getImageData(128,128,1,1).data],[255,0,0,255]);
  const reopened = createApp({dataDir, adminToken:TOKEN});
  try {
    assert.deepEqual(JSON.parse(reopened.db.getSetting('branding')!),saved.body);
    assert.deepEqual(Buffer.from(reopened.db.getSetting('branding-logo')!, 'base64'),bytes);
  } finally { reopened.close(); }
  assert.equal((await put({title:'x'.repeat(61),subtitle:''})).status,400);
  assert.equal((await upload(Buffer.from('не картинка'),'png')).status,400);
  assert.equal((await upload(Buffer.from('<svg><script>alert(1)</script></svg>'))).status,400);
  assert.equal((await upload(createCanvas(10,10).toBuffer('image/png'),'png')).status,400);
  assert.deepEqual(await read(),saved.body);
  assert.equal((await put({...saved.body,appearance:'unknown'})).status,400);
  for (const appearance of ['light','bento']) {
    assert.equal((await put({...saved.body,appearance})).status,200);
    assert.deepEqual(await read(),{...saved.body,appearance});
  }
  const textOnly = await j(await put({title:'Студия',subtitle:'',logoUrl:'https://example.org/untrusted'}));
  assert.equal(textOnly.body.logoUrl,saved.body.logoUrl);
  assert.equal(textOnly.body.appearance,'bento');
  const png = await j(await upload(testPng(128,128),'png'));
  assert.equal(png.status,200);
  assert.notEqual(png.body.logoUrl,saved.body.logoUrl);
  assert.ok(db.getSetting('branding-logo'));
  housekeeping();
  assert.deepEqual(await read(),png.body);
  const source = createCanvas(64,64);
  source.getContext('2d').fillRect(0,0,64,64);
  for (const type of ['jpeg','webp','avif'] as const) {
    const bytes = type === 'avif' ? await source.encode('avif') : await source.encode(type);
    assert.equal((await upload(bytes,type)).status,200,type);
  }
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
  assert.equal((await upload(gif,'gif')).status,200);
  assert.equal((await put({...defaultBranding,removeLogo:true})).status,200);
  assert.deepEqual(await read(),defaultBranding);
  assert.match((await fetch(base+iconPath)).headers.get('content-type')!,/image\/svg/);
});

test('Публичная оферта: настройки, обратная совместимость, проверка и очистка ссылки', async t => {
  const {base, db, close, dataDir} = startServer();
  t.after(close);
  const endpoint = base + '/api/admin/branding';
  const read = () => fetch(base + '/api/branding').then(r => r.json());
  const put = (offerUrl: unknown) => fetch(endpoint, {method:'PUT', headers:{...admin,...JSON_H},
    body:JSON.stringify({title:defaultBranding.title,subtitle:defaultBranding.subtitle,offerUrl})});
  const {offerUrl: _, ...legacy} = defaultBranding;
  db.setSetting('branding',JSON.stringify(legacy));
  assert.equal((await read()).offerUrl,'');
  const url = 'https://example.org/offer?lang=ru';
  assert.equal((await put('  '+url+'  ')).status,200);
  assert.equal((await read()).offerUrl,url);
  assert.equal((await put(undefined)).status,200);
  for (const invalid of ['javascript:alert(1)','data:text/html,test','//example.org','https:///example.org','https://user:pass@example.org','https://example.org/a b','https://example.org/'+ 'x'.repeat(2048),42]) {
    assert.equal((await put(invalid)).status,400, String(invalid));
    assert.equal((await read()).offerUrl,url);
  }
  assert.equal((await fetch(endpoint,{method:'PUT',headers:JSON_H,body:JSON.stringify({...defaultBranding,offerUrl:''})})).status,401);
  const reopened = createApp({dataDir,adminToken:TOKEN});
  try { assert.equal(JSON.parse(reopened.db.getSetting('branding')!).offerUrl,url); } finally { reopened.close(); }
  assert.equal((await put('')).status,200);
  assert.equal((await read()).offerUrl,'');
});

test('Политика конфиденциальности: прежний адрес, сохранение, проверка и возврат по умолчанию', async t=>{
  const {base,db,close,dataDir}=startServer();
  t.after(close);
  const endpoint=base+'/api/admin/branding';
  const read=()=>fetch(base+'/api/branding').then(r=>r.json());
  const {privacyPolicyUrl:original,...legacy}=defaultBranding;
  assert.equal(original,'https://custom-merch.ru/privacy-policy');
  db.setSetting('branding',JSON.stringify({...legacy,offerUrl:'https://example.org/offer'}));
  assert.equal((await read()).privacyPolicyUrl,original);
  const put=(value:unknown)=>fetch(endpoint,{method:'PUT',headers:{...admin,...JSON_H},
    body:JSON.stringify({title:legacy.title,subtitle:legacy.subtitle,privacyPolicyUrl:value})});
  const address='https://example.org/privacy?lang=ru#consent';
  const form=new FormData();
  form.set('title',legacy.title);
  form.set('subtitle',legacy.subtitle);
  form.set('privacyPolicyUrl',' '+address+' ');
  assert.equal((await fetch(endpoint,{method:'PUT',headers:admin,body:form})).status,200);
  assert.equal((await read()).privacyPolicyUrl,address);
  assert.equal((await read()).offerUrl,'https://example.org/offer');
  assert.equal((await put(undefined)).status,200); // старый клиент не меняет новую настройку
  assert.equal((await read()).privacyPolicyUrl,address);
  for(const bad of [null,42,'javascript:alert(1)','data:text/html,test','//example.org','https:///example.org','https://user:pass@example.org','https://example.org/a b','https://example.org/a\\b','https://example.org/a\u0000b','https://example.org/'+'x'.repeat(2048)]){
    assert.equal((await put(bad)).status,400,String(bad));
    assert.equal((await read()).privacyPolicyUrl,address);
  }
  assert.equal((await fetch(endpoint,{method:'PUT',headers:JSON_H,body:JSON.stringify({...legacy,privacyPolicyUrl:'https://example.net/policy'})})).status,401);
  const state=await read();
  assert.equal((await fetch(base+'/api/admin/print-safe-zone',{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({
    safeMarginMm:15,safeZoneColor:state.safeZoneColor,safeZoneMessage:state.safeZoneMessage,safeZoneSeconds:state.safeZoneSeconds
  })})).status,200);
  assert.equal((await read()).privacyPolicyUrl,address);
  const reopened=createApp({dataDir,adminToken:TOKEN});
  try {assert.equal(JSON.parse(reopened.db.getSetting('branding')!).privacyPolicyUrl,address);} finally {reopened.close();}
  assert.equal((await put('')).status,200);
  assert.equal((await read()).privacyPolicyUrl,original);
  // Повреждённая или слишком старая запись не публикует небезопасную ссылку.
  db.setSetting('branding',JSON.stringify({...legacy,privacyPolicyUrl:'javascript:alert(1)'}));
  assert.equal((await read()).privacyPolicyUrl,original);
});

test('Безопасный отступ: настройка защищена, сохранена и совместима со старой базой', async t=>{
  const {base,db,close}=startServer();
  t.after(close);
  const {safeMarginMm:_,...legacy}=defaultBranding;
  db.setSetting('branding',JSON.stringify(legacy));
  const read=()=>fetch(base+'/api/branding').then(r=>r.json());
  const put=(value:unknown)=>fetch(base+'/api/admin/branding',{method:'PUT',headers:{...admin,...JSON_H},
    body:JSON.stringify({title:legacy.title,subtitle:legacy.subtitle,safeMarginMm:value})});
  assert.equal((await read()).safeMarginMm,10);
  assert.equal((await put('15')).status,200);
  assert.equal((await read()).safeMarginMm,15);
  assert.equal((await put(undefined)).status,200);
  assert.equal((await read()).safeMarginMm,15);
  for (const bad of [-1,51,'',2.5,'NaN',true]) {
    assert.equal((await put(bad)).status,400);
    assert.equal((await read()).safeMarginMm,15);
  }
  assert.equal((await fetch(base+'/api/admin/branding',{method:'PUT',headers:JSON_H,body:JSON.stringify({...defaultBranding,safeMarginMm:0})})).status,401);
  assert.equal((await put(0)).status,200);
  assert.equal((await read()).safeMarginMm,0);
});

test('Инфоокно: только админ редактирует, публично доступна только включённая версия', async t => {
  const {base, close} = startServer();
  t.after(close);
  const url = base + '/api/admin/notice';
  const read = () => fetch(base + '/api/notice').then(r => r.json());
  const put = (notice: unknown) => fetch(url, {method:'PUT', headers:{...admin,...JSON_H}, body:JSON.stringify(notice)});
  assert.equal(await read(), null);
  for (const method of ['GET','PUT','DELETE']) assert.equal((await fetch(url,{method})).status,401);
  const data = {enabled:true, title:'Условия', body:'**Тираж**\n- От 10 штук\n- До 500 штук', linkUrl:'https://example.org/help'};
  for (const invalid of [{body:'   '}, {body:'A'.repeat(5001)}, {enabled:'yes'}, {linkUrl:'javascript:alert(1)'}, {linkUrl:'https://user@host.ru/'}]) {
    assert.equal((await put({...data, ...invalid})).status, 400);
  }
  const published = await j(await put({...data, secret:'not a public field'}));
  assert.deepEqual(published.body, {...data, linkText:'Подробнее', closeText:'Понятно'});
  assert.deepEqual(await read(), published.body);
  const hidden = await j(await put({...data, enabled:false, body:'Черновик'}));
  assert.equal(await read(), null);
  assert.deepEqual((await j(await fetch(url,{headers:admin}))).body,hidden.body);
  assert.equal((await fetch(url, {method:'DELETE', headers:admin})).status,200);
  assert.equal((await j(await fetch(url, {headers:admin}))).body,null);
  assert.equal(await read(), null);
});

test('Превью без 3D: изображение нанесения попадает на лекало', async t => {
  const { base, close } = startServer();
  t.after(close);
  const {product} = await makePublished(base);
  const texture = createCanvas(64,64);
  const print = texture.getContext('2d');
  print.fillStyle = '#ff00ff';
  print.fillRect(0,0,64,64);
  const jpg = await orderPreview(12,product,'#ffffff',new Map([[product.pieces[0].id,texture]]),[]);
  const image = await loadImage(jpg);
  const ctx = createCanvas(144,88).getContext('2d');
  ctx.drawImage(image,0,0,144,88);
  const {data} = ctx.getImageData(0,0,144,88);
  assert.ok(data.some((r,i) => i%4===0 && r>220 && data[i+1]<40 && data[i+2]>220));
});

test('Telegram: превью, контакты, PDF и ZIP, повтор без дублирования фото и резервная подпись', async t => {
  const sent: FormData[] = [];
  const photos: FormData[] = [];
  let started = false;
  const telegramFetch: typeof fetch = async (url, opts) => {
    const method = String(url).split('/').pop();
    const start = (username: string, type = 'private') => ({
      message: { text:'/start', chat:{id:123456, type}, from:{id:123456, username, is_bot:false} },
    });
    if (method === 'getMe') return Response.json({ok:true,result:{username:'Example_bot'}});
    if (method === 'getUpdates') return Response.json({ok:true,result:started
      ? [start('Owner_test')] : [start('wrong_user'),start('owner_test','group')]});
    if (method === 'sendMessage') {
      assert.equal(JSON.parse(String(opts?.body)).chat_id,123456);
      return Response.json({ok:true,result:{}});
    }
    if (method === 'sendPhoto' && opts?.body instanceof FormData) {
      photos.push(opts.body);
      if (photos.length > 1) return Response.json({ok:false,error_code:400}, {status:400});
      return Response.json({ok:true,result:{message_id:99}});
    }
    if (method === 'sendMediaGroup' && opts?.body instanceof FormData) {
      sent.push(opts.body);
      if (sent.length === 1) throw new Error('test network error ' + url);
      return Response.json({ok:true,result:[{},{}]});
    }
    throw new Error('Неожиданный запрос');
  };
  const { base, close, db } = startServer({telegramFetch});
  t.after(close);
  const settings = base + '/api/admin/telegram';
  const put = (body: unknown) => fetch(settings,{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify(body)});
  const testBot = () => fetch(settings+'/test',{method:'POST',headers:admin});
  for (const method of ['GET','PUT','DELETE']) assert.equal((await fetch(settings,{method})).status,401);
  assert.equal((await fetch(settings+'/test',{method:'POST'})).status,401);
  const token = '123456:' + 'X'.repeat(35);
  const prefs = {bot:'@example_bot',account:'owner_test'};
  const saved = await j(await put({...prefs,token}));
  assert.equal(saved.body.hasToken,true);
  assert.equal(saved.body.connected,false);
  assert.ok(!JSON.stringify(saved.body).includes(token));
  assert.ok(!db.getSetting('telegram')!.includes(token));
  assert.equal((await testBot()).status,409);
  started = true;
  assert.equal((await j(await testBot())).body.connected,true);
  assert.equal((await j(await put({...prefs,token:''}))).body.connected,true);
  assert.ok(!(await (await fetch(settings,{headers:admin})).text()).includes(token));
  // Настраиваем логотип ТЗ через настоящий admin API. Telegram ниже подменён локальным stub.
  const logo=createCanvas(400,100),logoCtx=logo.getContext('2d');
  logoCtx.fillStyle='#ff00ff';logoCtx.fillRect(0,0,400,100);
  const brandForm=new FormData();
  brandForm.set('title','Тест');brandForm.set('subtitle','Тестовая настройка');
  brandForm.set('pdfLogo',new Blob([new Uint8Array(logo.toBuffer('image/png'))],{type:'image/png'}),'preview-logo.png');
  assert.equal((await fetch(base+'/api/admin/branding',{method:'PUT',headers:admin,body:brandForm})).status,200);
  assert.ok(db.getSetting('pdf-logo'));
  const {product:draft} = await makePublished(base);
  const product = (await j(await fetch(`${base}/api/admin/products/${draft.id}/publish`,{method:'POST',headers:admin}))).body;
  const layers = [{type:'text',text:'TEST',pieceId:product.pieces.find((p:any)=>p.side==='front').id,
    cx:200,cy:200,width:80,height:20}];
  const project = (await j(await fetch(base+'/api/projects',{method:'POST',headers:JSON_H,body:JSON.stringify({productId:product.id,layers})}))).body.project;
  const submit = (body:unknown) => fetch(`${base}/api/projects/${project.id}/order`,{method:'POST',headers:JSON_H,body:JSON.stringify(body)});
  const contacts = {name:'Алексей',phone:'89001234567',telegram:'https://t.me/Alex_test',comment:'Срочно <b>текст</b> & тираж'};
  assert.equal((await submit({...contacts,phone:''})).status,400);
  assert.equal((await submit({...contacts,telegram:'alex@example.org'})).status,400);
  assert.equal((await submit({...contacts,telegram:undefined,vk:contacts.telegram})).status,400);
  assert.equal((await submit({...contacts,vk:'https://vk.com/alex_test'})).status,400);
  const created = await j(await submit(contacts));
  assert.equal(created.status,201);
  const id = created.body.orderId;
  for (let n=0; n<150 && db.getOrder(id)?.telegram !== 'failed'; n++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(db.getOrder(id)?.telegram,'failed');
  assert.equal(db.getTelegramPreview(id)?.messageId,99);
  assert.ok(!db.getOrder(id)!.telegramError.includes(token));
  const retryUrl = `${base}/api/admin/orders/${id}/telegram`;
  assert.equal((await fetch(retryUrl,{method:'POST'})).status,401);
  const retry = () => fetch(retryUrl,{method:'POST',headers:admin});
  assert.equal((await j(await retry())).body.telegram,'sent');
  assert.equal((await retry()).status,409);
  assert.equal(sent.length,2);
  assert.equal(photos.length,1);
  assert.equal(db.getTelegramPreview(id),null);
  const photo = photos[0];
  assert.equal(photo.get('chat_id'),'123456');
  assert.equal(photo.get('parse_mode'),'HTML');
  assert.equal(photo.get('show_caption_above_media'),'true');
  assert.equal(photo.has('reply_markup'),false);
  const caption = String(photo.get('caption'));
  assert.ok(caption.startsWith('<b>Заявка №' + id));
  assert.ok(caption.endsWith([
    '', '', '<b>Клиент</b>',
    'Имя · <code>Алексей</code>',
    'Телефон · <code>+7 (900) 123-45-67</code>',
    'Telegram · <code>@alex_test</code>',
    '', '<b>Комментарий</b>',
    '<code>Срочно &lt;b&gt;текст&lt;/b&gt; &amp; тираж</code>',
  ].join('\n')));
  const jpeg = photo.get('photo') as File;
  assert.equal(jpeg.type,'image/jpeg');
  const preview = await loadImage(Buffer.from(await jpeg.arrayBuffer()));
  assert.equal(preview.width,1440);
  assert.equal(preview.height,880);
  const previewCtx=createCanvas(1440,880).getContext('2d');previewCtx.drawImage(preview,0,0);
  const logoPixel=previewCtx.getImageData(1300,54,1,1).data;
  assert.ok(logoPixel[0]>220&&logoPixel[1]<40&&logoPixel[2]>220,'Фото Telegram содержит логотип ТЗ');
  const files = sent[1];
  assert.equal(files.get('chat_id'),'123456');
  assert.equal(JSON.parse(String(files.get('reply_parameters'))).message_id,99);
  const [pdfMsg,zipMsg] = JSON.parse(String(files.get('media')));
  assert.ok(pdfMsg.caption.includes('Заявка №' + id));
  assert.equal(pdfMsg.media,'attach://pdf');
  assert.equal(zipMsg.media,'attach://zip');
  const pdf = Buffer.from(await (files.get('pdf') as Blob).arrayBuffer());
  const zip = await JSZip.loadAsync(await (files.get('zip') as Blob).arrayBuffer());
  assert.deepEqual(pdf,await zip.file('techcard.pdf')!.async('nodebuffer'));
  assert.ok(Object.keys(zip.files).some(key=>key.endsWith('.png')));
  // Сброс логотипа применяется к следующему фото, не затрагивая доставленные заявки.
  assert.equal((await fetch(base+'/api/admin/branding',{method:'PUT',headers:{...admin,...JSON_H},
    body:JSON.stringify({title:'Тест',subtitle:'Тестовая настройка',resetPdfLogo:true})})).status,200);
  assert.equal(db.getSetting('pdf-logo'),'');
  const next = await j(await submit({...contacts,telegram:undefined,email:'test@example.com'}));
  assert.equal(next.status,201);
  for (let i=0; i<150 && db.getOrder(next.body.orderId)?.telegram !== 'sent'; i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(db.getOrder(next.body.orderId)?.telegram,'sent');
  assert.equal(photos.length,2);
  assert.equal(sent.length,3);
  const fallbackPhoto=await loadImage(Buffer.from(await (photos[1].get('photo') as File).arrayBuffer()));
  const fallbackCtx=createCanvas(1440,880).getContext('2d');fallbackCtx.drawImage(fallbackPhoto,0,0);
  const fallbackHeader=fallbackCtx.getImageData(1000,18,400,70).data;
  assert.ok(!fallbackHeader.some((r,i)=>i%4===0&&r>220&&fallbackHeader[i+1]<40&&fallbackHeader[i+2]>220));
  assert.ok(fallbackHeader.some((r,i)=>i%4===0&&r<80&&fallbackHeader[i+1]<80&&fallbackHeader[i+2]<100),'Резервная текстовая подпись есть');
  const fallback = JSON.parse(String(sent[2].get('media')))[0];
  assert.ok(fallback.caption.includes('Почта · <code>test@example.com</code>'));
  assert.equal(fallback.caption,photos[1].get('caption'));
  assert.equal(fallback.parse_mode,'HTML');
  assert.equal((await j(await put({...prefs,account:'other_user'}))).body.connected,false);
  assert.equal((await j(await fetch(settings,{method:'DELETE',headers:admin}))).body.hasToken,false);
});

test('e2e: перебор токена блокируется', async (t) => {
  const { base, close } = startServer();
  t.after(close);
  for (let i = 0; i < 10; i++) assert.equal((await fetch(`${base}/api/admin/check`, { headers: { 'x-admin-token': 'wrong' } })).status, 401);
  assert.equal((await fetch(`${base}/api/admin/check`, { headers: admin })).status, 429);
});

test('уборка: старые неиспользуемые загрузки и проекты удаляются, заявки и их файлы остаются', async (t) => {
  const { base, close, db, housekeeping, dataDir } = startServer();
  t.after(close);
  const { product: draft } = await makePublished(base);
  const product = (await j(await fetch(`${base}/api/admin/products/${draft.id}/publish`, { method: 'POST', headers: admin }))).body;
  const front = product.pieces.find((p: any) => p.side === 'front');
  const lay = (file: string) => ({ pieceId: front.id, type: 'image', file, cx: 200, cy: 200, width: 100, height: 100, rotation: 0 });
  const [a, b, c] = [await upPng(base, 100, 100), await upPng(base, 100, 100), await upPng(base, 100, 100)];
  const mk = async (file: string) => (await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ productId: product.id, layers: [lay(file)] }) }))).body.project.id;
  const keepProject = await mk(a.body.file);
  const orderedProject = await mk(b.body.file);
  await fetch(`${base}/api/projects/${orderedProject}/order`, { method: 'POST', headers: JSON_H, body: JSON.stringify({ name: 'Иван', phone: '+79001234567', email: 'a@b.ru' }) });
  const old = '2020-01-01T00:00:00.000Z';
  db.db.prepare('UPDATE uploads SET created_at = ?').run(old);
  db.db.prepare('UPDATE projects SET updated_at = ?').run(old);
  const r = housekeeping();
  // неоформленный проект и его файл, и сирота c — удалены; заявка и её файл целы
  assert.equal(r.projects, 1);
  assert.equal(db.getProject(keepProject), null);
  assert.notEqual(db.getProject(orderedProject), null);
  assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', c.body.file)));
  assert.ok(fs.existsSync(path.join(dataDir, 'uploads', b.body.file)));
  assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', a.body.file)) || r.uploads >= 1);
});

test('Текст: старые макеты, типографика, тариф ДТФ и экспорт из снимка заявки', async t=>{
  const {base,close,db}=startServer();
  t.after(close);
  const {product:draft}=await makePublished(base);
  const published=await j(await fetch(base+'/api/admin/products/'+draft.id+'/publish',{method:'POST',headers:admin}));
  assert.equal(published.status,200);
  const product=published.body, front=product.pieces.find((p:any)=>p.side==='front');
  const layer={pieceId:front.id,type:'text',text:'Старая надпись',color:'#000000',
    cx:front.width/2,cy:150,width:120,height:60,rotation:0};
  const body={productId:product.id,size:'M',quantity:10,layers:[layer]};
  const post=async (suffix:string,data:unknown,method='POST')=>
    j(await fetch(base+suffix,{method,headers:JSON_H,body:JSON.stringify(data)}));
  const created=await post('/api/projects',body);
  assert.equal(created.status,201);
  const old=created.body.project;
  assert.ok(!Object.hasOwn(old.layers[0],'typography'),'старый слой не должен получать новое оформление');
  const projectUrl='/api/projects/'+old.id;
  const order=async()=>{
    const r=await post(projectUrl+'/order',{name:'Иван',phone:'+79001234567'});
    assert.equal(r.status,201,JSON.stringify(r.body));
    return Number(r.body.orderId);
  };
  const print=async(id:number)=>{
    const ex=await fetch(base+'/api/admin/orders/'+id+'/export',{headers:admin});
    assert.equal(ex.status,200);
    const zip=await JSZip.loadAsync(Buffer.from(await ex.arrayBuffer()));
    const names=Object.keys(zip.files).filter(f=>f.startsWith('prints/')&&f.endsWith('.png'));
    assert.equal(names.length,1);
    const png=await zip.file(names[0])!.async('nodebuffer');
    assert.match(names[0],/_120x60mm\.png$/);
    const dpi=300/25.4;
    assert.equal(png.readUInt32BE(16),Math.round(120*dpi));
    assert.equal(png.readUInt32BE(20),Math.round(60*dpi));
    const phys=png.indexOf(Buffer.from('pHYs'));
    assert.ok(phys>0 && png.readUInt32BE(phys+4)===Math.round(300/0.0254));
    assert.ok((await PDFDocument.load(await zip.file('techcard.pdf')!.async('nodebuffer'))).getPageCount()>=3);
    return png;
  };
  const pixels=async (png:Buffer)=>{
    const img=await loadImage(png), canvas=createCanvas(img.width,img.height);
    const ctx=canvas.getContext('2d');
    ctx.drawImage(img,0,0);
    return {width:img.width,height:img.height,data:ctx.getImageData(0,0,img.width,img.height).data};
  };
  const oldOrder=await order();
  const oldPng=await print(oldOrder);
  // Старый экспорт должен сохранять прежние глифы, размер и горизонтальную подгонку.
  const baseline=createCanvas(Math.round(120*300/25.4),Math.round(60*300/25.4));
  const ctx=baseline.getContext('2d');
  ctx.setTransform(300/25.4,0,0,300/25.4,0,0);
  ctx.translate(60,30);
  ctx.font='60px "DejaVu Sans"';
  ctx.fillStyle=layer.color;
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.scale(120/ctx.measureText(layer.text).width,1);
  ctx.fillText(layer.text,0,0);
  const expected=await pixels(baseline.toBuffer('image/png'));
  const actual=await pixels(oldPng);
  assert.equal(Buffer.compare(Buffer.from(actual.data),Buffer.from(expected.data)),0,
    'старый текст должен совпадать с ранее использовавшимся алгоритмом экспорта');

  const typography={font:'serif',weight:'bold',italic:true,align:'right',lineHeight:1.35,letterSpacing:0.1};
  const text='Длинная строка\nЯ';
  const styled={...body,layers:[{...old.layers[0],text,typography}]};
  const updated=await post(projectUrl,styled,'PUT');
  assert.equal(updated.status,200,JSON.stringify(updated.body));
  assert.deepEqual(updated.body.project.layers[0].typography,typography);
  assert.equal(updated.body.project.layers[0].text,text);
  const reopened=await j(await fetch(base+projectUrl));
  assert.equal(reopened.status,200);
  assert.deepEqual(reopened.body.project.layers[0],updated.body.project.layers[0]);
  assert.deepEqual(updated.body.price,created.body.price,'новый стиль не изменяет габариты и тариф ДТФ');
  const live=await post('/api/price',styled);
  assert.equal(live.status,200);
  assert.deepEqual(live.body.price,updated.body.price);

  const styledOrder=await order();
  const snapshot=db.getOrderSnapshot(styledOrder);
  assert.deepEqual(snapshot?.project.layers[0].typography,typography);
  assert.equal(snapshot?.project.layers[0].text,text);
  const styledPng=await print(styledOrder);
  const styledPixels=await pixels(styledPng);
  const bands=[0,0];
  const row=styledPixels.width*4;
  for (let y=0;y<styledPixels.height;y++) {
    for(let x=3;x<row;x+=4) if(styledPixels.data[y*row+x]>32)
      bands[y<styledPixels.height/2?0:1]++;
  }
  assert.ok(bands.every(n=>n>100),'обе кириллические строки присутствуют в производственном PNG');
  // Выравнивание многострочной надписи меняет позицию короткой строки, но не её физический box.
  const shortLineCentroid=(r:Awaited<ReturnType<typeof pixels>>)=>{
    let sum=0,count=0;
    for(let y=Math.floor(r.height*0.6);y<r.height;y++) for(let x=0;x<r.width;x++){
      if(r.data[(y*r.width+x)*4+3]>32) { sum+=x; count++; }
    }
    assert.ok(count>100,'короткая строка видна');
    return sum/count;
  };
  const aligned=(align:'left'|'center')=>buildExport({
    product:{...product,glbUrl:undefined}, pricing:DEFAULT_PRICING,uploadsDir:db.uploadsDir,
    project:{...snapshot!.project,layers:snapshot!.project.layers.map(l=>({...l,
      typography:{...l.typography!,align}}))},
  });
  const left=await aligned('left'),center=await aligned('center');
  const leftPixels=await pixels(left.prints[0].png),centerPixels=await pixels(center.prints[0].png);
  assert.equal(leftPixels.width,styledPixels.width);
  assert.equal(centerPixels.height,styledPixels.height);
  const a=shortLineCentroid(leftPixels),b=shortLineCentroid(centerPixels),c=shortLineCentroid(styledPixels);
  assert.ok(a+styledPixels.width*0.1<b && b+styledPixels.width*0.1<c,
    'короткая строка должна сдвигаться слева направо');
  assert.ok(!styledPng.equals(oldPng));
  assert.ok(!Object.hasOwn(db.getOrderSnapshot(oldOrder)!.project.layers[0],'typography'));
  assert.ok((await print(oldOrder)).equals(oldPng),'изменение макета не должно менять экспорт старой заявки');

  // Произвольные семейства, стили и значения вне допуска не проходят в сохранённый слой.
  const invalid=await post(projectUrl,{...styled,layers:[{...styled.layers[0],typography:{
    font:'../../evil.ttf',weight:'weird',italic:'true',align:'justify',lineHeight:999,letterSpacing:-5,
    arbitrary:'not persisted',
  }}]},'PUT');
  assert.equal(invalid.status,200,JSON.stringify(invalid.body));
  assert.deepEqual(invalid.body.project.layers[0].typography,{
    font:'sans',weight:'normal',italic:false,align:'center',lineHeight:2,letterSpacing:0,
  });
  const badShape=await post(projectUrl,{...styled,layers:[{...styled.layers[0],typography:['sans']}]},'PUT');
  assert.equal(badShape.status,200);
  assert.ok(!Object.hasOwn(badShape.body.project.layers[0],'typography'));
  assert.deepEqual(db.getOrderSnapshot(styledOrder)?.project.layers[0].typography,typography);
});

test('Библиотека шрифтов: защита загрузки, постоянное хранение, скрытие и старые макеты', async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'labs-font-library-'));
  let current:ReturnType<typeof startServer>|null=null;
  const start=()=>{ current=startServer({dataDir}); return current; };
  const stop=()=>{ if(current){current.close();current=null;} };
  t.after(()=>{stop();fs.rmSync(dataDir,{recursive:true,force:true});});
  let base=start().base;
  const fonts='/api/admin/fonts';
  const baseHeaders={...admin,...JSON_H};
  const get=async(suffix:string,headers?:Record<string,string>)=>j(await fetch(base+suffix,{headers}));
  const request=async(suffix:string,method:string,body:unknown,headers:Record<string,string>=baseHeaders)=>
    j(await fetch(base+suffix,{method,headers,body:JSON.stringify(body)}));
  const regular=fs.readFileSync(path.join(ROOT,'server','assets','fonts','DejaVuSansMono.ttf'));
  const bold=fs.readFileSync(path.join(ROOT,'server','assets','fonts','DejaVuSansMono-Bold.ttf'));
  const form=(bytes:Buffer=regular,filename='sample.ttf',mime='font/ttf',withBold=false)=>{
    const f=new FormData();
    f.set('name','Тестовый моноширинный шрифт');
    f.set('regular',new Blob([new Uint8Array(bytes)],{type:mime}),filename);
    if(withBold) f.set('bold',new Blob([new Uint8Array(bold)],{type:'font/ttf'}),'sample-bold.ttf');
    return f;
  };
  const upload=(f:FormData,headers?:Record<string,string>)=>fetch(base+fonts,{method:'POST',headers,body:f});

  const initial=await get('/api/fonts');
  assert.equal(initial.status,200);
  assert.ok(Array.isArray(initial.body));
  const builtinIds=['sans','serif','mono','russo','lobster','rubik-mono','play'];
  for(const id of builtinIds){
    const builtin:any=initial.body.find((f:any)=>f.id===id);
    assert.ok(builtin && builtin.builtin && builtin.active,id);
    const face=builtin.faces.find((f:any)=>f.weight==='normal' && f.italic===false);
    assert.ok(face,JSON.stringify(builtin));
    const asset=await fetch(base+face.url);
    assert.equal(asset.status,200,face.url);
    assert.ok((await asset.arrayBuffer()).byteLength>1000);
  }
  assert.equal((await get(fonts)).status,401);
  assert.equal((await upload(form())).status,401);
  assert.equal((await request(fonts+'/sans','PATCH',{active:false},JSON_H)).status,401);
  const immutable=await request(fonts+'/sans','PATCH',{active:false});
  assert.equal(immutable.status,400,JSON.stringify(immutable.body));
  assert.equal((await get('/api/fonts')).body.find((f:any)=>f.id==='sans').active,true);

  // MIME/расширение не заменяют проверку содержимого настоящего TTF/OTF.
  for(const f of [
    form(Buffer.from('not a font'),'fake.ttf','font/ttf'),
    form(regular,'sample.png','image/png'),
    form(regular.subarray(0,128),'truncated.ttf','font/ttf'),
  ]){
    const bad=await upload(f,admin);
    assert.equal(bad.status,400,await bad.text());
  }
  assert.deepEqual((await get('/api/fonts')).body,initial.body,'невалидные загрузки не создают библиотечные записи');

  // Браузеры присылают разные MIME для шрифтов; реальные TTF-байты и расширение определяют тип.
  const fourFaces=form(regular,'sample.ttf','application/octet-stream',true);
  fourFaces.set('italic',new Blob([new Uint8Array(fs.readFileSync(path.join(ROOT,'server','assets','fonts','DejaVuSansMono-Oblique.ttf')))],{type:'font/ttf'}),'italic.ttf');
  fourFaces.set('boldItalic',new Blob([new Uint8Array(fs.readFileSync(path.join(ROOT,'server','assets','fonts','DejaVuSansMono-BoldOblique.ttf')))],{type:'font/ttf'}),'bold-italic.ttf');
  const created=await j(await upload(fourFaces,admin));
  assert.equal(created.status,201,JSON.stringify(created.body));
  const custom=created.body, id=custom.id;
  assert.match(id,/^custom:[0-9a-f-]{36}$/i);
  assert.equal(custom.name,'Тестовый моноширинный шрифт');
  assert.equal(custom.builtin,false);
  assert.equal(custom.active,true);
  assert.equal(custom.faces.length,4);
  assert.ok(!custom.family.includes('sample.ttf'));
  const customFace=custom.faces.find((f:any)=>f.weight==='bold' && !f.italic);
  assert.ok(customFace);
  const regularFace=custom.faces.find((f:any)=>f.weight==='normal' && !f.italic);
  assert.ok(regularFace);
  const regPath='/fonts/custom/'+id.slice('custom:'.length)+'/regular.ttf';
  assert.equal(regularFace.url,regPath);
  const readFont=async(url:string,expected:Buffer)=>{
    const r=await fetch(base+url);
    assert.equal(r.status,200,url);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(expected),url+' bytes');
  };
  await readFont(regularFace.url,regular);
  await readFont(customFace.url,bold);
  const publicCatalog=(await get('/api/fonts')).body;
  assert.deepEqual(publicCatalog.find((f:any)=>f.id===id),custom);
  assert.deepEqual((await get(fonts,admin)).body.find((f:any)=>f.id===id),custom);

  const otfBytes=fs.readFileSync(path.join(ROOT,'fixtures','Lobster-Regular.otf'));
  const otfForm=form(otfBytes,'sample.otf','font/otf');
  otfForm.set('name','Тестовый OTF');
  const otfCreated=await j(await upload(otfForm,admin));
  assert.equal(otfCreated.status,201,JSON.stringify(otfCreated.body));
  const otf=otfCreated.body,otfFace=otf.faces[0];
  assert.ok(otfFace.url.endsWith('/regular.otf'));
  await readFont(otfFace.url,otfBytes);
  const {product:draft}=await makePublished(base);
  const publish=await request('/api/admin/products/'+draft.id+'/publish','POST',{});
  assert.equal(publish.status,200);
  const product=publish.body,front=product.pieces.find((p:any)=>p.side==='front');
  const typography={font:id,weight:'bold',italic:false,align:'right',lineHeight:1.2,letterSpacing:0.03};
  const layer={pieceId:front.id,type:'text',text:'Широкая строка\nЯ',color:'#000000',
    cx:front.width/2,cy:150,width:120,height:60,rotation:0,typography};
  const body={productId:product.id,size:'M',quantity:10,layers:[layer]};
  const post=async(suffix:string,data:unknown,method='POST')=>request(suffix,method,data,JSON_H);
  const project=await post('/api/projects',body);
  assert.equal(project.status,201,JSON.stringify(project.body));
  const saved=project.body.project,projectUrl='/api/projects/'+saved.id;
  assert.deepEqual(saved.layers[0].typography,typography);
  assert.deepEqual((await get(projectUrl)).body.project.layers[0].typography,typography);
  const order=async()=>{
    const r=await post(projectUrl+'/order',{name:'Иван',phone:'+79001234567'});
    assert.equal(r.status,201,JSON.stringify(r.body));return Number(r.body.orderId);
  };
  const print=async(orderId:number)=>{
    const r=await fetch(base+'/api/admin/orders/'+orderId+'/export',{headers:admin});
    assert.equal(r.status,200);
    const zip=await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()));
    const names=Object.keys(zip.files).filter(f=>f.startsWith('prints/')&&f.endsWith('.png'));
    assert.equal(names.length,1);
    const png=await zip.file(names[0])!.async('nodebuffer');
    assert.match(names[0],/_120x60mm\.png$/);
    assert.ok((await PDFDocument.load(await zip.file('techcard.pdf')!.async('nodebuffer'))).getPageCount()>=3);
    return png;
  };
  const originalOrder=await order();
  const customPrint=await print(originalOrder);

  // У загруженного TTF реальная отрисовка не отличается от точно такого же встроенного файла,
  // и не подменяется гарнитурой по умолчанию. Габариты и ДТФ-тариф неизменны.
  const variant=async(font:string)=>{
    const update=await post(projectUrl,{...body,layers:[{...saved.layers[0],typography:{...typography,font}}]},'PUT');
    assert.equal(update.status,200,JSON.stringify(update.body));
    assert.deepEqual(update.body.price,project.body.price);
    return print(await order());
  };
  const monoPrint=await variant('mono'),sansPrint=await variant('sans'),russoPrint=await variant('russo');
  assert.ok(!russoPrint.equals(sansPrint),'новый встроенный Russo One реально применяется при экспорте');
  assert.ok(!customPrint.equals(sansPrint),'пользовательский шрифт не должен заменяться DejaVu Sans');
  assert.ok(customPrint.equals(monoPrint),'загруженный и встроенный идентичный TTF должны давать один производственный PNG');
  assert.ok(!(await variant(otf.id)).equals(sansPrint),'настоящий OTF также должен отрисовываться в производственном PNG');
  const unsupported=await post(projectUrl,{...body,layers:[{...saved.layers[0],typography:{...typography,font:otf.id,italic:true}}]},'PUT');
  assert.equal(unsupported.status,200);
  assert.deepEqual(unsupported.body.project.layers[0].typography,{...typography,font:otf.id,weight:'normal',italic:false});
  const unknown=await post(projectUrl,{...body,layers:[{...saved.layers[0],typography:{...typography,font:'custom:12345678-1234-4234-8234-123456789abc'}}]},'PUT');
  assert.equal(unknown.status,400);
  const malformed=await post(projectUrl,{...body,layers:[{...saved.layers[0],typography:{...typography,font:'../../evil.ttf'}}]},'PUT');
  assert.equal(malformed.status,200);
  assert.equal(malformed.body.project.layers[0].typography.font,'sans');

  const restored=await post(projectUrl,{...body,layers:saved.layers},'PUT');
  assert.equal(restored.status,200);
  assert.deepEqual(restored.body.project.layers[0].typography,typography);

  const renamed=await request(fonts+'/'+encodeURIComponent(id),'PATCH',{name:'Архивный шрифт',active:false});
  assert.equal(renamed.status,200,JSON.stringify(renamed.body));
  assert.deepEqual(renamed.body,{...custom,name:'Архивный шрифт',active:false});
  const hidden=(await get('/api/fonts')).body;
  assert.ok(!hidden.filter((f:any)=>f.active).some((f:any)=>f.id===id),'скрытая гарнитура недоступна для нового выбора');
  assert.equal(hidden.find((f:any)=>f.id===id).active,false,'старая гарнитура по-прежнему разрешается через каталог');
  await readFont(regularFace.url,regular);
  assert.deepEqual((await get(projectUrl)).body.project.layers[0].typography,typography);
  assert.ok((await print(originalOrder)).equals(customPrint),'скрытие и переименование не меняют производство по старой заявке');

  // Повторный запуск приложения с прежней папкой базы сохраняет каталог, файлы и ссылки макетов.
  stop(); base=start().base;
  const afterRestart=await get('/api/fonts');
  assert.equal(afterRestart.status,200);
  assert.deepEqual(afterRestart.body.find((f:any)=>f.id===id),renamed.body);
  await readFont(regularFace.url,regular);
  await readFont(customFace.url,bold);
  assert.deepEqual((await get(projectUrl)).body.project.layers[0].typography,typography);
  assert.ok((await print(originalOrder)).equals(customPrint),'после перезапуска производственный файл тот же');
  const resaved=await post(projectUrl,{...body,layers:saved.layers},'PUT');
  assert.equal(resaved.status,200);
  assert.deepEqual(resaved.body.project.layers[0].typography,typography,'старый макет со скрытой гарнитурой остаётся редактируемым');
  const reactivated=await request(fonts+'/'+encodeURIComponent(id),'PATCH',{active:true});
  assert.equal(reactivated.status,200);
  assert.equal(reactivated.body.active,true);
  assert.ok((await get('/api/fonts')).body.filter((f:any)=>f.active).some((f:any)=>f.id===id));
  await readFont(otfFace.url,otfBytes);
  const boldPath=path.join(dataDir,'fonts',id.slice('custom:'.length),'bold.ttf');
  const backupPath=boldPath+'.test-backup';
  // Потеря или повреждение файла в старой заявке не должны приводить к печати заменяющим шрифтом.
  fs.renameSync(boldPath,backupPath);
  try {
    const exportUrl=base+'/api/admin/orders/'+originalOrder+'/export';
    assert.equal((await fetch(base+customFace.url)).status,404);
    const missing=await fetch(exportUrl,{headers:admin});
    assert.ok(!missing.ok,'при отсутствии файла нельзя подменять шрифт');
    fs.writeFileSync(boldPath,Buffer.from('corrupt'));
    assert.equal((await fetch(base+customFace.url)).status,404);
    const corrupt=await fetch(exportUrl,{headers:admin});
    assert.ok(!corrupt.ok,'при повреждении файла нельзя подменять шрифт');
  } finally {
    fs.rmSync(boldPath,{force:true});
    fs.renameSync(backupPath,boldPath);
  }
  assert.ok((await print(originalOrder)).equals(customPrint),'восстановленный файл возвращает прежний экспорт');
});


test('Палитры поставщика: безопасный импорт, область варианта, точный цвет и снимок заявки',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'labs-synthetic-palettes-'));
  let current:ReturnType<typeof createApp>|undefined;
  let server:http.Server|undefined;
  async function start(){
    current=createApp({dataDir,adminToken:TOKEN});
    server=current.app.listen(0,'127.0.0.1');
    await new Promise<void>(resolve=>server!.once('listening',resolve));
    return 'http://127.0.0.1:'+(server!.address() as AddressInfo).port;
  }
  async function stop(){
    if(server) await new Promise<void>(resolve=>server!.close(()=>resolve()));
    server=undefined;
    current?.close();current=undefined;
  }
  t.after(async()=>{ await stop();fs.rmSync(dataDir,{recursive:true,force:true}); });
  let base=await start();
  const url='/api/admin/supplier-palettes', publicUrl='/api/supplier-palettes';
  const baseHeaders={...admin,...JSON_H};
  const get=async(suffix:string,headers?:Record<string,string>)=>j(await fetch(base+suffix,{headers}));
  const request=async(suffix:string,method:string,body:unknown,headers:Record<string,string>=baseHeaders)=>
    j(await fetch(base+suffix,{method,headers,body:JSON.stringify(body)}));
  const post=async(suffix:string,body:unknown,method='POST')=>request(suffix,method,body,JSON_H);

  const fakeRows=[
    fakeColorExpertRecord('TEST-GRAY',25), fakeColorExpertRecord('TEST-WHITE',100,false),
    fakeColorExpertRecord('TEST-BLACK',0),
  ];
  const form=(bytes=fakeColorExpert(fakeRows),name='Палитра A (тест)',supplier='Поставщик A (тест)',filename='synthetic.colors')=>{
    const f=new FormData();
    f.set('name',name);f.set('supplier',supplier);
    f.set('file',new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'}),filename);
    return f;
  };
  const upload=(f:FormData,headers?:Record<string,string>)=>fetch(base+url,{method:'POST',headers,body:f}).then(j);
  assert.equal((await get(url)).status,401);
  assert.equal((await upload(form())).status,401);
  assert.deepEqual((await get(url,admin)).body,[]);
  for(const file of [
    Buffer.from('not base64\n1'),fakeColorExpert(fakeRows,'2'),fakeColorExpert({colors:fakeRows}),
    fakeColorExpert([]),
    fakeColorExpert([fakeRows[0],{...fakeRows[1],name:'test-gray'}]),
    fakeColorExpert([{...fakeRows[0],lab_data_l:101}]),
    fakeColorExpert([{...fakeRows[0],spectral_info:'not json'}]),
    fakeColorExpert([fakeColorExpertRecord('TEST-INVALID',201)]),
    fakeColorExpert([{...fakeRows[0],spectral_info:JSON.stringify({...JSON.parse(fakeRows[0].spectral_info),spectral_data:[25]})}]),
    fakeColorExpert([{...fakeRows[0],spectral_info:JSON.stringify({...JSON.parse(fakeRows[0].spectral_info),lab_only:true})}]),
    fakeColorExpert([{...fakeRows[0],spectral_info:JSON.stringify({...JSON.parse(fakeRows[0].spectral_info),spectral_data:[9,0,0,0,...Array(31).fill(25),...Array(8).fill(0)]})}]),
  ]){
    const invalid=await upload(form(file),admin);
    assert.equal(invalid.status,400,JSON.stringify(invalid.body));
  }
  assert.equal((await upload(form(fakeColorExpert(fakeRows),'Тест','Тест','synthetic.txt'),admin)).status,400);
  assert.deepEqual((await get(url,admin)).body,[],'невалидный импорт не должен создавать палитру');

  const created=await upload(form(),admin);
  assert.equal(created.status,201,JSON.stringify(created.body));
  const palette=created.body,id=palette.id;
  assert.equal(palette.colorCount,3);
  assert.equal(palette.active,true);
  assert.deepEqual(palette.scope,[]);
  assert.equal((await get(url+'/'+id)).status,401);
  assert.equal((await request(url+'/'+id,'PATCH',{active:false},JSON_H)).status,401);
  const created2=await upload(form(fakeColorExpert([fakeColorExpertRecord('TEST-SECOND',60)]),'Палитра B (тест)','Поставщик B (тест)'),admin);
  assert.equal(created2.status,201,JSON.stringify(created2.body));
  assert.equal((await get(url,admin)).body.length,2);

  const {product:draft}=await makePublished(base);
  const options=[
    {id:'thin-test',name:'Лёгкая (тест)',properties:[],colors:[{name:'Белый',hex:'#ffffff'}],sewingMinimum:10,rates:[400,350,300,250]},
    {id:'heavy-test',name:'Плотная (тест)',properties:[],colors:[{name:'Синий',hex:'#abcdef'}],sewingMinimum:30,rates:[600,550,500,450]},
  ];
  const edit='/api/admin/products/'+draft.id;
  assert.equal((await request(edit,'PUT',{options})).status,200);
  const pub=await request(edit+'/publish','POST',{});
  assert.equal(pub.status,200,JSON.stringify(pub.body));const product=pub.body;
  const front=product.pieces.find((p:any)=>p.side==='front');
  const scopeQuery=(option:string,productId=product.id)=>'?productId='+encodeURIComponent(productId)+'&optionId='+encodeURIComponent(option);
  const thin=scopeQuery('thin-test'),heavy=scopeQuery('heavy-test');

  // До запроса палитры список изделий и карточка не содержат цветов поставщика.
  for(const r of [await get('/api/products'),await get('/api/products/'+product.id)]){
    assert.equal(r.status,200);
    assert.ok(!JSON.stringify(r.body).includes('TEST-GRAY'));
    assert.ok(!JSON.stringify(r.body).includes('spectral_info'));
  }
  const query=(suffix='',q=heavy)=>get(publicUrl+suffix+q);
  const all=await query();
  assert.equal(all.status,200);
  assert.deepEqual(new Set(all.body.map((p:any)=>p.id)),new Set([id,created2.body.id]));
  for(const summary of all.body){
    assert.deepEqual(Object.keys(summary).sort(),['colorCount','id','name','supplier']);
  }
  const adminDetail=await get(url+'/'+id,admin);
  assert.equal(adminDetail.status,200);
  const detail=await query('/'+id);
  assert.equal(detail.status,200);
  assert.equal(detail.body.name,palette.name);
  assert.equal(detail.body.supplier,palette.supplier);
  assert.equal(detail.body.colors.length,3);
  const rgb=Object.fromEntries(detail.body.colors.map((c:any)=>[c.code,c.hex.toLowerCase()]));
  assert.deepEqual(rgb,{'TEST-GRAY':'#898989','TEST-WHITE':'#ffffff','TEST-BLACK':'#000000'});
  for(const r of [detail.body,adminDetail.body]) for(const color of r.colors){
    assert.deepEqual(Object.keys(color).sort(),['code','hex','id'],'публичный каталог не возвращает LAB/спектральные измерения');
  }

  // Один HEX складского цвета и образца поставщика не гарантирует совпадение физической ткани.
  const white=detail.body.colors.find((c:any)=>c.code==='TEST-WHITE');
  const whiteBody={productId:product.id,optionId:'thin-test',size:'M',quantity:5,color:'#ffffff',
    layers:[{pieceId:front.id,type:'text',text:'Merch',color:'#112233',cx:front.width/2,cy:150,width:120,height:60}]};
  const stock=await post('/api/projects',whiteBody);
  assert.equal(stock.status,201);
  const supplierWhite=await post('/api/projects',{...whiteBody,supplierColor:{paletteId:id,colorId:white.id}});
  assert.equal(supplierWhite.status,201);
  assert.deepEqual(supplierWhite.body.price,stock.body.price);
  const placeWhite=async(projectId:string)=>{
    const r=await post('/api/projects/'+projectId+'/order',{name:'Иван',phone:'+79001234567'});
    assert.equal(r.status,201,JSON.stringify(r.body));
    return (await get('/api/admin/orders/'+r.body.orderId,admin)).body;
  };
  const stockOrder=await placeWhite(stock.body.project.id),supplierOrder=await placeWhite(supplierWhite.body.project.id);
  assert.equal(stockOrder.color,'#ffffff');
  assert.equal(supplierOrder.color,'#ffffff');
  assert.equal(stockOrder.madeToOrder,false);
  assert.equal(supplierOrder.madeToOrder,true);
  assert.equal(supplierOrder.sewingMinimum,10);
  assert.equal(supplierOrder.needsApproval,true);
  assert.equal((await get(publicUrl)).status,400);
  assert.equal((await query('',scopeQuery('missing'))).status,400);
  assert.equal((await query('',scopeQuery('heavy-test','missing'))).status,404);
  const scopeAllVariants=await request(url+'/'+created2.body.id,'PATCH',{scope:[{productId:product.id}]});
  assert.equal(scopeAllVariants.status,200);
  assert.ok((await query('',thin)).body.some((p:any)=>p.id===created2.body.id));
  assert.ok((await query('',heavy)).body.some((p:any)=>p.id===created2.body.id));
  const invalidScope=await request(url+'/'+id,'PATCH',{scope:[{productId:product.id,optionId:'missing'}]});
  assert.equal(invalidScope.status,400);
  const scoped=await request(url+'/'+id,'PATCH',{scope:[{productId:product.id,optionId:'heavy-test'}]});
  assert.equal(scoped.status,200,JSON.stringify(scoped.body));
  assert.deepEqual(scoped.body.scope,[{productId:product.id,optionId:'heavy-test'}]);
  assert.ok(!(await query('',thin)).body.some((p:any)=>p.id===id));
  assert.ok((await query('',heavy)).body.some((p:any)=>p.id===id));
  assert.equal((await query('/'+id,thin)).status,404);
  assert.equal((await query('/'+id,heavy)).status,200);

  const gray:any=detail.body.colors.find((c:any)=>c.code==='TEST-GRAY');
  const canonical={paletteId:id,colorId:gray.id,supplier:palette.supplier,paletteName:palette.name,code:gray.code,hex:gray.hex.toLowerCase()};
  const layers=[{pieceId:front.id,type:'text',text:'Merch',color:'#ffffff',cx:front.width/2,cy:150,width:120,height:60}];
  const plain={productId:product.id,optionId:'heavy-test',size:'M',quantity:10,color:canonical.hex,layers};
  const picked={...plain,color:canonical.hex.toUpperCase(),supplierColor:{...canonical,supplier:'spoof',paletteName:'spoof',code:'spoof'}};
  const baseline=await post('/api/price',plain);
  assert.equal(baseline.status,200);
  assert.equal(baseline.body.price.garmentTotal,6000);
  assert.equal((await post('/api/projects',{...picked,color:'#ff0000'})).status,400);
  assert.equal((await post('/api/projects',{...picked,supplierColor:{...canonical,colorId:'unknown'}})).status,400);
  assert.equal((await post('/api/projects',{...picked,optionId:'thin-test'})).status,400);

  const saved=await post('/api/projects',picked);
  assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.equal(saved.body.project.color,canonical.hex);
  assert.deepEqual(saved.body.project.supplierColor,canonical,'сервер сохраняет достоверные данные поставщика, а не подпись клиента');
  assert.deepEqual(saved.body.price,baseline.body.price,'цвет поставщика не меняет расчёт ДТФ/изделия');
  const projectUrl='/api/projects/'+saved.body.project.id;
  assert.deepEqual((await get(projectUrl)).body.project.supplierColor,canonical);
  const order=async()=>{
    const r=await post(projectUrl+'/order',{name:'Иван',phone:'+79001234567'});
    assert.equal(r.status,201,JSON.stringify(r.body));return Number(r.body.orderId);
  };
  const orderId=await order();
  assert.deepEqual(current!.db.getOrderSnapshot(orderId)?.project.supplierColor,canonical);
  const orderInfo=await get('/api/admin/orders/'+orderId,admin);
  assert.equal(orderInfo.status,200);
  assert.deepEqual(orderInfo.body.supplierColor,canonical);
  assert.match(orderInfo.body.colorName,/TEST-GRAY/);
  assert.match(orderCaption(orderInfo.body),/TEST-GRAY/);
  const pdf=await fetch(base+'/api/admin/orders/'+orderId+'/export?format=pdf',{headers:admin});
  assert.equal(pdf.status,200);
  assert.ok((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()>=3);

  // Скрытие и переименование библиотеки не должны изменять старые проекты и производственный снимок.
  const hidden=await request(url+'/'+id,'PATCH',{active:false,name:'Палитра A (скрытая)',supplier:'Поставщик A (новый)'});
  assert.equal(hidden.status,200,JSON.stringify(hidden.body));
  assert.ok(!(await query()).body.some((p:any)=>p.id===id));
  assert.equal((await query('/'+id)).status,404);
  assert.equal((await get(url+'/'+id,admin)).status,200);
  assert.equal((await post('/api/projects',picked)).status,400,'скрытый цвет нельзя выбрать в новом макете');
  const retained=await post(projectUrl,{...picked,layers:saved.body.project.layers},'PUT');
  assert.equal(retained.status,200,JSON.stringify(retained.body));
  assert.deepEqual(retained.body.project.supplierColor,canonical);
  assert.deepEqual(retained.body.price,baseline.body.price);
  assert.equal((await post(projectUrl,{...picked,optionId:'thin-test',layers:saved.body.project.layers},'PUT')).status,400);
  assert.deepEqual(current!.db.getOrderSnapshot(orderId)?.project.supplierColor,canonical);
  const archivedOrder=await order();
  assert.deepEqual(current!.db.getOrderSnapshot(archivedOrder)?.project.supplierColor,canonical);
  assert.equal((await fetch(base+'/api/admin/orders/'+archivedOrder+'/export?format=pdf',{headers:admin})).status,200);

  // После перезапуска существующий проект и скрытая палитра по-прежнему сохранены.
  await stop();base=await start();
  assert.deepEqual((await get(projectUrl)).body.project.supplierColor,canonical);
  assert.deepEqual(current!.db.getOrderSnapshot(orderId)?.project.supplierColor,canonical);
  assert.equal((await get(url+'/'+id,admin)).body.active,false);
  assert.equal((await query('/'+id)).status,404);

  // Правки и удаление образцов не ретушируют исходные измерения или старые проекты/заказы.
  const edited=await request(url+'/'+id+'/colors/'+gray.id,'PATCH',{code:'TEST-GRAY-EDITED',name:'Серый (тест)',hex:'#123456',description:'Новая экранная настройка'});
  assert.equal(edited.status,200,JSON.stringify(edited.body));
  assert.equal(edited.body.colors.find((c:any)=>c.id===gray.id).hex,'#123456');
  const rawMeasurements=JSON.parse(current!.db.getSetting('supplier-palette-measurements-v1:'+id)!);
  assert.equal(rawMeasurements.find((c:any)=>c.id===gray.id).hex,canonical.hex);
  assert.deepEqual(rawMeasurements.find((c:any)=>c.id===gray.id).spectrum.values,Array(31).fill(25));
  const exported=await fetch(base+url+'/'+id+'/export?format=json',{headers:admin});
  assert.equal(exported.status,200);
  assert.match(exported.headers.get('content-disposition')??'',/attachment.*\.json/);
  const exportJson=await exported.json();
  const exportedGray=exportJson.colors.find((c:any)=>c.code==='TEST-GRAY-EDITED');
  assert.equal(exportedGray.hex,'#123456');
  assert.equal(exportedGray.measuredHex,canonical.hex);
  assert.deepEqual(exportedGray.spectrum.values,Array(31).fill(25));
  assert.equal((await request(url+'/'+id,'PATCH',{active:true})).status,200);
  const publicEdit=(await query('/'+id)).body.colors.find((c:any)=>c.id===gray.id);
  assert.deepEqual(publicEdit,{id:gray.id,code:'TEST-GRAY-EDITED',name:'Серый (тест)',hex:'#123456',description:'Новая экранная настройка'});
  const updatedSelection=await post('/api/projects',{...picked,color:'#123456'});
  assert.equal(updatedSelection.status,201,JSON.stringify(updatedSelection.body));
  assert.equal(updatedSelection.body.project.supplierColor.name,'Серый (тест)');
  assert.equal(updatedSelection.body.project.supplierColor.description,'Новая экранная настройка');
  assert.equal((await post('/api/projects',picked)).status,400);
  assert.deepEqual((await post(projectUrl,{...picked,layers:saved.body.project.layers},'PUT')).body.project.supplierColor,canonical);

  const deleteColor=await fetch(base+url+'/'+id+'/colors/'+gray.id,{method:'DELETE',headers:admin}).then(j);
  assert.equal(deleteColor.status,200);
  assert.equal(deleteColor.body.colorCount,2);
  assert.deepEqual((await post(projectUrl,{...picked,layers:saved.body.project.layers},'PUT')).body.project.supplierColor,canonical);
  const removed=await fetch(base+url+'/'+id,{method:'DELETE',headers:admin}).then(j);
  assert.equal(removed.status,200);
  assert.equal((await get(url+'/'+id,admin)).status,404);
  assert.equal((await query('/'+id)).status,404);
  assert.ok(!(await query()).body.some((p:any)=>p.id===id));
  assert.equal(current!.db.getSetting('supplier-palette-measurements-v1:'+id),null);
  assert.equal(current!.db.getSetting('supplier-palette-colors-v1:'+id),null);
  assert.deepEqual((await post(projectUrl,{...picked,layers:saved.body.project.layers},'PUT')).body.project.supplierColor,canonical);
  assert.deepEqual(current!.db.getOrderSnapshot(orderId)?.project.supplierColor,canonical);
  const afterDeleteOrder=await order();
  assert.deepEqual(current!.db.getOrderSnapshot(afterDeleteOrder)?.project.supplierColor,canonical);

  const cleared=await post(projectUrl,{...plain,layers:saved.body.project.layers},'PUT');
  assert.equal(cleared.status,200);
  assert.equal(cleared.body.project.supplierColor,undefined,'ручной picker/складской цвет очищает ссылку на поставщика');
  assert.equal(cleared.body.project.color,canonical.hex);
  assert.deepEqual(cleared.body.price,baseline.body.price);
  assert.equal((await post(projectUrl,picked,'PUT')).status,400);
  assert.deepEqual(current!.db.getOrderSnapshot(orderId)?.project.supplierColor,canonical);
});


test('Ручные палитры: CRUD цвета, защищённый экспорт, импорт и отсутствие частичной перезаписи',async t=>{
  const srv=startServer();
  t.after(()=>srv.close());
  const base=srv.base,url='/api/admin/supplier-palettes',headers={...admin,...JSON_H};
  const rq=(suffix:string,method='GET',body?:unknown,auth:Record<string,string>=headers)=>fetch(base+url+suffix,{method,headers:auth,...(body===undefined?{}:{body:JSON.stringify(body)})}).then(j);
  const imported=(id:string,bytes:Buffer,name:string)=>{const f=new FormData();f.set('file',new Blob([new Uint8Array(bytes)]),name);return fetch(base+url+'/'+id+'/import',{method:'POST',headers:admin,body:f}).then(j);};
  assert.equal((await rq('','POST',{name:'Собственная',supplier:'Тест'},JSON_H)).status,401);
  const manual=await rq('','POST',{name:'Собственная',supplier:'Тест'});
  assert.equal(manual.status,201,JSON.stringify(manual.body));
  assert.equal(manual.body.colorCount,0);
  const id=manual.body.id,path='/'+id;
  assert.deepEqual((await rq(path)).body.colors,[]);
  const {product}=await makePublished(base);
  assert.equal((await fetch(base+'/api/admin/products/'+product.id+'/publish',{method:'POST',headers:admin})).status,200);
  const target='?productId='+encodeURIComponent(product.id);
  const publicList=()=>fetch(base+'/api/supplier-palettes'+target).then(j);
  assert.ok(!(await publicList()).body.some((p:any)=>p.id===id),'пустые палитры не показываются покупателю');
  assert.equal((await fetch(base+'/api/supplier-palettes/'+id+target)).status,404);
  assert.equal((await rq(path+'/colors','POST',{name:'Ручной',hex:'#XXYYY0'})).status,400);
  const created=await rq(path+'/colors','POST',{name:'Ручной',description:'Описание\nтест',hex:'#ABCDEF'});
  assert.equal(created.status,201,JSON.stringify(created.body));
  assert.equal(created.body.colorCount,1);
  assert.ok((await publicList()).body.some((p:any)=>p.id===id));
  const c=created.body.colors[0];
  assert.deepEqual(c,{id:c.id,code:'Ручной',name:'Ручной',description:'Описание\nтест',hex:'#abcdef'});
  assert.equal((await rq(path+'/colors','POST',{code:'ручной',hex:'#ffff00'})).status,400);
  assert.equal((await rq(path+'/colors/'+c.id,'PATCH',{description:'a'.repeat(501)})).status,400);
  const updated=await rq(path+'/colors/'+c.id,'PATCH',{name:'',description:'',hex:'#000000'});
  assert.deepEqual(updated.body.colors,[{id:c.id,code:'Ручной',hex:'#000000'}]);
  assert.equal((await rq(path+'/colors/'+c.id,'PATCH',{code:'x',hex:'#000000',lab:{}})).status,400);
  assert.equal((await rq(path+'/colors/'+c.id,'DELETE',undefined,{})).status,401);
  const rows=[fakeColorExpertRecord('OTHER',25),fakeColorExpertRecord('РУЧНОЙ',100)];
  const dup=await imported(id,fakeColorExpert(rows),'sample.colors');
  assert.equal(dup.status,400);
  assert.equal((await rq(path)).body.colorCount,1,'проверка дубликатов до записи');
  const good=await imported(id,fakeColorExpert([rows[0]]),'sample.colors');
  assert.equal(good.status,200,JSON.stringify(good.body));
  assert.equal(good.body.colorCount,2);
  assert.equal((await rq(path+'/export?format=json','GET',undefined,{})).status,401);
  assert.equal((await rq(path+'/export?format=invalid')).status,400);
  assert.equal((await rq(path+'/export?format=json&format=csv')).status,400);
  for(const format of ['json','csv','xls']){
    const exportRes=await fetch(base+url+path+'/export?format='+format,{headers:admin});
    assert.equal(exportRes.status,200);
    assert.ok(exportRes.headers.get('content-disposition')?.includes('.'+format));
    const exportBytes=Buffer.from(await exportRes.arrayBuffer());
    const fresh=await rq('','POST',{name:'Копия '+format,supplier:'Тест'});
    assert.equal(fresh.status,201);
    const copy=await imported(fresh.body.id,exportBytes,'palette.'+format);
    assert.equal(copy.status,200,JSON.stringify(copy.body));
    assert.equal(copy.body.colorCount,2);
    assert.deepEqual(copy.body.colors.map(({id,...color}:any)=>color),good.body.colors.map(({id,...color}:any)=>color));
    const original=JSON.parse(srv.db.getSetting('supplier-palette-measurements-v1:'+fresh.body.id)!);
    assert.deepEqual(original[0].spectrum.values,Array(31).fill(25));
  }
  const after=await rq(path+'/colors/'+c.id,'DELETE');
  assert.equal(after.status,200);
  assert.equal(after.body.colorCount,1);
  assert.equal((await rq(path,'DELETE')).status,200);
  assert.equal((await rq(path)).status,404);
  assert.equal((await rq(path+'/export?format=json')).status,404);
});

// Сервер фиксирует отступ именно на момент оформления заявки, а не при последующем экспорте.
test('Безопасная зона: защита от устаревшей настройки и неизменный снимок заявки',async t=>{
  const {base,db,close}=startServer();
  t.after(close);
  const {product:draft}=await makePublished(base);
  const product=(await j(await fetch(base+'/api/admin/products/'+draft.id+'/publish',{method:'POST',headers:admin}))).body;
  const front=product.pieces.find((p:any)=>p.side==='front');
  const settings=async (safeMarginMm:number)=>{
    const cfg=await fetch(base+'/api/branding').then(r=>r.json());
    const res=await fetch(base+'/api/admin/print-safe-zone',{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({
      safeMarginMm,safeZoneColor:cfg.safeZoneColor,safeZoneMessage:cfg.safeZoneMessage,safeZoneSeconds:cfg.safeZoneSeconds
    })});
    assert.equal(res.status,200);
  };
  await settings(12);
  const body={productId:product.id,size:'M',quantity:5,color:'#ffffff',layers:[
    {pieceId:front.id,type:'text',text:'Merch',color:'#112233',cx:30,cy:350,width:40,height:30}
  ]};
  const created=await j(await fetch(base+'/api/projects',{method:'POST',headers:JSON_H,body:JSON.stringify(body)}));
  assert.equal(created.status,201);
  const url=base+'/api/projects/'+created.body.project.id+'/order';
  const order=(safeMarginMm?:number)=>fetch(url,{method:'POST',headers:JSON_H,body:JSON.stringify({
    name:'Иван',phone:'+79001234567',safeMarginMm
  })}).then(j);
  assert.equal((await order(10)).status,409);
  const first=await order(12);
  assert.equal(first.status,201,JSON.stringify(first.body));
  assert.equal(db.getOrderSnapshot(first.body.orderId)?.project.safeMarginMm,12);
  await settings(20);
  assert.equal(db.getOrderSnapshot(first.body.orderId)?.project.safeMarginMm,12);
  const oldClient=await order();
  assert.equal(oldClient.status,201,JSON.stringify(oldClient.body));
  assert.equal(db.getOrderSnapshot(oldClient.body.orderId)?.project.safeMarginMm,20);
  // Фактические габариты могут уменьшиться из-за нового отступа, но этот пример остаётся A6.
  assert.equal(oldClient.body.price.total,first.body.price.total);
  assert.equal(oldClient.body.price.lines[0].format,first.body.price.lines[0].format);
});

test('ДТФ: живая группировка, снимок тарифа и производственные файлы согласованы', async t=>{
  const {base,db,close}=startServer();
  t.after(close);
  const {product:draft}=await makePublished(base);
  const product=(await j(await fetch(base+'/api/admin/products/'+draft.id+'/publish',{method:'POST',headers:admin}))).body;
  const front=product.pieces.find((p:any)=>p.side==='front');
  const back=product.pieces.find((p:any)=>p.side==='back');
  const uploaded=await upPng(base);
  assert.equal(uploaded.status,200);
  const body={productId:product.id,size:'M',quantity:1,color:'#ffffff',layers:[
    {id:'image1',pieceId:front.id,type:'image',file:uploaded.body.file,cx:105,cy:430,width:200,height:300},
    {id:'text2',pieceId:front.id,type:'text',text:'Merch',color:'#112233',cx:315,cy:430,width:200,height:300}
  ]};
  const request=async (route:string,data:unknown,method='POST',headers:Record<string,string>=JSON_H)=>j(await fetch(base+route,{method,headers,body:JSON.stringify(data)}));
  const live=await request('/api/price',{...body,safeMarginMm:999});
  assert.equal(live.status,200,JSON.stringify(live.body));
  assert.equal(live.body.price.printTotal,540);
  assert.equal(live.body.price.lines.length,1);
  assert.equal(live.body.price.lines[0].format,'A3');
  assert.equal(live.body.price.lines[0].members.length,2);
  assert.deepEqual(live.body.dtfGroups[0].layerIds,['image1','text2']);
  const separated=await request('/api/price',{...body,layers:[body.layers[0],{...body.layers[1],pieceId:back.id}]});
  assert.equal(separated.body.price.printTotal,860);
  assert.equal(separated.body.dtfGroups.length,2);
  const created=await request('/api/projects',body);
  assert.equal(created.status,201);
  assert.deepEqual(created.body.price,live.body.price);
  assert.deepEqual(created.body.dtfGroups,live.body.dtfGroups);
  const route='/api/projects/'+created.body.project.id;
  const order=await request(route+'/order',{name:'Иван',phone:'+79001234567',safeMarginMm:10});
  assert.equal(order.status,201,JSON.stringify(order.body));
  assert.deepEqual(order.body.price,live.body.price);
  const snap=db.getOrderSnapshot(order.body.orderId)!;
  assert.deepEqual(snap.price.dtfGroups,live.body.dtfGroups);
  const exportUrl=base+'/api/admin/orders/'+order.body.orderId+'/export';
  const getZip=async()=>{
    const res=await fetch(exportUrl,{headers:admin});
    assert.equal(res.status,200,await (res.status===200 ? Promise.resolve('') : res.text()));
    return JSZip.loadAsync(await res.arrayBuffer());
  };
  const zip=await getZip(), prod=zip.file(/^prints\/.+\.png$/), originals=zip.file(/^originals\/layers\/.+\.png$/);
  assert.equal(prod.length,1);
  assert.equal(originals.length,2);
  assert.ok(zip.file('originals/uploads/'+uploaded.body.file));
  const print=await prod[0].async('nodebuffer');
  assert.equal(print.readUInt32BE(print.indexOf(Buffer.from('pHYs'))+4),11811);
  const before=await PDFDocument.load(await zip.file('techcard.pdf')!.async('uint8array'));
  assert.equal(before.getPageCount(),3);
  const pricing=db.getPricing();
  db.setPricing({...pricing,dtf:{...pricing.dtf!,A3:pricing.dtf!.A3.map(()=>1000),max:pricing.dtf!.max.map(()=>1100)}});
  const changed=await request('/api/price',body);
  assert.equal(changed.body.price.printTotal,860);
  assert.equal(changed.body.dtfGroups.length,2);
  const read=await j(await fetch(base+route));
  assert.deepEqual(read.body.price,changed.body.price);
  const after=await getZip();
  assert.equal(after.file(/^prints\/.+\.png$/).length,1);
  assert.deepEqual(await after.file(prod[0].name)!.async('nodebuffer'),print);
  assert.deepEqual(db.getOrderSnapshot(order.body.orderId),snap);
});


test('Telegram: защищённая ссылка без входа, частичная доставка, повтор, срок и удаление',async t=>{
  const docs:string[]=[],messages:Array<Record<string,any>>=[];
  let photos=0,albums=0;
  let rejectZip=true;
  const telegramFetch:typeof fetch=async(url,opts)=>{
    const method=String(url).split('/').pop();
    if(method==='getMe')return Response.json({ok:true,result:{username:'Example_bot'}});
    if(method==='getUpdates')return Response.json({ok:true,result:[{message:{text:'/start',chat:{id:123456,type:'private'},from:{id:123456,username:'owner_test',is_bot:false}}}]});
    if(method==='sendMessage'){
      messages.push(JSON.parse(String(opts?.body)));
      return Response.json({ok:true,result:{message_id:123+messages.length}});
    }
    if(method==='sendPhoto'){photos++;return Response.json({ok:true,result:{message_id:99}});}
    // 413 can also arrive as a non-JSON upstream response.
    if(method==='sendMediaGroup'){albums++;return new Response('too large',{status:413});}
    if(method==='sendDocument'){
      const form=opts?.body as FormData;
      assert.ok(form instanceof FormData);
      const file=form.get('document') as File;
      docs.push(file.type);
      if(file.type==='application/zip'&&rejectZip)return Response.json({ok:false,error_code:413},{status:413});
      return Response.json({ok:true,result:{message_id:115}});
    }
    assert.fail('Unexpected outbound method');
  };
  const {base,db,close,housekeeping}=startServer({telegramFetch,publicUrl:'https://example.test/'});
  t.after(close);
  const settings=base+'/api/admin/telegram';
  const token='123456:'+ 'X'.repeat(35);
  assert.equal((await fetch(settings,{method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({bot:'@example_bot',account:'owner_test',token})})).status,200);
  assert.equal((await fetch(settings+'/test',{method:'POST',headers:admin})).status,200);
  const {product:draft}=await makePublished(base);
  const product=(await j(await fetch(base+'/api/admin/products/'+draft.id+'/publish',{method:'POST',headers:admin}))).body;
  const layers=[{type:'text',text:'LINK TEST',pieceId:product.pieces.find((piece:any)=>piece.side==='front').id,cx:200,cy:200,width:80,height:20}];
  const project=(await j(await fetch(base+'/api/projects',{method:'POST',headers:JSON_H,body:JSON.stringify({productId:product.id,layers})}))).body.project;
  const response=await j(await fetch(base+'/api/projects/'+project.id+'/order',{method:'POST',headers:JSON_H,body:JSON.stringify({name:'Тест',phone:'89001234567',comment:''})}));
  assert.equal(response.status,201,JSON.stringify(response.body));
  const id=response.body.orderId;
  for(let n=0;n<150&&!['linked','failed'].includes(db.getOrder(id)?.telegram??'');n++)await new Promise(r=>setTimeout(r,50));
  assert.equal(db.getOrder(id)?.telegram,'linked',db.getOrder(id)?.telegramError);
  assert.equal(photos,1);assert.equal(albums,1);
  assert.deepEqual(docs,['application/pdf','application/zip']);
  const message=messages.at(-1)!;
  assert.equal(message.link_preview_options.is_disabled,true);
  const match=String(message.text).match(/https:\/\/example\.test\/download-order#([A-Za-z0-9_-]{43})/);
  assert.ok(match);
  const cap=match[1];
  assert.ok(!message.text.includes(token)&&!message.text.includes(TOKEN));
  assert.deepEqual(db.resolveOrderDownload(cap),{orderId:id,format:'zip'});
  const stored=db.db.prepare('SELECT * FROM order_download_links').all();
  assert.equal(stored.length,1);assert.ok(!JSON.stringify(stored).includes(cap));
  const adminOrder=await fetch(base+'/api/admin/orders/'+id,{headers:admin});
  assert.ok(!(await adminOrder.text()).includes(cap));
  const html=await fetch(base+'/download-order');
  assert.equal(html.status,200);assert.match(html.headers.get('cache-control')!,/no-store/);
  assert.match(html.headers.get('x-robots-tag')!,/noindex/);
  assert.equal(html.headers.get('referrer-policy'),'no-referrer');
  assert.match(await html.text(),/action="\/api\/order-download"/);
  assert.match(html.headers.get('content-security-policy')!,/default-src 'none'.*style-src 'self'.*connect-src 'self'/);
  const css=await fetch(base+'/download-order.css');
  assert.equal(css.status,200);assert.match(css.headers.get('cache-control')!,/no-store/);
  assert.match(await css.text(),/archive-mode/);
  const js=await fetch(base+'/download-order.js');
  assert.match(await js.text(),/location.hash[\s\S]*requestSubmit/);
  const archivePost=(which:string,body:Record<string,string>)=>fetch(base+'/api/order-download/'+which,{method:'POST',body:new URLSearchParams(body)});
  const meta=await archivePost('metadata',{token:cap});
  assert.equal(meta.status,200);assert.match(meta.headers.get('cache-control')!,/no-store/);
  const info=await meta.json();
  assert.deepEqual(Object.keys(info).sort(),['expiresAt','filename','format']);
  assert.equal(info.format,'zip');assert.match(info.filename,/\.zip$/);
  assert.ok(info.expiresAt>Date.now()&&info.expiresAt<=Date.now()+7*86400_000);
  assert.ok(!JSON.stringify(info).includes(cap)&&!JSON.stringify(info).includes('89001234567'));
  assert.equal((await archivePost('metadata',{token:'a'.repeat(43)})).status,404);
  assert.equal((await archivePost('metadata',{token:cap,format:'pdf'})).status,404);
  assert.equal((await fetch(base+'/api/order-download/metadata')).status,404);
  const browsed=await archivePost('browse',{token:cap});
  assert.equal(browsed.status,200,await (browsed.status===200?Promise.resolve(''):browsed.text()));
  const listing=await browsed.json();
  assert.match(listing.revision,/^[a-f0-9]{64}$/);
  assert.ok(listing.size>0);
  assert.ok(listing.items.some((x:any)=>x.kind==='folder'&&x.path==='prints'));
  const listedFile=listing.items.find((x:any)=>x.kind==='file'&&x.path.startsWith('prints/'));
  assert.ok(listedFile&&listedFile.size>0);
  assert.equal((await archivePost('file',{token:cap,revision:listing.revision,entry:'../secret.txt'})).status,404);
  assert.equal((await archivePost('file',{token:cap,revision:listing.revision,entry:'/etc/passwd'})).status,404);
  assert.equal((await archivePost('file',{token:cap,revision:listing.revision,entry:'prints\\test.png'})).status,404);
  assert.equal((await archivePost('file',{token:cap,revision:listing.revision,entry:'prints'})).status,404);
  assert.equal((await archivePost('file',{token:cap,revision:'a'.repeat(64),entry:listedFile.path})).status,409);
  assert.equal((await archivePost('file',{token:'a'.repeat(43),revision:listing.revision,entry:listedFile.path})).status,404);
  const exactZip=await archivePost('archive',{token:cap,revision:listing.revision});
  assert.equal(exactZip.status,200);
  const exactArchiveBytes=Buffer.from(await exactZip.arrayBuffer());
  assert.equal(exactArchiveBytes.length,listing.size);
  const exactArchive=await JSZip.loadAsync(exactArchiveBytes);
  const selected=await archivePost('file',{token:cap,revision:listing.revision,entry:listedFile.path});
  assert.equal(selected.status,200);assert.equal(selected.headers.get('content-type'),'application/octet-stream');
  assert.match(selected.headers.get('content-disposition')!,/attachment; filename=/);
  assert.equal(Number(selected.headers.get('content-length')),listedFile.size);
  assert.deepEqual(Buffer.from(await selected.arrayBuffer()),await exactArchive.file(listedFile.path)!.async('nodebuffer'));
  const pngPreview=await archivePost('preview',{token:cap,revision:listing.revision,entry:listedFile.path});
  assert.equal(pngPreview.status,200,await (pngPreview.status===200?Promise.resolve(''):pngPreview.text()));
  assert.equal(pngPreview.headers.get('content-type'),'image/png');
  assert.match(pngPreview.headers.get('content-disposition')!,/^attachment;/);
  assert.match(pngPreview.headers.get('cache-control')!,/no-store/);
  assert.equal(pngPreview.headers.get('x-content-type-options'),'nosniff');
  assert.deepEqual(Buffer.from(await pngPreview.arrayBuffer()),await exactArchive.file(listedFile.path)!.async('nodebuffer'));
  const pdfEntry=listing.items.find((item:any)=>item.kind==='file'&&item.path.endsWith('.pdf'));
  assert.ok(pdfEntry);
  const pdfPreview=await archivePost('preview',{token:cap,revision:listing.revision,entry:pdfEntry.path});
  assert.equal(pdfPreview.status,200);
  assert.equal(pdfPreview.headers.get('content-type'),'application/pdf');
  const pdfPreviewBytes=Buffer.from(await pdfPreview.arrayBuffer());
  assert.deepEqual(pdfPreviewBytes,await exactArchive.file(pdfEntry.path)!.async('nodebuffer'));
  assert.ok((await PDFDocument.load(pdfPreviewBytes)).getPageCount()>0);
  assert.equal((await archivePost('preview',{token:cap,revision:listing.revision,entry:'../secret.txt'})).status,404);
  assert.equal((await archivePost('preview',{token:cap,revision:'a'.repeat(64),entry:listedFile.path})).status,409);
  assert.equal((await archivePost('preview',{token:'a'.repeat(43),revision:listing.revision,entry:listedFile.path})).status,404);
  assert.equal((await archivePost('preview',{token:cap,revision:listing.revision,entry:'prints'})).status,404);
  const download=(cap:string,extra?:string)=>fetch(base+'/api/order-download',{method:'POST',body:new URLSearchParams(extra?{token:cap,format:extra}:{token:cap})});
  assert.equal((await fetch(base+'/api/order-download?token='+cap)).status,404);
  assert.equal((await fetch(base+'/api/admin/orders/'+id+'/export')).status,401);
  assert.equal((await download('a'.repeat(43))).status,404);
  assert.equal((await download(cap,'pdf')).status,404);
  const expired=db.issueOrderDownload(id,'pdf',0);
  assert.equal((await download(expired)).status,404);
  const zip=await download(cap);
  assert.equal(zip.status,200,await (zip.status===200?Promise.resolve(''):zip.text()));
  assert.equal(zip.headers.get('content-type'),'application/zip');
  assert.match(zip.headers.get('content-disposition')!,/\.zip"$/);
  assert.match(zip.headers.get('cache-control')!,/no-store/);
  const zipBytes=Buffer.from(await zip.arrayBuffer());
  assert.deepEqual(zipBytes,exactArchiveBytes);
  const archive=await JSZip.loadAsync(zipBytes);
  assert.ok(Object.keys(archive.files).some(name=>name.endsWith('.pdf')));
  const pdfCap=db.issueOrderDownload(id,'pdf');
  assert.equal((await archivePost('metadata',{token:pdfCap})).status,200);
  assert.equal((await archivePost('browse',{token:pdfCap})).status,404);
  assert.equal((await archivePost('archive',{token:pdfCap,revision:listing.revision})).status,404);
  assert.equal((await archivePost('file',{token:pdfCap,revision:listing.revision,entry:listedFile.path})).status,404);
  assert.equal((await archivePost('preview',{token:pdfCap,revision:listing.revision,entry:listedFile.path})).status,404);
  const directPreview=await archivePost('document-preview',{token:pdfCap});
  assert.equal(directPreview.status,200);assert.equal(directPreview.headers.get('content-type'),'application/pdf');
  assert.ok((await PDFDocument.load(await directPreview.arrayBuffer())).getPageCount()>0);
  assert.equal((await archivePost('document-preview',{token:cap})).status,404);
  assert.equal((await archivePost('browse',{token:expired})).status,404);
  assert.equal((await archivePost('metadata',{token:expired})).status,404);
  const expiredZip=db.issueOrderDownload(id,'zip',0);
  assert.equal((await archivePost('archive',{token:expiredZip,revision:listing.revision})).status,404);
  assert.equal((await archivePost('file',{token:expiredZip,revision:listing.revision,entry:listedFile.path})).status,404);
  assert.equal((await archivePost('preview',{token:expiredZip,revision:listing.revision,entry:listedFile.path})).status,404);
  const otherOrder=db.insertOrder('synthetic-other-order',{name:'Другой тест',phone:'+70000000000',comment:''} as any,db.getStoredOrderSnapshot(id)!,new Date().toISOString());
  const otherZip=db.issueOrderDownload(otherOrder,'zip');
  assert.equal((await archivePost('archive',{token:otherZip,revision:listing.revision})).status,409);
  assert.equal((await archivePost('file',{token:otherZip,revision:listing.revision,entry:listedFile.path})).status,409);
  assert.equal((await archivePost('preview',{token:otherZip,revision:listing.revision,entry:listedFile.path})).status,409);
  assert.ok(db.deleteOrder(otherOrder));
  const pdf=await download(pdfCap);
  assert.equal(pdf.status,200);
  assert.equal(pdf.headers.get('content-type'),'application/pdf');
  assert.ok((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount()>0);
  // A renewed link is issued; the already acknowledged PDF and preview are not repeated.
  const retry=await j(await fetch(base+'/api/admin/orders/'+id+'/telegram',{method:'POST',headers:admin}));
  assert.equal(retry.body.telegram,'linked',JSON.stringify(retry.body));
  assert.equal(photos,1);assert.equal(albums,1);
  assert.equal(docs.filter(type=>type==='application/pdf').length,1);
  const newCap=String(messages.at(-1)!.text).match(/download-order#([A-Za-z0-9_-]{43})/)?.[1];
  assert.ok(newCap&&newCap!==cap);
  assert.deepEqual(db.resolveOrderDownload(newCap),{orderId:id,format:'zip'});
  housekeeping();
  assert.equal(db.resolveOrderDownload(expired),null);
  const deleted=await fetch(base+'/api/admin/orders/'+id,{method:'DELETE',headers:admin});
  assert.equal(deleted.status,200);
  assert.equal(db.resolveOrderDownload(newCap),null);
  assert.equal((await download(newCap)).status,404);
  assert.equal((await download(cap)).status,404);
  assert.equal((await archivePost('metadata',{token:newCap})).status,404);
  assert.equal((await archivePost('browse',{token:cap})).status,404);
  assert.equal((await archivePost('archive',{token:cap,revision:listing.revision})).status,404);
  assert.equal((await archivePost('file',{token:cap,revision:listing.revision,entry:listedFile.path})).status,404);
  assert.equal((await archivePost('preview',{token:cap,revision:listing.revision,entry:listedFile.path})).status,404);
});


test('Telegram: оформление страницы скачивания использует локальный бренд каждой установки',async t=>{
  const first=startServer(),second=startServer();
  t.after(()=>{first.close();second.close();});
  first.db.setSetting('branding',JSON.stringify({...defaultBranding,title:'Custom Merch Labs'}));
  second.db.setSetting('branding',JSON.stringify({...defaultBranding,title:'Repost Maker'}));
  for(const [a,brand,other] of [[first,'Custom Merch Labs','Repost Maker'],[second,'Repost Maker','Custom Merch Labs']] as const){
    const res=await fetch(a.base+'/download-order');
    assert.equal(res.status,200);
    const html=await res.text();
    assert.ok(html.includes('<title>'+brand+' · Файлы заявки</title>'));
    assert.ok(html.includes('<footer class="footer">'+brand+' '));
    assert.ok(!html.includes(other));
    const error=await fetch(a.base+'/api/order-download',{method:'POST',body:new URLSearchParams({token:'a'.repeat(43)})});
    assert.equal(error.status,404);
    assert.ok((await error.text()).includes('<title>'+brand+' · Файлы заявки</title>'));
  }
  second.db.setSetting('branding',JSON.stringify({...defaultBranding,title:'Test <script>x()</script> &'}));
  const escaped=await (await fetch(second.base+'/download-order')).text();
  assert.ok(escaped.includes('Test &lt;script&gt;x()&lt;/script&gt; &amp;'));
  assert.ok(!escaped.includes('<script>x()</script>'));
  second.db.setSetting('branding',JSON.stringify({...defaultBranding,title:''}));
  assert.ok((await (await fetch(second.base+'/download-order')).text()).includes('<title>'+defaultBranding.title+' ·'));
});
