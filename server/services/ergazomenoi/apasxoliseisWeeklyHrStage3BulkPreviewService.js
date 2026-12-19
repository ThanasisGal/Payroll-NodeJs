'use strict';

const crypto = require('crypto');
const mongoose = require('mongoose');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { stableStringify, buildStage3InputFingerprint,
    positiveClassification } = require('./apasxoliseisStage3FingerprintService');
const { assertDecisionAllowed } = require(
    './apasxoliseisWeeklyHrWorkflowStage3ResolutionService'
);
const { assertHrSelectableLeaveCategory } = require(
    './apasxoliseisHrLeaveCategoryPolicyService'
);
const { makeSimulation } = require(
    './apasxoliseisWeeklyHrStage3BulkPreviewSimulationService');

const MAX_STAGE3_BULK_PREVIEW_ITEMS = 100;
const PREVIEW_LOAD_CONCURRENCY = 8;
const ALLOWED_CLASSIFICATIONS = new Set(['LEAVE', 'SICKNESS', 'ABSENCE', 'NON_WORK', 'REST_REPO']);
const COMMAND_FIELDS = new Set([
    'ypokatasthma', 'period_start', 'period_end', 'final_classification',
    'leave_category', 'items', 'correction'
]);
const ITEM_FIELDS = new Set([
    'employee_id', 'employee_kodikos', 'week_start', 'week_end', 'row_id',
    'decision_date', 'expected_input_fingerprint', 'expected_stage3_version', 'final_classification', 'leave_category'
]);

function fail(code, message, statusCode = 400) {
    throw Object.assign(new Error(message), { code, statusCode });
}
function text(value) { return String(value ?? '').trim(); }
function date(value, field) {
    const normalized = dateKeyUtc(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
        fail('INVALID_STAGE3_BULK_DATE', `Μη έγκυρη ημερομηνία στο πεδίο ${field}.`);
    }
    return normalized;
}
function fingerprint(value, field) {
    const normalized = text(value).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
        fail('INVALID_STAGE3_BULK_FINGERPRINT', `Μη έγκυρο fingerprint στο πεδίο ${field}.`);
    }
    return normalized;
}
function strictFields(value, allowed, code, message) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some((field) => !allowed.has(field))) fail(code, message);
}
function normalizeClassification(value) {
    const normalized = text(value).toUpperCase();
    if (!ALLOWED_CLASSIFICATIONS.has(normalized)) fail('INVALID_STAGE3_CLASSIFICATION',
        'Μη έγκυρος τελικός χαρακτηρισμός Stage 3.');
    return normalized;
}
function normalizeLeaveCategory(classification, value) {
    const normalized = text(value);
    if (!['LEAVE', 'SICKNESS'].includes(classification)) return '';
    if (!normalized) fail(classification === 'SICKNESS'
        ? 'SICKNESS_CATEGORY_REQUIRED' : 'LEAVE_CATEGORY_REQUIRED',
    'Η κατηγορία άδειας/ασθένειας είναι υποχρεωτική.');
    assertHrSelectableLeaveCategory(normalized);
    return normalized;
}
function normalizeItem(item, index, classification, prepareItems) {
    strictFields(item, ITEM_FIELDS, 'STAGE3_BULK_ITEM_FIELDS_NOT_ALLOWED',
        `Η επιλεγμένη εγγραφή ${index + 1} περιέχει μη επιτρεπτά πεδία.`);
    const employeeId = text(item.employee_id);
    const rowId = text(item.row_id);
    const base = { employee_id: employeeId,
        employee_kodikos: text(item.employee_kodikos),
        week_start: text(item.week_start), week_end: text(item.week_end),
        row_id: rowId, decision_date: text(item.decision_date),
        expected_input_fingerprint: text(item.expected_input_fingerprint).toLowerCase(),
        expected_stage3_version: Number(item.expected_stage3_version) };
    try {
        if (!mongoose.isValidObjectId(employeeId) || !mongoose.isValidObjectId(rowId)) {
            fail('INVALID_STAGE3_BULK_ROW_ID',
                `Η επιλεγμένη εγγραφή ${index + 1} δεν έχει έγκυρα αναγνωριστικά.`);
        }
        if (item.final_classification !== undefined || item.leave_category !== undefined || classification === 'MIXED') {
            base.final_classification = normalizeClassification(item.final_classification);
            base.leave_category = normalizeLeaveCategory(base.final_classification, item.leave_category);
        }
        const expectedVersion = Number(item.expected_stage3_version);
        if (!prepareItems && (!Number.isInteger(expectedVersion) || expectedVersion < 0)) {
            fail('INVALID_STAGE3_VERSION',
                `Η επιλεγμένη εγγραφή ${index + 1} δεν έχει έγκυρη έκδοση Stage 3.`);
        }
        const weekStart = date(item.week_start, 'week_start');
        const weekEnd = date(item.week_end, 'week_end');
        const decisionDate = date(item.decision_date, 'decision_date');
        if (weekStart > weekEnd || decisionDate < weekStart || decisionDate > weekEnd) {
            fail('INVALID_STAGE3_BULK_WEEK_SCOPE',
                `Η επιλεγμένη εγγραφή ${index + 1} δεν ανήκει στο δηλωμένο εβδομαδιαίο πλαίσιο.`);
        }
        const selectors = { ...base, week_start: weekStart, week_end: weekEnd, decision_date: decisionDate };
        if (prepareItems) return Object.freeze(selectors);
        return Object.freeze({ ...selectors,
            expected_input_fingerprint: fingerprint(item.expected_input_fingerprint,
                'expected_input_fingerprint'), expected_stage3_version: expectedVersion });
    } catch (error) {
        return Object.freeze({ ...base, input_error: error });
    }
}
function normalizeStage3BulkPreviewCommand(command = {}, { prepareItems = false } = {}) {
    strictFields(command, COMMAND_FIELDS, 'STAGE3_BULK_FIELDS_NOT_ALLOWED',
        'Το αίτημα μαζικής προεπισκόπησης Stage 3 περιέχει μη επιτρεπτά πεδία.');
    const ypokatasthma = text(command.ypokatasthma);
    if (!ypokatasthma) fail('STAGE3_BULK_BRANCH_REQUIRED', 'Το υποκατάστημα είναι υποχρεωτικό.');
    const periodStart = date(command.period_start, 'period_start');
    const periodEnd = date(command.period_end, 'period_end');
    if (periodStart > periodEnd) fail('INVALID_STAGE3_BULK_PERIOD',
        'Τα όρια της περιόδου δεν είναι έγκυρα.');
    const classification = command.final_classification === 'MIXED' ? 'MIXED' : normalizeClassification(command.final_classification);
    const leaveCategory = normalizeLeaveCategory(classification, command.leave_category);
    if (!Array.isArray(command.items) || command.items.length === 0) {
        fail('STAGE3_BULK_ITEMS_REQUIRED', 'Δεν επιλέχθηκαν εγγραφές Stage 3.');
    }
    if (command.items.length > MAX_STAGE3_BULK_PREVIEW_ITEMS) {
        fail('STAGE3_BULK_LIMIT_EXCEEDED',
            `Επιτρέπονται έως ${MAX_STAGE3_BULK_PREVIEW_ITEMS} επιλεγμένες εγγραφές.`);
    }
    if (command.correction === true && command.items.length !== 1) fail('BULK_CORRECTION_FORBIDDEN','Η διόρθωση επιτρέπεται μόνο για μία ημέρα.');
    const items = command.items.map((item, index) => normalizeItem(item, index, classification, prepareItems));
    const identities = new Set();
    for (const item of items) {
        if (item.input_error) continue;
        const identity = `${item.row_id}|${item.decision_date}`;
        if (identities.has(identity)) fail('STAGE3_BULK_DUPLICATE_ITEM',
            'Η ίδια ημερήσια εγγραφή έχει επιλεγεί περισσότερες από μία φορές.');
        identities.add(identity);
    }
    return Object.freeze({ ypokatasthma, period_start: periodStart, period_end: periodEnd,
        final_classification: classification, leave_category: leaveCategory,
        ...(command.correction === true ? {correction:true} : {}),
        items: Object.freeze(items) });
}

function assertAuthoritativePreviewItem({ context, item, command }) {
    if (text(context.scope?.ypokatasthma) !== command.ypokatasthma ||
        dateKeyUtc(context.scope?.week_start) !== item.week_start ||
        dateKeyUtc(context.scope?.week_end) !== item.week_end ||
        String(context.scope?.employee_id || '') !== item.employee_id ||
        String(context.row?._id || '') !== item.row_id ||
        dateKeyUtc(context.row?.hmeromhnia) !== item.decision_date) {
        fail('STAGE3_ROW_SCOPE_MISMATCH',
            'Η ημερήσια εγγραφή δεν ανήκει στο επιλεγμένο εβδομαδιαίο πλαίσιο.', 409);
    }
    if (item.employee_kodikos && text(context.scope?.employee_kodikos) !==
        item.employee_kodikos) fail('STAGE3_EMPLOYEE_CODE_MISMATCH',
        'Ο κωδικός εργαζομένου δεν συμφωνεί με την επιλεγμένη εγγραφή.', 409);
    const dateScope = context.lifecycle?.employment_date_scope || {};
    if ((dateScope.context_only_dates || []).includes(item.decision_date) ||
        !(dateScope.authoritative_date_set || []).includes(item.decision_date)) {
        fail('STAGE3_DATE_OUTSIDE_ACTIVE_PERIOD',
            'Η ημέρα ανήκει σε άλλη περίοδο και εμφανίζεται μόνο για πλαίσιο.', 409);
    }
    const classification = item.final_classification || command.final_classification;
    assertDecisionAllowed(context, classification);
    const pending = (command.correction === true ? context.correction_options || [] : context.lifecycle?.stages?.stage3?.pending_items || []).find((candidate) =>
        String(candidate.row_id) === item.row_id && candidate.date === item.decision_date);
    if (!pending || !(pending.allowed_classifications || [])
        .includes(classification)) fail('STAGE3_CLASSIFICATION_NOT_ALLOWED',
        'Ο κοινός χαρακτηρισμός δεν επιτρέπεται για αυτή την εγγραφή.', 409);
    const currentFingerprint = buildStage3InputFingerprint(context).fingerprint;
    if (currentFingerprint !== item.expected_input_fingerprint) fail('STAGE3_INPUT_CHANGED',
        'Κάντε νέα Αναζήτηση και δοκιμάστε ξανά.', 409);
    if (Number(context.upstream?.stage3_version || 0) !== item.expected_stage3_version) {
        fail('STAGE3_VERSION_CONFLICT',
            'Η έκδοση του Σταδίου 3 άλλαξε. Κάντε νέα Αναζήτηση.', 409);
    }
    return pending;
}
function publicFailure(item, error) {
    return { row_id: item.row_id, employee_kodikos: item.employee_kodikos,
        decision_date: item.decision_date,
        code: text(error?.code) || 'STAGE3_BULK_ITEM_NOT_ELIGIBLE',
        message: error?.statusCode ? text(error.message) :
            'Η εγγραφή δεν μπορεί να ελεγχθεί αυτή τη στιγμή. Κάντε νέα Αναζήτηση.' };
}
async function mapWithConcurrency(items, worker, limit = PREVIEW_LOAD_CONCURRENCY) {
    const results = new Array(items.length); let cursor = 0;
    async function run() {
        while (cursor < items.length) {
            const index = cursor++;
            results[index] = await worker(items[index], index);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
}
function canonicalFingerprintCommand({ command, requestScope, readyItems }) {
    return { contract: 'weekly-hr-stage3-bulk-preview:v1',
        scope: { team: text(requestScope.team), company_kod: text(requestScope.company_kod),
            ypokatasthma: command.ypokatasthma, period_start: command.period_start,
            period_end: command.period_end }, final_classification: command.final_classification,
        leave_category: command.leave_category, ...(command.correction === true ? {correction:true} : {}),
        items: readyItems.map((item) => ({ employee_id: item.employee_id,
            week_start: item.week_start, week_end: item.week_end, row_id: item.row_id,
            decision_date: item.decision_date,
            expected_input_fingerprint: item.expected_input_fingerprint,
            expected_stage3_version: item.expected_stage3_version,
            ...(item.final_classification ? {final_classification:item.final_classification, leave_category:item.leave_category} : {}) }))
            .sort((a, b) => `${a.employee_id}|${a.week_start}|${a.decision_date}|${a.row_id}`
                .localeCompare(`${b.employee_id}|${b.week_start}|${b.decision_date}|${b.row_id}`)) };
}
async function buildWeeklyHrStage3BulkPreview({ command: rawCommand, requestScope = {},
    loadAuthoritativeContext, leaveCategoryLabel = '', simulateSequential = false,
    loadConcurrency = PREVIEW_LOAD_CONCURRENCY, prepareItems = false } = {}) {
    if (typeof loadAuthoritativeContext !== 'function') fail(
        'STAGE3_BULK_CONTEXT_LOADER_REQUIRED',
        'Δεν είναι διαθέσιμη η ασφαλής προεπισκόπηση Stage 3.', 503);
    const command = normalizeStage3BulkPreviewCommand(rawCommand, { prepareItems });
    const results = await mapWithConcurrency(command.items, async (selection) => {
        try {
            if (selection.input_error) throw selection.input_error;
            const context = await loadAuthoritativeContext(selection, command);
            const item = prepareItems ? { ...selection,
                expected_input_fingerprint: buildStage3InputFingerprint(context).fingerprint,
                expected_stage3_version: Number(context.upstream?.stage3_version || 0) } : selection;
            assertAuthoritativePreviewItem({ context, item, command });
            return { valid: true, context, item: { ...item,
                employee_kodikos: text(context.scope?.employee_kodikos) || item.employee_kodikos,
                employee_name: text(context.employee_name), status: 'READY',
                before: positiveClassification(context.row) || 'UNCLASSIFIED',
                after: item.final_classification || command.final_classification, outcome: 'APPLY' } };
        } catch (error) {
            return { valid: false, failure: publicFailure(selection, error) };
        }
    }, Math.max(1, Math.min(PREVIEW_LOAD_CONCURRENCY, Number(loadConcurrency) || 1)));
    if (simulateSequential && results.every((result) => result.valid)) {
        const simulations = new Map();
        const ordered = results.map((result, index) => ({ result, index })).sort((a, b) =>
            `${a.result.item.employee_id}|${a.result.item.week_start}|${a.result.item.decision_date}|${a.result.item.row_id}`
                .localeCompare(`${b.result.item.employee_id}|${b.result.item.week_start}|${b.result.item.decision_date}|${b.result.item.row_id}`));
        for (const { result } of ordered) {
            const item = result.item;
            const weekKey = `${item.employee_id}|${item.week_start}|${item.week_end}`;
            try {
                if (!simulations.has(weekKey)) simulations.set(weekKey,
                    makeSimulation(result.context));
                const simulation = simulations.get(weekKey);
                const outcome = simulation.inspect(item);
                Object.assign(item, outcome);
                if (outcome.outcome === 'APPLY') simulation.apply(item, {...command, final_classification:item.final_classification || command.final_classification, leave_category:item.final_classification ? item.leave_category : command.leave_category});
                else {
                    item.after = outcome.automatic_classification;
                    item.explanation = 'Η ημέρα επιλύεται αυτόματα από προηγούμενες ' +
                        'αποφάσεις της ίδιας μαζικής ενημέρωσης και δεν θα λάβει ' +
                        'τον επιλεγμένο χαρακτηρισμό.';
                }
            } catch (error) {
                result.valid = false;
                result.failure = publicFailure(item, error);
            }
        }
    }
    const items = results.filter((result) => result.valid).map((result) => result.item);
    const invalidItems = results.filter((result) => !result.valid).map((result) => result.failure);
    const canApply = invalidItems.length === 0;
    const previewFingerprint = canApply ? crypto.createHash('sha256').update(stableStringify(
        canonicalFingerprintCommand({ command, requestScope, readyItems: items })
    )).digest('hex') : '';
    return { can_apply: canApply, selected_count: command.items.length,
        will_apply_count: items.filter((item) => item.outcome === 'APPLY').length,
        auto_satisfied_count: items.filter((item) =>
            item.outcome === 'AUTO_SATISFIED').length,
        employee_count: new Set(items.map((item) => item.employee_id)).size,
        classification: command.final_classification,
        leave_category: ['LEAVE', 'SICKNESS'].includes(command.final_classification)
            ? { value: command.leave_category,
                label: text(leaveCategoryLabel) || command.leave_category } : null,
        preview_fingerprint: previewFingerprint, items, invalid_items: invalidItems };
}

module.exports = { MAX_STAGE3_BULK_PREVIEW_ITEMS, PREVIEW_LOAD_CONCURRENCY,
    normalizeStage3BulkPreviewCommand, assertAuthoritativePreviewItem,
    canonicalFingerprintCommand, buildWeeklyHrStage3BulkPreview };
