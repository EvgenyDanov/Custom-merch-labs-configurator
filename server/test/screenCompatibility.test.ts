import {test} from 'node:test';
import assert from 'node:assert/strict';
import { supportsScreenPrinting, printTechniqueName } from '../../shared/productMode';
import { DTF_NAME, forConstructor } from '../../shared/dtf';
import { contentKey, productModeProblem } from '../lib/sanitize';
import type { Product } from '../../shared/types';

const sample:Product={id:'legacy',name:'Футболка',status:'published',version:1,patternId:'',pieces:[],colors:[],sizes:[{name:'M',scale:1}],techniques:[DTF_NAME],fabric:'Хлопок',createdAt:'2026-01-01',updatedAt:'2026-01-01'};

test('Шелкография разрешается отдельно; старые и объёмные изделия не меняют технологию',()=>{
  assert.equal(supportsScreenPrinting(sample),false);
  assert.equal(supportsScreenPrinting({...sample,screenPrinting:{enabled:true}}),true);
  assert.equal(supportsScreenPrinting({...sample,productMode:'flat',screenPrinting:{enabled:true}}),true);
  assert.equal(supportsScreenPrinting({...sample,productMode:'volume',printPricing:'dtf',screenPrinting:{enabled:true}}),false);
  assert.equal(supportsScreenPrinting({...sample,printPricing:'quote',screenPrinting:{enabled:true}}),false);
  assert.equal(printTechniqueName(sample),DTF_NAME);
  assert.deepEqual(forConstructor(sample).techniques,[DTF_NAME]);
  assert.equal(forConstructor(sample).screenPrinting,undefined);
});

test('Публикация учитывает настройки шелкографии, старые записи и импорт без них допустимы',()=>{
  assert.equal(productModeProblem({}),undefined);
  assert.equal(productModeProblem({screenPrinting:{enabled:true,hoodie:false}}),undefined);
  for(const screenPrinting of [null,true,[],{enabled:'true'},{hoodie:1},{unexpected:true}]) assert.ok(productModeProblem({screenPrinting}));
  const enabled={...sample,screenPrinting:{enabled:true,hoodie:false}};
  assert.notEqual(contentKey(sample),contentKey(enabled));
  assert.notEqual(contentKey(enabled),contentKey({...enabled,screenPrinting:{enabled:true,hoodie:true}}));
  assert.equal(contentKey(sample),contentKey({...sample,screenPrinting:undefined}));
});
