import type { Product, ProductOption, ProductOptionVisual } from '../../shared/types';
import { emptyRates, garmentRangeLabels, DEFAULT_GARMENT_TIER_STARTS, MAX_GARMENT_QTY, MAX_GARMENT_TIERS, validGarmentTierStarts, optionProblem, optionVisualProblems, validMinimum, validRow, optionMenuColor } from '../../shared/productOptions';
import { meshDisplayName } from '../../shared/meshDisplayName';
import { isDarkColor } from '../../shared/colors';
import { isApparel, productMode, sizeMode, quotePriceIncludesPrint } from '../../shared/productMode';
import { ApiError, h, uuid } from './api';

export function optionEditor(ed:Product,showOption?:(option:ProductOption,hot:boolean,colorwayId?:string)=>void) {
  const box=h('section',{class:'card option-editor'});
  const options=ed.options ??= [];
  const starts=[...(ed.garmentTierStarts??DEFAULT_GARMENT_TIER_STARTS)];
  const previousRates=ed.garmentTierStarts===undefined&&ed.garmentRates?.length===7 && ed.garmentRates.some(n=>n!==null);
  if (!validRow(ed.garmentRates,starts)) ed.garmentRates=emptyRates(starts);
  const baseRates=ed.garmentRates;
  const label=(title:string,input:HTMLElement)=>h('label',{class:'f'},h('span',{},title),input);
  function text(value:string,title:string,maxLength:number,on:(v:string)=>void) {
    const input=h('input',{type:'text',value,maxLength,placeholder:title,'aria-label':title});
    input.oninput=()=>on(input.value);
    return input;
  }
  const rateLabel=(range:string)=>(quotePriceIncludesPrint(ed)?'Цена с нанесением за ':'Цена за ')+range+' шт.';
  function ratesTable(row:ProductOption['rates']) {
    const ranges=garmentRangeLabels(starts);
    return h('div',{class:'scroll-x'},h('table',{class:'t variant-rates','aria-label':quotePriceIncludesPrint(ed)?'Цены с нанесением':'Цены изделия без нанесения',style:{minWidth:Math.max(440,starts.length*115)+'px'}},
      h('thead',{},h('tr',{},...ranges.map(range=>h('th',{class:'garment-range-header'},range+' шт.')))),
      h('tbody',{},h('tr',{},...row.map((v,i)=>{
        const input=h('input',{type:'number',step:0.01,min:0.01,max:1000000,value:v ?? '',placeholder:'—','aria-label':rateLabel(ranges[i])});
        input.oninput=()=>row[i]=input.value==='' && !input.validity.badInput ? null : input.valueAsNumber;
        return h('td',{},input);
      })))));
  }
  const allRows=()=>[baseRates,...options.map(o=>o.rates)];
  const rememberStarts=()=>{
    ed.garmentTierStarts=starts.every((v,i)=>v===DEFAULT_GARMENT_TIER_STARTS[i])&&starts.length===DEFAULT_GARMENT_TIER_STARTS.length
      ?undefined:[...starts];
  };
  function updateRangeLabels(){
    const ranges=garmentRangeLabels(starts);
    box.querySelectorAll('.variant-rates').forEach(t=>{
      t.querySelectorAll('.garment-range-header').forEach((th,i)=>th.textContent=ranges[i]+' шт.');
      t.querySelectorAll('input').forEach((input,i)=>input.setAttribute('aria-label',rateLabel(ranges[i])));
    });
  }
  let tierOpen=!!ed.garmentTierStarts;
  function tierEditor(){
    const valid=validGarmentTierStarts(starts);
    const warning=h('div',{class:'warn small-t',hidden:valid},'Границы должны строго возрастать: целые числа от 1 до 100 000.');
    const add=h('button',{type:'button',class:'small',disabled:!valid||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY,onclick:()=>{
      if(!validGarmentTierStarts(starts)||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY)return;
      const last=starts.at(-1)!;
      starts.push(Math.min(MAX_GARMENT_QTY,Math.max(last+1,last*2)));
      allRows().forEach(row=>row.push(null));
      rememberStarts();render();
    }},'＋ Тираж');
    const changed=()=>{
      rememberStarts();updateRangeLabels();
      const ok=validGarmentTierStarts(starts);
      warning.hidden=ok;add.disabled=!ok||starts.length>=MAX_GARMENT_TIERS||starts.at(-1)!>=MAX_GARMENT_QTY;
    };
    return h('details',{class:'option-appearance garment-tiers',open:tierOpen,ontoggle:(event:Event)=>{tierOpen=(event.currentTarget as HTMLDetailsElement).open;}},
      h('summary',{},'Тиражные диапазоны'),
      h('div',{class:'option-fields'},
        h('div',{class:'muted small-t'},'Задайте начало каждого диапазона. Первый начинается с 1 шт., последний действует без верхней границы. Диапазоны общие для всех вариантов изделия, цены у каждого свои.'),
        h('div',{class:'garment-tier-grid'},...starts.map((start,index)=>{
          const input=h('input',{type:'number',min:1,max:MAX_GARMENT_QTY,step:1,value:Number.isFinite(start)?start:'',disabled:index===0,'aria-label':'Тираж от '+(index+1)});
          input.oninput=()=>{starts[index]=input.valueAsNumber;changed();};
          return h('div',{class:'garment-tier-row'},label('От, шт.',input),
            h('button',{type:'button',class:'small danger',disabled:index===0,'aria-label':'Удалить тиражный диапазон '+(index+1),onclick:()=>{
              if(index===0||!confirm('Удалить диапазон и его цены во всех вариантах?'))return;
              starts.splice(index,1);allRows().forEach(row=>row.splice(index,1));
              rememberStarts();render();
            }},'×'));
        })),warning,add));
  }
  function stock(item:Product|ProductOption) {
    const minimum=h('input',{type:'number',min:1,max:100000,step:1,value:item.sewingMinimum ?? '',placeholder:'Не задан','aria-label':isApparel(ed)?'Минимальный тираж пошива':'Минимальный тираж под заказ'});
    minimum.oninput=()=>item.sewingMinimum=minimum.value==='' && !minimum.validity.badInput ? undefined : minimum.valueAsNumber;
    const colors=h('div',{class:'option-colors'});
    function draw() {
      colors.replaceChildren(...item.colors.map((c,i)=>{
        const pick=h('input',{type:'color',value:c.hex,'aria-label':'Складской цвет '+(i+1)});
        pick.oninput=()=>{c.hex=pick.value;c.dark=isDarkColor(c.hex);};
        return h('div',{class:'row'},pick,text(c.name,'Название цвета',40,v=>c.name=v),
          h('button',{class:'small danger','aria-label':'Удалить цвет '+(i+1),onclick:()=>{item.colors.splice(i,1);draw();}},'×'));
      }),h('button',{class:'small',disabled:item.colors.length>=40,onclick:()=>{
        let hex='#808080';
        while (item.colors.some(c=>c.hex.toLowerCase()===hex)) hex='#'+(parseInt(hex.slice(1),16)+1).toString(16);
        item.colors.push({name:'',hex,dark:isDarkColor(hex)});draw();
      }},'＋ Цвет'));
    }
    draw();
    return h('div',{class:'grid2'},h('div',{class:'f'},h('span',{},'Складские цвета'),colors),
      label(isApparel(ed)?'Минимальный тираж пошива, шт.':'Минимальный тираж под заказ, шт.',minimum));
  }
  /** No special product category: these controls work on named meshes of any volume GLB. */
  function appearance(o:ProductOption,stockPanel:HTMLElement,scheme?:NonNullable<ProductOption['colorways']>[number],onChange?:()=>void) {
    const owner=scheme??o;
    const details=h('details',{class:'option-appearance',open:!!owner.visual&&!scheme});
    const body=h('div',{class:'option-fields'});
    const bindings=()=>ed.glbBindings??[];
    const validColorMeshes=()=>bindings().filter(b=>b.role==='fabric'||b.role==='static').map(b=>b.mesh);
    const validHeatMeshes=()=>bindings().filter(b=>b.role==='print'||b.role==='fabric'||b.role==='static').map(b=>b.mesh);
    const isPrintMesh=(key:string)=>bindings().some(b=>b.mesh===key&&b.role==='print');
    const hasGlitterPrint=()=>owner.visual?.glitter?.meshKeys.some(isPrintMesh)===true;
    const syncGlitterPrintColor=()=>{
      const v=owner.visual;
      if(v?.glitter&&hasGlitterPrint()){
        v.fixedColor=v.glitter.color;
        if(v.heatReveal)v.heatReveal.hotColor=v.glitter.color;
      }
    };
    const ensure=()=>owner.visual??={};
    const clean=()=>{
      const v=owner.visual;
      if(v?.menuColorMeshKey&&!v.meshColors?.some(c=>c.meshKey===v.menuColorMeshKey)&&!v.glitter?.meshKeys.includes(v.menuColorMeshKey))delete v.menuColorMeshKey;
      if(v?.meshColors?.length===0)delete v.meshColors;
      if(!scheme&&v&&!v.fixedColor&&!v.heatReveal&&!v.glitter&&!v.meshColors?.length)delete o.visual;
    };
    function redraw(){
      const v=owner.visual;
      if(!scheme)stockPanel.classList.toggle('hidden',productMode(ed)==='volume'&&!!v?.fixedColor);
      if(productMode(ed)!=='volume'){
        body.replaceChildren(h('div',{class:'warn small-t'},'Настройки внешнего вида доступны только для объёмных изделий.'),
          h('button',{class:'small danger',type:'button',onclick:()=>{delete o.visual;render();}},'Удалить настройки внешнего вида'));
        return;
      }
      const fixed=h('input',{type:'checkbox',checked:!!v?.fixedColor,disabled:!!v?.heatReveal||hasGlitterPrint(),'aria-label':'Фиксированный цвет варианта'});
      fixed.onchange=()=>{
        if(fixed.checked)ensure().fixedColor=o.colors[0]?.hex??'#ffffff';
        else if(owner.visual)delete owner.visual.fixedColor;
        clean();redraw();
      };
      const fixedPicker=h('input',{type:'color',value:v?.fixedColor??'#ffffff','aria-label':'Цвет корпуса варианта'});
      fixedPicker.oninput=()=>{
        const a=ensure();a.fixedColor=fixedPicker.value;
        if(a.heatReveal)a.heatReveal.hotColor=fixedPicker.value;
        if(a.glitter&&hasGlitterPrint()){
          a.glitter.color=fixedPicker.value;
          if(glitterPicker)glitterPicker.value=a.glitter.color;
        }
        refreshMenuPreview();
      };
      const available=validColorMeshes();
      const colors=v?.meshColors??[];
      const free=()=>available.filter(key=>!colors.some(c=>c.meshKey===key)&&!v?.heatReveal?.meshKeys.includes(key));
      const rows=colors.map((item,i)=>{
        const choices=[item.meshKey,...free()];
        const mesh=h('select',{'aria-label':'Меш цвета '+(i+1)},...choices.map(key=>h('option',{value:key,selected:key===item.meshKey},meshDisplayName(ed,key)+(available.includes(key)?'':' (нет подходящей привязки)'))));
        mesh.onchange=()=>{if(v?.menuColorMeshKey===item.meshKey&&!v.glitter?.meshKeys.includes(item.meshKey))v.menuColorMeshKey=mesh.value;item.meshKey=mesh.value;redraw();};
        const color=h('input',{type:'color',value:item.color,'aria-label':'Цвет детали '+item.meshKey});
        color.oninput=()=>{item.color=color.value;refreshMenuPreview();};
        return h('div',{class:'row'},mesh,color,h('button',{class:'small danger',type:'button','aria-label':'Удалить цвет детали '+item.meshKey,onclick:()=>{colors.splice(i,1);clean();redraw();}},'×'));
      });
      const add=h('button',{class:'small',type:'button',disabled:!free().length||colors.length>=100,onclick:()=>{
        const next=ensure();(next.meshColors??=[]).push({meshKey:free()[0],color:'#ffffff'});redraw();
      }},'＋ Цвет детали модели');
      const heatPrintMeshes=()=>bindings().filter(b=>b.role==='print'&&!v?.glitter?.meshKeys.includes(b.mesh)).map(b=>b.mesh);
      const heat=h('input',{type:'checkbox',checked:!!v?.heatReveal,disabled:!v?.heatReveal&&!heatPrintMeshes().length,'aria-label':'Демонстрация термохромного покрытия'});
      heat.onchange=()=>{
        if(heat.checked){
          const next=ensure();
          next.fixedColor??='#ffffff';
          next.heatReveal={meshKeys:heatPrintMeshes().slice(0,100),coldColor:'#1a1a1a',hotColor:next.fixedColor};
        }else if(owner.visual)delete owner.visual.heatReveal;
        clean();redraw();
      };
      const effect=v?.heatReveal;
      const preview=showOption&&ed.glbUrl?h('div',{class:'row'},
        h('button',{class:'small',type:'button',onclick:()=>showOption(o,false,scheme?.id)},effect?'Показать холодное покрытие':'Показать на 3D'),
        effect?h('button',{class:'small',type:'button',onclick:()=>showOption(o,true,scheme?.id)},'Прогреть'):null):null;
      const heatFields=effect?(()=>{
        const cooler=h('input',{type:'color',value:effect.coldColor,'aria-label':'Цвет холодного покрытия'});
        cooler.oninput=()=>{effect.coldColor=cooler.value;refreshMenuPreview();};
        const eligible=validHeatMeshes().filter(key=>!colors.some(c=>c.meshKey===key)&&!v?.glitter?.meshKeys.includes(key));
        const keys=[...new Set([...eligible,...validHeatMeshes().filter(key=>v?.glitter?.meshKeys.includes(key)),...effect.meshKeys])];
        const choices=keys.map(key=>{
          const cb=h('input',{type:'checkbox',checked:effect.meshKeys.includes(key),disabled:!effect.meshKeys.includes(key)&&!eligible.includes(key),'aria-label':'Прогрев '+key});
          cb.onchange=()=>{
            if(cb.checked&&(!eligible.includes(key)||effect.meshKeys.length>=100)){cb.checked=false;return;}
            effect.meshKeys=cb.checked?[...new Set([...effect.meshKeys,key])]:effect.meshKeys.filter(k=>k!==key);
            redraw();
          };
          return h('label',{class:'row small-t'},cb,meshDisplayName(ed,key)+(eligible.includes(key)?'':v?.glitter?.meshKeys.includes(key)?' (глиттер)':' (проверьте привязку)'));
        });
        return h('div',{class:'option-fields'},
          label('Холодный цвет',cooler),
          h('span',{class:'small-t muted'},'После прогрева покрытие приобретает цвет корпуса (см. выше), а принт проявляется. Выберите наружные детали, которые меняют цвет; ручку и внутреннюю часть обычно не включают.'),
          h('div',{class:'option-heat-meshes',style:{maxHeight:'180px',overflowY:'auto'}},...choices),
          !keys.length?h('span',{class:'warn small-t'},'Сначала загрузите модель и настройте привязки мешей.'):null);
      })():null;
      const glitterEligible=()=>validHeatMeshes().filter(key=>!v?.heatReveal?.meshKeys.includes(key));
      const glitterToggle=h('input',{type:'checkbox',checked:!!v?.glitter,disabled:!v?.glitter&&!glitterEligible().length,'aria-label':'Покрытие с глиттером'});
      glitterToggle.onchange=()=>{
        if(glitterToggle.checked){
          const eligible=glitterEligible();
          if(!eligible.length){glitterToggle.checked=false;return;}
          const preferred=bindings().filter(b=>(b.role==='print'||b.role==='fabric')&&eligible.includes(b.mesh)).map(b=>b.mesh);
          const next=ensure();
          next.glitter={meshKeys:(preferred.length?preferred:[eligible[0]]).slice(0,100),color:next.fixedColor??o.colors[0]?.hex??'#ffffff'};
          syncGlitterPrintColor();
        }else if(owner.visual)delete owner.visual.glitter;
        clean();redraw();
      };
      let glitterPicker:HTMLInputElement|undefined;
      const glitterFields=v?.glitter?(()=>{
        const glitter=v.glitter!;
        const picker=h('input',{type:'color',value:glitter.color,'aria-label':'Цвет глиттера'});
        glitterPicker=picker;
        picker.oninput=()=>{
          glitter.color=picker.value;
          syncGlitterPrintColor();
          if(hasGlitterPrint())fixedPicker.value=glitter.color;
          refreshMenuPreview();
        };
        const eligible=glitterEligible();
        const keys=[...new Set([...validHeatMeshes(),...glitter.meshKeys])];
        const choices=keys.map(key=>{
          const cb=h('input',{type:'checkbox',checked:glitter.meshKeys.includes(key),disabled:!eligible.includes(key)&&!glitter.meshKeys.includes(key),'aria-label':'Глиттер '+key});
          cb.onchange=()=>{
            if(cb.checked&&(!eligible.includes(key)||glitter.meshKeys.length>=100)){cb.checked=false;return;}
            glitter.meshKeys=cb.checked?[...new Set([...glitter.meshKeys,key])]:glitter.meshKeys.filter(k=>k!==key);
            if(!glitter.meshKeys.length){delete v.glitter;}
            else syncGlitterPrintColor();
            clean();redraw();
          };
          return h('label',{class:'row small-t'},cb,meshDisplayName(ed,key)+(eligible.includes(key)?'':v.heatReveal?.meshKeys.includes(key)?' (термохромное покрытие)':' (проверьте привязку)'));
        });
        return h('div',{class:'option-fields'},
          label('Цвет глиттера',picker),
          h('span',{class:'small-t muted'},'Выберите видимые части модели с блестящим покрытием. На них цвет глиттера заменяет обычный цвет детали. Прогрев и глиттер нельзя применить к одной и той же части.'),
          h('span',{class:'small-t muted'},'Если покрытие нанесено на печатную область, цвет корпуса синхронизируется с цветом глиттера для совпадения развёртки и 3D.'),
          h('div',{class:'option-heat-meshes option-glitter-meshes',style:{maxHeight:'180px',overflowY:'auto'}},...choices),
          !eligible.length?h('span',{class:'warn small-t'},'Нет доступных видимых деталей без прогрева. Снимите неподходящую привязку или отключите покрытие.'):null);
      })():null;
      const menuMeshes=[...new Set([...colors.map(c=>c.meshKey),...(v?.glitter?.meshKeys??[])])];
      const menuSelect=h('select',{'aria-label':'Цвет в меню'},
        h('option',{value:'',selected:!v?.menuColorMeshKey},'Цвет корпуса (по умолчанию)'),
        ...menuMeshes.map(key=>h('option',{value:key,selected:key===v?.menuColorMeshKey},meshDisplayName(ed,key))));
      const menuSwatch=h('span',{class:'sw option-menu-preview','aria-hidden':'true',style:{display:'inline-block',width:'26px',height:'26px',flexShrink:'0'}});
      function refreshMenuPreview(){
        const color=optionMenuColor(ed,o.id,scheme?.id);
        menuSwatch.style.backgroundColor=color?.hex??o.colors[0]?.hex??'#ffffff';
        menuSwatch.title=color?.hex??'Цвет корпуса';
        onChange?.();
      }
      menuSelect.onchange=()=>{
        if(menuSelect.value)ensure().menuColorMeshKey=menuSelect.value;
        else if(owner.visual)delete owner.visual.menuColorMeshKey;
        clean();refreshMenuPreview();
      };
      refreshMenuPreview();
      body.replaceChildren(
        ...(!scheme?[h('label',{class:'row'},fixed,'Фиксированный цвет корпуса (только этот складской цвет)')]:[]),
        ...(v?.fixedColor?[label(effect?'Цвет корпуса после прогрева':'Цвет корпуса',fixedPicker)]:[]),
        h('div',{class:'small-t muted'},'Цвета отдельных непечатных мешей, например внутренней части и ручки.'),
        ...rows,add,
        h('div',{class:'row'},h('div',{class:'grow'},label('Цвет в меню',menuSelect)),menuSwatch),
        h('div',{class:'small-t muted'},'Выберите, цвет какой части показывать в списке вариантов. Это не меняет цвет модели или печати.'),
        ...(!bindings().length?[h('div',{class:'small-t muted'},'Названия деталей станут доступны после загрузки GLB и настройки привязок.')]:[]),
        h('label',{class:'row'},heat,'Термохромное покрытие (хамелеон)'),
        ...(heatFields?[heatFields]:[]),
        h('label',{class:'row'},glitterToggle,'Покрытие с глиттером'),
        ...(glitterFields?[glitterFields]:[]),...(preview?[preview]:[]));
    }
    details.append(h('summary',{},'Внешний вид 3D'),body);
    redraw();
    return details;
  }
  /** One price group, several independently configured physical colorways. */
  function colorways(o:ProductOption,stockPanel:HTMLElement) {
    const wrap=h('div',{class:'option-fields option-colorways'});
    const eligible=()=> {
      const schemes=o.colorways??[];
      return (ed.glbBindings??[]).filter(b=>(b.role==='fabric'||b.role==='static')&&schemes.every(c=>!c.visual.heatReveal?.meshKeys.includes(b.mesh)&&!c.visual.glitter?.meshKeys.includes(b.mesh)));
    };
    const newVisual=():ProductOptionVisual=>({fixedColor:o.colors[0]?.hex??'#ffffff'});
    const existingVisual=():ProductOptionVisual=>{
      const visual=structuredClone(o.visual??newVisual());
      visual.fixedColor??=o.colors[0]?.hex??'#ffffff';
      return visual;
    };
    const open=new Set<string>(o.colorways?.length===1?[o.colorways[0].id]:[]);
    function redraw(){
      wrap.replaceChildren();
      const schemes=o.colorways;
      if(!schemes?.length){
        wrap.append(h('div',{class:'small-t muted'},'Все цвета с одной ценой можно объединить в этот вариант, сохранив отдельный внешний вид каждого цвета.'),
          h('button',{class:'small',type:'button',onclick:()=>{
            const visual=existingVisual(), first={id:uuid(),name:o.name||o.colors.find(c=>c.hex.toLowerCase()===visual.fixedColor?.toLowerCase())?.name||'Основной цвет',visual};
            o.colorways=[first];o.colorwaySettings={locked:true};delete o.visual;
            open.add(first.id);render();
          }},'＋ Добавить цветовые исполнения'));
        return;
      }
      stockPanel.classList.add('hidden');
      const settings=o.colorwaySettings??={locked:true};
      const targetsBox=h('div',{class:'option-fields'});
      function drawTargets(){
        const targets=settings.customTargets;
        const possible=eligible();
        const allGlitter=schemes!.every(c=>!!c.visual.glitter);
        const minimum=h('input',{type:'number',min:1,max:100000,step:1,value:o.sewingMinimum??'',placeholder:'Не задан','aria-label':'Минимальный тираж под заказ'});
        minimum.oninput=()=>o.sewingMinimum=minimum.value===''&&!minimum.validity.badInput?undefined:minimum.valueAsNumber;
        targetsBox.replaceChildren();
        if(settings.locked)return;
        // Invalid stored targets remain visible as warnings until explicitly deselected.
        const list=[...new Set([...possible.map(b=>b.mesh),...(targets?.meshKeys??[])])];
        const targetChange=(update:(t:NonNullable<typeof settings.customTargets>)=>void)=>{
          const t=settings.customTargets??={};
          update(t);drawTargets();
        };
        const targetCheck=(title:string,checked:boolean,allowed:boolean,update:()=>void)=>{
          const input=h('input',{type:'checkbox',checked,disabled:!allowed&&!checked,'aria-label':title});
          input.onchange=update;
          return h('label',{class:'row small-t'},input,title+(!allowed&&checked?' (недоступно — снимите)':''));
        };
        targetsBox.append(h('div',{class:'small-t muted'},'Выберите детали, которые меняют цвет вместе при выборе своего оттенка. Остальные части сохраняют цвет выбранного исполнения.'),
          targetCheck('Корпус / печатная область',!!targets?.body,true,()=>targetChange(t=>{if(t.body)delete t.body;else t.body=true;})),
          ...list.map(key=>targetCheck(meshDisplayName(ed,key),!!targets?.meshKeys?.includes(key),possible.some(b=>b.mesh===key),()=>targetChange(t=>{
            const keys=t.meshKeys??[];t.meshKeys=keys.includes(key)?keys.filter(k=>k!==key):[...keys,key];
            if(!t.meshKeys.length)delete t.meshKeys;
          }))),
          label('Минимальный тираж своего цвета, шт.',minimum),
          targetCheck('Цвет глиттера',!!targets?.glitter,allGlitter,()=>targetChange(t=>{if(t.glitter)delete t.glitter;else t.glitter=true;})),
          ...(!allGlitter?[h('div',{class:'muted small-t'},'Цвет блёсток доступен для изменения, когда глиттер задан во всех исполнениях.')]:[]),
          ...(!targets?.body&&!targets?.glitter&&!targets?.meshKeys?.length?[h('div',{class:'warn small-t'},'Выберите хотя бы одну деталь для произвольного цвета.')]:[]));
      }
      const lock=h('input',{type:'checkbox',checked:settings.locked,'aria-label':'Только заданные цвета'});
      lock.onchange=()=>{
        settings.locked=lock.checked;
        if(settings.locked)delete settings.customTargets;
        else settings.customTargets={body:true};
        drawTargets();
      };
      wrap.append(h('strong',{},'Цветовые исполнения'),
        h('div',{class:'muted small-t'},'Цена и свойства общие. Клиент выбирает одно из этих исполнений в разделе «Цвет изделия». Первое исполнение используется по умолчанию.'),
        h('label',{class:'row'},lock,'Только заданные цвета'),targetsBox);
      drawTargets();
      for(const [index,c] of schemes.entries()){
        const swatch=h('span',{class:'sw option-menu-preview colorway-swatch','aria-hidden':'true'});
        const title=h('strong',{class:'grow'},c.name||'Новый цвет');
        const badge=h('span',{class:'muted small-t'});
        const change=()=>{
          const shown=optionMenuColor(ed,o.id,c.id);
          swatch.style.backgroundColor=shown?.hex??c.visual.fixedColor??'#ffffff';
          swatch.title=shown?.hex??'Цвет корпуса';
          title.textContent=c.name||'Новый цвет';
          badge.textContent=[c.visual.heatReveal?'Хамелеон':'',c.visual.glitter?'Глиттер':''].filter(Boolean).join(' · ');
          drawTargets();
        };
        const details=h('details',{class:'option-appearance colorway-card',open:open.has(c.id)});
        details.ontoggle=()=>{if(details.open)open.add(c.id);else open.delete(c.id);};
        const name=text(c.name,'Название цвета',80,v=>{c.name=v;change();});
        details.append(h('summary',{},h('span',{class:'colorway-summary'},swatch,title,badge,index===0?h('span',{class:'muted small-t'},'По умолчанию'):null)),
          h('div',{class:'option-fields'},label('Название цвета',name),
            h('div',{class:'row'},
              h('button',{class:'small',type:'button',disabled:schemes.length>=40,onclick:()=>{
                const copy={id:uuid(),name:'',visual:structuredClone(c.visual)};
                schemes.splice(index+1,0,copy);open.add(copy.id);redraw();
              }},'Дублировать цвет'),
              h('button',{class:'small',type:'button',disabled:index===0,onclick:()=>{
                schemes.splice(index,1);schemes.unshift(c);redraw();
              }},'Сделать основным'),
              h('button',{class:'small danger',type:'button',disabled:schemes.length===1,onclick:()=>{
                if(!confirm('Удалить цвет «'+c.name+'»?'))return;
                schemes.splice(index,1);open.delete(c.id);redraw();
              }},'Удалить цвет')),
            appearance(o,stockPanel,c,change)));
        change();wrap.append(details);
      }
      wrap.append(h('button',{class:'small',type:'button',disabled:schemes.length>=40,onclick:()=>{
        const c={id:uuid(),name:'',visual:structuredClone(schemes[0]?.visual??newVisual())};
        schemes.push(c);open.add(c.id);redraw();
      }},'＋ Добавить цвет'),
      ...(schemes.length===1?[h('button',{class:'small',type:'button',onclick:()=>{
        if(!confirm('Вернуться к одному фиксированному внешнему виду?'))return;
        o.visual=structuredClone(schemes[0].visual);
        delete o.colorways;delete o.colorwaySettings;render();
      }},'Вернуться к одному цвету')]:[]));
    }
    redraw();return wrap;
  }
  function card(o:ProductOption,index:number) {
    const props=h('div',{class:'option-fields'});
    function fields() {
      props.replaceChildren(...o.properties.map((a,i)=>h('div',{class:'row'},
        text(a.name,'Свойство',40,v=>a.name=v),text(a.value,'Значение',100,v=>a.value=v),
        h('button',{class:'small danger','aria-label':'Удалить свойство',onclick:()=>{o.properties.splice(i,1);fields();}},'×'))),
        h('div',{},h('button',{class:'small',disabled:o.properties.length>=12,onclick:()=>{
          o.properties.push({name:'',value:''});fields();
        }},'＋ Свойство')));
    }
    fields();
    const stockPanel=stock(o);
    return h('section',{class:'option-card'},
      h('div',{class:'row'},h('h3',{class:'grow'},'Вариант '+(index+1)),
        h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
          const copy=structuredClone(o);
          copy.id=uuid();copy.name='';copy.rates=emptyRates(starts);
          if(copy.colorways)copy.colorways=copy.colorways.map(c=>({...c,id:uuid()}));
          options.splice(index+1,0,copy);render(copy);
        }},'Дублировать'),
        h('button',{class:'small danger',onclick:()=>{
          if (!confirm('Удалить вариант «'+(o.name || index+1)+'» и его настройки?'+(options.length===1?' Вернутся настройки основной модели.':''))) return;
          options.splice(index,1);render();
        }},'Удалить вариант')),
      label('Название варианта',text(o.name,'Название варианта',80,v=>o.name=v)),
      props,ratesTable(o.rates),stockPanel,
      ...(!o.colorways?.length&&(productMode(ed)==='volume'||o.visual)?[appearance(o,stockPanel)]:[]),
      ...(productMode(ed)==='volume'?[colorways(o,stockPanel)]:o.colorways?.length?[h('div',{class:'option-appearance option-fields'},
        h('div',{class:'warn small-t'},'Цветовые исполнения доступны только для объёмных изделий. Верните режим объёмного изделия либо удалите исполнения.'),
        h('button',{class:'small danger',type:'button',onclick:()=>{
          if(!confirm('Удалить все цветовые исполнения варианта?'))return;
          delete o.colorways;delete o.colorwaySettings;render();
        }},'Удалить цветовые исполнения'))]:[]));
  }
  function render(focus?:ProductOption) {
    const included=quotePriceIncludesPrint(ed);
    box.replaceChildren(h('h2',{},included?'Варианты и цены с нанесением':'Варианты и цены изделия'),
      h('div',{class:'muted small-t'},'Цена в рублях за штуку '+(included?'с нанесением':'без печати')+' '+(sizeMode(ed)==='fixed'?'по общему тиражу.':'по сумме всех размеров.')+' Пустая ячейка означает «по запросу».'+(included?' Отдельный расчёт нанесения не требуется.':'')),
      h('div',{class:'muted small-t'},isApparel(ed)?'У вариантов общие лекала и размерная сетка. Для каждого можно задать ткань, плотность и другие свойства. Цвета вне склада доступны под пошив. При тираже ниже минимума клиент сможет отправить заявку на согласование.':'У вариантов общие зоны нанесения и модель. Можно задать материал, объём, характеристики и цвета. Цвета вне склада доступны под заказ. При тираже ниже минимума клиент сможет отправить заявку на согласование.'),
      ...(previousRates ? [h('div',{class:'warn'},'У этой модели были цены по прежней сетке тиражей. Заполните новые ставки перед публикацией.')] : []),
      tierEditor(),
      ...(options.length ? options.map(card) : [ratesTable(baseRates),stock(ed)]),
      h('div',{},h('button',{class:'small',disabled:options.length>=50,onclick:()=>{
        const o:ProductOption={id:uuid(),name:'',properties:[],colors:structuredClone(ed.colors),
          rates:options.length ? emptyRates(starts) : baseRates.slice(),sewingMinimum:ed.sewingMinimum};
        options.push(o);render(o);
      }},'＋ Добавить вариант')));
    if (focus) box.querySelectorAll<HTMLInputElement>('input[aria-label="Название варианта"]')[options.indexOf(focus)]?.focus();
  }
  render();
  return {ratesBox:box,refreshMode:()=>render(),refreshMeshes:()=>render(),validateOptions(){
    if(!validGarmentTierStarts(starts))throw new ApiError('Границы тиража должны строго возрастать, начиная с 1, до 100 000.');
    const problem=optionProblem(options,starts);
    if (problem) throw new ApiError(problem);
    const visualProblem=optionVisualProblems(ed,false)[0];
    if(visualProblem)throw new ApiError(visualProblem);
    if (!validRow(baseRates,starts)) throw new ApiError('Укажите положительные цены с точностью до копейки.');
    if (!validMinimum(ed.sewingMinimum)) throw new ApiError('Укажите целый минимальный тираж от 1 до 100 000.');
    if (new Set(ed.colors.map(c=>c.hex.toLowerCase())).size!==ed.colors.length) throw new ApiError('Складские цвета должны различаться.');
  }};
}
