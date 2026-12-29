import { meshDisplayName } from '../../shared/meshDisplayName';
import type { Product } from '../../shared/types';
import { isApparel } from '../../shared/productMode';
import { textiles, textileName, type Textile } from '../../shared/textile';
import type {MeshInfo} from './preview3d';
import { api,h } from './api';

export function textileEditor(product:Product,refresh:()=>void,indicate:(key:string)=>void) {
  const panel=h('div',{class:'textile-editor'});
  let meshes:MeshInfo[]=[];
  let key='';
  const override=()=>product.meshTextiles?.find(m=>m.mesh===key);
  const current=()=>key?override()?.textile:product.textile;
  const customFiles=new Map<string,string>();
  function assign(t:Textile|null|undefined) {
    if(!key) product.textile=t??undefined;
    else {
      product.meshTextiles=(product.meshTextiles??[]).filter(m=>m.mesh!==key);
      if(t!==undefined)product.meshTextiles.push({mesh:key,textile:t});
    }
    message.textContent='';
    refresh();
    render();
  }
  function select(mesh:string) {
    if(busy)return;
    if(mesh&&!meshes.some(m=>m.key===mesh)){
      message.textContent=isApparel(product)?'Для этой детали нет развёртки или сохранён оригинальный материал.':'Для этой части модели нет развёртки или сохранён оригинальный материал GLB.';
      return;
    }
    key=mesh;
    indicate(key);
    message.textContent='';
    render();
  }
  let busy=false;
  const pick=h('input',{type:'file',accept:'image/jpeg,image/png',hidden:true});
  const message=h('div',{role:'status',class:'muted small-t'});
  pick.onchange=async()=>{
    const file=pick.files?.[0];
    if (!file) return;
    pick.value='';
    busy=true;
    message.textContent='Загружаем текстуру…';
    message.className='muted small-t';
    render();
    try {
      const body=new FormData();
      body.append('file',file);
      const result=await api<{url:string}>('/api/admin/textile',{method:'POST',admin:true,body});
      customFiles.set(key,result.url);
      choose('custom');
    } catch (e) {
      message.className='err small-t';
      message.textContent=(e as Error).message;
    } finally {busy=false;render();}
  };
  function choose(kind?:Textile['kind']) {
    const sizes:Partial<Record<Textile['kind'],number>>={cotton:24,frenchTerry:30,sweatshirt:35,ribana:12,kashkorse:16};
    assign(kind?{kind,size:sizes[kind]??30,strength:50,...(kind==='custom'?{image:customFiles.get(key),normal:false}:{})}:null);
  }
  function render() {
    const t=current();
    if(t?.image)customFiles.set(key,t.image);
    const custom=customFiles.get(key);
    const inherited=!!key&&!override();
    const target=h('select',{'aria-label':'Материал для',disabled:busy,
      onchange:(e:Event)=>select((e.target as HTMLSelectElement).value)},
      h('option',{value:''},'Всё изделие · '+textileName(product.textile)),
      ...meshes.map(m=>{
        const piece=product.pieces.find(p=>p.id===m.binding.pieceId);
        const label=piece?.name||m.materialName;
        const meshName=meshDisplayName(product,m.key);
        const name=label&&label!==meshName?label+' / '+meshName:meshName;
        const local=product.meshTextiles?.find(x=>x.mesh===m.key);
        return h('option',{value:m.key,selected:m.key===key,title:m.key},name+' · '+(local?textileName(local.textile):'как у изделия'));
      }));
    const button=(label:string,kind?:Textile['kind'])=>h('button',{type:'button',class:'chip',
      disabled:busy,'aria-pressed':String(!inherited&&t?.kind===kind),onclick:()=>choose(kind)},label);
    const slider=(key:'size'|'strength',label:string,unit:string,min:number,max:number)=>{
      const input=h('input',{type:'range',min,max,step:1,value:String(t![key]),'aria-label':label});
      const value=h('strong',{},t![key]+unit);
      input.oninput=()=>{t![key]=input.valueAsNumber;value.textContent=t![key]+unit;refresh();};
      return h('label',{},h('div',{class:'row'},label,value),input);
    };
    panel.replaceChildren(h('h3',{},'Фактура поверхности'),
      h('label',{class:'f'},h('span',{},'Материал для'),target),
      h('div',{class:'muted small-t'},isApparel(product)?(key?'Выберите другую ткань или верните общий материал.':'Общий материал не меняет отдельные настройки деталей. Нажмите на нужную часть модели или выберите её в списке.'):(key?'Выберите дополнительную фактуру для этой части либо сохраните исходный вид.':'Для кружек, бутылок и других предметов используйте исходный материал GLB. Для шопера и других текстильных изделий можно добавить фактуру.')),
      h('div',{class:'chips'},key?h('button',{class:'chip',disabled:busy,'aria-pressed':String(inherited),onclick:()=>assign(undefined)},'Как у изделия'):null,
        button(isApparel(product)?'Исходный вид':'Исходный вид GLB'),...Object.entries(textiles).filter(([id])=>id!=='custom').map(([id,name])=>button(name,id as Textile['kind'])),
        custom?button('Своя текстура','custom'):null),
      ...(t?[slider('size','Размер повтора',' см',5,80),slider('strength','Выраженность',' %',0,100)]:[]),
      t?.kind==='custom'?h('div',{class:'row'},h('img',{src:custom,width:56,height:56,alt:'Своя текстура'}),
        h('label',{class:'row'},h('input',{type:'checkbox',checked:t.normal,onchange:(e:Event)=>{
          t.normal=(e.target as HTMLInputElement).checked;refresh();
        }}),'Карта нормалей OpenGL (синяя)')):document.createDocumentFragment(),
      ...(t?[h('label',{class:'row'},h('input',{type:'checkbox',checked:t.crosswise,onchange:(e:Event)=>{
        t.crosswise=(e.target as HTMLInputElement).checked;refresh();
      }}),'Повернуть фактуру на 90°')]:[]),
      h('div',{class:'row'},pick,h('button',{type:'button',disabled:busy,onclick:()=>pick.click()},custom?'Заменить текстуру':'+ Загрузить текстуру')),
      message,
      h('div',{class:'muted small-t'},'Подойдёт квадратная бесшовная текстура JPG или PNG до 4096 px. Для фото ткани используется рельеф, цвет выбирается отдельно.'),
      h('div',{class:'muted small-t'},'Материал меняет только 3D-превью. Сохраните черновик или опубликуйте правки.'));
  }
  render();
  return {panel,isBusy:()=>busy,select,refreshMode:render,setMeshes(list:MeshInfo[]){
    meshes=list.filter(m=>m.hasUv&&['print','fabric'].includes(m.binding.role));
    if(!meshes.some(m=>m.key===key)) key='';
    render();
  }};
}
