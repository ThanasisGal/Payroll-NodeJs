'use strict';
// One targeted run: exact fingerprint equivalence, immediate feedback lifecycle,
// then the unchanged isolated mixed-transaction/recovery fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
(async () => {
    const started = Date.now();
    const file = path.resolve(__dirname, '../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService.js');
    const current = fs.readFileSync(file, 'utf8');
    const previous = current.replace(/    \/\/ The dependency window directly precedes[\s\S]*?    \] : \[/,
        `    const rowLoads = reuseReads ? [
        () => loadRows({ scope, start: periodStart, end: periodEnd, fields: RESULT_FIELDS, prodhlomenaModel, session }),
        () => loadRows({ scope, start: window.start, end: window.end, fields: DEPENDENCY_FIELDS, prodhlomenaModel, session })
    ] : [`).replace(/    const sourceRows = reuseReads[\s\S]*? : loaded\[1\];/, '    const [sourceRows, dependencyRows] = loaded;');
    assert.notEqual(previous, current);
    function load(code) {
        const m = new Module(file, module); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(code, file);
        return m.exports.calculateHistoricalFingerprints;
    }
    const rows = Array.from({length:34}, (_, i) => ({_id:String(i),kodikos:'SYNTHETIC',hmeromhnia:new Date(Date.UTC(2026,8,28+i)),cards_ores_ergasias:8,ores_ergasias_apologistika:8}));
    function model() {
        return {reads:0,find(filter) {let fields;const self=this;return {session(){return this;},sort(){return this;},select(value){fields=value.split(' ');return this;},async lean(){self.reads++;return rows.filter(r=>r.hmeromhnia>=filter.hmeromhnia.$gte&&r.hmeromhnia<=filter.hmeromhnia.$lte).map(r=>Object.fromEntries(['_id',...fields].filter(f=>r[f]!==undefined).map(f=>[f,r[f]])));}};}};
    }
    const scope={team:'SYNTHETIC',company_kod:'SYNTHETIC',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31')};
    const args={scope,session:{inTransaction:()=>true},holidayDependencyResolver:async ({rows})=>({fingerprint:JSON.stringify(rows),legacy_compatible:true})};
    const oldModel=model(),newModel=model(),before=await load(previous)({...args,prodhlomenaModel:oldModel});
    const after=await load(current)({...args,prodhlomenaModel:newModel});
    assert.deepEqual(after,before);assert.equal(oldModel.reads,2);assert.equal(newModel.reads,1);
    rows.at(-1).ores_ergasias_apologistika=9;
    assert.notEqual((await load(current)({...args,prodhlomenaModel:newModel})).result_fingerprint,after.result_fingerprint);
    assert.equal(newModel.reads,2);
    const source=fs.readFileSync(path.resolve(__dirname,'../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'),'utf8');
    const first=source.indexOf('function showWeeklyHrStage3Processing('),last=source.indexOf('\nasync function previewWeeklyHrStage3Bulk(',first);
    let now=0,tick,options,closed=0,cleared=0,visible;
    const elapsed={textContent:''},popup={querySelector:()=>elapsed};
    const context={Date:{now:()=>now},setInterval:fn=>{tick=fn;return 7;},clearInterval:id=>{assert.equal(id,7);cleared++;},Swal:{showLoading(){},getPopup:()=>visible,close(){closed++;options.willClose();visible=null;}},employmentReviewSwal:config=>{options=config;visible=popup;config.didOpen(popup);return Promise.resolve({});}};
    vm.createContext(context);vm.runInContext(source.slice(first,last),context);
    const stop=context.showWeeklyHrStage3Processing([{employee_id:'a'},{employee_id:'a'},{employee_id:'b'}],true);
    assert.match(options.html,/3 επιλεγμένες ημέρες · 2 εργαζόμενοι/);
    assert.equal(options.allowOutsideClick,false);assert.equal(options.allowEscapeKey,false);assert.equal(options.showConfirmButton,false);
    now=3200;tick();assert.equal(elapsed.textContent,'3 δευτ.');stop();stop();assert.equal(closed,1);assert.equal(cleared,1);
    const applyStop=context.showWeeklyHrStage3Processing([{employee_id:'a'}]);assert.equal(options.title,'Αποθήκευση και επανεκτίμηση');applyStop();
    assert.match(source,/const stopProcessing = showWeeklyHrStage3Processing\(request.items, true\);/);
    assert.match(source,/const stopProcessing = showWeeklyHrStage3Processing\(frozen.items\);/);
    assert.match(source,/if \(!frozen \|\| weeklyHrStage3BulkSubmitting\) return;/);
    console.log('FEEDBACK_AND_READS_PASS',JSON.stringify({dailyReadsBefore:oldModel.reads,dailyReadsAfter:1,fixture:'in-memory, exact fingerprints',elapsedMs:Date.now()-started}));
    require('./stage3MixedClassification.mongo.js');
})().catch(error=>{console.error(error);process.exitCode=1;});
