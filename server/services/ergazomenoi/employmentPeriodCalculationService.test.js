 'use strict';
const assert = require('node:assert/strict');
const { createEmploymentPeriodCalculationService } = require('./employmentPeriodCalculationService');
const query = rows => ({ select() { return this; }, sort() { return this; }, async lean() { return rows; } });
async function run({ historical = false, fail = '', mismatch = false } = {}) {
    const events = [];
    const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000', period_start: new Date('2026-10-01'), period_end: new Date('2026-10-31') };
    const deps = { console: { log() {}, error() {} }, asDateOnlyUtc: value => new Date(new Date(value).toISOString().slice(0,10)),
        startOfWeekMondayUtc: value => new Date(value), mongoose: { trusted: value => value }, finalizedEmployeeFilter: value => value,
        temporalProfile: { profileSelect: value => value },
        assertCriticalEmploymentDecisionRole() { events.push('role'); if(fail === 'role') throw Object.assign(new Error('forbidden'), {statusCode:403}); },
        async acquirePeriodCalculationOwnership() { events.push('acquire'); return { calculationId: 'calculation', historical, historicalRequestId: 'request' }; },
        ErgazomenoiModel: { find() { if(fail === 'read') throw new Error('read failed'); return query([]); } },
        async completeHistoricalReconstruction() { events.push('complete'); if(fail === 'complete') throw new Error('completion failed'); },
        async releasePeriodCalculationOwnership(options) { events.push(options.successful ? 'release-success' : 'release-failure'); },
        async failHistoricalReconstruction() { events.push('recover'); return { recovered: true }; }
    };
    const calculate = createEmploymentPeriodCalculationService(deps);
    const outcome = await calculate({ input: { apo_hmeromhnia:'2026-10-01', eos_hmeromhnia:'2026-10-31',
        ...(historical ? {historical_reconstruction_request_id:'request'} : {}) },
        accessScope: {effectiveTeam:'T', companyId:'C', ypokatasthma:'0000', dateRange:{startDate:scope.period_start,endDate:scope.period_end}},
        actorSession:{userRole:'HR'}, resolvePeriodScope:async()=>({...scope,...(mismatch?{period_start:new Date('2026-09-01')}: {})}) });
    return {outcome,events};
}
(async()=>{
    const normal=await run(); assert.equal(normal.outcome.result.success,true); assert.deepEqual(normal.events,['acquire','release-success']);
    const historical=await run({historical:true}); assert.equal(historical.outcome.result.success,true); assert.deepEqual(historical.events,['role','acquire','complete','release-success']);
    const mismatch=await run({mismatch:true}); assert.equal(mismatch.outcome.statusCode,409); assert.deepEqual(mismatch.events,[]);
    const forbidden=await run({historical:true,fail:'role'}); assert.equal(forbidden.outcome.statusCode,403); assert.ok(!forbidden.events.includes('acquire'));
    const read=await run({fail:'read'}); assert.equal(read.outcome.result.success,false); assert.deepEqual(read.events,['acquire','release-failure']);
    const completion=await run({historical:true,fail:'complete'}); assert.equal(completion.outcome.result.success,false); assert.deepEqual(completion.events,['role','acquire','complete','recover']);
    console.log('Verified shared calculation: ordinary/historical completion, period mismatch, authorization, read failure and recovery; no database used');
})().catch(error=>{console.error(error);process.exitCode=1;});
