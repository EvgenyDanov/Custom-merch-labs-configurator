import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MAX_PRINT_UPLOAD_BYTES} from '../../shared/printUpload';
import {uploadPrint,PRINT_UPLOAD_ACCEPT,PRINT_UPLOAD_FORMATS} from '../../web/src/printUpload';

test('print upload client allows WebP, reports the shared 40 MiB policy and preserves native result',async()=>{
  for(const type of ['image/png','image/jpeg','image/svg+xml','image/webp','.webp'])assert.ok(PRINT_UPLOAD_ACCEPT.split(',').includes(type));
  assert.match(PRINT_UPLOAD_FORMATS,/WebP, до 40 МБ/);
  const original=globalThis.fetch;
  let calls=0;
  try{
    globalThis.fetch=async (url,init)=>{
      calls++;
      assert.equal(url,'/api/uploads');
      assert.equal(init?.method,'POST');
      const file=(init?.body as FormData).get('file') as File;
      assert.equal(file.name,'art.webp');assert.equal(file.type,'image/webp');assert.equal(file.size,MAX_PRINT_UPLOAD_BYTES);
      return Response.json({file:'12345678-4321-1234-4321-123456789abc.webp',widthPx:90,heightPx:60,trimmed:false,palette:[]});
    };
    const accepted=await uploadPrint(new File([new Uint8Array(MAX_PRINT_UPLOAD_BYTES)],'art.webp',{type:'image/webp'}));
    assert.equal(accepted.file,'12345678-4321-1234-4321-123456789abc.webp');
    assert.equal(accepted.trimmed,false);assert.equal(calls,1);
    // An oversize file from chooser or dragdrop must never reach FormData/fetch.
    await assert.rejects(uploadPrint(new File([new Uint8Array(MAX_PRINT_UPLOAD_BYTES+1)],'art.webp',{type:'image/webp'})),/Размер файла не должен превышать 40 МБ/);
    assert.equal(calls,1);
  }finally{globalThis.fetch=original;}
});
