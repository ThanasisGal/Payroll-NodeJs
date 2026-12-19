'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {chromium}=require('playwright');
test('five single undo buttons require sufficient evidence; ambiguous history has explanation',async()=>{
 const backend=fs.readFileSync('server/controllers/ergazomenoi/erganhController.js','utf8');
 const helpers=backend.slice(backend.indexOf('function stage3UndoAvailability('),backend.indexOf('function stage3DecisionAuditsByEmployeeWeek('));
 const rows=[],decisions=[],audits=new Map(),types=['REST_REPO','LEAVE','SICKNESS','ABSENCE','NON_WORK'];
 for(const [i,type]of types.entries()){
  const values=type==='REST_REPO'?{repo_apologistika:true,kathgoria_ergasias_apologistika:'ΑΝ'}:type==='NON_WORK'?{kathgoria_ergasias_apologistika:'ΜΕ'}:{[{LEAVE:'adeia_apologistika',SICKNESS:'astheneia_apologistika',ABSENCE:'apousia_apologistika'}[type]]:true};
  rows.push({_id:String(i),kodikos:'000'+i,hmeromhnia:'2026-09-29',...values});
  decisions.push({prodhlomena_oraria_id:String(i),action:'STAGE3_DAILY_RESOLVED',final_classification:type,reason_or_notes:'reason',performed_by_user_name:'HR',performed_at:new Date('2026-12-01T10:01Z')});
  audits.set(String(i),[{_id:'audit'+i,oldValues:{__stage3_before_v1:{version:1}},newValues:values,changedBy:'HR',reason:'reason',changedAt:new Date('2026-12-01T10:00Z')}]);
 }
 rows.push({...rows[1],_id:'legacy'});decisions.push({...decisions[1],prodhlomena_oraria_id:'legacy'});audits.set('legacy',[{...audits.get('1')[0],_id:'legacy-audit',oldValues:{adeia_apologistika:''}}]);
 const c={require:p=>require('../../server/services/ergazomenoi/'+p.split('/').pop()),Map,Date,Object,String};vm.createContext(c);vm.runInContext(helpers,c);
 const availability=c.stage3UndoAvailability(rows,decisions,audits);assert.equal(Object.values(availability).filter(v=>v.undo_available).length,5);assert.match(availability.legacy.undo_reason,/Η προηγούμενη κατάσταση της ημέρας δεν αποδεικνύεται/);
 const frontend=fs.readFileSync('public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const render=frontend.slice(frontend.indexOf('function renderStage3RepoUndoActions('),frontend.indexOf('async function sendStage3RepoUndo('));
 const browser=await chromium.launch({headless:true});try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent('<main id="employmentReviewWorkspace"><div id="buttons"></div></main>');await page.addStyleTag({content:fs.readFileSync('public/css/main.css','utf8')});
 await page.evaluate(({rows,availability})=>{window.data={scope:{employee_id:'employee',week_start:'2026-09-28',week_end:'2026-10-04',ypokatasthma:'0000'},employee_name:'Εργαζόμενος',repo_undo_candidate_ids:Object.keys(availability).filter(id=>availability[id].undo_available),repo_undo_items:rows.map(r=>({...r,...availability[r._id]}))};}, {rows,availability});
 await page.addScriptTag({content:`var currentEmploymentPeriodControl={},currentCanonicalLifecyclePayloads=[data],calls=[];function canRecordCanonicalEmploymentDecision(){return true;}function stage1PayloadsForDisplay(){return [];}function weeklyHrStage1Key(){return 'one';}function stage1DateKey(d){return String(d).slice(0,10);}function formatStage1DateKey(d){return stage1DateKey(d);}function crossPeriodRestWorkflowEnabled(){return true;}function weeklyHrStage3BulkClassificationLabel(v){return ({REST_REPO:'ΡΕΠΟ',LEAVE:'ΑΔΕΙΑ',SICKNESS:'ΑΣΘΕΝΕΙΑ',ABSENCE:'ΑΠΟΥΣΙΑ',NON_WORK:'ΜΗ ΕΡΓΑΣΙΑ'})[v];}async function runCrossPeriodRestDialog(action,command){calls.push({action,command});}${render}renderStage3RepoUndoActions(document.getElementById('buttons'));`});
 assert.equal(await page.locator('#buttons button').count(),5);assert.match(await page.locator('#buttons').innerText(),/Δεν υπάρχει διαθέσιμη ενέργεια για αυτή την ημέρα/);
 for(let i=0;i<5;i++)await page.locator('#buttons button').nth(i).click();const calls=await page.evaluate(()=>window.calls);assert.equal(calls.length,5);for(const call of calls){assert.equal(call.action,'UNDO');assert.equal(call.command.decision_date,'2026-09-29');assert.equal('items'in call.command,false);}
 await page.evaluate(()=>{currentCanonicalLifecyclePayloads=[];document.getElementById('buttons').replaceChildren();});assert.equal(await page.locator('#buttons button').count(),0);
 console.log('SINGLE_UNDO_BUTTONS_CHROMIUM_PASS; UI isolation, no business writes');
 }finally{await browser.close();}
});
