'use strict';
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./employmentReviewGuidance'));
    else root.EmploymentReviewGuidanceUi = factory(root.EmploymentReviewGuidance);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (guidance) {
    const introductions = Object.freeze({
        STAGE1: 'Ελέγξτε τις εκκρεμείς ημέρες και επιβεβαιώστε τον έλεγχο των εβδομάδων.',
        STAGE2: 'Εξετάστε τις εκκρεμείς αποφάσεις μεταφοράς ρεπό.',
        STAGE3: 'Χαρακτηρίστε τις ημέρες που απομένουν προς τελική απόφαση.'
    });
    const escape = value => String(value ?? '').replace(/[&<>"']/g, ch =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[ch]);
    const formatDate = value => {
        const key = guidance.dateKey(value);
        return key ? key.slice(8, 10) + '/' + key.slice(5, 7) + '/' + key.slice(0, 4) : '';
    };
    function stage4DeferredToNextPeriod(payload) {
        const lifecycle = payload.lifecycle_projection || {};
        const stage = lifecycle.stages?.stage4 || {};
        if (stage.business_status === 'DEFERRED_TO_NEXT_PERIOD') return true;
        if (stage.business_status !== 'OPEN' || stage.history_pending !== true ||
            stage.pending_count > 0 || stage.blockers?.length || stage.pending_reasons?.length) return false;
        const dateScope = lifecycle.employment_date_scope || {};
        const start = guidance.dateKey(payload.scope?.period_start || dateScope.period_start);
        const end = guidance.dateKey(payload.scope?.period_end || dateScope.period_end);
        if (!start?.endsWith('-01') || !end || end !== new Date(Date.UTC(Number(start.slice(0, 4)),
            Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10)) return false;
        const history = (stage.diagnostics || []).filter(item => item.code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED');
        return history.length > 0 && history.every(item => item.dates?.length &&
            item.dates.every(date => guidance.dateKey(date) > end)) &&
            guidance.dateKey(payload.scope?.week_start) <= end && guidance.dateKey(payload.scope?.week_end) > end &&
            (dateScope.authoritative_date_set || []).some(date => date >= start && date <= end);
    }
    function issues(payload = {}, stageKey = 'STAGE1') {
        const stage = payload.lifecycle_projection?.stages?.[stageKey.toLowerCase()] || {};
        if (['COMPLETED', 'DEFERRED_TO_NEXT_PERIOD'].includes(stage.business_status)) return [];
        if (stageKey === 'STAGE4' && stage4DeferredToNextPeriod(payload)) return [];
        const codes = [...new Set([...(stage.blockers || []), ...(stage.pending_reasons || [])])];
        if (stageKey === 'STAGE4' && stage.history_pending === true && stage.all_results_documented === false) {
            codes.push('EMPLOYEE_HISTORY_COVERAGE_REQUIRED');
        }
        if (stage.business_status === 'STALE') codes.unshift('STAGE1_INPUT_CHANGED');
        if (!codes.length && (stage.business_status === 'BLOCKED' ||
            (stageKey === 'STAGE4' && Number(stage.pending_count) > 0))) codes.push('UNKNOWN');
        return [...new Set(codes)].map(code => {
            const details = (stage.diagnostics || []).filter(item => item.code === code);
            const specificDates = details.flatMap(item => item.dates || []);
            // General pending days are not evidence of a history coverage gap.
            // Older stored responses can identify the block without diagnosing
            // which dates or which structural history defect caused it.
            const pendingDates = details.length || code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'
                ? [] : stage.pending_dates || [];
            // A stale stored attestation is not a failed concurrent write.
            const description = stage.business_status === 'STALE' && code === 'STAGE1_INPUT_CHANGED'
                ? { ...guidance.describe(code),
                    message: 'Η προηγούμενη επιβεβαίωση δεν αντιστοιχεί στα διαθέσιμα στοιχεία της εβδομάδας.',
                    why: 'Η αποθηκευμένη επιβεβαίωση χρειάζεται έλεγχο πριν επιτραπεί η συνέχιση.',
                    steps: ['Ελέγξτε τη διάγνωση της εβδομάδας και τις αναφερόμενες ημέρες.',
                        'Χρησιμοποιήστε μόνο την επιτρεπόμενη ενέργεια του ενεργού σταδίου. Αν η περίοδος είναι οριστικοποιημένη, ζητήστε έλεγχο από τον αρμόδιο υπεύθυνο.'],
                    next: 'Έλεγχος της προηγούμενης επιβεβαίωσης με διατήρηση των εγκεκριμένων αποφάσεων.' }
                : stageKey === 'STAGE4' && code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'
                    ? { ...guidance.describe(code),
                        message: 'Χρειάζεται επιβεβαίωση των ιστορικών όρων εργασίας.',
                        why: 'Δεν προκύπτουν μοναδικοί και έγκυροι όροι για τις αναφερόμενες ημέρες. Το αντίστοιχο εβδομαδιαίο αποτέλεσμα παραμένει ατεκμηρίωτο.',
                        steps: ['Πατήστε «Εντοπισμός ημέρας / εβδομάδας» και σημειώστε τον εργαζόμενο και τις ημερομηνίες.',
                            'Στο Ιστορικό του εργαζομένου ελέγξτε τις επικαλυπτόμενες εγγραφές ή το κενό κάλυψης που αναφέρεται εδώ.',
                            'Ζητήστε από τον αρμόδιο υπεύθυνο να επιβεβαιώσει τους ισχύοντες όρους. Οι αποθηκευμένοι ημερήσιοι χαρακτηρισμοί παραμένουν έγκυροι.'],
                        next: 'Η προβολή δεν αποθήκευσε αλλαγές.' }
                    : guidance.describe(code);
            return { code, ...description, dates: [...new Set(
                [...specificDates, ...pendingDates].map(guidance.dateKey).filter(Boolean))].sort(),
            evidence: details.map(item => ({ dates: item.dates || [], facts: item.evidence || {} })),
            reference: guidance.reference(code) };
        });
    }
    const weeklyIssue = issue => issue.presentation_scope === 'WEEK' || !issue.dates.length;
    function targetIssues(payload, stageKey = 'STAGE1', date = null, all = false) {
        return issues(payload, stageKey).filter(issue => stageKey === 'STAGE1'
            ? (date ? !weeklyIssue(issue) && issue.dates.includes(date) : weeklyIssue(issue))
            : all || (date ? issue.dates.includes(date) : !issue.dates.length));
    }
    function unmatchedReadWarnings(warnings = [], payloads = []) {
        const covered = new Map();
        payloads.forEach(payload => {
            const employee = String(payload.scope?.employee_kodikos || '').trim();
            if (!employee) return;
            if (!covered.has(employee)) covered.set(employee, new Map());
            issues(payload).forEach(issue => {
                const byCode = covered.get(employee);
                if (!byCode.has(issue.code)) byCode.set(issue.code, new Set());
                issue.dates.forEach(date => byCode.get(issue.code).add(date));
            });
        });
        return warnings.filter(warning => {
            const code = String(warning?.code || ''), employee = String(warning?.employee_kodikos || '').trim();
            if (!code || !employee) return true;
            const datesCovered = covered.get(employee)?.get(code);
            if (!datesCovered) return true;
            const dates = (Array.isArray(warning.diagnostics) ? warning.diagnostics : []).flatMap(item => item.dates || [])
                .map(guidance.dateKey).filter(Boolean);
            return dates.some(date => !datesCovered.has(date));
        });
    }
    function targets(payloads = [], stageKey = 'STAGE1') {
        return payloads.flatMap(payload => {
            const reasons = issues(payload, stageKey);
            if (!reasons.length) return [];
            if (stageKey === 'STAGE4') {
                const dates = [...new Set(reasons.flatMap(reason => reason.dates))].sort();
                const first = guidance.dateKey(payload.scope?.period_start ||
                    payload.lifecycle_projection?.employment_date_scope?.period_start);
                return [{ payload, stage: stageKey, date: dates.find(date => !first || date >= first) || null,
                    issues: reasons }];
            }
            const weekIssue = issue => stageKey === 'STAGE1' ? weeklyIssue(issue) : !issue.dates.length;
            const dates = [...new Set(reasons.filter(reason => !weekIssue(reason)).flatMap(reason => reason.dates))].sort();
            if (reasons.some(weekIssue)) dates.push(null);
            return dates.map(date => ({ payload, stage: stageKey, date,
                issues: targetIssues(payload, stageKey, date) }));
        });
    }
    function evidenceHtml(items = []) {
        const text = [];
        items.forEach(item => {
            const f = item.facts;
            const coverageReasons = {
                NO_VERIFIED_PROFILE_FOR_DATE: 'Δεν βρέθηκε ιστορική εγγραφή όρων που να καλύπτει την ημέρα.',
                OVERLAPPING_WORK_TERMS: 'Περισσότερες από μία ιστορικές εγγραφές όρων καλύπτουν την ίδια ημέρα.',
                INVALID_OR_MISSING_WORK_TERMS: 'Λείπουν έγκυροι όροι ημερών, ωρών ή τύπου απασχόλησης.',
                INVALID_RECORDED_DEPARTURE: 'Η καταγεγραμμένη ημερομηνία αποχώρησης δεν είναι έγκυρη.',
                INVALID_RECORDED_CONTRACT_END: 'Η καταγεγραμμένη λήξη σύμβασης δεν είναι έγκυρη.',
                CONTRACT_END_BEFORE_HIRE: 'Η καταγεγραμμένη λήξη σύμβασης προηγείται της πρόσληψης.',
                CONFLICTING_RECORDED_CONTRACT_END: 'Υπάρχουν αντικρουόμενες καταγεγραμμένες λήξεις σύμβασης.',
                CONTRACT_CONTINUATION_NOT_EVIDENCED: 'Δεν τεκμηριώνεται συνέχιση της σύμβασης μετά την καταγεγραμμένη λήξη της.',
                COVERAGE_NOT_VERIFIED: 'Δεν επιβεβαιώθηκε η ιστορική κάλυψη της ημέρας.'
            };
            if (Object.hasOwn(coverageReasons, f.coverage_reason)) text.push(coverageReasons[f.coverage_reason]);
            if (Number.isSafeInteger(f.matching_profile_count) && f.matching_profile_count >= 0)
                text.push('Ιστορικές εγγραφές όρων που καλύπτουν την ημέρα: ' + f.matching_profile_count);
            for (const [key, label] of [['missing_dates', 'Λείπουν ημέρες'],
                ['duplicate_dates', 'Επαναλαμβάνονται ημέρες'], ['unexpected_dates', 'Ημέρες εκτός απαιτούμενου διαστήματος']]) {
                const values = (Array.isArray(f[key]) ? f[key] : []).map(formatDate).filter(Boolean);
                if (values.length) text.push(label + ': ' + values.join(', '));
            }
            if (Number.isInteger(f.invalid_date_count) && f.invalid_date_count > 0)
                text.push('Εγγραφές χωρίς έγκυρη ημερομηνία: ' + f.invalid_date_count);
            if (Number.isInteger(f.required_count) && Number.isInteger(f.actual_count))
                text.push('Απαιτούμενες ημερήσιες εγγραφές: ' + f.required_count + ' · Διαθέσιμες: ' + f.actual_count);
            if (Number.isInteger(f.scheduled_work_days)) text.push('Δηλωμένες εργάσιμες ημέρες εβδομάδας: ' + f.scheduled_work_days);
            if (Number.isInteger(f.contractual_weekly_days)) text.push('Συμβατικές ημέρες εργασίας εβδομάδας: ' + f.contractual_weekly_days);
            const daily = [];
            for (const [key, label] of [['declared_hours', 'Δηλωμένες ώρες'], ['card_hours', 'Ώρες κάρτας'], ['actual_hours', 'Επιβεβαιωμένες ώρες εργασίας']])
                if (typeof f[key] === 'number' && Number.isFinite(f[key])) daily.push(label + ': ' + f[key]);
            for (const [key, label] of [['declared_category', 'Προδηλωμένος χαρακτηρισμός'], ['actual_category', 'Απολογιστικός χαρακτηρισμός']])
                if (['ΕΡΓ', 'ΑΝ', 'ΜΕ', 'ΑΔΕΙΑ', 'ΑΣΘΕΝΕΙΑ', 'ΑΠΟΥΣΙΑ', 'ΑΡΓΙΑ'].includes(f[key])) daily.push(label + ': ' + f[key]);
            for (const [key, label] of [['declared_repo', 'Δηλωμένο ρεπό'], ['actual_repo', 'Απολογιστικό ρεπό']])
                if (typeof f[key] === 'boolean') daily.push(label + ': ' + (f[key] ? 'Ναι' : 'Όχι'));
            const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : 'λείπει';
            const intervals = (Array.isArray(f.card_intervals) ? f.card_intervals : []).slice(0, 3)
                .map(interval => time(interval.start) + '–' + time(interval.end));
            if (intervals.length) daily.push('Είσοδος–έξοδος κάρτας: ' + intervals.join(', '));
            if (daily.length) text.push((item.dates.map(formatDate).filter(Boolean).join(', ') || 'Ημέρα') + ' — ' + daily.join(' · '));
        });
        return text.length ? '<ul class="review-guidance-evidence">' + [...new Set(text)].map(value => '<li>' + escape(value) + '</li>').join('') + '</ul>' : '';
    }
    function storedDeclarationsHtml(target) {
        const rows = (target.payload.rows || []).filter(row => !target.date || guidance.dateKey(row.hmeromhnia) === target.date);
        const groups = new Map();
        for (const row of rows) {
            const labels = [];
            if (row.astheneia_apologistika === true) labels.push('ΑΣΘΕΝΕΙΑ');
            if (row.adeia_apologistika === true && row.kathgoria_adeias_apologistika &&
                row.kathgoria_adeias_apologistika !== 'POSSIBLE_LEAVE') labels.push('ΑΔΕΙΑ');
            if (row.apousia_apologistika === true) labels.push('ΑΠΟΥΣΙΑ');
            if (row.repo_apologistika === true || row.kathgoria_ergasias_apologistika === 'ΑΝ') labels.push('ΡΕΠΟ');
            const category = String(row.kathgoria_adeias_apologistika || row.kathgoria_adeias || '').trim();
            const categoryLabel = (target.leaveCategories || []).find(item => String(item.value) === category)?.label;
            if (categoryLabel && (row.astheneia_apologistika === true || row.adeia_apologistika === true)) {
                labels.push(String(categoryLabel));
            }
            for (const label of labels) {
                if (!groups.has(label)) groups.set(label, []);
                const date = formatDate(row.hmeromhnia);
                if (date) groups.get(label).push(date);
            }
        }
        if (!groups.size) return '';
        return '<p><strong>Ήδη αποθηκευμένοι ημερήσιοι χαρακτηρισμοί:</strong></p><ul>' +
            [...groups].map(([label, dates]) => '<li>' + escape(label) + ': ' + escape([...new Set(dates)].join(', ')) + '</li>').join('') +
            '</ul><p>Λόγω παλιού Ιστορικού δεν απαιτείται επαναχαρακτηρισμός. Τυχόν πραγματικές ασυμφωνίες αναφέρονται χωριστά παρακάτω.</p>';
    }
    function detailHtml(target) {
        if (!target) return '';
        const scope = target.payload.scope || {};
        if (target.stage === 'STAGE4') {
            return '<section class="review-guidance-detail" tabindex="-1" aria-label="Εκκρεμότητες τελικού ελέγχου">' +
                '<p>' + escape(scope.employee_kodikos) + ' · ' + escape(formatDate(scope.week_start)) +
                '–' + escape(formatDate(scope.week_end)) + '</p><ul>' + target.issues.map(issue => '<li>' +
                    (issue.dates.length ? escape(issue.dates.map(formatDate).join(', ')) + ' · ' : '') +
                    escape(issue.code === 'UNKNOWN' ? 'Ελέγξτε τα στοιχεία της εβδομάδας.' : issue.message) + '</li>').join('') +
                '</ul></section>';
        }
        return '<section class="review-guidance-detail" tabindex="-1" aria-label="Συγκεκριμένες εκκρεμότητες εβδομάδας">' +
            '<p><strong>Εργαζόμενος:</strong> ' + escape(scope.employee_kodikos) + ' · ' + escape(target.payload.employee_name || 'Το ονοματεπώνυμο δεν είναι διαθέσιμο.') +
            '<br><strong>Εβδομάδα:</strong> ' + escape(formatDate(scope.week_start)) + '–' + escape(formatDate(scope.week_end)) +
            (target.date ? '<br><strong>Ημέρα εντοπισμού:</strong> ' + escape(formatDate(target.date)) : '') + '</p>' +
            storedDeclarationsHtml(target) +
            (target.periodMode && target.periodMode !== 'NORMAL' ?
                '<p><strong>Ανεξάρτητη κατάσταση περιόδου:</strong> ' + escape(target.periodLabel || target.periodMode) +
                '.</p><ol><li>Ελέγξτε τις διαθέσιμες ενέργειες της περιόδου.</li><li>Αν η ολοκλήρωση δεν επιτρέπεται, απευθυνθείτε στον αρμόδιο υπεύθυνο για την επιτρεπόμενη διαδικασία.</li></ol>' : '') +
            target.issues.map(issue => '<article class="review-guidance-issue">' +
                '<h3>' + (issue.dates.length ? escape(issue.dates.map(formatDate).join(', ')) + ' · ' : '') + escape(issue.message) + '</h3><p class="text-muted">' + escape(issue.category_label) + '</p>' +
                '<p><strong>Επηρεαζόμενες ημέρες:</strong> ' + escape(issue.dates.length ? issue.dates.map(formatDate).join(', ') : 'Δεν επιστράφηκαν συγκεκριμένες ημερομηνίες για αυτή την αιτία. Αφορά τον έλεγχο της εβδομάδας.') + '</p>' +
                evidenceHtml(issue.evidence) + '<p><strong>' +
                (issue.code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED' ? 'Γιατί το αποτέλεσμα είναι προσωρινό:' : 'Γιατί σταματά η ενέργεια:') +
                '</strong> ' + escape(issue.why) + '</p>' +
                '<strong>Τι πρέπει να κάνετε:</strong><ol>' + issue.steps.map(step => '<li>' + escape(step) + '</li>').join('') + '</ol>' +
                '<p><strong>Επόμενο βήμα:</strong> ' + escape(issue.next) + '</p>' +
                (issue.category === 'TECHNICAL' && target.stage !== 'STAGE2' ? '<p class="small text-muted">Αναφορά τεχνικής υποστήριξης: ' + escape(issue.reference) + '</p>' : '') + '</article>').join('') +
            (target.stage !== 'STAGE4' && target.payload.lifecycle_projection?.history_pending ? '<p><strong>Ιστορική προειδοποίηση:</strong> Οι παλιοί όροι δεν έχουν επαληθευτεί. Η προειδοποίηση δεν απαιτεί νέα δήλωση των ημερών. Τα αναλυτικά διαγνωστικά διατηρούνται στις «Οδηγίες» ανάγνωσης.</p>' : '') +
            '<p class="small text-muted mb-0">Η προβολή και η μετάβαση στις εκκρεμότητες δεν αλλάζουν ούτε αποθηκεύουν στοιχεία.</p></section>';
    }
    function stageHtml(stage, target, index, count) {
        const intro = stage === 'STAGE4' ? '' : '<p class="review-guidance-intro">' + escape(introductions[stage] || '') + '</p>';
        return intro +
            ((count > 1 || (count === 1 && stage !== 'STAGE2')) ? '<div class="review-guidance-navigation" aria-label="Εντοπισμός εκκρεμοτήτων"><span role="status">Εκκρεμότητα ' + (index + 1) + ' από ' + count + '</span>' +
                '<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" data-guidance-move="first">Πρώτη εκκρεμότητα</button>' +
                '<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary" data-guidance-move="previous"' + (index <= 0 ? ' disabled' : '') + '>Προηγούμενη</button>' +
                '<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" data-guidance-move="next"' + (index >= count - 1 ? ' disabled' : '') + '>Επόμενη εκκρεμότητα</button>' +
                '<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary" data-guidance-move="locate">Εντοπισμός ημέρας / εβδομάδας</button></div>' : '') +
            (stage === 'STAGE4' && target ? detailHtml(target) + '<p data-stage4-locate-feedback role="status" class="small mb-0"></p>' : '');
    }
    function failureHtml(item = {}, { readOnly = false, showReference = true } = {}) {
        const codes = [...new Set([item.code || 'UNKNOWN', ...(item.blocking_reasons || [])])];
        const descriptions = codes.map(guidance.describe);
        return descriptions.map(entry => '<p>' + escape(entry.message) + ' ' + escape(entry.why) + '</p>').join('') +
            '<ol>' + [...new Set(descriptions.flatMap(entry => entry.steps))].map(step => '<li>' + escape(step) + '</li>').join('') + '</ol>' +
            '<p>' + (readOnly ? 'Ο έλεγχος αυτός δεν αποθήκευσε επιχειρησιακές αλλαγές.' :
                'Η συγκεκριμένη αλλαγή δεν επιβεβαιώθηκε. Ελέγξτε τη νέα κατάσταση πριν επαναλάβετε την ενέργεια.') + '</p>' +
            (showReference ? '<small>Αναφορά τεχνικής υποστήριξης: ' + escape(guidance.reference(item.code)) + '</small>' : '');
    }
    return Object.freeze({ introductions, issues, targetIssues, unmatchedReadWarnings, targets,
        stage4DeferredToNextPeriod, detailHtml, stageHtml, failureHtml });
});
