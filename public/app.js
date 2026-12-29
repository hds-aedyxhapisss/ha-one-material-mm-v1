const form=document.querySelector('#test-form'),token=document.querySelector('#token'),button=document.querySelector('#run'),message=document.querySelector('#message'),results=document.querySelector('#results'),state=document.querySelector('#state'),raw=document.querySelector('#raw'),metrics=document.querySelector('#metrics'),issues=document.querySelector('#issues');
function textElement(tag,text,cls){const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el}
function status(label,cls){state.textContent=label;state.className='tag '+cls}
function metric(label,value){const d=textElement('div','','metric');d.append(textElement('span',label),textElement('strong',value??'—'));metrics.append(d)}
form.addEventListener('submit',async e=>{
 e.preventDefault();button.disabled=true;status('Testing…','');message.textContent='Connecting securely to Google Sheets…';results.hidden=true;metrics.replaceChildren();issues.replaceChildren();
 try{
 const response=await fetch('/api/db-test',{method:'GET',headers:{Authorization:'Bearer '+token.value},cache:'no-store'});
 const data=await response.json();
 raw.textContent=JSON.stringify(data,null,2);results.hidden=false;
 if(data.connected){
  status(data.success?'Connected':'Schema review',data.success?'ok':'warn');
  message.textContent=data.success?'Connection and schema checks passed. Read-only mode.':'Google connection works; review schema/configuration before proceeding.';
  metric('Database tabs',data.actualTabs+' / '+data.expectedTabs);metric('Headers verified',data.checkedMachineHeaders+' / '+data.expectedMachineHeaders);metric('Mode',data.mode);
  for(const [key,name] of [['materialCandidates','Material candidates'],['supplierCandidates','Supplier candidates'],['openingReview','Opening review records'],['historicalPO','Historic PO'],['dailyMatchReview','Packaging review records'],['activePORecords','Active PO records'],['stagingPORecords','Staging test PO']])metric(name,data.counts?.[key]);
  if(data.missingTabs?.length)issues.append(textElement('div','Missing tabs: '+data.missingTabs.join(', '),'issue'));
  for(const warning of data.warnings||[])issues.append(textElement('div',warning,'issue'));
  for(const h of data.headerIssues||[])issues.append(textElement('div',h.tab+': '+h.mismatches.map(x=>x.column+' → '+x.expected).join('; '),'issue'));
 }else{status('Failed','fail');message.textContent=data.message||'Connection failed. Check the configuration.';metric('HTTP status',response.status);metric('Diagnostic code',data.code);}
 }catch{status('Failed','fail');message.textContent='No valid API response. Confirm Vercel deployment and /api/db-test availability.';}
 finally{token.value='';button.disabled=false;}
});
document.querySelector('#copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(raw.textContent);message.textContent='Diagnostic copied.';}catch{message.textContent='Copy the diagnostic response manually.';}});
