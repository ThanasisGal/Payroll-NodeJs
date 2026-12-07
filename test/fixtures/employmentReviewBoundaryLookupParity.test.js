'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const mongoose = require('mongoose');
// Reuse the existing boundary fixture pattern. All model reads are synthetic.
require('../../server/services/ergazomenoi/deferredCrossPeriodRepoAuthoritativeService')
    .assessDeferredCrossPeriodRequirement = async () => ({ requirement_status: 'REQUIRED', source_candidates: [], target_candidates: [] });
const file = path.resolve('server/services/ergazomenoi/wtoDailyDeferredBoundaryContextService.js');
const reference = new Module(file,module);reference.filename=file;reference.paths=Module._nodeModulePaths(path.dirname(file));
reference._compile(require('node:child_process').execFileSync('git',['show','1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2:server/services/ergazomenoi/wtoDailyDeferredBoundaryContextService.js'],{encoding:'utf8'}),file);
const current = require(file);
const query = value => ({ select(){return this;},sort(){return this;},lean:async()=>value });
async function load(service, employees, rows) {
    const reads = { history:0,workflow:0,decisions:0 };
    const scope = { team:'T',company_kod:'C',ypokatasthma:'0000',period_start:new Date('2026-10-01'),period_end:new Date('2026-10-31') };
    const result = await service.loadWtoDailyDeferredBoundaryContext({ scope,
        frozenSnapshot:{scope,employees,daily_results:rows},
        models:{historyModel:{find(){reads.history++;return query([]);}},
            workflowModel:{find(){reads.workflow++;return query([]);}},
            decisionModel:{find(){reads.decisions++;return query([]);}}} });
    return {result,reads};
}
(async()=>{
    const samples=[];
    for(const size of [1,100,1000]) {
        const employees=Array.from({length:size},(_,i)=>({_id:new mongoose.Types.ObjectId(),kodikos:String(i),ypokatasthma:'0000'}));
        const rows=employees.map(employee=>({_id:String(employee._id),kodikos:employee.kodikos,ypokatasthma:'0000',hmeromhnia:new Date('2026-10-01')}));
        const old=await load(reference.exports,employees,rows),now=await load(current,employees,rows);
        assert.deepEqual(now,old);assert.equal(now.result.deferredWeeks.length,size);
        samples.push({employees:size,modelReads:now.reads,identicalBoundaryResult:true});
    }
    const a=new mongoose.Types.ObjectId(),b=new mongoose.Types.ObjectId();
    const duplicates=[{_id:a,kodikos:'same',ypokatasthma:'0001'},{_id:b,kodikos:'same',ypokatasthma:'0000'},
        {_id:b,kodikos:'same',ypokatasthma:'0000'}];
    const rows=[{_id:'synthetic',kodikos:'same',ypokatasthma:'0000',hmeromhnia:new Date('2026-10-01')}];
    assert.deepEqual(await load(current,duplicates,rows),await load(reference.exports,duplicates,rows));
    console.log(JSON.stringify({boundaryParity:samples,firstMatchDuplicateAndBranchSemantics:true,realDatabaseAccess:false}));
})().catch(error=>{console.error(error);process.exitCode=1;});
