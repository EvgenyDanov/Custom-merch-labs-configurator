/** Пустой номер отключает счётчик. Никакого произвольного HTML или JavaScript. */
export function parseMetrikaCounterId(raw:unknown):string|null {
  if (typeof raw!=='string') return null;
  const id=raw.trim();
  if (!id) return '';
  return /^[1-9][0-9]{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
}

export interface MetrikaSettings { counterId:string; webvisor:boolean }
