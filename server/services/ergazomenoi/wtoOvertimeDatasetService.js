'use strict';
const { finalizedEmployeeFilter } = require('./../../utils/ergazomenoi/finalizedEmployeeFilter');

const mongoose = require('mongoose');
const { ErgazomenoiModel, ProdhlomenaOrariaModel, ErgazomenoiErganhModel } = require('../../models/ergazomenoi');
const { YpokatasthmataModel } = require('../../models/companies');
const PeriodControl = require('../../models/apasxoliseisPeriodControl');
const FrozenSnapshot = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { readAuthoritativeDailySlice } = require('./authoritativeCrossPeriodRowsService');
const { frozenReadError } = require('./apasxoliseisStoredReviewReadService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { isErganiLoanDay, loadErganiLoanIntervals } = require('./employmentReviewLoanOwnershipService');
const {
    buildWtoOvertimeCanonicalDataset,
    buildWtoOvertimePayload,
    validateWtoOvertimeParity,
    completeWtoOvertimeDataset,
    formatDate
} = require('./wtoOvertimeSubmissionService');

const { loadOvertimeCoverage } = require('./wtoSubmissionCoverageService');
const review = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
const { civilDate } = require('./employmentTimeIntervals');

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function datasetError(code, message, statusCode = 400) {
    const error = new Error(message || code);
    error.code = code;
    error.statusCode = statusCode;
    return error;
}
function parseIsoDate(value, field) {
    const normalized = String(value || '').trim();
    if (!ISO_DATE.test(normalized)) {
        throw datasetError('WTOOVA_INVALID_SEARCH_DATE', `Το πεδίο ${field} δεν είναι έγκυρη ημερομηνία.`);
    }
    const date = new Date(`${normalized}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
        throw datasetError('WTOOVA_INVALID_SEARCH_DATE', `Το πεδίο ${field} δεν είναι έγκυρη ημερομηνία.`);
    }
    return date;
}
function normalizeSearchInput(input = {}) {
    const branchRaw = String(input.ypokatasthma || '').trim();
    if (!/^\d{1,4}$/.test(branchRaw)) {
        throw datasetError('WTOOVA_INVALID_BRANCH', 'Το υποκατάστημα πρέπει να έχει 1 έως 4 ψηφία.');
    }
    const fromDate = parseIsoDate(input.from_date, 'Από ημερομηνία');
    const toDate = parseIsoDate(input.to_date, 'Έως ημερομηνία');
    const days = Math.floor((toDate - fromDate) / DAY_MS);
    if (days < 0 || days > 366) {
        throw datasetError('WTOOVA_INVALID_SEARCH_RANGE',
            'Το διάστημα αναζήτησης πρέπει να είναι από 1 έως 367 ημερολογιακές ημέρες.');
    }
    return Object.freeze({ branch: branchRaw.padStart(4, '0'), fromDate, toDate,
        from: String(input.from_date), to: String(input.to_date) });
}
function assertScope(scope = {}) {
    const team = String(scope.effectiveTeam || scope.team || '').trim();
    const company = String(scope.companyId || scope.company_kod || '').trim();
    if (!team || !mongoose.isValidObjectId(company)) {
        throw datasetError('WTOOVA_INVALID_SESSION_SCOPE',
            'Δεν υπάρχει έγκυρο εταιρικό πλαίσιο συνεδρίας.', 403);
    }
    return Object.freeze({ team, company });
}
function publicRow(row) {
    const { projection, key, ...identity } = row;
    const submittableSeconds = row.spans.reduce((total, span) => total + (span.state === 'SUBMITTABLE' ? span.seconds : 0), 0);
    const coveredSeconds = row.spans.reduce((total, span) => total + (span.coverage === 'COVERED' ? span.seconds : 0), 0);
    const uncoveredSeconds = row.spans.reduce((total, span) => total + (span.coverage === 'UNCOVERED' ? span.seconds : 0), 0);
    const unknownSeconds = row.spans.reduce((total, span) => total + (span.coverage === 'UNKNOWN' ? span.seconds : 0), 0);
    return { ...identity, seconds_by_field: projection?.byField ?? null, grouped_seconds: projection?.grouped ?? null,
        classification_pending_seconds: projection?.classification ?? null, legality_pending_seconds: projection?.legality ?? null,
        submittable_seconds: projection?.intervals ? submittableSeconds : null,
        covered_seconds: projection?.intervals ? coveredSeconds : null,
        uncovered_seconds: projection?.intervals ? uncoveredSeconds : null,
        coverage_unknown_seconds: projection?.intervals ? unknownSeconds : null };
}

async function loadFinalizedOvertimeRows(identity, search, models) {
    const Period = models.periodControlModel || PeriodControl;
    const Frozen = models.frozenModel || FrozenSnapshot;
    const controls = await Period.find({ ...identity, status: 'FINALIZED',
        period_start: mongoose.trusted({ $lte: search.toDate }),
        period_end: mongoose.trusted({ $gte: search.fromDate })
    }).sort({ period_start: 1 }).lean();
    if (!controls.length) return { controls, rows: [] };
    if (controls.some((control, index) => !control.frozen_snapshot_id ||
        (index > 0 && dateKeyUtc(controls[index - 1].period_end) >= dateKeyUtc(control.period_start)))) {
        throw frozenReadError('WTOOVA_FINALIZED_PERIOD_SCOPE_INVALID');
    }

    const { collections } = require('./employmentLoanTransferService');
    const receipts = models.loanReceiptCollection || Frozen.db.collection(collections.receipts);
    const references = Frozen.find({ ...identity,
        _id: mongoose.trusted({ $in: controls.map(control => control.frozen_snapshot_id) }) });
    if (typeof references.mongooseOptions === 'function') references.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
    const Case = models.correctiveModel || Corrective;
    const correctedQuery = Case.find({ ...identity, status: 'CLOSED',
        baseline_snapshot_reference: mongoose.trusted({ $in: controls.map(control => control.frozen_snapshot_id) })
    }).sort({ closed_at: -1, _id: -1 });
    if (typeof correctedQuery.mongooseOptions === 'function')
        correctedQuery.mongooseOptions({ employmentCorrectiveEnvelopeOnly: true });
    const [documents, received, corrections] = await Promise.all([
        references.lean(),
        receipts.find({ team: identity.team, company: identity.company_kod, branch: identity.ypokatasthma,
            day: { $gte: search.from, $lte: search.to }
        }, { projection: { code: 1, day: 1 } }).toArray(),
        correctedQuery.lean()
    ]);
    const receivedDays = new Set(received.map(row => `${row.code}|${row.day}`));
    const correctionsByBaseline = Map.groupBy(corrections, item => String(item.baseline_snapshot_reference));
    const slices = await Promise.all(controls.map(async control => {
        const document = documents.find(item => String(item._id) === String(control.frozen_snapshot_id));
        const rows = await readAuthoritativeDailySlice({ document, control, model: Frozen, from: search.from, through: search.to });
        const correction = correctionsByBaseline.get(String(control.frozen_snapshot_id))?.[0];
        if (!correction) return rows.map(row => ({ ...row, frozen_source_fingerprint: control.frozen_snapshot_fingerprint }));
        if (correction.baseline_fingerprint !== control.frozen_snapshot_fingerprint ||
            dateKeyUtc(correction.period_start) !== dateKeyUtc(control.period_start) ||
            dateKeyUtc(correction.period_end) !== dateKeyUtc(control.period_end)) throw frozenReadError('WTOOVA_CORRECTIVE_SCOPE_INVALID');
        const { projectCorrectiveReviewGroup } = require('./employmentCorrectiveSnapshotOverlayService');
        const codes = new Set([...rows.map(row => String(row.kodikos)),
            ...(correction.corrected_result?.daily_results || []).map(row => String(row.kodikos))]);
        await projectCorrectiveReviewGroup(correction, document, rows, codes, search.from, search.to);
        if (!Array.isArray(correction.corrected_result?.daily_results)) throw frozenReadError('WTOOVA_CORRECTIVE_RESULT_MISSING');
        const byDay = new Map(correction.corrected_result.daily_results.map(row =>
            [`${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`, row]));
        if (byDay.size !== correction.corrected_result.daily_results.length) throw frozenReadError('WTOOVA_CORRECTIVE_DUPLICATE_DAY');
        const resolve = row => ({ ...row, corrective_source_fingerprint: correction.corrected_result_fingerprint });
        const effective = rows.map(row => {
            const key = `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
            const corrected = byDay.get(key);
            byDay.delete(key);
            return corrected ? resolve(corrected) : { ...row, frozen_source_fingerprint: control.frozen_snapshot_fingerprint };
        });
        return [...effective, ...[...byDay.values()].map(resolve)];
    }));
    const seen = new Set();
    const rows = [];
    for (const row of slices.flat()) {
        const key = `${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`;
        if (seen.has(key)) throw frozenReadError('FINALIZED_SNAPSHOT_DUPLICATE_DAY');
        seen.add(key);
        if (!receivedDays.has(key) && !isReceivedLoan(row) &&
            (!row.ypokatasthma || String(row.ypokatasthma).padStart(4, '0') === identity.ypokatasthma))
            rows.push({ ...row, authoritative_source: 'FROZEN_FINALIZED' });
    }
    return { controls, rows };
}

async function loadWtoOvertimeDataset({ scope, input, models = {}, requireCurrentResults = false,
    asOf = Date.now() / 1000, environment = String(process.env.ERGANI_ENV || 'trial').toLowerCase() } = {}) {
    const authorized = assertScope(scope);
    const search = normalizeSearchInput(input);
    const Employee = models.ErgazomenoiModel || ErgazomenoiModel;
    const Schedule = models.ProdhlomenaOrariaModel || ProdhlomenaOrariaModel;
    const Branch = models.YpokatasthmataModel || YpokatasthmataModel;
    const branch = await Branch.findOne({ team: authorized.team,
        companykod_object: authorized.company, kodikos: search.branch }).lean();
    if (!branch) throw datasetError('WTOOVA_BRANCH_NOT_FOUND',
        'Το υποκατάστημα δεν ανήκει στην ενεργή εταιρεία.', 404);

    const identity = { team: authorized.team, company_kod: authorized.company, ypokatasthma: search.branch };
    const finalized = await loadFinalizedOvertimeRows(identity, search, models);
    const liveFilter = { ...identity, hmeromhnia: mongoose.trusted({ $gte: search.fromDate, $lte: search.toDate }) };
    if (finalized.controls.length) liveFilter.$nor = mongoose.trusted(finalized.controls.map(control =>
        ({ hmeromhnia: mongoose.trusted({ $gte: control.period_start, $lt: new Date(+new Date(control.period_end) + DAY_MS) }) })));
    const liveRows = await Schedule.find(liveFilter).sort({ hmeromhnia: 1, kodikos: 1 }).lean();
    const loanIntervals = await loadErganiLoanIntervals({ scope: identity,
        rows: [...liveRows, ...finalized.rows], employeeModel: Employee });
    const eligible = row => !isErganiLoanDay(row, null, loanIntervals);
    const sourceRows = [...liveRows.filter(eligible), ...finalized.rows.filter(eligible)];
    if (requireCurrentResults) require('./erganiResultFreshnessService').assertErganiResultsCurrent(sourceRows);
    const codes = [...new Set(sourceRows.map((row) => String(row.kodikos || '').trim()).filter(Boolean))];
    const employees = codes.length ? await Employee.find(finalizedEmployeeFilter({ team: authorized.team,
        company_kod: authorized.company, ypokatasthma: search.branch,
        kodikos: mongoose.trusted({ $in: codes })
    })).select('_id kodikos afm eponymo onoma karta_ergasias afora_daneismo_ergazomenoy typos_ergodoth_daneismoy').lean() : [];

    const canonical = buildWtoOvertimeCanonicalDataset({ sourceRows, employees });
    const Log = models.ErgazomenoiErganhModel || ErgazomenoiErganhModel;
    const coverage = await loadOvertimeCoverage({ Log, scope: authorized, branch: search.branch,
        targets: canonical.targets, fromDate: search.from, toDate: search.to, environment });
    const completed = completeWtoOvertimeDataset(canonical, coverage.parts, Math.floor(asOf));
    const payload = buildWtoOvertimePayload({ canonicalRows: completed.eligible, branch: search.branch });
    const parity = payload ? validateWtoOvertimeParity(completed.eligible, payload) :
        { exact: false, valid: false, canonical_facts: [], payload_facts: [], schema_errors: [] };
    const rows = completed.rows.map(publicRow);
    const dates = rows.map(row => row.date).sort();
    const states = rows.flatMap(row => row.spans);
    const covered = states.filter(span => span.coverage === 'COVERED');
    const pending = states.filter(span => !['SUBMITTABLE', 'SUBMITTED', 'SUBMITTED_TIMELY'].includes(span.state));
    const deadlines = states.map(span => span.deadline).filter(Number.isSafeInteger);
    const amounts = Object.fromEntries(['overwork', 'general', 'special', 'illegal'].map(kind => [kind,
        rows.length ? review.sum(rows.map(row => row.grouped_seconds?.[kind])) : 0]));
    const submissionCoverage = { status: completed.eligible.length ? 'NEW' :
        states.some(span => span.coverage === 'UNKNOWN') ? 'UNKNOWN' :
        covered.length && covered.length === states.length ? 'SUBMITTED' : covered.length ? 'PARTIAL' : 'EMPTY',
        protocols: [...new Set(states.flatMap(span => span.protocols))].sort(),
        submission_eligible: completed.eligible.length > 0, matched_count: covered.length, total_count: states.length };
    const response = {
        success: true, search_from: search.from, search_to: search.to,
        actual_from: dates.length ? formatDate(dates[0]) : '',
        actual_to: dates.length ? formatDate(dates.at(-1)) : '',
        employee_count: new Set(rows.map(row => row.employee_code)).size, employee_day_count: rows.length,
        analytics_count: completed.eligible.length,
        total_legal_overtime_minutes: amounts.general === null ? null : amounts.general / 60,
        total_submittable_seconds: completed.eligible.reduce((sum, item) => sum + item.seconds, 0),
        total_covered_seconds: covered.reduce((sum, item) => sum + item.seconds, 0),
        overtime_seconds: amounts,
        submission_deadline: deadlines.length ? civilDate(Math.min(...deadlines) - 1) : null,
        submission_past_deadline: !completed.eligible.length && states.some(span => span.state === 'DEADLINE_EXPIRED'),
        warning_count: pending.length, blocker_count: canonical.blockers.length,
        rows, blockers: canonical.blockers, submission_coverage: submissionCoverage,
        submission_eligible: Boolean(payload && parity.exact), parity
    };
    const sourceRevision = hashCanonical([coverage.revision, completed.rows.map(row => [
        row.key, row.source_record_id, row.source, row.sourceFingerprint, row.projection?.result ?? row.legacyRecorded, row.warning, row.spans
    ])]);
    return Object.freeze({ response, canonicalRows: completed.eligible, branch, search, authorized, sourceRevision,
        payload: parity.exact ? payload : null, parity, submissionCoverage });
}

module.exports = { loadWtoOvertimeDataset, normalizeSearchInput, assertScope, datasetError };
