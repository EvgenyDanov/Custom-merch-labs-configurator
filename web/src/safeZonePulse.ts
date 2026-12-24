const FADE_IN_MS=220, FADE_OUT_MS=320;
const ease=(t:number)=>{const a=Math.max(0,Math.min(1,t));return a*a*(3-2*a);};

/** Одна вспышка на вход слоя в зону. Повторные кадры при том же пересечении
 * не продлевают предупреждение; выход и повторный вход запускают новый показ.
 */
export class SafeZonePulse {
  private hits=new Set<string>();
  private started=false;
  private riseAt=0;
  private riseFrom=0;
  private hideAt=0;

  private rise(now:number) {
    return this.riseFrom+(1-this.riseFrom)*ease((now-this.riseAt)/FADE_IN_MS);
  }
  opacity(now:number,reducedMotion=false) {
    if (!this.started) return 0;
    if (reducedMotion) return now<this.hideAt ? 1 : 0;
    return now<this.hideAt ? this.rise(now) : this.rise(this.hideAt)*(1-ease((now-this.hideAt)/FADE_OUT_MS));
  }
  update(ids:string[],now:number,seconds:number,reducedMotion=false) {
    const enters=ids.some(id=>!this.hits.has(id));
    if (enters) {
      this.riseFrom=this.opacity(now,reducedMotion);
      this.riseAt=now;
      this.hideAt=now+seconds*1000;
      this.started=true;
    } else if (!ids.length && this.hits.size) {
      this.hideAt=Math.min(this.hideAt,now);
    }
    this.hits=new Set(ids);
    return enters;
  }

  /** 0 — следующий кадр; >0 — таймер до начала угасания; Infinity — покой. */
  nextWake(now:number,reducedMotion=false):number {
    if (!this.started) return Infinity;
    if (now<this.hideAt) {
      if (!reducedMotion && now<this.riseAt+FADE_IN_MS) return 0;
      return this.hideAt-now;
    }
    if (!reducedMotion && now<this.hideAt+FADE_OUT_MS && this.opacity(now)>0) return 0;
    return Infinity;
  }
}
