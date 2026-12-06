'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict');
// Reuse only the existing fixture factory; do not execute its earlier tests.
const filename=path.join(__dirname,'boundarySharedReads.equivalence.test.js');
let fixture=fs.readFileSync(filename,'utf8').split('(async()=>{const before=')[0];
fixture=fixture.replace("const assessor=async()=>({requirement_status:'NOT_REQUIRED'})","const assessor=async()=>{calls.assess=(calls.assess||0)+1;return{requirement_status:'NOT_REQUIRED'}}");
fixture=fixture.replace("const first=await mod.exports.loadWtoDailyDeferredBoundaryContext({scope,requestReadCache});\nconst second=await mod.exports.loadWtoDailyDeferredBoundaryContext({scope:{...scope,period_end:new Date('2026-10-31T23:59:59.999Z')},requestReadCache});","const [first,second]=await Promise.all([mod.exports.loadWtoDailyDeferredBoundaryContext({scope,requestReadCache}),mod.exports.loadWtoDailyDeferredBoundaryContext({scope:{...scope,period_end:new Date('2026-10-31T23:59:59.999Z')},requestReadCache})]);");
const m=new Module(filename,module);m.filename=filename;m.paths=Module._nodeModulePaths(__dirname);m._compile(fixture+'\nmodule.exports={scenario};',filename);
const source=fs.readFileSync(path.join(__dirname,'wtoDailyDeferredBoundaryContextService.js'),'utf8');
const before=source.replace(/        \/\/ Read a common day envelope[\s\S]*?        const \[loadedRows, employees\]/,'        const [rows, employees]')
.replace("[new Date(rangeStart).toISOString(), new Date(rangeEnd).toISOString()]","[new Date(scope.period_start).toISOString(), new Date(scope.period_end).toISOString()]")
.replace('$gte: rangeStart, $lte: rangeEnd','$gte: scope.period_start, $lte: scope.period_end')
.replace(/        const rows = loadedRows.filter[\s\S]*?        frozenSnapshot =/,'        frozenSnapshot =');
(async()=>{const old=await m.exports.scenario(before),current=await m.exports.scenario(source);
assert.deepEqual(current.first,old.first);assert.deepEqual(current.second,old.second);
assert.equal(old.calls.rows,2);assert.equal(current.calls.rows,1);
assert.equal(current.first.dailyResults.length,1);assert.equal(current.second.dailyResults.length,2);
assert.equal(old.calls.assess,1);assert.equal(current.calls.assess,1);
current.first.dailyResults[0].repo=true;assert.notEqual(current.second.dailyResults[0].repo,true);
console.log('PASS concurrent contexts: equal results; distinct timestamp subsets; daily queries 2→1; assessor remains one shared execution; isolated returned objects');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
