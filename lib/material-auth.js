import { createHmac, timingSafeEqual } from 'node:crypto';
import { ConnectionError, checkAdminToken, getConfig, makeGoogleGet, json } from './connection.js';

const COOKIE = '__Host-mm_session';
const TTL = 7200;
const ROLES = ['PURCHASING','RAW_MATERIAL','PACKAGING','MANAGEMENT','ADMIN'];
const ROLE_HEADER = ['role_assignment_id','v5_user_id','display_name','role','active_status','assigned_by','assigned_at'];
const V5_HEADER = [
  ['user_id','userid','staff_id','id'],
  ['staff_name','staffname','full_name','name','display_name'],
  ['username','user_name','login','login_name'],
  ['password_hash','passwordhash','password','bcrypt_hash','hash'],
  ['department','dept','department_name'],
  ['role','user_role','staff_role'],
  ['status','account_status','active_status','user_status','active']
];
const fail = (code,status,message) => new ConnectionError(code,status,message);
const normalize = v => String(v ?? '').trim().toLowerCase();
const headerKey = v => normalize(v).replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
const bounded = (v,len) => typeof v === 'string' && v.length>0 && v.length<=len;
const validHash = s => typeof s === 'string' && /^\$2[aby]\$(?:1[0-4])\$[./A-Za-z0-9]{53}$/.test(s);
const safeEqual = (a,b) => {const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length && timingSafeEqual(x,y);};

function sessionSecret(env){
  const s=env.MM_SESSION_SECRET?.trim();
  if(!s || s.length<32)throw fail('SESSION_NOT_CONFIGURED',503,'Configure a separate MM_SESSION_SECRET in the Material project (at least 32 characters).');
  return s;
}
const mac=(s,v)=>createHmac('sha256',s).update(v).digest('base64url');
const stamp=(secret,hash)=>mac(secret,'mm-password:'+hash);

export function issueSession(user,secret,now=Date.now()){
  const issued=Math.floor(now/1000);
  const data=Buffer.from(JSON.stringify({
    iss:'haone-material-mm-v1',aud:'mm-staff-pilot',
    sub:user.id,pw:stamp(secret,user.hash),iat:issued,exp:issued+TTL
  })).toString('base64url');
  return data+'.'+mac(secret,'mm-session:'+data);
}

export function verifySession(token,secret,now=Date.now()){
  try{
    if(typeof token!=='string'||token.length>2048)throw Error();
    const parts=token.split('.');
    if(parts.length!==2||!safeEqual(parts[1],mac(secret,'mm-session:'+parts[0])))throw Error();
    const obj=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
    const time=Math.floor(now/1000);
    if(obj.iss!=='haone-material-mm-v1'||obj.aud!=='mm-staff-pilot'||
      !bounded(obj.sub,150)||!bounded(obj.pw,100)||!Number.isInteger(obj.exp)||
      !Number.isInteger(obj.iat)||obj.exp-obj.iat!==TTL||obj.exp<=time||obj.iat>time+30)throw Error();
    return obj;
  }catch{throw fail('LOGIN_REQUIRED',401,'Please sign in.');}
}
function sessionCookie(token='',maxAge=0){
  return COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+maxAge;
}
function cookieFrom(request){
  return (request.headers.get('cookie')||'').split(';').map(s=>s.trim())
    .find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)||'';
}

function parseUsers(rows){
  const header=rows[0]||[];
  if(!V5_HEADER.every((aliases,i)=>aliases.includes(headerKey(header[i])))){
    throw fail('V5_USERS_HEADER_REVIEW',503,'V5 USERS header does not match the expected A:G layout. Verify the header row only.');
  }
  return rows.slice(1).filter(r=>r.some(v=>String(v??'').trim())).map(row=>({
    id:String(row[0]??'').trim(),name:String(row[1]??'').trim(),
    username:String(row[2]??'').trim(),hash:String(row[3]??''),
    department:String(row[4]??'').trim(),state:String(row[6]??'').trim().toUpperCase()
  }));
}
function rolesFor(rows,id){
  const header=rows[0]||[];
  if(ROLE_HEADER.some((h,i)=>header[i]!==h) || header.length!==ROLE_HEADER.length)
    throw fail('MM_ROLES_HEADER_REVIEW',503,'Check USER_ROLES headers against the Material database template.');
  const own=rows.slice(1).filter(r=>String(r[1]??'').trim()===id && String(r[4]??'').trim().toUpperCase()==='ACTIVE');
  return [...new Set(own.map(r=>String(r[3]??'').trim().toUpperCase()).filter(r=>ROLES.includes(r)))];
}
function profile(user,roles){
  return {userId:user.id,staffName:user.name||user.username,roles};
}
function hasUniqueId(users,user){
  return bounded(user?.id,150)&&users.filter(x=>x.id===user.id).length===1;
}

export async function readAuthData(env){
  const config=getConfig(env);
  const v5Sheet=env.V5_USER_DB_SHEET_ID?.trim();
  if(!v5Sheet||!/^[A-Za-z0-9_-]{20,100}$/.test(v5Sheet)||v5Sheet===config.sheetId){
    throw fail('V5_DATABASE_NOT_CONFIGURED',503,'Set V5_USER_DB_SHEET_ID to the Production V5 spreadsheet ID (different from Material).');
  }
  const [v5,mm]=await Promise.all([makeGoogleGet({...config,sheetId:v5Sheet}),makeGoogleGet(config)]);
  const [users,roles]=await Promise.all([
    v5('/values/'+encodeURIComponent("'USERS'!A1:G"),[['majorDimension','ROWS'],['valueRenderOption','UNFORMATTED_VALUE']]),
    mm('/values/'+encodeURIComponent("'USER_ROLES'!A1:G"),[['majorDimension','ROWS'],['valueRenderOption','UNFORMATTED_VALUE']])
  ]);
  if(!Array.isArray(users.values)||!Array.isArray(roles.values))throw fail('AUTH_DATA_UNAVAILABLE',503,'User or role data is unavailable.');
  return {users:users.values,roles:roles.values};
}
async function verifyPassword(password,hash){
  const {default:bcrypt}=await import('bcryptjs');
  return bcrypt.compare(password,hash);
}

// Admin-only staging pilot: the existing test token is required for every new login.
// Never give this token to staff. No unauthenticated public password endpoint is opened.
export function makeAuthHandler({env=process.env,readData=readAuthData,compare=verifyPassword,now=Date.now}={}){
  return async request=>{
    try{
      if(request.method==='GET'){
        const token=cookieFrom(request);
        if(!token)throw fail('LOGIN_REQUIRED',401,'Please sign in.');
        const secret=sessionSecret(env);
        const session=verifySession(token,secret,now());
        const data=await readData(env);
        const users=parseUsers(data.users);
        const matches=users.filter(u=>u.id===session.sub);
        const user=matches.length===1?matches[0]:null;
        if(!user||user.state!=='ACTIVE'||!validHash(user.hash)||!safeEqual(session.pw,stamp(secret,user.hash)))
          throw fail('LOGIN_REQUIRED',401,'Session expired or account unavailable.');
        const roles=rolesFor(data.roles,user.id);
        if(!roles.length)throw fail('MM_ACCESS_NOT_ASSIGNED',403,'No active Material role assigned. Contact the administrator.');
        return json(200,{success:true,user:profile(user,roles),mode:'PILOT_READ_ONLY'});
      }
      if(request.method!=='POST')return json(405,{success:false,code:'METHOD_NOT_ALLOWED'}, {Allow:'GET, POST'});
      if(request.headers.get('origin')!==new URL(request.url).origin)
        throw fail('INVALID_ORIGIN',403,'Invalid request origin.');
      if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
        throw fail('INVALID_REQUEST',400,'Use JSON.');
      let body;
      try{
        if(Number(request.headers.get('content-length'))>4096)throw Error();
        const raw=await request.text();
        if(Buffer.byteLength(raw)>4096)throw Error();
        body=JSON.parse(raw);
      }catch{throw fail('INVALID_REQUEST',400,'Invalid request.');}
      if(body?.action==='logout')return json(200,{success:true},{'Set-Cookie':sessionCookie()});
      if(body?.action!=='login')throw fail('INVALID_REQUEST',400,'Invalid action.');
      checkAdminToken(request,env);
      const secret=sessionSecret(env);
      const {username,password}=body;
      if(!bounded(username,100)||!username.trim()||typeof password!=='string'||!password||Buffer.byteLength(password,'utf8')>72)
        throw fail('INVALID_LOGIN',400,'Enter your V5 username and password.');
      const data=await readData(env);
      const users=parseUsers(data.users);
      const matches=users.filter(u=>normalize(u.username)===normalize(username));
      const user=matches.length===1?matches[0]:null;
      if(!user||!hasUniqueId(users,user)||user.state!=='ACTIVE'||!validHash(user.hash)||!(await compare(password,user.hash)))
        throw fail('INVALID_CREDENTIALS',401,'Invalid username or password.');
      const roles=rolesFor(data.roles,user.id);
      if(!roles.length)throw fail('MM_ACCESS_NOT_ASSIGNED',403,'Account verified, but no active Material role is assigned.');
      const token=issueSession(user,secret,now());
      return json(200,{success:true,user:profile(user,roles),mode:'PILOT_READ_ONLY'},{'Set-Cookie':sessionCookie(token,TTL)});
    }catch(error){
      if(error instanceof ConnectionError)return json(error.status,{success:false,code:error.code,message:error.message},error.status===401&&request.method==='GET'?{'Set-Cookie':sessionCookie()}:{});
      return json(500,{success:false,code:'AUTH_UNAVAILABLE',message:'Authentication service unavailable. Check server configuration.'});
    }
  };
}
