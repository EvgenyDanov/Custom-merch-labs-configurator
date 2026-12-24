import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parsePalette, exportPalette, type ImportedPaletteColor } from '../lib/paletteFormats';
import { spectrumToHex } from '../lib/colorExpert';
import { fakeColorExpert, fakeColorExpertRecord } from './supplier-fixture';

/** Только синтетика: структура формата ColorExpert, без значений поставщиков. */
const headers=['Имя','Примечания','Источник света','угол','L','a','b',...Array.from({length:43},(_,i)=>(360+i*10)+'nm')];
const spectrum=Array.from({length:31},(_,i)=>i===14?0:i+10.5);
const decimal=(v:number)=>String(v).replace('.',',');
function row(name:string,values=spectrum,description='Комментарий') {
  return [name,description,'D65','10','50,5','-1,2','2,3',...Array(4).fill('0'),...values.map(decimal),...Array(8).fill('0')];
}
function xls(rows:unknown[][]):Buffer {
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'result');
  return XLSX.write(book,{type:'buffer',bookType:'xls'});
}
function read(buffer:Buffer, ext='xls'){return parsePalette({originalname:'fixture.'+ext,buffer});}

test('Excel ColorExpert: текстовые десятичные запятые, LAB, спектр, имя/описание и повторяющиеся имена',()=>{
  const base=row('Образец');
  const other=row('Образец',Array(31).fill(25),'Другое измерение');
  const colors=read(xls([headers,base,base,other,row('Образец (2)')]));
  assert.deepEqual(colors.map(c=>[c.code,c.name]),[
    ['Образец','Образец'],['Образец (3)','Образец'],['Образец (2)','Образец (2)'],
  ]);
  assert.equal(colors[0].description,'Комментарий');
  assert.deepEqual(colors[0].lab,{l:50.5,a:-1.2,b:2.3,lightSource:4,angle:10});
  assert.deepEqual(colors[0].spectrum,{start:400,step:10,values:spectrum});
  assert.equal(colors[0].hex,spectrumToHex(spectrum));
  assert.equal(colors[0].measuredHex,colors[0].hex);
  assert.equal(colors[1].hex,'#898989');
});

test('Экспорт JSON / XLS / CSV: ручной и измеренный цвет, изменённый HEX, кириллица, кавычки и переносы',()=>{
  const measured=read(xls([headers,row('Образец')]))[0];
  const colors:ImportedPaletteColor[]=[
    {...measured,hex:'#ff00ee',description:'Примечание; "кавычки"\nСтрока 2'},
    {code:'0001',hex:'#00ab12',name:'Ручной'},
    {code:'=1+1',hex:'#000000',name:'+текст',description:'@формула'},
    {code:"'строка",hex:'#123456',name:'-текст',description:'=1+1'},
  ];
  for(const format of ['json','xls','csv']){
    const result=exportPalette(format,{name:'Тестовая палитра',supplier:'Тест'},colors);
    assert.equal(result.extension,format);
    assert.deepEqual(read(result.buffer,format),colors);
    if(format==='csv'){
      const text=result.buffer.toString();
      assert.ok(text.includes('"\'=1+1"'));
      assert.ok(text.includes('"\'+текст"'));
      assert.ok(text.includes('"\'-текст"'));
      assert.ok(text.includes('"\'@формула"'));
    } else if(format==='xls'){
      const book=XLSX.read(result.buffer,{type:'buffer'});
      const sheet=book.Sheets[book.SheetNames[0]];
      assert.equal(sheet.A4.v,'=1+1');
      assert.equal(sheet.A4.t,'s');
      assert.equal(sheet.A4.f,undefined);
    }
    const empty=exportPalette(format,{name:'Пустая',supplier:'Тест'},[]);
    assert.deepEqual(read(empty.buffer,format),[]);
  }
});

test('Поддержка прежнего .colors и таблиц ручных цветов',()=>{
  const old=read(fakeColorExpert([fakeColorExpertRecord('TEST',25)]),'colors');
  assert.equal(old[0].hex,'#898989');
  assert.equal(old[0].measuredHex,'#898989');
  const manual=read(Buffer.from('Артикул,Имя,HEX,Описание\n001,Белый,#FFFFFF,"текст; ""кавычки"""\n'),'csv');
  assert.deepEqual(manual,[{code:'001',name:'Белый',hex:'#ffffff',description:'текст; "кавычки"'}]);
  assert.deepEqual(read(xls([['Артикул','Имя','HEX'],['A','Красный','#AA0000']])),[{code:'A',name:'Красный',hex:'#aa0000'}]);
});

test('Некорректные данные палитры отклоняются целиком',()=>{
  const badPad=row('A');
  badPad[7]='1';
  const badInBand=row('A');
  badInBand[11]='не число';
  for(const buffer of [
    Buffer.from('not Excel'),xls([['Name'],['A']]),xls([headers,badPad]),xls([headers,badInBand]),
    xls([['Артикул','HEX'],['A','#ffffff'],['a','#000000']]),
    xls([['Артикул','HEX'],['A','#nope']]),
    xls([['Артикул','HEX'],...Array.from({length:1001},(_,i)=>['A'+i,'#ffffff'])]),
  ]) assert.throws(()=>read(buffer),{status:400});
  assert.throws(()=>read(Buffer.from('Артикул;HEX\n"A;#ffffff'),'csv'),{status:400});
  assert.throws(()=>read(Buffer.from('{"format":"cmlabs-palette","version":2,"colors":[]}'),'json'),{status:400});
  assert.throws(()=>read(Buffer.from('{"format":"cmlabs-palette","version":1,"colors":[{"code":"A","hex":"#ffffff","spectrum":{"start":400,"step":10,"values":[]}}]}'),'json'),{status:400});
  assert.throws(()=>read(Buffer.from('foo'),'txt'),{status:400});
});
