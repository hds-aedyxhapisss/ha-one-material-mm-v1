import { ConnectionError, getConfig, makeGoogleGet, json } from './connection.js';
import { makeAuthHandler } from './material-auth.js';
import { REQUIRED_HEADERS } from './schema.js';
const TABS=['SETTINGS','CATEGORY_MASTER','MATERIAL_MASTER','SUPPLIER_MASTER','SUPPLIER_ITEMS','STOCK_SUMMARY','PO_HEADER','PO_ITEMS','DELIVERY_SCHEDULE','PO_HISTORY'];
const fail=(code,status,message)=>new ConnectionError(code,status,message);
const str=v=>String(v??'').trim();
const status=v=>str(v).toUpperCase();
const qty=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v.trim())&&Number.isFinite(Number(v))?Number(v):null;
const uniqueBy=(rows,key)=>{
 const counts=new Map();for(const r of rows){const k=str(r[key]);if(k)counts.set(k,(counts.get(k)||0)+1)}
 return rows.filter(r=>str(r[key])&&counts.get(str(r[key]))===1);
};
const col=n=>{let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}return s};
export function records(tab,rows){
 const head=REQUIRED_HEADERS[tab];
 const actual=rows?.[0]||[];
 if(actual.length!==head.length||head.some((h,i)=>actual[i]!==h))throw fail('PURCHASING_SCHEMA_REVIEW',503,'Check the header row of '+tab+' against MP03.');
 return rows.slice(1).filter(r=>str(r[0])).map(r=>Object.fromEntries(head.map((h,i)=>[h,r[i]??null])));
}
export async function readPurchasingData(env){
 const get=await makeGoogleGet(getConfig(env));
 const ranges=TABS.map(t=>"'"+t+"'!A1:"+col(REQUIRED_HEADERS[t].length));
 const body=await get('/values:batchGet',[['majorDimension','ROWS'],['valueRenderOption','UNFORMATTED_VALUE'],...ranges.map(r=>['ranges',r])]);
 if(!Array.isArray(body.valueRanges)||body.valueRanges.length!==TABS.length)throw fail('PURCHASING_DATA_UNAVAILABLE',503,'Purchasing data could not be read.');
 return Object.fromEntries(TABS.map((t,i)=>[t,records(t,body.valueRanges[i]?.values||[])]));
}
const activeOrReview=v=>['ACTIVE','REVIEW'].includes(status(v));
const validDept=v=>['RAW_MATERIAL','PACKAGING'].includes(status(v));
function dateText(v){
 if(typeof v==='number'&&Number.isFinite(v)&&v>20000&&v<100000){
  return new Date((v-25569)*86400000).toISOString().slice(0,19);
 }
 return str(v);
}
export function summarize(data){
 const settings=Object.fromEntries(data.SETTINGS.map(r=>[str(r.setting_key),status(r.setting_value)]));
 if(settings.SCHEMA_VERSION!=='MM-V1-MP03'||settings.IMPORT_MODE!=='STAGING'||settings.LIVE_ENABLED!=='FALSE')
  throw fail('STAGING_REQUIRED',503,'MP05-A requires MP03, STAGING and LIVE_ENABLED FALSE. No live operation is enabled.');
 const category=new Map(uniqueBy(data.CATEGORY_MASTER,'category_id').map(r=>[str(r.category_id),str(r.category_name)]));
 const stock=new Map(uniqueBy(data.STOCK_SUMMARY,'material_id').map(r=>[str(r.material_id),r]));
 const materials=uniqueBy(data.MATERIAL_MASTER,'material_id').filter(r=>activeOrReview(r.active_status)&&validDept(r.department)&&str(r.material_name)).map(r=>{
  const id=str(r.material_id),uom=str(r.base_uom),dept=status(r.department),s=stock.get(id);
  // A missing or inconsistent summary is unknown, never zero or inferred from the migration queue.
  const valid=Boolean(s&&uom&&status(s.department)===dept&&status(s.base_uom)===status(uom)&&qty(s.available_qty)!==null);
  const minimum=qty(r.minimum_stock_qty);
  const available=valid?qty(s.available_qty):null;
  const low=available!==null&&minimum!==null&&available<=minimum;
  return {id,name:str(r.material_name),department:dept,category:category.get(str(r.category_id))||'',uom,
   status:status(r.active_status),reviewDuplicate:Boolean(str(r.possible_duplicate_ids)),
   minimum,available,physical:valid?qty(s.physical_qty):null,outstanding:valid?qty(s.outstanding_po_qty):null,
   incoming:valid?qty(s.scheduled_incoming_qty):null,stockState:available===null?'UNKNOWN':minimum===null?'NO_MINIMUM':low?'LOW':'OK'};
 });
 const materialIndex=new Map(materials.map(r=>[r.id,r]));
 const suppliers=uniqueBy(data.SUPPLIER_MASTER,'supplier_id').filter(r=>activeOrReview(r.active_status)&&str(r.supplier_name)).map(r=>({id:str(r.supplier_id),name:str(r.supplier_name),status:status(r.active_status)}));
 const supplierIndex=new Map(suppliers.map(r=>[r.id,r]));
 const mappings=uniqueBy(data.SUPPLIER_ITEMS,'supplier_item_id').filter(r=>{
  const m=materialIndex.get(str(r.material_id)),s=supplierIndex.get(str(r.supplier_id));
  return status(r.active_status)==='ACTIVE'&&m?.status==='ACTIVE'&&s?.status==='ACTIVE'&&m.uom&&str(r.order_uom)&&qty(r.base_qty_per_order_unit)>0;
 }).map(r=>({id:str(r.supplier_item_id),supplierId:str(r.supplier_id),materialId:str(r.material_id),orderUom:str(r.order_uom),basePerUnit:qty(r.base_qty_per_order_unit),minOrder:qty(r.minimum_order_qty),leadDays:qty(r.lead_time_days)}));
 const schedules=new Map();
 for(const r of uniqueBy(data.DELIVERY_SCHEDULE,'delivery_id')){
  const k=str(r.po_id),dt=dateText(r.expected_arrival_at);if(!k||!dt)continue;
  if(!schedules.has(k))schedules.set(k,[]);
  schedules.get(k).push({eta:dt,status:str(r.eta_status)});
 }
 const lines=new Map();
 for(const r of uniqueBy(data.PO_ITEMS,'po_item_id')){
  const k=str(r.po_id);if(k)lines.set(k,(lines.get(k)||0)+1);
 }
 const orders=uniqueBy(data.PO_HEADER,'po_id').map(r=>({
  id:str(r.po_id),number:str(r.po_number)||str(r.po_id),date:dateText(r.po_date),
  supplier:supplierIndex.get(str(r.supplier_id))?.name||str(r.supplier_id),status:str(r.order_status)||'UNSPECIFIED',
  lineCount:lines.get(str(r.po_id))||0,arrivals:schedules.get(str(r.po_id))||[]
 }));
 const history=data.PO_HISTORY.slice(0,20).map(r=>({number:str(r.po_number),date:dateText(r.po_date),supplier:str(r.supplier_source_name),status:str(r.original_status)}));
 return {success:true,mode:'STAGING_READ_ONLY',materials,suppliers,mappings,orders,history,
  counts:{materials:materials.length,suppliers:suppliers.length,raw:materials.filter(r=>r.department==='RAW_MATERIAL').length,
   packaging:materials.filter(r=>r.department==='PACKAGING').length,reviewMaterials:materials.filter(r=>r.status==='REVIEW').length,
   recordedStock:materials.filter(r=>r.available!==null).length,lowStock:materials.filter(r=>r.stockState==='LOW').length,
   activeMappings:mappings.length,poRecords:orders.length,stagingPORecords:orders.filter(r=>status(r.status)==='STAGING_TEST').length,historicalPO:data.PO_HISTORY.length},
  checkedAt:new Date().toISOString()};
}
// Every material data request rechecks the actual session and role using MP04-B.
export function makePurchasingHandler({env=process.env,auth=makeAuthHandler({env}),readData=readPurchasingData}={}){
 return async request=>{
  if(request.method!=='GET')return json(405,{success:false,code:'METHOD_NOT_ALLOWED',message:'MP05-A is read-only.'},{Allow:'GET'});
  try{
   const identity=await auth(request);
   if(!identity.ok)return identity;
   const info=await identity.json();
   if(!info.success||!info.user?.roles?.some(r=>r==='PURCHASING'||r==='ADMIN'))
    throw fail('PURCHASING_ACCESS_DENIED',403,'Assign an active Purchasing or Admin role to view this pilot.');
   return json(200,{...summarize(await readData(env)),viewer:{staffName:info.user.staffName,roles:info.user.roles}});
  }catch(error){
   if(error instanceof ConnectionError)return json(error.status,{success:false,code:error.code,message:error.message});
   return json(500,{success:false,code:'PURCHASING_UNAVAILABLE',message:'Purchasing data is unavailable.'});
  }
 };
}
