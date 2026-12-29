import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import {makeAuthHandler,issueSession,verifySession} from '../lib/material-auth.js';

const token='test-token-'.repeat(6),secret='pilot-secret-'.repeat(6);
const env={MM_TEST_TOKEN:token,MM_SESSION_SECRET:secret};
const pass='mock-only-password-123';
const pw=await bcrypt.hash(pass,12);
const current=Date.now();
const head=['User ID','Staff Name','Username','Password Hash','Department','Role','Status'];
const roleHead=['role_assignment_id','v5_user_id','display_name','role','active_status','assigned_by','assigned_at'];
const row=['U-001','Test Staff','test.staff',pw,'Production','ADMIN','ACTIVE'];
const role=['MM-001','U-001','Test Staff','PURCHASING','ACTIVE','admin','2026-12-29'];
const data=()=>({users:[head,[...row]],roles:[roleHead,[...role]]});
const url='https://mm.example.test/api/auth';
function login({auth=token,origin='https://mm.example.test',username='test.staff',password=pass}={}){
 return new Request(url,{method:'POST',headers:{origin,'Content-Type':'application/json',Authorization:'Bearer '+auth},body:JSON.stringify({action:'login',username,password})});
}
function get(cookie=''){return new Request(url,{headers:cookie?{cookie}:{}})}
function make(d=data(),opts={}){return makeAuthHandler({env,readData:async()=>d,now:()=>current,...opts});}
async function logged(handler){const r=await handler(login());assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
test('real V5 bcrypt hash matches; only assigned Material role returned',async()=>{
 const h=make();const r=await h(login());assert.equal(r.status,200);
 const j=await r.json();assert.deepEqual(j.user.roles,['PURCHASING']);
 assert.equal(j.mode,'PILOT_READ_ONLY');assert.ok(!JSON.stringify(j).includes(pw));
 assert.ok(!JSON.stringify(j).includes(pass));assert.ok(!JSON.stringify(j).includes(token));
 const c=r.headers.get('set-cookie');assert.match(c,/^__Host-mm_session=/);assert.match(c,/HttpOnly/);assert.match(c,/Secure/);assert.match(c,/SameSite=Strict/);
 assert.match(r.headers.get('cache-control'),/no-store/);
});
test('pilot token is mandatory before reading sheets',async()=>{
 let accessed=false;const h=make(data(),{readData:async()=>{accessed=true;return data()}});
 const r=await h(login({auth:'wrong'}));assert.equal(r.status,401);assert.equal(accessed,false);
});
test('cross-origin request rejected',async()=>assert.equal((await make()(login({origin:'https://other.example'}))).status,403));
test('wrong password denied',async()=>assert.equal((await make()(login({password:'wrong'}))).status,401));
test('disabled V5 account denied',async()=>{const d=data();d.users[1][6]='INACTIVE';assert.equal((await make(d)(login())).status,401)});
test('duplicate V5 ID denied',async()=>{const d=data();d.users.push([...row.slice(0,2),'another.username',...row.slice(3)]);assert.equal((await make(d)(login())).status,401)});
test('no Material role denies valid V5 user; V5 admin is not auto granted',async()=>{const d=data();d.roles=[roleHead];const r=await make(d)(login());assert.equal(r.status,403);assert.equal((await r.json()).code,'MM_ACCESS_NOT_ASSIGNED')});
test('inactive Material role denied',async()=>{const d=data();d.roles[1][4]='INACTIVE';assert.equal((await make(d)(login())).status,403)});
test('unknown roles denied',async()=>{const d=data();d.roles[1][3]='QA';assert.equal((await make(d)(login())).status,403)});
test('multiple active Material roles are allowed and deduplicated',async()=>{const d=data();d.roles.push(['M2','U-001','Test Staff','PACKAGING','ACTIVE','admin',''],[...role]);const r=await make(d)(login());assert.deepEqual((await r.json()).user.roles,['PURCHASING','PACKAGING'])});
test('authenticated session re-checks current role and user every request',async()=>{
 const d=data();const h=make(d);const cookie=await logged(h);
 const r=await h(get(cookie));assert.equal(r.status,200);
 d.roles[1][4]='INACTIVE';assert.equal((await h(get(cookie))).status,403);
 d.roles[1][4]='ACTIVE';d.users[1][6]='INACTIVE';assert.equal((await h(get(cookie))).status,401);
});
test('session invalidated when password hash changes',async()=>{const d=data();const h=make(d);const cookie=await logged(h);d.users[1][3]=await bcrypt.hash('different-mock-password',10);assert.equal((await h(get(cookie))).status,401)});
test('tampered and expired tokens rejected',async()=>{
 const t=issueSession({id:'U-001',hash:pw},secret,current);
 assert.throws(()=>verifySession(t+'x',secret,current),/Please sign in/);
 assert.throws(()=>verifySession(t,secret,current+7200001),/Please sign in/);
});
test('missing cookie denied without reading any sheet',async()=>{const h=make(data(),{readData:async()=>{throw Error('must not read')}});assert.equal((await h(get())).status,401)});
test('V5 and MM role schema mismatches fail closed',async()=>{const d=data();d.users[0]=['wrong'];let r=await make(d)(login());assert.equal((await r.json()).code,'V5_USERS_HEADER_REVIEW');const d2=data();d2.roles[0]=['wrong'];r=await make(d2)(login());assert.equal((await r.json()).code,'MM_ROLES_HEADER_REVIEW')});
test('logout clears secure session cookie without credentials or data reads',async()=>{
 const h=make(data(),{readData:async()=>{throw Error('must not read')}});
 const r=await h(new Request(url,{method:'POST',headers:{origin:'https://mm.example.test','Content-Type':'application/json'},body:JSON.stringify({action:'logout'})}));
 assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/Max-Age=0/);
});
