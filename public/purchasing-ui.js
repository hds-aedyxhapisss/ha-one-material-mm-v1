'use strict';
const $=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('en-MY',{maximumFractionDigits:6});
const num=v=>v===null||v===undefined?'—':fmt.format(v);
const dept=v=>v==='RAW_MATERIAL'?'Raw material':'Packaging';
let data=null,selected=null,lines=[],page=0,saving=false;
const pageSize=12;
function element(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function note(text,error=false){const e=$('message');e.hidden=!text;e.textContent=text;e.classList.toggle('error',error)}
function draftMessage(t=''){ $('draft-message').textContent=t; }
function appendCell(tr,text){const td=element('td',text);tr.append(td);return td;}
function emptyRow(tbody,text,n){const r=element('tr'),cell=appendCell(r,text);cell.colSpan=n;tbody.append(r);}
function opt(value,label){const e=element('option',label);e.value=value;return e;}
function clearSelection(){selected=null;$('selected-item').value='';$('selection-info').textContent='';$('mapping-label').hidden=true;$('mapping').replaceChildren();$('unit').value='';$('unit').readOnly=false;$('quantity').value='';$('conversion-info').textContent='';$('add').disabled=true;}
function clearDraft(){lines=[];$('supplier').disabled=false;$('supplier').value='';$('supplier-status').textContent='';$('remarks').value='';$('required-date').value='';$('required-time').value='';$('po-number').value='';$('confirm-staging').checked=false;clearSelection();renderDraft();}
function populate(){
 const c=data.counts;
 $('who').textContent=data.viewer.staffName+' · '+data.viewer.roles.join(' / ');
 $('total-material').textContent=num(c.materials);
 $('dept-count').textContent=c.raw+' raw · '+c.packaging+' packaging';
 $('total-supplier').textContent=num(c.suppliers);$('mapping-count').textContent=c.activeMappings+' supplier-item mapping aktif';
 $('stock-recorded').textContent=num(c.recordedStock);$('stock-unknown').textContent=(c.materials-c.recordedStock)+' belum diketahui';
 $('low-stock').textContent=c.recordedStock?num(c.lowStock):'—';
 $('low-note').textContent=c.recordedStock?'Dalam rekod staging yang tersedia':'Belum boleh dinilai';
 $('stage-note').textContent=c.reviewMaterials+' material masih REVIEW. Stok yang belum disahkan tidak dianggap kosong. PO ujian tidak dihantar.';
 $('supplier').replaceChildren(opt('','Pilih supplier'),...data.suppliers.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(s=>opt(s.id,s.name+(s.status!=='ACTIVE'?' · REVIEW':''))));
 $('updated').textContent='Data dibaca: '+new Intl.DateTimeFormat('ms-MY',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Kuala_Lumpur'}).format(new Date(data.checkedAt));
 renderMaterials();renderOrders();renderDraft();
}
function renderMaterials(){
 const q=$('search').value.trim().toLowerCase(),d=$('department').value,f=$('stock-filter').value;
 const items=data.materials.filter(m=>(!q||[m.id,m.name,m.category].some(x=>x.toLowerCase().includes(q)))&&(!d||d===m.department)&&(!f||m.stockState===f));
 const totalPages=Math.max(1,Math.ceil(items.length/pageSize));page=Math.min(page,totalPages-1);
 $('inventory-count').textContent=items.length+' item';$('page').textContent='Page '+(page+1)+' / '+totalPages;
 $('prev').disabled=page<=0;$('next').disabled=page>=totalPages-1;
 const tbody=$('materials');tbody.replaceChildren();
 if(!items.length)emptyRow(tbody,'Tiada material sepadan.',5);
 for(const m of items.slice(page*pageSize,(page+1)*pageSize)){
  const tr=element('tr');if(selected?.id===m.id)tr.className='chosen';
  const name=appendCell(tr);name.append(element('strong',m.name),element('small',m.id+' · '+dept(m.department)+(m.category?' · '+m.category:'')+' · '+m.status+(m.reviewDuplicate?' · Semak duplikasi':'')));
  name.append(element('small','Min: '+num(m.minimum)+(m.uom?' '+m.uom:'')+' · Pending PO: '+num(m.outstanding),'mobile-summary'));
  const s=appendCell(tr);
  s.append(element('span',m.available===null?'—':num(m.available)+' '+m.uom,m.stockState==='LOW'?'stock low':'stock'));
  s.append(element('small',m.stockState==='UNKNOWN'?'Belum disahkan':m.stockState==='LOW'?'Low stock':m.stockState==='NO_MINIMUM'?'Minimum belum ditetapkan':'Stock OK','unknown'));
  appendCell(tr,m.minimum===null?'—':num(m.minimum)+(m.uom?' '+m.uom:''));
  appendCell(tr,m.outstanding===null?'—':num(m.outstanding));
  const action=appendCell(tr),b=element('button',selected?.id===m.id?'Dipilih':'Pilih','pick');b.type='button';
  b.addEventListener('click',()=>{selected=m;$('selected-item').value=m.id+' · '+m.name;updateSelection();renderMaterials();if(window.matchMedia('(max-width: 1050px)').matches)$('draft-form').scrollIntoView({block:'start',behavior:'smooth'});});
  action.append(b);tbody.append(tr);
 }
}
function selectedSupplier(){return data?.suppliers.find(s=>s.id===$('supplier').value)}
function selectionMaps(){return selected?data.mappings.filter(m=>m.supplierId===$('supplier').value&&m.materialId===selected.id):[];}
function currentMap(){return selectionMaps().find(m=>m.id===$('mapping').value)||null;}
function updateSelection(){
 const supplier=selectedSupplier();
 $('supplier-status').textContent=supplier?(supplier.status==='ACTIVE'?'Supplier aktif':'Supplier masih REVIEW. Draf untuk semakan sahaja.'):'';
 $('mapping').replaceChildren();const maps=selectionMaps();$('mapping-label').hidden=!maps.length;
 if(maps.length){$('mapping').append(opt('','Pilih mapping'),...maps.map(m=>opt(m.id,m.orderUom+' · '+num(m.basePerUnit)+' '+selected.uom+'/unit')));if(maps.length===1)$('mapping').value=maps[0].id;}
 const m=currentMap();$('unit').value=m?m.orderUom:(selected?.uom||'');$('unit').readOnly=Boolean(m);
 $('selection-info').textContent=selected?dept(selected.department)+' · '+(selected.available===null?'Stock belum disahkan':num(selected.available)+' '+selected.uom)+' · '+(maps.length?'Mapping tersedia':'Supplier-item belum dipadankan; unit dan kuantiti ialah cadangan draf.')+(selected.reviewDuplicate?' · Semak duplikasi material.':''):'';
 $('add').disabled=!supplier||!selected;updateConversion();
}
function updateConversion(){
 const m=currentMap(),q=Number($('quantity').value);
 $('conversion-info').textContent=m&&q>0&&Number.isFinite(q*m.basePerUnit)?'Cadangan kuantiti asas: '+num(q*m.basePerUnit)+' '+selected.uom+(m.minOrder!==null?' · Minimum order '+num(m.minOrder)+' '+m.orderUom:''):'';
}
function canSave(){return Boolean(data?.viewer.roles.includes('PURCHASING')&&lines.length&&lines.length<=30&&lines.every(l=>l.department==='PACKAGING'&&l.mappingId));}
function refreshSave(){const permitted=data?.viewer.roles.includes('PURCHASING');$('save-po').disabled=saving||!canSave()||!$('confirm-staging').checked;$('save-hint').textContent=!permitted?'Tambah role PURCHASING untuk ujian penulisan. Admin sahaja tidak boleh menyimpan.':lines.length&&!canSave()?'Hanya item Packaging dengan mapping aktif boleh disimpan ke database staging.':'Tidak diperlukan management approval. Status STAGING_TEST; tiada notifikasi atau perubahan stok.';}
function renderDraft(){
 const list=$('draft-lines');list.replaceChildren();$('line-count').textContent=lines.length;$('clear').disabled=lines.length===0;$('download').disabled=lines.length===0;$('supplier').disabled=lines.length>0;refreshSave();
 if(!lines.length)list.append(element('p','Belum ada item.','muted'));
 lines.forEach((line,i)=>{
  const row=element('div',undefined,'draft-line'),body=element('div');
  body.append(element('strong',line.name),element('small',dept(line.department)+' · '+num(line.quantity)+' '+line.unit),element('small',line.mappingId?'Mapping aktif · '+num(line.baseQuantity)+' '+line.baseUom:'Mapping belum disahkan'));
  const remove=element('button','Buang','secondary');remove.type='button';remove.addEventListener('click',()=>{if(saving)return;lines.splice(i,1);renderDraft();draftMessage('')});row.append(body,remove);list.append(row);
 });
}
function renderOrders(){
 const a=$('orders');a.replaceChildren();$('po-count').textContent=data.counts.poRecords+' rekod · '+data.counts.stagingPORecords+' ujian';
 if(!data.orders.length)emptyRow(a,'Belum ada PO rasmi dalam database Material.',5);
 for(const r of data.orders.slice(0,40)){
  const row=element('tr'),c=appendCell(row);c.append(element('strong',r.number),element('small',r.date||'—'));appendCell(row,r.supplier||'—');appendCell(row,r.status);appendCell(row,String(r.lineCount));appendCell(row,r.arrivals.length?r.arrivals.map(x=>x.eta.replace('T',' ')+' ('+(x.status||'Status belum ditetapkan')+')').join(' / '):'Belum dijadualkan');a.append(row);
 }
 const h=$('history');h.replaceChildren();$('history-heading').textContent='Sejarah PO — '+data.counts.historicalPO+' rekod import (paparan '+data.history.length+')';
 if(!data.history.length)emptyRow(h,'Tiada rekod sejarah.',4);
 for(const x of data.history){const r=element('tr');appendCell(r,x.number);appendCell(r,x.date);appendCell(r,x.supplier);appendCell(r,x.status);h.append(r)}
}
async function load(){
 $('refresh').disabled=true;note('Membaca katalog dan semakan akses…');$('login-required').hidden=true;
 try{
  const r=await fetch('/api/purchasing',{credentials:'same-origin',cache:'no-store'}),d=await r.json();
  if(!r.ok||!d.success){$('content').hidden=true;note((d.code||'ERROR')+' — '+(d.message||'Portal tidak dapat dibuka.'),true);$('login-required').hidden=!(r.status===401||r.status===403);return;}
  data=d;page=0;clearDraft();populate();$('content').hidden=false;note('');
 }catch{$('content').hidden=true;note('Gagal membaca data. Cuba refresh.',true);}
 finally{$('refresh').disabled=false;}
}
$('supplier').addEventListener('change',()=>{updateSelection();draftMessage('')});
$('mapping').addEventListener('change',()=>{const m=currentMap();$('unit').value=m?m.orderUom:(selected?.uom||'');$('unit').readOnly=Boolean(m);updateConversion()});
$('quantity').addEventListener('input',updateConversion);
$('draft-form').addEventListener('submit',e=>{
 e.preventDefault();if(saving)return;draftMessage('');
 const s=selectedSupplier(),q=Number($('quantity').value),unit=$('unit').value.trim(),maps=selectionMaps(),m=currentMap();
 if(!s||!selected||!Number.isFinite(q)||q<=0||q>1e9||!unit||unit.length>24){draftMessage('Pilih supplier dan material, kemudian isi kuantiti positif dan unit.');return;}
 if(maps.length&&!m){draftMessage('Pilih mapping supplier-item yang aktif.');return;}
 if(m&&m.minOrder!==null&&q<m.minOrder){draftMessage('Kuantiti kurang daripada minimum order dalam mapping.');return;}
 if(lines.some(l=>l.materialId===selected.id&&l.mappingId===(m?.id||null)&&l.unit.toUpperCase()===unit.toUpperCase())){draftMessage('Item dan unit ini sudah dalam draf. Buang baris lama dahulu jika mahu ubah kuantiti.');return;}
 if(lines.length>=100){draftMessage('Had 100 baris untuk satu draf. Download dahulu.');return;}
 const baseQuantity=m?q*m.basePerUnit:null;if(baseQuantity!==null&&!Number.isFinite(baseQuantity)){draftMessage('Kuantiti asas tidak sah.');return;}
 lines.push({materialId:selected.id,name:selected.name,department:selected.department,quantity:q,unit:m?m.orderUom:unit,mappingId:m?.id||null,baseQuantity,baseUom:m?selected.uom:null});
 renderDraft();$('quantity').value='';updateConversion();draftMessage('Item ditambah ke draf. Tiada PO rasmi dicipta.');
});
function csv(v){let s=String(v??'');if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
$('download').addEventListener('click',()=>{
 const s=selectedSupplier(),date=$('required-date').value,time=$('required-time').value;
 if(!s||!lines.length||!date){draftMessage('Pilih tarikh diperlukan untuk download draf.');return;}
 const rows=[['status','supplier_id','supplier_name','material_id','material_name','receiving_department','proposed_quantity','proposed_order_uom','mapping_status','supplier_item_id','proposed_base_qty','base_uom','requested_date','requested_time_MY','remarks'],
 ...lines.map(l=>['DRAFT_NOT_SUBMITTED',s.id,s.name,l.materialId,l.name,l.department,l.quantity,l.unit,l.mappingId?'ACTIVE_MAPPING':'UNVERIFIED',l.mappingId,l.baseQuantity,l.baseUom,date,time,$('remarks').value.trim()])];
 const blob=new Blob(['\ufeff'+rows.map(r=>r.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=element('a');
 a.href=url;a.download='MM_DRAFT_'+date+'.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);draftMessage('Draf CSV dijana. Tiada data ditulis ke Google Sheets.');
});
$('clear').addEventListener('click',()=>{if(!saving&&lines.length&&window.confirm('Kosongkan draf ini?')){clearDraft();renderMaterials();draftMessage('Draf dikosongkan.')}});
for(const id of ['search','department','stock-filter'])$(id).addEventListener(id==='search'?'input':'change',()=>{page=0;renderMaterials()});
$('prev').addEventListener('click',()=>{page--;renderMaterials()});$('next').addEventListener('click',()=>{page++;renderMaterials()});
$('refresh').addEventListener('click',()=>{if(!saving&&(!lines.length||window.confirm('Refresh akan kosongkan draf dalam browser. Teruskan?')))load()});
$('confirm-staging').addEventListener('change',refreshSave);
$('save-po').addEventListener('click',async()=>{
 if(saving||!canSave()||!$('confirm-staging').checked)return;
 const s=selectedSupplier(),poNumber=$('po-number').value.trim(),requestedDate=$('required-date').value,requestedTime=$('required-time').value,remarks=$('remarks').value;
 if(!s||!/^TEST-[A-Z0-9][A-Z0-9._/-]{0,58}$/i.test(poNumber)||!requestedDate){draftMessage('Isi nombor PO ujian bermula TEST- dan tarikh diperlukan.');return;}
 const payload={confirmStaging:true,poNumber,supplierId:s.id,requestedDate,requestedTime,remarks,lines:lines.map(l=>({materialId:l.materialId,mappingId:l.mappingId,quantity:l.quantity}))};
 saving=true;refreshSave();$('save-po').textContent='Menyimpan…';$('refresh').disabled=true;
 try{
  const r=await fetch('/api/po-staging',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),res=await r.json();
  if(!r.ok||!res.success){draftMessage((res.code||'ERROR')+' — '+(res.message||'Simpanan belum disahkan.'));return;}
  const result=res.poNumber+(res.alreadySaved?' sudah direkod sebelum ini.':' berjaya disimpan.');
  await load();note(result+' Status: STAGING_TEST. Tiada penghantaran, notification atau stok diubah.');
 }catch{draftMessage('Simpanan belum disahkan. Refresh rekod terlebih dahulu dan gunakan nombor serta butiran yang sama jika mencuba semula.');}
 finally{saving=false;$('save-po').textContent='Simpan PO staging';$('refresh').disabled=false;refreshSave();}
});
load();
