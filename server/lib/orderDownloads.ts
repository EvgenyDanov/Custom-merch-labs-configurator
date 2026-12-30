// No third-party scripts, analytics, fonts or images on the capability page.
// The form response is an attachment; a regular HTML submit streams the
// download (no 256 MiB Blob in the browser or additional login).
export const downloadPageCsp="default-src 'none'; script-src 'self'; style-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'";
export const downloadPage=`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>Custom Merch Labs · Скачать файл</title></head>
<body><main><h1>Скачать файл заявки</h1><p id="status" role="status">Подготавливаем скачивание…</p>
<form id="download" action="/api/order-download" method="post"><input id="token" name="token" type="hidden"><button id="submit" disabled type="submit">Скачать файл</button></form>
<noscript>Включите JavaScript и откройте ссылку из Telegram заново.</noscript>
</main><script src="/download-order.js" defer></script></body></html>`;
export const downloadScript=`'use strict';
const status=document.getElementById('status');
const token=location.hash.slice(1);
if(/^[A-Za-z0-9_-]{43}$/.test(token)){
  const form=document.getElementById('download');
  form.elements.token.value=token;
  document.getElementById('submit').disabled=false;
  // Keep the fragment: Telegram's webview may require opening this same
  // link in an external browser. Fragments are not sent as HTTP referrers.
  status.textContent='Если скачивание не началось автоматически, нажмите кнопку или откройте ссылку во внешнем браузере.';
  if(typeof form.requestSubmit==='function')form.requestSubmit();else form.submit();
}else{
  status.textContent='Ссылка недействительна или неполная. Откройте её из Telegram заново.';
}
`;
