import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {Product,ProductOption} from '../../shared/types';
import {catalogCategory,catalogProductPrice,catalogSearchText,catalogVariantPrice,matchesCatalogQuery,productCatalogText,variantCatalogText} from '../../shared/productCatalog';

const option=(id:string,rates:ProductOption['rates']):ProductOption=>({id,name:'Хлопковый '+id,properties:[{name:'Плотность',value:'240 г/м²'}],colors:[{name:'Зелёный',hex:'#00aa00',dark:false}],rates});
const product:Product={id:'fixture',name:'Шопер',status:'published',version:1,patternId:'',pieces:[],colors:[],sizes:[{name:'38×42',scale:1}],techniques:[],fabric:'Хлопок',createdAt:'',updatedAt:'',description:'Сумка с длинными ручками',productMode:'flat'};
test('Каталог: поиск учитывает категорию, описание, свойства вариантов, ё и габариты',()=>{
  const p={...product,kind:'Сумки',options:[option('Плотный',[129,110,100,90])]};
  assert.equal(catalogCategory(p),'Сумки');
  assert.equal(catalogCategory(product),'Плоские изделия');
  const index=productCatalogText(p);
  assert.ok(matchesCatalogQuery(index,'ШОПЕР 240 зеленый'));
  assert.ok(matchesCatalogQuery(index,'сумки ручками 38x42'));
  assert.equal(matchesCatalogQuery(index,'керамика'),false);
  assert.ok(matchesCatalogQuery(variantCatalogText(p.options[0]),'плотность 240 #00aa00'));
  assert.equal(matchesCatalogQuery(catalogSearchText(['тест']), '[.*]'),false);
});
test('Каталог: отображаются только известные цены без печати, вариант использует фактический тираж',()=>{
  assert.deepEqual(catalogProductPrice(product),{unit:null,from:false,partial:false});
  assert.deepEqual(catalogProductPrice({...product,catalogPriceRub:420}),{unit:420,from:false,partial:false});
  assert.deepEqual(catalogProductPrice({...product,garmentRates:[null,320,300,280],catalogPriceRub:420}),{unit:null,from:false,partial:false});
  assert.deepEqual(catalogProductPrice({...product,garmentRates:[340,320,300,280]}),{unit:340,from:false,partial:false});
  const p={...product,options:[option('A',[400,350,300,250]),option('B',[340,330,320,300]),option('C',[null,null,null,null])]};
  assert.deepEqual(catalogProductPrice(p),{unit:340,from:true,partial:true});
  assert.equal(catalogVariantPrice(p,'A',26),350);
  assert.equal(catalogVariantPrice(p,'A',0),400);
  assert.equal(catalogVariantPrice(p,'C',100),null);
  assert.equal(catalogVariantPrice(p,'missing',1),null);
});
