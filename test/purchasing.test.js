import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize,records,makePurchasingHandler} from '../lib/purchasing.js';
import {REQUIRED_HEADERS} from '../lib/schema.js';
const data=()=>({
 SETTINGS:[{setting_key:'SCHEMA_VERSION',setting_value:'MM-V1-MP03'},{setting_key:'IMPORT_MODE',setting_value:'STAGING'},{setting_key:'LIVE_ENABLED',setting_value:'FALSE'}],
 CATEGORY_MASTER:[{category_id:'C1',category_name:'Box'}],
 MATERIAL_MASTER:[{material_id:'R1',department:'RAW_MATERIAL',material_name:'Fixture A',base_uom:'KG',minimum_stock_qty:10,active_status:'ACTIVE',source_supplier_code:'not exposed'}, {material_id:'P1',department:'PACKAGING',category_id:'C1',material_name:'Fixture B',active_status:'REVIEW'}],
 SUPPLIER_MASTER:[{supplier_id:'S1',supplier_name:'Example Supplier',active_status:'ACTIVE',contact_no:'PRIVATE-CONTACT'},{supplier_id:'S2',supplier_name:'Candidate Supplier',active_status:'REVIEW'}],
 SUPPLIER_ITEMS:[],STOCK_SUMMARY:[],PO_HEADER:[],PO_ITEMS:[],DELIVERY_SCHEDULE:[],
 PO_HISTORY:[{po_number:'HIST-1',supplier_source_name:'Example Supplier',po_date:'2026-01-01',original_status:'New',created_by:'PRIVATE-STAFF'}]
});
const req=(method='GET')=>new Request('https://example.test/api/purchasing',{method});
const auth=role=>async()=>new Response(JSON.stringify({success:true,user:{staffName:'Test Staff',roles:[role]}}),{status:200});
test('no summary means unknown, not zero; historical PO separate',()=>{
 const out=summarize(data());assert.equal(out.counts.materials,2);assert.equal(out.counts.recordedStock,0);assert.equal(out.materials[0].available,null);assert.equal(out.materials[0].stockState,'UNKNOWN');assert.equal(out.counts.poRecords,0);assert.equal(out.counts.historicalPO,1);assert.equal(out.orders.length,0);
});
test('data does not expose source contact or historic staff identity',()=>{
 const s=JSON.stringify(summarize(data()));assert.ok(!s.includes('PRIVATE-CONTACT'));assert.ok(!s.includes('PRIVATE-STAFF'));assert.ok(!s.includes('not exposed'));
});
test('recorded zero is not unknown; low compares available to material minimum',()=>{
 const d=data();d.STOCK_SUMMARY.push({material_id:'R1',department:'RAW_MATERIAL',base_uom:'KG',available_qty:0,physical_qty:0,outstanding_po_qty:3});
 const s=summarize(d);assert.equal(s.materials[0].available,0);assert.equal(s.materials[0].stockState,'LOW');assert.equal(s.counts.recordedStock,1);assert.equal(s.counts.lowStock,1);assert.equal(s.materials[0].outstanding,3);
});
test('inconsistent department, duplicate, invalid or negative stock is unknown',()=>{
 const d=data();d.STOCK_SUMMARY=[{material_id:'R1',department:'PACKAGING',base_uom:'KG',available_qty:8}];assert.equal(summarize(d).materials[0].available,null);
 d.STOCK_SUMMARY=[{material_id:'R1',department:'RAW_MATERIAL',base_uom:'KG',available_qty:-1}];assert.equal(summarize(d).materials[0].available,null);
 d.STOCK_SUMMARY.push({...d.STOCK_SUMMARY[0],available_qty:2});assert.equal(summarize(d).materials[0].available,null);
});
test('only active reviewed mapping with positive conversion is offered',()=>{
 const d=data();const item={supplier_item_id:'I1',supplier_id:'S1',material_id:'R1',order_uom:'BAG',base_qty_per_order_unit:25,active_status:'ACTIVE'};
 d.SUPPLIER_ITEMS=[item,{...item,supplier_item_id:'I2',supplier_id:'S2'},{...item,supplier_item_id:'I3',active_status:'REVIEW'},{...item,supplier_item_id:'I4',base_qty_per_order_unit:0}];assert.equal(summarize(d).mappings.length,1);assert.equal(summarize(d).mappings[0].basePerUnit,25);
});
test('missing staging switch fails closed',()=>{const d=data();d.SETTINGS[2].setting_value='TRUE';assert.throws(()=>summarize(d),{code:'STAGING_REQUIRED'})});
test('schema mismatch rejected',()=>assert.throws(()=>records('MATERIAL_MASTER',[['material_id','wrong']]),{code:'PURCHASING_SCHEMA_REVIEW'}));
test('official header and line/delivery data are separate from history',()=>{
 const d=data();d.PO_HEADER=[{po_id:'P01',po_number:'PO-1',supplier_id:'S1',order_status:'ORDERED'}];d.PO_ITEMS=[{po_item_id:'A1',po_id:'P01'}];d.DELIVERY_SCHEDULE=[{delivery_id:'D1',po_id:'P01',expected_arrival_at:'2026-12-31T10:00:00+08:00',eta_status:'CONFIRMED'}];const o=summarize(d).orders[0];assert.equal(o.lineCount,1);assert.equal(o.arrivals[0].eta,'2026-12-31T10:00:00+08:00');
});
test('purchasing and admin may read; warehouse and management denied before data read',async()=>{
 for(const role of ['PURCHASING','ADMIN']){const r=await makePurchasingHandler({auth:auth(role),readData:async()=>data()})(req());assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control'),/no-store/);}
 for(const role of ['PACKAGING','RAW_MATERIAL','MANAGEMENT']){let read=false;const r=await makePurchasingHandler({auth:auth(role),readData:async()=>{read=true;return data()}})(req());assert.equal(r.status,403);assert.equal(read,false);}
});
test('unauthenticated request or POST never reads purchasing sheets',async()=>{
 let read=false;const handler=makePurchasingHandler({auth:async()=>new Response('{}',{status:401}),readData:async()=>{read=true;return data()}});
 assert.equal((await handler(req())).status,401);assert.equal((await handler(req('POST'))).status,405);assert.equal(read,false);
});
