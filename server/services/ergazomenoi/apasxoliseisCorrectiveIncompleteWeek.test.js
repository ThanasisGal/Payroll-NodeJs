'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { recalculateFrozenCorrectiveWeeks } = require('./apasxoliseisCorrectiveWeeklyRecalculationService');
const { saveCorrectiveResult } = require('./apasxoliseisPeriodLifecycleService');
const sha = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope = { team: 'THA', company_kod: '610000000000000000000001', ypokatasthma: '0000',
    period_start: '2026-11-01', period_end: '2026-11-30' };
function fixture(complete = false) {
    const rows = Array.from({ length: complete ? 42 : 36 }, (_, i) => {
        const date = new Date(Date.UTC(2026, 9, 26 + i)).toISOString().slice(0, 10);
        const rest = date === '2026-11-30';
        return { _id: `synthetic-${i}`, kodikos: '0001', ypokatasthma: '0000', hmeromhnia: date,
            cards_apo_ora_01: rest ? '' : '09:00', cards_eos_ora_01: rest ? '' : '17:00',
            ores_ergasias_apologistika: rest ? 0 : 7, is_locked: true,
            orphan_card_resolution: { status: 'HR_APPROVED', approval: 'synthetic' },
            hr_daily_actual_work_resolution: { status: 'HR_APPROVED' },
            kathgoria_ergasias: rest ? 'ΑΝ' : 'ΕΡΓ', repo: rest, repo_apologistika: rest };
    });
    return { snapshot_schema_version: 'employment-period-frozen:v3', source_calculation_version: 'synthetic', scope,
        weekly_calculation_context: { rows: structuredClone(rows) },
        daily_results: rows.filter(r => r.hmeromhnia >= scope.period_start && r.hmeromhnia <= scope.period_end),
        deviations: [{ kodikos: '0001', week_apo: '2026-11-30', status: 'ORIGINAL' }],
        policy_context: { suspicious_short_card_policy: { xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta: 30 } },
        payroll_results: [] };
}
const commands = snapshot => snapshot.daily_results.map(row => ({ type: 'RECALCULATE_DERIVED_RESULTS',
    employee_kodikos: row.kodikos, date: row.hmeromhnia }));
function runner(calls) {
    return ({ frozenRows, weekStart }) => {
        calls.push(weekStart);
        return { correctedRows: frozenRows.map(row => ({ ...row, ores_ergasias_apologistika: 8 })), deviations: [] };
    };
}
function calculate(snapshot, options = {}) {
    return recalculateFrozenCorrectiveWeeks({ baselineSnapshot: snapshot, commands: commands(snapshot),
        runAuthoritativeWeek: runner([]), ...options });
}
test('36/30 November fixture: five complete weeks, unchanged rest on 30/11, pending December, immutable SHA and primary facts', () => {
    const snapshot = fixture(), original = sha(snapshot), calls = [];
    assert.equal(snapshot.weekly_calculation_context.rows.length, 36);
    assert.equal(snapshot.daily_results.length, 30);
    const result = calculate(snapshot, { runAuthoritativeWeek: runner(calls) });
    assert.deepEqual(calls, ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']);
    assert.equal(result.correctedContext.result_status, 'PARTIAL');
    assert.deepEqual(result.correctedContext.pending_weeks[0], {
        employee_kodikos: '0001', week_start: '2026-11-30', week_end: '2026-12-06',
        missing_dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
        unchanged_dates: ['2026-11-30'], settlement_period_start: '2026-12-01', status: 'DEFERRED_TO_NEXT_PERIOD'
    });
    assert.equal(result.correctedRows.length, 30);
    assert.deepEqual(result.correctedRows.at(-1), snapshot.daily_results.at(-1));
    assert.deepEqual(result.correctedDeviations, snapshot.deviations);
    for (const row of result.correctedRows) {
        const before = snapshot.daily_results.find(r => r.hmeromhnia === row.hmeromhnia);
        for (const field of ['cards_apo_ora_01', 'cards_eos_ora_01', 'is_locked', 'orphan_card_resolution', 'hr_daily_actual_work_resolution'])
            assert.deepEqual(row[field], before[field]);
    }
    assert.equal(sha(snapshot), original);
});
test('complete six natural weeks are recalculated with no pending settlement', () => {
    const calls = [], result = calculate(fixture(true), { runAuthoritativeWeek: runner(calls) });
    assert.equal(calls.length, 6);
    assert.equal(result.correctedContext.pending_weeks, undefined);
    assert.equal(result.correctedContext.result_status, undefined);
});
test('selecting earlier dates cannot approve an incomplete trailing period as complete', () => {
    const result = calculate(fixture(), { commands: [{ type: 'RECALCULATE_DERIVED_RESULTS', employee_kodikos: '0001', date: '2026-11-05' }] });
    assert.equal(result.correctedContext.result_status, 'PARTIAL');
});
test('missing intermediate, leading or current-month trailing dates stop with employee, week and dates', () => {
    for (const date of ['2026-10-27', '2026-11-10', '2026-11-30']) {
        const snapshot = fixture();
        snapshot.weekly_calculation_context.rows = snapshot.weekly_calculation_context.rows.filter(r => r.hmeromhnia !== date);
        const original = sha(snapshot);
        assert.throws(() => calculate(snapshot), error => {
            assert.equal(error.code, 'CORRECTIVE_FROZEN_WEEK_INCOMPLETE');
            assert.ok(error.message.includes('0001') && error.message.includes(date));
            assert.match(error.message, /1\..*2\..*Δεν αποθηκεύτηκε καμία αλλαγή/);
            return true;
        });
        assert.equal(sha(snapshot), original);
    }
});
test('seven rows with six unique dates and duplicate trailing rows are both rejected', () => {
    for (const trailing of [false, true]) {
        const snapshot = fixture();
        if (trailing) snapshot.weekly_calculation_context.rows.push(structuredClone(snapshot.weekly_calculation_context.rows.at(-1)));
        else snapshot.weekly_calculation_context.rows[8] = structuredClone(snapshot.weekly_calculation_context.rows[7]);
        assert.throws(() => calculate(snapshot), { code: 'CORRECTIVE_FROZEN_WEEK_INCOMPLETE' });
    }
});
test('invalid authoritative output with seven rows but duplicate dates is rejected', () => {
    assert.throws(() => calculate(fixture(true), { runAuthoritativeWeek: ({ frozenRows }) => ({
        correctedRows: [...frozenRows.slice(0, 6), frozenRows[0]]
    }) }), { code: 'CORRECTIVE_AUTHORITATIVE_WEEK_INVALID' });
});
test('historical card replacement cannot use the deferred-week exception', () => {
    assert.throws(() => calculate(fixture(), { commands: [{ type: 'REPLACE_HISTORICAL_CARD_INTERVALS',
        employee_kodikos: '0001', date: '2026-11-30', intervals: [] }] }), { code: 'CORRECTIVE_FROZEN_WEEK_INCOMPLETE' });
});
test('a range that is not a full calendar month cannot defer an incomplete week', () => {
    const snapshot = fixture();
    snapshot.scope = { ...scope, period_start: '2026-11-02' };
    assert.throws(() => calculate(snapshot), { code: 'CORRECTIVE_FROZEN_WEEK_INCOMPLETE' });
});
test('historical tolerance supplementation remains in memory during the partial preview', async () => {
    const snapshot = fixture();
    delete snapshot.policy_context.suspicious_short_card_policy.xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta;
    const original = sha(snapshot);
    const query = value => ({ session() { return this; }, async lean() { return value; } });
    const record = { case_id: 'synthetic-policy', status: 'ACTIVE', result_version: 0,
        baseline_snapshot_reference: '650000000000000000000099', baseline_fingerprint: original };
    const forbid = async () => { throw Error('WRITE_FORBIDDEN'); };
    const preview = await saveCorrectiveResult({
        session: { userRole: 'HR', userId: '630000000000000000000001', userName: 'Συνθετικός' },
        scope, caseId: record.case_id, reason: 'Συνθετική ιστορική τεκμηρίωση', requestId: 'issue15-policy',
        previewOnly: true, corrections: commands(snapshot), runAuthoritativeWeek: runner([]),
        historicalPolicySupplement: { value: 30, from: '2026-10-26', to: '2026-11-30',
            source: 'Συνθετική ιστορική πηγή', reason: 'Συνθετική δοκιμή', confirmed: true },
        correctiveModel: { findOne: () => query(record), findOneAndUpdate: forbid },
        frozenModel: { findOne: () => query({ frozen_snapshot: snapshot }) },
        auditModel: { create: forbid }, transactionRunner: async work => work({})
    });
    assert.equal(preview.result_status, 'PARTIAL');
    assert.equal(preview.historical_policy_supplement.value, 30);
    assert.equal(preview.can_approve, false);
    assert.equal(sha(snapshot), original);
});
test('partial preview never writes, signs approval or submits; direct confirmed save is refused; frozen SHA stays intact', async () => {
    const snapshot = fixture(), original = sha(snapshot), record = {
        case_id: 'synthetic-issue15', status: 'ACTIVE', result_version: 0,
        baseline_snapshot_reference: '650000000000000000000099', baseline_fingerprint: original
    };
    let writes = 0, submissionReads = 0;
    const query = value => ({ session() { return this; }, async lean() { return structuredClone(value); } });
    const noWrite = async () => { writes++; throw Error('WRITE_FORBIDDEN'); };
    const input = { session: { userRole: 'HR', userId: '630000000000000000000001', userName: 'Συνθετικός' },
        scope, caseId: record.case_id, reason: 'Συνθετική δοκιμή μερικής προεπισκόπησης', requestId: 'issue15-synthetic',
        corrections: commands(snapshot), runAuthoritativeWeek: runner([]),
        correctiveModel: { findOne: () => query(record), findOneAndUpdate: noWrite },
        frozenModel: { findOne: () => query({ frozen_snapshot: snapshot }), create: noWrite, findOneAndUpdate: noWrite },
        auditModel: { create: noWrite }, transactionRunner: async work => work({}),
        loadOriginalSubmission: async () => { submissionReads++; throw Error('SUBMISSION_ACCESS_FORBIDDEN'); } };
    const preview = await saveCorrectiveResult({ ...input, previewOnly: true });
    assert.equal(preview.preview, true); assert.equal(preview.result_status, 'PARTIAL');
    assert.equal(preview.can_approve, false); assert.equal(preview.can_submit_correction, false);
    assert.equal(preview.preview_fingerprint, undefined);
    assert.deepEqual(preview.after.at(-1), snapshot.daily_results.at(-1));
    await assert.rejects(saveCorrectiveResult({ ...input, confirmed: true, previewFingerprint: 'a'.repeat(64) }),
        { code: 'CORRECTIVE_PARTIAL_PREVIEW_ONLY' });
    await assert.rejects(saveCorrectiveResult(input), { code: 'CORRECTIVE_PARTIAL_PREVIEW_ONLY' });
    assert.equal(writes, 0); assert.equal(submissionReads, 0); assert.equal(record.result_version, 0);
    assert.equal(sha(snapshot), original);
});
