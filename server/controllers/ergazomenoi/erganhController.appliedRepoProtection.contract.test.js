'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const acorn = require('acorn');
const implementation = fs.readFileSync(require.resolve('../../services/ergazomenoi/employmentPeriodCalculationService'), 'utf8');
const nodes = [];
(function walk(node) { if (!node || typeof node !== 'object') return; if (node.type) nodes.push(node); for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(walk); else if (value && typeof value === 'object') walk(value); })(acorn.parse(implementation, {ecmaVersion: 'latest'}));
const evaluate = (node, context = {}) => vm.runInNewContext('(' + implementation.slice(node.start, node.end) + ')', context);

const source = fs.readFileSync(path.join(__dirname, 'erganhController.js'), 'utf8');
const writePlanSource = fs.readFileSync(
    path.join(__dirname, '../../services/ergazomenoi/apasxoliseisWeeklyPostCheckWritePlanService.js'),
    'utf8'
);
const dailyAdapterSource = fs.readFileSync(path.join(__dirname,
    '../../services/ergazomenoi/apasxoliseisEmploymentDailyCalculationAdapterService.js'), 'utf8');
const calculationStart = source.indexOf('static calcApasxolhseisPeriodoy = async');
const calculationEnd = source.indexOf('static updateProdhlomenaOrariaReviewRecord', calculationStart);
const calculation = source.slice(calculationStart, calculationEnd) + fs.readFileSync(require.resolve('../../services/ergazomenoi/employmentPeriodCalculationService'), 'utf8');
const postCheckStart = source.indexOf('async function runWeeklyRepoPostCheck({');
const postCheckEnd = source.indexOf('function getDailyDeclaredMinutes', postCheckStart);
const postCheck = source.slice(postCheckStart, postCheckEnd);

test('controller imports the scoped loader and the committed d1 sanitizer', () => {
    assert.ok(source.includes(
        "require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAppliedProtectionContextService')"
    ));
    assert.ok(source.includes(
        "require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAppliedProtectionService')"
    ));
});

test('main projection loads row ID, branch and current Class-A identity', () => {
    const selection = nodes.find(node => node.type === 'CallExpression' && node.callee?.property?.name === 'select' && node.callee.object?.callee?.property?.name === 'find' && node.callee.object.arguments?.[0]?.name === 'prodhlomenaQuery');
    assert.ok(selection);
    const fields = new Set(evaluate(selection.arguments[0]).split(/\s+/));
    for (const field of ['_id','kodikos','ypokatasthma','hmeromhnia','repo','argia','is_locked','ergani_pipeline','kathgoria_ergasias_apologistika','repo_apologistika']) assert.ok(fields.has(field), field);
    const start = implementation.indexOf('const prodhlomenaQuery ='), end = implementation.indexOf('const chunkRecords =', start);
    const context = {sessionTeam:'T',companyId:'C',kodikoiChunk:['001'],calculationStartDate:new Date('2026-09-28'),eosDate:new Date('2026-10-31'),selectedYpokatasthma:'0007',mongoose:{trusted:value=>value}};
    vm.runInNewContext(implementation.slice(start,end)+'; this.filter = prodhlomenaQuery;',context);
    assert.equal(context.filter.team,'T'); assert.equal(context.filter.company_kod,'C'); assert.equal(context.filter.ypokatasthma,'0007');
    assert.deepEqual(context.filter.kodikos.$in,['001']); assert.equal(context.filter.hmeromhnia.$gte,context.calculationStartDate); assert.equal(context.filter.hmeromhnia.$lte,context.eosDate);
});

test('main calculation performs one scoped prefetch after all rows are loaded', () => {
    assert.equal(
        calculation.match(/loadAppliedRepoTransferProtectionContext\(\{/g)?.length,
        1
    );
    assert.ok(calculation.includes('appliedProtectionRowIdsByBranch'));
    assert.ok(calculation.includes('execution_status') === false);
});

test('main update is sanitized exactly once before entering main bulk operations', () => {
    const calls = dailyAdapterSource.match(/operations\.sanitizeAppliedRepoTransferUpdate\(\{/g) || [];
    assert.equal(calls.length, 1);
    const push = nodes.find(node => node.type === 'CallExpression' && node.callee?.object?.name === 'bulkOps' && node.callee?.property?.name === 'push');
    assert.ok(push);
    const rec = {_id:'row',kodikos:'001',hmeromhnia:new Date('2026-10-01'),ergani_pipeline:{cards_pending:false,calculation_pending:false}};
    const sanitizedUpdate = {repo_apologistika:true,kathgoria_ergasias_apologistika:'ΑΝ'};
    const op = evaluate(push.arguments[0],{rec,sessionTeam:'T',companyId:'C',dailyPlan:{sanitizedUpdate}});
    assert.equal(op.updateOne.filter._id,'row'); assert.equal(op.updateOne.filter.team,'T'); assert.equal(op.updateOne.filter.company_kod,'C'); assert.equal(op.updateOne.filter.kodikos,'001');
    assert.equal(op.updateOne.update.$set.repo_apologistika,true); assert.equal(op.updateOne.update.$set.kathgoria_ergasias_apologistika,'ΑΝ');
    assert.equal(op.updateOne.update.$set.ergani_pipeline.calculation_pending,true); assert.equal(op.updateOne.update.$set.ergani_pipeline.cards_pending,false);
    assert.equal(rec.ergani_pipeline.calculation_pending,false); assert.equal(op.updateOne.upsert,false);
    const noPipeline = evaluate(push.arguments[0],{rec:{...rec,ergani_pipeline:undefined},sessionTeam:'T',companyId:'C',dailyPlan:{sanitizedUpdate}});
    assert.equal(Object.hasOwn(noPipeline.updateOne.update.$set,'ergani_pipeline'),false);
    assert.ok(!calculation.includes('update: { $set: update }'));
});

test('main sanitizer diagnostics are grouped by employee/week in memory', () => {
    assert.ok(calculation.includes('const appliedProtectionReasonsByWeek = new Map()'));
    assert.ok(calculation.includes('dailyPlan.protectionDiagnostics'));
    assert.ok(calculation.includes('appliedProtectionReasonsByWeek.get(diagnosticWeekKey).add(reason)'));
});

test('the exact same context and main diagnostics are passed to post-check', () => {
    const callStart = calculation.indexOf('runWeeklyRepoPostCheck({');
    const call = calculation.slice(callStart, calculation.indexOf('});', callStart) + 3);
    assert.ok(call.includes('appliedProtectionContext'));
    assert.ok(call.includes('appliedProtectionReasonsByWeek'));
    assert.equal(postCheck.match(/loadAppliedRepoTransferProtectionContext\(/g), null);
});

test('post-check sanitizes its completed update before its bulk operation', () => {
    assert.equal((writePlanSource.match(/sanitizeAppliedRepoTransferUpdate\(\{/g) || []).length, 1);
    assert.ok(writePlanSource.includes('update: { $set: protectedUpdate.sanitizedUpdate }'));
    assert.ok(!writePlanSource.includes('update: { $set: update }'));
});

test('post-check merges main and local protection diagnostics into existing reasons', () => {
    assert.ok(writePlanSource.includes('appliedProtectionReasonsByWeek.get(protectionWeekKey)'));
    assert.ok(writePlanSource.includes('repoStateReasons.add(reason)'));
    assert.ok(writePlanSource.includes("status: 'NEEDS_HR_DECISION'"));
    assert.ok(writePlanSource.includes('reasons: allBlockingReasons'));
});

test('integration is field-level without blanket skip or post-hoc restore', () => {
    assert.ok(!calculation.includes('restoreApplied'));
    assert.ok(!postCheck.includes('restoreApplied'));
    assert.ok(!calculation.includes('skipProtectedRow'));
    assert.ok(!postCheck.includes('skipProtectedRow'));
});
