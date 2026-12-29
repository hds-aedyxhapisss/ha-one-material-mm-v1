import test from 'node:test';
import assert from 'node:assert/strict';
import {createStagingPO,validateInput,makePoHandler} from '../lib/po-staging.js';
import {REQUIRED_HEADERS} from '../lib/schema.js';
import {summarize} from '../lib/purchasing.js';
import {ConnectionError} from '../lib/connection.js';
const raw=()=>({poNumber:'TEST-PO-FIXTURE',supplierId:'SUP-F',requestedDate:'2026-12-31',requestedTime:'10:00',remarks:'Test only',confirmStaging:true,lines:[{materialId:'PK-F',mappingId:'SI-F',quantity:2}]});
const data=()=>({
 SETTINGS:[{setting_key:'SCHEMA_VERSION',setting_value:'MM-V1-MP03'},{setting_key:'IMPORT_MODE',setting_value:'STAGING'},{setting_key:'LIVE_ENABLED',setting_value:'FALSE'}],
 MATERIAL_MASTER:[{material_id:'PK-F',department:'PACKAGING',active_status:'ACTIVE',base_uom:'PCS',material_name:'Fixture'}],
 SUPPLIER_MASTER:[{supplier_id:'SUP-F',supplier_name:'Fixture supplier',active_status:'ACTIVE'}],
 SUPPLIER_ITEMS:[{supplier_item_id:'SI-F',supplier_id:'SUP-F',material_id:'PK-F',order_uom:'CTN',base_qty_per_order_unit:50,minimum_order_qty:1,active_status:'ACTIVE'}],
 PO_HEADER:[],PO_ITEMS:[],PO_HISTORY:[],AUDIT_LOG:[],ids:{PO_HEADER:1,PO_ITEMS:2,AUDIT_LOG:3},namedRangeIds:[]
});
function fakeStore(d,{loseResponse=false,commitFail=false}={}){
 let commits=0;
 return {get commits(){return commits;},read:async()=>structuredClone(d),commit:async requests=>{
  commits++;
  if(commitFail)throw Error('not committed');
  assert.equal(requests.length,4);
  const named=requests[0].addNamedRange.namedRange;assert.equal(named.range.sheetId,1);
  if(d.namedRangeIds.includes(named.namedRangeId))throw Error('duplicate named range');
  const prepared=requests.slice(1).map(r=>{
   const a=r.appendCells,tab=Object.keys(d.ids).find(k=>d.ids[k]===a.sheetId);
   return [tab,a.rows.map(r=>Object.fromEntries(REQUIRED_HEADERS[tab].map((h,i)=>[h,Object.values(r.values[i].userEnteredValue)[0]])))];
  });
  d.namedRangeIds.push(named.namedRangeId);for(const [t,rows] of prepared)d[t].push(...rows);
  if(loseResponse)throw Error('response lost');
 }};
}
const create=(store,body=raw(),actor='USR-F')=>createStagingPO({store,input:validateInput(body),actor,now:Date.parse('2026-12-29T16:30:00Z')});
test('atomic request contains unique guard, header, line and audit; no approval or stock/delivery write',async()=>{
 const d=data(),s=fakeStore(d);const r=await create(s);
 assert.equal(r.success,true);assert.equal(r.mode,'STAGING_TEST');assert.equal(s.commits,1);assert.equal(d.PO_HEADER.length,1);assert.equal(d.PO_ITEMS[0].ordered_base_qty,100);assert.equal(d.PO_ITEMS[0].ordered_qty,2);assert.equal(d.PO_HEADER[0].approval_status,'NOT_REQUIRED');assert.equal(d.PO_HEADER[0].order_status,'STAGING_TEST');assert.equal(d.PO_HEADER[0].po_number,'TEST-PO-FIXTURE');assert.equal(d.PO_HEADER[0].po_date,'2026-12-30');assert.equal(d.PO_HEADER[0].supplier_confirmed_at,'');assert.equal(d.AUDIT_LOG[0].actor_user_id,'USR-F');
});
test('same request replay returns existing record, different payload or actor denied',async()=>{
 const d=data(),s=fakeStore(d);const first=await create(s),second=await create(s);assert.equal(second.alreadySaved,true);assert.equal(first.poId,second.poId);assert.equal(s.commits,1);
 const changed=raw();changed.lines[0].quantity=3;await assert.rejects(()=>create(s,changed),{code:'PO_NUMBER_EXISTS'});await assert.rejects(()=>create(s,raw(),'OTHER'),{code:'PO_NUMBER_EXISTS'});
});
test('lost successful response reconciles without duplicate',async()=>{const d=data(),s=fakeStore(d,{loseResponse:true});const r=await create(s);assert.equal(r.alreadySaved,true);assert.equal(d.PO_HEADER.length,1);assert.equal(d.PO_ITEMS.length,1);});
test('race with same reference is guarded against duplicate append',async()=>{const d=data(),s=fakeStore(d);const r=await Promise.all([create(s),create(s)]);assert.equal(d.PO_HEADER.length,1);assert.equal(d.PO_ITEMS.length,1);assert.equal(r.filter(x=>x.alreadySaved).length,1);});
test('failed commit reports uncertainty with no modeled partial write',async()=>{const d=data(),s=fakeStore(d,{commitFail:true});await assert.rejects(()=>create(s),{code:'PO_WRITE_UNCERTAIN'});assert.equal(d.PO_HEADER.length,0);assert.equal(d.PO_ITEMS.length,0);assert.equal(d.AUDIT_LOG.length,0);});
test('existing imported PO number denied',async()=>{const d=data();d.PO_HISTORY=[{po_number:'test-po-fixture'}];const s=fakeStore(d);await assert.rejects(()=>create(s),{code:'PO_IN_HISTORY'});assert.equal(s.commits,0)});
test('staging disabled in settings or live enabled denies write',async()=>{const d=data();d.SETTINGS[2].setting_value='TRUE';const s=fakeStore(d);await assert.rejects(()=>create(s),{code:'STAGING_REQUIRED'});assert.equal(s.commits,0)});
test('material must be verified Packaging and no duplicate flag',async()=>{for(const fix of [d=>d.MATERIAL_MASTER[0].department='RAW_MATERIAL',d=>d.MATERIAL_MASTER[0].active_status='REVIEW',d=>d.MATERIAL_MASTER[0].possible_duplicate_ids='x']){const d=data();fix(d);const s=fakeStore(d);await assert.rejects(()=>create(s),{code:'PACKAGING_MASTER_REVIEW'});assert.equal(s.commits,0)}});
test('supplier review and inactive or mismatched mapping denied',async()=>{let d=data();d.SUPPLIER_MASTER[0].active_status='REVIEW';await assert.rejects(()=>create(fakeStore(d)),{code:'SUPPLIER_NOT_ACTIVE'});d=data();d.SUPPLIER_ITEMS[0].supplier_id='OTHER';await assert.rejects(()=>create(fakeStore(d)),{code:'MAPPING_NOT_ACTIVE'});});
test('conversion and minimum validated using server values',async()=>{let d=data();d.SUPPLIER_ITEMS[0].base_qty_per_order_unit=0;await assert.rejects(()=>create(fakeStore(d)),{code:'INVALID_MAPPING_UNIT'});d=data();d.SUPPLIER_ITEMS[0].minimum_order_qty=5;await assert.rejects(()=>create(fakeStore(d)),{code:'MINIMUM_ORDER_REQUIRED'});});
test('requires TEST- reference, confirmation, valid date, numeric quantity, mapping',()=>{
 for(const body of [{...raw(),poNumber:'PO2600620'},{...raw(),confirmStaging:false},{...raw(),requestedDate:'2026-02-31'},{...raw(),lines:[{materialId:'PK-F',mappingId:'SI-F',quantity:-1}]},{...raw(),lines:[{materialId:'PK-F',quantity:1}]}])assert.throws(()=>validateInput(body));
});
const env={MM_PO_STAGING_WRITE_ENABLED:'TRUE'};
const auth=roles=>async()=>new Response(JSON.stringify({success:true,user:{userId:'USR-F',roles}}),{status:200});
const request=(origin='https://example.test')=>new Request('https://example.test/api/po-staging',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(raw())});
test('Admin alone denied; Purchasing role required before writer opened',async()=>{let used=false;const h=makePoHandler({env,auth:auth(['ADMIN']),makeStore:async()=>{used=true;return fakeStore(data())}});assert.equal((await h(request())).status,403);assert.equal(used,false)});
test('env write switch and cross-origin requests fail closed',async()=>{let used=false;const makeStore=async()=>{used=true;return fakeStore(data())};let h=makePoHandler({env:{},auth:auth(['PURCHASING']),makeStore});assert.equal((await h(request())).status,503);h=makePoHandler({env,auth:auth(['PURCHASING']),makeStore});assert.equal((await h(request('https://other.test'))).status,403);assert.equal(used,false)});
test('Purchasing authenticated request saves staging record',async()=>{const s=fakeStore(data());const h=makePoHandler({env,auth:auth(['PURCHASING']),makeStore:async()=>s});const r=await h(request());assert.equal(r.status,200);assert.equal((await r.json()).mode,'STAGING_TEST');assert.equal(s.commits,1);});
test('unauthenticated requests and GET do not write',async()=>{let used=false;const h=makePoHandler({env,auth:async()=>new Response('{}',{status:401}),makeStore:async()=>{used=true;return fakeStore(data())}});assert.equal((await h(request())).status,401);assert.equal((await h(new Request('https://example.test/api/po-staging'))).status,405);assert.equal(used,false)});
