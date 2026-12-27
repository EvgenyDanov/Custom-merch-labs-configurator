import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAcbBook} from '../../web/src/screenAcbImport';
import {parseScreenBook} from '../../web/src/screenBookImport';
import {defaultScreenSettings,parseScreenSettings} from '../../shared/screenSettings';
import {screenLabD50ToHex,screenLabD50ToRgb,screenRgbToLabD50} from '../../shared/screenColorLab';
import {analyzeScreenRgba} from '../../shared/screenAnalysis';
const u16=(n:number)=>{const b=Buffer.alloc(2);b.writeUInt16BE(n);return b;};
const u32=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
const str=(s:string)=>Buffer.concat([u32(s.length),Buffer.from(s,'utf16le').swap16()]);
function acb(mode:number,entries:{name:string;values:number[]}[],tail='spflspot') {
  const b=Buffer.concat([Buffer.from('8BCB'),u16(1),u16(3002),str('Title'),str('$$$/x=PANTONE '),str(' C'),str('Description'),u16(entries.length),u16(7),u16(1),u16(mode),...entries.flatMap(e=>[str(e.name),Buffer.from('ABCDEF'),Buffer.from(e.values)]),Buffer.from(tail)]);
  return Uint8Array.from(b).buffer;
}
test('ACB Lab decodes names, D50 values, ignores only empty padding, honors spot trailer',()=>{
  const result=parseAcbBook(acb(7,[{name:'Test',values:[128,129,130]},{name:'',values:[0,0,0]},{name:'Второй',values:[255,128,128]}]),'Solid Coated.acb');
  assert.equal(result.name,'Solid Coated');assert.equal(result.space,'LAB');assert.equal(result.referenceOnly,false);assert.equal(result.samples.length,2);
  assert.deepEqual(result.samples[0].labD50,[50.1961,1,2]);assert.equal(result.samples[0].name,'PANTONE Test C');assert.equal(result.samples[1].hex,'#ffffff');
  assert.deepEqual(parseScreenBook(JSON.stringify({samples:result.samples}),'export.json'),result.samples);
});
test('ACB RGB and inverted CMYK decode; process and specialty are reference-only',()=>{
  const rgb=parseAcbBook(acb(0,[{name:'Red',values:[255,0,0]}],''),'RGB.acb');assert.equal(rgb.samples[0].hex,'#ff0000');assert.equal(rgb.referenceOnly,false);
  const cmyk=parseAcbBook(acb(2,[{name:'Black',values:[255,255,255,0]}],'spflproc'),'Bridge.acb');assert.equal(cmyk.referenceOnly,true);assert.deepEqual(cmyk.samples[0].cmyk,[0,0,0,100]);assert.equal(cmyk.samples[0].hex,'#000000');
  assert.equal(parseAcbBook(acb(7,[{name:'Test',values:[128,128,128]}]),'PANTONE Metallics Solid Coated.acb').referenceOnly,true);
});
test('ACB rejects malformed, truncated, unsupported, duplicate and trailing data',()=>{
  const good=acb(7,[{name:'A',values:[128,128,128]}]);assert.throws(()=>parseAcbBook(good.slice(0,good.byteLength-5),'book.acb'));
  const bad=good.slice(0);new DataView(bad).setUint32(0,0);assert.throws(()=>parseAcbBook(bad,'book.acb'));
  assert.throws(()=>parseAcbBook(acb(8,[{name:'A',values:[1,2,3]}]),'book.acb'));
  assert.throws(()=>parseAcbBook(acb(7,[{name:'A',values:[1,2,3]},{name:'a',values:[4,5,6]}]),'book.acb'));
  assert.throws(()=>parseAcbBook(acb(7,[{name:'A',values:[1,2,3]}],'garbage!'),'book.acb'));
});
test('Lab D50 conversion roundtrip and matching against original unclipped Lab, not hex',()=>{
  for(const [rgb,hex] of [[[255,0,0],'#ff0000'],[[0,255,0],'#00ff00'],[[0,0,255],'#0000ff'],[[255,255,255],'#ffffff'],[[12,90,200],'#0c5ac8']] as const)assert.equal(screenLabD50ToHex(screenRgbToLabD50(rgb)),hex);
  const matching=screenRgbToLabD50([255,0,0]);assert.ok(Math.abs(matching[0]-54.29)<.05);
  const result=analyzeScreenRgba(Uint8Array.from([255,0,0,255]),1,1,{fabricHex:'#ffffff',technology:'plastisol',maxForms:6,book:[{name:'Outside gamut',hex:'#ff0000',labD50:[55,125,100]},{name:'Closest Lab',hex:'#ff0000',labD50:matching}]});
  assert.equal(result.inks[0].name,'Closest Lab');assert.equal(result.inks[0].deltaE,0);
});
test('D50 editor preview reports gamut clipping without changing authoritative Lab',()=>{
  const lab:[number,number,number]=[55.1234,125,100];
  const expected=[...lab];
  const preview=screenLabD50ToRgb(lab);
  assert.equal(preview.clipped,true);
  assert.deepEqual(lab,expected);
  assert.equal(screenLabD50ToHex(lab),'#'+preview.rgb.map(v=>v.toString(16).padStart(2,'0')).join(''));
  assert.deepEqual(screenLabD50ToRgb(screenRgbToLabD50([12,90,200])),{rgb:[12,90,200],clipped:false});
});
test('Settings preserve active and reference books separately and reject process colors as active',()=>{
  const spot=parseAcbBook(acb(7,[{name:'A',values:[128,128,128]}]),'Solid.acb');const process=parseAcbBook(acb(2,[{name:'B',values:[0,255,255,255]}],'spflproc'),'CMYK.acb');
  const settings={...defaultScreenSettings(),bookName:spot.name,book:spot.samples,savedBooks:[{name:process.name,samples:process.samples,referenceOnly:true}]};const result=parseScreenSettings(settings);assert.ok(result.ok);if(result.ok){assert.deepEqual(result.settings.book,spot.samples);assert.deepEqual(result.settings.savedBooks,settings.savedBooks);}
  assert.equal(parseScreenSettings({...settings,book:process.samples}).ok,false);assert.equal(parseScreenSettings({...settings,savedBooks:[{...settings.savedBooks[0],referenceOnly:false}]}).ok,false);assert.equal(parseScreenSettings({...settings,savedBooks:[{name:spot.name,samples:spot.samples,referenceOnly:false}]}).ok,false);
  assert.equal(parseScreenSettings({...settings,book:[{name:'Bad',hex:'#000000',labD50:[200,0,0]}]}).ok,false);
});
