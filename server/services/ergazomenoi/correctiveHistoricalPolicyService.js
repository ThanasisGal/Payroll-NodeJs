'use strict';

const FIELD = 'xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta';
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
function missing(snapshot) {
    return !Object.hasOwn(snapshot.policy_context?.suspicious_short_card_policy || {}, FIELD);
}
function coverage(snapshot) {
    const dates = (snapshot.weekly_calculation_context?.rows || snapshot.daily_results || [])
        .map(row => String(row.hmeromhnia instanceof Date ? row.hmeromhnia.toISOString() : row.hmeromhnia).slice(0, 10)).sort();
    return { from: dates[0], to: dates.at(-1) };
}
function invalid() {
    return Object.assign(new Error('Η συμπλήρωση της ιστορικής ανοχής σταμάτησε επειδή λείπει έγκυρη επιβεβαιωμένη τεκμηρίωση. ' +
        '1. Καταχωρίστε ακέραια μη αρνητικά λεπτά και διάστημα που καλύπτει τις επηρεαζόμενες εβδομάδες. ' +
        '2. Συμπληρώστε πηγή και αιτιολογία και επιβεβαιώστε την ιστορική τιμή. ' +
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
module.exports = { FIELD, missing, coverage, supplement, capture, withCurrentCompanyDefaults, captureCurrentCompanyPolicy };
