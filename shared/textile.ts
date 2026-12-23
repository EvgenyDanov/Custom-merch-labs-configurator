export const textiles={
  cotton:'Кулирка',
  frenchTerry:'Футер 2-нитка',
  sweatshirt:'Футер 3-нитка',
  ribana:'Рибана',
  kashkorse:'Кашкорсе',
  custom:'Своя текстура',
};
export type Textile={
  kind:keyof typeof textiles|'poplin'|'denim';
  size:number; // сторона повтора в см
  strength:number;
  image?:string;
  normal?:boolean;
  crosswise?:boolean;
};
export type MeshTextile={mesh:string;textile:Textile|null};
export function validMeshTextiles(items:MeshTextile[]) {
  return Array.isArray(items)&&items.length<=300&&items.every(item=>item&&typeof item.mesh==='string'&&
    item.mesh.length>0&&item.mesh.length<=120&&(item.textile===null||validTextile(item.textile)))&&
    new Set(items.map(item=>item.mesh)).size===items.length;
}
export function forMesh(p:{textile?:Textile;meshTextiles?:MeshTextile[]},key:string) {
  const override=p.meshTextiles?.find(item=>item.mesh===key);
  return override?override.textile??undefined:p.textile;
}
export function textileName(t?:Textile|null) {
  return !t?'Исходный вид':t.kind==='denim'?'Джинса (архив)':t.kind==='poplin'?'Поплин (архив)':textiles[t.kind];
}
export const textileUrl=/^\/uploads\/[a-f0-9-]{36}\.jpg$/;
export function validTextile(t:Textile):boolean {
  return !!t && typeof t.kind==='string' && (Object.hasOwn(textiles,t.kind)||t.kind==='denim'||t.kind==='poplin') &&
    (t.crosswise===undefined || typeof t.crosswise==='boolean') &&
    Number.isInteger(t.size) && t.size>=5 && t.size<=80 &&
    Number.isInteger(t.strength) && t.strength>=0 && t.strength<=100 &&
    (t.normal===undefined || typeof t.normal==='boolean') &&
    (t.kind==='custom' ? typeof t.image==='string' && textileUrl.test(t.image) : t.image===undefined);
}
