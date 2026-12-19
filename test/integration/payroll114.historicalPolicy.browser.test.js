'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),acorn=require('acorn');
const { frontendSyntheticFunctions } = require('../fixtures/frontendSyntheticFunctions');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'),'utf8');
const names=new Set(['employmentReviewSwalCommonClasses','mergeEmploymentReviewSwalClasses','employmentReviewSwal','escapeHtml','requestCorrectiveHistoricalPolicy',
 'correctiveFormContext','calculateCorrectivePayroll','buildCorrectiveDerivedPreviewHtml', 'correctiveRowKey', 'correctiveDate', 'correctiveTime',
    'correctiveMinutes', 'correctivePayableMinutes', 'correctiveIntervals', 'correctiveComparison',
    'renderIntervalCell', 'intervalTextHtml', 'pairNo', 'hasMeaningfulValue','correctiveDeltaLabels']);
const extracted=acorn.parse(source,{ecmaVersion:'latest',sourceType:'script'}).body
 .filter(n=>names.has(n.id?.name)||n.type==='VariableDeclaration'&&n.declarations.some(d=>names.has(d.id.name)))
 .map(n=>source.slice(n.start,n.end)).join('\n');
test('historical company value is proposed without certification, requires explicit confirmation and fits all required Chromium dimensions',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();
 await page.setContent('<html lang="el"><body><aside id="sidebarMenu">Μενού</aside><main></main></body></html>');
 await page.addStyleTag({path:path.join(root,'public/css/bootstrap.min.css')});await page.addStyleTag({path:path.join(root,'public/css/main.css')});
 await page.addScriptTag({path:path.join(root,'node_modules/sweetalert2/dist/sweetalert2.all.min.js')});await page.addScriptTag({content:extracted});
 for(const [width,height]of [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[800,600]])for(const open of [false,true]){
  await page.setViewportSize({width,height});await page.evaluate(open=>{document.getElementById('sidebarMenu').hidden=!open;window.__form=requestCorrectiveHistoricalPolicy({current_company_value:777,required_coverage:{from:'2026-10-26',to:'2026-11-30'}});},open);
  await page.locator('#historicalPolicyValue').waitFor();await page.evaluate(()=>document.getAnimations().forEach(a=>a.finish()));
  assert.equal(await page.locator('#historicalPolicyValue').inputValue(),'777');assert.equal(await page.locator('#historicalPolicyConfirmed').count(),0);
  assert.match(await page.locator('.swal2-title').textContent(),/Επιβεβαίωση εταιρικής ανοχής πρόωρης αποχώρησης/);
  const g=await page.locator('.swal2-popup').evaluate(n=>{const r=n.getBoundingClientRect(),h=n.querySelector('.swal2-html-container'),a=n.querySelector('.swal2-actions').getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,actions:a.bottom,w:innerWidth,h:innerHeight,overflow:h.scrollWidth-h.clientWidth,font:parseFloat(getComputedStyle(h).fontSize)}});
  assert.ok(g.x>=-1&&g.y>=-1&&g.right<=g.w+1&&g.bottom<=g.h+1&&g.actions<=g.h+1,JSON.stringify(g));assert.ok(g.overflow<=2);assert.ok(g.font>=13.6);
  await page.evaluate(()=>Swal.close());await page.evaluate(()=>window.__form);
 }
 await page.evaluate(()=>{window.__form=requestCorrectiveHistoricalPolicy({current_company_value:777,required_coverage:{from:'2026-10-26',to:'2026-11-30'}});});
 await page.locator('#historicalPolicyValue').fill('');await page.locator('.swal2-confirm').click();await page.locator('.swal2-validation-message').waitFor();
 await page.locator('#historicalPolicyValue').fill('0');await page.locator('.swal2-confirm').click();
 const value=await page.evaluate(()=>window.__form);assert.equal(value.value,0);assert.equal(value.confirmed,true);
});
test('historical supplement roundtrip requires a separate signed before/after approval before saving',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();
 await page.setContent(`<html lang="el"><body>
    <input id="ypokatasthma_stathera_advanced" value="0000">
    <input id="apo_hmeromhnia" value="2026-11-01"><input id="eos_hmeromhnia" value="2026-11-30">
    <input id="kodikos" value="0001"><input id="employmentEmployeeLimit" value="200">
    <select id="reviewEmployee"><option value="">—</option><option value="0001">0001 — Δοκιμή</option></select>
 </body></html>`);
 await page.addScriptTag({path:path.join(root,'node_modules/sweetalert2/dist/sweetalert2.all.min.js')});
 await page.addScriptTag({path:path.join(root,'public/js/ergazomenoi/programmata/employmentReviewNumbers.js')});
 const writeGuard = frontendSyntheticFunctions(source, ['fetchEmploymentReviewWrite'],
    ['loadedEmploymentReviewFilters', 'employmentReviewSearchLoading']);
 await page.addScriptTag({ content: `
    let loadedEmploymentReviewFilters = null, employmentReviewSearchLoading = false;
    let currentReviewRowsScope = null, currentReviewRows = [];
    let currentEmploymentPeriodControl = { corrective_case: { case_id: 'case' } };
    ${writeGuard}
    loadedEmploymentReviewFilters = employmentReviewFilterKey();
    ${extracted}` });
 await page.evaluate(()=>{
  window.csrfToken='test';window.currentCorrectiveBranch=()=> '0000';window.loadEmploymentPeriodControl=async()=>{};window.loadResults=async()=>{};
  window.__requests=[];window.fetch=async(_url,options)=>{const body=JSON.parse(options.body);window.__requests.push(body);
   const payload=window.__requests.length===1?{policy_required:true,current_company_value:777,required_coverage:{from:'2026-11-02',to:'2026-11-08'}}
    :body.preview_only?{before:[],after:[],delta:{totals:{}},historical_policy_supplement:{...body.historical_policy_supplement},preview_fingerprint:'a'.repeat(64)}:{message:'Αποθηκεύτηκε'};
   return{ok:true,json:async()=>({success:true,...payload})};};window.__flow=calculateCorrectivePayroll();
 });
 await page.locator('#correctiveEmployee').selectOption('0001');await page.locator('#correctiveDate').fill('2026-11-05');await page.locator('#correctiveReason').fill('Στοχευμένη ιστορική συμπλήρωση');await page.locator('.swal2-confirm').click();
 await page.locator('#historicalPolicyValue').fill('30');await page.locator('.swal2-confirm').click();
 await page.waitForFunction(()=>document.querySelector('.swal2-title')?.textContent.includes('ΠΡΙΝ / ΜΕΤΑ'));
 assert.equal(await page.evaluate(()=>window.__requests.length),2);
 assert.match(await page.locator('.swal2-html-container').textContent(),/Ιστορική ανοχή · 30 λεπτά/);
 await page.locator('.swal2-confirm').click();await page.waitForFunction(()=>window.__requests.length===3);
 const requests=await page.evaluate(()=>window.__requests);assert.equal(requests[0].historical_policy_supplement,undefined);
 assert.equal(requests[1].historical_policy_supplement.value,30);assert.equal(requests[2].confirmed,true);
 assert.equal(requests[2].preview_fingerprint,'a'.repeat(64));assert.deepEqual(requests[1].historical_policy_supplement,requests[2].historical_policy_supplement);
 await page.evaluate(()=>Swal.close());
});
