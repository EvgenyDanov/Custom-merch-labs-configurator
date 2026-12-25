/** Schema marker distinguishes the previous camera-following dynamic/static labels from the new three modes. */
export interface Lighting3DSettings {
  schemaVersion: 2;
  mode: 'off' | 'static' | 'dynamic';
  keyIntensity: number;
  fillIntensity: number;
  rimIntensity: number;
  ambientIntensity: number;
  environmentIntensity: number;
  exposure: number;
  angle: number;
  elevation: number;
}

export const DEFAULT_LIGHTING_3D: Lighting3DSettings = {
  schemaVersion:2,mode:'static',keyIntensity:1.2,fillIntensity:0.55,rimIntensity:0.55,
  ambientIntensity:0.85,environmentIntensity:0.25,exposure:0.73,angle:0,elevation:0,
};

/** Original fixed world-space studio: disabling the new lighting features restores it exactly. */
export const OFF_LIGHTING_3D: Lighting3DSettings = {
  schemaVersion:2,mode:'off',keyIntensity:1.35,fillIntensity:0.45,rimIntensity:0.8,
  ambientIntensity:0.75,environmentIntensity:0.25,exposure:0.73,angle:0,elevation:0,
};

type NumericKey=Exclude<keyof Lighting3DSettings,'mode'|'schemaVersion'>;
export const lighting3DLimits: Record<NumericKey,{min:number;max:number;step:number;title:string;hint:string}> = {
  keyIntensity:{min:0,max:3,step:0.05,title:'Основной свет',hint:'Рельеф, освещённая сторона и складки.'},
  fillIntensity:{min:0,max:2,step:0.05,title:'Заполняющий свет',hint:'Смягчает тёмные участки.'},
  rimIntensity:{min:0,max:2,step:0.05,title:'Контровой свет',hint:'Подсвечивает края модели.'},
  ambientIntensity:{min:0,max:2,step:0.05,title:'Рассеянный свет',hint:'Общая мягкая подсветка без резких перепадов.'},
  environmentIntensity:{min:0,max:1.5,step:0.05,title:'Отражения студии',hint:'Мягкие отражения на ткани, металле и керамике.'},
  exposure:{min:0.2,max:1.5,step:0.01,title:'Общая яркость',hint:'Экспозиция изображения, не цвет изделия.'},
  angle:{min:-45,max:45,step:1,title:'Поворот света, °',hint:'Сместить студийные источники влево или вправо.'},
  elevation:{min:-25,max:25,step:1,title:'Наклон света, °',hint:'Поднять или опустить направление студийного света.'},
};
export const lighting3DKeys=Object.keys(lighting3DLimits) as NumericKey[];
function validNumber(key:NumericKey,value:unknown):value is number {
  const {min,max}=lighting3DLimits[key];
  return typeof value==='number' && Number.isFinite(value) && value>=min && value<=max;
}
function asRecord(value:unknown):Record<string,unknown> {
  return value && typeof value==='object' && !Array.isArray(value)?value as Record<string,unknown>:{};
}
function validMode(mode:unknown):mode is Lighting3DSettings['mode'] {
  return mode==='off'||mode==='static'||mode==='dynamic';
}

export function normalizeLighting3D(value:unknown):Lighting3DSettings {
  const raw=asRecord(value);
  const out={...DEFAULT_LIGHTING_3D};
  if(raw.schemaVersion===2 && validMode(raw.mode))out.mode=raw.mode;
  else if(raw.schemaVersion===undefined) {
    // v1 static was exactly the unmodified original studio, and v1 dynamic
    // followed the viewing angle. Keep those meanings instead of their names.
    if(raw.mode==='static'||raw.mode==='off')out.mode='off';
    else if(raw.mode==='dynamic')out.mode='static';
  }
  for(const key of lighting3DKeys) if(validNumber(key,raw[key]))out[key]=raw[key];
  return out;
}

export function parseLighting3D(value:unknown):Lighting3DSettings {
  const raw=asRecord(value);
  if(raw.schemaVersion!==undefined&&raw.schemaVersion!==2)throw new Error('Неизвестная версия настроек освещения.');
  if(!validMode(raw.mode))throw new Error('Выберите режим освещения.');
  for(const key of lighting3DKeys) {
    if(!validNumber(key,raw[key]))throw new Error('Проверьте значение: '+lighting3DLimits[key].title+'.');
  }
  if(Object.keys(raw).some(key=>key!=='mode' && key!=='schemaVersion' && !Object.hasOwn(lighting3DLimits,key)))throw new Error('Неизвестный параметр освещения.');
  return normalizeLighting3D(raw);
}
