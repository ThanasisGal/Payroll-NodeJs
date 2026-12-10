'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { saveCorrectiveResult, closeCorrectiveCase } = require('./apasxoliseisPeriodLifecycleService');
const { reconstructCorrectedHistoricalResult, normalizeCorrectionCommands } = require('./apasxoliseisPeriodCorrectiveService');
const { buildWeeklyCarryOverDifferences } = require('../kinhseis/workFactsPrecalcService');
const sha = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope = { team: 'THA', company_kod: '610000000000000000000001', ypokatasthma: '0000',
    period_start: '2026-11-01', period_end: '2026-11-30' };
function fixture() {
    const rows = Array.from({ length: 42 }, (_, index) => ({
        _id: `synthetic-${index}`, kodikos: '0001', ypokatasthma: '0000',
        hmeromhnia: new Date(Date.UTC(2026, 9, 26 + index)).toISOString().slice(0, 10),
        cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00', is_locked: true,
        ores_ergasias_apologistika: 7
    }));
    const baseline = { snapshot_schema_version: 'employment-period-frozen:v3', source_calculation_version: 'synthetic', scope,
        daily_results: structuredClone(rows.slice(6, 36)), weekly_calculation_context: { rows: structuredClone(rows.slice(0, 36)) },
        deviations: [], payroll_results: [],
        policy_context: { suspicious_short_card_policy: { xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 30 } } };
    const adjacent = { snapshot_schema_version: 'employment-period-frozen:v3', scope: { ...scope,
        period_start: '2026-12-01', period_end: '2026-12-31' }, daily_results: structuredClone(rows.slice(36)) };
    const corrections = baseline.daily_results.map(row => ({ type: 'RECALCULATE_DERIVED_RESULTS',
        employee_kodikos: row.kodikos, date: row.hmeromhnia }));
    return { baseline, adjacent, corrections };
}
const runWeek = ({ frozenRows }) => ({ correctedRows: frozenRows.map(row => ({ ...row, ores_ergasias_apologistika: 8 })), deviations: [] });
function analysis(requestedMonth, complete = true, status = 'READY') {
    return { weekStart: '2026-11-30', weekEnd: '2026-12-06', complete, status,
        requestedPeriod: { start: `${requestedMonth}-01`, end: `${requestedMonth}-${requestedMonth.endsWith('11') ? '30' : '31'}` },
        dailyFacts: [
            { date: '2026-11-30', actualWorkHours: 8, yperergasiaHours: 1, nomimiYperoriaHours: 0.5, paranomiYperoriaHours: 0.25, sixthDayHours: 0 },
            { date: '2026-12-01', actualWorkHours: 8, yperergasiaHours: 2, nomimiYperoriaHours: 1, sixthDayHours: 7 }
        ] };
}
test('30/11–06/12: only December receives November weekly differences, excluding ordinary daily work and December facts', () => {
    const forMonth = month => buildWeeklyCarryOverDifferences({
        detectorResult: { weeklyAnalyses: [analysis(month)] }, scopeKey: 'THA|synthetic-company|0000|0001'
    });
    assert.deepEqual(forMonth('2026-11'), []);
    const december = forMonth('2026-12');
    assert.equal(december.length, 1);
    assert.deepEqual(december[0].sourceFactDates, ['2026-11-30']);
    assert.equal(december[0].sourcePayrollMonth, '2026-11');
    assert.equal(december[0].targetPayrollMonth, '2026-12');
    assert.deepEqual(december[0].breakdown, { yperergasia: 1, yperoria: 0.75, sixthDay: 0, otherWeekly: 0 });
    assert.deepEqual(forMonth('2026-12'), december);
});
test('missing historical dates or unresolved decisions cannot be converted into a zero-valued settled carry-over', () => {
    for (const [complete, status] of [[false, 'READY'], [false, 'OPEN_WEEK_PENDING_COMPLETION'], [true, 'NEEDS_HR_DECISION']]) {
        assert.deepEqual(buildWeeklyCarryOverDifferences({ detectorResult: { weeklyAnalyses: [analysis('2026-12', complete, status)] },
            scopeKey: 'THA|synthetic-company|0000|0001' }), []);
    }
});
test('the same ACTIVE case accepts later previews but currently does not consume an available adjacent frozen or close with pending results', async () => {
    const { baseline, adjacent, corrections } = fixture();
    const original = sha(baseline), adjacentOriginal = sha(adjacent), reads = [];
    const record = { case_id: 'synthetic-continuation', status: 'ACTIVE', result_version: 0,
        baseline_snapshot_reference: '650000000000000000000099', baseline_fingerprint: original };
    let writes = 0, adjacentAvailable = false;
    const query = value => ({ session() { return this; }, async lean() { return structuredClone(value); } });
    const forbid = async () => { writes++; throw Error('WRITE_FORBIDDEN'); };
    const input = {
        session: { userRole: 'HR', userId: '630000000000000000000001', userName: 'Συνθετικός' },
        scope, caseId: record.case_id, reason: 'Συνθετικός έλεγχος συνέχισης', corrections,
        correctiveModel: { findOne: () => query(record), findOneAndUpdate: forbid },
        frozenModel: { findOne(filter) {
            reads.push(filter);
            if (String(filter._id) === record.baseline_snapshot_reference) return query({ frozen_snapshot: baseline });
            return query(adjacentAvailable ? { frozen_snapshot: adjacent } : null);
        }, find: forbid, create: forbid, findOneAndUpdate: forbid },
        auditModel: { create: forbid }, transactionRunner: async work => work({}), runAuthoritativeWeek: runWeek
    };
    const first = await saveCorrectiveResult({ ...input, requestId: 'synthetic-first', previewOnly: true });
    adjacentAvailable = true;
    const later = await saveCorrectiveResult({ ...input, requestId: 'synthetic-later', previewOnly: true });
    assert.equal(first.result_status, 'PARTIAL');
    assert.equal(later.result_status, 'PARTIAL');
    assert.deepEqual(later.pending_weeks, first.pending_weeks);
    assert.equal(reads.length, 2);
    assert.ok(reads.every(filter => String(filter._id) === record.baseline_snapshot_reference));
    await assert.rejects(closeCorrectiveCase(input), { code: 'CORRECTIVE_CASE_NOT_CLOSABLE' });
    assert.equal(writes, 0); assert.equal(record.status, 'ACTIVE'); assert.equal(record.result_version, 0);
    assert.equal(sha(baseline), original); assert.equal(sha(adjacent), adjacentOriginal);
});
test('in-memory context feasibility: adjacent dates inform the week but never become extra November daily results', () => {
    const { baseline, adjacent, corrections } = fixture();
    const original = sha(baseline), adjacentOriginal = sha(adjacent);
    // Synthetic feasibility only: this is not an implemented historical-source verifier or loader.
    const calculationCopy = structuredClone(baseline);
    calculationCopy.weekly_calculation_context.rows.push(...structuredClone(adjacent.daily_results));
    const result = reconstructCorrectedHistoricalResult({ baselineSnapshot: calculationCopy, commands: corrections, runAuthoritativeWeek: runWeek });
    assert.equal(result.correctedRows.length, 30);
    assert.equal(new Set(result.correctedRows.map(row => row.hmeromhnia)).size, 30);
    assert.ok(result.correctedRows.every(row => row.hmeromhnia >= '2026-11-01' && row.hmeromhnia <= '2026-11-30'));
    assert.equal(result.correctedContext.affected_weeks.length, 6);
    assert.equal(sha(baseline), original); assert.equal(sha(adjacent), adjacentOriginal);
    assert.throws(() => normalizeCorrectionCommands({ corrections, historical_context: adjacent }),
        { code: 'INVALID_CORRECTIVE_COMMAND_FIELD' });
});
