'use strict';

const { dateKeyUtc, startOfWeekMondayUtc, endOfWeekSundayUtc, addDaysUtc } = require('../../utils/date/mondaySundayWeek');
const { createHash } = require('node:crypto');
const { canonicalize } = require('./apasxoliseisPeriodFrozenSnapshotService');
const athensCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens',
    year: 'numeric', month: '2-digit', day: '2-digit' });

function athensBusinessDate(now = new Date()) {
    return athensCalendar.format(now);
}

function monthlyCalculationReady(scope, control, now = new Date()) {
    const end = dateKeyUtc(scope.period_end);
    if (!end || athensBusinessDate(now) <= end) return false;
    if (control?.historical_reconstruction_status === 'COMPLETED') return true;
    const completion = new Date(control?.last_successful_calculation_at || NaN);
    return Number(control?.successful_calculation_version) > 0 &&
        Number.isFinite(completion.getTime()) && athensBusinessDate(completion) > end;
}

function interimError(code, reason, action, { uncertain = false } = {}) {
    return Object.assign(new Error(`${reason} 1. ${action} 2. Επαναλάβετε τον ενδιάμεσο Υπολογισμό και τον Έλεγχο. `
        + (uncertain ? 'Δεν επιβεβαιώθηκε η αποθήκευση των ενδιάμεσων αποτελεσμάτων. ' : 'Δεν αποθηκεύτηκε αλλαγή από αυτή την ενέργεια. ')
        + `Κωδικός αναφοράς: ${code}`), { code, statusCode: 409 });
}

const batchScope = Symbol('employee batch scope');

function allowFullMonthInterim(scope) {
    return Object.defineProperty({ ...scope }, batchScope, { value: true });
}

function validateInterimRange(scope, from, through, today) {
    const first = dateKeyUtc(from);
    const last = dateKeyUtc(through);
    const monthStart = dateKeyUtc(scope.period_start);
    const monthEnd = dateKeyUtc(scope.period_end);
    if (!first || !last || first > last || first < monthStart || last > monthEnd ||
        (first === monthStart && last === monthEnd && !scope[batchScope])) {
        throw interimError('PERIOD_CONTROL_SCOPE_MISMATCH',
            'Ο ενδιάμεσος υπολογισμός ή έλεγχος σταμάτησε επειδή οι ημερομηνίες δεν ορίζουν τμήμα της ενεργής περιόδου.',
            'Επιλέξτε ημερομηνίες μέσα στην ενεργή περίοδο και ελέγξτε το παράρτημα.');
    }
    if (last >= today) throw interimError('EMPLOYMENT_INTERIM_DAY_NOT_COMPLETE',
        'Ο ενδιάμεσος υπολογισμός ή έλεγχος σταμάτησε επειδή το διάστημα περιλαμβάνει ημέρα που δεν έχει ολοκληρωθεί.',
        'Ορίστε ως λήξη την τελευταία ολοκληρωμένη ημέρα ή προγενέστερη ημερομηνία.');
    return { from: first, through: last };
}

function assertInterimCardsReceived(rows) {
    if (rows.some(row => row.ergani_pipeline?.cards_pending !== false)) {
        throw interimError('ERGANI_CARDS_REQUIRED_BEFORE_CALCULATION',
            'Ο ενδιάμεσος υπολογισμός σταμάτησε επειδή δεν επιβεβαιώνεται η λήψη Καρτών για όλες τις επιλεγμένες ημέρες.',
            'Εκτελέστε Λήψη Ψηφιακών Καρτών για το ίδιο παράρτημα και διάστημα.');
    }
}

function interimWeekKey(row) {
    return `${row.kodikos}|${dateKeyUtc(startOfWeekMondayUtc(row.hmeromhnia))}`;
}

function classifyInterimWeeks(rows, through) {
    const groups = new Map();
    for (const row of rows) {
        const key = interimWeekKey(row);
        const date = dateKeyUtc(row.hmeromhnia);
        if (!groups.has(key)) groups.set(key, { dates: new Set(), sunday: dateKeyUtc(endOfWeekSundayUtc(date)) });
        const week = groups.get(key);
        if (week.dates.has(date)) throw interimError('EMPLOYMENT_INTERIM_DUPLICATE_DAY',
            'Ο ενδιάμεσος υπολογισμός σταμάτησε επειδή βρέθηκαν δύο εγγραφές για την ίδια ημέρα εργαζομένου.',
            'Ζητήστε από την υποστήριξη να ελέγξει τις ημερήσιες εγγραφές.');
        week.dates.add(date);
    }
    return new Map([...groups].map(([key, { dates, sunday }]) => [key, sunday > through
        ? 'OPEN_WEEK_PENDING_COMPLETION' : dates.size === 7 ? 'COMPLETE' : 'WEEK_EVIDENCE_INCOMPLETE']));
}

function earlierCalendarDay(day) {
    return dateKeyUtc(addDaysUtc(day, -1));
}

function interimFrozenRevision(rows) {
    return createHash('sha256').update(JSON.stringify(canonicalize(rows))).digest('hex');
}

module.exports = { allowFullMonthInterim, athensBusinessDate, validateInterimRange, assertInterimCardsReceived,
    interimError, interimWeekKey, classifyInterimWeeks, earlierCalendarDay, interimFrozenRevision,
    monthlyCalculationReady };
