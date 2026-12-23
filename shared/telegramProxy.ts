export type ProxyItem = {
  type:'socks5'|'http'|'https';
  host:string;
  port:number;
  login:string;
  password?:string;
  hasPassword?:boolean;
};
export type ProxySettings = {
  mode:'off'|'system'|'custom';
  timeout:number;
  auto:boolean;
  ipv6:boolean;
  items:ProxyItem[];
};
export const proxyDefaults:ProxySettings={mode:'off',timeout:10,auto:true,ipv6:false,items:[]};
export const waitTimes=[5,10,15,30,60];
