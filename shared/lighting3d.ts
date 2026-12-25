export interface Lighting3DSettings {
  mode: 'dynamic' | 'static';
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
  mode:'dynamic',keyIntensity:1.35,fillIntensity:0.45,rimIntensity:0.8,
  ambientIntensity:0.75,environmentIntensity:0.25,exposure:0.73,angle:0,elevation:0,
};

/** Preserve the original studio exactly when the static preset is selected. */
export const STATIC_LIGHTING_3D: Lighting3DSettings = {...DEFAULT_LIGHTING_3D,mode:'static'};

type NumericKey=Exclude<keyof Lighting3DSettings,'mode'>;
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

export function normalizeLighting3D(value:unknown):Lighting3DSettings {
  const raw=asRecord(value);
  const out={...DEFAULT_LIGHTING_3D};
  if(raw.mode==='static'||raw.mode==='dynamic')out.mode=raw.mode;
  for(const key of lighting3DKeys) if(validNumber(key,raw[key]))out[key]=raw[key];
  return out;
}

export function parseLighting3D(value:unknown):Lighting3DSettings {
  const raw=asRecord(value);
  if(raw.mode!=='static' && raw.mode!=='dynamic')throw new Error('Выберите режим освещения.');
  for(const key of lighting3DKeys) {
    if(!validNumber(key,raw[key]))throw new Error('Проверьте значение: '+lighting3DLimits[key].title+'.');
  }
  if(Object.keys(raw).some(key=>key!=='mode' && !Object.hasOwn(lighting3DLimits,key)))throw new Error('Неизвестный параметр освещения.');
  return normalizeLighting3D(raw);
}