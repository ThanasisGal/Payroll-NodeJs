'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
const file=path.join(__dirname,'wtoDailyDeferredBoundaryContextService.js'),source=fs.readFileSync(file,'utf8'),native=Module.createRequire(file);
const original=source.replace(/    const sharedRead = async[\s\S]*?\n    if \(!frozenSnapshot\)/,'    if (!frozenSnapshot)').replace(/    const employees = await measureRead\('boundary_history',[\s\S]*?\n    const employeeFor/,"    const employees = await measureRead('boundary_history', () => require('./employeeEmploymentCycleContextLoaderService').preloadEmployeeEmploymentCycleContexts({team:scope.team,company_kod:scope.company_kod,employees:frozenSnapshot.employees||[],historyModel:models.historyModel}));\n    const employeeFor").replace("...await sharedRead('boundary_workflows',\n        [boundary.weekStart, boundary.weekEnd], () => workflowModel.find({","...await workflowModel.find({").replace("}).select('employee_id employee_kodikos week_start week_end').lean()));","}).select('employee_id employee_kodikos week_start week_end').lean());");
async function scenario(text){const calls={history:0,workflow:0,rows:0},employee={_id:'employee',kodikos:'0002',ypokatasthma:'0000'},rows=[{_id:'1',kodikos:'0002',employee_id:'employee',ypokatasthma:'0000',hmeromhnia:new Date('2026-10-01')},{_id:'2',kodikos:'0002',ypokatasthma:'0000',hmeromhnia:new Date('2026-10-31T12:00:00Z')}];
const query=value=>({select(){return this;},lean:async()=>value});
const workflow={find(){calls.workflow++;return query([{employee_id:'employee',employee_kodikos:'0002',week_start:new Date('2026-09-28'),week_end:new Date('2026-10-04')}]);}};
const assessor=async()=>({requirement_status:'NOT_REQUIRED'}),mod={exports:{}};
Function('require','module',text)(name=>{
 if(name==='../../models/apasxoliseisWeeklyHrWorkflowState')return workflow;
 if(name==='../../models/apasxoliseisWeeklyRepoTransferDecision')return{find:()=>query([])};
 if(name==='../../models/ergazomenoi')return{ProdhlomenaOrariaModel:{find(filter){calls.rows++;return query(rows.filter(r=>r.hmeromhnia>=filter.hmeromhnia.$gte&&r.hmeromhnia<=filter.hmeromhnia.$lte));}},ErgazomenoiModel:{find:()=>query([employee])}};
 if(name==='./employeeEmploymentCycleContextLoaderService')return{preloadEmployeeEmploymentCycleContexts:async({employees})=>{calls.history++;return employees;}};
 if(name==='./deferredCrossPeriodRepoAuthoritativeService')return{assessDeferredCrossPeriodRequirement:assessor,REQUIREMENT_STATUS:{REQUIRED:'REQUIRED',NOT_REQUIRED:'NOT_REQUIRED'}};
 return native(name);
},mod);
const values=new Map(),requestReadCache={getOrLoad(key,load){if(!values.has(key))values.set(key,Promise.resolve().then(load));return values.get(key);}};
const scope={team:'T',company_kod:'C',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
const first=await mod.exports.loadWtoDailyDeferredBoundaryContext({scope,requestReadCache});
const second=await mod.exports.loadWtoDailyDeferredBoundaryContext({scope:{...scope,period_end:new Date('2026-10-31T23:59:59.999Z')},requestReadCache});
return{first,second,calls};}
(async()=>{const before=await scenario(original),after=await scenario(source);assert.deepEqual(after.first,before.first);assert.deepEqual(after.second,before.second);assert.equal(before.calls.history,2);assert.equal(after.calls.history,1);assert.equal(before.calls.workflow,2);assert.equal(after.calls.workflow,1);assert.equal(after.calls.rows,2);assert.equal(after.first.dailyResults.length,1);assert.equal(after.second.dailyResults.length,2);console.log('PASS equal boundary results: history 2→1; workflow 2→1; distinct daily time ranges remain 2 reads');})().catch(e=>{console.error(e.stack);process.exitCode=1;});
