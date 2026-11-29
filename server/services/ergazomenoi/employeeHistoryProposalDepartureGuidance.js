'use strict';

// Presentation only: describe an existing rejection, never decide acceptance.
const P = require('./employeeHistoryApprovedProposalContract');
const C = require('./employeeHistoryAutomaticReconstructionContract');
const A = require('./employeeHistoryAutomaticReconstructionApplyContract');
const labels = require('../../../public/js/ergazomenoi/genika/employeeHistoryFieldLabels');
const { calendarDate } = require('../../utils/ergazomenoi/employmentProfileContract');
const day = value => calendarDate(value)?.toISOString().slice(0, 10) || null;
const displayDate = value => day(value)?.split('-').reverse().join('/');
const retry = 'Πατήστε «Έλεγχος πριν από την εφαρμογή», πάνω από τον πίνακα ΠΡΙΝ / ΜΕΤΑ.';
const special = 'Ανοίξτε την καρτέλα του εργαζομένου και χρησιμοποιήστε την ειδική διαδικασία αποχώρησης.';
const inlineInstructions = 'Εδώ διορθώνετε μόνο παλαιά αποχώρηση. Μπορείτε να διορθώσετε μαζί και τα υπόλοιπα επεξεργάσιμα πεδία της ίδιας εγγραφής.\n' +
    '1. Εάν η ημερομηνία λείπει από το Ιστορικό, πρέπει να υπάρχει ήδη στα Σταθερά Στοιχεία του εργαζομένου. Στην περίπτωση αυτή συμπληρώστε και την «Αιτιολογία μεταβολών» στο τέλος του πίνακα ΠΡΙΝ / ΜΕΤΑ.\n' +
    '2. Εάν χρειάζεται να αλλάξει και η ημερομηνία ισχύος των όρων εργασίας, συμπληρώστε το πεδίο «Ημ/νία Ισχύος Όρων Εργασίας Έως» στη στήλη ΜΕΤΑ.\n' +
    '3. Αφήστε το ΜΕΤΑ κενό εάν δεν θέλετε να αλλάξετε την ημερομηνία.\n' +
    `4. ${retry}\nΔεν αποθηκεύεται αλλαγή με τη συμπλήρωση των πεδίων ή με αυτόν τον έλεγχο.`;

function failure(reason, type, details = {}) {
    return Object.assign(P.failure(reason, 422), { departureGuidance: { type, ...details } });
}

function canonicalGuidance(canonical, { input, original, candidate, projected }) {
    if (!canonical) return null;
    // Explain only changes actually required by the strict checker. This does
    // not accept a plan, fill a value, or waive any other row's protection.
    const updates = canonical.rowsToUpdate || [];
    if (canonical.status === 'AUTO_REPAIRABLE' && canonical.cleanupRequired === true &&
        !Object.keys(canonical.employeePatch || {}).length &&
        !canonical.rowsToDelete.length && !canonical.rowsToInsert.length &&
        updates.length === 1 && updates[0].historyId === String(original._id) &&
        A.equal(Object.keys(updates[0].patch), [C.END]) &&
        day(updates[0].patch[C.END]) === day(candidate[C.DEPARTURE]) && day(candidate[C.DEPARTURE]))
        return { type: 'END_REQUIRED', requiredDate: day(updates[0].patch[C.END]) };
    if (canonical.diagnostics?.reason !== 'CONFLICTING_PROFILE_EVENTS') return null;
    const ids = new Set(canonical.diagnostics.historyIds);
    const rows = projected.filter(row => ids.has(String(row._id)))
        .map(row => String(row._id) === String(original._id) ? candidate : row);
    const meaningful = value => value !== undefined && value !== null && value !== '' &&
        (typeof value !== 'number' || Number.isFinite(value));
    const fields = require('./employeeHistoryCanonicalizationService').PROFILE_EQUIVALENCE_FIELDS
        .filter(field => labels[field] && new Set(rows.filter(row => meaningful(row[field]))
            .map(row => A.stringify(row[field]))).size > 1);
    const types = rows.map(row => require('../../utils/ergazomenoi/employmentTypeSemantics')
        .resolveEmploymentTypeSemantics(row)).filter(type => type.hasEvidence);
    if (new Set(types.map(type => type.comparisonKey)).size > 1) fields.push('typos_apasxolhshs');
    const archived = require('./employeeHistoryArchiveStateService').archivedIds(input);
    return { type: 'PROFILE_CONFLICT', fields, rows: rows.map(row => ({
        sequence: /^\d{1,6}$/.test(String(row.aa_eggrafhs)) ? String(row.aa_eggrafhs) : 'χωρίς αρίθμηση',
        from: day(row[C.START]), archived: archived.has(String(row._id)) })) };
}

function plannerFailure(plan, context) {
    const canonical = plan.canonicalResult || plan.canonicalBefore;
    const details = canonicalGuidance(canonical, context) || { type: 'PLANNER_BLOCKED', reason: plan.reason };
    const error = failure('DEPARTURE_PROTECTED', details.type, details);
    error.blockedChecks = [plan.reason];
    return error;
}

function separateFailure(plan, original, patch) {
    const selectedId = String(original._id);
    const historyPatch = plan.historyPatches[selectedId] || {};
    const end = day(historyPatch[C.END]);
    // A date is shown only if the accepted plan explicitly requires it on this
    // row and every planned change can be reviewed here. No new plan is made.
    const local = Object.entries(plan.historyPatches).every(([id, values]) => id === selectedId &&
        Object.keys(values).every(field => [C.DEPARTURE, C.END].includes(field))) &&
        Object.keys(plan.currentPatch).every(field => [C.DEPARTURE, C.END, 'employment_departure_restore'].includes(field));
    if (local && end && (!Object.hasOwn(plan.currentPatch, C.END) || A.equal(historyPatch[C.END], plan.currentPatch[C.END])) &&
        (!Object.hasOwn(patch, C.END) || !A.equal(patch[C.END], historyPatch[C.END])))
        return failure('DEPARTURE_SEPARATE', 'END_REQUIRED', { requiredDate: end });
    return failure('DEPARTURE_SEPARATE', 'SPECIAL_PROCESS');
}

function presentation(error, { retryAction = retry } = {}) {
    const g = error.departureGuidance;
    if (!g) return null;
    let problem, steps;
    switch (g.type) {
    case 'END_REQUIRED':
        problem = 'Για να ολοκληρωθεί η διόρθωση, χρειάζεται να συμπληρώσετε και τη λήξη των όρων εργασίας. Οι υπόλοιπες διορθώσεις σας διατηρούνται.';
        steps = [`Στον πίνακα ΠΡΙΝ / ΜΕΤΑ, συμπληρώστε και το πεδίο «Ημ/νία Ισχύος Όρων Εργασίας Έως» στη στήλη ΜΕΤΑ${displayDate(g.requiredDate) ? ` με ${displayDate(g.requiredDate)}` : ''}.`, retry];
        break;
    case 'EVIDENCE_REQUIRED':
        problem = 'Η ημερομηνία αποχώρησης λείπει από το Ιστορικό. Για να συμπληρωθεί, χρειάζεται αιτιολογία.';
        steps = ['Συμπληρώστε το πεδίο «Αιτιολογία μεταβολών» στο τέλος του πίνακα ΠΡΙΝ / ΜΕΤΑ. Γράψτε γιατί διορθώνετε την παλαιά αποχώρηση.', retry];
        break;
    case 'EVIDENCE_MISMATCH':
        problem = 'Η ημερομηνία αποχώρησης που συμπληρώσατε δεν επιβεβαιώνεται από τα ήδη καταχωρισμένα στοιχεία του εργαζομένου.';
        steps = ['Ελέγξτε την «Ημ/νία Αποχώρησης» στα Σταθερά Στοιχεία του εργαζομένου.', 'Στον πίνακα ΠΡΙΝ / ΜΕΤΑ, συμπληρώστε την ίδια καταχωρισμένη ημερομηνία στο πεδίο «Ημ/νία Αποχώρησης», στη στήλη ΜΕΤΑ. Αν τα στοιχεία δεν συμφωνούν, χρησιμοποιήστε την ειδική διαδικασία αποχώρησης στην καρτέλα του εργαζομένου.', retry];
        break;
    case 'NO_RECORDED_DEPARTURE':
        problem = 'Δεν υπάρχει ήδη καταχωρισμένη αποχώρηση στα Σταθερά Στοιχεία. Εδώ δεν επιτρέπεται να καταχωρίσετε νέα αποχώρηση.';
        steps = [special, 'Επιστρέψτε εδώ μόνο αν χρειάζεται διόρθωση παλαιάς αποχώρησης.'];
        break;
    case 'DATE': {
        const fields = (g.fields || [g.field || C.DEPARTURE]).map(field => labels[field]).filter(Boolean);
        problem = g.check === 'DATE_RANGE_REVERSED' ? 'Η ημερομηνία έναρξης είναι μετά την ημερομηνία λήξης.' :
            g.check === 'DATE_OUTSIDE_EMPLOYMENT_CYCLE' ?
                (g.values?.date < g.values?.hire ? 'Η ημερομηνία που συμπληρώσατε είναι πριν από την πρόσληψη.' : 'Η ημερομηνία που συμπληρώσατε είναι μετά την αποχώρηση.') :
                g.check === 'BEFORE_HIRE' ? 'Η ημερομηνία αποχώρησης είναι πριν από την πρόσληψη.' : 'Η ημερομηνία αποχώρησης δεν είναι έγκυρη.';
        steps = [`Στον πίνακα ΠΡΙΝ / ΜΕΤΑ, ελέγξτε ${fields.length > 1 ? 'τα πεδία' : 'το πεδίο'} ${fields.map(field => `«${field}»`).join(' και ')} στη στήλη ΜΕΤΑ. Συμπληρώστε τη σωστή ημερομηνία.`, retry];
        break;
    }
    case 'PROFILE_CONFLICT': {
        const records = g.rows.map(row => `${row.sequence}${displayDate(row.from) ? ` (από ${displayDate(row.from)})` : ''}`);
        const archived = g.rows.filter(row => row.archived).map(row => row.sequence);
        problem = `Ο έλεγχος σταμάτησε επειδή οι εγγραφές Ιστορικού ${records.join(' και ')} έχουν διαφορετικούς όρους για την ίδια περίοδο.` +
            (g.fields.length ? ` Διαφέρουν τα πεδία: ${g.fields.map(field => `«${labels[field]}»`).join(', ')}.` : '') +
            (archived.length ? ` Η αρχειοθετημένη εγγραφή ${archived.join(', ')} διατηρεί την επιχειρησιακή της ισχύ και εξακολουθεί να συμμετέχει στον έλεγχο.` : '') +
            ' Η συμπλήρωση μόνο της ημερομηνίας λήξης δεν διορθώνει αυτή τη σύγκρουση.';
        steps = ['Αποθηκεύστε τις συμπληρώσεις σας με «Αποθήκευση XLSX στον υπολογιστή».',
            'Ελέγξτε από τα πρωτότυπα στοιχεία ποιες ημερομηνίες και ποιοι όροι ίσχυαν για καθεμία από τις παραπάνω εγγραφές. Ζητήστε από τον διαχειριστή Ιστορικού να τακτοποιήσει τη μεταξύ τους σύγκρουση, διατηρώντας τις συνδεδεμένες καταχωρίσεις και τα οριστικοποιημένα αποτελέσματα.', retry];
        break;
    }
    case 'PLANNER_BLOCKED':
        problem = ['HIRE_OR_REHIRE_BETWEEN_DEPARTURES', 'EMPLOYMENT_CYCLE_OVERLAP'].includes(g.reason) ?
            'Η ημερομηνία αποχώρησης συγκρούεται με άλλη περίοδο εργασίας του εργαζομένου.' :
            g.reason === 'CURRENT_AND_HISTORY_DEPARTURE_NOT_UNIQUE_OR_EQUAL' ?
                'Η αποχώρηση στα Σταθερά Στοιχεία δεν συμφωνεί με μία μόνο καταχωρισμένη αποχώρηση στο Ιστορικό.' :
            g.reason === 'HISTORY_COVERAGE_MISSING' ? 'Υπάρχουν ημέρες χωρίς καταχωρισμένους όρους εργασίας.' :
            g.reason === 'EARLIER_DEPARTURE_WOULD_REQUIRE_UNPROVEN_END_CHANGE' ?
                'Η νέα αποχώρηση είναι πριν από τη λήξη των όρων εργασίας. Δεν επιβεβαιώθηκε ότι επιτρέπεται να αλλάξουν μαζί αυτές οι ημερομηνίες.' :
                'Η διόρθωση αποχώρησης δεν μπορεί να ολοκληρωθεί εδώ με τα ήδη καταχωρισμένα στοιχεία.';
        steps = ['Ελέγξτε την «Ημ/νία Αποχώρησης» στη στήλη ΜΕΤΑ του πίνακα ΠΡΙΝ / ΜΕΤΑ και τις ημερομηνίες πρόσληψης και λήξης των όρων εργασίας του εργαζομένου.', special];
        break;
    default:
        problem = 'Η διόρθωση αυτής της αποχώρησης χρειάζεται την ειδική διαδικασία του εργαζομένου.';
        steps = ['Ελέγξτε το πεδίο «Ημ/νία Αποχώρησης» στον πίνακα ΠΡΙΝ / ΜΕΤΑ.', special];
    }
    return `${problem}\n${steps.map((step, index) => `${index + 1}. ${step === retry ? retryAction : step}`).join('\n')}\nΔεν αποθηκεύτηκε καμία αλλαγή. Οι συμπληρώσεις σας παραμένουν στην καρτέλα.`;
}

function previewMessage(result) {
    return 'Ο έλεγχος της διόρθωσης αποχώρησης ολοκληρώθηκε. Δεν αποθηκεύτηκε καμία αλλαγή.\n' +
        '1. Ελέγξτε όλες τις διορθώσεις στον πίνακα αλλαγών που εμφανίζεται παρακάτω.\n' +
        (result.approved !== true ?
            '2. Στο πεδίο «Έγκριση μεταβολών», πάνω από τον πίνακα ΠΡΙΝ / ΜΕΤΑ, επιλέξτε «Ναι».\n3. Πατήστε ξανά «Έλεγχος πριν από την εφαρμογή».' :
            result.executionEnabled === true ? '2. Πατήστε «Εφαρμογή στο Ιστορικό» για να αποθηκευτούν οι αλλαγές.' :
                '2. Ζητήστε από τον διαχειριστή να ελέγξει γιατί δεν είναι διαθέσιμο το κουμπί «Εφαρμογή στο Ιστορικό».');
}

module.exports = { inlineInstructions, failure, plannerFailure, canonicalGuidance, separateFailure, presentation, previewMessage };
