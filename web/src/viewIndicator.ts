/** Компактный ориентир ракурса: обычный 2D-canvas, без второй WebGL-сцены. */
type Point = readonly [number, number, number];
export type ViewSector = 'front' | 'back' | 'left' | 'right';

/** +Z — «Перед», -Z — «Спина», как в Preview3D.face и ТЗ. */
export function orientationForYaw(yaw: number) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const sector: ViewSector = Math.abs(cos) >= Math.abs(sin)
    ? cos >= 0 ? 'front' : 'back'
    : sin >= 0 ? 'right' : 'left';
  return { sin, cos, sector };
}

/** Ортографическая проекция на плоскость камеры; большая глубина ближе к зрителю. */
export function projectViewPoint(point: Point, yaw: number) {
  const { sin, cos } = orientationForYaw(yaw);
  const [x, y, z] = point;
  return { x: 36 + x * cos - z * sin, y, depth: x * sin + z * cos };
}

const labels: Record<ViewSector, string> = {
  front: 'спереди', back: 'сзади', left: 'сбоку', right: 'сбоку',
};

/** Индикатор не перехватывает указатель и не попадает в снимки WebGL. */
export class ViewIndicator {
  private readonly element = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null;
  private yaw = Infinity;
  private generic = false;
  private held = false;
  private fading = false;
  private timer?: number;

  constructor(host: HTMLElement) {
    this.element.className = 'view3d-indicator';
    this.element.setAttribute('role', 'img');
    this.canvas.width = this.canvas.height = 144;
    this.canvas.setAttribute('aria-hidden', 'true');
    const caption = document.createElement('span');
    caption.textContent = '3D вид';
    this.element.append(this.canvas, caption);
    host.append(this.element);
    this.ctx = this.canvas.getContext('2d');
    this.update(0);
  }

  update(yaw: number) {
    if (!Number.isFinite(yaw)) return;
    if (this.fading && !this.held) this.restoreLater();
    const { sector } = orientationForYaw(yaw);
    if (this.element.dataset.view !== sector) {
      this.element.dataset.view = sector;
      this.element.setAttribute('aria-label', '3D вид, ' + labels[sector]);
    }
    // Не перерисовываем значок при панорамировании или зуме с тем же направлением.
    const delta = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    if (Number.isFinite(delta) && Math.abs(delta) < .008) return;
    this.yaw = yaw;
    if (this.ctx) (this.generic?drawCube:drawPerson)(this.ctx, yaw);
  }

  setGeneric(value:boolean) {
    if(this.generic===value)return;
    this.generic=value;
    const yaw=Number.isFinite(this.yaw)?this.yaw:0;
    this.yaw=Infinity;
    this.update(yaw);
  }

  start() {
    this.held = true;
    this.fading = true;
    clearTimeout(this.timer);
    this.element.classList.add('is-interacting');
  }

  end() {
    this.held = false;
    this.restoreLater();
  }

  pulse() { this.start(); this.end(); }

  private restoreLater() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.held) return;
      this.fading = false;
      this.element.classList.remove('is-interacting');
    }, 350);
  }

  dispose() {
    clearTimeout(this.timer);
    this.element.remove();
  }
}

function drawPerson(ctx: CanvasRenderingContext2D, yaw: number) {
  const { sin, cos } = orientationForYaw(yaw);
  const project = (point: Point) => projectViewPoint(point, yaw);
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 72, 72);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const outline = '#93531b';
  function line(a: Point, b: Point, width: number, color: string) {
    const p = project(a), q = project(b);
    ctx.strokeStyle = outline; ctx.lineWidth = width + 1.6;
    ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y); ctx.stroke();
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.stroke();
  }
  function polygon(points: Point[], color: string) {
    ctx.beginPath();
    points.forEach((v,i) => {const p = project(v); if (i===0) ctx.moveTo(p.x,p.y); else ctx.lineTo(p.x,p.y);});
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle=outline; ctx.lineWidth=.85; ctx.stroke();
  }
  function arc(start: number, end: number, color: string) {
    const cx=36, cy=43, rx=30, ry=11;
    ctx.strokeStyle=color; ctx.lineWidth=2;
    ctx.beginPath(); ctx.ellipse(cx,cy,rx,ry,0,start,end); ctx.stroke();
    // Стрелка ориентирована по касательной к эллипсу.
    const x=cx+rx*Math.cos(end), y=cy+ry*Math.sin(end);
    const dx=-rx*Math.sin(end), dy=ry*Math.cos(end), length=Math.hypot(dx,dy);
    const ux=dx/length, uy=dy/length;
    ctx.beginPath();ctx.moveTo(x,y);
    ctx.lineTo(x-ux*6-uy*3.1,y-uy*6+ux*3.1);
    ctx.moveTo(x,y);ctx.lineTo(x-ux*6+uy*3.1,y-uy*6-ux*3.1);ctx.stroke();
  }
  // Дальняя дуга проходит позади изображения человека.
  arc(Math.PI+.22,Math.PI*2-.25,'#c38b44');
  const sides = [-1,1].sort((a,b)=>a*sin-b*sin);
  for (const side of sides) {
    line([side*3.2,39,0],[side*3.8,58,0],5.4,'#e6a044');
    line([side*3.8,58,-1],[side*3.8,58,3.8],5.2,'#be7926');
  }
  const arm = (side: number) => line([side*6.8,25,0],[side*9.6,39,0],5.2,'#ffc252');
  arm(sides[0]);
  const fl: Point=[-6.7,23,3.8], fr: Point=[6.7,23,3.8], bl: Point=[-6.7,23,-3.8], br: Point=[6.7,23,-3.8];
  const flb: Point=[-4.9,41,3.8], frb: Point=[4.9,41,3.8], blb: Point=[-4.9,41,-3.8], brb: Point=[4.9,41,-3.8];
  if (sin > .01) polygon([fr,br,brb,frb],'#cc7c25');
  if (sin < -.01) polygon([bl,fl,flb,blb],'#cc7c25');
  if (cos > .01) polygon([fl,fr,frb,flb],'#ffb742');
  if (cos < -.01) polygon([br,bl,blb,brb],'#e9a130');
  arm(sides[1]);
  // Небольшой шов на спинке отличает её от переда.
  if (cos < -.25) {
    const top=project([0,26,-3.9]), bottom=project([0,37,-3.9]);
    ctx.strokeStyle='#b57328';ctx.lineWidth=1.1;ctx.beginPath();ctx.moveTo(top.x,top.y);ctx.lineTo(bottom.x,bottom.y);ctx.stroke();
  }
  const center=36, hy=14, r=8;
  const shade=ctx.createRadialGradient(center-sin*2,hy-3,1,center,hy,r);
  shade.addColorStop(0,'#ffe08a');shade.addColorStop(1,cos<0?'#d99232':'#ffb33f');
  ctx.beginPath();ctx.arc(center,hy,r,0,Math.PI*2);ctx.fillStyle=shade;ctx.fill();
  ctx.strokeStyle=outline;ctx.lineWidth=1.2;ctx.stroke();
  // Глаза видны только с лицевой полусферы; при боковом ракурсе остаётся профиль.
  for (const x of [-2.7,2.7]) {
    const p=project([x,13,7.35]);
    if (p.depth < .9) continue;
    ctx.fillStyle='#77451d';
    ctx.beginPath();ctx.arc(p.x,p.y,1.05,0,Math.PI*2);ctx.fill();
  }
  if (cos > .12) {
    const p=project([0,16,7.65]);
    ctx.fillStyle='#ab6928';ctx.beginPath();ctx.arc(p.x,p.y,1.05,0,Math.PI*2);ctx.fill();
  } else if (Math.abs(sin)>.8 && cos>-.2) {
    const p=project([0,15,8.25]);
    ctx.fillStyle='#ffbc50';ctx.beginPath();ctx.arc(p.x,p.y,1.7,0,Math.PI*2);ctx.fill();
  }
  // Ближняя дуга проходит перед фигурой и подчёркивает объём.
  arc(.26,Math.PI-.21,'#efaa43');
}


/** Компактный индикатор ориентации предмета: лицевая грань помечена точкой. */
function drawCube(ctx:CanvasRenderingContext2D,yaw:number) {
  const {sin,cos}=orientationForYaw(yaw);
  ctx.setTransform(2,0,0,2,0,0);
  ctx.clearRect(0,0,72,72);
  ctx.lineCap=ctx.lineJoin='round';
  const project=([x,y,z]:Point)=>({x:36+x*cos-z*sin,y:32+y+(x*sin+z*cos)*.26});
  const polygon=(points:Point[],fill:string)=>{
    ctx.beginPath();points.forEach((v,i)=>{const p=project(v);if(i===0)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);});
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle='#93531b';ctx.lineWidth=1;ctx.stroke();
  };
  const arc=(start:number,end:number,color:string)=>{
    ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.ellipse(36,43,30,11,0,start,end);ctx.stroke();
    const x=36+30*Math.cos(end),y=43+11*Math.sin(end),dx=-30*Math.sin(end),dy=11*Math.cos(end),len=Math.hypot(dx,dy),ux=dx/len,uy=dy/len;
    ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-ux*6-uy*3.1,y-uy*6+ux*3.1);ctx.moveTo(x,y);ctx.lineTo(x-ux*6+uy*3.1,y-uy*6-ux*3.1);ctx.stroke();
  };
  arc(Math.PI+.22,Math.PI*2-.25,'#c38b44');
  const top=(x:number,z:number):Point=>[x,-16,z],bottom=(x:number,z:number):Point=>[x,16,z];
  const s=13;
  if(sin>.001) polygon([top(s,-s),top(s,s),bottom(s,s),bottom(s,-s)],'#cb812b');
  if(sin<-.001) polygon([top(-s,s),top(-s,-s),bottom(-s,-s),bottom(-s,s)],'#cb812b');
  if(cos>.001) polygon([top(-s,s),top(s,s),bottom(s,s),bottom(-s,s)],'#ffb742');
  if(cos<-.001) polygon([top(s,-s),top(-s,-s),bottom(-s,-s),bottom(s,-s)],'#e4a247');
  polygon([top(-s,-s),top(s,-s),top(s,s),top(-s,s)],'#ffdc85');
  if(cos>.2) {
    const p=project([0,2,s+.1]);
    ctx.fillStyle='#96551e';ctx.beginPath();ctx.ellipse(p.x,p.y,3*cos,3,0,0,2*Math.PI);ctx.fill();
  }
  arc(.26,Math.PI-.21,'#efaa43');
}
