'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { frontendSyntheticFunctions } = require('../../../../test/fixtures/frontendSyntheticFunctions');

const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const sandbox = {
    EmploymentReviewNumbers: require('./employmentReviewNumbers'),
    EmploymentTimeReadProjection: require('./employmentTimeReadProjection'),
    calculateHolidayDisplayHours: () => 0
};
const code = frontendSyntheticFunctions(source, ['stage4DayValues', 'createEmptyTotals',
    'addRowToTotals', 'stage4AggregateDuration', 'stage4DurationHtml', 'renderStoredOvertimeDetails', 'renderHoursCell'],
Object.keys(sandbox));
vm.runInNewContext(`${code}
this.read = stage4DayValues;
this.empty = createEmptyTotals;
this.collect = addRowToTotals;
this.aggregate = stage4AggregateDuration;
this.details = renderStoredOvertimeDetails;
this.payable = renderHoursCell;
this.renderDuration = stage4DurationHtml;`, sandbox);

const regular = {
    hmeromhnia: '2026-10-01',
    ores_prostheths_ergasias_apologistika: 1.5,
    ores_yperergasias_nyxtas_apologistika: 0.25,
    ores_nominhs_yperorias_argion_apologistika: 2,
    ores_eidika_egkekrimenhs_yperorias_apologistika: 1,
    ores_paranomhs_yperorias_argion_nyxtas_apologistika: 0.75,
    sixth_day_hours: 8,
    seventh_day_hours: 7
};
const read = sandbox.read(regular, 0);
const { analysis, display } = read;
assert.equal(analysis.additional.seconds, 5400);
assert.equal(analysis.ores_yperergasias_nyxtas_apologistika.seconds, 900);
assert.equal(analysis.ores_nominhs_yperorias_argion_apologistika.seconds, 7200);
assert.equal(analysis.ores_eidika_egkekrimenhs_yperorias_apologistika.seconds, 3600);
assert.equal(analysis.ores_paranomhs_yperorias_argion_nyxtas_apologistika.seconds, 2700);
assert.equal(analysis.ores_paranomhs_yperorias_apologistika.seconds, null);
assert.equal(display.sixth.seconds, null);
assert.equal(display.seventh.seconds, null);

const frozen = { ...regular, period_finalized: true, ores_pragmatikhs_ergasias_apologistika: 8 };
const frozenTotals = sandbox.empty();
const frozenDisplay = sandbox.read(frozen, 0).display;
assert.equal(frozenDisplay.actual.seconds, 28800);
assert.equal(frozenDisplay.sixth.seconds, 28800);
assert.equal(frozenDisplay.seventh.seconds, 25200);
assert.equal(sandbox.renderDuration(sandbox.read({ ...frozen, seventh_day_hours: null }, 0).display.seventh), '0,00');
sandbox.collect(frozenTotals, frozen);
sandbox.collect(frozenTotals, { ...frozen, hmeromhnia: '2026-10-02', ores_pragmatikhs_ergasias_apologistika: 0,
    sixth_day_hours: 0, seventh_day_hours: null });
assert.equal(sandbox.aggregate(frozenTotals.display.actual).seconds, 28800);
assert.equal(sandbox.aggregate(frozenTotals.display.sixth).seconds, 28800);
assert.equal(sandbox.aggregate(frozenTotals.display.seventh).known, 25200);
assert.equal(sandbox.aggregate(frozenTotals.display.seventh).seconds, 25200);
assert.equal(sandbox.aggregate(frozenTotals.display.seventh).reason, '');

const details = sandbox.details(analysis);
assert.match(details, /Πρόσθετη εργασία[\s\S]*<tfoot><tr><th scope="row">Σύνολο<\/th><td>01:30<\/td><td>1\.50/);
assert.match(details, /Υπερωρίες ειδικής έγκρισης 60%[\s\S]*<td>01:00<\/td><td>1\.00/);
assert.match(details, /<td>00:00<\/td><td>0\.00<\/td>/);
assert.doesNotMatch(details, /<td>—<\/td>|Η παύλα/);
assert.doesNotMatch(details, /ⓘ|stage4-hours-unavailable/);

const { calculateEmploymentTime, VERSION, RULE_VERSION } =
    require('../../../../server/services/ergazomenoi/employmentTimeCalculationService');
const { week, range, declarationEvidence } = require('../../../../server/services/ergazomenoi/fixtures/employmentTimeCalculationFixtures');
for (const [role, label] of [['SIXTH', '6ης'], ['SEVENTH', '7ης']]) {
    const input = week([480, 480, 480, 480, 480, role === 'SEVENTH' ? 480 : 0, 494],
        { roles: { 5: role === 'SEVENTH' ? 'SIXTH' : 'REST', 6: role } });
    const date = input.days[6].date;
    input.intervals[input.intervals.length - 1] = range(date, '13:46', 494);
    input.days[6].payableSeconds = 494 * 60;
    const calculated = calculateEmploymentTime(input);
    const row = { hmeromhnia: date, employment_time_result: {
        ...calculated.days.find(day => day.date === date), dayRole: role, version: VERSION,
        ruleVersion: RULE_VERSION, timeZone: 'Europe/Athens', unit: 'seconds',
        intervals: calculated.intervals.filter(span => span.date === date)
    } };
    if (role === 'SIXTH') {
        // Simulate a saved result from before the sixth-day business rule.
        const saved = row.employment_time_result;
        saved.intervals = saved.intervals.map(part => part.category === 'OVERTIME'
            ? { ...part, legalStatus: 'INSUFFICIENT_EVIDENCE' } : part);
        for (const fields of [saved.combinations, saved.knownCombinations]) {
            fields.BUSINESS_RULE_ILLEGAL.HOLIDAY = 0;
            fields.INSUFFICIENT_EVIDENCE.HOLIDAY = 840;
        }
    }
    const values = sandbox.read(row, 0);
    const html = sandbox.details(values.analysis, values.display);
    assert.match(html, new RegExp(`Εργασία ${label} ημέρας</dt><dd>08:00 · 8.00`));
    assert.match(html, new RegExp(`Υπερωρία ${label} ημέρας <span>00:14 · 0.23`));
    assert.match(html, /Κυριακής\/Αργίας<\/th><td>00:14<\/td><td>0\.23/);
    assert.match(html, /Γενικό σύνολο υπερωριών<\/th><td>00:14<\/td><td>0\.23/);
    assert.equal(html.match(/<summary>Υπερωρίες σε εκκρεμότητα νομιμότητας/g)?.length, 1);
    assert.match(html, /class="stage4-analysis-group stage4-analysis-group--general">\s*<summary>Νόμιμες υπερωρίες 40% <span>00:00 · 0\.00/);
    assert.doesNotMatch(html, /<td>—<\/td>|Περιλαμβάνεται υπερωρία/);

    row.ores_paranomhs_yperorias_argion_apologistika = 0.23;
    const pendingHtml = sandbox.details(values.analysis, values.display, '', row);
    assert.match(pendingHtml, /Παλαιό αποθηκευμένο πεδίο παράνομης υπερωρίας: Κυριακής\/Αργίας 00:14 · 0\.23/);
    assert.match(pendingHtml, /Υπερωρίες σε εκκρεμότητα νομιμότητας <span>00:14 · 0\.23/);
    assert.equal(values.analysis.overtimeTotal.seconds, 840);

    input.evidence = declarationEvidence(input, { rest: 'FAIL', declarations: false });
    const confirmed = calculateEmploymentTime(input);
    const confirmedRow = { ...row, employment_time_result: {
        ...row.employment_time_result, ...confirmed.days.find(day => day.date === date),
        intervals: confirmed.intervals.filter(span => span.date === date)
    } };
    const exact = sandbox.read(confirmedRow, 0);
    const confirmedHtml = sandbox.details(exact.analysis, exact.display, '', confirmedRow);
    assert.equal(exact.analysis.ores_paranomhs_yperorias_argion_apologistika.seconds, 840);
    assert.equal(exact.analysis.pendingOvertimeTotal.seconds, 0);
    assert.equal(exact.analysis.overtimeTotal.seconds, 840);
    assert.match(confirmedHtml, new RegExp(`Υπερωρία ${label} ημέρας <span>00:14 · 0.23`));
    assert.match(confirmedHtml, /Υπερωρίες σε εκκρεμότητα νομιμότητας <span>00:00 · 0\.00/);
    assert.doesNotMatch(confirmedHtml, /Παλαιό αποθηκευμένο πεδίο/);
}
assert.match(sandbox.details(read.analysis, read.display), /Πραγματικές ώρες<\/dt><dd>Εκκρεμεί/);

const totals = sandbox.empty();
sandbox.collect(totals, regular);
sandbox.collect(totals, { ...regular, hmeromhnia: '2026-10-02', ores_nominhs_yperorias_argion_apologistika: null });
const partial = sandbox.aggregate(totals.analysis.ores_nominhs_yperorias_argion_apologistika);
assert.equal(partial.seconds, null);
assert.equal(partial.known, 7200);
assert.match(partial.reason, /Νόμιμη υπερωρία 40% αργίας/);
assert.equal(sandbox.aggregate(totals.analysis.additional).seconds, 10800);

const fullDayLeave = { adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ',
    ores_ergasias: 2, ores_ergasias_apologistika: 2, ores_pragmatikhs_ergasias_apologistika: 0 };
assert.equal(sandbox.read(fullDayLeave, 0).display.payable.seconds, 7200);
assert.match(sandbox.payable(fullDayLeave), /2\.00/);
assert.equal(sandbox.read({ cards_ores_ergasias: 8 }, 0).display.payable.seconds, null);

const receivedLeave = { ...fullDayLeave, is_locked: true, employment_loan_received: true,
    ores_ergasias_apologistika: 5, sixth_day_hours: 0, employment_loan_source_finalized: true };
const received = sandbox.read(receivedLeave, 0);
const receivedDisplay = received.display;
for (const field of ['actual', 'sixth', 'seventh']) {
    assert.equal(receivedDisplay[field].seconds, 0);
    assert.doesNotMatch(sandbox.renderDuration(receivedDisplay[field]), /ⓘ/);
    assert.equal(sandbox.read({ ...receivedLeave, employment_loan_source_finalized: false }, 0).display[field].seconds, null);
}
assert.equal(receivedDisplay.payable.seconds, 18000);
assert.equal(received.analysis.overtimeTotal.seconds, 0);
assert.equal(received.analysis.ores_eidika_egkekrimenhs_yperorias_apologistika.seconds, 0);
const leaveDetails = sandbox.details(received.analysis, receivedDisplay);
assert.match(leaveDetails, /Γενικό σύνολο υπερωριών<\/th><td>00:00<\/td><td>0\.00/);
assert.doesNotMatch(leaveDetails, /stage4-analysis-notes|Το πλήρες σύνολο υπερωριών δεν τεκμηριώνεται/);

const withRecordedOvertime = sandbox.read({ ...receivedLeave, ores_nominhs_yperorias_apologistika: 0.5 }, 0);
assert.equal(withRecordedOvertime.analysis.ores_nominhs_yperorias_apologistika.seconds, 1800);
assert.equal(withRecordedOvertime.analysis.overtimeTotal.known, 1800);

const deferredLeave = sandbox.read({ ...receivedLeave, employment_time_result: {
    version: VERSION, ruleVersion: RULE_VERSION, timeZone: 'Europe/Athens', unit: 'seconds',
    date: '2026-10-28', coverage: 'CERTIFIED', dayRole: 'REGULAR', actualSeconds: 0, payableSeconds: 18000,
    intervals: [], categories: { SIXTH: 0, SEVENTH: 0, OVERTIME: 0 },
    weeklySettlement: { status: 'PENDING', targetMonth: '2026-11', reasons: ['WEEKLY_EVIDENCE_INCOMPLETE'] }
} }, 0);
const deferredDetails = sandbox.details(deferredLeave.analysis, deferredLeave.display);
assert.equal(deferredLeave.analysis.overtimeTotal.seconds, 0);
assert.match(deferredDetails, /stage4-analysis-notes[\s\S]*Εκκρεμεί η εβδομαδιαία εκκαθάριση για την περίοδο 2026-11/);
assert.doesNotMatch(deferredDetails, /Το πλήρες σύνολο υπερωριών δεν τεκμηριώνεται/);

for (const [classification, payable] of [
    [{ astheneia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΑΣ' }, 0],
    [{ adeia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΚΑΝ' }, 8]
]) {
    const recorded = { ...classification, is_locked: true, ores_ergasias: 8, ores_ergasias_apologistika: payable,
        ores_pragmatikhs_ergasias_apologistika: 0, ergani_pipeline: { cards_pending: false } };
    const values = sandbox.read(recorded, 0).display;
    for (const field of ['actual', 'sixth', 'seventh']) assert.equal(values[field].seconds, 0);
    assert.equal(values.payable.seconds, payable * 3600);
    assert.equal(sandbox.read({ ...recorded, cards_apo_ora_01: '10:00' }, 0).display.actual.seconds, null);
}

const guidance = require('./employmentReviewGuidanceUi');
const storedWeek = { lifecycle_projection: { stages: { stage4: { business_status: 'OPEN', pending_count: 0 } } } };
assert.equal(guidance.targets([storedWeek], 'STAGE4').length, 0);
storedWeek.lifecycle_projection.stages.stage4.pending_reasons = ['EMPLOYEE_HISTORY_COVERAGE_REQUIRED'];
const [action] = guidance.targets([storedWeek], 'STAGE4');
assert.equal(action.issues.length, 1);
assert.doesNotMatch(guidance.detailHtml(action), /τεχνικής υποστήριξης|Γιατί το αποτέλεσμα|Τι πρέπει να κάνετε/);

console.log('Stage 4 overtime presentation contracts passed');
