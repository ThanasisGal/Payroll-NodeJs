'use strict';

const { isDeepStrictEqual } = require('node:util');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const VERSION = 'employment-corrective-frozen-overlay:v1';
const rowKey = row => `${row.kodikos}|${String(row.hmeromhnia).slice(0, 10)}`;

function invalidOverlay() {
    return Object.assign(new Error('Η ανάγνωση της διόρθωσης σταμάτησε επειδή δεν επιβεβαιώθηκε το παγωμένο αποτέλεσμα στο οποίο βασίστηκε. '
        + '1. Ανανεώστε τη διορθωτική υπόθεση. 2. Ζητήστε έλεγχο από την τεχνική υποστήριξη αν το πρόβλημα επαναληφθεί. '
        + 'Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: CORRECTIVE_FROZEN_OVERLAY_MISMATCH.'),
    { code: 'CORRECTIVE_FROZEN_OVERLAY_MISMATCH', statusCode: 409 });
}

function packCorrectiveResult(baseline, built) {
    const baseRows = baseline.frozen_snapshot.daily_results;
    const nextRows = built.corrected_result.daily_results;
    const additions = nextRows.slice(baseRows.length);
    if (nextRows.length < baseRows.length || new Set(nextRows.map(rowKey)).size !== nextRows.length ||
        (additions.length > 0) !== Boolean(built.corrected_result.employment_supplement) ||
        baseRows.some((row, index) => rowKey(row) !== rowKey(nextRows[index]))) throw invalidOverlay();
    const changed = nextRows.filter((row, index) => !isDeepStrictEqual(row, baseRows[index]));
    const corrected_result = { ...built.corrected_result, daily_results: changed };
    const slice_sha256 = hashCanonical([baseline.frozen_snapshot_fingerprint, built.corrected_result_fingerprint,
        corrected_result]);
    return { ...built, corrected_result, corrected_storage: { version: VERSION,
        baseline_rows: baseRows.length, changed_rows: changed.length, slice_sha256 } };
}

function storedEmploymentSupplement(record, baseline) {
    const result = record?.corrected_result;
    const employee = result?.employment_supplement?.employee;
    if (!employee) return null;
    const storage = record.corrected_storage;
    const rows = result.daily_results;
    if (record.status !== 'CLOSED' || storage?.version !== VERSION ||
        String(record.baseline_snapshot_reference) !== String(baseline._id) ||
        record.baseline_fingerprint !== baseline.frozen_snapshot_fingerprint ||
        storage.baseline_rows !== (baseline.storage_manifest?.dailyRows ?? baseline.frozen_snapshot?.daily_results.length) ||
        !Array.isArray(rows) || !rows.length || rows.length !== storage.changed_rows ||
        rows.some(row => row.kodikos !== employee.kodikos || row.employee_id !== employee._id ||
            row.ypokatasthma !== baseline.ypokatasthma || !isReceivedLoan(row) || row.is_locked !== true ||
            dateKeyUtc(row.hmeromhnia) < dateKeyUtc(baseline.period_start) ||
            dateKeyUtc(row.hmeromhnia) > dateKeyUtc(baseline.period_end)) ||
        new Set(rows.map(rowKey)).size !== rows.length ||
        hashCanonical([record.baseline_fingerprint, record.corrected_result_fingerprint, result]) !== storage.slice_sha256)
        throw invalidOverlay();
    return { employee, rows };
}

async function materializeCorrectiveResult(record, session) {
    if (!record?.corrected_storage) return record?.corrected_result;
    const storage = record.corrected_storage;
    const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
    const baseline = await Frozen.findOne({ _id: record.baseline_snapshot_reference, team: record.team,
        company_kod: record.company_kod, ypokatasthma: record.ypokatasthma, period_start: record.period_start,
        period_end: record.period_end, frozen_snapshot_fingerprint: record.baseline_fingerprint }).session(session).lean();
    const baseRows = baseline?.frozen_snapshot?.daily_results;
    const changes = record.corrected_result?.daily_results;
    if (storage.version !== VERSION || !Array.isArray(baseRows) || baseRows.length !== storage.baseline_rows ||
        !Array.isArray(changes) || changes.length !== storage.changed_rows) throw invalidOverlay();
    const supplement = storedEmploymentSupplement(record, baseline);
    if (supplement) {
        if (baseRows.some(row => row.kodikos === supplement.employee.kodikos)) throw invalidOverlay();
        const result = { ...record.corrected_result, daily_results: [...baseRows, ...supplement.rows] };
        if (hashCanonical(result) !== record.corrected_result_fingerprint) throw invalidOverlay();
        return result;
    }
    const byKey = new Map(changes.map(row => [rowKey(row), row]));
    if (byKey.size !== changes.length) throw invalidOverlay();
    const daily_results = baseRows.map(row => {
        const key = rowKey(row);
        const replacement = byKey.get(key);
        byKey.delete(key);
        return replacement || row;
    });
    const result = { ...record.corrected_result, daily_results };
    if (byKey.size || hashCanonical(result) !== record.corrected_result_fingerprint) throw invalidOverlay();
    return result;
}

async function projectCorrectiveReviewGroup(record, baseline, baselineRows, codes, from, through) {
    if (!record.corrected_result) return;
    const first = dateKeyUtc(from), last = dateKeyUtc(through);
    const inScope = row => codes.has(String(row.kodikos)) && dateKeyUtc(row.hmeromhnia) >= first && dateKeyUtc(row.hmeromhnia) <= last;
    const storage = record.corrected_storage;
    let result = record.corrected_result;
    if (storage?.slice_sha256) {
        if (storage.version !== VERSION || String(record.baseline_snapshot_reference) !== String(baseline._id) ||
            record.baseline_fingerprint !== baseline.frozen_snapshot_fingerprint ||
            storage.baseline_rows !== (baseline.storage_manifest?.dailyRows ?? baseline.frozen_snapshot?.daily_results.length) ||
            !Array.isArray(result.daily_results) || result.daily_results.length !== storage.changed_rows ||
            hashCanonical([record.baseline_fingerprint, record.corrected_result_fingerprint, result]) !== storage.slice_sha256)
            throw invalidOverlay();
        const supplement = storedEmploymentSupplement(record, baseline);
        const selected = result.daily_results.filter(inScope);
        const changes = new Map(selected.map(row => [rowKey(row), row]));
        if (changes.size !== selected.length) throw invalidOverlay();
        const daily_results = baselineRows.filter(inScope).map(row => {
            const key = rowKey(row);
            const replacement = changes.get(key);
            changes.delete(key);
            return replacement || row;
        });
        if (supplement) daily_results.push(...changes.values());
        else if (changes.size) throw invalidOverlay();
        result = { ...result, daily_results };
    } else if (storage) {
        result = await materializeCorrectiveResult(record);
    } else if (result.daily_results && hashCanonical(result) !== record.corrected_result_fingerprint) {
        throw invalidOverlay();
    }
    record.corrected_result = { ...result, daily_results: (result.daily_results || []).filter(inScope),
        deviations: (result.deviations || []).filter(row => codes.has(String(row.kodikos))) };
    if (record.corrective_delta?.rows) {
        const keys = new Set(record.corrected_result.daily_results.map(rowKey));
        record.corrective_delta = { ...record.corrective_delta, rows: record.corrective_delta.rows.filter(row => keys.has(row.key)) };
    }
}

module.exports = { packCorrectiveResult, materializeCorrectiveResult, projectCorrectiveReviewGroup, storedEmploymentSupplement };
