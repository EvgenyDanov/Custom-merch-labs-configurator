import https from 'node:https';
import { lookup } from 'node:dns';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { getProxyForUrl } from 'proxy-from-env';
import { waitTimes, type ProxyItem, type ProxySettings } from '../../shared/telegramProxy';
import { HttpError } from './guards';

const endpoint='https://api.telegram.org/';
export function parseProxy(value:ProxySettings, old:ProxySettings):ProxySettings {
  if (!value || !['off','system','custom'].includes(value.mode) || !waitTimes.includes(value.timeout)
      || typeof value.auto!=='boolean' || typeof value.ipv6!=='boolean' || !Array.isArray(value.items)
      || value.items.length>5 || (value.mode==='custom' && !value.items.length))
    throw new HttpError(400,'Проверьте режим и настройки. Для своего прокси добавьте от 1 до 5 серверов.');
  const seen=new Set<string>();
  const items=value.items.map((p,i)=>{
    const host=typeof p?.host==='string'?p.host.trim().toLowerCase().replace(/^\[(.*)\]$/,'$1'):'';
    const login=typeof p?.login==='string'?p.login.trim():'';
    if (!host || host.length>253 || (!isIP(host) && (!URL.canParse('http://'+host) || !host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))) ||
      !['socks5','https','http'].includes(p.type) || !Number.isInteger(p.port) || p.port<1 || p.port>65535 ||
      /[:\r\n]/.test(login) || Buffer.byteLength(login)>255)
      throw new HttpError(400,'Прокси №'+(i+1)+' — проверьте протокол, адрес, порт и логин.');
    const key=[p.type,host,p.port,login].join('/');
    if (seen.has(key)) throw new HttpError(400,'Этот прокси уже добавлен.');
    seen.add(key);
    // Пароль нельзя перенести на другой адрес, подменив поля в форме.
    const same=old.items.find(q=>q.host===host && q.port===p.port && q.type===p.type && q.login===login);
    const password=p.password || (p.hasPassword && same?.password) || '';
    if (p.hasPassword && !password) throw new HttpError(400,'Для нового адреса введите пароль заново.');
    if (typeof password!=='string' || Buffer.byteLength(password)>255 || (password&&!login))
      throw new HttpError(400,'Проверьте логин и пароль прокси.');
    return {host,port:p.port,type:p.type,login,password};
  });
  return {mode:value.mode,timeout:value.timeout,auto:value.auto,ipv6:value.ipv6,items};
}

function address(p:ProxyItem) {
  const host=isIP(p.host)===6?'['+p.host+']':p.host;
  const url=new URL((p.type==='socks5'?'socks5h':p.type)+'://'+host+':'+p.port);
  url.username=encodeURIComponent(p.login);
  url.password=encodeURIComponent(p.password||'');
  return url;
}

class ConnectFailure extends Error {}

// Весь трафик идёт только на Bot API, сертификат проверяет Node.js.
// Пробный GET не содержит токена и не отправляет сообщение.
async function send(proxy:URL|null, cfg:ProxySettings, path:string, init:RequestInit) {
  const controller=new AbortController();
  const timeout=cfg.timeout*1000;
  const timer=setTimeout(()=>controller.abort(),timeout);
  const signal=AbortSignal.any([controller.signal,init.signal ?? AbortSignal.timeout(timeout)]);
  const prefer6:import('node:net').LookupFunction=(name,opts,cb)=>lookup(name,{...opts,order:'ipv6first'},cb);
  const options={...(cfg.ipv6?{lookup:prefer6,autoSelectFamily:true,autoSelectFamilyAttemptTimeout:250}:{}),signal};
  const agent=!proxy ? new https.Agent(options) :
    ['socks5:','socks5h:'].includes(proxy.protocol) ? new SocksProxyAgent(proxy,{timeout,socketOptions:options}) :
    new HttpsProxyAgent(proxy,options);
  // URL.hostname сохраняет скобки IPv6, а net.connect ожидает адрес без них.
  if (agent instanceof SocksProxyAgent && agent.proxy.host?.startsWith('['))
    agent.proxy.host=agent.proxy.host.slice(1,-1);
  let connected=false;
  try {
    const request=new Request(endpoint+path,init);
    return await new Promise<Response>((resolve,reject)=>{
      signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true});
      const req=https.request(request.url,{method:request.method,headers:Object.fromEntries(request.headers),agent,signal},res=>{
        if (!connected) { res.resume(); reject(new ConnectFailure()); return; }
        const parts:Buffer[]=[];
        res.on('data',chunk=>parts.push(chunk));
        res.on('error',reject);
        res.on('end',()=>resolve(new Response([204,205,304].includes(res.statusCode!)?null:Buffer.concat(parts),{status:res.statusCode})));
      });
      req.on('error',reject);
      req.on('socket',socket=>socket.once('secureConnect',()=>{connected=true;clearTimeout(timer);}));
      if (request.body) {
        const stream=Readable.from(request.body);
        stream.on('error',err=>req.destroy(err)).pipe(req);
        req.once('close',()=>stream.destroy());
      } else req.end();
    });
  } catch (e) {
    if (!connected && !init.signal?.aborted) throw new ConnectFailure();
    throw e;
  } finally { clearTimeout(timer);agent.destroy(); }
}

export async function viaProxy(cfg:ProxySettings,path:string,init:RequestInit) {
  try {
    if (cfg.mode==='system') {
      const system=getProxyForUrl(endpoint);
      if (!system) throw new HttpError(400,'Для api.telegram.org не задан системный прокси. Проверьте HTTPS_PROXY и NO_PROXY службы.');
      const url=new URL(system);
      if (!['http:','https:','socks5:','socks5h:'].includes(url.protocol)) throw new HttpError(400,'Системный прокси должен поддерживать HTTP, HTTPS или SOCKS5.');
      return await send(url,cfg,path,init);
    }
    if (cfg.mode==='off') return await send(null,cfg,path,init);
    for (const item of cfg.items) {
      try { return await send(address(item),cfg,path,init); }
      catch (e) {
        // После подтверждения TLS повтор мог бы задвоить отправку заявки.
        if (!cfg.auto || !(e instanceof ConnectFailure)) throw e;
      }
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (!(e instanceof ConnectFailure)) throw new HttpError(502,'Telegram не ответил. Проверьте чат перед повтором.');
  }
  throw new HttpError(502,'Нет соединения с Telegram. Проверьте адрес, доступ и тип прокси.');
}
