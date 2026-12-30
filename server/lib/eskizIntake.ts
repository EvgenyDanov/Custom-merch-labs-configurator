import {createHash} from 'node:crypto';
import type {Db} from './db';
import type {Order, EskizIntakeStatus} from '../../shared/types';
import {HttpError} from './guards';

export const ESKIZ_MANIFEST_LIMIT=512*1024;
const RESPONSE_LIMIT=4096;
const PATH='/api/v1/constructor/intake';
const KEY=/^psc_agent_[A-Za-z0-9_-]{43}$/;
const LABEL=/^[a-z0-9][a-z0-9_-]{0,63}$/;
const SHA=/^[a-f0-9]{64}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
// The credential itself stays in server environment; only a domain-separated digest
// is pinned so unresolved retries cannot cross to another source/tenant after rotation.
const fingerprint=(key:string)=>createHash('sha256').update('eskiz-intake-key-v1\0').update(key,'ascii').digest('hex');
const safeTls=()=>process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0';
const tlsError='Передача в ЭСКИЗ запрещена, пока отключена проверка TLS.';
const credentialError='Ключ передачи изменился или его отпечаток не был сохранён. Проверьте прежнюю заявку в очереди ЭСКИЗ; повтор с непроверенным ключом запрещён.';
export interface EskizIntakeConfig {origin:string;sourceLabel:string;key:string}
const badConfig=()=>new Error('Настройка ЭСКИЗ недействительна. Укажите отдельный HTTPS-адрес, постоянный код установки и ключ приёма заявок.');
function validate(c:EskizIntakeConfig):Readonly<EskizIntakeConfig> {
  // No URL in errors, request body or public config; a mistakenly pasted secret
  // must not be echoed. Origin only, never a request-selected destination/path.
  if(!safeTls())throw new Error(tlsError);
  if(typeof c.origin!=='string'||!/^[\x21-\x7e]+$/.test(c.origin)||c.origin.includes('\\')||!KEY.test(c.key)||!LABEL.test(c.sourceLabel))throw badConfig();
  let u:URL;try{u=new URL(c.origin);}catch{throw badConfig();}
  if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!u.hostname||!/^https:\/\//.test(c.origin)||c.origin.includes('?')||c.origin.includes('#'))throw badConfig();
  return Object.freeze({origin:u.origin,sourceLabel:c.sourceLabel,key:c.key});
}
export function eskizIntakeConfig(env:NodeJS.ProcessEnv):Readonly<EskizIntakeConfig>|undefined {
  if(!env.ESKIZ_INTAKE_ENABLED||env.ESKIZ_INTAKE_ENABLED==='0')return undefined;
  if(env.ESKIZ_INTAKE_ENABLED!=='1')throw badConfig();
  if(env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw new Error(tlsError);
  return validate({origin:env.ESKIZ_INTAKE_ORIGIN||'',sourceLabel:env.ESKIZ_INTAKE_SOURCE||'',key:env.ESKIZ_CONSTRUCTOR_KEY||''});
}
/** Bad optional configuration must never take down the storefront or the
 * independent Telegram/webhook. Fail closed for this adapter only. */
export function resolveEskizIntakeConfig(env:NodeJS.ProcessEnv):{config?:Readonly<EskizIntakeConfig>;setupError:boolean} {
  try{return {config:eskizIntakeConfig(env),setupError:false};}catch{return {setupError:true};}
}
const setupErrorMessage='Передача в ЭСКИЗ отключена: проверьте HTTPS-адрес, код установки, выделенный ключ и проверку TLS в окружении сервера.';
const messages={
 auth:'ЭСКИЗ отклонил ключ приёма заявок. Проверьте права, срок действия и код установки.',
 conflict:'В ЭСКИЗ уже сохранён другой манифест этого номера. Разберите конфликт в очереди; оригинал не заменён.',
 large:'Манифест превышает предел ЭСКИЗ 512 КиБ. Используйте ручную загрузку.',
 invalid:'ЭСКИЗ отклонил формат или данные манифеста. Проверьте совместимость; исходник не заменён.',
 busy:'ЭСКИЗ временно ограничил запросы. Повторите отправку позже.',
 unknown:'Не удалось получить подтверждение ЭСКИЗ (сеть, TLS или переадресация). Повтор отправит те же сохранённые байты.',
 response:'Ответ ЭСКИЗ не подтверждает приём этого манифеста. Повтор отправит те же сохранённые байты.',
 rejected:'ЭСКИЗ не подтвердил приём заявки. Проверьте доступность и настройки, затем повторите.',
} as const;
type ErrorCode=keyof typeof messages;
type Receipt={requestId:string;sha256:string;replayed:boolean};
type DeliveryResult={receipt:Receipt}|{error:ErrorCode};
async function boundedResponse(r:Response):Promise<unknown> {
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')||'')||Number(r.headers.get('content-length')||0)>RESPONSE_LIMIT||!r.body)throw Error('response');
  const reader=r.body.getReader(),chunks:Buffer[]=[];let total=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>RESPONSE_LIMIT)throw Error('response');chunks.push(Buffer.from(value));}}
  finally{await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** Only server-owned config and exact root manifest bytes are sent. Never use
 * the general webhook (which includes customer details), browser fetch or an arbitrary URL. */
export async function sendEskizManifest(config:EskizIntakeConfig,manifest:Buffer,fetcher:typeof fetch=fetch):Promise<DeliveryResult> {
  if(!safeTls())return {error:'unknown'};
  const c=validate(config);
  if(!Buffer.isBuffer(manifest)||!manifest.length||manifest.length>ESKIZ_MANIFEST_LIMIT)return {error:'large'};
  const digest=sha(manifest);let response:Response;
  try{response=await fetcher(c.origin+PATH,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+c.key},
    body:JSON.stringify({manifest_base64:manifest.toString('base64'),sha256:digest}),signal:AbortSignal.timeout(12_000)});}catch{return {error:'unknown'};}
  if(response.status!==200&&response.status!==201){
    // Never log, retain or echo arbitrary remote error content. Cancel body.
    await response.body?.cancel().catch(()=>{});
    const status=response.status;
    return {error:status===401||status===403?'auth':status===409?'conflict':status===413?'large':status===400||status===422?'invalid':status===429?'busy':'rejected'};
  }
  try {
    // A client cannot treat an HTML success page, redirected response or a
    // mismatched hash as acknowledged. Real HTTP redirect is rejected by fetch.
    if(response.redirected)throw Error('response');
    const obj=await boundedResponse(response) as {request_id?:unknown;sha256?:unknown;replayed?:unknown}|null;
    if(!obj||Array.isArray(obj)||Object.keys(obj).sort().join(',')!=='replayed,request_id,sha256'||typeof obj.request_id!=='string'||!UUID.test(obj.request_id)||obj.sha256!==digest||obj.replayed!==(response.status===200))throw Error('response');
    return {receipt:{requestId:obj.request_id.toLowerCase(),sha256:digest,replayed:obj.replayed}};
  }catch{await response.body?.cancel().catch(()=>{});return {error:'response'};}
}
// The root metadata is not rebuilt. Verify identity against the stored order
// summary independently before freezing or retransmitting the exact bytes.
function verifyManifestOrder(manifest:Buffer,order:Order){
  let root:any;try{root=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifest));}catch{throw new HttpError(422,messages.invalid);}
  if(root?.version!==1||root.orderId!==order.id||root.draftId!==order.projectId||!Array.isArray(root.items)||!order.items||root.items.length!==order.items.length||root.techcard!=='techcard.pdf'||
    root.items.some((item:any,i:number)=>!item||item.position!==i+1||item.id!==order.items![i].id||item.quantity!==order.items![i].quantity||item.productName!==order.items![i].productName))throw new HttpError(422,messages.invalid);
}
interface Stored {order_id:number;origin:string;source_label:string;key_fingerprint:string|null;manifest:Buffer;sha256:string;state:'pending'|'sent'|'failed';request_id:string|null;error_code:ErrorCode|null;attempts:number;last_attempt:string|null}
export class EskizIntakeDelivery {
  private readonly config:Readonly<EskizIntakeConfig>|undefined;
  private active=new Set<number>();
  constructor(private db:Db,config?:EskizIntakeConfig,private fetcher:typeof fetch=fetch,private setupError=false){this.config=config?validate(config):undefined;}
  isSending(id:number){return this.active.has(id);}
  private stored(id:number){return this.db.db.prepare('SELECT * FROM eskiz_intake_deliveries WHERE order_id=?').get(id) as Stored|undefined;}
  status(order:Order):EskizIntakeStatus|undefined {
    const c=this.config,stored=this.db.db.prepare('SELECT origin,source_label,key_fingerprint,sha256,state,request_id,error_code,attempts,last_attempt FROM eskiz_intake_deliveries WHERE order_id=?').get(order.id) as Omit<Stored,'manifest'|'order_id'>|undefined;
    if(!c&&!stored&&!this.setupError)return undefined;
    const mismatch=!!(stored&&c&&(stored.origin!==c.origin||stored.source_label!==c.sourceLabel));
    const keyMismatch=!!(stored&&c&&stored.state!=='sent'&&stored.key_fingerprint!==fingerprint(c.key));
    const supported=!!order.items?.length;
    const sending=this.active.has(order.id),state=sending?'sending':stored?.state??'none';
    return {state,enabled:!!c,canSend:!!c&&safeTls()&&!mismatch&&!keyMismatch&&supported&&!sending&&order.status!=='cancelled'&&state!=='sent',attempts:stored?.attempts??0,
      ...(stored?.request_id?{requestId:stored.request_id}:{}),...(stored?.sha256?{sha256:stored.sha256}:{}),
      ...(stored?.last_attempt?{lastAttempt:stored.last_attempt}:{}),
      error:this.setupError?setupErrorMessage:mismatch?'Назначение или код установки изменились. Повтор в другую систему запрещён.':keyMismatch?credentialError:!safeTls()&&c?tlsError:!supported?'Старый одиночный заказ не содержит корневого manifest.json.':order.status==='cancelled'?'Отменённая заявка не отправляется.':stored?.error_code?Object.hasOwn(messages,stored.error_code)?messages[stored.error_code]:messages.response:state==='pending'?'Предыдущая попытка не подтверждена. Повтор использует сохранённый манифест.':''};
  }
  async submit(orderId:number,build:()=>Promise<Buffer>):Promise<EskizIntakeStatus> {
    const c=this.config;if(!c)throw new HttpError(409,this.setupError?setupErrorMessage:'Передача в ЭСКИЗ отключена.');
    if(!safeTls())throw new HttpError(409,tlsError);
    if(this.active.has(orderId))throw new HttpError(409,'Эта заявка уже отправляется.');
    if(this.active.size)throw new HttpError(429,'Сейчас отправляется другая заявка в ЭСКИЗ. Повторите позже.');
    this.active.add(orderId);
    try{
      const checked=()=>{const order=this.db.getOrder(orderId);if(!order)throw new HttpError(404,'Заявка не найдена.');if(order.status==='cancelled')throw new HttpError(409,'Отменённая заявка не отправляется.');if(!order.items?.length)throw new HttpError(422,'Старый одиночный заказ не содержит корневого manifest.json.');return order;};
      const order=checked();let saved=this.stored(orderId);
      if(saved&&(saved.origin!==c.origin||saved.source_label!==c.sourceLabel))throw new HttpError(409,'Назначение или код установки изменились. Повтор в другую систему запрещён.');
      if(saved&&saved.state!=='sent'&&saved.key_fingerprint!==fingerprint(c.key))throw new HttpError(409,credentialError);
      if(!saved){
        let manifest:Buffer;try{manifest=await build();}catch{throw new HttpError(422,'Не удалось подготовить корневой manifest.json из архива заявки. Проверьте экспорт ZIP.');}
        checked();
        if(!safeTls())throw new HttpError(409,tlsError);
        if(!Buffer.isBuffer(manifest)||!manifest.length)throw new HttpError(422,'Корневой manifest.json отсутствует.');
        if(manifest.length>ESKIZ_MANIFEST_LIMIT)throw new HttpError(413,messages.large);
        verifyManifestOrder(manifest,order);
        this.db.db.prepare(`INSERT INTO eskiz_intake_deliveries(order_id,origin,source_label,key_fingerprint,manifest,sha256,state,attempts,created_at)
          VALUES(?,?,?,?,?,?,'pending',0,?) ON CONFLICT(order_id) DO NOTHING`).run(orderId,c.origin,c.sourceLabel,fingerprint(c.key),manifest,sha(manifest),new Date().toISOString());saved=this.stored(orderId)!;
      }
      // Another process may have frozen the same order while the ZIP was built.
      // Its pin wins; compare the exact destination and key before any network call.
      if(saved.origin!==c.origin||saved.source_label!==c.sourceLabel)throw new HttpError(409,'Назначение или код установки изменились. Повтор в другую систему запрещён.');
      if(saved.state!=='sent'&&saved.key_fingerprint!==fingerprint(c.key))throw new HttpError(409,credentialError);
      if(!Buffer.isBuffer(saved.manifest)||!SHA.test(saved.sha256)||sha(saved.manifest)!==saved.sha256)throw new HttpError(409,'Сохранённый манифест не прошёл проверку целостности.');
      if(saved.state!=='sent'){
        verifyManifestOrder(saved.manifest,order);
        const begun=this.db.db.prepare("UPDATE eskiz_intake_deliveries SET state='pending',error_code=NULL,attempts=attempts+1,last_attempt=? WHERE order_id=? AND state!='sent'").run(new Date().toISOString(),orderId).changes;
        if(begun){
          const result=await sendEskizManifest(c,saved.manifest,this.fetcher);
          this.db.db.transaction(()=>{
            // A separate worker may have obtained the same idempotent receipt. No
            // later failed/duplicated attempt can overwrite that confirmed result.
            if(this.stored(orderId)?.state==='sent')return;
            if('receipt' in result){
              // A valid UUID and matching hash are necessary but the same receipt
              // must never claim two different local orders on one ERP origin.
              const other=this.db.db.prepare('SELECT 1 FROM eskiz_intake_deliveries WHERE origin=? AND lower(request_id)=? AND order_id!=?').get(c.origin,result.receipt.requestId,orderId);
              if(!other){this.db.db.prepare("UPDATE eskiz_intake_deliveries SET state='sent',request_id=?,error_code=NULL WHERE order_id=?").run(result.receipt.requestId,orderId);return;}
            }
            this.db.db.prepare("UPDATE eskiz_intake_deliveries SET state='failed',error_code=? WHERE order_id=?").run('error' in result?result.error:'response',orderId);
          }).immediate();
        }
      }
    }finally{this.active.delete(orderId);}
    return this.status(this.db.getOrder(orderId)!)!;
  }
}
