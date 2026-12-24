import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseColorExpert, spectrumToHex } from '../lib/colorExpert';
import { fakeColorExpert, fakeColorExpertRecord } from './supplier-fixture';

test('ColorExpert: измерения 31/43, маркер формата, экранный HEX и очистка метаданных',()=>{
  const gray={...fakeColorExpertRecord('TEST-GRAY',25),device_id:'FAKE-DEVICE',account_id:'FAKE-ACCOUNT'};
  const white=fakeColorExpertRecord('TEST-WHITE',100,false);
  const black=fakeColorExpertRecord('TEST-BLACK',0);
  const parsed=parseColorExpert(fakeColorExpert([gray,white,black]));
  assert.equal(parsed.length,3,'маркер 1 не является количеством цветов');
  assert.deepEqual(parsed.map(c=>[c.code,c.hex]),[
    ['TEST-GRAY','#898989'],['TEST-WHITE','#ffffff'],['TEST-BLACK','#000000'],
  ]);
  assert.deepEqual(parsed[0].lab,{l:50,a:0,b:0,lightSource:4,angle:10});
  assert.deepEqual(parsed[0].spectrum,{start:400,step:10,values:Array(31).fill(25)});
  assert.equal(parsed[1].spectrum.values.length,31);
  assert.deepEqual(Object.keys(parsed[0]).sort(),['code','hex','lab','spectrum']);
  assert.ok(!JSON.stringify(parsed).includes('FAKE-ACCOUNT'));
  assert.ok(!JSON.stringify(parsed).includes('FAKE-DEVICE'));
  const utf8Bom=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(fakeColorExpert([gray]).toString().replace('\n','\r\n'))]);
  assert.deepEqual(parseColorExpert(utf8Bom),[parsed[0]]);
  assert.throws(()=>spectrumToHex([0]));
  assert.throws(()=>spectrumToHex(Array(31).fill(NaN)));
  assert.throws(()=>spectrumToHex(Array(31).fill(-1)));
});
