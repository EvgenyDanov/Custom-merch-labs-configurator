import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../app';
import { PDFDocument } from 'pdf-lib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { garmentSideViews } from '../lib/garmentViews';

const TOKEN = 'test-token-123456';
const admin = { 'x-admin-token': TOKEN };
const JSON_H = { 'content-type': 'application/json' };
const SVG = path.join(import.meta.dirname, '..', '..', 'examples', 'test-tshirt-clo-300dpi.svg');
const GLB = process.env.CLO_GLB ?? path.join(import.meta.dirname, '..', '..', 'examples', 'test-tshirt-clo.glb');

async function j(r: Response) {
  return { status: r.status, body: await r.json().catch(() => null) };
}

test('CLO: лекала 300 dpi + GLB из CLO → автопривязка → публикация; зеркальный рукав и масштаб', { skip: !fs.existsSync(GLB) }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labs-clo-'));
  const { app, close } = createApp({ dataDir, adminToken: TOKEN });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => { server.close(); close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const svg = new Blob([fs.readFileSync(SVG)], { type: 'image/svg+xml' });

  // 1. без указания единиц размеры неправдоподобны, сервис подсказывает 300 dpi
  const f1 = new FormData();
  f1.append('file', svg, 'p.svg');
  const prev = await j(await fetch(`${base}/api/admin/patterns/preview`, { method: 'POST', headers: admin, body: f1 }));
  assert.equal(prev.status, 200);
  assert.ok(prev.body.hints.length > 0);
  assert.equal(prev.body.hints[0].label, '300 dpi');
  assert.ok(Math.abs(prev.body.hints[0].biggestMm - 809) < 3);

  // 2. сохраняем лекала с верным масштабом
  const f2 = new FormData();
  f2.append('file', svg, 'p.svg');
  f2.append('mmPerUnit', String(25.4 / 300));
  const pat = await j(await fetch(`${base}/api/admin/patterns`, { method: 'POST', headers: admin, body: f2 }));
  assert.equal(pat.status, 201, JSON.stringify(pat.body));
  const prod = await j(await fetch(`${base}/api/admin/products`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ patternId: pat.body.id, name: 'CLO футболка' }) }));
  assert.equal(prod.status, 201, JSON.stringify(prod.body));

  // 3. модель из CLO загружается как есть
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(GLB)]), 'clo.glb');
  const glb = await j(await fetch(`${base}/api/uploads/glb`, { method: 'POST', headers: admin, body: fd }));
  assert.equal(glb.status, 200, JSON.stringify(glb.body));

  // 4. автопривязка по форме
  const am = await j(await fetch(`${base}/api/admin/products/${prod.body.id}/automatch`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ glbUrl: glb.body.url }) }));
  assert.equal(am.status, 200, JSON.stringify(am.body));
  assert.equal(am.body.matches.length, 5);
  assert.equal(am.body.scale, undefined);

  // 5. сохраняем привязки и публикуем: подготовка модели не требуется
  const setTextile=(textile:unknown)=>fetch(`${base}/api/admin/products/${prod.body.id}`,{
    method:'PUT',headers:{...admin,...JSON_H},body:JSON.stringify({textile})});
  assert.equal((await setTextile({kind:'custom',image:'https://example.org/a.jpg',size:24,strength:50})).status,400);
  assert.equal((await setTextile({kind:'cotton',size:24,strength:101})).status,400);
  const cotton={kind:'cotton',size:26,strength:40};
  const meshTextiles=[{mesh:am.body.bindings[0].mesh,textile:{kind:'ribana',size:12,strength:65,crosswise:true}},
    {mesh:am.body.bindings[1].mesh,textile:null}];
  assert.equal((await setTextile(cotton)).status,200);
  assert.equal((await (await setTextile(null)).json()).textile,undefined);
  const put = await j(await fetch(`${base}/api/admin/products/${prod.body.id}`, { method: 'PUT', headers: { ...admin, ...JSON_H }, body: JSON.stringify({
    glbUrl: glb.body.url, glbBindings: am.body.bindings, sizes: [{ name: 'M', scale: 1 }],
    textile:cotton,
    meshTextiles,
    pieces: prod.body.pieces.map((p: any) => ({ id: p.id, name: p.name, side: p.side, glbKey: p.glbKey, ...(p.printable === false ? { printable: false } : {}), centerlineX: p.width / 2 })),
  }) }));
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.glbBindings.length, 5);
  assert.deepEqual(put.body.textile,cotton);
  assert.deepEqual(put.body.meshTextiles,meshTextiles);
  const pub = await j(await fetch(`${base}/api/admin/products/${prod.body.id}/publish`, { method: 'POST', headers: admin }));
  assert.equal(pub.status, 200, JSON.stringify(pub.body));

  // Даже при одинаковом поле side на двух рукавах должен быть виден свой меш.
  const sleeves = pub.body.pieces.filter((p:any)=>p.width > 100 && p.width < 300 && p.height > 400);
  assert.equal(sleeves.length,2);
  const textures = new Map<string,ReturnType<typeof makeTexture>>();
  function makeTexture(color:string) {
    const canvas=createCanvas(8,8), ctx=canvas.getContext('2d');
    ctx.fillStyle=color;
    ctx.fillRect(0,0,8,8);
    return canvas;
  }
  for (const [i,pc] of sleeves.entries()) textures.set(pc.id,makeTexture(i?'#0000ff':'#ff0000'));
  const sides=garmentSideViews(fs.readFileSync(GLB),{...pub.body,
    pieces:pub.body.pieces.map((pc:any)=>textures.has(pc.id)?{...pc,side:'left'}:pc)},'#ffffff',textures);
  for (const [i,pc] of sleeves.entries()) {
    const img=await loadImage(sides.get(pc.id)!);
    const ctx=createCanvas(100,100).getContext('2d');
    ctx.drawImage(img,0,0,100,100);
    const pixels=ctx.getImageData(0,0,100,100).data;
    let diff=0;
    for (let k=0;k<pixels.length;k+=4) diff+=pixels[k]-pixels[k+2];
    assert.ok(i ? diff<0 : diff>0);
  }

  // PDF строится сервером из модели и печатных слоёв без клиентских скриншотов.
  const bodyPiece = pub.body.pieces.find((p: any) => p.width > 500 && p.height > 700);
  const project = await j(await fetch(`${base}/api/projects`, { method: 'POST', headers: JSON_H, body: JSON.stringify({
    productId: pub.body.id, color: '#245245', size: 'M', quantity: 100,
    layers: [{ type: 'text', text: 'CM', color: '#ffffff', pieceId: bodyPiece.id, cx: 300, cy: 245, width: 120, height: 50 }],
  }) }));
  assert.equal(project.status, 201);
  const order = await j(await fetch(`${base}/api/projects/${project.body.project.id}/order`, {method: 'POST',headers: JSON_H,
    body: JSON.stringify({name: 'Иван', phone: '+79001234567'})}));
  assert.equal(order.status,201);
  const card = await fetch(`${base}/api/admin/orders/${order.body.orderId}/export?format=pdf`, {headers:admin});
  assert.equal(card.status, 200);
  const pdf = await PDFDocument.load(await card.arrayBuffer());
  const imageCount = (i: number) => pdf.getPage(i).node.Resources()?.toString().match(/\/Image-/g)?.length ?? 0;
  // Фирменный знак на каждом листе, плюс два ракурса и макеты на лекалах.
  assert.equal(imageCount(0), 3);
  assert.equal(imageCount(1), 2);
  assert.equal(imageCount(2), ['front','back'].includes(bodyPiece.side) ? 4 : 3); // Схема, принт, знак и доступный ракурс.

  // 6. зеркальная копия рукава, затем масштаб одной детали и всех
  const sleeve = pub.body.pieces.find((p: any) => p.width < 300 && p.height > 400);
  const dup = await j(await fetch(`${base}/api/admin/products/${prod.body.id}/pieces/${sleeve.id}/duplicate`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ mirror: true }) }));
  assert.equal(dup.status, 200);
  assert.equal(dup.body.pieces.length, 6);
  const copy = dup.body.pieces[5];
  assert.match(copy.name, /зеркально/);
  const rs = await j(await fetch(`${base}/api/admin/products/${prod.body.id}/pieces/${copy.id}/resize`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ factor: 2 }) }));
  assert.ok(Math.abs(rs.body.pieces[5].width - copy.width * 2) < 1e-6);
  const all = await j(await fetch(`${base}/api/admin/products/${prod.body.id}/rescale`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ factor: 0.5 }) }));
  assert.ok(Math.abs(all.body.pieces[0].width - rs.body.pieces[0].width * 0.5) < 1e-6);
  // В одной карточке есть и опубликованный снимок, и другие рабочие лекала.
  const transfer = await fetch(base+'/api/admin/transfer',{headers:admin});
  assert.equal(transfer.status,200);
  const archive = await transfer.blob();
  const targetDir = fs.mkdtempSync(path.join(os.tmpdir(),'labs-import-'));
  const target = createApp({dataDir:targetDir,adminToken:TOKEN});
  const dest = target.app.listen(0);
  t.after(()=>{ dest.close(); target.close(); fs.rmSync(targetDir,{recursive:true,force:true}); });
  const url = 'http://127.0.0.1:'+(dest.address() as AddressInfo).port+'/api/admin/transfer';
  const form = new FormData();
  form.set('file',archive,'catalog.cmlabs');
  form.set('action','preview');
  const inspect = await j(await fetch(url,{headers:admin,method:'POST',body:form}));
  assert.equal(inspect.status,200,JSON.stringify(inspect.body));
  assert.equal(inspect.body.models,1);
  assert.equal(target.db.listProducts().length,0);
  form.set('action','import');
  form.set('publish','true');
  const imported = await j(await fetch(url,{headers:admin,method:'POST',body:form}));
  assert.equal(imported.status,200,JSON.stringify(imported.body));
  const [item] = target.db.listProducts();
  assert.notEqual(item.id,prod.body.id);
  assert.notEqual(item.patternId,pat.body.id);
  assert.notEqual(item.glbUrl,glb.body.url);
  assert.deepEqual(item.pieces,all.body.pieces);
  assert.deepEqual(target.db.getPublished(item.id)?.pieces,pub.body.pieces);
  assert.deepEqual(item.glbBindings,all.body.glbBindings);
  assert.ok(fs.readFileSync(path.join(target.db.uploadsDir,path.basename(item.glbUrl!))).equals(fs.readFileSync(GLB)));
  assert.ok(fs.readFileSync(path.join(target.db.patternsDir,item.patternId+'.svg')).equals(fs.readFileSync(SVG)));
  for (const table of ['projects','orders','uploads']) assert.equal(target.db.db.prepare('select * from '+table).all().length,0);
  assert.equal((await j(await fetch(`${base}/api/admin/products/${prod.body.id}/rescale`, { method: 'POST', headers: { ...admin, ...JSON_H }, body: JSON.stringify({ factor: 1000 }) }))).status, 400);
});
