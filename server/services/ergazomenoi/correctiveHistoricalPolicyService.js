'use strict';

const { createHash } = require('node:crypto');
const { dateKeyUtc, startOfWeekMondayUtc } = require('../../utils/date/mondaySundayWeek');
const FIELD = 'xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta';
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
function validValue(value) { return Number.isSafeInteger(value) && value >= 0; }
function missing(snapshot) {
    return !validValue(snapshot.policy_context?.suspicious_short_card_policy?.[FIELD]);
}
function coverage(snapshot) {
    const dates = (snapshot.weekly_calculation_context?.rows || snapshot.daily_results || [])
        .map(row => String(row.hmeromhnia instanceof Date ? row.hmeromhnia.toISOString() : row.hmeromhnia).slice(0, 10)).sort();
    return { from: dates[0], to: dates.at(-1) };
}
function invalid() {
    return Object.assign(new Error('Η συμπλήρωση της ιστορικής ανοχής σταμάτησε επειδή λείπει έγκυρη επιβεβαιωμένη τεκμηρίωση. ' +
        '1. Καταχωρίστε ακέραια μη αρνητικά λεπτά για την εξεταζόμενη περίοδο. ' +
        '2. Επιβεβαιώστε την ιστορική τιμή ή ανανεώστε την προεπισκόπηση αν έχει ήδη πιστοποιηθεί. ' +
        'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_HISTORICAL_POLICY_INVALID.'),
    { code: 'CORRECTIVE_HISTORICAL_POLICY_INVALID', statusCode: 409 });
}
function supplement(snapshot, input) {
    if (!missing(snapshot) || !input || typeof input !== 'object' || Array.isArray(input)) throw invalid();
    const keys = ['value', 'from', 'to', 'source', 'reason', 'confirmed'];
    if (Object.keys(input).some(key => !keys.includes(key)) || input.confirmed !== true ||
        !Number.isSafeInteger(input.value) || input.value < 0) throw invalid();
    for (const key of ['from', 'to']) {
        if (typeof input[key] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input[key]) ||
            !Number.isFinite(+new Date(input[key])) || new Date(input[key]).toISOString().slice(0, 10) !== input[key]) throw invalid();
    }
    const range = coverage(snapshot);
    if (snapshot.scope?.period_start) {
        const period = periodCoverage(snapshot.scope);
        range.from = range.from < period.from ? period.from : range.from;
        range.to = range.to > period.to ? period.to : range.to;
    }
    if (!range.from || input.from > range.from || input.to < range.to || input.from > input.to) throw invalid();
    const text = key => typeof input[key] === 'string' ? input[key].trim() : '';
    if (!text('source') || !text('reason') || text('source').length > 2000 || text('reason').length > 2000) throw invalid();
    const evidence = { field: FIELD, value: input.value, from: input.from, to: input.to,
        source: text('source'), reason: text('reason'), confirmed: true };
    const copy = canonicalize(snapshot);
    copy.policy_context ||= {};
    copy.policy_context.suspicious_short_card_policy ||= {};
    copy.policy_context.suspicious_short_card_policy[FIELD] = input.value;
    return { snapshot: copy, evidence };
}
function periodCoverage(scope) {
    const key = value => new Date(value).toISOString().slice(0, 10);
    return { from: key(scope.period_start), to: key(scope.period_end) };
}
function periodConfirmation(scope, input) {
    if (input?.confirmed !== true || !Number.isSafeInteger(input.value) || input.value < 0) throw invalid();
    const range = periodCoverage(scope);
    return { value: input.value, ...range, confirmed: true,
        source: 'Ρητή επιβεβαίωση εξουσιοδοτημένου χρήστη για την εταιρική περίοδο ' + range.from + ' – ' + range.to,
        reason: 'Επιβεβαιώθηκε εταιρική ανοχή πρόωρης αποχώρησης ' + input.value + ' λεπτών για ολόκληρη την περίοδο.' };
}
function certifiedForPeriod(records, scope) {
    const range = periodCoverage(scope);
    const valid = records.filter(record => record?.confirmed === true && record.attested_by &&
        record.attested_at && record.field === FIELD && record.from === range.from && record.to === range.to &&
        Number.isSafeInteger(record.value) && record.value >= 0);
    if (new Set(valid.map(record => record.value)).size > 1) throw invalid();
    if (!valid.length) return null;
    const { value, from, to, source, reason, confirmed } = valid[0];
    return { value, from, to, source, reason, confirmed };
}
function certificationFingerprint(scope, evidence) {
    return createHash('sha256').update(JSON.stringify(canonicalize({ team: scope.team,
        company_kod: scope.company_kod, ...periodCoverage(scope), evidence }))).digest('hex');
}
function originalCertification(records, scope) {
    const terms = certifiedForPeriod(records, scope);
    if (!terms) return null;
    const record = records.find(item => certifiedForPeriod([item], scope));
    const { certificate_fingerprint: fingerprint, ...evidence } = record;
    const expected = certificationFingerprint(scope, evidence);
    if (fingerprint && fingerprint !== expected) throw invalid();
    return { terms, evidence: { ...evidence, certificate_fingerprint: expected } };
}
async function loadCompanyCertifications({ scope, session, claim }, { companyModel, auditModel }) {
    if (claim) {
        // Force a write conflict between concurrent first approvals for this company.
        const result = await companyModel.updateOne({ _id: scope.company_kod, team: scope.team },
            { $inc: { __v: 1 } }, { session });
        if (result.matchedCount !== 1) throw invalid();
    }
    const records = await auditModel.find({ team: scope.team, company_kod: scope.company_kod,
        period_start: scope.period_start, period_end: scope.period_end, event_type: 'CORRECTIVE_CALCULATION',
        'details.historical_policy_supplement.confirmed': true })
        .select('details.historical_policy_supplement').sort({ occurred_at: 1, _id: 1 }).session(session).lean();
    return records.map(record => record.details.historical_policy_supplement);
}
async function previousPeriodPolicy({ snapshot, scope, commands, session, loadCertified, loadFrozen }) {
    const { from } = periodCoverage(scope);
    const firstMonday = dateKeyUtc(startOfWeekMondayUtc(from));
    if (firstMonday === from || !commands.some(command => command.date >= from &&
        dateKeyUtc(startOfWeekMondayUtc(command.date)) === firstMonday &&
        snapshot.weekly_calculation_context?.rows?.some(row => String(row.kodikos) === command.employee_kodikos &&
            dateKeyUtc(row.hmeromhnia) >= firstMonday && dateKeyUtc(row.hmeromhnia) < from))) return null;
    const previousEnd = new Date(Date.parse(from) - 86400000);
    const previous = { ...scope, period_end: previousEnd,
        period_start: new Date(Date.UTC(previousEnd.getUTCFullYear(), previousEnd.getUTCMonth(), 1)) };
    const certified = loadCertified ? originalCertification(await loadCertified({ scope: previous, session, claim: false }), previous) : null;
    const frozen = loadFrozen ? await loadFrozen({ scope: previous, session }) : null;
    const frozenValue = frozen?.frozen_snapshot?.policy_context?.suspicious_short_card_policy?.[FIELD];
    if (validValue(frozenValue) && certified && certified.terms.value !== frozenValue) throw invalid();
    if (validValue(frozenValue)) return { ...periodCoverage(previous), value: frozenValue,
        baseline_fingerprint: frozen.frozen_snapshot_fingerprint };
    return certified ? { ...periodCoverage(previous), value: certified.terms.value,
        certificate_fingerprint: certified.evidence.certificate_fingerprint } : null;
}
function capture(policy) {
    if (typeof policy?.apoysies_meionoyn_apodoxes !== 'boolean' ||
        !Number.isSafeInteger(policy?.[FIELD]) || policy[FIELD] < 0)
        throw Object.assign(new Error('Η οριστικοποίηση σταμάτησε επειδή δεν έχουν καταγραφεί πλήρεις εταιρικές ρυθμίσεις απουσιών και ανοχής διαλείμματος. ' +
            '1. Ελέγξτε τις δύο ρυθμίσεις στην εταιρεία. 2. Υπολογίστε και ελέγξτε ξανά την περίοδο πριν από την οριστικοποίηση. ' +
            'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_SNAPSHOT_POLICY_REQUIRED.'),
        { code: 'CORRECTIVE_SNAPSHOT_POLICY_REQUIRED', statusCode: 409 });
    return canonicalize(policy);
}
// Current company reads may be lean/native, so Mongoose has not applied its
// existing defaults. This is never used to repair a historical frozen policy.
function withCurrentCompanyDefaults(policy) {
    if (!policy || typeof policy !== 'object') return policy;
    const copy = { ...policy };
    const schema = require('../../models/companies').CompaniesModel.schema;
    for (const field of ['apoysies_meionoyn_apodoxes', FIELD])
        if (copy[field] === undefined) copy[field] = schema.path(field).getDefault();
    return copy;
}
function captureCurrentCompanyPolicy(policy) { return capture(withCurrentCompanyDefaults(policy)); }
module.exports = { validValue, originalCertification, certificationFingerprint, loadCompanyCertifications, previousPeriodPolicy, invalid, periodCoverage, periodConfirmation, certifiedForPeriod, FIELD, missing, coverage, supplement, capture, withCurrentCompanyDefaults, captureCurrentCompanyPolicy };
