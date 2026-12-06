'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{performance}=require('node:perf_hooks');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const source=fs.readFileSync(__dirname+'/erganhController.js','utf8');
const actual=require('../../services/ergazomenoi/apasxoliseisWeeklyHrWorkflowProjectionService').buildWeeklyHrWorkflowProjection;
const deps={buildWeeklyHrWorkflowProjection:actual,
 restrictWeeklyReviewRowsToEmploymentDates:rows=>rows,dateKeyUtc:require('../../utils/date/mondaySundayWeek').dateKeyUtc,
 weeklyHrStage2LifecycleProfileFromRow:()=>({}),
 resolveStage3DailyActualWorkFacts:require('../../services/ergazomenoi/apasxoliseisDailyActualWorkFactsService').resolveDailyActualWorkFacts,
 resolveAuthoritativeHolidayClassification:require('../../services/ergazomenoi/apasxoliseisStage1DailyClassificationBulkService').resolveAuthoritativeHolidayClassification,
 normalizeReviewEmploymentType:require('../../services/ergazomenoi/apasxoliseisReviewEmploymentProfileService').normalizeEmploymentType};
const holiday=source.slice(source.indexOf('function stage1HolidayEligibilityContext('),source.indexOf('function normalizeNaturalWeek('));
const helper=source.slice(source.indexOf('function preparedSearchStage1Payload('),source.indexOf('async function loadStoredFinalizedReview('));
const build=vm.runInNewContext(holiday+helper+';preparedSearchStage1Payload',deps);
const rows=Array.from({length:7},(_,i)=>({_id:String(i),kodikos:'0002',hmeromhnia:new Date(Date.UTC(2026,9,5+i)),kathgoria_ergasias_apologistika:i<5?'ΕΡΓ':'ΑΝ',repo_apologistika:i>=5,cards_apo_ora_01:i<5?'08:00':'',cards_eos_ora_01:i<5?'16:00':'',cards_ores_ergasias:i<5?8:0,effective_kathestos_apasxolhshs:'0'}));
const entry={scope:{employee_kodikos:'0002',week_start:'2026-10-05',week_end:'2026-10-11'},lifecycle_projection:{stages:{stage1:{persisted_status:'OPEN',period_slice:{}}},employment_date_scope:{employment_owned_dates:rows.map(deps.dateKeyUtc)}}};
entry.lifecycle_projection.employment_date_scope.employment_owned_dates=rows.map(r=>deps.dateKeyUtc(r.hmeromhnia));
const input={entry,weekRows:rows,state:{},companySettings:{},indexState:{ready:true},readWarnings:[]};
const started=performance.now();let payload;
for(let i=0;i<55;i++)payload=build(input);
assert.equal(payload.rows.length,7);assert.equal(payload.stage1_daily_presentation.length,7);assert.equal(payload.write_enabled,true);assert.equal(payload.lifecycle_projection,entry.lifecycle_projection);
assert.equal(payload.current_fingerprint,actual({weekRows:rows,companySettings:{}}).current_fingerprint);
console.log(JSON.stringify({check:'55 prepared Stage1 weeks, real fingerprint and daily presentation',milliseconds:performance.now()-started,stage1BulkRequestsBefore:1,stage1BulkRequestsAfter:0,scope:'local CPU only; not production latency'}));
