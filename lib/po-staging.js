import { createHash } from 'node:crypto';
import { ConnectionError,getConfig,json } from './connection.js';
import { makeAuthHandler } from './material-auth.js';
import { records } from './purchasing.js';
import { REQUIRED_HEADERS } from './schema.js';

const TABS=['SETTINGS','MATERIAL_MASTER','SUPPLIER_MASTER','SUPPLIER_ITEMS','PO_HEADER','PO_ITEMS','PO_HISTORY','AUDIT_LOG'];
const fail=(code,status,message)=>new ConnectionError(code,status,message);
const text=v=>String(v??'').trim();
const upper=v=>text(v).toUpperCase();
const hash=v=>createHash('sha256').update(v,'utf8').digest('hex');
const numeric=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v.trim())&&Number.isFinite(Number(v))?Number(v):null;
const decimal=v=>Number.isFinite(v)&&v>0&&v<=1e9&&Math.abs(v-Math.round(v*1e6)/1e6)<1e-9;
const col=n=>{let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}return s};
function only(rows,key,id){const found=rows.filter(r=>text(r[key])===id);return found.length===1?found[0]:null;}
function parseDate(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const date=new Date(s+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===s;}
function malaysiaDate(now){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));}

export function validateInput(body){
 if(!body||typeof body!=='object'||body.confirmStaging!==true)throw fail('STAGING_CONFIRMATION_REQUIRED',400,'Confirm this is a Packaging test PO only.');
 const number=upper(body.poNumber);
 if(!/^TEST-[A-Z0-9][A-Z0-9._/-]{0,58}$/.test(number))throw fail('TEST_PO_NUMBER_REQUIRED',400,'Use an unused test reference from the existing PO system with TEST- prefix, e.g. TEST-PO2600620.');
 const supplierId=text(body.supplierId);
 if(!supplierId||supplierId.length>100||!parseDate(body.requestedDate))throw fail('INVALID_PO_DETAILS',400,'Select a supplier and a valid required date.');
 const requestedTime=text(body.requestedTime);
 if(requestedTime&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(requestedTime))throw fail('INVALID_REQUESTED_TIME',400,'Enter valid Malaysia time.');
 const remarks=text(body.remarks);
 if(remarks.length>300)throw fail('INVALID_REMARKS',400,'Remarks may contain at most 300 characters.');
 if(!Array.isArray(body.lines)||body.lines.length<1||body.lines.length>30)throw fail('INVALID_LINES',400,'Enter 1–30 mapped Packaging items.');
 const lines=body.lines.map(l=>{
  const materialId=text(l?.materialId),mappingId=text(l?.mappingId),quantity=l?.quantity;
  if(!materialId||materialId.length>100||!mappingId||mappingId.length>100||typeof quantity!=='number'||!decimal(quantity))throw fail('MAPPING_OR_QUANTITY_REQUIRED',400,'Every line needs an active supplier-item mapping and a positive quantity (up to 6 decimals).');
  return {materialId,mappingId,quantity};
 }).sort((a,b)=>a.mappingId.localeCompare(b.mappingId));
 if(new Set(lines.map(l=>l.materialId)).size!==lines.length)throw fail('DUPLICATE_MATERIAL',400,'Use one line per material in this test PO.');
 return {poNumber:number,supplierId,requestedDate:body.requestedDate,requestedTime,remarks,lines};
}
function stageCheck(data){
 const required=['SCHEMA_VERSION','IMPORT_MODE','LIVE_ENABLED'];
 if(required.some(k=>data.SETTINGS.filter(r=>text(r.setting_key)===k).length!==1))throw fail('STAGING_REQUIRED',503,'Each staging setting must occur exactly once.');
 const settings=Object.fromEntries(data.SETTINGS.map(r=>[text(r.setting_key),upper(r.setting_value)]));
 if(settings.SCHEMA_VERSION!=='MM-V1-MP03'||settings.IMPORT_MODE!=='STAGING'||settings.LIVE_ENABLED!=='FALSE')throw fail('STAGING_REQUIRED',503,'Writes are allowed only in MP03 STAGING with LIVE_ENABLED FALSE.');
}
function matchExisting(data,input,actor,fingerprint,poId){
 const rows=data.PO_HEADER.filter(r=>upper(r.po_number)===input.poNumber);
 if(!rows.length)return null;
 const row=rows.length===1?rows[0]:null;
 const event=data.AUDIT_LOG.filter(r=>text(r.entity_id)===poId&&text(r.request_id)===fingerprint&&text(r.actor_user_id)===actor&&text(r.action)==='CREATE_PO_STAGING');
 if(row&&text(row.po_id)===poId&&upper(row.order_status)==='STAGING_TEST'&&text(row.supplier_id)===input.supplierId&&text(row.created_by)===actor&&event.length===1){
  const items=data.PO_ITEMS.filter(r=>text(r.po_id)===poId);
  const itemCount=items.length;
  const matches=input.lines.every(l=>items.filter(item=>text(item.material_id)===l.materialId&&text(item.supplier_item_id)===l.mappingId&&numeric(item.ordered_qty)===l.quantity&&text(item.requested_delivery_date)===input.requestedDate&&upper(item.receiving_department)==='PACKAGING'&&upper(item.line_status)==='STAGING_TEST').length===1);
  if(itemCount===input.lines.length&&matches)return {success:true,mode:'STAGING_TEST',poId,poNumber:input.poNumber,itemCount,alreadySaved:true};
 }
 throw fail('PO_NUMBER_EXISTS',409,'This PO reference already exists. Do not re-use it for another order.');
}
function validateMasters(data,input){
 const supplier=only(data.SUPPLIER_MASTER,'supplier_id',input.supplierId);
 if(!supplier||upper(supplier.active_status)!=='ACTIVE')throw fail('SUPPLIER_NOT_ACTIVE',409,'Review and activate the selected supplier first.');
 return input.lines.map(l=>{
  const m=only(data.MATERIAL_MASTER,'material_id',l.materialId);
  if(!m||upper(m.active_status)!=='ACTIVE'||upper(m.department)!=='PACKAGING'||!text(m.base_uom)||text(m.possible_duplicate_ids))throw fail('PACKAGING_MASTER_REVIEW',409,'Select a verified ACTIVE Packaging material with confirmed base unit and no unresolved duplicate flag.');
  const map=only(data.SUPPLIER_ITEMS,'supplier_item_id',l.mappingId);
  if(!map||upper(map.active_status)!=='ACTIVE'||text(map.supplier_id)!==input.supplierId||text(map.material_id)!==l.materialId||!text(map.order_uom))throw fail('MAPPING_NOT_ACTIVE',409,'Verify supplier-item mapping for '+l.materialId+'.');
  const conversion=numeric(map.base_qty_per_order_unit),min=numeric(map.minimum_order_qty);
  if(!decimal(conversion)|| (text(map.minimum_order_qty)&& (min===null||min<0)) )throw fail('INVALID_MAPPING_UNIT',409,'Verify unit conversion and minimum order for '+l.materialId+'.');
  if(min!==null&&l.quantity<min)throw fail('MINIMUM_ORDER_REQUIRED',409,'Quantity is below minimum order for '+l.materialId+'.');
  const base=l.quantity*conversion,rounded=Math.round(base*1e6)/1e6;
  if(!decimal(rounded)||Math.abs(base-rounded)>1e-8)throw fail('QUANTITY_CONVERSION_INVALID',400,'Converted quantity exceeds the supported precision or range.');
  return {...l,orderUom:text(map.order_uom),conversion,baseQuantity:rounded};
 });
}
function value(v){return {userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:text(v)}};}
function append(sheetId,rows){return {appendCells:{sheetId,rows:rows.map(row=>({values:row.map(value)})),fields:'userEnteredValue'}};}
function buildRequests(data,input,lines,actor,poId,key,fingerprint,now){
 const ts=new Date(now).toISOString(),date=malaysiaDate(now);
 const note='STAGING TEST — NOT SENT. '+(input.requestedTime?'Requested time MY (unconfirmed): '+input.requestedTime+'. ':'')+input.remarks;
 const header=[poId,input.poNumber,date,input.supplierId,actor,ts,'NOT_REQUIRED','STAGING_TEST','',input.poNumber,note,ts];
 const items=lines.map((l,i)=>[poId+'-L'+String(i+1).padStart(2,'0'),poId,'',l.mappingId,l.materialId,'PACKAGING',l.quantity,l.orderUom,l.conversion,l.baseQuantity,0,input.requestedDate,'STAGING_TEST','Not sent / no stock transaction']);
 const audit=['AUD-'+key.slice(0,40),ts,actor,'PURCHASING','CREATE_PO_STAGING','PO',poId,fingerprint,'Packaging staging PO '+input.poNumber+'; '+items.length+' line(s). Not sent.','SUCCESS_STAGING'];
 // Unique namedRangeId is the atomic deduplication guard. It points only to the header cell.
 const guard={addNamedRange:{namedRange:{namedRangeId:'mm_po_'+key,name:'MM_PO_'+key,range:{sheetId:data.ids.PO_HEADER,startRowIndex:0,endRowIndex:1,startColumnIndex:0,endColumnIndex:1}}}};
 return [guard,append(data.ids.PO_HEADER,[header]),append(data.ids.PO_ITEMS,items),append(data.ids.AUDIT_LOG,[audit])];
}

export async function createStagingPO({store,input,actor,now=Date.now()}){
 const key=hash(input.poNumber),poId='PO-STG-'+key.slice(0,24);
 const fingerprint=hash(JSON.stringify({input,actor}));
 let data=await store.read();stageCheck(data);
 const replay=matchExisting(data,input,actor,fingerprint,poId);if(replay)return replay;
 if(data.PO_HISTORY.some(r=>upper(r.po_number)===input.poNumber))throw fail('PO_IN_HISTORY',409,'This number already exists in imported PO history.');
 if(data.PO_HEADER.some(r=>text(r.po_id)===poId)||data.PO_ITEMS.some(r=>text(r.po_id)===poId)||data.AUDIT_LOG.some(r=>text(r.entity_id)===poId)||data.namedRangeIds.includes('mm_po_'+key))throw fail('PO_RECONCILIATION_REQUIRED',409,'Existing PO guard or related records need administrator review. Do not remove the guard.');
 const lines=validateMasters(data,input);
 const requests=buildRequests(data,input,lines,actor,poId,key,fingerprint,now);
 try{await store.commit(requests);}
 catch(error){
  // A lost response may still be a committed batch. Re-read and reconcile; never blindly append.
  try{data=await store.read();const existing=matchExisting(data,input,actor,fingerprint,poId);if(existing)return existing;}
  catch(recheck){if(recheck instanceof ConnectionError&&recheck.code==='PO_NUMBER_EXISTS')throw recheck;}
  if(error instanceof ConnectionError&&error.code==='WRITER_ACCESS_DENIED')throw error;
  throw fail('PO_WRITE_UNCERTAIN',503,'Write was not confirmed. Refresh PO records, then retry only the identical test number and details. Do not send or duplicate the order.');
 }
 return {success:true,mode:'STAGING_TEST',poId,poNumber:input.poNumber,itemCount:lines.length,alreadySaved:false};
}

export async function writerStore(env){
 const reader=getConfig(env);
 if(!env.MM_WRITER_SERVICE_ACCOUNT_JSON?.trim())throw fail('WRITER_NOT_CONFIGURED',503,'Set dedicated MM_WRITER_SERVICE_ACCOUNT_JSON in Material Vercel.');
 const config=getConfig({MATERIAL_SHEET_ID:reader.sheetId,GOOGLE_SERVICE_ACCOUNT_JSON:env.MM_WRITER_SERVICE_ACCOUNT_JSON});
 if(config.email.toLowerCase()===reader.email.toLowerCase())throw fail('WRITER_ACCOUNT_NOT_SEPARATE',503,'Use a different service account shared only to the Material spreadsheet.');
 if(!env.V5_USER_DB_SHEET_ID||reader.sheetId===env.V5_USER_DB_SHEET_ID.trim())throw fail('WRITER_TARGET_INVALID',503,'Material and V5 sheet IDs must be different.');
 const {JWT}=await import('google-auth-library');
 const client=new JWT({email:config.email,key:config.key,scopes:['https://www.googleapis.com/auth/spreadsheets']});
 let token;
 try{({token}=await client.getAccessToken());if(!token)throw Error();}
 catch{throw fail('WRITER_AUTH_FAILED',502,'Dedicated Material writer could not authenticate. Check the JSON and enabled Sheets API.');}
 async function call(path,params=[],body){
  const u=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(config.sheetId)+path);
  for(const [k,v] of params)u.searchParams.append(k,v);
  let res;
  try{res=await fetch(u,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000),redirect:'error'});}
  catch{throw fail('WRITER_NETWORK_ERROR',502,'Material write connection unavailable.');}
  if(res.status===401||res.status===403)throw fail('WRITER_ACCESS_DENIED',403,'Check the dedicated writer is an Editor on Material only.');
  if(!res.ok)throw fail('WRITER_API_ERROR',502,'Google Sheets rejected the request.');
  return res.json();
 }
 return {
  async read(){
   const meta=await call('',[['fields','properties(title),sheets(properties(sheetId,title)),namedRanges(namedRangeId)']]);
   if(meta.properties?.title!=='HA_ONE_GLOBAL_MATERIAL_DB_V1')throw fail('WRITER_TARGET_INVALID',503,'Writer target is not the expected Material database title.');
   const ids=Object.fromEntries((meta.sheets||[]).map(s=>[s.properties.title,s.properties.sheetId]));
   if(TABS.some(t=>!Number.isInteger(ids[t])))throw fail('PURCHASING_SCHEMA_REVIEW',503,'A required Material database tab is missing.');
   const ranges=TABS.map(t=>"'"+t+"'!A1:"+col(REQUIRED_HEADERS[t].length));
   const body=await call('/values:batchGet',[['majorDimension','ROWS'],['valueRenderOption','UNFORMATTED_VALUE'],...ranges.map(r=>['ranges',r])]);
   if(!Array.isArray(body.valueRanges)||body.valueRanges.length!==TABS.length)throw fail('WRITER_DATA_UNAVAILABLE',503,'Could not read staging records.');
   return {...Object.fromEntries(TABS.map((t,i)=>[t,records(t,body.valueRanges[i]?.values||[])])),ids,namedRangeIds:(meta.namedRanges||[]).map(r=>r.namedRangeId)};
  },
  async commit(requests){await call(':batchUpdate',[],{requests,includeSpreadsheetInResponse:false});}
 };
}

export function makePoHandler({env=process.env,auth=makeAuthHandler({env}),makeStore=writerStore,now=Date.now}={}){
 return async request=>{
  if(request.method!=='POST')return json(405,{success:false,code:'METHOD_NOT_ALLOWED',message:'POST only.'},{Allow:'POST'});
  try{
   if(request.headers.get('origin')!==new URL(request.url).origin)throw fail('INVALID_ORIGIN',403,'Invalid request origin.');
   if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw fail('INVALID_REQUEST',400,'Use JSON.');
   const identity=await auth(new Request(request.url,{method:'GET',headers:{cookie:request.headers.get('cookie')||''}}));
   if(!identity.ok)return identity;
   const info=await identity.json(),actor=text(info.user?.userId);
   if(!info.success||!actor||!info.user?.roles?.includes('PURCHASING'))throw fail('PURCHASING_WRITE_ACCESS_REQUIRED',403,'The account needs an explicit active PURCHASING role; Admin alone is read-only.');
   if(upper(env.MM_PO_STAGING_WRITE_ENABLED)!=='TRUE')throw fail('STAGING_WRITE_DISABLED',503,'Set MM_PO_STAGING_WRITE_ENABLED to TRUE only during the controlled Packaging staging test.');
   let body;try{if(Number(request.headers.get('content-length'))>16384)throw Error();const raw=await request.text();if(Buffer.byteLength(raw)>16384)throw Error();body=JSON.parse(raw);}catch{throw fail('INVALID_REQUEST',400,'Invalid test PO request.');}
   const input=validateInput(body);
   return json(200,await createStagingPO({store:await makeStore(env),input,actor,now:now()}));
  }catch(error){
   if(error instanceof ConnectionError)return json(error.status,{success:false,code:error.code,message:error.message});
   return json(500,{success:false,code:'PO_STAGING_UNAVAILABLE',message:'Staging PO service unavailable. No order should be sent.'});
  }
 };
}
