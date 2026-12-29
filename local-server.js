import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { GET as DBGET,POST as DBPOST } from './api/db-test.js';
import { GET as AUTHGET,POST as AUTHPOST } from './api/auth.js';
import { GET as PGET,POST as PPOST } from './api/purchasing.js';
import { GET as STGET,POST as STPOST } from './api/po-staging.js';
const assets={'/purchasing.html':['purchasing.html','text/html'],'/purchasing.css':['purchasing.css','text/css'],'/purchasing-ui.js':['purchasing-ui.js','text/javascript'],'/':['index.html','text/html'],'/staff.html':['staff.html','text/html'],'/staff.css':['staff.css','text/css'],'/staff.js':['staff.js','text/javascript'],'/styles.css':['styles.css','text/css'],'/app.js':['app.js','text/javascript']};
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost:3000');
  if(['/api/db-test','/api/auth','/api/purchasing','/api/po-staging'].includes(url.pathname)){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=Buffer.concat(chunks);
   const request=new Request(url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)&&body.length?{body}: {})});
   const auth=url.pathname==='/api/auth';
   const result=await (url.pathname==='/api/po-staging'?(req.method==='GET'?STGET:STPOST):url.pathname==='/api/purchasing'?(req.method==='GET'?PGET:PPOST):auth?(req.method==='GET'?AUTHGET:AUTHPOST):(req.method==='GET'?DBGET:DBPOST))(request);
   res.writeHead(result.status,Object.fromEntries(result.headers));res.end(await result.text());return;
  }
  const item=assets[url.pathname];if(!item){res.writeHead(404);return res.end('Not found');}
  res.writeHead(200,{'Content-Type':item[1]+'; charset=utf-8','Cache-Control':'no-store'});res.end(await readFile(new URL('./public/'+item[0],import.meta.url)));
 }catch{res.writeHead(500);res.end('Internal error');}
}).listen(3000,'127.0.0.1',()=>console.log('Local pilot pages: http://localhost:3000/staff.html'));
