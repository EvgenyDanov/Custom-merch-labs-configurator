import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScreenBook, MAX_SCREEN_BOOK_BYTES, MAX_SCREEN_BOOK_COLORS } from '../../web/src/screenBookImport';

test('screen book accepts JSON and Studio samples without inventing swatches',()=>{
  const expected=[{name:'Образец 1',hex:'#00AABB'},{name:'Образец 2',hex:'#000000'}];
  assert.deepEqual(parseScreenBook(JSON.stringify([{name:' Образец 1 ',hex:'00aabb'},{name:'Образец 2',rgb:[0,0,0]}]),'book.JSON'),expected);
  assert.deepEqual(parseScreenBook(JSON.stringify({samples:expected}),'palette.json'),expected);
  assert.deepEqual(parseScreenBook(JSON.stringify({book:expected}),'palette.json'),expected);
  assert.deepEqual(parseScreenBook(JSON.stringify([{name:'Образец 1',hex:'#00AABB',rgb:[0,170,187]}]),'palette.json'),[expected[0]]);
});
test('screen book CSV accepts UTF-8 BOM, semicolon, comma, tabs, quoted and escaped names',()=>{
  assert.deepEqual(parseScreenBook('\uFEFFname;hex\r\n"Имя; цвет";#ffff00\r\n"Цвет ""А""";aa1122\r\n','book.csv'),[
    {name:'Имя; цвет',hex:'#FFFF00'},{name:'Цвет "А"',hex:'#AA1122'}
  ]);
  assert.deepEqual(parseScreenBook('name,r,g,b\n"Blue, cool",1,2,255\n','book.csv'),[{name:'Blue, cool',hex:'#0102FF'}]);
  assert.deepEqual(parseScreenBook('название\thex\nЦвет\t#123abc','book.csv'),[{name:'Цвет',hex:'#123ABC'}]);
});
test('screen book rejects malformed rows and duplicate names atomically',()=>{
  for(const [text,filename] of [
    ['name;hex\nGood;#123456\nbad;unknown','file.csv'],
    ['name;hex\n"Bad;#123456','file.csv'],
    ['name;hex\nA;#123456;B','file.csv'],
    ['name;hex\nA;#123456\na;#000000','file.csv'],
    ['name;r;g;b\nA;255;1;','file.csv'],
    ['name;r;g;b\nA;256;0;0','file.csv'],
    ['name;r;g;b\nA;1.5;2;3','file.csv'],
    ['name;hex\nA;#123456\nB','file.csv'],
    ['foo;bar\nA;#123456','file.csv'],
    ['[{"name":"A","rgb":[256,0,0]}]','file.json'],
    ['[{"name":"A","hex":"#abcdef","rgb":[1,2,3]}]','file.json'],
    ['[{"name":"A","hex":"#000000"},{"name":"a","hex":"#111111"}]','file.json'],
    ['[{"name":"A","hex":"#xyz"}]','file.json'],
    ['[{"name":"A","rgb":["1",0,0]}]','file.json'],
    ['[null]','file.json'],
    ['{}','file.json'],
    ['[]','file.json'],
    ['{','file.json'],
    ['','file.json'],
    ['[]','file.xls'],
  ])assert.throws(()=>parseScreenBook(text,filename),{name:'Error'},text+' should be rejected');
});
test('screen book import bounds both file size and number of samples',()=>{
  assert.throws(()=>parseScreenBook(' '.repeat(MAX_SCREEN_BOOK_BYTES+1),'book.json'),/750/);
  const samples=Array.from({length:MAX_SCREEN_BOOK_COLORS+1},(_,i)=>({name:'Color '+i,hex:'#123456'}));
  assert.throws(()=>parseScreenBook(JSON.stringify(samples),'book.json'),/5000/);
  assert.throws(()=>parseScreenBook(JSON.stringify([{name:'A'.repeat(101),hex:'#123456'}]),'book.json'));
});
