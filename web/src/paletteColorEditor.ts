/// <reference types="vite/client" />
import { h } from './api';
import {
  type RGB, type HSV, type LAB, type CMYK,
  parsePaletteHex, rgbToPaletteHex, paletteRgbToHsv, paletteHsvToRgb,
  paletteRgbToLab, paletteLabToRgb, paletteRgbToCmyk, paletteCmykToRgb,
} from './paletteColorMath';
import {screenRgbToLabD50,screenLabD50ToRgb} from '../../shared/screenColorLab';
import './paletteColorEditor.css';

export interface PaletteColorValue {
  code: string;
  name: string;
  description: string;
  hex: string;
  /** Native values only used when the same editor is opened for a printing ink book. */
  labD50?: LAB;
  cmyk?: CMYK;
}
export interface PaletteColorEditorOptions {
  screen?: { referenceOnly: boolean };
}

type Model = 'hsv' | 'rgb' | 'lab' | 'cmyk';
type Mode = Model | 'hex';
type FieldSpec = {label:string; unit?:string; min:number; max:number; integer?:boolean};
const modelFields: Record<Model, FieldSpec[]> = {
  hsv: [
    {label:'H',unit:'°',min:0,max:360},
    {label:'S',unit:'%',min:0,max:100},
    {label:'B',unit:'%',min:0,max:100},
  ],
  rgb: ['R','G','B'].map(label=>({label,min:0,max:255,integer:true})),
  lab: [
    {label:'L',min:0,max:100},
    {label:'a',min:-128,max:127},
    {label:'b',min:-128,max:127},
  ],
  cmyk: ['C','M','Y','K'].map(label=>({label,unit:'%',min:0,max:100})),
};
const defaultGroupName: Record<Model,string> = {hsv:'HSB',rgb:'RGB',lab:'LAB · D65/2°',cmyk:'CMYK'};
const clamped = (value:number) => Math.min(100,Math.max(0,value));
const format = (n:number) => String(Math.round(n*10)/10);

/** Отдельный диалог админки. При ошибке save() остаётся открытым, введённые данные не теряются. */
export function openPaletteColorEditor(
  initial: Partial<PaletteColorValue> = {},
  save?: (value: PaletteColorValue) => Promise<void>,
  options: PaletteColorEditorOptions = {},
): Promise<PaletteColorValue | null> {
  const editing = initial.hex !== undefined;
  const screen = options.screen;
  const groupName = {...defaultGroupName,lab:screen?'LAB · D50/2°':defaultGroupName.lab};
  const initialLab = screen && initial.labD50 ? [...initial.labD50] as LAB : undefined;
  const initialCmyk = screen?.referenceOnly && initial.cmyk ? [...initial.cmyk] as CMYK : undefined;
  let labD50 = initialLab;
  let nativeCmyk = initialCmyk;
  const original = parsePaletteHex(initial.hex ?? '') ?? [168,9,9] as RGB;
  let rgb:RGB = [...original];
  let hsv:HSV = paletteRgbToHsv(rgb);
  let result: PaletteColorValue | null = null;
  let busy = false;
  let invalidMode: Mode | undefined;
  let clipped = initialLab ? screenLabD50ToRgb(initialLab).clipped : false;
  const titleId = 'palette-color-editor-title';
  const dialog = h('dialog',{class:'palette-color-editor','aria-labelledby':titleId});
  const form = h('form',{noValidate:true});
  const close = h('button',{type:'button',class:'ghost pce-close','aria-label':'Закрыть'},'×');
  const cancel = h('button',{type:'button'},'Отмена');
  const submit = h('button',{type:'submit',class:'primary'},editing?'Сохранить цвет':'Добавить цвет');
  const code = h('input',{type:'text',name:'code',maxLength:80,value:initial.code ?? '',placeholder:'Например, 51-08'});
  const name = h('input',{type:'text',name:'name',maxLength:100,value:initial.name ?? '',placeholder:screen?'Например, PANTONE 185 C':'Например, бордовый'});
  const description = h('textarea',{name:'description',maxLength:500,rows:2,value:initial.description ?? '',placeholder:'Комментарий к оттенку'});
  const field = (label:string,control:HTMLElement) => h('label',{class:'f'},h('span',{},label),control);
  const inputError = h('p',{class:'pce-error err','aria-live':'polite'});
  const gamutStatus = h('p',{class:'pce-gamut warn','aria-live':'polite'});
  const apiError = h('p',{class:'pce-error err',role:'alert'});
  const squareMarker = h('span',{class:'pce-sv-target','aria-hidden':'true'});
  const square = h('div',{class:'pce-sv',tabIndex:0,role:'group',
    'aria-label':'Насыщенность и яркость. Стрелки вправо и влево меняют насыщенность, вверх и вниз — яркость.'},squareMarker);
  const hue = h('input',{type:'range',min:0,max:360,step:1,class:'pce-hue','aria-label':'Цветовой тон'});
  const swatch = h('div',{class:'pce-swatch',role:'img'});
  const referenceSwatch = h('div',{class:'pce-swatch',role:'img','aria-label':'Исходный цвет '+rgbToPaletteHex(original),style:{backgroundColor:rgbToPaletteHex(original)}});
  const reset = h('button',{type:'button',class:'small pce-reset'},'Вернуть текущий');
  const fields: Record<Model,HTMLInputElement[]> = {hsv:[],rgb:[],lab:[],cmyk:[]};
  const groups = {} as Record<Model,HTMLFieldSetElement>;
  for (const model of Object.keys(modelFields) as Model[]) {
    const specs = modelFields[model];
    groups[model] = h('fieldset',{class:'pce-model'},h('legend',{},groupName[model]));
    specs.forEach(spec=>{
      const control = h('input',{type:'number',inputMode:spec.integer?'numeric':'decimal',
        min:spec.min,max:spec.max,step:spec.integer?1:'any','aria-label':groupName[model]+' '+spec.label});
      fields[model].push(control);
      groups[model].append(h('label',{class:'pce-number'},h('span',{},spec.label),control,h('small',{},spec.unit ?? '')));
      control.addEventListener('input',()=>applyModel(model));
    });
  }
  const hex = h('input',{type:'text',name:'hex',maxLength:7,spellcheck:false,autocomplete:'off','aria-label':'HEX'});
  hex.addEventListener('input',()=>{
    const parsed = parsePaletteHex(hex.value);
    if (!parsed) return markInvalid('hex','Введите шесть шестнадцатеричных цифр HEX, например #a80909.');
    setRgb(parsed,'hex');
  });
  hex.addEventListener('blur',()=>{ if (invalidMode !== 'hex') hex.value=rgbToPaletteHex(rgb); });

  function markInvalid(mode:Mode, message:string) {
    invalidMode = mode;
    inputError.textContent = message;
  }

  function render(except?: Mode) {
    invalidMode = undefined;
    inputError.textContent = '';
    gamutStatus.textContent = clipped ? screen && labD50 ? 'Цвет LAB выходит за охват sRGB. Исходные значения Lab сохранены; экранный HEX приблизителен.' : 'Цвет LAB выходит за охват sRGB. Сохраняется ближайший экранный HEX (каналы ограничены).' : '';
    const values:Record<Model,number[]> = {hsv,rgb,lab:screen?(labD50??screenRgbToLabD50(rgb)):paletteRgbToLab(rgb),cmyk:nativeCmyk??paletteRgbToCmyk(rgb)};
    for (const model of Object.keys(values) as Model[]) {
      if (model===except) continue;
      const nativePrecision=(model==='lab'&&labD50)||(model==='cmyk'&&nativeCmyk);
      values[model].forEach((value,i)=>fields[model][i].value=nativePrecision?String(value):format(value));
    }
    const value = rgbToPaletteHex(rgb);
    if (except!=='hex') hex.value=value;
    square.style.backgroundColor = 'hsl('+hsv[0]+' 100% 50%)';
    squareMarker.style.left=hsv[1]+'%';
    squareMarker.style.top=(100-hsv[2])+'%';
    square.setAttribute('aria-label','Насыщенность '+format(hsv[1])+'%, яркость '+format(hsv[2])+'%. Изменяйте стрелками.');
    hue.value=String(Math.round(hsv[0]));
    swatch.style.backgroundColor=value;
    swatch.setAttribute('aria-label','Новый цвет '+value);
  }
  function updateNative(value:RGB, native?:{labD50?:LAB;cmyk?:CMYK}) {
    if (!screen) return;
    if (native) {
      labD50 = native.labD50;
      nativeCmyk = native.cmyk;
    } else if (value.some((channel,i)=>channel!==rgb[i])) {
      // A color selected via the screen models is a new RGB value, not a physical Lab/CMYK measurement.
      labD50=undefined;nativeCmyk=undefined;
    }
  }
  function setRgb(value:RGB, except?:Mode, isClipped = false, native?:{labD50?:LAB;cmyk?:CMYK}) {
    updateNative(value,native);
    rgb=value;
    hsv=paletteRgbToHsv(rgb,hsv[0]);
    clipped=labD50?screenLabD50ToRgb(labD50).clipped:isClipped;
    render(except);
  }
  function setHsv(value:HSV, except?:Mode) {
    hsv=value;
    const chosen=paletteHsvToRgb(hsv);
    updateNative(chosen);
    rgb=chosen;
    clipped=labD50?screenLabD50ToRgb(labD50).clipped:false;
    render(except);
  }
  function applyModel(model:Model) {
    const values=fields[model].map(input=>input.valueAsNumber);
    if (values.some((v,i)=>{
      const spec=modelFields[model][i];
      return !Number.isFinite(v)||v<spec.min||v>spec.max||(spec.integer&&!Number.isInteger(v));
    })) {
      return markInvalid(model,'Проверьте диапазоны значений '+groupName[model]+'.');
    }
    if(model==='hsv') setHsv(values as HSV,'hsv');
    if(model==='rgb') setRgb(values as RGB,'rgb');
    if(model==='lab') {
      const lab=values as LAB;
      const converted=screen?screenLabD50ToRgb(lab):paletteLabToRgb(lab);
      setRgb(converted.rgb,'lab',converted.clipped,screen?{labD50:lab}:undefined);
    }
    if(model==='cmyk') setRgb(paletteCmykToRgb(values as CMYK),'cmyk',false,screen?.referenceOnly?{cmyk:values as CMYK}:undefined);
  }

  function pickSv(event:PointerEvent) {
    const rect=square.getBoundingClientRect();
    setHsv([hsv[0],clamped((event.clientX-rect.left)/rect.width*100),clamped(100-(event.clientY-rect.top)/rect.height*100)]);
  }
  let pointer:number|undefined;
  square.addEventListener('pointerdown',event=>{
    if(busy||pointer!==undefined||event.button!==0)return;
    pointer=event.pointerId; square.setPointerCapture(pointer); square.focus({preventScroll:true}); pickSv(event);
  });
  square.addEventListener('pointermove',event=>{if(!busy&&pointer===event.pointerId)pickSv(event);});
  for (const type of ['pointerup','pointercancel','lostpointercapture'] as const) {
    square.addEventListener(type,event=>{if(pointer===event.pointerId)pointer=undefined;});
  }
  square.addEventListener('keydown',event=>{
    if(busy)return;
    const step=event.shiftKey?10:1;
    const x=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0;
    const y=event.key==='ArrowUp'?step:event.key==='ArrowDown'?-step:0;
    if(!x&&!y)return;
    event.preventDefault();
    setHsv([hsv[0],clamped(hsv[1]+x),clamped(hsv[2]+y)]);
  });
  hue.addEventListener('input',()=>setHsv([Number(hue.value),hsv[1],hsv[2]]));
  reset.addEventListener('click',()=>setRgb([...original],undefined,false,screen?{labD50:initialLab,cmyk:initialCmyk}:undefined));

  const split = h('div',{class:'pce-previews'},
    h('div',{},h('span',{},'Новый'),swatch),
    h('div',{},h('span',{},editing?'Текущий':'Начальный'),referenceSwatch),
    editing?reset:null,
  );
  form.append(
    h('header',{class:'pce-header'},h('h2',{id:titleId},editing?'Настройка цвета':'Новый цвет палитры'),close),
    screen?field('Название / код краски',name):h('div',{class:'pce-identity'},field('Артикул / код (видно клиенту)',code),field('Название (видно клиенту)',name)),
    ...(screen?[]:[field('Описание (видно клиенту)',description)]),
    h('div',{class:'pce-main'},
      h('div',{class:'pce-visual'},h('div',{class:'pce-picker'},square,hue),split),
      h('div',{class:'pce-models'},groups.hsv,groups.lab,groups.rgb,groups.cmyk,
        h('label',{class:'pce-hex'},'HEX',hex)),
    ),
    inputError,gamutStatus,
    h('p',{class:'muted small-t'},screen
      ?'LAB (D50, 2°) из книги и вручную введённые значения Lab сохраняются без округления до HEX. RGB, HSB и HEX задают экранный цвет. CMYK без ICC-профиля приблизителен'+(screen.referenceOnly?'; введённые значения CMYK можно сохранить в этой справочной книге.':'.')+' Окончательный цвет проверяется по физическому образцу.'
      :'Все модели связаны с экранным sRGB. LAB (D65, 2°) и CMYK без ICC-профиля — расчётные значения, не новые измерения ткани. Окончательный цвет проверяется по физическому образцу.'),
    apiError,
    h('footer',{class:'pce-footer'},cancel,submit),
  );
  dialog.append(form);
  function closeDialog() { if(!busy)dialog.close(); }
  cancel.addEventListener('click',closeDialog);
  close.addEventListener('click',closeDialog);
  dialog.addEventListener('cancel',event=>{ if(busy)event.preventDefault(); });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy)return;
    apiError.textContent='';
    if(invalidMode){
      const target=invalidMode==='hex'?hex:fields[invalidMode].find(input=>!input.validity.valid||!Number.isFinite(input.valueAsNumber)) ?? fields[invalidMode][0];
      target?.focus();
      return;
    }
    const value:PaletteColorValue={code:code.value.trim()||name.value.trim(),name:name.value.trim(),description:description.value.trim(),hex:rgbToPaletteHex(rgb)};
    if(screen){
      value.code=value.name;
      if(!value.name||value.name.length>100||/[\u0000-\u001f\u007f]/.test(value.name)){
        apiError.textContent='Укажите название краски длиной до 100 символов.';name.focus();return;
      }
      if(labD50)value.labD50=[...labD50];
      if(nativeCmyk)value.cmyk=[...nativeCmyk];
    } else if(!value.code || value.code.length>80 || /[\u0000-\u001f\u007f]/.test(value.code)){
      apiError.textContent='Укажите код цвета или название длиной до 80 символов.';code.focus();return;
    }
    if(!save){result=value;dialog.close();return;}
    busy=true;
    const controls=form.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLButtonElement>('input,textarea,button');
    controls.forEach(control=>control.disabled=true);
    square.tabIndex=-1;
    dialog.setAttribute('aria-busy','true');
    try {
      await save(value);
      result=value;
      dialog.close();
    } catch(error) {
      apiError.textContent=error instanceof Error?error.message:'Не удалось сохранить цвет.';
    } finally {
      busy=false;controls.forEach(control=>control.disabled=false);
      square.tabIndex=0;
      dialog.removeAttribute('aria-busy');
    }
  });
  render();
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true});
    document.body.append(dialog);
    dialog.showModal();
    (screen?name:code).focus();
  });
}
