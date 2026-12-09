'use strict';

const assert = require('node:assert/strict');
const {
    applySequentialPresentation,
    buildStage1NoClassificationPreviewItems,
    buildWeeklyHrLifecycleProjection,
    buildFinalizedWeeklyHrLifecyclePresentation,
    resolveStage3ActionableDates,
    stage3FingerprintResolvedDates
} = require('./apasxoliseisWeeklyHrLifecycleProjectionService');
const { buildEmploymentPeriodFrozenSnapshot } = require(
    './apasxoliseisPeriodFrozenSnapshotService');
const { deriveStage1PeriodSlice, buildStage1PeriodSliceFingerprints } = require(
    './apasxoliseisStage1PeriodSliceService');
const {
    analyzeWeeklySixthSeventhDay
} = require('./apasxoliseisWeeklySixthSeventhDayPolicyService');
const {
    buildStage1Fingerprint
} = require('./apasxoliseisStage1FingerprintService');
const { buildStage3InputFingerprint } = require('./apasxoliseisStage3FingerprintService');

const profile = { hmeres_ergasias_ebdomadas: 5, typos_ebdomadas: '5ΗΜΕΡΗ', typos_apasxolhshs: '0',
    pososto_prosayxhshs_6hs_hmeras: 40, pragmatikoOromisthio: 10 };

function week(kodikos = '0004', start = '2026-06-15') {
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(`${start}T00:00:00.000Z`);
        date.setUTCDate(date.getUTCDate() + index);
        return { _id: `${kodikos}-${index}`, team: 'THA', company_kod: 'company',
            ypokatasthma: '0000', kodikos, hmeromhnia: date.toISOString().slice(0, 10),
            kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ',
            ores_ergasias: 8, ores_ergasias_apologistika: 8,
            cards_ores_ergasias: 8, cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00',
            apo_ora_01: '09:00', eos_ora_01: '17:00', repo: false,
            repo_apologistika: false, adeia_apologistika: false,
            astheneia_apologistika: false, apousia_apologistika: false,
            kathgoria_adeias_apologistika: '' };
    });
}

function possibleLeave(row) {
    return { ...row, cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
        ores_ergasias_apologistika: 0, kathgoria_ergasias_apologistika: '',
        kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' };
}

for (const authoritativeCategory of ['ΑΝ', 'ΜΕ']) {
    const rawRows = week(`raw-${authoritativeCategory}`);
    rawRows[1] = { ...rawRows[1], kathgoria_ergasias: authoritativeCategory };
    const enrichedRows = rawRows.map((row) => ({ ...row }));
    enrichedRows[1].kathgoria_ergasias_original = authoritativeCategory;
    enrichedRows[1].kathgoria_ergasias = 'ΕΡΓ';
    const rawFingerprint = buildStage1Fingerprint(rawRows).fingerprint;
    const enrichedFingerprint = buildStage1Fingerprint(enrichedRows).fingerprint;
    const lifecycle = buildWeeklyHrLifecycleProjection({
        weekRows: enrichedRows,
        effectiveProfile: profile,
        persistedStage1State: {
            status: 'COMPLETED',
            completion_fingerprint: rawFingerprint,
            effective_fingerprint: rawFingerprint
        }
    });
    assert.notEqual(enrichedFingerprint, rawFingerprint);
    assert.equal(enrichedRows[1].kathgoria_ergasias, 'ΕΡΓ');
    assert.equal(lifecycle.stages.stage1.current_fingerprint, rawFingerprint);
    assert.equal(lifecycle.stages.stage1.business_status, 'COMPLETED');
}

// A preview for an absent or incompatible decision must never clear HR.
const unresolvedRestWeek = week('canonical-guard');
for (const row of unresolvedRestWeek.slice(5)) Object.assign(row, { kathgoria_ergasias: 'ΑΝ', repo: true });
for (const applicability of ['NOT_FOUND', 'STALE', 'CONFLICT']) {
    const guarded = buildWeeklyHrLifecycleProjection({ weekRows: unresolvedRestWeek,
        effectiveProfile: profile,
        canonicalDecisionResolution: { applicability, analysis: { status: 'READY', reasons: [] } } });
    assert.equal(guarded.stages.stage4.business_status, 'BLOCKED');
    assert.ok(guarded.stages.stage4.blockers.includes('WORKED_DECLARED_REPO_DAYS_REQUIRE_HR_CLASSIFICATION'));
}

const employee0004 = week('0004');
Object.assign(employee0004[2], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, cards_ores_ergasias: 419 / 60,
    cards_apo_ora_01: '15:41', cards_eos_ora_01: '22:40',
    ores_ergasias_apologistika: 6.48 });
Object.assign(employee0004[6], { cards_ores_ergasias: 437 / 60,
    cards_apo_ora_01: '15:40', cards_eos_ora_01: '22:57',
    ores_ergasias_apologistika: 6.78 });
const direct0004 = analyzeWeeklySixthSeventhDay({ weekRows: employee0004,
    effectiveProfile: profile });
const lifecycle0004 = buildWeeklyHrLifecycleProjection({ weekRows: employee0004,
    effectiveProfile: profile });
assert.equal(lifecycle0004.stages.stage1.business_status, 'COMPLETED');
assert.equal(lifecycle0004.stages.stage1.persisted_status, 'OPEN');
assert.equal(lifecycle0004.stages.stage1.persistence_state, 'NO_STATE');
assert.equal(lifecycle0004.stages.stage1.pending_count, 0);
assert.equal(lifecycle0004.stages.stage2.business_status, 'COMPLETED');
assert.equal(lifecycle0004.stages.stage2.pending_count, 0);
assert.equal(lifecycle0004.stages.stage2.stage2_applicability, 'NOT_APPLICABLE');
assert.deepEqual(lifecycle0004.stages.stage4.final_weekly_analysis, direct0004);

const employee0001 = week('0001');
employee0001[1] = possibleLeave(employee0001[1]);
const lifecycle0001 = buildWeeklyHrLifecycleProjection({ weekRows: employee0001,
    effectiveProfile: profile });
assert.equal(lifecycle0001.stages.stage1.business_status, 'OPEN');
assert.equal(lifecycle0001.stages.stage1.presentation_status, 'ACTIVE');
assert.deepEqual(lifecycle0001.stages.stage1.pending_dates, ['2026-06-16']);
for (const key of ['stage2', 'stage3']) {
    assert.equal(lifecycle0001.stages[key].presentation_status, 'ACTIVE');
    assert.equal(lifecycle0001.stages[key].enabled, true);
}
assert.equal(lifecycle0001.stages.stage4.presentation_status, 'LOCKED');
const lifecycle0001WithIncompleteStage2 = buildWeeklyHrLifecycleProjection({
    weekRows: employee0001, effectiveProfile: profile,
    stage2StateDiagnostic: 'INCOMPLETE_EMPLOYEE_WEEK'
});
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage1.business_status, 'OPEN');
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage1.presentation_status, 'ACTIVE');
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage2.business_status, 'BLOCKED');
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage2.presentation_status, 'BLOCKED');
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage2.stage2_applicability,
    'NOT_APPLICABLE');
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage2.pending_count, 1);
assert.deepEqual(lifecycle0001WithIncompleteStage2.stages.stage2.pending_reasons,
    ['INCOMPLETE_EMPLOYEE_WEEK']);
assert.deepEqual(lifecycle0001WithIncompleteStage2.stages.stage2.blockers,
    ['INCOMPLETE_EMPLOYEE_WEEK']);
assert.equal(lifecycle0001WithIncompleteStage2.stages.stage4.analysis_presentation_status,
    'PROVISIONAL');

const employee0009 = week('0009');
employee0009[1] = possibleLeave(employee0009[1]);
Object.assign(employee0009[4], { cards_apo_ora_01: '09:00', cards_eos_ora_01: '',
    cards_ores_ergasias: 0, ores_ergasias_apologistika: 0 });
const lifecycle0009 = buildWeeklyHrLifecycleProjection({ weekRows: employee0009,
    effectiveProfile: profile });
assert.equal(lifecycle0009.stages.stage1.business_status, 'BLOCKED');
assert.equal(lifecycle0009.stages.stage1.presentation_status, 'BLOCKED');
assert.equal(lifecycle0009.stages.stage4.analysis_presentation_status, 'PROVISIONAL');
assert.equal(lifecycle0009.stages.stage4.upstream_stages_completed, false);
assert.ok(lifecycle0009.stages.stage1.pending_reasons.includes(
    'POSSIBLE_LEAVE_REQUIRES_HR_CLASSIFICATION'));
assert.ok(lifecycle0009.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));

const employee0012 = week('0012');
Object.assign(employee0012[6], { cards_apo_ora_01: '09:00', cards_eos_ora_01: '',
    cards_ores_ergasias: 0, ores_ergasias_apologistika: 0 });
const lifecycle0012 = buildWeeklyHrLifecycleProjection({ weekRows: employee0012,
    effectiveProfile: profile });
assert.equal(lifecycle0012.stages.stage1.business_status, 'BLOCKED');
assert.equal(lifecycle0012.stages.stage4.presentation_status, 'LOCKED');
assert.equal(lifecycle0012.stages.stage4.pending_count, 0);
assert.equal(lifecycle0012.stages.stage4.diagnostic_pending_count, 1);
assert.ok(lifecycle0012.stages.stage4.final_weekly_analysis.reasons.includes(
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION'));

const genuineStage4Blocked = buildWeeklyHrLifecycleProjection({
    weekRows: week('stage4-blocked'),
    effectiveProfile: { ...profile, pososto_prosayxhshs_6hs_hmeras: null }
});
assert.equal(genuineStage4Blocked.stages.stage4.business_status, 'BLOCKED');
assert.equal(genuineStage4Blocked.stages.stage4.presentation_status, 'BLOCKED');
assert.equal(genuineStage4Blocked.stages.stage4.pending_count, 1);

assert.equal(lifecycle0004.stages.stage4.business_status, 'COMPLETED');
assert.equal(lifecycle0004.stages.stage4.pending_count, 0);
assert.equal(lifecycle0004.stages.stage4.final_weekly_analysis.status, 'READY');
assert.equal(lifecycle0004.stages.stage4.analysis_presentation_status,
    'ELIGIBLE_FOR_FINALIZATION');
assert.equal(lifecycle0004.stages.stage4.upstream_stages_completed, true);
const finalized0004 = buildFinalizedWeeklyHrLifecyclePresentation(lifecycle0004);
assert.equal(finalized0004.stages.stage4.analysis_presentation_status, 'FINAL');
assert.equal(finalized0004.stages.stage4.upstream_stages_completed, true);
assert.ok(lifecycle0004.stages.stage4.final_weekly_analysis.seventhDay);

const employee0014 = week('0014');
employee0014[2] = possibleLeave(employee0014[2]);
for (const index of [0, 1]) Object.assign(employee0014[index], {
    kathgoria_ergasias: 'ΑΝ', ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', repo: true,
    cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
    kathgoria_ergasias_apologistika: 'ΑΝ', ores_ergasias_apologistika: 0,
    repo_apologistika: true
});
const lifecycle0014 = buildWeeklyHrLifecycleProjection({ weekRows: employee0014,
    effectiveProfile: profile });
assert.equal(lifecycle0014.stages.stage1.business_status, 'OPEN');
assert.equal(lifecycle0014.stages.stage1.presentation_status, 'ACTIVE');

// Stage-1 completion records that HR finished that stage. It does not consume
// or negatively classify an unresolved possible-leave candidate.
const employee0014Fingerprint = buildStage1Fingerprint(employee0014).fingerprint;
const completed0014 = buildWeeklyHrLifecycleProjection({ weekRows: employee0014,
    effectiveProfile: profile, persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: employee0014Fingerprint } });
assert.equal(completed0014.stages.stage1.business_status, 'COMPLETED');
assert.equal(completed0014.stages.stage1.pending_count, 0);
assert.deepEqual(completed0014.stages.stage1.reviewed_possible_leave_dates,
    ['2026-06-17']);
assert.deepEqual(completed0014.stages.stage3.raw_remaining_possible_leave_dates,
    ['2026-06-17']);
assert.deepEqual(completed0014.stages.stage3.resolved_before_stage3_dates, []);
assert.deepEqual(completed0014.stages.stage3.pending_dates, ['2026-06-17']);
assert.equal(completed0014.stages.stage3.remaining_possible_leave_count, 1);
assert.equal(completed0014.stages.stage3.business_status, 'OPEN');
assert.deepEqual(completed0014.stages.stage3.stage2_automatic_resolution_items, []);
assert.equal(completed0014.stages.stage2.business_status, 'OPEN');
assert.equal(completed0014.stages.stage3.enabled, true);
assert.equal(completed0014.stages.stage4.analysis_presentation_status, 'PROVISIONAL');
assert.equal(completed0014.stages.stage4.final_weekly_analysis_available, false);

function authoritativeStage3FingerprintContext({ projection, rows, selectedDate,
    scope, stage2Version = 0, dailyProfile = profile }) {
    const stage1 = projection.stages.stage1;
    const stage3 = projection.stages.stage3;
    const row = rows.find((candidate) => candidate.hmeromhnia === selectedDate);
    return { scope, row, dailyProfile, isResidual: true,
        stage2: { fingerprint: stage3.stage2_fingerprint, status: stage3.stage2_status,
            resolution: stage3.stage2_resolution,
            resolved_dates: stage3.stage2_automatic_resolved_dates || [] },
        upstream: { stage1_attestation_scope: stage1.attestation_scope,
            stage1_period_start: stage1.period_slice?.period_start || '',
            stage1_period_end: stage1.period_slice?.period_end || '',
            stage1_context_fingerprint: stage1.current_context_fingerprint,
            stage1_current_fingerprint: stage1.current_completion_fingerprint,
            stage1_completion_fingerprint: stage1.period_slice?.completion_fingerprint ||
                employee0014Fingerprint,
            stage1_effective_fingerprint: stage1.period_slice?.effective_fingerprint ||
                employee0014Fingerprint,
            stage1_version: Number(stage1.period_slice?.version || 0),
            stage2_fingerprint: stage3.stage2_fingerprint, stage2_version: stage2Version } };
}

const equivalentFingerprintsByStage2Version = new Map();
for (const stage2Version of [0, 6]) {
    const unknownDailyProfile = {};
    const scope = { team: 'THA', company_kod: 'company', ypokatasthma: '0000',
        employee_id: 'employee-0014', employee_kodikos: '0014',
        week_start: '2026-06-15', week_end: '2026-06-21' };
    const projection = buildWeeklyHrLifecycleProjection({ weekRows: employee0014,
        effectiveProfile: profile,
        effectiveProfilesByDate: { '2026-06-17': unknownDailyProfile },
        persistedStage1State: { status: 'COMPLETED',
            completion_fingerprint: employee0014Fingerprint },
        persistedStage2State: { version: stage2Version }, scope });
    const pending = projection.stages.stage3.pending_items[0];
    const authoritative = authoritativeStage3FingerprintContext({ projection,
        rows: employee0014, selectedDate: pending.date, scope, stage2Version,
        dailyProfile: unknownDailyProfile });
    assert.equal(pending.input_fingerprint,
        buildStage3InputFingerprint(authoritative).fingerprint,
        `Search και authoritative πλαίσιο συμφωνούν για Stage 2 version ${stage2Version}`);
    equivalentFingerprintsByStage2Version.set(stage2Version, pending.input_fingerprint);
    assert.equal(pending.expected_stage3_version, 0);
}
assert.notEqual(equivalentFingerprintsByStage2Version.get(0),
    equivalentFingerprintsByStage2Version.get(6),
    'πραγματική μεταβολή της έκδοσης Stage 2 αλλάζει το αποτύπωμα');
assert.deepEqual(stage3FingerprintResolvedDates({ stage2_automatic_resolved_dates: [
    '2026-06-18', '2026-06-16', '2026-06-18'
] }), ['2026-06-16', '2026-06-18']);

// A full-time candidate that Stage 2 deterministically resolves as the missing
// rest/repo identity is not a Stage-3 residual.
const fullRepoResolved = week('full-repo-resolved');
fullRepoResolved[1] = possibleLeave(fullRepoResolved[1]);
Object.assign(fullRepoResolved[2], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', ores_ergasias_apologistika: 0,
    kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true });
const fullRepoResolvedProjection = buildWeeklyHrLifecycleProjection({
    weekRows: fullRepoResolved, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: buildStage1Fingerprint(fullRepoResolved).fingerprint }
});
assert.deepEqual(fullRepoResolvedProjection.stages.stage3.pending_dates, ['2026-06-16']);
assert.equal(fullRepoResolvedProjection.stages.stage3.pending_count, 1);

// Έγκυρη ολοκλήρωση του Σταδίου 1 επιτρέπει στο Στάδιο 2 να επιλύσει
// αχαρακτήριστη ημέρα μη πλήρους απασχόλησης χωρίς εργασία ως ΜΗ ΕΡΓΑΣΙΑ.
const partialResidual = week('partial-residual');
partialResidual[1] = possibleLeave(partialResidual[1]);
const partialProfiles = Object.fromEntries(partialResidual.map((row) => [
    row.hmeromhnia, { ...profile, hmeres_ergasias_ebdomadas: 4,
        typos_apasxolhshs: '1', kathestos_apasxolhshs: '1' }
]));
const partialResidualProjection = buildWeeklyHrLifecycleProjection({
    weekRows: partialResidual,
    effectiveProfile: { ...profile, hmeres_ergasias_ebdomadas: 4,
        typos_apasxolhshs: '1' },
    effectiveProfilesByDate: partialProfiles,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: buildStage1Fingerprint(partialResidual).fingerprint }
});
assert.deepEqual(partialResidualProjection.stages.stage3.pending_dates, []);
assert.deepEqual(partialResidualProjection.stages.stage3.stage2_non_full_non_work_dates,
    ['2026-06-16']);
assert.deepEqual(partialResidualProjection.stage1_no_classification_preview_items, [{
    date: '2026-06-16', safe: true, classification: 'NON_WORK',
    source_date: null, reasons: []
}]);
for (const [system, days, expected] of [
    ['5ΗΜΕΡΗ', 5, 'REST_REPO'], ['5ΗΜΕΡΗ', 4, 'NON_WORK'],
    ['6ΗΜΕΡΗ', 6, 'REST_REPO'], ['6ΗΜΕΡΗ', 5, 'NON_WORK']
]) {
    const date = '2026-06-16';
    const items = buildStage1NoClassificationPreviewItems({
        rows: [possibleLeave({ ...week('semantic-matrix')[1], hmeromhnia: date })],
        possibleDates: [date], effectiveProfilesByDate: { [date]: {
            typos_apasxolhshs: '1', typos_ebdomadas: system,
            hmeres_ergasias_ebdomadas: days
        } }
    });
    assert.equal(items[0].classification, expected === 'REST_REPO' ? null : expected, `${system}/${days}`);
}
assert.equal(completed0014.stages.stage3.pending_items.length, 1);
const unknown0014AtStage3Version = buildWeeklyHrLifecycleProjection({
    weekRows: employee0014, effectiveProfile: profile,
    effectiveProfilesByDate: { '2026-06-17': {} },
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: employee0014Fingerprint },
    persistedStage3State: { status: 'OPEN', version: 4 }
});
assert.deepEqual(unknown0014AtStage3Version.stages.stage3.pending_items[0]
    .allowed_classifications, []);
assert.equal(unknown0014AtStage3Version.stages.stage3.business_status, 'BLOCKED');
assert.equal(unknown0014AtStage3Version.stages.stage3.pending_items[0]
    .expected_stage3_version, 4);

// After the last residual receives a canonical classification, the immutable
// HR attestation remains separate from the authorized effective successor.
const resolvedLastResidual = employee0014.map((row) => ({ ...row }));
Object.assign(resolvedLastResidual[2], { apousia_apologistika: true,
    kathgoria_adeias_apologistika: '' });
const resolvedLastProjection = buildWeeklyHrLifecycleProjection({
    weekRows: resolvedLastResidual, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED', version: 2,
        completion_fingerprint: employee0014Fingerprint,
        effective_fingerprint: buildStage1Fingerprint(resolvedLastResidual).fingerprint }
});
assert.equal(resolvedLastProjection.stages.stage3.business_status, 'COMPLETED');
assert.equal(resolvedLastProjection.stages.stage3.pending_count, 0);
assert.notEqual(resolvedLastProjection.stages.stage4.presentation_status, 'LOCKED');

// A changed weekly input invalidates the completion. The candidate is not
// treated as reviewed; fresh Stage 1 is OPEN and sequentially locks Stage 3.
const stale0014 = buildWeeklyHrLifecycleProjection({ weekRows: employee0014,
    effectiveProfile: profile, persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: 'a'.repeat(64) } });
assert.equal(stale0014.stages.stage1.persisted_status, 'STALE');
assert.equal(stale0014.stages.stage1.business_status, 'OPEN');
assert.deepEqual(stale0014.stages.stage3.pending_dates, ['2026-06-17']);
assert.deepEqual(stale0014.stages.stage3.resolved_before_stage3_dates, []);
assert.equal(stale0014.stages.stage3.business_status, 'OPEN');
assert.equal(stale0014.stages.stage3.presentation_status, 'ACTIVE');

// Οι μη πλήρεις ημέρες που εξετάστηκαν στο Στάδιο 1 επιλύονται ως ΜΗ ΕΡΓΑΣΙΑ.
// Η πλήρης ημέρα παραμένει εξαίρεση όταν δεν υπάρχει ασφαλής επίλυση ρεπό.
const reviewed0014Weeks = [
    ['2026-06-01', [2]], ['2026-06-08', [1, 2]], ['2026-06-22', [0]]
].map(([start, offsets]) => {
    const fixture = week('0014', start);
    offsets.forEach((offset) => { fixture[offset] = possibleLeave(fixture[offset]); });
    for (const index of [5, 6]) Object.assign(fixture[index], {
        kathgoria_ergasias: 'ΑΝ', ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', repo: true,
        cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
        kathgoria_ergasias_apologistika: 'ΑΝ', ores_ergasias_apologistika: 0,
        repo_apologistika: true
    });
    const nonFull = start !== '2026-06-22';
    const profiles = Object.fromEntries(fixture.map((row) => [row.hmeromhnia,
        { ...profile, typos_apasxolhshs: nonFull ? '1' : '0',
            kathestos_apasxolhshs: nonFull ? '1' : '0' }]));
    return buildWeeklyHrLifecycleProjection({ weekRows: fixture, effectiveProfile: profile,
        effectiveProfilesByDate: profiles,
        persistedStage1State: { status: 'COMPLETED',
            completion_fingerprint: buildStage1Fingerprint(fixture).fingerprint } });
});
assert.equal(reviewed0014Weeks.reduce((sum, projection) =>
    sum + projection.stages.stage3.pending_count, 0), 4);
assert.deepEqual(reviewed0014Weeks.flatMap((projection) =>
    projection.stages.stage3.pending_dates),
['2026-06-03', '2026-06-09', '2026-06-10', '2026-06-22']);

const rotationalResidual = week('rotational');
rotationalResidual[1] = possibleLeave(rotationalResidual[1]);
const rotationalProfiles = Object.fromEntries(rotationalResidual.map((row) => [row.hmeromhnia,
    { ...profile, typos_apasxolhshs: '2', kathestos_apasxolhshs: '2' }]));
const rotationalProjection = buildWeeklyHrLifecycleProjection({ weekRows: rotationalResidual,
    effectiveProfile: { ...profile, typos_apasxolhshs: '2' },
    effectiveProfilesByDate: rotationalProfiles,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: buildStage1Fingerprint(rotationalResidual).fingerprint } });
assert.deepEqual(rotationalProjection.stages.stage3.pending_dates, []);
assert.deepEqual(rotationalProjection.stages.stage3.stage2_non_full_non_work_dates,
    ['2026-06-16']);

const nonFullWithWork = rotationalResidual.map((row) => ({ ...row }));
Object.assign(nonFullWithWork[1], { cards_ores_ergasias: 2,
    cards_apo_ora_01: '15:00', cards_eos_ora_01: '17:00' });
const nonFullWithWorkProjection = buildWeeklyHrLifecycleProjection({
    weekRows: nonFullWithWork, effectiveProfile: { ...profile, typos_apasxolhshs: '2' },
    effectiveProfilesByDate: rotationalProfiles,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: buildStage1Fingerprint(nonFullWithWork).fingerprint } });
assert.deepEqual(nonFullWithWorkProjection.stages.stage3.stage2_non_full_non_work_dates, []);
assert.ok(!nonFullWithWorkProjection.stages.stage3.stage2_automatic_resolution_items
    .some((item) => item.date === '2026-06-16'));

const deterministicFullRepo = week('0014', '2026-06-22');
deterministicFullRepo[0] = possibleLeave(deterministicFullRepo[0]);
Object.assign(deterministicFullRepo[1], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', ores_ergasias_apologistika: 0,
    kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true });
Object.assign(deterministicFullRepo[3], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 6,
    cards_apo_ora_01: '15:00', cards_eos_ora_01: '21:00',
    ores_ergasias_apologistika: 5.5, kathgoria_ergasias_apologistika: 'ΕΡΓ' });
const deterministicFullProjection = buildWeeklyHrLifecycleProjection({
    weekRows: deterministicFullRepo, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: buildStage1Fingerprint(deterministicFullRepo).fingerprint } });
assert.deepEqual(deterministicFullProjection.stages.stage3.pending_dates, ['2026-06-22']);
assert.deepEqual(deterministicFullProjection.stages.stage3.stage2_automatic_resolved_dates, []);
assert.deepEqual(deterministicFullProjection.stage1_no_classification_preview_items, [{
    date: '2026-06-22', safe: false, classification: null,
    source_date: null, requires_further_review: true,
    reasons: ['NO_SOURCE_CANDIDATE', 'SOURCE_ALREADY_PROCESSED']
}]);
const deterministicFullAfterStage2 = deterministicFullRepo.map((row) => ({ ...row }));
Object.assign(deterministicFullAfterStage2[0], { apologistiko_biblio: true,
    repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ',
    kathgoria_adeias_apologistika: '', adeia_apologistika: false,
    astheneia_apologistika: false, apousia_apologistika: false,
    ores_ergasias_apologistika: 0 });
const deterministicFullAfterStage2Projection = buildWeeklyHrLifecycleProjection({
    weekRows: deterministicFullAfterStage2, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED', version: 2,
        completion_fingerprint: buildStage1Fingerprint(deterministicFullRepo).fingerprint,
        effective_fingerprint: buildStage1Fingerprint(deterministicFullAfterStage2).fingerprint }
});
assert.equal(deterministicFullAfterStage2Projection.stages.stage1.business_status, 'COMPLETED');
assert.equal(deterministicFullAfterStage2Projection.stages.stage2.business_status, 'COMPLETED');
assert.notEqual(deterministicFullAfterStage2Projection.current_stage, 'STAGE1');

// A raw post-materialization diagnostic remains visible, but it cannot reopen an
// authoritative Stage 1 whose effective fingerprint matches the canonical rows.
const postStage2ConflictRows = week('post-stage2-conflict');
Object.assign(postStage2ConflictRows[0], {
    kathgoria_ergasias_apologistika: 'ΕΡΓ', repo_apologistika: true
});
const postStage2ConflictFingerprint = buildStage1Fingerprint(postStage2ConflictRows).fingerprint;
const authoritativePostStage2 = buildWeeklyHrLifecycleProjection({
    weekRows: postStage2ConflictRows, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED', version: 2,
        completion_fingerprint: 'a'.repeat(64),
        effective_fingerprint: postStage2ConflictFingerprint }
});
assert.ok(authoritativePostStage2.stages.stage1.blockers.includes('CATEGORY_REPO_CONFLICT'));
assert.equal(authoritativePostStage2.stages.stage1.business_status, 'COMPLETED');
const nonAuthoritativeConflict = buildWeeklyHrLifecycleProjection({
    weekRows: postStage2ConflictRows, effectiveProfile: profile
});
assert.equal(nonAuthoritativeConflict.stages.stage1.business_status, 'BLOCKED');
const genuinelyStaleConflict = buildWeeklyHrLifecycleProjection({
    weekRows: postStage2ConflictRows, effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED', version: 2,
        completion_fingerprint: 'a'.repeat(64), effective_fingerprint: 'b'.repeat(64) }
});
assert.equal(genuinelyStaleConflict.stages.stage1.persisted_status, 'STALE');
assert.equal(genuinelyStaleConflict.stages.stage1.business_status, 'BLOCKED');
assert.equal(genuinelyStaleConflict.stages.stage2.presentation_status, 'COMPLETED');
assert.deepEqual(buildStage1NoClassificationPreviewItems({
    rows: deterministicFullRepo, possibleDates: ['2026-06-22'], effectiveProfile: profile,
    repoTransfer: { source: { hmeromhnia: '2026-06-25' },
        target: { hmeromhnia: '2026-06-22' }, reasons: [] },
    stage2Actionability: { has_transferable_pair: true }
}), [{ date: '2026-06-22', safe: true, classification: 'REST_REPO',
    source_date: '2026-06-25', reasons: [] }]);

// A genuinely uncovered leave-related fact is not globally hidden. When the
// sequential workflow reaches Stage 3, it remains actionable and ACTIVE.
const uncoveredStage3 = resolveStage3ActionableDates({
    rawRemainingDates: ['2026-06-30']
});
assert.deepEqual(uncoveredStage3.actionable, ['2026-06-30']);
const reachedStage3 = applySequentialPresentation({
    stage1: { stage: 'STAGE1', business_status: 'COMPLETED', pending_count: 0 },
    stage2: { stage: 'STAGE2', business_status: 'COMPLETED', pending_count: 0 },
    stage3: { stage: 'STAGE3', business_status: 'OPEN', pending_count: 1,
        pending_dates: uncoveredStage3.actionable },
    stage4: { stage: 'STAGE4', business_status: 'COMPLETED', pending_count: 0 }
});
assert.equal(reachedStage3.stage3.presentation_status, 'ACTIVE');
assert.equal(reachedStage3.stage3.pending_count, 1);

const stale = buildWeeklyHrLifecycleProjection({ weekRows: week('stale'),
    effectiveProfile: profile,
    persistedStage1State: { status: 'COMPLETED', completion_fingerprint: 'a'.repeat(64) } });
assert.equal(stale.stages.stage1.persisted_status, 'STALE');
assert.equal(stale.stages.stage1.business_status, 'COMPLETED');
assert.equal(stale.stages.stage1.presentation_status, 'COMPLETED');
assert.equal(stale.stages.stage2.presentation_status, 'COMPLETED');

const stage2Rows = week('stage2');
Object.assign(stage2Rows[1], { kathgoria_ergasias: 'ΑΝ', repo: true, ores_ergasias: 0,
    cards_ores_ergasias: 8, cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00' });
Object.assign(stage2Rows[3], { cards_ores_ergasias: 0, cards_apo_ora_01: '',
    cards_eos_ora_01: '', ores_ergasias_apologistika: 0 });
const lifecycleStage2 = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
    effectiveProfile: profile });
assert.equal(lifecycleStage2.stages.stage1.business_status, 'COMPLETED');
assert.equal(lifecycleStage2.stages.stage2.presentation_status, 'ACTIVE');
assert.equal(lifecycleStage2.stages.stage2.enabled, true);
assert.equal(lifecycleStage2.stages.stage2.pending_count, 1);
assert.equal(lifecycleStage2.stages.stage2.has_transferable_pair, true);
assert.equal(lifecycleStage2.stages.stage2.decision_state, 'NONE');
assert.equal(lifecycleStage2.stages.stage2.pending_items.length, 1);
assert.equal(lifecycleStage2.stages.stage2.pending_items[0].reason_code,
    'REPO_TRANSFER_DECISION_REQUIRED');
assert.equal(lifecycleStage2.stages.stage2.pending_items[0].source.date, '2026-06-16');
assert.equal(lifecycleStage2.stages.stage2.pending_items[0].target.date, '2026-06-18');
assert.equal(lifecycleStage2.stages.stage2.pending_items[0].proposal
    .source_new_classification, 'ΕΡΓ');
assert.equal(lifecycleStage2.stages.stage2.pending_items[0].proposal
    .target_new_classification, 'ΑΝ');

for (const [employmentType, targetCategory] of [['1', 'ΜΕ'], ['2', 'ΜΕ']]) {
    const nonFullRows = week(`partial-${employmentType}`).map((row) => ({ ...row,
        kathgoria_ergasias_apologistika: '', ores_ergasias_apologistika: 0,
        repo_apologistika: false }));
    Object.assign(nonFullRows[1], { kathgoria_ergasias: 'ΜΕ', repo: false,
        ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '',
        cards_ores_ergasias: 8, cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00' });
    Object.assign(nonFullRows[3], { cards_ores_ergasias: 0,
        cards_apo_ora_01: '', cards_eos_ora_01: '' });
    if (employmentType === '1') Object.assign(nonFullRows[6], {
        kathgoria_ergasias: 'ΜΕ', repo: false, ores_ergasias: 0,
        apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 0,
        cards_apo_ora_01: '', cards_eos_ora_01: ''
    });
    const nonFullLifecycle = buildWeeklyHrLifecycleProjection({ weekRows: nonFullRows,
        effectiveProfile: { ...profile, typos_apasxolhshs: employmentType,
            typos_ebdomadas: employmentType === '1' ? '6ΗΜΕΡΗ' : '5ΗΜΕΡΗ',
            hmeres_ergasias_ebdomadas: employmentType === '1' ? 5 : 6 } });
    const item = nonFullLifecycle.stages.stage2.pending_items[0];
    assert.ok(item, `missing Stage 2 item for employment type ${employmentType}`);
    assert.equal(item.source.declaration_classification, 'ΜΕ');
    assert.equal(item.proposal.source_new_classification, 'ΕΡΓ');
    assert.equal(item.proposal.target_new_classification, targetCategory);
}

const stage2Scope = { employee_kodikos: 'stage2', week_start: '2026-06-15',
    week_end: '2026-06-21' };
const currentDecision = (decision_code, overrides = {}) => ({
    proposal_id: 'current-proposal', apply_state: 'RUNTIME_DISABLED', can_apply: false,
    current_proposal_fingerprint: 'f'.repeat(64),
    current_decision_fingerprint: 'f'.repeat(64),
    current_proposal: { employee_kodikos: 'stage2', week_start: '2026-06-15',
        week_end: '2026-06-21', source: { proposed_classification: 'ΕΡΓ' },
        target: { proposed_classification: 'ΑΝ' }, command: {
            proposal_id: 'current-proposal', expected_source_id: 'source-id',
            expected_target_id: 'target-id', expected_proposal_version: 'v5',
            expected_choice_code: 'TRANSFER_REPO_WITHIN_WEEK_SINGLE_PAIR' } },
    current_decision: { decision_code, decision_status: 'RECORDED', is_current: true,
        employee_kodikos: 'stage2', week_start: '2026-06-15', week_end: '2026-06-21' },
    current_decision_execution: null, ...overrides
});
const approvedStage2 = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
    effectiveProfile: profile, scope: stage2Scope,
    persistedStage2DecisionState: currentDecision('APPROVE_PROPOSAL') });
assert.equal(approvedStage2.stages.stage2.business_status, 'OPEN');
assert.equal(approvedStage2.stages.stage2.decision_state, 'APPROVED_PENDING_APPLY');
assert.equal(approvedStage2.stages.stage2.pending_items[0].apply_state, 'RUNTIME_DISABLED');
assert.equal(approvedStage2.stages.stage3.presentation_status, 'COMPLETED');

const appliedStage2 = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
    effectiveProfile: profile, scope: stage2Scope,
    persistedStage2DecisionState: currentDecision('APPROVE_PROPOSAL', {
        apply_state: 'ALREADY_APPLIED',
        current_decision_execution: { execution_status: 'APPLIED' }
    }) });
assert.equal(appliedStage2.stages.stage2.business_status, 'COMPLETED');
assert.equal(appliedStage2.stages.stage2.decision_state, 'APPLIED');

const rejectedStage2 = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
    effectiveProfile: profile, scope: stage2Scope,
    persistedStage2DecisionState: currentDecision('REJECT_PROPOSAL') });
assert.equal(rejectedStage2.stages.stage2.business_status, 'COMPLETED');
assert.equal(rejectedStage2.stages.stage2.decision_state, 'REJECTED');
assert.equal(rejectedStage2.stages.stage3.presentation_status, 'ACTIVE');
assert.ok(rejectedStage2.stages.stage3.pending_dates.includes('2026-06-18'));
assert.deepEqual(rejectedStage2.stages.stage3.pending_items.find((item) =>
    item.date === '2026-06-18').allowed_classifications, ['LEAVE', 'SICKNESS', 'ABSENCE']);
const rejectedTargetPreview = rejectedStage2.stage1_no_classification_preview_items
    .find((item) => item.date === '2026-06-18');
assert.ok(!rejectedTargetPreview || rejectedTargetPreview.classification !== 'REST_REPO');
if (rejectedTargetPreview) {
    assert.equal(rejectedTargetPreview.safe, false);
    assert.equal(rejectedTargetPreview.source_date, null);
}

const undecidedStage2 = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
    effectiveProfile: profile, scope: stage2Scope,
    persistedStage2DecisionState: { ...currentDecision('APPROVE_PROPOSAL'),
        current_decision: null, current_decision_fingerprint: null } });
assert.equal(undecidedStage2.stages.stage2.decision_state, 'NONE');
assert.equal(undecidedStage2.stages.stage2.pending_items[0].proposal_id,
    'current-proposal');
assert.equal(undecidedStage2.stages.stage2.pending_items[0].decision_command
    .expected_choice_code, 'TRANSFER_REPO_WITHIN_WEEK_SINGLE_PAIR');

for (const staleDecision of [
    currentDecision('REJECT_PROPOSAL', { current_decision: {
        ...currentDecision('REJECT_PROPOSAL').current_decision, is_current: false } }),
    currentDecision('APPROVE_PROPOSAL', { current_decision: {
        ...currentDecision('APPROVE_PROPOSAL').current_decision,
        employee_kodikos: 'other-employee' } }),
    currentDecision('REJECT_PROPOSAL', { current_decision: {
        ...currentDecision('REJECT_PROPOSAL').current_decision,
        week_start: '2026-06-08', week_end: '2026-06-14' } }),
    currentDecision('REJECT_PROPOSAL', {
        current_decision_fingerprint: 'e'.repeat(64) })
]) {
    const unaffected = buildWeeklyHrLifecycleProjection({ weekRows: stage2Rows,
        effectiveProfile: profile, scope: stage2Scope,
        persistedStage2DecisionState: staleDecision });
    assert.equal(unaffected.stages.stage2.business_status, 'OPEN');
    assert.equal(unaffected.stages.stage2.decision_state, 'NONE');
}

const noSource = week('0004', '2026-06-01');
Object.assign(noSource[2], { kathgoria_ergasias: 'ΑΝ', repo: true, ores_ergasias: 0,
    cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
    kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true,
    ores_ergasias_apologistika: 0 });
const noSourceLifecycle = buildWeeklyHrLifecycleProjection({ weekRows: noSource,
    effectiveProfile: profile });
assert.equal(noSourceLifecycle.stages.stage2.repo_transfer_status, 'NOT_APPLICABLE');
assert.ok(noSourceLifecycle.stages.stage2.repo_transfer_reasons.includes('NO_SOURCE_CANDIDATE'));
assert.equal(noSourceLifecycle.stages.stage2.business_status, 'COMPLETED');
assert.equal(noSourceLifecycle.stages.stage2.pending_count, 0);

const alreadyProcessed = week('0004', '2026-06-08');
Object.assign(alreadyProcessed[2], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, cards_ores_ergasias: 7,
    cards_apo_ora_01: '09:00', cards_eos_ora_01: '16:00' });
Object.assign(alreadyProcessed[3], { cards_ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', ores_ergasias_apologistika: 0,
    astheneia_apologistika: true, kathgoria_adeias_apologistika: 'ΑΔΑΣ' });
const alreadyProcessedLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: alreadyProcessed, effectiveProfile: profile });
assert.ok(alreadyProcessedLifecycle.stages.stage2.repo_transfer_reasons.includes(
    'SOURCE_ALREADY_PROCESSED'));
assert.equal(alreadyProcessedLifecycle.stages.stage2.business_status, 'COMPLETED');
assert.equal(alreadyProcessedLifecycle.stages.stage2.pending_count, 0);

const productionShapedWeeks = [noSourceLifecycle, alreadyProcessedLifecycle, lifecycle0004];
const processedAbsence = week('0004', '2026-06-22');
Object.assign(processedAbsence[2], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, cards_ores_ergasias: 9.6,
    cards_apo_ora_01: '12:59', cards_eos_ora_01: '22:35' });
Object.assign(processedAbsence[4], { cards_ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', ores_ergasias_apologistika: 0,
    apousia_apologistika: true });
productionShapedWeeks.push(buildWeeklyHrLifecycleProjection({
    weekRows: processedAbsence, effectiveProfile: profile }));
for (const projection of productionShapedWeeks) {
    assert.equal(projection.stages.stage2.business_status, 'COMPLETED');
    assert.equal(projection.stages.stage2.pending_count, 0);
}
assert.equal(productionShapedWeeks.reduce((sum, projection) =>
    sum + projection.stages.stage2.pending_count, 0), 0);

const multipleTargets = stage2Rows.map((row) => ({ ...row }));
Object.assign(multipleTargets[4], { cards_ores_ergasias: 0, cards_apo_ora_01: '',
    cards_eos_ora_01: '', ores_ergasias_apologistika: 0 });
const multipleTargetsLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: multipleTargets, effectiveProfile: profile });
assert.ok(multipleTargetsLifecycle.stages.stage2.repo_transfer_reasons.includes(
    'MULTIPLE_TARGET_CANDIDATES'));
assert.equal(multipleTargetsLifecycle.stages.stage2.business_status, 'OPEN');
assert.equal(multipleTargetsLifecycle.stages.stage2.pending_count, 1);
assert.equal(multipleTargetsLifecycle.stages.stage2.has_bounded_selection, true);
const ambiguousPreview = buildStage1NoClassificationPreviewItems({
    rows: multipleTargets, possibleDates: ['2026-06-19'], effectiveProfile: profile,
    repoTransfer: { reasons: ['MULTIPLE_SOURCE_CANDIDATES'] },
    stage2Actionability: { has_transferable_pair: false, has_bounded_selection: true }
});
assert.deepEqual(ambiguousPreview, [{ date: '2026-06-19', safe: false,
    classification: null, source_date: null, requires_further_review: true,
    reasons: ['MULTIPLE_SOURCE_CANDIDATES'] }]);

const crossMonth = week('0014', '2026-06-29');
crossMonth[0] = possibleLeave(crossMonth[0]);
Object.assign(crossMonth[1], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 9.12,
    cards_apo_ora_01: '14:07', cards_eos_ora_01: '23:14',
    ores_ergasias_apologistika: 8.62, kathgoria_ergasias_apologistika: 'ΕΡΓ' });
crossMonth[2] = possibleLeave(crossMonth[2]);
const crossScope = { team: 'THA', company_kod: 'company', ypokatasthma: '0000',
    employee_id: 'employee-0014', employee_kodikos: '0014',
    week_start: '2026-06-29', week_end: '2026-07-05' };
const juneCross = buildWeeklyHrLifecycleProjection({ weekRows: crossMonth,
    effectiveProfile: profile, scope: crossScope,
    periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' } });
assert.equal(juneCross.stages.stage1.attestation_scope, 'PERIOD_SLICE');
assert.deepEqual(juneCross.stages.stage1.period_slice.actionable_dates,
    ['2026-06-29', '2026-06-30']);
assert.deepEqual(juneCross.stages.stage1.period_slice.context_only_dates,
    ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05']);
assert.deepEqual(juneCross.stages.stage1.pending_dates, []);
assert.deepEqual(juneCross.deferred_possible_leave_dates, ['2026-06-29']);
assert.equal(juneCross.stages.stage1.presentation_status, 'DEFERRED_TO_NEXT_PERIOD');
for (const stage of ['stage2', 'stage3', 'stage4']) {
    assert.equal(juneCross.stages[stage].presentation_status, 'DEFERRED_TO_NEXT_PERIOD');
}
const completedJuneCross = buildWeeklyHrLifecycleProjection({ weekRows: crossMonth,
    effectiveProfile: profile, scope: crossScope,
    periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' },
    persistedStage1State: { status: 'OPEN', version: 4, period_slices: [{
        period_start: '2026-06-01', period_end: '2026-06-30', status: 'COMPLETED',
        context_fingerprint: juneCross.stages.stage1.current_context_fingerprint,
        completion_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
        effective_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
        version: 1 }] } });
assert.equal(completedJuneCross.stages.stage1.business_status, 'COMPLETED');
assert.equal(completedJuneCross.requires_hr_action, false);
assert.deepEqual(completedJuneCross.stages.stage3.pending_dates, []);
assert.equal(completedJuneCross.stages.stage3.final_weekly_analysis_available, false);
const junePersistedSlice = { status: 'OPEN', version: 4, period_slices: [{
    period_start: '2026-06-01', period_end: '2026-06-30', status: 'COMPLETED',
    context_fingerprint: juneCross.stages.stage1.current_context_fingerprint,
    completion_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
    effective_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
    version: 1 }] };
const julyContextChanged = structuredClone(crossMonth);
Object.assign(julyContextChanged[2], { apologistiko_biblio: true,
    kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_ergasias_apologistika: 8 });
const liveJuneAfterJulyChange = buildWeeklyHrLifecycleProjection({
    weekRows: julyContextChanged, effectiveProfile: profile, scope: crossScope,
    periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' },
    persistedStage1State: junePersistedSlice
});
assert.equal(liveJuneAfterJulyChange.stages.stage1.persisted_status, 'COMPLETED');
assert.equal(liveJuneAfterJulyChange.stages.stage1.business_status, 'COMPLETED');
const originalFinalizationRows = structuredClone(crossMonth);
Object.assign(originalFinalizationRows[0], {
    kathestos_apasxolhshs_hmeras: 'PLHRHS',
    hmeres_apoysias_apologistika: 1,
    apousia_apologistika: true
});
const originalSlice = deriveStage1PeriodSlice({ weekRows: originalFinalizationRows,
    week_start: '2026-06-29', week_end: '2026-07-05',
    period_start: '2026-06-01', period_end: '2026-06-30' });
const originalFingerprints = buildStage1PeriodSliceFingerprints({
    weekRows: originalFinalizationRows, slice: originalSlice });
const frozenSnapshot = buildEmploymentPeriodFrozenSnapshot({
    scope: { team: 'THA', company_kod: 'company', ypokatasthma: '0000',
        period_start: '2026-06-01', period_end: '2026-06-30' },
    dailyResults: originalFinalizationRows.slice(0, 2),
    weeklyDailyResults: originalFinalizationRows,
    employees: [{ kodikos: '0014', hmeres_ergasias_ebdomadas: 5 }]
}).snapshot;
const reducedFrozenRows = frozenSnapshot.weekly_calculation_context.rows;
for (const missingField of ['kathestos_apasxolhshs_hmeras',
    'hmeres_apoysias_apologistika', 'apousia_apologistika']) {
    assert.equal(Object.hasOwn(reducedFrozenRows[0], missingField), false);
}
const frozenSlice = deriveStage1PeriodSlice({ weekRows: reducedFrozenRows,
    week_start: '2026-06-29', week_end: '2026-07-05',
    period_start: '2026-06-01', period_end: '2026-06-30' });
const frozenFingerprints = buildStage1PeriodSliceFingerprints({
    weekRows: reducedFrozenRows, slice: frozenSlice });
assert.notEqual(frozenFingerprints.context_fingerprint,
    originalFingerprints.context_fingerprint);
assert.notEqual(frozenFingerprints.completion_fingerprint,
    originalFingerprints.completion_fingerprint);
const reducedFrozenLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: reducedFrozenRows, effectiveProfile: profile, scope: crossScope,
    periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' },
    persistedStage1State: { status: 'OPEN', period_slices: [{
        period_start: '2026-06-01', period_end: '2026-06-30', status: 'COMPLETED',
        context_fingerprint: originalFingerprints.context_fingerprint,
        completion_fingerprint: originalFingerprints.completion_fingerprint,
        effective_fingerprint: originalFingerprints.completion_fingerprint }] }
});
assert.equal(reducedFrozenLifecycle.stages.stage1.persisted_status, 'STALE');
assert.equal(reducedFrozenLifecycle.stages.stage1.business_status, 'DEFERRED_TO_NEXT_PERIOD');
const finalizedJune = buildFinalizedWeeklyHrLifecyclePresentation(reducedFrozenLifecycle);
// Finalization must not silently complete a deferred obligation or hide stale state.
assert.equal(finalizedJune.deferred_action_required, true);
assert.equal(finalizedJune.stages.stage1.business_status, 'STALE');
assert.equal(finalizedJune.requires_hr_action, true);
const julyCross = buildWeeklyHrLifecycleProjection({ weekRows: crossMonth,
    effectiveProfile: profile, scope: crossScope,
    periodScope: { period_start: '2026-07-01', period_end: '2026-07-31' },
    persistedStage1State: { status: 'OPEN', version: 4, period_slices: [{
        period_start: '2026-06-01', period_end: '2026-06-30', status: 'COMPLETED',
        context_fingerprint: juneCross.stages.stage1.current_context_fingerprint,
        completion_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
        effective_fingerprint: juneCross.stages.stage1.current_completion_fingerprint,
        version: 1 }] } });
assert.deepEqual(julyCross.stages.stage1.pending_dates, ['2026-07-01']);
assert.equal(julyCross.stages.stage1.business_status, 'OPEN');

const contextOnlyStage2 = week('0004', '2026-06-29');
Object.assign(contextOnlyStage2[2], { kathgoria_ergasias: 'ΑΝ', repo: true,
    ores_ergasias: 0, apo_ora_01: '', eos_ora_01: '', cards_ores_ergasias: 8,
    cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00' });
contextOnlyStage2[4] = possibleLeave(contextOnlyStage2[4]);
const juneContextOnlyStage2 = buildWeeklyHrLifecycleProjection({
    weekRows: contextOnlyStage2, effectiveProfile: profile, scope: {
        ...crossScope, employee_kodikos: '0004', employee_id: 'employee-0004'
    }, periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' }
});
assert.equal(juneContextOnlyStage2.stages.stage1.business_status, 'DEFERRED_TO_NEXT_PERIOD');
assert.equal(juneContextOnlyStage2.stages.stage2.business_status, 'DEFERRED_TO_NEXT_PERIOD');
assert.equal(juneContextOnlyStage2.stages.stage2.pending_count, 0);
assert.deepEqual(juneContextOnlyStage2.stages.stage2.pending_dates, []);
assert.equal(juneContextOnlyStage2.requires_hr_action, false);
assert.equal(juneContextOnlyStage2.total_pending_count, 0);
const juneContextOnlyIncompleteStage2 = buildWeeklyHrLifecycleProjection({
    weekRows: contextOnlyStage2, effectiveProfile: profile, scope: {
        ...crossScope, employee_kodikos: '0004', employee_id: 'employee-0004'
    }, periodScope: { period_start: '2026-06-01', period_end: '2026-06-30' },
    stage2StateDiagnostic: 'PARTIAL_WEEK_OUTSIDE_FILTER_RANGE'
});
assert.equal(juneContextOnlyIncompleteStage2.stages.stage1.business_status,
    'DEFERRED_TO_NEXT_PERIOD');
assert.equal(juneContextOnlyIncompleteStage2.stages.stage2.business_status,
    'DEFERRED_TO_NEXT_PERIOD');
assert.deepEqual(juneContextOnlyIncompleteStage2.stages.stage2.blockers,
    ['PARTIAL_WEEK_OUTSIDE_FILTER_RANGE']);

function employmentScope(start, end, dates) {
    return { natural_week_start: start, natural_week_end: end,
        period_start: start, period_end: end, employment_start: dates[0],
        employment_end: dates.at(-1), employment_owned_dates: dates,
        authoritative_date_set: dates, context_only_dates: [],
        is_full_natural_week: dates.length === 7 };
}
const hireTuesdayRows = week('0025', '2026-06-08').slice(1);
const hireTuesdayDates = hireTuesdayRows.map((row) => row.hmeromhnia);
const hireTuesdayLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: hireTuesdayRows, effectiveProfile: profile,
    employmentDateScope: employmentScope('2026-06-08', '2026-06-14', hireTuesdayDates)
});
assert.equal(hireTuesdayLifecycle.stages.stage1.blockers.includes(
    'INCOMPLETE_NATURAL_WEEK'), false);
assert.equal(hireTuesdayLifecycle.stages.stage4.business_status, 'COMPLETED');
assert.equal(hireTuesdayLifecycle.stages.stage4.final_weekly_analysis.status, 'READY');
assert.equal(hireTuesdayLifecycle.stages.stage4.final_weekly_analysis.sixthDay.hmeromhnia,
    '2026-06-14');
assert.equal(hireTuesdayLifecycle.stages.stage4.final_weekly_analysis.seventhDay, null);
assert.equal(hireTuesdayLifecycle.requires_hr_action, false);

const hireTuesdayExemptMissingPremium = buildWeeklyHrLifecycleProjection({
    weekRows: hireTuesdayRows,
    effectiveProfile: { ...profile, pososto_prosayxhshs_6hs_hmeras: null,
        eidikh_kathgoria_ergazomenoy: '0009', source: 'ISTORIKO',
        istorikoId: '0025-history' },
    employmentDateScope: employmentScope('2026-06-08', '2026-06-14', hireTuesdayDates)
});
assert.equal(hireTuesdayExemptMissingPremium.stages.stage4.business_status, 'COMPLETED');
assert.deepEqual(hireTuesdayExemptMissingPremium.stages.stage4.blockers, []);
assert.equal(hireTuesdayExemptMissingPremium.stages.stage4.final_weekly_analysis.status,
    'READY');
assert.equal(hireTuesdayExemptMissingPremium.stages.stage4.final_weekly_analysis.sixthDay.hmeromhnia,
    '2026-06-14');
assert.equal(hireTuesdayExemptMissingPremium.stages.stage4.final_weekly_analysis.sixthDay.premiumRate,
    0);
const hireTuesdayMissingPremiumDirect = analyzeWeeklySixthSeventhDay({
    weekRows: hireTuesdayRows,
    expectedDateKeys: hireTuesdayDates,
    effectiveProfile: { ...profile, pososto_prosayxhshs_6hs_hmeras: null,
        eidikh_kathgoria_ergazomenoy: '0009', source: 'ISTORIKO',
        istorikoId: '0025-history' }
});
assert.deepEqual(hireTuesdayExemptMissingPremium.stages.stage4.final_weekly_analysis,
    hireTuesdayMissingPremiumDirect);

const hireSaturdayRows = week('0029', '2026-06-22').slice(5);
const hireSaturdayDates = hireSaturdayRows.map((row) => row.hmeromhnia);
const hireSaturdayLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: hireSaturdayRows, effectiveProfile: profile,
    employmentDateScope: employmentScope('2026-06-22', '2026-06-28', hireSaturdayDates)
});
assert.equal(hireSaturdayLifecycle.stages.stage1.blockers.includes(
    'INCOMPLETE_NATURAL_WEEK'), false);
assert.equal(hireSaturdayLifecycle.stages.stage4.final_weekly_analysis.status,
    'NOT_APPLICABLE');
assert.equal(hireSaturdayLifecycle.stages.stage4.final_weekly_analysis.dailyFacts.length, 2);
assert.equal(hireSaturdayLifecycle.requires_hr_action, false);

const departureTuesdayRows = week('0002', '2026-06-01').slice(0, 2);
const departureTuesdayDates = departureTuesdayRows.map((row) => row.hmeromhnia);
const departureTuesdayScope = employmentScope(
    '2026-06-01', '2026-06-07', departureTuesdayDates);
const departureTuesdayLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: departureTuesdayRows, effectiveProfile: profile,
    employmentDateScope: departureTuesdayScope
});
assert.equal(departureTuesdayLifecycle.stages.stage1.blockers.includes(
    'INCOMPLETE_NATURAL_WEEK'), false);
assert.equal(departureTuesdayLifecycle.stages.stage4.final_weekly_analysis.dailyFacts.length, 2);
assert.equal(departureTuesdayLifecycle.requires_hr_action, false);

const oneDayNoWork = [possibleLeave(week('0022', '2026-06-01')[0])];
const oneDayScope = employmentScope('2026-06-01', '2026-06-07', ['2026-06-01']);
const oneDayNoWorkLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: oneDayNoWork, effectiveProfile: profile, employmentDateScope: oneDayScope
});
assert.equal(oneDayNoWorkLifecycle.requires_hr_action, false);
assert.equal(oneDayNoWorkLifecycle.total_pending_count, 0);
for (const stage of Object.values(oneDayNoWorkLifecycle.stages)) {
    assert.equal(stage.business_status, 'COMPLETED');
}
const oneDayWorked = [{ ...oneDayNoWork[0], cards_apo_ora_01: '09:00',
    cards_eos_ora_01: '17:00', cards_ores_ergasias: 8,
    ores_ergasias_apologistika: 8, kathgoria_ergasias_apologistika: 'ΕΡΓ',
    kathgoria_adeias_apologistika: '' }];
assert.equal(buildWeeklyHrLifecycleProjection({ weekRows: oneDayWorked,
    effectiveProfile: profile, employmentDateScope: oneDayScope
}).employment_date_scope.authoritative_date_set.length, 1);
const oneDayOrphan = [{ ...oneDayNoWork[0], cards_apo_ora_01: '09:00',
    cards_eos_ora_01: '', cards_ores_ergasias: 0,
    kathgoria_adeias_apologistika: '' }];
const oneDayOrphanLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: oneDayOrphan, effectiveProfile: profile, employmentDateScope: oneDayScope
});
assert.equal(oneDayOrphanLifecycle.requires_hr_action, true);
assert.ok(oneDayOrphanLifecycle.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));

const departureTuesdayOrphanSlice = week('departure-orphan', '2026-06-01').slice(0, 2);
Object.assign(departureTuesdayOrphanSlice[1], { cards_apo_ora_01: '14:52', cards_eos_ora_01: '',
    cards_ores_ergasias: 0, ores_ergasias_apologistika: 0 });
const departureOrphanDates = departureTuesdayOrphanSlice.map((row) => row.hmeromhnia);
const departureOrphanScope = employmentScope(
    '2026-06-01', '2026-06-07', departureOrphanDates);
const departureOrphanBefore = buildWeeklyHrLifecycleProjection({
    weekRows: departureTuesdayOrphanSlice, effectiveProfile: profile,
    employmentDateScope: departureOrphanScope
});
assert.ok(departureOrphanBefore.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));
const departureOrphanApprovedRows = departureTuesdayOrphanSlice.map((row, index) => index !== 1 ? row : ({
    ...row, kathgoria_ergasias_apologistika: 'ΕΡΓ', ores_ergasias_apologistika: 8,
    apo_ora_01_apologistika: '14:52', eos_ora_01_apologistika: '22:52',
    orphan_card_resolution: { status: 'HR_APPROVED',
        policy_version: 'orphan-card-continuous:v1', orphan_type: 'START_ONLY',
        approved_interval: {start:'14:52',end:'22:52'} }
}));
const departureOrphanAfter = buildWeeklyHrLifecycleProjection({
    weekRows: departureOrphanApprovedRows, effectiveProfile: profile,
    employmentDateScope: departureOrphanScope
});
assert.equal(departureOrphanAfter.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'), false);
assert.deepEqual(departureOrphanAfter.employment_date_scope.authoritative_date_set,
    ['2026-06-01', '2026-06-02']);

const approvedZeroLengthWeek = week('approved-zero-length', '2026-08-03');
for (const index of [5, 6]) Object.assign(approvedZeroLengthWeek[index], {
    kathgoria_ergasias: 'ΑΝ', kathgoria_ergasias_apologistika: 'ΑΝ',
    ores_ergasias: 0, ores_ergasias_apologistika: 0,
    cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
    apo_ora_01: '', eos_ora_01: '', repo: true, repo_apologistika: true
});
Object.assign(approvedZeroLengthWeek[0], {
    apo_ora_01: '10:00', eos_ora_01: '14:00', ores_ergasias: 4,
    cards_apo_ora_01: '14:04', cards_eos_ora_01: '14:04', cards_ores_ergasias: 0,
    apo_ora_01_apologistika: '10:00', eos_ora_01_apologistika: '14:04',
    ores_ergasias_apologistika: 4, ores_pragmatikhs_ergasias_apologistika: 4,
    ores_apoysias_apologistika: 0, apologistiko_biblio: true, is_locked: true,
    zero_length_card_resolution: {
        status: 'HR_APPROVED', policy_version: 'zero-length-card-work:v1',
        resolution_kind: 'ACTUAL_WORK_ERGANI_TRANSMISSION_FAILURE',
        affected_pairs: [1],
        approved_intervals: [{ pairNumber: 1, start: '10:00', end: '14:04' }],
        raw_cards_preserved: true, transmission_failure_confirmed: true
    }
});
const approvedZeroLengthLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: approvedZeroLengthWeek, effectiveProfile: profile
});
assert.equal(approvedZeroLengthLifecycle.stages.stage1.business_status, 'COMPLETED');
assert.equal(approvedZeroLengthLifecycle.stages.stage1.presentation_status, 'COMPLETED');
assert.ok(!approvedZeroLengthLifecycle.stages.stage1.blockers.includes(
    'ZERO_LENGTH_CARD_INTERVAL_REQUIRES_HR_DECISION'));
assert.ok(!approvedZeroLengthLifecycle.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));
assert.equal(approvedZeroLengthLifecycle.stages.stage4.business_status, 'COMPLETED');
assert.ok(!approvedZeroLengthLifecycle.stages.stage4.blockers.includes(
    'CARD_VERIFICATION_PENDING'));
assert.ok(!approvedZeroLengthLifecycle.stages.stage4.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));
assert.ok(!approvedZeroLengthLifecycle.stages.stage4.final_weekly_analysis.reasons.includes(
    'CARD_VERIFICATION_PENDING'));
assert.ok(!approvedZeroLengthLifecycle.stages.stage4.final_weekly_analysis.reasons.includes(
    'ZERO_LENGTH_CARD_INTERVAL_REQUIRES_HR_DECISION'));
assert.ok(!approvedZeroLengthLifecycle.stages.stage4.final_weekly_analysis.reasons.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'));
assert.equal(approvedZeroLengthLifecycle.stages.stage2.presentation_status, 'COMPLETED');
assert.equal(approvedZeroLengthLifecycle.stages.stage3.presentation_status, 'COMPLETED');
assert.equal(approvedZeroLengthLifecycle.stages.stage4.presentation_status, 'COMPLETED');

const suspiciousPolicy = { elegxos_ypopta_mikron_diastimaton_kartas: true,
    poly_mikro_diastima_kartas_eos_lepta: 5,
    mikro_diastima_kartas_eos_lepta: 60,
    mikro_diastima_kartas_max_pososto_programmatos: 25,
    mikro_diastima_kartas_elaxistos_xronos_pou_leipei_apo_programma_se_lepta: 60 };
const suspiciousLifecycleRows = week('suspicious-daily', '2026-08-03');
for (const index of [5, 6]) Object.assign(suspiciousLifecycleRows[index], {
    kathgoria_ergasias: 'ΑΝ', kathgoria_ergasias_apologistika: 'ΑΝ',
    ores_ergasias: 0, ores_ergasias_apologistika: 0,
    cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
    apo_ora_01: '', eos_ora_01: '', repo: true, repo_apologistika: true
});
Object.assign(suspiciousLifecycleRows[0], {
    apo_ora_01: '10:00', eos_ora_01: '14:00', ores_ergasias: 4,
    cards_apo_ora_01: '10:00', cards_eos_ora_01: '10:30', cards_ores_ergasias: 0.5,
    apo_ora_01_apologistika: '10:00', eos_ora_01_apologistika: '10:30',
    ores_ergasias_apologistika: 0.5
});
const unresolvedSuspiciousLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: suspiciousLifecycleRows, effectiveProfile: profile,
    companySettings: suspiciousPolicy
});
assert.ok(unresolvedSuspiciousLifecycle.stages.stage1.blockers.includes(
    'SUSPICIOUS_SHORT_CARD_INTERVAL_REQUIRES_HR_DECISION'));
assert.equal(unresolvedSuspiciousLifecycle.stages.stage1.business_status, 'BLOCKED');
assert.equal(unresolvedSuspiciousLifecycle.stages.stage4.presentation_status, 'LOCKED');

const approvedSuspiciousRows = suspiciousLifecycleRows.map((row) => ({ ...row }));
Object.assign(approvedSuspiciousRows[0], {
    is_locked: true, ores_pragmatikhs_ergasias_apologistika: 0.5,
    ores_apoysias_apologistika: 3.5,
    ektakth_oroadeia_apologistika: false,
    ektakta_diastimata_oroadeias_apologistika: [],
    ores_ektakths_oroadeias_apologistika: 0,
    kathgoria_adeias_apologistika: '',
    hr_daily_actual_work_resolution: {
        status: 'HR_APPROVED', policy_version: 'hr-daily-actual-work:v1',
        resolution_kind: 'HR_DAILY_ACTUAL_WORK_AND_EMERGENCY_HOURLY_LEAVE',
        source_case: 'SUSPICIOUS_SHORT_CARD_INTERVAL', reason: 'Η κάρτα είναι σωστή',
        approved_work_intervals: [{ pairNumber: 1, start: '10:00', end: '10:30' }],
        emergency_hourly_leave_intervals: [], leave_category: '', raw_card_snapshot: {
            cards_apo_ora_01: '10:00', cards_eos_ora_01: '10:30',
            cards_apo_ora_02: '', cards_eos_ora_02: '',
            cards_apo_ora_03: '', cards_eos_ora_03: ''
        },
        raw_cards_preserved: true, approved_by: 'HR', approved_at: new Date(),
        revision_number: 0
    }
});
const approvedSuspiciousLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: approvedSuspiciousRows, effectiveProfile: profile,
    companySettings: suspiciousPolicy
});
assert.ok(!approvedSuspiciousLifecycle.stages.stage1.blockers.includes(
    'SUSPICIOUS_SHORT_CARD_INTERVAL_REQUIRES_HR_DECISION'));
assert.ok(!approvedSuspiciousLifecycle.stages.stage4.final_weekly_analysis.reasons.includes(
    'CARD_VERIFICATION_PENDING'));
assert.equal(approvedSuspiciousLifecycle.stages.stage1.business_status, 'COMPLETED');
assert.equal(approvedSuspiciousLifecycle.stages.stage4.presentation_status, 'COMPLETED');

const employee0002Actual = week('0002', '2026-06-01');
Object.assign(employee0002Actual[0], { kathgoria_ergasias: 'ΑΝ', repo: true,
    apo_ora_01: '', eos_ora_01: '', ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', cards_ores_ergasias: 0,
    kathgoria_ergasias_apologistika: 'ΑΝ', repo_apologistika: true,
    ores_ergasias_apologistika: 0 });
Object.assign(employee0002Actual[1], { apo_ora_01: '13:00', eos_ora_01: '21:00',
    cards_apo_ora_01: '14:52', cards_eos_ora_01: '22:19', cards_ores_ergasias: 7.45,
    ores_ergasias_apologistika: 6.95 });
employee0002Actual[2] = possibleLeave(employee0002Actual[2]);
const employee0002ActualScope = employmentScope('2026-06-01', '2026-06-07',
    employee0002Actual.map((row) => row.hmeromhnia));
const employee0002ActualLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: employee0002Actual, effectiveProfile: profile,
    employmentDateScope: employee0002ActualScope
});
assert.equal(employee0002ActualLifecycle.stages.stage1.blockers.includes(
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'), false);
assert.deepEqual(employee0002ActualLifecycle.stages.stage1.pending_dates, ['2026-06-03']);
assert.equal(employee0002ActualLifecycle.employment_date_scope.is_full_natural_week, true);

const mayBoundaryRows = week('may-boundary', '2026-04-27');
for (const index of [0, 1]) Object.assign(mayBoundaryRows[index], {
    kathgoria_ergasias: 'ΑΝ', kathgoria_ergasias_apologistika: 'ΑΝ',
    ores_ergasias: 0, ores_ergasias_apologistika: 0, cards_ores_ergasias: 0,
    cards_apo_ora_01: '', cards_eos_ora_01: '', apo_ora_01: '', eos_ora_01: '',
    repo: true, repo_apologistika: true
});
for (const index of [5, 6]) mayBoundaryRows[index] = possibleLeave(mayBoundaryRows[index]);
const mayBoundaryEmploymentScope = {
    natural_week_start: '2026-04-27', natural_week_end: '2026-05-03',
    period_start: '2026-05-01', period_end: '2026-05-31',
    employment_start: '2026-04-27', employment_end: '2026-05-03',
    employment_owned_dates: mayBoundaryRows.map((row) => row.hmeromhnia),
    authoritative_date_set: ['2026-05-01', '2026-05-02', '2026-05-03'],
    context_only_dates: ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'],
    is_full_natural_week: true
};
const mayBoundaryInitial = buildWeeklyHrLifecycleProjection({
    weekRows: mayBoundaryRows, effectiveProfile: profile,
    employmentDateScope: mayBoundaryEmploymentScope
});
const mayBoundaryLifecycle = buildWeeklyHrLifecycleProjection({
    weekRows: mayBoundaryRows, effectiveProfile: profile,
    employmentDateScope: mayBoundaryEmploymentScope,
    persistedStage1State: { status: 'COMPLETED',
        completion_fingerprint: mayBoundaryInitial.stages.stage1.current_fingerprint,
        effective_fingerprint: mayBoundaryInitial.stages.stage1.current_fingerprint }
});
assert.equal(mayBoundaryLifecycle.stages.stage1.business_status, 'COMPLETED');
assert.equal(mayBoundaryLifecycle.stages.stage2.business_status, 'OPEN');
assert.equal(mayBoundaryLifecycle.stages.stage4.final_weekly_analysis_available, false);
assert.equal(mayBoundaryLifecycle.stages.stage3.business_status, 'OPEN');
assert.equal(mayBoundaryLifecycle.stages.stage3.pending_count, 2);
assert.deepEqual(mayBoundaryLifecycle.stages.stage3.pending_dates, ['2026-05-02', '2026-05-03']);
assert.deepEqual(mayBoundaryLifecycle.stages.stage3.stage2_automatic_resolution_items
    .map((item) => [item.date, item.classification]),
[]);
assert.deepEqual(mayBoundaryLifecycle.employment_date_scope.context_only_dates,
    ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30']);
assert.deepEqual(mayBoundaryLifecycle.employment_date_scope.authoritative_date_set,
    ['2026-05-01', '2026-05-02', '2026-05-03']);

const aprilBoundaryPeriod = {
    period_start: '2026-04-01', period_end: '2026-04-30'
};
const aprilBoundaryScope = {
    team: 'THA', company_kod: 'company', ypokatasthma: '0000',
    employee_id: 'boundary-employee', employee_kodikos: 'boundary-employee',
    week_start: '2026-04-27', week_end: '2026-05-03'
};
function orphanAt(rows, index) {
    return rows.map((row, rowIndex) => rowIndex !== index ? row : {
        ...row,
        cards_apo_ora_01: '09:00',
        cards_eos_ora_01: '',
        cards_ores_ergasias: 0,
        ores_ergasias_apologistika: 0
    });
}

function aprilBoundaryFiveDayWeek(kodikos) {
    const rows = week(kodikos, '2026-04-27');
    for (const index of [5, 6]) Object.assign(rows[index], {
        kathgoria_ergasias: 'ΑΝ', kathgoria_ergasias_apologistika: 'ΑΝ',
        ores_ergasias: 0, ores_ergasias_apologistika: 0,
        cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '',
        apo_ora_01: '', eos_ora_01: '', repo: true, repo_apologistika: true
    });
    return rows;
}

const aprilContextOnlyOrphan = buildWeeklyHrLifecycleProjection({
    weekRows: orphanAt(aprilBoundaryFiveDayWeek('context-only'), 4),
    effectiveProfile: profile,
    scope: aprilBoundaryScope,
    periodScope: aprilBoundaryPeriod
});
assert.notEqual(aprilContextOnlyOrphan.stages.stage1.business_status, 'BLOCKED');
assert.deepEqual(aprilContextOnlyOrphan.stages.stage1.period_slice.context_only_dates,
    ['2026-05-01', '2026-05-02', '2026-05-03']);
assert.equal(aprilContextOnlyOrphan.stages.stage4.business_status, 'DEFERRED_TO_NEXT_PERIOD');
assert.ok(!aprilContextOnlyOrphan.stages.stage4.blockers.includes(
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION'));
assert.equal(aprilContextOnlyOrphan.stages.stage4.final_weekly_analysis_available, false);

const aprilAuthoritativeOrphan = buildWeeklyHrLifecycleProjection({
    weekRows: orphanAt(aprilBoundaryFiveDayWeek('authoritative'), 1),
    effectiveProfile: profile,
    scope: aprilBoundaryScope,
    periodScope: aprilBoundaryPeriod
});
assert.equal(aprilAuthoritativeOrphan.stages.stage1.business_status, 'BLOCKED');
assert.ok(aprilAuthoritativeOrphan.stages.stage1.blockers.includes(
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION'));
assert.equal(aprilAuthoritativeOrphan.stages.stage4.business_status, 'BLOCKED');
assert.ok(aprilAuthoritativeOrphan.stages.stage4.blockers.includes(
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION'));

const aprilBothOrphansRows = orphanAt(
    orphanAt(aprilBoundaryFiveDayWeek('both-orphans'), 1),
    4
);
const aprilBothOrphans = buildWeeklyHrLifecycleProjection({
    weekRows: aprilBothOrphansRows,
    effectiveProfile: profile,
    scope: aprilBoundaryScope,
    periodScope: aprilBoundaryPeriod
});
assert.equal(aprilBothOrphans.stages.stage1.business_status, 'BLOCKED');
assert.deepEqual([...aprilBothOrphans.stages.stage1.blockers].sort(), [
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION',
    'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'
].sort());
assert.deepEqual(aprilBothOrphans.stages.stage4.blockers,
    aprilBothOrphans.stages.stage1.blockers);

const fullWeekUnscopedOrphan = buildWeeklyHrLifecycleProjection({
    weekRows: orphanAt(aprilBoundaryFiveDayWeek('unscoped-orphan'), 4),
    effectiveProfile: profile
});
assert.equal(fullWeekUnscopedOrphan.stages.stage1.business_status, 'BLOCKED');
assert.equal(fullWeekUnscopedOrphan.stages.stage4.business_status, 'BLOCKED');
assert.ok(fullWeekUnscopedOrphan.stages.stage4.blockers.includes(
    'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION'));

const aprilContextSixthDayRows = aprilBoundaryFiveDayWeek('context-sixth-day');
Object.assign(aprilContextSixthDayRows[5], {
    kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ',
    ores_ergasias: 8, ores_ergasias_apologistika: 8,
    cards_ores_ergasias: 8, cards_apo_ora_01: '09:00', cards_eos_ora_01: '17:00',
    apo_ora_01: '09:00', eos_ora_01: '17:00', repo: false, repo_apologistika: false
});
const aprilContextSixthDay = buildWeeklyHrLifecycleProjection({
    weekRows: aprilContextSixthDayRows, effectiveProfile: profile,
    scope: aprilBoundaryScope, periodScope: aprilBoundaryPeriod
});
assert.equal(aprilContextSixthDay.stages.stage4.business_status, 'DEFERRED_TO_NEXT_PERIOD');
assert.equal(aprilContextSixthDay.stages.stage4.final_weekly_analysis_available, false);

const aprilWeekGlobalBlocker = buildWeeklyHrLifecycleProjection({
    weekRows: aprilContextSixthDayRows,
    effectiveProfile: { ...profile, pososto_prosayxhshs_6hs_hmeras: null },
    scope: aprilBoundaryScope, periodScope: aprilBoundaryPeriod
});
assert.equal(aprilWeekGlobalBlocker.stages.stage4.business_status, 'BLOCKED');
assert.deepEqual(aprilWeekGlobalBlocker.stages.stage4.blockers,
    ['MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE']);

console.log('weekly HR derived lifecycle projection tests passed');
