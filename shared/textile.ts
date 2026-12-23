export const textiles={
  cotton:'Хлопковый трикотаж',
  poplin:'Поплин',
  denim:'Джинса',
  custom:'Своя текстура',
};
export type Textile={
  kind:keyof typeof textiles;
  size:number; // сторона повтора в см
  strength:number;
  image?:string;
  normal?:boolean;
};
export const textileUrl=/^\/uploads\/[a-f0-9-]{36}\.jpg$/;
export function validTextile(t:Textile):boolean {
  return !!t && typeof t.kind==='string' && Object.hasOwn(textiles,t.kind) &&
    Number.isInteger(t.size) && t.size>=5 && t.size<=80 &&
    Number.isInteger(t.strength) && t.strength>=0 && t.strength<=100 &&
    (t.normal===undefined || typeof t.normal==='boolean') &&
    (t.kind==='custom' ? typeof t.image==='string' && textileUrl.test(t.image) : t.image===undefined);
}
