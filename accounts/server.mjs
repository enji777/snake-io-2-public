import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createAccounts } from './accounts.mjs';
const port=Number(process.env.PORT || 8081);
process.umask(0o077);
const [html,js]=await Promise.all(['panel.html','panel.js'].map(x=>readFile(new URL(x,import.meta.url))));
const accounts=createAccounts({
  dbPath:process.env.SNAKE_ACCOUNTS_DB || 'snake-accounts.sqlite',
  secureCookies:process.env.SNAKE_SECURE_COOKIES==='1',
  publicOrigin:process.env.SNAKE_PUBLIC_ORIGIN,
  onError:error=>console.error('Account adapter failed:',error)
});
const server=createServer(async(req,res)=>{
  if(await accounts.handle(req,res)) return;
  const path=(req.url||'').split('?',1)[0];
  const body=req.method==='GET' && (path==='/' ? html : path==='/panel.js' ? js : null);
  res.writeHead(body?200:404,{'Content-Type':path==='/panel.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff'});
  res.end(body || 'Not found');
});
server.requestTimeout=15_000;
server.headersTimeout=10_000;
server.on('close',()=>accounts.close());
server.listen(port,'127.0.0.1',()=>console.log('Личные аккаунты / магазин: http://127.0.0.1:'+server.address().port));
