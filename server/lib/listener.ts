import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { HttpError } from './guards';

export function listener(dataDir:string, host:string, initial:number) {
  const file=path.join(dataDir,'port');
  let port=fs.existsSync(file)?Number(fs.readFileSync(file,'utf8').trim()):initial;
  let active:http.Server | undefined;
  let busy=false;
  async function bind(app:http.RequestListener, value:number) {
    if (!Number.isInteger(value) || value<1024 || value>65535)
      throw new HttpError(400,'Укажите целый порт от 1024 до 65535.');
    if (busy) throw new HttpError(409,'Смена порта уже выполняется.');
    if (active && value===port) return;
    busy=true;
    const next=http.createServer(app);
    try {
      await new Promise<void>((resolve,reject)=>{
        next.once('error',reject);
        next.listen({port:value,host,exclusive:true},()=>{
          next.off('error',reject);
          resolve();
        });
      });
      if (active) {
        fs.writeFileSync(file+'.tmp',String(value)+'\n',{mode:0o600});
        fs.renameSync(file+'.tmp',file);
      }
      // Старый сокет завершит ответ на запрос администратора и текущие загрузки.
      active?.close();
      active=next;
      port=value;
      console.log('Конструктор слушает %s:%d',host,port);
    } catch (e) {
      next.close();
      if ((e as NodeJS.ErrnoException).code==='EADDRINUSE') throw new HttpError(409,'Порт занят. Выберите другой.');
      if (!active) throw e;
      throw new HttpError(500,'Не удалось открыть или сохранить порт. Прежний порт остаётся активным.');
    } finally { busy=false; }
  }
  return {bind, current:()=>port, close:()=>active?.close()};
}
