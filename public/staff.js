'use strict';
const $=id=>document.getElementById(id);
const labels={
 PURCHASING:['Purchasing','Akses kepada pembelian, PO dan jadual ketibaan.'],
 RAW_MATERIAL:['Raw Material Warehouse','Akses kepada rekod bahan mentah.'],
 PACKAGING:['Packaging Material Warehouse','Akses kepada rekod bahan pembungkusan.'],
 MANAGEMENT:['Management','Akses kepada ringkasan pengurusan.'],
 ADMIN:['Admin','Akses kepada konfigurasi dan semakan sistem.']
};
function message(text,error=false){
 const m=$('message');m.textContent=text;m.hidden=!text;m.classList.toggle('error',error);
}
function showLogin(msg=''){
 $('loading').hidden=true;$('workspace').hidden=true;$('login').hidden=false;
 $('roles').replaceChildren();$('name').textContent='';$('userid').textContent='';
 message(msg,Boolean(msg));
}
function showUser(user){
 $('loading').hidden=true;$('login').hidden=true;$('workspace').hidden=false;
 $('name').textContent=user.staffName||'Staff';$('userid').textContent='Staff ID: '+user.userId;
 $('roles').replaceChildren();
 for(const role of user.roles){
  if(!labels[role])continue;
  const card=document.createElement('article');card.className='role-card';
  const badge=document.createElement('span');badge.className='allowed';badge.textContent='Akses diluluskan';
  const h=document.createElement('h3');h.textContent=labels[role][0];
  const p=document.createElement('p');p.textContent=labels[role][1];
  card.append(badge,h,p);if(role==='PURCHASING'||role==='ADMIN'){const link=document.createElement('a');link.href='/purchasing.html';link.className='portal-link';link.textContent=role==='ADMIN'?'Buka Purchasing pilot':'Buka Purchasing Portal';card.append(link);}$('roles').append(card);
 }
 message('');
}
async function request(body,token){
 const options={method:body?'POST':'GET',cache:'no-store',credentials:'same-origin'};
 if(body){options.headers={'Content-Type':'application/json'};if(token)options.headers.Authorization='Bearer '+token;options.body=JSON.stringify(body);}
 const r=await fetch('/api/auth',options);const d=await r.json();
 return {r,d};
}
(async()=>{
 try{const {r,d}=await request();if(r.ok&&d.success)showUser(d.user);else showLogin(r.status===401?'':d.message||'Sesi tidak dapat disahkan.');}
 catch{showLogin('Perkhidmatan login belum dapat dihubungi.');}
})();
$('form').addEventListener('submit',async e=>{
 e.preventDefault();const b=$('submit');b.disabled=true;b.textContent='Menyemak…';message('');
 try{
  const token=$('token').value;const password=$('password').value;const username=$('username').value;
  $('token').value='';$('password').value='';
  const {r,d}=await request({action:'login',username,password},token);
  if(r.ok&&d.success)showUser(d.user);
  else message((d.code?d.code+' — ':'')+(d.message||'Login gagal.'),true);
 }catch{message('Sambungan login gagal. Cuba lagi.',true);}
 finally{b.disabled=false;b.textContent='Log masuk →';}
});
$('logout').addEventListener('click',async()=>{
 const b=$('logout');b.disabled=true;
 try{const {r,d}=await request({action:'logout'});if(!r.ok||!d.success)throw Error();showLogin();}
 catch{message('Log keluar gagal. Cuba lagi.',true);}
 finally{b.disabled=false;}
});
