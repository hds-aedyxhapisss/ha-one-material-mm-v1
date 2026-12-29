import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
const privateKey=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}}).privateKey;
import {makeHandler,getConfig,diagnose,checkAdminToken} from '../lib/connection.js';
import {REQUIRED_HEADERS,GUIDE_TABS} from '../lib/schema.js';
const token='T'.repeat(64),env={MM_TEST_TOKEN:token,MATERIAL_SHEET_ID:'1lJD8NHv-DQEcvoV9Zqwl08Ut8ya0emSTA3_KCJ6uO7U',GOOGLE_CLIENT_EMAIL:'example@project.iam.gserviceaccount.com',GOOGLE_PRIVATE_KEY:privateKey.replace(/\n/g,'\\n')};
const request=(secret=token,method='GET')=>new Request('http://localhost/api/db-test',{method,headers:{Authorization:'Bearer '+secret}});
const all=[...GUIDE_TABS,...Object.keys(REQUIRED_HEADERS)];
function mockGet({missing=[],badHeader=null,live='FALSE'}={}){
 return async(path,params)=>{
  if(!path)return {properties:{title:'HA ONE GLOBAL MATERIAL DB V1 (fixture)'},sheets:all.filter(x=>!missing.includes(x)).map(title=>({properties:{title}}))};
  assert.equal(path,'/values:batchGet');
  return {valueRanges:params.filter(x=>x[0]==='ranges').map(([_,range])=>{
   const matches=/^'([^']+)'!(.*)$/.exec(range),tab=matches[1],part=matches[2];
   if(part==='1:1'){let h=[...REQUIRED_HEADERS[tab]];if(tab===badHeader)h[0]='wrong_id';return {values:[h]};}
   if(part==='A2:B')return {values:[['SCHEMA_VERSION','MM-V1-MP03'],['IMPORT_MODE','STAGING'],['LIVE_ENABLED',live]]};
   const n={MATERIAL_MASTER:704,SUPPLIER_MASTER:40,MIGRATION_QUEUE:704,PO_HISTORY:617,DAILY_MATCH_REVIEW:409}[tab]||0;
   return {values:Array.from({length:n},(_,i)=>['fixture-'+i])};
  })};
 }
}
test('authenticated read-only success and expected counts',async()=>{
 const h=makeHandler({env,getFactory:async()=>mockGet()});const r=await h(request());assert.equal(r.status,200);const d=await r.json();
 assert.equal(d.success,true);assert.equal(d.connected,true);assert.equal(d.actualTabs,36);assert.equal(d.checkedMachineHeaders,32);assert.equal(d.counts.materialCandidates,704);assert.equal(d.counts.activePORecords,0);assert.match(r.headers.get('cache-control'),/no-store/);assert.ok(!JSON.stringify(d).includes(token));
});
test('wrong test token denies before Google connector',async()=>{
 let called=false;const h=makeHandler({env,getFactory:async()=>{called=true;return mockGet();}});
 const r=await h(request('wrong'));assert.equal(r.status,401);assert.equal(called,false);
});
test('missing test token fails closed',async()=>{const h=makeHandler({env:{...env,MM_TEST_TOKEN:''},getFactory:async()=>mockGet()});assert.equal((await h(request())).status,503)});
test('missing credentials fail before Google call',async()=>{const h=makeHandler({env:{...env,GOOGLE_PRIVATE_KEY:''},getFactory:async()=>{throw Error('should not call');}});const r=await h(request());assert.equal(r.status,503);assert.equal((await r.json()).code,'CONFIG_MISSING')});
test('POST cannot write',async()=>{const h=makeHandler({env,getFactory:async()=>{throw Error('should not call');}});assert.equal((await h(request(token,'POST'))).status,405)});
test('missing sheet and renamed header detected, missing count unknown',async()=>{const d=await diagnose(mockGet({missing:['SUPPLIER_MASTER'],badHeader:'MATERIAL_MASTER'}));assert.equal(d.success,false);assert.equal(d.connected,true);assert.ok(d.missingTabs.includes('SUPPLIER_MASTER'));assert.equal(d.counts.supplierCandidates,null);assert.equal(d.headerIssues[0].mismatches[0].expected,'material_id')});
test('LIVE_ENABLED true requires review',async()=>{const d=await diagnose(mockGet({live:'TRUE'}));assert.equal(d.success,false);assert.equal(d.warnings.length,1)});
test('literal escaped newline key normalized',()=>assert.ok(getConfig(env).key.includes('\n')));

const account={type:'service_account',project_id:'ha-one-global-production',client_email:'json-account@example.iam.gserviceaccount.com',private_key:privateKey};
const base64=Buffer.from(JSON.stringify(account)).toString('base64');
test('original service account JSON Base64 overrides stale separate credentials',()=>{
 const c=getConfig({...env,GOOGLE_SERVICE_ACCOUNT_JSON_B64:base64,GOOGLE_PRIVATE_KEY:'stale',GOOGLE_CLIENT_EMAIL:'stale'});
 assert.equal(c.email,account.client_email);assert.equal(c.key,privateKey.trim());assert.equal(c.sheetId,env.MATERIAL_SHEET_ID);
});
test('raw service account JSON also supported',()=>{
 const c=getConfig({...env,GOOGLE_SERVICE_ACCOUNT_JSON:JSON.stringify(account)});
 assert.equal(c.email,account.client_email);assert.equal(c.key,privateKey.trim());
});
test('malformed credentials fail without leaking secret',async()=>{
 const secret='not-a-valid-secret';
 const r=await makeHandler({env:{...env,GOOGLE_SERVICE_ACCOUNT_JSON_B64:secret},getFactory:async()=>{throw Error('should not call')}})(request());
 const d=await r.json();assert.equal(d.code,'SERVICE_ACCOUNT_JSON_INVALID');assert.ok(!JSON.stringify(d).includes(secret));
});
test('markers with invalid key body fail before Google call',async()=>{
 const r=await makeHandler({env:{...env,GOOGLE_PRIVATE_KEY:'-----BEGIN PRIVATE KEY-----\nBAD\n-----END PRIVATE KEY-----'},getFactory:async()=>{throw Error('should not call')}})(request());
 assert.equal((await r.json()).code,'PRIVATE_KEY_INVALID');
});
test('base64 credentials work through authenticated read-only handler',async()=>{
 const r=await makeHandler({env:{...env,GOOGLE_SERVICE_ACCOUNT_JSON_B64:base64,GOOGLE_PRIVATE_KEY:''},getFactory:async c=>{assert.equal(c.email,account.client_email);return mockGet()}})(request());
 const d=await r.json();assert.equal(d.success,true);assert.equal(d.status,'SCHEMA_OK');assert.ok(!JSON.stringify(d).includes(base64));
});

test('staging records never counted as active PO',async()=>{
 const base=mockGet();const get=async(path,params)=>{
   const body=await base(path,params);if(path==='/values:batchGet'){
    const i=params.filter(x=>x[0]==='ranges').findIndex(x=>x[1]==="'PO_HEADER'!A2:H");
    if(i>=0)body.valueRanges[i]={values:[['PO-STG','TEST-A','','','','','NOT_REQUIRED','STAGING_TEST'],['PO-1','A','','','','','','ORDERED']]};
   }return body;
 };
 const d=await diagnose(get);assert.equal(d.counts.stagingPORecords,1);assert.equal(d.counts.activePORecords,1);assert.equal(d.counts.poHeaderRecords,2);
});
