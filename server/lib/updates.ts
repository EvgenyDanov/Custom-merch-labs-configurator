import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HttpError } from './guards';

const repository='https://github.com/EvgenyDanov/Custom-merch-labs-configurator.git';
const sha=/^[0-9a-f]{40}$/;

async function mainHead() {
  const {stdout}=await promisify(execFile)('/usr/bin/git',['ls-remote','--exit-code',repository,'refs/heads/main'],{
    cwd:'/',env:{PATH:'/usr/bin:/bin',GIT_TERMINAL_PROMPT:'0'},timeout:15000,maxBuffer:4096,
  });
  return stdout.split(/\s/)[0];
}

export function updates(root:string,dataDir:string,latest=mainHead) {
  // Читаем один раз. После смены симлинка старый процесс по-прежнему сообщает свою версию.
  const current=fs.readFileSync(path.join(root,'current','revision'),'utf8').trim();
  const request=path.join(dataDir,'.update-request');
  const state=path.join(root,'update-status');
  function status() {
    const pending=fs.existsSync(request);
    const stage=fs.existsSync(state)?fs.readFileSync(state,'utf8').trim():'idle';
    return {enabled:true,current:sha.test(current)?current:'',pending,stage};
  }
  async function check() {
    let revision;
    try { revision=await latest(); } catch { /* Сообщение не содержит вывода git. */ }
    if (!revision || !sha.test(revision)) throw new HttpError(502,'Не удалось проверить main на GitHub. Проверьте доступ сервера к GitHub.');
    return {...status(),latest:revision};
  }
  async function start(target:unknown) {
    if (typeof target!=='string'||!sha.test(target)) throw new HttpError(400,'Сначала проверьте обновления.');
    if (status().pending) throw new HttpError(409,'Обновление уже выполняется.');
    const {latest}=await check();
    if (latest!==target || latest===current) throw new HttpError(409,'Версия изменилась. Проверьте обновления ещё раз.');
    const tmp=request+'.'+crypto.randomUUID();
    fs.writeFileSync(tmp,target,{flag:'wx',mode:0o600});
    try { fs.linkSync(tmp,request); }
    catch { throw new HttpError(409,'Не удалось запустить обновление. Проверьте состояние службы.'); }
    finally { fs.unlinkSync(tmp); }
    return status();
  }
  return {status,check,start};
}

export function installedUpdates(instance:string|undefined,dataDir:string) {
  if (!instance || !/^[a-z][a-z0-9-]{0,20}$/.test(instance) || dataDir!=='/var/lib/custom-merch/'+instance) return;
  return updates('/opt/custom-merch/'+instance,dataDir);
}
