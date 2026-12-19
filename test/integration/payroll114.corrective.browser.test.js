'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const acorn=require('acorn');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'),'utf8');
const names=new Set(['employmentReviewSwalCommonClasses','mergeEmploymentReviewSwalClasses','employmentReviewSwal',
 'escapeHtml','employmentInterimBranch','employmentReviewFilterKey','employmentReviewResultsMatchFilters',
 'fetchEmploymentReviewWrite','correctiveDeltaLabels','buildCorrectiveDerivedPreviewHtml', 'correctiveRowKey', 'correctiveDate', 'correctiveTime',
    'correctiveMinutes', 'correctivePayableMinutes', 'correctiveIntervals', 'correctiveComparison',
    'renderIntervalCell', 'intervalTextHtml', 'pairNo', 'hasMeaningfulValue','correctiveFormContext','calculateCorrectivePayroll','postCorrectivePayroll']);
const extracted=acorn.parse(source,{ecmaVersion:'latest',sourceType:'script'}).body
 .filter(node=>names.has(node.id?.name)||node.type==='VariableDeclaration'&&node.declarations.some(d=>names.has(d.id.name)))
 .map(node=>source.slice(node.start,node.end)).join('\n');
const sizes=[[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[800,600],[390,600]];

test('1.11.4 real WTOOvertime/WTOLeave views show prior protocols in green and never submit, including generated scripts',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 for(const [name,view]of [['wtoOvertime','apologistikosPinakasYperorion'],['wtoLeave','ypovoliAdeion']])for(const folder of ['js','min.js']){
  const page=await browser.newPage();await page.route('**/*',r=>r.abort());
  const html=require('ejs').render(fs.readFileSync(path.join(root,'views/ergazomenoi/programmata',view+'.ejs'),'utf8'),{
   nonce:'synthetic',companyName:'Συνθετική εταιρεία',userPrivileges:{export:true},csrfToken:'synthetic',script:()=> '#',
   branches:[{kodikos:'0000',perigrafh:'Συνθετικό'}],periodRec:{apo:'2026-11-01',eos:'2026-11-30'}})
   .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
  await page.setContent('<!doctype html><html lang="el"><body>'+html+'</body></html>');
  await page.evaluate(()=>{
   window.__calls=[];window.__coverage='SUBMITTED';window.fetch=async url=>{window.__calls.push(url);if(!url.endsWith('/preview'))throw Error('Forbidden submission');
    return {ok:true,json:async()=>({success:true,rows:[],blockers:[],employee_count:0,employee_day_count:0,analytics_count:0,
     payload:{synthetic:true},parity:{exact:true},submission_eligible:true,preview_fingerprint:'a'.repeat(64),
     history_documentation_pending:true,submission_coverage:{status:window.__coverage,protocols:['ΣΥΝΘΕΤΙΚΟ-114']}})};};
  });
  await page.addScriptTag({path:path.join(root,'public/js/ergazomenoi/programmata/employmentTimeReadProjection.js')});
  await page.addScriptTag({path:path.join(root,'public',folder,'ergazomenoi/programmata',name+'.js')});
  await page.locator('#'+name+'Branch').selectOption('0000');await page.locator('#'+name+'PreviewButton').click();
  await page.waitForFunction(name=>document.getElementById(name+'Status').textContent.includes('ΣΥΝΘΕΤΙΚΟ-114'),name);
  assert.match(await page.locator('#'+name+'Status').textContent(),/ΥΠΟΒΛΗΘΗΚΕ.*Πρωτόκολλο.*Ιστορικού/);
  assert.match(await page.locator('#'+name+'Status').getAttribute('class'),/alert-success/);
  assert.equal(await page.locator('#'+name+'SubmitButton').isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.__calls.length),1);
  for (const [index,[coverage,message]] of Object.entries([
   ['PARTIAL',/Μερική κάλυψη/],['OVERLAP_CHANGED',/Επικάλυψη/],['UNKNOWN',/Μη επιβεβαιωμένη/]
  ])) {
   await page.evaluate(value=>{window.__coverage=value;},coverage);
   await page.locator('#'+name+'PreviewButton').click();
   await page.waitForFunction(({name,count})=>window.__calls.length===count &&
    document.getElementById(name+'Status').classList.contains('alert-warning'),{name,count:Number(index)+2});
   const status=page.locator('#'+name+'Status');
   assert.match(await status.textContent(),message);
   assert.doesNotMatch(await status.getAttribute('class'),/alert-success/);
   assert.equal(await page.locator('#'+name+'SubmitButton').isDisabled(),true);
  }
  assert.equal(await page.evaluate(()=>window.__calls.length),4);
  await page.close();
 }
});

test('1.11.4 corrective form and before/after preview remain usable in Chromium at all required sizes and sidebar states',
 {timeout:120000},async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.abort());
 await page.setContent('<!doctype html><html lang="el"><body><aside id="sidebarMenu">Μενού</aside><main>Έλεγχος Απασχολήσεων</main><select id="reviewEmployee"><option value="">—</option><option value="0001">0001 — Δοκιμή</option></select></body></html>');
 await page.addStyleTag({path:path.join(root,'public/css/bootstrap.min.css')});
 await page.addStyleTag({path:path.join(root,'public/css/main.css')});
 await page.addStyleTag({content:'#sidebarMenu{position:fixed;left:0;top:0;width:230px;height:100vh}main{margin-left:230px;width:calc(100% - 230px)}'});
 await page.addScriptTag({path:path.join(root,'node_modules/sweetalert2/dist/sweetalert2.all.min.js')});
 await page.addScriptTag({path:path.join(root,'public/js/ergazomenoi/programmata/employmentReviewNumbers.js')});
 await page.addScriptTag({content:'let currentReviewRowsScope=null,currentReviewRows=[];let currentEmploymentPeriodControl={corrective_case:{case_id:"synthetic"}};'+extracted+
  '\nconst employmentReviewSearchLoading=false; let loadedEmploymentReviewFilters;'});
 await page.evaluate(() => {
  for (const [id, value] of Object.entries({ ypokatasthma:'0000', apo_hmeromhnia:'2026-11-01',
   eos_hmeromhnia:'2026-11-30', kodikos:'0001', employmentEmployeeLimit:'200' })) {
   const input=document.createElement('input'); input.type='hidden'; input.id=id; input.value=value;
   document.body.append(input);
  }
  loadedEmploymentReviewFilters=employmentReviewFilterKey();
 });
 assert.equal(await page.evaluate(()=>loadedEmploymentReviewFilters),'0000|2026-11-01|2026-11-30|0001|200');
 async function geometry(label){
  await page.evaluate(()=>document.getAnimations().forEach(a=>a.finish()));
  const m=await page.locator('.swal2-popup').evaluate(node=>{
   const r=node.getBoundingClientRect();const actions=node.querySelector('.swal2-actions').getBoundingClientRect();
   const html=node.querySelector('.swal2-html-container');
   return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,
    actionsBottom:actions.bottom,htmlOverflow:html.scrollWidth-html.clientWidth,
    font:parseFloat(getComputedStyle(html).fontSize),transform:getComputedStyle(node).transform,
    buttons:[...node.querySelectorAll('.swal2-actions button')].filter(e=>e.getClientRects().length).map(e=>{
     const b=e.getBoundingClientRect();return {x:b.x,right:b.right,bottom:b.bottom,width:b.width};})};
  });
  assert.ok(m.x>=-1&&m.y>=-1&&m.right<=m.width+1&&m.bottom<=m.height+1,label+': '+JSON.stringify(m));
  assert.ok(m.actionsBottom<=m.height+1,label+': actions accessible');
  assert.ok(m.htmlOverflow<=2,label+': no outer horizontal overflow');
  assert.ok(m.font>=13.6,label+': readable font');assert.ok(['none','matrix(1, 0, 0, 1, 0, 0)'].includes(m.transform));
  for(const button of m.buttons)assert.ok(button.x>=0&&button.right<=m.width+1&&button.bottom<=m.height+1,label+': buttons fit '+JSON.stringify(m));
 }
 for(const [width,height]of sizes)for(const open of [false,true]){
  await page.setViewportSize({width,height});
  await page.evaluate(open=>{document.getElementById('sidebarMenu').hidden=!open;document.querySelector('main').style.marginLeft=open?'230px':'0';},open);
  await page.evaluate(()=>{window.__form=calculateCorrectivePayroll();});
  await page.locator('#correctiveType').waitFor({state:'visible'});
  // SweetAlert opens the popup before didOpen initializes the select and its change handlers.
  await page.waitForFunction(()=>{
   const type=document.getElementById('correctiveType');
   return type&&type.previousElementSibling.textContent===type.selectedOptions[0].textContent;
  });
  assert.equal(await page.locator('#correctiveStart').isVisible(),false);
  assert.equal(await page.locator('#correctiveEnd').isVisible(),false);
  await geometry(`${width}x${height}/${open}/form`);
  await page.locator('#correctiveType').selectOption('REPLACE_HISTORICAL_CARD_INTERVALS');
  assert.equal(await page.locator('#correctiveStart').isVisible(),true);
  await geometry(`${width}x${height}/${open}/card-form`);
  await page.evaluate(()=>Swal.close());await page.evaluate(()=>window.__form);
  await page.evaluate(()=>{
   const rows=Array.from({length:25},(_,i)=>({kodikos:'0001',hmeromhnia:'2026-11-'+String(i+1).padStart(2,'0'),
    compensation_breakdown_apologistika:{payable:{actualMinutes:450,payableMinutes:480,breakToleranceCreditMinutes:30,paidAbsenceHours:0,deductibleAbsenceHours:0}}}));
   employmentReviewSwal({title:'ΠΡΙΝ / ΜΕΤΑ — διορθωμένα αποτελέσματα',customClass:{popup:'employment-corrective-popup employment-corrective-comparison-popup'},
    html:buildCorrectiveDerivedPreviewHtml({before:rows,after:rows,delta:{totals:{payable_minutes:0},
     rows:rows.map(row=>({key:row.kodikos+'|'+row.hmeromhnia}))},
     original_submission_comparison:{status:'CHANGED',changed_dates:['2026-11-28'],protocol:'ΣΥΝΘΕΤΙΚΟ'}}),showCancelButton:true,
    confirmButtonText:'Έγκριση και αποθήκευση διορθωμένου αποτελέσματος',cancelButtonText:'Ακύρωση'});
  });
  await geometry(`${width}x${height}/${open}/preview`);
  const table=await page.locator('.employment-corrective-preview-table').evaluate(e=>({content:e.scrollWidth,client:e.clientWidth}));
  assert.ok(table.content>=table.client);
  const sticky = await page.locator('.employment-corrective-preview-table').evaluate(e=>{
   const popup=e.closest('.swal2-popup'), date=e.querySelector('thead th');
   const totals=popup.querySelector('.employment-corrective-totals');
   const top=totals.getBoundingClientRect().top;
   e.scrollTo(e.scrollWidth,e.scrollHeight);
   return {width:popup.offsetWidth,expected:Math.min(innerWidth*.9,1664),
    dateOffset:date.getBoundingClientRect().left-e.getBoundingClientRect().left,
    headerOffset:date.getBoundingClientRect().top-e.getBoundingClientRect().top,
    totalsStable:top===totals.getBoundingClientRect().top};
  });
  assert.ok(Math.abs(sticky.width-sticky.expected)<=2,JSON.stringify(sticky));
  assert.ok(Math.abs(sticky.dateOffset)<=2 && sticky.headerOffset>=-1 && sticky.totalsStable,JSON.stringify(sticky));
  await page.locator('.swal2-cancel').click();
  await page.evaluate(()=>{
   const row={kodikos:'0001',hmeromhnia:'2026-11-30',ores_ergasias_apologistika:0};
   employmentReviewSwal({title:'Μερική προεπισκόπηση — εκκρεμής εβδομάδα',customClass:{popup:'employment-corrective-popup employment-corrective-comparison-popup'},
    html:buildCorrectiveDerivedPreviewHtml({before:[row],after:[row],delta:{totals:{}},result_status:'PARTIAL',
     message:'1. Ελέγξτε τις πλήρεις εβδομάδες. 2. Ζητήστε ιστορικά στοιχεία. Δεν αποθηκεύτηκε καμία αλλαγή.',
     pending_weeks:[{employee_kodikos:'0001',week_start:'2026-11-30',week_end:'2026-12-06',
      missing_dates:['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06']}]}),
    showConfirmButton:false,showCancelButton:true,cancelButtonText:'Κλείσιμο'});
  });
  await geometry(`${width}x${height}/${open}/partial-preview`);
  assert.equal(await page.locator('.swal2-confirm').isVisible(),false);
  assert.match(await page.locator('.employment-corrective-preview').textContent(),/Προσωρινό άθροισμα.*εκκρεμή εβδομάδα/);
  await page.locator('.swal2-cancel').click();
  await page.evaluate(()=>{
   employmentReviewSwal({title:'Πλήρης ημερήσια εκκαθάριση μήνα',customClass:{popup:'employment-corrective-popup employment-corrective-comparison-popup'},
    html:buildCorrectiveDerivedPreviewHtml({before:[],after:[],delta:{totals:{}},result_status:'MONTHLY_COMPLETE',
     weekly_settlements:[{employee_kodikos:'0001',week_start:'2026-11-30',week_end:'2026-12-06',target_period_start:'2026-12-01',amount:null}],
     economic_deferral:{obligations:[{target_period_start:'2026-11-01',amount:null,details:{employee_kodikos:'0001',week_start:'2026-10-26',week_end:'2026-11-01'}}]}}),
    showConfirmButton:true,showCancelButton:true,confirmButtonText:'Έγκριση και αποθήκευση διορθωμένου αποτελέσματος',cancelButtonText:'Ακύρωση'});
  });
  await geometry(`${width}x${height}/${open}/monthly-complete-preview`);
  assert.equal(await page.locator('.swal2-confirm').isVisible(),true);
  assert.match(await page.locator('.employment-corrective-preview').textContent(),/ποσό εκκρεμεί και δεν θεωρείται μηδενικό/);
  await page.locator('.swal2-cancel').click();
 }
 await page.evaluate(()=>{
  window.__requests=[];window.__urls=[];window.__headers=[];window.csrfToken='synthetic';window.currentCorrectiveBranch=employmentInterimBranch;
  window.fetch=async(url,options)=>{window.__urls.push(url);window.__headers.push([options.method,options.headers['CSRF-Token']]);window.__requests.push(JSON.parse(options.body));return {ok:true,json:async()=>({
   success:true,before:[],after:[],delta:{totals:{}},result_status:'PARTIAL',can_approve:false,
   pending_weeks:[{employee_kodikos:'0001',week_start:'2026-11-30',week_end:'2026-12-06',missing_dates:['2026-12-01']}],
   message:'Η προεπισκόπηση είναι μερική. Δεν αποθηκεύτηκε καμία αλλαγή.'})};};
  window.__form=calculateCorrectivePayroll();
 });
 await page.waitForFunction(()=>document.getElementById('correctiveStart')?.hidden===true);
 await page.locator('#correctiveEmployee').selectOption('0001');
 await page.locator('#correctiveDate').fill('2026-11-01');
 await page.locator('#correctiveDateEnd').fill('2026-11-30');
 await page.locator('#correctiveReason').fill('Συνθετική δοκιμή χωρίς αποθήκευση');
 await page.locator('.swal2-confirm').click();
 await page.waitForFunction(()=>document.querySelector('.swal2-title')?.textContent.includes('Μερική προεπισκόπηση'));
 assert.equal(await page.locator('.swal2-confirm').isVisible(),false);
 const requests=await page.evaluate(()=>window.__requests);
 assert.equal(requests.length,1);assert.equal(requests[0].preview_only,true);
 assert.deepEqual(await page.evaluate(()=>window.__headers),[['POST','synthetic']]);
 assert.equal(requests[0].corrections.length,30);
 assert.ok(requests[0].corrections.every(c=>c.type==='RECALCULATE_DERIVED_RESULTS'&&!Object.hasOwn(c,'intervals')));
 await page.locator('.swal2-cancel').click();await page.evaluate(()=>window.__form);
 assert.equal(await page.evaluate(()=>window.__requests.length),1);
 assert.deepEqual(await page.evaluate(()=>window.__urls),['/api/prodhlomena-oraria/review/period-control/corrective/calculate']);
 const refusal=await page.evaluate(()=>postCorrectivePayroll().then(()=>null,error=>error.message));
 assert.match(refusal,/CORRECTIVE_ECONOMIC_DEFERRED_TO_PAYROLL/);
 assert.equal(await page.evaluate(()=>window.__requests.length),1);
 assert.deepEqual(errors,[]);
});
