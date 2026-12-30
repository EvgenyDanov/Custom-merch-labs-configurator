import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {PDFDocument} from 'pdf-lib';
import JSZip from 'jszip';
import {previewMedia,readArchivedPreview} from '../lib/orderFilePreview';
import {inspectOrderArchive} from '../lib/orderArchiveBrowser';

test('file preview validates MIME and preserves exact safe bytes; script is not a document preview',async()=>{
  const canvas=createCanvas(20,30);const ctx=canvas.getContext('2d');ctx.fillStyle='#ffcc44';ctx.fillRect(0,0,20,30);
  const png=canvas.toBuffer('image/png'),jpg=canvas.toBuffer('image/jpeg');
  assert.deepEqual(previewMedia('a.png',png),{mime:'image/png',bytes:png});
  assert.deepEqual(previewMedia('a.jpeg',jpg),{mime:'image/jpeg',bytes:jpg});
  const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  assert.equal(previewMedia('a.gif',gif).mime,'image/gif');
  const pdf=await PDFDocument.create();pdf.addPage();const pdfBytes=Buffer.from(await pdf.save());
  assert.deepEqual(previewMedia('techcard.pdf',pdfBytes),{mime:'application/pdf',bytes:pdfBytes});
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  assert.equal(previewMedia('original.svg',svg).mime,'image/svg+xml');
  for(const malicious of [
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.test/a.png"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>'
  ])assert.throws(()=>previewMedia('original.svg',Buffer.from(malicious)),/безопасно/);
  for(const fake of ['photo.png','document.pdf','original.jpg','page.html','script.js','constructor'])
    assert.throws(()=>previewMedia(fake,Buffer.from('<script>alert(1)</script>')),/безопасно/);
  assert.throws(()=>previewMedia('not-text.txt',Buffer.from([1,0,2])),/безопасно/);
  const txt=Buffer.from('<script>not executable as plain text</script>');
  assert.deepEqual(previewMedia('manifest.txt',txt),{mime:'text/plain; charset=utf-8',bytes:txt});
  const zip=new JSZip();zip.file('prints/pic.png',png);zip.file('techcard.pdf',pdfBytes);
  const prepared=await inspectOrderArchive({zip:await zip.generateAsync({type:'nodebuffer'}),warnings:[]});
  assert.deepEqual(await readArchivedPreview('prints/pic.png',prepared.files.get('prints/pic.png')!),{mime:'image/png',bytes:png});
  const tech=prepared.files.get('techcard.pdf')!;
  assert.deepEqual(await readArchivedPreview('techcard.pdf',tech),{mime:'application/pdf',bytes:pdfBytes});
  assert.deepEqual(await readArchivedPreview('01_Чашка/techcard.pdf',tech),{mime:'application/pdf',bytes:pdfBytes});
  await assert.rejects(readArchivedPreview('originals/upload.pdf',tech),/безопасно/);
  assert.throws(()=>previewMedia('a.txt',Buffer.alloc(2*1024*1024+1)),/слишком большой/);
});
