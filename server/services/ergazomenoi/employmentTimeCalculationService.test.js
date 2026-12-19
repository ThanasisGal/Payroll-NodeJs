'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { calculateEmploymentTime: calc, RULE_VERSION, PREVIOUS_RULE_VERSION, projectSixthDayOvertime } =
    require('./employmentTimeCalculationService');
const { DATES, week, range, regression30, declarationEvidence } = require('./fixtures/employmentTimeCalculationFixtures');

const m = minutes => minutes * 60;

function expectTotals(result, actual, regular, overwork, overtime) {
    assert.equal(result.actualSeconds, m(actual));
    assert.equal(result.categories.REGULAR, m(regular));
    assert.equal(result.categories.OVERWORK, m(overwork));
    assert.equal(result.categories.OVERTIME, m(overtime));
}

for (const [workdays, requested, last, regular, overwork, overtime] of [
    [5, 2399, 479, 2399, 0, 0], [5, 2400, 480, 2400, 0, 0], [5, 2401, 481, 2400, 1, 0],
    [5, 2700, 540, 2400, 300, 0], [5, 2701, 541, 2400, 300, 1],
    [6, 2399, 399, 2399, 0, 0], [6, 2400, 400, 2400, 0, 0], [6, 2401, 401, 2400, 1, 0],
    [6, 2880, 480, 2400, 480, 0], [6, 2881, 481, 2400, 480, 1]
]) {
    test(workdays + '-day week at ' + requested + ' minutes', () => {
        const earlier = requested >= (workdays === 5 ? 2700 : 2880)
            ? workdays === 5 ? 540 : 480 : workdays === 5 ? 480 : 400;
        const result = calc(week([...Array(workdays - 1).fill(earlier), last, 0], { workdays }));
        expectTotals(result, requested, regular, overwork, overtime);
        assert.equal(result.overtime.dailySeconds, m(overtime));
        if (overtime) {
            assert.equal(result.intervals.filter(x => x.category === 'OVERTIME').length, 1);
            assert.equal(result.intervals.find(x => x.category === 'OVERTIME').overtimeOrigin, 'DAILY');
        }
    });
}

test('daily overtime is retained below 40 hours, the ninth-hour band is not overtime', () => {
    const result = calc(week([542, 450, 450, 450, 450]));
    expectTotals(result, 2342, 2280, 0, 2);
    assert.equal(result.categories.CONTRACT_EXCESS, m(60));
});

test('early daily overtime leaves a later competing weekly allocation unresolved', () => {
    const result = calc(week([600, 540, 540, 540, 540]));
    assert.equal(result.actualSeconds, m(2760));
    assert.equal(result.overtime.durationSeconds, null);
    assert.equal(result.knownCategorySeconds.OVERTIME, m(60));
    assert.equal(result.overtime.dailySeconds, m(60));
    const affected = result.intervals.filter(x => x.reason === 'WEEKLY_OVERTIME_ALLOCATION_WITH_DAILY_OVERTIME');
    assert.deepEqual(affected.map(x => [x.date, x.seconds]), [[DATES[4], m(60)]]);
    assert.deepEqual(affected.map(x => [x.start, x.end]), [[range(DATES[4], '16:00', 60).start, range(DATES[4], '16:00', 60).end]]);
});

test('a disputed sixth day does not certify weekly overtime', () => {
    const input = week([540, 540, 540, 540, 480, 90], { roles: { 5: 'UNKNOWN' } });
    const result = calc(input);
    assert.equal(result.actualSeconds, m(2730));
    assert.equal(result.categories.OVERTIME, null);
    assert.equal(result.knownCategorySeconds.OVERTIME, 0);
    assert.ok(result.weeks[0].reasons.includes('WORK_DAY_IDENTITY_UNVERIFIED'));
});

test('#30 with certified 460 minutes preserves the sixth day and the daily overtime tail', () => {
    const result = calc(regression30());
    assert.equal(result.actualSeconds, m(3104));
    assert.equal(result.weeks[0].generalSeconds, m(2629));
    assert.equal(result.categories.SIXTH, m(475));
    assert.equal(result.premiums.sundaySeconds, m(475));
    const sunday = result.days.find(x => x.date === DATES[6]);
    assert.equal(sunday.categories.OVERWORK, 0);
    assert.equal(sunday.categories.OVERTIME, 0);
    assert.equal(result.overtime.dailySeconds, m(98));
    assert.equal(result.overtime.byStatus.INSUFFICIENT_EVIDENCE, m(98));
    assert.equal(result.categories.OVERWORK, null);
    assert.equal(result.weeks[0].candidateOverworkSeconds, m(151));
    assert.equal(result.months[0].actualSeconds, m(460));
    assert.equal(result.months[1].actualSeconds, m(2644));
});

test('#30 with erroneous Monday input changes Monday by 30 minutes and Sunday by zero', () => {
    const result = calc(regression30(490));
    assert.equal(result.actualSeconds, m(3134));
    assert.equal(result.weeks[0].generalSeconds, m(2659));
    assert.equal(result.weeks[0].candidateOverworkSeconds, m(161));
    assert.equal(result.days.find(x => x.date === DATES[6]).categories.OVERTIME, 0);
    assert.equal(result.categories.SIXTH, m(475));
    assert.equal(result.overtime.dailySeconds, m(98));
});

for (const [minutes, legal, illegal] of [[239, 239, 0], [240, 240, 0], [241, 240, 1]]) {
    test('historical daily general cap with ' + minutes + ' overtime minutes', () => {
        const input = week([480 + minutes], { workdays: 6 });
        input.evidence = declarationEvidence(input);
        const result = calc(input);
        assert.equal(result.overtime.durationSeconds, m(minutes));
        assert.equal(result.overtime.byStatus.CONFIRMED_LEGAL, m(legal));
        assert.equal(result.overtime.byStatus.CONFIRMED_ILLEGAL, m(illegal));
        assert.equal(result.intervals.find(x => x.category === 'OVERTIME').dailyLimitSeconds, m(240));
    });
}

test('the 180-minute cap still applies on 16 October 2025', () => {
    const dates = ['2025-10-13', '2025-10-14', '2025-10-15', '2025-10-16', '2025-10-17', '2025-10-18', '2025-10-19'];
    const input = week([0, 0, 0, 661, 661], { workdays: 6, dates });
    input.evidence = declarationEvidence(input, { declarations: false });
    input.evidence.declarations = input.intervals.map(interval => ({
        ...interval, active: true, received: interval.start - 60, mode: 'PREDECLARED'
    }));
    const result = calc(input);
    assert.equal(result.days[3].overtime.byStatus.CONFIRMED_LEGAL, m(180));
    assert.equal(result.days[3].overtime.byStatus.CONFIRMED_ILLEGAL, m(1));
    assert.equal(result.days[4].overtime.byStatus.CONFIRMED_LEGAL, m(181));
});

for (const remaining of [0, 1, 240]) {
    test('complete annual history with ' + remaining + ' minutes left', () => {
        const input = week([720], { workdays: 6 });
        input.evidence = declarationEvidence(input, { usedSeconds: m(9000 - remaining) });
        const result = calc(input);
        assert.equal(result.overtime.byStatus.CONFIRMED_LEGAL, m(remaining));
        assert.equal(result.overtime.byStatus.CONFIRMED_ILLEGAL, m(240 - remaining));
    });
}

test('overtime has a physical duration even when the annual balance is unverified', () => {
    const input = week([600]);
    input.evidence = declarationEvidence(input, { completeAnnual: false });
    const result = calc(input);
    assert.equal(result.overtime.durationSeconds, m(60));
    assert.equal(result.overtime.byStatus.INSUFFICIENT_EVIDENCE, m(60));
    assert.equal(result.intervals.find(x => x.category === 'OVERTIME').statusReason, 'ANNUAL_OVERTIME_BALANCE_UNVERIFIED');
});

test('retrospective open, partly covered, expired unverified and confirmed violation are distinct', () => {
    const input = week([600]);
    input.evidence = declarationEvidence(input, { mode: 'RETROSPECTIVE', declarations: false });
    const open = calc(input);
    assert.equal(open.overtime.byStatus.AWAITING_DECLARATION, m(60));
    assert.equal(open.overtime.submittableSeconds, m(60));
    const end = input.intervals[0].end;
    input.evidence.declarations = [{
        start: end - m(60), end: end - m(15), received: end + 1,
        active: true, mode: 'RETROSPECTIVE', sourceRef: 'partial-receipt'
    }];
    const partial = calc(input);
    assert.equal(partial.overtime.submittedSeconds, m(45));
    assert.equal(partial.overtime.submittableSeconds, m(15));
    assert.equal(partial.overtime.byStatus.CONFIRMED_LEGAL, m(45));
    input.evidence.asOf = '2026-10-01T00:00:00+03:00';
    assert.equal(calc(input).overtime.byStatus.EXPIRED_UNVERIFIED, m(15));
    input.evidence.days[0].declarationsCompleteThrough = input.evidence.asOf;
    assert.equal(calc(input).overtime.byStatus.CONFIRMED_ILLEGAL, m(15));
});

test('special approval is interval-specific and independent from its submission', () => {
    const input = week([570]);
    const end = input.intervals[0].end;
    input.evidence = declarationEvidence(input, { usedSeconds: m(9000), approvals: [{
        start: end - m(30), end, verified: true, allowAnnualExcess: true, sourceRef: 'ministerial-decision'
    }] });
    const result = calc(input);
    assert.equal(result.overtime.byStatus.SPECIAL_APPROVAL, m(30));
    assert.equal(result.overtime.submittedSeconds, m(30));
    assert.equal(result.overtime.byStatus.CONFIRMED_LEGAL, 0);
});

test('seventh-day business rule applies at one second and never consumes annual capacity', () => {
    const input = week([0, 541], { roles: { 0: 'SEVENTH' } });
    input.days[0].terms = { ...input.days[0].terms, type: 'PARTIAL' };
    const first = range(DATES[0], '08:00', 1);
    input.intervals.unshift({ ...first, end: first.start + 1 });
    input.evidence = declarationEvidence(input, { usedSeconds: m(8999), declarations: false });
    input.evidence.declarations = input.intervals.slice(1).map(interval => ({
        ...interval, active: true, received: interval.start - 60, mode: 'PREDECLARED'
    }));
    const result = calc(input);
    assert.equal(result.overtime.byStatus.BUSINESS_RULE_ILLEGAL, 1);
    assert.equal(result.overtime.byStatus.CONFIRMED_LEGAL, m(1));
    assert.equal(result.intervals[0].reason, 'PAYROLL_SEVENTH_DAY_BUSINESS_RULE');
    assert.equal(result.intervals[0].statusReason, 'SEVENTH_DAY_LEGAL_BASIS_NOT_FULLY_CERTIFIED');
});

test('sixth over 480 minutes evaluates its special regime independently', () => {
    const input = regression30();
    input.intervals.at(-1).end = input.intervals.at(-1).start + m(481);
    input.days[6].sixthKind = 'EXCEPTIONAL';
    input.days[6].sixthEvidence = {
        operation: 'CONTINUOUS', declaredBeforeWork: true, restCompliant: true, reference: 'special-sixth'
    };
    const result = calc(input);
    assert.equal(result.knownCategorySeconds.SIXTH, m(480));
    const sixth = result.intervals.filter(x => x.date === DATES[6]);
    assert.equal(sixth[0].exceptionalStatus, 'EXCEPTIONAL_SIXTH_CONDITIONS_MET');
    assert.equal(sixth.at(-1).overtimeOrigin, 'SIXTH_DAY_EXCESS');
    assert.equal(sixth.at(-1).legalStatus, 'BUSINESS_RULE_ILLEGAL');
    assert.equal(sixth.at(-1).seconds, m(1));
    assert.equal(result.weeks[0].generalSeconds, m(2629));
});

const hotelDates = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'];

test('hotel temporary rule identifies Sunday or Saturday according to actual rest', () => {
    const first = week([480, 0, 480, 480, 480, 480, 475], {
        dates: hotelDates, terms: { regime: 'HOTEL' }, roles: { 1: 'REST', 5: 'REGULAR', 6: 'REST' }
    });
    const sunday = calc(first).intervals.find(x => x.category === 'SIXTH');
    assert.deepEqual([sunday.date, sunday.seconds, sunday.dayRule, sunday.hotelStatus],
        [hotelDates[6], m(475), 'PAYROLL_HOTEL_REST_DAY_SELECTION', 'OUTSIDE_SEASON']);
    const second = week([480, 480, 480, 480, 480, 460, 0], { dates: hotelDates, terms: { regime: 'HOTEL' } });
    const saturday = calc(second).intervals.find(x => x.category === 'SIXTH');
    assert.equal(saturday.date, hotelDates[5]);
    assert.equal(saturday.seconds, m(460));
});

test('a saved hotel Sunday uses six confirmed worked days and the eight-hour cutoff', () => {
    const input = week([480, 0, 480, 480, 480, 480, 494], {
        dates: hotelDates, terms: { regime: 'HOTEL' }, roles: { 1: 'REST', 6: 'SIXTH' }
    });
    const result = calc(input);
    const sunday = result.intervals.filter(span => span.date === hotelDates[6]);
    assert.equal(sunday.find(span => span.category === 'SIXTH').sixthKind, 'HOTEL');
    assert.equal(result.days.find(day => day.date === hotelDates[6]).categories.SIXTH, m(480));
    assert.equal(sunday.at(-1).seconds, m(14));
    assert.equal(sunday.at(-1).legalStatus, 'BUSINESS_RULE_ILLEGAL');
});

test('confirmed hotel rest moves the sixth day without merging its excess with the first eight hours', () => {
    const input = week([520, 509, 511, 0, 499, 502, 494], {
        dates: hotelDates, terms: { regime: 'HOTEL' }, roles: { 2: 'UNKNOWN', 3: 'REST', 5: 'REGULAR', 6: 'REGULAR' }
    });
    input.days[2].hotelWorkedDeclaredRest = true;
    const result = calc(input);
    const sunday = result.days.find(day => day.date === hotelDates[6]);
    const intervals = result.intervals.filter(interval => interval.date === sunday.date);
    assert.equal(sunday.categories.SIXTH, m(480));
    assert.equal(sunday.categories.OVERTIME, m(14));
    assert.equal(sunday.knownCategorySeconds.UNRESOLVED, 0);
    assert.ok(intervals.every(interval => interval.dayRole === 'SIXTH'));
    assert.equal(intervals.at(-1).overtimeOrigin, 'SIXTH_DAY_EXCESS');
    assert.equal(result.intervals.find(interval => interval.date === hotelDates[2]).dayRole, 'REGULAR');
});

for (const [hours, worked, day, start, status, variant] of [
    ['07:55', 475, 5, '08:00'], ['08:00', 480, 5, '08:00'],
    ['08:14', 494, 5, '08:00', 'CONFIRMED_LEGAL', 'DAY'],
    ['08:14 Sunday', 494, 6, '08:00', null, 'HOLIDAY'],
    ['08:15', 495, 6, '14:00', 'SPECIAL_APPROVAL', 'HOLIDAY_NIGHT'],
    ['09:30', 570, 5, '14:00', 'CONFIRMED_ILLEGAL', 'NIGHT']
]) {
    test('full five-day sixth day ' + hours, () => {
        const input = week([], { roles: { [day]: 'SIXTH' }, terms: { regime: 'HOTEL' } });
        const interval = range(DATES[day], start, worked);
        input.intervals = [interval];
        input.evidence = declarationEvidence(input, {
            ...(status === 'SPECIAL_APPROVAL' ? { usedSeconds: m(9000), approvals: [{
                ...interval, sourceRef: 'verified-annual-excess-approval', verified: true, allowAnnualExcess: true
            }] } : {}),
            ...(status === 'CONFIRMED_ILLEGAL' ? { rest: 'FAIL' } : {})
        });
        const result = calc(input);
        const tail = Math.max(0, worked - 480);
        assert.equal(result.categories.SIXTH, m(Math.min(worked, 480)));
        assert.equal(result.categories.OVERTIME, m(tail));
        assert.equal(result.categories.OVERWORK, 0);
        assert.equal(result.categories.SIXTH + result.categories.OVERTIME, result.actualSeconds);
        assert.equal(result.intervals.reduce((sum, part) => sum + part.seconds, 0), m(worked));
        if (tail) {
            assert.equal(result.overtime.byStatus.BUSINESS_RULE_ILLEGAL, m(tail));
            assert.equal(result.combinations.BUSINESS_RULE_ILLEGAL[variant], m(tail));
            assert.equal(result.overtime.byStatus.INSUFFICIENT_EVIDENCE, 0);
            assert.equal(result.overtime.submittableSeconds, 0);
            assert.ok(result.intervals.filter(x => x.category === 'OVERTIME').every(x => x.overtimeOrigin === 'SIXTH_DAY_EXCESS'));
        }
    });
}

test('sixth-day Search projects only the old certified tail with the same V2 overtime classifier', () => {
    const input = week([], { roles: { 6: 'SIXTH' }, terms: { regime: 'HOTEL' } });
    input.intervals = [range(DATES[6], '08:00', 494)];
    const classified = calc(input);
    const saved = { ...classified.days[6], ruleVersion: PREVIOUS_RULE_VERSION, intervals: classified.intervals.map(part => ({
        ...part, ...(part.category === 'OVERTIME' ? { category: 'UNRESOLVED', reason: 'SIXTH_DAY_EXCESS_REGIME_UNVERIFIED',
            possibleCategories: ['OVERTIME'] } : {})
    })) };
    const terms = new Map([[DATES[6], input.days[6].terms]]);
    const projected = projectSixthDayOvertime(saved, terms, {});
    assert.equal(projected.categories.SIXTH, m(480));
    assert.equal(projected.categories.OVERTIME, m(14));
    assert.equal(projected.combinations.BUSINESS_RULE_ILLEGAL.HOLIDAY, m(14));
    assert.equal(projected.combinations.INSUFFICIENT_EVIDENCE.HOLIDAY, 0);
    assert.equal(projected.actualSeconds, saved.actualSeconds);
    assert.deepEqual(projected.intervals[0], saved.intervals[0]);
    assert.equal(saved.intervals.at(-1).category, 'UNRESOLVED');
    assert.equal(projectSixthDayOvertime(saved, new Map([[DATES[6], { type: 'FULL', workdays: 6 }]]), {}), null);
});

test('full five-day on an assigned sixth day applies the business rule independently of declaration evidence', () => {
    const input = week([0, 0, 0, 0, 0, 494], { roles: { 5: 'SIXTH' }, terms: { regime: null } });
    input.evidence = declarationEvidence(input);
    const result = calc(input);
    assert.equal(result.categories.SIXTH, m(480));
    assert.equal(result.categories.OVERTIME, m(14));
    assert.equal(result.intervals.at(-1).statusReason, 'PAYROLL_SIXTH_DAY_EXCESS_120');
    assert.equal(result.overtime.knownByStatus.CONFIRMED_LEGAL, 0);
});

test('the sixth workday of an actual six-day contract keeps its regular overtime classification', () => {
    const input = week([0, 0, 0, 0, 0, 494], { workdays: 6 });
    input.evidence = declarationEvidence(input, { rest: 'FAIL' });
    const result = calc(input);
    assert.equal(result.categories.SIXTH, 0);
    assert.equal(result.overtime.byStatus.BUSINESS_RULE_ILLEGAL, 0);
    assert.equal(result.overtime.byStatus.CONFIRMED_ILLEGAL, m(14));
});

for (const [index, occupancy, expected] of [
    [2, 71, 'HOTEL_REST_WORK_CONDITIONS_MET'], [3, 71, 'HOTEL_REST_WORK_CONDITIONS_MET'],
    [4, 71, 'OUTSIDE_SEASON'], [3, 70, 'OCCUPANCY_NOT_ABOVE_70']
]) {
    test('hotel agreement on ' + hotelDates[index] + ' with ' + occupancy + '% occupancy', () => {
        const input = week(hotelDates.map((_, i) => i === index ? 475 : 0), {
            dates: hotelDates, terms: { regime: 'HOTEL' }, roles: { [index]: 'SIXTH' }
        });
        input.days[index].sixthKind = 'HOTEL';
        input.days[index].hotelEvidence = {
            applies: true, reference: 'collective-agreement', consent: true, occupancyPercent: occupancy
        };
        const result = calc(input);
        assert.equal(result.categories.SIXTH, m(475));
        assert.equal(result.intervals[0].hotelStatus, expected);
    });
}

for (const [workdays, comparable, actual, extra] of [[5, 480, 541, 240], [6, 400, 481, 160]]) {
    test('part-time overtime uses the evidenced comparator of ' + comparable + ' minutes', () => {
        const result = calc(week([actual], {
            workdays, terms: { type: 'PARTIAL', agreedSeconds: m(240), comparableSeconds: m(comparable) }
        }));
        assert.equal(result.categories.ADDITIONAL, m(extra));
        assert.equal(result.categories.REGULAR, m(240));
        assert.equal(result.overtime.dailySeconds, m(1));
        assert.equal(result.categories.CONTRACT_EXCESS, m(60 + (workdays === 6 ? 20 : 0)));
    });
}

test('rotational candidate rule classifies 70 minutes separately from legal confirmation', () => {
    const result = calc(week([480, 0, 480, 0, 550], {
        roles: { 1: 'REST', 3: 'REST' },
        terms: { type: 'ROTATIONAL', agreedSeconds: m(480), comparableSeconds: m(480) }
    }));
    assert.equal(result.categories.REGULAR, m(1440));
    assert.equal(result.overtime.durationSeconds, m(70));
    assert.equal(result.overtime.byStatus.INSUFFICIENT_EVIDENCE, m(70));
    assert.equal(result.intervals.find(x => x.category === 'OVERTIME').interpretation, 'LITERAL_INTERPRETATION_UNCERTIFIED');
});

test('unverified intermittent employment keeps actual time and affected category bounds', () => {
    const result = calc(week([240], { terms: { type: 'INTERMITTENT' } }));
    assert.equal(result.actualSeconds, m(240));
    assert.equal(result.categories.REGULAR, null);
    assert.equal(result.categories.ADDITIONAL, null);
    assert.equal(result.intervals[0].reason, 'EMPLOYMENT_TERMS_UNVERIFIED');
});

const OCTOBER_WEEK = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'];
const DST_WEEK = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'];

function combinedFixture(overtime, annualUsed) {
    const input = week([], {
        dates: OCTOBER_WEEK, roles: { 3: 'REST', 4: 'REGULAR', 6: 'REGULAR' },
        holidays: ['2026-10-28']
    });
    input.intervals = [
        range(OCTOBER_WEEK[0], overtime ? '03:00' : '04:00', overtime ? 542 : 482, '+02:00'),
        range(OCTOBER_WEEK[1], '08:00', 480, '+02:00'),
        range(OCTOBER_WEEK[2], overtime ? '03:00' : '04:00', overtime ? 542 : 482, '+02:00'),
        range(OCTOBER_WEEK[4], overtime ? '13:00' : '14:00', overtime ? 542 : 482, '+02:00'),
        range(OCTOBER_WEEK[6], overtime ? '13:00' : '14:00', overtime ? 542 : 482, '+02:00')
    ];
    if (overtime) {
        input.evidence = declarationEvidence(input, { usedSeconds: m(annualUsed), declarations: false });
        input.evidence.annual[0].before = input.from + 'T00:00:00+02:00';
        input.evidence.declarations = input.intervals.map(interval => ({
            ...interval, active: true, received: interval.start - 60, mode: 'PREDECLARED'
        }));
    }
    return input;
}

for (const [status, overtime, annualUsed] of [
    ['OVERWORK', false, 0], ['CONFIRMED_LEGAL', true, 0], ['CONFIRMED_ILLEGAL', true, 9000]
]) {
    test(status + ' has four exact two-minute combinations totaling eight minutes', () => {
        const input = combinedFixture(overtime, annualUsed);
        const result = calc(input);
        assert.deepEqual(result.combinations[status], { DAY: 120, NIGHT: 120, HOLIDAY: 120, HOLIDAY_NIGHT: 120 });
        assert.equal(Object.values(result.combinations[status]).reduce((sum, seconds) => sum + seconds, 0), 480);
        assert.equal(result.intervals.reduce((sum, part) => sum + part.seconds, 0), result.actualSeconds);
        assert.equal(result.actualSeconds, input.intervals.reduce((sum, part) => sum + part.end - part.start, 0));
        assert.ok(result.premiums.nightSeconds > 0 && result.premiums.sundaySeconds > 0 &&
            result.premiums.holidaySeconds > 0);
        assert.ok(result.intervals.every((part, i, all) => i === 0 || all[i - 1].end <= part.start));
    });
}

test('documented 06:00 and 07:00 Sunday boundaries also include Monday early hours', () => {
    const input = {
        from: DST_WEEK[6], through: OCTOBER_WEEK[0], workDayBasis: 'CALENDAR',
        intervals: [range(DST_WEEK[6], '05:00', 180, '+02:00'), range(OCTOBER_WEEK[0], '05:00', 180, '+02:00')],
        days: [DST_WEEK[6], OCTOBER_WEEK[0]].map(date => ({
            date, coverage: 'CERTIFIED', role: 'REGULAR', terms: { regime: 'GENERAL', type: 'FULL', workdays: 5 }
        }))
    };
    assert.deepEqual(calc(input).days.map(day => day.premiums.sundaySeconds), [m(180), 0]);
    input.sundayRule = { startHour: 6, continuousShiftTeams: true, verified: true, reference: 'rotation-6' };
    assert.deepEqual(calc(input).days.map(day => day.premiums.sundaySeconds), [m(120), m(60)]);
    input.sundayRule = { ...input.sundayRule, startHour: 7 };
    assert.deepEqual(calc(input).days.map(day => day.premiums.sundaySeconds), [m(60), m(120)]);
    input.sundayRule = { ...input.sundayRule, verified: false };
    assert.throws(() => calc(input), { code: 'UNVERIFIED_SPECIAL_SUNDAY_RULE' });
});

test('the October clock rollback preserves elapsed seconds and rejects an ambiguous local-only timestamp', () => {
    const input = week([], { dates: DST_WEEK, roles: { 6: 'REGULAR' } });
    input.intervals = [{
        start: '2026-10-25T02:00:00+03:00', end: '2026-10-25T05:00:00+02:00', sourceRef: 'dst-span'
    }];
    const result = calc(input);
    assert.equal(result.actualSeconds, m(240));
    assert.deepEqual(result.premiums, { nightSeconds: m(240), sundaySeconds: m(240), holidaySeconds: 0 });
    input.intervals[0].start = '2026-10-25T03:10:00';
    assert.throws(() => calc(input), { code: 'EXACT_TIMESTAMP_REQUIRED' });
    input.intervals[0].start = '2026-10-25T03:10:00+03:00';
    input.intervals[0].end = '2026-10-25T03:50:00+02:00';
    assert.equal(calc(input).actualSeconds, m(100));
    input.intervals[0].start = '2026-10-25T03:10:00+02:00';
    assert.equal(calc(input).actualSeconds, m(40));
});

test('calendar day and month are split while an evidenced working-day anchor remains common', () => {
    const dates = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'];
    const input = week([], { dates });
    input.intervals = [range('2026-09-30', '22:00', 240, '+03:00', { workDate: dates[2] })];
    const result = calc(input);
    assert.deepEqual(result.months.map(month => [month.month, month.actualSeconds, month.premiums.nightSeconds]),
        [['2026-09', m(120), m(120)], ['2026-10', m(120), m(120)]]);
    assert.deepEqual(result.intervals.map(part => [part.date, part.workDate, part.seconds]),
        [[dates[2], dates[2], m(120)], [dates[3], dates[2], m(120)]]);
    input.intervals = [range('2026-09-30', '17:00', 541, '+03:00', { workDate: dates[2] })];
    assert.equal(calc(input).days[3].overtime.dailySeconds, m(1));
    delete input.intervals[0].workDate;
    delete input.workDayBasis;
    input.breaks = [range('2026-10-01', '00:00', 20, '+03:00')];
    input.intervals[0].end += m(30);
    assert.ok(calc(input).intervals.every(part => part.reason === 'WORK_DAY_IDENTITY_UNVERIFIED'));
});

test('Sunday-Monday calendar cut precedes the weekly counters', () => {
    const input = {
        ...week([], { dates: DST_WEEK, roles: { 6: 'REGULAR' } }),
        through: OCTOBER_WEEK[0],
        intervals: [range(DST_WEEK[6], '22:00', 240, '+02:00', { workDate: DST_WEEK[6] })]
    };
    input.days.push({ ...input.days[0], date: input.through });
    const result = calc(input);
    assert.deepEqual(result.weeks.map(x => x.knownGeneralSeconds), [m(120), m(120)]);
    assert.equal(result.weeks[1].generalSeconds, null);
    assert.deepEqual(result.intervals.map(x => [x.week, x.seconds]), [[DST_WEEK[0], m(120)], [OCTOBER_WEEK[0], m(120)]]);
});

test('split work and a sourced interruption conserve the exact durations', () => {
    const input = week([]);
    input.intervals = [range(DATES[0], '09:00', 240), range(DATES[0], '16:00', 240)];
    assert.equal(calc(input).actualSeconds, m(480));
    input.intervals = [range(DATES[0], '08:00', 510)];
    input.breaks = [range(DATES[0], '12:00', 30)];
    input.days[0].recognizedSeconds = m(481);
    input.days[0].payableSeconds = m(482);
    input.days[0].declaredSeconds = m(483);
    const result = calc(input);
    assert.equal(result.actualSeconds, m(480));
    assert.deepEqual(result.intervals.map(x => x.seconds), [m(240), m(240)]);
    assert.deepEqual([result.days[0].recognizedSeconds, result.days[0].payableSeconds, result.days[0].declaredSeconds,
        result.days[0].contractualSeconds], [m(481), m(482), m(483), m(480)]);
});

test('a mixed week keeps actual time and never selects a single weekly regime', () => {
    const input = week([480, 480, 480, 400, 400, 400], { roles: { 5: 'REGULAR' } });
    for (const day of input.days.slice(3)) day.terms.workdays = 6;
    const result = calc(input);
    assert.equal(result.actualSeconds, m(2640));
    assert.equal(result.overtime.knownDailySeconds, 0);
    assert.equal(result.weeks[0].status, 'PENDING');
    assert.ok(result.weeks[0].reasons.includes('MIXED_WEEKLY_TERMS'));
});

test('hire, exit, worked zero and holiday credit are separate facts', () => {
    const input = week([0, 0, 480, 0, 0]);
    for (const i of [0, 1, 5, 6]) input.days[i].coverage = 'OUTSIDE';
    input.days[3].recognizedSeconds = 0;
    input.days[4].payableSeconds = m(480);
    const result = calc(input);
    assert.equal(result.actualSeconds, m(480));
    assert.equal(result.days[3].actualSeconds, 0);
    assert.equal(result.days[3].recognizedSeconds, 0);
    assert.equal(result.days[4].actualSeconds, 0);
    assert.equal(result.days[4].payableSeconds, m(480));
    assert.equal(result.weeks[0].status, 'DETERMINED');
});

test('an unfinished week exposes known daily overtime and unknown weekly results', () => {
    const input = week([542, 480, 480]);
    input.days = input.days.slice(0, 3);
    const result = calc(input);
    assert.equal(result.actualSeconds, null);
    assert.equal(result.knownActualSeconds, m(1502));
    assert.equal(result.weeks[0].knownCategorySeconds.OVERTIME, m(2));
    assert.equal(result.weeks[0].categories.OVERWORK, null);
    assert.deepEqual(result.weeks[0].missingDates, DATES.slice(3));
    assert.equal(result.days[0].overtime.dailySeconds, m(2));
});

test('certified arrangement classifies accrued work separately', () => {
    const input = week([600, 360, 480, 480, 480], { terms: { regime: 'ARRANGEMENT' } });
    for (const [i, day] of input.days.entries()) {
        day.terms.arrangement = { verified: true, reference: 'arrangement', authorizedWorkSeconds: m(i === 0 ? 600 : 480) };
    }
    const result = calc(input);
    assert.equal(result.actualSeconds, m(2400));
    assert.equal(result.categories.REGULAR, m(2280));
    assert.equal(result.categories.ARRANGED, m(120));
    assert.equal(result.categories.OVERTIME, 0);
    delete input.days[0].terms.arrangement;
    const pending = calc(input);
    assert.equal(pending.actualSeconds, m(2400));
    assert.equal(pending.categories.ARRANGED, null);
});

test('an open retrospective window does not turn an early invalid covering declaration into a final violation', () => {
    const input = week([600]);
    input.evidence = declarationEvidence(input, { mode: 'RETROSPECTIVE' });
    input.evidence.declarations[0].received = input.intervals[0].start;
    input.evidence.days[0].declarationsCompleteThrough = input.evidence.asOf;
    const result = calc(input);
    assert.equal(result.overtime.byStatus.AWAITING_DECLARATION, m(60));
    assert.equal(result.overtime.finalIllegalSeconds, null);
    assert.equal(result.overtime.submittableSeconds, 0);
});

test('an absent historical day after an annual checkpoint prevents premature legal confirmation', () => {
    const input = week([0, 540], { terms: { type: 'ROTATIONAL', agreedSeconds: m(480), comparableSeconds: m(480) } });
    input.days[0].coverage = 'UNKNOWN';
    input.evidence = declarationEvidence(input);
    const result = calc(input);
    assert.equal(result.days[1].overtime.knownByStatus.INSUFFICIENT_EVIDENCE, m(60));
    assert.equal(result.intervals.find(x => x.category === 'OVERTIME').statusReason, 'ANNUAL_OVERTIME_BALANCE_UNVERIFIED');
});

test('invalid intervals, overlaps, duplicate days and rounded sources fail explicitly', () => {
    const input = week([480]);
    const [original] = input.intervals;
    assert.throws(() => calc({ ...input, intervals: [original, { ...original, sourceRef: 'duplicate' }] }),
        { code: 'OVERLAPPING_INTERVALS' });
    assert.throws(() => calc({ ...input, intervals: [original, { ...original, start: original.end - 10, end: original.end + 1 }] }),
        { code: 'OVERLAPPING_INTERVALS' });
    assert.throws(() => calc({ ...input, intervals: [{ ...original, end: original.start }] }), { code: 'INVALID_INTERVAL' });
    assert.throws(() => calc({ ...input, intervals: [{ ...original, precision: 'ROUNDED_HOURS' }] }),
        { code: 'UNCERTIFIED_WORK_INTERVAL' });
    assert.throws(() => calc({ ...input, days: [...input.days, input.days[0]] }), { code: 'DUPLICATE_DAY' });
    assert.throws(() => calc({ ...input, breaks: [range(DATES[0], '07:55', 15)] }), { code: 'BREAK_OUTSIDE_PRESENCE' });
    assert.equal(calc({ ...input, intervals: [original, { ...original, start: original.end, end: original.end + 1 }] })
        .actualSeconds, m(480) + 1);
});

function deepFreeze(value) {
    if (value && typeof value === 'object') {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

test('same evidence and rule version give the same result and input is immutable', () => {
    const input = regression30();
    const before = structuredClone(input);
    deepFreeze(input);
    const first = calc(input);
    assert.equal(first.ruleVersion, RULE_VERSION);
    assert.deepEqual(calc(input), first);
    assert.deepEqual(input, before);
});

test('the entire core computes inside a sandbox with only its two local dependencies', () => {
    const filenames = [
        'employmentTimeCalculationService', 'employmentTimeIntervals', 'employmentTimeOvertimeEvidence'
    ];
    const sources = new Map(filenames.map(name => [name, fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8')]));
    const deny = () => { throw Error('External I/O attempted'); };
    const sandbox = vm.createContext({ fetch: deny, XMLHttpRequest: deny, WebSocket: deny, process: undefined },
        { codeGeneration: { strings: false, wasm: false } });
    const loaded = new Map();
    function load(name) {
        if (!sources.has(name)) throw Error('Unexpected dependency ' + name);
        if (!loaded.has(name)) {
            const module = { exports: {} };
            vm.runInContext('(function(require, module) {\n' + sources.get(name) + '\n})', sandbox)(specifier => {
                if (!['./employmentTimeIntervals', './employmentTimeOvertimeEvidence'].includes(specifier)) return deny();
                return load(specifier.slice(2));
            }, module);
            loaded.set(name, module.exports);
        }
        return loaded.get(name);
    }
    const result = load(filenames[0]).calculateEmploymentTime(regression30());
    assert.equal(result.actualSeconds, m(3104));
    assert.equal(result.overtime.dailySeconds, m(98));
    assert.deepEqual([...loaded.keys()].sort(), [...filenames].sort());
});

test('agreed working-day anchor and calendar week allow a definite weekly-only tail', () => {
    const input = {
        ...week([540, 540, 540, 540, 540], { dates: OCTOBER_WEEK }),
        from: DST_WEEK[6]
    };
    input.days.unshift({ ...input.days[0], date: input.from });
    input.intervals.unshift(range(input.from, '22:00', 240, '+02:00', { workDate: input.from }));
    const result = calc(input);
    const following = result.weeks.find(x => x.week === OCTOBER_WEEK[0]);
    assert.equal(following.generalSeconds, m(2820));
    assert.equal(following.overtime.dailySeconds, 0);
    assert.equal(following.overtime.durationSeconds, m(120));
    assert.equal(result.intervals.filter(x => x.overtimeOrigin === 'WEEKLY')
        .reduce((sum, part) => sum + part.seconds, 0), m(120));
});

test('a calendar holiday worked as a contractual day remains in the weekly counter', () => {
    const result = calc(week([480, 480, 481, 480, 480], { holidays: [DATES[2]] }));
    assert.equal(result.weeks[0].generalSeconds, m(2401));
    assert.equal(result.categories.OVERWORK, m(1));
    assert.equal(result.combinations.OVERWORK.HOLIDAY, m(1));
});

test('declared breaks cannot manufacture two working days at midnight', () => {
    const input = week([], { dates: DST_WEEK });
    input.intervals = [range(DST_WEEK[4], '18:00', 600)];
    input.breaks = [range(DST_WEEK[4], '23:50', 20)];
    delete input.workDayBasis;
    const result = calc(input);
    assert.equal(result.actualSeconds, m(580));
    assert.ok(result.intervals.every(x => x.workDate === null && x.reason === 'WORK_DAY_IDENTITY_UNVERIFIED'));
});

test('a hotel averaging rule requires a verified reference window and weekly average', () => {
    const input = week([540], { terms: { regime: 'HOTEL', hotelAveraging: true } });
    input.days[0].terms.arrangement = {
        reference: 'hotel-average', verified: true, authorizedWorkSeconds: m(540),
        referenceWeeks: 8, averageWeeklySeconds: m(2400)
    };
    assert.equal(calc(input).categories.ARRANGED, m(60));
    input.days[0].terms.arrangement.referenceWeeks = 9;
    assert.equal(calc(input).intervals[0].reason, 'ARRANGEMENT_EVIDENCE_UNVERIFIED');
});

test('two separated overtime intervals stay separated and duplicate protocol revisions do not merge them', () => {
    const input = week([]);
    const regular = range(DATES[0], '08:00', 540);
    const first = range(DATES[0], '18:00', 45);
    const second = range(DATES[0], '20:00', 45);
    input.intervals = [regular, first, second];
    input.evidence = declarationEvidence(input, { mode: 'RETROSPECTIVE', declarations: false });
    input.evidence.declarations = [
        { ...first, mode: 'RETROSPECTIVE', received: second.end + 1, active: false, sourceRef: 'cancelled' },
        { ...first, mode: 'RETROSPECTIVE', received: second.end + 2, active: true, sourceRef: 'replacement' }
    ];
    const result = calc(input);
    const overtime = result.intervals.filter(x => x.category === 'OVERTIME');
    assert.deepEqual(overtime.map(x => [x.start, x.end]), [[first.start, first.end], [second.start, second.end]]);
    assert.equal(result.overtime.durationSeconds, m(90));
    assert.equal(result.overtime.submittedSeconds, m(45));
    assert.equal(result.overtime.submittableSeconds, m(45));
});

const NOVEMBER_WEEK = Array.from({ length: 7 }, (_, index) => '2026-11-' + String(index + 2).padStart(2, '0'));

function shortenedWeek({ workdays = 5, agreed = 480, actual = 510, boundary = 'hire', start = '08:00', holiday = false,
    dates = NOVEMBER_WEEK } = {}) {
    const index = boundary === 'hire' ? 1 : 0;
    const input = week(dates.map((_, day) => day === index ? actual : 0), {
        workdays, dates, terms: { agreedSeconds: agreed === null ? undefined : m(agreed) }, offset: '+02:00'
    });
    const outside = boundary === 'hire' ? [0] : boundary === 'departure' ? [5, 6] : [];
    input.days.forEach((day, i) => {
        if (outside.includes(i)) Object.assign(day, { coverage: 'OUTSIDE', verifiedContractOutside: true });
        else day.contractExcessWeek = outside.length > 0;
    });
    input.intervals = [range(dates[index], start, actual, '+02:00')];
    if (holiday) input.holidays = [dates[index]];
    return input;
}

for (const [workdays, agreed, actual, excess, overtime] of [
    [5, 480, 510, 30, 0], [5, 480, 540, 60, 0], [5, 480, 565, 60, 25],
    [6, 400, 450, 50, 0], [6, 400, 510, 80, 30], [5, 450, 510, 60, 0]
]) test('B.1 classifies a documented shortened week: ' + [workdays, agreed, actual].join('/'), () => {
    const result = calc(shortenedWeek({ workdays, agreed, actual }));
    expectTotals(result, actual, agreed, 0, overtime);
    assert.equal(result.categories.CONTRACT_EXCESS, m(excess));
});

for (const [start, holiday, variant] of [
    ['08:00', false, 'DAY'], ['14:00', false, 'NIGHT'],
    ['08:00', true, 'HOLIDAY'], ['14:00', true, 'HOLIDAY_NIGHT']
]) test('B.1 departure week and exclusive ' + variant, () => {
    const result = calc(shortenedWeek({ boundary: 'departure', start, holiday }));
    assert.deepEqual(result.combinations.CONTRACT_EXCESS, Object.fromEntries(
        ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'].map(name => [name, name === variant ? m(30) : 0])));
});

test('B.1 a full relationship with leave, sickness or absence does not qualify', () => {
    const input = shortenedWeek({ boundary: 'none' });
    Object.assign(input.days[1], { annualLeave: true });
    Object.assign(input.days[2], { sickness: true });
    Object.assign(input.days[3], { absence: true });
    const result = calc(input);
    expectTotals(result, 510, 480, 0, 0);
    assert.equal(result.categories.CONTRACT_EXCESS, m(30));
    assert.deepEqual(result.combinations.CONTRACT_EXCESS, { DAY: 0, NIGHT: 0, HOLIDAY: 0, HOLIDAY_NIGHT: 0 });
});

for (const [workdays, agreed, actual] of [[5, 480, 510], [6, 400, 450]]) {
    test('B.2β preserves the internal band and stores zero for a confirmed ' + workdays + '-day full week', () => {
        const input = shortenedWeek({ workdays, agreed, actual, boundary: 'none' });
        input.days[0].payableSeconds = m(actual);
        const result = calc(input);
        const day = result.days[0];
        const { projectEmploymentOvertime } = require('./employmentTimeResultProjection');
        const projection = projectEmploymentOvertime({ ...day, intervals: result.intervals });
        expectTotals(result, actual, agreed, 0, 0);
        assert.equal(day.categories.CONTRACT_EXCESS, m(actual - agreed));
        assert.equal(day.payableSeconds, m(actual));
        assert.deepEqual(Object.values(day.combinations.CONTRACT_EXCESS), [0, 0, 0, 0]);
        assert.deepEqual(Object.entries(projection).filter(([field]) => field.startsWith('ores_ypervasis_'))
            .map(([, value]) => value), [0, 0, 0, 0]);
    });
}

test('B.2β unverified eligibility leaves only the potentially affected storage bucket unknown', () => {
    const input = shortenedWeek({ boundary: 'none' });
    for (const day of input.days) delete day.contractExcessWeek;
    const result = calc(input);
    assert.equal(result.days[0].categories.CONTRACT_EXCESS, m(30));
    assert.deepEqual(result.days[0].combinations.CONTRACT_EXCESS, { DAY: null, NIGHT: 0, HOLIDAY: 0, HOLIDAY_NIGHT: 0 });
    assert.equal(result.intervals.find(interval => interval.category === 'CONTRACT_EXCESS').contractExcessRule,
        'ELIGIBILITY_UNVERIFIED');
});

test('B.1 weekly overwork takes precedence without duplicating the daily band', () => {
    const input = shortenedWeek();
    input.days[5].role = 'REGULAR';
    input.intervals = NOVEMBER_WEEK.slice(1, 6).map(date => range(date, '08:00', 510, '+02:00'));
    const result = calc(input);
    expectTotals(result, 2550, 2400, 150, 0);
    assert.equal(result.categories.CONTRACT_EXCESS, 0);
});

test('B.1 preserves the pre-November calculation and uses frozen days only as evidence', () => {
    const previous = calc(shortenedWeek({ dates: OCTOBER_WEEK }));
    assert.equal(previous.days[1].categories.CONTRACT_EXCESS, m(30));
    assert.equal(previous.days[1].combinations.CONTRACT_EXCESS, undefined);
    const current = shortenedWeek({ dates: OCTOBER_WEEK, boundary: 'departure' });
    for (const day of current.days.slice(0, 5)) Object.assign(day, { role: 'REST',
        frozenContext: { actualSeconds: 0, dailyOvertime: 0, overworkSeconds: 0 } });
    current.days[5] = { date: OCTOBER_WEEK[5], coverage: 'CERTIFIED', role: 'REGULAR',
        frozenContext: { actualSeconds: m(480), dailyOvertime: 0, overworkSeconds: 0 } };
    current.days[6] = { date: OCTOBER_WEEK[6], coverage: 'CERTIFIED', role: 'REGULAR', terms: current.days[0].terms,
        contractExcessWeek: true };
    current.intervals = [range(OCTOBER_WEEK[6], '08:00', 510, '+02:00')];
    const result = calc(current);
    assert.equal(result.weeks[0].generalSeconds, m(990));
    assert.equal(result.days[6].categories.CONTRACT_EXCESS, m(30));
    assert.ok(result.intervals.every(span => span.date === OCTOBER_WEEK[6]));
});

test('B.1 missing contractual evidence remains unknown and preserves documented daily overtime', () => {
    const result = calc(shortenedWeek({ agreed: null, actual: 565 }));
    assert.equal(result.days[1].contractualSeconds, null);
    assert.equal(result.days[1].categories.CONTRACT_EXCESS, null);
    assert.equal(result.days[1].overtime.dailySeconds, m(25));
});


test('B.2β an internal regular-time assumption cannot certify a zero for the new rule', () => {
    const input = shortenedWeek({ agreed: null, actual: 450, boundary: 'none' });
    for (const day of input.days) delete day.contractExcessWeek;
    const result = calc(input);
    assert.equal(result.days[0].categories.REGULAR, m(450));
    assert.equal(result.days[0].categories.CONTRACT_EXCESS, 0);
    assert.equal(result.days[0].combinations.CONTRACT_EXCESS.DAY, null);
});
