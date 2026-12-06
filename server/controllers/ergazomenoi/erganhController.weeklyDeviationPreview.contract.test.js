const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, 'erganhController.js'), 'utf8');
const routeSource = fs.readFileSync(
    path.join(__dirname, '..', '..', 'routes', 'usersRoute.js'),
    'utf8'
);
const postCheckWritePlan = fs.readFileSync(
    path.join(__dirname, '..', '..', 'services', 'ergazomenoi', 'apasxoliseisWeeklyPostCheckWritePlanService.js'),
    'utf8'
);
const dailyAdapterSource = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'ergazomenoi',
    'apasxoliseisEmploymentDailyCalculationAdapterService.js'), 'utf8');

assert.ok(routeSource.includes("router.get('/api/prodhlomena-oraria/review'"));
assert.ok(routeSource.includes('erganhController.getProdhlomenaOrariaForReview'));
assert.ok(source.includes('buildWeeklyRepoDeviationPreview({'));
assert.ok(source.includes('rows: deviationContextRows'));
assert.ok(source.includes('holidayByDateKey:'));
assert.ok(source.includes('existingAuditCountByRowKey:'));
assert.ok(source.includes('deviationAuditCountByRowKey'));
assert.ok(source.includes('const weeklyCanonicalDecisionsByWeek = groupWeeklyCanonicalDecisions('));
assert.ok(source.includes('resolveCanonicalAnalysis: ({'));
// The callback now delegates through the shared loaded-week resolver.
const vm = require('node:vm'), acorn = require('acorn');
const ast = acorn.parse(source,{ecmaVersion:'latest'}), candidates=[];
(function walk(node){if(!node||typeof node!=='object')return;if(node.type==='Property'&&node.key?.name==='resolveCanonicalAnalysis')candidates.push(node.value);for(const value of Object.values(node))if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);})(ast);
assert.equal(candidates.length,1);
const resolutions=new Map(), employee={_id:'employee'}, histories=[], records=[{_id:'decision'}], rows=[{_id:'row'}], resolution={analysis:{status:'CONFIRMED'}};
let received;
const callback=vm.runInNewContext('('+source.slice(candidates[0].start,candidates[0].end)+')',{
 ergByKodikos:new Map([['001',employee]]),istorikoRowsByKodikos:new Map([['001',histories]]),
 weeklyCanonicalDecisionGroupKey:()=> 'key',weeklyCanonicalDecisionsByWeek:new Map([['key',records]]),
 appliedExecutionsByEmployeeWeek:new Map(),buildAppliedRepoTransferProtectionContext:()=>({entriesByRowId:{}}),
 getWeeklyRepoProfileInfo:()=>({effectiveProfile:{workdays:5}}),resolveReviewProfile:()=>({}),sessionTeam:'T',companyId:'C',canonicalResolutionsByWeek:resolutions,
 resolveWeeklyCanonicalDecisionForLoadedWeek:input=>{received=input;return {resolution};}
});
assert.equal(callback({base:{kodikos:'001',ypokatasthma:'0007',weekStart:'2026-09-28',weekEnd:'2026-10-04'},weekRows:rows}),resolution);
assert.equal(received.team,'T');assert.equal(received.company,'C');assert.equal(received.employee,employee);assert.equal(received.rows,rows);assert.equal(received.histories,histories);assert.equal(received.decisionRecords[0],records[0]);
assert.equal(resolutions.get('001|2026-09-28'),resolution);
assert.ok(source.includes("reuse_scope: 'FUTURE_IDENTICAL'"));
assert.ok(source.includes("execution_status: 'APPLIED'"));
assert.ok(source.includes('CANONICAL_EMPLOYEE_PROFILE_FIELDS'));
assert.ok(source.includes('.select(CANONICAL_HISTORY_SELECT_FIELDS)'));
assert.ok(source.includes('external_break_minutes:'));
assert.ok(source.includes('eidikh_kathgoria_ergazomenoy:'));
const deviationSelectStart = source.indexOf(
    'ProdhlomenaOrariaModel.find(deviationContextFilter)'
);
const deviationSelectEnd = source.indexOf(
    '.sort({ ypokatasthma: 1, kodikos: 1, hmeromhnia: 1 })',
    deviationSelectStart
);
assert.ok(deviationSelectStart >= 0 && deviationSelectEnd > deviationSelectStart);
const deviationSelect = source.slice(deviationSelectStart, deviationSelectEnd);
const projectsContext = /\.select\s*\(/.test(deviationSelect);
const fullContextRow=Object.fromEntries(([
    'adeia',
    'kathgoria_adeias',
    'ores_apoysias',
    'explicit_hourly_leave_hours',
    'hr_declared_leave',
    'adeia_apologistika',
    'kathgoria_adeias_apologistika',
    'ores_apoysias_apologistika',
    'astheneia',
    'astheneia_apologistika',
    'argia',
    'argia_apologistika',
    'orphan_card_resolution',
    'cards_ores_ergasias',
    'cards_apo_ora_01',
    'cards_eos_ora_01',
    'ores_ergasias',
    'ores_ergasias_apologistika',
    'kathgoria_ergasias',
    'kathgoria_ergasias_apologistika'
]).map(field=>[field, 'fixture:'+field]));
const fullContextRead=projectsContext ? null : vm.runInNewContext('('+deviationSelect+').lean()', {deviationContextFilter:{team:'T',company_kod:'C'},ProdhlomenaOrariaModel:{find(filter){assert.equal(filter.team,'T');assert.equal(filter.company_kod,'C');return {lean:()=>fullContextRow};}}});
for (const field of [
    'adeia',
    'kathgoria_adeias',
    'ores_apoysias',
    'explicit_hourly_leave_hours',
    'hr_declared_leave',
    'adeia_apologistika',
    'kathgoria_adeias_apologistika',
    'ores_apoysias_apologistika',
    'astheneia',
    'astheneia_apologistika',
    'argia',
    'argia_apologistika',
    'orphan_card_resolution',
    'cards_ores_ergasias',
    'cards_apo_ora_01',
    'cards_eos_ora_01',
    'ores_ergasias',
    'ores_ergasias_apologistika',
    'kathgoria_ergasias',
    'kathgoria_ergasias_apologistika'
]) {
    assert.ok(
        new RegExp(`(?:^|[^A-Za-z0-9_])${field}(?:$|[^A-Za-z0-9_])`).test(
            projectsContext ? deviationSelect : Object.keys(fullContextRead).join(' ')
        ),
        `missing ${field}`
    );
}
assert.ok(source.includes('asOfDate: req.session.appDate'));
assert.ok(source.includes('$gte: startOfWeekMondayUtc(requestedPeriodStart)'));
assert.ok(source.includes('$lte: endOfWeekSundayUtc(requestedPeriodEnd)'));
assert.ok(source.includes('pendingDeviationWeeks'));
assert.ok(source.includes('legacyDeviations'));
assert.ok(source.includes('normalizeLegacyDeviation({'));
assert.ok(source.includes('deviationPolicyVersion: deviationPreview.policyVersion'));
const cleanupFilterStart = source.indexOf('const deviationsCleanupFilter = {');
const cleanupFilterEnd = source.indexOf(
    'await ProdhlomenaOrariaDeviationsModel.deleteMany(deviationsCleanupFilter,',
    cleanupFilterStart
);
assert.ok(cleanupFilterStart >= 0 && cleanupFilterEnd > cleanupFilterStart);
const cleanupFilterSource = source.slice(cleanupFilterStart, cleanupFilterEnd);
assert.ok(cleanupFilterSource.includes('team: sessionTeam'));
assert.ok(cleanupFilterSource.includes('company_kod: companyId'));
assert.ok(cleanupFilterSource.includes('period_apo: asDateOnlyUtc(apoDate)'));
assert.ok(cleanupFilterSource.includes('period_eos: asDateOnlyUtc(eosDate, true)'));
assert.ok(cleanupFilterSource.includes('if (selectedYpokatasthma)'));
assert.ok(
    cleanupFilterSource.includes(
        'deviationsCleanupFilter.ypokatasthma = selectedYpokatasthma;'
    )
);
assert.ok(!source.includes('startOfWeekSunday'));
assert.ok(!source.includes('endOfWeekSaturday'));

const postCheckStart = source.indexOf('async function runWeeklyRepoPostCheck({');
const postCheckEnd = source.indexOf('function getDailyDeclaredMinutes', postCheckStart);
assert.ok(postCheckStart >= 0 && postCheckEnd > postCheckStart);
const postCheckSource = source.slice(postCheckStart, postCheckEnd);
assert.ok(postCheckSource.includes('const postCheckRowsQuery = {'));
assert.ok(postCheckSource.includes('if (selectedYpokatasthma)'));
assert.ok(
    postCheckSource.includes(
        'postCheckRowsQuery.ypokatasthma = selectedYpokatasthma;'
    )
);
assert.ok(postCheckSource.includes('ProdhlomenaOrariaModel.find(postCheckRowsQuery)'));

const calculationStart = source.indexOf('static calcApasxolhseisPeriodoy');
const calculationEnd = source.indexOf('static ', calculationStart + 7);
assert.ok(calculationStart >= 0 && calculationEnd > calculationStart);
const calculationSource = source.slice(calculationStart, calculationEnd) + fs.readFileSync(require.resolve('../../services/ergazomenoi/employmentPeriodCalculationService'), 'utf8');
assert.ok(calculationSource.includes('const prodhlomenaQuery = {'));
assert.ok(calculationSource.includes('if (selectedYpokatasthma)'));
assert.ok(
    calculationSource.includes(
        'prodhlomenaQuery.ypokatasthma = selectedYpokatasthma;'
    )
);
assert.ok(calculationSource.includes('ProdhlomenaOrariaModel.find(prodhlomenaQuery)'));
assert.ok(calculationSource.includes('buildEmploymentDailyPreliminaryUpdate({'));
// The deployed baseline already delegates the final calculation through the Stage 1 holiday wrapper.
assert.ok(calculationSource.includes('buildStage1EffectiveHolidayDailyCalculationUpdate({'));
assert.ok(dailyAdapterSource.includes('operations.resolveCardPairVerification(calculationRow)'));
assert.ok(dailyAdapterSource.includes('operations.buildPartialVerifiedCardUpdate(calculationRow, effectiveEmployee).update'));
assert.ok(!calculationSource.includes('buildIncompleteCardSafeUpdate()'));
assert.strictEqual(
    (calculationSource.match(/checkIncompleteCardPairAgainstDeclared\(/g) || []).length,
    0
);
assert.ok(/resolveCardPairVerification\(\s*row\s*\)/.test(postCheckWritePlan));
assert.ok(postCheckWritePlan.includes('buildPartialVerifiedCardUpdate(row, dailyProfile).update'));
assert.ok(!postCheckWritePlan.includes('buildIncompleteCardSafeUpdate()'));

// Interval fact extraction was moved to the shared service before Phase 1.
const intervalServiceSource = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'ergazomenoi',
    'apasxoliseisWeeklyIllegalOvertimeCalculationService.js'), 'utf8');
const payrollIntervalsStart = intervalServiceSource.indexOf('function getPayrollCalculationIntervals(');
const payrollIntervalsEnd = intervalServiceSource.indexOf('\nmodule.exports', payrollIntervalsStart + 1);
assert.ok(payrollIntervalsStart >= 0 && payrollIntervalsEnd > payrollIntervalsStart);
const payrollIntervalsSource = intervalServiceSource.slice(payrollIntervalsStart, payrollIntervalsEnd);
assert.ok(payrollIntervalsSource.includes('resolveCardPairVerification(rec)'));
assert.ok(payrollIntervalsSource.includes('verification.completePairs.map'));
assert.ok(payrollIntervalsSource.includes("source: 'CARD_PARTIALLY_VERIFIED'"));
assert.ok(!payrollIntervalsSource.includes('hasIncompleteCardPair'));

const atomicStart = source.indexOf('async function buildAtomicRepoTransferPolicyPreviewProjection');
const atomicEnd = source.indexOf('function getWeekRangesInsidePeriod', atomicStart);
assert.ok(atomicStart >= 0 && atomicEnd > atomicStart);
const atomicSource = source.slice(atomicStart, atomicEnd);
assert.ok(atomicSource.includes('startOfWeekMondayUtc(requestedPeriodStart)'));
assert.ok(atomicSource.includes('endOfWeekSundayUtc(requestedPeriodEnd)'));
assert.ok(atomicSource.includes('validationPeriodStart: requestedPeriodStart'));
assert.ok(atomicSource.includes('validationPeriodEnd: requestedPeriodEnd'));
assert.ok(atomicSource.includes('presentationStart: includeContextGroups ? analysisPeriodStart : requestedPeriodStart'));
assert.ok(atomicSource.includes('presentationEnd: includeContextGroups ? analysisPeriodEnd : requestedPeriodEnd'));
assert.ok(atomicSource.includes('$gte: analysisPeriodStart'));
assert.ok(atomicSource.includes('$lte: analysisPeriodEnd'));

console.log('employment review weekly deviation preview controller contract passed');
