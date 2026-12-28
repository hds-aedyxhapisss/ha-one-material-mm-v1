import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { GET,POST } from './api/db-test.js';
const assets={'/':['index.html','text/html'], '/styles.css':['styles.css','text/css'], '/app.js':['app.js','text/javascript']};
createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,'http://localhost:3000');
 if(url.pathname==='/api/db-test'){
  const request=new Request(url,{method:req.method,headers:req.headers});
  const result=req.method==='GET'?await GET(request):await POST();res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());return;
 }
 const item=assets[url.pathname];
 if(!item){res.writeHead(404);return res.end('Not found');}
 res.writeHead(200,{'Content-Type':item[1]+'; charset=utf-8','Cache-Control':'no-store'});res.end(await readFile(new URL('./public/'+item[0],import.meta.url)));
 }catch{res.writeHead(500);res.end('Internal error');}
}).listen(3000,'127.0.0.1',()=>console.log('Local diagnostic page: http://localhost:3000'));
