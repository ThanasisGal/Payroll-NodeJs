const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || '';

function employmentReviewSaveErrorMessage(payload) {
    const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
    return message || 'Η ενημέρωση δεν ολοκληρώθηκε. Παρακαλώ δοκιμάστε ξανά.';
}

function employmentReviewErrorEscapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function employmentReviewErrorHtml({ paragraphs = [], steps = [], nothingSaved = true,
    referenceCode = '' } = {}) {
    const paragraphHtml = paragraphs.map((value) =>
        `<p>${employmentReviewErrorEscapeHtml(value)}</p>`).join('');
    const stepsHtml = steps.length
        ? `<p><strong>Τι να κάνετε:</strong></p><ol>${steps.map((value) =>
            `<li>${employmentReviewErrorEscapeHtml(value)}</li>`).join('')}</ol>` : '';
    const savedHtml = nothingSaved
        ? '<p><strong>Καμία αλλαγή δεν αποθηκεύτηκε.</strong></p>' : '';
    const referenceHtml = referenceCode
        ? `<p class="small text-muted mb-0">Κωδικός αναφοράς: ${
            employmentReviewErrorEscapeHtml(referenceCode)}</p>` : '';
    return `${paragraphHtml}${stepsHtml}${savedHtml}${referenceHtml}`;
}

function dailyResolutionOverlapPresentation(command = {}) {
    const work = (command.work_intervals || []).map((interval) => ({ ...interval,
        startMinute: reviewTimeToMinute(interval.start),
        endMinute: reviewTimeToMinute(interval.end) }));
    const leave = command.emergency_hourly_leave_intervals || [];
    for (const workInterval of work) {
        for (const leaveInterval of leave) {
            const overlapStart = Math.max(workInterval.startMinute, leaveInterval.apo_lepto);
            const overlapEnd = Math.min(workInterval.endMinute, leaveInterval.eos_lepto);
            if (Number.isInteger(overlapStart) && Number.isInteger(overlapEnd) &&
                overlapStart < overlapEnd) {
                return {
                    title: 'Η εργασία και η ωροάδεια επικαλύπτονται',
                    html: employmentReviewErrorHtml({ paragraphs: [
                        'Προσπαθήσατε να αποθηκεύσετε τις πραγματικές ώρες της ημέρας.',
                        `Πραγματική εργασία: ${workInterval.start}–${workInterval.end}`,
                        `Ωροάδεια: ${minuteToReviewTime(leaveInterval.apo_lepto)}–${
                            minuteToReviewTime(leaveInterval.eos_lepto)}`,
                        `Το διάστημα ${minuteToReviewTime(overlapStart)}–${
                            minuteToReviewTime(overlapEnd)} δεν μπορεί να είναι ταυτόχρονα εργασία και ωροάδεια.`,
                        'Για λόγους ασφάλειας η αποθήκευση σταμάτησε.'
                    ], steps: ['Διορθώστε ένα από τα δύο διαστήματα.',
                        'Πατήστε ξανά «Αποθήκευση».'],
                    referenceCode: 'HR_DAILY_WORK_LEAVE_OVERLAP' }),
                    referenceCode: 'HR_DAILY_WORK_LEAVE_OVERLAP', nothingSaved: true
                };
            }
        }
    }
    return null;
}

function employmentReviewUserErrorDetails(payload, context = {}) {
    if (payload?.userPresentation) return payload.userPresentation;
    const responsePayload = payload?.payload && typeof payload.payload === 'object'
        ? payload.payload : payload || {};
    const code = String(responsePayload.code || payload?.code || '').trim();
    if (code === 'HR_DAILY_PREVIEW_STALE') return {
        title: 'Δεν έγινε η αποθήκευση',
        html: employmentReviewErrorHtml({ paragraphs: [
            'Προσπαθήσατε να αποθηκεύσετε τις πραγματικές ώρες της ημέρας.',
            'Η εφαρμογή είχε κάνει τον απαραίτητο έλεγχο πριν από την επιβεβαίωση, αλλά πριν από την τελική αποθήκευση διαπίστωσε ότι κάποιο από τα στοιχεία της ημέρας ή του διαλείμματος δεν είναι πλέον ακριβώς ίδιο.',
            'Για λόγους ασφάλειας η αλλαγή σταμάτησε.'
        ], steps: ['Κλείστε αυτό το μήνυμα.',
            'Ελέγξτε ξανά τις ώρες που έχετε συμπληρώσει.',
            'Πατήστε ξανά «Αποθήκευση».',
            'Διαβάστε ξανά την «Ακριβή επιβεβαίωση ημέρας».',
            'Αν το ίδιο μήνυμα εμφανιστεί ξανά χωρίς να έχετε αλλάξει τίποτα, επικοινωνήστε με τον διαχειριστή.'],
        referenceCode: code }), referenceCode: code, nothingSaved: true
    };
    if (code === 'HR_DAILY_PREVIEW_REQUIRED') return {
        title: 'Δεν έγινε η αποθήκευση',
        html: employmentReviewErrorHtml({ paragraphs: [
            'Προσπαθήσατε να αποθηκεύσετε τις πραγματικές ώρες της ημέρας.',
            'Η τελική αποθήκευση χρειάζεται πρώτα έναν νέο ακριβή έλεγχο των ωρών που έχετε συμπληρώσει.',
            'Η εφαρμογή σταμάτησε για να μην αποθηκεύσει ώρες που δεν έχουν επιβεβαιωθεί.'
        ], steps: ['Κλείστε αυτό το μήνυμα.', 'Πατήστε ξανά «Αποθήκευση».',
            'Ελέγξτε τις τιμές στην «Ακριβή επιβεβαίωση ημέρας» και επιβεβαιώστε τις.'],
        referenceCode: code }), referenceCode: code, nothingSaved: true
    };
    if (['HR_DAILY_LEAVE_CATEGORY_REQUIRED', 'HR_DAILY_LEAVE_CATEGORY_INVALID']
        .includes(code)) {
        const intervals = (context.dailyActualWorkCommand
            ?.emergency_hourly_leave_intervals || []).map((interval) =>
            `${minuteToReviewTime(interval.apo_lepto)}–${minuteToReviewTime(
                interval.eos_lepto)}`).join(', ') || 'το διάστημα που συμπληρώσατε';
        return {
            title: code === 'HR_DAILY_LEAVE_CATEGORY_REQUIRED'
                ? 'Δεν έχει επιλεγεί κατηγορία άδειας'
                : 'Η κατηγορία άδειας δεν μπορεί να χρησιμοποιηθεί',
            html: employmentReviewErrorHtml({ paragraphs: [
                `Προσπαθήσατε να αποθηκεύσετε έκτακτη ωροάδεια ${intervals}.`,
                code === 'HR_DAILY_LEAVE_CATEGORY_REQUIRED'
                    ? 'Δεν έχει επιλεγεί κατηγορία άδειας.'
                    : 'Η κατηγορία άδειας που επιλέξατε δεν είναι διαθέσιμη για αυτή την ωροάδεια.',
                'Η εφαρμογή σταμάτησε για να μην αποθηκεύσει ωροάδεια χωρίς επιτρεπτή κατηγορία.'
            ], steps: [
                'Επιλέξτε άλλη κατηγορία από το πεδίο «Κατηγορία άδειας απολογιστικά».',
                'Πατήστε ξανά «Αποθήκευση».'
            ], referenceCode: code }),
            referenceCode: code,
            nothingSaved: true
        };
    }
    if (code === 'HR_DAILY_EMERGENCY_LEAVE_WTO_CLOCK_INVALID') return {
        title: 'Η ώρα της ωροάδειας δεν είναι έγκυρη',
        html: employmentReviewErrorHtml({ paragraphs: [
            'Προσπαθήσατε να αποθηκεύσετε έκτακτη ωροάδεια με ώρα 24:00.',
            'Η ώρα 24:00 δεν μπορεί να αποθηκευτεί ως όριο ωροάδειας.'
        ], steps: ['Επιλέξτε ώρα από 00:00 έως 23:59.',
            'Πατήστε ξανά «Αποθήκευση».'], referenceCode: code }),
        referenceCode: code,
        nothingSaved: true
    };
    if (code === 'HR_DAILY_WORK_LEAVE_OVERLAP') {
        const overlap = dailyResolutionOverlapPresentation(context.dailyActualWorkCommand);
        if (overlap) return overlap;
    }
    const message = typeof responsePayload.message === 'string' && responsePayload.message.trim()
        ? responsePayload.message.trim()
        : 'Η αποθήκευση δεν ολοκληρώθηκε. Κλείστε αυτό το μήνυμα, ελέγξτε ξανά τα στοιχεία και δοκιμάστε ξανά.';
    return { title: 'Δεν έγινε η αποθήκευση',
        html: employmentReviewErrorHtml({ paragraphs: [message],
            steps: ['Ελέγξτε ξανά τα στοιχεία που συμπληρώσατε.',
                'Πατήστε ξανά «Αποθήκευση».'], referenceCode: code }),
        referenceCode: code, nothingSaved: true };
}

function showEmploymentReviewSaveError(payload, context = {}) {
    const presentation = employmentReviewUserErrorDetails(payload, context);
    return employmentReviewSwal({ icon: 'error', title: presentation.title,
        html: presentation.html });
}

const employmentReviewSwalCommonClasses = Object.freeze({
    container: 'employment-review-swal-container',
    title: 'custom-title',
    popup: 'custom-swal-popup employment-review-swal-popup',
    htmlContainer: 'custom-html-container employment-review-swal-html-container'
});

function mergeEmploymentReviewSwalClasses(...classNames) {
    return [...new Set(classNames
        .flatMap(value => String(value || '').trim().split(/\s+/))
        .filter(Boolean))]
        .join(' ');
}

function employmentReviewSwal(options = {}) {
    // Μόνο τα απλά μηνύματα παίρνουν «Κλείσιμο». Οι επιλογές ενεργειών,
    // τα πεδία και οι δείκτες προόδου κρατούν τις υπάρχουσες επιλογές τους.
    const notice = !options.showCancelButton && !options.showDenyButton &&
        options.showConfirmButton !== false && !options.input &&
        !options.preConfirm && !options.inputValidator &&
        !(options.allowOutsideClick === false && options.allowEscapeKey === false);
    const customClass = options.customClass || {};
    const { confirmButton: requestedConfirmClass, denyButton: requestedDenyClass,
        cancelButton: requestedCancelClass, ...nonButtonClasses } = customClass;
    const semanticConfirmClass = /(?:^|\s)class-(?:success|error|danger|info|warning|normal)(?:\s|$)/
        .test(String(requestedConfirmClass || ''))
        ? ''
        : ({
        success: 'class-success',
        error: 'class-error',
        info: 'class-info',
        warning: 'class-warning'
    }[options.icon] || 'class-warning');
    const confirmButtonClass = options.showConfirmButton === false ? undefined
        : mergeEmploymentReviewSwalClasses(requestedConfirmClass, semanticConfirmClass,
            'custom-confirm-button', 'custom-swal-button');
    const denyButtonClass = options.showDenyButton === true ? requestedDenyClass : undefined;
    const cancelButtonClass = options.showCancelButton === true
        ? mergeEmploymentReviewSwalClasses(
            requestedCancelClass || 'class-normal',
            'custom-cancel-button',
            'custom-swal-button'
        )
        : undefined;

    return Swal.fire({
        heightAuto: false,
        ...options,
        ...(notice ? { confirmButtonText: 'Κλείσιμο', showCancelButton: false } : {}),
        // Το κοινό CSS έχει παλαιό width !important· διατηρούμε και τα
        // ειδικά πλάτη των πινάκων, χωρίς επέμβαση στις λειτουργικές callbacks.
        didOpen: function (popup) {
            popup.style.setProperty('--employment-review-swal-width',
                typeof options.width === 'number' ? `${options.width}px` : options.width || '560px');
            return options.didOpen?.call(this, popup);
        },
        customClass: {
            ...nonButtonClasses,
            container: mergeEmploymentReviewSwalClasses(
                employmentReviewSwalCommonClasses.container,
                nonButtonClasses.container
            ),
            title: mergeEmploymentReviewSwalClasses(
                employmentReviewSwalCommonClasses.title,
                nonButtonClasses.title
            ),
            popup: mergeEmploymentReviewSwalClasses(
                employmentReviewSwalCommonClasses.popup,
                nonButtonClasses.popup
            ),
            htmlContainer: mergeEmploymentReviewSwalClasses(
                employmentReviewSwalCommonClasses.htmlContainer,
                nonButtonClasses.htmlContainer
            ),
            ...(confirmButtonClass ? { confirmButton: confirmButtonClass } : {}),
            ...(denyButtonClass ? { denyButton: denyButtonClass } : {}),
            ...(cancelButtonClass ? { cancelButton: cancelButtonClass } : {})
        }
    });
}

function userCanReviewEdit() {
    return employmentReviewResultsMatchFilters() && currentEmploymentPeriodControl?.pending_result_certification !== true &&
        document.getElementById('canReviewEdit')?.value === '1';
}

function userCanRecordRepoTransferDecision() {
    return employmentReviewResultsMatchFilters() && document.getElementById('canRecordRepoTransferDecision')?.value === '1' &&
        canRecordEmploymentDecisionForCurrentPeriod();
}

function userCanRecordCanonicalDecision() {
    return employmentReviewResultsMatchFilters() && document.getElementById('canRecordRepoTransferDecision')?.value === '1' &&
        canRecordEmploymentDecisionForCurrentPeriod();
}

function userCanManageReusablePolicyApproval() {
    return document.getElementById('canManageReusablePolicyApproval')?.value === '1' &&
        canRecordEmploymentDecisionForCurrentPeriod();
}

function userCanApplyRepoTransferDecision() {
    return document.getElementById('canApplyRepoTransferDecision')?.value === '1' &&
        hasAuthoritativeEmploymentCalculation() &&
        currentEmploymentPeriodControl?.allowed_actions?.repo_transfer === true;
}

function num(value) {
    return Number(value || 0);
}

function hours(value) {
    if (value === null || Number.isNaN(value)) return 'Μη διαθέσιμο';
    return num(value).toFixed(2);
}

function hasMeaningfulValue(value) {
    if (value === null || value === undefined) return false;

    const v = String(value).trim();

    return v !== '' && v !== '-' && v !== '0' && v !== '0.0' && v !== '0.00';
}

function hasPositiveNumber(value) {
    return Number(value || 0) > 0;
}

function intervalText(apo, eos) {
    const a = String(apo || '').trim();
    const e = String(eos || '').trim();

    if (!a && !e) return '-';

    return `${a || ''} - ${e || ''}`;
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

const scenarioCodeLabels = {
    UNKNOWN_PATTERN_REQUIRES_REVIEW: 'Μη ταξινομημένο μοτίβο - προς έλεγχο',
    DECLARED_REPO_WITH_CARDS: 'Δηλωμένο ρεπό με κάρτες',
    DECLARED_WORK_NO_CARDS_LEAVE: 'Εργασία χωρίς κάρτες - άδεια',
    DECLARED_WORK_NO_CARDS_HOLIDAY_REQUIRED: 'Εργασία χωρίς κάρτες - υποχρεωτική αργία',
    DECLARED_WORK_NO_CARDS_HOLIDAY_OPTIONAL_COMPANY_CLOSED:
        'Μη υποχρεωτική αργία - εταιρεία κλειστή',
    DECLARED_WORK_NO_CARDS_HOLIDAY_OPTIONAL_COMPANY_WORKS:
        'Μη υποχρεωτική αργία - εταιρεία λειτουργεί',
    ZERO_LENGTH_CARD_INTERVAL: 'Μηδενικό διάστημα κάρτας',
    DECLARED_NON_WORK_WITH_CARDS: 'Μη εργασία με κάρτες',
    UNSCHEDULED_DAY_WITH_CARDS: 'Μη προδηλωμένη ημέρα με κάρτες',
    SPLIT_SHIFT_MATCHED_WITH_DEVIATION: 'Σπαστό με απόκλιση',
    REPO_TRANSFER_WITHIN_WEEK: 'Πιθανή μεταφορά ρεπό'
};

const scenarioConfidenceLabels = {
    HIGH: 'Υψηλή',
    MEDIUM: 'Μεσαία',
    LOW: 'Χαμηλή'
};

const scenarioDecisionStatusLabels = {
    PENDING_REVIEW: 'Προς έλεγχο',
    CLASSIFIED_ONLY: 'Ταξινομημένο'
};

const scenarioReasonLabels = {
    DECLARED_WORK_WITHOUT_CARDS: 'Δηλωμένη εργασία χωρίς κάρτες',
    DECLARED_LEAVE_FOUND: 'Βρέθηκε άδεια',
    HOLIDAY_REQUIRED_FOUND: 'Βρέθηκε υποχρεωτική αργία',
    HOLIDAY_OPTIONAL_COMPANY_WORKS: 'Μη υποχρεωτική αργία - εταιρεία λειτουργεί',
    HOLIDAY_OPTIONAL_COMPANY_CLOSED: 'Μη υποχρεωτική αργία - εταιρεία κλειστή',
    ZERO_LENGTH_CARD_INTERVAL_FOUND: 'Βρέθηκε μηδενικό διάστημα κάρτας',
    SPLIT_SHIFT_DEVIATION_FOUND: 'Βρέθηκε σπαστό με απόκλιση',
    DECLARED_REPO_WITH_CARDS: 'Δηλωμένο ρεπό με κάρτες',
    DECLARED_NON_WORK_WITH_CARDS: 'Μη εργασία με κάρτες',
    UNSCHEDULED_DAY_WITH_CARDS: 'Μη προδηλωμένη ημέρα με κάρτες',
    REPO_TRANSFER_CANDIDATE: 'Πιθανή μεταφορά ρεπό',
    LEGAL_CLASSIFICATION_REQUIRED: 'Απαιτείται νομοθετική ταξινόμηση',
    UNKNOWN_PATTERN: 'Δεν βρέθηκε ασφαλής αντιστοίχιση γνωστού μοτίβου'
};

const policyPreviewStatusLabels = {
    OK: {
        label: 'OK',
        description: 'Εντάξει',
        badgeClass: 'text-bg-success'
    },
    RESOLVED_BY_POLICY: {
        label: 'Επιλύθηκε από πολιτική',
        description: 'Η περίπτωση εξηγήθηκε από γνωστή πολιτική χωρίς αλλαγή δεδομένων.',
        badgeClass: 'text-bg-success'
    },
    PREFILLED_PENDING_APPROVAL: {
        label: 'Προσυμπληρωμένο / αναμονή ελέγχου',
        description: 'Προσυμπληρωμένο / αναμονή ελέγχου',
        badgeClass: 'text-bg-warning'
    },
    NEEDS_REVIEW: {
        label: 'Χρειάζεται έλεγχο',
        description: 'Χρειάζεται έλεγχο',
        badgeClass: 'text-bg-danger'
    },
    UNKNOWN_PATTERN: {
        label: 'Μη ταξινομημένο μοτίβο',
        description: 'Η περίπτωση δεν αντιστοιχίστηκε σε διαθέσιμη πολιτική και παραμένει για έλεγχο.',
        badgeClass: 'text-bg-secondary'
    },
    CONFLICT_AMBIGUOUS: {
        label: 'Αμφίσημη σύγκρουση στοιχείων',
        description: 'Υπάρχουν αντικρουόμενα στοιχεία ή περισσότερες από μία πιθανές ταξινομήσεις.',
        badgeClass: 'text-bg-danger'
    }
};

const policyPreviewPolicyLabels = {
    NO_APOLOGISTIKO_BIBLIO_OK: 'Δεν αφορά απολογιστικό βιβλίο',
    CARD_NOT_REQUIRED_DECLARED_SCHEDULE_OK: 'Δεν απαιτείται κάρτα για προδηλωμένο ωράριο',
    UNSCHEDULED_DAY_WITH_COMPLETE_CARDS:
        'Μη προδηλωμένη ημέρα με πλήρεις κάρτες',
    DECLARED_REPO_OR_NON_WORK_WITH_CARDS:
        'Ρεπό, μη εργασία ή μη προδηλωμένη ημέρα με κάρτες',
    NO_CARDS_DECLARED_WORK_LEAVE_OR_HOLIDAY: 'Εργασία χωρίς κάρτες λόγω άδειας ή αργίας',
    WEEKLY_REPO_BALANCE: 'Ισορροπία εβδομαδιαίων ρεπό',
    SPLIT_SHIFT_MINIMUM_REST: 'Ελάχιστη ανάπαυση σε σπαστό ωράριο',
    INTERDAY_MINIMUM_REST: 'Ελάχιστη ανάπαυση μεταξύ διαδοχικών ημερών',
    UNKNOWN: 'Δεν αντιστοιχίστηκε διαθέσιμη πολιτική'
};

const policyPreviewScenarioLabels = {
    UNKNOWN_PATTERN_REQUIRES_REVIEW: 'Μη ταξινομημένο μοτίβο που χρειάζεται έλεγχο',
    DECLARED_WORK_NO_CARDS_HOLIDAY_REQUIRED:
        'Εργασία χωρίς κάρτες σε υποχρεωτική αργία',
    DECLARED_WORK_NO_CARDS_HOLIDAY_OPTIONAL_COMPANY_WORKS:
        'Εργασία χωρίς κάρτες σε προαιρετική αργία με λειτουργία εταιρείας',
    DECLARED_WORK_NO_CARDS_HOLIDAY_OPTIONAL_COMPANY_CLOSED:
        'Εργασία χωρίς κάρτες σε προαιρετική αργία με κλειστή εταιρεία',
    DECLARED_WORK_NO_CARDS_LEAVE: 'Εργασία χωρίς κάρτες λόγω άδειας',
    DECLARED_REPO_WITH_CARDS: 'Δηλωμένο ρεπό με κάρτες',
    DECLARED_NON_WORK_WITH_CARDS: 'Δηλωμένη μη εργασία με κάρτες',
    UNSCHEDULED_DAY_WITH_CARDS: 'Μη προδηλωμένη ημέρα με κάρτες',
    ZERO_LENGTH_CARD_INTERVAL: 'Μηδενικό διάστημα κάρτας',
    SPLIT_SHIFT_MATCHED_WITH_DEVIATION: 'Σπαστό ωράριο με απόκλιση',
    REPO_TRANSFER_WITHIN_WEEK: 'Πιθανή μεταφορά ρεπό εντός εβδομάδας',
    SPLIT_SHIFT_REST_VIOLATION: 'Ανάπαυση σπαστού ωραρίου κάτω από 3 ώρες',
    INTERDAY_REST_VIOLATION: 'Ημερήσια ανάπαυση κάτω από 11 ώρες',
    SPLIT_SHIFT_REST_TECHNICAL_PENDING:
        'Ο έλεγχος ανάπαυσης σπαστού αναμένει πλήρη στοιχεία καρτών',
    INTERDAY_REST_TECHNICAL_PENDING:
        'Ο έλεγχος ημερήσιας ανάπαυσης αναμένει πλήρη στοιχεία καρτών',
    UNKNOWN: 'Δεν αντιστοιχίστηκε διαθέσιμο σενάριο'
};

const policyPreviewActionLabels = {
    REVIEW_ONLY: 'Μόνο για έλεγχο',
    SUGGESTION: 'Πρόταση προς αξιολόγηση',
    PREFILL: 'Προσυμπλήρωση',
    AUTO_APPLY: 'Αυτόματη εφαρμογή όπου επιτρέπεται',
    OK: 'Καμία ενέργεια',
    UNKNOWN: 'Δεν προβλέπεται ενέργεια'
};

const policyPreviewReasonLabels = {
    DECLARED_WORK_WITHOUT_CARDS: 'Προδηλωμένη εργασία χωρίς κάρτες',
    UNKNOWN_PATTERN: 'Δεν βρέθηκε ασφαλής αντιστοίχιση γνωστού μοτίβου',
    NO_APOLOGISTIKO_REVIEW_REQUIRED: 'Απαιτείται έλεγχος μη απολογιστικού βιβλίου',
    DECLARED_LEAVE_FOUND: 'Βρέθηκε δηλωμένη άδεια',
    HOLIDAY_REQUIRED_FOUND: 'Βρέθηκε υποχρεωτική αργία',
    HOLIDAY_OPTIONAL_COMPANY_WORKS:
        'Βρέθηκε προαιρετική αργία κατά την οποία η εταιρεία λειτουργεί',
    HOLIDAY_OPTIONAL_COMPANY_CLOSED:
        'Βρέθηκε προαιρετική αργία κατά την οποία η εταιρεία είναι κλειστή',
    ZERO_LENGTH_CARD_INTERVAL_FOUND: 'Βρέθηκε μηδενικό διάστημα κάρτας',
    SPLIT_SHIFT_DEVIATION_FOUND: 'Βρέθηκε απόκλιση σε σπαστό ωράριο',
    DECLARED_REPO_WITH_CARDS: 'Βρέθηκε προδηλωμένο ρεπό με κάρτες',
    DECLARED_NON_WORK_WITH_CARDS: 'Βρέθηκε προδηλωμένη μη εργασία με κάρτες',
    UNSCHEDULED_DAY_WITH_CARDS: 'Βρέθηκε μη προδηλωμένη ημέρα με πλήρεις κάρτες',
    REPO_TRANSFER_CANDIDATE: 'Βρέθηκε πιθανή μεταφορά ρεπό εντός εβδομάδας',
    LEGAL_CLASSIFICATION_REQUIRED: 'Απαιτείται έλεγχος νομικής ταξινόμησης',
    CARD_NOT_REQUIRED: 'Δεν απαιτείται κάρτα εργασίας',
    EMPLOYEE_CARD_NOT_REQUIRED: 'Δεν απαιτείται κάρτα εργασίας',
    NO_APOLOGISTIKO_BIBLIO: 'Δεν αφορά απολογιστικό βιβλίο',
    SPLIT_REST_BELOW_MINIMUM: 'Η ανάπαυση μεταξύ τμημάτων είναι μικρότερη από 3 ώρες',
    SPLIT_INTERVALS_OVERLAP: 'Τα τμήματα του σπαστού ωραρίου επικαλύπτονται',
    INTERDAY_REST_BELOW_MINIMUM: 'Η ανάπαυση μεταξύ ημερών είναι μικρότερη από 11 ώρες',
    INTERDAY_INTERVALS_OVERLAP: 'Τα διαστήματα εργασίας διαδοχικών ημερών επικαλύπτονται',
    CARD_VERIFICATION_PENDING: 'Αναμένονται πλήρη και επαληθεύσιμα χτυπήματα καρτών',
    UNKNOWN: 'Δεν καταγράφηκε ειδική αιτιολογία'
};

const policyPreviewFlagLabels = {
    has_cards: 'Υπάρχουν κάρτες',
    is_holiday: 'Αργία',
    is_mandatory_holiday: 'Υποχρεωτική αργία',
    is_optional_holiday: 'Προαιρετική αργία',
    is_locked: 'Κλειδωμένο',
    has_manual_override: 'Χειροκίνητη παρέμβαση',
    blocked: 'Μπλοκαρισμένο',
    requires_human_approval: 'Απαιτείται ανθρώπινος έλεγχος',
    batch_approvable: 'Δυνατή μαζική έγκριση'
};

const policyPreviewFieldLabels = {
    employee_kodikos: 'Κωδικός',
    hmeromhnia: 'Ημ/νία',
    kathgoria_ergasias: 'Προδηλωμένο',
    kathgoria_ergasias_apologistika: 'Απολογιστικό',
    cards_ores_ergasias: 'Ώρες καρτών',
    prodhlomena_oraria_id: 'ID εγγραφής',
    proposed_values: 'Προτεινόμενες τιμές',
    flags: 'Ενδείξεις'
};

const policyPreviewDecisionLabels = Object.freeze({
    APPROVE_PROPOSAL: 'Έγκριση πρότασης',
    APPROVE_PREFILL: 'Έγκριση πρότασης για μελλοντική εφαρμογή',
    MARK_OK: 'Καταγραφή ως OK',
    MARK_REVIEWED: 'Καταγραφή ως ελεγμένο',
    REJECT_PROPOSAL: 'Απόρριψη πρότασης',
    NEEDS_MORE_REVIEW: 'Χρειάζεται περαιτέρω έλεγχο'
});

const policyPreviewDecisionButtons = Object.freeze([
    { type: 'MARK_REVIEWED', className: 'policy-preview-decision-success' },
    { type: 'NEEDS_MORE_REVIEW', className: 'policy-preview-decision-warning' },
    { type: 'REJECT_PROPOSAL', className: 'policy-preview-decision-danger' },
    { type: 'APPROVE_PREFILL', className: 'policy-preview-decision-primary' }
]);

const scenarioProposedUpdateFillableFields = new Set([
    'apo_ora_01_apologistika',
    'eos_ora_01_apologistika',
    'apo_ora_02_apologistika',
    'eos_ora_02_apologistika',
    'apo_ora_03_apologistika',
    'eos_ora_03_apologistika',
    'ores_ergasias_apologistika',
    'ores_apoysias_apologistika',
    'ores_nyxtas_apologistika',
    'ores_argion_prosayxhsh_apologistika',
    'ores_argion_ergasia_apologistika',
    'ores_prostheths_ergasias_apologistika',
    'ores_yperergasias_apologistika',
    'ores_yperergasias_nyxtas_apologistika',
    'ores_yperergasias_argion_apologistika',
    'ores_yperergasias_argion_nyxtas_apologistika',
    'ores_nominhs_yperorias_apologistika',
    'ores_nominhs_yperorias_nyxtas_apologistika',
    'ores_nominhs_yperorias_argion_apologistika',
    'ores_nominhs_yperorias_argion_nyxtas_apologistika',
    'ores_paranomhs_yperorias_apologistika',
    'ores_paranomhs_yperorias_nyxtas_apologistika',
    'ores_paranomhs_yperorias_argion_apologistika',
    'ores_paranomhs_yperorias_argion_nyxtas_apologistika',
    'repo_apologistika',
    'adeia_apologistika',
    'astheneia_apologistika',
    'apousia_apologistika',
    'kyriakes_apologistika',
    'kathgoria_adeias_apologistika'
]);

let currentReviewRows = [];
let currentCorrectiveResults = null;
let currentReviewRowsScope = null;
let loadedEmploymentReviewFilters = null;
let employmentReviewSearchLoading = false;
let currentReviewReadWarnings = [];
const weeklyHrStage1Submitting = new Set();
const weeklyHrStage1Scopes = new Map();
const weeklyHrStage1RowsById = new Map();
const weeklyHrStage1Payloads = new Map();
const weeklyHrStage1Selected = new Set();
let weeklyHrStage1BulkSubmitting = false;
const WEEKLY_HR_STAGE1_PAGE_SIZE = 100;
let weeklyHrStage1Page = 1;
const weeklyHrStage1DaySelected = new Set();
const weeklyHrStage1DayDrafts = new Map();
let weeklyHrStage1DaySaving = false;
let weeklyHrStage1EditorRowId = '';
let weeklyHrStage1AttentionTooltip = '';
let weeklyHrStage1BulkDropdownPortal = null;
let weeklyHrStage1BulkLeaveDropdown = null;
let weeklyHrStage1HoveredTooltipTarget = null;
let weeklyHrStage1FocusedTooltipTarget = null;
let weeklyHrStage1ActiveTooltipTarget = null;
const stage1DisplayFilters = {
    employeeQuery: '',
    status: 'ALL',
    leave: false,
    sickness: false,
    absence: false
};
let weeklyHrLeaveCategories = [];
let currentReviewDeviations = [];
let currentPendingDeviationWeeks = [];
let currentLegacyDeviations = [];
let currentPolicyPreviewRowsById = new Map();
let currentPolicyPreviewGrouping = null;
let currentAtomicRepoTransferProjection = null;
let currentEmploymentReviewLifecyclePresentation = null;
let currentDeferredRepoPending = null;
let employmentReviewStageAutoOpenPending = false;
let currentCanonicalLifecyclePayloads = [];
let currentWeeklyHrStage2BulkPreview = null;
let weeklyHrStage2BulkSubmitting = false;
let weeklyHrStage2BulkRequestId = '';
let currentWeeklyHrStage2BulkLastResultDetails = [];
const weeklyHrStage3BulkSelected = new Set();
let weeklyHrStage3BulkClassification = '';
let weeklyHrStage3BulkLeaveCategory = '';
let weeklyHrStage3FrozenApplyCommand = null;
let weeklyHrStage3BulkRetryPending = false;
let weeklyHrStage3BulkSubmitting = false;
let weeklyHrStage1LazyLoad = null;
let currentReviewLoadGeneration = 0;
let weeklyHrStage2PreviewRequest = 0;
let currentStage2DailyResolutionByKey = new Map();
let currentCanonicalDailyEmploymentTypeByKey = new Map();
let currentReviewLifecycleProjectionReady = false;
let currentRepoTransferDecisionsByProposalId = new Map();
const repoTransferDecisionSubmitting = new Set();
const repoTransferApplySubmitting = new Set();
const repoTransferApplyRequestIds = new Map();
let currentPolicyPreviewApprovalRecords = [];
let currentPolicyPreviewApprovalTotal = 0;
let currentPolicyPreviewApprovalsByGroupId = new Map();
let currentPolicyPreviewApprovalsError = '';
let currentPolicyPreviewBaseParams = null;
let policyPreviewApprovalSubmitting = false;
let currentApprovalHistoryExpanded = false;
let currentPolicyPreviewApplyDryRun = null;
let currentPolicyPreviewApplyDryRunError = '';
let currentPolicyPreviewApplyDryRunExpanded = false;
let currentHrReviewProjection = null;
let currentHrPendingGroups = [];
let currentHrCompletedGroups = [];
let currentHrReviewLoaded = false;
let currentHrReviewLoading = false;
let currentPreCalculationDataIssueGroups = [];
const currentApprovalHistoryFilters = {
    decisionType: '',
    userName: '',
    searchText: ''
};

function rowIdentityKey(value) {
    if (value === null || value === undefined) return '';

    return String(value).trim();
}

const policyPreviewDecisionStatuses = new Set([
    'NEEDS_REVIEW',
    'PREFILLED_PENDING_APPROVAL',
    'CONFLICT_AMBIGUOUS'
]);

function isPolicyPreviewDecisionStatus(status) {
    return policyPreviewDecisionStatuses.has(String(status || '').trim());
}

function attachPolicyPreviewResults(rows = [], previewRows = []) {
    currentPolicyPreviewRowsById = new Map(
        (Array.isArray(previewRows) ? previewRows : [])
            .filter((previewRow) => {
                const sourceId = rowIdentityKey(previewRow?.prodhlomena_oraria_id);
                const previewId = rowIdentityKey(previewRow?.preview_id);

                return !previewId || previewId === sourceId;
            })
            .map((previewRow) => [
                rowIdentityKey(previewRow?.prodhlomena_oraria_id),
                previewRow
            ])
            .filter(([id]) => Boolean(id))
    );

    (Array.isArray(rows) ? rows : []).forEach((row) => {
        const preview = currentPolicyPreviewRowsById.get(
            rowIdentityKey(row?._id || row?.id)
        );
        row.policyResult = preview?.policyResult || null;
    });
}

function scenarioLabel(decision = {}) {
    const code = String(decision.scenario_code || '').trim();

    if (!code) return '';
    if (decision.requires_review === true) return 'ΠΡΟΣ ΕΛΕΓΧΟ';

    return scenarioCodeLabels[code] || 'Απαιτείται έλεγχος';
}

function scenarioTitle(decision = {}) {
    const code = String(decision.scenario_code || '').trim();
    const label = scenarioCodeLabels[code] || 'Απαιτείται έλεγχος';

    if (!code) return '';

    return label;
}

function scenarioConfidenceLabel(confidence) {
    const key = String(confidence || '').trim();

    return scenarioConfidenceLabels[key] || (key ? 'Δεν έχει προσδιοριστεί' : '');
}

function scenarioDecisionStatusLabel(status) {
    const key = String(status || '').trim();

    return scenarioDecisionStatusLabels[key] || (key ? 'Απαιτείται έλεγχος' : '');
}

function scenarioReasonLabel(reason) {
    const key = String(reason || '').trim();

    return scenarioReasonLabels[key] || reviewHrReasonLabel(key);
}

function buildRepoTransferReviewRowStates() {
    const states = new Map();

    currentRepoTransferDecisionsByProposalId.forEach((record) => {
        const history = record?.applied_history;
        if (!history || record?.current_execution?.execution_status !== 'APPLIED') return;

        [
            ['source', history.source],
            ['target', history.target]
        ].forEach(([role, item]) => {
            const id = rowIdentityKey(item?.prodhlomena_oraria_id);
            if (!id) return;

            states.set(id, {
                applied: true,
                pending: false,
                role
            });
        });
    });

    const groups = Array.isArray(currentAtomicRepoTransferProjection?.groups)
        ? currentAtomicRepoTransferProjection.groups
        : [];
    groups.forEach((group) => {
        if (isHrReviewGroupCompleted(group)) return;

        (group.items || []).forEach((item) => {
            const id = rowIdentityKey(item?.prodhlomena_oraria_id);
            if (!id || states.has(id)) return;

            states.set(id, {
                applied: false,
                pending: true,
                role:
                    item?.role === 'TARGET_BECOMES_REPO'
                        ? 'target'
                        : item?.role === 'SOURCE_BECOMES_WORK'
                          ? 'source'
                          : ''
            });
        });
    });

    return states;
}

function renderScenarioBadge(row, repoTransferState) {
    if (repoTransferState?.applied === true && repoTransferState.role === 'target') {
        return `
            <div class="review-scenario-badge-row">
                <span class="review-scenario-badge review-scenario-badge-applied">
                    ΕΦΑΡΜΟΣΤΗΚΕ
                </span>
            </div>
        `;
    }

    const reusableDecision = row?.policyResult?.reusable_decision;
    if (reusableDecision?.approval_id) {
        const approvedBy = reusableDecision.approved_by_user_name || 'HR';
        const approvedAt = formatPolicyPreviewDateTime(reusableDecision.approved_at);
        return `
            <div class="review-scenario-badge-row">
                <span class="review-scenario-badge review-scenario-badge-classified"
                      title="${escapeHtml(`Εγκρίθηκε από ${approvedBy} στις ${approvedAt}`)}">
                    ΒΑΣΕΙ ΠΑΛΑΙΟΤΕΡΗΣ ΕΓΚΡΙΣΗΣ HR
                </span>
            </div>
        `;
    }

    const decision = row?.scenarioDecision;

    if (!decision || !decision.scenario_code) return '';
    if (
        row?.policyResult?.result_status &&
        !isPolicyPreviewDecisionStatus(row.policyResult.result_status)
    ) return '';
    if (decision.display_labels?.show_badge === false) return '';
    if (
        decision.requires_review === true &&
        repoTransferState !== undefined &&
        repoTransferState?.pending !== true
    ) return '';

    const label = scenarioLabel(decision);
    const badgeClass =
        decision.requires_review === true
            ? 'review-scenario-badge review-scenario-badge-review'
            : 'review-scenario-badge review-scenario-badge-classified';
    const title = scenarioTitle(decision);
    return `
        <div class="review-scenario-badge-row">
            <span class="${badgeClass}" title="${escapeHtml(title)}">
                ${escapeHtml(label)}
            </span>
        </div>
    `;
}

function isScenarioReviewRow(row) {
    const policyStatus = row?.policyResult?.result_status;

    if (policyStatus) return isPolicyPreviewDecisionStatus(policyStatus);

    return row?.scenarioDecision?.requires_review === true;
}

function isEmployeeLifecycleFullyCompleted(employeeKodikos, ypokatasthma, lifecyclePayloads = []) {
    const normalizedKodikos = String(employeeKodikos || '').trim();
    const normalizedBranch = String(ypokatasthma || '').trim();
    const employeePayloads = (Array.isArray(lifecyclePayloads) ? lifecyclePayloads : [])
        .filter((payload) => {
            const scope = payload?.scope || {};
            return payload?.lifecycle_projection?.stages &&
                String(scope.employee_kodikos || '').trim() === normalizedKodikos &&
                String(scope.ypokatasthma || '').trim() === normalizedBranch;
        });
    if (!normalizedKodikos || employeePayloads.length === 0) return false;

    const lifecycle = derivePeriodLifecyclePresentation(employeePayloads);
    return lifecycle.requires_hr_action === false &&
        Number(lifecycle.total_pending_count || 0) === 0;
}

function isEmployeeVisibleInGeneralReview(
    employeeKodikos,
    ypokatasthma,
    { selectedKodikos = '', lifecyclePayloads = [] } = {}
) {
    if (String(selectedKodikos || '').trim()) return true;
    return !isEmployeeLifecycleFullyCompleted(
        employeeKodikos,
        ypokatasthma,
        lifecyclePayloads
    );
}

function visibleWeeklyHrPayloads(
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()],
    selectedKodikos = document.getElementById('kodikos')?.value || ''
) {
    const payloads = Array.isArray(lifecyclePayloads) ? lifecyclePayloads : [];
    return payloads.filter((payload) => isEmployeeVisibleInGeneralReview(
        payload?.scope?.employee_kodikos,
        payload?.scope?.ypokatasthma,
        { selectedKodikos, lifecyclePayloads: payloads }
    ));
}

function isReviewLifecycleRecordVisible(
    record = {},
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()],
    selectedKodikos = document.getElementById('kodikos')?.value || ''
) {
    const employeeKodikos = String(record.employee_kodikos || record.kodikos || '').trim();
    if (!employeeKodikos) return true;
    const explicitBranch = String(record.ypokatasthma || record.branch || '').trim();
    const matchingBranches = [...new Set((Array.isArray(lifecyclePayloads)
        ? lifecyclePayloads : []).filter((payload) =>
        String(payload?.scope?.employee_kodikos || '').trim() === employeeKodikos)
        .map((payload) => String(payload?.scope?.ypokatasthma || '').trim())
        .filter(Boolean))];
    return isEmployeeVisibleInGeneralReview(
        employeeKodikos,
        explicitBranch || (matchingBranches.length === 1 ? matchingBranches[0] : ''),
        { selectedKodikos, lifecyclePayloads }
    );
}

function filterReviewLifecycleGroups(
    groups = [],
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()],
    selectedKodikos = document.getElementById('kodikos')?.value || ''
) {
    return (Array.isArray(groups) ? groups : []).flatMap((group) => {
        const items = Array.isArray(group?.items) ? group.items : [];
        const visibleItems = items.filter((item) =>
            isReviewLifecycleRecordVisible(item, lifecyclePayloads, selectedKodikos));
        if (items.length > 0 && visibleItems.length === 0) return [];
        if (items.length === 0 &&
            !isReviewLifecycleRecordVisible(group, lifecyclePayloads, selectedKodikos)) return [];
        if (items.length === 0) return [group];
        return [{ ...group, items: visibleItems, count: visibleItems.length,
            employees_count: new Set(visibleItems.map((item) =>
                String(item.employee_kodikos || item.kodikos || '').trim()).filter(Boolean)).size }];
    });
}

function filterReviewLifecycleProjection(
    projection,
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()],
    selectedKodikos = document.getElementById('kodikos')?.value || ''
) {
    if (!projection) return projection;
    return { ...projection,
        groups: filterReviewLifecycleGroups(
            projection.groups, lifecyclePayloads, selectedKodikos),
        review_outcomes: (Array.isArray(projection.review_outcomes)
            ? projection.review_outcomes : []).filter((outcome) =>
            isReviewLifecycleRecordVisible(outcome, lifecyclePayloads, selectedKodikos)) };
}

function filterGeneralReviewRows(
    rows = [],
    { selectedKodikos = '', lifecycleReady = false, lifecyclePayloads = [] } = {}
) {
    if (String(selectedKodikos || '').trim()) return rows;
    if (lifecycleReady !== true) return [];
    return rows;
}

function renderReviewNoPendingEmployees(
    tbody,
    { lifecycleReady = currentReviewLifecycleProjectionReady,
        selectedKodikos = document.getElementById('kodikos')?.value || '' } = {}
) {
    if (!tbody || lifecycleReady !== true || String(selectedKodikos || '').trim()) return false;
    tbody.innerHTML = `<tr class="employment-review-no-pending-employees">
        <td colspan="14" class="text-center text-muted py-4">
            Δεν υπάρχουν ημερήσιες εγγραφές της ενεργής περιόδου για τα επιλεγμένα φίλτρα.
        </td>
    </tr>`;
    return true;
}

function filterPeriodOwnedReviewRows(rows = [], period = null) {
    const start = stage1DateKey(period?.period_start);
    const end = stage1DateKey(period?.period_end);
    if (!start || !end) return [];
    return rows.filter(row => {
        const date = stage1DateKey(row?.hmeromhnia);
        return date && date >= start && date <= end;
    });
}

function getVisibleReviewRows(rows = currentReviewRows) {
    return filterGeneralReviewRows(filterPeriodOwnedReviewRows(rows, currentReviewOwnershipPeriod()), {
        selectedKodikos: document.getElementById('kodikos')?.value || '',
        lifecycleReady: currentReviewLifecycleProjectionReady || rows.some(row => row.interim_review === true || row.interim_read_only === true),
        lifecyclePayloads: [...weeklyHrStage1Payloads.values()]
    });
}

function renderCurrentReviewRows() {
    const rows = getVisibleReviewRows();
    const corrective = currentCorrectiveResults;
    if (corrective) {
        const delta = corrective.mode === 'delta';
        const table = document.getElementById('employmentCorrectiveDeltaTable');
        document.getElementById('resultsTable').classList.toggle('d-none', delta);
        table.classList.toggle('d-none', !delta);
        if (delta) {
            renderCorrectiveDeltaTable(table, rows, corrective);
            updateWeeklyDeviationStickyMetrics();
            return;
        }
        if (corrective.mode === 'corrected') {
            const correctedRows = rows.flatMap(before => {
                const after = corrective.rows.get(correctiveRowKey(before));
                return after ? [{ employee_id: before.employee_id, eponymo: before.eponymo, onoma: before.onoma,
                    employeeName: before.employeeName, exportYpokatasthma: before.exportYpokatasthma,
                    ...after, period_finalized: true }] : [];
            });
            renderReviewRows(correctedRows, corrective.deviations);
            updateWeeklyDeviationStickyMetrics();
            return;
        }
    }
    const stage4Locked = currentEmploymentReviewLifecyclePresentation?.stages?.STAGE4?.presentation_status === 'LOCKED';
    const received = stage4Locked && !currentEmploymentPeriodControl?.pending_result_certification
        ? rows.filter(row => row.employment_loan_received === true) : [];
    if (received.length && !rows.some(row => row.interim_review === true)) renderReviewRows(received);
    else renderReviewRows(rows, [...currentReviewDeviations, ...currentPendingDeviationWeeks, ...currentLegacyDeviations]);
    updateWeeklyDeviationStickyMetrics();
}

function updateWeeklyDeviationStickyMetrics() {
    const scrollContainer = document.querySelector('.employment-review-scroll-container');
    if (!scrollContainer) return;
    const stage1ToolbarHeight = document.querySelector(
        '#weeklyHrStage1Container .weekly-hr-stage1-bulk-toolbar'
    )?.getBoundingClientRect().height || 0;
    const mainHeaderHeight = document.querySelector(
        '.employment-review-scroll-container #resultsTable > thead'
    )?.getBoundingClientRect().height || 0;
    const visibleSubtotal = document.querySelector(
        '#resultsTable .employee-subtotal-row:not(.d-none)'
    );
    const visibleSectionTitle = document.querySelector(
        '#resultsTable .employee-deviation-row:not(.d-none) .weekly-deviation-section-title'
    );
    scrollContainer.style.setProperty(
        '--weekly-hr-stage1-toolbar-sticky-height', `${stage1ToolbarHeight}px`
    );
    scrollContainer.style.setProperty(
        '--employment-review-subtotal-sticky-top', `${mainHeaderHeight}px`
    );
    scrollContainer.style.setProperty(
        '--employment-review-subtotal-height', `${visibleSubtotal?.getBoundingClientRect().height || 0}px`
    );
    scrollContainer.style.setProperty(
        '--employment-review-weekly-title-height', `${visibleSectionTitle?.getBoundingClientRect().height || 0}px`
    );
}

function refreshEmploymentReviewStickyLayout() {
    const scrollContainer = document.querySelector('.employment-review-scroll-container');
    if (!scrollContainer) return;
    const preservedScrollTop = scrollContainer.scrollTop;
    updateWeeklyDeviationStickyMetrics();
    scrollContainer.getBoundingClientRect();
    scrollContainer.scrollTop = preservedScrollTop;
}

function ensureReviewCardElevation() {
    const reviewCard = document.querySelector('.review-card-body')?.closest('.card');

    reviewCard?.classList.add('z-depth-5');
}

function formatScenarioValue(value) {
    if (value === true) return 'ΝΑΙ';
    if (value === false) return 'ΟΧΙ';
    if (value === null || value === undefined || value === '') return '-';
    if (typeof value === 'object') return JSON.stringify(value);

    return String(value);
}

function renderScenarioList(items = [], labelFn = (value) => value) {
    const listItems = (Array.isArray(items) ? items : [])
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .map((item) => labelFn(item))
        .filter(Boolean)
        .filter((label, index, labels) => labels.indexOf(label) === index)
        .map((label) => `<li>${escapeHtml(label)}</li>`);

    if (listItems.length === 0) return '';

    return `<ul class="review-scenario-list mb-0">${listItems.join('')}</ul>`;
}

function renderScenarioProposedUpdates(proposedUpdates = {}) {
    const entries = Object.entries(proposedUpdates || {});

    if (entries.length === 0) return '';

    const canFillAnyField = entries.some(([field]) => canFillScenarioProposedUpdate(field));

    return `
        <div class="review-scenario-subsection">
            <div class="d-flex align-items-center justify-content-between gap-2 mb-1">
                <div class="fw-semibold">Προτεινόμενες αλλαγές</div>
                ${
                    canFillAnyField
                        ? `
                            <button
                                type="button"
                                class="btn btn-sm employment-review-action-btn employment-review-action-primary"
                                id="fillScenarioProposedUpdatesBtn">
                                Γέμισμα πεδίων από πρόταση
                            </button>
                        `
                        : ''
                }
            </div>
            <div class="small text-muted mb-2">
                Το γέμισμα πεδίων δεν αποθηκεύει αλλαγές. Για αποθήκευση απαιτείται το υπάρχον κουμπί αποθήκευσης.
            </div>
            <table class="table table-sm table-bordered mb-0">
                <thead>
                    <tr>
                        <th>Πεδίο</th>
                        <th>Προτεινόμενη τιμή</th>
                        <th>Τύπος</th>
                    </tr>
                </thead>
                <tbody>
                    ${entries
                        .map(
                            ([field, value]) => {
                                const canFillField = canFillScenarioProposedUpdate(field);
                                const fillabilityLabel = canFillField
                                    ? 'Μπορεί να γεμίσει πεδίο'
                                    : 'Μόνο προβολή';
                                const fillabilityClass = canFillField
                                    ? 'text-bg-success'
                                    : 'text-bg-secondary';

                                return `
                                    <tr>
                                        <td>${escapeHtml(auditLabel(field))}</td>
                                        <td>${escapeHtml(formatScenarioValue(value))}</td>
                                        <td>
                                            <span class="badge ${fillabilityClass}">
                                                ${fillabilityLabel}
                                            </span>
                                        </td>
                                    </tr>
                                `;
                            }
                        )
                        .join('')}
                </tbody>
            </table>
        </div>
    `;
}

function canFillScenarioProposedUpdate(field) {
    const key = String(field || '').trim();

    return scenarioProposedUpdateFillableFields.has(key);
}

function setScenarioProposedUpdateField(field, value) {
    const key = String(field || '').trim();

    if (!canFillScenarioProposedUpdate(key)) return false;

    if (key === 'kathgoria_adeias_apologistika') {
        const hidden = document.getElementById('edit_kathgoria_adeias_apologistika_hidden');
        const select = document.getElementById('edit_kathgoria_adeias_apologistika');
        const normalizedValue = String(value ?? '');

        if (!hidden && !select) return false;

        if (hidden) hidden.value = normalizedValue;

        if (select?.tomselect) {
            select.tomselect.addOption({
                value: normalizedValue,
                label: normalizedValue,
                text: normalizedValue
            });
            select.tomselect.setValue(normalizedValue, true);
        } else if (select) {
            select.value = normalizedValue;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }

        return true;
    }

    const input = document.getElementById(`edit_${key}`);

    if (!input) return false;

    if (input.type === 'checkbox') {
        input.checked = value === true || value === 'true' || value === 1 || value === '1';
    } else {
        input.value = value ?? '';
    }

    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    return true;
}

function fillScenarioProposedUpdates(row) {
    const proposedUpdates = row?.scenarioDecision?.proposed_updates || {};
    const entries = Object.entries(proposedUpdates);
    let filledCount = 0;

    entries.forEach(([field, value]) => {
        if (setScenarioProposedUpdateField(field, value)) {
            filledCount += 1;
        }
    });

    const reasonField = document.getElementById('edit_reason');
    if (reasonField && !reasonField.value.trim() && filledCount > 0) {
        reasonField.value = 'Γέμισμα πεδίων από προτεινόμενη ταξινόμηση σεναρίου.';
    }

    if (filledCount > 0 && window.Swal?.fire) {
        employmentReviewSwal({
            icon: 'info',
            title: 'Πρόταση σεναρίου',
            text: `Συμπληρώθηκαν ${filledCount} πεδίο/πεδία στο modal. Η αποθήκευση δεν έγινε αυτόματα.`
        });
    }
}

function renderScenarioFactsSummary(factsSummary = {}) {
    if (!factsSummary || Object.keys(factsSummary).length === 0) return '';

    const hasCardEvidence = typeof factsSummary.has_card_evidence === 'boolean'
        ? factsSummary.has_card_evidence
        : factsSummary.has_any_card_evidence;
    const cardItems = factsSummary.has_zero_length_card_interval === true
        ? [
            ['Υπάρχουν χτυπήματα κάρτας', hasCardEvidence],
            ['Έγκυρο μη μηδενικό διάστημα', factsSummary.has_cards],
            ['Μηδενικό διάστημα κάρτας', true]
        ]
        : [['Έχει κάρτες', factsSummary.has_cards]];
    const items = [
        ['Προδηλωμένο', factsSummary.declared_category],
        ['Ώρες καρτών', factsSummary.card_hours],
        ...cardItems,
        ['Αργία', factsSummary.is_holiday],
        ['Κλειδωμένη', factsSummary.is_locked]
    ];

    return `
        <div class="review-scenario-facts">
            ${items
                .map(
                    ([label, value]) => `
                        <span class="review-scenario-fact">
                            ${escapeHtml(label)}: ${escapeHtml(formatScenarioValue(value))}
                        </span>
                    `
                )
                .join('')}
        </div>
    `;
}

function renderScenarioDetailsSection(row) {
    const decision = row?.scenarioDecision;

    if (!decision) return `<div class="review-modal-section" id="reviewScenarioDetails">
        <button type="button" class="btn btn-sm" id="loadReviewScenarioButton">Φόρτωση ταξινόμησης σεναρίου</button>
        <div id="reviewScenarioFeedback" class="small mt-2" role="status"></div>
    </div>`;

    const code = String(decision.scenario_code || '').trim();
    const label = scenarioCodeLabels[code] || (code ? 'Απαιτείται έλεγχος' : '-');
    const confidence = scenarioConfidenceLabel(decision.confidence);
    const status = scenarioDecisionStatusLabel(decision.decision_status);
    const reviewText =
        decision.requires_review === true ? 'ΠΡΟΣ ΕΛΕΓΧΟ' : 'Δεν απαιτείται έλεγχος';
    const reasonsHtml = renderScenarioList(decision.reasons, scenarioReasonLabel);
    const warningsHtml = renderScenarioList(decision.warnings, scenarioReasonLabel);
    const proposedUpdatesHtml = renderScenarioProposedUpdates(decision.proposed_updates);
    const factsSummaryHtml = renderScenarioFactsSummary(row.scenarioFactsSummary);

    return `
        <div class="review-modal-section" id="reviewScenarioDetails">
            <div class="review-modal-section-title">Ταξινόμηση Σεναρίου</div>

            <div class="review-scenario-summary">
                <span class="review-badge">${escapeHtml(label)}</span>
                ${confidence ? `<span class="review-badge">Βεβαιότητα αντιστοίχισης: ${escapeHtml(confidence)}</span>` : ''}
                ${status ? `<span class="review-badge">Κατάσταση: ${escapeHtml(status)}</span>` : ''}
                <span class="review-badge">${escapeHtml(reviewText)}</span>
            </div>

            ${
                reasonsHtml
                    ? `
                        <div class="review-scenario-subsection">
                            <div class="fw-semibold mb-1">Λόγοι</div>
                            ${reasonsHtml}
                        </div>
                    `
                    : ''
            }

            ${
                warningsHtml
                    ? `
                        <div class="review-scenario-subsection">
                            <div class="fw-semibold mb-1">Προειδοποιήσεις</div>
                            ${warningsHtml}
                        </div>
                    `
                    : ''
            }

            ${proposedUpdatesHtml}
            ${factsSummaryHtml}
        </div>
    `;
}

function renderIntervalCell(row, apoPrefix, eosPrefix, suffix = '') {
    const lines = EmploymentReviewNumbers.intervalLines(row, apoPrefix, eosPrefix, suffix);
    return lines.map(line => `<div class="review-interval-line">${escapeHtml(line)}</div>`).join('') || '-';
}

function tdClass(className) {
    return className ? ` class="${className}"` : '';
}

function isApologistikoIntervalPresent(row) {
    return (
        hasMeaningfulValue(row.apo_ora_01_apologistika) ||
        hasMeaningfulValue(row.eos_ora_01_apologistika) ||
        hasMeaningfulValue(row.apo_ora_02_apologistika) ||
        hasMeaningfulValue(row.eos_ora_02_apologistika) ||
        hasMeaningfulValue(row.apo_ora_03_apologistika) ||
        hasMeaningfulValue(row.eos_ora_03_apologistika)
    );
}

function hasValidCardInterval(row = {}) {
    return [1, 2, 3].some((n) => {
        const p = pairNo(n);
        return (
            timeToMinutes(row[`cards_apo_ora_${p}`]) !== null &&
            timeToMinutes(row[`cards_eos_ora_${p}`]) !== null
        );
    });
}

function hasAnyCardEvidence(row = {}) {
    return (
        num(row.cards_ores_ergasias) > 0 ||
        [1, 2, 3].some((n) => {
            const p = pairNo(n);
            return (
                String(row[`cards_apo_ora_${p}`] ?? '').trim() !== '' ||
                String(row[`cards_eos_ora_${p}`] ?? '').trim() !== ''
            );
        })
    );
}

function isAuthoritativeDeclaredRepo(row = {}) {
    const declaredCategory = String(
        row.kathgoria_ergasias_original ?? row.kathgoria_ergasias ?? ''
    ).trim();
    return row.repo === true || ['ΑΝ', 'ΜΕ'].includes(declaredCategory);
}

function renderDeclaredRepoWithCardsBadge(
    row = {},
    canonicalEmploymentType = resolveCanonicalDailyEmploymentType(row)
) {
    if (!isAuthoritativeDeclaredRepo(row) || !hasAnyCardEvidence(row)) return '';
    if (!['0', '1', '2'].includes(canonicalEmploymentType)) return '';
    if (canonicalEmploymentType === '0') return '';

    return '<div class="mt-1"><span class="badge text-bg-info">' +
        'Μη εργασία με κάρτες</span></div>';
}

function resolveCanonicalDailyEmploymentType(row = {}) {
    return currentCanonicalDailyEmploymentTypeByKey.get(stage2DailyResolutionKey(
        row.kodikos || row.employee_kodikos,
        row.hmeromhnia || row.date
    )) || '';
}

function resolveCardEvidenceIssue(row = {}) {
    const pairs = [1, 2, 3].map((n) => {
        const p = pairNo(n);
        const rawStart = String(row[`cards_apo_ora_${p}`] ?? '').trim();
        const rawEnd = String(row[`cards_eos_ora_${p}`] ?? '').trim();
        return {
            pair: p,
            rawStart,
            rawEnd,
            startMinutes: rawStart ? timeToMinutes(rawStart) : null,
            endMinutes: rawEnd ? timeToMinutes(rawEnd) : null
        };
    });
    const invalid = pairs.find((pair) =>
        (pair.rawStart && pair.startMinutes === null) ||
        (pair.rawEnd && pair.endMinutes === null)
    );
    if (invalid) {
        return {
            code: 'INVALID_CARD_EVIDENCE',
            status: 'ΜΗ ΕΓΚΥΡΟ ΣΤΟΙΧΕΙΟ ΚΑΡΤΑΣ',
            finding: 'Βρέθηκε μη έγκυρη μη κενή τιμή στα στοιχεία της κάρτας εργασίας.',
            guidance: 'Ελέγξτε και διορθώστε το μη έγκυρο στοιχείο της κάρτας εργασίας.'
        };
    }
    const orphan = pairs.find((pair) => Boolean(pair.rawStart) !== Boolean(pair.rawEnd));
    if (orphan) {
        const finding = orphan.rawStart
            ? `Υπάρχει χτύπημα εισόδου ${orphan.rawStart} χωρίς αντίστοιχο χτύπημα εξόδου.`
            : `Υπάρχει χτύπημα εξόδου ${orphan.rawEnd} χωρίς αντίστοιχο χτύπημα εισόδου.`;
        return {
            code: 'ORPHAN_CARD_PUNCH',
            status: 'ΟΡΦΑΝΟ ΧΤΥΠΗΜΑ',
            finding,
            guidance: 'Ελέγξτε τα στοιχεία της κάρτας εργασίας και συμπληρώστε ή διορθώστε το ορφανό χτύπημα.'
        };
    }
    const zeroLength = pairs.find((pair) =>
        pair.rawStart && pair.rawEnd && pair.startMinutes === pair.endMinutes
    );
    if (zeroLength) {
        return {
            code: 'ZERO_LENGTH_CARD_EVIDENCE',
            status: 'ΜΗ ΕΓΚΥΡΟ ΜΗΔΕΝΙΚΟ ΔΙΑΣΤΗΜΑ ΚΑΡΤΑΣ',
            finding: `Η είσοδος και η έξοδος της κάρτας έχουν την ίδια ώρα (${zeroLength.rawStart}).`,
            guidance: 'Δηλώστε τις πραγματικές ώρες απασχόλησης. Τα αρχικά χτυπήματα κάρτας θα διατηρηθούν.'
        };
    }
    return null;
}

function timeToMinutes(value) {
    const v = String(value || '').trim();

    if (!/^\d{2}:\d{2}$/.test(v)) return null;

    const [hh, mm] = v.split(':').map(Number);

    if (Number.isNaN(hh) || Number.isNaN(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        return null;
    }

    return hh * 60 + mm;
}

function dateKey(value) {
    if (!value) return '';

    const dt = new Date(value);

    if (isNaN(dt.getTime())) return '';

    const year = dt.getFullYear();
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

function addDaysKey(value, daysToAdd) {
    const dt = new Date(value);

    if (isNaN(dt.getTime())) return '';

    dt.setDate(dt.getDate() + daysToAdd);

    return dateKey(dt);
}

function isSundayDate(value) {
    const dt = new Date(value);

    if (isNaN(dt.getTime())) return false;

    return dt.getDay() === 0;
}

function isHolidayLikeRow(row) {
    return row.argia === true || row.kyriakes_apologistika === true || isSundayDate(row.hmeromhnia);
}

function buildHolidayLikeDateSet(rows) {
    const set = new Set();

    (rows || []).forEach((row) => {
        if (isHolidayLikeRow(row)) {
            const key = dateKey(row.hmeromhnia);

            if (key) set.add(key);
        }
    });

    return set;
}

function calculateHolidayDisplayHours(row, holidayLikeDateSet = new Set()) {
    const recordedHolidayHours = EmploymentReviewNumbers.sum([
        EmploymentReviewNumbers.dailyNumber(row, 'ores_argion_prosayxhsh_apologistika'),
        EmploymentReviewNumbers.dailyNumber(row, 'ores_argion_ergasia_apologistika')]);
    if (recordedHolidayHours === null) return null;

    if (recordedHolidayHours > 0 || row.employment_loan_received === true) {
        return recordedHolidayHours;
    }

    const rowDateKey = dateKey(row.hmeromhnia);
    const nextDateKey = addDaysKey(row.hmeromhnia, 1);

    const currentDayIsHoliday = isHolidayLikeRow(row) || holidayLikeDateSet.has(rowDateKey);
    const nextDayIsHoliday = holidayLikeDateSet.has(nextDateKey);

    const fullCardsHours = num(row.cards_ores_ergasias);

    let partialHolidayMinutes = 0;

    [1, 2, 3].forEach((n) => {
        const p = pairNo(n);
        const start = timeToMinutes(row[`cards_apo_ora_${p}`]);
        const end = timeToMinutes(row[`cards_eos_ora_${p}`]);

        if (start === null || end === null) return;

        const crossesMidnight = end <= start;

        if (currentDayIsHoliday) {
            if (!crossesMidnight) {
                partialHolidayMinutes += end - start;
                return;
            }

            if (nextDayIsHoliday) {
                // Η τρέχουσα μέρα είναι Κυριακή/αργία και η επόμενη είναι επίσης αργία:
                // όλο το διάστημα θεωρείται αργία.
                partialHolidayMinutes += 1440 - start + end;
                return;
            }

            // Η τρέχουσα μέρα είναι Κυριακή/αργία αλλά η επόμενη όχι:
            // μετράμε μόνο μέχρι 23:59/24:00.
            partialHolidayMinutes += 1440 - start;
            return;
        }

        if (crossesMidnight && nextDayIsHoliday) {
            // Η τρέχουσα μέρα δεν είναι αργία, αλλά μετά τα μεσάνυχτα μπαίνουμε
            // σε Κυριακή/αργία: μετράμε 00:00 έως ώρα αποχώρησης.
            partialHolidayMinutes += end;
        }
    });

    const calculatedHours = +(partialHolidayMinutes / 60).toFixed(2);

    if (calculatedHours > 0) {
        if (currentDayIsHoliday && nextDayIsHoliday && fullCardsHours > 0) {
            return fullCardsHours;
        }

        return calculatedHours;
    }

    if (currentDayIsHoliday && fullCardsHours > 0) {
        return fullCardsHours;
    }

    return 0;
}

function formatDate(value) {
    if (!value) return '';

    const dt = new Date(value);

    if (isNaN(dt.getTime())) return '';

    const days = ['Κυ', 'Δε', 'Τρ', 'Τε', 'Πε', 'Πα', 'Σα'];
    const dayName = days[dt.getUTCDay()];

    const day = String(dt.getUTCDate()).padStart(2, '0');
    const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const year = dt.getUTCFullYear();

    return `${dayName}   ${day}/${month}/${year}`;
}

function renderReviewDateCell(row = {}) {
    const formattedDate = escapeHtml(formatDate(row.hmeromhnia));
    const description = String(row.holiday_description || '').trim();

    if (!description) return `<div>${formattedDate}</div>`;

    let tooltip = '';
    if (row.holiday_is_mandatory === true) {
        tooltip = 'Υποχρεωτική αργία';
    } else if (row.holiday_is_optional === true) {
        tooltip = row.holiday_company_operates === true
            ? 'Μη υποχρεωτική αργία — η εταιρεία λειτουργεί'
            : 'Μη υποχρεωτική αργία — η εταιρεία είναι κλειστή';
    }
    const titleAttribute = tooltip ? ` title="${escapeHtml(tooltip)}"` : '';

    return `<div>${formattedDate}</div><span class="review-holiday-description-badge"${titleAttribute}>${escapeHtml(description)}</span>`;
}

function resolveSixthDayRowPresentation(
    row = {},
    lifecyclePayloads = [
        ...currentCanonicalLifecyclePayloads,
        ...weeklyHrStage1Payloads.values()
    ]
) {
    const rowDate = stage1DateKey(row.hmeromhnia);
    const employeeKodikos = String(row.kodikos || row.employee_kodikos || '').trim();
    const branch = String(row.ypokatasthma || '').trim();
    const payload = lifecyclePayloads.find((item) => {
        const scope = item?.scope || {};
        const weekStart = stage1DateKey(scope.week_start);
        const weekEnd = stage1DateKey(scope.week_end);
        return String(scope.employee_kodikos || '').trim() === employeeKodikos &&
            String(scope.ypokatasthma || '').trim() === branch &&
            (!weekStart || rowDate >= weekStart) && (!weekEnd || rowDate <= weekEnd);
    });
    const sixthDay = payload?.lifecycle_projection?.stages?.stage4
        ?.final_weekly_analysis?.sixthDay;
    if (!payload) return row;
    const selected = stage1DateKey(sixthDay?.hmeromhnia) === rowDate;
    return { ...row, is_sixth_day: selected,
        sixth_day_premium_rate: selected ? sixthDay.premiumRate : null };
}

function renderSixthDayCardsBadge(row = {}) {
    const presentation = resolveSixthDayRowPresentation(row);
    if (presentation.is_sixth_day !== true) return '';

    const rawRate = presentation.sixth_day_premium_rate;
    const parsedRate =
        rawRate === null || rawRate === undefined || String(rawRate).trim() === ''
            ? null
            : Number(String(rawRate).replace(',', '.'));
    const rateLabel = Number.isFinite(parsedRate)
        ? `${String(parsedRate).replace('.', ',')}%`
        : 'ποσοστό εκκρεμεί';

    const badgeClass = Number.isFinite(parsedRate)
        ? 'review-sixth-day-badge' : 'text-bg-danger review-sixth-day-rate-missing';
    const badgeText = Number.isFinite(parsedRate)
        ? `6η ημέρα · ${escapeHtml(rateLabel)}`
        : '<span>6η ημέρα · </span><span>ποσοστό εκκρεμεί</span>';
    return `<span class="badge mt-1 stage4-sixth-day-badge ${badgeClass}">${badgeText}</span>`;
}

function resolveSeventhDayRowPresentation(
    row = {},
    lifecyclePayloads = [
        ...weeklyHrStage1Payloads.values(),
        ...currentCanonicalLifecyclePayloads
    ]
) {
    const unresolvedPresentation = {
        ...row,
        is_seventh_day: false,
        seventh_day_severity: null
    };
    const rowDate = stage1DateKey(row.hmeromhnia);
    const employeeKodikos = String(row.kodikos || row.employee_kodikos || '').trim();
    const branch = String(row.ypokatasthma || '').trim();
    if (!rowDate || !employeeKodikos || !branch) return unresolvedPresentation;

    const payload = lifecyclePayloads.find((item) => {
        const scope = item?.scope || {};
        const stage4 = item?.lifecycle_projection?.stages?.stage4;
        const analysis = stage4?.final_weekly_analysis;
        const seventhDay = analysis?.seventhDay;
        const scopeBranch = String(scope.ypokatasthma || '').trim();
        const authoritativeDates = item?.lifecycle_projection
            ?.employment_date_scope?.authoritative_date_set;
        const actionable = !Array.isArray(authoritativeDates) ||
            authoritativeDates.includes(rowDate);
        return String(scope.employee_kodikos || '').trim() === employeeKodikos &&
            (!scopeBranch || scopeBranch === branch) &&
            actionable &&
            stage4?.final_weekly_analysis_available === true &&
            analysis?.status === 'READY' &&
            stage1DateKey(seventhDay?.hmeromhnia) === rowDate;
    });
    const seventhDay = payload?.lifecycle_projection?.stages?.stage4
        ?.final_weekly_analysis?.seventhDay;
    if (!seventhDay) return unresolvedPresentation;

    return {
        ...row,
        is_seventh_day: true,
        seventh_day_severity: seventhDay.severity,
        seventh_day_classification: seventhDay.classification,
        seventh_day_illegal_overtime_hours: seventhDay.illegalOvertimeHours
    };
}

function renderSeventhDayBadges(row = {}) {
    const presentation = resolveSeventhDayRowPresentation(row);
    if (presentation.is_seventh_day !== true) return '';
    return '<div class="d-flex flex-column align-items-center gap-1 mt-1 review-seventh-day-badges">' +
        '<span class="badge text-bg-warning">7η ημέρα εργασίας</span>' +
        (presentation.seventh_day_severity === 'SERIOUS_VIOLATION'
            ? '<span class="badge text-bg-danger">ΣΟΒΑΡΗ ΠΑΡΑΒΑΣΗ</span>' : '') +
        '</div>';
}

function renderWeeklySeventhDayValue(deviation = {}) {
    if (
        Number(deviation.actual_workdays) === 7 &&
        deviation.status === 'NEEDS_HR_DECISION' &&
        !deviation.seventh_day_date
    ) {
        return 'Εκκρεμεί';
    }
    return deviation.seventh_day_count ?? 0;
}

function employeeGroupKey(row) {
    // return [row.ypokatasthma || '', row.kodikos || ''].join('|');
    return String(row.kodikos || '').trim();
}

function effectiveWorkHoursValue(row) {
    return EmploymentReviewNumbers.dailyNumber(row, 'ores_ergasias_apologistika');
}

// function breakSubtractedHoursValue(row) {
//     const diff = num(row.cards_ores_ergasias) - effectiveWorkHoursValue(row);

//     return diff > 0.004 ? +diff.toFixed(2) : 0;
// }

function breakSubtractedHoursValue(row) {
    return 0;
}

function stage4WorkMinutes(row = {}) {
    if (effectiveWorkHoursValue(row) === null) return null;
    return Math.max(0, Math.round(EmploymentReviewNumbers.payableResult(row)?.payableMinutes ?? effectiveWorkHoursValue(row) * 60));
}

function formatStage4HoursMinutes(minutes) {
    const safeMinutes = Number.isSafeInteger(minutes) && minutes >= 0 ? minutes : 0;
    return `${String(Math.floor(safeMinutes / 60)).padStart(2, '0')}:` +
        String(safeMinutes % 60).padStart(2, '0');
}

function renderStage4DecimalHours(value, description = 'Η τιμή δεν είναι τεκμηριωμένη.') {
    const numeric = EmploymentReviewNumbers.numberOrNull(value);
    if (numeric !== null) return hours(numeric);
    return renderStage4PendingIcon(description);
}

function renderStage4PendingIcon(description) {
    const label = escapeHtml(description);
    return `<span class="stage4-hours-unavailable" role="img" tabindex="0" title="${label}" aria-label="${label}"><span aria-hidden="true">ⓘ</span></span>`;
}

function renderStage4HoursValue(effectiveHours, exactMinutes = null, unavailableReason) {
    if (EmploymentReviewNumbers.numberOrNull(effectiveHours) === null) {
        return `<div class="stage4-hours-value"><span class="stage4-hours-decimal">${renderStage4DecimalHours(effectiveHours, unavailableReason)}</span></div>`;
    }
    const numericHours = num(effectiveHours);
    if (numericHours === 0) {
        return `<div class="stage4-hours-value">
            <span class="stage4-hours-decimal">${hours(numericHours)}</span>
        </div>`;
    }
    const minutes = Number.isSafeInteger(exactMinutes) && exactMinutes >= 0
        ? exactMinutes
        : Math.max(0, Math.round(numericHours * 60));
    return `<div class="stage4-hours-value">
        <span class="stage4-hours-clock">${formatStage4HoursMinutes(minutes)}</span>
        <span class="stage4-hours-decimal">${hours(numericHours)}</span>
    </div>`;
}

function renderHoursCell(row, versioned = null, unavailableReason) {
    const calculated = searchPayableSeconds(row, versioned);
    if (calculated !== null) return renderCalculatedPayable(renderStoredStage4Hours(calculated));
    const effectiveHours = effectiveWorkHoursValue(row);
    if (versioned ? versioned.payable === null : effectiveHours === null) {
        return renderStage4HoursValue(null, null, unavailableReason);
    }
    const minutes = stage4WorkMinutes(row);
    const payable = EmploymentReviewNumbers.payableResult(row);
    if (versioned) {
        const values = [['Πραγματική εργασία', versioned.actual], ['Πληρωτέες ώρες', versioned.payable]];
        const tooltip = values.filter(([, seconds]) => storedSecondsAsHours(seconds) !== null)
            .map(([label, seconds]) => `${label}: ${EmploymentTimeReadProjection.display(seconds)}`).join('\n');
        return `<div class="js-payable-hours-tooltip" tabindex="0" data-bs-container="body" data-bs-custom-class="payable-hours-tooltip" title="${escapeHtml(tooltip)}">${renderStoredStage4Hours(versioned.payable, unavailableReason)}</div>`;
    }
    const tooltip = payable ? `Πραγματική εργασία: ${hours(payable.actualHours).replace('.', ',')}\nΑπουσία χωρίς μείωση αποδοχών: ${hours(payable.paidAbsenceHours).replace('.', ',')}\nΠληρωτέες ώρες: ${hours(payable.payableHours).replace('.', ',')}` : '';
    return `<div class="js-payable-hours-tooltip" tabindex="0" data-bs-container="body" data-bs-custom-class="payable-hours-tooltip" title="${escapeHtml(tooltip)}">${renderStage4HoursValue(effectiveHours, minutes, unavailableReason)}</div>`;
}

function searchPayableSeconds(row, versioned) {
    const seconds = row.search_v2_payable?.seconds;
    const missing = versioned ? versioned.payable === null : effectiveWorkHoursValue(row) === null;
    return missing && Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
}

function renderCalculatedPayable(html, total = false) {
    const title = total ? 'Το σύνολο περιλαμβάνει ώρες που υπολογίστηκαν στην αναζήτηση.' :
        'Υπολογίστηκε στην αναζήτηση με τον πυρήνα V2.';
    return `<div title="${title}">${html}<small class="d-block text-end text-body-secondary">${total ? 'Με υπολογισμό' : 'Υπολογίστηκε'}</small></div>`;
}

function ensureReviewTableStructure() {
    const table = document.getElementById('resultsTable');

    if (!table) return;

    if (!document.getElementById('reviewDynamicCellStyles')) {
        const style = document.createElement('style');
        style.id = 'reviewDynamicCellStyles';
        style.textContent = `
            .payable-hours-tooltip .tooltip-inner {
                background: #fffcd1; color: #000; border: 2px solid #ffc107;
                border-radius: 6px; padding: 10px 14px; font-size: 0.8rem;
                font-weight: 400; line-height: 1.5; letter-spacing: 0.2px;
                max-width: min(28rem, calc(100vw - 24px)); white-space: pre-line;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
                filter: drop-shadow(0 2px 8px rgba(128, 97, 3, 0.5));
            }
            #employmentReviewWorkspace #employmentReviewStage4Collapse #resultsTable
            .employee-detail-row > td.cell-apoysia {
                background-color: var(--stage4-absence-bg) !important;
                color: var(--stage4-absence-text) !important;
                box-shadow: inset 3px 0 0 var(--stage4-absence-border);
                font-weight: 600;
            }

            #employmentReviewWorkspace #employmentReviewStage4Collapse #resultsTable
            .employee-detail-row > td.cell-stage1-absence {
                background-color: var(--stage4-absence-bg) !important;
                color: var(--stage4-absence-text) !important;
            }

            .cell-break-subtracted {
                background-color: #edf6ff !important;
                color: #12344d !important;
            }

            .cell-repo-day {
                background-color: #fff3cd !important;
                color: #856404 !important;
                font-weight: 700;
                text-align: center;
            }

            .cell-repo-day-applied {
                background-color: #198754 !important;
                color: #ffffff !important;
                border: 2px solid #0f5132 !important;
                box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.35);
                font-weight: 800;
                text-align: center;
            }

            .cell-declared-repo-day {
                background-color: #f1f3f5 !important;
                color: #495057 !important;
                font-weight: 700;
                text-align: center;
            }

            .cell-non-work-day {
                background-color: #e9ecef !important;
                color: #495057 !important;
                font-weight: 700;
                text-align: center;
            }

            .cell-no-card-adeia {
                background-color: #fff9c4 !important;
                color: #000000 !important;
                font-weight: 700;
                text-align: center;
            }

            .cell-no-card-argia {
                background-color: #ffd8a8 !important;
                color: #000000 !important;
                font-weight: 700;
                text-align: center;
            }

            .cell-adeia-suggestion {
                background-color: #fdebd0 !important;
                color: #7f3300 !important;
                font-weight: 700;
            }

            .review-warning-badge {
                display: inline-block;
                padding: 0.25rem 0.5rem;
                border-radius: 999px;
                background-color: #fff3cd;
                color: #856404;
                font-weight: 700;
                border: 1px solid #ffe69c;
                margin-left: 0.5rem;
                white-space: nowrap;
            }

            .review-adeia-badge {
                display: inline-block;
                padding: 0.25rem 0.55rem;
                border-radius: 999px;
                background-color: #fdebd0;
                color: #7f3300;
                border: 1px solid #f7c98b;
                font-weight: 700;
                margin-left: 0.4rem;
                white-space: nowrap;
            }

            .review-scenario-badge-row {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: center;
                width: 100%;
                min-width: 0;
                gap: 0.25rem;
                margin-top: 0.25rem;
            }

            .review-scenario-badge {
                display: inline-block;
                box-sizing: border-box;
                max-width: 100%;
                padding: 0.18rem 0.35rem;
                border-radius: 999px;
                font-size: var(--review-small, .875rem);
                font-weight: 700;
                line-height: 1.2;
                white-space: normal;
                overflow-wrap: break-word;
                word-break: normal;
                text-align: center;
                vertical-align: middle;
            }

            .review-scenario-badge-review {
                background-color: #fff3cd;
                border: 1px solid #ffe69c;
                color: #856404;
            }

            .review-scenario-badge-classified {
                background-color: #e7f1ff;
                border: 1px solid #b6d4fe;
                color: #084298;
            }

            .review-scenario-badge-applied {
                background-color: #ffffff;
                border: 1px solid #ffffff;
                color: #0f5132;
            }

            .review-scenario-confidence {
                display: inline-block;
                padding: 0.08rem 0.35rem;
                border-radius: 999px;
                border: 1px solid #ced4da;
                color: #495057;
                background-color: #f8f9fa;
                font-size: var(--review-small, .875rem);
                font-weight: 600;
                line-height: 1.25;
                white-space: nowrap;
            }

            .review-scenario-summary,
            .review-scenario-facts {
                display: flex;
                flex-wrap: wrap;
                gap: 0.35rem;
                align-items: center;
            }

            .review-scenario-subsection {
                margin-top: 0.75rem;
            }

            .review-scenario-list {
                padding-left: 1.25rem;
            }

            .review-scenario-fact {
                display: inline-block;
                padding: 0.18rem 0.45rem;
                border-radius: 0.25rem;
                background-color: #f8f9fa;
                border: 1px solid #dee2e6;
                font-size: var(--review-small, .875rem);
            }

            .policy-preview-card .card-body {
                padding: 0.65rem 0.75rem;
            }

            .policy-preview-main-accordion {
                overflow: hidden;
            }

            .policy-preview-main-summary {
                display: grid;
                grid-template-columns: 1rem minmax(13rem, auto) minmax(0, 1fr) auto;
                align-items: center;
                gap: 0.65rem;
                padding: 0.65rem 0.75rem;
                cursor: pointer;
                list-style: none;
                background-color: #f8f9fa;
            }

            .policy-preview-main-summary::-webkit-details-marker {
                display: none;
            }

            .policy-preview-main-summary::before {
                content: '▸';
                font-size: var(--review-small, .875rem);
                grid-column: 1;
            }

            .policy-preview-main-summary > .fw-semibold {
                grid-column: 2;
            }

            .policy-preview-main-accordion[open] > .policy-preview-main-summary::before {
                content: '▾';
            }

            .policy-preview-main-summary .policy-preview-summary-meta {
                grid-column: 3;
            }

            .policy-preview-main-toggle-label {
                grid-column: 4;
                color: #495057;
                font-size: var(--review-small, .875rem);
                font-weight: 600;
                white-space: nowrap;
            }

            .policy-preview-main-content {
                border-top: 1px solid #dee2e6;
            }

            .policy-preview-diagnostics-accordion {
                border: 1px solid #dee2e6;
                border-radius: 0.35rem;
                padding: 0.5rem 0.6rem;
                background-color: #f8f9fa;
            }

            .policy-preview-diagnostics-accordion > summary {
                cursor: pointer;
                font-weight: 600;
            }

            .policy-preview-group-card {
                padding: 0.45rem 0.55rem;
                margin-bottom: 0.45rem;
            }

            .policy-preview-group-card.policy-preview-group-highlight {
                border-color: #0d6efd !important;
                background-color: #e7f1ff;
                box-shadow: 0 0 0 0.2rem rgba(13, 110, 253, 0.15);
                transition: background-color 0.25s ease, box-shadow 0.25s ease;
            }

            .policy-preview-group-header {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                gap: 0.5rem;
                align-items: start;
            }

            .policy-preview-group-meta,
            .policy-preview-summary-meta {
                display: flex;
                flex-wrap: wrap;
                gap: 0.35rem;
                align-items: center;
            }

            .policy-preview-code {
                font-size: var(--review-small, .875rem);
            }

            .policy-preview-group-items {
                max-height: 240px;
                overflow-y: auto;
                overflow-x: auto;
                position: relative;
            }

            .policy-preview-group-items.d-none {
                display: none !important;
            }

            .policy-preview-items-table {
                min-width: 760px;
                font-size: var(--review-small, .875rem);
            }

            .policy-preview-items-table th,
            .policy-preview-items-table td {
                padding: 0.2rem 0.3rem;
                white-space: nowrap;
                vertical-align: top;
            }

            .policy-preview-items-table thead th {
                position: sticky;
                top: 0;
                z-index: 3;
                background: #f8f9fa;
                box-shadow: 0 1px 0 #dee2e6;
            }

            .policy-preview-compact-values {
                display: flex;
                flex-wrap: wrap;
                gap: 0.25rem;
                max-width: 24rem;
                white-space: normal;
            }

            .policy-preview-value-chip {
                display: inline-flex;
                gap: 0.2rem;
                align-items: center;
                padding: 0.08rem 0.35rem;
                border: 1px solid #dee2e6;
                border-radius: 0.25rem;
                background-color: #f8f9fa;
                line-height: 1.25;
            }

            .policy-preview-toggle {
                min-width: 5.5rem;
                white-space: nowrap;
                background-color: #ffd8a8;
                border-color: #f08c00;
                color: #111111;
                font-weight: 600;
            }

            .policy-preview-toggle:hover,
            .policy-preview-toggle:focus {
                background-color: #ffa94d;
                border-color: #e67700;
                color: #111111;
            }

            .policy-preview-group-line {
                font-size: var(--review-small, .875rem);
                line-height: 1.25;
                margin-top: 0.1rem;
            }

            .policy-preview-details-btn {
                padding: 0.12rem 0.4rem;
                font-size: var(--review-small, .875rem);
                line-height: 1.2;
                background-color: #cff4fc;
                border-color: #0dcaf0;
                color: #055160;
                font-weight: 600;
            }

            .policy-preview-details-btn:hover,
            .policy-preview-details-btn:focus {
                background-color: #0dcaf0;
                border-color: #0aa2c0;
                color: #052c65;
            }

            .policy-preview-history-toggle,
            .policy-preview-dry-run-toggle,
            .policy-preview-history-group-btn {
                background-color: #e2e3e5;
                border-color: #6c757d;
                color: #41464b;
                font-weight: 600;
            }

            .policy-preview-history-toggle:hover,
            .policy-preview-history-toggle:focus,
            .policy-preview-dry-run-toggle:hover,
            .policy-preview-dry-run-toggle:focus,
            .policy-preview-history-group-btn:hover,
            .policy-preview-history-group-btn:focus {
                background-color: #6c757d;
                border-color: #565e64;
                color: #ffffff;
            }

            .policy-preview-approval-panel {
                margin-top: 0.5rem;
                padding: 0.45rem 0.55rem;
                border: 1px solid #dee2e6;
                border-radius: 0.35rem;
                background-color: #f8f9fa;
            }

            .policy-preview-approval-details {
                display: flex;
                flex-wrap: wrap;
                gap: 0.25rem 0.75rem;
                font-size: var(--review-small, .875rem);
            }

            .policy-preview-decision-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 0.3rem;
                margin-top: 0.4rem;
            }

            .policy-preview-decision-btn {
                font-size: var(--review-small, .875rem);
                line-height: 1.2;
            }

            .policy-preview-decision-success {
                background-color: #d1e7dd;
                border-color: #198754;
                color: #0f5132;
            }

            .policy-preview-decision-success:not(:disabled):hover,
            .policy-preview-decision-success:not(:disabled):focus {
                background-color: #198754;
                border-color: #198754;
                color: #ffffff;
            }

            .policy-preview-decision-warning {
                background-color: #fff3cd;
                border-color: #ffc107;
                color: #664d03;
            }

            .policy-preview-decision-warning:not(:disabled):hover,
            .policy-preview-decision-warning:not(:disabled):focus {
                background-color: #ffc107;
                border-color: #ffc107;
                color: #212529;
            }

            .policy-preview-decision-danger {
                background-color: #f8d7da;
                border-color: #dc3545;
                color: #842029;
            }

            .policy-preview-decision-danger:not(:disabled):hover,
            .policy-preview-decision-danger:not(:disabled):focus {
                background-color: #dc3545;
                border-color: #dc3545;
                color: #ffffff;
            }

            .policy-preview-decision-primary {
                background-color: #cfe2ff;
                border-color: #0d6efd;
                color: #084298;
            }

            .policy-preview-decision-primary:not(:disabled):hover,
            .policy-preview-decision-primary:not(:disabled):focus {
                background-color: #0d6efd;
                border-color: #0d6efd;
                color: #ffffff;
            }

            .policy-preview-decision-info {
                background-color: #cff4fc;
                border-color: #0dcaf0;
                color: #055160;
            }

            .policy-preview-decision-info:not(:disabled):hover,
            .policy-preview-decision-info:not(:disabled):focus {
                background-color: #0dcaf0;
                border-color: #0dcaf0;
                color: #052c65;
            }

            .policy-preview-decision-btn:disabled {
                opacity: 0.65;
                cursor: not-allowed;
            }

            .policy-preview-history-card {
                margin-top: 0.65rem;
                border: 1px solid #dee2e6;
                border-radius: 0.4rem;
                background-color: #ffffff;
            }

            .policy-preview-history-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 0.5rem;
                padding: 0.5rem 0.6rem;
                background-color: #f8f9fa;
            }

            .policy-preview-history-summary {
                display: flex;
                flex-wrap: wrap;
                gap: 0.3rem;
                padding: 0 0.6rem 0.5rem;
                background-color: #f8f9fa;
            }

            .policy-preview-history-content {
                padding: 0.55rem 0.6rem 0.65rem;
                border-top: 1px solid #dee2e6;
            }

            .policy-preview-history-filters {
                display: grid;
                grid-template-columns: minmax(10rem, 0.8fr) minmax(10rem, 0.8fr) minmax(14rem, 1.4fr);
                gap: 0.4rem;
                margin-bottom: 0.5rem;
            }

            .policy-preview-history-table-wrapper {
                max-height: 280px;
                overflow: auto;
                position: relative;
            }

            .policy-preview-history-table {
                min-width: 1050px;
                font-size: var(--review-small, .875rem);
            }

            .policy-preview-history-table th,
            .policy-preview-history-table td {
                padding: 0.25rem 0.35rem;
                vertical-align: top;
            }

            .policy-preview-history-table thead th {
                position: sticky;
                top: 0;
                z-index: 3;
                background-color: #f8f9fa;
                box-shadow: 0 1px 0 #dee2e6;
                white-space: nowrap;
            }

            .policy-preview-history-notes {
                max-width: 18rem;
                white-space: normal;
                overflow-wrap: anywhere;
            }

            .policy-preview-history-details-items {
                overflow-x: auto;
                overflow-y: visible;
            }

            .policy-preview-approval-details-swal {
                max-height: 82vh;
                overflow: hidden;
            }

            .policy-preview-approval-details-swal-body {
                max-height: 62vh;
                overflow-y: auto;
                overflow-x: hidden;
            }

            .policy-preview-dry-run-swal {
                max-height: 85vh;
                overflow: hidden;
            }

            .policy-preview-dry-run-swal-body {
                max-height: 65vh;
                overflow-y: auto;
                overflow-x: hidden;
            }

            .policy-preview-dry-run-items {
                overflow: visible;
            }

            @media (max-width: 991.98px) {
                .policy-preview-main-summary {
                    grid-template-columns: 1rem 1fr auto;
                }

                .policy-preview-main-summary .policy-preview-summary-meta {
                    grid-column: 2 / -1;
                }

                .policy-preview-main-toggle-label {
                    grid-column: 3;
                }

                .policy-preview-history-filters {
                    grid-template-columns: 1fr;
                }
            }

            .review-hours-note {
                display: block;
                margin-top: 2px;
                font-size: var(--review-small, .875rem);
                line-height: 1.1;
                color: inherit;
                white-space: nowrap;
            }

            .review-interval-line {
                line-height: 1.2;
                white-space: nowrap;
            }

            .review-interval-line + .review-interval-line {
                margin-top: 2px;
            }

        `;
        document.head.appendChild(style);
    }
}

function storedStage4Time(row) {
    return globalThis.EmploymentTimeReadProjection?.read(!row.normal_v2_review && row.search_v2_day_result
        ? { employment_time_result: row.search_v2_day_result } : row);
}

function storedSecondsAsHours(seconds) {
    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds / 3600 : null;
}

function renderStoredStage4Hours(seconds, unavailableReason) {
    const value = storedSecondsAsHours(seconds);
    if (value === null || seconds === 0 || seconds % 60 === 0)
        return renderStage4HoursValue(value, value === null ? null : seconds / 60, unavailableReason);
    return `<div class="stage4-hours-value">
        <span class="stage4-hours-clock">${EmploymentTimeReadProjection.display(seconds)}</span>
        <span class="stage4-hours-decimal">${hours(value)}</span>
    </div>`;
}

const stage4ReasonText = {
    PAYABLE_ACTUAL_TIME_MISMATCH: 'Τα διαστήματα του υπολογισμού πληρωτέου χρόνου δεν συμφωνούν με την πιστοποιημένη πραγματική εργασία.',
    PAYABLE_TOLERANCE_UNVERIFIED: 'Δεν τεκμηριώθηκε η ιστορική ανοχή πρόωρης αποχώρησης.',
    PAYABLE_NO_WORK_REVIEW_REQUIRED: 'Προδηλωμένη εργασία χωρίς χτυπήματα. Εκκρεμεί χαρακτηρισμός της ημέρας.',
    PAYABLE_NO_WORK_CLASSIFIED: 'Ο χαρακτηρισμός καταγράφηκε. Εκκρεμεί επανεκτίμηση του πληρωτέου χρόνου.',
    PAYABLE_TIME_UNVERIFIED: 'Δεν έχει πιστοποιηθεί ο πληρωτέος χρόνος.',
    PAYABLE_ABSENCE_MINUTES_UNVERIFIED: 'Δεν τεκμηριώθηκε η διάρκεια της απουσίας.',
    PAYABLE_ABSENCE_POLICY_UNVERIFIED: 'Δεν τεκμηριώθηκε αν η απουσία μειώνει τις αποδοχές.',
    ACTUAL_WORK_EVIDENCE_UNVERIFIED: 'Δεν τεκμηριώθηκαν πλήρως τα διαστήματα πραγματικής εργασίας.',
    HISTORICAL_WORK_TERMS_UNVERIFIED: 'Δεν έχουν πιστοποιηθεί οι ιστορικοί όροι εργασίας.',
    WORK_DAY_IDENTITY_UNVERIFIED: 'Δεν έχει πιστοποιηθεί ο χαρακτηρισμός της εργάσιμης ημέρας.',
    WEEKLY_EVIDENCE_INCOMPLETE: 'Λείπουν τεκμηριωμένες ημέρες για την εβδομαδιαία εκκαθάριση.',
    EMPLOYMENT_TIME_DUPLICATE_SOURCE_DAY: 'Υπάρχουν διπλές εγγραφές για την ίδια ημέρα.',
    ERGANI_CARDS_RECEIPT_REQUIRED: 'Εκκρεμεί επιβεβαιωμένη λήψη ψηφιακών καρτών.',
    REST_CLASSIFICATION_REVIEW_REQUIRED: 'Εκκρεμεί ο έλεγχος του χαρακτηρισμού ανάπαυσης.',
    EMPLOYMENT_LEGACY_RESULT_UNVERIFIED: 'Δεν επιβεβαιώθηκε το αποθηκευμένο ημερήσιο αποτέλεσμα.',
    EMPLOYMENT_V2_PROJECTION_NOT_STORED: 'Η επανεκτίμηση διαφέρει από το αποθηκευμένο αποτέλεσμα.',
    MIXED_WEEKLY_TERMS: 'Η εβδομάδα περιέχει διαφορετικούς όρους εργασίας. Η κατανομή παραμένει εκκρεμής.',
    REGULAR_DAYS_EXCEED_CONTRACT: 'Οι καταγεγραμμένες εργάσιμες ημέρες υπερβαίνουν τις συμβατικές.',
    PARTIAL_WEEKLY_EXCESS_UNVERIFIED: 'Δεν τεκμηριώθηκε η εβδομαδιαία υπέρβαση στη μερική απασχόληση.',
    WEEKLY_OVERTIME_ALLOCATION_WITH_DAILY_OVERTIME: 'Εκκρεμεί η κατανομή εβδομαδιαίας και ημερήσιας υπερωρίας.',
    WEEKLY_OVERWORK_ALLOCATION_UNVERIFIED: 'Δεν τεκμηριώθηκε η κατανομή της εβδομαδιαίας υπερεργασίας.',
    SIXTH_DAY_REGIME_UNVERIFIED: 'Δεν τεκμηριώθηκε το εφαρμοστέο καθεστώς της έκτης ημέρας.',
    SIXTH_DAY_LEGAL_BASIS_UNVERIFIED: 'Δεν έχει τεκμηριωθεί το εφαρμοστέο καθεστώς εργασίας έκτης ημέρας.',
    SIXTH_DAY_EXCESS_REGIME_UNVERIFIED: 'Δεν τεκμηριώθηκε η ταξινόμηση των επιπλέον ωρών της έκτης ημέρας.',
    REST_WORK_EXCESS_REGIME_UNVERIFIED: 'Δεν τεκμηριώθηκε η ταξινόμηση των επιπλέον ωρών κατά την ανάπαυση.',
    HISTORICAL_OVERTIME_RULE_UNVERIFIED: 'Δεν τεκμηριώθηκε ο ιστορικός κανόνας υπερωριών.',
    SPECIAL_APPROVAL_COVERAGE_UNVERIFIED: 'Δεν επιβεβαιώθηκε κάλυψη από ειδική έγκριση υπερωρίας.',
    DECLARATION_MODE_OR_EVALUATION_UNVERIFIED: 'Δεν τεκμηριώθηκε ο τρόπος ή ο χρόνος ελέγχου της δήλωσης υπερωρίας.',
    EVALUATION_PRECEDES_WORK: 'Η καταγεγραμμένη αξιολόγηση έγινε πριν ολοκληρωθεί το διάστημα εργασίας.',
    DAILY_OVERTIME_ALLOCATION_UNVERIFIED: 'Δεν τεκμηριώθηκε η κατανομή της ημερήσιας υπερωρίας.',
    ANNUAL_OVERTIME_BALANCE_UNVERIFIED: 'Δεν τεκμηριώθηκε το διαθέσιμο ετήσιο υπόλοιπο υπερωρίας.',
    RETROSPECTIVE_COVERAGE_REQUIRES_CORRECTION: 'Η απολογιστική δήλωση δεν καλύπτει το καταγεγραμμένο διάστημα και χρειάζεται διόρθωση.',
    RETROSPECTIVE_WINDOW_OPEN: 'Εκκρεμεί η δήλωση υπερωρίας εντός της απολογιστικής προθεσμίας.',
    EXPIRED_UNVERIFIED: 'Πέρασε η προθεσμία και δεν επιβεβαιώθηκε η κάλυψη από δήλωση υπερωρίας.',
    DECLARATION_COVERAGE_AFTER_DEADLINE_UNVERIFIED: 'Πέρασε η προθεσμία και δεν επιβεβαιώθηκε η κάλυψη από δήλωση υπερωρίας.',
    DECLARATION_NOT_VERIFIED: 'Δεν επιβεβαιώθηκε η δήλωση υπερωρίας.',
    REST_OR_WORKING_TIME_LIMITS_UNVERIFIED: 'Δεν τεκμηριώθηκαν η ανάπαυση ή τα όρια χρόνου εργασίας.'
};

function stage4Reasons(codes, fallback) {
    return [...new Set(codes.filter(Boolean).map(code => stage4ReasonText[code] || `${fallback} (${code})`))].join(' ') || fallback;
}

function stage4Duration(seconds, reason, known = null) {
    return { seconds, reason: seconds === null ? reason : '', known };
}

function stage4DurationHtml(value, showClock = false) {
    if (value.seconds === 0 && (value.finalizedSeventh === true || value.normalV2)) return '0,00';
    const seconds = value.seconds ?? value.known;
    const rendered = showClock ? renderStoredStage4Hours(seconds, value.reason)
        : renderStage4DecimalHours(storedSecondsAsHours(seconds), value.reason);
    if (!value.reason || seconds === null) return rendered;
    return `<div class="stage4-partial-value">${rendered}${renderStage4PendingIcon(value.reason)}</div>`;
}

function renderStage4AnalysisButton(label = 'Ανάλυση πρόσθετης εργασίας, υπερεργασίας και υπερωριών') {
    const text = escapeHtml(label);
    return `<button type="button" class="stage4-overtime-details" aria-haspopup="dialog" title="${text}" aria-label="${text}"><span aria-hidden="true">≡</span></button>`;
}

const stage4AnalysisVariants = [
    ['DAY', 'Ημέρας'], ['NIGHT', 'Νύχτας'], ['HOLIDAY', 'Κυριακής/Αργίας'],
    ['HOLIDAY_NIGHT', 'Νύχτας Κυριακής/Αργίας']
];

function stage4AnalysisNumbers(seconds) {
    return [EmploymentTimeReadProjection.display(seconds), hours(storedSecondsAsHours(seconds))];
}

function stage4AnalysisTotal(values) {
    const seconds = EmploymentTimeReadProjection.sum(values.map(value => value?.seconds));
    const known = values.reduce((total, value) => total + (value?.seconds ?? value?.known ?? 0), 0);
    return { seconds, known };
}

function recordedIllegalOvertimeDifferences(row) {
    const pending = (storedStage4Time(row)?.intervals || []).filter(interval =>
        ['SIXTH', 'SEVENTH'].includes(interval.dayRole) &&
        (interval.category === 'OVERTIME' && EmploymentTimeReadProjection.pendingStatuses.includes(interval.legalStatus) ||
            interval.category === 'UNRESOLVED' && interval.possibleCategories?.includes('OVERTIME')));
    return EmploymentTimeReadProjection.columns.filter(column => column.kind === 'illegal' &&
        pending.some(interval => interval.premiumVariant === column.variant)).flatMap(column => {
        const recorded = EmploymentReviewNumbers.numberOrNull(row[column.field]);
        const seconds = Math.round(recorded * 60) * 60;
        if (seconds <= 0) return [];
        const label = stage4AnalysisVariants.find(([variant]) => variant === column.variant)[1];
        return [label + ' ' + stage4AnalysisNumbers(seconds).join(' · ')];
    });
}

function renderStoredOvertimeDetails(analysis, daily = null, identity = '', sourceRow = null, normalV2 = sourceRow?.normal_v2_review === true) {
    const { columns } = EmploymentTimeReadProjection;
    const payrollTreatments = sourceRow ? (storedStage4Time(sourceRow)?.intervals || [])
        .filter(span => span.payrollTreatment?.rate === 120 && span.payrollTreatment?.reason) : [];
    const variants = prefix => stage4AnalysisVariants.map(([variant]) => analysis[`${prefix}_${variant}`]);
    const fields = kind => columns.filter(column => column.kind === kind).map(column => analysis[column.field]);
    const groups = [
        ['additional', 'Πρόσθετη εργασία', variants('additional'), analysis.additional],
        ...(EmploymentTimeReadProjection.contractExcessColumns?.some(({ field }) => Object.hasOwn(analysis, field))
            ? [['contract-excess', EmploymentTimeReadProjection.contractExcessTitle,
                EmploymentTimeReadProjection.contractExcessColumns.map(({ field }) => analysis[field])]] : []),
        ['overwork', 'Υπερεργασία', fields('overwork')],
        ['general', 'Νόμιμες υπερωρίες 40%', fields('general')],
        ['special', 'Υπερωρίες ειδικής έγκρισης 60%', fields('special')],
        ['illegal', 'Παράνομες υπερωρίες 120%', fields('illegal')]
    ];
    const pendingGroup = ['pending', 'Υπερωρίες σε εκκρεμότητα νομιμότητας', variants('pending'), analysis.pendingOvertimeTotal];
    const originGroups = [
        ['sixth', 'Υπερωρία 6ης ημέρας', variants('sixthOvertime')],
        ['seventh', 'Υπερωρία 7ης ημέρας', variants('seventhOvertime')]
    ];
    const numbers = value => {
        const seconds = value?.seconds ?? value?.known;
        if (!normalV2) return stage4AnalysisNumbers(seconds ?? 0);
        if (seconds == null) return ['—', 'Εκκρεμεί'];
        const [clock, decimal] = stage4AnalysisNumbers(seconds);
        return [clock, (seconds === 0 ? '0,00' : decimal) + (value.seconds === null ? ' (μερικό)' : '')];
    };
    const combined = values => {
        const total = stage4AnalysisTotal(values);
        return normalV2 && values.every(value => (value?.seconds ?? value?.known) == null)
            ? { ...total, known: null } : total;
    };
    const contractNumbers = value => value?.seconds == null ? ['Εκκρεμεί', '']
        : [EmploymentTimeReadProjection.display(value.seconds), (value.seconds / 3600).toFixed(2).replace('.', ',')];
    const renderRow = (label, value, format = numbers) => {
        const [clock, decimal] = format(value);
        return `<tr><th scope="row">${label}</th><td>${clock}</td><td>${decimal}</td></tr>`;
    };
    const renderGroup = ([kind, title, values, total = combined(values)]) => {
        const seconds = total?.seconds ?? total?.known ?? 0;
        const contract = kind === 'contract-excess';
        const format = contract ? contractNumbers : numbers;
        const labels = contract ? EmploymentTimeReadProjection.contractExcessColumns.map(({ label }) => label)
            : stage4AnalysisVariants.map(([, label]) => label);
        return `<details class="stage4-analysis-group stage4-analysis-group--${kind}"${seconds > 0 ? ' open' : ''}>
            <summary>${title} <span>${format(total).filter(Boolean).join(' · ')}</span></summary>
            <table class="stage4-analysis-table" aria-label="${title}">
                <thead><tr><th scope="col">Κατηγορία</th><th scope="col">ΩΩ:ΛΛ</th><th scope="col">Δεκαδικές ώρες</th></tr></thead>
                <tbody>${labels.map((label, index) => renderRow(label, values[index], format)).join('')}</tbody>
                <tfoot>${renderRow('Σύνολο', total, format)}</tfoot>
            </table>
        </details>`;
    };
    const summary = daily ? `<dl class="stage4-analysis-overview">
        ${[['Πραγματικές ώρες', daily.actual], ['Πληρωτέες ώρες', daily.payable],
            ['Εργασία 6ης ημέρας', daily.sixth], ['Εργασία 7ης ημέρας', daily.seventh]].map(([label, value]) => {
            const seconds = value?.seconds ?? value?.known;
            const duration = seconds == null ? 'Εκκρεμεί' : numbers(value).join(' · ');
            return `<div><dt>${label}</dt><dd>${duration}</dd></div>`;
        }).join('')}</dl>` : '';
    const reasons = [...new Set([analysis.classification?.reason, analysis.legality?.reason,
        analysis.weeklySettlement?.reason, daily?.actual?.reason,
        daily?.payable?.reason, daily?.sixth?.reason, daily?.seventh?.reason,
        analysis.additional?.reason, analysis.overtimeTotal?.reason,
        ...fields('overwork').map(value => value?.reason)].filter(Boolean))];
    const total = analysis.overtimeTotal;
    const classification = analysis.classification?.seconds ?? analysis.classification?.known;
    const pendingSeconds = analysis.pendingOvertimeTotal?.seconds ?? analysis.pendingOvertimeTotal?.known ?? 0;
    const differences = sourceRow && !normalV2 ? recordedIllegalOvertimeDifferences(sourceRow) : [];
    return `<div class="stage4-analysis">
        ${identity ? `<p class="stage4-analysis-identity">${escapeHtml(identity)}</p>` : ''}
        ${summary}
        ${payrollTreatments.map(span => `<p>${escapeHtml(span.payrollTreatment.reason)}</p>`).join('')}
        ${groups.map(renderGroup).join('')}
        ${originGroups.map(renderGroup).join('')}
        ${analysis.pendingOvertimeTotal?.seconds === 0 ? renderGroup(pendingGroup) : ''}
        <table class="stage4-analysis-table stage4-analysis-grand" aria-label="Γενικό σύνολο υπερωριών">
            <tfoot>${renderRow('Γενικό σύνολο υπερωριών', total)}</tfoot>
        </table>
        ${pendingSeconds > 0 || classification > 0 || reasons.length ? `<section class="stage4-analysis-notes" aria-label="Εκκρεμότητες">
            <h3>Εκκρεμότητες</h3>
            ${pendingSeconds > 0 ? renderGroup(pendingGroup) : ''}
            ${classification > 0 ? `<p>Εργασία σε εκκρεμή ταξινόμηση ${stage4AnalysisNumbers(classification).join(' · ')}</p>` : ''}
            ${differences.length ? `<p>Παλαιό αποθηκευμένο πεδίο παράνομης υπερωρίας: ${escapeHtml(differences.join(', '))}. Ο χαρακτηρισμός εκκρεμεί στον V2.</p>` : ''}
            ${reasons.length ? `<ul>${reasons.map(reason => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>` : ''}
        </section>` : ''}
    </div>`;
}

function stage4AggregateDuration(total, missingDays = 0) {
    const reasons = [...(total?.reasons || [])];
    if (missingDays) reasons.push(`Δεν επιστράφηκε ημερήσιο αποτέλεσμα για ${missingDays} ημέρες του φίλτρου.`);
    const reason = reasons.join(' ');
    const known = total?.known ? total.seconds : null;
    return stage4Duration(reason ? null : known, reason || 'Δεν υπάρχουν διαθέσιμα ημερήσια αποτελέσματα.', known);
}

function renderStoredOvertimeTotalsDetails(totals, identity) {
    const aggregate = values => Object.fromEntries(Object.entries(values)
        .map(([field, value]) => [field, stage4AggregateDuration(value, totals.missingRows)]));
    const groups = (map, heading) => [...map].sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) =>
        `<details class="stage4-analysis-period"><summary>${heading} ${escapeHtml(key)}</summary>
            ${renderStoredOvertimeDetails(aggregate(entry), null, '', null, totals.normalV2)}</details>`).join('');
    return renderStoredOvertimeDetails(aggregate(totals.analysis), aggregate(totals.display), identity, null, totals.normalV2) +
        groups(totals.weeks, 'Εβδομάδα από') + groups(totals.months, 'Μήνας');
}

function bindStage4OvertimeDetails(row, analysis, daily, totals = null, employee = null) {
    const name = employee && [employee.kodikos, employee.eponymo, employee.onoma].filter(Boolean).join(' ');
    const identity = [name, totals ? '' : formatDate(employee?.hmeromhnia)].filter(Boolean).join(' · ');
    row.querySelector('.stage4-overtime-details')?.addEventListener('click', event => {
        event.stopPropagation();
        return employmentReviewSwal({ title: totals ? 'Ανάλυση συνόλων' : 'Ανάλυση απασχόλησης', width: 824,
            customClass: { popup: 'stage4-analysis-popup' },
            html: totals ? renderStoredOvertimeTotalsDetails(totals, identity) : renderStoredOvertimeDetails(analysis, daily, identity, employee) });
    });
}

function renderStage4StoredTotal(totals, metric) {
    const value = totals.display[metric];
    const aggregate = stage4AggregateDuration(value, totals.missingRows);
    aggregate.normalV2 = totals.normalV2;
    if (metric === 'seventh') aggregate.finalizedSeventh = totals.allFinalized;
    const rendered = stage4DurationHtml(aggregate, metric === 'actual' || metric === 'payable');
    return metric === 'payable' && value?.calculated ? renderCalculatedPayable(rendered, true) : rendered;
}

function storedStage4Absence(row, exact) {
    if (exact.absence !== null) return exact.absence;
    if (!exact.supported) return null;
    const calculated = row.search_v2_payable?.deductibleAbsenceSeconds;
    if (searchPayableSeconds(row, exact) !== null && Number.isSafeInteger(calculated) && calculated >= 0) return calculated;
    const payable = EmploymentReviewNumbers.payableResult(row);
    if (exact.result.coverage === 'CERTIFIED' && exact.actual > 0 && exact.payable !== null &&
        payable?.payableMinutes * 60 === exact.payable && row.ergani_pipeline?.cards_pending === false &&
        row.apousia_apologistika !== true && payable?.policyVersion === 'payable-absence:v2' &&
        payable.reducesPay === false && payable.deductibleAbsenceHours === 0 && payable.paidAbsenceHours > 0 &&
        Math.abs(payable.actualHours * 3600 - exact.actual) <= 18.001 &&
        Math.abs((payable.actualAbsenceHours - payable.paidAbsenceHours) * 3600) <= 18.001 &&
        Math.abs(payable.payableMinutes * 60 - exact.actual - payable.paidAbsenceHours * 3600) <= 1) return 0;
    if (row.payable_review_reason) return null;
    const storedPayable = exact.result.provenance?.payable;
    const matchingPayable = exact.payable !== null && exact.result.coverage === 'CERTIFIED' &&
        payable?.payableMinutes * 60 === exact.payable && payable?.actualMinutes * 60 === exact.actual;
    if (exact.result.provenance?.payableCorrection && storedPayable?.actualSeconds === exact.actual &&
        storedPayable.payableSeconds === exact.payable && payable?.payableMinutes * 60 === exact.payable &&
        storedPayable.reducesPay === payable.reducesPay && payable.actualAbsenceHours === 0 &&
        payable.deductibleAbsenceHours === 0 && Math.abs(payable.actualHours * 3600 - exact.actual) <= 18.001) return 0;
    const absence = reviewHoursAsSeconds(EmploymentReviewNumbers.dailyNumber(row, 'ores_apoysias_apologistika'));
    if (row.repo_apologistika === true && exact.result.coverage === 'CERTIFIED' && exact.result.dayRole === 'REST' &&
        exact.actual === 0 && exact.payable === 0 && absence === 0) return 0;
    return matchingPayable || row.is_locked === true || row.authoritative_source === 'FROZEN_FINALIZED' ? absence : null;
}

function reviewHoursAsSeconds(value) {
    return value !== null && Number.isFinite(value) && value >= 0 ? Math.round(value * 3600) : null;
}

function stage4PaidAbsenceNote(row, exact, deductibleSeconds) {
    if (deductibleSeconds !== 0) return '';
    const projected = row.search_v2_payable;
    const captured = EmploymentReviewNumbers.payableResult(row);
    const absence = searchPayableSeconds(row, exact) !== null && projected.reducesPay === false
        ? projected.absenceSeconds
        : captured?.policyVersion === 'payable-absence:v2' && captured.reducesPay === false &&
            (!exact || exact.payable === captured.payableMinutes * 60)
            ? reviewHoursAsSeconds(captured.paidAbsenceHours) : null;
    if (!Number.isSafeInteger(absence) || absence <= 0) return '';
    return `<small class="d-block text-nowrap">Απουσία ${EmploymentTimeReadProjection.display(absence)}<span class="visually-hidden"> χωρίς μείωση αποδοχών</span></small>`;
}

function addStage4AnalysisBreakdown(analysis, exact, coverageReason, noWork) {
    const intervals = exact?.intervals || [];
    const complete = noWork || (exact?.intervals && ['CERTIFIED', 'OUTSIDE'].includes(exact.result.coverage));
    const { sum, columns, pendingStatuses } = EmploymentTimeReadProjection;
    const additional = intervals.filter(interval => interval.category === 'ADDITIONAL');
    const overtime = intervals.filter(interval => interval.category === 'OVERTIME');
    const pending = overtime.filter(interval => pendingStatuses.includes(interval.legalStatus));
    const unclassifiedOvertime = intervals.filter(interval => interval.category === 'UNRESOLVED' &&
        interval.possibleCategories?.includes('OVERTIME'));
    const sixth = overtime.filter(interval => interval.overtimeOrigin === 'SIXTH_DAY_EXCESS');
    const seventh = overtime.filter(interval => ['SEVENTH_DAY', 'SEVENTH_DAY_EXCESS'].includes(interval.overtimeOrigin));
    const duration = spans => sum(spans.map(span => span.seconds));
    const missingBreakdown = coverageReason || 'Η κατανομή ανά χρονική ζώνη δεν τεκμηριώνεται.';

    for (const [variant] of stage4AnalysisVariants) {
        const additionalSeconds = duration(additional.filter(span => span.premiumVariant === variant));
        const uncertain = intervals.some(span => span.premiumVariant === variant && span.category === 'UNRESOLVED' &&
            span.possibleCategories?.includes('ADDITIONAL'));
        analysis[`additional_${variant}`] = stage4Duration(analysis.additional.seconds === 0 ? 0 :
            complete && !uncertain ? additionalSeconds : null, missingBreakdown, additionalSeconds || null);
        const pendingSeconds = duration(pending.filter(span => span.premiumVariant === variant));
        const knownPending = complete && !unclassifiedOvertime.some(span => span.premiumVariant === variant);
        analysis[`pending_${variant}`] = stage4Duration(knownPending ? pendingSeconds : null, missingBreakdown, pendingSeconds || null);
        for (const [prefix, spans] of [['sixthOvertime', sixth], ['seventhOvertime', seventh]]) {
            const seconds = duration(spans.filter(span => span.premiumVariant === variant));
            analysis[`${prefix}_${variant}`] = stage4Duration(complete ? seconds : null, missingBreakdown, seconds || null);
        }
    }
    analysis.pendingOvertimeTotal = stage4Duration(complete && !unclassifiedOvertime.length ? duration(pending) : null,
        missingBreakdown, duration(pending) || null);

    const legacyKnown = stage4AnalysisTotal(columns.filter(column => column.kind !== 'overwork')
        .map(column => analysis[column.field])).known;
    const overtimeSeconds = noWork ? 0 : complete ? exact.result.categories?.OVERTIME ?? null : null;
    analysis.overtimeTotal = stage4Duration(overtimeSeconds, analysis.classification?.reason || coverageReason ||
        'Το πλήρες σύνολο υπερωριών δεν τεκμηριώνεται.', exact ? duration(overtime) || null : legacyKnown || null);
}

function isFinalizedStage4Row(row) {
    return row.period_finalized === true ||
        (row.employment_loan_received === true && row.employment_loan_source_finalized === true);
}

function stage4DayValues(row, holidayHours) {
    const exact = storedStage4Time(row);
    const finalized = isFinalizedStage4Row(row);
    const result = exact?.result;
    const normalV2 = row.normal_v2_review === true;
    const receipt = normalV2 && row.employment_loan_received === true;
    const daily = field => reviewHoursAsSeconds(receipt ? EmploymentReviewNumbers.numberOrNull(row[field])
        : normalV2 ? null : EmploymentReviewNumbers.dailyNumber(row, field));
    const pending = Array.isArray(result?.pending) ? result.pending : [];
    const historicalReason = row.history_terms_unavailable === true
        ? stage4ReasonText.HISTORICAL_WORK_TERMS_UNVERIFIED : '';
    const coverageReason = !exact ? historicalReason : !exact.supported || !exact.intervals
        ? 'Το αποθηκευμένο αποτέλεσμα V2 δεν περιέχει επαληθεύσιμα διαστήματα.'
        : result.coverage !== 'CERTIFIED' ? stage4Reasons(pending.filter(code => !code.startsWith('PAYABLE')),
            'Δεν έχει πιστοποιηθεί πλήρως η ημερήσια κάλυψη.') : '';
    const possibleLeave = exact?.payable === null && exact.actual === 0 && result.coverage === 'CERTIFIED' &&
        (result.declaredSeconds > 0 || EmploymentReviewNumbers.numberOrNull(row.ores_ergasias) > 0) &&
        row.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE';
    const payableCode = row.search_v2_payable_reason || row.payable_review_reason || (possibleLeave ? 'PAYABLE_NO_WORK_REVIEW_REQUIRED' : '');
    const payableReason = stage4Reasons(payableCode ? [payableCode] :
        pending.filter(code => code.startsWith('PAYABLE') || code === 'HISTORICAL_WORK_TERMS_UNVERIFIED'),
        coverageReason || 'Δεν υπάρχει καταγεγραμμένη πληρωτέα διάρκεια για την ημέρα.');
    const absenceReason = stage4Reasons(pending.filter(code => code.startsWith('PAYABLE_ABSENCE')),
        exact?.payable === null ? payableReason : coverageReason ||
        'Δεν τεκμηριώθηκε η διάρκεια απουσίας προς μείωση αποδοχών.');
    const roleReason = !exact ? 'Δεν υπάρχει πιστοποιημένο αποτέλεσμα V2 για την ταξινόμηση της ημέρας.'
        : coverageReason || stage4Reasons((result.weeklySettlement?.reasons || []).filter(code =>
            code !== 'WEEKLY_EVIDENCE_INCOMPLETE' || result.dayRole === 'UNKNOWN'),
        'Δεν πιστοποιήθηκε ο χαρακτηρισμός έκτης ή έβδομης ημέρας.');
    const { columns, pendingStatuses } = EmploymentTimeReadProjection;
    const unresolved = (exact?.intervals || []).filter(interval => interval.category === 'UNRESOLVED');
    const pendingOvertime = (exact?.intervals || []).filter(interval => pendingStatuses.includes(interval.legalStatus));
    const analysis = Object.fromEntries(columns.map(column => {
        const { field, kind, variant, label } = column;
        const seconds = exact ? exact.byField[field] : daily(field);
        if (!exact) return [field, stage4Duration(seconds, historicalReason || `Δεν υπάρχει καταγεγραμμένη διάρκεια για «${label}».`)];
        const category = kind === 'overwork' ? 'OVERWORK' : 'OVERTIME';
        const unresolvedReasons = unresolved.filter(interval => interval.premiumVariant === variant &&
            interval.possibleCategories?.includes(category)).map(interval => interval.reason);
        const legalReasons = kind === 'overwork' ? [] : pendingOvertime.filter(interval => interval.premiumVariant === variant)
            .map(interval => interval.statusReason || interval.legalStatus);
        const reasons = [...unresolvedReasons, ...legalReasons];
        return [field, stage4Duration(reasons.length ? null : seconds, stage4Reasons(reasons, coverageReason ||
            `Δεν τεκμηριώθηκε η διάρκεια για «${label}».`),
        seconds > 0 ? seconds : exact.knownByField[field] > 0 ? exact.knownByField[field] : null)];
    }));
    analysis.additional = stage4Duration(exact ? exact.additional : daily('ores_prostheths_ergasias_apologistika'),
        stage4Reasons(unresolved.filter(interval => interval.possibleCategories?.includes('ADDITIONAL'))
            .map(interval => interval.reason), coverageReason || 'Δεν τεκμηριώθηκε η πρόσθετη εργασία.'),
        exact?.result.knownCategorySeconds?.ADDITIONAL > 0 ? exact.result.knownCategorySeconds.ADDITIONAL : null);
    if (exact) {
        analysis.classification = stage4Duration(exact.classification, coverageReason);
        if (exact.classification > 0) {
            analysis.classification.reason = stage4Reasons(unresolved.map(interval => interval.reason),
                'Εκκρεμεί η ταξινόμηση μέρους της πραγματικής εργασίας.');
        }
        analysis.legality = exact.legality > 0 ? stage4Duration(null,
            stage4Reasons(pendingOvertime.map(interval => interval.statusReason), 'Εκκρεμεί τεκμηρίωση της νομιμότητας της υπερωρίας.'),
            exact.legality) : stage4Duration(exact.legality, coverageReason);
    }
    const certified = exact?.intervals && result.coverage === 'CERTIFIED';
    const roles = ['REGULAR', 'REST', 'SIXTH', 'SEVENTH'];
    const knownDayRole = certified && roles.includes(result.dayRole);
    // A civil day may include parts of two workdays belonging to different roles.
    const allIntervalRolesKnown = certified && exact.intervals.length > 0 &&
        exact.intervals.every(interval => roles.includes(interval.dayRole));
    const documentedOutside = result?.coverage === 'OUTSIDE' && exact.actual === 0 && exact.intervals?.length === 0;
    const recordedNonWork = row.repo_apologistika === true ||
        ['ΑΔΕΙΑ', 'ΑΣΘΕΝΕΙΑ', 'ΑΠΟΥΣΙΑ'].includes(resolveStoredStage1DailyPresentation(row)?.text);
    const documentedNoWork = !exact && recordedNonWork &&
        (finalized || row.ergani_pipeline?.cards_pending === false &&
            (row.is_locked === true || row.ergani_pipeline?.calculation_pending === false)) &&
        daily('ores_pragmatikhs_ergasias_apologistika') === 0 && !hasAnyCardEvidence(row);
    const matchesCertifiedIntervals = certified &&
        EmploymentTimeReadProjection.sum(exact.intervals.map(interval => interval.seconds)) === exact.actual;
    const frozenLegacy = !exact && (receipt || finalized);
    const actual = frozenLegacy ? daily('ores_pragmatikhs_ergasias_apologistika')
        : documentedOutside || documentedNoWork ? 0 : matchesCertifiedIntervals ? exact.actual : null;
    const noWork = actual === 0 && !(result?.categories?.OVERTIME > 0) && !(result?.knownCategorySeconds?.OVERTIME > 0) &&
        !Object.values(analysis).some(value => value.seconds > 0 || value.known > 0);
    if (noWork && (!normalV2 || !receipt)) {
        for (const [field, value] of Object.entries(analysis)) {
            if (value.seconds === null) analysis[field] = stage4Duration(0, '');
        }
    }
    addStage4AnalysisBreakdown(analysis, exact, coverageReason, noWork && (!receipt || Boolean(exact)));
    // These values go through the same day, employee, week and period aggregators.
    for (const [field, seconds] of Object.entries(EmploymentTimeReadProjection.contractExcess?.(row) || {})) {
        analysis[field] = stage4Duration(seconds, 'Εκκρεμεί η τεκμηρίωση της υπέρβασης συμβατικού ωραρίου.');
    }


    const settlement = exact?.intervals && result.weeklySettlement;
    if (settlement?.status === 'PENDING' && typeof result.date === 'string' &&
        settlement.targetMonth > result.date.slice(0, 7) && (!normalV2 ||
            settlement.reasons?.length === 1 && settlement.reasons[0] === 'WEEKLY_EVIDENCE_INCOMPLETE' &&
            settlement.missingDates?.length && settlement.missingDates.every(date => date.slice(0, 7) === settlement.targetMonth))) {
        const reason = `Εκκρεμεί η εβδομαδιαία εκκαθάριση για την περίοδο ${settlement.targetMonth}.`;
        analysis.weeklySettlement = stage4Duration(null, reason);
    }

    const documentedLegacyRest = !exact && row.repo_apologistika === true && row.ergani_pipeline?.cards_pending === false &&
        daily('ores_pragmatikhs_ergasias_apologistika') === 0 && daily('ores_ergasias_apologistika') === 0 &&
        !hasAnyCardEvidence(row);
    const hasSeventhCategory = result?.categories && Object.hasOwn(result.categories, 'SEVENTH');
    const recordedSeventh = finalized
        ? reviewHoursAsSeconds(EmploymentReviewNumbers.classificationHours(row, 'seventh')) : null;
    const projectedSeventh = documentedOutside || documentedNoWork || documentedLegacyRest
        ? 0 : certified && (hasSeventhCategory || knownDayRole) ? exact.seventh : allIntervalRolesKnown
            ? EmploymentTimeReadProjection.sum(exact.intervals.filter(interval => interval.dayRole === 'SEVENTH')
                .map(interval => interval.seconds)) : null;
    const seventh = normalV2 ? exact ? projectedSeventh : receipt ? recordedSeventh : null
        : frozenLegacy ? recordedSeventh ?? 0 : projectedSeventh ?? recordedSeventh ?? (finalized ? 0 : null);
    const recordedSixth = frozenLegacy ? daily('sixth_day_hours') : null;
    const sixth = recordedSixth ?? (documentedOutside || documentedNoWork || documentedLegacyRest ? 0 : certified ? exact.sixth : null);
    const holiday = documentedOutside ? 0 : exact?.holiday;
    const calculatedPayable = normalV2 ? null : searchPayableSeconds(row, exact);
    const display = {
        actual: stage4Duration(actual, coverageReason || 'Δεν βρέθηκε καταγεγραμμένη διάρκεια πραγματικής εργασίας.'),
        payable: { ...stage4Duration(exact ? exact.payable ?? calculatedPayable :
            (normalV2 ? daily('ores_ergasias_apologistika') : reviewHoursAsSeconds(effectiveWorkHoursValue(row))) ?? calculatedPayable,
            payableReason), calculated: calculatedPayable !== null },
        absence: stage4Duration(exact ? normalV2 ? exact.absence : storedStage4Absence(row, exact) : daily('ores_apoysias_apologistika'), absenceReason),
        night: stage4Duration(exact ? exact.night : daily('ores_nyxtas_apologistika'),
            coverageReason || 'Δεν υπάρχει καταγεγραμμένη διάρκεια νυχτερινής εργασίας.'),
        holiday: stage4Duration(exact ? holiday : normalV2 ? daily('ores_argion_ergasia_apologistika')
            : reviewHoursAsSeconds(holidayHours),
            coverageReason || 'Δεν υπάρχει καταγεγραμμένη διάρκεια εργασίας Κυριακής ή αργίας.'),
        sixth: stage4Duration(sixth, roleReason),
        seventh: { ...stage4Duration(seventh, roleReason), finalizedSeventh: finalized }
    };
    if (normalV2) Object.values(display).forEach(value => { value.normalV2 = true; });
    return { exact, analysis, display };
}

function createEmptyTotals() {
    return { display: {}, analysis: {}, weeks: new Map(), months: new Map(), missingRows: 0 };
}

function addRowToTotals(totals, row, holidayLikeDateSet, values = stage4DayValues(row, calculateHolidayDisplayHours(row, holidayLikeDateSet))) {
    totals.allFinalized = totals.allFinalized !== false && isFinalizedStage4Row(row);
    if (row.normal_v2_review) totals.normalV2 = true;
    addStage4Values(totals.display, values.display);
    addStage4Values(totals.analysis, values.analysis);
    const date = stage1DateKey(row.hmeromhnia);
    if (!date) return;
    for (const [map, key] of [[totals.weeks, EmploymentTimeReadProjection.weekStart(date)], [totals.months, date.slice(0, 7)]]) {
        if (!map.has(key)) map.set(key, {});
        addStage4Values(map.get(key), values.analysis);
    }
}

function addStage4Values(totals, values) {
    for (const [field, value] of Object.entries(values)) {
        const total = totals[field] ||= { seconds: 0, known: 0, reasons: new Set() };
        if (value.calculated) total.calculated = true;
        if (value.reason) total.reasons.add(value.reason);
        const seconds = value.seconds ?? value.known;
        if (seconds === null) continue;
        total.known++;
        total.seconds += seconds;
    }
}

function appendEmployeeTotalsRow(tbody, totals, groupId, employee) {
    const tr = document.createElement('tr');
    tr.classList.add('employee-subtotal-row');
    tr.classList.add('d-none');
    tr.dataset.groupId = groupId;

    tr.innerHTML = `
        <td colspan="6" class="fw-bold text-end">
            Σύνολα εργαζομένου
        </td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'actual')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'payable')}</td>
        <td class="fw-bold ${totals.display.absence.seconds > 0 ? 'cell-apoysia cell-apoysia-total' : 'cell-apoysia-total'}">
            ${renderStage4StoredTotal(totals, 'absence')}
        </td>        
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'night')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'holiday')}</td>
        <td class="fw-bold text-center">${renderStage4AnalysisButton('Ανάλυση συνόλων εργαζομένου')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'sixth')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'seventh')}</td>
    `;

    bindStage4OvertimeDetails(tr, null, null, totals, employee);
    tbody.appendChild(tr);
}

function buildDeviationsByKodikos(deviations = []) {
    const map = new Map();

    deviations.forEach((dev) => {
        const kodikos = String(dev.kodikos || '').trim();
        if (!kodikos) return;
        if (!map.has(kodikos)) map.set(kodikos, []);
        map.get(kodikos).push(dev);
    });

    return map;
}

function employmentTypeLabel(value) {
    const v = String(value ?? '').trim();

    switch (v) {
        case '0':
            return 'Πλήρης';
        case '1':
            return 'Μερική';
        case '2':
            return 'Εκ περιτροπής / Μερική';
        default:
            return v || '-';
    }
}

function renderDeviationProfileCell(dev) {
    const effectiveRepo =
        dev.effective_expected_repo ??
        dev.expected_repo ??
        '';
    const weeklyWorkdays = Number(dev.effective_weekly_workdays || 0);
    const effectiveType = employmentTypeLabel(dev.effective_typos_apasxolhshs);
    const effectiveDate = dev.effective_profile_date ? formatDate(dev.effective_profile_date) : '';
    const hasReadableEmploymentType =
        effectiveType && effectiveType !== '-' && !/^\d+$/.test(String(effectiveType));

    if (!dev.profile_changed_inside_week) {
        return `
            ${hasReadableEmploymentType ? `<div>${escapeHtml(effectiveType)}</div>` : ''}
            ${weeklyWorkdays ? `<small class="text-muted d-block">Συμβατικές ημέρες εργασίας: ${escapeHtml(weeklyWorkdays)}</small>` : ''}
            <small class="text-muted">Αναμενόμενες ημέρες μη εργασίας: ${escapeHtml(effectiveRepo)}</small>
        `;
    }

    return `
        <div class="fw-bold text-warning-emphasis">Τελικό προφίλ εβδομάδας</div>
        ${hasReadableEmploymentType ? `<div>${escapeHtml(effectiveType)}</div>` : ''}
        ${weeklyWorkdays ? `<div>${escapeHtml(weeklyWorkdays)} συμβατικές ημέρες εργασίας</div>` : ''}
        <div>${escapeHtml(effectiveRepo)} αναμενόμενες ημέρες μη εργασίας</div>
        ${
            effectiveDate
                ? `<small class="text-muted">Ισχύει από: ${escapeHtml(effectiveDate)}</small>`
                : ''
        }
    `;
}

function renderDeviationNoteCell(dev) {
    if (dev.status === 'OPEN_WEEK_PENDING_COMPLETION') {
        return '';
    }

    if (dev.is_legacy_policy === true) {
        const legacyHumanNote = dev.note && !looksLikeInternalReviewCode(dev.note)
            ? String(dev.note)
            : '';
        return '<span class="badge text-bg-secondary">Ιστορική εγγραφή παλιάς πολιτικής</span>' +
            (legacyHumanNote
                ? `<div class="small mt-1">${escapeHtml(legacyHumanNote)}</div>`
                : '');
    }

    const lifecycleAnalysis = weeklyLifecyclePayloadForDeviation(dev)
        ?.lifecycle_projection?.stages?.stage4?.final_weekly_analysis || {};
    const status = String(
        lifecycleAnalysis.status || dev.sixth_seventh_day_status || dev.status || ''
    ).trim();
    if (status === 'NOT_APPLICABLE') {
        return '<div>Δεν εφαρμόζεται έλεγχος 6ης/7ης ημέρας για τη συγκεκριμένη εβδομάδα.</div>';
    }

    const lifecycleReasons = Array.isArray(lifecycleAnalysis.reasons)
        ? lifecycleAnalysis.reasons : [];
    const reasons = lifecycleReasons.length > 0
        ? lifecycleReasons
        : [...new Set([
            ...(Array.isArray(dev.sixth_seventh_day_reasons)
                ? dev.sixth_seventh_day_reasons : []),
            ...(Array.isArray(dev.canonical_reasons) ? dev.canonical_reasons : []),
            ...(Array.isArray(dev.repo_transfer_reasons) ? dev.repo_transfer_reasons : [])
        ])];
    if (status === 'NEEDS_HR_DECISION') {
        const stage4ReasonLabels = {
            CARD_VERIFICATION_PENDING:
                'Δεν υπάρχουν ακόμη επαρκή στοιχεία κάρτας για ασφαλή ολοκλήρωση του εβδομαδιαίου ελέγχου.',
            MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE:
                'Δεν έχει οριστεί έγκυρο ποσοστό προσαύξησης για την 6η ημέρα.',
            CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC:
                'Δεν μπορεί να προσδιοριστεί με ασφάλεια ποιες ημέρες αποτελούν τις ημέρες ανάπαυσης.'
        };
        const hasSixthSeventhReasons = Array.isArray(dev.sixth_seventh_day_reasons) &&
            dev.sixth_seventh_day_reasons.length > 0;
        const messages = reasons.map((reason) =>
            (lifecycleReasons.length > 0 || hasSixthSeventhReasons
                ? stage4ReasonLabels[reason] : null) ||
                reviewHrReasonLabel(reason)
        ).filter(Boolean);
        const renderedReasons = renderReviewHrReasonList([...new Set(messages)]) ||
            `<div>${escapeHtml(reviewHrUnknownReasonLabel)}</div>`;
        const humanNote = dev.note && !looksLikeInternalReviewCode(dev.note)
            ? `<div class="small mt-1">${escapeHtml(dev.note)}</div>` : '';
        return renderedReasons + humanNote;
    }

    const sixthDay = lifecycleAnalysis.sixthDay || {};
    const seventhDay = lifecycleAnalysis.seventhDay || {};
    const sixthDayDate = sixthDay.hmeromhnia || dev.sixth_day_date;
    const seventhDayDate = seventhDay.hmeromhnia || dev.seventh_day_date;
    const premiumRate = sixthDay.premiumRate ?? dev.sixth_day_premium_rate;
    const illegalOvertimeHours = seventhDay.illegalOvertimeHours ??
        dev.seventh_day_illegal_overtime_hours;
    const warnings = new Set([
        ...(Array.isArray(lifecycleAnalysis.warnings) ? lifecycleAnalysis.warnings : []),
        ...(Array.isArray(dev.sixth_seventh_day_warnings)
            ? dev.sixth_seventh_day_warnings : [])
    ]);
    const lines = [];

    if (sixthDayDate) {
        lines.push(`<div><strong>6η ημέρα εργασίας:</strong> ${escapeHtml(
            formatDate(sixthDayDate).replace(/\s+/g, ' ')
        )}.</div>`);
        if (premiumRate !== null && premiumRate !== undefined &&
            Number.isFinite(Number(premiumRate))) {
            const rate = String(Number(premiumRate)).replace('.', ',');
            lines.push(Number(premiumRate) === 0
                ? `<div>Προσαύξηση 6ης ημέρας: ${escapeHtml(rate)}% λόγω ειδικής κατηγορίας.</div>`
                : `<div>Προσαύξηση 6ης ημέρας: ${escapeHtml(rate)}%.</div>`);
        }
        if (warnings.has('SIXTH_DAY_DAILY_HOURS_EXCEED_EIGHT') ||
            reasons.includes('SIXTH_DAY_DAILY_HOURS_EXCEED_EIGHT')) {
            lines.push('<div class="text-warning-emphasis">Η εργασία της 6ης ημέρας υπερβαίνει τις 8 ώρες.</div>');
        }
    }

    if (seventhDayDate) {
        lines.push(`<div class="text-danger"><strong>7η ημέρα εργασίας:</strong> ${escapeHtml(
            formatDate(seventhDayDate).replace(/\s+/g, ' ')
        )}.</div>`);
        lines.push('<div class="text-danger fw-bold">Εργασία σε ημέρα ανάπαυσης — σοβαρή παράβαση.</div>');
        if (Number.isFinite(Number(illegalOvertimeHours))) {
            lines.push(`<div class="text-danger">Παράνομη υπερωρία: ${escapeHtml(
                Number(illegalOvertimeHours).toFixed(2).replace('.', ',')
            )} ώρες.</div>`);
        }
    }

    const actualWorkdays = Number(dev.actual_workdays);
    const contractualWorkdays = Number(
        dev.effective_weekly_workdays ?? dev.contractual_workdays
    );
    if (!sixthDayDate && !seventhDayDate && Number.isFinite(actualWorkdays) &&
        Number.isFinite(contractualWorkdays) && actualWorkdays <= contractualWorkdays) {
        const nonWorkDays = resolveFinalWeeklyNonWorkDays(dev);
        return `<div>Η εβδομάδα ολοκληρώθηκε με ${escapeHtml(actualWorkdays)} ημέρες εργασίας και ${escapeHtml(nonWorkDays)} ημέρες ανάπαυσης / μη εργασίας.</div>` +
            '<div>Δεν προκύπτει 6η ή 7η ημέρα εργασίας.</div>';
    }

    return lines.join('');
}

function hasProfileChangeDeviation(deviations = []) {
    return (
        Array.isArray(deviations) &&
        deviations.some((dev) => dev.profile_changed_inside_week === true)
    );
}

function hasAdeiaSuggestion(row) {
    return [
        possibleLeavePresentationStates.DERIVED,
        possibleLeavePresentationStates.PERSISTED,
        possibleLeavePresentationStates.LEGACY
    ].includes(resolvePossibleLeavePresentationState(row));
}

function hasAdeiaSuggestionInRows(rows = []) {
    return Array.isArray(rows) && rows.some((row) => hasAdeiaSuggestion(row));
}

function weeklyLifecyclePayloadForDeviation(
    dev = {},
    lifecyclePayloads = currentCanonicalLifecyclePayloads.length
        ? currentCanonicalLifecyclePayloads : [...weeklyHrStage1Payloads.values()]
) {
    const employeeKodikos = String(dev.kodikos || dev.employee_kodikos || '').trim();
    const weekStart = stage1DateKey(dev.week_apo || dev.weekStart);
    const weekEnd = stage1DateKey(dev.week_eos || dev.weekEnd);
    return lifecyclePayloads.find((payload) => {
        const scope = payload?.scope || {};
        return String(scope.employee_kodikos || '').trim() === employeeKodikos &&
            stage1DateKey(scope.week_start) === weekStart &&
            (!weekEnd || stage1DateKey(scope.week_end) === weekEnd);
    }) || null;
}

function weeklyAnalysisPresentationStatusForDeviation(dev = {}, lifecyclePayloads) {
    const projection = weeklyLifecyclePayloadForDeviation(dev, lifecyclePayloads)
        ?.lifecycle_projection;
    return projection?.weekly_analysis_presentation_status ||
        projection?.stages?.stage4?.analysis_presentation_status || '';
}

function renderWeeklyAnalysisProvisionalWarning(
    deviations = [],
    lifecyclePayloads = currentCanonicalLifecyclePayloads.length
        ? currentCanonicalLifecyclePayloads : [...weeklyHrStage1Payloads.values()]
) {
    const provisional = (Array.isArray(deviations) ? deviations : []).some((dev) =>
        weeklyAnalysisPresentationStatusForDeviation(dev, lifecyclePayloads) === 'PROVISIONAL');
    return provisional
        ? `<div class="alert alert-warning py-2 mb-2 weekly-analysis-provisional">
            <strong>ΠΡΟΕΠΙΣΚΟΠΗΣΗ</strong><br>
            Το εβδομαδιαίο αποτέλεσμα μπορεί να αλλάξει μέχρι να ολοκληρωθούν τα προηγούμενα στάδια ελέγχου.
        </div>`
        : '';
}


function resolveFinalWeeklyNonWorkDays(dev = {}, lifecyclePayloads) {
    const actualWorkdays = Number(dev.actual_workdays);
    if (dev.actual_workdays !== null && dev.actual_workdays !== undefined &&
        dev.actual_workdays !== '' && Number.isFinite(actualWorkdays)) {
        return Math.max(0, Math.min(7, 7 - actualWorkdays));
    }

    const payload = weeklyLifecyclePayloadForDeviation(dev, lifecyclePayloads);
    const stage2Items = payload?.lifecycle_projection?.stages?.stage3
        ?.stage2_automatic_resolution_items || [];
    const resolvedDates = new Set((dev.resolved_repo_identities || [])
        .map((item) => stage1DateKey(item?.date || item?.hmeromhnia || item))
        .filter(Boolean));
    const additionalResolvedDays = stage2Items.filter((item) =>
        ['NON_WORK', 'REST_REPO'].includes(item?.classification) &&
        !resolvedDates.has(stage1DateKey(item.date))).length;
    const currentResolved = Number(dev.resolved_repo ?? dev.actual_repo);
    return Number.isFinite(currentResolved)
        ? Math.max(0, Math.min(7, currentResolved + additionalResolvedDays))
        : '-';
}

function renderWeeklyEmploymentStatus(dev = {}) {
    return employmentTypeLabel(dev.effective_typos_apasxolhshs);
}

function isResolvedWeeklySelectionAmbiguity(
    dev = {},
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()]
) {
    const employeeKodikos = String(dev.kodikos || dev.employee_kodikos || '').trim();
    const weekStart = stage1DateKey(dev.week_apo || dev.weekStart);
    const weekEnd = stage1DateKey(dev.week_eos || dev.weekEnd);
    if (!employeeKodikos || !weekStart) return false;

    return weeklyLifecyclePayloadForDeviation(dev, lifecyclePayloads)
        ?.lifecycle_projection?.requires_hr_action === false;
}

function isHrVisibleDeviation(deviation = {}) {
    const stage4 = weeklyLifecyclePayloadForDeviation(deviation)
        ?.lifecycle_projection?.stages?.stage4;
    return stage4?.business_status === 'BLOCKED' ||
        !['OPEN_WEEK_PENDING_COMPLETION', 'DEFERRED_TO_NEXT_PERIOD'].includes(
            String(deviation.status || '').trim());
}

function renderStage4StatusCell(dev = {}) {
    const stage4 = weeklyLifecyclePayloadForDeviation(dev)
        ?.lifecycle_projection?.stages?.stage4;
    if (stage4?.business_status !== 'BLOCKED') return '';

    const reasons = [...new Set([
        ...(Array.isArray(stage4.blockers) ? stage4.blockers : []),
        ...(Array.isArray(stage4.pending_reasons) ? stage4.pending_reasons : []),
        ...(Array.isArray(stage4.final_weekly_analysis?.reasons)
            ? stage4.final_weekly_analysis.reasons : [])
    ].map((reason) => String(reason || '').trim()).filter(Boolean))];
    const messages = [...new Set(reasons.map(reviewHrReasonLabel).filter(Boolean))];

    const explanation = messages[0] || 'Ελέγξτε τα στοιχεία της εβδομάδας.';
    return '<span class="badge text-bg-danger">ΜΠΛΟΚΑΡΙΣΜΕΝΟ</span>' +
        `<div class="small text-danger-emphasis mt-1">${escapeHtml(explanation)}</div>`;
}

function renderStage4ClassificationPill(text = '', row = {}) {
    const stored = resolveStoredStage1DailyPresentation(row);
    text = ['ΑΣΘΕΝΕΙΑ', 'ΑΔΕΙΑ', 'ΑΠΟΥΣΙΑ'].includes(stored?.text) ? stored.text : AccountingControlResult(row).text;
    if (!text) return '';
    const palette = {
        'ΑΠΟΥΣΙΑ': 'absence', 'ΑΔΕΙΑ': 'leave', 'ΑΣΘΕΝΕΙΑ': 'sickness',
        'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ': 'repo'
    };
    const kind = palette[String(text).trim()];
    return kind
        ? `<span class="stage4-classification-pill stage4-classification-${kind}">${escapeHtml(text)}</span>`
        : text;
}

function renderStage4SixthDayValue(dev = {}) {
    const analysis = weeklyLifecyclePayloadForDeviation(dev)
        ?.lifecycle_projection?.stages?.stage4?.final_weekly_analysis;
    if (!analysis?.sixthDayIdentity && Number(dev.sixth_day_count || 0) === 0) {
        return escapeHtml(dev.sixth_day_count ?? 0);
    }
    const rate = analysis?.sixthDay?.premiumRate ?? dev.sixth_day_premium_rate;
    const validRate = rate !== null && rate !== undefined && String(rate).trim() !== '' &&
        Number.isFinite(Number(rate));
    const label = validRate ? `${String(Number(rate)).replace('.', ',')}%` : 'ποσοστό εκκρεμεί';
    return validRate
        ? `<span class="stage4-sixth-day-pill stage4-sixth-day-badge">6η ημέρα · ${escapeHtml(label)}</span>`
        : '<span class="badge text-bg-danger stage4-sixth-day-badge stage4-sixth-day-rate-missing">' +
            '<span>6η ημέρα · </span><span>ποσοστό εκκρεμεί</span></span>';
}

function renderStage4SeventhDayValue(dev = {}) {
    const value = renderWeeklySeventhDayValue(dev);
    if (!Number(value)) return escapeHtml(value);
    const seventh = weeklyLifecyclePayloadForDeviation(dev)
        ?.lifecycle_projection?.stages?.stage4?.final_weekly_analysis?.seventhDay;
    const date = stage1DateKey(seventh?.hmeromhnia || dev.seventh_day_date);
    const v2Row = date && currentReviewRows.find(row => String(row.kodikos) === String(dev.kodikos) &&
        (!dev.ypokatasthma || String(row.ypokatasthma) === String(dev.ypokatasthma)) && stage1DateKey(row.hmeromhnia) === date);
    const v2 = v2Row && storedStage4Time(v2Row);
    if (v2?.result.coverage === 'CERTIFIED' && v2.intervals?.some(part => part.category === 'SEVENTH')) {
        return '<span class="stage4-sixth-day-pill">7η ημέρα</span>';
    }
    const illegal = seventh?.severity === 'SERIOUS_VIOLATION' ||
        seventh?.classification === 'SEVENTH_DAY_ILLEGAL_OVERTIME' ||
        dev.seventh_day_severity === 'SERIOUS_VIOLATION';
    return illegal
        ? '<span class="badge text-bg-danger stage4-seventh-day-badge">7η ημέρα · ΠΑΡΑΝΟΜΗ</span>'
        : '<span class="stage4-sixth-day-pill">7η ημέρα</span>';
}

function hasAdeiaSuggestion(row) {
    return [
        possibleLeavePresentationStates.DERIVED,
        possibleLeavePresentationStates.PERSISTED,
        possibleLeavePresentationStates.LEGACY
    ].includes(resolvePossibleLeavePresentationState(row));
}


function appendEmployeeDeviationRows(tbody, deviations, groupId) {
    const visibleDeviations = Array.isArray(deviations)
        ? deviations.filter(isHrVisibleDeviation)
        : [];
    if (visibleDeviations.length === 0) return;

    const wrapperTr = document.createElement('tr');
    wrapperTr.classList.add('employee-deviation-row');
    wrapperTr.hidden = true;
    if (visibleDeviations.some((dev) => weeklyLifecyclePayloadForDeviation(dev)
        ?.lifecycle_projection?.stages?.stage4?.business_status === 'BLOCKED')) {
        wrapperTr.classList.add('stage4-weekly-blocked');
    }
    wrapperTr.classList.add('d-none');
    wrapperTr.dataset.groupId = groupId;

    const rowsHtml = visibleDeviations
        .map(
            (dev) => `
                <tr
                    class="${
                        dev.is_legacy_policy === true
                            ? 'table-secondary'
                            : dev.status === 'OPEN_WEEK_PENDING_COMPLETION'
                              ? 'table-info'
                              : dev.profile_changed_inside_week
                                ? 'table-warning'
                                : ''
                    }"
                    data-week-policy="${dev.is_legacy_policy === true ? 'LEGACY' : 'MONDAY_SUNDAY'}"
                    data-employee-kodikos="${escapeHtml(dev.kodikos || '')}"
                    data-week-start="${escapeHtml(String(dev.week_apo || dev.weekStart || '').slice(0, 10))}"
                    data-week-end="${escapeHtml(String(dev.week_eos || dev.weekEnd || '').slice(0, 10))}"
                >
                    <td class="stage4-week-start"><span class="stage4-week-code">${escapeHtml(dev.kodikos || '')}</span>${formatDate(dev.week_apo || dev.weekStart)}</td>
                    <td>${formatDate(dev.week_eos || dev.weekEnd)}</td>
                    <td>${escapeHtml(renderWeeklyEmploymentStatus(dev))}</td>
                    <td class="text-end">${escapeHtml(dev.effective_weekly_workdays ?? '-')}</td>
                    <td class="text-end">${escapeHtml(dev.effective_expected_repo ?? dev.expected_repo ?? '-')}</td>
                    <td class="text-end">${escapeHtml(dev.actual_workdays ?? '-')}</td>
                    <td class="text-end fw-bold">${escapeHtml(resolveFinalWeeklyNonWorkDays(dev))}</td>
                    <td class="text-end">${renderStage4SixthDayValue(dev)}</td>
                    <td class="text-end">${renderStage4SeventhDayValue(dev)}</td>
                    <td class="weekly-deviation-comment" ${employmentReviewGuidanceAttributes(weeklyLifecyclePayloadForDeviation(dev), 'STAGE4', null, true)}>${employmentReviewGuidanceInfo(employmentReviewGuidanceAttributes(weeklyLifecyclePayloadForDeviation(dev), 'STAGE4', null, true))}${renderStage4StatusCell(dev)}${renderDeviationNoteCell(dev)}${dev.status === 'NEEDS_HR_DECISION' && dev.requires_new_hr_decision !== false && canRecordCanonicalEmploymentDecision()
                        ? `<div class="mt-2">${Number(dev.canonical_identical_group_count || 0) > 1
                            ? `<div class="small fw-semibold mb-1">${escapeHtml(dev.canonical_identical_group_count)} όμοιες περιπτώσεις</div>` : ''}<button type="button" class="btn btn-sm canonical-decision-open employment-review-action-btn employment-review-action-primary"
                            data-employee-kodikos="${escapeHtml(dev.kodikos || '')}"
                            data-ypokatasthma="${escapeHtml(dev.ypokatasthma || '')}"
                            data-identical-group-count="${escapeHtml(dev.canonical_identical_group_count || 1)}"
                            data-identical-group-key="${escapeHtml(dev.canonical_identical_group_key || '')}"
                            data-week-start="${escapeHtml(String(dev.week_apo || dev.weekStart || '').slice(0, 10))}">${Number(dev.canonical_identical_group_count || 0) > 1 ? 'Απόφαση για την ομάδα' : 'Καταγραφή απόφασης'}</button></div>`
                        : ''}</td>
                </tr>
            `
        )
        .join('');

    wrapperTr.innerHTML = `
        <td colspan="14" class="p-2">
            <div class="fw-bold weekly-deviation-section-title">
                Εβδομαδιαίος έλεγχος εργασίας και ανάπαυσης
                <span class="badge text-bg-light border ms-1">Εβδομάδα Δευτέρα–Κυριακή</span>
            </div>
            ${renderWeeklyAnalysisProvisionalWarning(visibleDeviations)}
            <div class="weekly-deviation-table-shell">
                <table class="table table-sm table-bordered mb-0 bg-white weekly-deviation-table">
                    <colgroup>
                        <col span="2" class="weekly-deviation-date-column">
                        <col class="weekly-deviation-employment-type-column">
                        <col span="6" class="weekly-deviation-number-column">
                        <col class="weekly-deviation-comment-column">
                    </colgroup>
                    <thead class="table-light">
                        <tr>
                            <th>Από</th>
                            <th>Έως</th>
                            <th>Καθεστώς</th>
                            <th class="text-end">Συμβατικές ημέρες εργασίας</th>
                            <th class="text-end">Αναμενόμενες ημέρες ανάπαυσης / μη εργασίας</th>
                            <th class="text-end">Πραγματικές ημέρες εργασίας</th>
                            <th class="text-end">Τελικές ημέρες ανάπαυσης / μη εργασίας</th>
                            <th class="text-end">6η ημέρα</th>
                            <th class="text-end">7η ημέρα / παράβαση</th>
                            <th class="weekly-deviation-comment">Σχόλιο</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        </td>
    `;

    tbody.appendChild(wrapperTr);
    wrapperTr.querySelectorAll('.canonical-decision-open').forEach((button) => {
        button.addEventListener('click', () => openCanonicalDecisionPanel(button.dataset));
    });
}

const canonicalApplicabilityLabels = {
    APPLICABLE: 'Ενεργή απόφαση',
    STALE: 'Η απόφαση χρειάζεται επανέλεγχο επειδή άλλαξαν τα δεδομένα',
    CONFLICT: 'Υπάρχουν αντικρουόμενες αποφάσεις — απαιτείται έλεγχος',
    NOT_FOUND: 'Δεν υπάρχει ενεργή απόφαση'
};

const canonicalStatusLabels = {
    NEEDS_HR_DECISION: 'Απαιτείται απόφαση',
    READY: 'Ολοκληρωμένο',
    NOT_APPLICABLE: 'Δεν εφαρμόζεται'
};

const canonicalReasonLabels = {
    ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION:
        'Υπάρχει ορφανό χτύπημα κάρτας που πρέπει να επιλυθεί πριν συνεχιστεί ο έλεγχος.',
    SUSPICIOUS_SHORT_CARD_INTERVAL_REQUIRES_HR_DECISION:
        'Υπάρχει ύποπτα μικρό διάστημα κάρτας και απαιτείται έλεγχος της πραγματικής ημέρας.',
    PROFILE_CHANGED_INSIDE_WEEK: 'Αλλαγή όρων εργασίας μέσα στην εβδομάδα',
    CARD_VERIFICATION_PENDING: 'Εκκρεμεί επιβεβαίωση των στοιχείων της κάρτας εργασίας.',
    CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC:
        'Δεν μπορούν να προσδιοριστούν με βεβαιότητα οι ημέρες ανάπαυσης/ρεπό της εβδομάδας και απαιτείται έλεγχος.',
    WORKED_DECLARED_REPO_DAYS_REQUIRE_HR_CLASSIFICATION:
        'Δύο προδηλωμένες ημέρες ανάπαυσης έχουν πραγματική εργασία. Απαιτείται ταξινόμηση 6ης/7ης ημέρας.',
    CANONICAL_DECISION_STALE:
        'Η προηγούμενη απόφαση χρειάζεται επανέλεγχο επειδή άλλαξαν τα δεδομένα',
    CANONICAL_DECISION_CONFLICT: 'Υπάρχουν αντικρουόμενες αποφάσεις',
    CANONICAL_DECISION_OUTCOME_NOT_CONSUMABLE:
        'Η συγκεκριμένη απόφαση δεν μπορεί να εφαρμοστεί στον υπολογισμό',
    CANONICAL_DECISION_PROFILE_REFERENCE_INVALID:
        'Το επιλεγμένο προφίλ εργασίας δεν είναι πλέον έγκυρο',
    CANONICAL_DECISION_APPLIED_TRANSFER_CONFLICT:
        'Η απόφαση συγκρούεται με ήδη εφαρμοσμένη μεταφορά ρεπό',
    CANONICAL_DECISION_CLASSIFICATION_INVALID:
        'Η επιλεγμένη ταξινόμηση ημερών δεν είναι συμβατή με την εβδομάδα',
    CANONICAL_DECISION_REPO_IDENTITIES_INVALID:
        'Οι επιλεγμένες ημέρες ανάπαυσης/ρεπό δεν είναι συμβατές με την εβδομάδα',
    INVALID_OR_INCOMPLETE_MONDAY_SUNDAY_WEEK:
        'Η εβδομάδα δεν περιέχει πλήρη στοιχεία από Δευτέρα έως Κυριακή',
    FULL_DAY_LEAVE_WITH_CARD_WORK_REQUIRES_HR_DECISION:
        'Υπάρχει εργασία με κάρτα σε ημέρα πλήρους άδειας',
    SIXTH_DAY_CANDIDATE_NOT_DETERMINISTIC:
        'Δεν μπορεί να προσδιοριστεί με βεβαιότητα η 6η ημέρα',
    MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE:
        'Λείπει ή δεν είναι έγκυρο το ποσοστό προσαύξησης 6ης ημέρας',
    ZERO_SIXTH_DAY_PREMIUM_RATE_WITHOUT_EXEMPTION:
        'Το ποσοστό προσαύξησης 6ης ημέρας είναι μηδενικό χωρίς καταχωρημένη εξαίρεση',
    CATEGORY_REPO_CONFLICT:
        'Η κατηγορία ημέρας δεν συμφωνεί με την ένδειξη ημέρας ανάπαυσης/ρεπό',
    INVALID_DECLARED_HOURS: 'Οι δηλωμένες ώρες δεν είναι έγκυρες',
    INVALID_CARD_HOURS: 'Οι ώρες κάρτας δεν είναι έγκυρες',
    INVALID_EXPLICIT_HOURLY_LEAVE_HOURS: 'Οι ώρες ωριαίας άδειας δεν είναι έγκυρες',
    EXPLICIT_HOURLY_LEAVE_EXCEEDS_DECLARED_BALANCE:
        'Οι ώρες ωριαίας άδειας υπερβαίνουν το διαθέσιμο δηλωμένο υπόλοιπο',
    UNSUPPORTED_DAILY_CATEGORY: 'Η κατηγορία ημέρας δεν υποστηρίζεται για αυτόματο υπολογισμό'
};

const canonicalDecisionTypeLabels = {
    PROFILE_CHANGED_INSIDE_WEEK: 'Επιλογή προφίλ εργασίας',
    CARD_VERIFICATION_PENDING: 'Τεκμηρίωση στοιχείων κάρτας',
    CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC: 'Επιλογή ημερών ανάπαυσης/ρεπό',
    CLASSIFICATION_BY_DATE: 'Ταξινόμηση ημερών'
};

const canonicalProfileSourceLabels = {
    CURRENT_EMPLOYEE: 'Τρέχον προφίλ εργαζομένου',
    ERG_AKTUAL: 'Τρέχον προφίλ εργαζομένου',
    ISTORIKO: 'Ιστορικό προφίλ εργασίας'
};

const canonicalActorRoleLabels = {
    A: 'Διαχειριστής',
    S: 'Επόπτης',
    HR: 'Υπεύθυνος Ανθρώπινου Δυναμικού'
};

function canonicalStatusLabel(value) {
    return canonicalStatusLabels[String(value || '').trim()] || 'Απαιτείται έλεγχος';
}

function canonicalReasonLabel(value) {
    return reviewHrReasonLabel(value);
}

function canonicalDecisionTypeLabel(value) {
    return canonicalDecisionTypeLabels[String(value || '').trim()] || 'Απόφαση εβδομαδιαίου ελέγχου';
}

function canonicalDecisionRequestId() {
    if (window.crypto?.randomUUID) return `canonical:${window.crypto.randomUUID()}`;
    return `canonical:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

function canonicalDecisionParams(scope) {
    return new URLSearchParams({
        employee_kodikos: scope.employeeKodikos || scope.employee_kodikos || '',
        ypokatasthma: scope.ypokatasthma || '',
        week_start: scope.weekStart || scope.week_start || ''
    });
}

function renderCanonicalDecisionHistory(records = []) {
    if (!records.length) return '<div class="text-muted small">Δεν υπάρχει ιστορικό αποφάσεων.</div>';
    return `<div class="table-responsive"><table class="table table-sm table-bordered">
        <thead><tr><th>Ημερομηνία</th><th>Χρήστης</th><th>Ρόλος</th><th>Τύπος</th><th>Κατάσταση</th><th>Σημειώσεις</th></tr></thead>
        <tbody>${records.map((record) => `<tr>
            <td>${escapeHtml(record.created_at ? new Date(record.created_at).toLocaleString('el-GR') : '-')}</td>
            <td>${escapeHtml(record.actor?.name || '-')}</td><td>${escapeHtml(canonicalActorRoleLabels[record.actor?.role] || 'Εξουσιοδοτημένος χρήστης')}</td>
            <td>${escapeHtml(canonicalDecisionTypeLabel(record.decision_type))}</td>
            <td>${escapeHtml(canonicalApplicabilityLabels[record.applicability] || 'Απαιτείται έλεγχος')}</td>
            <td>${escapeHtml(record.notes || '-')}</td></tr>`).join('')}</tbody></table></div>`;
}

function canonicalDecisionActionOptions(context) {
    const actions = context.supported_actions || {};
    const options = [];
    if (actions.profile) options.push(['PROFILE_CHANGED_INSIDE_WEEK', 'Επιλογή προφίλ εργασίας']);
    if (actions.card_documentary) options.push(['CARD_VERIFICATION_PENDING', 'Καταγραφή τεκμηρίου κάρτας (δεν επιλύει ώρες)']);
    if (actions.repo_identities) options.push(['CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC', 'Επιλογή δύο ημερών ανάπαυσης/ρεπό']);
    if (actions.classification_by_date) options.push(['CLASSIFICATION_BY_DATE', 'Ταξινόμηση ημερών']);
    return options;
}

function renderCanonicalDecisionEditor(context) {
    if (!userCanRecordCanonicalDecision() && !(context.interim && userCanReviewEdit())) {
        return '<div class="alert alert-secondary mb-0">Έχετε πρόσβαση προβολής. Η καταγραφή απόφασης απαιτεί δικαιώματα Διαχειριστή, Επόπτη ή Υπεύθυνου Ανθρώπινου Δυναμικού.</div>';
    }
    if (!context.index_readiness?.ready) {
        return '<div class="alert alert-secondary mb-0">Η καταγραφή αποφάσεων δεν είναι προσωρινά διαθέσιμη.</div>';
    }
    const options = canonicalDecisionActionOptions(context);
    if (!options.length) return '<div class="alert alert-warning mb-0">Δεν υπάρχει ασφαλής διαθέσιμη ενέργεια για τις τρέχουσες αιτίες.</div>';
    const profiles = (context.profile_candidates || []).map((candidate, index) =>
        `<option value="${index}">${escapeHtml(canonicalProfileSourceLabels[candidate.source] || 'Προφίλ εργασίας')}${candidate.effective_date ? ` · ${escapeHtml(formatDate(candidate.effective_date))}` : ''}</option>`).join('');
    const repoDates = (context.current_repo_candidate_dates || []).map((date) =>
        `<label class="form-check form-check-inline"><input class="form-check-input canonical-repo-date" type="checkbox" value="${escapeHtml(date)}"><span class="form-check-label">${escapeHtml(formatDate(date))}</span></label>`).join('');
    const classifications = (context.week_rows || []).map((row) =>
        `<div class="input-group input-group-sm mb-1"><span class="input-group-text">${escapeHtml(formatDate(row.date))}</span>
        <select class="form-select canonical-classification" data-date="${escapeHtml(row.date)}">
        <option value="NORMAL">Κανονική ημέρα</option><option value="SIXTH">6η ημέρα</option><option value="SEVENTH">7η ημέρα</option></select></div>`).join('');
    return `<form id="canonicalDecisionForm">
        ${context.supported_actions?.repo_identities_unavailable ? '<div class="alert alert-warning py-2">Δεν υπάρχουν τουλάχιστον δύο ασφαλείς υποψήφιες ημέρες ανάπαυσης. Η συγκεκριμένη επιλογή δεν είναι διαθέσιμη.</div>' : ''}
        <label class="form-label">Τύπος απόφασης</label>
        <select class="form-select form-select-sm mb-3" id="canonicalDecisionType">${options.map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`).join('')}</select>
        <div class="canonical-decision-input" data-type="PROFILE_CHANGED_INSIDE_WEEK"><label class="form-label">Επιλογή προφίλ εργασίας</label><select class="form-select form-select-sm" id="canonicalProfileCandidate">${profiles}</select></div>
        <div class="canonical-decision-input d-none" data-type="CARD_VERIFICATION_PENDING"><div class="alert alert-warning py-2">Η απόφαση είναι μόνο τεκμηριωτική. Η διόρθωση των στοιχείων κάρτας απαιτείται πριν επιλυθεί ο υπολογισμός.</div><label class="form-label">Αναφορά τεκμηρίου/διόρθωσης</label><input class="form-control form-control-sm" id="canonicalCardEvidence" maxlength="500"></div>
        <div class="canonical-decision-input d-none" data-type="CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC"><div class="mb-2">Επιλέξτε ακριβώς δύο έγκυρες ημέρες ανάπαυσης/ρεπό:</div>${repoDates || '<span class="text-muted">Δεν υπάρχουν διαθέσιμες ημέρες ανάπαυσης/ρεπό.</span>'}</div>
        <div class="canonical-decision-input d-none" data-type="CLASSIFICATION_BY_DATE"><div class="small text-muted mb-2">Η επιλογή θα ελεγχθεί από το σύστημα ώστε η εβδομαδιαία ταξινόμηση να είναι πλήρης και συνεπής.</div>${classifications}</div>
        <fieldset class="mt-3" id="canonicalDecisionReuseScope">
            <legend class="form-label mb-2">Εμβέλεια απόφασης</legend>
            <div class="form-check"><input class="form-check-input" type="radio" name="canonicalReuseScope" id="canonicalReuseOneTime" value="ONE_TIME" checked><label class="form-check-label" for="canonicalReuseOneTime">Μόνο για αυτή την εβδομάδα</label></div>
            <div class="form-check"><input class="form-check-input" type="radio" name="canonicalReuseScope" id="canonicalReuseFuture" value="FUTURE_IDENTICAL"><label class="form-check-label" for="canonicalReuseFuture">Και για μελλοντικές ίδιες περιπτώσεις</label></div>
            <div id="canonicalReuseExplanation" class="small text-muted mt-1"></div>
            <div id="canonicalReuseDates" class="row g-2 mt-1 d-none">
                <div class="col-sm-6"><label class="form-label" for="canonicalReuseFrom">Ισχύει από</label><input class="form-control form-control-sm" type="date" id="canonicalReuseFrom" value="${escapeHtml(context.reuse_effective_from_default || '')}"></div>
                <div class="col-sm-6"><label class="form-label" for="canonicalReuseTo">Ισχύει έως <span class="text-muted">(προαιρετικό)</span></label><input class="form-control form-control-sm" type="date" id="canonicalReuseTo"></div>
            </div>
        </fieldset>
        <label class="form-label mt-3">Σημειώσεις</label><textarea class="form-control form-control-sm" id="canonicalDecisionNotes" maxlength="2000"></textarea>
        <button class="btn btn-sm mt-3 employment-review-action-btn employment-review-action-primary" type="submit">Καταγραφή απόφασης</button>
        <div id="canonicalDecisionFeedback" class="small mt-2"></div>
    </form>`;
}

function canonicalDecisionPayload(context, type) {
    if (type === 'PROFILE_CHANGED_INSIDE_WEEK') {
        const candidate = context.profile_candidates?.[Number(document.getElementById('canonicalProfileCandidate')?.value)];
        if (!candidate) throw new Error('Δεν επιλέχθηκε έγκυρο προφίλ εργασίας.');
        return { profile_outcome: 'USE_PROFILE',
            profile_reference: { effective_date: candidate.effective_date, source: candidate.source },
            selected_profile_reference: candidate.reference,
            selected_profile_fingerprint: candidate.selected_profile_fingerprint };
    }
    if (type === 'CARD_VERIFICATION_PENDING') {
        const evidence = document.getElementById('canonicalCardEvidence')?.value.trim();
        if (!evidence) throw new Error('Απαιτείται αναφορά τεκμηρίου.');
        return { verified: true, evidence_reference: evidence, corrected_row_ids: [] };
    }
    if (type === 'CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC') {
        const dates = [...document.querySelectorAll('.canonical-repo-date:checked')].map((item) => item.value);
        if (dates.length !== 2) throw new Error('Επιλέξτε ακριβώς δύο ημερομηνίες.');
        return { current_repo_identities: dates };
    }
    const map = {};
    document.querySelectorAll('.canonical-classification').forEach((select) => { map[select.dataset.date] = select.value; });
    return { classification_by_date: map };
}

async function openCanonicalDecisionPanel(scope) {
    if (!canRecordCanonicalEmploymentDecision() && !(scope.interim_row_id && userCanReviewEdit())) {
        await employmentReviewSwal({
            icon: 'info',
            title: 'Καταγραφή απόφασης',
            text: 'Η καταγραφή απόφασης είναι διαθέσιμη μετά την ολοκλήρωση του Υπολογισμού Απασχολήσεων ή της Ανακατασκευής της περιόδου.'
        });
        return;
    }
    const modalElement = document.getElementById('canonicalDecisionModal');
    const container = document.getElementById('canonicalDecisionContainer');
    if (!modalElement || !container) return;
    bootstrap.Modal.getOrCreateInstance(modalElement).show();
    container.innerHTML = '<div class="text-muted">Φόρτωση τρέχουσας κατάστασης…</div>';
    try {
        const params = canonicalDecisionParams(scope);
        if (scope.interim_row_id) for (const field of ['interim_row_id', 'interim_day', 'interim_week'])
            params.set(field, scope[field]);
        const [currentResponse, historyResponse] = await Promise.all([
            fetch(`/api/prodhlomena-oraria/review/canonical-decisions/current?${params}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }),
            fetch(`/api/prodhlomena-oraria/review/canonical-decisions?${params}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        ]);
        const current = await currentResponse.json();
        const history = await historyResponse.json();
        if (!currentResponse.ok || !current.success) throw new Error(current.message || 'Αποτυχία φόρτωσης.');
        current.interim = Boolean(scope.interim_row_id);
        current.reuse_effective_from_default = document.getElementById('apo_hmeromhnia')?.value ||
            currentPolicyPreviewBaseParams?.get('apo_hmeromhnia') || current.scope.week_start;
        current.identical_group_count = Number(scope.identicalGroupCount || scope.identical_group_count || 1);
        current.identical_group_key = String(scope.identicalGroupKey || scope.identical_group_key || '');
        current.is_identical_group = current.identical_group_count > 1 && Boolean(current.identical_group_key);
        container.innerHTML = `<div class="row g-3"><div class="col-lg-6">
            <div><strong>${escapeHtml(current.employee?.kodikos || '')} ${escapeHtml(current.employee?.eponymo || '')} ${escapeHtml(current.employee?.onoma || '')}</strong></div>
            <div>Εβδομάδα: ${escapeHtml(formatDate(current.scope.week_start))}–${escapeHtml(formatDate(current.scope.week_end))}</div>
            <div class="mt-2"><span class="badge text-bg-warning">${escapeHtml(canonicalStatusLabel(current.canonical.status))}</span></div>
            <div class="small mt-2">${(current.canonical.reasons || []).map((reason) => `<div>${escapeHtml(canonicalReasonLabel(reason))}</div>`).join('')}</div>
            <div class="alert alert-light border mt-3">${escapeHtml(canonicalApplicabilityLabels[current.applicability] || 'Απαιτείται έλεγχος')}</div>
            ${current.is_identical_group ? `<div class="alert alert-info">${escapeHtml(current.identical_group_count)} όμοιες περιπτώσεις. Η απόφαση ομάδας θα αποθηκευτεί ως ένας επαναχρησιμοποιήσιμος κανόνας.</div>` : ''}
        </div><div class="col-lg-6">${renderCanonicalDecisionEditor(current)}</div></div>
        <hr><h6>Ιστορικό αποφάσεων</h6><div class="small text-muted mb-2">Οι καταχωρημένες αποφάσεις διατηρούνται στο ιστορικό.</div>${renderCanonicalDecisionHistory(history.records || [])}`;
        const typeSelect = document.getElementById('canonicalDecisionType');
        const showType = () => {
            document.querySelectorAll('.canonical-decision-input').forEach((node) => node.classList.toggle('d-none', node.dataset.type !== typeSelect?.value));
            const eligibility = current.reusable_actions?.[typeSelect?.value] || { eligible: false,
                reason: 'Ο συγκεκριμένος τύπος απόφασης δεν μπορεί να επαναχρησιμοποιηθεί με ασφάλεια.' };
            const future = document.getElementById('canonicalReuseFuture');
            const oneTime = document.getElementById('canonicalReuseOneTime');
            const explanation = document.getElementById('canonicalReuseExplanation');
            if (future) future.disabled = !eligibility.eligible;
            if (current.is_identical_group && eligibility.eligible) {
                future.checked = true;
                if (oneTime) oneTime.disabled = true;
            } else {
                if (oneTime) oneTime.disabled = false;
                if (!eligibility.eligible && oneTime) oneTime.checked = true;
            }
            if (explanation) explanation.textContent = eligibility.eligible
                ? 'Ο κανόνας θα εφαρμοστεί μόνο όταν όλες οι συνθήκες της εβδομάδας είναι πραγματικά ίδιες.'
                : eligibility.reason;
            document.getElementById('canonicalReuseDates')?.classList.toggle('d-none',
                !eligibility.eligible || !future?.checked);
        };
        typeSelect?.addEventListener('change', showType); showType();
        document.querySelectorAll('input[name="canonicalReuseScope"]').forEach((radio) =>
            radio.addEventListener('change', showType));
        document.getElementById('canonicalDecisionForm')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            const feedback = document.getElementById('canonicalDecisionFeedback');
            try {
                const type = typeSelect.value;
                const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/canonical-decisions', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json', Accept: 'application/json',
                        'CSRF-Token': csrfToken, 'x-csrf-token': csrfToken },
                    body: JSON.stringify({ ...(current.interim ? { interim_row_id: scope.interim_row_id,
                        interim_day: scope.interim_day, interim_week: scope.interim_week,
                        interim_snapshot: current.snapshot_fingerprint } : {}), ypokatasthma: current.scope.ypokatasthma,
                        employee_kodikos: current.scope.employee_kodikos,
                        week_start: current.scope.week_start,
                        request_id: canonicalDecisionRequestId(), decision_type: type,
                        decision_payload: canonicalDecisionPayload(current, type),
                        reuse_scope: document.querySelector('input[name="canonicalReuseScope"]:checked')?.value || 'ONE_TIME',
                        reuse_effective_from: document.getElementById('canonicalReuseFuture')?.checked
                            ? document.getElementById('canonicalReuseFrom')?.value : '',
                        reuse_effective_to: document.getElementById('canonicalReuseFuture')?.checked
                            ? document.getElementById('canonicalReuseTo')?.value : '',
                        notes: document.getElementById('canonicalDecisionNotes')?.value || '' })
                });
                const result = await response.json();
                if (!response.ok || !result.success) throw new Error(result.message || 'Η καταγραφή απέτυχε.');
                feedback.className = 'small mt-2 text-success';
                feedback.textContent = `${result.message} Η επανεκτέλεση υπολογισμού γίνεται από το υπάρχον κουμπί.`;
                setTimeout(() => openCanonicalDecisionPanel({ ...scope, ...current.scope,
                    identical_group_count: current.identical_group_count,
                    identical_group_key: current.identical_group_key }), 500);
            } catch (error) {
                feedback.className = 'small mt-2 text-danger'; feedback.textContent = error.message;
            }
        });
    } catch (error) {
        container.innerHTML = `<div class="alert alert-danger">${escapeHtml(error.message)}</div>`;
    }
}

function appendGrandTotalsRow(tbody, totals) {
    const tr = document.createElement('tr');
    tr.classList.add('grand-total-row');

    tr.innerHTML = `
        <td colspan="6" class="fw-bold text-end">
            ${currentEmployeeGroup?.windows > 1 ? 'Σύνολα εμφανιζόμενου τμήματος' : currentEmployeeGroup?.groups > 1 ? 'Σύνολα τρέχουσας ομάδας' : 'Γενικά σύνολα φίλτρου'}
        </td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'actual')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'payable')}</td>
        <td class="fw-bold ${totals.display.absence.seconds > 0 ? 'cell-apoysia' : ''}">${renderStage4StoredTotal(totals, 'absence')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'night')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'holiday')}</td>
        <td class="fw-bold text-center">${renderStage4AnalysisButton('Ανάλυση γενικών συνόλων')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'sixth')}</td>
        <td class="fw-bold">${renderStage4StoredTotal(totals, 'seventh')}</td>
    `;

    bindStage4OvertimeDetails(tr, null, null, totals);
    tbody.appendChild(tr);
}

function buildScenarioReviewParams(baseParams, page) {
    const params = new URLSearchParams({
        apo_hmeromhnia: baseParams.get('apo_hmeromhnia') || '',
        eos_hmeromhnia: baseParams.get('eos_hmeromhnia') || '',
        ypokatasthma: baseParams.get('ypokatasthma') || '',
        kodikos: baseParams.get('kodikos') || '',
        page: String(page),
        limit: '200'
    });

    return params;
}

async function fetchScenarioClassifications(baseParams) {
    const maxPages = 50;
    const fetchPage = async (page) => {
        const params = buildScenarioReviewParams(baseParams, page);
        const response = await fetch(`/api/prodhlomena-oraria/review/scenarios?${params.toString()}`, {
            method: 'GET',
            headers: {
                'CSRF-Token': csrfToken
            }
        });

        const payload = await response.json();

        if (!payload.success) {
            throw new Error(payload.message || 'Αποτυχία ανάκτησης scenario classifications.');
        }
        return payload;
    };

    const firstPage = await fetchPage(1);
    const payloadTotalPages = Number(firstPage.totalPages || 0);
    const payloadTotal = Number(firstPage.total || 0);
    const payloadLimit = Number(firstPage.limit || 200);
    if ((firstPage.rows || []).length === 0) return [];
    const totalPages = Math.min(maxPages,
        payloadTotalPages > 0
            ? payloadTotalPages
            : payloadTotal > 0
              ? Math.ceil(payloadTotal / payloadLimit)
              : 1);
    const remainingPages = await Promise.all(
        Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) => fetchPage(index + 2))
    );
    return [firstPage, ...remainingPages].flatMap((payload) => payload.rows || []);
}

function buildScenarioClassificationsMap(scenarioRows = []) {
    const scenarioByProdhlomenaId = new Map();

    scenarioRows.forEach((scenarioRow) => {
        const key = rowIdentityKey(scenarioRow.prodhlomena_oraria_id);

        if (!key) return;

        scenarioByProdhlomenaId.set(key, scenarioRow);
    });

    return scenarioByProdhlomenaId;
}

function attachScenarioClassifications(rows = [], scenarioByProdhlomenaId = new Map()) {
    rows.forEach((row) => {
        const scenarioRow = scenarioByProdhlomenaId.get(rowIdentityKey(row._id));

        if (!scenarioRow) return;

        row.scenarioDecision = scenarioRow.decision || null;
        row.scenarioFactsSummary = scenarioRow.facts_summary || null;
    });
}

const possibleLeavePresentationStates = Object.freeze({
    NONE: 'NONE',
    DERIVED: 'DERIVED_POSSIBLE_LEAVE',
    PERSISTED: 'PERSISTED_POSSIBLE_LEAVE',
    LEGACY: 'LEGACY_AUTO_CALCULATED_POSSIBLE_LEAVE',
    CONFIRMED: 'CONFIRMED_LEAVE'
});

function matchesLegacyAutoCalculatedLeavePresentation(row = {}) {
    const provenance = String(row.leave_provenance || '').trim();
    if (provenance === 'POSSIBLE_LEAVE' || provenance === 'AUTO_CALCULATED_LEAVE') {
        return true;
    }
    if (provenance === 'HR_DECLARED_LEAVE') return false;
    if (row.is_auto_calculated_leave === true) return true;

    const declaredCategory = String(
        row.kathgoria_ergasias_original ?? row.kathgoria_ergasias ?? ''
    ).trim();
    const apologistikoCategory = String(
        row.kathgoria_ergasias_apologistika || ''
    ).trim();

    return (
        declaredCategory === 'ΕΡΓ' &&
        num(row.ores_ergasias) > 0 &&
        num(row.cards_ores_ergasias) === 0 &&
        row.adeia_apologistika === true &&
        String(row.kathgoria_adeias_apologistika || '').trim() === 'ΑΔΑΛ' &&
        (apologistikoCategory === '' || apologistikoCategory === 'ΑΔΕΙΑ') &&
        row.adeia !== true &&
        !hasMeaningfulValue(row.kathgoria_adeias) &&
        num(row.ores_apoysias) === 0
    );
}

function resolvePossibleLeavePresentationState(row = {}) {
    const persistedLeaveCategory = String(
        row.kathgoria_adeias_apologistika || ''
    ).trim();
    const declaredLeaveCategory = String(row.kathgoria_adeias || '').trim();
    const provenance = String(row.leave_provenance || '').trim();

    if (persistedLeaveCategory === 'POSSIBLE_LEAVE') {
        return possibleLeavePresentationStates.PERSISTED;
    }

    if (matchesLegacyAutoCalculatedLeavePresentation(row)) {
        return possibleLeavePresentationStates.LEGACY;
    }

    const hasConfirmedLeave =
        provenance === 'HR_DECLARED_LEAVE' ||
        row.adeia === true ||
        row.adeia_apologistika === true ||
        hasMeaningfulValue(declaredLeaveCategory) ||
        (hasMeaningfulValue(persistedLeaveCategory) &&
            persistedLeaveCategory !== 'POSSIBLE_LEAVE') ||
        num(row.ores_adeias_pistomenes_apologistika) > 0;

    if (hasConfirmedLeave) {
        return possibleLeavePresentationStates.CONFIRMED;
    }

    const declaredCategory = String(
        row.kathgoria_ergasias_original ?? row.kathgoria_ergasias ?? ''
    ).trim();
    const hasDeclaredWork =
        declaredCategory === 'ΕΡΓ' &&
        (num(row.ores_ergasias) > 0 ||
            [1, 2, 3].some((number) => {
                const pair = pairNo(number);
                return (
                    hasMeaningfulValue(row[`apo_ora_${pair}`]) ||
                    hasMeaningfulValue(row[`eos_ora_${pair}`])
                );
            }));
    const hasCards = hasAnyCardEvidence(row);
    const noCardsDisplayStatus = String(
        row.noCardsDisplayStatus || row.no_cards_display_status || ''
    ).trim();

    if (hasDeclaredWork && !hasCards && noCardsDisplayStatus === 'ΑΔΕΙΑ') {
        return possibleLeavePresentationStates.DERIVED;
    }

    return possibleLeavePresentationStates.NONE;
}

function isCompletedSingleDayNoActionPresentation(
    row = {},
    lifecyclePayloads = [...weeklyHrStage1Payloads.values()]
) {
    const rowDate = stage1DateKey(row.hmeromhnia);
    const employeeKodikos = String(row.kodikos || row.employee_kodikos || '').trim();
    const branch = String(row.ypokatasthma || '').trim();
    const hasPositiveClassification = row.adeia_apologistika === true ||
        row.astheneia_apologistika === true || row.apousia_apologistika === true ||
        (hasMeaningfulValue(row.kathgoria_adeias_apologistika) &&
            String(row.kathgoria_adeias_apologistika).trim() !== 'POSSIBLE_LEAVE');
    if (!rowDate || hasAnyCardEvidence(row) ||
        num(row.cards_ores_ergasias) > 0 ||
        num(row.ores_pragmatikhs_ergasias_apologistika) > 0 ||
        hasPositiveClassification) return false;

    return lifecyclePayloads.some((payload) => {
        const scope = payload?.scope || {};
        const lifecycle = payload?.lifecycle_projection;
        const employmentDates = lifecycle?.employment_date_scope?.employment_owned_dates || [];
        const stages = Object.values(lifecycle?.stages || {});
        return String(scope.employee_kodikos || '').trim() === employeeKodikos &&
            String(scope.ypokatasthma || '').trim() === branch &&
            lifecycle?.requires_hr_action === false &&
            Number(lifecycle?.total_pending_count || 0) === 0 &&
            employmentDates.length === 1 && employmentDates[0] === rowDate &&
            stages.length === 4 && stages.every((stage) =>
                stage?.business_status === 'COMPLETED');
    });
}

function resolveReviewIsFullTimePresentation(row = {}) {
    if (
        row.effective_is_full_time === true ||
        row.effective_is_full_time === 'true' ||
        row.effective_is_full_time === 1 ||
        row.effective_is_full_time === '1'
    ) {
        return true;
    }
    if (
        row.effective_is_full_time === false ||
        row.effective_is_full_time === 'false' ||
        row.effective_is_full_time === 0 ||
        row.effective_is_full_time === '0'
    ) {
        return false;
    }

    const employmentType = [
        row.effective_kathestos_apasxolhshs,
        row.effective_typos_apasxolhshs,
        row.kathestos_apasxolhshs,
        row.typos_apasxolhshs
    ]
        .map((value) => String(value ?? '').trim())
        .find(Boolean) || '';
    if (employmentType === '0') return true;
    if (employmentType === '1' || employmentType === '2') return false;

    const reviewPhaseCode = String(
        row.review_phase_code ?? row.review_kathestos_code ?? ''
    ).trim();
    if (reviewPhaseCode === '1' || reviewPhaseCode === '2') return false;
    return true;
}

function resolveReviewApologistikoPresentation(row = {}, derived = {}) {
    const storedStage1Decision = resolveStoredStage1DailyPresentation(row);
    if (storedStage1Decision) return storedStage1Decision;

    const possibleLeaveState = resolvePossibleLeavePresentationState(row);
    const persistedCategory = String(
        row.kathgoria_ergasias_apologistika || ''
    ).trim();
    const hasActualCards =
        num(row.cards_ores_ergasias) > 0 || hasValidCardInterval(row);
    const hasDeclaredWork =
        num(row.ores_ergasias) > 0 ||
        [1, 2, 3].some((n) => {
            const p = pairNo(n);
            return (
                hasMeaningfulValue(row[`apo_ora_${p}`]) ||
                hasMeaningfulValue(row[`eos_ora_${p}`])
            );
        });
    const invalidPersistedNonWork =
        persistedCategory === 'ΜΕ' &&
        hasDeclaredWork &&
        hasActualCards;
    const isCanonicalPersistedRepo =
        row.apologistiko_biblio === true &&
        persistedCategory === 'ΑΝ' &&
        row.repo_apologistika === true;
    const isCanonicalPersistedNonWork =
        row.apologistiko_biblio === true &&
        persistedCategory === 'ΜΕ' &&
        row.repo_apologistika === false;
    const isCanonicalPersistedWork =
        row.apologistiko_biblio === true &&
        row.repo_apologistika !== true &&
        (isApologistikoIntervalPresent(row) ||
            (persistedCategory && !['ΑΝ', 'ΜΕ'].includes(persistedCategory)));

    if (row.review_rest_state?.status === 'VALID_DECLARED_REST') {
        return { text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ', className: 'cell-repo-day', source: 'declared_rest' };
    }

    if (isCanonicalPersistedRepo) {
        return {
            text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ',
            className: 'cell-repo-day',
            source: 'persisted_canonical'
        };
    }

    if (isCanonicalPersistedNonWork && !invalidPersistedNonWork) {
        return {
            text: 'ΜΗ ΕΡΓΑΣΙΑ',
            className: 'cell-non-work-day',
            source: 'persisted_canonical'
        };
    }

    if (isCanonicalPersistedWork) {
        return {
            text: derived.apologistikoText || persistedCategory,
            className: isApologistikoIntervalPresent(row) ? 'cell-apologistiko' : '',
            source: 'persisted_canonical'
        };
    }

    const stage2Resolution = derived.stage2AutomaticResolution;
    if (stage2Resolution?.classification === 'NON_WORK') {
        return { text: 'ΜΗ ΕΡΓΑΣΙΑ', className: 'cell-non-work-day',
            source: 'derived_stage2' };
    }
    if (stage2Resolution?.classification === 'REST_REPO') {
        return { text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ', className: 'cell-repo-day',
            source: 'derived_stage2' };
    }

    if (invalidPersistedNonWork) {
        return {
            text: derived.apologistikoText || '',
            className: isApologistikoIntervalPresent(row)
                ? 'cell-apologistiko'
                : '',
            source: 'derived'
        };
    }

    const hasPartialRestOrNonWorkState =
        !hasActualCards &&
        (row.repo_apologistika === true ||
            persistedCategory === 'ΑΝ' ||
            persistedCategory === 'ΜΕ' ||
            (row.apologistiko_biblio === true && !persistedCategory));
    if (hasPartialRestOrNonWorkState) {
        const restLike = row.repo_apologistika === true || persistedCategory === 'ΑΝ';
        return {
            text: `${restLike ? 'Ανάπαυση' : 'Μη εργασία'} — χρειάζεται έλεγχος στο Στάδιο 2`,
            className: 'cell-adeia-suggestion',
            source: 'persisted_noncanonical'
        };
    }

    if (isCompletedSingleDayNoActionPresentation(row)) {
        return { text: derived.apologistikoText || '', className: '',
            source: 'completed_single_day_no_action' };
    }

    if (possibleLeaveState === possibleLeavePresentationStates.CONFIRMED) {
        return {
            text: 'ΑΔΕΙΑ',
            className: 'cell-no-card-adeia',
            source: 'persisted'
        };
    }

    if (
        persistedCategory &&
        ![
            possibleLeavePresentationStates.DERIVED,
            possibleLeavePresentationStates.PERSISTED,
            possibleLeavePresentationStates.LEGACY
        ].includes(possibleLeaveState)
    ) {
        return {
            text: derived.apologistikoText || persistedCategory,
            className: isApologistikoIntervalPresent(row)
                ? 'cell-apologistiko'
                : '',
            source: 'persisted'
        };
    }

    const cardEvidenceIssue = resolveCardEvidenceIssue(row);
    if (cardEvidenceIssue) {
        return {
            text: cardEvidenceIssue.status,
            className: 'cell-adeia-suggestion',
            source: 'derived_card_quality'
        };
    }

    if (
        possibleLeaveState === possibleLeavePresentationStates.DERIVED ||
        possibleLeaveState === possibleLeavePresentationStates.PERSISTED ||
        possibleLeaveState === possibleLeavePresentationStates.LEGACY
    ) {
        return {
            text: (typeof currentCanonicalLifecyclePayloads === 'undefined' ? [] : currentCanonicalLifecyclePayloads)
                .some(payload => payload.lifecycle_projection?.deferred_week?.status === 'DEFERRED_TO_NEXT_PERIOD' &&
                    payload.lifecycle_projection?.requires_hr_action === false &&
                    String(payload.scope?.employee_kodikos || '') === String(row.kodikos || '') &&
                    String(payload.scope?.ypokatasthma || '').padStart(4, '0') === String(row.ypokatasthma || '').padStart(4, '0') &&
                    payload.lifecycle_projection.deferred_possible_leave_dates?.includes(stage1DateKey(row.hmeromhnia)))
                ? 'ΕΞΕΤΑΣΗ ΣΤΗΝ ΕΠΟΜΕΝΗ ΠΕΡΙΟΔΟ' : 'ΠΙΘΑΝΗ ΑΔΕΙΑ',
            className: 'cell-adeia-suggestion',
            source: 'derived'
        };
    }

    const noCardsDisplayStatus = String(
        row.noCardsDisplayStatus || row.no_cards_display_status || ''
    ).trim();
    if (noCardsDisplayStatus === 'ΑΔΕΙΑ' || noCardsDisplayStatus === 'ΑΡΓΙΑ') {
        return {
            text: noCardsDisplayStatus,
            className:
                noCardsDisplayStatus === 'ΑΔΕΙΑ'
                    ? 'cell-no-card-adeia'
                    : 'cell-no-card-argia',
            source: 'derived'
        };
    }

    if (derived.isApologistikoRepoRow) {
        return {
            text: 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ',
            className: 'cell-repo-day',
            source: 'derived'
        };
    }

    return {
        text: derived.apologistikoText || '',
        className: isApologistikoIntervalPresent(row)
            ? 'cell-apologistiko'
            : hasAdeiaSuggestion(row)
              ? 'cell-adeia-suggestion'
              : '',
        source: 'derived'
    };
}

function resolveReviewRowPresentation(
    row = {},
    derived = {},
    repoTransferState = null
) {
    const preservesPredeclaredRepo = isPredeclaredRepoPreservedInApologistika(row);
    const declaredCategory = String(
        row.kathgoria_ergasias_original || row.kathgoria_ergasias || ''
    ).trim();
    const hasActualCards =
        num(row.cards_ores_ergasias) > 0 || hasValidCardInterval(row);
    const isAppliedRow = repoTransferState?.applied === true;
    const isOriginalDeclaredRepo =
        declaredCategory === 'ΑΝ' &&
        !hasActualCards &&
        !isAppliedRow;
    const isOriginalDeclaredNonWork =
        declaredCategory === 'ΜΕ' &&
        !hasActualCards &&
        !isAppliedRow;
    const isOriginalDeclaredNeutral =
        isOriginalDeclaredRepo || isOriginalDeclaredNonWork;
    const resolvedApologistiko = resolveReviewApologistikoPresentation(row, derived);
    const hasResolvedApologistikoSemantic =
        hasMeaningfulValue(resolvedApologistiko.text) &&
        resolvedApologistiko.text !== '-';
    const useDeclaredNeutralFallback =
        isOriginalDeclaredNeutral && !hasResolvedApologistikoSemantic;
    const apologistiko = preservesPredeclaredRepo
        ? { text: '-', className: '', source: 'predeclared_repo_preserved' }
        : useDeclaredNeutralFallback
        ? {
            text: '-',
            className: '',
            source: isOriginalDeclaredRepo
                ? 'declared_repo_neutral'
                : 'declared_non_work_neutral'
        }
        : resolvedApologistiko;
    const isAppliedRepoTarget =
        isAppliedRow &&
        repoTransferState.role === 'target' &&
        apologistiko.text === 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ';

    return {
        declared: {
            text: preservesPredeclaredRepo
                ? 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ'
                : derived.declaredText || '-',
            className: preservesPredeclaredRepo
                ? 'cell-declared-repo-day'
                : derived.declaredClass || ''
        },
        apologistiko: {
            ...apologistiko,
            className: isAppliedRepoTarget
                ? 'cell-repo-day-applied'
                : apologistiko.className
        },
        badgeState: useDeclaredNeutralFallback ? {} : repoTransferState || {},
        isAppliedRow,
        isAppliedRepoTarget,
        isOriginalDeclaredRepo,
        isOriginalDeclaredNonWork,
        isOriginalDeclaredNeutral,
        useDeclaredNeutralFallback
    };
}

function isPredeclaredRepoPreservedInApologistika(row = {}) {
    return row.repo === true &&
        row.repo_apologistika === true &&
        String(row.kathgoria_ergasias_apologistika || '').trim() === 'ΑΝ';
}

function resolveStoredStage1DailyPresentation(row = {}) {
    if (row.argia === true || row.argia_apologistika === true) {
        return { text: 'ΑΡΓΙΑ', className: 'cell-no-card-argia', source: 'persisted_stage1' };
    }
    if (row.astheneia_apologistika === true) {
        return { text: 'ΑΣΘΕΝΕΙΑ', className: 'cell-no-card-adeia', source: 'persisted_stage1' };
    }
    const leaveCategory = String(row.kathgoria_adeias_apologistika || '').trim();
    if ((row.adeia_apologistika === true || hasMeaningfulValue(leaveCategory)) &&
        leaveCategory !== 'POSSIBLE_LEAVE' &&
        !matchesLegacyAutoCalculatedLeavePresentation(row)) {
        return { text: 'ΑΔΕΙΑ', className: 'cell-no-card-adeia', source: 'persisted_stage1' };
    }
    if (row.apousia_apologistika === true) {
        return { text: 'ΑΠΟΥΣΙΑ', className: 'cell-apoysia cell-stage1-absence', source: 'persisted_stage1' };
    }
    return null;
}

function stage2DailyResolutionKey(employeeKodikos, date) {
    return `${String(employeeKodikos || '').trim()}|${stage1DateKey(date)}`;
}

function buildStage2DailyResolutionByKey(payloads = []) {
    const resolutions = new Map();
    (Array.isArray(payloads) ? payloads : []).forEach((payload) => {
        const employeeKodikos = payload?.scope?.employee_kodikos;
        const items = [
            ...(payload?.lifecycle_projection?.stages?.stage3?.stage2_automatic_resolution_items || []),
            ...(payload?.lifecycle_projection?.rest_review_items || [])
                .filter(item => item.status === 'VALID_DECLARED_REST')
        ];
        items.forEach((item) => {
            if (!['NON_WORK', 'REST_REPO'].includes(item?.classification)) return;
            resolutions.set(stage2DailyResolutionKey(employeeKodikos, item.date), item);
        });
    });
    return resolutions;
}

function buildCanonicalDailyEmploymentTypeByKey(payloads = []) {
    const employmentTypes = new Map();
    (Array.isArray(payloads) ? payloads : []).forEach((payload) => {
        const employeeKodikos = payload?.scope?.employee_kodikos;
        (payload?.stage1_daily_presentation || []).forEach((item) => {
            const employmentType = String(item?.employment_type || '').trim();
            if (!['0', '1', '2'].includes(employmentType)) return;
            employmentTypes.set(stage2DailyResolutionKey(employeeKodikos, item.date),
                employmentType);
        });
    });
    return employmentTypes;
}

function resolveStage2DailyPresentation(row = {}) {
    if (row.employment_loan_received === true) return null;
    return currentStage2DailyResolutionByKey.get(stage2DailyResolutionKey(
        row.kodikos || row.employee_kodikos,
        row.hmeromhnia || row.date
    )) || null;
}

const pendingReviewDetailRows = new WeakMap();

function setEmployeeGroupExpanded(groupTr, expanded) {
    const groupId = String(groupTr?.dataset?.groupId || '');
    if (!groupId) return;

    if (expanded && pendingReviewDetailRows.has(groupTr)) {
        pendingReviewDetailRows.get(groupTr)();
        pendingReviewDetailRows.delete(groupTr);
    }
    groupTr.classList.toggle('collapsed', !expanded);
    groupTr.classList.toggle('expanded', expanded);
    groupTr.setAttribute('aria-expanded', String(expanded));

    document.querySelectorAll(
        `tr.employee-detail-row[data-group-id="${groupId}"],
         tr.employee-subtotal-row[data-group-id="${groupId}"],
         tr.employee-deviation-row[data-group-id="${groupId}"]`
    ).forEach((row) => row.classList.toggle('d-none', !expanded));
    updateWeeklyDeviationStickyMetrics();
}

function toggleEmployeeGroupAccordion(groupTr) {
    const willExpand = groupTr.classList.contains('collapsed');

    if (willExpand) {
        document.querySelectorAll(
            '#resultsTable tbody tr.employee-group-row[aria-expanded="true"]'
        ).forEach((otherGroup) => {
            if (otherGroup !== groupTr) setEmployeeGroupExpanded(otherGroup, false);
        });
    }

    setEmployeeGroupExpanded(groupTr, willExpand);
}

function employeeGroupLifecycleBadge(employeeKodikos, ypokatasthma, lifecyclePayloads = []) {
    const normalizedKodikos = String(employeeKodikos || '').trim();
    const normalizedBranch = String(ypokatasthma || '').trim();
    const employeePayloads = (Array.isArray(lifecyclePayloads) ? lifecyclePayloads : [])
        .filter((payload) => {
            const scope = payload?.scope || {};
            return String(scope.employee_kodikos || '').trim() === normalizedKodikos &&
                String(scope.ypokatasthma || '').trim() === normalizedBranch;
        });
    if (!normalizedKodikos || employeePayloads.length === 0) return '';

    const lifecycle = derivePeriodLifecyclePresentation(employeePayloads);
    if (lifecycle.requires_hr_action !== true || Number(lifecycle.total_pending_count || 0) <= 0) {
        return '';
    }

    const activeStage = lifecycle.stages?.[lifecycle.current_stage];
    if (!activeStage || activeStage.presentation_status === 'LOCKED' ||
        Number(activeStage.pending_count || 0) <= 0) return '';

    if (lifecycle.current_stage === 'STAGE4' && !activeStage.user_action_required) return '';
    const badges = {
        STAGE1: '<span class="review-adeia-badge">⚠ Έλεγχος Άδειας</span>',
        STAGE2: '<span class="review-warning-badge">⚠ Μεταφορά Ρεπό</span>',
        STAGE3: '<span class="review-adeia-badge">⚠ Πιθανές Άδειες</span>',
        STAGE4: '<span class="review-warning-badge">⚠ Τελικός Έλεγχος</span>'
    };
    return badges[lifecycle.current_stage] || '';
}

function employeeDepartureBadge(row = {}) {
    const departureDate = stage1DateKey(row.hmeromhnia_apoxorhshs);
    const periodStart = stage1DateKey(
        document.getElementById('apo_hmeromhnia')?.value
    );
    const periodEnd = stage1DateKey(
        document.getElementById('eos_hmeromhnia')?.value
    );
    if (!departureDate || !periodStart || !periodEnd ||
        departureDate < periodStart || departureDate > periodEnd) return '';
    return `<span class="badge text-bg-secondary ms-2">ΑΠΟΧΩΡΗΣΕ ΣΤΙΣ ${escapeHtml(
        formatStage1DateKey(departureDate)
    )}</span>`;
}


function renderStage4Intervals(row, cards = false) {
    const prefix = cards ? 'cards_' : '';
    const lines = EmploymentReviewNumbers.intervalLines(row, prefix + 'apo_ora', prefix + 'eos_ora');
    const number = EmploymentReviewNumbers.numberOrNull(row[cards ? 'cards_ores_ergasias' : 'ores_ergasias']);
    const incomplete = lines.some(line => line.split(' - ').some(part => !hasMeaningfulValue(part)));
    const reason = cards && row.ergani_pipeline?.cards_pending === true ? 'Εκκρεμεί επιβεβαιωμένη λήψη καρτών.'
        : incomplete ? (cards ? 'Λείπει η είσοδος ή η έξοδος της κάρτας.' : 'Λείπει η έναρξη ή η λήξη του προδηλωμένου διαστήματος.')
            : !lines.length && number !== 0 ? (cards ? 'Δεν υπάρχουν τεκμηριωμένα διαστήματα καρτών.'
                : 'Δεν υπάρχει τεκμηριωμένο προδηλωμένο ωράριο.') : '';
    const warning = reason ? renderStage4PendingIcon(reason) : '';
    if (!lines.length) return warning;
    return lines.map((line, index) => {
        const [from, to] = line.split(' - ').map(part => hasMeaningfulValue(part) ? escapeHtml(part) : '');
        const text = from && to ? `${from} - ${to}` : from ? `${cards ? 'Είσοδος' : 'Έναρξη'} ${from}`
            : `${cards ? 'Έξοδος' : 'Λήξη'} ${to}`;
        return `<div class="review-interval-line">${text}${index === 0 ? warning : ''}</div>`;
    }).join('');
}

function renderStage4DayRoleBadges(exact) {
    if (!exact?.intervals || exact.result.coverage !== 'CERTIFIED') return '';
    const roles = new Set(exact.intervals.map(interval => interval.dayRole));
    if (exact.actual > 0) roles.add(exact.result.dayRole);
    return [['SIXTH', '6η ημέρα', 'stage4-sixth-day-pill'], ['SEVENTH', '7η ημέρα', 'stage4-seventh-day-badge badge text-bg-danger']]
        .filter(([role]) => roles.has(role))
        .map(([, label, badgeClass]) => `<div><span class="${badgeClass}">${label}</span></div>`).join('');
}

function stage4FlexibleComparisonTitle(exact, row) {
    const correction = exact?.result.provenance?.boundedReassessment;
    const stored = correction?.reference ? correction.flexibleArrival : null;
    const comparison = stored ?? row.search_v2_flexible_arrival;
    if (!exact?.intervals || exact.result.coverage !== 'CERTIFIED' ||
        !comparison?.after || !Number.isSafeInteger(comparison.shift) || comparison.shift <= 0) return '';
    return ` title="Ευέλικτη προσέλευση ${escapeHtml(comparison.after)} · μετατόπιση ${comparison.shift}′${stored ? '' : ' · υπολογίστηκε στην αναζήτηση'}"`;
}

function createReviewDetailRow(row, groupId, repoTransferRowStates, holidayLikeDateSet) {
    const tr = document.createElement('tr');
    tr.classList.add('employee-detail-row');
    tr.classList.add('d-none');
    tr.dataset.groupId = groupId;
    tr.dataset.employeeKodikos = String(row.kodikos || '').trim();
    tr.dataset.rowId = rowIdentityKey(row._id || row.id);
    tr.dataset.date = String(row.hmeromhnia || '').slice(0, 10);

    if (row.is_locked) {
        tr.classList.add('row-locked');
    }

    // Cell-level coloring is applied below in the <td> elements.

    tr.style.cursor = 'pointer';

    const apologistikoText = renderIntervalCell(row, 'apo_ora', 'eos_ora', '_apologistika');

    const effectiveKathgoria =
        row.kathgoria_ergasias_apologistika &&
        String(row.kathgoria_ergasias_apologistika).trim() !== ''
            ? String(row.kathgoria_ergasias_apologistika).trim()
            : String(row.kathgoria_ergasias || '').trim();

    const isFullTimeProfile = resolveReviewIsFullTimePresentation(row);

    const isApologistikoRepoRow =
        row.apologistiko_biblio === true &&
        effectiveKathgoria === 'ΑΝ' &&
        num(row.cards_ores_ergasias) === 0 &&
        isFullTimeProfile;

    const isApologistikoNonWorkRow =
        row.apologistiko_biblio === true &&
        (effectiveKathgoria === 'ΜΕ' || (effectiveKathgoria === 'ΑΝ' && !isFullTimeProfile)) &&
        num(row.cards_ores_ergasias) === 0;

    const repoTransferState =
        row.employment_loan_received === true ? null : repoTransferRowStates.get(rowIdentityKey(row._id)) || null;

    const isDeclaredRestOrNonWork = row.apologistiko_biblio !== true &&
        EmploymentReviewNumbers.numberOrNull(row.cards_ores_ergasias) === 0 &&
        (EmploymentReviewNumbers.numberOrNull(row.ores_ergasias) === 0 || isAuthoritativeDeclaredRepo(row));

    const declaredText = isDeclaredRestOrNonWork
        ? isFullTimeProfile
            ? 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ'
            : 'ΜΗ ΕΡΓΑΣΙΑ'
        : renderStage4Intervals(row);

    const declaredClass = isDeclaredRestOrNonWork
        ? isFullTimeProfile
            ? 'cell-declared-repo-day'
            : 'cell-non-work-day'
        : '';
    const rowPresentation = resolveReviewRowPresentation(
        row,
        {
            apologistikoText,
            isApologistikoRepoRow,
            isApologistikoNonWorkRow,
            declaredText,
            declaredClass,
            stage2AutomaticResolution: resolveStage2DailyPresentation(row)
        },
        repoTransferState
    );

    if (rowPresentation.isAppliedRow) {
        tr.classList.add('row-repo-transfer-applied');
        tr.dataset.repoTransferRole = repoTransferState.role;
    }

    const argiaHoursValue = calculateHolidayDisplayHours(row, holidayLikeDateSet);

    const { exact, analysis, display } = stage4DayValues(row, argiaHoursValue);

    tr.innerHTML = `
        <td>${renderReviewDateCell(row)}${renderStage4DayRoleBadges(exact)}${row.employment_loan_received === true
            ? ' <span class="badge text-bg-secondary">Κλειδωμένη παραλαβή</span>' : ''}
        </td>
        <td>${row.ypokatasthma || ''}</td>
        <td>${row.kodikos || ''}</td>
        <td${tdClass(rowPresentation.declared.className)}>${rowPresentation.declared.text}</td>
        <td>
            ${renderStage4Intervals(row, true)}
            ${renderSixthDayCardsBadge(row)}
        </td>
        <td${tdClass(`${rowPresentation.apologistiko.className} text-center`)}${stage4FlexibleComparisonTitle(exact, row)}>
            ${renderStage4ClassificationPill(rowPresentation.apologistiko.text, row)}
        </td>
        <td>${stage4DurationHtml(display.actual, true)}</td>
        <td${tdClass(breakSubtractedHoursValue(row) > 0 ? 'cell-break-subtracted' : '')}>
            ${row.normal_v2_review && (!exact || display.payable.seconds === 0)
                ? stage4DurationHtml(display.payable, true) : renderHoursCell(row, exact, display.payable.reason)}
        </td>
        <td${tdClass(display.absence.seconds > 0 ? 'cell-apoysia' : '')}>
            ${stage4DurationHtml(display.absence)}
            ${stage4PaidAbsenceNote(row, exact, display.absence.seconds)}
        </td>
        <td${tdClass(hasPositiveNumber(row.ores_nyxtas_apologistika) ? 'cell-nyxta' : '')}>
            ${stage4DurationHtml(display.night)}
        </td>
        <td${tdClass(hasPositiveNumber(argiaHoursValue) ? 'cell-argia' : '')}>
            ${stage4DurationHtml(display.holiday)}
        </td>
        <td class="text-center">${renderStage4AnalysisButton()}</td>
        <td>${stage4DurationHtml(display.sixth)}</td>
        <td${tdClass(display.seventh.seconds > 0 ? 'cell-paranomi-yperoria' : '')}>${stage4DurationHtml(display.seventh)}</td>
    `;

    bindStage4OvertimeDetails(tr, analysis, display, null, row);
    if (row.employment_loan_received === true) tr.style.cursor = 'default';
    else {
        const openDetails = event => {
            if (!event?.target?.closest('.stage4-hours-unavailable, button, a')) showDetailsModal(row);
        };
        tr.addEventListener('click', openDetails);
        tr.tabIndex = 0;
        tr.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target === tr) openDetails();
        });
    }
    return tr;
}

function initializeReviewHoursTooltips(elements) {
    elements.forEach(element => {
        if (typeof createSafeTooltip === 'function') createSafeTooltip(element, element.getAttribute('title'));
        else globalThis.bootstrap?.Tooltip.getOrCreateInstance(element, { trigger: 'hover focus', placement: 'top' });
    });
}

function createReviewEmployeeHeader(row, groupId, employmentPayloads, groupRows = [row]) {
    const groupTr = document.createElement('tr');
    groupTr.classList.add('table-secondary', 'employee-group-row', 'collapsed');
    groupTr.dataset.groupId = groupId;
    groupTr.dataset.employeeKodikos = String(row.kodikos || '').trim();
    groupTr.dataset.ypokatasthma = String(row.ypokatasthma || '').trim();
    groupTr.style.cursor = 'pointer';
    groupTr.tabIndex = 0;
    groupTr.setAttribute('role', 'button');
    groupTr.setAttribute('aria-expanded', 'false');

    const lifecycleBadge = employeeGroupLifecycleBadge(
        row.kodikos,
        row.ypokatasthma,
        employmentPayloads
    );
    const departureBadge = [...new Set(groupRows.map(employeeDepartureBadge).filter(Boolean))].join('');

    groupTr.innerHTML = `
        <td colspan="14" class="fw-bold">
            <div class="employee-group-heading">
                <span class="employee-group-branch">Παράρτημα ${escapeHtml(row.ypokatasthma || '')}</span>
                <span class="employee-group-code">${escapeHtml(row.kodikos || '')}</span>
                <span class="employee-group-name">${escapeHtml(row.eponymo || '')} ${escapeHtml(row.onoma || '')}</span>
                <span class="employee-group-badges">${lifecycleBadge}${departureBadge}</span>
            </div>
        </td>
    `;

    groupTr.addEventListener('click', () => toggleEmployeeGroupAccordion(groupTr));
    groupTr.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;

        event.preventDefault();
        toggleEmployeeGroupAccordion(groupTr);
    });
    return groupTr;
}

function renderReviewRows(rows = [], deviations = []) {
    ensureReviewTableStructure();

    const repoTransferRowStates = buildRepoTransferReviewRowStates();
    const deviationsByKodikos = buildDeviationsByKodikos(deviations);
    const holidayLikeDateSet = buildHolidayLikeDateSet(rows);
    const lifecycleByEmployee = new Map();
    for (const payload of weeklyHrStage1Payloads.values()) {
        const scope = payload.scope || {};
        const key = employeeGroupKey({ kodikos: scope.employee_kodikos, ypokatasthma: scope.ypokatasthma });
        if (!lifecycleByEmployee.has(key)) lifecycleByEmployee.set(key, []);
        lifecycleByEmployee.get(key).push(payload);
    }

    const tbody = document.querySelector('#resultsTable tbody');
    tbody.querySelectorAll('.js-payable-hours-tooltip').forEach(element => {
        globalThis.bootstrap?.Tooltip.getInstance(element)?.dispose();
    });
    if (!rows.length) {
        tbody.replaceChildren();
        renderReviewNoPendingEmployees(tbody);
        return;
    }

    const deferDetails = currentEmployeeGroup && currentEmploymentPeriodControl?.status === 'OPEN' &&
        !rows[0].interim_review && rows.length >= 1000;
    const grandTotals = createEmptyTotals();
    const tableRows = document.createDocumentFragment();
    const groups = new Map();
    for (const row of rows) {
        const key = employeeGroupKey(row);
        if (!groups.has(key)) groups.set(key, { rows: [], totals: createEmptyTotals() });
        const group = groups.get(key);
        const values = stage4DayValues(row, calculateHolidayDisplayHours(row, holidayLikeDateSet));
        group.rows.push(row);
        addRowToTotals(group.totals, row, holidayLikeDateSet, values);
        addRowToTotals(grandTotals, row, holidayLikeDateSet, values);
    }
    for (const [key, group] of groups) {
        const groupId = `group-${String(key).replace(/[^a-zA-Z0-9]/g, '-')}`;
        const header = createReviewEmployeeHeader(group.rows[0], groupId, lifecycleByEmployee.get(key), group.rows);
        tableRows.append(header);
        const appendGroupDetails = target => {
            for (const row of group.rows) target.append(createReviewDetailRow(row, groupId, repoTransferRowStates, holidayLikeDateSet));
            appendEmployeeTotalsRow(target, group.totals, groupId, group.rows[0]);
            appendEmployeeDeviationRows(target, deviationsByKodikos.get(key) || [], groupId);
        };
        if (deferDetails) pendingReviewDetailRows.set(header, () => {
            const details = document.createDocumentFragment();
            appendGroupDetails(details);
            const tooltips = details.querySelectorAll('.js-payable-hours-tooltip[title]');
            header.after(details);
            initializeReviewHoursTooltips(tooltips);
        });
        else appendGroupDetails(tableRows);
    }
    appendGrandTotalsRow(tableRows, grandTotals);
    tbody.replaceChildren(tableRows);
    initializeReviewHoursTooltips(tbody.querySelectorAll('.js-payable-hours-tooltip[title]'));
}

function updateAuthoritativeReviewDailyRow(authoritativeRecord) {
    const rowId = rowIdentityKey(authoritativeRecord?._id || authoritativeRecord?.id);
    if (!rowId) return null;
    const index = currentReviewRows.findIndex((row) =>
        rowIdentityKey(row._id || row.id) === rowId);
    if (index < 0) return null;
    const row = { ...currentReviewRows[index], ...authoritativeRecord };
    currentReviewRows[index] = row;
    weeklyHrStage1RowsById.set(rowId, row);
    return row;
}

function getPolicyPreviewStatusLabel(status) {
    const key = String(status || '').trim();

    return (
        policyPreviewStatusLabels[key] || {
            label: formatPolicyPreviewUnknownCode(key),
            description: formatPolicyPreviewUnknownCode(key),
            badgeClass: 'text-bg-secondary'
        }
    );
}

function getPolicyPreviewScopeLabel(scope) {
    const key = String(scope || '').trim();

    if (key === 'page') return 'Τρέχουσα σελίδα';

    return key ? 'Απαιτείται έλεγχος της περίπτωσης.' : '-';
}

function formatPolicyPreviewDate(value) {
    if (!value) return '-';

    const raw = String(value || '').trim();
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);

    if (match) {
        return `${match[3]}/${match[2]}/${match[1]}`;
    }

    const dt = new Date(value);

    if (Number.isNaN(dt.getTime())) return '-';

    const day = String(dt.getUTCDate()).padStart(2, '0');
    const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const year = dt.getUTCFullYear();

    return `${day}/${month}/${year}`;
}

function formatPolicyPreviewHours(value) {
    if (value === null || value === undefined || value === '') return '-';

    const numericValue = Number(value);

    if (Number.isNaN(numericValue)) return '-';

    return numericValue.toFixed(2);
}

function sanitizePolicyPreviewCode(value) {
    return String(value || '')
        .trim()
        .replace(/[^A-Za-z0-9_.:-]/g, '')
        .slice(0, 80);
}

function formatPolicyPreviewUnknownCode(value) {
    const key = sanitizePolicyPreviewCode(value);
    return key ? 'Απαιτείται έλεγχος της περίπτωσης.' : '-';
}

function getPolicyPreviewPolicyLabel(policyCode) {
    const key = String(policyCode || '').trim() || 'UNKNOWN';

    return policyPreviewPolicyLabels[key] || formatPolicyPreviewUnknownCode(key);
}

function getPolicyPreviewScenarioLabel(scenarioCode) {
    const key = String(scenarioCode || '').trim() || 'UNKNOWN';

    return (
        policyPreviewScenarioLabels[key] || formatPolicyPreviewUnknownCode(key)
    );
}

function getPolicyPreviewActionLabel(actionType) {
    const key = String(actionType || '').trim() || 'UNKNOWN';

    return policyPreviewActionLabels[key] || formatPolicyPreviewUnknownCode(key);
}

function getPolicyPreviewReasonLabel(reasonCode) {
    const key = String(reasonCode || '').trim() || 'UNKNOWN';
    if (typeof EmploymentReviewGuidance !== 'undefined') return EmploymentReviewGuidance.describe(key).message;
    return policyPreviewReasonLabels[key] || 'Δεν προσδιορίστηκε συγκεκριμένη αιτία. Ζητήστε τεχνικό έλεγχο.';
}

function getPolicyPreviewFlagLabel(flagKey) {
    const key = String(flagKey || '').trim();

    return policyPreviewFlagLabels[key] || formatPolicyPreviewUnknownCode(key);
}

function getPolicyPreviewFieldLabel(fieldKey) {
    const key = String(fieldKey || '').trim();
    const auditFieldLabel = auditLabel(key);

    if (policyPreviewFieldLabels[key]) return policyPreviewFieldLabels[key];
    if (auditFieldLabel && auditFieldLabel !== key) return auditFieldLabel;

    return formatPolicyPreviewUnknownCode(key);
}

function getPolicyPreviewGroupTitle(group = {}) {
    const policyLabel = getPolicyPreviewPolicyLabel(group.policy_code);
    const scenarioLabel = getPolicyPreviewScenarioLabel(group.scenario_code);

    if (policyPreviewPolicyLabels[String(group.policy_code || '').trim() || 'UNKNOWN']) {
        return policyLabel;
    }
    if (policyPreviewScenarioLabels[String(group.scenario_code || '').trim() || 'UNKNOWN']) {
        return scenarioLabel;
    }

    return getPolicyPreviewStatusLabel(group.status).label;
}

function renderPolicyPreviewGroupDescription(group = {}) {
    const statusLabel = getPolicyPreviewStatusLabel(group.status).label;
    const policyLabel = getPolicyPreviewPolicyLabel(group.policy_code);
    const scenarioLabel = getPolicyPreviewScenarioLabel(group.scenario_code);
    const actionLabel = getPolicyPreviewActionLabel(group.action_type);
    const reasonLabel = getPolicyPreviewReasonLabel(group.reason_code);

    return [
        ['Κατάσταση', statusLabel],
        ['Πολιτική', policyLabel],
        ['Σενάριο', scenarioLabel],
        ['Ενέργεια', actionLabel],
        ['Αιτιολογία', reasonLabel]
    ]
        .filter(([, value]) => value && value !== '-')
        .map(([label, value]) => `${label}: ${value}`)
        .join(' · ');
}

function buildPolicyPreviewParams(baseParams) {
    return copyReviewGroupParams(new URLSearchParams({
        apo_hmeromhnia: baseParams.get('apo_hmeromhnia') || '',
        eos_hmeromhnia: baseParams.get('eos_hmeromhnia') || '',
        ypokatasthma: baseParams.get('ypokatasthma') || '',
        kodikos: baseParams.get('kodikos') || '',
        page: '1',
        limit: '200'
    }), baseParams);
}

async function fetchPolicyPreviewGrouping(baseParams) {
    const params = buildPolicyPreviewParams(baseParams);
    const response = await fetch(`/api/prodhlomena-oraria/review/policies/preview?${params.toString()}`, {
        method: 'GET',
        headers: {
            'CSRF-Token': csrfToken
        }
    });
    return policyPreviewSearchPresentation(await response.json());
}

function policyPreviewSearchPresentation(payload) {
    if (!payload.success) {
        throw new Error(payload.message || 'Αποτυχία ανάκτησης ομαδοποίησης πολιτικών.');
    }

    return {
        grouping: payload.grouping || null,
        atomicGroupProjection: payload.atomic_group_projection || null,
        previewRows: Array.isArray(payload.rows) ? payload.rows : []
    };
}

function buildPolicyPreviewApprovalsParams(baseParams) {
    return new URLSearchParams({
        apo_hmeromhnia: baseParams.get('apo_hmeromhnia') || '',
        eos_hmeromhnia: baseParams.get('eos_hmeromhnia') || '',
        ypokatasthma: baseParams.get('ypokatasthma') || '',
        decision_status: 'RECORDED',
        page: '1',
        limit: '200'
    });
}

async function fetchPolicyPreviewApprovals(baseParams) {
    const params = buildPolicyPreviewApprovalsParams(baseParams);
    const response = await fetch(
        `/api/prodhlomena-oraria/review/policies/approvals?${params.toString()}`,
        {
            method: 'GET',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'CSRF-Token': csrfToken
            }
        }
    );
    const payload = await response.json();

    if (!response.ok || !payload.success) {
        throw new Error(
            payload.message || 'Δεν ήταν δυνατή η ανάκτηση των καταγεγραμμένων αποφάσεων.'
        );
    }

    return {
        records: Array.isArray(payload.records) ? payload.records : [],
        total: Number(payload.total) || 0
    };
}

function buildPolicyPreviewApplyDryRunParams(baseParams) {
    return new URLSearchParams({
        apo_hmeromhnia: baseParams.get('apo_hmeromhnia') || '',
        eos_hmeromhnia: baseParams.get('eos_hmeromhnia') || '',
        page: '1',
        limit: '20'
    });
}

async function fetchPolicyPreviewApplyDryRun(baseParams) {
    const params = buildPolicyPreviewApplyDryRunParams(baseParams);
    const response = await fetch(
        `/api/prodhlomena-oraria/review/policies/apply-dry-run?${params.toString()}`,
        {
            method: 'GET',
            credentials: 'same-origin',
            headers: {
                Accept: 'application/json',
                'CSRF-Token': csrfToken
            }
        }
    );
    const payload = await response.json();

    if (!response.ok || !payload.success) {
        throw new Error('Δεν ήταν δυνατή η ανάκτηση της προεπισκόπησης εφαρμογής.');
    }

    return payload;
}

function buildPolicyPreviewApprovalsMap(records = []) {
    const approvalsByGroupId = new Map();

    records.forEach((record) => {
        if (String(record?.decision_status || '').trim() !== 'RECORDED') return;

        const groupId = String(record?.group_id || '').trim();
        if (!groupId) return;

        const existing = approvalsByGroupId.get(groupId) || {
            latest: null,
            historyDecisionTypes: new Set(),
            blockingDecisionTypes: new Set(),
            count: 0
        };
        const decisionType = String(record?.decision_type || '').trim();
        const reuseScope = String(record?.reuse_scope || '').trim();
        const reuseStatus = String(record?.reuse_status || '').trim();
        const blocksNewDecision =
            reuseScope !== 'FUTURE_IDENTICAL' || reuseStatus === 'ACTIVE';

        if (decisionType) existing.historyDecisionTypes.add(decisionType);
        if (decisionType && blocksNewDecision) {
            existing.blockingDecisionTypes.add(decisionType);
        }
        existing.count += 1;

        const existingTime = new Date(existing.latest?.created_at || 0).getTime() || 0;
        const recordTime = new Date(record.created_at || 0).getTime() || 0;
        if (!existing.latest || recordTime > existingTime) existing.latest = record;

        approvalsByGroupId.set(groupId, existing);
    });

    return approvalsByGroupId;
}

async function refreshPolicyPreviewApprovals(baseParams, { isCurrent = () => true } = {}) {
    const result = await fetchPolicyPreviewApprovals(baseParams);
    if (!isCurrent()) return;
    currentPolicyPreviewApprovalRecords = result.records;
    currentPolicyPreviewApprovalTotal = result.total;
    currentPolicyPreviewApprovalsByGroupId = buildPolicyPreviewApprovalsMap(result.records);
    currentPolicyPreviewApprovalsError = '';
}

function formatPolicyPreviewDateTime(value) {
    const date = new Date(value);
    if (!value || Number.isNaN(date.getTime())) return '-';

    return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(
        2,
        '0'
    )}/${date.getFullYear()} ${String(date.getHours()).padStart(2, '0')}:${String(
        date.getMinutes()
    ).padStart(2, '0')}`;
}

function getPolicyPreviewDecisionLabel(decisionType) {
    const key = String(decisionType || '').trim();
    return policyPreviewDecisionLabels[key] || 'Άγνωστη απόφαση';
}

function getPolicyPreviewDecisionButtons(group = {}) {
    const hasProposal = (Array.isArray(group.items) ? group.items : []).some(
        (item) => Object.keys(item?.proposed_values || {}).length > 0
    );
    const buttons = policyPreviewDecisionButtons.filter(({ type }) =>
        hasProposal
            ? type !== 'MARK_REVIEWED'
            : ['MARK_REVIEWED', 'NEEDS_MORE_REVIEW'].includes(type)
    );

    if (String(group.status || '').trim() === 'OK') {
        buttons.splice(1, 0, { type: 'MARK_OK', className: 'policy-preview-decision-info' });
    }

    return buttons;
}

function getPolicyPreviewDecisionStatusLabel(status) {
    const key = String(status || '').trim();
    if (key === 'RECORDED') return 'Καταγεγραμμένη';
    if (key === 'CANCELLED') return 'Ακυρωμένη';
    return '-';
}

function getPolicyPreviewHistoryUsers() {
    return [
        ...new Set(
            currentPolicyPreviewApprovalRecords
                .map((record) => String(record?.created_by_user_name || '').trim())
                .filter(Boolean)
        )
    ].sort((left, right) => left.localeCompare(right, 'el', { sensitivity: 'base' }));
}

function getFilteredPolicyPreviewApprovalRecords() {
    const decisionType = currentApprovalHistoryFilters.decisionType;
    const userName = currentApprovalHistoryFilters.userName;
    const searchText = currentApprovalHistoryFilters.searchText.trim().toLocaleLowerCase('el');

    return currentPolicyPreviewApprovalRecords.filter((record) => {
        if (decisionType && record.decision_type !== decisionType) return false;
        if (userName && record.created_by_user_name !== userName) return false;
        if (!searchText) return true;

        const searchableText = [
            record.notes,
            record.policy_code,
            getPolicyPreviewPolicyLabel(record.policy_code),
            record.scenario_code,
            getPolicyPreviewScenarioLabel(record.scenario_code),
            record.action_type,
            getPolicyPreviewActionLabel(record.action_type),
            record.reason_code,
            getPolicyPreviewReasonLabel(record.reason_code),
            record.group_id,
            record.created_by_user_name
        ]
            .map((value) => String(value || '').toLocaleLowerCase('el'))
            .join(' ');

        return searchableText.includes(searchText);
    });
}

function getPolicyPreviewApprovalRecordCounts(record = {}) {
    const items = Array.isArray(record.items) ? record.items : [];
    const employeeCount = new Set(
        items.map((item) => String(item?.employee_kodikos || '').trim()).filter(Boolean)
    ).size;

    return {
        items: Number(record.snapshot_summary?.items_count) || items.length,
        employees: Number(record.snapshot_summary?.employees_count) || employeeCount
    };
}

function truncatePolicyPreviewHistoryText(value, maxLength = 90) {
    const text = String(value || '').trim();
    if (text.length <= maxLength) return text || '-';
    return `${text.slice(0, maxLength - 1)}…`;
}

function renderPolicyPreviewApprovalHistorySummary() {
    const records = currentPolicyPreviewApprovalRecords;

    if (records.length === 0) {
        return '<span class="small text-muted">Δεν υπάρχουν καταγεγραμμένες αποφάσεις για την τρέχουσα περίοδο.</span>';
    }

    const recordedCount = records.filter((record) => record.decision_status === 'RECORDED').length;
    const countsByDecision = records.reduce((counts, record) => {
        const key = String(record?.decision_type || '').trim();
        if (key) counts[key] = (counts[key] || 0) + 1;
        return counts;
    }, {});
    const countsByUser = records.reduce((counts, record) => {
        const key = String(record?.created_by_user_name || '').trim();
        if (key) counts[key] = (counts[key] || 0) + 1;
        return counts;
    }, {});
    const latestRecord = [...records].sort(
        (left, right) => new Date(right.created_at || 0) - new Date(left.created_at || 0)
    )[0];

    return `
        <span class="badge text-bg-light border">Σύνολο αποφάσεων: ${escapeHtml(
            currentPolicyPreviewApprovalTotal
        )}</span>
        <span class="badge text-bg-light border">Καταγεγραμμένες: ${escapeHtml(
            recordedCount
        )}</span>
        ${Object.entries(countsByDecision)
            .map(
                ([type, count]) => `
                    <span class="badge text-bg-light border">
                        ${escapeHtml(getPolicyPreviewDecisionLabel(type))}: ${escapeHtml(count)}
                    </span>
                `
            )
            .join('')}
        ${Object.entries(countsByUser)
            .map(
                ([userName, count]) => `
                    <span class="badge text-bg-light border">
                        ${escapeHtml(userName)}: ${escapeHtml(count)}
                    </span>
                `
            )
            .join('')}
        <span class="badge text-bg-light border">
            Τελευταία καταγραφή: ${escapeHtml(formatPolicyPreviewDateTime(latestRecord?.created_at))}
        </span>
    `;
}

function renderPolicyPreviewApprovalHistoryResults() {
    const records = getFilteredPolicyPreviewApprovalRecords();

    if (records.length === 0) {
        return '<div class="small text-muted border rounded p-2">Δεν βρέθηκαν αποφάσεις για τα επιλεγμένα φίλτρα.</div>';
    }

    return `
        <div class="small text-muted mb-1">Εμφανίζονται ${escapeHtml(records.length)} εγγραφές.</div>
        <div class="policy-preview-history-table-wrapper">
            <table class="table table-sm table-bordered align-middle mb-0 policy-preview-history-table">
                <thead>
                    <tr>
                        <th>Ημερομηνία / ώρα</th>
                        <th>Απόφαση</th>
                        <th>Χρήστης</th>
                        <th>Ομάδα / κατάσταση</th>
                        <th>Πολιτική</th>
                        <th>Σενάριο</th>
                        <th>Εγγραφές</th>
                        <th>Εργαζόμενοι</th>
                        <th>Σημειώσεις</th>
                        <th>Ενέργειες</th>
                    </tr>
                </thead>
                <tbody>
                    ${records
                        .map((record) => {
                            const counts = getPolicyPreviewApprovalRecordCounts(record);
                            return `
                                <tr>
                                    <td>${escapeHtml(formatPolicyPreviewDateTime(record.created_at))}</td>
                                    <td>${escapeHtml(getPolicyPreviewDecisionLabel(record.decision_type))}</td>
                                    <td>${escapeHtml(record.created_by_user_name || '-')}</td>
                                    <td>${escapeHtml(
                                        getPolicyPreviewStatusLabel(record.status).label
                                    )}</td>
                                    <td>${escapeHtml(
                                        getPolicyPreviewPolicyLabel(record.policy_code)
                                    )}</td>
                                    <td>${escapeHtml(
                                        getPolicyPreviewScenarioLabel(record.scenario_code)
                                    )}</td>
                                    <td>${escapeHtml(counts.items)}</td>
                                    <td>${escapeHtml(counts.employees)}</td>
                                    <td class="policy-preview-history-notes" title="${escapeHtml(
                                        record.notes || ''
                                    )}">${escapeHtml(truncatePolicyPreviewHistoryText(record.notes))}</td>
                                    <td class="text-nowrap">
                                        <button
                                            type="button"
                                            class="btn btn-sm policy-preview-details-btn policy-preview-history-details-btn"
                                            data-approval-id="${escapeHtml(record._id || '')}">
                                            Λεπτομέρειες
                                        </button>
                                        <button
                                            type="button"
                                            class="btn btn-sm btn-outline-secondary policy-preview-history-group-btn"
                                            data-group-id="${escapeHtml(record.group_id || '')}">
                                            Άνοιγμα ομάδας
                                        </button>
                                    </td>
                                </tr>
                            `;
                        })
                        .join('')}
                </tbody>
            </table>
        </div>
    `;
}

function renderPolicyPreviewApprovalHistoryContent() {
    const users = getPolicyPreviewHistoryUsers();
    const limitNote =
        currentPolicyPreviewApprovalTotal > currentPolicyPreviewApprovalRecords.length
            ? '<div class="small text-muted mb-2">Εμφανίζονται έως 200 καταγεγραμμένες αποφάσεις για την τρέχουσα περίοδο.</div>'
            : '';

    return `
        ${limitNote}
        <div class="policy-preview-history-filters">
            <div>
                <label class="form-label small mb-1" for="policyPreviewHistoryDecisionFilter">Απόφαση</label>
                <select class="form-select form-select-sm" id="policyPreviewHistoryDecisionFilter">
                    <option value="">Όλες οι αποφάσεις</option>
                    ${Object.entries(policyPreviewDecisionLabels)
                        .map(
                            ([type, label]) => `
                                <option value="${escapeHtml(type)}" ${
                                    currentApprovalHistoryFilters.decisionType === type ? 'selected' : ''
                                }>${escapeHtml(label)}</option>
                            `
                        )
                        .join('')}
                </select>
            </div>
            <div>
                <label class="form-label small mb-1" for="policyPreviewHistoryUserFilter">Χρήστης</label>
                <select class="form-select form-select-sm" id="policyPreviewHistoryUserFilter">
                    <option value="">Όλοι οι χρήστες</option>
                    ${users
                        .map(
                            (userName) => `
                                <option value="${escapeHtml(userName)}" ${
                                    currentApprovalHistoryFilters.userName === userName ? 'selected' : ''
                                }>${escapeHtml(userName)}</option>
                            `
                        )
                        .join('')}
                </select>
            </div>
            <div>
                <label class="form-label small mb-1" for="policyPreviewHistorySearch">Αναζήτηση</label>
                <input
                    type="search"
                    class="form-control form-control-sm"
                    id="policyPreviewHistorySearch"
                    value="${escapeHtml(currentApprovalHistoryFilters.searchText)}"
                    placeholder="Σημειώσεις, πολιτική ή σενάριο">
            </div>
        </div>
        <div id="policyPreviewApprovalHistoryResults">
            ${renderPolicyPreviewApprovalHistoryResults()}
        </div>
    `;
}

function renderPolicyPreviewApprovalHistorySection() {
    return `
        <section class="policy-preview-history-card" aria-labelledby="policyPreviewHistoryTitle">
            <div class="policy-preview-history-header">
                <div class="fw-semibold" id="policyPreviewHistoryTitle">Ιστορικό Αποφάσεων Ελέγχου</div>
                <button
                    type="button"
                    class="btn btn-sm btn-outline-secondary policy-preview-history-toggle"
                    aria-expanded="${String(currentApprovalHistoryExpanded)}">
                    ${currentApprovalHistoryExpanded ? 'Απόκρυψη' : 'Εμφάνιση'}
                </button>
            </div>
            <div class="policy-preview-history-summary">
                ${renderPolicyPreviewApprovalHistorySummary()}
            </div>
            <div class="policy-preview-history-content ${
                currentApprovalHistoryExpanded ? '' : 'd-none'
            }">
                ${renderPolicyPreviewApprovalHistoryContent()}
            </div>
        </section>
    `;
}

function showPolicyPreviewApprovalHistoryDetails(record = {}) {
    const items = Array.isArray(record.items) ? record.items : [];
    const visibleItems = items.slice(0, 50);
    const counts = getPolicyPreviewApprovalRecordCounts(record);
    const html = `
        <div class="text-start">
            <table class="table table-sm table-bordered align-middle mb-3">
                <tbody>
                    <tr><th>Απόφαση</th><td>${escapeHtml(
                        getPolicyPreviewDecisionLabel(record.decision_type)
                    )}</td></tr>
                    <tr><th>Κατάσταση</th><td>${escapeHtml(
                        getPolicyPreviewDecisionStatusLabel(record.decision_status)
                    )}</td></tr>
                    <tr><th>Χρήστης</th><td>${escapeHtml(
                        record.created_by_user_name || '-'
                    )}</td></tr>
                    <tr><th>Ημερομηνία</th><td>${escapeHtml(
                        formatPolicyPreviewDateTime(record.created_at)
                    )}</td></tr>
                    <tr><th>Περίοδος</th><td>${escapeHtml(
                        formatPolicyPreviewDate(record.apo_hmeromhnia)
                    )} – ${escapeHtml(formatPolicyPreviewDate(record.eos_hmeromhnia))}</td></tr>
                    <tr><th>Πολιτική</th><td>${escapeHtml(getPolicyPreviewPolicyLabel(record.policy_code))}</td></tr>
                    <tr><th>Σενάριο</th><td>${escapeHtml(getPolicyPreviewScenarioLabel(record.scenario_code))}</td></tr>
                    <tr><th>Ενέργεια</th><td>${escapeHtml(getPolicyPreviewActionLabel(record.action_type))}</td></tr>
                    <tr><th>Αιτιολογία</th><td>${escapeHtml(getPolicyPreviewReasonLabel(record.reason_code))}</td></tr>
                    <tr><th>Εγγραφές</th><td>${escapeHtml(counts.items)}</td></tr>
                    <tr><th>Εργαζόμενοι</th><td>${escapeHtml(counts.employees)}</td></tr>
                    <tr><th>Σημειώσεις</th><td>${escapeHtml(record.notes || '-')}</td></tr>
                </tbody>
            </table>
            <div class="fw-semibold mb-1">Αποτύπωση εγγραφών</div>
            <div class="table-responsive policy-preview-history-details-items">
                <table class="table table-sm table-bordered align-middle mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>Κωδικός</th>
                            <th>Ημ/νία</th>
                            <th>Προδηλωμένο</th>
                            <th>Απολογιστικό</th>
                            <th>Ώρες καρτών</th>
                            <th>Προτεινόμενες τιμές</th>
                            <th>Ενδείξεις</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${visibleItems
                            .map(
                                (item) => `
                                    <tr>
                                        <td>${escapeHtml(item.employee_kodikos || '-')}</td>
                                        <td>${escapeHtml(formatPolicyPreviewDate(item.hmeromhnia))}</td>
                                        <td>${escapeHtml(item.kathgoria_ergasias || '-')}</td>
                                        <td>${escapeHtml(
                                            item.kathgoria_ergasias_apologistika || '-'
                                        )}</td>
                                        <td>${escapeHtml(
                                            formatPolicyPreviewHours(item.cards_ores_ergasias)
                                        )}</td>
                                        <td>${renderPolicyPreviewCompactValues(
                                            item.proposed_values
                                        )}</td>
                                        <td>${renderPolicyPreviewFlags(item.flags)}</td>
                                    </tr>
                                `
                            )
                            .join('')}
                    </tbody>
                </table>
            </div>
            ${
                items.length > visibleItems.length
                    ? `<div class="small text-muted mt-1">Εμφανίζονται οι πρώτες ${escapeHtml(
                          visibleItems.length
                      )} από ${escapeHtml(items.length)} εγγραφές.</div>`
                    : ''
            }
        </div>
    `;

    employmentReviewSwal({
        title: 'Λεπτομέρειες καταγεγραμμένης απόφασης',
        html,
        width: '72rem',
        confirmButtonText: 'Κλείσιμο',
        customClass: {
            popup: 'policy-preview-approval-details-swal',
            htmlContainer: 'policy-preview-approval-details-swal-body'
        }
    });
}

function openPolicyPreviewGroupFromHistory(root, groupId) {
    const normalizedGroupId = String(groupId || '').trim();
    const groupCard = [...root.querySelectorAll('.policy-preview-group-card')].find(
        (card) => String(card.dataset.groupId || '').trim() === normalizedGroupId
    );

    if (!normalizedGroupId || !groupCard) {
        employmentReviewSwal({
            icon: 'info',
            title: 'Η ομάδα δεν είναι διαθέσιμη',
            text: 'Η ομάδα δεν υπάρχει στην τρέχουσα σελίδα αποτελεσμάτων.'
        });
        return;
    }

    const itemsContainer = groupCard.querySelector('.policy-preview-group-items');
    const toggleButton = groupCard.querySelector('.policy-preview-group-toggle');

    if (itemsContainer?.classList.contains('d-none')) {
        itemsContainer.classList.remove('d-none');
        toggleButton?.setAttribute('aria-expanded', 'true');
        if (toggleButton) toggleButton.textContent = 'Κλείσιμο';
    }

    groupCard.classList.remove('policy-preview-group-highlight');
    window.requestAnimationFrame(() => {
        groupCard.classList.add('policy-preview-group-highlight');
        groupCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    window.setTimeout(() => {
        groupCard.classList.remove('policy-preview-group-highlight');
    }, 3000);
}

function bindPolicyPreviewHistoryDetails(root) {
    root.querySelectorAll('.policy-preview-history-details-btn').forEach((button) => {
        button.addEventListener('click', () => {
            const approvalId = String(button.dataset.approvalId || '').trim();
            const record = currentPolicyPreviewApprovalRecords.find(
                (entry) => String(entry?._id || '').trim() === approvalId
            );

            if (record) showPolicyPreviewApprovalHistoryDetails(record);
        });
    });

    root.querySelectorAll('.policy-preview-history-group-btn').forEach((button) => {
        button.addEventListener('click', () => {
            const groupsRoot =
                root.closest('#policyPreviewGroupsContainer') ||
                document.getElementById('policyPreviewGroupsContainer');

            if (groupsRoot) openPolicyPreviewGroupFromHistory(groupsRoot, button.dataset.groupId);
        });
    });
}

function updatePolicyPreviewApprovalHistoryResults(container) {
    const results = container.querySelector('#policyPreviewApprovalHistoryResults');
    if (!results) return;

    results.innerHTML = renderPolicyPreviewApprovalHistoryResults();
    bindPolicyPreviewHistoryDetails(results);
}

function bindPolicyPreviewApprovalHistoryEvents(container) {
    const toggle = container.querySelector('.policy-preview-history-toggle');
    const content = container.querySelector('.policy-preview-history-content');

    toggle?.addEventListener('click', () => {
        currentApprovalHistoryExpanded = !currentApprovalHistoryExpanded;
        content?.classList.toggle('d-none', !currentApprovalHistoryExpanded);
        toggle.setAttribute('aria-expanded', String(currentApprovalHistoryExpanded));
        toggle.textContent = currentApprovalHistoryExpanded ? 'Απόκρυψη' : 'Εμφάνιση';
    });

    container
        .querySelector('#policyPreviewHistoryDecisionFilter')
        ?.addEventListener('change', (event) => {
            currentApprovalHistoryFilters.decisionType = event.target.value;
            updatePolicyPreviewApprovalHistoryResults(container);
        });

    container
        .querySelector('#policyPreviewHistoryUserFilter')
        ?.addEventListener('change', (event) => {
            currentApprovalHistoryFilters.userName = event.target.value;
            updatePolicyPreviewApprovalHistoryResults(container);
        });

    container.querySelector('#policyPreviewHistorySearch')?.addEventListener('input', (event) => {
        currentApprovalHistoryFilters.searchText = event.target.value;
        updatePolicyPreviewApprovalHistoryResults(container);
    });

    bindPolicyPreviewHistoryDetails(container);
}

const policyPreviewApplyDryRunItemStatusLabels = Object.freeze({
    WOULD_CHANGE: 'Θα άλλαζε',
    NO_CHANGE: 'Ήδη ίδιο',
    SKIPPED: 'Παραλείφθηκε'
});

const policyPreviewApplyDryRunFieldActionLabels = Object.freeze({
    WOULD_SET: 'Θα οριστεί',
    ALREADY_SAME: 'Ήδη ίδια',
    SKIPPED: 'Παραλείφθηκε'
});

function getPolicyPreviewApplyDryRunItemStatusLabel(status) {
    const key = String(status || '').trim();
    return policyPreviewApplyDryRunItemStatusLabels[key] || 'Άγνωστη κατάσταση';
}

function getPolicyPreviewApplyDryRunFieldActionLabel(action) {
    const key = String(action || '').trim();
    return policyPreviewApplyDryRunFieldActionLabels[key] || 'Άγνωστη ενέργεια';
}

function formatPolicyPreviewDryRunReason(reason) {
    const text = String(reason || '').trim();
    if (!text) return '-';
    if (looksLikeInternalReviewCode(text)) return reviewHrUnknownReasonLabel;

    const exactTranslations = {
        'Δεν υπάρχουν proposed_values για αξιολόγηση.':
            'Δεν υπάρχουν προτεινόμενες τιμές για αξιολόγηση.',
        'Μη έγκυρο prodhlomena_oraria_id.':
            'Μη έγκυρο ID εγγραφής προδηλωμένου ωραρίου.',
        'Το πεδίο δεν υποστηρίζεται από το dry-run apply allowlist.':
            'Το πεδίο δεν υποστηρίζεται από τη λίστα πεδίων της προεπισκόπησης εφαρμογής.'
    };

    if (exactTranslations[text]) return exactTranslations[text];

    return text
        .replaceAll('proposed_values', 'προτεινόμενες τιμές')
        .replaceAll('field_diffs', 'διαφορές πεδίων')
        .replaceAll('prodhlomena_oraria_id', 'ID εγγραφής προδηλωμένου ωραρίου')
        .replaceAll('dry-run apply allowlist', 'λίστα υποστηριζόμενων πεδίων της προεπισκόπησης')
        .replaceAll('current_value', 'τρέχουσα τιμή')
        .replaceAll('proposed_value', 'προτεινόμενη τιμή');
}

function getPolicyPreviewApplyDryRunGroupLabel(groupId) {
    const normalizedGroupId = String(groupId || '').trim();
    const groups = Array.isArray(currentPolicyPreviewGrouping?.groups)
        ? currentPolicyPreviewGrouping.groups
        : [];
    const group = groups.find(
        (entry) => String(entry?.group_id || '').trim() === normalizedGroupId
    );

    if (!group) return 'Ομάδα εκτός τρέχουσας σελίδας';
    return `${getPolicyPreviewGroupTitle(group)} · ${getPolicyPreviewStatusLabel(group.status).label}`;
}

function getPolicyPreviewApplyDryRunSummaryValue(summary, key) {
    const value = Number(summary?.[key]);
    return Number.isFinite(value) ? value : 0;
}

function renderPolicyPreviewApplyDryRunSummary(summary = {}) {
    const entries = [
        ['Εγκρίσεις που βρέθηκαν', 'approvals_found'],
        ['Εγκρίσεις που εμφανίζονται', 'approvals_returned'],
        ['Εγγραφές', 'items_total'],
        ['Θα άλλαζαν', 'items_with_changes'],
        ['Ήδη ίδιες', 'items_without_changes'],
        ['Παραλείφθηκαν', 'items_skipped'],
        ['Πεδία συνολικά', 'fields_total'],
        ['Πεδία που θα άλλαζαν', 'fields_would_change'],
        ['Πεδία ήδη ίδια', 'fields_already_same'],
        ['Πεδία που παραλείφθηκαν', 'fields_skipped']
    ];

    return entries
        .map(
            ([label, key]) => `
                <span class="badge text-bg-light border">
                    ${escapeHtml(label)}: ${escapeHtml(
                        getPolicyPreviewApplyDryRunSummaryValue(summary, key)
                    )}
                </span>
            `
        )
        .join('');
}

function formatPolicyPreviewApplyDryRunValue(value, field = '') {
    if (value === null || value === undefined || value === '') return '-';
    if (typeof value === 'boolean') return value ? 'ΝΑΙ' : 'ΟΧΙ';

    const fieldKey = String(field || '').trim();
    if (fieldKey.startsWith('ores_') && Number.isFinite(Number(value))) {
        return Number(value).toFixed(2);
    }

    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch (_error) {
            return '-';
        }
    }

    return String(value).trim() || '-';
}

function getPolicyPreviewApplyDryRunApprovalCounts(approval = {}) {
    const summary = approval.summary || {};
    return {
        items: getPolicyPreviewApplyDryRunSummaryValue(summary, 'items_total'),
        changes: getPolicyPreviewApplyDryRunSummaryValue(summary, 'items_with_changes'),
        same: getPolicyPreviewApplyDryRunSummaryValue(summary, 'items_without_changes'),
        skipped: getPolicyPreviewApplyDryRunSummaryValue(summary, 'items_skipped')
    };
}

function renderPolicyPreviewApplyDryRunApprovals() {
    const approvals = Array.isArray(currentPolicyPreviewApplyDryRun?.approvals)
        ? currentPolicyPreviewApplyDryRun.approvals
        : [];

    if (approvals.length === 0) {
        return `
            <div class="small text-muted border rounded p-2">
                Δεν υπάρχουν εγκεκριμένες προτάσεις για προεπισκόπηση εφαρμογής στην τρέχουσα περίοδο.
            </div>
        `;
    }

    return `
        <div class="policy-preview-history-table-wrapper">
            <table class="table table-sm table-bordered align-middle mb-0 policy-preview-history-table">
                <thead>
                    <tr>
                        <th>Ημερομηνία απόφασης</th>
                        <th>Χρήστης</th>
                        <th>Ομάδα</th>
                        <th>Σημειώσεις</th>
                        <th>Εγγραφές</th>
                        <th>Θα άλλαζαν</th>
                        <th>Ήδη ίδιες</th>
                        <th>Παραλείφθηκαν</th>
                        <th>Λεπτομέρειες</th>
                    </tr>
                </thead>
                <tbody>
                    ${approvals
                        .map((approval, approvalIndex) => {
                            const counts = getPolicyPreviewApplyDryRunApprovalCounts(approval);
                            return `
                                <tr>
                                    <td>${escapeHtml(
                                        formatPolicyPreviewDateTime(approval.created_at)
                                    )}</td>
                                    <td>${escapeHtml(approval.created_by_user_name || '-')}</td>
                                    <td>${escapeHtml(
                                        getPolicyPreviewApplyDryRunGroupLabel(approval.group_id)
                                    )}</td>
                                    <td title="${escapeHtml(approval.notes || '')}">${escapeHtml(
                                        truncatePolicyPreviewHistoryText(approval.notes)
                                    )}</td>
                                    <td>${escapeHtml(counts.items)}</td>
                                    <td>${escapeHtml(counts.changes)}</td>
                                    <td>${escapeHtml(counts.same)}</td>
                                    <td>${escapeHtml(counts.skipped)}</td>
                                    <td class="text-nowrap">
                                        <button
                                            type="button"
                                            class="btn btn-sm policy-preview-details-btn policy-preview-dry-run-details-btn"
                                            data-approval-index="${escapeHtml(approvalIndex)}">
                                            Λεπτομέρειες
                                        </button>
                                    </td>
                                </tr>
                            `;
                        })
                        .join('')}
                </tbody>
            </table>
        </div>
    `;
}

function renderPolicyPreviewApplyDryRunSection() {
    if (currentPolicyPreviewApplyDryRunError) {
        return `
            <section class="policy-preview-history-card" aria-labelledby="policyPreviewDryRunTitle">
                <div class="policy-preview-history-header">
                    <div class="fw-semibold" id="policyPreviewDryRunTitle">
                        Προεπισκόπηση Εφαρμογής Εγκεκριμένων Προτάσεων
                    </div>
                </div>
                <div class="alert alert-warning py-1 px-2 small m-2">
                    ${escapeHtml(currentPolicyPreviewApplyDryRunError)}
                </div>
            </section>
        `;
    }

    const summary = currentPolicyPreviewApplyDryRun?.summary || {};
    return `
        <section class="policy-preview-history-card" aria-labelledby="policyPreviewDryRunTitle">
            <div class="policy-preview-history-header">
                <div class="fw-semibold" id="policyPreviewDryRunTitle">
                    Προεπισκόπηση Εφαρμογής Εγκεκριμένων Προτάσεων
                </div>
                <button
                    type="button"
                    class="btn btn-sm btn-outline-secondary policy-preview-dry-run-toggle"
                    aria-expanded="${String(currentPolicyPreviewApplyDryRunExpanded)}">
                    ${currentPolicyPreviewApplyDryRunExpanded ? 'Απόκρυψη' : 'Εμφάνιση'}
                </button>
            </div>
            <div class="alert alert-info py-1 px-2 small mx-2 mt-2 mb-1">
                Η προεπισκόπηση είναι μόνο ενημερωτική. Δεν εφαρμόζεται καμία αλλαγή στα Προδηλωμένα.
            </div>
            <div class="policy-preview-history-summary">
                ${renderPolicyPreviewApplyDryRunSummary(summary)}
            </div>
            <div class="policy-preview-history-content ${
                currentPolicyPreviewApplyDryRunExpanded ? '' : 'd-none'
            }">
                ${renderPolicyPreviewApplyDryRunApprovals()}
            </div>
        </section>
    `;
}

function renderPolicyPreviewApplyDryRunFieldDiffs(fieldDiffs = []) {
    if (!Array.isArray(fieldDiffs) || fieldDiffs.length === 0) {
        return '<div class="small text-muted">Δεν υπάρχουν διαφορές πεδίων.</div>';
    }

    return `
        <div class="table-responsive">
            <table class="table table-sm table-bordered align-middle mb-0">
                <thead class="table-light">
                    <tr>
                        <th>Πεδίο</th>
                        <th>Τρέχουσα τιμή</th>
                        <th>Προτεινόμενη τιμή</th>
                        <th>Ενέργεια</th>
                        <th>Αιτιολογία</th>
                    </tr>
                </thead>
                <tbody>
                    ${fieldDiffs
                        .map(
                            (diff) => `
                                <tr>
                                    <td title="${escapeHtml(diff.field || '')}">${escapeHtml(
                                        diff.label || getPolicyPreviewFieldLabel(diff.field)
                                    )}</td>
                                    <td>${escapeHtml(
                                        formatPolicyPreviewApplyDryRunValue(
                                            diff.current_value,
                                            diff.field
                                        )
                                    )}</td>
                                    <td>${escapeHtml(
                                        formatPolicyPreviewApplyDryRunValue(
                                            diff.proposed_value,
                                            diff.field
                                        )
                                    )}</td>
                                    <td title="${escapeHtml(diff.action || '')}">${escapeHtml(
                                        getPolicyPreviewApplyDryRunFieldActionLabel(diff.action)
                                    )}</td>
                                    <td>${escapeHtml(
                                        formatPolicyPreviewDryRunReason(diff.reason)
                                    )}</td>
                                </tr>
                            `
                        )
                        .join('')}
                </tbody>
            </table>
        </div>
    `;
}

function showPolicyPreviewApplyDryRunDetails(approval = {}) {
    const items = Array.isArray(approval.items) ? approval.items : [];
    const counts = getPolicyPreviewApplyDryRunApprovalCounts(approval);
    const itemsHtml = items.length
        ? items
              .map(
                  (item) => `
                      <div class="border rounded p-2 mb-2">
                          <div class="d-flex flex-wrap gap-2 align-items-center mb-1">
                              <span class="fw-semibold">Κωδικός: ${escapeHtml(
                                  item.employee_kodikos || '-'
                              )}</span>
                              <span>Ημ/νία: ${escapeHtml(
                                  formatPolicyPreviewDate(item.hmeromhnia)
                              )}</span>
                              <span class="badge text-bg-light border">${escapeHtml(
                                  getPolicyPreviewApplyDryRunItemStatusLabel(item.status)
                              )}</span>
                          </div>
                          <div class="small mb-2">${escapeHtml(
                              formatPolicyPreviewDryRunReason(item.reason)
                          )}</div>
                          ${renderPolicyPreviewApplyDryRunFieldDiffs(item.field_diffs)}
                      </div>
                  `
              )
              .join('')
        : '<div class="small text-muted">Δεν υπάρχουν εγγραφές σε αυτή την έγκριση.</div>';
    const html = `
        <div class="text-start">
            <table class="table table-sm table-bordered align-middle mb-2">
                <tbody>
                    <tr><th>Ομάδα</th><td>${escapeHtml(
                        getPolicyPreviewApplyDryRunGroupLabel(approval.group_id)
                    )}</td></tr>
                    <tr><th>Τύπος απόφασης</th><td>${escapeHtml(
                        getPolicyPreviewDecisionLabel(approval.decision_type)
                    )}</td></tr>
                    <tr><th>Ημερομηνία</th><td>${escapeHtml(
                        formatPolicyPreviewDateTime(approval.created_at)
                    )}</td></tr>
                    <tr><th>Χρήστης</th><td>${escapeHtml(
                        approval.created_by_user_name || '-'
                    )}</td></tr>
                    <tr><th>Σημειώσεις</th><td>${escapeHtml(
                        approval.notes || '-'
                    )}</td></tr>
                    <tr><th>Εγγραφές</th><td>${escapeHtml(counts.items)}</td></tr>
                    <tr><th>Θα άλλαζαν</th><td>${escapeHtml(counts.changes)}</td></tr>
                    <tr><th>Ήδη ίδιες</th><td>${escapeHtml(counts.same)}</td></tr>
                    <tr><th>Παραλείφθηκαν</th><td>${escapeHtml(counts.skipped)}</td></tr>
                </tbody>
            </table>
            <div class="fw-semibold mb-1">Εγγραφές και διαφορές πεδίων</div>
            <div class="policy-preview-dry-run-items">${itemsHtml}</div>
        </div>
    `;

    employmentReviewSwal({
        title: 'Λεπτομέρειες προεπισκόπησης εφαρμογής',
        html,
        width: '78rem',
        confirmButtonText: 'Κλείσιμο',
        customClass: {
            popup: 'policy-preview-dry-run-swal',
            htmlContainer: 'policy-preview-dry-run-swal-body'
        }
    });
}

function bindPolicyPreviewApplyDryRunEvents(container) {
    const toggle = container.querySelector('.policy-preview-dry-run-toggle');
    const content = toggle
        ?.closest('.policy-preview-history-card')
        ?.querySelector('.policy-preview-history-content');

    toggle?.addEventListener('click', () => {
        currentPolicyPreviewApplyDryRunExpanded = !currentPolicyPreviewApplyDryRunExpanded;
        content?.classList.toggle('d-none', !currentPolicyPreviewApplyDryRunExpanded);
        toggle.setAttribute('aria-expanded', String(currentPolicyPreviewApplyDryRunExpanded));
        toggle.textContent = currentPolicyPreviewApplyDryRunExpanded ? 'Απόκρυψη' : 'Εμφάνιση';
    });

    container.querySelectorAll('.policy-preview-dry-run-details-btn').forEach((button) => {
        button.addEventListener('click', () => {
            const approvalIndex = Number(button.dataset.approvalIndex);
            const approval = currentPolicyPreviewApplyDryRun?.approvals?.[approvalIndex];
            if (approval) showPolicyPreviewApplyDryRunDetails(approval);
        });
    });
}

function renderPolicyPreviewApprovalPanel(group = {}, groupIndex = 0) {
    const groupId = String(group.group_id || '').trim();
    const approvalState = currentPolicyPreviewApprovalsByGroupId.get(groupId);
    const latest = approvalState?.latest || null;
    const existingDecisionTypes = approvalState?.blockingDecisionTypes || new Set();
    const decisionDetails = latest
        ? `
            <div class="small mb-1">
                <span class="fw-semibold">Καταγεγραμμένες αποφάσεις:</span>
                ${escapeHtml(approvalState?.count || 0)}
            </div>
            <div class="policy-preview-approval-details">
                <span><span class="fw-semibold">Απόφαση:</span> ${escapeHtml(
                    getPolicyPreviewDecisionLabel(latest.decision_type)
                )}</span>
                <span><span class="fw-semibold">Κατάσταση:</span> Καταγεγραμμένη</span>
                <span><span class="fw-semibold">Χρήστης:</span> ${escapeHtml(
                    latest.created_by_user_name || '-'
                )}</span>
                <span><span class="fw-semibold">Ημερομηνία:</span> ${escapeHtml(
                    formatPolicyPreviewDateTime(latest.created_at)
                )}</span>
            </div>
            ${
                latest.reuse_scope === 'FUTURE_IDENTICAL' && latest.reuse_status === 'ACTIVE'
                    ? `<div class="small text-success fw-semibold mt-1">Ενεργή και για μελλοντικές ίδιες περιπτώσεις.</div>
                       ${userCanManageReusablePolicyApproval() ? `<button type="button" class="btn btn-sm btn-outline-danger mt-2 policy-preview-revoke-btn" data-approval-id="${escapeHtml(latest._id)}">Ανάκληση πολιτικής</button>` : ''}`
                    : ''
            }
            ${
                latest.notes
                    ? `<div class="small mt-1"><span class="fw-semibold">Σημειώσεις:</span> ${escapeHtml(
                          latest.notes
                      )}</div>`
                    : ''
            }
        `
        : '<div class="small text-muted">Δεν έχει καταγραφεί απόφαση για αυτή την ομάδα.</div>';

    const buttonsHtml = (userCanManageReusablePolicyApproval()
        ? getPolicyPreviewDecisionButtons(group)
        : [])
        .map(({ type, className }) => {
            const alreadyRecorded = existingDecisionTypes.has(type);
            const title = alreadyRecorded ? 'Έχει ήδη καταγραφεί.' : getPolicyPreviewDecisionLabel(type);

            return `
                <button
                    type="button"
                    class="btn btn-sm ${escapeHtml(
                        className
                    )} policy-preview-decision-btn"
                    data-group-index="${escapeHtml(groupIndex)}"
                    data-decision-type="${escapeHtml(type)}"
                    title="${escapeHtml(title)}"
                    ${alreadyRecorded ? 'disabled aria-disabled="true"' : ''}>
                    ${escapeHtml(getPolicyPreviewDecisionLabel(type))}
                    ${alreadyRecorded ? ' · Έχει ήδη καταγραφεί' : ''}
                </button>
            `;
        })
        .join('');

    return `
        <div class="policy-preview-approval-panel">
            <div class="small fw-semibold mb-1">Απόφαση ελέγχου</div>
            ${decisionDetails}
            <div class="policy-preview-decision-actions">
                ${buttonsHtml}
            </div>
        </div>
    `;
}

async function getPolicyPreviewCsrfToken() {
    if (csrfToken) return csrfToken;

    const response = await fetch('/csrf-token', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' }
    });
    const payload = await response.json();
    const freshToken = String(payload.csrfToken || '').trim();

    if (!response.ok || !freshToken) {
        throw new Error('Δεν ήταν δυνατή η ανάκτηση του CSRF token.');
    }

    return freshToken;
}

async function revokePolicyPreviewApproval(approvalId) {
    const confirmation = await employmentReviewSwal({
        icon: 'warning',
        title: 'Ανάκληση επαναχρησιμοποιήσιμης πολιτικής',
        text: 'Η πολιτική δεν θα εφαρμόζεται σε μελλοντικές περιπτώσεις.',
        input: 'textarea',
        inputLabel: 'Υποχρεωτική αιτιολογία',
        inputAttributes: { maxlength: '1000' },
        showCancelButton: true,
        confirmButtonText: 'Ανάκληση πολιτικής',
        cancelButtonText: 'Άκυρο',
        preConfirm: (value) => {
            const reason = String(value || '').trim();
            if (!reason) {
                Swal.showValidationMessage('Η αιτιολογία ανάκλησης είναι υποχρεωτική.');
                return false;
            }
            return reason;
        }
    });
    if (!confirmation.isConfirmed) return;
    const token = await getPolicyPreviewCsrfToken();
    const response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/policies/approvals/${encodeURIComponent(approvalId)}/revoke`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json',
            'CSRF-Token': token, 'x-csrf-token': token },
        body: JSON.stringify({ reason: confirmation.value })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Αποτυχία ανάκλησης πολιτικής.');
    if (currentPolicyPreviewBaseParams) {
        await refreshPolicyPreviewApprovals(currentPolicyPreviewBaseParams);
        const refreshed = await fetchPolicyPreviewGrouping(currentPolicyPreviewBaseParams);
        attachPolicyPreviewResults(currentReviewRows, refreshed.previewRows);
        renderCurrentReviewRows();
        renderPolicyPreviewGroups(refreshed.grouping, { atomicGroupProjection: refreshed.atomicGroupProjection });
        if (currentHrReviewLoaded && refreshed.atomicGroupProjection) {
            currentHrReviewProjection = refreshed.atomicGroupProjection;
            classifyHrReviewGroups();
            renderHrReviewWorkspace();
        }
    }
    await employmentReviewSwal({ icon: 'success', title: 'Η πολιτική ανακλήθηκε' });
}

async function confirmPolicyPreviewDecision(group, decisionType, options = {}) {
    const decisionLabel = getPolicyPreviewDecisionLabel(decisionType);
    const reusableDecisionTypes = new Set([
        'APPROVE_PREFILL', 'MARK_OK', 'MARK_REVIEWED', 'REJECT_PROPOSAL'
    ]);
    const forceAtomicReuse = options.forceAtomicReuse === true &&
        group?.decision_grain === 'ATOMIC_LINKED_SET' &&
        decisionType === 'APPROVE_PROPOSAL';
    const canReuse = forceAtomicReuse ||
        (group?.reusable_eligible === true && reusableDecisionTypes.has(decisionType));
    const decisionMessage =
        decisionType === 'APPROVE_PREFILL'
            ? 'Η πρόταση θα χαρακτηριστεί ως εγκεκριμένη για μελλοντική εφαρμογή, αλλά δεν θα εφαρμοστεί τώρα καμία αλλαγή στα Προδηλωμένα.'
            : 'Η απόφαση θα καταγραφεί στο ιστορικό approval/audit. Δεν θα εφαρμοστεί καμία αλλαγή στα Προδηλωμένα.';
    const result = await employmentReviewSwal({
        icon: 'warning',
        title: 'Καταγραφή απόφασης ελέγχου',
        html: `
            <div class="text-start">
                <div class="fw-semibold mb-2">${escapeHtml(decisionLabel)}</div>
                <div class="mb-2">${escapeHtml(decisionMessage)}</div>
                <div>Βεβαιωθείτε ότι εργάζεστε στη σωστή εταιρεία. Η ενέργεια θα καταγραφεί στο ιστορικό αποφάσεων.</div>
                ${
                    canReuse
                        ? `<div class="form-check mt-3 p-2 border rounded bg-light">
                               <input class="form-check-input ms-0 me-2" type="checkbox" id="policyPreviewReuseFutureIdentical">
                               <label class="form-check-label fw-semibold" for="policyPreviewReuseFutureIdentical">
                                   Χρήση της ίδιας απόφασης σε μελλοντικές ίδιες περιπτώσεις
                               </label>
                               <div class="small text-muted mt-1">
                                   Ισχύει μόνο για την ίδια εταιρεία, το ίδιο παράρτημα και ακριβώς το ίδιο σενάριο πολιτικής. Ο χρήστης θα ενημερώνεται για την παλιότερη έγκριση HR.
                               </div>
                           </div>`
                        : ''
                }
                <label class="form-label mt-3" for="policyPreviewDecisionNotes">Σημειώσεις</label>
                <textarea class="form-control" id="policyPreviewDecisionNotes" maxlength="2000" rows="3" placeholder="Προαιρετικές σημειώσεις"></textarea>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Καταγραφή απόφασης',
        cancelButtonText: 'Άκυρο',
        reverseButtons: true,
        preConfirm: () => ({
            notes: String(
                Swal.getPopup()?.querySelector('#policyPreviewDecisionNotes')?.value || ''
            ).trim(),
            reuseScope: forceAtomicReuse
                    ? 'FUTURE_IDENTICAL'
                    : canReuse &&
                      Swal.getPopup()?.querySelector('#policyPreviewReuseFutureIdentical')?.checked === true
                        ? 'FUTURE_IDENTICAL'
                        : 'ONE_TIME'
        })
    });

    return result.isConfirmed ? result.value : null;
}

async function submitPolicyPreviewDecision(group, decisionType, options = {}) {
    if (policyPreviewApprovalSubmitting) return;
    if (!currentPolicyPreviewBaseParams) {
        throw new Error('Δεν είναι διαθέσιμη η περίοδος της προεπισκόπησης.');
    }
    if (!group?.group_id || !group?.group_key || !Array.isArray(group?.items) || !group.items.length) {
        throw new Error('Η ομάδα δεν περιέχει έγκυρα δεδομένα για καταγραφή απόφασης.');
    }

    const confirmation = await confirmPolicyPreviewDecision(group, decisionType, options);
    if (confirmation === null) return;

    policyPreviewApprovalSubmitting = true;

    try {
        const activeCsrfToken = await getPolicyPreviewCsrfToken();
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/policies/approvals', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                'CSRF-Token': activeCsrfToken,
                'x-csrf-token': activeCsrfToken
            },
            body: JSON.stringify({
                apo_hmeromhnia: currentPolicyPreviewBaseParams.get('apo_hmeromhnia') || '',
                eos_hmeromhnia: currentPolicyPreviewBaseParams.get('eos_hmeromhnia') || '',
                ypokatasthma: currentPolicyPreviewBaseParams.get('ypokatasthma') || '',
                group: {
                    group_id: group.group_id,
                    group_key: group.group_key,
                    scope: currentPolicyPreviewGrouping?.scope || 'page',
                    status: group.status,
                    policy_code: group.policy_code,
                    scenario_code: group.scenario_code,
                    action_type: group.action_type,
                    reason_code: group.reason_code,
                    group_type: group.group_type,
                    decision_grain: group.decision_grain
                },
                decision_type: decisionType,
                reuse_scope: confirmation.reuseScope,
                notes: confirmation.notes,
                client_payload_version: 'policy-preview-groups-ui-1',
                items: group.items
            })
        });
        const payload = await response.json().catch(() => ({}));

        if (response.status === 409) {
            try {
                await refreshPolicyPreviewApprovals(currentPolicyPreviewBaseParams);
            } catch (approvalRefreshError) {
                currentPolicyPreviewApprovalsError =
                    approvalRefreshError.message ||
                    'Δεν ήταν δυνατή η ανάκτηση των καταγεγραμμένων αποφάσεων.';
            }

            renderPolicyPreviewGroups(currentPolicyPreviewGrouping, {
                expandedGroupId: group.group_id
            });

            await employmentReviewSwal({
                icon: 'info',
                title: 'Η απόφαση έχει ήδη καταγραφεί',
                text: 'Υπάρχει ήδη ίδια καταγεγραμμένη απόφαση για αυτή την ομάδα.'
            });
            return;
        }

        if (!response.ok || !payload.success) {
            throw new Error(payload.message || 'Δεν ήταν δυνατή η καταγραφή της απόφασης.');
        }

        try {
            await refreshPolicyPreviewApprovals(currentPolicyPreviewBaseParams);
        } catch (approvalRefreshError) {
            currentPolicyPreviewApprovalsError =
                approvalRefreshError.message ||
                'Δεν ήταν δυνατή η ανάκτηση των καταγεγραμμένων αποφάσεων.';
        }

        if (confirmation.reuseScope === 'FUTURE_IDENTICAL') {
            try {
                const refreshedPreview = await fetchPolicyPreviewGrouping(
                    currentPolicyPreviewBaseParams
                );
                attachPolicyPreviewResults(currentReviewRows, refreshedPreview.previewRows);
                currentAtomicRepoTransferProjection =
                    refreshedPreview.atomicGroupProjection || currentAtomicRepoTransferProjection;
                renderCurrentReviewRows();
                renderPolicyPreviewGroups(refreshedPreview.grouping, {
                    atomicGroupProjection: refreshedPreview.atomicGroupProjection
                });
            } catch (previewRefreshError) {
                console.warn(
                    '[submitPolicyPreviewDecision] Reusable decision refresh unavailable:',
                    previewRefreshError
                );
                renderPolicyPreviewGroups(currentPolicyPreviewGrouping, {
                    expandedGroupId: group.group_id
                });
            }
        } else {
            renderPolicyPreviewGroups(currentPolicyPreviewGrouping, {
                expandedGroupId: group.group_id
            });
        }

        await employmentReviewSwal({
            icon: 'success',
            title: 'Επιτυχία',
            text: payload.message || 'Η απόφαση καταγράφηκε επιτυχώς.'
        });
    } finally {
        policyPreviewApprovalSubmitting = false;
    }
}

function renderPolicyPreviewStatusBadge(status) {
    const statusCode = String(status || '').trim() || 'UNKNOWN';
    const statusLabel = getPolicyPreviewStatusLabel(statusCode);

    return `
        <span class="badge ${escapeHtml(statusLabel.badgeClass)}">
            ${escapeHtml(statusLabel.label)}
        </span>
    `;
}

function renderPolicyPreviewGroupingSummary(
    grouping,
    decisionGroups = [],
    diagnosticGroups = [],
    repoTransferDecisionCount = 0,
    inheritedApprovalGroups = []
) {
    const summary = grouping?.summary || {};
    const decisionsCount = decisionGroups.reduce(
        (total, group) => total + Number(group?.count || 0),
        0
    );
    const diagnosticsCount = diagnosticGroups.reduce(
        (total, group) => total + Number(group?.count || 0),
        0
    );
    const inheritedApprovalCount = inheritedApprovalGroups.reduce(
        (total, group) => total + Number(group?.count || 0),
        0
    );
    const completedCount = Math.max(
        Number(summary.total || 0) - decisionsCount - diagnosticsCount,
        0
    );

    return `
        <div class="policy-preview-summary-meta">
            <span class="badge ${decisionsCount > 0 ? 'text-bg-danger' : 'text-bg-success'}">
                ${escapeHtml(decisionsCount)} ${decisionsCount === 1 ? 'εγγραφή χρειάζεται' : 'εγγραφές χρειάζονται'} απόφαση
            </span>
            <span class="badge text-bg-light border">
                ${escapeHtml(decisionGroups.length)} ${decisionGroups.length === 1 ? 'ομάδα απόφασης' : 'ομάδες αποφάσεων'}
            </span>
            ${
                repoTransferDecisionCount > 0
                    ? `<span class="badge text-bg-warning">${escapeHtml(
                          repoTransferDecisionCount
                      )} ${repoTransferDecisionCount === 1 ? 'μεταφορά ρεπό προς απόφαση' : 'μεταφορές ρεπό προς απόφαση'}</span>`
                    : ''
            }
            ${
                diagnosticsCount > 0
                    ? `<span class="badge text-bg-secondary">${escapeHtml(diagnosticsCount)} τεχνικές εκκρεμότητες</span>`
                    : ''
            }
            ${
                inheritedApprovalCount > 0
                    ? `<span class="badge text-bg-success">${escapeHtml(
                          inheritedApprovalCount
                      )} βάσει παλιότερης έγκρισης HR</span>`
                    : ''
            }
            <span class="badge text-bg-light border">
                ${escapeHtml(completedCount)} ολοκληρώθηκαν αυτόματα
            </span>
        </div>
    `;
}

function renderPolicyPreviewCompactValues(value) {
    const entries = Object.entries(value || {});

    if (entries.length === 0) return '<span class="text-muted">-</span>';

    return `
        <div class="policy-preview-compact-values">
            ${entries
                .map(
                    ([key, entryValue]) => `
                        <span class="policy-preview-value-chip">
                            <span class="fw-semibold" title="${escapeHtml(key)}">${escapeHtml(getPolicyPreviewFieldLabel(key))}:</span>
                            ${escapeHtml(formatScenarioValue(entryValue))}
                        </span>
                    `
                )
                .join('')}
        </div>
    `;
}

function renderPolicyPreviewFlags(flags = {}) {
    const trueFlags = Object.entries(flags || {}).filter(([, value]) => value === true);

    if (trueFlags.length === 0) return '<span class="text-muted">-</span>';

    return `
        <div class="policy-preview-compact-values">
            ${trueFlags
                .map(
                    ([key]) => `
                        <span class="badge text-bg-light border" title="${escapeHtml(key)}">
                            ${escapeHtml(getPolicyPreviewFlagLabel(key))}
                        </span>
                    `
                )
                .join('')}
        </div>
    `;
}

function findPolicyPreviewReviewRow(item = {}) {
    const itemId = rowIdentityKey(item.prodhlomena_oraria_id || item.preview_id);

    if (!itemId) return null;

    return currentReviewRows.find((row) => rowIdentityKey(row._id || row.id) === itemId) || null;
}

function formatPolicyPreviewIntervals(row = {}, apoPrefix, eosPrefix, suffix = '') {
    const lines = [1, 2, 3]
        .map((n) => {
            const p = pairNo(n);
            const apo = row[`${apoPrefix}_${p}${suffix}`];
            const eos = row[`${eosPrefix}_${p}${suffix}`];

            if (!hasMeaningfulValue(apo) && !hasMeaningfulValue(eos)) return '';

            return intervalText(apo, eos);
        })
        .filter(Boolean);

    return lines.length > 0 ? lines.join(' / ') : '-';
}

function renderPolicyPreviewDetailsRows(item = {}, reviewRow = null) {
    const diagnostic = item.diagnostic_details || {};

    if (diagnostic.check_type) {
        const isInterday = diagnostic.check_type === 'INTERDAY_REST';
        const dateText = isInterday
            ? `${formatPolicyPreviewDate(diagnostic.current_date)} → ${formatPolicyPreviewDate(
                  diagnostic.next_date
              )}`
            : formatPolicyPreviewDate(item.hmeromhnia);
        const intervalText = [diagnostic.previous_end, diagnostic.next_start]
            .filter(Boolean)
            .join(' → ') || '-';

        return [
            ['Κωδικός εργαζομένου', item.employee_kodikos || '-'],
            ['Ημερομηνία/ες', dateText],
            ['Λήξη → επόμενη έναρξη', intervalText],
            [
                'Πραγματική ανάπαυση',
                formatPolicyPreviewRestMinutes(diagnostic.measured_rest_minutes)
            ],
            [
                'Ελάχιστη απαιτούμενη ανάπαυση',
                formatPolicyPreviewRestMinutes(diagnostic.minimum_rest_minutes)
            ]
        ]
            .map(
                ([label, value]) => `
                    <tr>
                        <th class="text-start">${escapeHtml(label)}</th>
                        <td>${escapeHtml(value)}</td>
                    </tr>
                `
            )
            .join('');
    }

    const row = reviewRow || {};
    const proposedCategory =
        item.proposed_values?.kathgoria_ergasias_apologistika || '-';
    const rows = reviewRow
        ? [
              ['Παράρτημα', row.ypokatasthma || '-'],
              ['Κωδικός εργαζομένου', row.kodikos || item.employee_kodikos || '-'],
              ['Ημερομηνία', formatPolicyPreviewDate(row.hmeromhnia || item.hmeromhnia)],
              ['Προδηλωμένη κατηγορία', row.kathgoria_ergasias || item.kathgoria_ergasias || '-'],
              ['Ωράριο', formatPolicyPreviewIntervals(row, 'apo_ora', 'eos_ora')],
              ['Προδηλωμένες ώρες', formatPolicyPreviewHours(row.ores_ergasias)],
              ['Κάρτες', formatPolicyPreviewIntervals(row, 'cards_apo_ora', 'cards_eos_ora')],
              ['Ώρες καρτών', formatPolicyPreviewHours(row.cards_ores_ergasias ?? item.cards_ores_ergasias)],
              [
                  'Απολογιστική/εμφανιζόμενη κατηγορία',
                  row.kathgoria_ergasias_apologistika ||
                      item.kathgoria_ergasias_apologistika ||
                      '-'
              ],
              ['Προτεινόμενη κατηγορία', proposedCategory],
              [
                  'Απολογιστικό ωράριο',
                  formatPolicyPreviewIntervals(row, 'apo_ora', 'eos_ora', '_apologistika')
              ],
              ['Ώρες εργασίας απολογιστικά', formatPolicyPreviewHours(row.ores_ergasias_apologistika)],
              ['Ώρες απουσίας', formatPolicyPreviewHours(row.ores_apoysias_apologistika)],
              ['Ώρες νύχτας', formatPolicyPreviewHours(row.ores_nyxtas_apologistika)],
              [
                  'Ώρες αργίας',
                  formatPolicyPreviewHours(
                      num(row.ores_argion_prosayxhsh_apologistika) +
                          num(row.ores_argion_ergasia_apologistika)
                  )
              ],
              ['Κλειδωμένο', row.is_locked ? 'ΝΑΙ' : 'ΟΧΙ'],
              ['ID εγγραφής', row._id || item.prodhlomena_oraria_id || '-']
          ]
        : [
        ['Κωδικός εργαζομένου', item.employee_kodikos || '-'],
        ['Ημερομηνία', formatPolicyPreviewDate(item.hmeromhnia)],
        ['Προδηλωμένη κατηγορία', item.kathgoria_ergasias || '-'],
        ['Απολογιστική/εμφανιζόμενη κατηγορία', item.kathgoria_ergasias_apologistika || '-'],
        ['Προτεινόμενη κατηγορία', proposedCategory],
        ['Ώρες καρτών', formatPolicyPreviewHours(item.cards_ores_ergasias)],
        ['ID εγγραφής', item.prodhlomena_oraria_id || '-']
    ];

    return rows
        .map(
            ([label, value]) => `
                <tr>
                    <th class="text-start">${escapeHtml(label)}</th>
                    <td>${escapeHtml(value)}</td>
                </tr>
            `
        )
        .join('');
}

function showPolicyPreviewItemDetails(item = {}) {
    const reviewRow = findPolicyPreviewReviewRow(item);
    const isRestDiagnostic = Boolean(item?.diagnostic_details?.check_type);
    const note = reviewRow
        ? 'Εμφανίζονται τα στοιχεία που είναι ήδη διαθέσιμα στο τρέχον read-only response της σελίδας.'
        : 'Τα πλήρη στοιχεία της εγγραφής δεν είναι διαθέσιμα στο τρέχον response. Για πλήρη στοιχεία ProdhlomenaOrariaModel θα χρειαστεί ξεχωριστό read-only endpoint.';
    const html = `
        <div class="text-start">
            <table class="table table-sm table-bordered align-middle mb-2">
                <tbody>
                    ${renderPolicyPreviewDetailsRows(item, reviewRow)}
                    ${
                        isRestDiagnostic
                            ? ''
                            : `<tr>
                                <th class="text-start">Προτεινόμενες τιμές</th>
                                <td>${renderPolicyPreviewCompactValues(item.proposed_values)}</td>
                            </tr>
                            <tr>
                                <th class="text-start">Ενδείξεις</th>
                                <td>${renderPolicyPreviewFlags(item.flags)}</td>
                            </tr>`
                    }
                </tbody>
            </table>
            <div class="small text-muted">
                Σημείωση: ${escapeHtml(note)}
            </div>
        </div>
    `;

    if (window.Swal?.fire) {
        employmentReviewSwal({
            title: 'Πλήρη στοιχεία εγγραφής',
            html,
            confirmButtonText: 'Κλείσιμο',
            width: '48rem'
        });
        return;
    }

    const modalBody = document.getElementById('detailsContainer');

    if (!modalBody) return;

    modalBody.innerHTML = html;
    new bootstrap.Modal(document.getElementById('detailsModal')).show();
}

function formatPolicyPreviewRestMinutes(value) {
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return 'Δεν υπολογίστηκε — αναμένονται πλήρη χτυπήματα';

    const absoluteMinutes = Math.abs(Math.round(minutes));
    const hoursPart = Math.floor(absoluteMinutes / 60);
    const minutesPart = absoluteMinutes % 60;
    const sign = minutes < 0 ? '-' : '';

    return `${sign}${hoursPart} ώρες ${minutesPart} λεπτά`;
}

function renderRestPeriodPolicyPreviewGroupItems(items = [], groupIndex = 0) {
    return `
        <table class="table table-sm table-bordered align-middle mb-0 policy-preview-items-table">
            <thead class="table-light">
                <tr>
                    <th>Κωδικός</th>
                    <th>Ημερομηνία/ες</th>
                    <th>Λήξη → έναρξη</th>
                    <th>Πραγματική ανάπαυση</th>
                    <th>Απαιτούμενη</th>
                    <th>Στοιχεία</th>
                </tr>
            </thead>
            <tbody>
                ${items
                    .map((item, itemIndex) => {
                        const diagnostic = item.diagnostic_details || {};
                        const isInterday = diagnostic.check_type === 'INTERDAY_REST';
                        const dates = isInterday
                            ? `${formatPolicyPreviewDate(
                                  diagnostic.current_date
                              )} → ${formatPolicyPreviewDate(diagnostic.next_date)}`
                            : formatPolicyPreviewDate(item.hmeromhnia);
                        const interval = [diagnostic.previous_end, diagnostic.next_start]
                            .filter(Boolean)
                            .join(' → ') || '-';

                        return `
                            <tr>
                                <td>${escapeHtml(item.employee_kodikos || '-')}</td>
                                <td>${escapeHtml(dates)}</td>
                                <td>${escapeHtml(interval)}</td>
                                <td>${escapeHtml(
                                    formatPolicyPreviewRestMinutes(
                                        diagnostic.measured_rest_minutes
                                    )
                                )}</td>
                                <td>${escapeHtml(
                                    formatPolicyPreviewRestMinutes(
                                        diagnostic.minimum_rest_minutes
                                    )
                                )}</td>
                                <td>
                                    <button
                                        type="button"
                                        class="btn btn-sm btn-outline-primary policy-preview-details-btn"
                                        data-group-index="${escapeHtml(groupIndex)}"
                                        data-item-index="${escapeHtml(itemIndex)}">
                                        Προβολή
                                    </button>
                                </td>
                            </tr>
                        `;
                    })
                    .join('')}
            </tbody>
        </table>
    `;
}

function renderPolicyPreviewGroupItems(items = [], groupIndex = 0) {
    if (!Array.isArray(items) || items.length === 0) {
        return '<div class="text-muted small p-2">Δεν υπάρχουν items για αυτή την ομάδα.</div>';
    }

    if (items.every((item) => item?.diagnostic_details?.check_type)) {
        return renderRestPeriodPolicyPreviewGroupItems(items, groupIndex);
    }

    return `
        <table class="table table-sm table-bordered align-middle mb-0 policy-preview-items-table">
                <thead class="table-light">
                    <tr>
                        <th>Κωδικός</th>
                        <th>Ημ/νία</th>
                        <th>Προδηλωμένη κατηγορία</th>
                        <th>Απολογιστική κατηγορία</th>
                        <th>Προτεινόμενη κατηγορία</th>
                        <th>Ώρες καρτών</th>
                        <th>Στοιχεία απόφασης</th>
                    </tr>
                </thead>
                <tbody>
                    ${items
                        .map(
                            (item, itemIndex) => `
                                <tr>
                                    <td>${escapeHtml(item.employee_kodikos || '-')}</td>
                                    <td>${escapeHtml(formatPolicyPreviewDate(item.hmeromhnia))}</td>
                                    <td>${escapeHtml(item.kathgoria_ergasias || '-')}</td>
                                    <td>${escapeHtml(item.kathgoria_ergasias_apologistika || '-')}</td>
                                    <td>${escapeHtml(item.proposed_values?.kathgoria_ergasias_apologistika || '-')}</td>
                                    <td>${escapeHtml(formatPolicyPreviewHours(item.cards_ores_ergasias))}</td>
                                    <td>
                                        <button
                                            type="button"
                                            class="btn btn-sm btn-outline-primary policy-preview-details-btn"
                                            data-group-index="${escapeHtml(groupIndex)}"
                                            data-item-index="${escapeHtml(itemIndex)}">
                                            Προβολή
                                        </button>
                                    </td>
                                </tr>
                            `
                        )
                        .join('')}
                </tbody>
        </table>
    `;
}

function getAtomicRepoTransferCount(source, key) {
    const value = Number(source?.[key]);
    return Number.isFinite(value) ? value : 0;
}

function renderAtomicRepoTransferSummary(projection = {}) {
    const summary = projection.summary || {};
    const entries = [
        ['Μεταφορές ρεπό προς απόφαση', 'ready_count'],
        ['Περιπτώσεις προς ανθρώπινη διερεύνηση', 'review_outcomes_count'],
        ['Περιπτώσεις που χρειάζονται έλεγχο', 'invalid_projection_count']
    ].filter(([, key]) => getAtomicRepoTransferCount(summary, key) > 0);

    if (entries.length === 0) return '';

    return `
        <div class="atomic-repo-transfer-summary" aria-label="Σύνοψη προτάσεων μεταφοράς ρεπό">
            ${entries
                .map(
                    ([label, key]) => `
                        <div class="atomic-repo-transfer-summary-item">
                            <span>${escapeHtml(label)}</span>
                            <strong>${escapeHtml(getAtomicRepoTransferCount(summary, key))}</strong>
                        </div>
                    `
                )
                .join('')}
        </div>
    `;
}

function formatAtomicRepoTransferBoolean(value) {
    if (value === true) return 'ΝΑΙ';
    if (value === false) return 'ΟΧΙ';
    return '-';
}

function formatAtomicRepoTransferHours(value) {
    return formatPolicyPreviewHours(value).replace('.', ',');
}

function renderAtomicRepoTransferIntervals(proposedValues = {}) {
    return `
        <div class="atomic-repo-transfer-intervals">
            ${[1, 2, 3]
                .map((number) => {
                    const pair = pairNo(number);
                    const start = String(
                        proposedValues[`apo_ora_${pair}_apologistika`] || ''
                    ).trim();
                    const end = String(
                        proposedValues[`eos_ora_${pair}_apologistika`] || ''
                    ).trim();
                    const interval = start && end ? `${start}–${end}` : '—';

                    return `
                        <div class="atomic-repo-transfer-interval">
                            <span class="fw-semibold">Ωράριο ${escapeHtml(pair)}:</span>
                            <span>${escapeHtml(interval)}</span>
                        </div>
                    `;
                })
                .join('')}
        </div>
    `;
}

function renderAtomicRepoTransferResolution(group = {}) {
    const resolution = group.repo_resolution || {};
    const fields = [
        ['Αναμενόμενα ρεπό', resolution.effective_expected_weekly_repo],
        ['Τρέχοντα πραγματικά ρεπό', resolution.current_actual_repo],
        ['Προτεινόμενα/επιλυμένα ρεπό', resolution.resolved_repo],
        ['Πραγματικές ημέρες εργασίας', resolution.actual_workdays],
        ['6η ημέρα εργασίας', resolution.sixth_day_count],
        ['7η ημέρα/παράβαση', renderWeeklySeventhDayValue({
            actual_workdays: resolution.actual_workdays,
            status: resolution.sixth_seventh_day_status || resolution.status,
            seventh_day_date: resolution.seventh_day_date,
            seventh_day_count: resolution.seventh_day_count
        })]
    ];
    if (fields.every(([, value]) => value === null || value === undefined)) return '';
    return `
        <div class="atomic-repo-transfer-summary mt-2" aria-label="Επίλυση εβδομαδιαίων ρεπό">
            ${fields.map(([label, value]) => `
                <div class="atomic-repo-transfer-summary-item">
                    <span>${escapeHtml(label)}</span>
                    <strong>${escapeHtml(value ?? '-')}</strong>
                </div>
            `).join('')}
        </div>
    `;
}

function renderAtomicRepoTransferItem(item = {}, role) {
    const isSource = role === 'SOURCE_BECOMES_WORK';
    const proposedValues = item.proposed_values || {};
    const title = isSource
        ? 'Ημέρα που γίνεται εργασία — μη προδηλωμένη εργασία με κάρτες, Προτείνεται ΕΡΓ'
        : `Ημέρα που γίνεται ρεπό — προδηλωμένη εργασία χωρίς κάρτες, Προτείνεται ${proposedValues.kathgoria_ergasias_apologistika || 'ΑΝ'}`;
    const panelClass = isSource
        ? 'atomic-repo-transfer-source'
        : 'atomic-repo-transfer-target';
    const declaredCategory = item.kathgoria_ergasias || '-';
    const displayedCategory =
        item.current_kathgoria_ergasias_apologistika || '-';
    const proposedCategory =
        proposedValues.kathgoria_ergasias_apologistika || '-';
    const proposedHours = formatAtomicRepoTransferHours(
        proposedValues.ores_ergasias_apologistika
    );

    return `
        <section class="atomic-repo-transfer-day ${escapeHtml(panelClass)}">
            <div class="atomic-repo-transfer-day-title">${escapeHtml(title)}</div>
            <div class="atomic-repo-transfer-date">
                ${escapeHtml(formatPolicyPreviewDate(item.hmeromhnia))}
            </div>
            <div class="small text-muted mb-2">
                Εργαζόμενος: ${escapeHtml(item.employee_kodikos || '-')}
            </div>
            <dl class="atomic-repo-transfer-values">
                <div>
                    <dt>Προδηλωμένη κατηγορία</dt>
                    <dd>${escapeHtml(declaredCategory)}</dd>
                </div>
                <div>
                    <dt>Απολογιστική/εμφανιζόμενη κατηγορία</dt>
                    <dd>${escapeHtml(displayedCategory)}</dd>
                </div>
                <div>
                    <dt>Προτεινόμενη κατηγορία</dt>
                    <dd>${escapeHtml(proposedCategory)}</dd>
                </div>
                <div>
                    <dt>Ρεπό απολογιστικά</dt>
                    <dd>${escapeHtml(
                        formatAtomicRepoTransferBoolean(proposedValues.repo_apologistika)
                    )}</dd>
                </div>
                <div>
                    <dt>Ώρες</dt>
                    <dd>${escapeHtml(proposedHours)}</dd>
                </div>
            </dl>
            ${renderAtomicRepoTransferIntervals(proposedValues)}
        </section>
    `;
}

const atomicRepoTransferDiagnosticLabels = Object.freeze({
    PARTIAL_WEEK_OUTSIDE_FILTER_RANGE:
        'Το επιλεγμένο διάστημα κόβει ήδη ολοκληρωμένη εβδομάδα.',
    OPEN_WEEK_PENDING_COMPLETION:
        'Η τελευταία εβδομάδα δεν έχει ακόμη ολοκληρωθεί και θα επανελεγχθεί μετά την Κυριακή.',
    DEFERRED_TO_NEXT_PERIOD: 'ΕΞΕΤΑΣΗ ΣΤΗΝ ΕΠΟΜΕΝΗ ΠΕΡΙΟΔΟ',
    CROSS_MONTH_REPO_TRANSFER_NOT_ALLOWED:
        'Η μεταφορά ρεπό δεν επιτρέπεται ανάμεσα σε ημέρες διαφορετικών μηνών.',
    NO_SOURCE_CANDIDATE:
        'Δεν βρέθηκε ημέρα ρεπό κατά την οποία ο εργαζόμενος απασχολήθηκε.',
    REPO_DEFICIT_REMAINS:
        'Η προτεινόμενη αλλαγή δεν αποκαθιστά τον απαιτούμενο αριθμό ρεπό.',
    INCOMPLETE_EMPLOYEE_WEEK: 'Δεν υπάρχουν πλήρη στοιχεία για ολόκληρη την εβδομάδα.',
    ROTATIONAL_EMPLOYMENT_NOT_SUPPORTED:
        'Η περίπτωση εκ περιτροπής απασχόλησης δεν δρομολογήθηκε στην απαιτούμενη πολιτική v2.',
    NO_TARGET_CANDIDATE: 'Δεν βρέθηκε διαθέσιμη ημέρα για τη μεταφορά του ρεπό.',
    NO_TARGET_SCHEDULED_WORK_WITHOUT_CARDS:
        'Βρέθηκε μη προγραμματισμένη εργασία με κάρτες, αλλά όχι αντισταθμιστική προδηλωμένη ημέρα χωρίς κάρτες.',
    INVALID_EFFECTIVE_WEEKLY_WORKDAYS:
        'Δεν είναι δυνατό να επιβεβαιωθεί αν η σύμβαση προβλέπει πενθήμερη ή εξαήμερη εργασία.',
    PROFILE_CHANGED_INSIDE_WEEK:
        'Οι κρίσιμοι όροι εργασίας άλλαξαν μέσα στην εβδομάδα Δευτέρα–Κυριακή και απαιτείται απόφαση HR.',
    MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE:
        'Το ημερομηνιακά ισχύον ποσοστό προσαύξησης 6ης ημέρας λείπει ή δεν είναι έγκυρο.',
    ZERO_SIXTH_DAY_PREMIUM_RATE_WITHOUT_EXEMPTION:
        'Το ποσοστό προσαύξησης 6ης ημέρας είναι μηδενικό, αλλά δεν τεκμηριώνεται επιτρεπόμενη ειδική κατηγορία εξαίρεσης.',
    SIXTH_DAY_CANDIDATE_NOT_DETERMINISTIC:
        'Δεν μπορεί να προσδιοριστεί με ασφάλεια η 6η ημέρα από τις δηλωμένες ώρες και τις ώρες καρτών.',
    INCOMPLETE_CARD_INTERVAL:
        'Υπάρχει ασύζευκτο χτύπημα κάρτας· δεν έγινε απολογιστικός υπολογισμός.',
    SIXTH_DAY_DAILY_HOURS_EXCEED_EIGHT:
        'ΣΗΜΑΝΤΙΚΟ: Η επιλεγμένη 6η ημέρα υπερβαίνει τις οκτώ πραγματικές ώρες.',
    SEVENTH_CONSECUTIVE_ACTUAL_WORK_DAY_CONTRACT_VIOLATION:
        'ΣΗΜΑΝΤΙΚΗ ΠΑΡΑΒΑΣΗ: Διαπιστώθηκε πραγματική απασχόληση και κατά την 7η ημέρα της εβδομάδας, κατά παράβαση των όρων της σύμβασης εργασίας.',
    MIXED_WORK_AND_HOURLY_LEAVE:
        'Υπάρχει μικτή πραγματική εργασία και ωροάδεια την ίδια ημέρα.',
    MIXED_WORK_AND_SICKNESS:
        'Υπάρχει μικτή πραγματική εργασία και ασθένεια την ίδια ημέρα.',
    MULTIPLE_SOURCE_CANDIDATES:
        'Βρέθηκαν περισσότερες από μία πιθανές ημέρες εργασίας σε δηλωμένο ρεπό και απαιτείται επιλογή.',
    MULTIPLE_TARGET_CANDIDATES:
        'Βρέθηκαν περισσότερες από μία πιθανές ημέρες για τη μεταφορά του ρεπό και απαιτείται επιλογή.',
    REPO_LIMIT_EXCEEDED:
        'Η αλλαγή θα υπερέβαινε τον προβλεπόμενο αριθμό ημερών ρεπό της εβδομάδας.',
    TARGET_LOCKED: 'Η προτεινόμενη ημέρα ρεπό είναι κλειδωμένη.',
    TARGET_MANUAL_OVERRIDE:
        'Η προτεινόμενη ημέρα ρεπό έχει ήδη χειροκίνητη αλλαγή ή καταγεγραμμένο έλεγχο.',
    TARGET_LEAVE_OR_SICKNESS:
        'Η προτεινόμενη ημέρα ρεπό έχει άδεια ή ασθένεια.',
    TARGET_HOLIDAY: 'Η προτεινόμενη ημέρα ρεπό συμπίπτει με αργία που εμποδίζει την αλλαγή.',
    SOURCE_LOCKED: 'Η ημέρα εργασίας με κάρτες είναι κλειδωμένη.',
    SOURCE_MANUAL_OVERRIDE:
        'Η ημέρα εργασίας με κάρτες έχει ήδη χειροκίνητη αλλαγή ή καταγεγραμμένο έλεγχο.',
    SOURCE_LEAVE_OR_SICKNESS:
        'Η ημέρα εργασίας με κάρτες έχει άδεια ή ασθένεια.',
    SOURCE_HOLIDAY:
        'Η ημέρα εργασίας με κάρτες συμπίπτει με αργία που εμποδίζει την αλλαγή.',
    SOURCE_INVALID_CARD_EVIDENCE:
        'Τα στοιχεία καρτών της ημέρας εργασίας δεν είναι πλήρη ή συνεπή.',
    SOURCE_ALREADY_PROCESSED:
        'Η ημέρα εργασίας με κάρτες έχει ήδη ουσιαστικά απολογιστικά στοιχεία.',
    TARGET_ALREADY_PROCESSED:
        'Η προτεινόμενη ημέρα ρεπό έχει ήδη ουσιαστικά απολογιστικά στοιχεία.',
    TARGET_CONFLICTING_REPO_STATE:
        'Η προδηλωμένη ημέρα χωρίς κάρτες έχει αντικρουόμενη ένδειξη ρεπό.',
    TARGET_CONFLICTING_FACTS:
        'Τα στοιχεία της προδηλωμένης ημέρας χωρίς κάρτες δεν είναι συνεπή.',
    TARGET_CONFLICTING_APOLOGISTIKA_CATEGORY:
        'Η προδηλωμένη ημέρα χωρίς κάρτες έχει διαφορετική απολογιστική κατηγορία.',
    TARGET_INVALID_APOLOGISTIKA_NUMERIC_VALUE:
        'Η προδηλωμένη ημέρα χωρίς κάρτες έχει μη έγκυρη αριθμητική απολογιστική τιμή.',
    TARGET_ZERO_HOURS_WITH_CARD_INTERVALS:
        'Η προδηλωμένη ημέρα έχει μηδενικές συνολικές ώρες καρτών αλλά περιέχει πλήρες διάστημα κάρτας.',
    TARGET_ZERO_HOURS_WITH_INCOMPLETE_CARD_PAIR:
        'Η προδηλωμένη ημέρα περιέχει ελλιπές ζεύγος εισόδου–εξόδου κάρτας.',
    TARGET_ZERO_HOURS_WITH_ZERO_LENGTH_CARD_INTERVAL:
        'Η ημέρα περιέχει ζεύγος κάρτας με ίδια ώρα εισόδου και εξόδου.',
    TARGET_INVALID_CARD_HOURS_VALUE:
        'Η συνολική τιμή ωρών καρτών της ημέρας δεν είναι έγκυρη.',
    TARGET_INVALID_CARD_TIME_VALUE:
        'Η ημέρα περιέχει μη έγκυρη τιμή ώρας κάρτας.',
    UNSUPPORTED_EMPLOYMENT_TYPE:
        'Ο τύπος απασχόλησης δεν αναγνωρίζεται με ασφάλεια.',
    CROSS_WEEK_ROWS:
        'Τα στοιχεία εκτείνονται σε περισσότερες από μία φυσικές εβδομάδες.'
});

const atomicRepoTransferDiagnosticCategories = Object.freeze({
    NO_SOURCE_CANDIDATE: 'INFORMATIONAL_INTERNAL',
    OPEN_WEEK_PENDING_COMPLETION: 'INFORMATIONAL_INTERNAL',
    PARTIAL_WEEK_OUTSIDE_FILTER_RANGE: 'INFORMATIONAL_INTERNAL',
    CROSS_MONTH_REPO_TRANSFER_NOT_ALLOWED: 'INFORMATIONAL_INTERNAL',
    REPO_DEFICIT_REMAINS: 'INFORMATIONAL_INTERNAL',
    NO_TARGET_CANDIDATE: 'INFORMATIONAL_INTERNAL',
    NO_TARGET_SCHEDULED_WORK_WITHOUT_CARDS: 'INFORMATIONAL_INTERNAL',
    PROFILE_CHANGED_INSIDE_WEEK: 'HUMAN_REVIEW_REQUIRED',
    MULTIPLE_SOURCE_CANDIDATES: 'HUMAN_REVIEW_REQUIRED',
    MULTIPLE_TARGET_CANDIDATES: 'HUMAN_REVIEW_REQUIRED',
    TARGET_LOCKED: 'ACTION_REQUIRED',
    SOURCE_LOCKED: 'ACTION_REQUIRED',
    TARGET_MANUAL_OVERRIDE: 'HUMAN_REVIEW_REQUIRED',
    SOURCE_MANUAL_OVERRIDE: 'HUMAN_REVIEW_REQUIRED',
    INCOMPLETE_CARD_INTERVAL: 'ACTION_REQUIRED',
    SIXTH_DAY_DAILY_HOURS_EXCEED_EIGHT: 'HUMAN_REVIEW_REQUIRED',
    SEVENTH_CONSECUTIVE_ACTUAL_WORK_DAY_CONTRACT_VIOLATION: 'HUMAN_REVIEW_REQUIRED',
    MIXED_WORK_AND_HOURLY_LEAVE: 'HUMAN_REVIEW_REQUIRED',
    MIXED_WORK_AND_SICKNESS: 'HUMAN_REVIEW_REQUIRED'
});

function getAtomicRepoTransferDiagnosticCategory(code) {
    return atomicRepoTransferDiagnosticCategories[String(code || '').trim()] || 'ACTION_REQUIRED';
}

const atomicRepoTransferUnknownDiagnosticLabel = 'Άλλη περίπτωση που χρειάζεται έλεγχο.';

const reviewHrUnknownReasonLabel = 'Απαιτείται έλεγχος της περίπτωσης.';

function looksLikeInternalReviewCode(value) {
    return /^[A-Z][A-Z0-9_]+_[A-Z0-9_]+$/.test(String(value || '').trim());
}

function reviewHrReasonLabel(reason) {
    const code = String(reason || '').trim();
    if (!code) return '';
    return canonicalReasonLabels[code] ||
        atomicRepoTransferDiagnosticLabels[code] ||
        reviewHrUnknownReasonLabel;
}

function reviewHrReasonMessages(reasons = []) {
    const messages = [];
    const seen = new Set();

    reasons.forEach((reason) => {
        const code = String(reason || '').trim();
        if (!code || getAtomicRepoTransferDiagnosticCategory(code) === 'INFORMATIONAL_INTERNAL') {
            return;
        }
        const message = reviewHrReasonLabel(code);
        if (!message || seen.has(message)) return;
        seen.add(message);
        messages.push(message);
    });

    return messages;
}

function renderReviewHrReasonList(messages = []) {
    if (!Array.isArray(messages) || messages.length === 0) return '';
    return `<ul class="small text-warning-emphasis mb-0 ps-3">${messages
        .map((message) => `<li>${escapeHtml(message)}</li>`)
        .join('')}</ul>`;
}

function getOpenTrailingWeekDiagnosticLabel() {
    const periodEnd = String(
        currentPolicyPreviewBaseParams?.get('eos_hmeromhnia') || ''
    ).trim();
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(periodEnd)
        ? new Date(`${periodEnd}T00:00:00.000Z`)
        : null;
    if (!endDate || Number.isNaN(endDate.getTime())) {
        return atomicRepoTransferDiagnosticLabels.OPEN_WEEK_PENDING_COMPLETION;
    }
    const day = endDate.getUTCDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const weekStart = new Date(endDate);
    weekStart.setUTCDate(weekStart.getUTCDate() + mondayOffset);
    const weekEnd = new Date(weekStart);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
    return `Η εβδομάδα ${formatPolicyPreviewDate(
        weekStart.toISOString().slice(0, 10)
    )}–${formatPolicyPreviewDate(
        weekEnd.toISOString().slice(0, 10)
    )} δεν έχει ακόμη ολοκληρωθεί και θα επανελεγχθεί μετά την Κυριακή.`;
}

function getAtomicRepoTransferDiagnosticLabel(code) {
    const normalizedCode = String(code || '').trim();
    if (normalizedCode === 'OPEN_WEEK_PENDING_COMPLETION') {
        return getOpenTrailingWeekDiagnosticLabel();
    }
    return atomicRepoTransferDiagnosticLabels[normalizedCode] ||
        atomicRepoTransferUnknownDiagnosticLabel;
}

function getAtomicRepoTransferDiagnosticEntries(reasonCounts = {}) {
    return Object.entries(reasonCounts || {})
        .map(([code, rawCount]) => ({
            code,
            count: Number(rawCount),
            label: getAtomicRepoTransferDiagnosticLabel(code),
            category: getAtomicRepoTransferDiagnosticCategory(code)
        }))
        .filter(({ count, category }) =>
            Number.isFinite(count) && count > 0 && category !== 'INFORMATIONAL_INTERNAL'
        )
        .sort((left, right) => {
            if (right.count !== left.count) return right.count - left.count;
            return left.label.localeCompare(right.label, 'el');
        });
}

const actionableIssuePresentationCatalog = Object.freeze({
    PARTIAL_UNEXPECTED_WORK_WITHOUT_OFFSET_DAY: {
        title: 'Μη προγραμματισμένη εργασία χωρίς ημέρα αντιστάθμισης',
        explanation: 'Βρέθηκε πραγματική εργασία, αλλά δεν βρέθηκε κατάλληλη ημέρα της ίδιας εβδομάδας για αντιστάθμιση.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα και τις κάρτες της συγκεκριμένης εβδομάδας.'
    },
    PARTIAL_OFFSET_TARGET_BLOCKED: {
        title: 'Η πιθανή ημέρα αντιστάθμισης έχει εμπόδιο',
        explanation: 'Βρέθηκε πιθανή ημέρα αντιστάθμισης, αλλά τα στοιχεία της δεν επιτρέπουν ασφαλή αυτόματη επιλογή.',
        recommendedAction: 'Ελέγξτε την ημέρα, το πρόγραμμα και τις κάρτες πριν αποφασίσετε.'
    },
    MULTIPLE_TARGET_CANDIDATES: {
        title: 'Πολλαπλές πιθανές ημέρες μεταφοράς ρεπό',
        explanation: 'Βρέθηκαν περισσότερες από μία ημέρες που θα μπορούσαν να χρησιμοποιηθούν ως αντισταθμιστικό ρεπό.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα και τις κάρτες της εβδομάδας και επιλέξτε τη σωστή ημέρα.'
    },
    MULTIPLE_SOURCE_CANDIDATES: {
        title: 'Πολλαπλές πιθανές ημέρες εργασίας σε δηλωμένο ρεπό',
        explanation: 'Περισσότερες από μία ημέρες μπορούν να θεωρηθούν ως η ημέρα εργασίας που απαιτεί μεταφορά ρεπό.',
        recommendedAction: 'Ελέγξτε τις κάρτες και το πρόγραμμα της εβδομάδας και επιλέξτε την πραγματική ημέρα εργασίας.'
    },
    REPO_DEFICIT_REMAINS: {
        title: 'Δεν αποκαθίστανται τα απαιτούμενα ρεπό',
        explanation: 'Η προτεινόμενη μεταφορά δεν αποκαθιστά τον απαιτούμενο αριθμό ημερών ανάπαυσης της εβδομάδας.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα, τις πραγματικές ημέρες εργασίας και τα ρεπό της εβδομάδας.'
    },
    REPO_LIMIT_EXCEEDED: {
        title: 'Υπέρβαση επιτρεπόμενων ρεπό εβδομάδας',
        explanation: 'Η προτεινόμενη αλλαγή θα υπερέβαινε τον προβλεπόμενο αριθμό ημερών ανάπαυσης.',
        recommendedAction: 'Ελέγξτε ποιες ημέρες πρέπει να παραμείνουν εργασία και ποιες ανάπαυση.'
    },
    PROFILE_CHANGED_INSIDE_WEEK: {
        title: 'Αλλαγή όρων εργασίας μέσα στην εβδομάδα',
        explanation: 'Οι όροι εργασίας του εργαζομένου άλλαξαν μέσα στην ίδια εβδομάδα και δεν μπορεί να χρησιμοποιηθεί αυτόματα ένα ενιαίο προφίλ.',
        recommendedAction: 'Ελέγξτε ποιο προφίλ εργασίας πρέπει να χρησιμοποιηθεί για την εβδομάδα και καταγράψτε την αντίστοιχη απόφαση.'
    },
    CARD_VERIFICATION_PENDING: {
        title: 'Απαιτείται επιβεβαίωση στοιχείων κάρτας',
        explanation: 'Τα διαθέσιμα στοιχεία της κάρτας εργασίας δεν επαρκούν για ασφαλή αυτόματη απόφαση.',
        recommendedAction: 'Ελέγξτε και, όπου χρειάζεται, διορθώστε ή επιβεβαιώστε τα στοιχεία της κάρτας εργασίας.'
    },
    INCOMPLETE_CARD_INTERVAL: {
        title: 'Ελλιπή στοιχεία εισόδου και εξόδου κάρτας',
        explanation: 'Υπάρχει χτύπημα κάρτας χωρίς το αντίστοιχο ζεύγος εισόδου ή εξόδου.',
        recommendedAction: 'Ελέγξτε τα χτυπήματα κάρτας της ημέρας και συμπληρώστε τη σωστή πληροφορία στην αρμόδια ροή.'
    },
    CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC: {
        title: 'Δεν προσδιορίζονται με βεβαιότητα οι ημέρες ανάπαυσης',
        explanation: 'Τα διαθέσιμα στοιχεία δεν επιτρέπουν ασφαλή επιλογή των ημερών ανάπαυσης της εβδομάδας.',
        recommendedAction: 'Ελέγξτε τις ημέρες της εβδομάδας και καταγράψτε τη σωστή επιλογή στην υπάρχουσα ενέργεια απόφασης.'
    },
    INCOMPLETE_EMPLOYEE_WEEK: {
        title: 'Ελλιπή στοιχεία εβδομάδας εργαζομένου',
        explanation: 'Δεν υπάρχουν επαρκή στοιχεία για όλες τις ημέρες της συγκεκριμένης εβδομάδας.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα και τα διαθέσιμα ημερήσια στοιχεία της εβδομάδας.'
    },
    EMPLOYMENT_PROFILE_NOT_RESOLVED: {
        title: 'Δεν προσδιορίστηκαν οι όροι εργασίας της εβδομάδας',
        explanation: 'Δεν ήταν δυνατό να προσδιοριστούν με ασφάλεια οι όροι εργασίας που ισχύουν για τη συγκεκριμένη εβδομάδα.',
        recommendedAction: 'Ελέγξτε τα στοιχεία απασχόλησης και το ιστορικό όρων του εργαζομένου.'
    },
    ROTATIONAL_EMPLOYMENT_NOT_SUPPORTED: {
        title: 'Η περίπτωση εκ περιτροπής απασχόλησης χρειάζεται έλεγχο',
        explanation: 'Η συγκεκριμένη εβδομάδα εκ περιτροπής απασχόλησης δεν μπορεί να αξιολογηθεί με ασφάλεια αυτόματα.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα, τις κάρτες και τις συμβατικές ημέρες εργασίας της εβδομάδας.'
    },
    TARGET_LOCKED: {
        title: 'Η πιθανή ημέρα ρεπό είναι κλειδωμένη',
        explanation: 'Η ημέρα που θα μπορούσε να χρησιμοποιηθεί ως ρεπό δεν είναι διαθέσιμη για αλλαγή.',
        recommendedAction: 'Ελέγξτε την κλειδωμένη ημέρα και επιλέξτε την κατάλληλη υπάρχουσα ενέργεια.'
    },
    SOURCE_LOCKED: {
        title: 'Η ημέρα εργασίας είναι κλειδωμένη',
        explanation: 'Η ημέρα εργασίας που συνδέεται με την περίπτωση δεν είναι διαθέσιμη για αλλαγή.',
        recommendedAction: 'Ελέγξτε την κλειδωμένη ημέρα πριν καταγράψετε απόφαση.'
    },
    SIXTH_DAY_CANDIDATE_NOT_DETERMINISTIC: {
        title: 'Δεν προσδιορίζεται με βεβαιότητα η 6η ημέρα',
        explanation: 'Περισσότερες από μία ημέρες μπορούν να χαρακτηριστούν ως 6η ημέρα εργασίας.',
        recommendedAction: 'Ελέγξτε το πρόγραμμα και τις κάρτες ολόκληρης της εβδομάδας.'
    },
    SEVENTH_CONSECUTIVE_ACTUAL_WORK_DAY_CONTRACT_VIOLATION: {
        title: 'Εντοπίστηκε εργασία κατά την 7η συνεχόμενη ημέρα',
        explanation: 'Τα πραγματικά στοιχεία δείχνουν απασχόληση και κατά την 7η συνεχόμενη ημέρα της εβδομάδας.',
        recommendedAction: 'Ελέγξτε άμεσα το πρόγραμμα, τις κάρτες και τους όρους εργασίας της εβδομάδας.'
    }
});

const unknownActionableIssuePresentation = Object.freeze({
    title: 'Απαιτείται περαιτέρω έλεγχος',
    explanation: 'Το σύστημα δεν μπόρεσε να καταλήξει με ασφάλεια σε αυτόματη απόφαση για τη συγκεκριμένη εβδομάδα.',
    recommendedAction: 'Ελέγξτε το πρόγραμμα, τις κάρτες και τα στοιχεία της συγκεκριμένης εβδομάδας.'
});

function actionableIssuePresentation(issueCode) {
    const code = String(issueCode || '').trim();
    if (actionableIssuePresentationCatalog[code]) {
        return actionableIssuePresentationCatalog[code];
    }
    const knownExplanation = atomicRepoTransferDiagnosticLabels[code];
    return knownExplanation
        ? {
              title: knownExplanation,
              explanation: knownExplanation,
              recommendedAction: 'Ελέγξτε το πρόγραμμα, τις κάρτες και τα στοιχεία της συγκεκριμένης εβδομάδας.'
          }
        : unknownActionableIssuePresentation;
}

function resolveActionableIssueGroups(projection = {}) {
    if (Array.isArray(projection.actionable_issue_groups)) {
        return projection.actionable_issue_groups;
    }
    const groups = new Map();
    (Array.isArray(projection.review_outcomes) ? projection.review_outcomes : [])
        .forEach((outcome) => {
            const issueCodes = Array.isArray(outcome?.blocked_target_reasons) &&
                outcome.blocked_target_reasons.length
                ? outcome.blocked_target_reasons
                : [outcome?.outcome_code];
            [...new Set(issueCodes)].forEach((issueCode) => {
                const code = String(issueCode || '').trim();
                if (!code || getAtomicRepoTransferDiagnosticCategory(code) === 'INFORMATIONAL_INTERNAL') {
                    return;
                }
                if (!groups.has(code)) groups.set(code, []);
                groups.get(code).push(outcome);
            });
        });
    return [...groups.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([issueCode, cases]) => ({
            issue_code: issueCode,
            category: getAtomicRepoTransferDiagnosticCategory(issueCode),
            count: cases.length,
            employees_count: new Set(cases.map((issueCase) =>
                `${issueCase.team || ''}|${issueCase.company_kod || ''}|${issueCase.ypokatasthma || ''}|${issueCase.employee_kodikos || ''}`
            )).size,
            cases
        }));
}

function actionableIssueEmployeeLabel(issueCase = {}) {
    const code = String(issueCase.employee_kodikos || '').trim();
    const branch = String(issueCase.ypokatasthma || '').trim();
    const row = currentReviewRows.find(
        (candidate) => String(candidate?.kodikos || '').trim() === code &&
            (!branch || String(candidate?.ypokatasthma || '').trim() === branch)
    );
    const name = `${row?.eponymo || ''} ${row?.onoma || ''}`.trim();
    return name ? `${code} — ${name}` : `Εργαζόμενος ${code || 'χωρίς διαθέσιμο κωδικό'}`;
}

function actionableIssueRelatedDates(issueCase = {}) {
    const dates = new Set([
        issueCase.source?.hmeromhnia,
        issueCase.target?.hmeromhnia,
        issueCase.source_date,
        issueCase.target_date,
        ...(Array.isArray(issueCase.related_dates) ? issueCase.related_dates : []),
        ...(Array.isArray(issueCase.blocked_target_candidates)
            ? issueCase.blocked_target_candidates.map((candidate) => candidate?.hmeromhnia)
            : [])
    ].filter(Boolean));
    return [...dates].sort().map(formatPolicyPreviewDate);
}

function renderActionableIssueCase(issueCase = {}, issueCode, groupIndex, caseIndex) {
    const dates = actionableIssueRelatedDates(issueCase);
    const weekStart = formatPolicyPreviewDate(issueCase.week_start);
    const weekEnd = formatPolicyPreviewDate(issueCase.week_end);
    const sourceHours = issueCase.source?.cards_ores_ergasias ?? issueCase.card_hours;
    const candidateCount = Array.isArray(issueCase.blocked_target_candidates)
        ? issueCase.blocked_target_candidates.length
        : Number(issueCase.target_candidates_count || 0);
    const guidance = (Array.isArray(issueCase.investigation_guidance)
        ? issueCase.investigation_guidance
        : [])
        .filter((value) => ['ΑΔΕΙΑ', 'ΑΠΟΥΣΙΑ'].includes(value))
        .map((value) => value === 'ΑΔΕΙΑ' ? 'άδεια' : 'απουσία');
    const finding = actionableIssuePresentation(issueCode).explanation;
    const blockedCandidates = (Array.isArray(issueCase.blocked_target_candidates)
        ? issueCase.blocked_target_candidates
        : []).filter((candidate) => /^\d{4}-\d{2}-\d{2}$/.test(
        String(candidate?.hmeromhnia || '')
    ));
    return `
        <article class="actionable-issue-case" data-actionable-group-index="${escapeHtml(groupIndex)}"
            data-actionable-case-index="${escapeHtml(caseIndex)}">
            <div class="fw-semibold">${escapeHtml(actionableIssueEmployeeLabel(issueCase))}</div>
            <div><span class="text-muted">Τι βρέθηκε:</span> ${escapeHtml(finding)}</div>
            ${issueCase.week_start ? `<div><span class="text-muted">Εβδομάδα:</span> ${escapeHtml(weekStart)}–${escapeHtml(weekEnd)}</div>` : ''}
            ${dates.length ? `<div><span class="text-muted">Σχετικές ημέρες:</span> ${escapeHtml(dates.join(', '))}</div>` : ''}
            ${Number.isFinite(Number(sourceHours)) ? `<div><span class="text-muted">Ώρες κάρτας:</span> ${escapeHtml(formatAtomicRepoTransferHours(sourceHours))}</div>` : ''}
            ${candidateCount > 0 ? `<div><span class="text-muted">Πιθανές ημέρες:</span> ${escapeHtml(candidateCount)}</div>` : ''}
            ${guidance.length ? `<div><span class="text-muted">Τι χρειάζεται:</span> Ελέγξτε αν υπάρχει ${escapeHtml(guidance.join(' ή '))}.</div>` : ''}
            ${blockedCandidates.length ? `<div class="mt-1"><span class="text-muted">Υποψήφιες ημέρες:</span><ul class="mb-0">${blockedCandidates.map((candidate) =>
                `<li>${escapeHtml(formatPolicyPreviewDate(candidate.hmeromhnia))}${candidate.current_category ? ` — ${escapeHtml(candidate.current_category)}` : ''}${(Array.isArray(candidate.blocker_reasons) ? candidate.blocker_reasons : []).map((reason) =>
                    `<div>${escapeHtml(reviewHrReasonLabel(reason))}</div>`
                ).join('')}</li>`
            ).join('')}</ul></div>` : ''}
            <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
                <button type="button" class="btn btn-sm actionable-issue-open-case employment-review-action-btn employment-review-action-primary"
                    data-actionable-group-index="${escapeHtml(groupIndex)}"
                    data-actionable-case-index="${escapeHtml(caseIndex)}">Άνοιγμα στον πίνακα</button>
                <span class="small text-muted actionable-issue-navigation-feedback" aria-live="polite"></span>
            </div>
        </article>
    `;
}

function canonicalGroupingForActionableCase(issueCase = {}) {
    const employeeKodikos = String(issueCase.employee_kodikos || '').trim();
    const weekStart = String(issueCase.week_start || '').slice(0, 10);
    if (!employeeKodikos || !weekStart) return null;
    return currentReviewDeviations.find((deviation) =>
        String(deviation?.kodikos || '').trim() === employeeKodikos &&
        String(deviation?.week_apo || deviation?.weekStart || '').slice(0, 10) === weekStart
    ) || null;
}

function renderCanonicalActionableCases(group = {}, groupIndex) {
    const cases = (Array.isArray(group.cases) ? group.cases : []).map((issueCase, caseIndex) => {
        const grouping = canonicalGroupingForActionableCase(issueCase);
        return { issueCase, caseIndex, grouping };
    });
    const displayGroups = new Map();
    cases.forEach((item) => {
        const groupKey = String(item.grouping?.canonical_identical_group_key || '').trim();
        const count = Number(item.grouping?.canonical_identical_group_count || 1);
        const displayKey = groupKey && count > 1
            ? `group:${groupKey}`
            : `single:${item.caseIndex}`;
        if (!displayGroups.has(displayKey)) displayGroups.set(displayKey, []);
        displayGroups.get(displayKey).push(item);
    });

    return [...displayGroups.values()].map((items) => {
        const representative = items[0];
        const grouping = representative.grouping || {};
        const identicalCount = Number(grouping.canonical_identical_group_count || 1);
        const identicalGroupKey = String(grouping.canonical_identical_group_key || '').trim();
        if (!identicalGroupKey || identicalCount <= 1) {
            return renderActionableIssueCase(
                representative.issueCase,
                group.issue_code,
                groupIndex,
                representative.caseIndex
            );
        }
        const members = items.map(({ issueCase }) =>
            `<li><strong>${escapeHtml(issueCase.employee_kodikos || '')}</strong> — ${escapeHtml(formatPolicyPreviewDate(issueCase.week_start))}–${escapeHtml(formatPolicyPreviewDate(issueCase.week_end))}</li>`
        ).join('');
        return `<article class="actionable-issue-case canonical-identical-group">
            <div class="fw-semibold">${escapeHtml(identicalCount)} όμοιες περιπτώσεις</div>
            <ul class="mb-2">${members}</ul>
            <button type="button" class="btn btn-sm canonical-decision-open employment-review-action-btn employment-review-action-primary"
                data-employee-kodikos="${escapeHtml(representative.issueCase.employee_kodikos || '')}"
                data-ypokatasthma="${escapeHtml(representative.issueCase.ypokatasthma || '')}"
                data-identical-group-count="${escapeHtml(identicalCount)}"
                data-identical-group-key="${escapeHtml(identicalGroupKey)}"
                data-week-start="${escapeHtml(String(representative.issueCase.week_start || '').slice(0, 10))}">Απόφαση για την ομάδα</button>
        </article>`;
    }).join('');
}

function renderActionableIssueGroups(issueGroups = []) {
    const groups = (Array.isArray(issueGroups) ? issueGroups : []).filter(
        (group) => Number(group?.count) > 0 && Array.isArray(group?.cases) &&
            getAtomicRepoTransferDiagnosticCategory(group?.issue_code) !==
                'INFORMATIONAL_INTERNAL'
    );

    if (groups.length === 0) return '';

    return `
        <div class="atomic-repo-transfer-diagnostic-summary">
            <div class="fw-semibold">${currentEmploymentReviewLifecyclePresentation?.stages?.STAGE2
                ?.business_status === 'COMPLETED' && Number(currentEmploymentReviewLifecyclePresentation
                    ?.stages?.STAGE2?.pending_count || 0) === 0
                ? 'Περιπτώσεις προς ενημερωτικό έλεγχο'
                : 'Εκκρεμότητες που απαιτούν ενέργεια'}</div>
            <div class="actionable-issue-groups">
                ${groups
                    .map((group, groupIndex) => {
                        const presentation = actionableIssuePresentation(group.issue_code);
                        const panelId = `actionableIssuePanel-${groupIndex}`;
                        const countLabel = Number(group.count) === 1 ? 'περίπτωση' : 'περιπτώσεις';
                        return `<div class="actionable-issue-group">
                            <button type="button" class="actionable-issue-summary" aria-expanded="false"
                                aria-controls="${panelId}" data-actionable-group-index="${escapeHtml(groupIndex)}">
                                <span><strong>${escapeHtml(group.count)} ${countLabel}</strong> — ${escapeHtml(presentation.title)}</span>
                                <span aria-hidden="true" class="actionable-issue-chevron">▸</span>
                            </button>
                            <div class="actionable-issue-panel d-none" id="${panelId}">
                                <div class="actionable-issue-guidance">
                                    <div><strong>Γιατί εμφανίζεται αυτή η εκκρεμότητα:</strong> ${escapeHtml(presentation.explanation)}</div>
                                    <div><strong>Τι προτείνεται να κάνει ο Υπεύθυνος Ανθρώπινου Δυναμικού:</strong> ${escapeHtml(presentation.recommendedAction)}</div>
                                </div>
                                <div class="actionable-issue-cases">
                                    ${group.issue_code === 'CANONICAL_REPO_IDENTITIES_NOT_DETERMINISTIC'
                                        ? renderCanonicalActionableCases(group, groupIndex)
                                        : group.cases.map((issueCase, caseIndex) =>
                                        renderActionableIssueCase(
                                            issueCase,
                                            group.issue_code,
                                            groupIndex,
                                            caseIndex
                                        )
                                    ).join('')}
                                </div>
                            </div>
                        </div>`;
                    })
                    .join('')}
            </div>
        </div>
    `;
}

function hasCurrentOrphanResolutionApproval(row = {}) {
    return row.orphan_card_resolution?.status === 'HR_APPROVED' &&
        row.orphan_card_resolution_preview?.approvalCurrent === true;
}

function buildPreCalculationDataIssueGroups(rows = []) {
    const groupsByCode = new Map();
    (Array.isArray(rows) ? rows : []).forEach((row) => {
        const issue = resolveCardEvidenceIssue(row);
        if (!issue) return;
        if (issue.code === 'ORPHAN_CARD_PUNCH' &&
            hasCurrentOrphanResolutionApproval(row)) return;
        if (issue.code === 'ZERO_LENGTH_CARD_EVIDENCE' &&
            row.zero_length_card_resolution?.status === 'HR_APPROVED') return;
        const groupCode = ['ORPHAN_CARD_PUNCH', 'ZERO_LENGTH_CARD_EVIDENCE']
            .includes(issue.code) ? issue.code : 'INVALID_CARD_EVIDENCE';
        if (!groupsByCode.has(groupCode)) {
            groupsByCode.set(groupCode, {
                issue_code: groupCode,
                title: issue.code === 'ORPHAN_CARD_PUNCH'
                    ? 'Ορφανό χτύπημα κάρτας'
                    : issue.code === 'ZERO_LENGTH_CARD_EVIDENCE'
                        ? 'Μη έγκυρο μηδενικό διάστημα κάρτας'
                    : 'Άκυρα στοιχεία κάρτας',
                cases: []
            });
        }
        groupsByCode.get(groupCode).cases.push({
            prodhlomena_oraria_id: String(row._id || row.id || ''),
            employee_kodikos: String(row.kodikos || ''),
            employee_name: String(
                row.employeeName || `${row.eponymo || ''} ${row.onoma || ''}`
            ).trim(),
            source_date: String(row.hmeromhnia || '').slice(0, 10),
            finding: issue.finding,
            guidance: issue.guidance
            , issue_code: issue.code
        });
    });
    return [...groupsByCode.values()]
        .map((group) => ({ ...group, count: group.cases.length }))
        .sort((left, right) => left.title.localeCompare(right.title, 'el'));
}

function renderApprovedOrphanAuditBadge(row = {}) {
    const issue = resolveCardEvidenceIssue(row);
    if (issue?.code !== 'ORPHAN_CARD_PUNCH') return '';
    const resolution = row.orphan_card_resolution;
    const snapshotMatches = !resolution?.approved_work_intervals ||
        (resolution.raw_card_snapshot && Object.entries(resolution.raw_card_snapshot)
            .every(([field, value]) => String(row[field] ?? '') === String(value ?? '')) &&
            [1, 2, 3].every(number => {
                const interval = resolution.approved_work_intervals.find(item => Number(item.pairNumber) === number);
                return String(row[`apo_ora_0${number}_apologistika`] || '') === (interval?.start || '') &&
                    String(row[`eos_ora_0${number}_apologistika`] || '') === (interval?.end || '');
            }));
    const status = hasCurrentOrphanResolutionApproval(row) && snapshotMatches
        ? 'Εγκεκριμένος χειρισμός HR· το αρχικό χτύπημα διατηρείται'
        : 'Εκκρεμεί ρητή έγκριση χειρισμού από HR';
    return `<div class="mt-1"><span class="badge text-bg-warning" title="${status}">ΟΡΦΑΝΟ ΧΤΥΠΗΜΑ</span></div>`;
}

function renderPreCalculationDataIssues(rows = []) {
    const container = document.getElementById('policyPreviewGroupsContainer');
    if (!container) return;
    currentPreCalculationDataIssueGroups = buildPreCalculationDataIssueGroups(rows);
    if (currentPreCalculationDataIssueGroups.length === 0) {
        container.innerHTML = '';
        return;
    }
    container.innerHTML = `
        <section class="card border rounded employment-review-pending-summary"
            aria-label="Εκκρεμότητες δεδομένων πριν τον υπολογισμό">
            <div class="card-body py-2">
                <div class="fw-semibold">Εκκρεμότητες δεδομένων πριν τον υπολογισμό</div>
                <div class="small text-muted mb-2">Ελέγξτε την ποιότητα των δεδομένων πριν εκτελέσετε τον υπολογισμό ή την ανακατασκευή της περιόδου.</div>
                <div class="actionable-issue-groups">
                    ${currentPreCalculationDataIssueGroups.map((group, groupIndex) => {
                        const panelId = `preCalculationDataIssuePanel-${groupIndex}`;
                        const countLabel = group.count === 1 ? 'περίπτωση' : 'περιπτώσεις';
                        return `<div class="actionable-issue-group">
                            <button type="button" class="actionable-issue-summary" aria-expanded="false"
                                aria-controls="${panelId}" data-actionable-group-index="${groupIndex}">
                                <span><strong>${group.count} ${countLabel}</strong> — ${escapeHtml(group.title)}</span>
                                <span aria-hidden="true" class="actionable-issue-chevron">▸</span>
                            </button>
                            <div class="actionable-issue-panel d-none" id="${panelId}">
                                <div class="actionable-issue-cases">${group.cases.map((issueCase, caseIndex) => `
                                    <article class="actionable-issue-case">
                                        <div class="fw-semibold">${escapeHtml(actionableIssueEmployeeLabel(issueCase))}</div>
                                        <div>${escapeHtml(formatPolicyPreviewDate(issueCase.source_date))}</div>
                                        <div><span class="text-muted">Τι βρέθηκε:</span> ${escapeHtml(issueCase.finding)}</div>
                                        <div><span class="text-muted">Τι πρέπει να γίνει:</span> ${escapeHtml(issueCase.guidance)}</div>
                                        <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
                                            <button type="button" class="btn btn-sm actionable-issue-open-case employment-review-action-btn employment-review-action-primary"
                                                data-issue-source="pre-calculation" data-actionable-group-index="${groupIndex}"
                                                data-actionable-case-index="${caseIndex}">${group.issue_code === 'ZERO_LENGTH_CARD_EVIDENCE'
                                                    ? 'Επίλυση πραγματικής απασχόλησης'
                                                    : 'Άνοιγμα στον πίνακα'}</button>
                                            <span class="small text-muted actionable-issue-navigation-feedback" aria-live="polite"></span>
                                        </div>
                                    </article>`).join('')}</div>
                            </div>
                        </div>`;
                    }).join('')}
                </div>
            </div>
        </section>`;
    bindActionableIssueEvents(container);
}

function renderAtomicRepoTransferDiagnostics(projection = {}) {
    const reasonCounts = projection.reason_counts || {};
    const warningCounts = projection.warning_counts || {};
    const warningMessages = [];

    if (getAtomicRepoTransferCount(warningCounts, 'TARGET_ZERO_HOURS_WITH_CARD_INTERVALS') > 0) {
        warningMessages.push(
            'Η ημέρα-στόχος έχει μηδενικές συνολικές ώρες αλλά περιέχει στοιχεία καρτών. Η πρόταση παραμένει μόνο για ανθρώπινο έλεγχο.'
        );
    }

    if (
        resolveActionableIssueGroups(projection).length === 0 &&
        warningMessages.length === 0
    ) {
        return '';
    }

    return `
        <div class="atomic-repo-transfer-diagnostics">
            ${renderActionableIssueGroups(resolveActionableIssueGroups(projection))}
            ${warningMessages
                .map(
                    (message) =>
                        `<div class="atomic-repo-transfer-warning">${escapeHtml(message)}</div>`
                )
                .join('')}
        </div>
    `;
}

function getAtomicRepoTransferWarningMessage(code) {
    if (code === 'TARGET_ZERO_HOURS_WITH_CARD_INTERVALS') {
        return 'Η ημέρα-στόχος έχει μηδενικές συνολικές ώρες αλλά περιέχει στοιχεία καρτών. Η πρόταση παραμένει μόνο για ανθρώπινο έλεγχο.';
    }
    return 'Η πρόταση περιέχει προειδοποίηση και παραμένει μόνο για ανθρώπινο έλεγχο.';
}

const atomicReusableBlockingDiagnostics = new Set([
    'ATOMIC_LINKED_SET_ROW_OVERLAP',
    'ATOMIC_REUSABLE_MULTIPLE_ACTIVE_MATCHES',
    'ATOMIC_LINKED_SET_SOURCE_SCOPE_UNRESOLVED',
    'ATOMIC_LINKED_SET_CONTRACT_INVALID',
    'ATOMIC_LINKED_SET_POLICY_CONTEXT_INCOMPLETE',
    'ATOMIC_LINKED_SET_PROFILE_CONTEXT_INCOMPLETE',
    'ATOMIC_LINKED_SET_MEMBER_INELIGIBLE'
]);

function atomicReusableDiagnosticMessage(code) {
    const messages = {
        ATOMIC_LINKED_SET_ROW_OVERLAP:
            'Η ίδια ημέρα συμμετέχει σε περισσότερες από μία προτάσεις. Απαιτείται χειροκίνητος έλεγχος όλων των προτάσεων.',
        ATOMIC_REUSABLE_MULTIPLE_ACTIVE_MATCHES:
            'Βρέθηκαν πολλαπλές ενεργές πολιτικές για την ίδια περίπτωση. Απαιτείται επίλυση από HR.',
        ATOMIC_LINKED_SET_SOURCE_SCOPE_UNRESOLVED:
            'Δεν επιβεβαιώθηκε με ασφάλεια το παράρτημα της ημέρας προέλευσης.',
        ATOMIC_LINKED_SET_MEMBER_INELIGIBLE:
            'Ένα από τα δύο συνδεδεμένα μέλη δεν είναι διαθέσιμο για επαναχρησιμοποιήσιμη έγκριση.'
    };
    return messages[code] ||
        'Η συνδεδεμένη πρόταση δεν είναι κατάλληλη για μελλοντική επαναχρησιμοποιήσιμη έγκριση.';
}

function renderAtomicReusableDecision(group = {}) {
    const reusable = group.reusable_decision || {};
    if (group.status !== 'RESOLVED_BY_POLICY' || !reusable.approval_id) return '';
    const effectiveTo = reusable.effective_to
        ? formatPolicyPreviewDate(reusable.effective_to)
        : 'Χωρίς λήξη';
    const revoke = userCanManageReusablePolicyApproval()
        ? `<button type="button" class="btn btn-sm btn-outline-danger policy-preview-revoke-btn" data-approval-id="${escapeHtml(reusable.approval_id)}">Ανάκληση πολιτικής</button>`
        : '';
    return `
        <div class="atomic-repo-transfer-reusable-resolution">
            <div class="fw-semibold">Εγκρίθηκε βάσει παλιότερης απόφασης HR</div>
            <div class="small">Εγκρίθηκε από: ${escapeHtml(reusable.approved_by_user_name || 'HR')}</div>
            <div class="small">Ημερομηνία έγκρισης: ${escapeHtml(formatPolicyPreviewDateTime(reusable.approved_at))}</div>
            <div class="small">Ισχύει από: ${escapeHtml(formatPolicyPreviewDate(reusable.effective_from))}</div>
            <div class="small">Λήξη: ${escapeHtml(effectiveTo)}</div>
            <div class="small">Έκδοση επαναχρησιμοποιήσιμου αποτυπώματος: ${escapeHtml(reusable.fingerprint_version || 5)}</div>
            <div class="small text-muted mt-1">Η έγκριση βάσει παλιότερης πολιτικής δεν εφαρμόζει αυτόματα τη μεταφορά. Για την εφαρμογή απαιτείται νέα καταγεγραμμένη απόφαση για την τρέχουσα πρόταση.</div>
            <div class="mt-2">${revoke}</div>
        </div>
    `;
}

function renderAtomicRepoTransferGroup(group = {}, index = 0) {
    const items = Array.isArray(group.items) ? group.items : [];
    const source = items.find((item) => item?.role === 'SOURCE_BECOMES_WORK') || {};
    const target = items.find((item) => item?.role === 'TARGET_BECOMES_REPO') || {};
    const employeeCode = source.employee_kodikos || target.employee_kodikos || '-';
    const warnings = Array.isArray(group.warnings) ? group.warnings : [];
    const isExpanded = index === 0;
    const detailsId = `atomicRepoTransferPair-${index}`;
    const decisionState = currentRepoTransferDecisionsByProposalId.get(String(group.group_id || '')) || null;
    const recordedDecision = decisionState?.current_decision || null;
    const selectedBranch = String(currentPolicyPreviewBaseParams?.get('ypokatasthma') || '').trim();
    const hasSpecificBranch = selectedBranch !== '' && selectedBranch.toUpperCase() !== 'ALL' && !selectedBranch.includes(',');
    const isResolvedByReusable = group.status === 'RESOLVED_BY_POLICY' &&
        Boolean(group.reusable_decision?.approval_id);
    const reusableDiagnostics = Array.isArray(group.atomic_reusable_diagnostics)
        ? group.atomic_reusable_diagnostics
        : [];
    const blockingReusableDiagnostics = reusableDiagnostics.filter((code) =>
        atomicReusableBlockingDiagnostics.has(code)
    );
    const canOfferAtomicReusable = !isResolvedByReusable &&
        group.status === 'NEEDS_REVIEW' &&
        group.decision_grain === 'ATOMIC_LINKED_SET' &&
        blockingReusableDiagnostics.length === 0 &&
        userCanManageReusablePolicyApproval() &&
        hasSpecificBranch &&
        !recordedDecision;
    const decisionLabels = {
        APPROVE_PROPOSAL: 'Έγκριση πρότασης',
        REJECT_PROPOSAL: 'Απόρριψη πρότασης',
        NEEDS_MORE_REVIEW: 'Χρειάζεται περαιτέρω έλεγχο'
    };
    const recordedDecisionHtml = recordedDecision
        ? `<div class="atomic-repo-transfer-decision-recorded">
               <div class="fw-semibold">Η απόφαση έχει ήδη καταγραφεί.</div>
               <div class="small">Απόφαση: ${escapeHtml(decisionLabels[recordedDecision.decision_code] || '-')}</div>
               <div class="small">Χρήστης: ${escapeHtml(recordedDecision.created_by_user_name || '-')} · ${escapeHtml(formatPolicyPreviewDateTime(recordedDecision.created_at))}</div>
               ${recordedDecision.notes ? `<div class="small">Σημειώσεις: ${escapeHtml(recordedDecision.notes)}</div>` : ''}
           </div>`
        : '<div class="small text-muted">Δεν έχει καταγραφεί απόφαση για αυτή την πρόταση.</div>';
    const isCurrentApproval = recordedDecision?.decision_code === 'APPROVE_PROPOSAL';
    const applyState = String(decisionState?.apply_state || 'NOT_APPROVED');
    const staleDecisionHtml = applyState === 'STALE_DECISION'
        ? '<div class="small text-warning-emphasis mt-2">Η προηγούμενη έγκριση δεν ισχύει πλέον, επειδή τα δεδομένα της πρότασης έχουν αλλάξει. Απαιτείται νέος έλεγχος και νέα απόφαση.</div>'
        : '';
    const applyMessages = {
        RUNTIME_DISABLED: 'Η εφαρμογή δεν είναι ακόμη ενεργοποιημένη.',
        INDEXES_NOT_READY: 'Η ασφαλής εφαρμογή δεν είναι ακόμη διαθέσιμη.',
        NOT_AUTHORIZED: 'Δεν έχετε δικαίωμα εφαρμογής εγκεκριμένης πρότασης.',
        ALREADY_APPLIED: 'Η εγκεκριμένη μεταφορά έχει ήδη εφαρμοστεί.',
        STALE_DECISION: 'Τα δεδομένα έχουν αλλάξει μετά την έγκριση και απαιτείται νέος έλεγχος.',
        NOT_APPROVED: 'Η πρόταση δεν έχει εγκεκριμένη απόφαση.'
    };
    const serverCanApply = decisionState?.can_apply === true;
    const canApply = userCanApplyRepoTransferDecision() && serverCanApply && hasSpecificBranch;
    const applyHtml = applyState === 'ALREADY_APPLIED' && decisionState?.current_execution
        ? `<div class="mt-2"><span class="badge text-bg-success">Η πρόταση εφαρμόστηκε</span><span class="small ms-2">${escapeHtml(formatPolicyPreviewDateTime(decisionState.current_execution.applied_at))}${decisionState.current_execution.created_by_user_name ? ` · ${escapeHtml(decisionState.current_execution.created_by_user_name)}` : ''}</span></div>`
        : !isCurrentApproval ? '' : !canApply
        ? `<div class="small text-muted mt-2">${escapeHtml(applyMessages[applyState] || 'Η εγκεκριμένη πρόταση δεν είναι διαθέσιμη για εφαρμογή.')}</div>`
        : `<div class="mt-2">
               <button type="button" class="btn btn-sm policy-preview-decision-success atomic-repo-transfer-apply-btn employment-review-action-btn employment-review-action-success" data-atomic-group-index="${escapeHtml(index)}" data-decision-id="${escapeHtml(recordedDecision?.id || '')}">Εφαρμογή εγκεκριμένης μεταφοράς</button>
           </div>`;
    const olderDecisions = Array.isArray(decisionState?.history)
        ? decisionState.history.filter((decision) => decision?.is_current !== true)
        : [];
    const previousDecisionHistory = olderDecisions.length > 0
        ? `<details class="atomic-repo-transfer-previous-decisions mt-2">
               <summary class="small fw-semibold">Προηγούμενες καταγεγραμμένες αποφάσεις (${escapeHtml(olderDecisions.length)})</summary>
               <div class="mt-2">
                   ${olderDecisions.map((decision) => `<div class="border-top pt-2 mt-2">
                       <div class="small">Απόφαση: ${escapeHtml(decisionLabels[decision.decision_code] || '-')}</div>
                       <div class="small">Χρήστης: ${escapeHtml(decision.created_by_user_name || '-')} · ${escapeHtml(formatPolicyPreviewDateTime(decision.created_at))}</div>
                       ${decision.notes ? `<div class="small">Σημειώσεις: ${escapeHtml(decision.notes)}</div>` : ''}
                   </div>`).join('')}
               </div>
           </details>`
        : '';
    const decisionButtons = !isResolvedByReusable && userCanRecordRepoTransferDecision() ? Object.entries(decisionLabels).map(([code, label]) => {
        const style = code === 'APPROVE_PROPOSAL' ? 'policy-preview-decision-success' : code === 'REJECT_PROPOSAL' ? 'policy-preview-decision-danger' : 'policy-preview-decision-warning';
        const semanticStyle = code === 'APPROVE_PROPOSAL' ? 'employment-review-action-success' : code === 'REJECT_PROPOSAL' ? 'employment-review-action-danger' : 'employment-review-action-warning';
        return `<button type="button" class="btn btn-sm ${style} atomic-repo-transfer-decision-btn employment-review-action-btn ${semanticStyle}" data-atomic-group-index="${escapeHtml(index)}" data-decision-code="${escapeHtml(code)}" ${recordedDecision || !hasSpecificBranch ? 'disabled aria-disabled="true"' : ''}>${escapeHtml(label)}</button>`;
    }).join('') : '';
    const reusableApprovalButton = canOfferAtomicReusable
        ? `<button type="button" class="btn btn-sm atomic-repo-transfer-reusable-btn employment-review-action-btn employment-review-action-success" data-atomic-group-index="${escapeHtml(index)}">Έγκριση πρότασης για μελλοντική εφαρμογή</button>`
        : '';
    const reusableDiagnosticHtml = blockingReusableDiagnostics.length
        ? `<div class="atomic-repo-transfer-group-warnings mt-2">${blockingReusableDiagnostics
              .map((code) => `<div class="atomic-repo-transfer-warning" data-diagnostic-code="${escapeHtml(code)}">${escapeHtml(atomicReusableDiagnosticMessage(code))}</div>`)
              .join('')}</div>`
        : '';
    return `
        <article class="atomic-repo-transfer-group" data-atomic-group-id="${escapeHtml(
            group.group_id || ''
        )}">
            <div class="atomic-repo-transfer-group-header">
                <div>
                    <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                        <span class="badge ${isResolvedByReusable ? 'text-bg-success' : 'text-bg-warning'}">${isResolvedByReusable ? 'Επιλύθηκε από επαναχρησιμοποιήσιμη πολιτική' : 'Πρόταση προς έλεγχο από HR'}</span>
                        <span class="fw-semibold">Συνδεδεμένη πρόταση μεταφοράς ρεπό</span>
                    </div>
                    <div class="small text-muted">
                        Εργαζόμενος: ${escapeHtml(employeeCode)} · Ημερομηνίες πρότασης:
                        ${escapeHtml(formatPolicyPreviewDate(group.first_date))}–${escapeHtml(
                            formatPolicyPreviewDate(group.last_date)
                        )}
                    </div>
                    <div class="atomic-repo-transfer-safety-flags">
                        <span>Μία απόφαση / δύο συνδεδεμένες αλλαγές</span>
                        <span>Απαιτείται απόφαση HR</span>
                        <span>Καμία αλλαγή δεν γίνεται από την προεπισκόπηση.</span>
                    </div>
                </div>
                <button
                    type="button"
                    class="btn btn-sm btn-outline-secondary atomic-repo-transfer-toggle"
                    data-atomic-target-id="${escapeHtml(detailsId)}"
                    aria-expanded="${String(isExpanded)}">
                    ${isExpanded ? 'Απόκρυψη ζεύγους' : 'Προβολή ζεύγους'}
                </button>
            </div>
            ${
                warnings.length > 0
                    ? `<div class="atomic-repo-transfer-group-warnings">${warnings
                          .map(
                              (warning) => `
                                  <div class="atomic-repo-transfer-warning">
                                      ${escapeHtml(getAtomicRepoTransferWarningMessage(warning))}
                                  </div>
                              `
                          )
                          .join('')}</div>`
                    : ''
            }
            ${renderAtomicRepoTransferResolution(group)}
            ${reusableDiagnosticHtml}
            <div
                class="atomic-repo-transfer-pair ${isExpanded ? '' : 'd-none'}"
                id="${escapeHtml(detailsId)}">
                <div class="atomic-repo-transfer-pair-grid">
                    ${renderAtomicRepoTransferItem(source, 'SOURCE_BECOMES_WORK')}
                    ${renderAtomicRepoTransferItem(target, 'TARGET_BECOMES_REPO')}
                </div>
            </div>
            <div class="policy-preview-approval-panel mt-2">
                <div class="small fw-semibold mb-1">Απόφαση για ολόκληρη τη συνδεδεμένη πρόταση</div>
                ${hasSpecificBranch ? '' : '<div class="small text-warning-emphasis mb-2">Για την καταγραφή απόφασης επιλέξτε συγκεκριμένο υποκατάστημα.</div>'}
                ${isResolvedByReusable ? renderAtomicReusableDecision(group) : recordedDecisionHtml}
                ${staleDecisionHtml}
                ${previousDecisionHistory}
                <div class="policy-preview-decision-actions mt-2">${decisionButtons}${reusableApprovalButton}</div>
                ${applyHtml}
            </div>
        </article>
    `;
}

function highlightActionableIssueTarget(target) {
    target.classList.remove('actionable-issue-target-highlight');
    target.classList.add('actionable-issue-target-highlight');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const scrollContainer = target.closest('.employment-review-scroll-container');
    if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const stickyHeaderHeight = document.querySelector(
            '.employment-review-scroll-container #resultsTable > thead'
        )?.getBoundingClientRect().height || 0;
        const visibleTop = containerRect.top + stickyHeaderHeight;
        const visibleBottom = containerRect.bottom;
        const previousScrollLeft = scrollContainer.scrollLeft;
        if (targetRect.top < visibleTop) {
            scrollContainer.scrollTop += targetRect.top - visibleTop - 8;
        } else if (targetRect.bottom > visibleBottom) {
            scrollContainer.scrollTop += targetRect.bottom - visibleBottom + 8;
        }
        scrollContainer.scrollLeft = previousScrollLeft;
    }
    window.setTimeout(() => target.classList.remove('actionable-issue-target-highlight'), 3000);
}

function openActionableIssueInTable(issueCase = {}, feedback = null, preferDaily = false) {
    const stage4Collapse = document.getElementById('employmentReviewStage4Collapse');
    if (stage4Collapse) {
        bootstrap.Collapse.getOrCreateInstance(stage4Collapse, { toggle: false }).show();
    }
    const employeeKodikos = String(issueCase.employee_kodikos || '').trim();
    const ypokatasthma = String(issueCase.ypokatasthma || '').trim();
    const groupRow = [...document.querySelectorAll('#resultsTable .employee-group-row')]
        .find((row) =>
            String(row.dataset.employeeKodikos || '') === employeeKodikos &&
            (!ypokatasthma || String(row.dataset.ypokatasthma || '') === ypokatasthma)
        );
    if (!groupRow) {
        if (feedback) feedback.textContent = 'Η περίπτωση δεν είναι ορατή με τα τρέχοντα φίλτρα.';
        return false;
    }

    setEmployeeGroupExpanded(groupRow, true);
    const weekStart = String(issueCase.week_start || '').slice(0, 10);
    const weekEnd = String(issueCase.week_end || '').slice(0, 10);
    const weeklyTarget = [...document.querySelectorAll(
        '#resultsTable .employee-deviation-row tbody > tr[data-employee-kodikos]'
    )].find((row) =>
        String(row.dataset.employeeKodikos || '') === employeeKodikos &&
        (!weekStart || String(row.dataset.weekStart || '') === weekStart) &&
        (!weekEnd || String(row.dataset.weekEnd || '') === weekEnd)
    );
    const rowId = String(
        issueCase.source?.prodhlomena_oraria_id ||
        issueCase.target?.prodhlomena_oraria_id ||
        issueCase.source_row_id ||
        issueCase.target_row_id ||
        ''
    ).trim();
    const date = String(
        issueCase.source?.hmeromhnia || issueCase.target?.hmeromhnia ||
        issueCase.source_date || issueCase.target_date || ''
    ).slice(0, 10);
    const dailyTarget = [...document.querySelectorAll('#resultsTable .employee-detail-row')]
        .find((row) =>
            String(row.dataset.employeeKodikos || '') === employeeKodikos &&
            ((rowId && String(row.dataset.rowId || '') === rowId) ||
                (!rowId && date && String(row.dataset.date || '') === date))
        );
    const target = (preferDaily ? dailyTarget || weeklyTarget : weeklyTarget || dailyTarget) || groupRow;
    if (preferDaily) {
        target.tabIndex = 0;
        target.focus({ preventScroll: true });
    }
    highlightActionableIssueTarget(target);
    if (feedback) feedback.textContent = target === groupRow && (weekStart || rowId || date)
        ? 'Ανοίχτηκε ο εργαζόμενος· η συγκεκριμένη γραμμή δεν είναι ορατή με τα τρέχοντα φίλτρα.'
        : '';
    return true;
}

function bindActionableIssueEvents(container) {
    container.querySelectorAll('.actionable-issue-summary').forEach((button) => {
        button.addEventListener('click', () => {
            const panel = document.getElementById(button.getAttribute('aria-controls'));
            if (!panel) return;
            const willOpen = panel.classList.contains('d-none');
            panel.classList.toggle('d-none', !willOpen);
            button.setAttribute('aria-expanded', String(willOpen));
        });
    });
    container.querySelectorAll('.actionable-issue-open-case').forEach((button) => {
        button.addEventListener('click', () => {
            const groupIndex = Number(button.dataset.actionableGroupIndex);
            const caseIndex = Number(button.dataset.actionableCaseIndex);
            const issueCase = button.dataset.issueSource === 'pre-calculation'
                ? currentPreCalculationDataIssueGroups?.[groupIndex]?.cases?.[caseIndex]
                : currentAtomicRepoTransferProjection
                    ?.actionable_issue_groups?.[groupIndex]?.cases?.[caseIndex];
            const feedback = button.parentElement?.querySelector(
                '.actionable-issue-navigation-feedback'
            );
            if (issueCase?.issue_code === 'ZERO_LENGTH_CARD_EVIDENCE') {
                const row = currentReviewRows.find((item) =>
                    String(item._id) === String(issueCase.prodhlomena_oraria_id));
                if (row) showDetailsModal(row, { zeroLengthResolution: true });
                else openActionableIssueInTable(issueCase, feedback);
            } else if (issueCase) openActionableIssueInTable(issueCase, feedback);
        });
    });
    container.querySelectorAll('.canonical-decision-open').forEach((button) => {
        button.addEventListener('click', () => openCanonicalDecisionPanel(button.dataset));
    });
}

function bindAtomicRepoTransferEvents(container) {
    bindActionableIssueEvents(container);
    container.querySelectorAll('.atomic-repo-transfer-toggle').forEach((button) => {
        button.addEventListener('click', () => {
            const targetId = button.dataset.atomicTargetId;
            const target = targetId ? document.getElementById(targetId) : null;
            if (!target) return;

            const isOpen = !target.classList.contains('d-none');
            target.classList.toggle('d-none', isOpen);
            button.setAttribute('aria-expanded', String(!isOpen));
            button.textContent = isOpen ? 'Προβολή ζεύγους' : 'Απόκρυψη ζεύγους';
        });
    });
    container.querySelectorAll('.atomic-repo-transfer-decision-btn').forEach((button) => {
        button.addEventListener('click', async () => {
            const group = currentAtomicRepoTransferProjection?.groups?.[Number(button.dataset.atomicGroupIndex)];
            if (!group) return;
            try { await submitRepoTransferDecision(group, String(button.dataset.decisionCode || '')); }
            catch (error) { await employmentReviewSwal({ icon: 'error', title: 'Δεν καταγράφηκε η απόφαση', text: error.message || 'Παρουσιάστηκε σφάλμα.' }); }
        });
    });
    container.querySelectorAll('.atomic-repo-transfer-reusable-btn').forEach((button) => {
        button.addEventListener('click', async () => {
            const group = currentAtomicRepoTransferProjection?.groups?.[
                Number(button.dataset.atomicGroupIndex)
            ];
            if (!group) return;
            try {
                await submitPolicyPreviewDecision(group, 'APPROVE_PROPOSAL', {
                    forceAtomicReuse: true
                });
            } catch (error) {
                await employmentReviewSwal({
                    icon: 'error',
                    title: 'Δεν καταγράφηκε η επαναχρησιμοποιήσιμη έγκριση',
                    text: error.message || 'Παρουσιάστηκε σφάλμα.'
                });
            }
        });
    });
    container.querySelectorAll('.atomic-repo-transfer-apply-btn').forEach((button) => {
        button.addEventListener('click', async () => {
            const group = currentAtomicRepoTransferProjection?.groups?.[Number(button.dataset.atomicGroupIndex)];
            if (!group || button.disabled) return;
            await submitRepoTransferApply(group, String(button.dataset.decisionId || ''), button);
        });
    });
}

function repoTransferDecisionRequestId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `repo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function fetchRepoTransferDecisionRecords(params) {
    const response = await fetch(`/api/prodhlomena-oraria/review/repo-transfer-decisions/current?${params}`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'CSRF-Token': csrfToken }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.success) {
        throw new Error(payload.message || 'Δεν ήταν δυνατή η ανάκτηση των αποφάσεων.');
    }
    return payload.records || [];
}

async function refreshRepoTransferDecisions({ isCurrent = () => true, recordsPromise = null } = {}) {
    if (!currentPolicyPreviewBaseParams) {
        currentRepoTransferDecisionsByProposalId = new Map();
        return;
    }
    const selectedBranch = String(
        currentPolicyPreviewBaseParams.get('ypokatasthma') || ''
    ).trim();
    if (
        !selectedBranch ||
        selectedBranch.toUpperCase() === 'ALL' ||
        selectedBranch.includes(',')
    ) {
        currentRepoTransferDecisionsByProposalId = new Map();
        return;
    }
    const params = new URLSearchParams({
        apo_hmeromhnia: currentPolicyPreviewBaseParams.get('apo_hmeromhnia') || '',
        eos_hmeromhnia: currentPolicyPreviewBaseParams.get('eos_hmeromhnia') || '',
        ypokatasthma: selectedBranch,
        kodikos: currentPolicyPreviewBaseParams.get('kodikos') || ''
    });
    currentRepoTransferDecisionsByProposalId = new Map();
    const records = recordsPromise ? await recordsPromise : await fetchRepoTransferDecisionRecords(params);
    if (!isCurrent()) return;
    currentRepoTransferDecisionsByProposalId = new Map(
        records.map((record) => [String(record.proposal_id || ''), record])
    );
}

async function submitRepoTransferDecision(group, decisionCode, options = {}) {
    if (!userCanRecordRepoTransferDecision()) return false;
    const proposalId = String(group?.group_id || '');
    if (!proposalId || repoTransferDecisionSubmitting.has(proposalId)) return false;
    const selectedBranch = String(currentPolicyPreviewBaseParams?.get('ypokatasthma') || '').trim();
    if (!selectedBranch || selectedBranch.toUpperCase() === 'ALL' || selectedBranch.includes(',')) {
        throw new Error('Για την καταγραφή απόφασης επιλέξτε συγκεκριμένο υποκατάστημα.');
    }
    const source = group.items?.find((item) => item.role === 'SOURCE_BECOMES_WORK');
    const target = group.items?.find((item) => item.role === 'TARGET_BECOMES_REPO');
    if (!source || !target || !group.pair_contract) throw new Error('Η συνδεδεμένη πρόταση δεν είναι διαθέσιμη.');
    const labels = { APPROVE_PROPOSAL: 'Έγκριση πρότασης', REJECT_PROPOSAL: 'Απόρριψη πρότασης', NEEDS_MORE_REVIEW: 'Χρειάζεται περαιτέρω έλεγχο' };
    if (!labels[decisionCode]) throw new Error('Η απόφαση δεν υποστηρίζεται.');
    const isHrMode = options.mode === 'hr';
    const hrConfirmations = {
        APPROVE_PROPOSAL: {
            title: 'Αποδοχή πρότασης',
            text: 'Θέλετε να αποδεχθείτε την προτεινόμενη αλλαγή;'
        },
        REJECT_PROPOSAL: {
            title: 'Δεν ισχύει',
            text: 'Θέλετε να καταγράψετε ότι η πρόταση δεν ισχύει;'
        },
        NEEDS_MORE_REVIEW: {
            title: 'Χρειάζομαι οδηγία',
            text: ''
        }
    };
    const confirmationOptions = isHrMode
        ? {
              icon: 'warning',
              title: hrConfirmations[decisionCode].title,
              text: hrConfirmations[decisionCode].text,
              ...(decisionCode === 'NEEDS_MORE_REVIEW'
                  ? {
                        input: 'textarea',
                        inputLabel: 'Τι χρειάζεται διευκρίνιση;',
                        inputAttributes: { maxlength: '2000' },
                        inputValidator: (value) =>
                            String(value || '').trim()
                                ? undefined
                                : 'Συμπληρώστε τι χρειάζεται διευκρίνιση.'
                    }
                  : {}),
              showCancelButton: true,
              confirmButtonText: 'Καταγραφή απόφασης',
              cancelButtonText: 'Άκυρο'
          }
        : { icon: 'warning', title: labels[decisionCode], html: '<div class="text-start"><div>Η απόφαση αφορά και τις δύο συνδεδεμένες αλλαγές της πρότασης.</div><div class="mt-2">Δεν θα εφαρμοστεί καμία αλλαγή στα Προδηλωμένα.</div></div>', input: 'textarea', inputLabel: 'Προαιρετικές σημειώσεις', inputAttributes: { maxlength: '2000' }, showCancelButton: true, confirmButtonText: 'Καταγραφή απόφασης', cancelButtonText: 'Άκυρο' };
    const confirmation = await employmentReviewSwal(confirmationOptions);
    if (!confirmation.isConfirmed) return false;
    repoTransferDecisionSubmitting.add(proposalId);
    try {
        const token = await getPolicyPreviewCsrfToken();
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/repo-transfer-decisions', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': token, 'x-csrf-token': token }, body: JSON.stringify({ proposal_id: group.group_id, expected_source_id: source.prodhlomena_oraria_id, expected_target_id: target.prodhlomena_oraria_id, expected_proposal_version: group.pair_contract.proposal_version, expected_choice_code: group.pair_contract.choice_code, decision_code: decisionCode, notes: String(confirmation.value || '').trim(), request_id: repoTransferDecisionRequestId() }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.success) throw new Error(response.status === 409 ? 'Τα στοιχεία της πρότασης έχουν αλλάξει. Ανανεώστε τον έλεγχο πριν καταγράψετε απόφαση.' : payload.message || 'Δεν ήταν δυνατή η καταγραφή της απόφασης.');
        if (isHrMode) {
            try {
                await refreshRepoTransferDecisions();
            } catch (refreshError) {
                console.warn('[submitRepoTransferDecision] HR refresh unavailable:', refreshError);
                document
                    .querySelectorAll('#hrReviewPendingContainer .hr-review-decision-btn')
                    .forEach((button) => {
                        button.disabled = true;
                    });
                const status = document.getElementById('hrReviewStatus');
                if (status) {
                    status.className = 'hr-review-status hr-review-error-state';
                    status.textContent =
                        'Η απόφαση καταγράφηκε, αλλά η προβολή δεν ανανεώθηκε. Πατήστε ξανά «Αναζήτηση».';
                }
                await employmentReviewSwal({
                    icon: 'warning',
                    title: 'Η απόφαση καταγράφηκε',
                    text: 'Η προβολή δεν ανανεώθηκε. Πατήστε ξανά «Αναζήτηση» για να δείτε την τρέχουσα κατάσταση.'
                });
                return true;
            }
            classifyHrReviewGroups();
            renderHrReviewWorkspace();
            await employmentReviewSwal({ icon: 'success', title: 'Η απόφαση καταγράφηκε' });
        } else {
            await refreshRepoTransferDecisions();
            renderPolicyPreviewGroups(currentPolicyPreviewGrouping, { atomicGroupProjection: currentAtomicRepoTransferProjection });
            await employmentReviewSwal({ icon: 'success', title: 'Η απόφαση καταγράφηκε', text: 'Η απόφαση αφορά ολόκληρη τη συνδεδεμένη πρόταση. Δεν έγινε αλλαγή στα Προδηλωμένα.' });
        }
        return true;
    } finally { repoTransferDecisionSubmitting.delete(proposalId); }
}


function crossPeriodRestWorkflowEnabled() {
    return document.getElementById('crossPeriodRestWorkflowEnabled')?.value === '1';
}
function repoTransferReassessmentEnabled() {
    return document.getElementById('approvedRepoTransferReassessmentEnabled')?.value === '1';
}
let crossPeriodRestDialogRunner;
function repoTransferApplyFailureMessage({ actionSaved, code } = {}) {
    if (actionSaved === true)
        return 'Η μεταφορά αποθηκεύτηκε. Η επανεκτίμηση εκκρεμεί.\n1. Πατήστε «Αναζήτηση» για να δείτε την κατάσταση της περιόδου.';
    if (code === 'REST_WORKFLOW_REQUIRED')
        return 'Η έγκριση διατηρείται. Η μεταφορά δεν αποθηκεύτηκε.\n1. Ανανεώστε τη σελίδα και ανοίξτε ξανά την εφαρμογή της μεταφοράς.';
    if (actionSaved === false)
        return 'Η μεταφορά δεν αποθηκεύτηκε.\n1. Πατήστε «Αναζήτηση» και ελέγξτε την εγκεκριμένη μεταφορά.';
    return 'Η αποθήκευση της μεταφοράς δεν επιβεβαιώθηκε.\n1. Πατήστε «Αναζήτηση» για να ελέγξετε την κατάσταση πριν επαναλάβετε.';
}

async function runCrossPeriodRestDialog(action, command, button, details) {
    if (!crossPeriodRestDialogRunner) {
        const send = async (action, command, extra) => {
            const url = action === 'TRANSFER'
                ? `/api/prodhlomena-oraria/review/repo-transfer-decisions/${encodeURIComponent(command.decision_id)}/apply`
                : '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/cross-period-rest';
            const response = await fetchEmploymentReviewWrite(url, { method: 'POST', credentials: 'same-origin', skipLoader: true,
                headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
                body: JSON.stringify({ ...command, ...extra, action, rest_workflow: true, undo_repo: action === 'UNDO' }) });
            const result = await response.json();
            if (!response.ok || !result.success) throw Object.assign(new Error(result.message), {
                code: result.code, actionSaved: result.save_state === 'NOT_SAVED' ? false : null
            });
            return result;
        };
        crossPeriodRestDialogRunner = window.createCrossPeriodRestSwal({ enabled: true,
            showDialog: employmentReviewSwal, swal: Swal, transferFailure: repoTransferApplyFailureMessage,
            processing: (command, preview) => showWeeklyHrStage3Processing([{employee_id:command.employee_id}], preview),
            loader: { show: () => window.showLoader?.(), hide: () => window.hideLoader?.() },
            preview: async ({ action, command }) => {
                const result = await send(action, command, { commit: false });
                command.expected_input_fingerprint = result.input_fingerprint;
                return result;
            },
            execute: ({ action, command, approval, reason }) => send(action, command, { commit: true, approval, reason, confirmed: true }) });
    }
    const result = await crossPeriodRestDialogRunner({ action, command: { ...command, request_id: `rest:${crypto.randomUUID()}` }, button, details });
    if (result.actionSaved === true) await loadResults();
    return result;
}

async function submitRepoTransferApply(group, decisionId, button, { stage2 = null } = {}) {
    if (!userCanApplyRepoTransferDecision()) return false;
    if (!decisionId || repoTransferApplySubmitting.has(decisionId)) return false;
    const decisionState = stage2 || currentRepoTransferDecisionsByProposalId.get(String(group.group_id || ''));
    if (decisionState?.can_apply !== true || decisionState?.apply_state !== 'READY_TO_APPLY') return false;
    const source = group.items?.find((item) => item.role === 'SOURCE_BECOMES_WORK') || {};
    const target = group.items?.find((item) => item.role === 'TARGET_BECOMES_REPO') || {};
    const employee = source.employee_name || target.employee_name || source.employee_kodikos || target.employee_kodikos || '-';
    const context = decisionState.apply_context || {};
    const proposedSource = source.proposed_values || {};
    const proposedTarget = target.proposed_values || {};
    const sourceIntervals = [1, 2, 3].map((number) => {
        const pair = pairNo(number);
        const start = String(proposedSource[`apo_ora_${pair}_apologistika`] || '').trim();
        const end = String(proposedSource[`eos_ora_${pair}_apologistika`] || '').trim();
        return start && end ? `${start}–${end}` : '';
    }).filter(Boolean);
    const sourceRow = stage2?.source ? null : currentPolicyPreviewRowsById.get(String(source.prodhlomena_oraria_id || ''));
    const cardIntervals = stage2?.source?.card_intervals || [1, 2, 3].map((number) => {
        const pair = pairNo(number);
        return { start: sourceRow?.[`cards_apo_ora_${pair}`], end: sourceRow?.[`cards_eos_ora_${pair}`] };
    });
    const cardsText = cardIntervals.filter(({ start, end }) => start && end)
        .map(({ start, end }) => `${start}–${end}`).join(', ') || '—';
    const reportedHours = proposedSource.ores_pragmatikhs_ergasias_apologistika;
    const workDuration = typeof reportedHours === 'number' && Number.isFinite(reportedHours) && reportedHours >= 0
        ? formatStage4HoursMinutes(Math.round(reportedHours * 60)) : '—';
    const categoryLabel = value => ({ 'ΑΝ': 'ΡΕΠΟ', 'ΜΕ': 'Μη εργάσιμη ημέρα', 'ΕΡΓ': 'Εργασία' }[value] || '—');
    const detailsHtml = `<div class="text-start">
            <div><strong>Εργαζόμενος:</strong> ${escapeHtml(employee)}</div>
            <div><strong>Εβδομάδα:</strong> ${escapeHtml(formatPolicyPreviewDate(context.week_start))}–${escapeHtml(formatPolicyPreviewDate(context.week_end))}</div>
            <div><strong>Εταιρεία / παράρτημα:</strong> ${escapeHtml(context.company_kodikos || '-')} / ${escapeHtml(context.ypokatasthma || '-')}</div>
            <hr>
            <div><strong>Ημέρα προέλευσης:</strong> ${escapeHtml(formatPolicyPreviewDate(source.hmeromhnia))}</div>
            <div>${categoryLabel(source.kathgoria_ergasias)} → ${categoryLabel(proposedSource.kathgoria_ergasias_apologistika)}</div>
            <div>Πραγματικές κάρτες: ${escapeHtml(cardsText)}</div>
            <div>Πραγματική εργασία: ${escapeHtml(workDuration)}</div>
            <div>Απολογιστικό διάστημα: ${escapeHtml(sourceIntervals.join(', ') || '—')}</div>
            <hr>
            <div><strong>Ημέρα στόχος:</strong> ${escapeHtml(formatPolicyPreviewDate(target.hmeromhnia))}</div>
            <div>${categoryLabel(target.kathgoria_ergasias)} → ${categoryLabel(proposedTarget.kathgoria_ergasias_apologistika)}</div>
            <div class="mt-2 fw-semibold">Οι δύο αλλαγές θα αποθηκευτούν ως μία ενιαία πράξη. Αν κάποια από τις δύο δεν μπορεί να εφαρμοστεί με ασφάλεια, δεν θα αποθηκευτεί καμία.</div>
        </div>`;
    const reassess = () => runCrossPeriodRestDialog('TRANSFER', { decision_id: decisionId }, button, { transferHtml: detailsHtml });
    if (repoTransferReassessmentEnabled() && (crossPeriodRestWorkflowEnabled() ||
        currentEmploymentPeriodControl?.historical_reconstruction?.status === 'COMPLETED' ||
        currentEmploymentPeriodControl?.effective_mode === 'HISTORICAL_RECONSTRUCTED')) return reassess();
    repoTransferApplySubmitting.add(decisionId);
    button.disabled = true;
    const confirmation = await employmentReviewSwal({
        icon: 'warning', title: 'Εφαρμογή εγκεκριμένης μεταφοράς ρεπό',
        html: detailsHtml,
        showCancelButton: true, confirmButtonText: 'Εφαρμογή μεταφοράς', cancelButtonText: 'Άκυρο',
        confirmButtonColor: '#d1e7dd', cancelButtonColor: '#6c757d', customClass: { confirmButton: 'text-black' }
    });
    if (!confirmation.isConfirmed) {
        repoTransferApplySubmitting.delete(decisionId);
        button.disabled = false;
        return false;
    }
    let payload;
    const requestId = repoTransferApplyRequestIds.get(decisionId) || repoTransferDecisionRequestId();
    repoTransferApplyRequestIds.set(decisionId, requestId);
    let responseReceived = false;
    try {
        employmentReviewSwal({ title: 'Εφαρμογή εγκεκριμένης μεταφοράς…', allowOutsideClick: false, allowEscapeKey: false, didOpen: () => Swal.showLoading() });
        const token = await getPolicyPreviewCsrfToken();
        let response;
        try {
            response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/repo-transfer-decisions/${encodeURIComponent(decisionId)}/apply`, {
                method: 'POST', credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': token, 'x-csrf-token': token },
                body: JSON.stringify({ request_id: requestId })
            });
        } catch {
            throw new Error('Δεν είναι βέβαιο αν η αποστολή ολοκληρώθηκε. Δοκιμάστε ξανά· θα χρησιμοποιηθεί ο ίδιος ασφαλής αναγνωριστικός αριθμός.');
        }
        responseReceived = true;
        payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.success) throw new Error('REPO_APPLY_FAILED');
        repoTransferApplyRequestIds.delete(decisionId);
    } catch {
        Swal.close();
        if (responseReceived) repoTransferApplyRequestIds.delete(decisionId);
        if (payload?.code === 'REST_WORKFLOW_REQUIRED' && repoTransferReassessmentEnabled()) {
            button.disabled = false;
            repoTransferApplySubmitting.delete(decisionId);
            return reassess();
        }
        await employmentReviewSwal({ icon: 'error', title: 'Δεν εφαρμόστηκε η πρόταση',
            text: repoTransferApplyFailureMessage({ code: payload?.code,
                actionSaved: payload?.save_state === 'NOT_SAVED' ? false : null }) });
        const state = stage2 || currentRepoTransferDecisionsByProposalId.get(String(group.group_id || ''));
        if (state?.can_apply === true && state?.apply_state === 'READY_TO_APPLY') button.disabled = false;
        repoTransferApplySubmitting.delete(decisionId);
        return false;
    }

    Swal.close();
    try {
        if (stage2) {
            if (await loadResults() === false) throw new Error('Η νέα κατάσταση δεν επιβεβαιώθηκε.');
        } else {
            await refreshRepoTransferDecisions();
            const refreshedState = currentRepoTransferDecisionsByProposalId.get(String(group.group_id || ''));
            if (
                refreshedState?.apply_state !== 'ALREADY_APPLIED' ||
                refreshedState?.current_execution?.execution_status !== 'APPLIED'
            ) {
                throw new Error('Η νέα κατάσταση δεν επιβεβαιώθηκε από τον server.');
            }
            renderPolicyPreviewGroups(currentPolicyPreviewGrouping, { atomicGroupProjection: currentAtomicRepoTransferProjection });
            if (currentHrReviewLoaded) {
                classifyHrReviewGroups();
                renderHrReviewWorkspace();
            }
        }
        await employmentReviewSwal({ icon: 'success', title: 'Η μεταφορά ρεπό εφαρμόστηκε επιτυχώς.', text: payload.message || '' });
    } catch {
        await employmentReviewSwal({
            icon: 'warning',
            title: 'Απαιτείται ανανέωση κατάστασης',
            text: 'Ο server δέχθηκε το αίτημα, αλλά η προβολή δεν επιβεβαίωσε την ολοκλήρωση. Ανανεώστε τη σελίδα πριν από οποιαδήποτε νέα ενέργεια.'
        });
    } finally {
        repoTransferApplySubmitting.delete(decisionId);
    }
    return true;
}

function userCanUseAdvancedEmploymentReview() {
    return document.getElementById('canUseAdvancedEmploymentReview')?.value === '1';
}

function getHrSelectedBranch() {
    const hiddenValue = String(
        document.getElementById('ypokatasthmata_stathera')?.value || ''
    ).trim();
    if (hiddenValue) return hiddenValue;

    const select = document.getElementById('ypokatasthmata');
    const tomValue = select?.tomselect?.getValue?.();
    return String(tomValue || select?.value || '').trim();
}

function isHrReviewGroupCompleted(group = {}) {
    const decisionState = currentRepoTransferDecisionsByProposalId.get(
        String(group.group_id || '')
    );

    return Boolean(
        group.status === 'RESOLVED_BY_POLICY' && group.reusable_decision?.approval_id ||
            decisionState?.current_decision ||
            decisionState?.apply_state === 'ALREADY_APPLIED' ||
            decisionState?.current_execution?.execution_status === 'APPLIED'
    );
}

function classifyHrReviewGroups() {
    const groups = filterReviewLifecycleGroups(currentHrReviewProjection?.groups);

    currentHrPendingGroups = groups.filter((group) => !isHrReviewGroupCompleted(group));
    currentHrCompletedGroups = groups.filter((group) => isHrReviewGroupCompleted(group));
}

function renderHrReviewProgress() {
    const progress = document.getElementById('hrReviewProgress');
    if (!progress) return;

    const total = currentHrPendingGroups.length + currentHrCompletedGroups.length;
    progress.classList.toggle('d-none', !currentHrReviewLoaded || total === 0);
    progress.innerHTML = total > 0
        ? `<div><strong>${escapeHtml(total)}</strong> περιπτώσεις χρειάζονται απόφαση</div>
           <div>Ολοκληρώθηκαν <strong>${escapeHtml(currentHrCompletedGroups.length)}</strong> από <strong>${escapeHtml(total)}</strong></div>`
        : '';
}

function renderHrReviewIntervals(proposedValues = {}) {
    return [1, 2, 3]
        .map((number) => {
            const pair = pairNo(number);
            const start = String(proposedValues[`apo_ora_${pair}_apologistika`] || '').trim();
            const end = String(proposedValues[`eos_ora_${pair}_apologistika`] || '').trim();
            const interval = start && end ? `${start}–${end}` : '—';
            return `<div><span>Ωράριο ${escapeHtml(pair)}</span><strong>${escapeHtml(interval)}</strong></div>`;
        })
        .join('');
}

function renderHrReviewDay(item = {}, kind) {
    const proposedValues = item.proposed_values || {};
    const isWorkDay = kind === 'work';
    const proposedCategory =
        proposedValues.kathgoria_ergasias_apologistika || '-';
    const displayedCategory =
        item.current_kathgoria_ergasias_apologistika || '-';
    const hoursHtml = isWorkDay
        ? `<div><span>Προτεινόμενες ώρες</span><strong>${escapeHtml(
              formatAtomicRepoTransferHours(proposedValues.ores_ergasias_apologistika)
          )}</strong></div>`
        : '';

    return `
        <section class="hr-review-day hr-review-day-${isWorkDay ? 'work' : 'rest'}">
            <h5>${isWorkDay ? 'Ημέρα που θα καταχωριστεί ως εργασία' : 'Ημέρα που θα καταχωριστεί ως ρεπό'}</h5>
            <div class="hr-review-day-date">${escapeHtml(formatPolicyPreviewDate(item.hmeromhnia))}</div>
            <div class="hr-review-day-values">
                <div><span>Προδηλωμένη</span><strong>${escapeHtml(item.kathgoria_ergasias || '-')}</strong></div>
                <div><span>Απολογιστική</span><strong>${escapeHtml(displayedCategory)}</strong></div>
                <div><span>Πρόταση μεταφοράς</span><strong>${escapeHtml(proposedCategory)}</strong></div>
                ${hoursHtml}
            </div>
            ${isWorkDay ? `<div class="hr-review-intervals">${renderHrReviewIntervals(proposedValues)}</div>` : ''}
        </section>
    `;
}

function hrReviewCardIntervals(item = {}) {
    const row = currentReviewRows.find((candidate) =>
        String(candidate?.kodikos || '') === String(item.employee_kodikos || '') &&
        String(candidate?.hmeromhnia || '').slice(0, 10) ===
            String(item.hmeromhnia || '').slice(0, 10));
    return [1, 2, 3].map((index) => {
        const pair = pairNo(index);
        const start = String(row?.[`cards_apo_ora_${pair}`] || '').trim();
        const end = String(row?.[`cards_eos_ora_${pair}`] || '').trim();
        return start || end ? `${start || '—'}–${end || '—'}` : '';
    }).filter(Boolean);
}

function renderHrPendingCase() {
    const container = document.getElementById('hrReviewPendingContainer');
    if (!container) return;

    if (currentHrPendingGroups.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = currentHrPendingGroups.map((group, groupIndex) => {
        const items = Array.isArray(group.items) ? group.items : [];
        const source = items.find((item) => item?.role === 'SOURCE_BECOMES_WORK') || {};
        const target = items.find((item) => item?.role === 'TARGET_BECOMES_REPO') || {};
        const sourceCards = hrReviewCardIntervals(source).join(', ') || 'καμία';
        const nonWorkTerms = stage2LifecycleNonWorkTerms(
            source.current_category || source.kathgoria_ergasias);
        const employeeName = source.employee_name || target.employee_name || '';
        const employeeCode = source.employee_kodikos || target.employee_kodikos || '-';
        const decisionState = currentRepoTransferDecisionsByProposalId.get(String(group.group_id || '')) || {};
        const hasHistoricalApproval = Array.isArray(decisionState.history) &&
            decisionState.history.some(
                (decision) =>
                    decision?.decision_code === 'APPROVE_PROPOSAL' &&
                    decision?.is_current === false
            );
        const staleDecisionNotice =
            decisionState.apply_state === 'STALE_DECISION' && hasHistoricalApproval
                ? '<div class="alert alert-warning small mt-3 mb-3">Υπήρχε προηγούμενη έγκριση, αλλά τα δεδομένα της πρότασης έχουν αλλάξει. Ελέγξτε ξανά και καταγράψτε νέα απόφαση.</div>'
                : '';
        const selectedBranch = getHrSelectedBranch();
        const hasSpecificBranch = selectedBranch !== '' &&
            selectedBranch.toUpperCase() !== 'ALL' &&
            !selectedBranch.includes(',');
        const blockingReusableDiagnostics = (
            Array.isArray(group.atomic_reusable_diagnostics)
                ? group.atomic_reusable_diagnostics
                : []
        ).filter((code) => atomicReusableBlockingDiagnostics.has(code));
        const reusableWarning = blockingReusableDiagnostics.length
            ? `<div class="alert alert-warning small mt-3 mb-3">${escapeHtml(
                  atomicReusableDiagnosticMessage(blockingReusableDiagnostics[0])
              )}</div>`
            : '';
        const reusableAction = userCanManageReusablePolicyApproval() &&
            hasSpecificBranch && blockingReusableDiagnostics.length === 0
            ? `<button type="button" class="btn hr-review-reusable-btn employment-review-action-btn employment-review-action-success">Έγκριση πρότασης για μελλοντική εφαρμογή</button>`
            : '';
        const decisionActions = userCanRecordRepoTransferDecision()
            ? `<div class="hr-review-decision-actions">
                   <button type="button" class="btn policy-preview-decision-success hr-review-decision-btn employment-review-action-btn employment-review-action-success" data-decision-code="APPROVE_PROPOSAL">Αποδοχή πρότασης</button>
                   <button type="button" class="btn policy-preview-decision-danger hr-review-decision-btn employment-review-action-btn employment-review-action-danger" data-decision-code="REJECT_PROPOSAL">Δεν ισχύει</button>
                   <button type="button" class="btn policy-preview-decision-warning hr-review-decision-btn employment-review-action-btn employment-review-action-warning" data-decision-code="NEEDS_MORE_REVIEW">Χρειάζομαι οδηγία</button>
                   ${reusableAction}
               </div>`
            : reusableAction
                ? `<div class="hr-review-decision-actions">${reusableAction}</div>`
                : '';
        return `<article class="hr-review-proposal-card" data-group-id="${escapeHtml(String(group.group_id || ''))}" data-group-index="${groupIndex}">
            <div class="hr-review-employee">
                ${employeeName ? `<h4>${escapeHtml(employeeName)}</h4>` : ''}
                <div>Κωδικός εργαζομένου: <strong>${escapeHtml(employeeCode)}</strong></div>
                <div>Ημερομηνίες: ${escapeHtml(formatPolicyPreviewDate(group.first_date))}–${escapeHtml(formatPolicyPreviewDate(group.last_date))}</div>
            </div>
            <div class="hr-review-days-grid">${renderHrReviewDay(source, 'work')}${renderHrReviewDay(target, 'rest')}</div>
            ${staleDecisionNotice}
            ${reusableWarning}
            <div class="hr-review-question">Βρέθηκε ${escapeHtml(nonWorkTerms.declared)} στις ${escapeHtml(formatPolicyPreviewDate(source.hmeromhnia))} με πραγματική εργασία βάσει κάρτας ${escapeHtml(sourceCards)}.<br><br>Στις ${escapeHtml(formatPolicyPreviewDate(target.hmeromhnia))} υπάρχει προδηλωμένη εργασία χωρίς κάρτες.<br><br>Ελέγξτε αν η ${escapeHtml(formatPolicyPreviewDate(target.hmeromhnia))} ήταν πράγματι ${escapeHtml(nonWorkTerms.received)} που δόθηκε αντί ${escapeHtml(nonWorkTerms.insteadOf)} της ${escapeHtml(formatPolicyPreviewDate(source.hmeromhnia))}.</div>
            ${decisionActions}
        </article>`;
    }).join('');
}

function formatAppliedRepoTransferResult(result, repo = false) {
    const category = String(result || '').trim();
    return repo || category === 'ΑΝ' ? 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ' : category || '-';
}

function getAppliedRepoTransferHistory() {
    return [...currentRepoTransferDecisionsByProposalId.values()]
        .map((record) => record?.applied_history)
        .filter(
            (history) =>
                history &&
                history.execution_id &&
                history.source?.hmeromhnia &&
                history.target?.hmeromhnia
        )
        .sort(
            (left, right) =>
                new Date(right.applied_at || 0) - new Date(left.applied_at || 0)
        );
}

function renderAppliedRepoTransferHistory() {
    const histories = getAppliedRepoTransferHistory();
    if (histories.length === 0) return '';

    return `
        <section class="applied-repo-transfer-history" aria-label="Εφαρμοσμένες μεταφορές ρεπό">
            <div class="fw-semibold mb-2">Εφαρμοσμένες μεταφορές ρεπό</div>
            <ul class="applied-repo-transfer-list">
                ${histories.map((history) => `
                    <li class="applied-repo-transfer-item" data-execution-id="${escapeHtml(history.execution_id)}">
                        <div class="d-flex align-items-center gap-2 flex-wrap">
                            <span class="badge text-bg-success">Εφαρμόστηκε</span>
                            <strong>${escapeHtml(
                                history.employee_name ||
                                `Εργαζόμενος ${history.employee_kodikos || '-'}`
                            )}</strong>
                            <span>Κωδικός: ${escapeHtml(history.employee_kodikos || '-')}</span>
                        </div>
                        <div>
                            Εβδομάδα ${escapeHtml(formatPolicyPreviewDate(history.week_start))}
                            –${escapeHtml(formatPolicyPreviewDate(history.week_end))}
                        </div>
                        ${history.automatic_resolution?.authority === 'BASED_ON_REUSABLE_HR_APPROVAL'
                            ? '<div class="alert alert-info py-1 mt-2 mb-1"><strong>Αυτόματη μεταφορά ρεπό</strong><br>Βάσει παλαιότερης έγκρισης HR</div>'
                            : ''}
                        <div>
                            ${escapeHtml(formatPolicyPreviewDate(history.source.hmeromhnia))}
                            → ${escapeHtml(formatAppliedRepoTransferResult(history.source.result))}
                        </div>
                        <div class="applied-repo-transfer-target-result">
                            ${escapeHtml(formatPolicyPreviewDate(history.target.hmeromhnia))}
                            → ${escapeHtml(formatAppliedRepoTransferResult(
                                history.target.result,
                                history.target.repo_apologistika === true
                            ))}
                        </div>
                        <div class="small text-muted">
                            Εφαρμογή: ${escapeHtml(formatPolicyPreviewDateTime(history.applied_at))}
                            ${history.applied_by_user_name
                                ? ` · ${escapeHtml(history.applied_by_user_name)}`
                                : ''}
                        </div>
                    </li>
                `).join('')}
            </ul>
        </section>
    `;
}

function renderHrCompletedCases() {
    const container = document.getElementById('hrReviewCompletedContainer');
    if (!container) return;

    const appliedHistoryHtml = renderAppliedRepoTransferHistory();
    if (currentHrCompletedGroups.length === 0 && !appliedHistoryHtml) {
        container.innerHTML = '';
        return;
    }

    const itemsHtml = currentHrCompletedGroups
        .map((group) => {
            const items = Array.isArray(group.items) ? group.items : [];
            const source = items.find((item) => item?.role === 'SOURCE_BECOMES_WORK') || {};
            const target = items.find((item) => item?.role === 'TARGET_BECOMES_REPO') || {};
            const state = currentRepoTransferDecisionsByProposalId.get(String(group.group_id || '')) || {};
            const decision = state.current_decision || {};
            const name = source.employee_name || target.employee_name || '';
            const code = source.employee_kodikos || target.employee_kodikos || '-';
            const applyMessages = {
                RUNTIME_DISABLED: 'Η πρόταση έχει εγκριθεί, αλλά η εφαρμογή δεν είναι ακόμη ενεργοποιημένη.',
                INDEXES_NOT_READY: 'Η πρόταση έχει εγκριθεί, αλλά η ασφαλής εφαρμογή δεν είναι ακόμη διαθέσιμη.',
                NOT_AUTHORIZED: 'Η πρόταση έχει εγκριθεί, αλλά δεν έχετε δικαίωμα εφαρμογής.',
                STALE_DECISION: 'Τα δεδομένα έχουν αλλάξει μετά την έγκριση και απαιτείται νέος έλεγχος.'
            };
            const approved = decision.decision_code === 'APPROVE_PROPOSAL';
            const automaticReusable = group.automatic_resolution?.authority ===
                'BASED_ON_REUSABLE_HR_APPROVAL';
            const inheritedReusable = group.status === 'RESOLVED_BY_POLICY' &&
                group.reusable_decision?.approval_id;
            const applyAction = state.apply_state === 'ALREADY_APPLIED' && state.current_execution
                ? `<div class="mt-2"><span class="badge text-bg-success">Εφαρμόστηκε</span> ${escapeHtml(formatPolicyPreviewDateTime(state.current_execution.applied_at))}${state.current_execution.created_by_user_name ? ` · ${escapeHtml(state.current_execution.created_by_user_name)}` : ''}</div>`
                : approved && state.can_apply === true && userCanApplyRepoTransferDecision()
                ? `<button type="button" class="btn btn-sm policy-preview-decision-success hr-review-apply-btn employment-review-action-btn employment-review-action-success mt-2" data-group-id="${escapeHtml(String(group.group_id || ''))}" data-decision-id="${escapeHtml(decision.id || '')}">Εφαρμογή εγκεκριμένης μεταφοράς</button>`
                : approved
                ? `<div class="small text-muted mt-2">${escapeHtml(applyMessages[state.apply_state] || 'Η εγκεκριμένη πρόταση δεν είναι διαθέσιμη για εφαρμογή.')}</div>`
                : '';
            return `
                <li>
                    <div><strong>${escapeHtml(name || `Εργαζόμενος ${code}`)}</strong></div>
                    <div>${escapeHtml(formatPolicyPreviewDate(group.first_date))}–${escapeHtml(formatPolicyPreviewDate(group.last_date))}</div>
                    ${decision.created_by_user_name ? `<div>Καταχώριση: ${escapeHtml(decision.created_by_user_name)}</div>` : ''}
                    ${decision.notes ? `<div>Σημείωση: ${escapeHtml(decision.notes)}</div>` : ''}
                    ${approved && state.apply_state !== 'ALREADY_APPLIED'
                        ? '<div class="fw-semibold mt-2">Η μεταφορά ρεπό εγκρίθηκε.<br>Εκκρεμεί η εφαρμογή της αλλαγής.</div>' : ''}
                    ${approved ? `<div>${escapeHtml(formatPolicyPreviewDate(source.hmeromhnia))}: ${escapeHtml(stage2LifecycleClassificationLabel(source.current_category || source.kathgoria_ergasias))} → ${escapeHtml(stage2LifecycleClassificationLabel(source.proposed_values?.kathgoria_ergasias_apologistika))}</div><div>${escapeHtml(formatPolicyPreviewDate(target.hmeromhnia))}: ${escapeHtml(stage2LifecycleClassificationLabel(target.current_category || target.kathgoria_ergasias))} → ${escapeHtml(stage2LifecycleClassificationLabel(target.proposed_values?.kathgoria_ergasias_apologistika))}</div>` : ''}
                    ${automaticReusable
                        ? '<div class="alert alert-info py-2"><strong>Αυτόματη μεταφορά ρεπό</strong><br>Βάσει παλαιότερης έγκρισης HR</div>'
                        : inheritedReusable ? renderAtomicReusableDecision(group) : ''}
                    ${automaticReusable ? '' : applyAction}
                </li>
            `;
        })
        .join('');

    const completedGroupsHtml = currentHrCompletedGroups.length ? `
        <details class="hr-review-completed-details">
            <summary>Ολοκληρωμένες περιπτώσεις (${escapeHtml(currentHrCompletedGroups.length)})</summary>
            <ul>${itemsHtml}</ul>
        </details>
    ` : '';
    container.innerHTML = `${completedGroupsHtml}${appliedHistoryHtml}`;
}

function renderHrCompletionState() {
    const status = document.getElementById('hrReviewStatus');
    if (!status || !currentHrReviewLoaded) return;

    const total = currentHrPendingGroups.length + currentHrCompletedGroups.length;
    if (total === 0) {
        status.className = 'hr-review-status hr-review-empty-state';
        status.textContent =
            'Δεν υπάρχουν περιπτώσεις που χρειάζονται απόφαση για το επιλεγμένο διάστημα.';
    } else if (currentHrPendingGroups.length === 0) {
        status.className = 'hr-review-status hr-review-completion-state';
        status.innerHTML =
            '<strong>Ο έλεγχος ολοκληρώθηκε.</strong><span>Δεν υπάρχουν άλλες περιπτώσεις που χρειάζονται απόφαση.</span>';
    } else {
        status.className = 'hr-review-status d-none';
        status.textContent = '';
    }
}

function renderHrReviewWorkspace() {
    renderHrReviewProgress();
    renderHrPendingCase();
    renderHrCompletedCases();
    renderHrCompletionState();
}

function setHrReviewControlsDisabled(disabled) {
    const startDate = document.getElementById('hr_apo_hmeromhnia');
    const endDate = document.getElementById('hr_eos_hmeromhnia');
    const branchSelect = document.getElementById('ypokatasthmata');
    const startButton = document.getElementById('hrReviewStartBtn');

    if (startDate) startDate.disabled = disabled;
    if (endDate) endDate.disabled = disabled;
    if (branchSelect) {
        branchSelect.disabled = disabled;
        if (disabled) branchSelect.tomselect?.disable?.();
        else branchSelect.tomselect?.enable?.();
    }
    if (startButton) startButton.disabled = disabled;
}

async function loadHrReviewQueue() {
    if (currentHrReviewLoading) return;

    const branch = getHrSelectedBranch();
    const status = document.getElementById('hrReviewStatus');
    if (!branch || branch.toUpperCase() === 'ALL' || branch.includes(',')) {
        if (status) {
            status.className = 'hr-review-status hr-review-error-state';
            status.textContent = 'Επιλέξτε συγκεκριμένο παράρτημα';
        }
        return;
    }

    const filterSnapshot = {
        apo_hmeromhnia: document.getElementById('hr_apo_hmeromhnia')?.value || '',
        eos_hmeromhnia: document.getElementById('hr_eos_hmeromhnia')?.value || '',
        ypokatasthma: branch
    };

    const params = new URLSearchParams({
        apo_hmeromhnia: filterSnapshot.apo_hmeromhnia,
        eos_hmeromhnia: filterSnapshot.eos_hmeromhnia,
        ypokatasthma: filterSnapshot.ypokatasthma,
        kodikos: '',
        page: '1',
        limit: '200'
    });

    currentHrReviewLoading = true;
    setHrReviewControlsDisabled(true);
    if (status) {
        status.className = 'hr-review-status hr-review-loading-state';
        status.textContent = 'Φόρτωση περιπτώσεων…';
    }

    try {
        const periodControl = await loadEmploymentPeriodControl(branch);
        if (!hasAuthoritativeEmploymentCalculation(periodControl)) {
            currentHrReviewLoaded = false;
            currentHrReviewProjection = null;
            currentAtomicRepoTransferProjection = null;
            currentHrPendingGroups = [];
            currentHrCompletedGroups = [];
            if (status) {
                status.className = 'hr-review-status hr-review-empty-state';
                status.textContent = 'Οι εκκρεμότητες HR ενεργοποιούνται μετά από επιτυχημένο Υπολογισμό Απασχολήσεων ή Ανακατασκευή Εκπρόθεσμης Περιόδου.';
            }
            return;
        }
        currentPolicyPreviewBaseParams = new URLSearchParams(currentEmployeeGroupParams || params);
        currentRepoTransferDecisionsByProposalId = new Map();
        const result = await fetchPolicyPreviewGrouping(params);
        currentHrReviewProjection = result.atomicGroupProjection || null;
        currentAtomicRepoTransferProjection = currentHrReviewProjection;
        await refreshRepoTransferDecisions();
        currentHrReviewLoaded = true;
        classifyHrReviewGroups();
        renderHrReviewWorkspace();
    } catch (error) {
        currentHrReviewLoaded = false;
        currentHrReviewProjection = null;
        currentHrPendingGroups = [];
        currentHrCompletedGroups = [];
        document.getElementById('hrReviewProgress')?.classList.add('d-none');
        const pending = document.getElementById('hrReviewPendingContainer');
        const completed = document.getElementById('hrReviewCompletedContainer');
        if (pending) pending.innerHTML = '';
        if (completed) completed.innerHTML = '';
        if (status) {
            status.className = 'hr-review-status hr-review-error-state';
            status.textContent = error.message || 'Δεν ήταν δυνατή η φόρτωση του ελέγχου.';
        }
    } finally {
        currentHrReviewLoading = false;
        setHrReviewControlsDisabled(false);
    }
}

function bindHrReviewEvents() {
    document.getElementById('hrReviewPendingContainer')?.addEventListener('click', async (event) => {
        const button = event.target.closest?.(
            '.hr-review-decision-btn, .hr-review-reusable-btn'
        );
        if (!button || button.disabled) return;
        const card = button.closest('.hr-review-proposal-card[data-group-id]');
        const group = currentHrPendingGroups.find(
            (candidate) => String(candidate.group_id || '') === String(card?.dataset.groupId || '')
        );
        if (!group) return;
        try {
            if (button.classList?.contains('hr-review-reusable-btn')) {
                await submitPolicyPreviewDecision(group, 'APPROVE_PROPOSAL', {
                    forceAtomicReuse: true
                });
            } else {
                await submitRepoTransferDecision(group, String(button.dataset.decisionCode || ''), { mode: 'hr' });
            }
        } catch (error) {
            await employmentReviewSwal({ icon: 'error', title: 'Δεν καταγράφηκε η απόφαση', text: error.message || 'Παρουσιάστηκε σφάλμα.' });
        }
    });
    document.getElementById('hrReviewCompletedContainer')?.addEventListener('click', async (event) => {
        const revokeButton = event.target.closest?.('.policy-preview-revoke-btn');
        if (revokeButton) {
            await revokePolicyPreviewApproval(revokeButton.dataset.approvalId);
            return;
        }
        const button = event.target.closest?.('.hr-review-apply-btn');
        if (!button || button.disabled) return;
        const group = currentHrCompletedGroups.find(
            (candidate) => String(candidate.group_id || '') === String(button.dataset.groupId || '')
        );
        if (!group) return;
        await submitRepoTransferApply(group, String(button.dataset.decisionId || ''), button);
    });
}

function renderAtomicRepoTransferProjection(projection) {
    if (!projection) return '';

    projection = filterReviewLifecycleProjection(projection);

    const groups = Array.isArray(projection.groups)
        ? projection.groups.filter((group) => {
              const state = currentRepoTransferDecisionsByProposalId.get(String(group?.group_id || ''));
              return state?.can_apply === true || !isHrReviewGroupCompleted(group);
          })
        : [];
    const reviewOutcomes = Array.isArray(projection.review_outcomes)
        ? projection.review_outcomes
        : [];
    const reviewOutcomesHtml = reviewOutcomes.map((outcome) => {
        const blockedTarget = outcome?.outcome_code === 'PARTIAL_OFFSET_TARGET_BLOCKED';
        const guidanceLabels = (Array.isArray(outcome?.investigation_guidance)
            ? outcome.investigation_guidance
            : [])
            .filter((value) => ['ΑΔΕΙΑ', 'ΑΠΟΥΣΙΑ'].includes(value))
            .map((value) => value === 'ΑΔΕΙΑ' ? 'άδεια' : 'απουσία');
        const blockerLabels = (Array.isArray(outcome?.blocked_target_reasons)
            ? [...new Set(outcome.blocked_target_reasons)]
            : [])
            .sort()
            .map(getAtomicRepoTransferDiagnosticLabel);
        const rawBlockedCandidates = Array.isArray(outcome?.blocked_target_candidates)
            ? outcome.blocked_target_candidates
            : [];
        const blockedCandidatesAreSafe = rawBlockedCandidates.length > 0 &&
            rawBlockedCandidates.every((candidate) => {
                if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
                    return false;
                }
                const date = String(candidate.hmeromhnia || '').trim();
                const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
                    ? new Date(`${date}T00:00:00.000Z`)
                    : null;
                return (
                    parsedDate &&
                    !Number.isNaN(parsedDate.getTime()) &&
                    parsedDate.toISOString().slice(0, 10) === date &&
                    typeof candidate.current_category === 'string' &&
                    Array.isArray(candidate.blocker_reasons) &&
                    candidate.blocker_reasons.every((reason) => typeof reason === 'string')
                );
            });
        const blockedCandidates = blockedCandidatesAreSafe ? rawBlockedCandidates : [];
        const blockedCandidatesHtml = blockedTarget && blockedCandidates.length
            ? `
                <div class="small mt-2">
                    <div class="fw-semibold">
                        ${blockedCandidates.length === 1
                            ? 'Βρέθηκε μία υποψήφια ημέρα που δεν μπορεί να χρησιμοποιηθεί:'
                            : `Βρέθηκαν ${escapeHtml(blockedCandidates.length)} υποψήφιες ημέρες που δεν μπορούν να χρησιμοποιηθούν:`}
                    </div>
                    <ul class="mb-0">
                        ${blockedCandidates.map((candidate) => {
                            const candidateReasons = [...new Set(candidate.blocker_reasons)]
                                .sort()
                                .map(getAtomicRepoTransferDiagnosticLabel);
                            return `<li>
                                <span>${escapeHtml(formatPolicyPreviewDate(candidate.hmeromhnia))}
                                    — ${escapeHtml(candidate.current_category || '-')}</span>
                                ${candidateReasons.map((label) =>
                                    `<div>${escapeHtml(label)}</div>`
                                ).join('')}
                            </li>`;
                        }).join('')}
                    </ul>
                </div>
            `
            : '';
        return `
        <article class="atomic-repo-transfer-group">
            <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
                <span class="badge text-bg-warning">Χρειάζεται περαιτέρω έλεγχο</span>
                <span class="fw-semibold">${escapeHtml(blockedTarget
                    ? 'Ημέρα αντιστάθμισης με εμπόδιο'
                    : 'Μη προγραμματισμένη εργασία χωρίς ημέρα αντιστάθμισης')}</span>
            </div>
            <div class="small mb-2">
                Εργαζόμενος: <strong>${escapeHtml(outcome?.employee_kodikos || '-')}</strong>
                ${outcome?.ypokatasthma ? ` · Υποκατάστημα: ${escapeHtml(outcome.ypokatasthma)}` : ''}
                <br>
                Εβδομάδα: ${escapeHtml(formatPolicyPreviewDate(outcome?.week_start))}
                –${escapeHtml(formatPolicyPreviewDate(outcome?.week_end))}
            </div>
            <div class="small">
                Ημέρα με κάρτες: ${escapeHtml(formatPolicyPreviewDate(outcome?.source?.hmeromhnia))}
                · Ώρες καρτών: ${escapeHtml(formatAtomicRepoTransferHours(
                    outcome?.source?.cards_ores_ergasias
                ))}
                · Προτείνεται αναγνώριση ως <strong>ΕΡΓ</strong>.
            </div>
            <div class="small mt-1">
                ${blockedTarget
                    ? `Βρέθηκε προδηλωμένη ημέρα χωρίς κάρτες, αλλά δεν μπορεί να χρησιμοποιηθεί
                       με ασφάλεια ως ημέρα μη εργασίας.
                       ${blockerLabels.map((label) =>
                           `<div class="atomic-repo-transfer-diagnostic-message">${escapeHtml(label)}</div>`
                       ).join('')}
                       ${blockedCandidatesHtml}`
                    : `Δεν βρέθηκε προδηλωμένη ημέρα εργασίας χωρίς κάρτες που να μπορεί να
                       χρησιμοποιηθεί ως ημέρα μη εργασίας.
                       ${guidanceLabels.length
                           ? `<div>Πιθανή αιτία προς διερεύνηση από το HR:
                                <strong>${escapeHtml(guidanceLabels.join(' ή '))}</strong>
                                σε άλλη συγκεκριμένη ημέρα της εβδομάδας.</div>`
                           : ''}`
                }
            </div>
            <div class="small text-muted mt-2">
                ${blockedTarget
                    ? `Δεν έχει επιλεγεί ασφαλής ημέρα-στόχος και δεν έχει δημιουργηθεί
                       αποθηκεύσιμη πρόταση ή απόφαση HR.`
                    : `Δεν έχει δημιουργηθεί πρόταση εφαρμογής. Δεν υπάρχει target ημερομηνία,
                       αποθηκεύσιμη επιλογή ή απόφαση HR.`}
            </div>
        </article>
    `;
    }).join('');
    const groupsHtml = groups.length
        ? groups.map((group, index) => renderAtomicRepoTransferGroup(group, index)).join('')
        : '';
    const groupSafetyHtml = groups.length ? `
        <div class="atomic-repo-transfer-main-warning">
            <div>Η πρόταση μεταφοράς ρεπό περιλαμβάνει δύο συνδεδεμένες αλλαγές και εφαρμόζεται μόνο ως σύνολο.</div>
            <div>Η προεπισκόπηση δεν αλλάζει δεδομένα. Καταγράφεται πρώτα μία ενιαία απόφαση HR.</div>
        </div>
        <div class="atomic-repo-transfer-unavailable">
            Η ενέργεια εφαρμογής εμφανίζεται μόνο μετά από έγκριση και μόνο όταν ο server
            επιβεβαιώσει ότι επιτρέπεται η ασφαλής εφαρμογή.
        </div>
    ` : '';
    const hasActionableIssues = resolveActionableIssueGroups(projection).length > 0;

    if (groups.length === 0 && !hasActionableIssues) {
        return '';
    }

    return `
        <section class="atomic-repo-transfer-section" aria-labelledby="atomicRepoTransferTitle">
            <div class="card border rounded atomic-repo-transfer-card">
                <div class="card-body">
                    <div class="atomic-repo-transfer-header">
                        <div class="fw-semibold" id="atomicRepoTransferTitle">
                            ${groups.length ? 'Προτάσεις Μεταφοράς Ρεπό' : 'Έλεγχος Μεταφοράς Ρεπό'}
                        </div>
                        <span class="atomic-repo-transfer-readonly-badge">Ροή έγκρισης HR</span>
                    </div>
                    ${groupSafetyHtml}
                    ${renderAtomicRepoTransferSummary(projection)}
                    ${renderAtomicRepoTransferDiagnostics(projection)}
                    <div class="atomic-repo-transfer-groups">${groupsHtml}</div>
                </div>
            </div>
        </section>
    `;
}

function renderPolicyPreviewGroups(grouping, options = {}) {
    const container = document.getElementById('policyPreviewGroupsContainer');

    if (!container) return;

    if (Object.prototype.hasOwnProperty.call(options, 'atomicGroupProjection')) {
        currentAtomicRepoTransferProjection = filterReviewLifecycleProjection(
            options.atomicGroupProjection || null
        );
    }

    if (options.loading || options.error) {
        currentAtomicRepoTransferProjection = null;
    }

    grouping = grouping ? { ...grouping,
        groups: filterReviewLifecycleGroups(grouping.groups) } : null;
    currentPolicyPreviewGrouping = grouping;

    if (currentReviewLifecycleProjectionReady && renderWeeklyHrStage2LifecycleFallback(
        currentEmploymentReviewLifecyclePresentation)) return;

    if (options.loading) {
        container.innerHTML = `
            <div class="card border rounded">
                <div class="card-body py-3">
                    <div class="fw-semibold mb-1">Ομαδοποίηση Ελέγχου Πολιτικών</div>
                    <div class="text-muted small">Φόρτωση ομαδοποίησης...</div>
                </div>
            </div>
        `;
        return;
    }

    if (options.error) {
        container.innerHTML = `
            <div class="card border rounded">
                <div class="card-body py-3">
                    <div class="fw-semibold mb-1">Ομαδοποίηση Ελέγχου Πολιτικών</div>
                    <div class="text-danger small">
                        ${escapeHtml(options.error)}
                    </div>
                </div>
            </div>
        `;
        return;
    }

    if (!grouping) {
        container.innerHTML = `
            ${renderAtomicRepoTransferProjection(currentAtomicRepoTransferProjection)}
            ${renderAppliedRepoTransferHistory()}
            <div class="card border rounded">
                <div class="card-body py-3">
                    <div class="fw-semibold mb-1">Ομαδοποίηση Ελέγχου Πολιτικών</div>
                    <div class="text-muted small">
                        Δεν υπάρχουν διαθέσιμα δεδομένα ομαδοποίησης.
                    </div>
                </div>
            </div>
        `;
        bindAtomicRepoTransferEvents(container);
        return;
    }

    const groups = Array.isArray(grouping.groups) ? grouping.groups : [];
    const indexedGroups = groups.map((group, index) => ({ group, index }));
    const decisionGroups = indexedGroups.filter(({ group }) =>
        isPolicyPreviewDecisionStatus(group.status)
    );
    const diagnosticGroups = indexedGroups.filter(
        ({ group }) => String(group.status || '').trim() === 'UNKNOWN_PATTERN'
    );
    const inheritedApprovalGroups = indexedGroups.filter(
        ({ group }) => Boolean(group?.reusable_decision?.approval_id)
    );
    const renderGroupCard = ({ group, index }, { allowDecision = true } = {}) => {
        const groupElementId = `policyPreviewGroupItems-${index}`;
        const groupTitle = getPolicyPreviewGroupTitle(group);
        const isExpanded = options.expandedGroupId === group.group_id;

        return `
            <div
                class="border rounded policy-preview-group-card"
                data-group-id="${escapeHtml(group.group_id || '')}">
                <div class="policy-preview-group-header">
                    <div>
                        <div class="d-flex align-items-center gap-2 flex-wrap mb-1">
                            ${renderPolicyPreviewStatusBadge(group.status)}
                            <span class="fw-semibold">${escapeHtml(groupTitle)}</span>
                        </div>
                        <div class="policy-preview-group-line text-muted">
                            ${escapeHtml(group.count ?? 0)} εγγραφές ·
                            ${escapeHtml(group.employees_count ?? 0)} εργαζόμενοι
                        </div>
                    </div>
                    <button
                        type="button"
                        class="btn btn-sm btn-outline-primary policy-preview-group-toggle policy-preview-toggle"
                        data-target-id="${escapeHtml(groupElementId)}"
                        aria-expanded="${String(isExpanded)}">
                        ${isExpanded ? 'Κλείσιμο' : 'Άνοιγμα'}
                    </button>
                </div>
                <div
                    class="policy-preview-group-items ${isExpanded ? '' : 'd-none'} mt-2"
                    id="${escapeHtml(groupElementId)}">
                    ${
                        group?.reusable_decision?.approval_id
                            ? `<div class="alert alert-success py-2 px-3 small mb-2">
                                   <div class="fw-semibold">Εγκρίνεται βάσει παλιότερης απόφασης HR</div>
                                   <div>
                                       Από ${escapeHtml(
                                           group.reusable_decision.approved_by_user_name || 'HR'
                                       )} · ${escapeHtml(
                                           formatPolicyPreviewDateTime(
                                               group.reusable_decision.approved_at
                                           )
                                       )} · Απόφαση ${escapeHtml(
                                           group.reusable_decision.approval_id
                                       )}
                                   </div>
                                   ${
                                       group.reusable_decision.notes
                                           ? `<div>Σημειώσεις: ${escapeHtml(
                                                 group.reusable_decision.notes
                                             )}</div>`
                                           : ''
                                   }
                                   ${
                                       userCanManageReusablePolicyApproval()
                                           ? `<button type="button" class="btn btn-sm btn-outline-danger mt-2 policy-preview-revoke-btn" data-approval-id="${escapeHtml(
                                                 group.reusable_decision.approval_id
                                             )}">Ανάκληση πολιτικής</button>`
                                           : ''
                                   }
                               </div>`
                            : ''
                    }
                    ${allowDecision ? renderPolicyPreviewApprovalPanel(group, index) : ''}
                    ${renderPolicyPreviewGroupItems(group.items, index)}
                </div>
            </div>
        `;
    };
    const decisionGroupsHtml = decisionGroups.length
        ? decisionGroups.map((entry) => renderGroupCard(entry)).join('')
        : '<div class="small text-success fw-semibold py-2">Δεν απαιτείται απόφαση HR για τις τρέχουσες εγγραφές.</div>';
    const diagnosticGroupsHtml = diagnosticGroups.length
        ? `
            <details class="policy-preview-diagnostics-accordion mt-2">
                <summary>
                    Περιπτώσεις χωρίς διαθέσιμη ενέργεια HR
                    <span class="badge text-bg-secondary ms-1">${escapeHtml(
                        diagnosticGroups.reduce(
                            (total, entry) => total + Number(entry.group?.count || 0),
                            0
                        )
                    )}</span>
                </summary>
                <div class="pt-2">
                    <div class="small text-muted mb-2">
                        Δεν απαιτούν απόφαση HR. Παραμένουν διαθέσιμες μόνο για διόρθωση της πολιτικής.
                    </div>
                    ${diagnosticGroups
                        .map((entry) => renderGroupCard(entry, { allowDecision: false }))
                        .join('')}
                </div>
            </details>
        `
        : '';
    const inheritedApprovalGroupsHtml = inheritedApprovalGroups.length
        ? `
            <details class="policy-preview-diagnostics-accordion mt-2">
                <summary>
                    Εγκρίθηκαν βάσει παλιότερης απόφασης HR
                    <span class="badge text-bg-success ms-1">${escapeHtml(
                        inheritedApprovalGroups.reduce(
                            (total, entry) => total + Number(entry.group?.count || 0),
                            0
                        )
                    )}</span>
                </summary>
                <div class="pt-2">
                    <div class="small text-muted mb-2">
                        Δεν απαιτείται νέα απόφαση. Η αντιστοίχιση έγινε στην ίδια εταιρεία, στο ίδιο παράρτημα και στο ίδιο σενάριο πολιτικής.
                    </div>
                    ${inheritedApprovalGroups
                        .map((entry) => renderGroupCard(entry, { allowDecision: false }))
                        .join('')}
                </div>
            </details>
        `
        : '';
    const repoTransferDecisionCount = Array.isArray(currentAtomicRepoTransferProjection?.groups)
        ? currentAtomicRepoTransferProjection.groups.filter(
              (group) => !isHrReviewGroupCompleted(group)
          ).length
        : 0;
    const atomicHtml = renderAtomicRepoTransferProjection(currentAtomicRepoTransferProjection);

    if (!atomicHtml && decisionGroups.length === 0 &&
        !(userCanManageReusablePolicyApproval() && inheritedApprovalGroups.length > 0) &&
        !currentPolicyPreviewApprovalsError) {
        container.innerHTML = '';
        renderWeeklyHrStage2LifecycleFallback(
            currentEmploymentReviewLifecyclePresentation
        );
        return;
    }

    container.innerHTML = `
        <section class="card border rounded policy-preview-card employment-review-pending-summary"
            aria-label="Πραγματικές εκκρεμότητες ελέγχου">
            <div class="card-body policy-preview-main-content py-2">
                ${atomicHtml}
                ${
                    currentPolicyPreviewApprovalsError
                        ? `<div class="alert alert-warning py-1 px-2 small mb-2">${escapeHtml(
                              currentPolicyPreviewApprovalsError
                          )}</div>`
                        : ''
                }
                ${decisionGroups.length ? '<div class="fw-semibold mb-2">Αποφάσεις που εκκρεμούν</div>' : ''}
                ${decisionGroupsHtml}
                ${userCanManageReusablePolicyApproval() ? inheritedApprovalGroupsHtml : ''}
            </div>
        </section>
    `;

    bindAtomicRepoTransferEvents(container);
    bindPolicyPreviewApprovalHistoryEvents(container);
    bindPolicyPreviewApplyDryRunEvents(container);

    container.querySelectorAll('.policy-preview-group-toggle').forEach((button) => {
        button.addEventListener('click', () => {
            const targetId = button.dataset.targetId;
            const target = targetId ? document.getElementById(targetId) : null;

            if (!target) return;

            const isOpen = !target.classList.contains('d-none');
            target.classList.toggle('d-none', isOpen);
            button.setAttribute('aria-expanded', String(!isOpen));
            button.textContent = isOpen ? 'Άνοιγμα' : 'Κλείσιμο';
        });
    });

    container.querySelectorAll('.policy-preview-details-btn').forEach((button) => {
        button.addEventListener('click', () => {
            const groupIndex = Number(button.dataset.groupIndex);
            const itemIndex = Number(button.dataset.itemIndex);
            const item = groups?.[groupIndex]?.items?.[itemIndex];

            if (!item) return;

            showPolicyPreviewItemDetails(item);
        });
    });

    container.querySelectorAll('.policy-preview-decision-btn').forEach((button) => {
        button.addEventListener('click', async () => {
            const groupIndex = Number(button.dataset.groupIndex);
            const decisionType = String(button.dataset.decisionType || '').trim();
            const group = groups?.[groupIndex];

            if (!group || !policyPreviewDecisionLabels[decisionType]) return;

            try {
                await submitPolicyPreviewDecision(group, decisionType);
            } catch (error) {
                console.error('[submitPolicyPreviewDecision]', error);
                await employmentReviewSwal({
                    icon: 'error',
                    title: 'Σφάλμα',
                    text: error.message || 'Δεν ήταν δυνατή η καταγραφή της απόφασης.'
                });
            }
        });
    });
    container.querySelectorAll('.policy-preview-revoke-btn').forEach((button) => {
        button.addEventListener('click', async () => {
            try {
                await revokePolicyPreviewApproval(button.dataset.approvalId);
            } catch (error) {
                employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message });
            }
        });
    });
}

let currentEmploymentPeriodControl = null;
let employmentInterimPeriod = null;
let employmentInterimRequest = null;
const employmentInterimCalendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens',
    year: 'numeric', month: '2-digit', day: '2-digit' });

function employmentInterimBranch() {
    const branch = document.getElementById('ypokatasthma');
    const value = String(document.getElementById('ypokatasthma_stathera_advanced')?.value ||
        branch?.tomselect?.getValue?.() || branch?.value || '').trim();
    return /^\d{1,4}$/.test(value) ? value.padStart(4, '0') : '';
}

function completedPartialEmploymentRange(from, through, monthStart, monthEnd) {
    return Boolean(from && through && monthStart && monthEnd && from <= through &&
        from >= monthStart && through <= monthEnd && (from !== monthStart || through !== monthEnd) &&
        through < employmentInterimCalendar.format(new Date()));
}

function syncEmploymentInterimIndicator() {
    const indicator = document.getElementById('employmentInterimGroups');
    if (!indicator) return false;
    const from = document.getElementById('apo_hmeromhnia');
    const through = document.getElementById('eos_hmeromhnia');
    const state = employmentInterimPeriod;
    indicator.disabled = state?.status === 'FINALIZED';
    indicator.checked = state?.interim_eligible === true && !indicator.disabled && completedPartialEmploymentRange(
        from?.value, through?.value, String(state.scope.period_start).slice(0, 10), String(state.scope.period_end).slice(0, 10));
    return indicator.checked;
}

function acceptEmploymentInterimPeriod(state) {
    if (!state?.scope || state.scope.ypokatasthma !== employmentInterimBranch()) return;
    employmentInterimRequest = null;
    const status = state.status || state.stored_status || (state.effective_mode === 'FINALIZED' ? 'FINALIZED' : undefined);
    employmentInterimPeriod = { scope: state.scope, status,
        interim_eligible: state.interim_eligible ?? (state.effective_mode === 'NORMAL' && (!status || status === 'OPEN')) };
    syncEmploymentInterimIndicator();
}

async function loadEmploymentInterimIndicator({ refresh = false } = {}) {
    const branch = employmentInterimBranch();
    if (employmentInterimPeriod?.scope.ypokatasthma !== branch) employmentInterimPeriod = null;
    if (!branch) {
        employmentInterimRequest = null;
        syncEmploymentInterimIndicator();
        return;
    }
    if (employmentInterimRequest?.branch === branch) return employmentInterimRequest.promise;
    if (employmentInterimPeriod && !refresh) return;
    const request = { branch };
    employmentInterimRequest = request;
    request.promise = (async () => {
        try {
            const params = new URLSearchParams({ ypokatasthma: branch, interim_indicator: 'true' });
            const response = await fetch(`/api/prodhlomena-oraria/review/period-control/current?${params}`, {
                headers: { Accept: 'application/json' }, skipLoader: true
            });
            const state = await response.json();
            if (!response.ok || !state.success) throw new Error(state.message || 'Δεν επιβεβαιώθηκε η κατάσταση της περιόδου.');
            if (employmentInterimRequest === request) acceptEmploymentInterimPeriod(state);
        } finally {
            if (employmentInterimRequest === request) employmentInterimRequest = null;
        }
    })();
    syncEmploymentInterimIndicator();
    return request.promise;
}

function initEmploymentInterimIndicator() {
    const indicator = document.getElementById('employmentInterimGroups');
    if (!indicator) return;
    indicator.addEventListener('click', event => event.preventDefault());
    const refresh = (force = false) => loadEmploymentInterimIndicator({ refresh: force }).catch(() => syncEmploymentInterimIndicator());
    for (const id of ['apo_hmeromhnia', 'eos_hmeromhnia']) {
        document.getElementById(id)?.addEventListener('input', syncEmploymentInterimIndicator);
        document.getElementById(id)?.addEventListener('change', syncEmploymentInterimIndicator);
    }
    for (const id of ['ypokatasthma', 'ypokatasthma_stathera_advanced']) {
        document.getElementById(id)?.addEventListener('change', () => queueMicrotask(() => refresh()));
    }
    document.getElementById('ypokatasthma_stathera_advanced')?.addEventListener('employment-review-branch-changed', () => refresh());
    window.addEventListener('pageshow', event => { if (event.persisted) refresh(true); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
    refresh();
}

function hasAuthoritativeEmploymentCalculation(state = currentEmploymentPeriodControl) {
    return state?.calculation?.authoritative_result === true &&
        String(state?.effective_mode || '') !== 'HISTORICAL_RECONSTRUCTION_STALE';
}

function canRecordCanonicalEmploymentDecision(state = currentEmploymentPeriodControl) {
    return document.getElementById('canRecordRepoTransferDecision')?.value === '1' &&
        canRecordEmploymentDecisionForCurrentPeriod(state);
}

function canRecordEmploymentDecisionForCurrentPeriod(state = currentEmploymentPeriodControl) {
    if (String(state?.effective_mode || '') === 'HISTORICAL_RECONSTRUCTION_STALE') {
        return state?.allowed_actions?.record_stale_canonical_decision === true;
    }
    return hasAuthoritativeEmploymentCalculation(state) &&
        state?.allowed_actions?.record_decision === true;
}

function getActiveEmploymentReviewScope() {
    const apoHmeromhnia = String(document.getElementById('apo_hmeromhnia')?.value || '').trim();
    const eosHmeromhnia = String(document.getElementById('eos_hmeromhnia')?.value || '').trim();
    const ypokatasthma = String(
        document.getElementById('ypokatasthma_stathera_advanced')?.value ||
        document.getElementById('ypokatasthma')?.tomselect?.getValue?.() ||
        document.getElementById('ypokatasthma')?.value || ''
    ).trim();

    if (!apoHmeromhnia || !eosHmeromhnia || !ypokatasthma ||
        ypokatasthma.toUpperCase() === 'ALL' || ypokatasthma.includes(',')) {
        throw new Error('Η ενεργή περίοδος και το παράρτημα πρέπει να είναι πλήρως επιλεγμένα.');
    }

    return Object.freeze({
        workspace: 'UNIFIED',
        apo_hmeromhnia: apoHmeromhnia,
        eos_hmeromhnia: eosHmeromhnia,
        ypokatasthma
    });
}

function employmentReviewFilterKey() {
    return [
        employmentInterimBranch(),
        ...['apo_hmeromhnia', 'eos_hmeromhnia', 'kodikos', 'employmentEmployeeLimit']
            .map(id => document.getElementById(id)?.value || '')
    ].join('|');
}

function employmentReviewResultsMatchFilters() {
    return loadedEmploymentReviewFilters === null || loadedEmploymentReviewFilters === employmentReviewFilterKey();
}

async function fetchEmploymentReviewWrite(url, options, filters = loadedEmploymentReviewFilters) {
    if (employmentReviewSearchLoading || !employmentReviewResultsMatchFilters() || filters !== loadedEmploymentReviewFilters) {
        throw new Error('Οι αλλαγές σταμάτησαν επειδή τα εμφανιζόμενα αποτελέσματα αφορούν προηγούμενη αναζήτηση. Δεν αποθηκεύτηκε αλλαγή. 1. Εκτελέστε νέα Αναζήτηση. 2. Ανοίξτε ξανά την ενέργεια.');
    }
    return fetch(url, options);
}

const employmentPeriodModeLabels = Object.freeze({
    NORMAL: 'Ανοικτή',
    LOCKED: 'ΚΛΕΙΔΩΜΕΝΟ',
    FINALIZED: 'Οριστικοποιημένη περίοδος',
    HISTORICAL_RECONSTRUCTION_REQUIRED: 'ΕΚΠΡΟΘΕΣΜΗ — ΧΩΡΙΣ ΟΡΙΣΤΙΚΟΠΟΙΗΜΕΝΟ ΑΠΟΤΕΛΕΣΜΑ',
    HISTORICAL_RECONSTRUCTED: 'ΑΝΑΚΑΤΑΣΚΕΥΑΣΜΕΝΗ ΕΚΠΡΟΘΕΣΜΗ ΠΕΡΙΟΔΟΣ',
    HISTORICAL_RECONSTRUCTION_STALE: 'ΑΝΑΚΑΤΑΣΚΕΥΗ ΠΟΥ ΑΠΑΙΤΕΙ ΕΠΑΝΕΚΤΙΜΗΣΗ',
    CORRECTIVE_ONLY: 'Μόνο διορθωτική μισθοδοσία'
});
const employmentSubmissionTimelinessLabels = Object.freeze({
    NOT_SUBMITTED: 'Δεν έχει συνδεθεί', TIMELY: 'Εμπρόθεσμη', LATE: 'Εκπρόθεσμη'
});
const employmentCriticalRoleLabels = Object.freeze({
    A: 'Διαχειριστής', S: 'Επόπτης', HR: 'Υπεύθυνος Ανθρώπινου Δυναμικού'
});
const historicalReconstructionDefaultReasons = Object.freeze({
    reconstruction: 'Ανακατασκευή περιόδου μετά την ολοκλήρωση λήψης προδηλωμένων ωραρίων και ψηφιακών καρτών για πλήρη επανέλεγχο αυτής.',
    reassessment: 'Επανεκτίμηση ανακατασκευασμένης περιόδου μετά από διόρθωση των δεδομένων και πλήρη επανέλεγχο της περιόδου.',
    impact: 'Επανεκτίμηση της ανακατασκευασμένης περιόδου λόγω ενημέρωσης των τεκμηριωμένων στοιχείων Απασχολήσεων και επικαιροποίηση των αποτελεσμάτων και των αποτυπωμάτων της περιόδου.'
});
const correctiveDeltaLabels = Object.freeze({
    payable_minutes:'Πληρωτέα λεπτά',actual_work_minutes:'Λεπτά πραγματικής εργασίας',
    paid_absence_minutes:'Λεπτά πληρωτέας απουσίας',deductible_absence_minutes:'Λεπτά εκπιπτόμενης απουσίας',
    break_tolerance_credit_minutes:'Λεπτά πίστωσης ανοχής διαλείμματος',ores_apoysias_apologistika:'Εκπιπτόμενες ώρες απουσίας',
    ores_ergasias_apologistika: 'Ώρες εργασίας', ores_prostheths_ergasias_apologistika: 'Πρόσθετη εργασία',
    ores_yperergasias_apologistika: 'Υπερεργασία', ores_nominhs_yperorias_apologistika: 'Νόμιμη υπερωρία',
    ores_paranomhs_yperorias_apologistika: 'Παράνομη υπερωρία', ores_nyxtas_apologistika: 'Νυχτερινές ώρες',
    ores_argion_prosayxhsh_apologistika: 'Προσαύξηση Κυριακής/αργίας',
    ores_argion_ergasia_apologistika: 'Εργασία Κυριακής/αργίας', sixth_day_hours: 'Ώρες 6ης ημέρας',
    seventh_day_hours: 'Ώρες 7ης ημέρας', baseActualWorkAmount: 'Βασικές αποδοχές',
    premiumTotalAmount: 'Σύνολο προσαυξήσεων', grossWorkAmount: 'Συνολικό ποσό'
});

function syncEmploymentPeriodActionsVisibility() {
    const container = document.getElementById('employmentPeriodControlActions');
    if (!container) return;
    const hasVisibleAction = [...container.querySelectorAll('[data-employment-period-action]')]
        .some((button) => !button.classList.contains('d-none'));
    container.classList.toggle('d-none', !hasVisibleAction);
}

function renderEmploymentPeriodControl(state) {
    currentEmploymentPeriodControl = state || null;
    acceptEmploymentInterimPeriod(state);
    document.getElementById('recalculateInterimEmploymentBtn')?.classList.toggle(
        'd-none', !(state?.interim_review && userCanReviewEdit()));
    const panel = document.getElementById('employmentPeriodControlPanel');
    if (!panel) return;
    panel.classList.remove('d-none');
    const mode = String(state?.effective_mode || '');
    document.getElementById('employmentPeriodControlStatus').textContent =
        employmentPeriodModeLabels[mode] || 'Απαιτείται έλεγχος';
    document.getElementById('employmentPeriodControlDeadline').textContent =
        formatPolicyPreviewDate(state?.deadline);
    document.getElementById('employmentPeriodDeadlineState')?.classList.add('d-none');
    const historical = state?.historical_reconstruction || {};
    const reconstructionVisible = Number(historical.version) > 0;
    document.getElementById('employmentHistoricalReconstructionMeta')?.classList.toggle('d-none', !reconstructionVisible);
    document.getElementById('employmentHistoricalReconstructionStatus').textContent = reconstructionVisible
        ? `v${historical.version}` : '';
    const finalizedAt = formatPolicyPreviewDate(state?.finalized_at);
    document.getElementById('employmentPeriodFinalizedMeta')?.classList.toggle('d-none', !finalizedAt);
    document.getElementById('employmentPeriodFinalizedAt').textContent = finalizedAt || '';
    const submissionSucceeded = state?.submission_status === 'SUCCESS' && Boolean(String(state?.submission_protocol || '').trim());
    const submissionVisible = submissionSucceeded || (state?.submission_timeliness && state.submission_timeliness !== 'NOT_SUBMITTED');
    document.getElementById('employmentPeriodSubmissionMeta')?.classList.toggle('d-none', !submissionVisible);
    document.getElementById('employmentPeriodSubmission').textContent = submissionVisible
        ? submissionSucceeded ? 'Υποβλήθηκε στο ΕΡΓΑΝΗ' : employmentSubmissionTimelinessLabels[state.submission_timeliness] || '' : '';
    const protocol = String(state?.submission_protocol || '').trim();
    document.getElementById('employmentPeriodProtocolMeta')?.classList.toggle('d-none', !protocol);
    document.getElementById('employmentPeriodProtocol').textContent = protocol;
    const actions = state?.allowed_actions || {};
    const pendingCertification = state?.pending_result_certification === true;
    const canPreviewCertification = actions.preview_result_certification === true &&
        employmentReviewResultsMatchFilters() && document.getElementById('canReviewEdit')?.value === '1';
    const certificationButton = document.getElementById('certifyEmploymentPeriodResultBtn');
    certificationButton?.classList.toggle('d-none', !canPreviewCertification);
    document.getElementById('previewHistoricalEmploymentV2Btn')?.classList.toggle(
        'd-none', !canPreviewCertification || state?.effective_mode === 'NORMAL');
    document.getElementById('checkEmploymentPeriodActionsBtn')?.classList.toggle('d-none',
        canPreviewCertification || !(pendingCertification
            ? employmentReviewResultsMatchFilters() && document.getElementById('canReviewEdit')?.value === '1'
            : userCanReviewEdit() && state?.group_presentation && ['LOCKED', 'FINALIZED'].includes(state.status)));
    document.getElementById('lockEmploymentPeriodBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && actions.lock_period === true && state?.index_readiness?.ready === true)
    );
    const historicalAction = actions.historical_reconstruct === true || actions.historical_reassess === true;
    const historicalButton = document.getElementById('historicalReconstructionBtn');
    historicalButton?.classList.toggle('d-none', !(userCanReviewEdit() && historicalAction));
    if (historicalButton) historicalButton.textContent = actions.historical_reassess === true
        ? 'Επανεκτίμηση Ανακατασκευασμένης Περιόδου'
        : 'Ανακατασκευή Εκπρόθεσμης Περιόδου';
    document.getElementById('unlockEmploymentPeriodBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && actions.unlock_period === true && state?.index_readiness?.ready === true)
    );
    document.getElementById('finalizeEmploymentPeriodBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && actions.finalize_period === true)
    );
    document.getElementById('submitFinalWTODayilyABtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && !submissionSucceeded && actions.submit_final_wtodailya === true)
    );
    document.getElementById('createWtoDailyRevisionBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && (state?.status || state?.stored_status) === 'FINALIZED')
    );
    document.getElementById('openCorrectivePayrollBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && actions.open_corrective === true && state?.corrective_case?.status !== 'ACTIVE')
    );
    document.getElementById('supplementEmploymentPeriodBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && actions.preview_employment_supplement === true)
    );
    document.getElementById('calculateCorrectivePayrollBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && state?.corrective_case?.status === 'ACTIVE')
    );
    document.getElementById('closeCorrectivePayrollBtn')?.classList.toggle(
        'd-none', !(userCanReviewEdit() && state?.corrective_case?.status === 'ACTIVE' && state.corrective_case.has_delta)
    );
    document.getElementById('postCorrectivePayrollBtn')?.classList.add('d-none');
    if (document.getElementById('postCorrectivePayrollBtn')) document.getElementById('postCorrectivePayrollBtn').disabled = true;
    syncEmploymentPeriodActionsVisibility();
    const message = document.getElementById('employmentPeriodControlMessage');
    if (message) {
        message.textContent = state?.pending_result_certification
            ? ''
            : (!submissionSucceeded ? state?.final_submission_summary?.validation_error?.message : '') || (state?.index_readiness?.ready === false
            ? 'Η μεταβολή κατάστασης περιόδου δεν είναι προσωρινά διαθέσιμη.'
            : mode === 'HISTORICAL_RECONSTRUCTION_STALE'
                ? 'Τα πραγματικά δεδομένα της προηγούμενης περιόδου άλλαξαν. Απαιτείται επανεκτίμηση.'
                : mode === 'CORRECTIVE_ONLY'
                  ? 'Οι κανονικές μεταβολές έχουν απενεργοποιηθεί μετά την προθεσμία.'
              : '');
        message.classList.toggle('d-none', !message.textContent);
    }
    renderEmploymentReviewPendingNotice();
}

async function runHistoricalReconstruction() {
    const state = currentEmploymentPeriodControl;
    const scope = getActiveEmploymentReviewScope();
    const reassess = state?.allowed_actions?.historical_reassess === true;
    let impactEvidence = '';
    if (reassess && state?.historical_reconstruction?.dependency_status === 'CURRENT') {
        const periodStart = stage1DateKey(state.scope?.period_start);
        const periodEnd = stage1DateKey(state.scope?.period_end);
        const period = periodStart && periodEnd
            ? `\n\nΠερίοδος επανεκτίμησης ${formatStage1DateKey(periodStart)}–${formatStage1DateKey(periodEnd)}.` : '';
        const defaultImpact = historicalReconstructionDefaultReasons.impact + period;
        const impact = await employmentReviewSwal({ title: 'Συγκεκριμένη επίπτωση νέων υπολογισμών',
            text: 'Οι εβδομαδιαίες εξαρτήσεις παραμένουν επίκαιρες. Συμπληρώστε τις τεκμηριωμένες αριθμητικές διαφορές, τις επηρεαζόμενες ημέρες και την πηγή τους.',
            input: 'textarea', inputValue: defaultImpact,
            inputAttributes: { maxlength: '2000' }, showCancelButton: true,
            confirmButtonText: 'Συνέχεια στην έγκριση', cancelButtonText: 'Ακύρωση',
            inputValidator: value => {
                const entered = String(value || '').trim();
                if (!entered || entered === defaultImpact || entered === historicalReconstructionDefaultReasons.impact) {
                    return 'Συμπληρώστε τη συγκεκριμένη επίπτωση και την τεκμηρίωσή της.';
                }
            } });
        if (!impact.isConfirmed) return;
        impactEvidence = String(impact.value).trim();
    }
    const defaultReason = reassess
        ? historicalReconstructionDefaultReasons.reassessment
        : historicalReconstructionDefaultReasons.reconstruction;
    const confirmation = await employmentReviewSwal({ icon: 'warning',
        title: reassess ? 'Επανεκτίμηση Ανακατασκευασμένης Περιόδου' : 'Ανακατασκευή Εκπρόθεσμης Περιόδου',
        html: '<p>Η περίοδος έχει λήξει. Η ανακατασκευή δεν αλλάζει την εκπρόθεσμη κατάστασή της και καταγράφεται με χρήστη, ημερομηνία και αιτιολογία.</p>',
        input: 'textarea', inputLabel: 'Υποχρεωτική αιτιολογία', inputValue: defaultReason,
        showCancelButton: true,
        customClass: {
            popup: 'historical-reconstruction-swal',
            htmlContainer: 'historical-reconstruction-swal__content',
            input: 'historical-reconstruction-swal__reason'
        },
        confirmButtonText: reassess ? 'Επανεκτίμηση' : 'Ανακατασκευή', cancelButtonText: 'Ακύρωση',
        inputValidator: value => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' });
    if (!confirmation.isConfirmed) return;
    const branch = scope.ypokatasthma;
    const requestId = `historical-reconstruction-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const authorized = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/period-control/historical-reconstruction/authorize', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ ypokatasthma: branch, reason: String(confirmation.value).trim(),
            request_id: requestId, confirmation: true, ...(impactEvidence ? { calculation_impact_evidence: impactEvidence } : {}) })
    });
    const authorization = await authorized.json();
    if (!authorized.ok || !authorization.success) throw new Error(authorization.message || 'Η εξουσιοδότηση απέτυχε.');
    const response = await fetchEmploymentReviewWrite('/ergazomenoi/programmata/calcApasxolhseisPeriodoy', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ apo_hmeromhnia: scope.apo_hmeromhnia,
            eos_hmeromhnia: scope.eos_hmeromhnia,
            ypokatasthmata_stathera: branch, proorh_proseleysh: 0, proorhApoxorhsh_stathera: 0,
            historical_reconstruction_request_id: requestId })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Η ιστορική ανακατασκευή απέτυχε.');
    // loadResults performs a fresh post-write read with include_period_control,
    // and retains its independent fallback if that complete state is absent.
    await loadResults();
    await employmentReviewSwal({ icon: 'success', title: 'Ιστορική ανακατασκευή ολοκληρώθηκε',
        text: `Έκδοση ${authorization.historical_reconstruction_version}` });
}

function currentCorrectiveBranch() {
    return getActiveEmploymentReviewScope().ypokatasthma;
}

async function requestCorrectiveHistoricalPolicy(payload) {
    const range = payload.required_coverage || {};
    const result = await employmentReviewSwal({ title: 'Επιβεβαίωση εταιρικής ανοχής πρόωρης αποχώρησης',
        customClass: { popup: 'employment-corrective-popup' },
        html: '<p>Η ανοχή αφορά όλους τους εργαζομένους της εταιρείας για την περίοδο <strong>' +
            escapeHtml(range.from || '') + ' – ' + escapeHtml(range.to || '') + '</strong>.</p>' +
            '<p>Δεν αφορά την ευέλικτη προσέλευση του εργαζομένου.</p>' +
            '<label for="historicalPolicyValue">Εταιρική ανοχή σε λεπτά (αλλάξτε την αν τότε ίσχυε διαφορετική τιμή)</label>' +
            '<input id="historicalPolicyValue" class="swal2-input" type="number" min="0" step="1" value="' + escapeHtml(payload.current_company_value ?? '') + '">' +
            '<p>Με την επιβεβαίωση βεβαιώνετε ότι αυτή η τιμή ίσχυε σε ολόκληρη την παραπάνω περίοδο. Δεν αποθηκεύεται αλλαγή στην προεπισκόπηση. Ακολουθεί χωριστή έγκριση ΠΡΙΝ/ΜΕΤΑ.</p>',
        showCancelButton: true, focusCancel: true, confirmButtonText: 'Επιβεβαιώνω την ιστορική τιμή', cancelButtonText: 'Ακύρωση',
        preConfirm: () => {
            const raw = document.getElementById('historicalPolicyValue').value.trim(), value = Number(raw);
            if (!raw || !Number.isSafeInteger(value) || value < 0) {
                Swal.showValidationMessage('Η επιβεβαίωση σταμάτησε επειδή η ανοχή δεν είναι έγκυρη. 1. Καταχωρίστε ακέραια μη αρνητικά λεπτά. 2. Επιβεβαιώστε την τιμή που ίσχυε στην περίοδο. Δεν αποθηκεύτηκε καμία αλλαγή.');
                return false;
            }
            return { value, confirmed: true };
        } });
    return result.isConfirmed ? result.value : null;
}

function correctiveRowKey(row) {
    return `${row.kodikos}|${String(row.hmeromhnia).slice(0, 10)}`;
}

function correctiveDate(date) {
    return String(date || '').slice(0, 10).split('-').reverse().join('/');
}

function correctiveTime(minutes, signed = false) {
    if (!Number.isFinite(minutes)) return '—';
    const value = Math.round(Math.abs(minutes));
    const sign = minutes < 0 ? '−' : signed && minutes > 0 ? '+' : '';
    return `${sign}${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function correctiveMinutes(row, minuteField, hourField) {
    if (!row) return null;
    const value = EmploymentReviewNumbers.numberOrNull(
        row.compensation_breakdown_apologistika?.payable?.[minuteField]);
    if (value !== null || !hourField) return value;
    const hours = EmploymentReviewNumbers.dailyNumber(row, hourField);
    return hours === null ? null : Math.round(hours * 60);
}

function correctivePayableMinutes(row) {
    return correctiveMinutes(row, 'payableMinutes', 'ores_ergasias_apologistika');
}

function correctiveIntervals(row) {
    return row ? renderIntervalCell(row, 'apo_ora', 'eos_ora', '_apologistika') : '—';
}

function correctiveComparison(before, after, format = correctiveTime) {
    if (before === after) return format(after);
    return `<span class="employment-corrective-change">${format(before)} → ${format(after)}</span>`;
}

function setCorrectiveResults(payload) {
    const saved = payload.finalized === true && payload.corrective?.corrected_result_fingerprint
        ? payload.corrective : null;
    const corrected = saved?.corrected_result;
    const delta = saved?.corrective_delta;
    currentCorrectiveResults = Array.isArray(corrected?.daily_results) && Array.isArray(delta?.rows)
        ? { mode: 'corrected', rows: new Map(corrected.daily_results.map(row => [correctiveRowKey(row), row])),
            delta: new Map(delta.rows.map(row => [row.key, row])), deviations: corrected.deviations || [] }
        : null;
    const options = document.getElementById('employmentPeriodCorrectiveLegend');
    options?.classList.toggle('d-none', !currentCorrectiveResults);
    options?.querySelectorAll('[data-corrective-view]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.correctiveView === currentCorrectiveResults?.mode));
    });
    document.getElementById('employmentCorrectiveDeltaTable')?.classList.add('d-none');
    document.getElementById('resultsTable')?.classList.remove('d-none');
}

function renderCorrectiveDeltaTable(table, rows, result) {
    const premiumFields = Object.keys(correctiveDeltaLabels).filter(field =>
        field.startsWith('ores_') && !['ores_ergasias_apologistika', 'ores_apoysias_apologistika'].includes(field));
    const premiumSuffixes = { _nyxtas: ' · νύχτα', _argion: ' · Κυριακή/αργία', _argion_nyxtas: ' · Κυριακή/αργία και νύχτα' };
    const employeeTotals = new Map();
    const lines = rows.map(before => {
        const key = correctiveRowKey(before);
        const after = result.rows.get(key);
        const delta = result.delta.get(key);
        const a = correctivePayableMinutes(before);
        const b = correctivePayableMinutes(after);
        const minutes = a === null || b === null ? null : delta
            ? EmploymentReviewNumbers.numberOrNull(delta.payable_minutes) : a === b ? 0 : null;
        const code = String(before.kodikos);
        employeeTotals.set(code, EmploymentReviewNumbers.sum([employeeTotals.has(code) ? employeeTotals.get(code) : 0, minutes]));
        const apologistikoBefore = correctiveIntervals(before);
        const apologistikoAfter = correctiveIntervals(after);
        const premiums = premiumFields.flatMap(field => {
            const variants = /_(yperergasias|yperorias)_/.test(field) ? ['', ...Object.keys(premiumSuffixes)] : [''];
            return variants.flatMap(suffix => {
                const variant = field.replace('_apologistika', suffix + '_apologistika');
                const from = EmploymentReviewNumbers.dailyNumber(before, variant);
                const to = after ? EmploymentReviewNumbers.dailyNumber(after, variant) : null;
                if (from === null || to === null || from === to) return [];
                const stored = EmploymentReviewNumbers.numberOrNull(delta?.[variant]);
                const label = escapeHtml(correctiveDeltaLabels[field] + (premiumSuffixes[suffix] || ''));
                const change = stored !== null ? correctiveTime(stored * 60, true)
                    : correctiveComparison(from * 60, to * 60);
                return [`<div>${label} · ${change}</div>`];
            });
        }).join('');
        if (minutes === 0 && apologistikoBefore === apologistikoAfter && !premiums && !delta) return '';
        return `<tr data-date="${escapeHtml(key.split('|')[1])}">
            <th scope="row">${escapeHtml(correctiveDate(before.hmeromhnia))}</th>
            <td>${escapeHtml(code)}</td><td>${correctiveTime(minutes, true)}</td>
            <td>${apologistikoBefore === apologistikoAfter ? '—' :
                correctiveComparison(apologistikoBefore, apologistikoAfter, value => value)}</td>
            <td>${premiums || '—'}</td></tr>`;
    }).join('');
    table.tBodies[0].innerHTML = lines || '<tr><td colspan="5">Δεν εμφανίζονται ημερήσιες διαφορές για τα επιλεγμένα φίλτρα.</td></tr>';
    table.tFoot.innerHTML = [...employeeTotals].map(([employee, minutes]) =>
        `<tr><th scope="row" colspan="2">Σύνολο εργαζομένου ${escapeHtml(employee)}</th>
            <td>${correctiveTime(minutes, true)}</td><td colspan="2"></td></tr>`).join('');
}

function openCorrectiveResultsTable() {
    const panel = document.getElementById('employmentReviewStage4Collapse');
    if (panel) globalThis.bootstrap?.Collapse.getOrCreateInstance(panel, { toggle: false }).show();
}

function selectCorrectiveResults(event) {
    const button = event.target.closest('[data-corrective-view]');
    if (!button || !currentCorrectiveResults || currentCorrectiveResults.mode === button.dataset.correctiveView) return;
    currentCorrectiveResults.mode = button.dataset.correctiveView;
    for (const option of event.currentTarget.querySelectorAll('[data-corrective-view]')) {
        option.setAttribute('aria-pressed', String(option === button));
    }
    const expanded = new Set([...document.querySelectorAll('#resultsTable .employee-group-row[aria-expanded="true"]')]
        .map(row => row.dataset.groupId));
    renderCurrentReviewRows();
    openCorrectiveResultsTable();
    if (currentCorrectiveResults.mode !== 'delta') {
        document.querySelectorAll('#resultsTable .employee-group-row').forEach(row => {
            if (expanded.has(row.dataset.groupId)) toggleEmployeeGroupAccordion(row);
        });
    }
}

function buildCorrectiveDerivedPreviewHtml(preview) {
    const before = new Map(preview.before.map(row => [correctiveRowKey(row), row]));
    const after = new Map(preview.after.map(row => [correctiveRowKey(row), row]));
    const changedKeys = new Set((preview.delta?.rows || []).map(row => row.key));
    const lines = [...new Set([...before.keys(), ...after.keys()])].sort().map(key => {
        const [employee, date] = key.split('|');
        const a = before.get(key);
        const b = after.get(key);
        const payableBefore = correctivePayableMinutes(a);
        const payableAfter = correctivePayableMinutes(b);
        const actualBefore = correctiveMinutes(a, 'actualMinutes', 'ores_pragmatikhs_ergasias_apologistika');
        const actualAfter = correctiveMinutes(b, 'actualMinutes', 'ores_pragmatikhs_ergasias_apologistika');
        const intervalsBefore = correctiveIntervals(a);
        const intervalsAfter = correctiveIntervals(b);
        if (!changedKeys.has(key) && payableBefore === payableAfter && actualBefore === actualAfter &&
            intervalsBefore === intervalsAfter) return '';
        const absence = (row, field) => {
            const hours = EmploymentReviewNumbers.numberOrNull(row?.compensation_breakdown_apologistika?.payable?.[field]);
            return hours === null ? null : hours * 60;
        };
        return `<tr><th scope="row">${escapeHtml(correctiveDate(date))}</th><td>${escapeHtml(employee)}</td>
            <td>${correctiveComparison(actualBefore, actualAfter)}</td>
            <td>${correctiveComparison(payableBefore, payableAfter)}</td>
            <td>${correctiveComparison(intervalsBefore, intervalsAfter, value => value)}</td>
            <td>${correctiveComparison(correctiveMinutes(a, 'breakToleranceCreditMinutes'), correctiveMinutes(b, 'breakToleranceCreditMinutes'))}</td>
            <td>${correctiveComparison(absence(a, 'paidAbsenceHours'), absence(b, 'paidAbsenceHours'))}</td>
            <td>${correctiveComparison(absence(a, 'deductibleAbsenceHours'), absence(b, 'deductibleAbsenceHours'))}</td></tr>`;
    }).join('');
    const beforeTotal = before.size ? EmploymentReviewNumbers.sum([...before.values()].map(correctivePayableMinutes)) : null;
    const afterTotal = after.size ? EmploymentReviewNumbers.sum([...after.values()].map(correctivePayableMinutes)) : null;
    const deltaTotal = beforeTotal === null || afterTotal === null || preview.result_status === 'PARTIAL'
        ? null : EmploymentReviewNumbers.numberOrNull(preview.delta?.totals?.payable_minutes);
    const changes = Object.entries(preview.delta?.totals || {})
        .filter(([field, value]) => field !== 'payable_minutes' && Number.isFinite(value) && value !== 0)
        .map(([field, value]) => `<li>${escapeHtml(correctiveDeltaLabels[field] || field)} · ${escapeHtml(value)}</li>`).join('');
    const submission=preview.original_submission_comparison;
    const comparison=submission?.status === 'IDENTICAL' ? 'Η αρχική δήλωση WTODailyA συμφωνεί με το διορθωμένο αποτέλεσμα.'
        : submission?.status === 'CHANGED' ? 'Απαιτείται έλεγχος της αρχικής δήλωσης WTODailyA για τις ημέρες: '+submission.changed_dates.map(correctiveDate).join(', ')+'. Δεν έγινε ακύρωση ή διορθωτική υποβολή.'
            : 'Η σύγκριση με την αρχική δήλωση WTODailyA δεν επιβεβαιώθηκε. 1. Ελέγξτε την καταχωρισμένη δήλωση και το πρωτόκολλο. 2. Ζητήστε συμφωνία πριν από οποιαδήποτε ενέργεια στο ΕΡΓΑΝΗ. Η προεπισκόπηση δεν αποθήκευσε αλλαγές. Κωδικός αναφοράς: CORRECTIVE_SUBMISSION_NOT_VERIFIED.';
    const partial = preview.result_status === 'PARTIAL';
    const monthlySettlements = (preview.weekly_settlements || []).map(week => '<li>Εργαζόμενος ' + escapeHtml(week.employee_kodikos) +
        ', εβδομάδα ' + escapeHtml(correctiveDate(week.week_start)) + ' έως ' + escapeHtml(correctiveDate(week.week_end)) +
        ': χωριστή εβδομαδιαία εκκαθάριση στον μήνα ' + escapeHtml(week.target_period_start.slice(0, 7)) +
        '. Το ποσό εκκρεμεί και δεν θεωρείται μηδενικό.</li>').join('');
    const pending = (preview.pending_weeks || []).map(week => '<li>Εργαζόμενος ' + escapeHtml(week.employee_kodikos) +
        ', εβδομάδα ' + escapeHtml(correctiveDate(week.week_start)) + ' έως ' + escapeHtml(correctiveDate(week.week_end)) +
        '. Λείπουν: ' + escapeHtml(week.missing_dates.map(correctiveDate).join(', ')) + '. Οι διαθέσιμες ημέρες παραμένουν αμετάβλητες.</li>').join('');
    const policy = preview.historical_policy_supplement;
    const obligations = (preview.economic_deferral?.obligations || []).map(item =>
        '<li>Εργαζόμενος ' + escapeHtml(item.details.employee_kodikos || '') +
        ', εβδομάδα ' + escapeHtml(correctiveDate(item.details.week_start)) + ' έως ' + escapeHtml(correctiveDate(item.details.week_end)) +
        ', περίοδος απόδοσης ' + escapeHtml(String(item.target_period_start).slice(0, 7)) +
        '. Η χρηματική διαφορά παραμένει προς προσδιορισμό.</li>').join('');
    return `<div class="employment-corrective-preview">
        <div class="employment-corrective-totals" role="status">
            ${partial ? '<strong>Προσωρινό άθροισμα με εκκρεμή εβδομάδα</strong>' : '<strong>Σύνολο πληρωτέων περιόδου</strong>'}
            <span>ΠΡΙΝ <b>${correctiveTime(beforeTotal)}</b></span>
            <span>ΜΕΤΑ <b>${correctiveTime(afterTotal)}</b></span>
            <span>ΔΙΑΦΟΡΑ <b>${correctiveTime(deltaTotal, true)}</b></span>
        </div>
        <div class="employment-corrective-preview-table" tabindex="0" role="region" aria-label="Σύγκριση ημερήσιων αποτελεσμάτων">
            ${partial ? '<p role="status"><strong>Εκκρεμεί εβδομαδιαία εκκαθάριση. Η έγκριση δεν είναι διαθέσιμη.</strong> ' + escapeHtml(preview.message) + '</p><ul>' + pending + '</ul>' : ''}
            ${monthlySettlements ? '<details><summary>Εβδομαδιαίες διαφορές προς εκκαθάριση τον επόμενο μήνα</summary><ul>' + monthlySettlements + '</ul></details>' : ''}
            ${preview.economic_deferral ? '<details><summary>Εκκρεμεί οικονομική απόδοση στον Υπολογισμό Μισθοδοσίας</summary><ul>' + obligations + '</ul></details>' : ''}
            ${policy ? '<details><summary>Ιστορική ανοχή · ' + escapeHtml(policy.value) + ' λεπτά</summary><p>' +
                escapeHtml(correctiveDate(policy.from)) + ' έως ' + escapeHtml(correctiveDate(policy.to)) + ' · ' +
                escapeHtml(policy.source) + ' · ' + escapeHtml(policy.reason) + '</p></details>' : ''}
            ${partial ? '' : '<details><summary>' + (submission?.status === 'IDENTICAL' ? 'Συμφωνία με την αρχική δήλωση WTODailyA' :
                submission?.status === 'CHANGED' ? 'Απαιτείται έλεγχος της αρχικής δήλωσης WTODailyA' :
                    'Εκκρεμεί επαλήθευση της αρχικής δήλωσης WTODailyA') +
                '</summary><p>' + escapeHtml(comparison) + (submission?.protocol ? ' Πρωτόκολλο ' + escapeHtml(submission.protocol) : '') + '</p></details>'}
            <table class="table table-sm"><thead><tr>
                <th scope="col">Ημερομηνία</th><th scope="col">Κωδικός</th><th scope="col">Πραγματική εργασία</th>
                <th scope="col">Πληρωτέες ώρες</th><th scope="col">Απολογιστικό ΠΡΙΝ → ΜΕΤΑ</th>
                <th scope="col">Πίστωση ανοχής</th><th scope="col">Πληρωτέα απουσία</th><th scope="col">Εκπιπτόμενη απουσία</th>
            </tr></thead><tbody>${lines || '<tr><td colspan="8">Δεν εμφανίζονται ημερήσιες μεταβολές.</td></tr>'}</tbody></table>
            ${changes ? '<details><summary>Σύνολα λοιπών διαφορών</summary><ul>' + changes + '</ul></details>' : ''}
        </div>
    </div>`;

}

function correctiveFormContext() {
    const employee = document.getElementById('reviewEmployee');
    const tom = employee?.tomselect;
    const selected = String(tom?.getValue?.() || employee?.value || document.getElementById('kodikos')?.value || '').trim();
    const from = document.getElementById('apo_hmeromhnia')?.value || '';
    const to = document.getElementById('eos_hmeromhnia')?.value || '';
    const branch = document.getElementById('ypokatasthma_stathera_advanced')?.value ||
        document.getElementById('ypokatasthma')?.tomselect?.getValue?.() || document.getElementById('ypokatasthma')?.value || '';
    const names = new Map();
    function record(code, name) {
        code = String(code || '').trim();
        name = String(name || '').trim();
        if (code && (!names.has(code) || name && !names.get(code))) names.set(code, name);
    }
    const optionName = (code, text) => {
        text = String(text || '').trim();
        return text === code ? '' : text.startsWith(code) ? text.slice(code.length).replace(/^\s*[·—–-]?\s*/, '') : text;
    };
    for (const option of Object.values(tom?.options || {})) {
        const code = String(option.value || option.kodikos || '');
        record(code, [option.eponymo, option.onoma].filter(Boolean).join(' ') || optionName(code, option.label));
    }
    for (const option of employee?.options || []) {
        const code = option.value;
        record(code, optionName(code, option.textContent));
    }
    if (currentReviewRowsScope === [branch, from, to].join('|')) {
        for (const row of currentReviewRows)
            record(row.kodikos, row.employee_name || [row.eponymo, row.onoma].filter(Boolean).join(' '));
    }
    record(selected, '');
    const options = [...names.entries()].sort(([a], [b]) => a.localeCompare(b, 'el', { numeric: true }));
    return { selected, from, to, options };
}

async function calculateCorrectivePayroll() {
    const state = currentEmploymentPeriodControl;
    if (!state?.corrective_case?.case_id) throw new Error('Δεν υπάρχει ενεργή διορθωτική μισθοδοσία.');
    const context = correctiveFormContext();
    const limit = state.final_submission_summary || {};
    const derivedType = 'RECALCULATE_DERIVED_RESULTS';
    const derivedReason = 'Επανυπολογισμός των παράγωγων αποτελεσμάτων απασχόλησης βάσει των ορθών ιστορικών και συμβατικών στοιχείων του εργαζομένου, χωρίς μεταβολή των πρωτογενών χτυπημάτων της Ψηφιακής Κάρτας Εργασίας και του αρχικού οριστικοποιημένου αποτελέσματος.';
    const dateBounds = [ ['min', limit.period_start], ['max', limit.period_end] ]
        .filter(([, value]) => value).map(([key, value]) => ` ${key}="${escapeHtml(value)}"`).join('');
    const employeeOptions = context.options.map(([code, name]) =>
        `<option value="${escapeHtml(code)}"${code === context.selected ? ' selected' : ''}>${escapeHtml(name ? `${code} — ${name}` : code)}</option>`).join('');
    const result = await employmentReviewSwal({
        title: 'Διόρθωση αποτελεσμάτων',
        customClass:{popup:'employment-corrective-popup employment-corrective-form-popup'},
        html: '<div class="employment-corrective-form">' +
            '<label class="employment-corrective-wide" for="correctiveType">Είδος διόρθωσης</label>' +
            '<div class="employment-corrective-select employment-corrective-wide"><span aria-hidden="true"></span>' +
            '<select id="correctiveType" class="form-select"><option value="RECALCULATE_DERIVED_RESULTS">Παράγωγα αποτελέσματα με αμετάβλητες κάρτες</option><option value="REPLACE_HISTORICAL_CARD_INTERVALS">Διόρθωση ιστορικών διαστημάτων</option></select></div>' +
            '<label class="employment-corrective-wide" for="correctiveEmployee">Εργαζόμενος</label>' +
            '<div class="employment-corrective-select employment-corrective-wide"><span aria-hidden="true"></span>' +
            '<select id="correctiveEmployee" class="form-select"><option value="">' +
            (employeeOptions ? 'Επιλέξτε εργαζόμενο' : 'Δεν υπάρχουν φορτωμένοι εργαζόμενοι') + '</option>' + employeeOptions + '</select></div>' +
            (!employeeOptions ? '<p class="employment-corrective-wide mb-0">Επιστρέψτε στην κύρια φόρμα και επιλέξτε εργαζόμενο ή φορτώστε αποτελέσματα για την περίοδο.</p>' : '') +
            '<div><label for="correctiveDate">Από ημερομηνία</label>' +
            `<input id="correctiveDate" type="date" class="form-control"${dateBounds} value="${escapeHtml(context.from)}"></div>` +
            '<div id="correctiveDateEndField"><label for="correctiveDateEnd">Έως ημερομηνία (προαιρετικά)</label>' +
            `<input id="correctiveDateEnd" type="date" class="form-control"${dateBounds} value="${escapeHtml(context.to)}"></div>` +
            '<div id="correctiveStartField" hidden><label for="correctiveStart">Διορθωμένη είσοδος</label>' +
            '<input id="correctiveStart" type="time" class="form-control" hidden></div>' +
            '<div id="correctiveEndField" hidden><label for="correctiveEnd">Διορθωμένη έξοδος</label>' +
            '<input id="correctiveEnd" type="time" class="form-control" hidden></div>' +
            '<div class="employment-corrective-wide"><label for="correctiveReason">Αιτιολογία</label>' +
            `<textarea id="correctiveReason" class="form-control" rows="3">${escapeHtml(derivedReason)}</textarea></div>` +
            '<div class="employment-corrective-wide"><label class="employment-corrective-check" for="correctiveSubmission">' +
            '<input id="correctiveSubmission" type="checkbox" class="form-check-input" aria-describedby="correctiveSubmissionHelp">' +
            '<span>Απαιτείται νέα υποβολή στην ΕΡΓΑΝΗ</span></label>' +
            '<p class="small mb-0" id="correctiveSubmissionHelp">Επιλέγεται μόνο όταν η διόρθωση συνεπάγεται υποχρέωση τροποποίησης ήδη υποβληθέντων στοιχείων στην ΕΡΓΑΝΗ. ' +
            'Η μη επιλογή δεν πιστοποιεί απουσία υποχρέωσης. Κάθε υποβολή απαιτεί χωριστή προεπισκόπηση και ρητή έγκριση.</p></div></div>',
        didOpen: () => {
            const type = document.getElementById('correctiveType');
            const reason = document.getElementById('correctiveReason');
            for (const select of [type, document.getElementById('correctiveEmployee')]) {
                const showSelection = () => { select.previousElementSibling.textContent = select.selectedOptions[0]?.textContent || ''; };
                select.addEventListener('change', showSelection);
                showSelection();
            }
            const reasonsByType = new Map([[derivedType, derivedReason]]);
            let previousType = type.value;
            type.addEventListener('change', () => {
                const derived = type.value === derivedType;
                for (const id of ['correctiveStart', 'correctiveEnd', 'correctiveDateEnd']) {
                    const hidden = id === 'correctiveDateEnd' ? !derived : derived;
                    document.getElementById(id).hidden = hidden;
                    document.getElementById(id + 'Field').hidden = hidden;
                }
                reasonsByType.set(previousType, reason.value);
                previousType = type.value;
                reason.value = reasonsByType.get(previousType) ?? '';
            });
        },
        showCancelButton: true,
        confirmButtonText: 'Προεπισκόπηση αποτελεσμάτων', cancelButtonText: 'Ακύρωση',
        preConfirm: () => {
            const employee = String(document.getElementById('correctiveEmployee')?.value || '').trim();
            const date = String(document.getElementById('correctiveDate')?.value || '');
            const type = document.getElementById('correctiveType')?.value;
            const dateEnd = type === derivedType ? String(document.getElementById('correctiveDateEnd')?.value || '') : '';
            const start = String(document.getElementById('correctiveStart')?.value || '');
            const end = String(document.getElementById('correctiveEnd')?.value || '');
            const reason = String(document.getElementById('correctiveReason')?.value || '').trim();
            if (!employee || !date || (type !== derivedType && (!start || !end)) || !reason) {
                Swal.showValidationMessage('Η προεπισκόπηση σταμάτησε επειδή λείπουν στοιχεία. 1. Επιλέξτε εργαζόμενο και ημερομηνία. 2. Συμπληρώστε αιτιολογία και, για διόρθωση καρτών, τις ώρες. Δεν αποθηκεύτηκε καμία αλλαγή.');
                return false;
            }
            const outsidePeriod = value => Boolean(value && (limit.period_start && value < limit.period_start || limit.period_end && value > limit.period_end));
            if (outsidePeriod(date) || outsidePeriod(dateEnd) || dateEnd && (dateEnd < date ||
                (Date.parse(dateEnd) - Date.parse(date)) / 86400000 > 99)) {
                Swal.showValidationMessage('Η προεπισκόπηση σταμάτησε επειδή το διάστημα δεν είναι έγκυρο. 1. Επιλέξτε ημερομηνίες εντός της περιόδου. 2. Ελέγξτε ότι το Έως δεν προηγείται του Από και το διάστημα δεν υπερβαίνει τις εκατό ημέρες. Δεν αποθηκεύτηκε καμία αλλαγή.');
                return false;
            }
            return { employee, date, dateEnd, start, end, reason, type,
                requiresNewSubmission: document.getElementById('correctiveSubmission')?.checked === true };
        }
    });
    if (!result.isConfirmed) return;
    const command = result.value;
    const dates=[command.date];
    if(command.type === 'RECALCULATE_DERIVED_RESULTS' && command.dateEnd) {
        const cursor=new Date(command.date+'T00:00:00Z');
        while(cursor.toISOString().slice(0,10)<command.dateEnd){cursor.setUTCDate(cursor.getUTCDate()+1);dates.push(cursor.toISOString().slice(0,10));}
    }
    const requestBody = { ypokatasthma: currentCorrectiveBranch(), case_id: state.corrective_case.case_id,
        reason: command.reason, request_id: `corrective-calculate-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        requires_new_submission: command.requiresNewSubmission,
        corrections: dates.map(date=>({ type: command.type, employee_kodikos: command.employee, date,
            ...(command.type === 'RECALCULATE_DERIVED_RESULTS' ? {} : {intervals:[{start:command.start,end:command.end}]}) })) };
    const send = async body => fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/period-control/corrective/calculate', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify(body)
    });
    let response, payload;
    {
        response = await send({...requestBody,preview_only:true}); payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.message || 'Η προεπισκόπηση της διόρθωσης σταμάτησε.');
        if (payload.policy_required) {
            const supplement = await requestCorrectiveHistoricalPolicy(payload);
            if (!supplement) return;
            requestBody.historical_policy_supplement = supplement;
            response = await send({...requestBody, preview_only:true}); payload = await response.json();
            if (!response.ok || !payload.success || payload.policy_required) throw new Error(payload.message || 'Η ιστορική συμπλήρωση δεν επιβεβαιώθηκε. 1. Ελέγξτε την τεκμηρίωση. 2. Εκτελέστε νέα προεπισκόπηση. Δεν αποθηκεύτηκε καμία αλλαγή.');
        }
        const partial = payload.result_status === 'PARTIAL' || payload.can_approve === false;
        const approval = await employmentReviewSwal({title: partial ? 'Μερική προεπισκόπηση — εκκρεμής εβδομάδα' : 'ΠΡΙΝ / ΜΕΤΑ — διορθωμένα αποτελέσματα',
            customClass:{popup:'employment-corrective-popup employment-corrective-comparison-popup'},
            html:buildCorrectiveDerivedPreviewHtml(payload), showCancelButton:true,focusCancel:true,
            showConfirmButton: !partial,
            confirmButtonText:'Έγκριση και αποθήκευση διορθωμένου αποτελέσματος',cancelButtonText: partial ? 'Κλείσιμο' : 'Ακύρωση'});
        if(partial || !approval.isConfirmed)return;
        response=await send({...requestBody,confirmed:true,preview_fingerprint:payload.preview_fingerprint});
    }
    payload=await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Ο διορθωτικός υπολογισμός απέτυχε.');
    await loadResults();
    await employmentReviewSwal({ icon: 'success', title: 'Αποθηκεύτηκε το διορθωμένο αποτέλεσμα', text: payload.message });
}

async function postCorrectivePayroll() {
    throw new Error('Η οικονομική καταχώριση δεν είναι διαθέσιμη από τις διορθωμένες Απασχολήσεις. ' +
        '1. Ελέγξτε τις καταγεγραμμένες εκκρεμότητες. 2. Περιμένετε την ενεργοποίηση του πιστοποιημένου Υπολογισμού Μισθοδοσίας. ' +
        'Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: CORRECTIVE_ECONOMIC_DEFERRED_TO_PAYROLL.');
}

async function supplementEmploymentPeriod() {
    const input = await employmentReviewSwal({
        title: 'Συμπλήρωση οριστικοποιημένων Απασχολήσεων',
        html: '<div class="text-start"><label for="employmentSupplementCode" class="form-label">Κωδικός εργαζομένου</label>' +
            '<input id="employmentSupplementCode" class="form-control mb-3" maxlength="20">' +
            '<label for="employmentSupplementReason" class="form-label">Αιτιολογία</label>' +
            '<textarea id="employmentSupplementReason" class="form-control" rows="3" maxlength="2000"></textarea></div>',
        showCancelButton: true, confirmButtonText: 'Προεπισκόπηση συμπλήρωσης', cancelButtonText: 'Ακύρωση',
        preConfirm: () => {
            const employee_kodikos = document.getElementById('employmentSupplementCode').value.trim();
            const reason = document.getElementById('employmentSupplementReason').value.trim();
            if (!employee_kodikos || !reason) {
                Swal.showValidationMessage('Συμπληρώστε κωδικό εργαζομένου και αιτιολογία.');
                return false;
            }
            return { employee_kodikos, reason };
        }
    });
    if (!input.isConfirmed) return;
    const branch = currentCorrectiveBranch();
    const send = async fields => {
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/period-control/corrective/supplement', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ ypokatasthma: branch, ...input.value, ...fields })
        });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.message || 'Η συμπλήρωση δεν επιβεβαιώθηκε.');
        return payload;
    };
    const preview = await send({});
    const approval = await employmentReviewSwal({
        title: 'Έγκριση συμπλήρωσης Απασχολήσεων',
        html: `<p>Εργαζόμενος ${escapeHtml(preview.employee_code)} · ${Number(preview.approved_days)} επαληθευμένες ημέρες.
            Εργαζόμενοι ${Number(preview.employees_before)} → ${Number(preview.employees_after)}.</p>
            <div class="table-responsive" style="max-block-size:45vh;overflow:auto" tabindex="0"
                aria-label="Επαληθευμένες ημέρες"><table class="table table-sm mb-0" style="min-inline-size:25rem;font-size:.85rem">
                <thead class="sticky-top bg-body"><tr><th>Ημερομηνία</th><th>Κατηγορία</th><th>Προδηλωμένες</th>
                    <th>Πραγματικές</th><th>Πληρωτέες</th></tr></thead><tbody>
                ${preview.rows.map(row => `<tr>${[row.date, row.category, row.declared, row.actual, row.payable]
                    .map(value => `<td>${escapeHtml(value ?? '—')}</td>`).join('')}</tr>`).join('')}
                </tbody></table></div>`,
        icon: 'warning', showCancelButton: true, cancelButtonText: 'Ακύρωση',
        confirmButtonText: 'Έγκριση και αποθήκευση συμπλήρωσης'
    });
    if (!approval.isConfirmed) return;
    await send({ approved: true, preview_fingerprint: preview.preview_fingerprint });
    await loadResults();
    await loadEmploymentPeriodControl(branch);
    await employmentReviewSwal({ icon: 'success', title: 'Αποθηκεύτηκε η συμπλήρωση των Απασχολήσεων' });
}

async function closeCorrectivePayroll() {
    const state = currentEmploymentPeriodControl;
    const confirmation = await employmentReviewSwal({ title: 'Ολοκλήρωση διορθωμένων Απασχολήσεων', input: 'textarea',
        customClass: { popup: 'wto-revision-swal wto-revision-reason' },
        inputLabel: 'Αιτιολογία', showCancelButton: true,
        inputValue: 'Ολοκλήρωση της διορθωτικής διαδικασίας Απασχολήσεων μετά την επαλήθευση και έγκριση των διορθωμένων αποτελεσμάτων, με διατήρηση του αρχικού οριστικοποιημένου αποτελέσματος και των τυχόν εκκρεμοτήτων οικονομικής εκκαθάρισης ή διορθωτικής υποβολής στην ΕΡΓΑΝΗ.',
        confirmButtonText: 'Επιβεβαίωση ολοκλήρωσης', cancelButtonText: 'Ακύρωση',
        inputValidator: value => String(value || '').trim() ? undefined :
            'Η ολοκλήρωση χρειάζεται αιτιολογία. 1. Συμπληρώστε την αιτιολογία. 2. Επιβεβαιώστε την ολοκλήρωση. Δεν αποθηκεύτηκε αλλαγή.' });
    if (!confirmation.isConfirmed) return;
    const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/period-control/corrective/close', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ ypokatasthma: currentCorrectiveBranch(), case_id: state?.corrective_case?.case_id,
            reason: String(confirmation.value || '').trim() })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Η ολοκλήρωση δεν επιβεβαιώθηκε. 1. Ανανεώστε την κατάσταση της υπόθεσης. 2. Επαναλάβετε μόνο αν παραμένει ενεργή. Η αποθήκευση δεν έχει επιβεβαιωθεί.');
    await loadEmploymentPeriodControl(currentCorrectiveBranch());
    await employmentReviewSwal({ icon: 'success', title: 'Διορθωμένες Απασχολήσεις', text: payload.message });
}

async function runEmploymentPeriodLifecycleAction(kind) {
    const corrective = kind === 'corrective';
    const historicalReconstruction =
        currentEmploymentPeriodControl?.historical_reconstruction || {};
    const historicalFinalize = !corrective &&
        currentEmploymentPeriodControl?.past_deadline === true &&
        historicalReconstruction.status === 'COMPLETED' &&
        Number(historicalReconstruction.version || 0) >= 1;
    const confirmation = await employmentReviewSwal({ icon: 'warning',
        title: corrective ? 'Άνοιγμα διορθωτικής μισθοδοσίας' : 'Οριστικοποίηση περιόδου',
        text: corrective ? 'Το αρχικό οριστικοποιημένο αποτέλεσμα θα παραμείνει αμετάβλητο.' :
            'Θα δημιουργηθεί παγωμένο ιστορικό αποτέλεσμα που δεν ανακατασκευάζεται από μελλοντικές πολιτικές.',
        input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
        ...(corrective ? {
            inputValue: 'Επανυπολογισμός μισθολογικών αποτελεσμάτων λόγω μεταβολής ή αποκατάστασης των ιστορικών στοιχείων απασχόλησης ή διόρθωσης δεδομένων της περιόδου, με διατήρηση του αρχικού οριστικοποιημένου αποτελέσματος.',
            customClass: { popup: 'employment-corrective-popup' }
        } : {
            inputValue: historicalFinalize
                ? 'Ολοκλήρωση ελέγχου και οριστικοποίηση ανακατασκευασμένης εκπρόθεσμης περιόδου'
                : 'Ολοκλήρωση ελέγχου και οριστικοποίηση περιόδου',
            customClass: { confirmButton: 'employment-period-finalize-confirm-button' }
        }),
        confirmButtonText: corrective ? 'Άνοιγμα διορθωτικής μισθοδοσίας' : 'Οριστικοποίηση περιόδου',
        cancelButtonText: 'Ακύρωση', inputValidator: (value) => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' });
    if (!confirmation.isConfirmed) return;
    const branch = getActiveEmploymentReviewScope().ypokatasthma;
    const suffix = corrective ? 'corrective/open' : 'finalize';
    const response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/period-control/${suffix}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ ypokatasthma: branch, reason: String(confirmation.value || '').trim(),
            request_id: `period-${kind}-${Date.now()}-${Math.random().toString(16).slice(2)}` })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Η ενέργεια απέτυχε.');
    if (corrective) await loadEmploymentPeriodControl(branch);
    await employmentReviewSwal({ icon: 'success', title: corrective ? 'Διορθωτική μισθοδοσία σε εξέλιξη' : 'Οριστικοποιημένη περίοδος', text: payload.message });
    if (!corrective) await loadResults();
}

async function submitFinalWTODayilyA() {
    const state = currentEmploymentPeriodControl;
    const summary = state?.final_submission_summary || {};
    const defaultReason = 'Υποβολή απολογιστικού πίνακα μετά από την οριστικοποίηση της περιόδου';
    const confirmation = await employmentReviewSwal({ icon: 'warning',
        title: 'Οριστική υποβολή στο ΕΡΓΑΝΗ',
        html: `<div class="text-start"><div><strong>Περίοδος:</strong> ${escapeHtml(summary.period_start || '')} – ${escapeHtml(summary.period_end || '')}</div>` +
            `<div><strong>Παράρτημα:</strong> ${escapeHtml(summary.branch || '')}</div>` +
            `<div><strong>Εργαζόμενοι:</strong> ${Number(summary.employees_count) || 0}</div>` +
            `<div><strong>Ημερήσιες εγγραφές:</strong> ${Number(summary.employee_days_count) || 0}</div>` +
            '<div class="alert alert-danger mt-3 mb-0">Πρόκειται για ΟΡΙΣΤΙΚΗ υποβολή Απολογιστικού Πίνακα Ωραρίων.</div>' +
            '<div class="final-wto-reason-row mt-3">' +
            '<label class="form-label mb-0" for="finalWtoReason">Αιτιολογία</label>' +
            `<textarea id="finalWtoReason" class="swal2-textarea" required>${escapeHtml(defaultReason)}</textarea>` +
            '</div></div>',
        showCancelButton: true, confirmButtonText: 'Οριστική υποβολή', cancelButtonText: 'Ακύρωση',
        preConfirm: () => { const reason = String(document.getElementById('finalWtoReason')?.value || '').trim();
            if (!reason) { Swal.showValidationMessage('Η αιτιολογία είναι υποχρεωτική.'); return false; }
            return reason; }
    });
    if (!confirmation.isConfirmed) return;
    const branch = currentCorrectiveBranch();
    const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/period-control/submission/final', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ ypokatasthma: branch, reason: confirmation.value,
            request_id: `wtodailya-final-${Date.now()}-${Math.random().toString(16).slice(2)}` })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) {
        const result = await employmentReviewSwal({ icon: 'error', title: 'Η τελική υποβολή δεν ολοκληρώθηκε',
            text: (payload.message || 'Η αποστολή δεν επιβεβαιώθηκε.') +
                ' 1. Ελέγξτε την προηγούμενη απόπειρα πριν από νέα αποστολή. 2. Ανοίξτε τη διορθωτική προεπισκόπηση για έλεγχο των ωρών. Δεν δημιουργήθηκε διορθωτική έκδοση και δεν θα γίνει αυτόματη επανυποβολή.',
            showCancelButton: true, confirmButtonText: 'Προβολή JSON και διόρθωση διαστημάτων', cancelButtonText: 'Κλείσιμο' });
        if (result.isConfirmed) await window.WtoDailySubmissionRevisionUi.open({ scope: getActiveEmploymentReviewScope(),
            getScope: getActiveEmploymentReviewScope, csrfToken, showDialog: employmentReviewSwal, failure: payload });
        return;
    }
    try {
        await loadEmploymentPeriodControl(branch);
    } catch (error) {
        console.error('[WTODailyA] Η υποβολή ολοκληρώθηκε, αλλά η ανανέωση της περιόδου απέτυχε.', error);
    }
    await window.ErganiRestSubmissionUi.presentSubmissionResultSafely({
        ...payload,
        processDescription: 'Οργάνωση Χρόνου Εργασίας - Απολογιστικός Πίνακας Ωραρίων',
        pdfViewerVariant: 'compact-portrait'
    }, { showDialog: employmentReviewSwal });
}

async function loadEmploymentPeriodControl(ypokatasthma, { render = true } = {}) {
    const scope = getActiveEmploymentReviewScope();
    const requestedBranch = String(ypokatasthma || '').trim();
    if (requestedBranch && requestedBranch !== scope.ypokatasthma) {
        throw new Error('Το παράρτημα της ενέργειας δεν αντιστοιχεί στην ενεργή προβολή ελέγχου.');
    }
    const response = await fetch(`/api/prodhlomena-oraria/review/period-control/current?ypokatasthma=${encodeURIComponent(scope.ypokatasthma)}`, {
        headers: { Accept: 'application/json', 'CSRF-Token': csrfToken }
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Δεν ήταν δυνατή η ανάκτηση της κατάστασης περιόδου.');
    if (render) renderEmploymentPeriodControl(payload);
    return payload;
}

async function transitionEmploymentPeriod(action) {
    const unlocking = action === 'unlock';
    const historicalLock = !unlocking &&
        currentEmploymentPeriodControl?.effective_mode === 'HISTORICAL_RECONSTRUCTED';
    const confirmation = await employmentReviewSwal({
        icon: 'warning',
        title: unlocking ? 'Ξεκλείδωμα περιόδου' : 'Κλείδωμα περιόδου',
        text: unlocking
            ? 'Η ενέργεια αφορά ολόκληρη την περίοδο και δεν ξεκλειδώνει χειροκίνητα κλειδωμένες ημερήσιες εγγραφές.'
            : 'Μετά το κλείδωμα δεν επιτρέπονται κανονικές μεταβολές στην περίοδο.',
        input: 'textarea',
        inputValue: unlocking
            ? ''
            : historicalLock
                ? 'Ολοκλήρωση ελέγχου και κλείδωμα ανακατασκευασμένης εκπρόθεσμης περιόδου'
                : 'Ολοκλήρωση ελέγχου και κλείδωμα περιόδου',
        inputLabel: 'Αιτιολογία',
        inputPlaceholder: 'Συμπληρώστε υποχρεωτική αιτιολογία',
        showCancelButton: true,
        customClass: {
            confirmButton: unlocking
                ? 'employment-period-unlock-confirm-button'
                : 'employment-period-lock-confirm-button'
        },
        confirmButtonText: unlocking ? 'Ξεκλείδωμα περιόδου' : 'Κλείδωμα περιόδου',
        cancelButtonText: 'Ακύρωση',
        inputValidator: (value) => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.'
    });
    if (!confirmation.isConfirmed) return;
    const branch = getActiveEmploymentReviewScope().ypokatasthma;
    const response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/period-control/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({
            ypokatasthma: branch,
            reason: String(confirmation.value || '').trim(),
            request_id: `period-${action}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            expected_version: Number(currentEmploymentPeriodControl?.version || 0)
        })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Η μεταβολή κατάστασης περιόδου απέτυχε.');
    await employmentReviewSwal({ icon: 'success', title: 'Κατάσταση περιόδου', text: payload.message });
    await loadResults();
}

function stage1DateKey(value) {
    const text = String(value || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function formatStage1DateKey(value) {
    const key = stage1DateKey(value);
    if (!key) return '';
    const [year, month, day] = key.split('-');
    return `${day}/${month}/${year}`;
}

function isFullCalendarMonthRange(startValue, endValue) {
    const startKey = stage1DateKey(startValue);
    const endKey = stage1DateKey(endValue);
    if (!startKey || !endKey || startKey.slice(0, 7) !== endKey.slice(0, 7) ||
        !startKey.endsWith('-01')) return false;
    const [year, month] = startKey.split('-').map(Number);
    return endKey === new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function enumerateStage1DateKeys(startKey, endKey) {
    if (!startKey || !endKey || startKey > endKey) return [];
    const dates = [];
    for (let date = new Date(`${startKey}T00:00:00.000Z`);
        stage1DateKey(date.toISOString()) <= endKey; date.setUTCDate(date.getUTCDate() + 1)) {
        dates.push(date.toISOString().slice(0, 10));
    }
    return dates;
}

function fullMonthBoundaryRanges(startValue, endValue) {
    const startKey = stage1DateKey(startValue);
    const endKey = stage1DateKey(endValue);
    if (!isFullCalendarMonthRange(startKey, endKey)) return null;
    const start = new Date(`${startKey}T00:00:00.000Z`);
    const end = new Date(`${endKey}T00:00:00.000Z`);
    const monday = new Date(start);
    monday.setUTCDate(monday.getUTCDate() + (monday.getUTCDay() === 0
        ? -6 : 1 - monday.getUTCDay()));
    const sunday = new Date(end);
    sunday.setUTCDate(sunday.getUTCDate() + (sunday.getUTCDay() === 0
        ? 0 : 7 - sunday.getUTCDay()));
    const previousEnd = new Date(start); previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
    const nextStart = new Date(end); nextStart.setUTCDate(nextStart.getUTCDate() + 1);
    return {
        previous: enumerateStage1DateKeys(monday.toISOString().slice(0, 10),
            previousEnd.toISOString().slice(0, 10)),
        next: enumerateStage1DateKeys(nextStart.toISOString().slice(0, 10),
            sunday.toISOString().slice(0, 10))
    };
}

let currentEmploymentReviewBoundaryContextPreflight = null;
let currentEmploymentReviewBoundaryContextDialogHtml = '';

let currentBoundaryInfoSearchResult = 0;
let lastAutoOpenedBoundaryInfoSearchResult = 0;

function beginBoundaryInfoSearchResult() {
    currentBoundaryInfoSearchResult += 1;
    currentEmploymentReviewBoundaryContextDialogHtml = '';
    const button = document.getElementById('employmentReviewBoundaryContextButton');
    button?.classList.add('d-none');
    if (button) button.onclick = null;
}

function autoOpenBoundaryInfoForSearchResult() {
    // Informational dialogs open only after an explicit user action.
    return Promise.resolve();
}

function renderEmploymentReviewPendingNotice() {
    const message = document.getElementById('employmentPeriodControlMessage');
    if (!message) return;
    const state = currentEmploymentPeriodControl;
    if (state?.pending_result_certification) return;
    const submitted = state?.submission_status === 'SUCCESS' && Boolean(String(state?.submission_protocol || '').trim());
    const validation = submitted ? null : state?.final_submission_summary?.validation_error;
    const boundaryHtml = submitted ? '' : currentEmploymentReviewBoundaryContextDialogHtml;
    const pending = state?.final_submission_summary?.deferred_boundary_readiness?.pending || [];
    const groups = new Map();
    for (const item of pending) {
        const key = `${item.week_start || ''}|${item.week_end || ''}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
    }
    const pendingHtml = [...groups.values()].map(items => `<section class="mb-3"><h6>Εβδομάδα ${escapeHtml(formatStage1DateKey(items[0].week_start))}–${escapeHtml(formatStage1DateKey(items[0].week_end))}</h6>${items.map(item => `<p>${escapeHtml(item.message)}</p>`).join('')}</section>`).join('');
    const detail = pendingHtml || (validation ? `<p>${escapeHtml(validation.message || '')}</p>` : '');
    if (submitted) {
        message.replaceChildren(); message.classList.add('d-none'); return;
    }
    if (!validation && !boundaryHtml) return;
    message.replaceChildren();
    const summary = document.createElement('span');
    summary.textContent = validation
        ? 'Υπάρχουν εκκρεμότητες πριν από την οριστικοποίηση ή την υποβολή. Δεν αποθηκεύτηκε καμία αλλαγή.'
        : 'Οι οριακές εβδομάδες εξετάζονται στην περίοδο που περιλαμβάνει την Κυριακή τους.';
    Object.assign(summary.style, { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: '2', overflow: 'hidden', fontSize: '0.875rem' });
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm employment-review-action-btn employment-review-action-secondary';
    button.textContent = 'Προβολή εκκρεμοτήτων';
    button.onclick = () => showEmploymentReviewBoundaryContextDialog(detail + boundaryHtml);
    message.append(summary, button);
    message.classList.remove('d-none');
}

function compactStage1DateRange(dates = []) {
    if (!dates.length) return '';
    const first = formatStage1DateKey(dates[0]);
    const last = formatStage1DateKey(dates.at(-1));
    return first === last ? first : `${first}–${last}`;
}

function compactBoundaryCoverageDateRange(dates = []) {
    if (!dates.length) return '';
    const firstKey = stage1DateKey(dates[0]);
    const lastKey = stage1DateKey(dates.at(-1));
    if (!firstKey || !lastKey) return compactStage1DateRange(dates);
    if (firstKey === lastKey) return formatStage1DateKey(firstKey);
    if (firstKey.slice(0, 7) === lastKey.slice(0, 7)) {
        return `${firstKey.slice(8, 10)}–${formatStage1DateKey(lastKey)}`;
    }
    return compactStage1DateRange(dates);
}

function boundaryCoverageStatusLabel(status) {
    return {
        CARD_DATA_FOUND: 'Εντοπίστηκαν δεδομένα Ψηφιακών Καρτών',
        NO_CARD_DATA_FOUND: 'Δεν εντοπίστηκαν δεδομένα Ψηφιακών Καρτών',
        NOT_REQUIRED: 'Δεν απαιτείται'
    }[status] || 'Άγνωστη κατάσταση';
}

async function mountDeferredRepoChoices(container = Swal.getHtmlContainer()) {
    if (!container) return;
    for (const trigger of container.querySelectorAll('[data-deferred-repo-resolve]')) {
        const deferredWeekId = trigger.dataset.deferredRepoResolve;
        const host = document.createElement('div');
        host.className = 'text-start';
        host.style.minWidth = '15rem';
        host.style.maxWidth = '100%';
        host.textContent = 'Φόρτωση διαθέσιμων ημερών…';
        trigger.replaceWith(host);
        const period = currentReviewOwnershipPeriod();
        const branch = String(period?.branch || getHrSelectedBranch() || '');
        const params = new URLSearchParams({ deferred_week_id: deferredWeekId, ypokatasthma: branch });
        const readPreview = async () => {
            const response = await fetch(`/api/prodhlomena-oraria/review/deferred-cross-period/preview?${params}`, {
                headers: { Accept: 'application/json' }, credentials: 'same-origin', skipLoader: true });
            const value = await response.json();
            if (!response.ok || !value.success) throw new Error(
                `Η φόρτωση των ημερών σταμάτησε. ${value.message || 'Δεν επιβεβαιώθηκε ότι επιτρέπεται η μεταφορά.'} ` +
                '1. Ελέγξτε την κατάσταση της επιλεγμένης περιόδου. 2. Ολοκληρώστε την προβλεπόμενη διαδικασία ενεργοποίησης ή ανακατασκευής της περιόδου, εφόσον απαιτείται, και εκτελέστε ξανά Αναζήτηση. Δεν αποθηκεύτηκε καμία αλλαγή.' +
                (value.code ? ` Κωδικός αναφοράς: ${value.code}.` : ''));
            return value;
        };
        try {
            const value = await readPreview();
            if (value.requirement_status && value.requirement_status !== 'REQUIRED') {
                host.textContent = value.message || 'Δεν υπάρχει διαθέσιμη μεταφορά ρεπό.';
                continue;
            }
            const sources = value.source_candidates || [];
            const targets = value.target_candidates || [];
            if (!sources.length || !targets.length) {
                host.textContent = 'Δεν βρέθηκε κατάλληλη ημέρα χωρίς εργασία. 1. Ελέγξτε τα ωράρια και τις κάρτες της εβδομάδας. 2. Επιβεβαιώστε ότι η ημέρα δεν έχει οριστική άδεια, ασθένεια ή κλειδωμένο χαρακτηρισμό. Δεν αποθηκεύτηκε καμία αλλαγή.';
                continue;
            }
            const employee = value.employee || {};
            host.innerHTML = `<strong>${escapeHtml(employee.employee_kodikos || '')} ${escapeHtml(employee.employee_name || '')}</strong>`;
            const makeSelect = (labelText, items) => {
                const label = document.createElement('label');
                label.className = 'form-label d-block mt-2';
                label.textContent = labelText;
                const select = document.createElement('select');
                select.className = 'form-select form-select-sm';
                select.style.fontSize = '0.875rem';
                select.style.setProperty('min-height', '38px', 'important');
                select.style.setProperty('height', 'auto', 'important');
                select.style.setProperty('line-height', '1.5', 'important');
                select.style.setProperty('padding-top', '0.375rem', 'important');
                select.style.setProperty('padding-bottom', '0.375rem', 'important');
                if (items.length > 1) select.add(new Option('Επιλέξτε ημέρα', ''));
                for (const item of items) select.add(new Option(formatStage1DateKey(item.hmeromhnia), item.prodhlomena_oraria_id));
                label.append(select); host.append(label);
                return select;
            };
            const source = makeSelect('Ημέρα ρεπό κατά την οποία εργάστηκε', sources);
            const target = makeSelect('Διαθέσιμη ημέρα μεταφοράς ρεπό', targets);
            const status = document.createElement('p');
            status.className = 'small mt-2'; status.setAttribute('role', 'status');
            const apply = document.createElement('button');
            apply.type = 'button'; apply.textContent = 'Εφαρμογή';
            apply.className = 'btn btn-sm employment-review-action-btn employment-review-action-primary mt-2';
            host.append(apply, status);
            apply.onclick = async () => {
                if (container.dataset.repoApplying === 'true') return;
                if (!source.value || !target.value) {
                    status.textContent = 'Επιλέξτε την ημέρα εργασίας και τη νέα ημέρα ρεπό. Δεν αποθηκεύτηκε καμία αλλαγή.';
                    return;
                }
                container.dataset.repoApplying = 'true'; apply.disabled = true;
                apply.textContent = 'Επεξεργασία…'; apply.setAttribute('aria-busy', 'true');
                let saved = false;
                try {
                    params.set('source_row_id', source.value); params.set('target_row_id', target.value);
                    const selected = await readPreview();
                    if (!selected.preview) { status.textContent = selected.message || 'Οι διαθέσιμες ημέρες άλλαξαν. Επιλέξτε ξανά. Δεν αποθηκεύτηκε καμία αλλαγή.'; return; }
                    const preview = selected.preview;
                    const token = await getPolicyPreviewCsrfToken();
                    const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/deferred-cross-period/resolve', {
                        method: 'POST', credentials: 'same-origin', skipLoader: true,
                        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': token, 'x-csrf-token': token },
                        body: JSON.stringify({ ypokatasthma: branch, deferred_week_id: deferredWeekId,
                            proposal_identity: preview.proposal_identity, resolution_fingerprint: preview.resolution_fingerprint,
                            source_row_id: preview.canonical_snapshot.identity.source_row_id,
                            target_row_id: preview.canonical_snapshot.identity.target_row_id,
                            resolution_reason: 'Μεταφορά ρεπό από τις εκκρεμότητες εβδομάδας',
                            expected_previous_decision_id: selected.current_decision?.decision_id || '',
                            expected_previous_resolution_fingerprint: selected.current_decision?.resolution_fingerprint || '',
                            request_id: `deferred-repo-${Date.now()}-${Math.random().toString(16).slice(2)}` }) });
                    const result = await response.json();
                    if (!response.ok || !result.success || result.resolution_status !== 'RESOLVED') throw new Error(
                        `${result.message || 'Η μεταφορά ρεπό δεν ολοκληρώθηκε.'} ` +
                        '1. Ελέγξτε την κατάσταση της περιόδου και την αιτία που αναφέρεται. 2. Εκτελέστε ξανά Αναζήτηση μετά τη διόρθωσή της. Δεν επιβεβαιώθηκε αποθήκευση της αλλαγής.' +
                        (result.code ? ` Κωδικός αναφοράς: ${result.code}.` : ''));
                    saved = true;
                    if (await loadResults() === false) throw new Error('REFRESH_FAILED');
                    if (Swal.getHtmlContainer() !== container) return;
                    Swal.update({ icon: 'success' });
                    container.innerHTML = currentEmploymentReviewBoundaryContextDialogHtml || '<p>Η μεταφορά ρεπό αποθηκεύτηκε. Δεν υπάρχουν άλλες εκκρεμότητες μεταφοράς ρεπό.</p>';
                    await mountDeferredRepoChoices(container);
                } catch (error) {
                    status.textContent = saved
                        ? 'Η μεταφορά ρεπό αποθηκεύτηκε, αλλά η ανανέωση δεν ολοκληρώθηκε. 1. Κλείστε το παράθυρο. 2. Πατήστε Αναζήτηση για τα ενημερωμένα στοιχεία.'
                        : error.message;
                } finally {
                    delete container.dataset.repoApplying; apply.disabled = false;
                    apply.textContent = 'Εφαρμογή'; apply.removeAttribute('aria-busy');
                }
            };
        } catch (error) { host.textContent = error.message; }
    }
}

function showEmploymentReviewBoundaryContextDialog(html = currentEmploymentReviewBoundaryContextDialogHtml) {
    if (!html) return Promise.resolve();
    return employmentReviewSwal({
        icon: 'info',
        title: 'Εκκρεμότητες ανά εβδομάδα',
        html,
        width: '56rem',
        confirmButtonText: 'Κλείσιμο',
        returnFocus: false,
        customClass: {
            popup: 'employment-review-boundary-popup',
            htmlContainer: 'employment-review-boundary-html-container'
        },
        heightAuto: false,
        didOpen: () => {
            const htmlContainer = Swal.getHtmlContainer();
            if (!htmlContainer) return;
            htmlContainer.style.setProperty('max-height', 'min(24rem, 55dvh)', 'important');
            htmlContainer.style.setProperty('overflow-y', 'auto', 'important');
            htmlContainer.style.setProperty('overflow-x', 'hidden', 'important');
            htmlContainer.style.setProperty('overscroll-behavior', 'contain');
            void mountDeferredRepoChoices(htmlContainer);
        },
        didClose: () => requestAnimationFrame(() => refreshEmploymentReviewStickyLayout())
    });
}

function renderEmploymentReviewBoundaryContextSummary(searchStart, searchEnd) {
    const button = document.getElementById('employmentReviewBoundaryContextButton');
    if (!button) return;
    const period = currentReviewOwnershipPeriod();
    const periodStart = period?.period_start || searchStart;
    const periodEnd = period?.period_end || searchEnd;
    const groups = groupDeferredWeeksForDisplay(
        (currentDeferredRepoPending || currentEmploymentReviewLifecyclePresentation?.deferred_weeks || []).filter(entry => entry.resolution_status === 'REQUIRED' && entry.handoff_from_previous_period === true));
    const ranges = fullMonthBoundaryRanges(periodStart, periodEnd);
    if ((currentEmploymentReviewBoundaryContextPreflight?.disabled === true && !groups.length) || !ranges ||
        (!ranges.previous.length && !ranges.next.length)) {
        currentEmploymentReviewBoundaryContextDialogHtml = '';
        button.classList.add('d-none'); button.onclick = null;
        renderEmploymentPeriodControl(currentEmploymentPeriodControl); return;
    }
    const monthNames = ['Ιανουαρίου', 'Φεβρουαρίου', 'Μαρτίου', 'Απριλίου', 'Μαΐου',
        'Ιουνίου', 'Ιουλίου', 'Αυγούστου', 'Σεπτεμβρίου', 'Οκτωβρίου', 'Νοεμβρίου',
        'Δεκεμβρίου'];
    const monthName = monthNames[Number(stage1DateKey(periodStart).slice(5, 7)) - 1];
    const payloads = [...weeklyHrStage1Payloads.values()];
    const summarize = (dates, sideKey) => {
        const serverSide = currentEmploymentReviewBoundaryContextPreflight?.[sideKey];
        if (serverSide) return { status: serverSide.status,
            affected: Number(serverSide.affected_employee_count || 0),
            excluded: Number(serverSide.excluded_employee_count || 0),
            withEvidence: Number(serverSide.employees_with_card_evidence || 0),
            withoutEvidence: Number(serverSide.employees_without_card_evidence || 0),
            completePairs: Number(serverSide.complete_card_pairs || 0),
            orphanEvidence: Number(serverSide.orphan_unresolved_card_evidence || 0),
            codes: [...(serverSide.affected_employee_codes || [])] };
        const boundarySet = new Set(dates);
        const relevant = new Set();
        const required = new Set();
        const codes = new Set();
        payloads.forEach((payload) => {
            const scope = payload.employment_date_scope ||
                payload.lifecycle_projection?.employment_date_scope || {};
            const weekDates = enumerateStage1DateKeys(payload.scope?.week_start,
                payload.scope?.week_end);
            if (!weekDates.some((date) => boundarySet.has(date))) return;
            const employeeKey = String(payload.scope?.employee_id ||
                payload.scope?.employee_kodikos || '');
            if (!employeeKey) return;
            relevant.add(employeeKey);
            if ((scope.context_only_dates || []).some((date) => boundarySet.has(date))) {
                required.add(employeeKey);
                codes.add(String(payload.scope?.employee_kodikos || employeeKey));
            }
        });
        return { status: required.size ? 'NO_CARD_DATA_FOUND' : 'NOT_REQUIRED',
            affected: required.size, excluded: Math.max(0, relevant.size - required.size),
            withEvidence: 0, withoutEvidence: required.size,
            completePairs: 0, orphanEvidence: 0,
            codes: [...codes].sort((a, b) => a.localeCompare(b, 'el', { numeric: true })) };
    };
    const sides = [
        { label: 'Προηγούμενος μήνας', dates: ranges.previous,
            ...summarize(ranges.previous, 'previous') },
        { label: 'Επόμενος μήνας', dates: ranges.next,
            ...summarize(ranges.next, 'next') }
    ].filter((side) => side.dates.length);
    const requiredSides = sides.filter((side) => side.affected > 0);
    if (!groups.length) {
        currentEmploymentReviewBoundaryContextDialogHtml = '';
        button.classList.add('d-none'); button.onclick = null;
        renderEmploymentPeriodControl(currentEmploymentPeriodControl); return;
    }
    const usedRanges = [...new Set([...requiredSides.map(side => compactStage1DateRange(side.dates)),
        ...groups.map(group => compactStage1DateRange(group.handoff_from_previous_period
            ? group.previous_period_context_dates : group.next_period_context_dates))])].filter(Boolean).join(' και ');
    const previousGroups = groups.filter(group => group.handoff_from_previous_period);
    const nextGroups = groups.filter(group => !group.handoff_from_previous_period);
    currentEmploymentReviewBoundaryContextDialogHtml = `<div class="text-start employment-review-boundary-dialog">
        ${previousGroups.length ? `<h6>Από προηγούμενο μήνα</h6>${renderDeferredWeekGroups(previousGroups)}` : ''}
        ${nextGroups.length ? `<h6 class="mt-3">Προς επόμενο μήνα</h6>${renderDeferredWeekGroups(nextGroups)}` : ''}
        <div class="small mt-2">Οι ημέρες άλλου μήνα εμφανίζονται μόνο για τον εβδομαδιαίο έλεγχο.</div></div>`;
    button.classList.remove('d-none');
    const details = button.parentElement.querySelector('template[data-review-guidance-details]');
    if (details) details.innerHTML = currentEmploymentReviewBoundaryContextDialogHtml;
    button.onclick = null;
    renderEmploymentReviewPendingNotice();
}

function currentReviewOwnershipPeriod() {
    const state = typeof currentEmploymentPeriodControl === 'undefined' ? null : currentEmploymentPeriodControl;
    return [state?.scope, state?.final_submission_summary]
        .find(scope => scope?.period_start && scope?.period_end) || null;
}

function isCurrentPeriodReviewDate(row, payload = null) {
    const date = stage1DateKey(row?.hmeromhnia);
    const authoritativeDates = payload?.employment_date_scope?.authoritative_date_set;
    if (Array.isArray(authoritativeDates)) return authoritativeDates.includes(date);
    const period = currentReviewOwnershipPeriod();
    return Boolean(date && period && date >= stage1DateKey(period.period_start) &&
        date <= stage1DateKey(period.period_end));
}

function naturalWeekScopeForRow(row, searchStart = '', searchEnd = '') {
    const date = new Date(row?.hmeromhnia);
    if (Number.isNaN(date.getTime()) || !row?.employee_id) return null;
    const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() + (monday.getUTCDay() === 0 ? -6 : 1 - monday.getUTCDay()));
    const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate() + 6);
    const weekStart = monday.toISOString().slice(0, 10);
    const weekEnd = sunday.toISOString().slice(0, 10);
    const rangeStart = stage1DateKey(searchStart);
    const rangeEnd = stage1DateKey(searchEnd);
    if (!rangeStart || !rangeEnd || weekEnd < rangeStart || weekStart > rangeEnd) return null;
    const period = currentReviewOwnershipPeriod();
    if (!period) return null;
    const crossesBoundary = weekStart < stage1DateKey(period.period_start) ||
        weekEnd > stage1DateKey(period.period_end);
    return { ypokatasthma: row.ypokatasthma, employee_id: String(row.employee_id),
        employee_kodikos: row.kodikos, week_start: monday.toISOString().slice(0, 10),
        week_end: sunday.toISOString().slice(0, 10),
        ...(crossesBoundary ? { period_start: stage1DateKey(period.period_start),
            period_end: stage1DateKey(period.period_end) } : {}) };
}

function weeklyHrStage1Key(scope) {
    return [scope.ypokatasthma, scope.employee_id, scope.week_start].join('|');
}

function canonicalLifecyclePayloadKey(payload) {
    const scope = payload?.scope || {};
    const branch = String(scope.ypokatasthma || '').trim();
    const employeeId = String(scope.employee_id || '').trim();
    const employeeCode = String(scope.employee_kodikos || '').trim();
    return [branch ? branch.padStart(4, '0') : '',
        employeeId ? `ID:${employeeId}` : `CODE:${employeeCode}`,
        String(scope.week_start || '').slice(0, 10),
        String(scope.week_end || '').slice(0, 10)].join('|');
}

function isWeeklyHrStage1RelevantRow(row) {
    return String(row?.kathgoria_adeias_apologistika || '').trim() !== '' ||
        row?.adeia_apologistika === true || row?.astheneia_apologistika === true ||
        row?.apousia_apologistika === true;
}

function buildWeeklyHrStage1Scopes(
    rows = [],
    searchStart = '',
    searchEnd = '',
    lifecyclePayloads = [],
    stage4Rows = []
) {
    const relevantEmployees = new Set(rows.filter(isWeeklyHrStage1RelevantRow)
        .map((row) => String(row?.employee_id || '')).filter(Boolean));
    const scopes = new Map();
    rows.filter((row) => relevantEmployees.has(String(row?.employee_id || '')))
        .forEach((row) => {
            const scope = naturalWeekScopeForRow(row, searchStart, searchEnd);
            if (scope) scopes.set(weeklyHrStage1Key(scope), scope);
        });
    const unresolvedStage1Statuses = new Set(['BLOCKED', 'OPEN', 'STALE']);
    (Array.isArray(lifecyclePayloads) ? lifecyclePayloads : []).forEach((payload) => {
        const lifecycleScope = payload?.scope || {};
        const status = payload?.lifecycle_projection?.stages?.stage1?.business_status;
        if (!unresolvedStage1Statuses.has(status)) return;
        const employeeKodikos = String(lifecycleScope.employee_kodikos || '').trim();
        const weekStart = stage1DateKey(lifecycleScope.week_start);
        const matchingRow = rows.find((row) =>
            String(row?.kodikos || '').trim() === employeeKodikos &&
            naturalWeekScopeForRow(row, searchStart, searchEnd)?.week_start === weekStart
        );
        const scope = matchingRow
            ? naturalWeekScopeForRow(matchingRow, searchStart, searchEnd)
            : null;
        if (scope) scopes.set(weeklyHrStage1Key(scope), scope);
    });
    (Array.isArray(stage4Rows) ? stage4Rows : [])
        .filter((item) => stage1DateKey(item?.seventh_day_date))
        .forEach((item) => {
            const employeeKodikos = String(item.kodikos || item.employee_kodikos || '').trim();
            const weekStart = stage1DateKey(item.week_apo || item.weekStart);
            const matchingRow = rows.find((row) =>
                String(row?.kodikos || row?.employee_kodikos || '').trim() === employeeKodikos &&
                naturalWeekScopeForRow(row, searchStart, searchEnd)?.week_start === weekStart
            );
            const scope = matchingRow
                ? naturalWeekScopeForRow(matchingRow, searchStart, searchEnd) : null;
            if (scope) scopes.set(weeklyHrStage1Key(scope), scope);
        });
    return scopes;
}

async function fetchWeeklyHrStage1(scope) {
    const params = new URLSearchParams(scope);
    const response = await fetch(`/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1?${params}`, {
        headers: { 'CSRF-Token': csrfToken }
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Αποτυχία φόρτωσης Stage 1.');
    return payload;
}

async function fetchWeeklyHrStage1Bulk(scopes, options = {}) {
    const response = await fetch('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ scopes, ypokatasthma: options.ypokatasthma ||
            scopes[0]?.ypokatasthma || '' })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) throw new Error(payload.message ||
        'Αποτυχία μαζικής φόρτωσης Stage 1.');
    return payload.payloads || [];
}

function stage1ClassificationForRow(row = {}) {
    if (row.adeia_apologistika === true &&
        String(row.kathgoria_adeias_apologistika || '') !== 'POSSIBLE_LEAVE') return 'LEAVE';
    if (row.astheneia_apologistika === true) return 'SICKNESS';
    if (row.apousia_apologistika === true) return 'ABSENCE';
    return 'UNCLASSIFIED';
}

function stage1ClassificationLabel(value) {
    return { UNCLASSIFIED: '—', LEAVE: 'Άδεια', SICKNESS: 'Ασθένεια',
        ABSENCE: 'Απουσία', HOLIDAY: 'Αργία' }[value] || '—';
}

function stage1HasClassificationFilter(filters = stage1DisplayFilters) {
    return filters.leave || filters.sickness || filters.absence;
}

function normalizeStage1EmployeeSearch(value) {
    return String(value || '').trim().normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('el-GR');
}

function stage1PayloadMatchesEmployeeSearch(payload, filters = stage1DisplayFilters) {
    const query = normalizeStage1EmployeeSearch(filters.employeeQuery);
    if (!query) return true;
    const employeeName = payload?.employee_name || payload?.scope?.employee_name ||
        payload?.rows?.[0]?.employee_name || '';
    const employeeCode = payload?.scope?.employee_kodikos ||
        payload?.employee_kodikos || payload?.rows?.[0]?.kodikos || '';
    return [employeeName, employeeCode]
        .some((value) => normalizeStage1EmployeeSearch(value).includes(query));
}

function stage1PayloadMatchesStatusFilter(payload, filters = stage1DisplayFilters) {
    const selectedStatus = String(filters.status || 'ALL');
    if (selectedStatus === 'ALL') return true;
    if (selectedStatus === 'NEEDS_ACTION') {
        return weeklyHrStage1BusinessStatus(payload) === 'OPEN';
    }
    return weeklyHrStage1BusinessStatus(payload) === selectedStatus;
}

function stage1FilteredDatesForPayload(payload, filters = stage1DisplayFilters) {
    if (!stage1HasClassificationFilter(filters)) return null;
    const allowed = new Set([
        ...(filters.leave ? ['LEAVE'] : []),
        ...(filters.sickness ? ['SICKNESS'] : []),
        ...(filters.absence ? ['ABSENCE'] : [])
    ]);
    return [...new Set((payload.rows || [])
        .filter((row) => allowed.has(stage1ClassificationForRow(row)))
        .map((row) => stage1DateKey(row.hmeromhnia))
        .filter(Boolean))].sort();
}

function stage1ApplyDisplayFilters(payloads = [], filters = stage1DisplayFilters) {
    const classificationFiltering = stage1HasClassificationFilter(filters);
    return payloads.flatMap((payload) => {
        if (!stage1PayloadMatchesEmployeeSearch(payload, filters) ||
            !stage1PayloadMatchesStatusFilter(payload, filters)) return [];
        if (!classificationFiltering) {
            return [{ payload, dates: null }];
        }
        const dates = stage1FilteredDatesForPayload(payload, filters);
        return dates.length ? [{ payload, dates }] : [];
    });
}

function stage1PayloadsForDisplay() {
    return [...weeklyHrStage1Payloads.values()];
}

function stage1RelevantDates(payload) {
    const dates = [...new Set([...(payload.workflow?.possible_leave_days || []),
        ...(payload.confirmed_leave_dates || []), ...(payload.confirmed_sickness_dates || []),
        ...(payload.confirmed_absence_dates || [])])]
        .filter((date) => isEmploymentReviewDateOwned(payload, date)).sort();
    const actionable = payload.period_slice?.actionable_dates;
    return Array.isArray(actionable) && actionable.length
        ? dates.filter((date) => actionable.includes(date)) : dates;
}

function compareWeeklyHrStage1Payloads(left = {}, right = {}) {
    const leftScope = left.scope || {};
    const rightScope = right.scope || {};
    const employeeOrder = String(leftScope.employee_kodikos || '').localeCompare(
        String(rightScope.employee_kodikos || ''), 'el', { numeric: true }
    );
    if (employeeOrder) return employeeOrder;
    const weekStartOrder = String(leftScope.week_start || '')
        .localeCompare(String(rightScope.week_start || ''));
    if (weekStartOrder) return weekStartOrder;
    return String(leftScope.week_end || '').localeCompare(String(rightScope.week_end || ''));
}

function stage1RowForDate(payload, date) {
    return (payload.rows || []).find((row) => stage1DateKey(row.hmeromhnia) === date) || null;
}

function stage1DailyPresentationForDate(payload, date) {
    return (payload.stage1_daily_presentation || []).find((item) => item.date === date) || null;
}

function stage1IntervalsText(intervals = []) {
    return intervals.length ? intervals.map((item) =>
        `${item.start || '—'}–${item.end || '—'}`).join(', ') : '';
}

function stage1CurrentClassificationLabel(value) {
    const text = String(value || '').trim();
    if (!text) return 'Χωρίς απολογιστικό χαρακτηρισμό';
    if (text === 'POSSIBLE_LEAVE') return 'ΠΙΘΑΝΗ ΑΔΕΙΑ';
    if (text === 'ΜΕ') return 'ΜΗ ΕΡΓΑΣΙΑ';
    if (text === 'ΑΝ') return 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ';
    return text;
}

function stage1NoClassificationPreviewForDate(payload, date) {
    return (payload?.lifecycle_projection?.stage1_no_classification_preview_items || [])
        .find((item) => item.date === date) || null;
}

function shouldRenderStage1NoClassificationPreview(payload, date) {
    const row = stage1RowForDate(payload, date);
    if (!row) return false;
    const draft = weeklyHrStage1DayDrafts.get(String(row._id));
    return (draft?.classification || stage1ClassificationForRow(row)) === 'UNCLASSIFIED';
}

function renderStage1NoClassificationPreview(payload, date) {
    const preview = stage1NoClassificationPreviewForDate(payload, date);
    if (!preview || !shouldRenderStage1NoClassificationPreview(payload, date)) return '';
    let result = 'Δεν υπάρχει ασφαλής αυτόματη επίλυση.';
    if (preview.safe === true && preview.classification === 'NON_WORK') {
        result = 'Θα επιλυθεί ως ΜΗ ΕΡΓΑΣΙΑ.';
    } else if (preview.safe === true && preview.classification === 'REST_REPO') {
        result = 'Θα επιλυθεί ως ΑΝΑΠΑΥΣΗ / ΡΕΠΟ.';
        if (preview.source_date) {
            result += ` Μεταφορά ρεπό από ${formatStage1DateKey(preview.source_date)}.`;
        }
    } else if (preview.requires_further_review === true) {
        result += ' Η περίπτωση θα απαιτήσει περαιτέρω έλεγχο.';
    }
    return `<div class="weekly-hr-stage1-no-classification-preview mt-2 border-start border-3 ps-2 py-1">
        <div class="small fw-semibold">Αν δεν επιλεγεί χαρακτηρισμός:</div>
        <div class="small">${escapeHtml(result)}</div>
        ${preview.safe === true ? `<div class="small mt-1">Πρόκειται για προεπισκόπηση· δεν αποθηκεύτηκε τελικός χαρακτηρισμός.
            Η Μαζική Ολοκλήρωση επιβεβαιώνει τον έλεγχο του Σταδίου 1.
            1. Αποθηκεύστε τυχόν επιλογές άδειας, ασθένειας ή απουσίας και ολοκληρώστε τον έλεγχο.
            2. Στο Στάδιο 2 ελέγξτε την προτεινόμενη τακτοποίηση και επιβεβαιώστε την εφαρμογή της.</div>` : ''}
    </div>`;
}

function renderStage1DayFacts(payload, date, { informational = false } = {}) {
    const item = stage1DailyPresentationForDate(payload, date);
    if (!item) return '';
    const declaredIntervals = stage1IntervalsText(item.declared_intervals);
    const cardIntervals = stage1IntervalsText(item.card_intervals);
    return `<div class="weekly-hr-stage1-day-facts border rounded p-2 ${informational ? 'bg-light' : ''}"
        data-stage1-facts-date="${escapeHtml(date)}">
        ${informational ? `<div class="fw-semibold mb-1">${escapeHtml(formatStage1DateKey(date))}
            <span class="badge text-bg-light border ms-1">Πληροφοριακά</span></div>` : ''}
        <div><strong>Καθεστώς:</strong> ${escapeHtml(item.employment_label || 'Άγνωστο')}</div>
        <div><strong>Προδηλωμένο:</strong> ${escapeHtml(declaredIntervals || 'Δεν υπάρχει')}
            / ${escapeHtml(formatAtomicRepoTransferHours(item.declared_hours || 0))} ώρες</div>
        <div><strong>Πραγματική εργασία:</strong>
            ${escapeHtml(formatAtomicRepoTransferHours(item.actual_work_hours || 0))} ώρες</div>
        <div><strong>Κάρτες:</strong> ${escapeHtml(cardIntervals || 'Δεν υπάρχουν')}</div>
        <div><strong>Ώρες βάσει καρτών:</strong>
            ${escapeHtml(formatAtomicRepoTransferHours(item.card_hours || 0))} ώρες</div>
        <div><strong>Τρέχων απολογιστικός χαρακτηρισμός:</strong>
            ${escapeHtml(stage1CurrentClassificationLabel(item.current_apologistiko_classification))}</div>
        ${renderStage1NoClassificationPreview(payload, date)}
    </div>`;
}

function renderStage1ReviewDay(payload, date, relevantDates) {
    const pending = relevantDates.includes(date);
    return `<div class="weekly-hr-stage1-review-day d-flex flex-column gap-2">
        ${pending ? renderStage1DayEditor(payload, date) : ''}
        ${renderStage1DayFacts(payload, date, { informational: !pending })}
    </div>`;
}


function isHrSelectableLeaveCategoryOption(item = {}) {
    const value = String(
        item.value || item.kodikos || item.id || ''
    ).trim().toUpperCase();

    const label = String(
        item.label || item.text || item.perigrafh || ''
    ).trim().toUpperCase();

    return value !== 'POSSIBLE_LEAVE' &&
        !label.includes('ΠΙΘΑΝΗ ΑΔΕΙΑ');
}

function stage1LeaveCategoryOptions(selected = '') {
    const safeSelected = isHrSelectableLeaveCategoryOption({ value: selected })
        ? selected
        : '';
    const options = weeklyHrLeaveCategories.filter(isHrSelectableLeaveCategoryOption);
    if (safeSelected && !options.some((item) => item.value === safeSelected)) {
        options.unshift({ value: safeSelected, label: safeSelected });
    }
    return `<option value="">Κατηγορία άδειας</option>${options.map((item) =>
        `<option value="${escapeHtml(item.value)}" ${item.value === safeSelected ? 'selected' : ''}>${escapeHtml(formatStage1LeaveCategoryLabel(item.label))}</option>`).join('')}`;
}

function formatStage1LeaveCategoryLabel(label) {
    const text = String(label || '');
    const separatorIndex = text.indexOf(' - ');
    if (separatorIndex < 0) return text;
    return `${text.slice(0, separatorIndex).slice(0, 7)}${text.slice(separatorIndex)}`;
}

function renderStage1DayEditor(payload, date) {
    const row = stage1RowForDate(payload, date);
    if (!row) return '';
    const rowId = String(row._id);
    const draft = weeklyHrStage1DayDrafts.get(rowId) || {
        classification: stage1ClassificationForRow(row),
        kathgoria_adeias_apologistika:
            (row.astheneia_apologistika === true || row.adeia_apologistika === true)
                ? String(row.kathgoria_adeias_apologistika || '') : ''
    };
    const stage2Candidate = (payload.workflow?.unclassified_stage2_candidates || [])
        .find((candidate) => candidate.date === date);
    const holidayEligible = stage1DailyPresentationForDate(payload, date)
        ?.holiday_classification_eligible === true;
    const classifications = holidayEligible
        ? ['UNCLASSIFIED', 'LEAVE', 'SICKNESS', 'ABSENCE', 'HOLIDAY']
        : ['UNCLASSIFIED', 'LEAVE', 'SICKNESS', 'ABSENCE'];
    if (holidayEligible && draft.classification === 'UNCLASSIFIED') {
        draft.classification = 'HOLIDAY';
        weeklyHrStage1DayDrafts.set(rowId, draft);
    }
    return `<span class="weekly-hr-stage1-day d-inline-flex flex-wrap align-items-center gap-1">
        <input type="checkbox" class="form-check-input weekly-hr-stage1-day-select" data-row-id="${escapeHtml(rowId)}" ${weeklyHrStage1DaySelected.has(rowId) ? 'checked' : ''}>
        <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-warning weekly-hr-open-day" data-row-id="${escapeHtml(rowId)}">${escapeHtml(formatStage1DateKey(date))}</button>
        <select class="form-select form-select-sm weekly-hr-stage1-day-classification" data-row-id="${escapeHtml(rowId)}" aria-label="Χαρακτηρισμός ${escapeHtml(formatStage1DateKey(date))}">
            ${classifications.map((value) =>
                `<option value="${value}" ${draft.classification === value ? 'selected' : ''}>${stage1ClassificationLabel(value)}</option>`).join('')}
        </select>
        ${holidayEligible ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-success weekly-hr-save-holiday-day" data-row-id="${escapeHtml(rowId)}" ${draft.classification === 'HOLIDAY' && !weeklyHrStage1DaySaving ? '' : 'disabled aria-disabled="true"'}>Αποθήκευση</button>` : ''}
        <select class="form-select form-select-sm weekly-hr-stage1-leave-category ${['LEAVE', 'SICKNESS'].includes(draft.classification) ? '' : 'd-none'}" data-row-id="${escapeHtml(rowId)}">${stage1LeaveCategoryOptions(draft.kathgoria_adeias_apologistika)}</select>
        ${draft.classification === 'UNCLASSIFIED' && stage2Candidate
            ? `<small class="weekly-hr-stage2-candidate-label text-muted">${escapeHtml(stage2Candidate.label)}</small>` : ''}
    </span>`;
}

async function loadWeeklyHrLeaveCategories() {
    if (weeklyHrLeaveCategories.length) return;
    const response = await fetch('/api/dropdown/ergazomenoi/kathgoria_adeias', {
        headers: { 'CSRF-Token': csrfToken } });
    const payload = await response.json();
    const raw = Array.isArray(payload) ? payload : payload.results || payload.data || payload.items || payload.options || [];
    weeklyHrLeaveCategories = raw.map((item) => ({ value: String(item.value || item.kodikos || item.id || ''),
        label: String(item.label || item.text || `${item.kodikos || item.value || ''} - ${item.perigrafh || ''}`) }))
        .filter((item) => item.value && isHrSelectableLeaveCategoryOption(item));
}

function isWeeklyHrStage1Selectable(payload) {
    const businessStatus = payload?.lifecycle_projection?.stages?.stage1?.business_status ||
        payload?.stage1_status;
    return ['OPEN', 'STALE'].includes(payload?.stage1_status) &&
        ['OPEN', 'STALE'].includes(businessStatus) &&
        payload?.workflow?.next_required_hr_stage !== 'BLOCKED' &&
        payload?.write_enabled === true;
}

function weeklyHrStage1DraftCount(payload) {
    return (payload?.rows || []).filter((row) =>
        weeklyHrStage1DayDrafts.has(String(row?._id))).length;
}

function isWeeklyHrStage1Completable(payload) {
    return isWeeklyHrStage1Selectable(payload) && weeklyHrStage1DraftCount(payload) === 0;
}

function weeklyHrStage1BusinessStatus(payload) {
    return payload?.lifecycle_projection?.stages?.stage1?.business_status ||
        payload?.stage1_status || 'OPEN';
}

function weeklyHrBlockedExplanation(payload = {}) {
    const authoritativeStage1 = payload?.lifecycle_projection?.stages?.stage1;
    const blocked = authoritativeStage1
        ? authoritativeStage1.business_status === 'BLOCKED'
        : payload?.workflow?.next_required_hr_stage === 'BLOCKED';
    if (!blocked) return '';
    if (typeof EmploymentReviewGuidanceUi !== 'undefined') {
        return EmploymentReviewGuidanceUi.issues(payload, 'STAGE1')
            .map(issue => issue.message).join(' ');
    }
    return 'Δεν φορτώθηκε η αναλυτική εξήγηση. 1. Εκτελέστε ξανά «Αναζήτηση». 2. Αν το πρόβλημα παραμένει, ζητήστε τεχνικό έλεγχο. Η προβολή δεν αποθήκευσε αλλαγές. Αναφορά: HR-GUIDANCE.';
}

function weeklyHrHasOnlyOrphanBlockers(payload = {}) {
    const authoritativeStage1 = payload?.lifecycle_projection?.stages?.stage1;
    const reasons = [...new Set(authoritativeStage1
        ? authoritativeStage1.blockers || []
        : payload?.workflow?.blocking_reasons || [])];
    const orphanReasons = new Set([
        'ORPHAN_CARD_DURATION_REQUIRES_HR_DECISION',
        'ZERO_LENGTH_CARD_INTERVAL_REQUIRES_HR_DECISION',
        'UNRESOLVED_INCOMPLETE_CARD_EVIDENCE'
    ]);
    return reasons.length > 0 && reasons.every((reason) => orphanReasons.has(reason));
}

function weeklyHrOrphanRows(payload = {}) {
    return (payload.rows || []).map((row) => currentReviewRows.find((candidate) =>
        String(candidate._id) === String(row._id)) || row).filter((row) =>
        isCurrentPeriodReviewDate(row, payload) &&
        row?.orphan_card_resolution_preview?.orphanVisible === true &&
        !hasCurrentOrphanResolutionApproval(row));
}

function renderWeeklyHrOrphanItem(row = {}, { compact = false } = {}) {
    const preview = row.orphan_card_resolution_preview || {};
    const proposal = preview.proposal || {};
    const startOnly = preview.orphanType === 'START_ONLY';
    const punch = startOnly ? row.cards_apo_ora_01 : row.cards_eos_ora_01;
    const source = proposal.durationSource === 'EFFECTIVE_DAILY_AVERAGE'
        ? 'Ημερομηνιακά ισχύων Μ.Ο. ημερήσιας εργασίας'
        : 'Προδηλωμένη διάρκεια εργασίας';
    return `<div class="border rounded p-2 small weekly-hr-orphan-item" data-row-id="${escapeHtml(row._id)}">
        <div><strong>${escapeHtml(formatStage1DateKey(row.hmeromhnia))}</strong> · ${startOnly ? 'Μόνο είσοδος' : 'Μόνο έξοδος'}: ${escapeHtml(punch || '-')}</div>
        ${row.repo === true ? '<div><strong>Ημέρα:</strong> Δηλωμένο ΡΕΠΟ</div>' : ''}
        <div><strong>Πηγή πρότασης:</strong> ${escapeHtml(source)}</div>
        ${proposal.effectiveDailyAverageHours ? `<div><strong>Μ.Ο.:</strong> ${escapeHtml(Number(proposal.effectiveDailyAverageHours).toFixed(2))} ώρες</div>` : ''}
        ${proposal.breakMinutes !== undefined ? `<div><strong>Διάλειμμα:</strong> ${escapeHtml(proposal.breakMinutes)} λεπτά · ${proposal.breakInsideSchedule ? 'εντός' : 'εκτός'} ωραρίου</div>` : ''}
        <div><strong>Προτεινόμενο διάστημα:</strong> ${escapeHtml(proposal.start || '-')}–${escapeHtml(proposal.end || '-')}</div>
        <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-warning weekly-hr-open-orphan mt-1" data-row-id="${escapeHtml(row._id)}" aria-label="Επίλυση ορφανού χτυπήματος">${compact ? 'Επίλυση' : 'Επίλυση ορφανού χτυπήματος'}</button>
    </div>`;
}

function weeklyHrZeroLengthRows(payload = {}) {
    return (payload.rows || []).map((row) => currentReviewRows.find((candidate) =>
        String(candidate._id) === String(row._id)) || row).filter((row) =>
        isCurrentPeriodReviewDate(row, payload) && zeroLengthCardPairs(row).length > 0 &&
        row?.zero_length_card_resolution?.status !== 'HR_APPROVED');
}

function renderWeeklyHrZeroLengthItem(row = {}, { compact = false } = {}) {
    const evidence = zeroLengthCardPairs(row).map((item) =>
        `${item.rawTime}–${item.rawTime}`).join(', ');
    return `<div class="border rounded p-2 small weekly-hr-zero-length-item" data-row-id="${escapeHtml(row._id)}">
        <div><strong>${escapeHtml(formatStage1DateKey(row.hmeromhnia))}</strong> · Μηδενικό διάστημα: ${escapeHtml(evidence)}</div>
        <div>Τα αρχικά χτυπήματα θα διατηρηθούν.</div>
        <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-warning weekly-hr-open-zero-length mt-1" data-row-id="${escapeHtml(row._id)}" aria-label="Επίλυση πραγματικής απασχόλησης">${compact ? 'Επίλυση' : 'Επίλυση πραγματικής απασχόλησης'}</button>
    </div>`;
}

function weeklyHrSuspiciousShortRows(payload = {}) {
    return (payload.rows || []).map((row) => currentReviewRows.find((candidate) =>
        String(candidate._id) === String(row._id)) || row).filter((row) =>
        isCurrentPeriodReviewDate(row, payload) &&
        row?.suspicious_short_card_interval?.suspicious === true &&
        row?.hr_daily_actual_work_resolution?.status !== 'HR_APPROVED');
}

function renderWeeklyHrSuspiciousShortItem(row = {}, { compact = false } = {}) {
    const diagnostic = row.suspicious_short_card_interval || {};
    const rule = diagnostic.matchedRule === 'VERY_SHORT'
        ? `Πολύ μικρό διάστημα έως ${diagnostic.thresholds?.veryShortMinutes ?? '-'} λεπτά`
        : `Μικρό διάστημα σε σχέση με το προδηλωμένο ωράριο`;
    return `<div class="border rounded p-2 small weekly-hr-suspicious-short-item" data-row-id="${escapeHtml(row._id)}">
        <div><strong>${escapeHtml(formatStage1DateKey(row.hmeromhnia))}</strong> · ΥΠΟΠΤΑ ΜΙΚΡΟ ΔΙΑΣΤΗΜΑ ΚΑΡΤΑΣ</div>
        <div><strong>Προδηλωμένο ωράριο:</strong> ${escapeHtml(formatPolicyPreviewIntervals(row, 'apo_ora', 'eos_ora'))}</div>
        <div><strong>Αρχικά χτυπήματα κάρτας:</strong> ${escapeHtml(formatPolicyPreviewIntervals(row, 'cards_apo_ora', 'cards_eos_ora'))}</div>
        <div><strong>Συνολικός χρόνος κάρτας:</strong> ${escapeHtml(diagnostic.verifiedMinutes ?? 0)} λεπτά</div>
        <div><strong>Κανόνας εταιρείας:</strong> ${escapeHtml(rule)}</div>
        <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-warning weekly-hr-open-daily-resolution mt-1" data-row-id="${escapeHtml(row._id)}" aria-label="Έλεγχος πραγματικής ημέρας">${compact ? 'Επίλυση' : 'Έλεγχος πραγματικής ημέρας'}</button>
    </div>`;
}

function weeklyHrStage1Counts() {
    const payloads = stage1PayloadsForDisplay();
    const visiblePayloads = visibleWeeklyHrStage1Payloads();
    return { total: payloads.length,
        needsAction: payloads.filter((item) =>
            weeklyHrStage1BusinessStatus(item) === 'OPEN').length,
        open: payloads.filter((item) => weeklyHrStage1BusinessStatus(item) === 'OPEN').length,
        stale: payloads.filter((item) => weeklyHrStage1BusinessStatus(item) === 'STALE').length,
        completed: payloads.filter((item) =>
            weeklyHrStage1BusinessStatus(item) === 'COMPLETED').length,
        blocked: payloads.filter((item) =>
            weeklyHrStage1BusinessStatus(item) === 'BLOCKED').length,
        visible: visiblePayloads.length,
        selected: payloads.filter((payload) => {
            const key = weeklyHrStage1Key(payload.scope);
            return weeklyHrStage1Selected.has(key) && isWeeklyHrStage1Selectable(payload);
        }).length,
        selectedDays: weeklyHrStage1DaySelected.size,
        drafts: weeklyHrStage1DayDrafts.size,
        selectedDrafts: payloads.filter((payload) =>
            weeklyHrStage1Selected.has(weeklyHrStage1Key(payload.scope)))
            .reduce((total, payload) => total + weeklyHrStage1DraftCount(payload), 0) };
}

function visibleWeeklyHrStage1Payloads() {
    return stage1ApplyDisplayFilters(
        stage1PayloadsForDisplay().sort(compareWeeklyHrStage1Payloads)
    ).map(({ payload }) => payload);
}

function pruneHiddenWeeklyHrStage1Selections() {
    const selectableKeys = new Set(stage1PayloadsForDisplay()
        .filter(isWeeklyHrStage1Selectable)
        .map((payload) => weeklyHrStage1Key(payload.scope)));
    [...weeklyHrStage1Selected].forEach((key) => {
        if (!selectableKeys.has(key)) weeklyHrStage1Selected.delete(key);
    });
    return selectableKeys;
}

const workflowStageNames = Object.freeze({
    STAGE1: 'ΣΤΑΔΙΟ 1 — Χαρακτηρισμός Αδειών',
    STAGE2: 'ΣΤΑΔΙΟ 2 — Μεταφορά Ρεπό',
    STAGE3: 'ΣΤΑΔΙΟ 3 — Υπόλοιπες Πιθανές Άδειες',
    STAGE4: 'ΣΤΑΔΙΟ 4 — Τελικός Εβδομαδιαίος Έλεγχος'
});
const workflowStageShortNames = Object.freeze({
    STAGE1: 'Άδειες', STAGE2: 'Μεταφορά Ρεπό',
    STAGE3: 'Υπόλοιπες Άδειες', STAGE4: 'Τελικός Έλεγχος'
});
const workflowStageStatusLabels = Object.freeze({
    DEFERRED_TO_NEXT_PERIOD: 'ΕΞΕΤΑΣΗ ΣΤΗΝ ΕΠΟΜΕΝΗ ΠΕΡΙΟΔΟ',
    COMPLETED: 'ΟΛΟΚΛΗΡΩΘΗΚΕ', ACTIVE: 'ΧΡΕΙΑΖΕΤΑΙ Η ΠΡΟΣΟΧΗ ΣΑΣ', OPEN: 'ΑΝΟΙΧΤΟ',
    BLOCKED: 'ΜΠΛΟΚΑΡΙΣΜΕΝΟ', STALE: 'ΤΑ ΣΤΟΙΧΕΙΑ ΑΛΛΑΞΑΝ', LOCKED: 'ΚΛΕΙΔΩΜΕΝΟ'
});
const workflowStageStatusClasses = Object.freeze({
    DEFERRED_TO_NEXT_PERIOD: 'text-bg-info',
    COMPLETED: 'text-bg-success', ACTIVE: 'text-bg-warning', OPEN: 'text-bg-secondary',
    BLOCKED: 'text-bg-danger', STALE: 'text-bg-warning', LOCKED: 'text-bg-secondary'
});

function compareLifecyclePendingItems(left = {}, right = {}) {
    const leftDate = String(left.date || '9999-12-31');
    const rightDate = String(right.date || '9999-12-31');
    return leftDate.localeCompare(rightDate) ||
        String(left.employee_kodikos || '').localeCompare(String(right.employee_kodikos || '')) ||
        String(left.week_start || '').localeCompare(String(right.week_start || '')) ||
        String(left.row_id || '').localeCompare(String(right.row_id || ''));
}

function stage2TransferActionable({ transfer } = {}) {
    if (!transfer || transfer.approval_unverified) return false;
    return transfer.approved ? transfer.can_apply && userCanApplyRepoTransferDecision()
        : userCanRecordRepoTransferDecision();
}

function derivePeriodLifecyclePresentation(payloads = [], periodControl = null,
    stage2BulkPreview = null) {
    const stageKeys = ['STAGE1', 'STAGE2', 'STAGE3', 'STAGE4'];
    const rawProjections = (Array.isArray(payloads) ? payloads : [])
        .map((payload) => ({ payload, lifecycle: payload?.lifecycle_projection }))
        .filter(({ lifecycle }) => lifecycle?.stages);
    const projectionsByWeeklyScope = new Map();
    rawProjections.forEach((entry, index) => {
        const scope = entry.payload?.scope || {};
        const scopeParts = [scope.team, scope.company_kod, scope.ypokatasthma,
            scope.employee_id, scope.employee_kodikos, scope.week_start, scope.week_end]
            .map((value) => String(value || '').trim());
        projectionsByWeeklyScope.set(scopeParts.some(Boolean)
            ? JSON.stringify(scopeParts) : `UNSCOPED:${index}`, entry);
    });
    const projections = [...projectionsByWeeklyScope.values()];
    const deferredWeeks = [...new Map(projections.filter(({ lifecycle }) => lifecycle.deferred_week)
        .map(({ payload, lifecycle }) => [lifecycle.deferred_week.deferred_week_id,
            { ...lifecycle.deferred_week, employee_kodikos: payload.scope?.employee_kodikos || '',
                possible_leave_dates: lifecycle.deferred_possible_leave_dates || [] }])).values()];
    const statusPriority = ['BLOCKED', 'STALE', 'OPEN', 'DEFERRED_TO_NEXT_PERIOD', 'COMPLETED'];
    const stages = Object.fromEntries(stageKeys.map((stageKey) => {
        const key = stageKey.toLowerCase();
        const entries = projections.map(({ payload, lifecycle }) => ({
            payload,
            stage: lifecycle.stages[key]
        })).filter((entry) => entry.stage);
        const businessStatus = statusPriority.find((status) =>
            entries.some((entry) => entry.stage.business_status === status)) || 'COMPLETED';
        return [stageKey, {
            stage: stageKey,
            business_status: businessStatus,
            presentation_status: 'COMPLETED',
            pending_count: entries.reduce((sum, entry) =>
                sum + Number(entry.stage.pending_count || 0), 0),
            pending_reasons: [...new Set(entries.flatMap(({ stage }) =>
                stage.pending_reasons || []))],
            pending_items: entries.flatMap(({ payload, stage }) => {
                const scope = payload.scope || {};
                const dates = [...new Set(stage.pending_dates || [])];
                const pendingCount = Number(stage.pending_count || 0);
                const common = { employee_kodikos: scope.employee_kodikos || '',
                    employee_id: scope.employee_id || '',
                    ypokatasthma: scope.ypokatasthma || '',
                    week_start: scope.week_start || '', week_end: scope.week_end || '',
                    period_start: scope.period_start || '', period_end: scope.period_end || '',
                    reasons: [...(stage.pending_reasons || [])] };
                if (!pendingCount) return [];
                if (Array.isArray(stage.pending_items) && stage.pending_items.length) {
                    return stage.pending_items.map((item) => ({ ...common, ...item,
                        date: item.date || null, pending_count: 1 }));
                }
                const datedItems = dates.slice(0, pendingCount).map((date) => ({
                    ...common, date, pending_count: 1
                }));
                const remainingCount = pendingCount - datedItems.length;
                return remainingCount > 0
                    ? [...datedItems, { ...common, date: null, pending_count: remainingCount }]
                    : datedItems;
            }),
            persisted_statuses: [...new Set(entries.map(({ stage }) =>
                stage.persisted_status).filter(Boolean))]
        }];
    }));
    if (typeof EmploymentReviewGuidanceUi !== 'undefined') {
        const stage = stages.STAGE4;
        const weeklyPayloads = projections.map(({ payload }) => payload);
        const targets = EmploymentReviewGuidanceUi.targets(weeklyPayloads, 'STAGE4');
        const deferred = weeklyPayloads.filter(EmploymentReviewGuidanceUi.stage4DeferredToNextPeriod);
        Object.assign(stage, { guidance_targets: targets, pending_count: targets.length,
            user_action_required: targets.length > 0,
            pending_unit: 'WEEK', deferred_count: deferred.length });
        if (!targets.length && deferred.length && weeklyPayloads.every(payload =>
            payload.lifecycle_projection.stages.stage4?.business_status === 'COMPLETED' ||
            EmploymentReviewGuidanceUi.stage4DeferredToNextPeriod(payload))) {
            stage.business_status = 'COMPLETED';
        }
    }
    const finalizedPeriod = String(periodControl?.stored_status || periodControl?.state?.stored_status ||
        periodControl?.effective_mode || '') === 'FINALIZED';
    if (stage2BulkPreview || finalizedPeriod) {
        const actions = finalizedPeriod ? [] : (stage2BulkPreview.transfer_cases || [])
            .filter(stage2TransferActionable);
        const actionCount = finalizedPeriod ? 0 : Array.isArray(stage2BulkPreview.transfer_cases)
            ? actions.length : Number(stage2BulkPreview.safe_bulk_count || 0) +
                Number(stage2BulkPreview.manual_exception_count || 0);
        const conflicts = finalizedPeriod ? 0 : Number(stage2BulkPreview.technical_conflict_count || 0);
        Object.assign(stages.STAGE2, { pending_count: actionCount + conflicts,
            ...(Array.isArray(stage2BulkPreview?.transfer_cases) || finalizedPeriod ? { pending_items: actions } : {}),
            user_action_required: actionCount > 0,
            ...(conflicts ? { business_status: 'BLOCKED' } : {}),
            ...(!conflicts && actionCount && ['COMPLETED', 'DEFERRED_TO_NEXT_PERIOD'].includes(stages.STAGE2.business_status)
                ? { business_status: 'OPEN' } : {}) });
    }
    const firstUnresolvedIndex = stageKeys.findIndex((stageKey) =>
        !['COMPLETED', 'DEFERRED_TO_NEXT_PERIOD'].includes(stages[stageKey].business_status));
    const stage3ReferralCount = (stage2BulkPreview?.stage3_referrals?.length || 0) +
        (stage2BulkPreview?.safe_automatic_count || 0);
    const hasStage3Referrals = stage3ReferralCount > 0;
    // The full pending-scope count also covers diagnostics outside the visible page.
    // Keep the business status and finalization gate while Stage 3 owns the remaining actions.
    const stage2PresentationComplete = stages.STAGE2.business_status === 'OPEN' && hasStage3Referrals &&
        stage2BulkPreview.pending_scope_count === stage3ReferralCount &&
        !stage2BulkPreview.transfer_cases?.length && !stage2BulkPreview.technical_conflict_count;
    const stage2CanRefer = stages.STAGE2.business_status === 'OPEN' && !stages.STAGE2.user_action_required;
    const primaryIndex = firstUnresolvedIndex === 1 && hasStage3Referrals && stage2CanRefer
        ? 2 : firstUnresolvedIndex;
    stageKeys.forEach((stageKey, index) => {
        const stage = stages[stageKey];
        stage.pending_items.sort(compareLifecyclePendingItems);
        if (finalizedPeriod && stage.business_status === 'DEFERRED_TO_NEXT_PERIOD' &&
            Number(stage.pending_count || 0) === 0) {
            stage.presentation_status = 'COMPLETED';
        } else if (stageKey !== 'STAGE4' && stage.business_status === 'DEFERRED_TO_NEXT_PERIOD') {
            stage.presentation_status = 'DEFERRED_TO_NEXT_PERIOD';
        } else if (stageKey === 'STAGE2' && stage2PresentationComplete) {
            stage.presentation_status = 'COMPLETED';
        } else if (firstUnresolvedIndex < 0 || index < firstUnresolvedIndex) {
            stage.presentation_status = stage.business_status === 'DEFERRED_TO_NEXT_PERIOD'
                ? 'DEFERRED_TO_NEXT_PERIOD' : 'COMPLETED';
        } else if (index > primaryIndex) {
            stage.presentation_status = 'LOCKED';
        } else if (stage.business_status === 'BLOCKED') {
            stage.presentation_status = 'BLOCKED';
        } else if (stage.business_status === 'STALE') {
            stage.presentation_status = 'STALE';
        } else {
            stage.presentation_status = stage.pending_count > 0 || stage.user_action_required ? 'ACTIVE' : 'OPEN';
        }
        // Stage 2 remains pending until an explicit daily decision resolves it.
        // Open the existing daily-decision controls for these scopes without
        // releasing the final weekly check or unresolved transfer scopes.
        if (stageKey === 'STAGE3' && ['COMPLETED', 'DEFERRED_TO_NEXT_PERIOD']
            .includes(stages.STAGE1.business_status) &&
            ((hasStage3Referrals && stage2CanRefer) || projections.some(({ lifecycle }) => lifecycle.stages.stage2
                ?.resolution_route === 'STAGE3_HUMAN_DECISION' &&
                lifecycle.stages.stage3?.enabled === true))) {
            stage.presentation_status = 'ACTIVE';
        }
        // A selected rest day resolves this very dependency. Expose only its
        // existing guarded action; other stages and scopes keep their gates.
        if (stageKey === 'STAGE3' && !finalizedPeriod && ['COMPLETED', 'DEFERRED_TO_NEXT_PERIOD']
            .includes(stages.STAGE1.business_status) && stage.pending_items.some(item =>
            item.cross_period_rest_eligible === true || item.rest_decision_eligible === true)) {
            stage.presentation_status = 'ACTIVE';
        }
        stage.enabled = !['LOCKED', 'DEFERRED_TO_NEXT_PERIOD'].includes(stage.presentation_status);
        stage.open_by_default = index === primaryIndex;
    });
    const current = stageKeys.find((stageKey) => stages[stageKey].open_by_default) || null;
    return {
        current_stage: current,
        total_pending_count: current ? stages[current].pending_count : 0,
        requires_hr_action: Boolean(current && (current !== 'STAGE4' || stages.STAGE4.user_action_required)),
        deferred_weeks: currentDeferredRepoPending || deferredWeeks,
        deferred_pending_count: (currentDeferredRepoPending || deferredWeeks).length,
        stages
    };
}

// Presentation only: keep deferred_weeks and employee-level lifecycle identities intact.
function groupDeferredWeeksForDisplay(entries = []) {
    const groups = new Map();
    for (const entry of entries) {
        const identity = Object.fromEntries(['team', 'company_kod', 'ypokatasthma',
            'week_start', 'week_end', 'period_start', 'period_end']
            .map(key => [key, String(entry[key] || '')]));
        identity.handoff_from_previous_period = entry.handoff_from_previous_period === true;
        const key = JSON.stringify(Object.values(identity));
        if (!groups.has(key)) groups.set(key, { ...identity, display_group_key: key,
            display_message: entry.display_message, employee_entries: new Map() });
        groups.get(key).employee_entries.set(entry.deferred_week_id, entry);
    }
    return [...groups.values()].map(group => {
        const employeeEntries = [...group.employee_entries.values()];
        const employees = new Map();
        for (const entry of employeeEntries) {
            const key = entry.employee_id || entry.employee_kodikos || entry.deferred_week_id;
            if (!employees.has(key)) employees.set(key, new Set());
            for (const date of entry.possible_leave_dates || []) employees.get(key).add(date);
        }
        const uniqueDates = field => [...new Set(employeeEntries.flatMap(entry => entry[field] || []))].sort();
        return { ...group, employee_entries: employeeEntries,
            next_period_context_dates: uniqueDates('next_period_context_dates'),
            previous_period_context_dates: uniqueDates('previous_period_context_dates'),
            employee_count: employees.size,
            employee_kodikoi: [...new Set(employeeEntries.map(entry => entry.employee_kodikos)
                .filter(Boolean))].sort(),
            possible_leave_count: [...employees.values()].reduce((sum, dates) => sum + dates.size, 0),
            possible_leave_employee_count: [...employees.values()].filter(dates => dates.size > 0).length };
    }).sort((a, b) => a.display_group_key.localeCompare(b.display_group_key));
}

function renderDeferredWeekGroups(groups = []) {
    if (groups.length > 1) return groups.map(group => `<section class="mb-3"><h6>Εβδομάδα ${escapeHtml(formatStage1DateKey(group.week_start))}–${escapeHtml(formatStage1DateKey(group.week_end))}</h6>${renderDeferredWeekGroups([group])}</section>`).join('');
    const statusText = (entry, handoff) => {
        if (!handoff) return 'Ο έλεγχος γίνεται στον επόμενο μήνα';
        return { NOT_REQUIRED: 'Δεν χρειάζεται ενέργεια', REQUIRED: 'Χρειάζεται επιλογή ρεπό',
            RESOLVED: 'Η επιλογή ρεπό ολοκληρώθηκε', NO_VALID_REST_DAY:
            'Δεν βρέθηκε διαθέσιμη ημέρα ανάπαυσης', ERGANI_CORRECTION_REQUIRED:
            'Η απολογιστική δήλωση έχει ήδη υποβληθεί' }[entry.resolution_status] || 'Δεν χρειάζεται ενέργεια';
    };
    const rows = groups.flatMap(group => group.employee_entries.map(entry => {
        const source = entry.source_candidates?.[0];
        const targets = entry.target_candidates || [];
        const exact = entry.resolution_status === 'REQUIRED' ? `<div class="small">Βρέθηκε εργασία σε ημέρα που είχε δηλωθεί ως ρεπό.${source ?
            ` Ημέρα: ${escapeHtml(formatStage1DateKey(source.hmeromhnia))}. Κάρτα: ${escapeHtml((source.card_intervals || []).map(i => `${i.from}–${i.to}`).join(', ') || '—')}.` : ''}</div>
            <div class="small">${targets.length === 1 ? 'Προτεινόμενη ημέρα ρεπό' : 'Διαθέσιμες ημέρες χωρίς εργασία'}: ${escapeHtml(targets.map(t => formatStage1DateKey(t.hmeromhnia)).join(', ') || '—')}</div>` :
            entry.resolution_status === 'RESOLVED' && entry.resolved_source_date && entry.resolved_target_date
                ? `<div class="small">${escapeHtml(formatStage1DateKey(entry.resolved_source_date))} → Εργασία · ${escapeHtml(formatStage1DateKey(entry.resolved_target_date))} → Ρεπό</div>` : '';
        const hasAuthoritativeIdentity = entry.authoritative_frozen_identity_present === true &&
            Boolean(source?.prodhlomena_oraria_id);
        const hasValidTarget = targets.some((target) => target?.prodhlomena_oraria_id);
        const canSelectRepo = group.handoff_from_previous_period && entry.resolution_status === 'REQUIRED';
        const unavailable = group.handoff_from_previous_period &&
            entry.resolution_status === 'REQUIRED' && !canSelectRepo
            ? '<div class="small text-muted">Η εβδομάδα θα εξεταστεί στην περίοδο που περιλαμβάνει την Κυριακή της. Δεν αποθηκεύτηκε καμία αλλαγή.</div>' : '';
        const action = canSelectRepo
            ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" data-deferred-repo-resolve="${escapeHtml(entry.deferred_week_id)}">${targets.length === 1 && (entry.source_candidates || []).length === 1 ? 'Διαθέσιμη ημέρα ρεπό' : 'Επιλογή ρεπό'}</button>`
            : group.handoff_from_previous_period && entry.resolution_status === 'RESOLVED'
                ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-warning" data-deferred-repo-resolve="${escapeHtml(entry.deferred_week_id)}">Αλλαγή επιλογής</button>` : '';
        return { group, entry, exact: `${exact}${unavailable}`, action };
    }));
    const hasAction = rows.some((row) => row.action);
    const body = rows.map(({ group, entry, exact, action }) => `<tr>
        <td class="employment-review-boundary-week">${escapeHtml(formatStage1DateKey(group.week_start))}–${escapeHtml(formatStage1DateKey(group.week_end))}</td>
        <td class="employment-review-boundary-code">${escapeHtml(entry.employee_kodikos || '')}</td>
        <td class="employment-review-boundary-status">${escapeHtml(statusText(entry, group.handoff_from_previous_period))}${exact}</td>
        ${hasAction ? `<td class="employment-review-boundary-action">${action || '—'}</td>` : ''}</tr>`).join('');
    return `<div class="table-responsive"><table class="table table-sm align-middle employment-review-boundary-table ${hasAction ? 'has-action' : 'without-action'}">
        <thead><tr><th>Εβδομάδα</th><th class="text-center">Κωδικός</th><th>Κατάσταση</th>${hasAction ? '<th class="text-center">Ενέργεια</th>' : ''}</tr></thead>
        <tbody>${body}</tbody></table></div>`;
}

async function previewDeferredCrossPeriodRepoResolution(deferredWeekId) {
    const period = currentReviewOwnershipPeriod();
    const params = new URLSearchParams({ deferred_week_id: deferredWeekId,
        ypokatasthma: String(period?.branch || getHrSelectedBranch() || '') });
    let response = await fetch(`/api/prodhlomena-oraria/review/deferred-cross-period/preview?${params}`, {
        headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    let payload = await response.json();
    if (!response.ok || !payload.success) return employmentReviewSwal({ icon: 'error',
        title: 'Η προεπισκόπηση απέτυχε', text: payload.message || 'Ζητήστε νέο υπολογισμό.' });
    if (payload.requirement_status === 'NOT_REQUIRED') return employmentReviewSwal({ icon: 'info',
        title: 'Δεν χρειάζεται ενέργεια', text: payload.message, confirmButtonText: 'Κλείσιμο' });
    if (payload.requirement_status === 'NO_VALID_REST_DAY') return employmentReviewSwal({ icon: 'warning',
        title: 'Δεν βρέθηκε διαθέσιμη ημέρα ανάπαυσης', text: payload.message, confirmButtonText: 'Κλείσιμο' });
    if (payload.requirement_status === 'ERGANI_CORRECTION_REQUIRED') return employmentReviewSwal({ icon: 'warning',
        title: 'Η απολογιστική δήλωση έχει ήδη υποβληθεί', text: payload.message, confirmButtonText: 'Κλείσιμο' });
    if (payload.selection_required) {
        const options = (items) => Object.fromEntries(items.map((item) => [item.prodhlomena_oraria_id,
            `${formatStage1DateKey(item.hmeromhnia)} · ${item.current_category || ''}`]));
        const sources = payload.source_candidates || []; const targets = payload.target_candidates || [];
        let sourceId = sources[0]?.prodhlomena_oraria_id; let targetId = targets[0]?.prodhlomena_oraria_id;
        if (sources.length > 1) { const choice = await employmentReviewSwal({ title: 'Επιλέξτε ημέρα εργασίας', input: 'select',
            inputOptions: options(sources), showCancelButton: true, confirmButtonText: 'Προεπισκόπηση', cancelButtonText: 'Ακύρωση' });
            if (!choice.isConfirmed) return; sourceId = choice.value; }
        if (targets.length > 1) { const choice = await employmentReviewSwal({ title: 'Επιλέξτε ημέρα ρεπό', input: 'select',
            inputOptions: Object.fromEntries(targets.map(item => [item.prodhlomena_oraria_id,
                `${formatStage1DateKey(item.hmeromhnia)} — χωρίς πραγματική εργασία`])), showCancelButton: true,
            confirmButtonText: 'Προεπισκόπηση', cancelButtonText: 'Ακύρωση' });
            if (!choice.isConfirmed) return; targetId = choice.value; }
        params.set('source_row_id', sourceId); params.set('target_row_id', targetId);
        response = await fetch(`/api/prodhlomena-oraria/review/deferred-cross-period/preview?${params}`, {
            headers: { Accept: 'application/json' }, credentials: 'same-origin' });
        payload = await response.json();
        if (!response.ok || !payload.success) return employmentReviewSwal({ icon: 'error',
            title: 'Η επιλογή δεν είναι πλέον έγκυρη', text: payload.message || 'Ζητήστε νέο υπολογισμό.' });
    }
    const intervalText = (value = {}) => (value.intervals || []).map((item) => `${item.from}–${item.to}`).join(', ') || '—';
    const accountingText = (value = {}) => `${value.kathgoria_ergasias_apologistika || '—'} · ${[1, 2, 3]
        .map((n) => value[`apo_ora_0${n}_apologistika`] && value[`eos_ora_0${n}_apologistika`]
            ? `${value[`apo_ora_0${n}_apologistika`]}–${value[`eos_ora_0${n}_apologistika`]}` : '').filter(Boolean).join(', ') || 'χωρίς διάστημα'}`;
    const preview = payload.preview; const changedIds = new Set([preview.canonical_snapshot.identity.source_row_id,
        preview.canonical_snapshot.identity.target_row_id]);
    const rows = (preview.days || []).map(day => `<tr class="${day.ownership_period === 'SOURCE_PERIOD' ? 'table-light' : 'table-info'}">
        <td>${escapeHtml(formatStage1DateKey(day.hmeromhnia))}</td><td>${escapeHtml(`${day.declared?.category || '—'} · ${intervalText(day.declared)}`)}</td>
        <td>${escapeHtml(intervalText(day.cards))}</td><td>${escapeHtml(accountingText(day.current_accounting))}</td>
        <td>${day.ownership_period === 'SOURCE_PERIOD' ? 'Προηγούμενος' : 'Τρέχων'}</td></tr>`).join('');
    const sourceDate = preview.canonical_snapshot.identity.source?.hmeromhnia || preview.canonical_snapshot.identity.source_date ||
        preview.canonical_snapshot.full_week_context.find(row => String(row.row_id || row._id) === String(preview.canonical_snapshot.identity.source_row_id))?.hmeromhnia;
    const targetDate = preview.canonical_snapshot.full_week_context.find(row => String(row.row_id || row._id) === String(preview.canonical_snapshot.identity.target_row_id))?.hmeromhnia;
    const changeRows = (preview.days || []).filter(day => changedIds.has(String(day.row_id || day._id ||
        preview.canonical_snapshot.full_week_context.find(row => row.hmeromhnia === day.hmeromhnia)?.row_id))).map(day =>
        `<tr><td>${escapeHtml(formatStage1DateKey(day.hmeromhnia))}</td><td>${escapeHtml(intervalText(day.cards))}</td><td>${escapeHtml(accountingText(day.current_accounting))}</td><td>${escapeHtml(accountingText(day.proposed_accounting))}</td></tr>`).join('');
    const confirmation = await employmentReviewSwal({ title: 'Έλεγχος αλλαγής ρεπό', width: '62rem',
        html: `<div class="text-start"><div><strong>Εργαζόμενος:</strong> ${escapeHtml(preview.employee?.employee_kodikos || preview.employee?.employee_id || '')}</div><div><strong>Εβδομάδα:</strong> ${escapeHtml(formatStage1DateKey(preview.week_start))}–${escapeHtml(formatStage1DateKey(preview.week_end))}</div>
        <p class="my-2">Θα δηλωθεί εργασία στις ${escapeHtml(formatStage1DateKey(sourceDate))} και ρεπό στις ${escapeHtml(formatStage1DateKey(targetDate))}.</p>
        <div class="table-responsive"><table class="table table-sm"><thead><tr><th>Ημερομηνία</th><th>Κάρτα</th><th>Πριν</th><th>Μετά</th></tr></thead><tbody>${changeRows}</tbody></table></div>
        <div class="table-responsive mt-2"><table class="table table-sm"><thead><tr><th>Ημερομηνία</th><th>Προδηλωμένο</th><th>Κάρτα</th><th>Απολογιστικό</th><th>Μήνας</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="alert alert-info py-2">Η οριστικοποιημένη μισθοδοσία δεν αλλάζει.</div><label for="deferredRepoNote" class="form-label">Προαιρετική σημείωση</label><textarea id="deferredRepoNote" class="swal2-textarea"></textarea></div>`,
        showCancelButton: true, confirmButtonText: 'Επιβεβαίωση', cancelButtonText: 'Ακύρωση',
        preConfirm: () => String(document.getElementById('deferredRepoNote')?.value || '').trim() });
    if (!confirmation.isConfirmed) return;
    const token = await getPolicyPreviewCsrfToken();
    const resolved = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/deferred-cross-period/resolve', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json',
            'CSRF-Token': token, 'x-csrf-token': token }, body: JSON.stringify({ ypokatasthma: String(period?.branch || getHrSelectedBranch() || ''),
            deferred_week_id: preview.deferred_week_id, proposal_identity: preview.proposal_identity,
            resolution_fingerprint: preview.resolution_fingerprint,
            source_row_id: preview.canonical_snapshot.identity.source_row_id,
            target_row_id: preview.canonical_snapshot.identity.target_row_id,
            resolution_reason: String(confirmation.value || '').trim(),
            correction_reason: payload.current_decision ? String(confirmation.value || '').trim() : '',
            expected_previous_decision_id: payload.current_decision?.decision_id || '',
            expected_previous_resolution_fingerprint: payload.current_decision?.resolution_fingerprint || '',
            request_id: `deferred-repo-${Date.now()}-${Math.random().toString(16).slice(2)}` }) });
    const result = await resolved.json();
    if (!resolved.ok || !result.success) return employmentReviewSwal({ icon: 'error', title: result.code ===
        'DEFERRED_CROSS_PERIOD_RESOLUTION_STALE' ? 'Η προεπισκόπηση έληξε' : 'Η επίλυση απέτυχε',
        text: result.message || 'Ζητήστε νέο υπολογισμό.' });
    await employmentReviewSwal({ icon: 'success', title: 'Η εβδομάδα επιλύθηκε', text: result.message });
    if (typeof loadResults === 'function') await loadResults();
}

function stage2LifecycleClassificationLabel(value) {
    return weeklyHrDailyClassificationLabel({}, { current_apologistiko_classification: value });
}

function stage2LifecycleNonWorkTerms(value) {
    const nonWork = String(value || '').trim() === 'ΜΕ';
    return nonWork
        ? { declared: 'προδηλωμένη μη εργασία', received: 'η μη εργασία',
            insteadOf: 'της προδηλωμένης μη εργασίας' }
        : { declared: 'προδηλωμένο ρεπό', received: 'το ρεπό',
            insteadOf: 'του προδηλωμένου ρεπό' };
}

async function loadWeeklyHrStage2BulkPreview(params, exceptionPage = 1) {
    const generation = currentReviewLoadGeneration;
    const request = ++weeklyHrStage2PreviewRequest;
    const scope = getActiveEmploymentReviewScope();
    const query = new URLSearchParams({ exception_page: exceptionPage,
        preview_fingerprint: currentWeeklyHrStage2BulkPreview?.preview_fingerprint || '',
        period_start: scope.apo_hmeromhnia, period_end: scope.eos_hmeromhnia,
        ypokatasthma: scope.ypokatasthma });
    const response = await fetch('/api/prodhlomena-oraria/review/weekly-hr-workflow/' +
        `stage2/bulk-preview?${query.toString()}`, { headers: { Accept: 'application/json',
            'CSRF-Token': csrfToken }, credentials: 'same-origin' });
    const payload = await response.json();
    if (generation !== currentReviewLoadGeneration || request !== weeklyHrStage2PreviewRequest) return null;
    if (!response.ok || !payload.success) throw new Error(
        'Δεν ήταν δυνατή η φόρτωση των περιπτώσεων μεταφοράς ρεπό.');
    if (currentWeeklyHrStage2BulkPreview?.preview_fingerprint !== payload.preview_fingerprint) {
        weeklyHrStage2BulkRequestId = '';
    }
    currentWeeklyHrStage2BulkPreview = { ...currentWeeklyHrStage2BulkPreview, ...payload };
    renderWeeklyHrStage2LifecycleFallback(currentEmploymentReviewLifecyclePresentation);
    return currentWeeklyHrStage2BulkPreview;
}

function stage2BulkChangeUnavailableReason() {
    if (document.getElementById('canRecordRepoTransferDecision')?.value !== '1') {
        return 'Δεν έχετε δικαίωμα αλλαγής αυτών των περιπτώσεων.';
    }
    if (!canRecordEmploymentDecisionForCurrentPeriod()) {
        return 'Η κατάσταση της περιόδου δεν επιτρέπει αλλαγές στις μεταφορές ρεπό.';
    }
    if (weeklyHrStage2BulkSubmitting) return 'Η μαζική ενημέρωση βρίσκεται ήδη σε εξέλιξη.';
    return '';
}

async function reviewWeeklyHrStage2Exception(exception = {}, button = null) {
    if (!stage2TransferActionable(exception)) return false;
    const transfer = exception.transfer;
    const review = { found: transfer, command: transfer.command };
    const sourceDate = review.found?.source?.date;
    const targetDate = review.found?.target?.date;
    const group = { group_id: review.command.proposal_id,
        pair_contract: { proposal_version: review.command.expected_proposal_version,
            choice_code: review.command.expected_choice_code },
        items: [
            { role: 'SOURCE_BECOMES_WORK',
                prodhlomena_oraria_id: review.command.expected_source_id,
                employee_kodikos: exception.employee_kodikos,
                hmeromhnia: review.found.source.date,
                current_category: review.found.canonical_source?.current_category,
                kathgoria_ergasias: review.found.canonical_source?.current_category,
                proposed_values: review.found.canonical_source?.proposed_values || {} },
            { role: 'TARGET_BECOMES_REPO',
                prodhlomena_oraria_id: review.command.expected_target_id,
                employee_kodikos: exception.employee_kodikos,
                hmeromhnia: review.found.target.date,
                current_category: review.found.canonical_target?.current_category,
                kathgoria_ergasias: review.found.canonical_target?.current_category,
                proposed_values: review.found.canonical_target?.proposed_values || {} }
        ] };
    if (transfer.approved) return submitRepoTransferApply(group, transfer.decision_id, button, { stage2: transfer });
    const result = await employmentReviewSwal({ icon: 'question', title: 'Μεταφορά ΡΕΠΟ',
        html: `<p>Ελέγξτε την εργασία στις ${escapeHtml(formatStage1DateKey(sourceDate))}
            και το ΡΕΠΟ στις ${escapeHtml(formatStage1DateKey(targetDate))}.</p>`,
        showDenyButton: true, showCancelButton: true, confirmButtonText: 'Έγκριση μεταφοράς',
        denyButtonText: 'Η μεταφορά δεν ισχύει', cancelButtonText: 'Ακύρωση' });
    if (!result.isConfirmed && !result.isDenied) return false;
    try {
        const recorded = await submitRepoTransferDecision(group,
            result.isConfirmed ? 'APPROVE_PROPOSAL' : 'REJECT_PROPOSAL', { mode: 'hr' });
        if (recorded === true) await loadResults();
        return recorded === true;
    } catch (error) {
        await employmentReviewSwal({ icon: 'error', title: 'Δεν καταγράφηκε η απόφαση',
            text: 'Δεν ήταν δυνατή η καταγραφή της απόφασης. Δοκιμάστε ξανά.' });
        return false;
    }
}

function renderWeeklyHrStage2BulkSummary(container) {
    const preview = currentWeeklyHrStage2BulkPreview;
    if (!preview) return false;
    const transfers = preview.transfer_cases || [];
    const diagnostics = [...(preview.exceptions || []), ...(preview.technical_conflicts || [])]
        .filter(item => !preview.stage3_referrals?.some(referral => referral.employee_id === item.employee_id &&
            referral.week_start === item.week_start) && !transfers.some(transfer =>
            transfer.employee_id === item.employee_id && transfer.week_start === item.week_start));
    const guide = (item) => {
        const payload = currentCanonicalLifecyclePayloads.find(candidate =>
            candidate.scope?.employee_id === item.employee_id &&
            stage1DateKey(candidate.scope?.week_start) === stage1DateKey(item.week_start));
        const attributes = employmentReviewGuidanceAttributes(payload, 'STAGE2', null, true,
            [item.code, ...(item.reasons || [])].filter(Boolean));
        if (attributes) return `<span ${attributes}>${employmentReviewGuidanceInfo(attributes)}</span>`;
        return item.code && typeof EmploymentReviewGuidanceUi !== 'undefined'
            ? employmentReviewInlineGuidance(EmploymentReviewGuidanceUi.failureHtml({
                code: item.code, blocking_reasons: item.reasons
            }, { readOnly: true, showReference: false })) :
            item.code ? escapeHtml(getStage2LifecycleReasonLabel(item.code)) : '';
    };
    const weekLabel = item => `${escapeHtml(formatStage1DateKey(item.week_start))}–${escapeHtml(formatStage1DateKey(item.week_end))}`;
    const rows = transfers.map((item, index) => `<tr data-stage2-week-key="${escapeHtml(weeklyHrStage1Key(item))}"><td>${escapeHtml(item.employee_kodikos)}</td>
        <td>${weekLabel(item)}</td><td>${escapeHtml(formatStage1DateKey(item.transfer.source.date))} →
        ${escapeHtml(formatStage1DateKey(item.transfer.target.date))}
        ${item.transfer.approved ? '<div class="small text-muted">Εγκρίθηκε · εκκρεμεί εφαρμογή</div>' :
            item.transfer.approval_unverified ? '<div class="small text-muted">Η έγκριση χρειάζεται επανέλεγχο</div>' : ''}</td><td>
        ${stage2TransferActionable(item) ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-stage2-exception-review"
            data-exception-index="${index}">${item.transfer.approved ? 'Εφαρμογή μεταφοράς' : 'Εξέταση μεταφοράς'}</button>` : guide(item)}</td></tr>`).join('');
    const safePairs = Number(preview.safe_pair_count || 0);
    const canBulk = safePairs > 1 && transfers.filter(stage2TransferActionable).length > 1 &&
        !preview.safe_automatic_count &&
        userCanRecordCanonicalDecision() && !weeklyHrStage2BulkSubmitting;
    container.innerHTML = `${rows ? `<div class="table-responsive employment-review-stage2-transfer-table" tabindex="0" role="region" aria-label="Μεταφορές ΡΕΠΟ">
        <table class="table table-sm mb-0"><thead><tr><th>Εργαζόμενος</th><th>Εβδομάδα</th><th>Μεταφορά ΡΕΠΟ</th><th>Ενέργεια</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="small text-muted">Δεν υπάρχουν διαθέσιμες ενέργειες μεταφοράς ΡΕΠΟ.</p>'}
        ${canBulk ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-success weekly-hr-stage2-bulk-complete">Προεπισκόπηση μαζικής μεταφοράς</button>` : ''}
        ${diagnostics.length ? `<details class="mt-2"><summary>Περιπτώσεις που χρειάζονται έλεγχο στοιχείων</summary><ul>
        ${diagnostics.map(item => `<li>${escapeHtml(item.employee_kodikos || '')} · ${weekLabel(item)} ${guide(item)}</li>`).join('')}</ul>
        ${preview.exception_page_count > 1 ? `<button type="button" class="btn btn-sm weekly-hr-stage2-exceptions-prev" ${preview.exception_page <= 1 ? 'disabled' : ''}>Προηγούμενη</button>
        <button type="button" class="btn btn-sm weekly-hr-stage2-exceptions-next" ${preview.exception_page >= preview.exception_page_count ? 'disabled' : ''}>Επόμενη</button>` : ''}</details>` : ''}`;
    container.querySelectorAll('.weekly-hr-stage2-exception-review').forEach(button =>
        button.addEventListener('click', () => reviewWeeklyHrStage2Exception(transfers[Number(button.dataset.exceptionIndex)], button)));
    return true;
}

function weeklyHrStage2BulkPreviewDetailsHtml(preview, pageResult) {
    const details = Array.isArray(pageResult.details) ? pageResult.details.slice(0, 50) : [];
    const groups = new Map();
    for (const item of details) {
        const key = [item.employee_kodikos || item.employee || '', item.week_start || '',
            item.week_end || ''].join('|');
        if (!groups.has(key)) groups.set(key, { employee: item.employee ||
            item.employee_kodikos || '—', week_start: item.week_start,
            week_end: item.week_end, changes: [] });
        groups.get(key).changes.push(item);
    }
    return [...groups.values()].map((group) => {
        const changes = group.changes.map((item) => {
            const defaultReason = 'Η αλλαγή προκύπτει μονοσήμαντα από τον ολοκληρωμένο εβδομαδιαίο έλεγχο.';
            const specialReason = item.safety_reason && item.safety_reason !== defaultReason
                ? employmentReviewInlineGuidance(`<p><strong>${escapeHtml(group.employee)}</strong><br>${escapeHtml(formatStage1DateKey(group.week_start))}–${escapeHtml(formatStage1DateKey(group.week_end))}<br>${escapeHtml(formatStage1DateKey(item.date))}</p><div>${escapeHtml(item.safety_reason)}</div>`) : '';
            return `<div class="weekly-hr-stage2-preview-change">
                <time class="weekly-hr-stage2-preview-date" datetime="${escapeHtml(item.date)}">${escapeHtml(
                    formatStage1DateKey(item.date))}</time>
                <div class="weekly-hr-stage2-preview-transition"><span>${escapeHtml(item.before)}</span>
                    <span class="weekly-hr-stage2-preview-arrow" aria-hidden="true">→</span>
                    <span class="fw-semibold">${escapeHtml(item.after)}</span>${specialReason}</div>
            </div>`;
        }).join('');
        return `<article class="weekly-hr-stage2-preview-case">
            <header class="weekly-hr-stage2-preview-case-header">
                <div class="weekly-hr-stage2-preview-employee">${escapeHtml(group.employee)}</div>
                <div class="weekly-hr-stage2-preview-week">Εβδομάδα <span>${escapeHtml(
                    formatStage1DateKey(group.week_start))}–${escapeHtml(formatStage1DateKey(
                    group.week_end))}</span></div>
            </header><div class="weekly-hr-stage2-preview-changes">${changes}</div>
        </article>`;
    }).join('');
}

function renderWeeklyHrStage2BulkPreviewModal(preview, pageResult) {
    const values = {
        weeklyHrStage2PreviewCaseCount: preview.safe_bulk_count || 0,
        weeklyHrStage2PreviewEmployeeCount: preview.safe_employee_count || 0,
        weeklyHrStage2PreviewWeekCount: preview.safe_week_count || 0,
        weeklyHrStage2PreviewDayCount: preview.safe_day_change_count || 0,
        weeklyHrStage2PreviewPageLabel: `Σελίδα ${pageResult.page} από ${pageResult.page_count}`,
        weeklyHrStage2PreviewApply: `Εφαρμογή ${preview.safe_bulk_count || 0} ενημερώσεων`
    };
    for (const [id, value] of Object.entries(values)) {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    }
    const body = document.getElementById('weeklyHrStage2BulkPreviewBody');
    if (body) body.innerHTML = weeklyHrStage2BulkPreviewDetailsHtml(preview, pageResult);
    const previous = document.getElementById('weeklyHrStage2PreviewPrevious');
    const next = document.getElementById('weeklyHrStage2PreviewNext');
    if (previous) previous.disabled = Number(pageResult.page || 1) <= 1;
    if (next) next.disabled = Number(pageResult.page || 1) >= Number(pageResult.page_count || 1);
}

async function showWeeklyHrStage2BulkPreviewModal(preview, firstPageResult) {
    const modalElement = document.getElementById('weeklyHrStage2BulkPreviewModal');
    const reason = document.getElementById('weeklyHrStage2PreviewReason');
    const previous = document.getElementById('weeklyHrStage2PreviewPrevious');
    const next = document.getElementById('weeklyHrStage2PreviewNext');
    const apply = document.getElementById('weeklyHrStage2PreviewApply');
    if (!modalElement || !reason || !previous || !next || !apply || !globalThis.bootstrap?.Modal) {
        throw new Error('PREVIEW_LOAD_FAILED');
    }
    const modal = globalThis.bootstrap.Modal.getOrCreateInstance(modalElement,
        { backdrop: true, keyboard: true, focus: true });
    let pageResult = firstPageResult;
    let outcome = { isConfirmed: false, value: '' };
    let paginationError = null;
    reason.value = Number(preview.safe_pair_count || 0) > 0
        ? 'Επιβεβαιώνω ότι οι επιλεγμένες μεταφορές αντιστοιχούν σε πραγματικές αναπαύσεις, αφού εξέτασα τις ημέρες προέλευσης και προορισμού.'
        : 'Εφαρμογή των ασφαλών αυτόματων τακτοποιήσεων του Σταδίου 2, όπως προτάθηκαν από τον Έλεγχο Απασχολήσεων.';
    reason.classList.remove('is-invalid');
    reason.setCustomValidity('');
    const loadPage = async (page) => {
        previous.disabled = true; next.disabled = true;
        try {
            pageResult = await loadWeeklyHrStage2BulkDetailPage(page);
            renderWeeklyHrStage2BulkPreviewModal(preview, pageResult);
        } catch (error) {
            paginationError = error;
            modal.hide();
        }
    };
    previous.onclick = () => loadPage(Math.max(1, Number(pageResult.page || 1) - 1));
    next.onclick = () => loadPage(Number(pageResult.page || 1) + 1);
    apply.onclick = () => {
        const value = String(reason.value || '').trim();
        reason.setCustomValidity(value ? '' : 'Η αιτιολογία είναι υποχρεωτική.');
        reason.classList.toggle('is-invalid', !value);
        if (!value) { reason.reportValidity(); reason.focus(); return; }
        outcome = { isConfirmed: true, value };
        modal.hide();
    };
    renderWeeklyHrStage2BulkPreviewModal(preview, pageResult);
    await new Promise((resolve) => {
        modalElement.addEventListener('hidden.bs.modal', resolve, { once: true });
        modal.show();
    });
    previous.onclick = null; next.onclick = null; apply.onclick = null;
    if (paginationError) throw paginationError;
    return outcome;
}

async function loadWeeklyHrStage2BulkDetailPage(page = 1) {
    const preview = currentWeeklyHrStage2BulkPreview;
    const scope = getActiveEmploymentReviewScope();
    const query = new URLSearchParams({ details: '1', page, page_size: 50,
        preview_fingerprint: preview?.preview_fingerprint || '',
        period_start: scope.apo_hmeromhnia, period_end: scope.eos_hmeromhnia,
        ypokatasthma: scope.ypokatasthma });
    const response = await fetch('/api/prodhlomena-oraria/review/weekly-hr-workflow/' +
        `stage2/bulk-preview?${query.toString()}`, { headers: { Accept: 'application/json',
            'CSRF-Token': csrfToken }, credentials: 'same-origin' });
    const result = await response.json();
    if (!response.ok || !result.success) {
        const refreshRequired = ['STAGE2_BULK_PREVIEW_EXPIRED',
            'STAGE2_BULK_PREVIEW_SCOPE_MISMATCH', 'STAGE2_INPUT_CHANGED',
            'STAGE2_BULK_PERIOD_SCOPE_MISMATCH'].includes(String(result.code || ''));
        throw new Error(refreshRequired ? 'PREVIEW_CHANGED' : 'PREVIEW_LOAD_FAILED');
    }
    return result;
}

async function previewWeeklyHrStage2BulkFromUi() {
    const preview = currentWeeklyHrStage2BulkPreview;
    if (!preview || weeklyHrStage2BulkSubmitting || !preview.safe_bulk_count) return;
    try {
        const pageResult = await loadWeeklyHrStage2BulkDetailPage(1);
        const confirmation = await showWeeklyHrStage2BulkPreviewModal(preview, pageResult);
        if (!confirmation.isConfirmed) return;
        return completeWeeklyHrStage2BulkFromUi(String(confirmation.value || '').trim());
    } catch (error) {
        const changed = error?.message === 'PREVIEW_CHANGED';
        await employmentReviewSwal(changed
            ? { icon: 'warning', title: 'Απαιτείται νέα Αναζήτηση',
                text: 'Τα στοιχεία έχουν αλλάξει από την τελευταία αναζήτηση. Κάντε νέα Αναζήτηση πριν συνεχίσετε.' }
            : { icon: 'error', title: 'Η προεπισκόπηση δεν φορτώθηκε',
                text: 'Δεν ήταν δυνατή η φόρτωση της προεπισκόπησης. Δοκιμάστε ξανά.' });
    }
}

async function completeWeeklyHrStage2BulkFromUi(reasonOrNotes) {
    const preview = currentWeeklyHrStage2BulkPreview;
    if (!preview || weeklyHrStage2BulkSubmitting || !preview.safe_bulk_count ||
        !String(reasonOrNotes || '').trim()) return;
    const scope = getActiveEmploymentReviewScope();
    weeklyHrStage2BulkRequestId = weeklyHrStage2BulkRequestId ||
        `stage2-bulk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    currentWeeklyHrStage2BulkLastResultDetails = [];
    weeklyHrStage2BulkSubmitting = true;
    renderWeeklyHrStage2LifecycleFallback(currentEmploymentReviewLifecyclePresentation);
    let progressAlert = null;
    try {
        const token = await getPolicyPreviewCsrfToken();
        const endpoint = '/api/prodhlomena-oraria/review/weekly-hr-workflow/' +
            'stage2/bulk-complete';
        const commonBody = {
                period_start: scope.apo_hmeromhnia, period_end: scope.eos_hmeromhnia,
                ypokatasthma: scope.ypokatasthma,
                bulk_request_id: weeklyHrStage2BulkRequestId,
                reason_or_notes: String(reasonOrNotes || '').trim(),
                expected_preview_fingerprint: preview.preview_fingerprint };
        const totals = { applied: 0, already_completed: 0, stale: 0, failed: 0,
            skipped_manual: 0 };
        const resultDetails = [];
        let continuationToken = null; let processed = 0; let hasMore = true;
        let batchIterations = 0;
        const maxBatchIterations = Math.ceil(Number(preview.safe_bulk_count || 0) / 100) + 2;
        progressAlert = employmentReviewSwal({ title: 'Μαζική ενημέρωση μεταφοράς ρεπό',
            html: `Επεξεργασία 0 από ${Number(preview.safe_bulk_count || 0).toLocaleString(
                'el-GR')} περιπτώσεις`, allowOutsideClick: false,
            allowEscapeKey: false, showConfirmButton: false,
            didOpen: () => Swal.showLoading() });
        while (hasMore) {
            batchIterations++;
            if (batchIterations > maxBatchIterations) throw new Error(
                'Η μαζική ενημέρωση διακόπηκε επειδή ξεπέρασε το ασφαλές όριο παρτίδων.');
            const previousContinuationToken = continuationToken;
            const body = { ...commonBody, continuation_token: continuationToken };
            let response;
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    response = await fetchEmploymentReviewWrite(endpoint, { method: 'POST',
                        credentials: 'same-origin', headers: { 'Content-Type': 'application/json',
                            Accept: 'application/x-ndjson, application/json', 'CSRF-Token': token,
                            'x-csrf-token': token }, body: JSON.stringify(body) });
                    break;
                } catch (error) {
                    if (attempt === 1) throw error;
                }
            }
            const contentType = String(response.headers?.get?.('content-type') || '')
                .toLowerCase();
            const streamed = contentType.includes('application/x-ndjson');
            let result;
            if (streamed) {
                if (!response.body?.getReader) throw new Error(
                    'Δεν είναι διαθέσιμη η ανάγνωση πραγματικής προόδου.');
                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                const consumeLine = (line) => {
                    if (!line.trim()) return;
                    const event = JSON.parse(line);
                    if (event.type === 'progress') {
                        const globalProcessed = processed + Number(
                            event.processed_in_batch || 0);
                        Swal.update({ html: `Επεξεργασία ${globalProcessed.toLocaleString(
                            'el-GR')} από ${Number(preview.safe_bulk_count || 0).toLocaleString(
                            'el-GR')} περιπτώσεις` });
                    } else if (event.type === 'result') result = event;
                    else if (event.type === 'error') {
                        const streamError = new Error(event.message ||
                            'Δεν ήταν δυνατή η μαζική ενημέρωση μεταφοράς ρεπό.');
                        streamError.code = event.code || 'STAGE2_BULK_COMPLETION_FAILED';
                        throw streamError;
                    }
                };
                while (true) {
                    const chunk = await reader.read();
                    buffer += decoder.decode(chunk.value || new Uint8Array(),
                        { stream: !chunk.done });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';
                    lines.forEach(consumeLine);
                    if (chunk.done) break;
                }
                consumeLine(buffer);
                if (!result) throw new Error(
                    'Η μαζική ενημέρωση δεν επέστρεψε τελικό αποτέλεσμα.');
            } else result = await response.json();
            if (!response.ok || !result.success) {
                const refreshRequired = ['STAGE2_BULK_PREVIEW_EXPIRED',
                    'STAGE2_BULK_PREVIEW_SCOPE_MISMATCH', 'STAGE2_INPUT_CHANGED',
                    'STAGE2_BULK_PERIOD_SCOPE_MISMATCH'].includes(String(result.code || ''));
                throw new Error(refreshRequired ? 'PREVIEW_CHANGED' :
                    'Δεν ήταν δυνατή η μαζική ενημέρωση μεταφοράς ρεπό.');
            }
            for (const key of Object.keys(totals)) totals[key] += Number(result[key] || 0);
            if (Array.isArray(result.result_details)) resultDetails.push(...result.result_details);
            processed += Number(result.processed_in_batch || 0);
            hasMore = result.has_more === true;
            continuationToken = result.continuation_token || null;
            if (hasMore && (Number(result.processed_in_batch || 0) <= 0 ||
                !continuationToken || continuationToken === previousContinuationToken)) {
                throw new Error('Η μαζική ενημέρωση δεν επέστρεψε έγκυρη συνέχεια.');
            }
            if (!streamed) Swal.update({ html: `Επεξεργασία ${processed.toLocaleString(
                'el-GR')} από ${Number(preview.safe_bulk_count || 0).toLocaleString(
                'el-GR')} περιπτώσεις` });
        }
        Swal.close();
        if (progressAlert) await progressAlert;
        progressAlert = null;
        currentWeeklyHrStage2BulkLastResultDetails = resultDetails;
        const reasonLabels = {
            STAGE2_INPUT_CHANGED:
                'Τα στοιχεία της εβδομάδας άλλαξαν μετά την προεπισκόπηση',
            STAGE2_VERSION_CONFLICT:
                'Η κατάσταση της εβδομάδας άλλαξε πριν ολοκληρωθεί η ενημέρωση',
            DAILY_REVIEW_INPUT_CHANGED:
                'Μία ημερήσια εγγραφή άλλαξε πριν αποθηκευτεί η ενημέρωση',
            PERIOD_CONTROL_STATE_CONFLICT:
                'Η κατάσταση της περιόδου άλλαξε πριν ολοκληρωθεί η ενημέρωση'
        };
        const groupedReasons = new Map();
        for (const detail of resultDetails) {
            const status = String(detail?.status || '');
            const label = status === 'FAILED'
                ? 'Η ενημέρωση δεν ολοκληρώθηκε για ορισμένες περιπτώσεις'
                : reasonLabels[String(detail?.code || '')] ||
                    'Τα στοιχεία άλλαξαν πριν ολοκληρωθεί η ενημέρωση';
            groupedReasons.set(label, Number(groupedReasons.get(label) || 0) + 1);
        }
        const reasonsHtml = groupedReasons.size
            ? `<div class="mt-3 text-start"><strong>Αιτίες παραλείψεων</strong><ul class="mb-0">${[
                ...groupedReasons.entries()
            ].map(([label, count]) => `<li>${escapeHtml(label)}: ${count}</li>`).join('')}</ul></div>`
            : '';
        weeklyHrStage2BulkSubmitting = false;
        renderWeeklyHrStage2LifecycleFallback(currentEmploymentReviewLifecyclePresentation);
        await employmentReviewSwal({ icon: totals.failed || totals.stale ? 'warning' : 'success',
            title: 'Μαζική ενημέρωση μεταφοράς ρεπό',
            html: `<div>Ολοκληρώθηκαν: ${totals.applied}. ` +
                `Ήταν ήδη τακτοποιημένες: ${totals.already_completed}. ` +
                `Παραλείφθηκαν επειδή άλλαξαν στοιχεία: ${totals.stale}. ` +
                `Χρειάζονται νέο έλεγχο: ${totals.skipped_manual}. ` +
                `Δεν ολοκληρώθηκαν: ${totals.failed}.</div>${reasonsHtml}` });
        const refreshed = await loadResults({ preserveStage2BulkDiagnostics: true });
        if (refreshed === false) await employmentReviewSwal({ icon: 'warning',
            title: 'Η προβολή δεν ανανεώθηκε',
            text: 'Η ενημέρωση ολοκληρώθηκε, αλλά η προβολή δεν ανανεώθηκε. ' +
                'Κάντε νέα Αναζήτηση για να δείτε την τρέχουσα κατάσταση.' });
    } catch (error) {
        if (progressAlert) { Swal.close(); await progressAlert; progressAlert = null; }
        const changed = error?.message === 'PREVIEW_CHANGED';
        await employmentReviewSwal(changed
            ? { icon: 'warning', title: 'Απαιτείται νέα Αναζήτηση',
                text: 'Τα στοιχεία έχουν αλλάξει από την τελευταία αναζήτηση. Κάντε νέα Αναζήτηση πριν συνεχίσετε.' }
            : { icon: 'error', title: 'Η μαζική ενημέρωση απέτυχε',
                text: 'Δεν ήταν δυνατή η ολοκλήρωση της μαζικής ενημέρωσης. Δοκιμάστε ξανά.' });
    } finally {
        weeklyHrStage2BulkSubmitting = false;
        renderWeeklyHrStage2LifecycleFallback(currentEmploymentReviewLifecyclePresentation);
    }
}

function renderWeeklyHrStage2LifecycleFallback(lifecycle) {
    const container = document.getElementById('policyPreviewGroupsContainer');
    const stage = lifecycle?.stages?.STAGE2;
    if (!container || !stage) return false;
    const canonicalPayloads = typeof currentCanonicalLifecyclePayloads === 'undefined' ? [] : currentCanonicalLifecyclePayloads;
    const frozenPayloads = canonicalPayloads.filter(payload => payload.lifecycle_projection?.finalized_authoritative);
    if (frozenPayloads.length) {
        const records = frozenPayloads.flatMap(payload => {
            const saved = payload.lifecycle_projection.stages?.stage2 || {};
            return [
                ...(saved.stored_decisions || []).map(record => ({ record,
                    label: canonicalDecisionTypeLabel(record.decision_type) })),
                ...(saved.stored_transfers || []).map(record => ({ record, label: 'Εφαρμοσμένη μεταφορά ρεπό' }))
            ];
        });
        container.innerHTML = '<div class="small">Αποθηκευμένες αποφάσεις και μεταφορές της οριστικοποιημένης περιόδου.</div>' +
            (records.length ? records.map(({ record, label }) => '<div class="border rounded p-2 mt-2">' +
                escapeHtml(record.employee_kodikos || '') + ' · ' + escapeHtml(formatStage1DateKey(record.week_start)) +
                ' · ' + escapeHtml(label) + '</div>').join('') :
                '<div class="text-muted small mt-2">Δεν περιλαμβάνονται σχετικές καταχωρίσεις στο αποθηκευμένο στιγμιότυπο.</div>');
        return true;
    }
    if (stage.business_status === 'DEFERRED_TO_NEXT_PERIOD') {
        container.innerHTML = '<div class="text-info-emphasis small">' +
            'Η εβδομάδα θα εξεταστεί στην επόμενη περίοδο, όταν θα υπάρχουν πλήρη εβδομαδιαία στοιχεία.</div>';
        return true;
    }
    if (renderWeeklyHrStage2BulkSummary(container)) {
        container.querySelector('.weekly-hr-stage2-bulk-complete')?.addEventListener(
            'click', previewWeeklyHrStage2BulkFromUi);
        container.querySelector('.weekly-hr-stage2-exceptions-prev')?.addEventListener(
            'click', () => loadWeeklyHrStage2BulkPreview(currentPolicyPreviewBaseParams,
                Math.max(1, Number(currentWeeklyHrStage2BulkPreview.exception_page || 1) - 1)));
        container.querySelector('.weekly-hr-stage2-exceptions-next')?.addEventListener(
            'click', () => loadWeeklyHrStage2BulkPreview(currentPolicyPreviewBaseParams,
                Number(currentWeeklyHrStage2BulkPreview.exception_page || 1) + 1));
        return true;
    }
    if (Number(stage.pending_count || 0) <= 0) {
        const referred = canonicalPayloads.some(payload => {
            const weekStage = payload.lifecycle_projection?.stages?.stage2;
            return weekStage?.business_status === 'COMPLETED' && weekStage.resolution_route === 'STAGE3_HUMAN_DECISION';
        });
        if (referred && lifecycle.stages.STAGE3?.enabled) {
            container.innerHTML = '<div class="small employment-review-stage2-empty">Δεν υπάρχει επιλέξιμη μεταφορά ΡΕΠΟ για την ημέρα. ' +
                '<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" ' +
                'data-employment-review-attention-stage="STAGE3">Μετάβαση στο Στάδιο 3</button></div>';
            return true;
        }
        container.innerHTML = '<div class="text-muted small employment-review-stage2-empty">' +
            'Δεν υπάρχουν εκκρεμείς μεταφορές ρεπό.</div>';
        return true;
    }
    const items = Array.isArray(stage.pending_items) ? stage.pending_items : [];
    const reasons = Array.isArray(stage.pending_reasons) ? stage.pending_reasons : [];
    const structuredItemHtml = items.filter((item) => item.source && item.target)
        .map((item) => {
            const sourceCards = (item.source.card_intervals || []).map((interval) =>
                `${interval.start || '—'}–${interval.end || '—'}`).join(', ') || 'καμία';
            const targetCards = (item.target.card_intervals || []).map((interval) =>
                `${interval.start || '—'}–${interval.end || '—'}`).join(', ') || 'καμία';
            const approved = item.decision_state === 'APPROVED_PENDING_APPLY';
            const nonWorkTerms = stage2LifecycleNonWorkTerms(
                item.source.declaration_classification);
            const command = item.decision_command || {};
            const hasDecisionCommand = item.decision_state === 'NONE' &&
                command.proposal_id && command.expected_source_id &&
                command.expected_target_id && command.expected_proposal_version &&
                command.expected_choice_code;
            const stateUnavailable = (item.reasons || []).includes(
                'STAGE2_DECISION_STATE_UNAVAILABLE');
            const applyMessages = {
                RUNTIME_DISABLED: 'Η εφαρμογή δεν είναι ακόμη ενεργοποιημένη.',
                INDEXES_NOT_READY: 'Η ασφαλής εφαρμογή δεν είναι ακόμη διαθέσιμη.',
                NOT_AUTHORIZED: 'Δεν έχετε δικαίωμα εφαρμογής.'
            };
            return `<article class="employment-review-stage2-proposal" data-proposal-id="${escapeHtml(item.proposal_id || '')}">
                <div class="fw-semibold">${approved
                    ? 'Η μεταφορά ρεπό εγκρίθηκε. Εκκρεμεί η εφαρμογή της αλλαγής.'
                    : `Βρέθηκε ${escapeHtml(nonWorkTerms.declared)} στις ${escapeHtml(formatStage1DateKey(item.source.date))} με πραγματική εργασία βάσει κάρτας ${escapeHtml(sourceCards)}.`}</div>
                <div>${escapeHtml(formatStage1DateKey(item.source.date))}: ${escapeHtml(stage2LifecycleClassificationLabel(item.source.declaration_classification))} → ${escapeHtml(stage2LifecycleClassificationLabel(item.proposal.source_new_classification))}</div>
                <div>${escapeHtml(formatStage1DateKey(item.target.date))}: ${escapeHtml(stage2LifecycleClassificationLabel(item.target.declaration_classification))} → ${escapeHtml(stage2LifecycleClassificationLabel(item.proposal.target_new_classification))} (κάρτες: ${escapeHtml(targetCards)})</div>
                ${approved
                    ? `<div class="small text-muted">${escapeHtml(applyMessages[item.apply_state] || '')}</div>`
                    : `<div class="mt-2">Ελέγξτε αν η ${escapeHtml(formatStage1DateKey(item.target.date))} ήταν πράγματι ${escapeHtml(nonWorkTerms.received)} που δόθηκε αντί ${escapeHtml(nonWorkTerms.insteadOf)} της ${escapeHtml(formatStage1DateKey(item.source.date))}.</div>`}
                ${stateUnavailable
                    ? '<div class="alert alert-warning py-2 mt-2 mb-0">Δεν ήταν δυνατή η ασφαλής φόρτωση της τρέχουσας πρότασης. Η περίπτωση παραμένει ανοιχτή και δεν είναι διαθέσιμη για απόφαση.</div>' : ''}
                ${hasDecisionCommand && userCanRecordRepoTransferDecision()
                    ? `<div class="hr-review-decision-actions mt-2">
                        <button type="button" class="btn stage2-lifecycle-decision-btn employment-review-action-btn employment-review-action-success" data-decision-code="APPROVE_PROPOSAL">Αποδοχή πρότασης</button>
                        <button type="button" class="btn stage2-lifecycle-decision-btn employment-review-action-btn employment-review-action-danger" data-decision-code="REJECT_PROPOSAL">Δεν ισχύει</button>
                    </div>` : ''}
                ${approved && item.can_apply === true && item.decision_id &&
                    userCanApplyRepoTransferDecision()
                    ? `<button type="button" class="btn btn-sm stage2-lifecycle-apply-btn employment-review-action-btn employment-review-action-success mt-2">Εφαρμογή εγκεκριμένης μεταφοράς</button>` : ''}
            </article>`;
        }).join('');
    if (structuredItemHtml) {
        container.innerHTML = structuredItemHtml;
        items.filter((item) => item.source && item.target).forEach((item, index) => {
            const article = container.querySelectorAll?.(
                '.employment-review-stage2-proposal')?.[index];
            const command = item.decision_command || {};
            const group = {
                group_id: command.proposal_id,
                pair_contract: { proposal_version: command.expected_proposal_version,
                    choice_code: command.expected_choice_code },
                items: [
                    { role: 'SOURCE_BECOMES_WORK',
                        prodhlomena_oraria_id: command.expected_source_id,
                        employee_kodikos: item.employee_kodikos,
                        hmeromhnia: item.source.date,
                        current_category: item.canonical_source?.current_category,
                        kathgoria_ergasias: item.canonical_source?.current_category,
                        proposed_values: item.canonical_source?.proposed_values || {} },
                    { role: 'TARGET_BECOMES_REPO',
                        prodhlomena_oraria_id: command.expected_target_id,
                        employee_kodikos: item.employee_kodikos,
                        hmeromhnia: item.target.date,
                        current_category: item.canonical_target?.current_category,
                        kathgoria_ergasias: item.canonical_target?.current_category,
                        proposed_values: item.canonical_target?.proposed_values || {} }
                ]
            };
            article?.querySelectorAll?.('.stage2-lifecycle-decision-btn').forEach((button) =>
                button.addEventListener('click', async () => {
                    if (button.disabled) return;
                    let recorded = false;
                    try {
                        recorded = await submitRepoTransferDecision(group,
                            String(button.dataset.decisionCode || ''), { mode: 'hr' });
                    } catch (error) {
                        await employmentReviewSwal({ icon: 'error',
                            title: 'Δεν καταγράφηκε η απόφαση',
                            text: error?.message || 'Η καταγραφή απέτυχε.' });
                        return;
                    }
                    if (recorded === true) {
                        try {
                            await loadResults();
                        } catch (_refreshError) {
                            await employmentReviewSwal({ icon: 'warning',
                                title: 'Η απόφαση καταγράφηκε, αλλά η προβολή δεν ανανεώθηκε.',
                                text: 'Πατήστε ξανά “Αναζήτηση” πριν από οποιαδήποτε νέα ενέργεια.' });
                        }
                    }
                }));
            const applyButton = article?.querySelector?.('.stage2-lifecycle-apply-btn');
            applyButton?.addEventListener('click', async () => {
                let applied = false;
                try {
                    applied = await submitRepoTransferApply(
                        group, item.decision_id, applyButton);
                } catch (error) {
                    await employmentReviewSwal({ icon: 'error',
                        title: 'Δεν εφαρμόστηκε η μεταφορά',
                        text: error?.message || 'Η εφαρμογή απέτυχε.' });
                    return;
                }
                if (applied !== true) {
                    return;
                }
                try {
                    await loadResults();
                } catch (_refreshError) {
                    await employmentReviewSwal({ icon: 'warning',
                        title: 'Η εφαρμογή ολοκληρώθηκε, αλλά η προβολή δεν ανανεώθηκε.',
                        text: 'Πατήστε ξανά “Αναζήτηση” πριν από οποιαδήποτε νέα ενέργεια.' });
                }
            });
        });
        return true;
    }
    const hasDatedItems = items.some((item) => Boolean(item.date));
    const rows = items.length
        ? items.map((item) => `<tr>
            <td>${escapeHtml(item.employee_kodikos)}</td>
            <td>${escapeHtml(formatStage1DateKey(item.week_start))}–${escapeHtml(
                formatStage1DateKey(item.week_end))}</td>
            ${hasDatedItems ? `<td>${escapeHtml(item.date ? formatStage1DateKey(item.date) : '—')}</td>` : ''}
            <td>${escapeHtml(item.pending_count || 0)}</td>
            <td>${escapeHtml((item.reasons || []).map(getStage2LifecycleReasonLabel).join(' · '))}</td>
        </tr>`).join('')
        : `<tr><td colspan="${hasDatedItems ? 5 : 4}">${escapeHtml(reasons.map(
            getStage2LifecycleReasonLabel).join(' · ') ||
            `${stage.pending_count} εκκρεμότητες μεταφοράς ρεπό`)}</td></tr>`;
    container.innerHTML = `
        <section class="card border rounded employment-review-stage2-lifecycle-fallback"
            aria-label="Εκκρεμότητες μεταφοράς ρεπό">
            <div class="card-body py-2">
                <div class="fw-semibold mb-2">Εκκρεμότητες Μεταφοράς Ρεπό</div>
                <div class="table-responsive"><table class="table table-sm table-bordered mb-0">
                    <thead><tr><th>Κωδικός</th><th>Εβδομάδα</th>
                        ${hasDatedItems ? '<th>Ημερομηνία</th>' : ''}
                        <th>Εκκρεμότητες</th><th>Αιτία</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table></div>
            </div>
        </section>`;
    return true;
}

function getStage2LifecycleReasonLabel(reasonCode, showUnknownCode = true) {
    if (typeof EmploymentReviewGuidance !== 'undefined') {
        return EmploymentReviewGuidance.describe(String(reasonCode || '').trim()).message;
    }
    const key = String(reasonCode || '').trim();
    if (key === 'REPO_TRANSFER_DECISION_REQUIRED') {
        return 'Απαιτείται απόφαση για τη συνδεδεμένη πρόταση μεταφοράς ρεπό.';
    }
    const knownLabel = policyPreviewReasonLabels[key] || atomicRepoTransferDiagnosticLabels[key];
    if (knownLabel) return knownLabel;
    return 'Δεν προσδιορίστηκε συγκεκριμένη αιτία. Ζητήστε τεχνικό έλεγχο πριν συνεχίσετε.';
}

const STAGE3_NON_WORK_DEFAULT_REASON =
    'Μετά από έλεγχο του προδηλωμένου ωραρίου, των πραγματικών στοιχείων απασχόλησης και του καθεστώτος μερικής/εκ περιτροπής απασχόλησης, η ημέρα χαρακτηρίζεται ως ΜΗ ΕΡΓΑΣΙΑ. Δεν προέκυψε άδεια, ασθένεια ή απουσία.';

function stage3ClassificationOptions(item) {
    const labels = { LEAVE: 'ΑΔΕΙΑ', SICKNESS: 'ΑΣΘΕΝΕΙΑ', ABSENCE: 'ΑΠΟΥΣΙΑ',
        NON_WORK: 'ΜΗ ΕΡΓΑΣΙΑ', REST_REPO: 'ΡΕΠΟ' };
    return '<option value="">Επιλέξτε</option>' + (item.allowed_classifications || [])
        .map((value) => `<option value="${value}">${labels[value]}</option>`).join('');
}

function updateStage3LeaveCategoryVisibility(classificationSelect) {
    const stage3Row = classificationSelect?.closest('[data-stage3-row-id]');
    const leaveCategorySelect = stage3Row?.querySelector('.weekly-hr-stage3-leave-category');
    if (!leaveCategorySelect) return null;
    leaveCategorySelect.classList.toggle('d-none',
        !['LEAVE', 'SICKNESS'].includes(classificationSelect.value));
    return leaveCategorySelect;
}

function stage3DecisionClassificationLabel(value) {
    return { LEAVE: 'Άδεια', SICKNESS: 'Ασθένεια', ABSENCE: 'Απουσία',
        NON_WORK: 'Μη εργασία', REST_REPO: 'Ρεπό προς επιβεβαίωση', ΑΔΕΙΑ: 'Άδεια', ΑΣΘΕΝΕΙΑ: 'Ασθένεια',
        ΑΠΟΥΣΙΑ: 'Απουσία', ΜΕ: 'Μη εργασία', ΑΝ: 'Ρεπό', ΡΕΠΟ: 'Ρεπό', ΕΡΓ: 'Εργασία' }[
        String(value || '').trim().toUpperCase()] || '';
}

function stage3WeekKey(value = {}) {
    return [value.employee_id || value.employee_kodikos || '', value.week_start || '',
        value.week_end || ''].join('|');
}

function stage3PayloadForItem(item, payloads = [...weeklyHrStage1Payloads.values(), ...currentCanonicalLifecyclePayloads]) {
    const key = stage3WeekKey(item);
    return (payloads || []).find((payload) => stage3WeekKey(payload?.scope || {}) === key) || null;
}

function groupStage3PendingItems(items = [], payloads) {
    const groups = new Map();
    for (const item of items) {
        const key = stage3WeekKey(item);
        if (!groups.has(key)) {
            const payload = stage3PayloadForItem(item, payloads);
            groups.set(key, { key, payload, scope: payload?.scope || item,
                employee_name: payload?.employee_name || '', pending_items: [] });
        }
        groups.get(key).pending_items.push(item);
    }
    return [...groups.values()].map((group) => ({ ...group,
        pending_items: group.pending_items.sort(compareLifecyclePendingItems) }));
}

function buildStage3EmployeeNameLookup(rows = currentReviewRows) {
    const names = new Map();
    for (const row of rows || []) {
        const name = String(row?.employee_name || row?.employeeName ||
            `${row?.eponymo || ''} ${row?.onoma || ''}`).trim();
        if (!name) continue;
        [row?.kodikos, row?.employee_kodikos, row?.employee_id, row?.ergazomenos_id]
            .map((value) => String(value || '').trim()).filter(Boolean)
            .forEach((key) => names.set(key, name));
    }
    return names;
}

function stage3EmployeeDisplayName(group = {}, names = new Map()) {
    const payloadName = String(group.employee_name || '').trim();
    if (payloadName && !/^Εργαζόμενος$/i.test(payloadName)) return payloadName;
    const identifiers = [group.scope?.employee_kodikos, group.scope?.employee_id]
        .map((value) => String(value || '').trim()).filter(Boolean);
    return identifiers.map((identifier) => names.get(identifier)).find(Boolean) || 'Εργαζόμενος';
}

function stage3WeekDay(payloads, date) {
    let firstStoredDay;
    for (const payload of payloads) {
        const contextRow = payload.stage1_context_rows?.find(item => stage1DateKey(item.hmeromhnia) === date);
        if (contextRow) return { payload, row: contextRow, frozen: true };
        const row = stage1RowForDate(payload, date);
        if (!row) continue;
        if (row.authoritative_source === 'FROZEN_FINALIZED' || row.period_finalized === true) {
            return { payload, row, frozen: true };
        }
        firstStoredDay ??= { payload, row, frozen: false };
    }
    return firstStoredDay || { payload: payloads[0] };
}

function stage3WeekIntervals(row, prefix = '', suffix = '') {
    return [1, 2, 3].map(index => ({
        start: String(row[`${prefix}apo_ora_0${index}${suffix}`] ?? '').trim(),
        end: String(row[`${prefix}eos_ora_0${index}${suffix}`] ?? '').trim()
    })).filter(interval => interval.start || interval.end);
}

function stage3WeekTimeText(intervals, hours) {
    const time = formatPolicyPreviewHours(hours);
    return [stage1IntervalsText(intervals), time === '-' ? '' : `${time.replace('.', ',')} ώρες`]
        .filter(Boolean).join(' / ') || '—';
}

function stage3DayName(dateKey) {
    const names = ['ΚΥΡ', 'ΔΕΥ', 'ΤΡΙ', 'ΤΕΤ', 'ΠΕΜ', 'ΠΑΡ', 'ΣΑΒ'];
    const date = new Date(`${dateKey}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? '' : names[date.getUTCDay()];
}

function stage3IntervalsText(row = {}, prefix = '') {
    return [1, 2, 3].map((index) => ({
        start: String(row?.[`${prefix}apo_ora_0${index}`] || ''),
        end: String(row?.[`${prefix}eos_ora_0${index}`] || '')
    })).filter((interval) => interval.start || interval.end)
        .map((interval) => `${interval.start || '—'}–${interval.end || '—'}`).join(', ');
}

function stage3HoursText(value) {
    return formatPolicyPreviewHours(Number(value || 0)).replace('.', ',');
}

function stage3DeclaredPresentation(row = {}, daily = {}, pendingItem = {}) {
    const intervals = stage3IntervalsText(row) || (pendingItem.declared_intervals || [])
        .map((interval) => `${interval.start || '—'}–${interval.end || '—'}`).join(', ');
    if (intervals) {
        const hours = daily.declared_hours ?? pendingItem.declared_hours ?? row.ores_ergasias ?? 0;
        return `${intervals} / ${stage3HoursText(hours)} ώρες`;
    }
    if (row.repo === true || String(row.kathgoria_ergasias || '').trim().toUpperCase() === 'ΑΝ') {
        return 'ΡΕΠΟ';
    }
    return 'Δεν υπάρχει προδηλωμένο ωράριο';
}

function stage3ActualWorkPresentation(row = {}, daily = {}, pendingItem = {}) {
    const cards = stage3IntervalsText(row, 'cards_');
    const hours = daily.actual_work_hours ?? pendingItem.actual_work_hours ??
        row.ores_pragmatikhs_ergasias_apologistika ?? 0;
    return `${cards || 'Χωρίς κάρτες'} / ${stage3HoursText(hours)} ώρες`;
}

function stage3DailyPresentation(group, dateKey) {
    return (group.payload?.stage1_daily_presentation || [])
        .find((item) => stage1DateKey(item.date) === dateKey) || {};
}

function stage3ApologistikoClassification(row = {}, daily = {}) {
    return weeklyHrDailyClassificationLabel(row, daily);
}

function stage3HasExistingSafetyState(row = {}, pendingItem = {}) {
    const values = [pendingItem.actual_work_status, row.actual_work_status,
        row.effective_profile_resolution_reason, ...(pendingItem.reasons || [])]
        .map((value) => String(value || '').toUpperCase());
    return row.effective_profile_resolution_blocked === true || values.some((value) =>
        /AMBIGUOUS|INCOMPLETE|UNRESOLVED|BLOCKED|UNSAFE|INVALID|ORPHAN/.test(value));
}

function stage3StatusBadges(row, classification, actualHours, pendingItem) {
    const badges = [];
    const apologistiko = classification.toUpperCase();
    const possibleLeave = String(row.kathgoria_adeias_apologistika || '').trim() === 'POSSIBLE_LEAVE';
    if (row.repo_apologistika === true || ['ΑΝ', 'ΡΕΠΟ'].includes(apologistiko)) badges.push('ΡΕΠΟ');
    if (row.adeia_apologistika === true && !possibleLeave) badges.push('ΑΔΕΙΑ');
    if (row.astheneia_apologistika === true) badges.push('ΑΣΘΕΝΕΙΑ');
    if (row.apousia_apologistika === true) badges.push('ΑΠΟΥΣΙΑ');
    if (row.argia_apologistika === true || row.argia === true) badges.push('ΑΡΓΙΑ');
    if (Number(actualHours) > 0 || apologistiko === 'ΕΡΓ') badges.push('ΕΡΓΑΣΙΑ');
    if (possibleLeave) badges.push('ΠΙΘΑΝΗ ΑΔΕΙΑ');
    if (stage3HasExistingSafetyState(row, pendingItem || {})) badges.push('ΑΜΦΙΣΗΜΑ ΣΤΟΙΧΕΙΑ');
    if (pendingItem) badges.push('ΠΡΟΣ ΑΠΟΦΑΣΗ');
    return [...new Set(badges)];
}

function stage3DecisionReason(item = {}) {
    if (item.rest_decision_message) return item.rest_decision_message;
    if (stage3HasExistingSafetyState({}, item)) {
        return 'Ελλιπή ή αμφίσημα στοιχεία.';
    }
    if (Number(item.declared_hours || 0) > 0) {
        return 'Δηλωμένη εργασία χωρίς οριστικό χαρακτηρισμό.';
    }
    if (Number(item.actual_work_hours || 0) === 0) {
        return 'Δεν προέκυψε πραγματική εργασία.';
    }
    return 'Πιθανή άδεια χωρίς οριστικό χαρακτηρισμό.';
}

function stage3DecisionExplanation(item = {}) {
    const facts = item.presentation_facts || {};
    const allowedLabels = { LEAVE: 'Άδεια', SICKNESS: 'Ασθένεια', ABSENCE: 'Απουσία',
        NON_WORK: 'Μη εργασία', REST_REPO: 'Ρεπό προς επιβεβαίωση' };
    const allowed = (item.allowed_classifications || []).map((value) => allowedLabels[value])
        .filter(Boolean);
    const lines = [];
    if (facts.declared_work_present === true) {
        lines.push({ type: 'information', text: `Υπήρχε προδηλωμένη εργασία ${stage3HoursText(
            facts.declared_hours ?? item.declared_hours)} ωρών.` });
    }
    if (facts.actual_work_missing === true) {
        lines.push({ type: 'information',
            text: 'Δεν προέκυψε πραγματική εργασία από κάρτες ή άλλα διαθέσιμα στοιχεία.' });
    }
    if (facts.weekly_rest_missing_count > 0) {
        lines.push({ type: 'decision', text: `Απαιτούμενες αναπαύσεις: ${facts.weekly_rest_required_count}. ` +
            `Τεκμηριωμένες: ${facts.weekly_rest_recognized_count}. Ελλείπουσες: ${facts.weekly_rest_missing_count}. ` +
            'Η απουσία κάρτας δεν αποδεικνύει ανάπαυση. Επιβεβαιώστε ρητά ποιες ημέρες ήταν ρεπό.' });
    }
    if (facts.weekly_rest_already_satisfied === true) {
        lines.push({ type: 'resolved',
            text: 'Η εβδομαδιαία ανάπαυση έχει ήδη καλυφθεί σε άλλη ημέρα της φυσικής εβδομάδας, επομένως η συγκεκριμένη ημέρα δεν χρειάζεται να χαρακτηριστεί ως ΡΕΠΟ.' });
    } else {
        lines.push({ type: 'information',
            text: 'Δεν προέκυψε ασφαλής αυτόματη τελική ταξινόμηση για τη συγκεκριμένη ημέρα.' });
    }
    if (stage3HasExistingSafetyState({}, item)) {
        lines.push({ type: 'blocker',
            text: 'Ορισμένα διαθέσιμα στοιχεία είναι ελλιπή ή αμφίσημα και χρειάζονται προσεκτική ανθρώπινη εξέταση.' });
    }
    lines.push({ type: 'decision', text: `Χρειάζεται τελικός χαρακτηρισμός από τον υπεύθυνο προσωπικού${
        allowed.length ? `: ${allowed.join(', ')}.` : '.'}` });
    return lines;
}

function stage3DecisionExplanationHtml(item = {}) {
    return `<div class="stage3-decision-explanation">${stage3DecisionExplanation(item)
        .map((line) => `<div class="stage3-decision-explanation-line stage3-decision-explanation-${escapeHtml(
            line.type)}">${escapeHtml(line.text)}</div>`).join('')}</div>`;
}

function renderStage3WeekRow(sources, dateKey, pendingByDate, activeDate) {
    const { payload, row, frozen } = stage3WeekDay(sources, dateKey);
    const readOnly = !pendingByDate;
    const dateAttribute = readOnly ? 'data-readonly-week-date' : 'data-stage3-week-date';
    const dateCells = `<td class="text-nowrap">${escapeHtml(formatStage1DateKey(dateKey))}</td><td>${escapeHtml(stage3DayName(dateKey))}</td>`;
    if (!isEmploymentReviewDateOwned(sources[0], dateKey) || !isEmploymentReviewDateOwned(payload, dateKey)) {
        return `<tr ${dateAttribute}="${dateKey}">${dateCells}${'<td class="employment-review-outside-employment"></td>'.repeat(readOnly ? 4 : 5)}</tr>`;
    }
    const daily = !frozen && payload ? stage1DailyPresentationForDate(payload, dateKey) || {} : {};
    const pendingItem = pendingByDate?.get(dateKey) || null;
    const dateScope = payload?.employment_date_scope || payload?.lifecycle_projection?.employment_date_scope || {};
    const currentPeriodWritable = row && !frozen && row.authoritative_read_only !== true &&
        (dateScope.authoritative_date_set || []).includes(dateKey) &&
        pendingItem?.authoritative_read_only !== true;
    const contextOnly = (dateScope.context_only_dates || []).includes(dateKey);
    const declared = stage3WeekIntervals(row || {});
    const cards = stage3WeekIntervals(row || {}, 'cards_');
    const actual = stage3WeekIntervals(row || {}, '', '_apologistika');
    const actualHours = row?.ores_pragmatikhs_ergasias_apologistika;
    const declaredRest = row?.repo === true || String(row?.kathgoria_ergasias || '').trim() === 'ΑΝ';
    const cardsText = stage1IntervalsText(cards) || '—';
    const incompleteCard = cards.some(pair => !pair.start || !pair.end);
    const classification = row ? weeklyHrDailyClassificationLabel(row, daily, frozen) : 'Χωρίς στοιχεία';
    const status = stage3StatusBadges(row || {}, classification, actualHours, pendingItem).map((label) =>
        `<span class="badge ${label === 'ΠΡΟΣ ΑΠΟΦΑΣΗ' ? 'text-bg-warning' :
            label === 'ΑΜΦΙΣΗΜΑ ΣΤΟΙΧΕΙΑ' ? 'text-bg-danger' : 'text-bg-secondary'} me-1">${label}</span>`
    ).join('') || '<span class="text-muted">—</span>';
    const ownershipLabel = currentPeriodWritable
        ? '<div class="small text-primary mt-1">Τρέχουσα περίοδος — επιτρέπεται απόφαση</div>'
        : contextOnly ? '<div class="small text-muted mt-1">Άλλη περίοδος — μόνο πλαίσιο</div>' : '';
    const guidance = readOnly ? '' : employmentReviewGuidanceAttributes(payload, 'STAGE3', dateKey);
    return `<tr class="${pendingItem || dateKey === activeDate ? 'table-warning stage3-pending-day' : ''} ${contextOnly
        ? 'table-secondary stage3-context-only-day' : ''}" ${dateAttribute}="${dateKey}" ${weeklyHrRepoCandidateAttributes(payload, dateKey, classification)}>
        <td class="text-nowrap" ${guidance}>${escapeHtml(formatStage1DateKey(dateKey))}${employmentReviewGuidanceInfo(guidance)}</td><td>${escapeHtml(stage3DayName(dateKey))}</td>
        <td>${escapeHtml(declaredRest && !declared.length ? 'ΡΕΠΟ' : stage3WeekTimeText(declared, row?.ores_ergasias))}</td>
        <td>${escapeHtml(cardsText)}${incompleteCard ? '<div class="small">Ελλιπές χτύπημα</div>' : ''}</td>
        <td>${escapeHtml(stage3WeekTimeText(actual, actualHours))}</td>
        <td>${escapeHtml(classification)}${weeklyHrRepoCandidateBadge(payload, dateKey)}</td>
        ${readOnly ? '' : `<td>${status}${ownershipLabel}</td>`}
    </tr>`;
}

function renderStage3WeekTable(sources, dates, { pendingByDate, activeDate } = {}) {
    return `<div class="table-responsive" tabindex="0" role="region" aria-label="Στοιχεία εβδομάδας — κύλιση πίνακα">
        <table class="table table-sm table-bordered align-middle mb-0 weekly-hr-stage3-table">
            <thead><tr><th>Ημερομηνία</th><th>Ημέρα</th><th>Προδηλωμένο ωράριο</th><th>Κάρτες</th>
                <th>Πραγματική εργασία</th><th>Απολογιστικός χαρακτηρισμός</th>${pendingByDate ? '<th>Κατάσταση</th>' : ''}</tr></thead>
            <tbody>${dates.map(date => renderStage3WeekRow(sources, date, pendingByDate, activeDate)).join('')}</tbody>
        </table></div>`;
}

function stage3DecisionCauseHtml(item) {
    if (item.rest_decision_message) return `<div>${escapeHtml(item.rest_decision_message)}</div>`;
    return `<strong>Γιατί απαιτείται απόφαση:</strong>${
            (item.presentation_facts?.weekly_rest_candidate_dates || []).includes(item.date)
                ? `<div>Η απουσία κάρτας δεν αποδεικνύει ανάπαυση. Χρειάζεται ρητή απόφαση προσωπικού.</div>
                    <details class="mt-1"><summary>Αναλυτική εξήγηση</summary>${stage3DecisionExplanationHtml(item)}</details>`
                : stage3DecisionExplanationHtml(item)}`;
}

function renderStage3DecisionItem(group, item) {
    const readOnly = item.authoritative_read_only === true;
    if (!readOnly && (item.cross_period_rest || item.rest_decision_action) && !isWeeklyHrStage3BulkEligible(item)) {
        return `<tr class="table-secondary stage3-decision-item" data-stage3-row-id="${escapeHtml(item.row_id)}" ${weeklyHrRepoCandidateAttributes(group.payload, item.date, 'ΠΙΘ. ΑΔΕΙΑ')}>
            <td></td><td>${escapeHtml(formatStage1DateKey(item.date))}${weeklyHrRepoCandidateBadge(group.payload, item.date)}</td><td>${escapeHtml(stage3DayName(item.date))}</td>
            <td colspan="4">${item.cross_period_rest ? 'Εκκρεμεί χαρακτηρισμός ημέρας προηγούμενης περιόδου. Απαιτείται έλεγχος και των δύο περιόδων.' : 'Εκκρεμεί ρητή επιλογή της συγκεκριμένης υποψήφιας ημέρας ως ΡΕΠΟ.'}</td>
            <td colspan="2">${(item.cross_period_rest_eligible || item.rest_decision_eligible)
                ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-cross-period-rest" data-row-id="${escapeHtml(item.row_id)}">ΡΕΠΟ</button>`
                : 'Δεν επιβεβαιώθηκε επιτρεπτή ανάπαυση από τους ισχύοντες εβδομαδιαίους όρους.'}</td></tr>`;
    }

    const row = (group.payload?.rows || []).find((candidate) =>
        stage1DateKey(candidate.hmeromhnia) === item.date) || {};
    const daily = stage3DailyPresentation(group, item.date);
    const eligible = isWeeklyHrStage3BulkEligible(item);
    const employeeName = stage3EmployeeDisplayName(group, buildStage3EmployeeNameLookup());
    const guidanceAttributes = employmentReviewGuidanceAttributes(group.payload, 'STAGE3',
        item.date, false, item.reasons || []);
    const guidanceDetails = `<template data-stage3-guidance-details data-row-id="${escapeHtml(item.row_id)}" data-date="${escapeHtml(item.date)}"><div class="employment-review-stage3-guidance-details">
        ${stage3DecisionCauseHtml(item)}
    </div></template>`;
    return `<tr class="table-warning stage3-decision-item" data-stage3-row-id="${escapeHtml(item.row_id)}">
        <td class="stage3-decision-select">${eligible ? `<input type="checkbox" class="form-check-input weekly-hr-stage3-bulk-select"
            data-row-id="${escapeHtml(item.row_id)}" ${weeklyHrStage3BulkSelected.has(String(item.row_id)) ? 'checked' : ''}
            aria-label="Επιλογή ${escapeHtml(formatStage1DateKey(item.date))} για ${escapeHtml(employeeName)}">` : ''}</td>
        <td><strong>${escapeHtml(formatStage1DateKey(item.date))}</strong><br>
            <span class="badge text-bg-warning">ΠΡΟΣ ΑΠΟΦΑΣΗ</span>${weeklyHrRepoCandidateBadge(group.payload, item.date)}</td>
        <td>${escapeHtml(stage3DayName(item.date))}</td>
        <td>${escapeHtml(item.employment_label || 'Άγνωστο')}</td>
        <td>${escapeHtml(stage3DeclaredPresentation(row, daily, item))}</td>
        <td>${escapeHtml(stage3ActualWorkPresentation(row, daily, item))}</td>
        <td class="small stage3-decision-reason" ${guidanceAttributes}>${guidanceAttributes
            ? `<div class="employment-review-stage3-cause-summary">${escapeHtml(stage3DecisionReason(item))}</div>
                ${employmentReviewGuidanceInfo(guidanceAttributes, true)}${guidanceDetails}`
            : stage3DecisionCauseHtml(item)}</td>
        <td class="stage3-decision-classification"><select class="form-select form-select-sm weekly-hr-stage3-classification"
                data-row-id="${escapeHtml(item.row_id)}"${readOnly ? ' disabled' : ''}>${stage3ClassificationOptions(item)}</select>
            <select class="form-select form-select-sm mt-1 weekly-hr-stage3-leave-category d-none"
                data-row-id="${escapeHtml(item.row_id)}"${readOnly ? ' disabled' : ''}>${stage1LeaveCategoryOptions('')}</select></td>
        <td class="stage3-decision-action">${readOnly && item.write_disabled_code === 'ERGANI_CALCULATION_REQUIRED'
            ? '<div class="small mb-1">Εκκρεμεί επιβεβαίωση του πληρωτέου χρόνου. Η αποθήκευση απαιτεί επίκαιρο αποτέλεσμα υπολογισμού.</div>' : ''}
            <div class="stage3-decision-actions">${eligible && (item.allowed_classifications || []).includes('REST_REPO')
            ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary weekly-hr-stage3-repo" data-row-id="${escapeHtml(item.row_id)}" title="Χαρακτηρισμός ως ΡΕΠΟ">ΡΕΠΟ</button>` : ''}<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-stage3-resolve"
            data-row-id="${escapeHtml(item.row_id)}" title="Προεπισκόπηση απόφασης"${readOnly ? ' disabled' : ''}>Προεπισκόπηση</button></div></td></tr>`;
}

function stage3BoundaryWeekGuidance(group = {}) {
    const contextDates = group.payload?.employment_date_scope?.context_only_dates || [];
    if (!contextDates.length) return '';
    return '<div class="small text-muted border-start border-3 ps-2 mb-2 stage3-boundary-week-guidance">' +
        'Η εβδομάδα περιλαμβάνει ημέρες από άλλη περίοδο. ' +
        'Οι ημέρες αυτές εμφανίζονται μόνο για πλαίσιο και δεν αλλάζουν από εδώ.</div>';
}

function stage3WeeklyRestSummary(group = {}) {
    const item = (group.pending_items || []).find(item =>
        (item.presentation_facts?.weekly_rest_candidate_dates || []).includes(item.date));
    const facts = item?.presentation_facts || {};
    return `<div class="stage3-weekly-rest-summary mb-2">Εβδομαδιαίες αναπαύσεις:
        απαιτούμενες <strong>${escapeHtml(facts.weekly_rest_required_count ?? '—')}</strong> ·
        τεκμηριωμένες <strong>${escapeHtml(facts.weekly_rest_recognized_count ?? '—')}</strong> ·
        ελλείπουσες <strong>${escapeHtml(facts.weekly_rest_missing_count ?? '—')}</strong>.
        Η επιλογή ρεπό απαιτεί επιβεβαίωση από τον υπεύθυνο προσωπικού.</div>`;
}

let weeklyHrStage3Dropdowns;
function initializeStage3Dropdowns() {
    if (!weeklyHrStage3Dropdowns && window.createEmployeeHistoryProposalDropdowns) {
        weeklyHrStage3Dropdowns=window.createEmployeeHistoryProposalDropdowns({
            root:document.body,selector:'#weeklyHrStage3Container select:not([multiple]), .stage3-correction-editor select:not([multiple]), .stage3-week-modal select:not([multiple])',
            panelId:'weekly-hr-stage3-options',panelClass:'weekly-hr-day-leave-options',containEscape:true,restoreFocus:true
        });
    }
}

function renderWeeklyHrStage3(lifecycle) {
    const container = document.getElementById('weeklyHrStage3Container');
    if (!container) return;
    const items = lifecycle?.stages?.STAGE3?.pending_items || [];
    const groups = groupStage3PendingItems(items);
    pruneWeeklyHrStage3BulkSelection(items);
    const employeeNames = buildStage3EmployeeNameLookup();
    const toolbar = items.some(item => item.authoritative_read_only !== true) ? renderWeeklyHrStage3BulkToolbar() : '';
    container.innerHTML = groups.length
        ? `${toolbar}${groups.map((group) => {
            return `<section class="border rounded px-2 py-2 mb-2 stage3-week-group" data-stage3-week-key="${escapeHtml(group.key)}">
                <div class="stage3-employee-heading mb-2">
                    <div class="stage3-employee-identity"><strong class="stage3-employee-name">${escapeHtml(
                        stage3EmployeeDisplayName(group, employeeNames))}</strong>
                        <span class="stage3-employee-code">Κωδικός: ${escapeHtml(
                            group.scope.employee_kodikos || '')}</span></div>
                    <div class="stage3-week-summary" ${employmentReviewGuidanceAttributes(group.payload, 'STAGE3')}>${employmentReviewGuidanceInfo(employmentReviewGuidanceAttributes(group.payload, 'STAGE3'))}<strong>Εβδομάδα:</strong> ${escapeHtml(
                        formatStage1DateKey(group.scope.week_start))}–${escapeHtml(
                        formatStage1DateKey(group.scope.week_end))} · <button type="button" class="badge text-bg-warning border-0 stage3-open-week" data-stage3-week-key="${escapeHtml(group.key)}">${escapeHtml(
                            group.pending_items.length)} προς απόφαση</button></div>
                </div>
                ${stage3BoundaryWeekGuidance(group)}${stage3WeeklyRestSummary(group)}
                </section>`;
        }).join('')}`
        : '<div class="text-muted small employment-review-stage3-empty">Δεν υπάρχουν ανέλεγκτες πιθανές άδειες.</div>';
    if (typeof currentWeeklyHrStage2BulkPreview !== 'undefined' &&
        currentWeeklyHrStage2BulkPreview?.safe_automatic_count > 0 && userCanRecordCanonicalDecision()) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm employment-review-action-btn employment-review-action-primary mb-2';
        button.textContent = 'Προεπισκόπηση χαρακτηρισμών ημερών';
        button.addEventListener('click', previewWeeklyHrStage2BulkFromUi);
        container.prepend(button);
    }
    if (groups.length) container.insertAdjacentHTML('afterbegin', renderWeeklyHrRepoCandidatesSummary(groups));
    container.querySelectorAll('.stage3-open-week').forEach(button => button.addEventListener('click', () =>
        openStage3WeekDetails(button.dataset.stage3WeekKey, button.dataset.stage3TargetRowId)));
    renderStage3RepoUndoActions(container);
    initializeStage3Dropdowns();
}

function openStage3WeekDetails(key, targetRowId = '') {
    const items=currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || [];
    const group=groupStage3PendingItems(items.filter(item=>stage3WeekKey(item)===key))[0];
    if (!group) return;
    const pendingByDate=new Map(group.pending_items.map(item=>[item.date,item]));
    const dates=enumerateStage1DateKeys(group.scope.week_start,group.scope.week_end);
    const sources = stage3ReadOnlyWeekSources(group);
    const hasWeekDetails = dates.some(date => stage3WeekDay(sources, date).row);
    let weekRead;
    const readWeek = () => hasWeekDetails ? sources : (weekRead ||= fetchStage3ReadOnlyWeek(group));
    void employmentReviewSwal({title:stage3EmployeeDisplayName(group,buildStage3EmployeeNameLookup()),
        html:`<section class="stage3-week-modal stage3-week-group" data-stage3-week-key="${escapeHtml(key)}"><p>Κωδικός: ${escapeHtml(group.scope.employee_kodikos || '')} · Εβδομάδα: ${escapeHtml(formatStage1DateKey(group.scope.week_start))}–${escapeHtml(formatStage1DateKey(group.scope.week_end))} <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary stage3-readonly-week-open">Εμφάνιση εβδομάδας</button></p>                <div class="table-responsive stage3-decisions-table-wrapper" tabindex="0" role="region" aria-label="Αποφάσεις για πιθανές άδειες — κύλιση πίνακα"><table class="table table-sm table-bordered align-middle mb-0 weekly-hr-stage3-decisions-table">
                    <colgroup>
                        <col class="stage3-col-select"><col class="stage3-col-date"><col class="stage3-col-day">
                        <col class="stage3-col-day-status"><col class="stage3-col-declared">
                        <col class="stage3-col-actual"><col class="stage3-col-reason">
                        <col class="stage3-col-classification"><col class="stage3-col-action">
                    </colgroup>
                    <thead><tr><th><span class="visually-hidden">Επιλογή</span></th><th>Ημερομηνία</th><th>Ημέρα</th><th>Καθεστώς ημέρας</th>
                        <th>Προδηλωμένο ωράριο</th><th>Πραγματική εργασία / κάρτες</th><th>Αιτία</th>
                        <th>Τελικός χαρακτηρισμός</th><th>Ενέργεια</th></tr></thead>
                    <tbody>${group.pending_items.map((item) => renderStage3DecisionItem(group, item)).join('')}</tbody>
                </table></div>
                <button type="button" class="btn btn-link btn-sm px-0 mt-1 stage3-week-context-toggle"
                    aria-expanded="false">Εμφάνιση όλης της εβδομάδας</button>
                <div class="stage3-full-week-context d-none" data-stage3-full-week-context="${escapeHtml(group.key)}">
                    ${hasWeekDetails ? renderStage3WeekTable(sources, dates, { pendingByDate }) : ''}
                </div></section>`,
        showConfirmButton:false,showCloseButton:true,
        customClass:{popup:'employment-review-stage3-week-popup'},
        didOpen:()=>{
            restoreStage3DayDrafts(Swal.getHtmlContainer());
            initializeStage3Dropdowns();
            const container = Swal.getHtmlContainer();
            container?.querySelector('.stage3-readonly-week-open')?.addEventListener('click', event => {
                void openStage3ReadOnlyWeek(group, targetRowId || group.pending_items[0]?.row_id, event.currentTarget, readWeek);
            });
            if (!hasWeekDetails) {
                container?.querySelector('.stage3-week-context-toggle')?.addEventListener('click', async () => {
                    const context = container.querySelector('.stage3-full-week-context');
                    const loaded = await readWeek();
                    context.innerHTML = renderStage3WeekTable(loaded, dates, { pendingByDate });
                }, { once: true });
            }
            if (targetRowId) {
                const target=Swal.getHtmlContainer()?.querySelector(`[data-stage3-row-id="${CSS.escape(String(targetRowId))}"]`);
                target?.setAttribute('tabindex','-1');target?.focus({preventScroll:true});
                target?.scrollIntoView({block:'center'});
            }
        },willClose:()=>weeklyHrStage3Dropdowns?.close()});
}

function stage3ReadOnlyWeekSources(group, payloads = [
    ...weeklyHrStage1Payloads.values(), ...(weeklyHrStage1LazyLoad?.options?.storedPayloads || []), group.payload
]) {
    const scope=group.scope || {};
    return payloads
        .filter(payload=>payload && (scope.employee_id
            ? String(payload.scope?.employee_id)===String(scope.employee_id)
            : scope.employee_kodikos && String(payload.scope?.employee_kodikos)===String(scope.employee_kodikos)) &&
            ['team','company_kod','ypokatasthma'].every(key=>!scope[key] || !payload.scope?.[key] || String(scope[key])===String(payload.scope[key])) &&
            stage1DateKey(payload.scope?.week_start)===stage1DateKey(scope.week_start) &&
            stage1DateKey(payload.scope?.week_end)===stage1DateKey(scope.week_end));
}

async function fetchStage3ReadOnlyWeek(group) {
    const { employee_id, employee_kodikos, week_start, week_end, ypokatasthma } = group.scope;
    try {
        const payload = await fetchWeeklyHrStage1({ employee_id, employee_kodikos, week_start, week_end, ypokatasthma });
        return stage3ReadOnlyWeekSources(group, [payload]);
    } catch (error) {
        console.warn('[stage3ReadOnlyWeek]', error);
        return [];
    }
}

async function openStage3ReadOnlyWeek(group, activeRowId, button, readWeek) {
    if (button.disabled) return;
    button.disabled=true;
    try {
        const sources = await readWeek();
        if (!button.isConnected) return;
        const dates = enumerateStage1DateKeys(group.scope.week_start, group.scope.week_end);
        const activeDate = group.pending_items.find(item => String(item.row_id) === String(activeRowId))?.date;
        let modal=document.getElementById('stage3ReadOnlyWeekModal');
        if (!modal) {
            modal=document.createElement('div');modal.id='stage3ReadOnlyWeekModal';modal.className='modal fade';modal.tabIndex=-1;
            modal.setAttribute('aria-label','Εβδομαδιαία προβολή μόνο για ανάγνωση');document.body.append(modal);
            modal.addEventListener('keydown',event=>event.stopPropagation());
        }
        modal.innerHTML=`<div class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable"><div class="modal-content">
            <div class="modal-header"><div><h5 class="modal-title">Εμφάνιση εβδομάδας — ${escapeHtml(stage3EmployeeDisplayName(group,buildStage3EmployeeNameLookup()))}</h5>
            <p class="mb-0">${escapeHtml(group.scope.employee_kodikos)} · ${escapeHtml(formatStage1DateKey(group.scope.week_start))}–${escapeHtml(formatStage1DateKey(group.scope.week_end))} · Μόνο ανάγνωση</p></div>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Κλείσιμο εβδομάδας"></button></div>
            <div class="modal-body">${renderStage3WeekTable(sources, dates, { activeDate })}</div></div></div>`;
        const base=Number(getComputedStyle(button.closest('.swal2-container')).zIndex) || 1060;
        modal.style.zIndex=String(base+2);
        modal.addEventListener('hidden.bs.modal',()=>{modal.querySelector('.modal-body')?.replaceChildren();button.focus({preventScroll:true});},{once:true});
        bootstrap.Modal.getOrCreateInstance(modal).show(button);
        const backdrop=[...document.querySelectorAll('.modal-backdrop')].at(-1);
        if (backdrop) backdrop.style.zIndex=String(base+1);
    } finally { button.disabled=false; }
}

function selectVisibleStage3Days() {
    const container=document.getElementById('weeklyHrStage3Container');
    const visibleKeys=new Set([...container.querySelectorAll('.stage3-open-week')]
        .filter(button=>!button.closest('[hidden], .d-none')).map(button=>button.dataset.stage3WeekKey));
    const items=currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || [];
    for (const item of items) if (visibleKeys.has(stage3WeekKey(item)) && isWeeklyHrStage3BulkEligible(item))
        weeklyHrStage3BulkSelected.add(String(item.row_id));
    document.querySelectorAll('.weekly-hr-stage3-bulk-select').forEach(checkbox=>{
        checkbox.checked=weeklyHrStage3BulkSelected.has(String(checkbox.dataset.rowId));
        checkbox.closest('tr')?.classList.toggle('table-info',checkbox.checked);
    });
}

function renderStage3RepoUndoActions(container) {
    const canUndo = canRecordCanonicalEmploymentDecision();
    const versionedUndo = stage1PayloadsForDisplay().some(payload => payload.repo_undo_items?.some(row =>
        row.versioned_week_reassessment === true));
    // A changed previous-period dependency can invalidate the active reconstruction
    // after a confirmed save. Keep its recorded decisions visible without bypassing
    // either period's write protections or starting an automatic undo preview.
    const awaitingReassessment = !canUndo &&
        currentEmploymentPeriodControl?.effective_mode === 'HISTORICAL_RECONSTRUCTION_STALE';
    if (!canUndo && !versionedUndo && !(awaitingReassessment &&
        document.getElementById('canRecordRepoTransferDecision')?.value === '1')) return;
    const holder = document.createElement('div');
    holder.className = 'stage3-recorded-decisions d-grid gap-2 mt-2';
    container.append(holder);
    const seen = new Set();
    const payloads = new Map(stage1PayloadsForDisplay().map(payload =>
        [weeklyHrStage1Key(payload.scope), payload]));
    for (const payload of currentCanonicalLifecyclePayloads) {
        const key = weeklyHrStage1Key(payload.scope);
        payloads.set(key, { ...payloads.get(key), ...payload });
    }
    for (const payload of payloads.values()) {
        const candidates = new Set(payload.repo_undo_candidate_ids || []);
        for (const row of payload.repo_undo_items || payload.rows || []) {
            if (seen.has(String(row._id))) continue;
            if (row.undo_available !== true || !candidates.has(String(row._id))) {
                if (row.undo_reason) {
                    const unavailable=document.createElement('section');
                    unavailable.className='stage3-undo-diagnostic small text-muted w-100';
                    const summary=document.createElement('p');summary.className='stage3-recorded-summary mb-1';
                    summary.textContent=`${payload.employee_name || row.kodikos || ''} · ${formatStage1DateKey(row.hmeromhnia)} · ${weeklyHrStage3BulkClassificationLabel(row.undo_classification || 'REST_REPO')}`;
                    unavailable.append(summary);
                    if (canUndo && crossPeriodRestWorkflowEnabled() && row.restore_for_decision_available === true) {
                        const reopen=document.createElement('button');reopen.type='button';
                        reopen.className='btn btn-sm employment-review-action-btn employment-review-action-warning';
                        reopen.textContent='Επαναφορά προς νέα απόφαση';
                        reopen.addEventListener('click',async()=>{
                            if (reopen.disabled) return;
                            await runCrossPeriodRestDialog('UNDO',{...payload.scope,row_id:String(row._id),
                                decision_date:stage1DateKey(row.hmeromhnia),undo_repo:true,restore_for_decision:true},reopen);
                        });
                        unavailable.append(reopen);
                    }
                    if (canUndo && crossPeriodRestWorkflowEnabled() && row.correction_available === true &&
                        row.correction_classifications?.length) {
                        const edit=document.createElement('button');edit.type='button';
                        edit.className='btn btn-sm employment-review-action-btn employment-review-action-warning';
                        edit.textContent='Διόρθωση χαρακτηρισμού';unavailable.append(edit);
                        edit.addEventListener('click',()=>{
                        const form=document.createElement('form');
                        form.className='stage3-correction-editor text-start d-grid gap-2';
                        form.setAttribute('data-no-loader','');
                        const state=document.createElement('p');state.className='w-100 mb-0';
                        state.textContent=`${payload.employee_name || stage3EmployeeDisplayName(payload,buildStage3EmployeeNameLookup())} · Κωδικός: ${row.kodikos || payload.scope.employee_kodikos || ''} · ${formatStage1DateKey(row.hmeromhnia)} · Υφιστάμενος χαρακτηρισμός: ${weeklyHrStage3BulkClassificationLabel(row.undo_classification || 'REST_REPO')}${row.kathgoria_adeias_apologistika ? ' / '+row.kathgoria_adeias_apologistika : ''}`;
                        const classification=document.createElement('select');classification.className='form-select';classification.setAttribute('aria-label','Νέος χαρακτηρισμός');
                        for(const value of row.correction_classifications){const option=document.createElement('option');option.value=value;option.textContent=weeklyHrStage3BulkClassificationLabel(value);classification.append(option);}
                        const category=document.createElement('select');category.className='form-select';category.setAttribute('aria-label','Κατηγορία άδειας ή ασθένειας');category.innerHTML=stage1LeaveCategoryOptions('');
                        const categoryWrap=document.createElement('div');categoryWrap.append(category);
                        const updateCategory=()=>{categoryWrap.hidden=!['LEAVE','SICKNESS'].includes(classification.value);category.hidden=categoryWrap.hidden;category.required=!category.hidden;};classification.addEventListener('change',updateCategory);updateCategory();
                        const label=document.createElement('label');label.className='flex-grow-1';label.textContent='Αιτιολογία διόρθωσης';
                        const reason=document.createElement('textarea');reason.required=true;reason.className='form-control';reason.rows=2;reason.value='Διόρθωση λόγω λανθασμένου αρχικού χαρακτηρισμού της ημέρας.';label.append(reason);
                        const correct=document.createElement('button');correct.type='submit';
                        correct.className='btn btn-sm employment-review-action-btn employment-review-action-warning';
                        correct.textContent='Προεπισκόπηση διόρθωσης';
                        form.append(state,classification,categoryWrap,label,correct);
                        form.addEventListener('submit',async event=>{
                            event.preventDefault();if(correct.disabled || !reason.value.trim())return;
                            correct.disabled=true;
                            try {
                                const command=weeklyHrStage3BulkPreviewCommand([{...payload.scope,employee_kodikos:row.kodikos,
                                    row_id:String(row._id),date:stage1DateKey(row.hmeromhnia)}],classification.value,category.hidden?'':category.value);
                                if (!command) { await employmentReviewSwal({icon:'warning',title:'Η προεπισκόπηση διόρθωσης σταμάτησε',text:'Δεν προσδιορίστηκε η περίοδος αναζήτησης για την επιλεγμένη ημέρα. Δεν αποθηκεύτηκε αλλαγή. 1. Εκτελέστε νέα Αναζήτηση. 2. Ανοίξτε ξανά τη διόρθωση χαρακτηρισμού.'}); return; }
                                const outcome=await previewWeeklyHrStage3Bulk({...command,correction:true,reason_or_notes:reason.value.trim()},
                                    weeklyHrStage3BulkClassificationLabel(row.undo_classification || 'REST_REPO'),
                                    {employee_name:payload.employee_name || stage3EmployeeDisplayName(payload,buildStage3EmployeeNameLookup()),employee_kodikos:row.kodikos || payload.scope.employee_kodikos,date:stage1DateKey(row.hmeromhnia),category:row.kathgoria_adeias_apologistika || ''});
                                if (outcome?.cancelled) void openEditor();
                            }
                            finally {correct.disabled=false;}
                        });
                        const openEditor=()=>employmentReviewSwal({title:'Διόρθωση χαρακτηρισμού',html:form,
                            showConfirmButton:false,showCancelButton:false,showCloseButton:true,
                            didOpen:()=>initializeStage3Dropdowns(),
                            willClose:()=>weeklyHrStage3Dropdowns?.close()});
                        void openEditor();
                        });
                    }
                    if (!unavailable.querySelector('button')) { const status=document.createElement('p');status.className='mb-0';status.textContent='Δεν υπάρχει διαθέσιμη ενέργεια για αυτή την ημέρα.';unavailable.append(status); }
                    holder.append(unavailable);seen.add(String(row._id));
                }
                continue;
            }
            seen.add(String(row._id));
            const command = { ...payload.scope, row_id: String(row._id),
                decision_date: stage1DateKey(row.hmeromhnia), undo_repo: true,
                ...(row.versioned_week_reassessment ? { versioned_week_reassessment: true } : {}) };
            const button = document.createElement('button');
            button.type = 'button';
            button.disabled = !canUndo && !row.versioned_week_reassessment;
            button.className = 'btn btn-sm employment-review-action-btn employment-review-action-warning';
            button.textContent = 'Αναίρεση χαρακτηρισμού';
            const recorded=document.createElement('section');recorded.className='stage3-undo-diagnostic';
            const heading=document.createElement('p');heading.className='stage3-recorded-summary mb-1';
            heading.textContent=`${payload.employee_name || row.kodikos || ''} · ${formatStage1DateKey(command.decision_date)} · ${weeklyHrStage3BulkClassificationLabel(row.undo_classification)}`;
            recorded.append(heading);
            button.addEventListener('click', async () => {
                if (button.disabled) return;
                if (crossPeriodRestWorkflowEnabled() && !row.versioned_week_reassessment) { await runCrossPeriodRestDialog('UNDO', command, button,{employee_name:payload.employee_name || stage3EmployeeDisplayName(payload,buildStage3EmployeeNameLookup()),employee_kodikos:row.kodikos || payload.scope.employee_kodikos,date:command.decision_date,classification:weeklyHrStage3BulkClassificationLabel(row.undo_classification || 'REST_REPO'),category:row.kathgoria_adeias_apologistika || ''}); return; }
                button.disabled = true;
                try {
                    let preview;
                    const pendingPreview = sendStage3RepoUndo(command).then(
                        value => ({ value }), error => ({ error }));
                    const answer = await employmentReviewSwal({ icon: 'question',
                        title: 'Αναίρεση χαρακτηρισμού',
                        text: `Θα επανέλθει ο προηγούμενος χαρακτηρισμός της ${formatStage1DateKey(command.decision_date)}.`,
                        showCancelButton: true, confirmButtonText: 'Ναι, αναίρεση χαρακτηρισμού', cancelButtonText: 'Επιστροφή',
                        showLoaderOnConfirm: true,
                        preConfirm: async () => {
                            const outcome = await pendingPreview;
                            if (outcome.error || !outcome.value?.undo_available) {
                                Swal.showValidationMessage(outcome.error?.message || 'Δεν επιβεβαιώθηκε διαθέσιμη αναίρεση. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε την ημέρα. 2. Ζητήστε έλεγχο από την υποστήριξη.');
                                return false;
                            }
                            preview = outcome.value;
                            return true;
                        } });
                    if (!answer.isConfirmed) return;
                    await sendStage3RepoUndo({ ...command, commit: true,
                        expected_input_fingerprint: preview.input_fingerprint, audit_id: preview.audit_id });
                    await loadResults();
                } catch (error) {
                    await employmentReviewSwal({ icon: 'warning', title: 'Η αναίρεση σταμάτησε', text: error.message });
                } finally { button.disabled = false; }
            });
            recorded.append(button);holder.append(recorded);
        }
    }
    if (seen.size && awaitingReassessment) {
        const notice = document.createElement('p');
        notice.className = 'small text-muted w-100 mb-0';
        notice.setAttribute('role', 'status');
        notice.textContent = 'Οι ενέργειες θα είναι διαθέσιμες μετά την επανεκτίμηση της περιόδου.';
        holder.append(notice);
    }
}

async function sendStage3RepoUndo(command) {
    const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/cross-period-rest', {
        method: 'POST', skipLoader: command.commit !== true,
        headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify(command) });
    const result = await response.json();
    if (!response.ok || !result.success) throw Object.assign(new Error(result.message ||
        'Η αναίρεση δεν επιβεβαιώθηκε. 1. Ελέγξτε το ιστορικό της ημέρας. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε. Η κατάσταση αποθήκευσης χρειάζεται επιβεβαίωση. Κωδικός αναφοράς: STAGE3_REPO_UNDO_FAILED.'), { code: result.code || '', status: response.status });
    return result;
}

function findStage3PendingItem(rowId) {
    return (currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || [])
        .find((item) => String(item.row_id) === String(rowId));
}

function isWeeklyHrStage3BulkEligible(item = {}) {
    return Boolean(String(item.row_id || '').trim() && String(item.employee_id || '').trim() &&
        String(item.date || '').trim() && String(item.week_start || '').trim() &&
        String(item.week_end || '').trim() && Array.isArray(item.allowed_classifications) &&
        item.allowed_classifications.length > 0 && item.authoritative_read_only !== true && item.versioned_week_reassessment !== true &&
        item.is_locked !== true && item.protected !== true &&
        ((item.cross_period_rest === true && crossPeriodRestWorkflowEnabled()) ||
            (item.presentation_facts?.context_only !== true && item.current_period_writable !== false)));
}

function weeklyHrStage3BulkSelectedItems() {
    return (currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || [])
        .filter((item) => weeklyHrStage3BulkSelected.has(String(item.row_id)) &&
            isWeeklyHrStage3BulkEligible(item));
}

function weeklyHrStage3BulkAllowedClassifications(items = weeklyHrStage3BulkSelectedItems()) {
    const order = ['LEAVE', 'SICKNESS', 'ABSENCE', 'NON_WORK', 'REST_REPO'];
    if (!items.length) return [];
    return order.filter((value) => items.every((item) =>
        (item.allowed_classifications || []).includes(value)));
}

function weeklyHrStage3BulkClassificationLabel(value) {
    return { LEAVE: 'ΑΔΕΙΑ', SICKNESS: 'ΑΣΘΕΝΕΙΑ', ABSENCE: 'ΑΠΟΥΣΙΑ',
        NON_WORK: 'ΜΗ ΕΡΓΑΣΙΑ', REST_REPO: 'ΡΕΠΟ' }[String(value || '')] || '';
}

function invalidateWeeklyHrStage3FrozenApply() {
    weeklyHrStage3FrozenApplyCommand = null;
    weeklyHrStage3BulkRetryPending = false;
}

function resetWeeklyHrStage3BulkState() {
    weeklyHrStage3BulkSelected.clear();
    weeklyHrStage3DayDrafts.clear();
    weeklyHrStage3BulkClassification = '';
    weeklyHrStage3BulkLeaveCategory = '';
    invalidateWeeklyHrStage3FrozenApply();
    weeklyHrStage3BulkSubmitting = false;
}

function pruneWeeklyHrStage3BulkSelection(items = []) {
    const pendingKeys=new Set(items.map(stage3DayDraftKey));
    for (const key of weeklyHrStage3DayDrafts.keys()) if (!pendingKeys.has(key)) weeklyHrStage3DayDrafts.delete(key);
    const eligible = new Set(items.filter(isWeeklyHrStage3BulkEligible)
        .map((item) => String(item.row_id)));
    [...weeklyHrStage3BulkSelected].forEach((rowId) => {
        if (!eligible.has(rowId)) weeklyHrStage3BulkSelected.delete(rowId);
    });
    const allowed = weeklyHrStage3BulkAllowedClassifications(items.filter((item) =>
        weeklyHrStage3BulkSelected.has(String(item.row_id))));
    if (!allowed.includes(weeklyHrStage3BulkClassification)) {
        weeklyHrStage3BulkClassification = '';
        weeklyHrStage3BulkLeaveCategory = '';
        invalidateWeeklyHrStage3FrozenApply();
    }
}

// Unsaved UI decisions, scoped to the existing Search lifecycle; no read cache.
const weeklyHrStage3DayDrafts=new Map();
function stage3DayDraftKey(item) { return `${item.employee_id}|${item.date}`; }
function captureStage3DayDraft(row) {
    const item=findStage3PendingItem(row?.dataset.stage3RowId);
    if (!item || !isWeeklyHrStage3BulkEligible(item)) return;
    weeklyHrStage3DayDrafts.set(stage3DayDraftKey(item),{
        row_id:String(item.row_id),classification:row.querySelector('.weekly-hr-stage3-classification')?.value || '',
        leave_category:row.querySelector('.weekly-hr-stage3-leave-category')?.value || ''});
    invalidateWeeklyHrStage3FrozenApply();updateWeeklyHrStage3BulkToolbar();
}
function restoreStage3DayDrafts(root) {
    root?.querySelectorAll('[data-stage3-row-id]').forEach(row=>{
        const item=findStage3PendingItem(row.dataset.stage3RowId),draft=item && weeklyHrStage3DayDrafts.get(stage3DayDraftKey(item));
        if (!draft || draft.row_id!==String(item.row_id)) return;
        const classification=row.querySelector('.weekly-hr-stage3-classification'),category=row.querySelector('.weekly-hr-stage3-leave-category');
        if (classification && (item.allowed_classifications || []).includes(draft.classification)) classification.value=draft.classification;
        if (category) category.value=draft.leave_category;
        updateStage3LeaveCategoryVisibility(classification);
    });
    weeklyHrStage3Dropdowns?.refresh();
}
async function applyStage3CommonDraft() {
    if (weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending) return;
    const classification=weeklyHrStage3BulkClassification,category=['LEAVE','SICKNESS'].includes(classification) ? weeklyHrStage3BulkLeaveCategory : '';
    if (!classification || (['LEAVE','SICKNESS'].includes(classification) && !category)) return;
    const conflicts=[];
    for (const item of weeklyHrStage3BulkSelectedItems()) {
        if (!(item.allowed_classifications || []).includes(classification)) { conflicts.push(item); continue; }
        const key=stage3DayDraftKey(item),prior=weeklyHrStage3DayDrafts.get(key);
        if (prior?.classification && (prior.classification!==classification || (prior.leave_category && prior.leave_category!==category))) { conflicts.push(item); continue; }
        weeklyHrStage3DayDrafts.set(key,{row_id:String(item.row_id),classification,leave_category:category});
    }
    invalidateWeeklyHrStage3FrozenApply();restoreStage3DayDrafts(document);updateWeeklyHrStage3BulkToolbar();
    if (conflicts.length) {
        await employmentReviewSwal({icon:'warning',title:'Διατηρήθηκαν διαφορετικές επιλογές',
            text:conflicts.map(item=>`${item.employee_kodikos} · ${formatStage1DateKey(item.date)}`).join(', ')+
                '. Η κοινή επιλογή δεν αντικατέστησε τις διαφορετικές ή μη συμβατές επιλογές αυτών των ημερών. Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε τις επιμέρους επιλογές. 2. Πατήστε «Αποθήκευση επιλεγμένων χαρακτηρισμών» για συνολική προεπισκόπηση ή διορθώστε τις επιλογές και εφαρμόστε ξανά τον κοινό χαρακτηρισμό.'});
        return;
    }
    await saveStage3SelectedDrafts();
}
function stage3SelectedDraftDecisions() {
    return weeklyHrStage3BulkSelectedItems().map(item=>({item,draft:weeklyHrStage3DayDrafts.get(stage3DayDraftKey(item))}));
}
async function saveStage3SelectedDrafts() {
    if (weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending) return;
    const decisions=stage3SelectedDraftDecisions();if (!decisions.length) return;
    const missing=decisions.filter(({item,draft})=>!draft || draft.row_id!==String(item.row_id) ||
        !(item.allowed_classifications || []).includes(draft.classification) ||
        (['LEAVE','SICKNESS'].includes(draft.classification) && !draft.leave_category));
    if (missing.length) {
        await employmentReviewSwal({icon:'info',title:'Συμπληρώστε τις επιλεγμένες ημέρες',
            text:missing.map(({item})=>`${item.employee_kodikos} · ${formatStage1DateKey(item.date)}`).join(', ')+
                '. Δεν αποθηκεύτηκε αλλαγή. 1. Συμπληρώστε χαρακτηρισμό και, όπου απαιτείται, κατηγορία. 2. Επιλέξτε ξανά αποθήκευση.'});return;
    }
    const command=weeklyHrStage3BulkPreviewCommand(decisions.map(({item})=>item),'MIXED','');
    if (!command) return;
    command.items=command.items.map((item,index)=>({...item,final_classification:decisions[index].draft.classification,
        leave_category:['LEAVE','SICKNESS'].includes(decisions[index].draft.classification) ? decisions[index].draft.leave_category : ''}));
    await previewWeeklyHrStage3Bulk(command);
}

function renderWeeklyHrStage3BulkToolbar() {
    const eligibleCount = (currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3
        ?.pending_items || []).filter(isWeeklyHrStage3BulkEligible).length;
    const selectedCount = weeklyHrStage3BulkSelectedItems().length;
    const allowed = weeklyHrStage3BulkAllowedClassifications();
    const options = allowed.map((value) => `<option value="${value}" ${
        weeklyHrStage3BulkClassification === value ? 'selected' : ''}>${escapeHtml(
        weeklyHrStage3BulkClassificationLabel(value))}</option>`).join('');
    const leaveVisible = ['LEAVE', 'SICKNESS'].includes(weeklyHrStage3BulkClassification);
    const bulkEnabled = crossPeriodRestWorkflowEnabled();
    const ready = bulkEnabled && selectedCount > 0 && allowed.includes(weeklyHrStage3BulkClassification) &&
        (!leaveVisible || Boolean(weeklyHrStage3BulkLeaveCategory));
    const notice = !bulkEnabled
        ? 'Η μαζική αποθήκευση δεν είναι διαθέσιμη. Δεν αποθηκεύτηκε αλλαγή. 1. Εξετάστε τις ημέρες μεμονωμένα.'
        : selectedCount > 1 && !allowed.length
            ? 'Οι επιλεγμένες ημέρες δεν έχουν κοινό επιτρεπόμενο χαρακτηρισμό. 1. Επιλέξτε χαρακτηρισμό για κάθε ημέρα χωριστά.'
            : '';
    return `<div class="weekly-hr-stage3-bulk-toolbar border rounded bg-light px-2 py-2 mb-2">
        <div class="d-flex flex-wrap align-items-end gap-2">
            <div class="btn-group btn-group-sm" role="group" aria-label="Επιλογή εγγραφών Σταδίου 3">
                <button type="button" class="btn btn-brown rounded-4 buttons-content weekly-hr-stage3-select-visible" ${eligibleCount > 0 && !weeklyHrStage3BulkSubmitting ? '' : 'disabled'}><i class="bi bi-check2-all"></i> Επιλογή όλων των ορατών</button>
                <button type="button" class="btn btn-brown rounded-4 buttons-content weekly-hr-stage3-clear-selection"><i class="bi bi-eraser"></i> Αποεπιλογή όλων</button>
            </div>
            <div class="small fw-semibold weekly-hr-stage3-selected-count" aria-live="polite">Επιλεγμένες: ${selectedCount}</div>
            <div class="weekly-hr-stage3-bulk-field"><label class="form-label small mb-1" for="weeklyHrStage3BulkClassification">Τελικός χαρακτηρισμός</label>
                <select id="weeklyHrStage3BulkClassification" class="form-select form-select-sm" ${selectedCount ? '' : 'disabled'}>
                    <option value="">Επιλέξτε...</option>${options}</select></div>
            <div class="weekly-hr-stage3-bulk-field weekly-hr-stage3-bulk-leave ${leaveVisible ? '' : 'd-none'}">
                <label class="form-label small mb-1" for="weeklyHrStage3BulkLeaveCategory">Κατηγορία άδειας</label>
                <select id="weeklyHrStage3BulkLeaveCategory" class="form-select form-select-sm">${stage1LeaveCategoryOptions(
                    weeklyHrStage3BulkLeaveCategory)}</select></div>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-stage3-bulk-preview" ${
                ready && !weeklyHrStage3BulkSubmitting ? '' : 'disabled'}>Εφαρμογή κοινού χαρακτηρισμού</button>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-stage3-save-drafts" ${!selectedCount || !bulkEnabled || weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending ? 'disabled' : ''} title="Αποθήκευση των επιμέρους επιλογών">Αποθήκευση επιλεγμένων χαρακτηρισμών</button>
            <button type="button" class="btn btn-sm btn-outline-primary weekly-hr-stage3-bulk-retry ${
                weeklyHrStage3BulkRetryPending ? '' : 'd-none'}" ${weeklyHrStage3BulkSubmitting ? 'disabled' : ''}>Συνέχιση επανεκτίμησης</button>
        </div>${notice ? `<p class="small mt-2 mb-0" role="status">${escapeHtml(notice)}</p>` : ''}</div>`;
}

function updateWeeklyHrStage3BulkToolbar() {
    const container = document.getElementById('weeklyHrStage3Container');
    const current = container?.querySelector('.weekly-hr-stage3-bulk-toolbar');
    if (!container || !current) return;
    const holder = document.createElement('div');
    holder.innerHTML = renderWeeklyHrStage3BulkToolbar();
    current.replaceWith(holder.firstElementChild);
}

async function previewCrossPeriodRestDay(rowId) {
    const item = findStage3PendingItem(rowId);
    if (!(item?.cross_period_rest_eligible || item?.rest_decision_eligible)) return;
    const command = { ypokatasthma: item.ypokatasthma, employee_id: item.employee_id,
        week_start: item.week_start, week_end: item.week_end, row_id: item.row_id, decision_date: item.date };
    if (crossPeriodRestWorkflowEnabled()) { await runCrossPeriodRestDialog('CLASSIFY', command); return; }
    const send = async body => {
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/cross-period-rest', {
            method: 'POST', skipLoader: body.commit !== true, headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken }, body: JSON.stringify(body) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Ο χαρακτηρισμός δεν αποθηκεύτηκε.');
        return result;
    };
    try {
        let preview;
        const pendingPreview = send(command).then(value => ({ value }), error => ({ error }));
        const answer = await employmentReviewSwal({ icon: 'question', title: 'Χαρακτηρισμός ως ΡΕΠΟ',
            text: `Επιλεγμένη ημέρα: ${formatStage1DateKey(item.date)}. Τα στοιχεία θα ελεγχθούν πριν από την εφαρμογή.`,
            input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
            inputValue: 'Χαρακτηρισμός ως ημέρας εβδομαδιαίας ανάπαυσης.',
            confirmButtonText: 'Εφαρμογή χαρακτηρισμού', cancelButtonText: 'Επιστροφή',
            inputValidator: value => String(value || '').trim() ? undefined : 'Συμπληρώστε αιτιολογία.',
            showLoaderOnConfirm: true,
            preConfirm: async value => {
                const outcome = await pendingPreview;
                if (outcome.error || outcome.value?.can_save === false) {
                    Swal.showValidationMessage(outcome.error?.message ||
                        (outcome.value?.save_blockers || []).map(blocker => blocker.message).join(' '));
                    return false;
                }
                preview = outcome.value;
                return String(value || '').trim();
            } });
        if (!answer.isConfirmed) return;
        await send({ ...command, commit: true, expected_input_fingerprint: preview.input_fingerprint,
            expected_stage3_version: preview.stage3_version, reason_or_notes: String(answer.value || '').trim(),
            request_id: `cross-rest:${crypto.randomUUID()}` });
        await loadResults();
    } catch (error) { await employmentReviewSwal({ icon: 'warning', title: 'Ο χαρακτηρισμός ως ΡΕΠΟ σταμάτησε', text: error.message }); }
}

function focusWeeklyHrStage1StaleAfterStage3Save() {
    const staleCount = stage1PayloadsForDisplay().filter((payload) =>
        weeklyHrStage1BusinessStatus(payload) === 'STALE').length;
    if (!staleCount) return 0;
    Object.assign(stage1DisplayFilters, {
        employeeQuery: '', status: 'STALE',
        leave: false, sickness: false, absence: false
    });
    weeklyHrStage1Selected.clear();
    pruneHiddenWeeklyHrStage1Selections();
    renderWeeklyHrStage1Presentation();
    const stage1Collapse = document.querySelector(
        '[data-workflow-stage="STAGE1"] .accordion-collapse'
    );
    if (stage1Collapse) {
        bootstrap.Collapse.getOrCreateInstance(stage1Collapse, { toggle: false }).show();
    }
    return staleCount;
}

function stage3DecisionPreviewHtml(item, decision = {}) {
    const payload = stage3PayloadForItem(item);
    const group = { payload, scope: payload?.scope || item };
    const sourceRow = (payload?.rows || []).find((candidate) =>
        stage1DateKey(candidate.hmeromhnia) === item.date) || {};
    const daily = stage3DailyPresentation(group, item.date);
    const possibleLeavePending = String(sourceRow.kathgoria_adeias_apologistika || '').trim() ===
        'POSSIBLE_LEAVE';
    const before = possibleLeavePending ? 'Χωρίς οριστικό χαρακτηρισμό' :
        stage3DecisionClassificationLabel(stage3ApologistikoClassification(sourceRow, daily)) ||
            'Χωρίς οριστικό χαρακτηρισμό';
    const after = stage3DecisionClassificationLabel(decision.selection) ||
        'Χωρίς επιλεγμένο χαρακτηρισμό';
    const leaveCategory = String(decision.leaveCategoryLabel || '').trim();
    return `<div class="text-start stage3-decision-preview">
        <div class="stage3-decision-preview-identity"><strong>${escapeHtml(
            payload?.employee_name || 'Εργαζόμενος')}</strong><br>
            <span>Κωδικός: ${escapeHtml(item.employee_kodikos ||
                payload?.scope?.employee_kodikos || '')}</span><br>
            <span>${escapeHtml(formatStage1DateKey(item.date))}</span></div>
        <div class="stage3-decision-preview-section"><strong>Τι διαπιστώθηκε</strong>
            ${stage3DecisionExplanationHtml(item)}</div>
        <div class="stage3-decision-preview-section"><strong>Τι θα αλλάξει</strong>
            <div class="stage3-decision-before-after">
                <div><span class="small text-muted">Πριν</span><strong>${escapeHtml(before)}</strong></div>
                <div class="stage3-decision-arrow" aria-hidden="true">→</div>
                <div><span class="small text-muted">Μετά</span><strong>${escapeHtml(after)}</strong></div>
            </div>
            ${['LEAVE', 'SICKNESS'].includes(decision.selection) && leaveCategory
                ? `<div class="small mt-2"><strong>Κατηγορία άδειας:</strong> ${escapeHtml(
                    leaveCategory)}</div>` : ''}
        </div></div>`;
}

async function previewWeeklyHrStage3Decision(rowId) {
    const item = findStage3PendingItem(rowId);
    const row = document.querySelector(`[data-stage3-row-id="${CSS.escape(String(rowId))}"]`);
    const selection = row?.querySelector('.weekly-hr-stage3-classification')?.value || '';
    const leaveCategory = row?.querySelector('.weekly-hr-stage3-leave-category')?.value || '';
    if (!item || item.authoritative_read_only === true || !selection) return;
    if (['LEAVE', 'SICKNESS'].includes(selection) && !leaveCategory) {
        await employmentReviewSwal({ icon: 'warning',
            title: 'Απαιτείται κατηγορία άδειας/ασθένειας' });
        return;
    }
    if (crossPeriodRestWorkflowEnabled() && !item.versioned_week_reassessment)
        return previewWeeklyHrStage3Bulk(weeklyHrStage3BulkPreviewCommand([item], selection, leaveCategory));
    const leaveCategorySelect = row?.querySelector('.weekly-hr-stage3-leave-category');
    const leaveCategoryLabel = leaveCategorySelect?.selectedOptions?.[0]?.textContent || '';
    const preview = await employmentReviewSwal({ icon: 'info', title: 'Προεπισκόπηση απόφασης',
        html: stage3DecisionPreviewHtml(item, { selection, leaveCategoryLabel }),
        input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
        inputValue: selection === 'REST_REPO' ? 'Χαρακτηρισμός ως ημέρας εβδομαδιαίας ανάπαυσης.' :
            selection === 'NON_WORK' ? STAGE3_NON_WORK_DEFAULT_REASON :
            'Τελική εξέταση πιθανής άδειας στο Στάδιο 3.',
        confirmButtonText: 'Εφαρμογή χαρακτηρισμού', cancelButtonText: 'Επιστροφή',
        inputAttributes: { rows: '3' },
        customClass: { popup: 'employment-review-stage3-preview-popup',
            confirmButton: 'class-success' },
        inputValidator: (value) => String(value || '').trim() ? undefined :
            'Η αιτιολογία είναι υποχρεωτική.' });
    if (!preview.isConfirmed) return;
    return submitWeeklyHrStage3Decision(item, { selection, leaveCategory,
        reasonOrNotes: String(preview.value || '').trim() });
}

async function submitWeeklyHrStage3Decision(item, { selection, leaveCategory, reasonOrNotes }) {
    const stopProcessing = showEmploymentReviewProcessing('Αποθήκευση χαρακτηρισμού');
    let saved = false;
    let notice;
    try {
        const response = await fetchEmploymentReviewWrite(
            '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/resolve-day', {
                method: 'POST', skipLoader: true, headers: { 'Content-Type': 'application/json',
                    'CSRF-Token': csrfToken },
                body: JSON.stringify({ ypokatasthma: item.ypokatasthma,
                    employee_id: item.employee_id, week_start: item.week_start,
                    week_end: item.week_end,
                    ...(item.period_start && item.period_end ? {
                        period_start: item.period_start, period_end: item.period_end
                    } : {}), row_id: item.row_id,
                    decision_date: item.date,
                    expected_input_fingerprint: item.input_fingerprint,
                    expected_stage3_version: Number(item.expected_stage3_version || 0),
                    ...(item.versioned_week_reassessment ? { versioned_week_reassessment: true } : {}),
                    final_classification: selection, leave_category: leaveCategory,
                    reason_or_notes: reasonOrNotes,
                    request_id: `stage3-ui:${crypto.randomUUID()}` })
            });
        const result = await response.json();
        if (!response.ok || result?.success !== true || result.resolved !== true) {
            throw Object.assign(new Error(result?.message), {
                code: result?.code, actionSaved: result?.save_state === 'NOT_SAVED' ? false : null
            });
        }
        saved = true;
        if (await loadResults() !== true) throw new Error('STAGE3_REFRESH_FAILED');
        const staleCount = focusWeeklyHrStage1StaleAfterStage3Save();
        notice = { icon: 'success', title: 'Ο χαρακτηρισμός αποθηκεύτηκε',
            text: staleCount > 0
                ? `Τα στάδια ανανεώθηκαν. ${staleCount === 1 ? 'Μία εβδομάδα χρειάζεται' : `${staleCount} εβδομάδες χρειάζονται`} επανέλεγχο στο Στάδιο 1.`
                : 'Τα στάδια του Ελέγχου Απασχολήσεων ανανεώθηκαν.' };
    } catch (error) {
        if (saved) {
            console.warn('[stage3DecisionRefresh]', error);
            notice = { icon: 'warning', title: 'Ο χαρακτηρισμός αποθηκεύτηκε',
                text: 'Η ανανέωση των σταδίων σταμάτησε. 1. Πατήστε «Αναζήτηση». 2. Ελέγξτε την κατάσταση της ημέρας και τις εκκρεμότητες των σταδίων.' };
        } else {
            console.warn('[stage3DecisionSave]', error.code || error.name);
            const rejected = error.actionSaved === false;
            notice = { icon: rejected ? 'error' : 'warning',
                title: rejected ? 'Ο χαρακτηρισμός δεν αποθηκεύτηκε' : 'Η αποθήκευση του χαρακτηρισμού δεν επιβεβαιώθηκε',
                text: error.code && error.message ? error.message
                    : 'Η εφαρμογή δεν έλαβε επιβεβαίωση αποθήκευσης. 1. Πατήστε «Αναζήτηση». 2. Ελέγξτε την ημέρα και το ιστορικό της πριν επαναλάβετε τον χαρακτηρισμό.' };
        }
    } finally {
        stopProcessing();
    }
    await employmentReviewSwal(notice);
}

function weeklyHrStage3BulkPreviewCommand(items = weeklyHrStage3BulkSelectedItems(), classification = weeklyHrStage3BulkClassification, leaveCategory = weeklyHrStage3BulkLeaveCategory) {
    if (!items.length) return null;
    const first = items[0];
    const periodStart = stage1DateKey(currentPolicyPreviewBaseParams?.get('apo_hmeromhnia'));
    const periodEnd = stage1DateKey(currentPolicyPreviewBaseParams?.get('eos_hmeromhnia'));
    if (!periodStart || !periodEnd) return null;
    return { ypokatasthma: first.ypokatasthma, period_start: periodStart,
        period_end: periodEnd, final_classification: classification,
        leave_category: ['LEAVE', 'SICKNESS'].includes(classification)
            ? leaveCategory : '',
        items: items.map((item) => ({ employee_id: item.employee_id,
            employee_kodikos: item.employee_kodikos, week_start: item.week_start,
            week_end: item.week_end, row_id: item.row_id, decision_date: item.date,
            expected_input_fingerprint: item.input_fingerprint,
            expected_stage3_version: Number(item.expected_stage3_version || 0) })) };
}

function weeklyHrStage3InvalidItemsHtml(items = []) {
    return `<div class="text-start stage3-bulk-invalid-items">${items.map((item) => {
        const pending = findStage3PendingItem(item.row_id);
        const payload = stage3PayloadForItem(pending);
        const names = buildStage3EmployeeNameLookup(currentReviewRows);
        const employeeName = String(item.employee_name || payload?.employee_name ||
            names.get(String(pending?.employee_kodikos || item.employee_kodikos || '')) ||
            names.get(String(pending?.employee_id || '')) || '').trim();
        const employeeCode = item.employee_kodikos || pending?.employee_kodikos || '';
        return `<div class="border-bottom py-2"><strong>${employeeName
            ? `${escapeHtml(employeeName)} — ` : ''}Κωδικός: ${escapeHtml(employeeCode)}</strong><br>
            <span>${escapeHtml(formatStage1DateKey(item.decision_date))}</span><br>
            ${payload?.scope ? `<span>Εβδομάδα: ${escapeHtml(formatStage1DateKey(payload.scope.week_start))}–${escapeHtml(formatStage1DateKey(payload.scope.week_end))}</span><br>` : ''}
            <div class="text-muted">${typeof EmploymentReviewGuidanceUi !== 'undefined'
                ? EmploymentReviewGuidanceUi.failureHtml(item, { readOnly: true, showReference: false })
                : escapeHtml('Δεν προσδιορίστηκε η αιτία. 1. Εκτελέστε νέα «Αναζήτηση». 2. Αν το πρόβλημα παραμένει, ζητήστε τεχνικό έλεγχο. Δεν αποθηκεύτηκε αλλαγή από τον έλεγχο.')}</div></div>`;
    }).join('')}</div>`;
}

function weeklyHrStage3BulkPreviewHtml(preview = {}) {
    const employees = new Map();
    for (const item of preview.items || []) {
        const key = String(item.employee_id || item.employee_kodikos || '');
        if (!employees.has(key)) employees.set(key, { name: item.employee_name || 'Εργαζόμενος',
            code: item.employee_kodikos || '', items: [] });
        employees.get(key).items.push(item);
    }
    const selectedLabel = weeklyHrStage3BulkClassificationLabel(preview.classification);
    const automaticLabel = (value) => value === 'REST_REPO'
        ? 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ' : 'ΜΗ ΕΡΓΑΣΙΑ';
    const entries = [...employees.values()].map((employee) =>
        `<div class="stage3-bulk-preview-employee"><strong>${escapeHtml(employee.name)}${
            employee.code ? ` — Κωδικός: ${escapeHtml(employee.code)}` : ''}</strong>
            <ul class="mb-0">${employee.items.sort((a, b) =>
                a.decision_date.localeCompare(b.decision_date)).map((item) =>
                `<li>${escapeHtml(formatStage1DateKey(item.decision_date))}: ${
                    item.outcome === 'AUTO_SATISFIED'
                        ? `<strong>Αυτόματη επίλυση ως ${escapeHtml(automaticLabel(
                            item.automatic_classification))}</strong><br><span class="text-muted">` +
                            `Δεν θα λάβει τον επιλεγμένο χαρακτηρισμό ${escapeHtml(selectedLabel)}. ` +
                            'Με βάση τις προηγούμενες αποφάσεις της ίδιας μαζικής ενημέρωσης, ' +
                            `η ημέρα επιλύεται αυτόματα ως ${escapeHtml(automaticLabel(
                                item.automatic_classification))}.</span>`
                        : `Θα χαρακτηριστεί ${escapeHtml(selectedLabel)}`}</li>`).join('')}</ul></div>`).join('');
    const category = preview.leave_category?.label || preview.leave_category?.value || '';
    return `<div class="text-start stage3-bulk-preview">
        <div class="mb-2"><strong>${escapeHtml(preview.selected_count || 0)} επιλεγμένες εγγραφές</strong><br>
            <span>${escapeHtml(preview.employee_count || 0)} εργαζόμενοι</span></div>
        <div class="mb-2"><strong>Τελικός χαρακτηρισμός:</strong> ${escapeHtml(
            weeklyHrStage3BulkClassificationLabel(preview.classification))}${category
                ? `<br><strong>Κατηγορία:</strong> ${escapeHtml(category)}` : ''}</div>
        <div class="mb-2"><strong>${escapeHtml(preview.will_apply_count || 0)} θα χαρακτηριστούν ${
            escapeHtml(selectedLabel)}</strong>${Number(preview.auto_satisfied_count || 0)
                ? `<br><strong>${escapeHtml(preview.auto_satisfied_count)} θα επιλυθούν αυτόματα</strong>`
                : ''}</div>
        <div class="stage3-bulk-preview-entries border rounded p-2">${entries}</div></div>`;
}

function weeklyHrStage3BulkRequestId() {
    const uuid = globalThis.crypto?.randomUUID?.() ||
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    return `stage3-bulk-ui:${uuid}`;
}

function showEmploymentReviewProcessing(title, details = '', { width, customClass } = {}) {
    const started = Date.now();
    let timer = null, popup = null;
    let active = true;
    const stop = () => { if (timer !== null) clearInterval(timer); timer = null; };
    const tick = () => {
        const elapsed = popup?.querySelector('[data-stage3-elapsed]');
        if (elapsed) elapsed.textContent = `${Math.floor((Date.now() - started) / 1000)} δευτ.`;
    };
    void employmentReviewSwal({
        title,
        ...(width && { width }),
        ...(customClass && { customClass }),
        html: details + '<p role="timer" data-stage3-elapsed>0 δευτ.</p>',
        showConfirmButton: false, showCancelButton: false,
        allowOutsideClick: false, allowEscapeKey: false,
        willOpen: element => { popup = element; },
        didOpen: element => {
            if (!active || Swal.getPopup() !== element) return;
            Swal.showLoading();
            tick();
            timer = setInterval(tick, 1000);
        },
        willClose: stop
    });
    return () => { active = false; stop(); if (popup && Swal.getPopup() === popup) Swal.close(); };
}

function showWeeklyHrStage3Processing(items, preview = false) {
    const employees = new Set(items.map(item => String(item.employee_id))).size;
    return showEmploymentReviewProcessing(preview ? 'Προετοιμασία προεπισκόπησης' : 'Αποθήκευση και επανεκτίμηση',
        `<p>${items.length} επιλεγμένες ημέρες · ${employees} εργαζόμενοι</p>` +
        '<p>Η αίτηση βρίσκεται σε επεξεργασία. Παραμείνετε στη σελίδα.</p>');
}

async function previewWeeklyHrStage3Bulk(commandOverride = null, correctionCurrentLabel = '', decisionDetails = null) {
    const command = commandOverride || weeklyHrStage3BulkPreviewCommand();
    if (!command || weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending || !crossPeriodRestWorkflowEnabled()) return;
    weeklyHrStage3BulkSubmitting = true;
    updateWeeklyHrStage3BulkToolbar();
    const request = { ...command, rest_workflow: true, prepare_items: true,
        bulk_request_id: weeklyHrStage3BulkRequestId(),
        reason: command.correction ? command.reason_or_notes : 'Τελική εξέταση επιλεγμένων ημερών.',
        reason_or_notes: command.correction ? command.reason_or_notes : 'Τελική εξέταση επιλεγμένων ημερών.' };
    const stopProcessing = showWeeklyHrStage3Processing(request.items, true);
    try {
        const response = await fetch('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/bulk-preview', {
            method: 'POST', skipLoader: true, headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken }, body: JSON.stringify(request) });
        const result = await response.json();
        if (!response.ok || !result.success || !result.approval || !Array.isArray(result.prepared_items)) throw Object.assign(new Error(result.message ||
            'Η προεπισκόπηση δεν ολοκληρώθηκε. 1. Ανανεώστε τις εκκρεμότητες. 2. Ελέγξτε τις επιλεγμένες ημέρες. Δεν αποθηκεύτηκε αλλαγή.'), {code:result.code});
        stopProcessing();
        const periods = result.affectedPeriods.map(p => `<li>${escapeHtml(formatStage1DateKey(p.scope.period_start))}–${escapeHtml(formatStage1DateKey(p.scope.period_end))}: ${p.needsReassessment ? 'απαιτείται επανεκτίμηση' : 'δεν απαιτείται επανεκτίμηση'}</li>`).join('');
        const answer = await employmentReviewSwal({ icon: 'question', title: command.correction ? 'Προεπισκόπηση διορθωτικής απόφασης' : 'Συνολική προεπισκόπηση χαρακτηρισμού',
            html: `<div class="text-start stage3-bulk-preview">${command.correction ? `<p>${escapeHtml(decisionDetails?.employee_name || '')} · Κωδικός: ${escapeHtml(decisionDetails?.employee_kodikos || '')} · ${escapeHtml(formatStage1DateKey(decisionDetails?.date || command.items[0]?.decision_date))}</p><p><strong>ΠΡΙΝ:</strong> ${escapeHtml(correctionCurrentLabel)}${decisionDetails?.category ? ' / '+escapeHtml(decisionDetails.category) : ''}</p><p><strong>ΜΕΤΑ:</strong> ${escapeHtml(weeklyHrStage3BulkClassificationLabel(command.final_classification))}${command.leave_category ? ' / '+escapeHtml(command.leave_category) : ''}</p>` : ''}<p>${request.items.length} επιλεγμένες ημέρες · ${escapeHtml(weeklyHrStage3BulkClassificationLabel(command.final_classification))}</p><ul>${request.items.map(item=>`<li>${escapeHtml(item.employee_kodikos || '')} · ${escapeHtml(formatStage1DateKey(item.decision_date))}: ${escapeHtml(weeklyHrStage3BulkClassificationLabel(item.final_classification || command.final_classification))}${(item.final_classification ? item.leave_category : command.leave_category) ? ' / '+escapeHtml(item.final_classification ? item.leave_category : command.leave_category) : ''}</li>`).join('')}</ul><ul>${periods}</ul></div>`,
            input: 'textarea', inputLabel: 'Αιτιολογία', inputValue: request.reason, inputAttributes: {}, showCancelButton: true,
            confirmButtonText: 'Εφαρμογή χαρακτηρισμού', cancelButtonText: 'Επιστροφή',
            customClass: { popup: 'employment-review-stage3-bulk-preview-popup' },
            inputValidator: value => String(value || '').trim() ? undefined : 'Συμπληρώστε αιτιολογία.' });
        if (!answer.isConfirmed) return {cancelled:true};
        delete request.prepare_items;
        weeklyHrStage3FrozenApplyCommand = Object.freeze({ ...request, items: result.prepared_items,
            approval: result.approval, reason: String(answer.value).trim(), reason_or_notes: String(answer.value).trim() });
        weeklyHrStage3BulkSubmitting = false;
        await applyFrozenWeeklyHrStage3Bulk();
    } catch (error) { stopProcessing(); await employmentReviewSwal({ icon: 'warning', title: command.correction ? 'Η προεπισκόπηση διόρθωσης σταμάτησε' : 'Η προεπισκόπηση σταμάτησε', text: error.code==='REASSESSMENT_BASELINE_INCONSISTENT' ? 'Η προεπισκόπηση σταμάτησε επειδή η αποθηκευμένη ανακατασκευή δεν συμφωνεί με τα σημερινά στοιχεία της περιόδου. Δεν έγινε αποθήκευση από την προεπισκόπηση. 1. Ελέγξτε το ιστορικό χαρακτηρισμών. 2. Εκτελέστε εξουσιοδοτημένη επανεκτίμηση πριν συνεχίσετε. Αναφορά: REASSESSMENT_BASELINE_INCONSISTENT.' : command.correction ? 'Η προεπισκόπηση διόρθωσης χαρακτηρισμού σταμάτησε επειδή δεν επιβεβαιώθηκαν τα στοιχεία της επιλεγμένης ημέρας και περιόδου. Δεν αποθηκεύτηκε αλλαγή. 1. Εκτελέστε νέα Αναζήτηση. 2. Ανοίξτε ξανά τη διόρθωση και ελέγξτε την ημέρα και τον νέο χαρακτηρισμό.' + (error.code ? ' Κωδικός αναφοράς: '+error.code+'.' : '') : error.message }); }
    finally { stopProcessing(); weeklyHrStage3BulkSubmitting = false; updateWeeklyHrStage3BulkToolbar(); }
}

async function handleWeeklyHrStage3BulkApplyFailure(result = {}) {
    const changed = ['STAGE3_BULK_PREVIEW_STALE', 'STAGE3_BULK_VALIDATION_FAILED']
        .includes(String(result.code || ''));
    if (changed) {
        invalidateWeeklyHrStage3FrozenApply();
        await employmentReviewSwal({ icon: 'warning',
            title: 'Χρειάζεται ανανέωση πριν συνεχίσετε.',
            ...(result.invalid_items?.length
                ? { html: weeklyHrStage3InvalidItemsHtml(result.invalid_items) }
                : { text: result.message || 'Κάντε νέα προεπισκόπηση.' }) });
        return;
    }
    invalidateWeeklyHrStage3FrozenApply();
    await employmentReviewSwal({ icon: 'error', title: 'Αποτυχία',
        text: result.message || 'Η μαζική ενημέρωση δεν ολοκληρώθηκε.' });
}

async function applyFrozenWeeklyHrStage3Bulk() {
    const frozen = weeklyHrStage3FrozenApplyCommand;
    if (!frozen || weeklyHrStage3BulkSubmitting) return;
    weeklyHrStage3BulkSubmitting = true;
    updateWeeklyHrStage3BulkToolbar();
    const stopProcessing = showWeeklyHrStage3Processing(frozen.items);
    try {
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/bulk-apply', {
            method: 'POST', skipLoader: true, headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken }, body: JSON.stringify(frozen) });
        const result = await response.json();
        if (!response.ok || !result.success) { stopProcessing(); await handleWeeklyHrStage3BulkApplyFailure(result); return; }
        const complete = ['SAVED_REASSESSED', 'SAVED_NO_REASSESSMENT'].includes(result.outcome);
        const pending = result.actionSaved === true && ['SAVED_REASSESSMENT_PENDING', 'SAVED_PARTIALLY_REASSESSED'].includes(result.outcome);
        if (result.actionSaved === true) {
            resetWeeklyHrStage3BulkState();
            await loadResults();
        }
        if (pending) {
            weeklyHrStage3FrozenApplyCommand = frozen;
            weeklyHrStage3BulkRetryPending = true;
        } else if (complete) resetWeeklyHrStage3BulkState();
        else { weeklyHrStage3BulkRetryPending = false; weeklyHrStage3FrozenApplyCommand = null; }
        stopProcessing();
        await employmentReviewSwal({ icon: complete ? 'success' : 'warning',
            title: complete ? 'Οι χαρακτηρισμοί ολοκληρώθηκαν' : pending ? 'Οι χαρακτηρισμοί αποθηκεύτηκαν — εκκρεμεί επανεκτίμηση' : 'Η αποθήκευση δεν επιβεβαιώθηκε',
            text: complete ? `${frozen.items.length} ημέρες ενημερώθηκαν. Η επανεκτίμηση ολοκληρώθηκε όπου απαιτούνταν.` : pending
                ? 'Οι χαρακτηρισμοί αποθηκεύτηκαν και διατηρούνται. 1. Πατήστε «Συνέχιση επανεκτίμησης». 2. Ελέγξτε το τελικό αποτέλεσμα. Η συνέχεια χρησιμοποιεί την ίδια εγκεκριμένη πράξη χωρίς νέα αποθήκευση χαρακτηρισμών.'
                : 'Δεν επιβεβαιώθηκε αν αποθηκεύτηκαν αλλαγές. 1. Ελέγξτε το ιστορικό και τις περιόδους. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε. Αναφορά: COMMIT_UNKNOWN.' });
    } catch { stopProcessing(); weeklyHrStage3BulkRetryPending = false; weeklyHrStage3FrozenApplyCommand = null;
        await employmentReviewSwal({ icon: 'warning', title: 'Η αποθήκευση δεν επιβεβαιώθηκε', text: 'Η επικοινωνία διακόπηκε και δεν επιβεβαιώθηκε αν αποθηκεύτηκαν αλλαγές. 1. Ελέγξτε το ιστορικό. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε. Αναφορά: COMMIT_UNKNOWN.' });
    } finally { stopProcessing(); weeklyHrStage3BulkSubmitting = false; updateWeeklyHrStage3BulkToolbar(); }
}

function employmentReviewProgressState(stage = {}) {
    if (stage.presentation_status === 'COMPLETED') return 'completed';
    if (stage.presentation_status === 'DEFERRED_TO_NEXT_PERIOD') return 'deferred';
    if (stage.presentation_status === 'ACTIVE' || stage.open_by_default === true) {
        return stage.business_status === 'BLOCKED' ? 'blocked' : 'current';
    }
    return 'waiting';
}

function employmentReviewAttentionPresentation(lifecycle = {}) {
    const sourceReasons = Object.values(lifecycle.stages || {}).flatMap(stage => stage.pending_reasons || []);
    const pendingCards = sourceReasons.includes('ERGANI_CARDS_RECEIPT_REQUIRED');
    if (pendingCards || sourceReasons.includes('ERGANI_CALCULATION_REQUIRED')) return {
        title: pendingCards ? 'Εκκρεμεί η λήψη ψηφιακών καρτών.' : 'Εκκρεμεί ο υπολογισμός.',
        detail: pendingCards
            ? 'Τα προδηλωμένα άλλαξαν και τα μεταγενέστερα αποτελέσματα δεν είναι επίκαιρα. 1. Εκτελέστε Λήψη Ψηφιακών Καρτών για την ίδια περίοδο. 2. Συνεχίστε με Υπολογισμό και Έλεγχο. Δεν χρειάζεται νέα λήψη προδηλωμένων. Δεν αποθηκεύτηκε αλλαγή από την προβολή. Κωδικός αναφοράς: ERGANI_CARDS_RECEIPT_REQUIRED.'
            : 'Οι πρωτογενείς εγγραφές ενημερώθηκαν και τα αποτελέσματα χρειάζονται νέο υπολογισμό. 1. Εκτελέστε Υπολογισμό για την ίδια περίοδο. 2. Συνεχίστε με Έλεγχο. Δεν χρειάζεται νέα λήψη προδηλωμένων ή καρτών. Δεν αποθηκεύτηκε αλλαγή από την προβολή. Κωδικός αναφοράς: ERGANI_CALCULATION_REQUIRED.',
        actionLabel: '', actionStage: ''
    };
    const currentStage = lifecycle.current_stage;
    const stage = lifecycle.stages?.[currentStage] || null;
    if (!currentStage || !stage) return {
        title: 'Ο έλεγχος ολοκληρώθηκε.', detail: 'Δεν υπάρχουν άλλες εκκρεμότητες.',
        actionLabel: '', actionStage: ''
    };
    if (stage.business_status === 'STALE') return {
        title: 'Η προηγούμενη επιβεβαίωση χρειάζεται έλεγχο.',
        detail: 'Η αποθηκευμένη επιβεβαίωση δεν αντιστοιχεί στα διαθέσιμα στοιχεία και η συνέχιση χρειάζεται έλεγχο. 1. Ανοίξτε τη διάγνωση της εβδομάδας. 2. Εξετάστε τη συγκεκριμένη αιτία και την επιτρεπόμενη ενέργεια· για οριστικοποιημένη περίοδο ζητήστε έλεγχο από τον αρμόδιο υπεύθυνο. Δεν αποθηκεύτηκε αλλαγή από την προβολή.',
        actionLabel: 'Προβολή εβδομάδας', actionStage: currentStage
    };
    if (stage.business_status === 'BLOCKED') {
        const reasons = [...new Set(stage.pending_reasons || [])].map(code =>
            getStage2LifecycleReasonLabel(code, false));
        return {
            title: `${reasons.length || 1} αιτίες εμποδίζουν την ολοκλήρωση του σταδίου.`,
            detail: reasons.join(' ') || 'Δεν προσδιορίστηκε συγκεκριμένη αιτία. Ανοίξτε τη διάγνωση του ενεργού σταδίου.',
            actionLabel: 'Προβολή προβλήματος', actionStage: currentStage
        };
    }
    const count = Number(stage.pending_count || 0);
    if (currentStage === 'STAGE1') return {
        title: `${count} ${count === 1 ? 'ημέρα χρειάζεται' : 'ημέρες χρειάζονται'} αρχικό χαρακτηρισμό.`,
        detail: 'Ολοκληρώστε τις εκκρεμότητες αδειών για να συνεχίσετε.',
        actionLabel: `Προβολή ${count} ${count === 1 ? 'εκκρεμότητας' : 'εκκρεμοτήτων'}`,
        actionStage: currentStage
    };
    if (currentStage === 'STAGE2') {
        const preview = currentWeeklyHrStage2BulkPreview || {};
        const safe = Number(preview.safe_bulk_count || 0);
        const manual = Number(preview.manual_exception_count || 0);
        const resolved = Number(preview.already_resolved_count || 0);
        const details = [];
        if (Object.hasOwn(preview, 'safe_bulk_count')) details.push(
            `${safe} ${safe === 1 ? 'περίπτωση είναι έτοιμη' : 'περιπτώσεις είναι έτοιμες'} για ασφαλή ενημέρωση.`);
        if (Object.hasOwn(preview, 'manual_exception_count')) details.push(
            `${manual} ${manual === 1 ? 'χρειάζεται' : 'χρειάζονται'} χειροκίνητο έλεγχο.`);
        if (Object.hasOwn(preview, 'already_resolved_count')) details.push(
            `${resolved} ${resolved === 1 ? 'έχει' : 'έχουν'} ήδη τακτοποιηθεί.`);
        return { title: count === 1 ? '1 περίπτωση χρειάζεται έλεγχο μεταφοράς ρεπό.' :
            `${count} περιπτώσεις χρειάζονται έλεγχο μεταφοράς ρεπό.`,
        detail: details.join(' ') || 'Ελέγξτε τις διαθέσιμες περιπτώσεις πριν συνεχίσετε.',
        actionLabel: safe > 0
            ? `Προεπισκόπηση ${safe} ${safe === 1 ? 'ενημέρωσης' : 'ενημερώσεων'}`
            : `Προβολή ${count} ${count === 1 ? 'περίπτωσης' : 'περιπτώσεων'}`,
        actionStage: currentStage };
    }
    if (currentStage === 'STAGE3') return {
        title: `${count} ${count === 1 ? 'ημέρα χρειάζεται' : 'ημέρες χρειάζονται'} τελικό χαρακτηρισμό.`,
        detail: lifecycle.stages.STAGE2?.business_status === 'COMPLETED'
            ? 'Τα προηγούμενα στάδια έχουν ολοκληρωθεί.'
            : 'Εδώ εξετάζονται οι ημέρες που παραπέμφθηκαν από το Στάδιο 2.',
        actionLabel: `Προβολή ${count} ${count === 1 ? 'εκκρεμότητας' : 'εκκρεμοτήτων'}`,
        actionStage: currentStage
    };
    if (!count) return { title: '', detail: '', actionLabel: '', actionStage: '' };
    return { title: `${count} ${count === 1 ? 'περίπτωση χρειάζεται' : 'περιπτώσεις χρειάζονται'} τελικό έλεγχο.`,
        detail: '', actionLabel: 'Προβολή εκκρεμοτήτων', actionStage: currentStage };
}

function focusEmploymentReviewStage(stageKey) {
    const item = document.querySelector(`[data-workflow-stage="${CSS.escape(String(stageKey))}"]`);
    const button = item?.querySelector('.accordion-button');
    const collapse = item?.querySelector('.accordion-collapse');
    if (!button || !collapse || button.disabled) return false;
    bootstrap.Collapse.getOrCreateInstance(collapse, { toggle: false }).show();
    button.focus({ preventScroll: true });
    item.scrollIntoView({ behavior: 'auto', block: 'start' });
    return true;
}

function requestEmploymentReviewCurrentStageAutoOpen() {
    employmentReviewStageAutoOpenPending = true;
}

function cancelEmploymentReviewCurrentStageAutoOpen() {
    employmentReviewStageAutoOpenPending = false;
}

function syncEmploymentReviewStageAccordionState(lifecycle = {}) {
    if (!employmentReviewStageAutoOpenPending) return false;
    employmentReviewStageAutoOpenPending = false;
    Object.values(lifecycle.stages || {}).forEach((stage) => {
        const collapse = document.querySelector(
            `[data-workflow-stage="${CSS.escape(String(stage.stage))}"] .accordion-collapse`
        );
        if (!collapse) return;
        const instance = bootstrap.Collapse.getOrCreateInstance(collapse, { toggle: false });
        if (stage.stage === 'STAGE1') instance.hide();
        else if (stage.open_by_default === true) instance.show();
        else instance.hide();
    });
    return true;
}

function renderEmploymentReviewWorkflowGuide(lifecycle = {}) {
    const progress = document.getElementById('employmentReviewWorkflowProgress');
    const attention = document.getElementById('employmentReviewAttentionSummary');
    if (!attention) return;
    if (progress) {
        const stages = Object.values(lifecycle.stages || {});
        progress.innerHTML = `<ol>${stages.map((stage, index) => {
            const state = employmentReviewProgressState(stage);
            const status = stage.presentation_status;
            const requirement = status === 'LOCKED' && index
                ? `Αναμονή ολοκλήρωσης του Σταδίου ${index}` : workflowStageStatusLabels[status];
            const marker = state === 'completed' ? '✓' : state === 'current' ? '●' : '○';
            return `<li class="employment-review-progress-step is-${state}"${stage.open_by_default
                ? ' aria-current="step"' : ''}><span class="employment-review-progress-marker">${marker}</span>
                <span><strong>${index + 1}. ${workflowStageShortNames[stage.stage]}</strong>
                <small>${escapeHtml(requirement)}</small></span></li>`;
        }).join('<li class="employment-review-progress-arrow" aria-hidden="true">→</li>')}</ol>`;
        progress.classList.remove('d-none');
    }
    const presentation = employmentReviewAttentionPresentation(lifecycle);
    weeklyHrStage1AttentionTooltip = `Τι χρειάζεται την προσοχή σας. ${presentation.title} ${presentation.detail}`.trim();
    attention.innerHTML = `<div><h4>Τι χρειάζεται την προσοχή σας</h4>
        <p><strong>${escapeHtml(presentation.title)}</strong> ${escapeHtml(presentation.detail)}</p></div>
        ${presentation.actionStage ? `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary"
            data-employment-review-attention-stage="${escapeHtml(presentation.actionStage)}">${escapeHtml(
                presentation.actionLabel)}</button>` : ''}`;
    const sourcePending = Object.values(lifecycle.stages || {}).some(stage =>
        (stage.pending_reasons || []).some(reason =>
            ['ERGANI_CARDS_RECEIPT_REQUIRED', 'ERGANI_CALCULATION_REQUIRED'].includes(reason)));
    attention.classList.toggle('is-source-pending', sourcePending);
    attention.classList.toggle('d-none', !sourcePending);
    attention.setAttribute('aria-hidden', String(!sourcePending));
    updateWeeklyHrStage1BulkToolbar();
}

// Detailed guidance uses the existing fixed-position tooltip geometry, outside tables.
function employmentReviewGuidanceAttributes(payload, stage, date = null, all = false, extraReasons = []) {
    if (typeof EmploymentReviewGuidanceUi === 'undefined' || !payload) return '';
    const reasons = EmploymentReviewGuidanceUi.targetIssues(payload, stage, date, all);
    if (!reasons.length && !extraReasons.length) return '';
    return `tabindex="0" data-review-guidance-key="${escapeHtml(weeklyHrStage1Key(payload.scope))}" data-review-guidance-stage="${stage}" data-review-guidance-date="${date || ''}"${all ? ' data-review-guidance-all="true"' : ''} data-review-guidance-extra="${escapeHtml(JSON.stringify(extraReasons))}"`;
}

function employmentReviewGuidanceButton(extraClass = '') {
    return `<button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary employment-review-guidance-button ${extraClass}" data-review-guidance-open aria-haspopup="dialog" aria-controls="employmentReviewGuidancePopover" aria-expanded="false"><i class="bi bi-info-circle" aria-hidden="true"></i><span>Οδηγίες</span></button>`;
}

function employmentReviewGuidanceInfo(attributes, stage3DayDecision = false) {
    if (!attributes) return '';
    const stage = stage3DayDecision ? '3' : attributes.match(/data-review-guidance-stage="STAGE([1-4])"/)?.[1];
    return employmentReviewGuidanceButton(stage ? `employment-review-stage${stage}-guidance-button` : '');
}

function employmentReviewInlineGuidance(html, extraClass = '') {
    return `<span class="employment-review-inline-guidance" data-review-guidance-content>${employmentReviewGuidanceButton(extraClass)}<template data-review-guidance-details>${html}</template></span>`;
}

let employmentReviewGuidancePopover = null;
let employmentReviewGuidanceAnchor = null;
let employmentReviewGuidanceCloseTimer = null;
function employmentReviewGuidanceRequiresActivation(anchor) {
    return Boolean(anchor);
}

function closeEmploymentReviewGuidancePopover(restoreFocus = false) {
    clearTimeout(employmentReviewGuidanceCloseTimer);
    const anchor = employmentReviewGuidanceAnchor;
    employmentReviewGuidanceAnchor = null;
    if (employmentReviewGuidancePopover) {
        if (employmentReviewGuidancePopover.matches(':popover-open')) employmentReviewGuidancePopover.hidePopover();
        employmentReviewGuidancePopover.hidden = true;
    }
    anchor?.removeAttribute('aria-controls');
    anchor?.removeAttribute('aria-expanded');
    anchor?.querySelector('[data-review-guidance-open]')?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && anchor?.isConnected) {
        const focusTarget = employmentReviewGuidanceRequiresActivation(anchor)
            ? anchor.querySelector('[data-review-guidance-open]') || anchor : anchor;
        focusTarget.focus({ preventScroll: true });
        // Returning focus never opens the explanation again.
        if (employmentReviewGuidancePopover) employmentReviewGuidancePopover.hidden = true;
        employmentReviewGuidanceAnchor = null;
        anchor.removeAttribute('aria-controls');
        anchor.removeAttribute('aria-expanded');
        anchor.querySelector('[data-review-guidance-open]')?.setAttribute('aria-expanded', 'false');
    }
}

function positionEmploymentReviewGuidancePopover(anchor) {
    const panel = employmentReviewGuidancePopover;
    if (!panel || !anchor) return;
    panel.style.maxHeight = '';
    let minimumTop = 10, maximumBottom = innerHeight - 10;
    const navigation = anchor.closest('.accordion-collapse')?.querySelector('.review-guidance-navigation');
    const nav = navigation?.getBoundingClientRect();
    const body = document.querySelector('.review-card-body');
    const scroller = getComputedStyle(body).display === 'block'
        ? body : document.querySelector('.employment-review-scroll-container');
    const visible = scroller?.getBoundingClientRect();
    if (nav?.height && nav.bottom > Math.max(10, visible?.top || 0) &&
        nav.top < Math.min(innerHeight, visible?.bottom || innerHeight)) {
        const below = innerHeight - 10 - nav.bottom - 8;
        const above = nav.top - 8 - 10;
        if (below >= 160 || below >= above) minimumTop = nav.bottom + 8;
        else maximumBottom = nav.top - 8;
        panel.style.maxHeight = `${Math.max(1, Math.min(650, maximumBottom - minimumTop))}px`;
    }
    const rect = panel.getBoundingClientRect();
    const position = calculateWeeklyHrStage1TooltipPosition({ anchorRect: anchor.getBoundingClientRect(), tooltipRect: rect });
    panel.style.left = `${Math.round(position.left)}px`;
    panel.style.top = `${Math.round(Math.max(minimumTop, Math.min(position.top, maximumBottom - rect.height)))}px`;
}

function showEmploymentReviewGuidancePopover(anchor) {
    if (!anchor) return;
    clearTimeout(employmentReviewGuidanceCloseTimer);
    if (anchor === employmentReviewGuidanceAnchor && !employmentReviewGuidancePopover?.hidden) return;
    const stage = anchor.dataset.reviewGuidanceStage;
    const inlineDetails = anchor.querySelector('template[data-review-guidance-details]');
    let detailHtml;
    if (anchor.hasAttribute('data-review-guidance-content') && inlineDetails) {
        detailHtml = `<section class="review-guidance-detail" tabindex="-1">${inlineDetails.innerHTML}</section>`;
    } else {
        const candidates = stage === 'STAGE1' ? [...weeklyHrStage1Payloads.values(), ...currentCanonicalLifecyclePayloads] : currentCanonicalLifecyclePayloads;
        const payload = candidates.find(item => weeklyHrStage1Key(item.scope) === anchor.dataset.reviewGuidanceKey);
        if (!payload) return;
        const date = anchor.dataset.reviewGuidanceDate || null;
        const issues = EmploymentReviewGuidanceUi.targetIssues(payload, stage, date,
            anchor.dataset.reviewGuidanceAll === 'true');
        // Bulk-preview failures may include additional precise causes absent from the lifecycle.
        const extraReasons = JSON.parse(anchor.dataset.reviewGuidanceExtra || '[]');
        for (const code of extraReasons) if (!issues.some(issue => issue.code === code)) {
            issues.push({ code, ...EmploymentReviewGuidance.describe(code), dates: date ? [date] : [],
                evidence: [], reference: EmploymentReviewGuidance.reference(code) });
        }
        if (!issues.length) return;
        const modalName = stage === 'STAGE3' && anchor.closest('.stage3-week-modal')
            ?.closest('.swal2-popup')?.querySelector('.swal2-title')?.textContent?.trim();
        const guidancePayload = modalName ? { ...payload, employee_name: modalName } : payload;
        detailHtml = EmploymentReviewGuidanceUi.detailHtml({ payload: guidancePayload, stage, date, issues,
            leaveCategories: weeklyHrLeaveCategories,
            periodMode: currentEmploymentPeriodControl?.effective_mode,
            periodLabel: employmentPeriodModeLabels[currentEmploymentPeriodControl?.effective_mode] });
    }
    closeEmploymentReviewGuidancePopover();
    hideWeeklyHrStage1Tooltip();
    if (!employmentReviewGuidancePopover) {
        employmentReviewGuidancePopover = document.createElement('div');
        employmentReviewGuidancePopover.id = 'employmentReviewGuidancePopover';
        employmentReviewGuidancePopover.className = 'review-guidance-popover';
        employmentReviewGuidancePopover.setAttribute('role', 'dialog');
        employmentReviewGuidancePopover.setAttribute('aria-label', 'Επεξήγηση εκκρεμότητας');
        document.body.append(employmentReviewGuidancePopover);
        // Native details toggle events are deferred. Reposition at the DOM
        // mutation checkpoint so expanded content fits before the next paint.
        new MutationObserver(() => {
            if (employmentReviewGuidanceAnchor && !employmentReviewGuidancePopover.hidden) {
                positionEmploymentReviewGuidancePopover(employmentReviewGuidanceAnchor);
            }
        }).observe(employmentReviewGuidancePopover, {
            subtree: true, attributes: true, attributeFilter: ['open']
        });
    }
    const panel = employmentReviewGuidancePopover;
    // Keep the existing dialog inside a modal's focus trap when opened there.
    const stage3Host = anchor.closest('.stage3-week-modal')?.closest('.swal2-popup');
    const host = stage3Host || anchor.closest('.modal.show') || document.body;
    panel.toggleAttribute('data-stage3-modal-guidance', Boolean(stage3Host));
    if (stage3Host) panel.setAttribute('popover', 'manual');
    else panel.removeAttribute('popover');
    if (panel.parentElement !== host) host.append(panel);
    panel.innerHTML = '<button type="button" class="review-guidance-close" data-review-guidance-close aria-label="Κλείσιμο επεξήγησης">Κλείσιμο ×</button>' +
        detailHtml;
    const supplement = anchor.querySelector('template[data-review-guidance-supplement]');
    if (supplement) panel.querySelector('.review-guidance-detail').append(supplement.content.cloneNode(true));
    if (stage === 'STAGE3') {
        const details = anchor.querySelector('template[data-stage3-guidance-details]');
        const content = panel.querySelector('.review-guidance-detail');
        if (details && content) {
            const fragment = details.content.cloneNode(true);
            fragment.querySelectorAll('details').forEach(detail => { detail.open = true; });
            content.insertBefore(fragment, content.lastElementChild);
        }
    }
    panel.hidden = false;
    if (stage3Host) panel.showPopover();
    panel.style.visibility = 'hidden';
    panel.style.top = '0px';
    panel.style.left = '0px';
    positionEmploymentReviewGuidancePopover(anchor);
    panel.style.visibility = 'visible';
    employmentReviewGuidanceAnchor = anchor;
    anchor.setAttribute('aria-controls', panel.id);
    anchor.setAttribute('aria-expanded', 'true');
    anchor.querySelector('[data-review-guidance-open]')?.setAttribute('aria-expanded', 'true');
}

function initializeEmploymentReviewGuidancePopover() {
    const target = node => node?.closest?.('[data-review-guidance-key], [data-review-guidance-content]');
    const inside = node => employmentReviewGuidancePopover?.contains(node) || employmentReviewGuidanceAnchor?.contains(node);
    const requiresActivation = employmentReviewGuidanceRequiresActivation;
    // Detailed explanations open only through the explicit button activation.
    document.addEventListener('click', event => {
        if (event.target.closest('[data-review-guidance-close]')) { closeEmploymentReviewGuidancePopover(true); return; }
        const button = event.target.closest('[data-review-guidance-open]');
        if (button) {
            event.preventDefault();
            event.stopPropagation();
            const anchor = target(button);
            if (requiresActivation(anchor) && anchor === employmentReviewGuidanceAnchor &&
                !employmentReviewGuidancePopover?.hidden) {
                closeEmploymentReviewGuidancePopover(true);
                return;
            }
            showEmploymentReviewGuidancePopover(anchor);
            employmentReviewGuidancePopover?.querySelector('[data-review-guidance-close]')?.focus();
        } else if (!event.target.closest('[data-guidance-move], [data-guidance-week]') &&
            !inside(event.target)) closeEmploymentReviewGuidancePopover();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && employmentReviewGuidanceAnchor) {
            event.preventDefault();
            event.stopPropagation();
            closeEmploymentReviewGuidancePopover(true);
        }
    }, true);
    document.addEventListener('hidden.bs.modal', event => {
        if (event.target.contains(employmentReviewGuidanceAnchor)) closeEmploymentReviewGuidancePopover();
    });
    window.addEventListener('resize', () => closeEmploymentReviewGuidancePopover());
    window.addEventListener('scroll', event => {
        if (!employmentReviewGuidanceAnchor || employmentReviewGuidancePopover?.contains(event.target)) return;
        const anchorRect = employmentReviewGuidanceAnchor.getBoundingClientRect();
        if (!employmentReviewGuidanceAnchor.isConnected || anchorRect.bottom < 0 ||
            anchorRect.top > innerHeight || anchorRect.right < 0 || anchorRect.left > innerWidth) {
            closeEmploymentReviewGuidancePopover(); return;
        }
        positionEmploymentReviewGuidancePopover(employmentReviewGuidanceAnchor);
    }, true);
}

let employmentReviewGuidanceTargets = [];
let employmentReviewGuidanceIndex = 0;
let employmentReviewGuidanceIdentity = '';

function renderEmploymentReviewGuidance(lifecycle, payloads) {
    closeEmploymentReviewGuidancePopover();
    const active = lifecycle.current_stage;
    const identity = [active, payloads[0]?.scope?.period_start,
        payloads[0]?.scope?.period_end, payloads[0]?.scope?.ypokatasthma,
        payloads[0]?.scope?.employee_id, payloads[0]?.scope?.employee_kodikos].join('|');
    if (identity !== employmentReviewGuidanceIdentity) employmentReviewGuidanceIndex = 0;
    employmentReviewGuidanceIdentity = identity;
    if (active === 'STAGE2') {
        const byWeek = new Map(payloads.map(payload => [weeklyHrStage1Key(payload.scope), payload]));
        employmentReviewGuidanceTargets = (lifecycle.stages.STAGE2.pending_items || []).flatMap(item => {
            const payload = byWeek.get(weeklyHrStage1Key(item));
            return payload ? [{ payload, stage: active, date: null,
                issues: EmploymentReviewGuidanceUi.targetIssues(payload, active, null, true) }] : [];
        });
    } else employmentReviewGuidanceTargets = active === 'STAGE4' ? lifecycle.stages.STAGE4.guidance_targets || []
        : active ? EmploymentReviewGuidanceUi.targets(payloads, active) : [];
    employmentReviewGuidanceIndex = Math.max(0, Math.min(employmentReviewGuidanceIndex,
        employmentReviewGuidanceTargets.length - 1));
    for (const key of ['STAGE1', 'STAGE2', 'STAGE3', 'STAGE4']) {
        const stage = lifecycle.stages[key];
        const locked = stage.presentation_status === 'LOCKED';
        const holder = document.querySelector(`[data-guidance-stage="${key}"]`);
        if (holder) {
            holder.classList.toggle('d-none', key !== active || !payloads.length);
            holder.innerHTML = key === active && payloads.length ? EmploymentReviewGuidanceUi.stageHtml(
                key, employmentReviewGuidanceTargets[employmentReviewGuidanceIndex],
                employmentReviewGuidanceIndex, employmentReviewGuidanceTargets.length) : '';
        }
        const contentIds = { STAGE1: ['weeklyHrStage1Container'], STAGE2: ['policyPreviewGroupsContainer'],
            STAGE3: ['weeklyHrStage3Container'], STAGE4: ['employmentReviewStage4Summary', 'employmentReviewStage4PreviewNotice'] };
        contentIds[key].forEach(id => { const node = document.getElementById(id); if (node) node.hidden = locked; });
        if (key === 'STAGE4') {
            const table = document.querySelector('#employmentReviewStage4Collapse .results-table-wrapper');
            if (table) table.hidden = locked && !currentEmploymentPeriodControl?.pending_result_certification &&
                !currentReviewRows.some(row => row.employment_loan_received === true);
        }
    }
}

async function locateEmploymentReviewGuidanceTarget(target) {
    if (!target || !focusEmploymentReviewStage(target.stage)) return false;
    const identity = employmentReviewGuidanceIdentity;
    if (target.stage === 'STAGE1' && weeklyHrStage1LazyLoad) await loadPreparedWeeklyHrStage1();
    if (identity !== employmentReviewGuidanceIdentity) return false;
    document.querySelectorAll('.review-guidance-highlight').forEach(node =>
        node.classList.remove('review-guidance-highlight'));
    let node;
    if (target.stage === 'STAGE1') {
        // Display filters and pagination only; never select/classify/save a day.
        Object.assign(stage1DisplayFilters, { employeeQuery: '', status: 'ALL',
            leave: false, sickness: false, absence: false });
        const key = weeklyHrStage1Key(target.payload.scope);
        const payloads = stage1PayloadsForDisplay().sort(compareWeeklyHrStage1Payloads);
        const index = payloads.findIndex(payload => weeklyHrStage1Key(payload.scope) === key);
        if (index >= 0) weeklyHrStage1Page = Math.floor(index / WEEKLY_HR_STAGE1_PAGE_SIZE) + 1;
        renderWeeklyHrStage1Presentation();
        const row = document.querySelector(`.weekly-hr-stage1-card[data-stage1-key="${CSS.escape(key)}"]`);
        node = target.date ? row?.querySelector(`[data-guidance-date="${CSS.escape(target.date)}"]`) || row : row;
    } else if (target.stage === 'STAGE3') {
        const items = target.payload.lifecycle_projection?.stages?.stage3?.pending_items || [];
        const item = target.date ? items.find(entry => entry.date === target.date) : items[0];
        if (item?.row_id) {
            closeEmploymentReviewGuidancePopover();
            openStage3WeekDetails(stage3WeekKey(target.payload.scope), item.row_id);
            return true;
        }
    }
    if (target.stage === 'STAGE2') node = document.querySelector(`[data-stage2-week-key="${CSS.escape(weeklyHrStage1Key(target.payload.scope))}"]`);
    if (target.stage === 'STAGE4') {
        const feedback = document.querySelector('[data-guidance-stage="STAGE4"] [data-stage4-locate-feedback]');
        return openActionableIssueInTable({ ...target.payload.scope, source_date: target.date }, feedback, true);
    }
    if (target.stage === 'STAGE3' && !node) node = document.querySelector(`[data-review-guidance-key="${CSS.escape(weeklyHrStage1Key(target.payload.scope))}"][data-review-guidance-stage="STAGE3"]`);
    if (target.stage === 'STAGE1' && !target.date) node = node?.querySelector('.weekly-hr-stage1-status') || node;
    node ||= document.querySelector(`[data-guidance-stage="${target.stage}"]`);
    if (!node) return false;
    node.classList.add('review-guidance-highlight');
    node.setAttribute('tabindex', '0');
    node.focus({ preventScroll: true });
    node.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    closeEmploymentReviewGuidancePopover();
    return true;
}

async function handleEmploymentReviewGuidanceClick(event) {
    const move = event.target.closest?.('[data-guidance-move]');
    const week = event.target.closest?.('[data-guidance-week]');
    if ((!move && !week) || typeof EmploymentReviewGuidanceUi === 'undefined') return;
    if (week) {
        const index = employmentReviewGuidanceTargets.findIndex(target =>
            weeklyHrStage1Key(target.payload.scope) === week.dataset.guidanceWeek);
        if (index < 0) return;
        employmentReviewGuidanceIndex = index;
    } else if (move.dataset.guidanceMove === 'first') employmentReviewGuidanceIndex = 0;
    else if (move.dataset.guidanceMove === 'previous') employmentReviewGuidanceIndex -= 1;
    else if (move.dataset.guidanceMove === 'next') employmentReviewGuidanceIndex += 1;
    renderEmploymentReviewGuidance(currentEmploymentReviewLifecyclePresentation,
        [...currentCanonicalLifecyclePayloads].sort(compareWeeklyHrStage1Payloads));
    const target = employmentReviewGuidanceTargets[employmentReviewGuidanceIndex];
    await locateEmploymentReviewGuidanceTarget(target);
}

function renderStage4Summary(payloads = [], stage = null) {
    const strip = document.getElementById('employmentReviewStage4Summary');
    if (!strip) return;
    const stage4Rows = (Array.isArray(payloads) ? payloads : [])
        .map((payload) => payload?.lifecycle_projection?.stages?.stage4)
        .filter(Boolean);
    const attentionWeeks = stage4Rows.filter((stage4) =>
        stage4.business_status === 'BLOCKED' || Number(stage4.pending_count || 0) > 0).length;
    const count = stage?.pending_count ?? attentionWeeks;
    const messages = [];
    if (count) messages.push(`Εκκρεμεί έλεγχος ${count} ${count === 1 ? 'εβδομαδιαίας περίπτωσης' : 'εβδομαδιαίων περιπτώσεων'}.`);
    if (stage?.deferred_count) messages.push(`Στην επόμενη περίοδο: ${stage.deferred_count} εβδομαδιαίες περιπτώσεις εργαζομένων.`);
    strip.classList.toggle('d-none', !messages.length);
    strip.classList.toggle('stage4-summary-attention', count > 0);
    strip.textContent = messages.join(' ');
}

function renderEmploymentReviewStageHeader(header, stage, currentStage) {
    const presentation = stage.presentation_status;
    const status = ['LOCKED', 'COMPLETED', 'DEFERRED_TO_NEXT_PERIOD'].includes(presentation) ? presentation
        : ['BLOCKED', 'STALE'].includes(stage.business_status) ? stage.business_status
            : stage.user_action_required ? 'ACTIVE' : presentation;
    const dependency = /^STAGE([1-4])$/.exec(currentStage || '')?.[1];
    const label = status === 'LOCKED' ? (dependency ? `ΑΝΑΜΟΝΗ ΣΤΑΔΙΟΥ ${dependency}` : 'ΑΝΑΜΟΝΗ')
        : workflowStageStatusLabels[status];
    const count = Number(stage.pending_count || 0);
    const explanation = status === 'BLOCKED' ? 'Χρειάζεται διόρθωση'
        : status === 'STALE' ? 'Χρειάζεται επανέλεγχος' : '';
    const pending = count > 0 && status !== 'LOCKED' && status !== 'COMPLETED'
        ? stage.stage === 'STAGE4' ? `${count} ${count === 1 ? 'περίπτωση ελέγχου' : 'περιπτώσεις ελέγχου'}`
            : stage.pending_unit === 'WEEK' ? `${count} ${count === 1 ? 'εβδομάδα απαιτεί' : 'εβδομάδες απαιτούν'} ενέργεια`
            : `${count} ${count === 1 ? 'εκκρεμότητα' : 'εκκρεμότητες'}` : '';
    header.innerHTML = `<span class="workflow-stage-title">${escapeHtml(workflowStageNames[stage.stage])}</span>
        <span class="badge ${workflowStageStatusClasses[status]}">${escapeHtml(label)}</span>
        ${explanation ? `<span class="workflow-stage-detail">${escapeHtml(explanation)}</span>` : ''}
        ${pending ? `<span class="workflow-stage-detail">${escapeHtml(pending)}</span>` : ''}`;
}

function updateEmploymentReviewWorkflowPresentation() {
    const merged = new Map(currentCanonicalLifecyclePayloads.map(payload => [weeklyHrStage1Key(payload.scope), payload]));
    weeklyHrStage1Payloads.forEach((payload, key) => {
        if (payload.lifecycle_projection) merged.set(key, { ...merged.get(key), ...payload });
    });
    const allPayloads = [...merged.values()].sort(compareWeeklyHrStage1Payloads);
    const lifecycle = derivePeriodLifecyclePresentation(allPayloads, currentEmploymentPeriodControl,
        currentWeeklyHrStage2BulkPreview);
    currentEmploymentReviewLifecyclePresentation = lifecycle;
    renderStage4Summary(allPayloads, lifecycle.stages.STAGE4);
    renderEmploymentReviewBoundaryContextSummary();
    currentStage2DailyResolutionByKey = buildStage2DailyResolutionByKey(allPayloads);
    currentCanonicalDailyEmploymentTypeByKey = buildCanonicalDailyEmploymentTypeByKey(allPayloads);
    if (currentReviewRows.length) renderCurrentReviewRows();
    if (!allPayloads.length) {
        if (typeof EmploymentReviewGuidanceUi !== 'undefined') renderEmploymentReviewGuidance(lifecycle, []);
        document.querySelectorAll('[data-workflow-stage-header]').forEach(header => {
            header.textContent = workflowStageNames[header.dataset.workflowStageHeader];
        });
        document.getElementById('employmentReviewAttentionSummary')?.classList.add('d-none');
        document.getElementById('employmentReviewWorkflowProgress')?.classList.add('d-none');
        return lifecycle;
    }
    renderEmploymentReviewWorkflowGuide(lifecycle);
    Object.values(lifecycle.stages).forEach((stage) => {
        const item = document.querySelector(`[data-workflow-stage="${stage.stage}"]`);
        const button = item?.querySelector('.accordion-button');
        const header = item?.querySelector('[data-workflow-stage-header]');
        const collapseElement = item?.querySelector('.accordion-collapse');
        if (!button || !header || !collapseElement) return;
        const presentationStatus = stage.presentation_status;
        const progressState = employmentReviewProgressState(stage);
        item.classList.toggle('workflow-stage-current', progressState === 'current');
        item.classList.toggle('workflow-stage-blocked', progressState === 'blocked');
        renderEmploymentReviewStageHeader(header, stage, lifecycle.current_stage);
        // Stage access is independent from action eligibility and period write guards.
        const stageViewLocked = stage.stage !== 'STAGE4' && stage.enabled === false;
        button.disabled = stageViewLocked;
        button.setAttribute('aria-disabled', stageViewLocked ? 'true' : 'false');
        if (stage.stage === 'STAGE4') {
            const previewNotice = document.getElementById('employmentReviewStage4PreviewNotice');
            previewNotice?.classList.toggle('d-none', presentationStatus !== 'LOCKED');
        }
    });
    if (typeof EmploymentReviewGuidanceUi !== 'undefined') renderEmploymentReviewGuidance(lifecycle, allPayloads);
    renderWeeklyHrStage2LifecycleFallback(lifecycle);
    renderWeeklyHrStage3(lifecycle);
    syncEmploymentReviewStageAccordionState(lifecycle);
    return lifecycle;
}

function renderWeeklyHrStage1BulkToolbar() {
    const counts = weeklyHrStage1Counts();
    const disabled = counts.selected === 0 || counts.selectedDrafts > 0 ||
        weeklyHrStage1BulkSubmitting || weeklyHrStage1DaySaving;
    return `<div class="card mb-0 weekly-hr-stage1-bulk-toolbar"><div class="card-body p-2">
        <div class="d-flex flex-wrap gap-2 small align-items-end weekly-hr-stage1-filter-row">
            <div class="weekly-hr-stage1-search">
                <label class="form-label mb-1" for="stage1EmployeeSearch">Αναζήτηση εργαζομένου</label>
                <input id="stage1EmployeeSearch" class="form-control form-control-sm" type="search"
                    value="${escapeHtml(stage1DisplayFilters.employeeQuery)}"
                    placeholder="Όνομα ή κωδικός εργαζομένου" autocomplete="off">
            </div>
            <div class="weekly-hr-stage1-status-filter">
                <label class="form-label mb-1" for="stage1StatusFilter">Κατάσταση</label>
                <select id="stage1StatusFilter" class="form-select form-select-sm">
                    <option value="ALL" ${stage1DisplayFilters.status === 'ALL' ? 'selected' : ''}>Όλες (${counts.total})</option>
                    <option value="NEEDS_ACTION" ${stage1DisplayFilters.status === 'NEEDS_ACTION' ? 'selected' : ''}>Χρειάζονται ενέργεια (${counts.needsAction})</option>
                    <option value="BLOCKED" ${stage1DisplayFilters.status === 'BLOCKED' ? 'selected' : ''}>Χρειάζονται διόρθωση (${counts.blocked})</option>
                    <option value="STALE" ${stage1DisplayFilters.status === 'STALE' ? 'selected' : ''}>Τα στοιχεία άλλαξαν (${counts.stale})</option>
                    <option value="COMPLETED" ${stage1DisplayFilters.status === 'COMPLETED' ? 'selected' : ''}>Ολοκληρωμένες (${counts.completed})</option>
                </select>
            </div>
            <span class="border-start ps-2 d-flex flex-wrap gap-2 weekly-hr-stage1-type-filters">
                <label class="form-check form-check-inline mb-0"><input id="stage1FilterLeave" class="form-check-input stage1-display-filter" type="checkbox" data-stage1-filter="leave" ${stage1DisplayFilters.leave ? 'checked' : ''}><span class="form-check-label">Άδειες</span></label>
                <label class="form-check form-check-inline mb-0"><input id="stage1FilterSickness" class="form-check-input stage1-display-filter" type="checkbox" data-stage1-filter="sickness" ${stage1DisplayFilters.sickness ? 'checked' : ''}><span class="form-check-label">Ασθένειες</span></label>
                <label class="form-check form-check-inline mb-0"><input id="stage1FilterAbsence" class="form-check-input stage1-display-filter" type="checkbox" data-stage1-filter="absence" ${stage1DisplayFilters.absence ? 'checked' : ''}><span class="form-check-label">Απουσίες</span></label>
            </span>
            <span class="weekly-hr-stage1-counts text-muted"><span>Εκκρεμότητες χαρακτηρισμού: <strong>${counts.needsAction}</strong></span><span>Εμφανιζόμενες εβδομάδες: <strong id="weeklyHrStage1VisibleCount">${counts.visible}</strong></span><span>Επιλεγμένες εβδομάδες: <strong id="weeklyHrStage1SelectedCount">${counts.selected}</strong></span><span>Επιλεγμένες ημέρες: <strong>${counts.selectedDays}</strong></span><span>Μη αποθηκευμένες αλλαγές: <strong>${counts.drafts}</strong></span></span>
            ${weeklyHrStage1AttentionTooltip ? employmentReviewInlineGuidance(`<p>${escapeHtml(weeklyHrStage1AttentionTooltip)}</p>`, 'weekly-hr-stage1-info-trigger') : ''}
        </div>
        <div class="d-flex flex-wrap gap-1 align-items-center mt-1 pt-1 border-top weekly-hr-legacy-bulk-controls weekly-hr-day-bulk-toolbar">
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-select-all">Επιλογή όλων</button>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary weekly-hr-clear-all">Αποεπιλογή όλων</button>
            <strong class="small">Μη αποθηκευμένες αλλαγές: ${counts.drafts}</strong>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary weekly-hr-select-all-days">Επιλογή εκκρεμών ημερών</button>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary weekly-hr-clear-all-days">Αποεπιλογή</button>
            <div class="dropdown weekly-hr-stage1-bulk-action-dropdown"><button class="btn btn-sm employment-review-action-btn employment-review-action-primary dropdown-toggle weekly-hr-stage1-bulk-action-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">Μαζική ενέργεια</button>
                <ul class="dropdown-menu weekly-hr-stage1-bulk-action-menu"><li><button class="dropdown-item weekly-hr-classify-selected" type="button" data-classification="LEAVE">Άδεια</button></li><li><button class="dropdown-item weekly-hr-classify-selected" type="button" data-classification="SICKNESS">Ασθένεια</button></li><li><button class="dropdown-item weekly-hr-classify-selected" type="button" data-classification="ABSENCE">Απουσία</button></li><li><hr class="dropdown-divider"></li><li><button class="dropdown-item weekly-hr-classify-selected" type="button" data-classification="UNCLASSIFIED">Καθαρισμός</button></li></ul>
            </div>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-success weekly-hr-save-day-classifications" ${weeklyHrStage1DayDrafts.size && !weeklyHrStage1DaySaving ? '' : 'disabled aria-disabled="true"'}>Αποθήκευση ${counts.drafts} ${counts.drafts === 1 ? 'αλλαγής' : 'αλλαγών'}</button>
            <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-success weekly-hr-bulk-complete" ${disabled ? 'disabled aria-disabled="true"' : ''}>Μαζική ολοκλήρωση</button>
            ${counts.selectedDrafts ? `<span class="small text-warning-emphasis weekly-hr-stage1-draft-warning">⚠ ${counts.selectedDrafts} μη αποθηκευμέν${counts.selectedDrafts === 1 ? 'η αλλαγή' : 'ες αλλαγές'}</span>${employmentReviewInlineGuidance(`<p>${escapeHtml(typeof EmploymentReviewGuidance !== 'undefined' ? EmploymentReviewGuidance.describe('STAGE1_UNSAVED_DRAFTS').steps.join(' ') : 'Αποθηκεύστε τους χαρακτηρισμούς πριν από τη μαζική ολοκλήρωση.')}</p>`)}` : ''}
            <span class="small weekly-hr-bulk-progress">${weeklyHrStage1BulkSubmitting ? 'Ολοκλήρωση...' : ''}</span>
            <span class="small weekly-hr-day-save-progress">${weeklyHrStage1DaySaving ? 'Η αποθήκευση βρίσκεται σε εξέλιξη...' : ''}</span>
        </div></div></div>`;
}

function updateWeeklyHrStage1BulkToolbar() {
    const container = document.getElementById('weeklyHrStage1Container');
    const toolbar = container?.querySelector('.weekly-hr-stage1-bulk-toolbar');
    if (toolbar) {
        resetWeeklyHrStage1TooltipInteraction();
        cleanupWeeklyHrStage1BulkDropdownPortal();
        toolbar.outerHTML = renderWeeklyHrStage1BulkToolbar();
        initializeWeeklyHrStage1BulkDropdownPortal(container);
    }
}

function stage1TooltipTarget(node) {
    const container = document.getElementById('weeklyHrStage1Container');
    if (node?.closest?.('[data-review-guidance-key]')) return null;
    const target = node?.closest?.('[data-stage1-tooltip]');
    return target && container?.contains(target) ? target : null;
}

function hideWeeklyHrStage1Tooltip() {
    const tooltip = document.getElementById('weeklyHrStage1HelpTooltip');
    weeklyHrStage1ActiveTooltipTarget?.removeAttribute('aria-describedby');
    weeklyHrStage1ActiveTooltipTarget = null;
    if (!tooltip) return;
    tooltip.style.visibility = 'hidden';
    tooltip.style.opacity = '0';
    tooltip.style.top = '-9999px';
    tooltip.style.left = '-9999px';
}

function resetWeeklyHrStage1TooltipInteraction() {
    weeklyHrStage1HoveredTooltipTarget = null;
    weeklyHrStage1FocusedTooltipTarget = null;
    hideWeeklyHrStage1Tooltip();
}

function calculateWeeklyHrStage1TooltipPosition({ anchorRect, tooltipRect,
    pointerY = null, viewportWidth = window.innerWidth,
    viewportHeight = window.innerHeight, viewportPadding = 10, gap = 8 }) {
    const maximumLeft = Math.max(viewportPadding,
        viewportWidth - tooltipRect.width - viewportPadding);
    const right = anchorRect.right + gap;
    const left = anchorRect.left - tooltipRect.width - gap;
    const finalLeft = right >= viewportPadding &&
        right + tooltipRect.width <= viewportWidth - viewportPadding
        ? right
        : left >= viewportPadding && left <= maximumLeft ? left
            : Math.min(maximumLeft, Math.max(viewportPadding, right));
    const visibleTop = Math.max(anchorRect.top, viewportPadding);
    const visibleBottom = Math.min(anchorRect.bottom,
        viewportHeight - viewportPadding);
    const anchorCenter = anchorRect.top + anchorRect.height / 2;
    const fallbackY = visibleBottom >= visibleTop
        ? (visibleTop + visibleBottom) / 2
        : Math.min(viewportHeight - viewportPadding,
            Math.max(viewportPadding, anchorCenter));
    const verticalAnchor = Number.isFinite(pointerY) ? pointerY : fallbackY;
    const maximumTop = Math.max(viewportPadding,
        viewportHeight - tooltipRect.height - viewportPadding);
    const finalTop = Math.min(maximumTop, Math.max(viewportPadding,
        verticalAnchor - tooltipRect.height / 2));
    return Object.freeze({ left: finalLeft, top: finalTop });
}

function updateWeeklyHrStage1TooltipPointerY(clientY) {
    const tooltip = document.getElementById('weeklyHrStage1HelpTooltip');
    if (!tooltip || !weeklyHrStage1ActiveTooltipTarget ||
        tooltip.style.visibility !== 'visible' || !Number.isFinite(clientY)) return;
    const tooltipRect = tooltip.getBoundingClientRect();
    const viewportPadding = 10;
    const maximumTop = Math.max(viewportPadding,
        window.innerHeight - tooltipRect.height - viewportPadding);
    const finalTop = Math.min(maximumTop, Math.max(viewportPadding,
        clientY - tooltipRect.height / 2));
    tooltip.style.top = `${Math.round(finalTop)}px`;
}

function showWeeklyHrStage1Tooltip(target, pointerY = null) {
    const tooltip = document.getElementById('weeklyHrStage1HelpTooltip');
    const text = target?.dataset?.stage1Tooltip || '';
    if (!tooltip || !target || !text) return;

    hideWeeklyHrStage1Tooltip();
    tooltip.textContent = text;
    tooltip.style.visibility = 'hidden';
    tooltip.style.opacity = '0';
    tooltip.style.top = '0px';
    tooltip.style.left = '0px';

    const anchor = target.closest('td, th') || target;
    const anchorRect = anchor.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const position = calculateWeeklyHrStage1TooltipPosition({
        anchorRect, tooltipRect, pointerY
    });

    tooltip.style.top = `${Math.round(position.top)}px`;
    tooltip.style.left = `${Math.round(position.left)}px`;
    weeklyHrStage1ActiveTooltipTarget = target;
    target.setAttribute('aria-describedby', tooltip.id);
    tooltip.style.visibility = 'visible';
    tooltip.style.opacity = '1';
}

function initializeWeeklyHrStage1Tooltips() {
    const container = document.getElementById('weeklyHrStage1Container');
    if (!container || container.dataset.stage1TooltipDelegated === 'true') return;
    container.dataset.stage1TooltipDelegated = 'true';

    container.addEventListener('mouseover', (event) => {
        const target = stage1TooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        weeklyHrStage1HoveredTooltipTarget = target;
        showWeeklyHrStage1Tooltip(target, event.clientY);
    });
    container.addEventListener('mousemove', (event) => {
        const target = stage1TooltipTarget(event.target);
        if (!target || target !== weeklyHrStage1HoveredTooltipTarget ||
            target !== weeklyHrStage1ActiveTooltipTarget) return;
        updateWeeklyHrStage1TooltipPointerY(event.clientY);
    });
    container.addEventListener('mouseout', (event) => {
        const target = stage1TooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        if (weeklyHrStage1HoveredTooltipTarget === target) {
            weeklyHrStage1HoveredTooltipTarget = null;
        }
        if (weeklyHrStage1FocusedTooltipTarget !== target) hideWeeklyHrStage1Tooltip();
    });
    container.addEventListener('focusin', (event) => {
        const target = stage1TooltipTarget(event.target);
        if (!target) return;
        weeklyHrStage1FocusedTooltipTarget = target;
        showWeeklyHrStage1Tooltip(target);
    });
    container.addEventListener('focusout', (event) => {
        const target = stage1TooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        if (weeklyHrStage1FocusedTooltipTarget === target) {
            weeklyHrStage1FocusedTooltipTarget = null;
        }
        if (weeklyHrStage1HoveredTooltipTarget !== target) hideWeeklyHrStage1Tooltip();
    });
    window.addEventListener('scroll', hideWeeklyHrStage1Tooltip, true);
    window.addEventListener('resize', hideWeeklyHrStage1Tooltip);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') hideWeeklyHrStage1Tooltip();
    });
}

function cleanupWeeklyHrStage1BulkDropdownPortal({ restore = false } = {}) {
    const portal = weeklyHrStage1BulkDropdownPortal;
    if (!portal) return;
    if (restore && portal.parent?.isConnected) {
        portal.parent.insertBefore(portal.menu, portal.nextSibling);
        portal.menu.classList.remove('weekly-hr-stage1-bulk-action-menu-portal');
    } else {
        portal.menu.remove();
    }
    weeklyHrStage1BulkDropdownPortal = null;
}

function initializeWeeklyHrStage1BulkDropdownPortal(root = document) {
    if (!window.bootstrap?.Dropdown) return;
    const toggle = root.querySelector('.weekly-hr-stage1-bulk-action-toggle');
    const menu = root.querySelector('.weekly-hr-stage1-bulk-action-menu');
    if (!toggle || !menu) return;
    bootstrap.Dropdown.getOrCreateInstance(toggle, {
        popperConfig: (defaultConfig) => ({ ...defaultConfig, strategy: 'fixed' })
    });
    toggle.addEventListener('show.bs.dropdown', () => {
        cleanupWeeklyHrStage1BulkDropdownPortal();
        weeklyHrStage1BulkDropdownPortal = {
            menu, parent: menu.parentNode, nextSibling: menu.nextSibling
        };
        menu.classList.add('weekly-hr-stage1-bulk-action-menu-portal');
        document.body.appendChild(menu);
    });
    toggle.addEventListener('hidden.bs.dropdown', () => {
        cleanupWeeklyHrStage1BulkDropdownPortal({ restore: true });
    });
}

function weeklyHrStage1IndexWarning(payload = {}) {
    return payload.write_enabled === false &&
        payload.write_disabled_code === 'WEEKLY_HR_WORKFLOW_INDEXES_NOT_READY'
        ? '<details class="small text-muted"><summary>Δεν είναι διαθέσιμη η ασφαλής αποθήκευση.</summary>' +
            (typeof EmploymentReviewGuidanceUi !== 'undefined'
                ? EmploymentReviewGuidanceUi.failureHtml({ code: payload.write_disabled_code }, { readOnly: true })
                : '1. Εκτελέστε νέα «Αναζήτηση». 2. Αν η αποθήκευση παραμένει ανενεργή, ζητήστε τεχνικό έλεγχο. Δεν αποθηκεύτηκε αλλαγή από την προβολή. Αναφορά: HR-GUIDANCE.') + '</details>'
        : '';
}

function stage1NaturalWeekDates(weekStart) {
    const start = new Date(`${stage1DateKey(weekStart)}T12:00:00Z`);
    if (Number.isNaN(start.getTime())) return [];
    return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(start);
        date.setUTCDate(start.getUTCDate() + index);
        return date.toISOString().slice(0, 10);
    });
}

function isEmploymentReviewDateOwned(payload, date) {
    const scope = payload?.employment_date_scope ||
        payload?.lifecycle_projection?.employment_date_scope;
    return !Array.isArray(scope?.employment_owned_dates) ||
        scope.employment_owned_dates.includes(date);
}

// Presentation only: use the existing review classification, never infer work from hours.
function weeklyHrDailyClassificationLabel(row = {}, daily = {}, frozen = false) {
    const presentation = frozen ? null : resolveReviewApologistikoPresentation(row, {
        stage2AutomaticResolution: resolveStage2DailyPresentation(row)
    });
    const presentationValue = presentation?.source === 'persisted_noncanonical'
        ? row.kathgoria_ergasias_apologistika || (row.repo_apologistika === true ? 'ΑΝ' : 'ΜΕ')
        : presentation?.source === 'derived_card_quality' ? '' : presentation?.text;
    const candidates = frozen ? [
        row.repo_apologistika === true ? 'ΡΕΠΟ' : '', row.adeia_apologistika === true ? 'ΑΔΕΙΑ' : '',
        row.astheneia_apologistika === true ? 'ΑΣΘΕΝΕΙΑ' : '', row.apousia_apologistika === true ? 'ΑΠΟΥΣΙΑ' : '',
        row.kathgoria_ergasias_apologistika, globalThis.AccountingControlResult?.(row).category,
        row.argia_apologistika === true ? 'ΑΡΓΙΑ' : ''
    ] : [presentationValue, daily.current_apologistiko_classification, row.kathgoria_ergasias_apologistika,
        daily.actual_classification, row.repo_apologistika === true ? 'ΑΝ' : '', row.kathgoria_ergasias];
    const value = candidates.map(value => String(value || '').trim())
        .find(value => value && !['—', '-', 'UNCLASSIFIED', 'ΑΧΑΡΑΚΤΗΡΙΣΤΟ'].includes(value));
    if (!value) return 'Χωρίς στοιχεία';
    return { 'ΕΡΓΑΣΙΑ': 'ΕΡΓ', 'ΕΡΓ': 'ΕΡΓ', 'ΑΝ': 'ΡΕΠΟ', 'ΡΕΠΟ': 'ΡΕΠΟ',
        'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ': 'ΡΕΠΟ', 'ΜΕ': 'ΜΕ', 'ΜΗ ΕΡΓΑΣΙΑ': 'ΜΕ',
        'POSSIBLE_LEAVE': 'ΠΙΘ. ΑΔΕΙΑ', 'ΠΙΘΑΝΗ ΑΔΕΙΑ': 'ΠΙΘ. ΑΔΕΙΑ',
        'ΕΞΕΤΑΣΗ ΣΤΗΝ ΕΠΟΜΕΝΗ ΠΕΡΙΟΔΟ': 'ΠΙΘ. ΑΔΕΙΑ',
        'ΑΔΕΙΑ': 'ΑΔΕΙΑ', 'ΑΣΘΕΝΕΙΑ': 'ΑΣΘΕΝΕΙΑ', 'ΑΠΟΥΣΙΑ': 'ΑΠΟΥΣΙΑ',
        'ΑΡΓΙΑ': 'ΑΡΓΙΑ' }[value.toLocaleUpperCase('el-GR')] || value;
}

function stage1ReadOnlyDayLabel(payload, date, row) {
    return weeklyHrDailyClassificationLabel(row || {},
        stage1DailyPresentationForDate(payload, date) || {}, payload.stage1_context_rows?.includes(row) === true);
}

function stage1DayTileState(payload, date, row) {
    const rowId = String(row?._id || '');
    const draft = weeklyHrStage1DayDrafts.get(rowId);
    const classification = draft?.classification || (row
        ? stage1ClassificationForRow(row) : 'UNCLASSIFIED');
    const label = draft
        ? stage1ClassificationLabel(draft.classification).toLocaleUpperCase('el-GR')
        : stage1ReadOnlyDayLabel(payload, date, row);
    const leaveCategory = ['LEAVE', 'SICKNESS'].includes(classification)
        ? String(draft?.kathgoria_adeias_apologistika ||
            row?.kathgoria_adeias_apologistika || '') : '';
    return { classification, label, leaveCategory, draft: Boolean(draft) };
}

function isWeeklyHrStage1DayPending(payload, date) {
    const row = stage1RowForDate(payload, date);
    if (!isEmploymentReviewDateOwned(payload, date) ||
        !(isWeeklyHrStage1Selectable(payload) || row?.historical_payable_stage1_editable === true) ||
        !stage1RelevantDates(payload).includes(date)) {
        return false;
    }
    const actionableDates = payload.period_slice?.actionable_dates;
    if (Array.isArray(actionableDates) && !actionableDates.includes(date)) return false;
    return Boolean(row) && row.authoritative_read_only !== true && stage1DayTileState(payload, date, row).classification === 'UNCLASSIFIED';
}

function selectVisiblePendingWeeklyHrStage1Days() {
    weeklyHrStage1DaySelected.clear();
    visibleWeeklyHrStage1Payloads().forEach((payload) =>
        stage1RelevantDates(payload).forEach((date) => {
            if (!isWeeklyHrStage1DayPending(payload, date)) return;
            const row = stage1RowForDate(payload, date);
            if (row) weeklyHrStage1DaySelected.add(String(row._id));
        }));
    rerenderWeeklyHrStage1Rows();
}

function stage1ContextPeriodPresentation(payload, date) {
    const periodStart = stage1DateKey(payload?.scope?.period_start);
    const periodEnd = stage1DateKey(payload?.scope?.period_end);
    const direction = periodStart && date < periodStart ? 'previous'
        : periodEnd && date > periodEnd ? 'next' : 'current';
    const relation = direction === 'next' ? 'επόμενη'
        : direction === 'previous' ? 'προηγούμενη' : '';
    return { direction, title: relation
        ? `Η ημέρα ανήκει στην ${relation} περίοδο και εμφανίζεται μόνο για τον εβδομαδιαίο έλεγχο. Δεν μπορεί να τροποποιηθεί εδώ.`
        : '' };
}

// Read stored actual intervals only; declarations are never a fallback.
function stage1ActualIntervalsHtml(payload, date, row, storedOnly = false) {
    const stored = [1, 2, 3].map(number => ({
        start: String(row?.[`apo_ora_0${number}_apologistika`] || '').trim(),
        end: String(row?.[`eos_ora_0${number}_apologistika`] || '').trim()
    })).filter(interval => interval.start && interval.end);
    const cards = [1, 2, 3].map(number => ({
        start: String(row?.[`cards_apo_ora_0${number}`] || '').trim(),
        end: String(row?.[`cards_eos_ora_0${number}`] || '').trim()
    })).filter(interval => interval.start && interval.end);
    const intervals = storedOnly || stored.length ? stored : cards.length ? cards
        : (stage1DailyPresentationForDate(payload, date)?.card_intervals || []);
    return `<span class="weekly-hr-stage1-actual-intervals">${intervals
        .filter(interval => interval.start && interval.end)
        .map(interval => `<span>${escapeHtml(interval.start)} – ${escapeHtml(interval.end)}</span>`)
        .join('')}</span>`;
}

let weeklyHrDayHeightObserver;
let weeklyHrDayHeightFrame;
function equalizeWeeklyHrDayHeights() {
    const container = document.getElementById('weeklyHrStage1Container');
    if (!container) return;
    cancelAnimationFrame(weeklyHrDayHeightFrame);
    weeklyHrDayHeightFrame = requestAnimationFrame(() => {
        const tiles = [...container.querySelectorAll('.weekly-hr-stage1-day-tile')];
        if (!tiles.length || !container.getBoundingClientRect().width) return;
        for (const name of ['--weekly-day-height', '--weekly-day-label-height']) {
            container.style.removeProperty(name);
        }
        const labels = tiles.map(tile => tile.querySelector('strong')).filter(Boolean);
        container.style.setProperty('--weekly-day-label-height',
            `${Math.ceil(Math.max(0, ...labels.map(label => label.getBoundingClientRect().height)))}px`);
        const height = Math.ceil(Math.max(...tiles.map(tile => {
            const cell = tile.closest('td');
            const style = getComputedStyle(cell);
            return Math.max(tile.getBoundingClientRect().height,
                cell.getBoundingClientRect().height - parseFloat(style.paddingTop) -
                parseFloat(style.paddingBottom) - parseFloat(style.borderTopWidth) -
                parseFloat(style.borderBottomWidth));
        })));
        container.style.setProperty('--weekly-day-height', `${height}px`);
    });
    if (!weeklyHrDayHeightObserver) {
        let lastWidth = -1;
        weeklyHrDayHeightObserver = new ResizeObserver(entries => {
            const width = entries[0].contentRect.width;
            if (width !== lastWidth) {
                lastWidth = width;
                equalizeWeeklyHrDayHeights();
            }
        });
        weeklyHrDayHeightObserver.observe(container);
        document.fonts?.ready.then(equalizeWeeklyHrDayHeights);
    }
}

function weeklyHrRepoCandidateBadge(payload, date) {
    const evidence = payload?.lifecycle_projection?.weekly_rest_candidate_presentation;
    return evidence?.dates?.includes(date)
        ? ' <span class="weekly-hr-repo-candidate-badge" title="Υποψήφια ημέρα ΡΕΠΟ">ΥΠΟΨ. ΡΕΠΟ</span>' : '';
}

function weeklyHrRepoCandidatePayloadForRow(row) {
    const date = stage1DateKey(row.hmeromhnia);
    const payloads = [...weeklyHrStage1Payloads.values(), ...currentCanonicalLifecyclePayloads];
    return payloads.find(payload => String(payload.scope?.employee_kodikos || '') === String(row.kodikos || '') &&
        String(payload.scope?.ypokatasthma || '').padStart(4, '0') === String(row.ypokatasthma || '').padStart(4, '0') &&
        payload.lifecycle_projection?.weekly_rest_candidate_presentation?.dates?.includes(date));
}

function renderWeeklyHrRepoCandidatesSummary(groups = []) {
    return groups.flatMap(({ key, payload, pending_items }) => {
        const candidates = new Set(payload?.lifecycle_projection?.weekly_rest_candidate_presentation?.dates || []);
        const byDate = new Map(pending_items.filter(item => item.row_id && candidates.has(item.date))
            .map(item => [item.date, item.row_id]));
        return [...byDate].map(([date, rowId]) => `<button type="button" class="weekly-hr-repo-candidate-summary stage3-open-week"
            data-repo-candidate="true" data-stage3-week-key="${escapeHtml(key)}" data-stage3-target-row-id="${escapeHtml(rowId)}"
            aria-haspopup="dialog" title="Άνοιγμα χαρακτηρισμού υποψήφιας ημέρας ΡΕΠΟ">${escapeHtml(payload.scope?.employee_kodikos || '')} · ${escapeHtml(formatStage1DateKey(date).slice(0, 5))} · ΠΙΘ. ΑΔΕΙΑ${weeklyHrRepoCandidateBadge(payload, date)}</button>`);
    }).join('');
}

function weeklyHrRepoCandidateAttributes(payload, date, label) {
    const evidence = payload?.lifecycle_projection?.weekly_rest_candidate_presentation;
    return label === 'ΠΙΘ. ΑΔΕΙΑ' && evidence?.dates?.includes(date)
        ? 'data-repo-candidate="true" title="Υποψήφια ημέρα ΡΕΠΟ"' : '';
}

function renderStage1MatrixDayCell(payload, date, relevantDates) {
    if (!isEmploymentReviewDateOwned(payload, date)) {
        return '<td class="weekly-hr-stage1-matrix-day-cell employment-review-outside-employment"></td>';
    }
    const contextRow = payload.stage1_context_rows?.find(row => stage1DateKey(row.hmeromhnia) === date);
    const row = contextRow || stage1RowForDate(payload, date);
    const actionableDates = payload.period_slice?.actionable_dates;
    const context = stage1ContextPeriodPresentation(payload, date);
    const actionable = !contextRow && (Array.isArray(actionableDates)
        ? actionableDates.includes(date) : relevantDates.includes(date));
    const editable = actionable && relevantDates.includes(date) && Boolean(row) && row.authoritative_read_only !== true;
    const state = stage1DayTileState(payload, date, row);
    const guidanceAttributes = employmentReviewGuidanceAttributes(payload, 'STAGE1', date);
    const actualIntervals = stage1ActualIntervalsHtml(payload, date, row, Boolean(contextRow));
    const repoCandidate = contextRow ? '' : weeklyHrRepoCandidateAttributes(payload, date, state.label);
    if (editable) {
        const rowId = String(row._id);
        return `<td class="weekly-hr-stage1-matrix-day-cell" data-guidance-date="${escapeHtml(date)}" ${guidanceAttributes} ${repoCandidate}>
            <div class="weekly-hr-stage1-day-tile weekly-hr-stage1-day-tile-editable ${state.draft ? 'has-draft' : 'is-pending'}">
                <input type="checkbox" class="form-check-input weekly-hr-stage1-day-select" data-row-id="${escapeHtml(rowId)}" aria-label="Επιλογή ${escapeHtml(formatStage1DateKey(date))}" ${weeklyHrStage1DaySelected.has(rowId) ? 'checked' : ''}>
                <button type="button" class="weekly-hr-stage1-open-editor" data-row-id="${escapeHtml(rowId)}" ${state.draft ? 'data-stage1-tooltip="Μη αποθηκευμένη αλλαγή"' : ''}>
                    <span class="weekly-hr-stage1-day-date">${escapeHtml(formatStage1DateKey(date).slice(0, 5))}</span>
                    <strong>${escapeHtml(state.label)}</strong>
                    ${actualIntervals}${repoCandidate ? weeklyHrRepoCandidateBadge(payload, date) : ''}
                    ${state.leaveCategory ? `<span>${escapeHtml(state.leaveCategory)}</span>` : ''}
                    ${state.draft ? '<span class="weekly-hr-stage1-draft-marker" aria-hidden="true">●</span>' : ''}
                </button>
                ${employmentReviewGuidanceInfo(guidanceAttributes)}
            </div></td>`;
    }
    const tooltipAttributes = !actionable && context.title ? 'tabindex="0"' : '';
    const contextDetails = !actionable && context.title ? `<p>${escapeHtml(payload.scope.employee_kodikos)} · ${escapeHtml(payload.employee_name || '')}<br>${escapeHtml(formatStage1DateKey(date))}</p><p>${escapeHtml(context.title)}</p>` : '';
    const guidanceInfo = guidanceAttributes
        ? employmentReviewGuidanceInfo(guidanceAttributes) + (contextDetails ? `<template data-review-guidance-supplement>${contextDetails}</template>` : '')
        : contextDetails ? employmentReviewInlineGuidance(contextDetails) : '';
    const detailsButton = row
        ? `<button type="button" class="weekly-hr-stage1-readonly-tile weekly-hr-open-day" data-row-id="${escapeHtml(String(row._id))}" ${context.direction !== 'current' ? 'disabled aria-disabled="true"' : ''} ${tooltipAttributes}>`
        : `<span class="weekly-hr-stage1-readonly-tile" ${tooltipAttributes}>`;
    const closeTag = row ? '</button>' : '</span>';
    return `<td class="weekly-hr-stage1-matrix-day-cell weekly-hr-stage1-readonly-day ${context.direction !== 'current' ? 'weekly-hr-stage1-context-day' : ''}" data-guidance-date="${escapeHtml(date)}" ${guidanceAttributes} ${repoCandidate}>
        <div class="weekly-hr-stage1-day-tile">${detailsButton}<span class="weekly-hr-stage1-day-date">${escapeHtml(formatStage1DateKey(date).slice(0, 5))}</span>
        <strong>${escapeHtml(state.label)}</strong>
        ${actualIntervals}${repoCandidate ? weeklyHrRepoCandidateBadge(payload, date) : ''}
        ${state.leaveCategory ? `<span>${escapeHtml(state.leaveCategory)}</span>` : ''}${closeTag}${guidanceInfo}</div></td>`;
}

function stage1PayloadForRowId(rowId) {
    return [...weeklyHrStage1Payloads.values()].find((payload) =>
        (payload.rows || []).some((row) => String(row?._id) === String(rowId))) || null;
}

function weeklyHrStage1PendingRowIds() {
    const result = [];
    stage1ApplyDisplayFilters(stage1PayloadsForDisplay().sort(compareWeeklyHrStage1Payloads))
        .forEach(({ payload }) => stage1RelevantDates(payload).forEach((date) => {
            if (Array.isArray(payload.period_slice?.actionable_dates) &&
                !payload.period_slice.actionable_dates.includes(date)) return;
            const row = stage1RowForDate(payload, date);
            if (row) result.push(String(row._id));
        }));
    return [...new Set(result)];
}

function renderWeeklyHrStage1DayEditorPanel(rowId) {
    const payload = stage1PayloadForRowId(rowId);
    const row = weeklyHrStage1RowsById.get(String(rowId));
    if (!payload || !row) return '';
    const date = stage1DateKey(row.hmeromhnia);
    if (!isEmploymentReviewDateOwned(payload, date)) return '';
    const state = stage1DayTileState(payload, date, row);
    const draft = weeklyHrStage1DayDrafts.get(String(rowId));
    const leaveCategory = draft?.kathgoria_adeias_apologistika ||
        (['LEAVE', 'SICKNESS'].includes(state.classification)
            ? row.kathgoria_adeias_apologistika : '') || '';
    const pendingIds = weeklyHrStage1PendingRowIds();
    const index = pendingIds.indexOf(String(rowId));
    return `<div class="offcanvas-header"><div><h5 class="offcanvas-title mb-0">Χαρακτηρισμός ημέρας</h5>
        <div class="small text-muted">${escapeHtml(payload.scope.employee_kodikos)} · ${escapeHtml(payload.employee_name || '')}</div></div>
        <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Κλείσιμο"></button></div>
        <div class="offcanvas-body"><dl class="row small mb-2 weekly-hr-stage1-editor-summary">
            <dt class="col-4">Εβδομάδα</dt><dd class="col-8">${escapeHtml(formatStage1DateKey(payload.scope.week_start))}–${escapeHtml(formatStage1DateKey(payload.scope.week_end))}</dd>
            <dt class="col-4">Ημέρα</dt><dd class="col-8">${escapeHtml(formatStage1DateKey(date))}</dd></dl>
            ${renderStage1DayFacts(payload, date)}
            <div class="mt-3"><label class="form-label fw-semibold" for="weeklyHrStage1DrawerClassification">Χαρακτηρισμός</label>
                <select id="weeklyHrStage1DrawerClassification" class="form-select weekly-hr-stage1-day-classification" data-row-id="${escapeHtml(String(rowId))}">
                    ${['UNCLASSIFIED', 'LEAVE', 'SICKNESS', 'ABSENCE'].map((value) => `<option value="${value}" ${state.classification === value ? 'selected' : ''}>${escapeHtml(stage1ClassificationLabel(value))}</option>`).join('')}
                </select>
                <div class="mt-2 ${['LEAVE', 'SICKNESS'].includes(state.classification) ? '' : 'd-none'} weekly-hr-stage1-drawer-leave-wrap">
                    <label class="form-label fw-semibold" for="weeklyHrStage1DrawerLeaveCategory">Κατηγορία άδειας</label>
                    <select id="weeklyHrStage1DrawerLeaveCategory" class="form-select weekly-hr-stage1-leave-category" data-row-id="${escapeHtml(String(rowId))}">${stage1LeaveCategoryOptions(leaveCategory)}</select>
                </div>
                ${state.draft ? '<div class="small text-warning-emphasis mt-2">● Μη αποθηκευμένη αλλαγή</div>' : ''}
            </div></div>
        <div class="offcanvas-footer weekly-hr-stage1-editor-navigation">
            <button type="button" class="btn btn-sm weekly-hr-stage1-editor-nav weekly-hr-stage1-editor-prev" data-direction="previous" ${index <= 0 ? 'disabled' : ''}>← Προηγούμενη εκκρεμότητα</button>
            <button type="button" class="btn btn-sm weekly-hr-stage1-editor-nav weekly-hr-stage1-editor-next" data-direction="next" ${index < 0 || index >= pendingIds.length - 1 ? 'disabled' : ''}>Επόμενη εκκρεμότητα →</button>
        </div>`;
}

function openWeeklyHrStage1DayEditor(rowId) {
    if (weeklyHrStage1RowsById.get(String(rowId))?.authoritative_read_only === true) return;
    const content = renderWeeklyHrStage1DayEditorPanel(rowId);
    if (!content) return;
    weeklyHrStage1EditorRowId = String(rowId);
    let panel = document.getElementById('weeklyHrStage1DayEditor');
    if (!panel) {
        panel = document.createElement('div');
        panel.id = 'weeklyHrStage1DayEditor';
        panel.className = 'offcanvas offcanvas-end weekly-hr-stage1-day-editor';
        panel.tabIndex = -1;
        document.body.appendChild(panel);
    }
    panel.innerHTML = content;
    if (!panel.leaveCategoryDropdown && window.createEmployeeHistoryProposalDropdowns) {
        panel.leaveCategoryDropdown = window.createEmployeeHistoryProposalDropdowns({
            root: panel, selector: '#weeklyHrStage1DrawerLeaveCategory',
            panelId: 'weekly-hr-day-leave-options', panelClass: 'weekly-hr-day-leave-options', containEscape: true, restoreFocus: true
        });
        panel.addEventListener('hide.bs.offcanvas', () => panel.leaveCategoryDropdown.close());
    }
    bootstrap.Offcanvas.getOrCreateInstance(panel).show();
}

function navigateWeeklyHrStage1DayEditor(direction) {
    const pendingIds = weeklyHrStage1PendingRowIds();
    const currentIndex = pendingIds.indexOf(String(weeklyHrStage1EditorRowId));
    const targetIndex = currentIndex + (direction === 'previous' ? -1 : 1);
    if (targetIndex < 0 || targetIndex >= pendingIds.length) return;
    weeklyHrStage1EditorRowId = pendingIds[targetIndex];
    const panel = document.getElementById('weeklyHrStage1DayEditor');
    if (panel) panel.innerHTML = renderWeeklyHrStage1DayEditorPanel(weeklyHrStage1EditorRowId);
}

function renderWeeklyHrStage1Card(payload, filteredDates = null) {
    const scope = payload.scope;
    const key = weeklyHrStage1Key(scope);
    const businessStatus = weeklyHrStage1BusinessStatus(payload);
    const stale = businessStatus === 'STALE';
    const restReviewPending = (payload.lifecycle_projection?.derived_possible_leave_pending_dates || []).length > 0;
    const statusText = restReviewPending ? 'Εκκρεμεί έλεγχος ημέρας / ΡΕΠΟ' : weeklyHrHasOnlyOrphanBlockers(payload)
        ? 'Απαιτείται επίλυση ορφανού χτυπήματος' : ({ OPEN: 'Ανοιχτό', COMPLETED: 'Ολοκληρωμένο',
        BLOCKED: 'Μπλοκαρισμένο', STALE: 'Τα στοιχεία άλλαξαν',
        DEFERRED_TO_NEXT_PERIOD: 'Θα μεταφερθεί στην επόμενη περίοδο' }[businessStatus] || businessStatus);
    // Weekly causes retain their affected dates here; daily causes have their
    // own buttons and are not repeated in this explanation.
    const weekGuidanceAttributes = employmentReviewGuidanceAttributes(payload, 'STAGE1');
    const selectable = isWeeklyHrStage1Selectable(payload);
    const selected = selectable && weeklyHrStage1Selected.has(key);
    const selection = `<input type="checkbox" class="form-check-input weekly-hr-stage1-select" aria-label="Επιλογή εβδομάδας" data-stage1-key="${escapeHtml(key)}" ${selected ? 'checked' : ''} ${selectable ? '' : 'disabled'}>`;
    const indexWarning = weeklyHrStage1IndexWarning(payload);
    const relevantDates = stage1RelevantDates(payload);
    const weekDates = stage1NaturalWeekDates(scope.week_start);
    const dayCells = weekDates.map((date) => renderStage1MatrixDayCell(
        payload, date, relevantDates)).join('');
    const orphanItems = Array.isArray(filteredDates) ? '' : [
        ...weeklyHrOrphanRows(payload).map(row => renderWeeklyHrOrphanItem(row, { compact: true })),
        ...weeklyHrZeroLengthRows(payload).map(row => renderWeeklyHrZeroLengthItem(row, { compact: true })),
        ...weeklyHrSuspiciousShortRows(payload).map(row => renderWeeklyHrSuspiciousShortItem(row, { compact: true }))
    ].join('');
    return `<tr class="weekly-hr-stage1-card" data-stage1-key="${escapeHtml(key)}">
        <td>${selection}</td><td>${escapeHtml(scope.employee_kodikos)}</td>
        <td class="weekly-hr-stage1-employee" tabindex="0" data-stage1-tooltip="${escapeHtml(payload.employee_name || '')}">${escapeHtml(payload.employee_name || '')}</td>
        <td class="text-nowrap">${escapeHtml(formatStage1DateKey(scope.week_start).slice(0, 5))}–${escapeHtml(formatStage1DateKey(scope.week_end).slice(0, 5))}</td>
        <td class="weekly-hr-stage1-status" ${weekGuidanceAttributes}><span class="badge bg-${stale || restReviewPending ? 'warning text-dark' : businessStatus === 'COMPLETED' ? 'success' : businessStatus === 'BLOCKED' ? 'danger' : 'secondary'}">${escapeHtml(statusText)}</span>${employmentReviewGuidanceInfo(weekGuidanceAttributes)}${orphanItems}${indexWarning}</td>
        ${dayCells}
    </tr>`;
}

function renderWeeklyHrStage1Error(scope, error) {
    return `<tr class="weekly-hr-stage1-card" data-stage1-key="${escapeHtml(weeklyHrStage1Key(scope))}"><td colspan="12">
        <div class="alert alert-danger py-2 mb-0">${escapeHtml(scope.employee_kodikos)} · ${escapeHtml(formatStage1DateKey(scope.week_start))}–${escapeHtml(formatStage1DateKey(scope.week_end))}: Αποτυχία φόρτωσης Σταδίου 1: ${escapeHtml(error?.message || 'Άγνωστο σφάλμα.')}</div>
    </td></tr>`;
}

function renderWeeklyHrStage1Presentation() {
    const container = document.getElementById('weeklyHrStage1Container');
    if (!container) return;
    pruneHiddenWeeklyHrStage1Selections();
    const filtered = stage1ApplyDisplayFilters(
        stage1PayloadsForDisplay().sort(compareWeeklyHrStage1Payloads)
    );
    const totalPages = Math.max(1, Math.ceil(filtered.length / WEEKLY_HR_STAGE1_PAGE_SIZE));
    weeklyHrStage1Page = Math.min(Math.max(weeklyHrStage1Page, 1), totalPages);
    const start = (weeklyHrStage1Page - 1) * WEEKLY_HR_STAGE1_PAGE_SIZE;
    const cards = filtered.slice(start, start + WEEKLY_HR_STAGE1_PAGE_SIZE)
        .map(({ payload, dates }) => renderWeeklyHrStage1Card(payload, dates));
    const emptyFilteredResult = stage1PayloadsForDisplay().length > 0 && filtered.length === 0
        ? '<div class="small text-muted py-3 text-center">Δεν βρέθηκαν εγγραφές με τα επιλεγμένα φίλτρα.</div>'
        : '';
    const pagination = `<div class="d-flex align-items-center justify-content-between gap-2 py-2 weekly-hr-stage1-pagination">
        <span class="small text-muted">Σύνολο: ${filtered.length} · Σελίδα ${weeklyHrStage1Page} από ${totalPages}</span>
        <div class="btn-group btn-group-sm"><button type="button" class="btn btn-outline-secondary weekly-hr-stage1-page-prev" ${weeklyHrStage1Page <= 1 ? 'disabled' : ''}>Προηγούμενη</button>
        <button type="button" class="btn btn-outline-secondary weekly-hr-stage1-page-next" ${weeklyHrStage1Page >= totalPages ? 'disabled' : ''}>Επόμενη</button></div></div>`;
    resetWeeklyHrStage1TooltipInteraction();
    cleanupWeeklyHrStage1BulkDropdownPortal();
    container.innerHTML = `${renderWeeklyHrStage1BulkToolbar()}<div class="weekly-hr-stage1-table-shell" tabindex="0" role="region" aria-label="Χαρακτηρισμός ημερών — κύλιση πίνακα"><table class="table table-sm table-bordered align-middle weekly-hr-stage1-table">
        <colgroup><col class="stage1-col-select"><col class="stage1-col-code"><col class="stage1-col-employee"><col class="stage1-col-week"><col class="stage1-col-status"><col span="7" class="stage1-col-day"></colgroup>
        <thead><tr><th>Επιλογή</th><th>Κωδικός</th><th>Εργαζόμενος</th><th>Εβδομάδα</th><th>Κατάσταση</th><th>Δευ</th><th>Τρι</th><th>Τετ</th><th>Πεμ</th><th>Παρ</th><th>Σαβ</th><th>Κυρ</th></tr></thead>
        <tbody>${cards.join('')}</tbody></table>${emptyFilteredResult}</div>${pagination}`;
    initializeWeeklyHrStage1BulkDropdownPortal(container);
    equalizeWeeklyHrDayHeights();
    updateWeeklyDeviationStickyMetrics();
    renderEmploymentReviewReadWarnings(currentReviewReadWarnings,
        filtered.slice(start, start + WEEKLY_HR_STAGE1_PAGE_SIZE).map(item => item.payload));
}

async function refreshWeeklyHrStage1Scope(scope) {
    // Called after an explicit write. Refresh lifecycle, counters, fingerprints,
    // period protections and details together from the full Search source.
    if (await loadResults() === false) {
        throw new Error('Η ενέργεια αποθηκεύτηκε, αλλά δεν επιβεβαιώθηκε η νέα κατάσταση όλων των σταδίων. 1. Πατήστε «Αναζήτηση». 2. Ελέγξτε ξανά τις εκκρεμότητες πριν συνεχίσετε. Αναφορά: REVIEW-REFRESH.');
    }
    await loadPreparedWeeklyHrStage1();
    return scope ? weeklyHrStage1Payloads.get(weeklyHrStage1Key(scope)) || null : null;
}

async function renderWeeklyHrStage1(rows, { search_start = '', search_end = '', storedPayloads = null } = {}) {
    const generation = currentReviewLoadGeneration;
    const container = document.getElementById('weeklyHrStage1Container');
    if (!container) return;
    resetWeeklyHrStage1TooltipInteraction();
    const scopes = buildWeeklyHrStage1Scopes(
        rows,
        search_start,
        search_end,
        currentCanonicalLifecyclePayloads,
        currentReviewDeviations
    );
    container.innerHTML = '';
    weeklyHrStage1Scopes.clear();
    weeklyHrStage1RowsById.clear();
    weeklyHrStage1Payloads.clear();
    weeklyHrStage1Selected.clear();
    weeklyHrStage1DaySelected.clear();
    weeklyHrStage1DayDrafts.clear();
    weeklyHrStage1Page = 1;
    await loadWeeklyHrLeaveCategories().catch((error) => console.warn('[weeklyHrLeaveCategories]', error));
    if (generation !== currentReviewLoadGeneration) return;
    let loadedCards = [];
    try {
        const payloads = Array.isArray(storedPayloads) ? storedPayloads : await fetchWeeklyHrStage1Bulk([...scopes.values()], {
            ypokatasthma: [...scopes.values()][0]?.ypokatasthma || ''
        });
        if (generation !== currentReviewLoadGeneration) return;
        const canonicalByKey = new Map(currentCanonicalLifecyclePayloads.map(payload =>
            [canonicalLifecyclePayloadKey(payload), payload]));
        for (const detail of payloads) {
            const canonical = canonicalByKey.get(canonicalLifecyclePayloadKey(detail));
            const payload = canonical
                ? { ...detail, lifecycle_projection: canonical.lifecycle_projection } : detail;
            const scope = payload.scope;
            (payload.rows || []).forEach((row) => weeklyHrStage1RowsById.set(String(row._id), row));
            weeklyHrStage1Scopes.set(weeklyHrStage1Key(scope), scope);
            weeklyHrStage1Payloads.set(weeklyHrStage1Key(scope), payload);
        }
    } catch (error) {
        if (generation !== currentReviewLoadGeneration) return;
        console.warn('[weeklyHrStage1Bulk]', error);
        loadedCards = [...scopes.values()].map((scope) => renderWeeklyHrStage1Error(scope, error));
    }
    const errors = loadedCards.filter(Boolean);
    renderWeeklyHrStage1Presentation();
    if (errors.length) container.insertAdjacentHTML('beforeend', errors.join(''));
    updateEmploymentReviewWorkflowPresentation();
}

function prepareWeeklyHrStage1LazyLoad(rows, options = {}) {
    const container = document.getElementById('weeklyHrStage1Container');
    resetWeeklyHrStage1TooltipInteraction();
    weeklyHrStage1LazyLoad = {
        rows,
        options,
        promise: null
    };
    weeklyHrStage1Scopes.clear();
    weeklyHrStage1RowsById.clear();
    weeklyHrStage1Payloads.clear();
    weeklyHrStage1Selected.clear();
    weeklyHrStage1DaySelected.clear();
    weeklyHrStage1DayDrafts.clear();
    if (container) {
        container.innerHTML = '<div class="text-muted small weekly-hr-stage1-lazy-placeholder">' +
            'Οι αναλυτικές εγγραφές θα φορτωθούν όταν ανοίξετε το Στάδιο 1.</div>';
    }
}

async function loadPreparedWeeklyHrStage1() {
    const prepared = weeklyHrStage1LazyLoad;
    if (!prepared) return;
    if (!prepared.promise) {
        prepared.promise = renderWeeklyHrStage1(prepared.rows, prepared.options)
            .finally(() => {
                if (weeklyHrStage1LazyLoad === prepared) weeklyHrStage1LazyLoad = null;
            });
    }
    return prepared.promise;
}

function rerenderWeeklyHrStage1Rows() {
    resetWeeklyHrStage1TooltipInteraction();
    weeklyHrStage1Payloads.forEach((payload, key) => {
        const existing = document.querySelector(`.weekly-hr-stage1-card[data-stage1-key="${CSS.escape(key)}"]`);
        if (existing) {
            existing.outerHTML = renderWeeklyHrStage1Card(payload);
        }
    });
    updateWeeklyHrStage1BulkToolbar();
    equalizeWeeklyHrDayHeights();
}

function setStage1DayDraft(rowId, classification, leaveCategory = '') {
    const row = weeklyHrStage1RowsById.get(String(rowId));
    if (!row || row.authoritative_read_only === true) return;
    const owner = [...weeklyHrStage1Payloads.values()].find((payload) =>
        (payload.rows || []).some((candidate) => String(candidate?._id) === String(rowId)));
    if (!owner) return;
    const date = stage1DateKey(row.hmeromhnia);
    if (!isEmploymentReviewDateOwned(owner, date)) return;
    const actionableDates = owner?.period_slice?.actionable_dates;
    const actionable = Array.isArray(actionableDates)
        ? actionableDates.includes(date) : stage1RelevantDates(owner).includes(date);
    if (!actionable || !stage1RelevantDates(owner).includes(date)) return;
    const normalizedDraft = { classification,
        kathgoria_adeias_apologistika: ['LEAVE', 'SICKNESS'].includes(classification)
            ? leaveCategory : '' };
    const authoritativeClassification = stage1ClassificationForRow(row);
    const authoritativeLeaveCategory = ['LEAVE', 'SICKNESS'].includes(
        authoritativeClassification)
        ? String(row.kathgoria_adeias_apologistika || '') : '';
    if (normalizedDraft.classification === authoritativeClassification &&
        normalizedDraft.kathgoria_adeias_apologistika === authoritativeLeaveCategory) {
        weeklyHrStage1DayDrafts.delete(String(rowId));
        return;
    }
    weeklyHrStage1DayDrafts.set(String(rowId), normalizedDraft);
}

async function classifySelectedStage1Days(classification) {
    if (!weeklyHrStage1DaySelected.size) return;
    let leaveCategory = '';
    if (['LEAVE', 'SICKNESS'].includes(classification)) {
        const options = stage1LeaveCategoryOptions('').replace('<option value="">Κατηγορία άδειας</option>', '');
        const prompt = await employmentReviewSwal({ title: 'Κατηγορία άδειας',
            html: `<select id="weeklyHrBulkLeaveCategory" class="form-select"><option value="">Επιλέξτε κατηγορία</option>${options}</select>`,
            showCancelButton: true, confirmButtonText: 'Εφαρμογή', cancelButtonText: 'Ακύρωση',
            didOpen: () => {
                if (!weeklyHrStage1BulkLeaveDropdown && window.createEmployeeHistoryProposalDropdowns) {
                    // One instance observes the recreated Swal field across openings.
                    weeklyHrStage1BulkLeaveDropdown = window.createEmployeeHistoryProposalDropdowns({
                        root: document.body, selector: '#weeklyHrBulkLeaveCategory',
                        panelId: 'weekly-hr-bulk-leave-options', panelClass: 'weekly-hr-bulk-leave-options',
                        containEscape: true, restoreFocus: true
                    });
                }
                // Swal hides existing body siblings when reopening the dialog.
                document.getElementById('weekly-hr-bulk-leave-options')?.removeAttribute('aria-hidden');
            },
            willClose: () => weeklyHrStage1BulkLeaveDropdown?.close(),
            didDestroy: () => weeklyHrStage1BulkLeaveDropdown?.close(),
            preConfirm: () => document.getElementById('weeklyHrBulkLeaveCategory')?.value || false });
        if (!prompt.isConfirmed || !prompt.value) return;
        leaveCategory = prompt.value;
    }
    const selectedRowIds = [...weeklyHrStage1DaySelected];
    selectedRowIds.forEach((rowId) => setStage1DayDraft(rowId, classification, leaveCategory));
    weeklyHrStage1DaySelected.clear();
    rerenderWeeklyHrStage1Rows();
}

function renderStage1DailyClassificationSaveResult(result = {}) {
    const requested = Number(result.requested_count || 0);
    const saved = Number(result.saved_count || 0);
    const unchanged = Number(result.unchanged_count || 0);
    const failures = (Array.isArray(result.results) ? result.results : [])
        .filter((item) => ['FAILED', 'REVIEW_REQUIRED'].includes(item?.status));
    if (typeof EmploymentReviewGuidanceUi !== 'undefined') {
        const details = failures.map(item => {
            const row = weeklyHrStage1RowsById.get(String(item.row_id));
            const owner = row ? stage1PayloadForRowId(String(item.row_id)) : null;
            const identity = owner ? `${owner.scope.employee_kodikos} · ${owner.employee_name || ''}` : 'Εργαζόμενος μη διαθέσιμος';
            return `<details class="text-start mt-2"><summary>${escapeHtml(identity)} · ${escapeHtml(
                row ? formatStage1DateKey(row.hmeromhnia) : 'Η ημερομηνία δεν είναι διαθέσιμη')}</summary>${owner?.scope
                ? `<p>Εβδομάδα: ${escapeHtml(formatStage1DateKey(owner.scope.week_start))}–${escapeHtml(formatStage1DateKey(owner.scope.week_end))}</p>` : ''}${
                EmploymentReviewGuidanceUi.failureHtml(item)}</details>`;
        }).join('');
        return `<div class="text-start">Αποθηκεύτηκαν ${saved} από ${requested} ημέρες. ${unchanged} ήταν ήδη ίδιες. ` +
            `${failures.length} αλλαγές δεν επιβεβαιώθηκαν.${details}</div>`;
    }
    const failed = Number(result.failed_count || failures.length);
    return `<div class="text-start">Αποθηκεύτηκαν ${saved} από ${requested} ημέρες.` +
        (unchanged ? `<br>${unchanged} ${unchanged === 1 ? 'ήταν ήδη ίδια' : 'ήταν ήδη ίδιες'}.` : '') +
        (failed ? `<br>${failed} αλλαγές δεν επιβεβαιώθηκαν. Δεν φορτώθηκε η αναλυτική εξήγηση. ` +
            '1. Εκτελέστε νέα «Αναζήτηση» για να ελέγξετε ποιες αλλαγές αποθηκεύτηκαν. ' +
            '2. Αν το πρόβλημα παραμένει, ζητήστε τεχνικό έλεγχο πριν επαναλάβετε την αποθήκευση. Αναφορά: HR-GUIDANCE.' : '') +
        '</div>';
}

async function saveStage1DailyClassificationDrafts(requestedRowIds = null) {
    if (weeklyHrStage1DaySaving || !weeklyHrStage1DayDrafts.size) return;
    const requestedSet = requestedRowIds
        ? new Set([...requestedRowIds].map(String)) : null;
    const draftsToSave = [...weeklyHrStage1DayDrafts]
        .filter(([rowId]) => !requestedSet || requestedSet.has(String(rowId)));
    if (!draftsToSave.length) return;
    for (const [, draft] of draftsToSave) {
        if (['LEAVE', 'SICKNESS'].includes(draft.classification) &&
            !draft.kathgoria_adeias_apologistika) {
            await employmentReviewSwal({ icon: 'warning',
                title: 'Κατηγορία άδειας/ασθένειας',
                text: 'Κάθε επιλεγμένη Άδεια ή Ασθένεια πρέπει να έχει πραγματική κατηγορία.' }); return;
        }
    }
    const prompt = await employmentReviewSwal({ title: 'Αποθήκευση Χαρακτηρισμών',
        input: 'textarea', inputLabel: 'Κοινή αιτιολογία', inputValue:'Χαρακτηρισμός επιλεγμένων ημερών κατόπιν ελέγχου και επιβεβαίωσης από το HR.', showCancelButton: true,
        confirmButtonText: 'Αποθήκευση', cancelButtonText: 'Ακύρωση',
        inputValidator: (value) => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' });
    if (!prompt.isConfirmed) return;
    const affectedKeys = new Set();
    weeklyHrStage1Payloads.forEach((payload, key) => {
        if ((payload.rows || []).some((row) => draftsToSave.some(([rowId]) =>
            String(row._id) === String(rowId)))) affectedKeys.add(key);
    });
    weeklyHrStage1DaySaving = true; updateWeeklyHrStage1BulkToolbar();
    try {
        const changes = draftsToSave.map(([row_id, draft]) => ({ row_id, ...draft }));
        const periodSummary = currentEmploymentPeriodControl?.final_submission_summary || {};
        const pendingScope = currentEmploymentPeriodControl?.pending_result_certification
            ? currentEmploymentPeriodControl.scope : null;
        const exactPeriodScope = {
            period_start: stage1DateKey(pendingScope?.period_start || periodSummary.period_start),
            period_end: stage1DateKey(pendingScope?.period_end || periodSummary.period_end),
            ypokatasthma: String(pendingScope?.ypokatasthma || periodSummary.branch || '').trim()
        };
        if (!exactPeriodScope.period_start || !exactPeriodScope.period_end ||
            !exactPeriodScope.ypokatasthma) {
            throw new Error('Δεν είναι διαθέσιμη η ενεργή περίοδος για την αποθήκευση χαρακτηρισμών.');
        }
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-classify-days', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ reason: String(prompt.value).trim(), changes,
                ...exactPeriodScope }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Αποτυχία αποθήκευσης χαρακτηρισμών.');
        let reviewRowsUpdated = false;
        (result.results || []).forEach((item) => {
            if (['SAVED', 'UNCHANGED'].includes(item.status)) {
                if (item.record) {
                    updateAuthoritativeReviewDailyRow(item.record);
                    reviewRowsUpdated = true;
                }
                weeklyHrStage1DayDrafts.delete(String(item.row_id));
                weeklyHrStage1DaySelected.delete(String(item.row_id));
            }
        });
        if (reviewRowsUpdated) renderCurrentReviewRows();
        const affectedScope = weeklyHrStage1Scopes.get([...affectedKeys][0]);
        await refreshWeeklyHrStage1Scope(affectedScope);
        const failed = Number(result.failed_count || 0);
        await employmentReviewSwal({ icon: failed || result.reassessment_pending ? 'warning' : 'success', title: 'Αποθήκευση χαρακτηρισμών',
            html: renderStage1DailyClassificationSaveResult(result)+(result.reassessment_pending ? `<p>${escapeHtml(result.message)}</p>` : '') });
    } catch (error) {
        await employmentReviewSwal({ icon: 'error', title: 'Αποτυχία', text: error.message });
    } finally { weeklyHrStage1DaySaving = false; rerenderWeeklyHrStage1Rows(); }
}

async function completeWeeklyHrStage1FromUi(scope, button) {
    const key = weeklyHrStage1Key(scope);
    if (weeklyHrStage1Submitting.has(key)) return;
    const payload = weeklyHrStage1Payloads.get(key);
    if (!isWeeklyHrStage1Completable(payload)) {
        const hasUnsavedChanges = (payload?.rows || []).some((row) =>
            weeklyHrStage1DayDrafts.has(String(row?._id)));
        if (hasUnsavedChanges) {
            await employmentReviewSwal({
                icon: 'warning',
                title: 'Εκκρεμεί αποθήκευση',
                text: 'Αποθηκεύστε πρώτα τους χαρακτηρισμούς και μετά ολοκληρώστε το Στάδιο 1.'
            });
        }
        return;
    }
    const prompt = await employmentReviewSwal({ title: 'Ολοκλήρωση Σταδίου 1',
        input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
        confirmButtonText: 'Ολοκλήρωση', cancelButtonText: 'Ακύρωση',
        inputValidator: (value) => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' });
    if (!prompt.isConfirmed) return;
    weeklyHrStage1Submitting.add(key); button.disabled = true;
    try {
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/complete', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ ...scope, reason_or_notes: String(prompt.value).trim(),
                request_id: `stage1:${crypto.randomUUID()}` })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Αποτυχία ολοκλήρωσης.');
        await refreshWeeklyHrStage1Scope(scope);
        employmentReviewSwal({ icon: 'success', title: result.already_completed ?
            'Το Στάδιο 1 είναι ήδη ολοκληρωμένο' : 'Το Στάδιο 1 ολοκληρώθηκε' });
    } catch (error) { employmentReviewSwal({ icon: 'error', title: 'Αποτυχία', text: error.message }); }
    finally { weeklyHrStage1Submitting.delete(key); if (button.isConnected) button.disabled = false; }
}

function renderWeeklyHrStage1BulkResult(result = {}, { refreshSucceeded = true } = {}) {
    const newlyCompleted = Number(result.completed_count || 0);
    const alreadyCompleted = Number(result.already_completed_count || 0);
    const successful = newlyCompleted + alreadyCompleted;
    const unsuccessful = Number(result.failed_count || 0) +
        Number(result.blocked_count || 0);
    const items = Array.isArray(result.results) ? result.results : [];
    const failures = items
        .filter((item) =>
            !['COMPLETED', 'ALREADY_COMPLETED'].includes(item.status));
    let pendingDays = 0;
    let unverifiedWeeks = 0;
    for (const item of items.filter(item => ['COMPLETED', 'ALREADY_COMPLETED'].includes(item.status))) {
        const payload = refreshSucceeded && currentCanonicalLifecyclePayloads.find(payload =>
            String(payload.scope?.employee_id) === String(item.scope?.employee_id) &&
            payload.scope?.ypokatasthma === item.scope?.ypokatasthma &&
            payload.scope?.week_start === item.scope?.week_start &&
            payload.scope?.week_end === item.scope?.week_end);
        const stage1 = payload?.lifecycle_projection?.stages?.stage1;
        if (!stage1) { unverifiedWeeks++; continue; }
        const dates = new Set([...(stage1.reviewed_possible_leave_dates || []),
            ...(stage1.pending_dates || [])]);
        pendingDays += dates.size;
    }
    const requested = Number(result.requested_count ?? items.length);
    const allCompleted = requested > 0 && successful === requested && !unsuccessful && !failures.length;
    const pendingVerified = refreshSucceeded && unverifiedWeeks === 0;

    const statusLabels = {
        BLOCKED: 'Μπλοκαρισμένο',
        STALE_RETRY_REQUIRED: 'Απαιτείται επανέλεγχος',
        FAILED: 'Αποτυχία'
    };

    const rows = failures.map((item) => {
        const employee = currentCanonicalLifecyclePayloads.find(payload =>
            String(payload.scope?.employee_id) === String(item.scope?.employee_id));
        return `<tr>
        <td>${escapeHtml(employee?.scope?.employee_kodikos || item.scope?.employee_kodikos || 'Δεν είναι διαθέσιμος ο κωδικός')} · ${escapeHtml(employee?.employee_name || 'Δεν είναι διαθέσιμο το ονοματεπώνυμο')}</td>
        <td>${escapeHtml(formatStage1DateKey(item.scope?.week_start))}–${escapeHtml(
            formatStage1DateKey(item.scope?.week_end))}</td>
        <td>${escapeHtml(statusLabels[item.status] || item.status || 'Αποτυχία')}</td>
        <td>${typeof EmploymentReviewGuidanceUi !== 'undefined'
            ? EmploymentReviewGuidanceUi.failureHtml(item)
            : 'Δεν φορτώθηκε η αναλυτική εξήγηση. 1. Εκτελέστε νέα «Αναζήτηση» για να ελέγξετε την αποθηκευμένη κατάσταση. 2. Αν το πρόβλημα παραμένει, ζητήστε τεχνικό έλεγχο. Η ολοκλήρωση δεν επιβεβαιώθηκε. Αναφορά: HR-GUIDANCE.'}</td>
    </tr>`;
    }).join('');

    return {
        icon: allCompleted ? 'success' : 'warning',
        title: allCompleted ? 'Ολοκληρώθηκε το Στάδιο 1' : successful
            ? 'Μερική ολοκλήρωση Σταδίου 1' : 'Δεν ολοκληρώθηκε το Στάδιο 1',
        customClass: { popup: 'weekly-hr-stage1-result-popup' },
        html: `<dl class="weekly-hr-stage1-result-counts">
            <div><dt>Ολοκληρωμένες εβδομάδες</dt><dd>${escapeHtml(successful)}/${escapeHtml(requested)}</dd></div>
            <div><dt>Ημέρες προς εξέταση</dt><dd>${pendingVerified ? escapeHtml(pendingDays) : 'Εκκρεμεί επιβεβαίωση'}</dd></div>
        </dl>
        ${alreadyCompleted ? `<p>Ήδη ολοκληρωμένες: ${escapeHtml(alreadyCompleted)}.</p>` : ''}
        <p>${newlyCompleted ? 'Αποθηκεύτηκε η επιβεβαίωση του ελέγχου.' : 'Δεν αποθηκεύτηκε νέα ολοκλήρωση.'}</p>
        ${pendingVerified && pendingDays ? `<ol>
            <li><strong>Στάδιο 2.</strong> Ελέγξτε και επιβεβαιώστε τις διαθέσιμες τακτοποιήσεις.</li>
            <li><strong>Στάδιο 3.</strong> Εξετάστε τις ημέρες που παραμένουν εκκρεμείς.</li>
        </ol>` : ''}
        ${!pendingVerified || !allCompleted ? `<div class="weekly-hr-stage1-result-notice">
            ${!allCompleted ? '<p>Για τις εβδομάδες που απέτυχαν δεν αποθηκεύτηκε ολοκλήρωση.</p>' :
                '<p>Η νέα κατάσταση των ημερών δεν επιβεβαιώθηκε.</p>'}
            <ol><li>${!allCompleted && rows ? 'Ελέγξτε τις αιτίες ανά εβδομάδα στον πίνακα.' : 'Εκτελέστε νέα «Αναζήτηση».'}</li>
                <li>${!allCompleted && rows ? 'Εκτελέστε νέα «Αναζήτηση» πριν δοκιμάσετε ξανά.' : 'Ελέγξτε τις ημέρες πριν συνεχίσετε στα Στάδια 2 και 3.'}</li></ol>
        </div>` : ''}
        ${rows ? `<div class="table-responsive" tabindex="0" role="region" aria-label="Αποτελέσματα ανά εβδομάδα">
            <table class="table table-sm table-bordered text-start mb-0 weekly-hr-stage1-bulk-results">
                <thead><tr><th>Εργαζόμενος</th><th>Εβδομάδα</th><th>Αποτέλεσμα</th><th>Αιτία</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>` : ''}`
    };
}

async function completeWeeklyHrStage1BulkFromUi() {
    if (weeklyHrStage1BulkSubmitting) return;
    const visibleEligibleKeys = pruneHiddenWeeklyHrStage1Selections();
    const selectedKeys = [...weeklyHrStage1Selected].filter((key) =>
        visibleEligibleKeys.has(key));
    if (!selectedKeys.length) return;
    const selectedHaveDrafts = selectedKeys.some((key) =>
        weeklyHrStage1DraftCount(weeklyHrStage1Payloads.get(key)) > 0);
    if (selectedHaveDrafts || weeklyHrStage1DaySaving) return;
    weeklyHrStage1BulkSubmitting = true;
    updateWeeklyHrStage1BulkToolbar();
    try {
        const prompt = await employmentReviewSwal({ title: 'Μαζική ολοκλήρωση Σταδίου 1',
            html: 'Θα καταχωριστεί η επιβεβαίωση του ελέγχου για τις επιλεγμένες εβδομάδες. ' +
                'Οι πιθανές άδειες που αφήνετε χωρίς χαρακτηρισμό θα εξεταστούν στις επόμενες επιτρεπόμενες ενέργειες. ' +
                'Η προεπισκόπηση «ΜΗ ΕΡΓΑΣΙΑ» εφαρμόζεται χωριστά στο Στάδιο 2, μετά τον έλεγχο και την επιβεβαίωσή σας.',
            input: 'textarea', inputLabel: 'Κοινή αιτιολογία', showCancelButton: true,
            allowOutsideClick: false,
            inputValue: 'Επιβεβαίωση εβδομαδιαίου ελέγχου Σταδίου 1 βάσει των ήδη αποθηκευμένων χαρακτηρισμών.',
            confirmButtonText: 'Μαζική ολοκλήρωση', cancelButtonText: 'Ακύρωση',
            customClass: { confirmButton: 'weekly-hr-stage1-bulk-confirm' },
            inputValidator: (value) => String(value || '').trim() ? undefined :
                'Η κοινή αιτιολογία είναι υποχρεωτική.' });
        if (!prompt.isConfirmed) return;
        const scopes = selectedKeys.map((key) => weeklyHrStage1Scopes.get(key)).filter(Boolean)
            .map(({ ypokatasthma, employee_id, week_start, week_end,
                period_start, period_end }) => ({
                ypokatasthma, employee_id, week_start, week_end,
                ...(period_start && period_end ? { period_start, period_end } : {})
            }));
        const response = await fetchEmploymentReviewWrite(
            '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-complete', {
                method: 'POST', headers: { 'Content-Type': 'application/json',
                    'CSRF-Token': csrfToken },
                body: JSON.stringify({ reason_or_notes: String(prompt.value).trim(),
                    bulk_request_id: `stage1-bulk-ui:${crypto.randomUUID()}`, scopes })
            });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message ||
            'Αποτυχία μαζικής ολοκλήρωσης.');
        (result.results || []).forEach((item) => {
            if (['COMPLETED', 'ALREADY_COMPLETED'].includes(item.status)) {
                weeklyHrStage1Selected.delete(weeklyHrStage1Key(item.scope));
            }
        });
        let refreshSucceeded = false;
        try {
            refreshSucceeded = await loadResults() !== false;
        } catch (error) {
            console.warn('[weeklyHrStage1BulkRefresh]', error);
        }
        await employmentReviewSwal(renderWeeklyHrStage1BulkResult(result, { refreshSucceeded }));
    } catch (error) {
        await employmentReviewSwal({ icon: 'error', title: 'Αποτυχία', text: error.message });
    } finally {
        weeklyHrStage1BulkSubmitting = false;
        updateWeeklyHrStage1BulkToolbar();
    }
}

document.addEventListener('click', (event) => {
    const attentionAction = event.target.closest('[data-employment-review-attention-stage]');
    if (attentionAction) {
        cancelEmploymentReviewCurrentStageAutoOpen();
        const targetStage = attentionAction.dataset.employmentReviewAttentionStage;
        const stage2Transition = attentionAction.closest('#employmentReviewStage2Collapse.collapsing');
        if (targetStage === 'STAGE3' && stage2Transition) {
            // Bootstrap ignores opening a sibling while this section is moving.
            const listeners = new AbortController();
            const afterTransition = () => {
                listeners.abort();
                focusEmploymentReviewStage(targetStage);
            };
            stage2Transition.addEventListener('shown.bs.collapse', afterTransition, { signal: listeners.signal });
            stage2Transition.addEventListener('hidden.bs.collapse', afterTransition, { signal: listeners.signal });
        } else {
            focusEmploymentReviewStage(targetStage);
        }
        return;
    }
    if (event.target.closest('[data-workflow-stage] .accordion-button')) {
        cancelEmploymentReviewCurrentStageAutoOpen();
    }
    if (event.target.closest('[data-workflow-stage="STAGE1"] .accordion-button')) {
        loadPreparedWeeklyHrStage1().catch((error) => {
            console.warn('[weeklyHrStage1LazyLoad]', error);
        });
    }
    if (event.target.closest('.weekly-hr-stage1-page-prev')) {
        weeklyHrStage1Page = Math.max(1, weeklyHrStage1Page - 1);
        renderWeeklyHrStage1Presentation(); return;
    }
    if (event.target.closest('.weekly-hr-stage1-page-next')) {
        weeklyHrStage1Page += 1;
        renderWeeklyHrStage1Presentation(); return;
    }
    const stage3ContextToggle = event.target.closest('.stage3-week-context-toggle');
    if (stage3ContextToggle) {
        const context = stage3ContextToggle.closest('.stage3-week-group')
            ?.querySelector('.stage3-full-week-context');
        if (!context) return;
        const willOpen = context.classList.contains('d-none');
        context.classList.toggle('d-none', !willOpen);
        stage3ContextToggle.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        stage3ContextToggle.textContent = willOpen
            ? 'Απόκρυψη όλης της εβδομάδας' : 'Εμφάνιση όλης της εβδομάδας';
        return;
    }
    const stage3Resolve = event.target.closest('.weekly-hr-stage3-resolve');
    if (stage3Resolve) {
        previewWeeklyHrStage3Decision(stage3Resolve.dataset.rowId);
        return;
    }
    if (event.target.closest('.weekly-hr-stage3-select-visible')) {
        if (weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending) return;
        invalidateWeeklyHrStage3FrozenApply();
        selectVisibleStage3Days();
        pruneWeeklyHrStage3BulkSelection(
            currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || []);
        updateWeeklyHrStage3BulkToolbar(); return;
    }
    if (event.target.closest('.weekly-hr-stage3-clear-selection')) {
        if (weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending) return;
        invalidateWeeklyHrStage3FrozenApply();
        weeklyHrStage3BulkSelected.clear();
        weeklyHrStage3BulkClassification = '';
        weeklyHrStage3BulkLeaveCategory = '';
        document.querySelectorAll('.weekly-hr-stage3-bulk-select')
            .forEach((checkbox) => { checkbox.checked = false; checkbox.closest('tr')?.classList.remove('table-info'); });
        updateWeeklyHrStage3BulkToolbar(); return;
    }
    if (event.target.closest('.weekly-hr-stage3-bulk-preview')) {
        applyStage3CommonDraft(); return;
    }
    if (event.target.closest('.weekly-hr-stage3-save-drafts')) {
        void saveStage3SelectedDrafts(); return;
    }
    if (event.target.closest('.weekly-hr-stage3-bulk-retry')) {
        applyFrozenWeeklyHrStage3Bulk(); return;
    }
    if (event.target.closest('.weekly-hr-select-all-days')) {
        selectVisiblePendingWeeklyHrStage1Days(); return;
    }
    if (event.target.closest('.weekly-hr-clear-all-days')) {
        weeklyHrStage1DaySelected.clear(); rerenderWeeklyHrStage1Rows(); return;
    }
    const classifyButton = event.target.closest('.weekly-hr-classify-selected');
    if (classifyButton) { classifySelectedStage1Days(classifyButton.dataset.classification); return; }
    if (event.target.closest('.weekly-hr-save-day-classifications')) {
        saveStage1DailyClassificationDrafts(); return;
    }
    const holidaySaveButton = event.target.closest('.weekly-hr-save-holiday-day');
    if (holidaySaveButton && !holidaySaveButton.disabled) {
        saveStage1DailyClassificationDrafts([holidaySaveButton.dataset.rowId]); return;
    }
    if (event.target.closest('.weekly-hr-select-all')) {
        visibleWeeklyHrStage1Payloads().forEach((payload) => {
            if (isWeeklyHrStage1Selectable(payload)) {
                weeklyHrStage1Selected.add(weeklyHrStage1Key(payload.scope));
            }
        });
        document.querySelectorAll('.weekly-hr-stage1-select:not(:disabled)')
            .forEach((input) => { input.checked = true; });
        updateWeeklyHrStage1BulkToolbar(); return;
    }
    if (event.target.closest('.weekly-hr-clear-all')) {
        weeklyHrStage1Selected.clear();
        document.querySelectorAll('.weekly-hr-stage1-select')
            .forEach((input) => { input.checked = false; });
        updateWeeklyHrStage1BulkToolbar(); return;
    }
    if (event.target.closest('.weekly-hr-bulk-complete')) {
        completeWeeklyHrStage1BulkFromUi(); return;
    }
    const editorButton = event.target.closest('.weekly-hr-stage1-open-editor');
    if (editorButton) {
        openWeeklyHrStage1DayEditor(editorButton.dataset.rowId); return;
    }
    const editorNavigation = event.target.closest('.weekly-hr-stage1-editor-nav');
    if (editorNavigation && !editorNavigation.disabled) {
        navigateWeeklyHrStage1DayEditor(editorNavigation.dataset.direction); return;
    }
    const orphanButton = event.target.closest('.weekly-hr-open-orphan');
    if (orphanButton) { const row = currentReviewRows.find((item) => String(item._id) === orphanButton.dataset.rowId) ||
        weeklyHrStage1RowsById.get(orphanButton.dataset.rowId);
        if (row) showDetailsModal(row, { orphanResolution: true }); return; }
    const zeroLengthButton = event.target.closest('.weekly-hr-open-zero-length');
    if (zeroLengthButton) {
        const row = currentReviewRows.find((item) =>
            String(item._id) === zeroLengthButton.dataset.rowId) ||
            weeklyHrStage1RowsById.get(zeroLengthButton.dataset.rowId);
        if (row) showDetailsModal(row, { zeroLengthResolution: true });
        return;
    }
    const dailyResolutionButton = event.target.closest('.weekly-hr-open-daily-resolution');
    if (dailyResolutionButton) {
        const row = currentReviewRows.find((item) =>
            String(item._id) === dailyResolutionButton.dataset.rowId) ||
            weeklyHrStage1RowsById.get(dailyResolutionButton.dataset.rowId);
        if (row) showDetailsModal(row, { dailyActualWorkResolution: true });
        return;
    }
    const crossRest = event.target.closest('.weekly-hr-cross-period-rest');
    if (crossRest) { void previewCrossPeriodRestDay(crossRest.dataset.rowId); return; }
    const repoButton = event.target.closest('.weekly-hr-stage3-repo');
    if (repoButton) {
        const row = repoButton.closest('[data-stage3-row-id]');
        const select = row?.querySelector('.weekly-hr-stage3-classification');
        if (select && [...select.options].some(option => option.value === 'REST_REPO')) {
            select.value = 'REST_REPO';
            select.dispatchEvent(new Event('change', { bubbles: true }));
            void previewWeeklyHrStage3Decision(repoButton.dataset.rowId);
        }
        return;
    }
    const dayButton = event.target.closest('.weekly-hr-open-day');
    if (dayButton) { const row = currentReviewRows.find((item) => String(item._id) === dayButton.dataset.rowId) ||
        weeklyHrStage1RowsById.get(dayButton.dataset.rowId);
        if (row) showDetailsModal(row); return; }
    const completeButton = event.target.closest('.weekly-hr-complete');
    if (completeButton) { const scope = weeklyHrStage1Scopes.get(completeButton.dataset.stage1Key);
        if (scope) completeWeeklyHrStage1FromUi(scope, completeButton); }
});

document.addEventListener('change', (event) => {
    if (event.target.closest('#stage1StatusFilter')) {
        stage1DisplayFilters.status = event.target.value;
        weeklyHrStage1Page = 1;
        pruneHiddenWeeklyHrStage1Selections();
        renderWeeklyHrStage1Presentation();
        return;
    }
    const displayFilter = event.target.closest('.stage1-display-filter');
    if (displayFilter) {
        const filterName = displayFilter.dataset.stage1Filter;
        if (Object.prototype.hasOwnProperty.call(stage1DisplayFilters, filterName)) {
            stage1DisplayFilters[filterName] = displayFilter.checked;
            weeklyHrStage1Page = 1;
            pruneHiddenWeeklyHrStage1Selections();
            renderWeeklyHrStage1Presentation();
        }
        return;
    }
    const stage3Classification = event.target.closest('.weekly-hr-stage3-classification');
    if (stage3Classification) {
        updateStage3LeaveCategoryVisibility(stage3Classification);
        captureStage3DayDraft(stage3Classification.closest('[data-stage3-row-id]'));
        return;
    }
    const stage3Category=event.target.closest('.weekly-hr-stage3-leave-category');
    if (stage3Category) { captureStage3DayDraft(stage3Category.closest('[data-stage3-row-id]'));return; }
    const stage3BulkCheckbox = event.target.closest('.weekly-hr-stage3-bulk-select');
    if (stage3BulkCheckbox && !stage3BulkCheckbox.disabled) {
        if (weeklyHrStage3BulkSubmitting || weeklyHrStage3BulkRetryPending) { stage3BulkCheckbox.checked = !stage3BulkCheckbox.checked; return; }
        invalidateWeeklyHrStage3FrozenApply();
        if (stage3BulkCheckbox.checked) weeklyHrStage3BulkSelected.add(
            String(stage3BulkCheckbox.dataset.rowId));
        else weeklyHrStage3BulkSelected.delete(String(stage3BulkCheckbox.dataset.rowId));
        stage3BulkCheckbox.closest('tr')?.classList.toggle('table-info', stage3BulkCheckbox.checked);
        pruneWeeklyHrStage3BulkSelection(
            currentEmploymentReviewLifecyclePresentation?.stages?.STAGE3?.pending_items || []);
        updateWeeklyHrStage3BulkToolbar(); return;
    }
    if (event.target.closest('#weeklyHrStage3BulkClassification')) {
        invalidateWeeklyHrStage3FrozenApply();
        weeklyHrStage3BulkClassification = String(event.target.value || '');
        if (!['LEAVE', 'SICKNESS'].includes(weeklyHrStage3BulkClassification)) {
            weeklyHrStage3BulkLeaveCategory = '';
        }
        updateWeeklyHrStage3BulkToolbar(); return;
    }
    if (event.target.closest('#weeklyHrStage3BulkLeaveCategory')) {
        invalidateWeeklyHrStage3FrozenApply();
        weeklyHrStage3BulkLeaveCategory = String(event.target.value || '');
        updateWeeklyHrStage3BulkToolbar(); return;
    }
    const dayCheckbox = event.target.closest('.weekly-hr-stage1-day-select');
    if (dayCheckbox) {
        if (dayCheckbox.checked) weeklyHrStage1DaySelected.add(dayCheckbox.dataset.rowId);
        else weeklyHrStage1DaySelected.delete(dayCheckbox.dataset.rowId);
        updateWeeklyHrStage1BulkToolbar(); return;
    }
    const classification = event.target.closest('.weekly-hr-stage1-day-classification');
    if (classification) {
        const existing = weeklyHrStage1DayDrafts.get(classification.dataset.rowId);
        const sourceRow = weeklyHrStage1RowsById.get(String(classification.dataset.rowId));
        const retainedCategory = ['LEAVE', 'SICKNESS'].includes(existing?.classification)
            ? existing.kathgoria_adeias_apologistika || ''
            : ['LEAVE', 'SICKNESS'].includes(stage1ClassificationForRow(sourceRow || {}))
                ? String(sourceRow?.kathgoria_adeias_apologistika || '') : '';
        setStage1DayDraft(classification.dataset.rowId, classification.value,
            ['LEAVE', 'SICKNESS'].includes(classification.value) ? retainedCategory : '');
        rerenderWeeklyHrStage1Rows();
        if (classification.closest('#weeklyHrStage1DayEditor')) {
            const panel = document.getElementById('weeklyHrStage1DayEditor');
            if (panel) panel.innerHTML = renderWeeklyHrStage1DayEditorPanel(
                classification.dataset.rowId);
        }
        return;
    }
    const leaveCategory = event.target.closest('.weekly-hr-stage1-leave-category');
    if (leaveCategory) {
        const classificationValue = leaveCategory.closest('.weekly-hr-stage1-day')
            ?.querySelector('.weekly-hr-stage1-day-classification')?.value ||
            document.getElementById('weeklyHrStage1DrawerClassification')?.value || 'LEAVE';
        setStage1DayDraft(leaveCategory.dataset.rowId, classificationValue,
            leaveCategory.value);
        rerenderWeeklyHrStage1Rows();
        if (leaveCategory.closest('#weeklyHrStage1DayEditor')) {
            const panel = document.getElementById('weeklyHrStage1DayEditor');
            if (panel) panel.innerHTML = renderWeeklyHrStage1DayEditorPanel(
                leaveCategory.dataset.rowId);
        }
        return;
    }
    const checkbox = event.target.closest('.weekly-hr-stage1-select');
    if (!checkbox || checkbox.disabled) return;
    if (checkbox.checked) weeklyHrStage1Selected.add(checkbox.dataset.stage1Key);
    else weeklyHrStage1Selected.delete(checkbox.dataset.stage1Key);
    updateWeeklyHrStage1BulkToolbar();
});

document.addEventListener('input', (event) => {
    if (!event.target.closest('#stage1EmployeeSearch')) return;
    stage1DisplayFilters.employeeQuery = event.target.value;
    weeklyHrStage1Page = 1;
    pruneHiddenWeeklyHrStage1Selections();
    renderWeeklyHrStage1Presentation();
    const search = document.getElementById('stage1EmployeeSearch');
    search?.focus({ preventScroll: true });
    search?.setSelectionRange(search.value.length, search.value.length);
});

document.addEventListener('shown.bs.collapse', (event) => {
    if (event.target?.id === 'employmentReviewStage1Collapse') {
        refreshEmploymentReviewStickyLayout();
    }
});

window.addEventListener?.('resize', refreshEmploymentReviewStickyLayout);


function renderEmploymentReviewReadWarnings(warnings = []) {
    let holder = document.getElementById('employmentReviewReadWarnings');
    if (!warnings.length) { holder?.remove(); return; }
    const actions = document.querySelector('.employment-review-search-actions');
    if (!actions) return;
    if (!holder) {
        holder = document.createElement('span');
        holder.id = 'employmentReviewReadWarnings';
        holder.setAttribute('data-review-guidance-content', '');
        actions.append(holder);
    }
    // Keep every diagnostic, including warnings outside the displayed weeks.
    // Template content occupies no space and is shown only by explicit activation.
    holder.innerHTML = `<button type="button" class="btn btn-brown rounded-4 ms-2"
        data-review-guidance-open aria-haspopup="dialog" aria-controls="employmentReviewGuidancePopover" aria-expanded="false"
        aria-label="Οδηγίες ανάγνωσης αποθηκευμένων στοιχείων">Οδηγίες</button>
        <template data-review-guidance-details><h3>Πληροφορίες ανάγνωσης</h3>
        <p>Η προβολή δεν αποθήκευσε αλλαγές. Οι ιστορικές προειδοποιήσεις δεν απαιτούν επαναχαρακτηρισμό ήδη αποθηκευμένων ημερών.</p>
        ${warnings.map(warning => `<article><p>${escapeHtml(warning.message || 'Προειδοποίηση ανάγνωσης αποθηκευμένων στοιχείων.')}</p>
            <details><summary>Διαγνωστικά στοιχεία</summary><pre class="text-break" style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(JSON.stringify(warning, null, 2))}</pre></details></article>`).join('')}
        </template>`;
}

function recordEmploymentSearchTiming(started, generation, domMs, current) {
    try {
        const finished = performance.now();
        const reads = performance.getEntriesByType('resource').filter(entry =>
            entry.initiatorType === 'fetch' && entry.startTime >= started && entry.responseEnd <= finished &&
            new URL(entry.name, location.href).pathname.startsWith('/api/prodhlomena-oraria/review'))
            .map(entry => ({ endpoint: new URL(entry.name, location.href).pathname,
                startMs: entry.startTime - started, endMs: entry.responseEnd - started,
                durationMs: entry.duration, jsonBytes: entry.decodedBodySize,
                server: (entry.serverTiming || []).map(span => ({ name: span.name,
                    durationMs: span.duration, description: span.description,
                    ...(/^(period|request)_ram_/.test(span.name) ? { count: Number(span.description) } : {}) })) }));
        const functions = {};
        for (const read of reads) {
            const group = functions[read.endpoint] ||= { requests: 0, durationMs: 0, jsonBytes: 0 };
            group.requests++; group.durationMs += read.durationMs; group.jsonBytes += read.jsonBytes;
        }
        const report = { generation, current, elapsedMs: finished - started, domMs,
            httpRequests: reads.length, jsonBytes: reads.reduce((n, r) => n + r.jsonBytes, 0),
            jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
            mongoQueries: null, serverSpanCountsAreQueryCounts: false,
            counters: Object.fromEntries(reads.flatMap(read => read.server.filter(span =>
                /^(period|request)_ram_/.test(span.name)).map(span => [span.name, span.count]))),
            requestContext: reads.flatMap(read => read.server).find(span => span.name === 'request_context')?.description || null,
            functions, reads };
        window.__payrollSearchTiming = report;
        console.info('[employmentReviewSearchTiming]', JSON.stringify(report));
    } catch (error) { console.warn('[employmentReviewSearchTimingUnavailable]', error?.message); }
}

function presentInterimReviewTable(interim) {
    const panel = document.getElementById('employmentReviewStage4Collapse');
    if (!panel) return;
    const accordion = panel.closest('#employmentReviewStagesAccordion');
    for (const stage of ['STAGE1', 'STAGE2', 'STAGE3']) {
        accordion?.querySelector(`[data-workflow-stage="${stage}"]`)?.classList.toggle('d-none', interim);
    }
    const heading = document.getElementById('employmentReviewStage4Heading');
    heading?.querySelector('[data-workflow-stage-header]')?.classList.toggle('d-none', interim);
    document.getElementById('employmentReviewInterimTableHeading')?.classList.toggle('d-none', !interim);
    if (interim) {
        const table = panel.querySelector('.results-table-wrapper');
        if (table) table.hidden = false;
        bootstrap.Collapse.getOrCreateInstance(panel, { toggle: false }).show();
    }
}

async function recalculateInterimReview({ refresh = true } = {}) {
    if (currentEmployeeGroup) return runEmploymentEmployeeGroupCalculation();
    const button = document.getElementById('recalculateInterimEmploymentBtn');
    const scope = currentEmploymentPeriodControl?.scope;
    if (!scope?.ypokatasthma || button?.disabled) return false;
    const range = currentEmploymentPeriodControl.interim_range;
    if (!range) return false;
    if (button) button.disabled = true;
    try {
        const response = await fetchEmploymentReviewWrite('/ergazomenoi/programmata/calcApasxolhseisPeriodoy', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ apo_hmeromhnia: range.from, eos_hmeromhnia: range.through,
                ypokatasthmata_stathera: scope.ypokatasthma, calculation_mode: 'INTERIM' })
        });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.message);
        return refresh ? loadResults() : true;
    } catch (error) {
        await employmentReviewSwal({ icon: 'warning', title: 'Επανυπολογισμός Απασχολήσεων',
            text: error.message || 'Ο επανυπολογισμός σταμάτησε επειδή δεν επιβεβαιώθηκε το αποτέλεσμα. 1. Ελέγξτε τη σύνδεσή σας. 2. Ανανεώστε τον Έλεγχο. Οι ήδη αποθηκευμένες αποφάσεις διατηρούνται.' });
        return false;
    } finally { if (button) button.disabled = false; }
}

document.getElementById('recalculateInterimEmploymentBtn')?.addEventListener('click', () => recalculateInterimReview());

let currentEmployeeGroup = null;
let currentEmployeeGroupParams = null;

function fitEmploymentReviewSelects() {
    const filters = document.getElementById('reviewFiltersEnterScope');
    if (!filters) return;
    const groupLabel = filters.querySelector('label[for="employmentEmployeeLimit"]');
    const exportLabel = filters.querySelector('label[for="employmentExportScope"]');
    const employee = filters.querySelector('.employment-review-employee-filter');
    let measured;
    const measure = () => {
        exportLabel.style.maxWidth = `${Math.max(0, filters.clientWidth - 10)}px`;
        const groupWidth = groupLabel.getBoundingClientRect().width;
        const exportWidth = exportLabel.getBoundingClientRect().width + 10;
        const signature = [filters.clientWidth, groupWidth, exportWidth].join(':');
        if (signature === measured) return;
        measured = signature;
        const style = filters.style;
        for (const name of ['--review-group-width', '--review-export-width', '--review-branch-flex', '--review-employee-flex']) {
            style.removeProperty(name);
        }
        const employeeWidth = employee.getBoundingClientRect().width;
        style.setProperty('--review-group-width', `${groupWidth}px`);
        style.setProperty('--review-export-width', `${exportWidth}px`);
        style.setProperty('--review-employee-flex', `0 0 ${employeeWidth}px`);
        style.setProperty('--review-branch-flex', '0 0 calc(9.5rem + var(--review-branch-extra))');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(filters);
    observer.observe(groupLabel);
    observer.observe(exportLabel);
}

fitEmploymentReviewSelects();

function copyReviewGroupParams(target, source) {
    for (const key of ['employee_limit', 'employee_page', 'employee_population', 'employee_window']) {
        if (source?.has(key)) target.set(key, source.get(key));
    }
    return target;
}

function showEmploymentEmployeeGroup(payload, params) {
    currentEmployeeGroup = payload?.employee_group || null;
    const group = currentEmployeeGroup;
    const limitSelect = document.getElementById('employmentEmployeeLimit');
    if (params.get('employee_limit') === 'auto' && group) {
        params.set('employee_limit', group.limit);
        if (limitSelect) {
            const title = `Εργαζόμενοι ανά ομάδα · Αυτόματο όριο: ${group.limit}`;
            limitSelect.title = title;
            limitSelect.labels[0].title = title;
            limitSelect.querySelector('option[value=auto]').title = title;
        }
    }
    currentEmployeeGroupParams = group ? new URLSearchParams(params) : null;
    const nav = document.getElementById('employmentEmployeeGroups');
    nav?.classList.toggle('d-none', !group);
    document.getElementById('employmentFilterTotalsBtn')?.classList.toggle('d-none',
        !group || group.displayed_employees === group.total_employees);
    const exportOption = document.querySelector('#employmentExportScope option[value=group]');
    if (exportOption) exportOption.disabled = !group;
    if (!group) {
        const select = document.getElementById('employmentExportScope');
        if (select) select.value = 'filter';
        document.getElementById('employmentEmployeeCoverageWarning').hidden = true;
        document.getElementById('employmentEmployeeCoverage').hidePopover?.();
        return;
    }
    currentEmployeeGroupParams.set('employee_population', group.population);
    const previous = document.getElementById('employmentPreviousGroup');
    const next = document.getElementById('employmentNextGroup');
    const hasWindows = group.windows > 1;
    previous.disabled = hasWindows ? group.window <= 1 : group.page <= 1;
    next.disabled = hasWindows ? group.window >= group.windows : group.page >= group.groups;
    previous.setAttribute('aria-label', hasWindows ? 'Προηγούμενο τμήμα' : 'Προηγούμενη ομάδα');
    next.setAttribute('aria-label', hasWindows ? 'Επόμενο τμήμα' : 'Επόμενη ομάδα');
    document.getElementById('employmentEmployeeGroupPosition').textContent = hasWindows
        ? `Τμήμα ${group.window}/${group.windows}` : `Ομάδα ${group.page}/${group.groups}`;

    // Η τελευταία σελίδα του «Όλοι» μπορεί να έχει λιγότερους εργαζομένους από τις υπόλοιπες.
    const windowSize = hasWindows && group.window === group.windows
        ? (group.employees - group.displayed_employees) / (group.windows - 1) : group.displayed_employees;
    const offset = hasWindows ? (group.window - 1) * windowSize : (group.page - 1) * (Number(group.limit) || 0);
    const position = group.displayed_employees === 1 ? `Εργαζόμενος ${offset + 1} από ${group.total_employees}`
        : `Εργαζόμενοι ${offset + 1}–${offset + group.displayed_employees} από ${group.total_employees}`;
    document.getElementById('employmentEmployeeGroupStatus').textContent = group.displayed_employees ? position : '0 εργαζόμενοι';
    const coverage = payload.coverage;
    const warning = {
        PENDING_CALCULATION: 'Εκκρεμεί υπολογισμός για ημέρες της ομάδας.',
        RESULTS_UNAVAILABLE: 'Ορισμένες ημέρες της ομάδας χρειάζονται έλεγχο.'
    }[coverage?.state] || '';
    const coverageText = warning || {
        INTERIM: 'Ενδιάμεσα αποτελέσματα ομάδας.',
        STORED: 'Αποθηκευμένα αποτελέσματα ομάδας.',
        FINALIZED: 'Οριστικοποιημένα αποτελέσματα ομάδας.'
    }[coverage?.state] || '';
    const days = Number.isInteger(coverage?.rows_expected) ?
        ` Ημέρες με διαθέσιμο αποτέλεσμα ${coverage.rows_current} από ${coverage.rows_expected}.` : '';
    const coverageDetails = `${coverageText}${days}`.trim();
    document.getElementById('employmentEmployeeCoverageDetails').textContent = coverageDetails;
    document.getElementById('employmentEmployeeCoverageButton').hidden = !coverageDetails;
    const coverageWarning = document.getElementById('employmentEmployeeCoverageWarning');
    coverageWarning.textContent = warning;
    coverageWarning.hidden = !warning;
    if (exportOption) exportOption.textContent = group.windows > 1 ? 'Εμφανιζόμενο τμήμα' : 'Τρέχουσα ομάδα';
    const canCalculate = payload.finalized !== true && userCanReviewEdit() && group.employees > 0 &&
        (payload.interim_calculation || payload.period_control?.effective_mode === 'NORMAL');
    document.getElementById('calculateEmploymentGroupBtn')?.classList.toggle('d-none', !canCalculate);
}

async function showEmploymentFilterTotals() {
    if (!currentEmployeeGroupParams) return;
    const button = document.getElementById('employmentFilterTotalsBtn');
    const generation = currentReviewLoadGeneration;
    const params = new URLSearchParams(currentEmployeeGroupParams);
    params.set('employee_limit', 'all');
    params.set('employee_page', '1');
    params.delete('employee_population');
    params.delete('employee_window');
    params.delete('include_period_control');
    const totals = createEmptyTotals();
    let windowNumber = 1, allWindows = 1, revision, finalized = false;
    button.disabled = true;
    try {
        do {
            params.set('employee_window', windowNumber);
            const response = await fetch(`/api/prodhlomena-oraria/review?${params}`, { headers: { 'CSRF-Token': csrfToken } });
            const result = await response.json();
            if (generation !== currentReviewLoadGeneration) return;
            if (!response.ok || !result.success) throw new Error(result.message);
            const coverage = result.coverage;
            if (!coverage?.revision || revision !== undefined && coverage.revision !== revision) throw new Error(
                'Τα γενικά σύνολα δεν εμφανίστηκαν επειδή λείπουν αποτελέσματα ή άλλαξε η περίοδος. ' +
                '1. Ανανεώστε τον Έλεγχο. 2. Επαναλάβετε την προβολή των συνόλων. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: EMPLOYMENT_TOTALS_INCOMPLETE.');
            revision = coverage.revision;
            if (Number.isInteger(coverage.rows_expected) && Number.isInteger(coverage.rows_current)) {
                totals.missingRows += Math.max(0, coverage.rows_expected - coverage.rows_current);
            }
            finalized = result.finalized === true;
            params.set('employee_population', result.employee_group.population);
            allWindows = result.employee_group.windows;
            const holidays = buildHolidayLikeDateSet(result.rows);
            for (const row of result.rows) addRowToTotals(totals, row, holidays);
        } while (++windowNumber <= allWindows);
        if (generation !== currentReviewLoadGeneration) return;
        const lines = [['Πραγματικές ώρες εργασίας', renderStage4StoredTotal(totals, 'actual')],
            ['Πληρωτέες ώρες', renderStage4StoredTotal(totals, 'payable')],
            ['Απουσίες', renderStage4StoredTotal(totals, 'absence')],
            ['Νύχτα', renderStage4StoredTotal(totals, 'night')],
            ['Αργίες', renderStage4StoredTotal(totals, 'holiday')],
            ['6η ημέρα', renderStage4StoredTotal(totals, 'sixth')],
            ['7η ημέρα', renderStage4StoredTotal(totals, 'seventh')]];
        await employmentReviewSwal({ title: finalized ? 'Γενικά σύνολα αρχικού αποτελέσματος' : 'Γενικά σύνολα φίλτρου',
            html: `<dl class="mb-0">${lines.map(([label, value]) => `<dt>${label}</dt><dd>${value}</dd>`).join('')}</dl>
                <details class="text-start"><summary>Ανάλυση πρόσθετης εργασίας, υπερεργασίας και υπερωριών</summary>
                    ${renderStoredOvertimeTotalsDetails(totals)}</details>` });
    } catch (error) {
        if (generation === currentReviewLoadGeneration) await employmentReviewSwal({ icon: 'warning',
            title: 'Γενικά σύνολα φίλτρου', text: error.message });
    } finally { button.disabled = false; }
}

async function runEmploymentEmployeeGroupCalculation() {
    if (!currentEmployeeGroupParams || !currentEmployeeGroup) return false;
    const button = document.getElementById('calculateEmploymentGroupBtn');
    if (button.disabled) return false;
    button.disabled = true;
    let completed = 0;
    const params = new URLSearchParams(currentEmployeeGroupParams);
    const input = { apo_hmeromhnia: params.get('apo_hmeromhnia'), eos_hmeromhnia: params.get('eos_hmeromhnia'),
        ypokatasthmata_stathera: params.get('ypokatasthma'), kodikos: params.get('kodikos'),
        employee_limit: params.get('employee_limit'), employee_page: params.get('employee_page'),
        employee_population: params.get('employee_population'), calculation_mode: 'INTERIM' };
    const send = async payload => {
        const response = await fetchEmploymentReviewWrite('/ergazomenoi/programmata/calcApasxolhseisPeriodoy', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ ...input, ...payload }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message);
        return result;
    };
    try {
        const preview = await send({ employee_batch: 'preview' });
        const group = preview.employee_group;
        const decision = await employmentReviewSwal({ title: 'Επιβεβαίωση υπολογισμού ομάδας',
            text: `Παράρτημα ${input.ypokatasthmata_stathera}, από ${formatStage1DateKey(preview.range.from)} έως ${formatStage1DateKey(preview.range.through)}. ` +
                `Ομάδα ${group.page} από ${group.groups}, ${group.employees} εργαζόμενοι, κωδικοί ${group.first_code} έως ${group.last_code}. ` +
                'Θα αποθηκευτούν ενδιάμεσα αποτελέσματα για αυτό το εύρος. Η περίοδος παραμένει ανοικτή.',
            showCancelButton: true, confirmButtonText: 'Υπολογισμός', cancelButtonText: 'Ακύρωση' });
        if (!decision.isConfirmed) return false;
        let chunk = 0;
        while (chunk !== null) {
            const result = await send({ employee_batch: 'apply', employee_batch_confirmation: preview.confirmation,
                employee_batch_index: chunk });
            completed++;
            chunk = result.next_batch;
            document.getElementById('employmentEmployeeGroupStatus').textContent =
                `Ο υπολογισμός αποθηκεύτηκε σε ${completed} από ${preview.chunks} τμήματα της ομάδας.`;
        }
        return loadResults({ employeePage: group.page, employeePopulation: group.population });
    } catch (error) {
        await employmentReviewSwal({ icon: 'warning', title: 'Ο υπολογισμός ομάδας σταμάτησε',
            text: `${error.message || 'Η αποθήκευση του τελευταίου τμήματος δεν επιβεβαιώθηκε. 1. Ελέγξτε τη σύνδεση. 2. Επαναλάβετε την ενέργεια.'} ` +
                `Τμήματα με επιβεβαιωμένη ολοκλήρωση σε αυτή την προσπάθεια ${completed}.` });
        return false;
    } finally { button.disabled = false; }
}

function prepareEmploymentReviewResults(filters, preserveStage2BulkDiagnostics) {
    loadedEmploymentReviewFilters = filters;
    const stage1Panel = document.getElementById('employmentReviewStage1Collapse');
    if (stage1Panel) bootstrap.Collapse.getOrCreateInstance(stage1Panel, { toggle: false }).hide();
    weeklyHrStage1LazyLoad = null;
    resetWeeklyHrStage3BulkState();
    if (!preserveStage2BulkDiagnostics) currentWeeklyHrStage2BulkLastResultDetails = [];
    currentReviewLifecycleProjectionReady = false;
    currentEmploymentReviewBoundaryContextPreflight = null;
}

function showEmploymentReviewSearchFailure(message, retry) {
    employmentReviewSwal({
        icon: 'warning',
        title: 'Η Αναζήτηση δεν ολοκληρώθηκε',
        text: message,
        showCancelButton: true,
        confirmButtonText: 'Επανάληψη αναζήτησης',
        cancelButtonText: 'Κλείσιμο'
    }).then(result => { if (result.isConfirmed) retry(); });
}

async function loadResults({ preserveStage2BulkDiagnostics = false, employeePage, employeePopulation, employeeWindow } = {}) {
    const searchStarted = performance.now();
    let searchDomMs = 0;
    const measureSearchDom = work => {
        const start = performance.now();
        try { return work(); } finally { searchDomMs += performance.now() - start; }
    };
    const generation = ++currentReviewLoadGeneration;
    const isCurrent = () => generation === currentReviewLoadGeneration;
    const filters = employmentReviewFilterKey();
    const matchesSearch = () => isCurrent() && employmentReviewFilterKey() === filters;
    const retry = () => {
        requestEmploymentReviewCurrentStageAutoOpen();
        return loadResults(employmentReviewFilterKey() === filters
            ? { preserveStage2BulkDiagnostics, employeePage, employeePopulation, employeeWindow }
            : { employeePage: 1 }).finally(cancelEmploymentReviewCurrentStageAutoOpen);
    };
    employmentReviewSearchLoading = true;
    window.AppLoader?.begin('Φόρτωση Ελέγχου Απασχολήσεων...', 0);
    try {
        const advancedBranch = String(
            document.getElementById('ypokatasthma_stathera_advanced')?.value ||
            document.getElementById('ypokatasthma')?.tomselect?.getValue?.() ||
            document.getElementById('ypokatasthma')?.value ||
            ''
        ).trim();
        const branchValidation = document.getElementById('advancedBranchValidation');
        const invalidBranch =
            !advancedBranch ||
            advancedBranch.toUpperCase() === 'ALL' ||
            advancedBranch.includes(',');
        branchValidation?.classList.toggle('d-none', !invalidBranch);
        if (invalidBranch) return false;

        const params = new URLSearchParams({
            apo_hmeromhnia: document.getElementById('apo_hmeromhnia')?.value || '',
            eos_hmeromhnia: document.getElementById('eos_hmeromhnia')?.value || '',
            ypokatasthma: advancedBranch,
            kodikos: document.getElementById('kodikos')?.value || '',
            page: 1,
            limit: 5000,
            include_period_control: 'true'
        });
        const size = document.getElementById('employmentEmployeeLimit')?.value;
        const fromField = document.getElementById('apo_hmeromhnia');
        const throughField = document.getElementById('eos_hmeromhnia');
        if (completedPartialEmploymentRange(fromField?.value, throughField?.value, fromField?.defaultValue, throughField?.defaultValue)) {
            await loadEmploymentInterimIndicator();
            if (!matchesSearch() || params.get('apo_hmeromhnia') !== fromField.value ||
                params.get('eos_hmeromhnia') !== throughField.value ||
                advancedBranch.padStart(4, '0') !== employmentInterimBranch()) return false;
        }
        const useInterim = syncEmploymentInterimIndicator();
        if (size) {
            params.set('employee_limit', size);
            const sameFilters = ['apo_hmeromhnia', 'eos_hmeromhnia', 'ypokatasthma', 'kodikos']
                .every(key => params.get(key) === currentEmployeeGroupParams?.get(key)) &&
                (size === 'auto' || size === currentEmployeeGroupParams?.get('employee_limit')) &&
                Boolean(useInterim) === (currentEmployeeGroupParams?.get('calculation_mode') === 'INTERIM');
            const selectedPage = (sameFilters || employeePopulation) ? (employeePage ?? currentEmployeeGroup?.page ?? 1) : 1;
            const population = employeePopulation ?? (sameFilters ? currentEmployeeGroup?.population : '');
            const windowNumber = sameFilters ? (employeeWindow ?? (employeePage === undefined ? currentEmployeeGroup?.window : 1) ?? 1) : 1;
            params.set('employee_page', selectedPage);
            if (size === 'all' && windowNumber > 1) params.set('employee_window', windowNumber);
            if (population && (selectedPage > 1 || windowNumber > 1)) params.set('employee_population', population);
        }
        if (useInterim) {
            params.set('calculation_mode', 'INTERIM');
            params.delete('include_period_control');
            const response = await fetch(`/api/prodhlomena-oraria/review?${params.toString()}`, {
                headers: { 'CSRF-Token': csrfToken } });
            const payload = await response.json();
            if (!matchesSearch()) return false;
            if (payload.code === 'EMPLOYMENT_INTERIM_PERIOD_NOT_OPEN') {
                await loadEmploymentInterimIndicator({ refresh: true }).catch(() => {});
                if (!matchesSearch()) return false;
            }
            if (!response.ok || !payload.success || !payload.period_control?.scope) {
                showEmploymentReviewSearchFailure(payload.message || 'Τα στοιχεία του ενδιάμεσου ελέγχου δεν φορτώθηκαν.', retry);
                return false;
            }
            prepareEmploymentReviewResults(filters, preserveStage2BulkDiagnostics);
            showEmploymentEmployeeGroup(payload, params);
            setCorrectiveResults({});
            currentReviewRows = payload.rows || [];
            renderEmploymentPeriodControl({ ...payload.period_control, interim_review: true,
                interim_range: payload.interim_calculation });
            currentReviewDeviations = [];
            currentPendingDeviationWeeks = [];
            currentLegacyDeviations = [];
            currentCanonicalLifecyclePayloads = [];
            weeklyHrStage1Payloads.clear();
            currentWeeklyHrStage2BulkPreview = null;
            currentAtomicRepoTransferProjection = null;
            currentReviewRowsScope = '';
            document.getElementById('policyPreviewGroupsContainer')?.replaceChildren();
            beginBoundaryInfoSearchResult();
            if (!currentReviewRows.length) renderReviewRows([]);
            updateEmploymentReviewWorkflowPresentation();
            presentInterimReviewTable(true);
            const { through, weeks, stale_rows: staleRows } = payload.interim_calculation;
            const pending = new Map(weeks.filter(week => week.status !== 'COMPLETE')
                .map(week => [week.week_start, week.week_end]));
            const message = document.getElementById('employmentPeriodControlMessage');
            if (message) {
                message.textContent = `Ενδιάμεσος έλεγχος έως ${formatStage1DateKey(through)}`
                    + (pending.size ? `. Εκκρεμεί εβδομαδιαία εκκαθάριση για ${[...pending]
                        .map(([start, end]) => `${formatStage1DateKey(start)}–${formatStage1DateKey(end)}`).join(', ')}.` : '.')
                    + (staleRows ? ` Ημέρες που χρειάζονται νέο υπολογισμό: ${staleRows}.` : '');
                message.classList.remove('d-none');
            }
            if (userCanReviewEdit()) loadWeeklyHrLeaveCategories().catch(error =>
                console.warn('[weeklyHrLeaveCategories]', error));
            return true;
        }

        if (size) params.set('compact_stage1', 'true');
        const leaveCategoriesPromise = loadWeeklyHrLeaveCategories().catch(error =>
            console.warn('[weeklyHrLeaveCategories]', error));
        // These GETs authorize and check freshness independently. Retain their
        // results only for this Search generation; join before final rendering.
        const settleEarlyRead = promise => promise.then(value => ({ value }), error => ({ error }));
        const consumeEarlyRead = async promise => {
            const result = await promise;
            if (result.error) throw result.error;
            return result.value;
        };
        const earlyGrouping = size ? null : settleEarlyRead(fetchPolicyPreviewGrouping(params));
        const decisionParams = new URLSearchParams({
            apo_hmeromhnia: params.get('apo_hmeromhnia'), eos_hmeromhnia: params.get('eos_hmeromhnia'),
            ypokatasthma: params.get('ypokatasthma'), kodikos: params.get('kodikos') });
        const earlyDecisions = size ? null : settleEarlyRead(fetchRepoTransferDecisionRecords(decisionParams));
        const reviewResponsePromise = fetch(`/api/prodhlomena-oraria/review?${params.toString()}`, {
            method: 'GET',
            headers: {
                'CSRF-Token': csrfToken
            }
        }).then(async (response) => ({ response, payload: await response.json() }));
        const { response, payload } = await reviewResponsePromise;
        if (!matchesSearch()) return false;
        if (!response.ok || !payload.success) {
            showEmploymentReviewSearchFailure(payload.message || 'Τα αποτελέσματα της Αναζήτησης δεν φορτώθηκαν.', retry);
            return false;
        }
        const periodControl = payload.period_control?.success === true
            ? payload.period_control : await loadEmploymentPeriodControl(advancedBranch, { render: false });
        await leaveCategoriesPromise;
        if (!matchesSearch()) return false;
        if (!periodControl?.scope?.period_start || !periodControl.scope.period_end) {
            showEmploymentReviewSearchFailure('Δεν επιβεβαιώθηκαν τα στοιχεία της περιόδου. Διατηρήθηκε η προηγούμενη προβολή.', retry);
            return false;
        }
        prepareEmploymentReviewResults(filters, preserveStage2BulkDiagnostics);
        presentInterimReviewTable(false);
        if (currentCorrectiveResults) setCorrectiveResults({});
        const rows = payload.rows || [];
        currentReviewRows = rows;
        currentReviewRowsScope = [params.get('ypokatasthma'), params.get('apo_hmeromhnia'), params.get('eos_hmeromhnia')].join('|');
        renderEmploymentPeriodControl(periodControl);
        const hasAuthoritativeResult = hasAuthoritativeEmploymentCalculation(periodControl);

        currentAtomicRepoTransferProjection = null;
        currentPolicyPreviewRowsById = new Map();
        currentPreCalculationDataIssueGroups = [];
        if (hasAuthoritativeResult) renderPolicyPreviewGroups(null, { loading: true });
        else document.getElementById('policyPreviewGroupsContainer')?.replaceChildren();

        showEmploymentEmployeeGroup(payload, params);
        currentReviewReadWarnings = Array.isArray(payload.read_warnings) ? payload.read_warnings : [];
        if (payload.historical_reconstruction_required === true) {
            employmentReviewSwal({ icon: 'info',
                title: 'Απαιτείται ανακατασκευή εκπρόθεσμης περιόδου',
                text: payload.historical_reconstruction_message ||
                    'Η περίοδος είναι εκπρόθεσμη και πρέπει πρώτα να γίνει Ανακατασκευή Εκπρόθεσμης Περιόδου.' });
        }

        ensureReviewTableStructure();
        currentPolicyPreviewBaseParams = new URLSearchParams(params);
        currentRepoTransferDecisionsByProposalId = new Map();
        currentPolicyPreviewApprovalRecords = [];
        currentPolicyPreviewApprovalTotal = 0;
        currentPolicyPreviewApprovalsByGroupId = new Map();
        currentPolicyPreviewApprovalsError = '';
        currentPolicyPreviewApplyDryRun = null;
        currentPolicyPreviewApplyDryRunError = '';
        currentApprovalHistoryFilters.decisionType = '';
        currentApprovalHistoryFilters.userName = '';
        currentApprovalHistoryFilters.searchText = '';

        beginBoundaryInfoSearchResult();
        currentDeferredRepoPending = Array.isArray(payload.deferredRepoPending) ? payload.deferredRepoPending : null;
        currentCanonicalLifecyclePayloads = Array.isArray(
            payload.canonicalLifecycleProjections
        ) ? payload.canonicalLifecycleProjections : [];
        currentReviewLifecycleProjectionReady = Array.isArray(payload.canonicalLifecycleProjections);
        let storedStage1 = payload.storedStage1Payloads;
        if (payload.compactStage1 && Array.isArray(storedStage1)) {
            const canonical = new Map(currentCanonicalLifecyclePayloads.map(item => [canonicalLifecyclePayloadKey(item), item]));
            storedStage1 = storedStage1.map(item => ({ ...canonical.get(canonicalLifecyclePayloadKey(item)), ...item }));
        }
        const pendingCertification = periodControl?.pending_result_certification === true;
        const orphanQualityResponse = !pendingCertification && payload.finalized !== true && window.EmploymentReviewOrphanQualityCheck
            ? fetch(`/api/prodhlomena-oraria/review/orphan-quality-check?${params.toString()}`,
                { method: 'GET', headers: { 'CSRF-Token': csrfToken } })
                .then(response => ({ response }), error => ({ error })) : null;
        currentWeeklyHrStage2BulkPreview = payload.stage2BulkPreview || null;
        currentEmploymentReviewBoundaryContextPreflight = payload.finalized === true
            ? { disabled: true } : payload.boundaryContextPreflight || null;
        const shouldLoadWritableHelpers =
            payload.finalized !== true && hasAuthoritativeResult;
        const policyHelperPromises = shouldLoadWritableHelpers
            ? {
                grouping: payload.search_policy_preview
                    ? Promise.resolve().then(() => policyPreviewSearchPresentation(payload.search_policy_preview))
                    : earlyGrouping ? consumeEarlyRead(earlyGrouping) : fetchPolicyPreviewGrouping(currentEmployeeGroupParams || params),
                approvals: refreshPolicyPreviewApprovals(params, { isCurrent }),
                dryRun: fetchPolicyPreviewApplyDryRun(params),
                repoDecisions: refreshRepoTransferDecisions({ isCurrent, recordsPromise: earlyDecisions ? consumeEarlyRead(earlyDecisions) :
                    fetchRepoTransferDecisionRecords(copyReviewGroupParams(decisionParams, currentEmployeeGroupParams)) })
            }
            : null;
        let policyHelperResults = null;
        if (payload.finalized !== true) {
            policyHelperResults = Promise.allSettled(Object.values(policyHelperPromises || {}));
        }

        if (!isCurrent()) return false;
        if (payload.finalized === true) setCorrectiveResults(payload);
        if (!rows.length) renderCurrentReviewRows();
        currentReviewDeviations = payload.deviations || [];
        currentPendingDeviationWeeks = payload.pendingDeviationWeeks || [];
        currentLegacyDeviations = payload.legacyDeviations || [];
        const workingRows = rows.filter(row => row.employment_loan_received !== true);
        prepareWeeklyHrStage1LazyLoad(workingRows, {
            search_start: params.get('apo_hmeromhnia'),
            search_end: params.get('eos_hmeromhnia'),
            storedPayloads: storedStage1 || null
        });
        renderEmploymentReviewReadWarnings(currentReviewReadWarnings,
            storedStage1 || currentCanonicalLifecyclePayloads);
        if (pendingCertification) {
            const stage1Action = rows.some(row => row.historical_payable_stage1_editable === true);
            const recordedVersionedRest = storedStage1?.some(week => week.repo_undo_items?.some(row => row.versioned_week_reassessment));
            measureSearchDom(() => {
                const lifecycle = updateEmploymentReviewWorkflowPresentation();
                const stage4 = document.getElementById('employmentReviewStage4Collapse');
                const table = stage4?.querySelector('.results-table-wrapper');
                if (table) table.hidden = false;
                const stageNumber = /^STAGE([23])$/.exec(lifecycle.current_stage || '')?.[1];
                const stage = stageNumber ? document.getElementById(`employmentReviewStage${stageNumber}Collapse`)
                    : stage1Action ? document.getElementById('employmentReviewStage1Collapse') : stage4;
                if (stage) bootstrap.Collapse.getOrCreateInstance(stage, { toggle: false }).show();
            });
            if (stage1Action || recordedVersionedRest) await loadPreparedWeeklyHrStage1();
            return true;
        }
        await autoOpenBoundaryInfoForSearchResult();
        if (!isCurrent()) return false;
        if (payload.finalized !== true) await window.EmploymentReviewOrphanQualityCheck?.run({
            params,
            csrfToken,
            showDialog: employmentReviewSwal,
            fetchImpl: orphanQualityResponse ? async () => {
                const result = await orphanQualityResponse;
                if (result.error) throw result.error;
                return result.response;
            } : undefined
        });

        if (!isCurrent()) return false;
        if (payload.finalized !== true && !hasAuthoritativeResult) {
            renderPreCalculationDataIssues(workingRows);
            measureSearchDom(() => updateEmploymentReviewWorkflowPresentation());
            return true;
        }

        if (payload.finalized !== true) {
        const [groupingResult, approvalsResult, dryRunResult, repoDecisionsResult] =
            await policyHelperResults;

        if (!isCurrent()) return false;
        if (approvalsResult.status === 'rejected') {
            console.warn(
                '[loadResults] Policy preview approvals unavailable:',
                approvalsResult.reason
            );
            currentPolicyPreviewApprovalRecords = [];
            currentPolicyPreviewApprovalTotal = 0;
            currentPolicyPreviewApprovalsByGroupId = new Map();
            currentPolicyPreviewApprovalsError =
                approvalsResult.reason?.message ||
                'Δεν ήταν δυνατή η ανάκτηση των καταγεγραμμένων αποφάσεων.';
        }

        if (dryRunResult.status === 'fulfilled') {
            currentPolicyPreviewApplyDryRun = dryRunResult.value;
            currentPolicyPreviewApplyDryRunError = '';
        } else {
            console.warn(
                '[loadResults] Policy preview apply dry-run unavailable:',
                dryRunResult.reason
            );
            currentPolicyPreviewApplyDryRun = null;
            currentPolicyPreviewApplyDryRunError =
                'Δεν ήταν δυνατή η ανάκτηση της προεπισκόπησης εφαρμογής.';
        }

        if (groupingResult.status === 'fulfilled') {
            attachPolicyPreviewResults(rows, groupingResult.value.previewRows);
            currentAtomicRepoTransferProjection = groupingResult.value.atomicGroupProjection || null;
            if (repoDecisionsResult.status === 'rejected') {
                console.warn('[loadResults] Repo-transfer decisions unavailable:',
                    repoDecisionsResult.reason);
                currentRepoTransferDecisionsByProposalId = new Map();
            }
            renderPolicyPreviewGroups(groupingResult.value.grouping, {
                atomicGroupProjection: groupingResult.value.atomicGroupProjection
            });
        } else {
            const policyPreviewError = groupingResult.reason;
            console.warn('[loadResults] Policy preview grouping unavailable:', policyPreviewError);
            renderPolicyPreviewGroups(null, {
                error:
                    policyPreviewError.message ||
                    'Αποτυχία ανάκτησης ομαδοποίησης πολιτικών.'
            });
        }
        } else {
            renderPolicyPreviewGroups(null);
        }
        measureSearchDom(() => updateEmploymentReviewWorkflowPresentation());
        if (currentCorrectiveResults) openCorrectiveResultsTable();
        return true;
    } catch (error) {
        if (!matchesSearch()) return false;
        console.error(error);
        showEmploymentReviewSearchFailure(
            'Δεν ήταν δυνατή η επικοινωνία για την Αναζήτηση. ' +
            (loadedEmploymentReviewFilters === null ? '' : 'Εμφανίζονται τα τελευταία επιτυχώς φορτωμένα αποτελέσματα. ') +
            'Δεν αποθηκεύτηκε αλλαγή. 1. Ελέγξτε τη σύνδεση. 2. Επιλέξτε «Επανάληψη αναζήτησης».',
            retry);
        return false;
    } finally {
        if (isCurrent()) {
            employmentReviewSearchLoading = false;
            renderWeeklyHrStage2LifecycleFallback(currentEmploymentReviewLifecyclePresentation);
        }
        window.AppLoader?.end();
        recordEmploymentSearchTiming(searchStarted, generation, searchDomMs, isCurrent());
    }
}

function pairNo(n) {
    return String(n).padStart(2, '0');
}

function renderReadOnlyTimeRows(row, apoPrefix, eosPrefix) {
    return [1, 2, 3]
        .map((n) => {
            const p = pairNo(n);
            const apo = row[`${apoPrefix}_${p}`] || '';
            const eos = row[`${eosPrefix}_${p}`] || '';

            return `
                <div class="review-time-row">
                    <div class="review-time-label">${n}</div>
                    <div>${apo || '-'}</div>
                    <div>${eos || '-'}</div>
                </div>
            `;
        })
        .join('');
}

function renderEditableApologistikaRows(row) {
    return [1, 2, 3]
        .map((n) => {
            const p = pairNo(n);

            return `
                <div class="review-time-row">
                    <div class="review-time-label">${n}</div>

                    <input type="time"
                           class="form-control form-control-sm modal-edit-field modal-time-input"
                           id="edit_apo_ora_${p}_apologistika"
                           value="${row[`apo_ora_${p}_apologistika`] || ''}">

                    <input type="time"
                           class="form-control form-control-sm modal-edit-field modal-time-input"
                           id="edit_eos_ora_${p}_apologistika"
                           value="${row[`eos_ora_${p}_apologistika`] || ''}">
                </div>
            `;
        })
        .join('');
}

function renderApologistikaFields(row) {
    const possibleLeaveState = resolvePossibleLeavePresentationState(row);
    const possibleLeave = [
        possibleLeavePresentationStates.DERIVED,
        possibleLeavePresentationStates.PERSISTED,
        possibleLeavePresentationStates.LEGACY
    ].includes(possibleLeaveState);
    const derivedPossibleLeave = possibleLeaveState === possibleLeavePresentationStates.DERIVED;
    const cardEvidenceIssue = possibleLeaveState === possibleLeavePresentationStates.CONFIRMED
        ? null
        : resolveCardEvidenceIssue(row);
    const displayRow = possibleLeave
        ? { ...row, adeia_apologistika: false,
            kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE' }
        : row;
    const numberFields = [
        ['Ώρες εργασίας', 'ores_ergasias_apologistika'],
        ['Ώρες απουσίας', 'ores_apoysias_apologistika'],
        ['Ώρες νύχτας', 'ores_nyxtas_apologistika'],
        ['Προσαύξηση αργιών', 'ores_argion_prosayxhsh_apologistika'],
        ['Εργασία αργιών', 'ores_argion_ergasia_apologistika'],
        ['Πρόσθετη εργασία', 'ores_prostheths_ergasias_apologistika'],

        ['Υπερεργασία', 'ores_yperergasias_apologistika'],
        ['Υπερεργασία νύχτας', 'ores_yperergasias_nyxtas_apologistika'],
        ['Υπερεργασία αργίας', 'ores_yperergasias_argion_apologistika'],
        ['Υπερεργασία αργίας + νύχτας', 'ores_yperergasias_argion_nyxtas_apologistika'],

        ['Νόμιμη υπερωρία', 'ores_nominhs_yperorias_apologistika'],
        ['Νόμιμη υπερωρία νύχτας', 'ores_nominhs_yperorias_nyxtas_apologistika'],
        ['Νόμιμη υπερωρία αργίας', 'ores_nominhs_yperorias_argion_apologistika'],
        ['Νόμιμη υπερωρία αργίας + νύχτας', 'ores_nominhs_yperorias_argion_nyxtas_apologistika'],

        ['Παράνομη υπερωρία', 'ores_paranomhs_yperorias_apologistika'],
        ['Παράνομη υπερωρία νύχτας', 'ores_paranomhs_yperorias_nyxtas_apologistika'],
        ['Παράνομη υπερωρία αργίας', 'ores_paranomhs_yperorias_argion_apologistika'],
        ['Παράνομη υπερωρία αργίας + νύχτας', 'ores_paranomhs_yperorias_argion_nyxtas_apologistika']
    ];

    const checkboxFields = [
        ['Ρεπό', 'repo_apologistika'],
        ['Άδεια', 'adeia_apologistika'],
        ['Ασθένεια', 'astheneia_apologistika'],
        ['Απουσία', 'apousia_apologistika'],
        ['Κυριακή', 'kyriakes_apologistika']
    ];

    return `
        ${cardEvidenceIssue ? `<div class="alert alert-warning py-2"><strong>Κατάσταση:</strong> ${escapeHtml(cardEvidenceIssue.status)}<div class="small mt-1">${escapeHtml(cardEvidenceIssue.code === 'ORPHAN_CARD_PUNCH' ? 'Βρέθηκε ορφανό χτύπημα κάρτας. Απαιτείται έλεγχος ή συμπλήρωση της αντίστοιχης κίνησης πριν ολοκληρωθεί με ασφάλεια ο υπολογισμός.' : cardEvidenceIssue.finding)}</div><div class="small mt-1">${escapeHtml(cardEvidenceIssue.guidance)}</div></div>` : ''}
        ${possibleLeave ? '<div class="alert alert-warning py-2"><strong>Κατάσταση:</strong> ΠΙΘΑΝΗ ΑΔΕΙΑ</div>' : ''}
        <div class="row g-2">
            ${numberFields
                .map(
                    ([label, field]) => `
                        <div class="col-md-3">
                            <label class="form-label review-total-label">
                                ${label}
                            </label>

                            <input
                                type="number"
                                step="0.01"
                                min="0"
                                class="form-control form-control-sm modal-edit-field modal-number-input apologistika-number-field"
                                id="edit_${field}"
                                data-field="${field}"
                                value="${hours(row[field])}"
                            />
                        </div>
                    `
                )
                .join('')}
        </div>

        <hr>

        <div class="row g-2 align-items-center">
            ${checkboxFields
                .map(
                    ([label, field]) => `
                        <div class="col-md-3 d-flex align-items-center gap-2">
                            <label for="edit_${field}" class="form-label mb-0">
                                ${label}
                            </label>

                            <input
                                type="checkbox"
                                class="form-check-input custom-checkbox checkbox-class apologistika-checkbox-field"
                                id="edit_${field}"
                                data-field="${field}"
                                ${displayRow[field] ? 'checked' : ''}
                            />
                        </div>
                    `
                )
                .join('')}

                <div class="col-md-12">
                    <label class="form-label review-total-label">
                        Κατηγορία άδειας απολογιστικά
                    </label>

                    <input
                        type="hidden"
                        name="edit_kathgoria_adeias_apologistika_hidden"
                        id="edit_kathgoria_adeias_apologistika_hidden"
                        value="${derivedPossibleLeave ? '' : (displayRow.kathgoria_adeias_apologistika || '')}"
                        data-derived-possible-leave="${derivedPossibleLeave ? 'true' : 'false'}"
                        data-presentation-value="${displayRow.kathgoria_adeias_apologistika || ''}"
                    />

                    <select
                        class="tom-dropdown selectpicker-dropdown-normal left-align w-100 modal-edit-field"
                        name="edit_kathgoria_adeias_apologistika"
                        id="edit_kathgoria_adeias_apologistika"
                        data-field="kathgoria_adeias_apologistika"
                        data-api="/api/dropdown/ergazomenoi/kathgoria_adeias"
                        data-target-input="edit_kathgoria_adeias_apologistika_hidden"
                        data-preselect="edit_kathgoria_adeias_apologistika_hidden"
                        data-preload-all="true"
                        data-pad-length="6">
                    </select>
                </div>
        </div>
    `;
}

function renderOrphanCardResolutionSection(row = {}) {
    const preview = row.orphan_card_resolution_preview || {};
    const unresolvedPairs = Array.isArray(preview.unresolvedPairs)
        ? preview.unresolvedPairs.filter((item) =>
            ['START_ONLY', 'END_ONLY'].includes(item?.orphanType)) : [];
    if (preview.orphanVisible !== true || unresolvedPairs.length === 0) return '';
    const splitPairDetails = unresolvedPairs.map((item) => {
        const pair = Number(item.pairNumber);
        const resolved = preview.resolvedPairs?.find(item => Number(item.pairNumber) === pair);
        const known = item.orphanType === 'START_ONLY'
            ? `Υπάρχει είσοδος: ${item.knownStart || '—'}`
            : `Υπάρχει έξοδος: ${item.knownEnd || '—'}`;
        const missing = item.missingPunch === 'END' ? 'Λείπει έξοδος' : 'Λείπει είσοδος';
        return `<div class="border rounded p-2 mb-2 orphan-unresolved-pair" data-pair-number="${pair}">
            <strong>Ζεύγος ${pair} κάρτας</strong><br>${escapeHtml(known)}<br>${escapeHtml(missing)}<br>
            ${resolved?.workPairNumber ? `Αντίστοιχο απολογιστικό σκέλος ${Number(resolved.workPairNumber)}:
                ${escapeHtml(resolved.start)}–${escapeHtml(resolved.end)}<br>` : ''}
            <span class="fw-semibold">Ο HR πρέπει να ορίσει πλήρες απολογιστικό διάστημα Από–Έως.</span>
        </div>`;
    }).join('');
    if (preview.eligible !== true) {
        const splitPolicyViolation = ['SPLIT_REST_BELOW_MINIMUM',
            'SPLIT_INTERVALS_OVERLAP'].includes(preview.reason);
        const orphanLabel = preview.orphanType === 'END_ONLY' ? 'Μόνο έξοδος' : 'Μόνο είσοδος';
        const rawPunches = unresolvedPairs.flatMap((item) => [
            item.knownStart, item.knownEnd
        ]).filter(Boolean).join(', ') || '-';
        const declaredIntervals = [1, 2, 3].map((index) => ({
            start: row[`apo_ora_0${index}`], end: row[`eos_ora_0${index}`]
        })).filter((item) => item.start || item.end).map((item) =>
            `${item.start || '—'}–${item.end || '—'}`).join(', ') || '-';
        return `
        <div id="orphanCardResolutionSection" class="review-modal-section orphan-card-resolution-section">
            <div class="review-modal-section-title">Απόφαση ορφανού χτυπήματος</div>
            <div class="small mb-2">
                <strong>Ημερομηνία:</strong> ${escapeHtml(formatStage1DateKey(row.hmeromhnia))}
                · <strong>Τύπος:</strong> ${escapeHtml(orphanLabel)}
                · <strong>Πραγματικά χτυπήματα:</strong> ${escapeHtml(rawPunches)}
                · <strong>Προδηλωμένα σκέλη:</strong> ${escapeHtml(declaredIntervals)}
            </div>
            <div class="alert alert-warning py-2">
                ${preview.message ? escapeHtml(preview.message)
                    : row.orphan_card_resolution?.status === 'HR_APPROVED' && preview.approvalCurrent === false
                    ? 'Η παλιά έγκριση δεν αντιστοιχεί στα τρέχοντα πραγματικά χτυπήματα και απολογιστικά διαστήματα, οπότε χρειάζεται νέος έλεγχος. 1. Συμπληρώστε όλα τα πραγματικά διαστήματα Από–Έως. 2. Περιμένετε την προεπισκόπηση και εγκρίνετε ρητά μόνο αν είναι σωστή. Δεν αποθηκεύτηκε καμία αλλαγή. Κωδικός αναφοράς: ORPHAN_APPROVAL_EVIDENCE_MISMATCH'
                    : splitPolicyViolation
                    ? 'Το χειροκίνητο διάστημα παραβιάζει τον κανόνα ελάχιστης τρίωρης διακοπής του σπαστού ωραρίου. Οι ώρες δεν μετακινήθηκαν αυτόματα.'
                    : `Δεν είναι δυνατή ασφαλής αυτόματη πρόταση επειδή το προδηλωμένο ωράριο
                είναι σπαστό. Συμπληρώστε το πραγματικό απολογιστικό διάστημα: πλήρες Από–Έως για κάθε ζεύγος.`}
            </div>
            ${splitPairDetails}
        </div>`;
    }
    const proposal = preview.proposal || {};
    const rest = preview.rest || {};
    const approved = hasCurrentOrphanResolutionApproval(row);
    const approvedDecision = row.orphan_card_resolution || {};
    const approvedInterval = approvedDecision.approved_interval || {};
    const orphanLabel = preview.orphanType === 'START_ONLY' ? 'Μόνο είσοδος'
        : preview.orphanType === 'END_ONLY' ? 'Μόνο έξοδος' : 'Άγνωστος τύπος';
    const singleUnresolvedPair = unresolvedPairs.length === 1 ? unresolvedPairs[0] : null;
    const knownPunch = singleUnresolvedPair
        ? (singleUnresolvedPair.orphanType === 'START_ONLY'
            ? singleUnresolvedPair.knownStart : singleUnresolvedPair.knownEnd)
        : null;
    const durationSource = proposal.durationSource === 'HR_MANUAL_FULL_DAY'
        ? 'Πλήρες απολογιστικό ωράριο προς έγκριση HR'
        : proposal.durationSource === 'EFFECTIVE_DAILY_AVERAGE'
        ? 'Ημερομηνιακά ισχύων Μ.Ο. ημερήσιας εργασίας'
        : proposal.durationSource === 'HR_MANUAL_SPLIT_INTERVAL'
            ? 'Χειροκίνητο πραγματικό διάστημα σπαστού ωραρίου'
            : 'Προδηλωμένη διάρκεια εργασίας';
    const futureIdenticalAvailable = proposal.manualIntervalMatchesRule !== false &&
        rest.hasViolation !== true;
    const derivedPreview = row.orphan_derived_preview || null;
    const minutesLabel = (value) => value !== null && value !== undefined && Number.isFinite(Number(value))
        ? `${(Number(value) / 60).toFixed(2)} ώρες` : 'Δεν υπάρχει σχετική εργασία';
    const intervalLabel = (interval) => interval
        ? `${new Date(interval.startAt).toLocaleDateString('el-GR')} ${interval.start}–${interval.end}`
        : '-';
    const restConflictLabel = (conflict) => conflict === 'PREVIOUS'
        ? 'ανεπαρκής ανάπαυση από την προηγούμενη εργασία'
        : conflict === 'NEXT' ? 'ανεπαρκής ανάπαυση μέχρι την επόμενη εργασία'
            : 'σύγκρουση ανάπαυσης';
    return `
        <div id="orphanCardResolutionSection" class="review-modal-section orphan-card-resolution-section">
            <div class="review-modal-section-title">Απόφαση ορφανού χτυπήματος</div>
            ${proposal.scheduleKind === 'SPLIT' ? splitPairDetails : ''}
            <div class="small mb-2">
                <strong>Τύπος:</strong> ${escapeHtml(orphanLabel)}
                ${proposal.scheduleKind !== 'SPLIT' && singleUnresolvedPair
                    ? ` · <strong>Πραγματικό χτύπημα:</strong> ${escapeHtml(knownPunch || '-')}`
                    : ''}
                · <strong>Κατηγορία ημέρας:</strong> ΕΡΓ
                · <strong>Πηγή διάρκειας:</strong> ${escapeHtml(durationSource)}
                ${proposal.effectiveDailyAverageHours ? ` · <strong>Ημερήσιος Μ.Ο.:</strong> ${escapeHtml(Number(proposal.effectiveDailyAverageHours).toFixed(2))} ώρες` : ''}
                · <strong>Καθαρή διάρκεια:</strong>
                ${escapeHtml(Number(
                    proposal.workDurationHours ?? proposal.durationHours ?? 0
                ).toFixed(2))} ώρες
                ${Number(proposal.externalBreakMinutes || 0) > 0
                    ? ` · <strong>Εξωτερικό διάλειμμα:</strong> ${escapeHtml(
                        String(proposal.externalBreakMinutes)
                    )}' · <strong>Συνολική διάρκεια διαστήματος:</strong> ${escapeHtml(
                        Number(proposal.durationHours || 0).toFixed(2)
                    )} ώρες`
                    : ''}
            </div>
            ${derivedPreview ? `<div class="alert alert-info py-2 orphan-derived-preview-status">
                Τα ημερήσια απολογιστικά πεδία έχουν υπολογιστεί από την προεπισκόπηση του διακομιστή.
                ${(derivedPreview.weekly_dependent_fields || []).length > 0
                    ? '<div class="small mt-1">Η πρόσθετη εργασία, η υπερεργασία και οι υπερωρίες διατηρούν τις υπάρχουσες τιμές τους και οριστικοποιούνται στον εβδομαδιαίο υπολογισμό.</div>'
                    : ''}
            </div>` : ''}
            ${approved ? `<div class="alert alert-info py-2 approved-orphan-decision">
                <div><strong>Εγκεκριμένη επίλυση:</strong>
                    ${Array.isArray(approvedDecision.approved_work_intervals)
                        ? approvedDecision.approved_work_intervals.map(item =>
                            `${escapeHtml(item.start)}–${escapeHtml(item.end)}`).join('<br>')
                        : `${escapeHtml(approvedInterval.start || approvedDecision.approved_start || '-')}–${escapeHtml(approvedInterval.end || approvedDecision.approved_end || '-')}`}</div>
                <div><strong>Εγκεκριμένες ώρες:</strong> ${escapeHtml(Number(
                    approvedInterval.workDurationHours ?? approvedInterval.durationHours ??
                    approvedDecision.approved_hours ?? row.ores_ergasias_apologistika ?? 0
                ).toFixed(2))}</div>
                <div><strong>Απολογιστικό Βιβλίο:</strong> ${row.apologistiko_biblio === true ? 'ΝΑΙ' : 'ΟΧΙ'}</div>
                <div><strong>Εγκρίθηκε από:</strong> ${escapeHtml(approvedDecision.approved_by || '-')}</div>
                <div><strong>Εγκρίθηκε στις:</strong> ${escapeHtml(approvedDecision.approved_at || '-')}</div>
            </div>
            ${proposal.start || proposal.end ? `<div class="small mb-2 orphan-current-preview">
                <strong>Τρέχουσα προεπισκόπηση / επανεκτίμηση:</strong>
                ${escapeHtml(proposal.start || '-')}–${escapeHtml(proposal.end || '-')}
            </div>` : ''}` : `<div class="small mb-2">
                <strong>Πρόταση:</strong> ${preview.approvedWorkIntervals
                    ? preview.approvedWorkIntervals.map(item => `${escapeHtml(item.start)}–${escapeHtml(item.end)}`).join(' · ')
                    : `${escapeHtml(proposal.start || '-')}–${escapeHtml(proposal.end || '-')}`}
                · <strong>Απολογιστικό Βιβλίο:</strong>
                ${preview.apologistikoBookUpdate === true ? 'ΝΑΙ' : 'ΟΧΙ'}
            </div>`}
            ${(preview.approvedWorkIntervals || []).map(interval => {
                const punches = [1, 2, 3].flatMap(number => [
                    row[`cards_apo_ora_0${number}`], row[`cards_eos_ora_0${number}`]
                ]).filter(Boolean);
                const hasPunch = punches.some(time => interval.start <= interval.end
                    ? time >= interval.start && time <= interval.end
                    : time >= interval.start || time <= interval.end);
                return hasPunch ? '' : `<div class="small mb-2 orphan-interval-without-cards">
                    ${escapeHtml(interval.start)}–${escapeHtml(interval.end)}:
                    Δεν υπάρχουν διαθέσιμα χτυπήματα σε αυτό το διάστημα.
                </div>`;
            }).join('')}
            <div class="small mb-2">
                <div><strong>Προηγούμενη εργασία:</strong> ${escapeHtml(intervalLabel(rest.previous))}</div>
                <div><strong>Ανάπαυση προς τα πίσω:</strong> ${escapeHtml(minutesLabel(rest.backwardMinutes))}</div>
                <div><strong>Επόμενη εργασία:</strong> ${escapeHtml(intervalLabel(rest.next))}</div>
                <div><strong>Ανάπαυση προς τα εμπρός:</strong> ${escapeHtml(minutesLabel(rest.forwardMinutes))}</div>
            </div>
            ${rest.hasViolation === true ? `<div class="alert alert-danger py-2 orphan-rest-risk-warning">
                Η προτεινόμενη περίοδος παραβιάζει την ελάχιστη 11ωρη ανάπαυση:
                ${escapeHtml((rest.conflicts || []).map(restConflictLabel).join(', '))}.
            </div>` : '<div class="alert alert-success py-2">Η πρόταση δεν παραβιάζει το διαθέσιμο 11ωρο.</div>'}
            ${approved ? '<div class="alert alert-info py-2">Υπάρχει ήδη εγκεκριμένη επίλυση από τον αρμόδιο χρήστη. Το πρωτογενές ορφανό χτύπημα παραμένει ορατό.</div>' : `
                <div class="form-check mb-2">
                    <input class="form-check-input" type="checkbox" id="orphanResolutionApprove">
                    <label class="form-check-label fw-semibold" for="orphanResolutionApprove">
                        Εγκρίνω ρητά το απολογιστικό διάστημα για αυτή την περίπτωση ορφανού χτυπήματος.
                    </label>
                </div>
                ${rest.hasViolation === true ? `<div class="form-check mb-2">
                    <input class="form-check-input" type="checkbox" id="orphanRestRiskAcknowledged">
                    <label class="form-check-label text-danger fw-semibold" for="orphanRestRiskAcknowledged">
                        Αναλαμβάνω ρητά την ευθύνη για την εμφανιζόμενη παραβίαση 11ωρης ανάπαυσης
                    </label>
                </div>` : ''}
                <label class="form-label" for="orphanResolutionScope">Εμβέλεια απόφασης</label>
                <select class="form-select form-select-sm" id="orphanResolutionScope">
                    <option value="ONE_TIME" ${preview.reuseScope !== 'FUTURE_IDENTICAL' ? 'selected' : ''}>Μόνο για αυτή την περίπτωση</option>
                    <option value="FUTURE_IDENTICAL" ${preview.reuseScope === 'FUTURE_IDENTICAL' ? 'selected' : ''} ${futureIdenticalAvailable ? '' : 'disabled'}>Χρήση και σε μελλοντικές όμοιες περιπτώσεις του ίδιου παραρτήματος</option>
                </select>
                ${futureIdenticalAvailable ? `<div class="small text-muted mt-1 orphan-future-identical-scope-help">
                    Η επιλογή αυτή μπορεί να εφαρμοστεί και σε άλλους εργαζομένους του ίδιου παραρτήματος, όταν πληρούνται οι ίδιοι κανόνες και οι έλεγχοι ασφαλείας.
                </div>` : ''}
                ${proposal.manualIntervalMatchesRule === false ? '<div class="small text-muted mt-1">Η χειροκίνητη αλλαγή περιορίζει την έγκριση μόνο σε αυτή την περίπτωση.</div>' : ''}
            `}
        </div>
    `;
}

function zeroLengthCardPairs(row = {}) {
    return [1, 2, 3].flatMap((pairNumber) => {
        const pair = pairNo(pairNumber);
        const start = String(row[`cards_apo_ora_${pair}`] || '').trim();
        const end = String(row[`cards_eos_ora_${pair}`] || '').trim();
        return start && end && timeToMinutes(start) !== null &&
            timeToMinutes(start) === timeToMinutes(end)
            ? [{ pairNumber, rawTime: start }] : [];
    });
}

function buildFrozenZeroLengthResolutionCommand(row = {}, {
    reviseApproved = false,
    valueForId = (id) => document.getElementById(id)?.value || ''
} = {}) {
    const intervals = zeroLengthCardPairs(row).map((item) => Object.freeze({
        pairNumber: item.pairNumber,
        start: String(valueForId(`zeroLengthStart${item.pairNumber}`) || ''),
        end: String(valueForId(`zeroLengthEnd${item.pairNumber}`) || '')
    }));
    return Object.freeze({
        approve: true,
        ...(reviseApproved ? { revise_approved: true } : {}),
        intervals: Object.freeze(intervals),
        transmission_failure_confirmed: true
    });
}

function zeroLengthIntervalDurationMinutes(interval = {}) {
    const start = timeToMinutes(interval.start);
    const end = timeToMinutes(interval.end);
    if (start === null || end === null || start === end) return null;
    return end > start ? end - start : end + 1440 - start;
}

function formatZeroLengthDuration(minutes) {
    const total = Number(minutes);
    if (!Number.isInteger(total) || total <= 0) return '';
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    const parts = [];
    if (hours) parts.push(`${hours} ${hours === 1 ? 'ώρα' : 'ώρες'}`);
    if (rest) parts.push(`${rest} ${rest === 1 ? 'λεπτό' : 'λεπτά'}`);
    return parts.join(' και ');
}

function zeroLengthConfirmationPresentation(row = {}, command = {}) {
    const rawByPair = new Map(zeroLengthCardPairs(row).map((item) =>
        [item.pairNumber, `${item.rawTime}–${item.rawTime}`]));
    const intervals = Array.isArray(command.intervals) ? command.intervals : [];
    const actual = intervals.map((item) => `${item.start}–${item.end}`).join(', ');
    const raw = intervals.map((item) => rawByPair.get(item.pairNumber) || '—').join(', ');
    const durationMinutes = intervals.reduce((sum, item) =>
        sum + (zeroLengthIntervalDurationMinutes(item) || 0), 0);
    return Object.freeze({ raw, actual, durationMinutes,
        durationText: formatZeroLengthDuration(durationMinutes),
        confirmButtonText: intervals.length === 1
            ? `Επιβεβαίωση ${actual}` : 'Επιβεβαίωση διαστημάτων' });
}

async function confirmFrozenZeroLengthResolution(row, command) {
    const presentation = zeroLengthConfirmationPresentation(row, command);
    const confirmation = await employmentReviewSwal({
        icon: 'warning',
        title: command.revise_approved === true
            ? 'Επιβεβαίωση διόρθωσης εγκεκριμένης επίλυσης'
            : 'Επιβεβαίωση πραγματικής εργασίας',
        html: `<div class="text-start">
            <div><strong>Αρχικά χτυπήματα:</strong><br>${escapeHtml(presentation.raw)}</div>
            <div class="mt-2"><strong>Πραγματική εργασία:</strong><br>${escapeHtml(
                presentation.actual)}</div>
            <div class="mt-2"><strong>Διάρκεια:</strong><br>${escapeHtml(
                presentation.durationText)}</div>
        </div>`,
        showCancelButton: true,
        confirmButtonText: presentation.confirmButtonText,
        cancelButtonText: 'Επιστροφή'
    });
    return confirmation.isConfirmed === true;
}

function renderZeroLengthCardResolutionSection(row = {}) {
    const pairs = zeroLengthCardPairs(row);
    if (!pairs.length) return '';
    const approved = row.zero_length_card_resolution?.status === 'HR_APPROVED';
    const metadata = row.zero_length_card_resolution || {};
    const intervals = new Map((metadata.approved_intervals || []).map((item) =>
        [Number(item.pairNumber), item]));
    return `<div id="zeroLengthCardResolutionSection" class="review-modal-section zero-length-card-resolution-section">
        <div class="review-modal-section-title">Επίλυση πραγματικής απασχόλησης</div>
        <div class="alert alert-warning py-2">
            Τα χτυπήματα της ψηφιακής κάρτας έχουν ίδια ώρα εισόδου/εξόδου.
            Τα πρωτογενή χτυπήματα δεν θα αλλάξουν. Δηλώστε το πραγματικό διάστημα
            μόνο εφόσον υπήρξε εργασία και τα σωστά χτυπήματα δεν διαβιβάστηκαν/καταγράφηκαν σωστά στο ΕΡΓΑΝΗ.
        </div>
        ${pairs.map((item) => {
            const approvedInterval = intervals.get(item.pairNumber) || {};
            return `<div class="row g-2 mb-2 zero-length-resolution-pair" data-pair-number="${item.pairNumber}">
                <div class="col-12 small"><strong>Αρχικό ζεύγος ${item.pairNumber}:</strong>
                    ${escapeHtml(item.rawTime)}–${escapeHtml(item.rawTime)}</div>
                ${approved ? `<div class="col-12 small zero-length-resolution-before"><strong>Πριν:</strong>
                    ${escapeHtml(approvedInterval.start || '—')}–${escapeHtml(
                        approvedInterval.end || '—')}</div>
                    <div class="col-12 small zero-length-resolution-after"><strong>Μετά:</strong></div>` : ''}
                <div class="col-md-6"><label class="form-label" for="zeroLengthStart${item.pairNumber}">${approved ? 'Μετά — Από' : 'Πραγματικά Από'}</label>
                    <input type="time" class="form-control zero-length-resolution-start" id="zeroLengthStart${item.pairNumber}" value="${escapeHtml(approvedInterval.start || '')}" ${approved ? 'disabled' : ''}></div>
                <div class="col-md-6"><label class="form-label" for="zeroLengthEnd${item.pairNumber}">${approved ? 'Μετά — Έως' : 'Πραγματικά Έως'}</label>
                    <input type="time" class="form-control zero-length-resolution-end" id="zeroLengthEnd${item.pairNumber}" value="${escapeHtml(approvedInterval.end || '')}" ${approved ? 'disabled' : ''}></div>
            </div>`;
        }).join('')}
        ${approved ? `<div class="alert alert-info py-2">Η επίλυση έχει εγκριθεί από ${escapeHtml(
            metadata.approved_by || '-')}. Τα χτυπήματα κάρτας διατηρήθηκαν.</div>
            <button type="button" class="btn employment-review-action-btn employment-review-action-warning" id="zeroLengthRevisionBtn">
                Διόρθωση εγκεκριμένης επίλυσης
            </button>` : ''}
            <div class="form-check mt-2 ${approved ? 'd-none' : ''}" id="zeroLengthResolutionConfirmationBlock">
                <input class="form-check-input" type="checkbox" id="zeroLengthResolutionConfirm" ${approved ? 'disabled' : ''}>
                <label class="form-check-label fw-semibold" for="zeroLengthResolutionConfirm">
                    Επιβεβαιώνω ότι υπήρξε πραγματική εργασία και τα χτυπήματα της ψηφιακής κάρτας δεν διαβιβάστηκαν/καταγράφηκαν σωστά στο ΕΡΓΑΝΗ.
                </label>
            </div>
    </div>`;
}

const orphanDerivedPreviewEditableFields = new Set([
    'ores_ergasias_apologistika', 'ores_apoysias_apologistika',
    'ores_nyxtas_apologistika', 'ores_argion_prosayxhsh_apologistika',
    'ores_argion_ergasia_apologistika', 'ores_prostheths_ergasias_apologistika',
    'ores_yperergasias_apologistika', 'ores_yperergasias_nyxtas_apologistika',
    'ores_yperergasias_argion_apologistika',
    'ores_yperergasias_argion_nyxtas_apologistika',
    'ores_nominhs_yperorias_apologistika',
    'ores_nominhs_yperorias_nyxtas_apologistika',
    'ores_nominhs_yperorias_argion_apologistika',
    'ores_nominhs_yperorias_argion_nyxtas_apologistika',
    'ores_paranomhs_yperorias_apologistika',
    'ores_paranomhs_yperorias_nyxtas_apologistika',
    'ores_paranomhs_yperorias_argion_apologistika',
    'ores_paranomhs_yperorias_argion_nyxtas_apologistika',
    'repo_apologistika', 'adeia_apologistika', 'astheneia_apologistika',
    'apousia_apologistika', 'kyriakes_apologistika'
]);
const orphanResolutionPreviewDrafts = new WeakMap();
const orphanResolutionPreviewRequests = new WeakMap();
let orphanResolutionPreviewCleanup = null;

function orphanWorkIntervalsFromForm() {
    return [1, 2, 3].map(pairNumber => ({ pairNumber,
        start: document.getElementById(`edit_apo_ora_0${pairNumber}_apologistika`)?.value || '',
        end: document.getElementById(`edit_eos_ora_0${pairNumber}_apologistika`)?.value || ''
    })).filter(item => item.start || item.end);
}

function orphanResolutionPreviewRow(row) {
    const draft = orphanResolutionPreviewDrafts.get(row);
    return draft ? { ...row, ...draft } : row;
}

function requiresExplicitOrphanResolutionApproval(row, approvalInput) {
    const preview = orphanResolutionPreviewRow(row)?.orphan_card_resolution_preview || {};
    return preview.orphanVisible === true && preview.eligible === true &&
        !hasCurrentOrphanResolutionApproval(row) &&
        approvalInput?.checked !== true;
}

function applyOrphanDerivedPreview(row, derivedPreview) {
    const fields = derivedPreview?.fields || {};
    for (const [field, value] of Object.entries(fields)) {
        if (!orphanDerivedPreviewEditableFields.has(field) || value === undefined) continue;
        const input = document.getElementById(`edit_${field}`);
        if (!input) continue;
        if (input.type === 'checkbox') input.checked = value === true;
        else input.value = Number.isFinite(Number(value)) ? Number(value).toFixed(2) : value;
    }
}

function orphanResolutionPreviewRequestState(row) {
    const input = document.getElementById('edit_apo_ora_01_apologistika');
    let state = orphanResolutionPreviewRequests.get(row);
    if (!state || state.input !== input) {
        state = { input, version: 0, timer: null };
        orphanResolutionPreviewRequests.set(row, state);
    }
    return state;
}

function showOrphanResolutionPreviewStatus(row, message, manualPreviewState) {
    const current = orphanResolutionPreviewRow(row).orphan_card_resolution_preview || {};
    orphanResolutionPreviewDrafts.set(row, {
        orphan_card_resolution_preview: { ...current, eligible: false, message,
            manualPreviewState }, orphan_derived_preview: null
    });
    const section = document.getElementById('orphanCardResolutionSection');
    if (section) section.outerHTML = renderOrphanCardResolutionSection(orphanResolutionPreviewRow(row));
}

async function refreshOrphanResolutionPreview(row, { preserveExplicitApproval = false } = {}) {
    const state = orphanResolutionPreviewRequestState(row);
    clearTimeout(state.timer);
    const version = ++state.version;
    const isCurrent = () => state.version === version && state.input ===
        document.getElementById('edit_apo_ora_01_apologistika');
    const currentPreview = orphanResolutionPreviewRow(row)?.orphan_card_resolution_preview || {};
    const explicitApprovalChecked = preserveExplicitApproval &&
        document.getElementById('orphanResolutionApprove')?.checked === true;
    const start = document.getElementById('edit_apo_ora_01_apologistika')?.value || '';
    const end = document.getElementById('edit_eos_ora_01_apologistika')?.value || '';
    const unresolvedPairs = Array.isArray(currentPreview.unresolvedPairs)
        ? currentPreview.unresolvedPairs : [];
    const pairs = unresolvedPairs.map((item) => ({ pairNumber: Number(item.pairNumber),
        start: document.getElementById(
            `edit_apo_ora_0${Number(item.pairNumber)}_apologistika`)?.value || '',
        end: document.getElementById(
            `edit_eos_ora_0${Number(item.pairNumber)}_apologistika`)?.value || '' }));
    const workIntervals = orphanWorkIntervalsFromForm();
    const scope = document.getElementById('orphanResolutionScope')?.value || 'ONE_TIME';
    state.signature = JSON.stringify({ workIntervals, scope });
    if (!workIntervals.length || workIntervals.some(item => !item.start || !item.end)) {
        showOrphanResolutionPreviewStatus(row,
            'Η προεπισκόπηση περιμένει πλήρη διαστήματα εργασίας. 1. Συμπληρώστε Από και Έως σε κάθε χρησιμοποιούμενο ζεύγος. 2. Περιμένετε τον έλεγχο πριν από τη ρητή έγκριση. Δεν αποθηκεύτηκε καμία αλλαγή.',
            'INCOMPLETE');
        return;
    }
    let rejectionMessage = '';
    try {
        const response = await fetch(
            `/api/prodhlomena-oraria/review/${row._id}/orphan-resolution/preview`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
                body: JSON.stringify({ interim_evidence: row.interim_evidence,
                    apologistiko_start: start, apologistiko_end: end, pairs,
                    work_intervals: workIntervals,
                    reuse_scope: scope })
            }
        );
        const payload = await response.json();
        if (!isCurrent()) return;
        if (!response.ok || !payload.success) {
            rejectionMessage = payload.message || '';
            throw new Error('ORPHAN_RESOLUTION_PREVIEW_REJECTED');
        }
        const draft = {
            orphan_card_resolution_preview: {
                ...payload.preview,
                approvalCurrent: row.orphan_card_resolution_preview?.approvalCurrent,
                ...(currentPreview.automaticReusableApplied ? {
                    automaticReusableApplied: true,
                    canAutomaticReuse: true,
                    reusableDecisionReason: currentPreview.reusableDecisionReason
                } : {})
            },
            orphan_derived_preview: payload.derived_preview || null
        };
        orphanResolutionPreviewDrafts.set(row, draft);
        applyOrphanDerivedPreview(row, draft.orphan_derived_preview);
        const section = document.getElementById('orphanCardResolutionSection');
        if (section) {
            section.outerHTML = renderOrphanCardResolutionSection(orphanResolutionPreviewRow(row));
            const approvalInput = document.getElementById('orphanResolutionApprove');
            if (preserveExplicitApproval && approvalInput) {
                approvalInput.checked = explicitApprovalChecked;
            }
        }
        return payload;
    } catch (error) {
        if (!isCurrent()) return;
        showOrphanResolutionPreviewStatus(row, rejectionMessage ||
            'Δεν ολοκληρώθηκε ο έλεγχος των απολογιστικών διαστημάτων, οπότε δεν επιτρέπεται ακόμη έγκριση. 1. Ελέγξτε τη σύνδεσή σας. 2. Ανοίξτε ξανά την ημέρα και συμπληρώστε τα διαστήματα για νέο έλεγχο. Δεν αποθηκεύτηκε καμία αλλαγή.',
            'REJECTED');
        return;
    }
}

async function initializeOrphanResolutionPreview(row) {
    orphanResolutionPreviewCleanup?.();
    orphanResolutionPreviewCleanup = null;
    orphanResolutionPreviewDrafts.delete(row);
    if (hasCurrentOrphanResolutionApproval(row)) return;
    if (row?.orphan_card_resolution_preview?.orphanVisible !== true) return;
    bindOrphanResolutionManualPreview(row);
    if (!prefillOrphanResolutionProposal(row)) {
        return;
    }
    await refreshOrphanResolutionPreview(row);
}

function bindOrphanResolutionManualPreview(row) {
    const container = document.getElementById('detailsContainer');
    if (!container) return;
    const state = orphanResolutionPreviewRequestState(row);
    const refresh = (event) => {
        const preserveExplicitApproval = event.target.id === 'orphanResolutionScope';
        if (!preserveExplicitApproval && !/^edit_(apo|eos)_ora_0[123]_apologistika$/.test(event.target.id)) return;
        if (preserveExplicitApproval && event.type !== 'change') return;
        const signature = JSON.stringify({ workIntervals: orphanWorkIntervalsFromForm(),
            scope: document.getElementById('orphanResolutionScope')?.value || 'ONE_TIME' });
        if (state.signature === signature) return;
        state.signature = signature;
        clearTimeout(state.timer);
        // Invalidate in-flight requests immediately, including during the debounce.
        ++state.version;
        if (!preserveExplicitApproval) showOrphanResolutionPreviewStatus(row,
            'Τα διαστήματα εργασίας άλλαξαν και χρειάζονται νέο έλεγχο. 1. Ολοκληρώστε τις ώρες Από–Έως. 2. Περιμένετε την προεπισκόπηση και εγκρίνετε ρητά, εφόσον είναι σωστή. Δεν αποθηκεύτηκε καμία αλλαγή.',
            'PENDING');
        state.timer = setTimeout(async () => {
            if (state.input !== document.getElementById('edit_apo_ora_01_apologistika')) return;
            await refreshOrphanResolutionPreview(row, { preserveExplicitApproval });
        }, 250);
    };
    container.addEventListener('input', refresh);
    container.addEventListener('change', refresh);
    orphanResolutionPreviewCleanup = () => {
        ++state.version;
        clearTimeout(state.timer);
        container.removeEventListener('input', refresh);
        container.removeEventListener('change', refresh);
    };
}

function prefillOrphanResolutionProposal(row) {
    const proposal = row?.orphan_card_resolution_preview?.proposal;
    if (row?.orphan_card_resolution_preview?.eligible !== true ||
        hasCurrentOrphanResolutionApproval(row) || !proposal) return false;
    const startInput = document.getElementById('edit_apo_ora_01_apologistika');
    const endInput = document.getElementById('edit_eos_ora_01_apologistika');
    if (startInput && !startInput.value) startInput.value = proposal.start || '';
    if (endInput && !endInput.value) endInput.value = proposal.end || '';
    return Boolean(startInput && endInput);
}

function defaultOrphanResolutionReason(unresolvedPairs = []) {
    const missing = unresolvedPairs.map((item) => item?.missingPunch ||
        (item?.orphanType === 'START_ONLY' ? 'END' :
            item?.orphanType === 'END_ONLY' ? 'START' : '')).filter(Boolean);
    if (missing.length === 1) return missing[0] === 'END'
        ? 'Τακτοποίηση ορφανού χτυπήματος εξόδου'
        : 'Τακτοποίηση ορφανού χτυπήματος εισόδου';
    if (missing.length > 1 && missing.every((value) => value === 'END'))
        return 'Τακτοποίηση ορφανών χτυπημάτων εξόδου';
    if (missing.length > 1 && missing.every((value) => value === 'START'))
        return 'Τακτοποίηση ορφανών χτυπημάτων εισόδου';
    if (missing.length > 1) return 'Τακτοποίηση ορφανών χτυπημάτων εισόδου και εξόδου';
    return '';
}


async function loadAuditHistory(recordId) {
    const container = document.getElementById('auditHistoryContainer');

    if (!container) return;

    container.innerHTML = '<div class="text-muted">Φόρτωση...</div>';

    try {
        const response = await fetch(`/api/prodhlomena-oraria/review/${recordId}/audit`, {
            method: 'GET',
            headers: {
                'CSRF-Token': csrfToken
            }
        });

        const payload = await response.json();

        if (!payload.success) {
            container.innerHTML = `
                <div class="text-danger">
                    ${payload.message || 'Αποτυχία φόρτωσης ιστορικού.'}
                </div>
            `;
            return;
        }

        if (!payload.rows || payload.rows.length === 0) {
            container.innerHTML = `
                <div class="text-muted">
                    Δεν υπάρχει ιστορικό αλλαγών.
                </div>
            `;
            return;
        }

        container.innerHTML = payload.rows.map((audit) => renderAuditRow(audit)).join('');

        container.querySelectorAll('.restore-audit-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const auditId = btn.dataset.auditId;
                restoreFromAudit(recordId, auditId);
            });
        });
    } catch (error) {
        console.error(error);

        container.innerHTML = `
            <div class="text-danger">
                ${error.message}
            </div>
        `;
    }
}

function renderAuditRow(audit) {
    const changedAt = audit.changedAt ? new Date(audit.changedAt).toLocaleString('el-GR') : '';

    return `
        <div class="audit-row">
            <div class="audit-row-header">
                <strong>${changedAt}</strong>
                <span>${audit.changedBy || ''}</span>
            </div>

            <div class="audit-reason">
                ${audit.reason || '-'}
            </div>

            <div class="audit-values">
                ${renderAuditValues(audit.oldValues, audit.newValues)}
            </div>

            ${
                userCanReviewEdit()
                    ? `
                        <button
                            type="button"
                            class="btn btn-sm mt-2 restore-audit-btn employment-review-action-btn employment-review-action-warning"
                            data-audit-id="${audit._id}">
                            <i class="bi bi-arrow-counterclockwise"></i>
                            Επαναφορά
                        </button>
                    `
                    : ''
            }
        </div>
    `;
}

const auditFieldLabels = {
    kathgoria_ergasias: 'Δηλωμένη κατηγορία εργασίας',
    repo: 'Δηλωμένο ρεπό',
    apo_ora_01: 'Δηλωμένο Από 1',
    eos_ora_01: 'Δηλωμένο Έως 1',
    apo_ora_02: 'Δηλωμένο Από 2',
    eos_ora_02: 'Δηλωμένο Έως 2',
    apo_ora_03: 'Δηλωμένο Από 3',
    eos_ora_03: 'Δηλωμένο Έως 3',
    ores_ergasias: 'Δηλωμένες ώρες εργασίας',
    cards_apo_ora_01: 'Χτύπημα κάρτας Από 1',
    cards_eos_ora_01: 'Χτύπημα κάρτας Έως 1',
    cards_apo_ora_02: 'Χτύπημα κάρτας Από 2',
    cards_eos_ora_02: 'Χτύπημα κάρτας Έως 2',
    cards_apo_ora_03: 'Χτύπημα κάρτας Από 3',
    cards_eos_ora_03: 'Χτύπημα κάρτας Έως 3',
    cards_ores_ergasias: 'Ώρες εργασίας κάρτας',
    apo_ora_01_apologistika: 'Πραγματική εργασία 1 — Από',
    eos_ora_01_apologistika: 'Πραγματική εργασία 1 — Έως',
    apo_ora_02_apologistika: 'Πραγματική εργασία 2 — Από',
    eos_ora_02_apologistika: 'Πραγματική εργασία 2 — Έως',
    apo_ora_03_apologistika: 'Πραγματική εργασία 3 — Από',
    eos_ora_03_apologistika: 'Πραγματική εργασία 3 — Έως',

    apologistiko_biblio: 'Απολογιστικό βιβλίο',
    ores_ergasias_apologistika: 'Ώρες εργασίας',
    ores_pragmatikhs_ergasias_apologistika: 'Πραγματικές ώρες εργασίας',
    ores_apoysias_apologistika: 'Ώρες απουσίας',
    ores_apoysias_base_apologistika: 'Βασικές ώρες απουσίας',
    hmeres_apoysias_apologistika: 'Ημέρες απουσίας',
    ores_nyxtas_apologistika: 'Ώρες νύχτας',
    ores_argion_prosayxhsh_apologistika: 'Προσαύξηση αργιών',
    ores_argion_ergasia_apologistika: 'Εργασία αργιών',
    ores_prostheths_ergasias_apologistika: 'Πρόσθετη εργασία',
    ores_yperergasias_apologistika: 'Υπερεργασία',
    ores_yperergasias_nyxtas_apologistika: 'Υπερεργασία νύχτας',
    ores_yperergasias_argion_apologistika: 'Υπερεργασία αργίας',
    ores_yperergasias_argion_nyxtas_apologistika: 'Υπερεργασία αργίας και νύχτας',
    ores_nominhs_yperorias_apologistika: 'Νόμιμη υπερωρία',
    ores_nominhs_yperorias_nyxtas_apologistika: 'Νόμιμη υπερωρία νύχτας',
    ores_nominhs_yperorias_argion_apologistika: 'Νόμιμη υπερωρία αργίας',
    ores_nominhs_yperorias_argion_nyxtas_apologistika:
        'Νόμιμη υπερωρία αργίας και νύχτας',
    ores_paranomhs_yperorias_apologistika: 'Παράνομη υπερωρία',
    ores_paranomhs_yperorias_nyxtas_apologistika: 'Παράνομη υπερωρία νύχτας',
    ores_paranomhs_yperorias_argion_apologistika: 'Παράνομη υπερωρία αργίας',
    ores_paranomhs_yperorias_argion_nyxtas_apologistika:
        'Παράνομη υπερωρία αργίας και νύχτας',
    ores_adeias_pistomenes_apologistika: 'Πιστωμένες ώρες άδειας',
    ores_argias_pistomenes_apologistika: 'Πιστωμένες ώρες αργίας',
    compensation_breakdown_apologistika: 'Ανάλυση απολογιστικών προσαυξήσεων',

    repo_apologistika: 'Ρεπό',
    adeia: 'Δηλωμένη άδεια',
    adeia_apologistika: 'Άδεια',
    argia: 'Αργία',
    argia_apologistika: 'Αργία απολογιστικά',
    hr_declared_leave: 'Άδεια δηλωμένη από HR',
    kathgoria_ergasias_apologistika: 'Κατηγορία εργασίας απολογιστικά',
    kathgoria_adeias: 'Δηλωμένη κατηγορία άδειας',
    kathgoria_adeias_apologistika: 'Κατηγορία άδειας',
    astheneia: 'Δηλωμένη ασθένεια',
    astheneia_apologistika: 'Ασθένεια',
    apousia_apologistika: 'Απουσία',
    kyriakes_apologistika: 'Κυριακή',
    egkekrimenh_oroadeia_apologistika: 'Εγκεκριμένη ωριαία άδεια',
    explicit_hourly_leave_hours: 'Ρητές ώρες ωριαίας άδειας',
    egkekrimena_diastimata_oroadeias_apologistika:
        'Εγκεκριμένα διαστήματα ωριαίας άδειας',
    ektakth_oroadeia_apologistika: 'Έκτακτη ωροάδεια',
    ektakta_diastimata_oroadeias_apologistika: 'Διαστήματα έκτακτης ωροάδειας',
    ores_ektakths_oroadeias_apologistika: 'Ώρες έκτακτης ωροάδειας',

    is_locked: 'Κλειδωμένη εγγραφή',
    locked_by: 'Κλείδωμα από',
    locked_at: 'Κλείδωμα στις',
    unlocked_by: 'Ξεκλείδωμα από',
    unlocked_at: 'Ξεκλείδωμα στις',
    orphan_card_resolution: 'Επίλυση ορφανού χτυπήματος',
    automatic_resolution: 'Αυτόματη επίλυση'
};

const hiddenAuditValueFields = new Set([
    'zero_length_card_resolution',
    'hr_daily_actual_work_resolution'
]);

function auditLabel(field) {
    return auditFieldLabels[field] || field;
}

function auditDisplayValue(value, field = '') {
    if (value === true) return 'ΝΑΙ';
    if (value === false) return 'ΟΧΙ';
    if (
        [
            'egkekrimena_diastimata_oroadeias_apologistika',
            'ektakta_diastimata_oroadeias_apologistika'
        ].includes(field) &&
        Array.isArray(value)
    ) {
        const formatMinute = (minute) => {
            const normalized = Number(minute);
            if (!Number.isInteger(normalized) || normalized < 0 || normalized > 1440) {
                return '';
            }
            if (normalized === 1440) return '24:00';
            return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(
                normalized % 60
            ).padStart(2, '0')}`;
        };
        return value
            .map((interval) => {
                const start = formatMinute(interval?.apo_lepto);
                const end = formatMinute(interval?.eos_lepto);
                return start && end ? `${start}–${end}` : '';
            })
            .filter(Boolean)
            .join(', ');
    }
    if (value && typeof value === 'object') return 'Σύνθετα στοιχεία';
    return value ?? '';
}

function renderAuditValues(oldValues = {}, newValues = {}) {
    const fields = Object.keys(newValues || {})
        .filter((field) => !hiddenAuditValueFields.has(field));

    if (fields.length === 0) {
        return '<div class="text-muted">Δεν υπάρχουν επιμέρους αλλαγές.</div>';
    }

    return `
        <table class="table table-sm table-bordered mb-0">
            <thead>
                <tr>
                    <th>Πεδίο</th>
                    <th>Πριν</th>
                    <th>Μετά</th>
                </tr>
            </thead>
            <tbody>
                ${fields
                    .map(
                        (field) => `
                            <tr>
                                <td>${escapeHtml(auditLabel(field))}</td>
                                <td>${escapeHtml(auditDisplayValue(oldValues?.[field], field))}</td>
                                <td>${escapeHtml(auditDisplayValue(newValues?.[field], field))}</td>
                            </tr>
                        `
                    )
                    .join('')}
            </tbody>
        </table>
    `;
}

async function restoreFromAudit(recordId, auditId) {
    try {
        const result = await employmentReviewSwal({
            icon: 'warning',
            title: 'Επαναφορά εγγραφής',
            text: 'Θέλετε σίγουρα να επαναφέρετε τις προηγούμενες τιμές;',
            showCancelButton: true,
            confirmButtonText: 'Ναι, επαναφορά',
            cancelButtonText: 'Ακύρωση',
            reverseButtons: true
        });

        if (!result.isConfirmed) {
            return;
        }

        const response = await fetchEmploymentReviewWrite(
            `/api/prodhlomena-oraria/review/${recordId}/restore/${auditId}`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'CSRF-Token': csrfToken
                }
            }
        );

        const payload = await response.json();

        if (!payload.success) {
            employmentReviewSwal({
                icon: 'error',
                title: 'Σφάλμα',
                text: payload.message || 'Αποτυχία επαναφοράς.'
            });

            return;
        }

        employmentReviewSwal({
            icon: 'success',
            title: 'Επιτυχία',
            text: payload.message || 'Η επαναφορά ολοκληρώθηκε.'
        });

        const modalElement = document.getElementById('detailsModal');
        const modalInstance = bootstrap.Modal.getInstance(modalElement);

        modalInstance?.hide();

        await loadResults();
    } catch (error) {
        console.error(error);

        employmentReviewSwal({
            icon: 'error',
            title: 'Σφάλμα',
            text: error.message
        });
    }
}

function validateReviewSave(updates) {
    const errors = [];

    const timeFields = [
        ['apo_ora_01_apologistika', 'eos_ora_01_apologistika'],
        ['apo_ora_02_apologistika', 'eos_ora_02_apologistika'],
        ['apo_ora_03_apologistika', 'eos_ora_03_apologistika']
    ];

    timeFields.forEach(([apoField, eosField], index) => {
        const apo = updates[apoField];
        const eos = updates[eosField];

        if ((apo && !eos) || (!apo && eos)) {
            errors.push(`Σειρά ${index + 1}: πρέπει να συμπληρωθούν και Από και Έως.`);
        }
    });

    document.querySelectorAll('.apologistika-number-field').forEach((input) => {
        const value = Number(input.value || 0);

        if (Number.isNaN(value)) {
            errors.push(
                `Το πεδίο "${input.closest('.col-md-3')?.querySelector('label')?.textContent?.trim()}" δεν είναι αριθμός.`
            );
        }

        if (value < 0) {
            errors.push(
                `Το πεδίο "${input.closest('.col-md-3')?.querySelector('label')?.textContent?.trim()}" δεν μπορεί να είναι αρνητικό.`
            );
        }
    });

    if (updates.adeia_apologistika === true && !updates.kathgoria_adeias_apologistika) {
        errors.push('Όταν υπάρχει Άδεια, πρέπει να συμπληρωθεί Κατηγορία άδειας απολογιστικά.');
    }

    if (
        updates.adeia_apologistika === true &&
        updates.kathgoria_adeias_apologistika === 'POSSIBLE_LEAVE'
    ) {
        errors.push(
            'Η ΠΙΘΑΝΗ ΑΔΕΙΑ δεν αποτελεί επιβεβαιωμένη άδεια. Επιλέξτε πραγματική κατηγορία άδειας.'
        );
    }

    if (updates.repo_apologistika === true && updates.adeia_apologistika === true) {
        errors.push('Δεν μπορεί να είναι ταυτόχρονα Ρεπό και Άδεια.');
    }

    const finalDecisions = [
        ['Ρεπό', updates.repo_apologistika],
        ['Άδεια', updates.adeia_apologistika],
        ['Ασθένεια', updates.astheneia_apologistika],
        ['Απουσία', updates.apousia_apologistika]
    ].filter(([, enabled]) => enabled === true).map(([label]) => label);
    if (finalDecisions.length > 1) {
        errors.push(`Η ημέρα δεν μπορεί να χαρακτηριστεί ταυτόχρονα ως ${finalDecisions.join(', ')}.`);
    }

    return errors;
}

function minuteToReviewTime(value) {
    const minute = Number(value);
    if (!Number.isInteger(minute) || minute < 0 || minute > 1439) return '';
    return `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function reviewTimeToMinute(value) {
    const match = /^(?:[01]\d|2[0-3]):[0-5]\d$/.exec(String(value || ''));
    if (!match) return null;
    const parts = String(value).split(':').map(Number);
    return parts[0] * 60 + parts[1];
}

function canStartManualDailyActualWorkResolution(row = {}) {
    const declaredWorkingInterval = [1, 2, 3].some((number) => {
        const pair = String(number).padStart(2, '0');
        const start = reviewTimeToMinute(row[`apo_ora_${pair}`]);
        const end = reviewTimeToMinute(row[`eos_ora_${pair}`]);
        return Number.isInteger(start) && Number.isInteger(end) && start !== end;
    });
    const unresolvedOrphan = row?.orphan_card_resolution_preview?.orphanVisible === true &&
        !hasCurrentOrphanResolutionApproval(row);
    const zeroLength = [1, 2, 3].some((number) => {
        const pair = String(number).padStart(2, '0');
        const start = String(row[`cards_apo_ora_${pair}`] || '').trim();
        return start && start === String(row[`cards_eos_ora_${pair}`] || '').trim();
    });
    const periodWritable = Boolean(row.interim_evidence) || typeof currentEmploymentPeriodControl === 'undefined' ||
        currentEmploymentPeriodControl?.allowed_actions?.manual_edit === true;
    const currentDate = typeof isCurrentPeriodReviewDate !== 'function' ||
        isCurrentPeriodReviewDate(row);
    return periodWritable && currentDate && declaredWorkingInterval && row.is_locked !== true &&
        row?.suspicious_short_card_interval?.suspicious !== true && !unresolvedOrphan &&
        !zeroLength && row?.hr_daily_actual_work_resolution?.status !== 'HR_APPROVED' &&
        row.egkekrimenh_oroadeia_apologistika !== true && row.adeia_apologistika !== true &&
        row.astheneia_apologistika !== true && row.adeia !== true && row.astheneia !== true &&
        row.hr_declared_leave !== true && row.repo !== true && row.argia !== true &&
        !['ΑΝ', 'ΜΕ'].includes(String(row.kathgoria_ergasias || '').trim());
}

function renderManualDailyActualWorkResolutionAction(row = {}, active = false) {
    if (active || !canStartManualDailyActualWorkResolution(row)) return '';
    return `<div class="review-modal-section" id="manualDailyActualWorkResolutionAction">
        <div class="review-modal-section-title">Πραγματική εργασία και έκτακτη ωροάδεια</div>
        <div class="small mb-2">Προαιρετική ενέργεια όταν η πραγματική ημέρα περιλαμβάνει εργασία και έκτακτη ωροάδεια.</div>
        <button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" id="startManualDailyResolutionBtn">Εργασία / έκτακτη ωροάδεια</button>
    </div>`;
}

function renderDailyActualWorkResolutionSection(row = {}, visible = false) {
    const approved = row.hr_daily_actual_work_resolution?.status === 'HR_APPROVED';
    if (!visible && !approved) return '';
    const segments = row.ektakta_diastimata_oroadeias_apologistika || [];
    const leaveDisabled = approved || row.ektakth_oroadeia_apologistika !== true;
    return `<div id="dailyActualWorkResolutionSection" class="review-modal-section">
        <div class="review-modal-section-title">${approved ? 'Εγκεκριμένη ημερήσια επίλυση' :
            row?.suspicious_short_card_interval?.suspicious === true
                ? 'ΥΠΟΠΤΑ ΜΙΚΡΟ ΔΙΑΣΤΗΜΑ ΚΑΡΤΑΣ' : 'Επίλυση πραγματικής ημέρας'}</div>
        <div class="small mb-2">Τα αρχικά χτυπήματα κάρτας εμφανίζονται μόνο για έλεγχο και δεν μεταβάλλονται.</div>
        <div class="d-flex gap-2 mb-2"><button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" id="dailyAddWorkInterval" ${approved ? 'disabled' : ''}>Προσθήκη διαστήματος εργασίας</button><button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary" id="dailyRemoveWorkInterval" ${approved ? 'disabled' : ''}>Αφαίρεση τελευταίου διαστήματος εργασίας</button></div>
        <div class="form-check mb-2"><input class="form-check-input" type="checkbox" id="dailyEmergencyLeaveEnabled" ${row.ektakth_oroadeia_apologistika ? 'checked' : ''} ${approved ? 'disabled' : ''}><label class="form-check-label" for="dailyEmergencyLeaveEnabled">Έκτακτη ωροάδεια</label></div>
        <div class="row g-2">${[0, 1, 2].map((index) => `<div class="col-md-4"><label class="form-label">Ωροάδεια ${index + 1}</label><div class="input-group"><input type="time" step="60" class="form-control daily-leave-start" value="${escapeHtml(minuteToReviewTime(segments[index]?.apo_lepto))}" ${leaveDisabled ? 'disabled' : ''}><input type="time" step="60" class="form-control daily-leave-end" value="${escapeHtml(minuteToReviewTime(segments[index]?.eos_lepto))}" ${leaveDisabled ? 'disabled' : ''}></div></div>`).join('')}</div>
        <div class="d-flex gap-2 mt-2"><button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-primary" id="dailyAddLeaveInterval" ${leaveDisabled ? 'disabled' : ''}>Προσθήκη διαστήματος ωροάδειας</button><button type="button" class="btn btn-sm employment-review-action-btn employment-review-action-secondary" id="dailyRemoveLeaveInterval" ${leaveDisabled ? 'disabled' : ''}>Αφαίρεση τελευταίου διαστήματος ωροάδειας</button></div>
        <div class="small mt-2"><strong>Κατηγορία άδειας:</strong> επιλέγεται από το αντίστοιχο πεδίο «Κατηγορία άδειας απολογιστικά» παρακάτω.</div>
        <button type="button" class="btn btn-sm mt-2 employment-review-action-btn ${row?.suspicious_short_card_interval?.suspicious === true ? 'employment-review-action-success' : 'employment-review-action-secondary'}" id="dailyUseRawCards" ${approved ? 'disabled' : ''}>${row?.suspicious_short_card_interval?.suspicious === true ? 'Η κάρτα είναι σωστή' : 'Χρήση αρχικών χτυπημάτων κάρτας'}</button>
        ${approved ? '<button type="button" class="btn employment-review-action-btn employment-review-action-warning mt-2" id="dailyResolutionRevisionBtn">Διόρθωση εγκεκριμένης ημερήσιας επίλυσης</button>' : ''}
        <div id="dailyResolutionSummary" class="alert alert-light border mt-2 mb-0"></div>
    </div>`;
}

function dailyEmergencyLeaveValidationError(code, title, paragraphs, steps) {
    const error = new Error(paragraphs.join(' '));
    error.code = code;
    error.userPresentation = {
        title,
        html: employmentReviewErrorHtml({ paragraphs, steps, referenceCode: code }),
        referenceCode: code,
        nothingSaved: true
    };
    return error;
}

function validateDailyEmergencyLeaveInputs() {
    const enabled = document.getElementById('dailyEmergencyLeaveEnabled')?.checked === true;
    if (!enabled) return { intervals: [], leaveCategory: '' };

    const starts = [...document.querySelectorAll('.daily-leave-start')];
    const ends = [...document.querySelectorAll('.daily-leave-end')];
    const intervals = [];
    for (let index = 0; index < Math.max(starts.length, ends.length); index += 1) {
        const startValue = String(starts[index]?.value || '').trim();
        const endValue = String(ends[index]?.value || '').trim();
        const intervalNumber = index + 1;
        if (!startValue && !endValue) continue;
        if (startValue && !endValue) {
            throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_END_REQUIRED',
                'Η ωροάδεια δεν είναι πλήρης', [
                    `Στην Ωροάδεια ${intervalNumber} έχετε συμπληρώσει ώρα Από (${startValue}), αλλά δεν έχετε συμπληρώσει ώρα Έως.`
                ], [`Συμπληρώστε την ώρα Έως στην Ωροάδεια ${intervalNumber}.`,
                    'Αν δεν χρειάζεστε αυτό το διάστημα, αδειάστε και τα δύο πεδία.',
                    'Πατήστε ξανά «Αποθήκευση».']);
        }
        if (!startValue && endValue) {
            throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_START_REQUIRED',
                'Η ωροάδεια δεν είναι πλήρης', [
                    `Στην Ωροάδεια ${intervalNumber} έχετε συμπληρώσει ώρα Έως (${endValue}), αλλά δεν έχετε συμπληρώσει ώρα Από.`
                ], [`Συμπληρώστε την ώρα Από στην Ωροάδεια ${intervalNumber}.`,
                    'Αν δεν χρειάζεστε αυτό το διάστημα, αδειάστε και τα δύο πεδία.',
                    'Πατήστε ξανά «Αποθήκευση».']);
        }

        const startMinute = reviewTimeToMinute(startValue);
        const endMinute = reviewTimeToMinute(endValue);
        if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)) {
            throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_TIME_INVALID',
                'Η ώρα της ωροάδειας δεν είναι έγκυρη', [
                    `Η Ωροάδεια ${intervalNumber} έχει Από: ${startValue || 'κενό'} και Έως: ${endValue || 'κενό'}.`,
                    'Οι ώρες πρέπει να είναι από 00:00 έως 23:59. Η τιμή 24:00 δεν επιτρέπεται.'
                ], ['Διορθώστε την ώρα Από ή την ώρα Έως.',
                    'Πατήστε ξανά «Αποθήκευση».']);
        }
        if (startMinute >= endMinute) {
            throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_ORDER_INVALID',
                'Η ώρα Έως πρέπει να είναι μετά από την ώρα Από', [
                    `Ωροάδεια ${intervalNumber}: Από: ${startValue} · Έως: ${endValue}.`,
                    'Το διάστημα πρέπει να ξεκινά νωρίτερα και να τελειώνει αργότερα.'
                ], ['Διορθώστε μία από τις δύο ώρες.',
                    'Πατήστε ξανά «Αποθήκευση».']);
        }
        intervals.push(Object.freeze({ apo_lepto: startMinute, eos_lepto: endMinute }));
    }

    if (!intervals.length) {
        throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_INTERVAL_REQUIRED',
            'Δεν έχει συμπληρωθεί διάστημα ωροάδειας', [
                'Έχετε επιλέξει «Έκτακτη ωροάδεια», αλλά δεν έχετε συμπληρώσει πλήρες διάστημα Από–Έως.'
            ], ['Συμπληρώστε την ώρα Από και την ώρα Έως σε μία Ωροάδεια.',
                'Αν δεν υπάρχει έκτακτη ωροάδεια, αποεπιλέξτε το αντίστοιχο πλαίσιο.',
                'Πατήστε ξανά «Αποθήκευση».']);
    }

    const leaveCategory = String(document.getElementById(
        'edit_kathgoria_adeias_apologistika_hidden')?.value || '').trim();
    if (!leaveCategory) {
        const intervalText = intervals.map((interval) =>
            `${minuteToReviewTime(interval.apo_lepto)}–${minuteToReviewTime(interval.eos_lepto)}`)
            .join(', ');
        throw dailyEmergencyLeaveValidationError('HR_DAILY_LEAVE_CATEGORY_REQUIRED',
            'Δεν έχει επιλεγεί κατηγορία άδειας', [
                `Έχετε δηλώσει έκτακτη ωροάδεια ${intervalText}, αλλά δεν έχετε επιλέξει κατηγορία άδειας.`
            ], ['Επιλέξτε κατηγορία από το πεδίο «Κατηγορία άδειας απολογιστικά».',
                'Πατήστε ξανά «Αποθήκευση».']);
    }
    return { intervals, leaveCategory };
}

function buildFrozenDailyActualWorkCommand(row, reviseApproved = false) {
    const work_intervals = [1, 2, 3].map((pairNumber) => ({ pairNumber,
        start: document.getElementById(`edit_apo_ora_0${pairNumber}_apologistika`)?.value || '',
        end: document.getElementById(`edit_eos_ora_0${pairNumber}_apologistika`)?.value || ''
    })).filter((item) => item.start || item.end).map(Object.freeze);
    const emergencyLeave = validateDailyEmergencyLeaveInputs();
    return Object.freeze({ approve: true, ...(reviseApproved ? { revise_approved: true } : {}),
        source_case: row.suspicious_short_card_interval?.suspicious
            ? 'SUSPICIOUS_SHORT_CARD_INTERVAL' : 'HR_CORRECTED_ACTUAL_DAY',
        work_intervals: Object.freeze(work_intervals),
        emergency_hourly_leave_intervals: Object.freeze(emergencyLeave.intervals),
        leave_category: emergencyLeave.leaveCategory });
}

function dailyResolutionSummary(command = {}, row = {}) {
    const duration = (interval) => Math.max(0,
        reviewTimeToMinute(interval.end) - reviewTimeToMinute(interval.start));
    const work = command.work_intervals.reduce((sum, interval) => sum + duration(interval), 0);
    const leave = command.emergency_hourly_leave_intervals.reduce((sum, interval) =>
        sum + Math.max(0, interval.eos_lepto - interval.apo_lepto), 0);
    const declaredIntervals = [1, 2, 3].flatMap((number) => {
        const pair = String(number).padStart(2, '0');
        const start = reviewTimeToMinute(row[`apo_ora_${pair}`]);
        let end = reviewTimeToMinute(row[`eos_ora_${pair}`]);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start === end) return [];
        if (end < start) end += 1440;
        return [{ start, end }];
    });
    const declaredFromIntervals = declaredIntervals.reduce((sum, interval) =>
        sum + interval.end - interval.start, 0);
    const declared = declaredFromIntervals || Number(row.ores_ergasias || 0) * 60;
    const workInsideDeclared = declaredIntervals.length ? command.work_intervals.reduce(
        (sum, interval) => {
            const start = reviewTimeToMinute(interval.start);
            const end = reviewTimeToMinute(interval.end);
            return sum + declaredIntervals.reduce((inside, declaredInterval) => inside +
                Math.max(0, Math.min(end, declaredInterval.end) -
                    Math.max(start, declaredInterval.start)), 0);
        }, 0) : work;
    return { work, leave, covered: work + leave,
        absence: Math.max(0, declared - workInsideDeclared - leave), declared };
}

function renderDailyResolutionSummary(command, row) {
    const value = dailyResolutionSummary(command, row);
    return `Προσωρινή εκτίμηση πριν από τον διακομιστικό έλεγχο διαλείμματος: πραγματική εργασία ${value.work} λεπτά · έκτακτη ωροάδεια ${value.leave} λεπτά · σύνολο ${value.covered} λεπτά · απουσία ${value.absence} λεπτά · προδηλωμένο ${value.declared} λεπτά`;
}

function buildDailyResolutionConfirmationHtml(command, preview = {}) {
    const work = (preview.normalizedWorkIntervals || command.work_intervals)
        .map(item => `${item.start}–${item.end}`).join(', ') || '-';
    const leave = (preview.emergencyLeaveIntervals || command.emergency_hourly_leave_intervals).map(item =>
        `${minuteToReviewTime(item.apo_lepto)}–${minuteToReviewTime(item.eos_lepto)}`).join(', ') || '-';
    const breakText = preview.breakResolution?.removedMinutes > 0
        ? ` · Αφαιρούμενο διάλειμμα: ${preview.breakResolution.removedMinutes} λεπτά`
        : '';
    return `<div><strong>Πραγματικά διαστήματα:</strong> ${escapeHtml(work)}</div><div><strong>Έκτακτη ωροάδεια:</strong> ${escapeHtml(leave)}</div><div class="mt-2"><strong>Κανονικοποιημένο αποτέλεσμα διακομιστή:</strong> καθαρή πραγματική εργασία ${escapeHtml(preview.netWorkMinutes)} λεπτά · έκτακτη ωροάδεια ${escapeHtml(preview.emergencyLeaveMinutes)} λεπτά · συμβατικά καλυμμένα ${escapeHtml(preview.contractualCoveredMinutes)} λεπτά · απουσία ${escapeHtml(preview.absenceMinutes)} λεπτά${escapeHtml(breakText)}</div>`;
}

async function requestFrozenDailyResolutionPreview(row, command, reason) {
    const response = await fetch(`/api/prodhlomena-oraria/review/${row._id}/daily-actual-work-resolution/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
        body: JSON.stringify({ daily_actual_work_resolution: command, reason, interim_evidence: row.interim_evidence })
    });
    const payload = await response.json();
    if (!response.ok || !payload.success) {
        const error = new Error(payload.message ||
            'Δεν ολοκληρώθηκε ο ακριβής έλεγχος της ημέρας.');
        error.code = payload.code || 'HR_DAILY_PREVIEW_FAILED';
        error.payload = payload;
        throw error;
    }
    if (!/^[a-f0-9]{64}$/.test(String(payload.preview?.previewFingerprint || ''))) {
        const error = new Error(
            'Δεν ολοκληρώθηκε ο ακριβής έλεγχος που απαιτείται πριν από την αποθήκευση.');
        error.code = 'HR_DAILY_PREVIEW_REQUIRED';
        error.payload = { code: error.code, message: error.message };
        throw error;
    }
    return payload.preview;
}

async function confirmFrozenDailyResolution(command, preview) {
    const result = await employmentReviewSwal({ icon: 'warning', title: 'Ακριβής επιβεβαίωση ημέρας',
        html: buildDailyResolutionConfirmationHtml(command, preview),
        showCancelButton: true, confirmButtonText: 'Επιβεβαίωση ακριβών τιμών', cancelButtonText: 'Ακύρωση' });
    return result.isConfirmed === true;
}

function interimWeeklyReviewInput(row) {
    return { ypokatasthma: row.ypokatasthma, employee_kodikos: row.kodikos,
        week_start: naturalWeekScopeForRow(row, row.interim_evidence.from, row.interim_evidence.through)?.week_start,
        interim_row_id: row._id,
        interim_day: row.interim_evidence.day, interim_week: row.interim_evidence.week };
}

async function transferInterimRepo(row, modal) {
    const input = interimWeeklyReviewInput(row);
    const request = async body => {
        const response = await fetchEmploymentReviewWrite('/api/prodhlomena-oraria/review/interim-repo-transfer', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
            body: JSON.stringify({ ...input, ...body })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message);
        return result;
    };
    try {
        const preview = await request({});
        const approval = await employmentReviewSwal({ title: 'Μεταφορά ΡΕΠΟ',
            text: `Από ${formatStage1DateKey(preview.source)} σε ${formatStage1DateKey(preview.target)}.`,
            input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
            confirmButtonText: 'Έγκριση και μεταφορά', cancelButtonText: 'Ακύρωση',
            inputValidator: value => value.trim() ? undefined : 'Συμπληρώστε την αιτιολογία.' });
        if (!approval.isConfirmed) return;
        await request({ approve: true, reason: approval.value, fingerprint: preview.fingerprint,
            request_id: crypto.randomUUID() });
        modal.hide();
        await recalculateInterimReview();
    } catch (error) {
        await employmentReviewSwal({ icon: 'warning', title: 'Μεταφορά ΡΕΠΟ', text: error.message });
    }
}

function showDetailsModal(row, { orphanResolution = false,
    zeroLengthResolution = false, dailyActualWorkResolution = false } = {}) {
    if (row.employment_loan_received === true) return;
    if (!isCurrentPeriodReviewDate(row)) {
        return employmentReviewSwal({ icon: 'info', title: 'Πληροφοριακή ημέρα άλλης περιόδου',
            text: 'Η ημέρα ανήκει μόνο στο εβδομαδιαίο πλαίσιο ανάγνωσης. Δεν επιτρέπεται μεταβολή από την ενεργή περίοδο.' });
    }
    const readOnly = employmentReviewSearchLoading || !employmentReviewResultsMatchFilters() ||
        row.interim_read_only === true || row.authoritative_read_only === true ||
        currentEmploymentPeriodControl?.pending_result_certification === true;
    const detailSearchFilters = loadedEmploymentReviewFilters;
    let interimRequestId;
    const maySaveInterim = !row.interim_review || (row.interim_evidence && row.is_locked !== true);
    const weeklyInterimActions = !readOnly && row.interim_evidence && row.interim_week_status === 'COMPLETE';
    const reusableOrphanReason = row?.orphan_card_resolution_preview
        ?.automaticReusableApplied === true
        ? String(row.orphan_card_resolution_preview.reusableDecisionReason || '') : '';
    const approvedZeroLength = row?.zero_length_card_resolution?.status === 'HR_APPROVED' &&
        zeroLengthCardPairs(row).length > 0;
    let zeroLengthRevisionActive = false;
    let dailyResolutionRevisionActive = false;
    const approvedDailyResolution = row?.hr_daily_actual_work_resolution?.status === 'HR_APPROVED';
    const initialReason = approvedZeroLength || approvedDailyResolution ? '' : reusableOrphanReason || (zeroLengthResolution === true
        ? 'Επίλυση πραγματικής απασχόλησης λόγω αποτυχίας διαβίβασης ψηφιακής κάρτας'
        : dailyActualWorkResolution === true
        ? row?.suspicious_short_card_interval?.suspicious === true
            ? 'Έλεγχος πραγματικής ημέρας λόγω ύποπτα μικρού διαστήματος κάρτας'
            : 'Επίλυση πραγματικής ημέρας με εργασία και έκτακτη ωροάδεια'
        : orphanResolution === true
        ? defaultOrphanResolutionReason(
            row?.orphan_card_resolution_preview?.unresolvedPairs || [])
        : '');
    const html = `
    <div class="container-fluid">

        <div class="review-modal-section">
            <div class="review-modal-section-title">Στοιχεία Εγγραφής</div>

            <span class="review-badge">${formatDate(row.hmeromhnia)}</span>
            <span class="review-badge">Παράρτημα: ${row.ypokatasthma || ''}</span>
            <span class="review-badge">Κωδικός: ${row.kodikos || ''}</span>
            <span class="review-badge">${row.eponymo || ''} ${row.onoma || ''}</span>
            ${hasAdeiaSuggestion(row) ? '<span class="review-adeia-badge">⚠ Προτείνεται έλεγχος άδειας</span>' : ''}
        </div>

        ${row.interim_decision_needs_review ? '<p class="alert alert-warning">Τα στοιχεία της ημέρας άλλαξαν. Ανοίξτε ξανά την απόφαση για έλεγχο και νέα έγκριση.</p>' : ''}
        ${row.interim_review && row.interim_week_status !== 'COMPLETE' ? '<p class="small">Οι ενέργειες ΡΕΠΟ για αυτή την εβδομάδα είναι σε αναμονή ώσπου να υπολογιστούν και οι επτά ημέρες.</p>' : ''}
        <div class="review-modal-grid-3">

            <div class="review-modal-section program-section">
                <div class="review-modal-section-title">Προδηλωμένο Ωράριο</div>
                ${renderReadOnlyTimeRows(row, 'apo_ora', 'eos_ora')}
            </div>

            <div class="review-modal-section cards-section">
                <div class="review-modal-section-title">Κάρτες</div>
                ${renderReadOnlyTimeRows(row, 'cards_apo_ora', 'cards_eos_ora')}
            </div>

            <div class="review-modal-section apologistiko-section">
                <div class="review-modal-section-title">${readOnly ? 'Απολογιστικό' : 'Απολογιστικό προς Διόρθωση'}</div>
                ${renderEditableApologistikaRows(row)}
            </div>

        </div>

        ${readOnly ? '' : renderOrphanCardResolutionSection(row)}
        ${readOnly ? '' : renderZeroLengthCardResolutionSection(row)}
        ${readOnly ? '' : renderDailyActualWorkResolutionSection(row, dailyActualWorkResolution)}
        ${readOnly ? '' : renderManualDailyActualWorkResolutionAction(row, dailyActualWorkResolution)}

        <div class="review-modal-section">
            <div class="review-modal-section-title">Ενδείξεις</div>

            <span class="review-badge">Απολογιστικό: ${row.apologistiko_biblio ? 'ΝΑΙ' : 'ΟΧΙ'}</span>
            <span class="review-badge">Προδηλωμένο Ρεπό: ${row.repo ? 'ΝΑΙ' : 'ΟΧΙ'}</span>
            <span class="review-badge">Αργία: ${row.argia ? 'ΝΑΙ' : 'ΟΧΙ'}</span>
            <span class="review-badge">Κυριακή: ${row.kyriakes_apologistika ? 'ΝΑΙ' : 'ΟΧΙ'}</span>
        </div>

        ${renderScenarioDetailsSection(row)}

        <div class="review-modal-section">
            <div class="review-modal-section-title">
                Απολογιστικά Πεδία
                ${hasAdeiaSuggestion(row) ? '<span class="review-adeia-badge">Προτείνεται έλεγχος άδειας</span>' : ''}
            </div>
            ${renderApologistikaFields(row)}
        </div>

        ${readOnly ? '' : `<div class="review-modal-section">
            <div class="review-modal-section-title">Αιτιολογία Αλλαγής</div>

            <textarea id="edit_reason" class="form-control employment-review-reason-textarea" rows="4"
                ${reusableOrphanReason ? 'readonly' : ''} ${approvedZeroLength || approvedDailyResolution ? 'disabled' : ''}>${escapeHtml(initialReason)}</textarea>

            <div class="d-flex flex-wrap gap-2 mt-3">
                ${weeklyInterimActions ? `
                    <button type="button" class="btn employment-review-action-btn employment-review-action-secondary" id="interimCanonicalDecisionBtn">Εβδομαδιαία απόφαση</button>
                    <button type="button" class="btn employment-review-action-btn employment-review-action-secondary" id="interimRepoTransferBtn">Μεταφορά ΡΕΠΟ</button>
                ` : ''}
                ${row.interim_can_undo_repo ? '<button type="button" class="btn employment-review-action-btn employment-review-action-warning" id="interimRepoUndoBtn">Αναίρεση ΡΕΠΟ</button>' : ''}
                ${
                    userCanReviewEdit() && (maySaveInterim || (!row.interim_decision_needs_review &&
                        (approvedZeroLength || approvedDailyResolution)))
                        ? `
                            <button class="btn employment-review-action-btn employment-review-action-success ${approvedZeroLength || approvedDailyResolution ? 'd-none' : ''}" id="saveRecordBtn">
                                <i class="bi bi-save"></i> Αποθήκευση
                            </button>
                        `
                        : ''
                }

                ${
                    row.is_locked && userCanReviewEdit() &&
                        ((!approvedZeroLength && !approvedDailyResolution) || row.interim_decision_needs_review)
                        ? `
                            <button class="btn employment-review-action-btn employment-review-action-warning" id="unlockRecordBtn">
                                <i class="bi bi-unlock"></i> Ξεκλείδωμα
                            </button>
                        `
                        : ''
                }
            </div>
        </div>`}

        <div class="review-modal-section">
            <div class="review-modal-section-title">Ιστορικό Αλλαγών</div>

            <button class="btn btn-sm mb-2" id="loadAuditBtn">
                Φόρτωση ιστορικού
            </button>

            <div id="auditHistoryContainer">
                <div class="text-muted">
                    Πατήστε «Φόρτωση ιστορικού» για να εμφανιστούν οι αλλαγές.
                </div>
            </div>
        </div>
    </div>
    `;

    const details = document.getElementById('detailsContainer');
    details.innerHTML = html;
    if (readOnly) {
        details.querySelectorAll('input, select, textarea').forEach(input => { input.disabled = true; });
        details.querySelector('#fillScenarioProposedUpdatesBtn')?.remove();
    }
    if (row.interim_review && row.interim_week_status !== 'COMPLETE') {
        const repo = document.getElementById('edit_repo_apologistika');
        if (repo) repo.disabled = true;
    }

    const modal = new bootstrap.Modal(document.getElementById('detailsModal'));
    const lockBadge = document.getElementById('detailsLockBadge');

    if (lockBadge) {
        lockBadge.classList.toggle('d-none', !row.is_locked);
    }

    modal.show();
    document.getElementById('loadAuditBtn')?.addEventListener('click', () => loadAuditHistory(row._id));

    document.getElementById('interimCanonicalDecisionBtn')?.addEventListener('click', () => {
        document.getElementById('detailsModal').addEventListener('hidden.bs.modal',
            () => openCanonicalDecisionPanel(interimWeeklyReviewInput(row)), { once: true });
        modal.hide();
    });
    document.getElementById('interimRepoTransferBtn')?.addEventListener('click', () => transferInterimRepo(row, modal));

    document.getElementById('loadReviewScenarioButton')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const container = document.getElementById('reviewScenarioDetails');
        const feedback = document.getElementById('reviewScenarioFeedback');
        button.disabled = true;
        try {
            const date = stage1DateKey(row.hmeromhnia);
            const rows = await fetchScenarioClassifications(new URLSearchParams({
                apo_hmeromhnia: date, eos_hmeromhnia: date,
                ypokatasthma: row.ypokatasthma, kodikos: row.kodikos
            }));
            if (!container?.isConnected) return;
            attachScenarioClassifications([row], buildScenarioClassificationsMap(rows));
            if (row.scenarioDecision) {
                container.outerHTML = renderScenarioDetailsSection(row);
                if (readOnly) details.querySelector('#fillScenarioProposedUpdatesBtn')?.remove();
            }
            else feedback.textContent = 'Δεν βρέθηκε ταξινόμηση για την ημέρα. Δεν αποθηκεύτηκε καμία αλλαγή.';
        } catch (error) {
            if (feedback?.isConnected) feedback.textContent = error.message;
        } finally { if (button.isConnected) button.disabled = false; }
    });

    if (readOnly) return;

    document.getElementById('startManualDailyResolutionBtn')?.addEventListener('click', () => {
        modal.hide();
        setTimeout(() => showDetailsModal(row, { dailyActualWorkResolution: true }), 150);
    });

    // initModalKathgoriaAdeiasTomSelect();
    setTimeout(() => {
        initModalKathgoriaAdeiasTomSelect(row);
    }, 100);
    initModalMoveByEnter();
    initializeOrphanResolutionPreview(row);

    if (approvedZeroLength) {
        document.querySelectorAll('#detailsContainer .modal-edit-field, ' +
            '#detailsContainer .apologistika-number-field, ' +
            '#detailsContainer .apologistika-checkbox-field').forEach((input) => {
            input.disabled = true;
        });
        document.getElementById('edit_kathgoria_adeias_apologistika')
            ?.tomselect?.disable?.();
    }
    if (approvedDailyResolution) {
        document.querySelectorAll('#detailsContainer .modal-edit-field, ' +
            '#detailsContainer .apologistika-number-field, ' +
            '#detailsContainer .apologistika-checkbox-field').forEach((input) => {
            input.disabled = true;
        });
    }
    if (dailyActualWorkResolution && !approvedDailyResolution) {
        document.querySelectorAll('#detailsContainer .apologistika-number-field, ' +
            '#detailsContainer .apologistika-checkbox-field').forEach((input) => {
            input.disabled = true;
        });
    }

    const refreshDailyResolutionSummary = () => {
        if (!document.getElementById('dailyResolutionSummary')) return;
        try {
            const command = buildFrozenDailyActualWorkCommand(row, dailyResolutionRevisionActive);
            document.getElementById('dailyResolutionSummary').textContent =
                renderDailyResolutionSummary(command, row);
        } catch (_) {}
    };
    document.querySelectorAll('#dailyActualWorkResolutionSection input').forEach((input) =>
        input.addEventListener('input', refreshDailyResolutionSummary));
    document.getElementById('dailyEmergencyLeaveEnabled')?.addEventListener('change', (event) => {
        document.querySelectorAll('.daily-leave-start, .daily-leave-end')
            .forEach((input) => { input.disabled = event.target.checked !== true; });
        ['dailyAddLeaveInterval', 'dailyRemoveLeaveInterval'].forEach((id) => {
            const button = document.getElementById(id);
            if (button) button.disabled = event.target.checked !== true;
        });
        const categorySelect = document.getElementById('edit_kathgoria_adeias_apologistika');
        if (event.target.checked === true) categorySelect?.tomselect?.enable?.();
        else categorySelect?.tomselect?.disable?.();
        refreshDailyResolutionSummary();
    });
    document.getElementById('dailyAddWorkInterval')?.addEventListener('click', () => {
        const empty = [1, 2, 3].find((number) =>
            !document.getElementById(`edit_apo_ora_0${number}_apologistika`)?.value &&
            !document.getElementById(`edit_eos_ora_0${number}_apologistika`)?.value);
        document.getElementById(`edit_apo_ora_0${empty || 3}_apologistika`)?.focus();
    });
    document.getElementById('dailyRemoveWorkInterval')?.addEventListener('click', () => {
        const number = [3, 2, 1].find((candidate) =>
            document.getElementById(`edit_apo_ora_0${candidate}_apologistika`)?.value ||
            document.getElementById(`edit_eos_ora_0${candidate}_apologistika`)?.value);
        if (number) {
            document.getElementById(`edit_apo_ora_0${number}_apologistika`).value = '';
            document.getElementById(`edit_eos_ora_0${number}_apologistika`).value = '';
            refreshDailyResolutionSummary();
        }
    });
    document.getElementById('dailyAddLeaveInterval')?.addEventListener('click', () => {
        const starts = [...document.querySelectorAll('.daily-leave-start')];
        const ends = [...document.querySelectorAll('.daily-leave-end')];
        const index = starts.findIndex((input, position) => !input.value && !ends[position]?.value);
        starts[index < 0 ? 2 : index]?.focus();
    });
    document.getElementById('dailyRemoveLeaveInterval')?.addEventListener('click', () => {
        const starts = [...document.querySelectorAll('.daily-leave-start')];
        const ends = [...document.querySelectorAll('.daily-leave-end')];
        const index = [2, 1, 0].find((position) => starts[position]?.value || ends[position]?.value);
        if (index !== undefined) {
            starts[index].value = ''; ends[index].value = '';
            refreshDailyResolutionSummary();
        }
    });
    document.getElementById('dailyUseRawCards')?.addEventListener('click', () => {
        [1, 2, 3].forEach((number) => {
            const pair = String(number).padStart(2, '0');
            const start = document.getElementById(`edit_apo_ora_${pair}_apologistika`);
            const end = document.getElementById(`edit_eos_ora_${pair}_apologistika`);
            if (start) start.value = row[`cards_apo_ora_${pair}`] || '';
            if (end) end.value = row[`cards_eos_ora_${pair}`] || '';
        });
        refreshDailyResolutionSummary();
    });
    document.getElementById('dailyResolutionRevisionBtn')?.addEventListener('click', () => {
        dailyResolutionRevisionActive = true;
        document.querySelectorAll('#dailyActualWorkResolutionSection input, ' +
            '#edit_apo_ora_01_apologistika, #edit_eos_ora_01_apologistika, ' +
            '#edit_apo_ora_02_apologistika, #edit_eos_ora_02_apologistika, ' +
            '#edit_apo_ora_03_apologistika, #edit_eos_ora_03_apologistika')
            .forEach((input) => { input.disabled = false; });
        document.getElementById('edit_kathgoria_adeias_apologistika')
            ?.tomselect?.enable?.();
        ['dailyAddWorkInterval', 'dailyRemoveWorkInterval', 'dailyAddLeaveInterval',
            'dailyRemoveLeaveInterval'].forEach((id) => {
            const button = document.getElementById(id);
            if (button) button.disabled = id.includes('Leave') &&
                document.getElementById('dailyEmergencyLeaveEnabled')?.checked !== true;
        });
        document.getElementById('dailyResolutionRevisionBtn').disabled = true;
        document.getElementById('saveRecordBtn')?.classList.remove('d-none');
        const reasonInput = document.getElementById('edit_reason');
        if (reasonInput) { reasonInput.disabled = false; reasonInput.value = ''; reasonInput.focus(); }
        refreshDailyResolutionSummary();
    });
    refreshDailyResolutionSummary();

    document.getElementById('zeroLengthRevisionBtn')?.addEventListener('click', () => {
        zeroLengthRevisionActive = true;
        document.querySelectorAll(
            '#zeroLengthCardResolutionSection .zero-length-resolution-start, ' +
            '#zeroLengthCardResolutionSection .zero-length-resolution-end'
        ).forEach((input) => { input.disabled = false; });
        const confirmationBlock = document.getElementById(
            'zeroLengthResolutionConfirmationBlock');
        confirmationBlock?.classList.remove('d-none');
        const approval = document.getElementById('zeroLengthResolutionConfirm');
        if (approval) { approval.disabled = false; approval.checked = false; }
        const reasonInput = document.getElementById('edit_reason');
        if (reasonInput) {
            reasonInput.disabled = false;
            reasonInput.readOnly = false;
            reasonInput.value = '';
            reasonInput.placeholder = 'Υποχρεωτική νέα αιτιολογία διόρθωσης';
            reasonInput.focus();
        }
        document.getElementById('saveRecordBtn')?.classList.remove('d-none');
        document.getElementById('zeroLengthRevisionBtn').disabled = true;
    });

    document.getElementById('fillScenarioProposedUpdatesBtn')?.addEventListener('click', () => {
        fillScenarioProposedUpdates(row);
    });

    document.getElementById('saveRecordBtn')?.addEventListener('click', async () => {
        let dailyActualWorkCommand = null;
        try {
            const updates = {
                apo_ora_01_apologistika:
                    document.getElementById('edit_apo_ora_01_apologistika')?.value || '',

                eos_ora_01_apologistika:
                    document.getElementById('edit_eos_ora_01_apologistika')?.value || '',

                apo_ora_02_apologistika:
                    document.getElementById('edit_apo_ora_02_apologistika')?.value || '',

                eos_ora_02_apologistika:
                    document.getElementById('edit_eos_ora_02_apologistika')?.value || '',

                apo_ora_03_apologistika:
                    document.getElementById('edit_apo_ora_03_apologistika')?.value || '',

                eos_ora_03_apologistika:
                    document.getElementById('edit_eos_ora_03_apologistika')?.value || ''
            };

            document.querySelectorAll('.apologistika-number-field').forEach((input) => {
                updates[input.dataset.field] = Number(input.value || 0);
            });

            document.querySelectorAll('.apologistika-checkbox-field').forEach((input) => {
                updates[input.dataset.field] = input.checked;
            });

            updates.kathgoria_adeias_apologistika =
                document.getElementById('edit_kathgoria_adeias_apologistika_hidden')?.value || '';

            const validationErrors = validateReviewSave(updates);

            if (validationErrors.length > 0) {
                employmentReviewSwal({
                    icon: 'warning',
                    title: 'Έλεγχος πεδίων',
                    html: validationErrors.map((x) => `<div>${x}</div>`).join('')
                });

                return;
            }

            const reason = document.getElementById('edit_reason')?.value || '';

            if (!reason.trim()) {
                employmentReviewSwal({
                    icon: 'warning',
                    title: 'Αιτιολογία',
                    text: 'Παρακαλώ συμπληρώστε αιτιολογία αλλαγής.'
                });

                return;
            }

            const orphanApprove = document.getElementById('orphanResolutionApprove');
            const orphanPreview = orphanResolutionPreviewRow(row)
                .orphan_card_resolution_preview || {};
            if (orphanPreview.manualPreviewState) {
                document.getElementById('orphanCardResolutionSection')?.scrollIntoView({ block: 'nearest' });
                return;
            }
            if (requiresExplicitOrphanResolutionApproval(row, orphanApprove)) {
                employmentReviewSwal({
                    icon: 'warning',
                    title: 'Ρητή έγκριση ορφανού χτυπήματος',
                    text: 'Για να αποθηκευτεί η επίλυση, επιλέξτε τη ρητή έγκριση του απολογιστικού διαστήματος.'
                });
                return;
            }
            let orphanResolution = orphanApprove?.checked ? {
                approve: true,
                work_intervals: orphanWorkIntervalsFromForm(),
                apologistiko_start: updates.apo_ora_01_apologistika,
                apologistiko_end: updates.eos_ora_01_apologistika,
                pairs: (orphanPreview.unresolvedPairs || []).map((item) => ({
                    pairNumber: Number(item.pairNumber),
                    start: updates[`apo_ora_0${Number(item.pairNumber)}_apologistika`],
                    end: updates[`eos_ora_0${Number(item.pairNumber)}_apologistika`]
                })),
                risk_acknowledged:
                    document.getElementById('orphanRestRiskAcknowledged')?.checked === true,
                reuse_scope: document.getElementById('orphanResolutionScope')?.value || 'ONE_TIME'
            } : null;
            if (orphanResolution && orphanPreview.rest?.hasViolation === true &&
                orphanResolution.risk_acknowledged !== true) {
                employmentReviewSwal({ icon: 'warning', title: 'Ρητή ανάληψη ευθύνης',
                    text: 'Η αποθήκευση απαιτεί ρητή επιβεβαίωση της παραβίασης 11ωρης ανάπαυσης.' });
                return;
            }
            if (orphanResolution) {
                const previewResponse = await refreshOrphanResolutionPreview(row, { preserveExplicitApproval: true });
                if (!previewResponse?.preview_fingerprint || !previewResponse.preview?.eligible) return;
                const confirmation = await employmentReviewSwal({ icon: 'question',
                    title: 'Έγκριση πλήρους απολογιστικού ωραρίου',
                    html: orphanResolution.work_intervals.map(item =>
                        `<div>${escapeHtml(item.start)}–${escapeHtml(item.end)}</div>`).join('') +
                        `<p>Πραγματική εργασία: ${Number(previewResponse.preview.proposal.workDurationHours).toFixed(2)} ώρες.</p>` +
                        '<p>Η έγκριση αφορά όλα τα παραπάνω διαστήματα και τον χειρισμό του ορφανού χτυπήματος. Τα αρχικά χτυπήματα παραμένουν αμετάβλητα.</p>',
                    showCancelButton: true, confirmButtonText: 'Έγκριση HR και αποθήκευση',
                    cancelButtonText: 'Ακύρωση' });
                if (!confirmation.isConfirmed) return;
                orphanResolution = { ...orphanResolution,
                    preview_fingerprint: previewResponse.preview_fingerprint };
            }

            const zeroLengthPairs = zeroLengthCardPairs(row);
            const zeroLengthApproval = document.getElementById(
                'zeroLengthResolutionConfirm');
            let zeroLengthResolution = null;
            const shouldSubmitZeroLength = zeroLengthPairs.length &&
                (row.zero_length_card_resolution?.status !== 'HR_APPROVED' ||
                    zeroLengthRevisionActive);
            if (shouldSubmitZeroLength) {
                if (zeroLengthApproval?.checked !== true) {
                    employmentReviewSwal({ icon: 'warning',
                        title: 'Ρητή επιβεβαίωση πραγματικής εργασίας',
                        text: 'Επιβεβαιώστε ρητά την πραγματική εργασία και την αποτυχία διαβίβασης της κάρτας.' });
                    return;
                }
                const frozenCommand = buildFrozenZeroLengthResolutionCommand(row, {
                    reviseApproved: zeroLengthRevisionActive
                });
                const intervals = frozenCommand.intervals;
                if (intervals.some((item) => !item.start || !item.end ||
                    item.start === item.end)) {
                    employmentReviewSwal({ icon: 'warning',
                        title: 'Πραγματικό διάστημα απασχόλησης',
                        text: 'Συμπληρώστε πλήρες, μη μηδενικό διάστημα Από–Έως.' });
                    return;
                }
                zeroLengthResolution = frozenCommand;
                if (!await confirmFrozenZeroLengthResolution(row, frozenCommand)) return;
            }

            const shouldSubmitDailyResolution = Boolean(
                document.getElementById('dailyActualWorkResolutionSection')) &&
                (!approvedDailyResolution || dailyResolutionRevisionActive);
            if (shouldSubmitDailyResolution) {
                dailyActualWorkCommand = buildFrozenDailyActualWorkCommand(
                    row, dailyResolutionRevisionActive);
                if (!dailyActualWorkCommand.work_intervals.length ||
                    dailyActualWorkCommand.work_intervals.some((item) =>
                        !item.start || !item.end || item.start >= item.end)) {
                    employmentReviewSwal({ icon: 'warning', title: 'Πραγματική εργασία',
                        text: 'Συμπληρώστε έως τρία πλήρη, θετικά διαστήματα εργασίας.' });
                    return;
                }
                const serverPreview = await requestFrozenDailyResolutionPreview(
                    row, dailyActualWorkCommand, reason);
                if (!await confirmFrozenDailyResolution(dailyActualWorkCommand, serverPreview)) return;
                dailyActualWorkCommand = Object.freeze({ ...dailyActualWorkCommand,
                    preview_fingerprint: serverPreview.previewFingerprint });
            }

            const response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/${row._id}`, {
                method: 'PATCH',

                headers: {
                    'Content-Type': 'application/json',
                    'CSRF-Token': csrfToken
                },

                body: JSON.stringify({
                    updates,
                    reason,
                    interim_evidence: row.interim_evidence,
                    interim_request_id: row.interim_evidence ? (interimRequestId ||= crypto.randomUUID()) : undefined,
                    orphan_resolution: orphanResolution,
                    zero_length_resolution: zeroLengthResolution,
                    daily_actual_work_resolution: dailyActualWorkCommand
                })
            }, detailSearchFilters);

            const payload = await response.json();

            if (!payload.success) {
                if (payload.code !== 'EMPLOYMENT_REVIEW_UPDATE_FAILED') interimRequestId = undefined;
                showEmploymentReviewSaveError(payload, { dailyActualWorkCommand });

                return;
            }

            employmentReviewSwal({
                icon: 'success',
                title: 'Επιτυχία',
                text: payload.message || 'Η εγγραφή αποθηκεύτηκε.'
            });

            modal.hide();

            await loadResults();
        } catch (error) {
            console.error(error);
            showEmploymentReviewSaveError(error, { dailyActualWorkCommand });
        }
    });

    const reopenRecord = async (undoRepo = false) => {
        try {
            const reason = document.getElementById('edit_reason')?.value || '';

            if (!reason.trim()) {
                employmentReviewSwal({
                    icon: 'warning',
                    title: 'Αιτιολογία',
                    text: 'Παρακαλώ συμπληρώστε αιτιολογία ξεκλειδώματος.'
                });

                return;
            }

            const response = await fetchEmploymentReviewWrite(`/api/prodhlomena-oraria/review/${row._id}/unlock`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'CSRF-Token': csrfToken
                },
                body: JSON.stringify({
                    reason, interim_evidence: row.interim_evidence,
                    ...(undoRepo ? { interim_undo_repo: true } : {})
                })
            }, detailSearchFilters);

            const payload = await response.json();

            if (!payload.success) {
                employmentReviewSwal({
                    icon: 'error',
                    title: 'Σφάλμα',
                    text: payload.message || 'Αποτυχία ξεκλειδώματος.'
                });

                return;
            }

            employmentReviewSwal({
                icon: 'success',
                title: 'Επιτυχία',
                text: payload.message || 'Η εγγραφή ξεκλειδώθηκε.'
            });

            const modalElement = document.getElementById('detailsModal');
            const modalInstance = bootstrap.Modal.getInstance(modalElement);

            modalInstance?.hide();

            if (undoRepo) await recalculateInterimReview();
            else await loadResults();
        } catch (error) {
            console.error(error);

            employmentReviewSwal({
                icon: 'error',
                title: 'Σφάλμα',
                text: error.message
            });
        }
    };
    document.getElementById('unlockRecordBtn')?.addEventListener('click', () => reopenRecord());
    document.getElementById('interimRepoUndoBtn')?.addEventListener('click', () => reopenRecord(true));
}

function buildReviewExportParams() {
    if (document.getElementById('employmentExportScope')?.value === 'group' && currentEmployeeGroupParams) {
        const group = new URLSearchParams(currentEmployeeGroupParams);
        group.set('export_scope', 'group');
        return group;
    }
    return new URLSearchParams({
        apo_hmeromhnia: document.getElementById('apo_hmeromhnia')?.value || '',
        eos_hmeromhnia: document.getElementById('eos_hmeromhnia')?.value || '',
        ypokatasthma: currentCorrectiveBranch() || '',
        kodikos: document.getElementById('kodikos')?.value || ''
    });
}
async function exportExcel() {
    window.showLoader?.('', 'Δημιουργία αρχείου Excel...');
    let downloadUrl = null;
    try {
        const response = await fetch(
            `/api/prodhlomena-oraria/review/export-excel?${buildReviewExportParams().toString()}`,
            { method: 'GET', headers: { 'CSRF-Token': csrfToken } }
        );
        if (!response.ok) throw new Error('Αποτυχία δημιουργίας αρχείου Excel.');

        const blob = await response.blob();
        downloadUrl = URL.createObjectURL(blob);
        const disposition = response.headers?.get?.('Content-Disposition') || '';
        const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
        const fileName = encodedName
            ? decodeURIComponent(encodedName)
            : plainName || `elegxos_apasxolhseon_${Date.now()}.xlsx`;
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = fileName;
        link.setAttribute('data-no-loader', 'true');
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        link.remove();
    } catch (error) {
        console.error(error);
        employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message });
    } finally {
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        window.hideLoader?.();
    }
}

let currentPdfPreviewUrl = null;
let currentPdfPreviewId = null;

function openPdfPreview(previewUrl) {
    currentPdfPreviewId = window.crypto.randomUUID();
    const previewParams = new URLSearchParams(previewUrl.split('?')[1] || '');
    previewParams.set('preview_id', currentPdfPreviewId);
    currentPdfPreviewUrl = `${previewUrl.split('?')[0]}?${previewParams.toString()}`;
    window.showLoader?.('', 'Δημιουργία PDF...');

    const previousIframe = document.getElementById('reviewPdfFrame');
    if (previousIframe) {
        const iframe = previousIframe.cloneNode(false);
        iframe.removeAttribute('src');
        previousIframe.replaceWith(iframe);
        iframe.addEventListener('load', () => window.hideLoader?.(), { once: true });
        iframe.src = currentPdfPreviewUrl;
    } else {
        window.hideLoader?.();
        window.open(currentPdfPreviewUrl, '_blank');
    }

    const modalEl = document.getElementById('pdfPreviewModal');
    if (modalEl && typeof bootstrap !== 'undefined') {
        bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }
}

function exportPdf() {
    openPdfPreview(
        `/api/prodhlomena-oraria/review/export-pdf?${buildReviewExportParams().toString()}`
    );
}

function exportAuditDossierPdf() {
    openPdfPreview(
        `/api/prodhlomena-oraria/review/export-audit-dossier-pdf?${buildReviewExportParams().toString()}`
    );
}

function initReviewMoveByEnter() {
    const fields = Array.from(document.querySelectorAll('#reviewFiltersEnterScope .move-by-enter'));

    fields.forEach((field, index) => {
        field.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;

            event.preventDefault();

            const nextField = fields[index + 1];

            if (nextField) {
                nextField.focus();
                return;
            }

            document.getElementById('searchBtn')?.focus();
        });
    });
}

function initModalMoveByEnter() {
    const fields = Array.from(document.querySelectorAll('#detailsModal .modal-edit-field'));

    fields.forEach((field, index) => {
        field.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;

            event.preventDefault();

            const nextField = fields[index + 1];

            if (nextField) {
                nextField.focus();
                nextField.select?.();
                return;
            }

            document.getElementById('edit_reason')?.focus();
        });
    });
}

function initModalKathgoriaAdeiasTomSelect(row) {
    const select = document.getElementById('edit_kathgoria_adeias_apologistika');
    const hidden = document.getElementById('edit_kathgoria_adeias_apologistika_hidden');
    const adeiaCheckbox = document.getElementById('edit_adeia_apologistika');
    const workHoursInput = document.getElementById('edit_ores_ergasias_apologistika');

    if (!select || !hidden) return;

    if (select.tomselect) {
        select.tomselect.destroy();
    }

    if (typeof TomSelect === 'undefined') {
        console.warn('[initModalKathgoriaAdeiasTomSelect] TomSelect not loaded.');
        return;
    }

    const categoryLabel = (value, fallback = '') =>
        value === 'POSSIBLE_LEAVE' ? 'ΠΙΘΑΝΗ ΑΔΕΙΑ' : (fallback || value);
    const applyConfirmedLeaveWorkHours = (value) => {
        if (value && value !== 'POSSIBLE_LEAVE' && workHoursInput) {
            workHoursInput.value = hours(row?.ores_ergasias);
        }
    };

    const tomSelect = new TomSelect(select, {
        valueField: 'value',
        labelField: 'label',
        searchField: ['label', 'text', 'perigrafh', 'kodikos', 'value'],
        preload: true,
        maxOptions: 500,
        // dropdownParent: '#detailsModal .modal-body',

        load: async function (query, callback) {
            try {
                const api = select.dataset.api;
                const url = `${api}?q=${encodeURIComponent(query || '')}`;

                const response = await fetch(url, {
                    headers: {
                        'CSRF-Token': csrfToken
                    }
                });

                const payload = await response.json();

                const rawOptions = Array.isArray(payload)
                    ? payload
                    : payload.results || payload.data || payload.items || payload.options || [];

                const options = rawOptions.map((item) => {
                    const value = item.value || item.kodikos || item.id || '';

                    const label = categoryLabel(value,
                        item.label ||
                        item.text ||
                        `${item.kodikos || value} - ${item.perigrafh || ''}`);

                    return {
                        ...item,
                        value,
                        label
                    };
                }).filter(isHrSelectableLeaveCategoryOption);

                callback(options);
            } catch (error) {
                console.error(error);
                callback();
            }
        },

        onInitialize: function () {
            const value = hidden.dataset.presentationValue || hidden.value || '';

            if (value === 'POSSIBLE_LEAVE' && adeiaCheckbox) {
                adeiaCheckbox.checked = false;
            }

            if (value && isHrSelectableLeaveCategoryOption({ value })) {
                this.addOption({
                    value,
                    label: categoryLabel(value)
                });

                this.setValue(value, true);

                if (adeiaCheckbox) {
                    adeiaCheckbox.checked = value !== 'POSSIBLE_LEAVE';
                }
                applyConfirmedLeaveWorkHours(value);
            }
        },

        onChange: function (value) {
            if (!isHrSelectableLeaveCategoryOption({ value })) {
                hidden.value = '';
                hidden.dataset.derivedPossibleLeave = 'false';
                hidden.dataset.presentationValue = '';
                this.clear(true);
                if (adeiaCheckbox) adeiaCheckbox.checked = false;
                return;
            }
            hidden.value = value || '';
            hidden.dataset.derivedPossibleLeave = 'false';
            hidden.dataset.presentationValue = value || '';

            if (adeiaCheckbox) {
                adeiaCheckbox.checked = Boolean(value) && value !== 'POSSIBLE_LEAVE';
            }
            applyConfirmedLeaveWorkHours(value);
        }
    });

    if (adeiaCheckbox) {
        adeiaCheckbox.addEventListener('change', () => {
            if (adeiaCheckbox.checked && hidden.value &&
                hidden.value !== 'POSSIBLE_LEAVE') {
                applyConfirmedLeaveWorkHours(hidden.value);
            }
            if (
                adeiaCheckbox.checked &&
                (hidden.value === 'POSSIBLE_LEAVE' ||
                    hidden.dataset.presentationValue === 'POSSIBLE_LEAVE')
            ) {
                hidden.value = '';
                hidden.dataset.derivedPossibleLeave = 'false';
                hidden.dataset.presentationValue = '';
                tomSelect.clear(true);
                return;
            }

            if (!adeiaCheckbox.checked) {
                hidden.value = '';
                if (hidden.dataset.derivedPossibleLeave === 'true') {
                    hidden.dataset.presentationValue = 'POSSIBLE_LEAVE';
                    tomSelect.clear(true);
                } else {
                    hidden.dataset.presentationValue = '';
                    tomSelect.clear(true);
                }
            }
        });
    }
}

let suppressLoaderUntil = 0;

if (typeof window.showLoader === 'function' && !window.__reviewPdfShowLoaderPatched) {
    const originalShowLoader = window.showLoader;

    window.showLoader = function (...args) {
        if (Date.now() < suppressLoaderUntil) {
            return;
        }

        return originalShowLoader.apply(this, args);
    };

    window.__reviewPdfShowLoaderPatched = true;
}

document.getElementById('reviewPdfDownloadBtn')?.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (!currentPdfPreviewId) return;

    let downloadUrl = null;
    try {
        window.showLoader?.('', 'Λήψη PDF...');
        const response = await fetch(
            `/api/prodhlomena-oraria/review/cached-pdf/${encodeURIComponent(currentPdfPreviewId)}`,
            { method: 'GET' }
        );
        if (!response.ok) {
            if ([404, 410].includes(response.status)) {
                throw new Error('Η προσωρινή έκδοση του PDF έχει λήξει. Δημιουργήστε ξανά την προεπισκόπηση.');
            }
            throw new Error('Αποτυχία λήψης PDF.');
        }
        const disposition = response.headers?.get?.('Content-Disposition') || '';
        const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
        const fileName = encodedName ? decodeURIComponent(encodedName) : plainName;
        const blob = await response.blob();
        downloadUrl = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = downloadUrl;
        a.download = fileName;
        a.setAttribute('data-no-loader', 'true');
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
    } catch (error) {
        console.error(error);
        employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message });
    } finally {
        if (downloadUrl) URL.revokeObjectURL(downloadUrl);
        window.hideLoader?.();
    }
});

function initEmploymentReviewScrollToTop() {
    const workspace = document.getElementById('employmentReviewWorkspace');
    const button = document.getElementById('employmentReviewScrollToTop');
    if (!workspace || !button) return;
    let activeScrollTarget = null;
    const isVerticalScrollTarget = (target) => {
        if (!(target instanceof HTMLElement) || !workspace.contains(target) ||
            target.closest('.modal, .swal2-container')) return false;
        const overflowY = getComputedStyle(target).overflowY;
        return ['auto', 'scroll'].includes(overflowY) &&
            target.scrollHeight > target.clientHeight;
    };
    const refresh = () => {
        if (!isVerticalScrollTarget(activeScrollTarget)) activeScrollTarget = null;
        button.hidden = !activeScrollTarget || activeScrollTarget.scrollTop <= 120;
    };
    workspace.addEventListener('scroll', (event) => {
        if (!isVerticalScrollTarget(event.target)) return;
        activeScrollTarget = event.target;
        refresh();
    }, true);
    button.addEventListener('click', () => {
        if (isVerticalScrollTarget(activeScrollTarget)) {
            activeScrollTarget.scrollTo({ top: 0, behavior: 'smooth' });
        } else refresh();
    });
    new MutationObserver(refresh).observe(workspace, { childList: true, subtree: true });
    refresh();
}

document.addEventListener('DOMContentLoaded', initEmploymentReviewScrollToTop);
document.addEventListener('DOMContentLoaded', initEmploymentInterimIndicator);
document.addEventListener('DOMContentLoaded', initReviewMoveByEnter);
document.addEventListener('DOMContentLoaded', ensureReviewCardElevation);
document.addEventListener('DOMContentLoaded', bindHrReviewEvents);
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeWeeklyHrStage1Tooltips, { once: true });
} else {
    initializeWeeklyHrStage1Tooltips();
}
document.getElementById('lockEmploymentPeriodBtn')?.addEventListener('click', () => {
    transitionEmploymentPeriod('lock').catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('historicalReconstructionBtn')?.addEventListener('click', () => {
    runHistoricalReconstruction().catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('unlockEmploymentPeriodBtn')?.addEventListener('click', () => {
    transitionEmploymentPeriod('unlock').catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('finalizeEmploymentPeriodBtn')?.addEventListener('click', () => {
    runEmploymentPeriodLifecycleAction('finalize').catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('createWtoDailyRevisionBtn')?.addEventListener('click', () => {
    window.WtoDailySubmissionRevisionUi.open({ scope: getActiveEmploymentReviewScope(),
        getScope: getActiveEmploymentReviewScope, csrfToken, showDialog: employmentReviewSwal })
        .then(() => loadEmploymentPeriodControl(currentCorrectiveBranch()))
        .catch(error => employmentReviewSwal({ icon: 'error', title: 'Η διορθωτική έκδοση δεν επιβεβαιώθηκε', text: error.message }));
});
document.getElementById('submitFinalWTODayilyABtn')?.addEventListener('click', () => {
    submitFinalWTODayilyA().catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('openCorrectivePayrollBtn')?.addEventListener('click', () => {
    runEmploymentPeriodLifecycleAction('corrective').catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('employmentPeriodCorrectiveLegend')?.addEventListener('click', selectCorrectiveResults);
document.getElementById('calculateCorrectivePayrollBtn')?.addEventListener('click', () => {
    calculateCorrectivePayroll().catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('supplementEmploymentPeriodBtn')?.addEventListener('click', () => {
    supplementEmploymentPeriod().catch(error => employmentReviewSwal({
        icon: 'error', title: 'Η συμπλήρωση σταμάτησε', text: error.message
    }));
});
document.getElementById('closeCorrectivePayrollBtn')?.addEventListener('click', () => {
    closeCorrectivePayroll().catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('postCorrectivePayrollBtn')?.addEventListener('click', () => {
    postCorrectivePayroll().catch((error) => employmentReviewSwal({ icon: 'error', title: 'Σφάλμα', text: error.message }));
});
document.getElementById('exportExcelBtn')?.addEventListener('click', exportExcel);
document.getElementById('exportPdfBtn')?.addEventListener('click', exportPdf);
document.getElementById('exportAuditDossierPdfBtn')?.addEventListener('click', exportAuditDossierPdf);
document.getElementById('employmentPreviousGroup')?.addEventListener('click', () => {
    if (currentEmployeeGroup?.window > 1) loadResults({ employeeWindow: currentEmployeeGroup.window - 1 });
    else if (currentEmployeeGroup?.page > 1) loadResults({ employeePage: currentEmployeeGroup.page - 1 });
});
document.getElementById('employmentNextGroup')?.addEventListener('click', () => {
    if (currentEmployeeGroup?.window < currentEmployeeGroup?.windows) loadResults({ employeeWindow: currentEmployeeGroup.window + 1 });
    else if (currentEmployeeGroup?.page < currentEmployeeGroup?.groups) loadResults({ employeePage: currentEmployeeGroup.page + 1 });
});
document.getElementById('employmentEmployeeLimit')?.addEventListener('change', () => {
    if (currentEmployeeGroup) loadResults({ employeePage: 1 });
});
document.getElementById('employmentFilterTotalsBtn')?.addEventListener('click', showEmploymentFilterTotals);
document.getElementById('calculateEmploymentGroupBtn')?.addEventListener('click', runEmploymentEmployeeGroupCalculation);
document.getElementById('checkEmploymentPeriodActionsBtn')?.addEventListener('click', () => {
    if (!employmentReviewResultsMatchFilters() || document.getElementById('canReviewEdit')?.value !== '1') return;
    if (currentEmploymentPeriodControl?.pending_result_certification === true) {
        return employmentReviewSwal({ icon: 'info', title: 'Ενέργειες περιόδου',
            text: 'Εκκρεμεί η πιστοποίηση του αποτελέσματος της περιόδου.' });
    }
    return loadEmploymentPeriodControl(currentCorrectiveBranch())
        .catch(error => employmentReviewSwal({ icon: 'error', text: error.message }));
});
const historicalV2IssueActions = {
    SIXTH_DAY_LEGAL_BASIS_UNVERIFIED: 'Ελέγξτε την καταχώριση εργασίας έκτης ημέρας και την εφαρμοστέα προσαύξηση για τις πρώτες ώρες.',
    DECLARATION_MODE_OR_EVALUATION_UNVERIFIED: 'Επιβεβαιώστε τον τρόπο δήλωσης που ίσχυε και το τεκμήριο δήλωσης ή ελέγχου της υπερωρίας.',
    PAYABLE_TIME_UNVERIFIED: 'Ελέγξτε το εγκεκριμένο ωράριο, την αναγνώριση απουσίας και τις πληρωτέες ώρες.',
    PAYABLE_NO_WORK_REVIEW_REQUIRED: 'Επιβεβαιώστε τον ημερήσιο χαρακτηρισμό στο Στάδιο 1.',
    WEEKLY_EVIDENCE_INCOMPLETE: 'Ελέγξτε τις ημερομηνίες που λείπουν από τη φυσική εβδομάδα.'
};

function historicalV2PreviewTable(label, headers, rows) {
    return '<div class="table-responsive historical-v2-preview-scroll" role="region" tabindex="0" aria-label="' +
        escapeHtml(label) + '"><table class="table text-start">' +
        '<thead><tr>' + headers.map(label => '<th scope="col">' + escapeHtml(label) + '</th>').join('') +
        '</tr></thead><tbody>' + rows.map(row => '<tr>' +
            row.map(cell => '<td>' + escapeHtml(cell) + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div>';
}

function renderHistoricalV2Preview(plan) {
    const duration = seconds => Number.isSafeInteger(seconds) && seconds >= 0
        ? EmploymentTimeReadProjection.display(seconds) : 'Άγνωστο';
    const categories = { REGULAR: 'Κανονική', ADDITIONAL: 'Πρόσθετη', OVERWORK: 'Υπερεργασία',
        OVERTIME: 'Υπερωρία', SIXTH: '6η ημέρα', SEVENTH: '7η ημέρα', UNRESOLVED: 'Εκκρεμής κατάταξη' };
    const overtimeStatuses = { CONFIRMED_LEGAL: 'Νόμιμη υπερωρία', SPECIAL_APPROVAL: 'Ειδική έγκριση',
        CONFIRMED_ILLEGAL: 'Παράνομη υπερωρία', BUSINESS_RULE_ILLEGAL: 'Παράνομη υπερωρία βάσει κανόνα',
        AWAITING_DECLARATION: 'Εκκρεμής δήλωση', EXPIRED_UNVERIFIED: 'Μη επιβεβαιωμένη δήλωση',
        INSUFFICIENT_EVIDENCE: 'Υπερωρία με ελλιπή τεκμηρίωση' };
    const weeklyStatus = { DETERMINED: 'Προσδιορισμένη', PENDING: 'Εκκρεμής' };
    const issueRows = plan.days.filter(day => day.reasons.length).map(day => [day.employee, formatStage1DateKey(day.date),
        day.reasons.map(code => stage4ReasonText[code] || 'Απαιτείται έλεγχος των τεκμηρίων της ημέρας.').join(' '),
        [...new Set(day.reasons.map(code => historicalV2IssueActions[code] ||
            'Ελέγξτε τα τεκμήρια της ημέρας στον Έλεγχο Απασχολήσεων.'))].join(' ')]);
    const changeRows = plan.changes.flatMap(day => {
        const identity = [day.employee, formatStage1DateKey(day.date)];
        const fields = Object.entries(categories).map(([field, label]) => [label, day.before?.[field], day.after?.[field]]);
        fields.push(['Πληρωτέες ώρες', day.payable_before, day.payable_after]);
        for (const [status, label] of Object.entries(overtimeStatuses)) {
            fields.push([label, day.overtime_before?.byStatus?.[status], day.overtime_after?.byStatus?.[status]]);
        }
        const rows = fields.filter(([, before, after]) => before !== after)
            .map(([label, before, after]) => [...identity, label, duration(before), duration(after)]);
        if (day.payroll_overtime_after && !day.payroll_overtime_before) rows.push([...identity,
            day.payroll_overtime_label || 'Μισθολογική αντιμετώπιση υπερωρίας Κυριακής/Αργίας (0,05 ώρες)', 'Χωρίς απόφαση',
            day.payroll_overtime_after.reason]);
        if (day.weekly_before !== day.weekly_after) rows.push([...identity, 'Εβδομαδιαία εκκαθάριση',
            weeklyStatus[day.weekly_before] || 'Άγνωστη', weeklyStatus[day.weekly_after] || 'Άγνωστη']);
        return rows.length ? rows : [[...identity, 'Ενημέρωση τεκμηρίων υπολογισμού', '—', '—']];
    });
    const updateLabel = plan.changes.length === 1 ? '1 ημέρα για ενημέρωση' : `${plan.changes.length} ημέρες για ενημέρωση`;
    const issueLabel = issueRows.length === 1 ? '1 ημέρα με εκκρεμότητα' : `${issueRows.length} ημέρες με εκκρεμότητες`;
    return `
        ${issueRows.length ? `<section class="historical-v2-preview-issues" aria-labelledby="historicalV2IssuesTitle">
            <h3 id="historicalV2IssuesTitle">${issueLabel}</h3>
            ${historicalV2PreviewTable(issueLabel, ['Εργαζόμενος', 'Ημερομηνία', 'Αιτία', 'Προτεινόμενη λύση'], issueRows)}
        </section>` : ''}
        <section class="historical-v2-preview-changes" aria-labelledby="historicalV2ChangesTitle">
            <h3 id="historicalV2ChangesTitle">${updateLabel}</h3>
            ${changeRows.length ? historicalV2PreviewTable(updateLabel,
                ['Εργαζόμενος', 'Ημερομηνία', 'Πεδίο', 'Προηγούμενη τιμή', 'Νέα τιμή'], changeRows) : ''}
        </section>`;
}

document.getElementById('previewHistoricalEmploymentV2Btn')?.addEventListener('click', async event => {
    if (!employmentReviewResultsMatchFilters() || document.getElementById('canReviewEdit')?.value !== '1' ||
        currentEmploymentPeriodControl?.effective_mode === 'NORMAL' ||
        currentEmploymentPeriodControl?.allowed_actions?.preview_result_certification !== true) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
        const filters = loadedEmploymentReviewFilters;
        const { ypokatasthma } = getActiveEmploymentReviewScope();
        const url = '/api/prodhlomena-oraria/review/period-control/v2-review';
        const headers = { Accept: 'application/json', 'CSRF-Token': csrfToken };
        const response = await fetch(url + '?ypokatasthma=' + encodeURIComponent(ypokatasthma), { headers });
        const plan = await response.json();
        if (!response.ok || !plan.success) throw new Error(plan.message || 'Η προεπισκόπηση δεν φορτώθηκε.');
        const current = () => filters === loadedEmploymentReviewFilters && employmentReviewResultsMatchFilters() &&
            ypokatasthma === getActiveEmploymentReviewScope().ypokatasthma;
        if (!current()) return;
        const changes = plan.changes;
        const approval = await employmentReviewSwal({
            title: 'Προεπισκόπηση υπολογισμού V2',
            width: 'min(85vw, 1400px)',
            customClass: { popup: 'historical-v2-preview-popup' },
            html: renderHistoricalV2Preview(plan),
            ...(changes.length ? { input: 'textarea', inputLabel: 'Αιτιολογία έγκρισης', inputAttributes: { maxlength: 2000 },
                inputValue: 'Επανυπολογισμός απασχολήσεων βάσει των επικαιροποιημένων κανόνων V2 και των επαληθευμένων στοιχείων της περιόδου.',
                showCancelButton: true, cancelButtonText: 'Ακύρωση', confirmButtonText: 'Έγκριση προεπισκόπησης',
                inputValidator: value => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' }
                : { confirmButtonText: 'Κλείσιμο' })
        });
        if (!changes.length || !approval.isConfirmed || !current()) return;
        const save = await employmentReviewSwal({ icon: 'question', title: 'Αποθήκευση αποτελεσμάτων V2',
            text: `Θα ενημερωθούν ${changes.length} ημέρες στην επιλεγμένη περίοδο. Η πιστοποίηση γίνεται στη συνέχεια.`,
            showCancelButton: true, cancelButtonText: 'Ακύρωση', confirmButtonText: 'Αποθήκευση αποτελεσμάτων' });
        if (!save.isConfirmed || !current()) return;
        const saved = await fetchEmploymentReviewWrite(url, { method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ypokatasthma, approved: true, reason: approval.value,
                preview_hash: plan.preview_hash, as_of: plan.as_of }) }, filters);
        const result = await saved.json();
        if (!saved.ok || !result.saved) throw new Error(result.message || 'Η αποθήκευση δεν επιβεβαιώθηκε.');
        await loadResults();
        await employmentReviewSwal({ icon: 'success', title: 'Τα αποτελέσματα V2 αποθηκεύτηκαν',
            text: 'Η προεπισκόπηση πιστοποίησης ελέγχει πλέον τις αποθηκευμένες τιμές της περιόδου.' });
    } catch (error) {
        await employmentReviewSwal({ icon: 'warning', title: 'Υπολογισμός V2', text: error.message });
    } finally {
        button.disabled = false;
    }
});

document.getElementById('certifyEmploymentPeriodResultBtn')?.addEventListener('click', async () => {
    if (!employmentReviewResultsMatchFilters() || document.getElementById('canReviewEdit')?.value !== '1' ||
        currentEmploymentPeriodControl?.allowed_actions?.preview_result_certification !== true) return;
    try {
        const filters = loadedEmploymentReviewFilters;
        const { ypokatasthma } = getActiveEmploymentReviewScope();
        const url = '/api/prodhlomena-oraria/review/period-control/result-certification';
        const headers = { Accept: 'application/json', 'CSRF-Token': csrfToken };
        const response = await fetch(url + '?ypokatasthma=' + encodeURIComponent(ypokatasthma), { headers });
        const plan = await response.json();
        if (!response.ok || !plan.success) throw new Error(plan.message || 'Η προεπισκόπηση δεν φορτώθηκε.');
        if (filters !== loadedEmploymentReviewFilters || !employmentReviewResultsMatchFilters()) return;
        const issues = new Map();
        const duration = seconds => Number.isSafeInteger(seconds) && seconds >= 0
            ? EmploymentTimeReadProjection.display(seconds) : 'άγνωστη διάρκεια';
        for (const day of plan.days.filter(day => day.reasons.length)) {
            const differences = day.differences.map(change => change.field === 'payableSeconds'
                ? 'Πληρωτέες ώρες ' + duration(change.before) + ' → ' + duration(change.after)
                : 'Υπερωρία ' + duration(change.before?.OVERTIME) + ' → ' + duration(change.after?.OVERTIME));
            const reasons = [...new Set(day.reasons.map(code => stage4ReasonText[code] || 'Απαιτείται έλεγχος των τεκμηρίων της ημέρας.'))];
            const key = day.employee + ' · ' + reasons.join(' ') +
                (day.missing_dates.length ? ' · ' + day.missing_dates.map(formatStage1DateKey).join(', ') : '') +
                (differences.length ? ' · ' + differences.join(', ') : '');
            if (!issues.has(key)) issues.set(key, []);
            issues.get(key).push(formatStage1DateKey(day.date));
        }
        const summary = `Ολόκληρη περίοδος παραρτήματος · ${plan.active_days} ενεργές ημέρες · ${plan.pending_days} εκκρεμείς ενδείξεις υπολογισμού`;
        const description = [...issues].map(([key, dates]) => '<li>' + escapeHtml(dates.join(', ') + ' · ' + key) + '</li>').join('');
        const confirmation = await employmentReviewSwal({
            icon: plan.can_certify ? 'question' : 'info', title: 'Προεπισκόπηση πιστοποίησης',
            html: '<p>' + escapeHtml(summary) + '</p>' + (description ? '<ul class="text-start">' + description + '</ul>' +
                '<p>1. Ελέγξτε τις ημέρες που επισημαίνονται. 2. Ανοίξτε ξανά την προεπισκόπηση μετά την επίλυση. Δεν αποθηκεύτηκε αλλαγή.</p>' :
                (plan.updated_days
                    ? '<p>' + escapeHtml(`Θα ενημερωθεί η ένδειξη υπολογισμού σε ${plan.updated_days} ημέρες.`) + '</p>' : '')),
            ...(plan.can_certify ? { input: 'textarea', inputLabel: 'Αιτιολογία', showCancelButton: true,
                inputValue: 'Πιστοποίηση των αποθηκευμένων αποτελεσμάτων απασχόλησης\nκατόπιν ολοκλήρωσης του ελέγχου της περιόδου.',
                confirmButtonText: 'Πιστοποίηση αποτελέσματος', cancelButtonText: 'Ακύρωση',
                inputValidator: value => String(value || '').trim() ? undefined : 'Η αιτιολογία είναι υποχρεωτική.' }
                : { confirmButtonText: 'Κλείσιμο' })
        });
        if (!plan.can_certify || !confirmation.isConfirmed) return;
        const saved = await fetchEmploymentReviewWrite(url, { method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ypokatasthma, preview_hash: plan.preview_hash, reason: confirmation.value }) }, filters);
        const result = await saved.json();
        if (!saved.ok || !result.certified) throw new Error(result.message || 'Η πιστοποίηση δεν επιβεβαιώθηκε.');
        await loadResults();
        await employmentReviewSwal({
            icon: 'success',
            title: 'Η πιστοποίηση ολοκληρώθηκε επιτυχώς',
            text: 'Τα αποτελέσματα απασχόλησης της περιόδου πιστοποιήθηκαν.',
            confirmButtonText: 'Κλείσιμο'
        });
    } catch (error) {
        await employmentReviewSwal({ icon: 'warning', title: 'Πιστοποίηση αποτελέσματος', text: error.message });
    }
});
document.getElementById('searchBtn')?.addEventListener('click', async () => {
    requestEmploymentReviewCurrentStageAutoOpen();
    try {
        await loadResults({ employeePage: 1 });
    } finally {
        cancelEmploymentReviewCurrentStageAutoOpen();
    }
});

window.EmploymentReviewHrTest = {
    defaultOrphanResolutionReason,
    renderIntervalCell,
    setGroups(groups, completedGroupIds = []) {
        currentHrReviewProjection = { groups: Array.isArray(groups) ? groups : [] };
        currentRepoTransferDecisionsByProposalId = new Map(
            completedGroupIds.map((groupId) => [String(groupId), { current_decision: { decision_code: 'MARK_REVIEWED' } }])
        );
        currentHrReviewLoaded = true;
        classifyHrReviewGroups();
    },
    render: renderHrReviewWorkspace,
    diagnostics() {
        const groups = Array.isArray(currentHrReviewProjection?.groups) ? currentHrReviewProjection.groups : [];
        const employeeCodes = [...new Set(groups.flatMap((group) =>
            (Array.isArray(group.items) ? group.items : []).map((item) => String(item?.employee_kodikos || '').trim()).filter(Boolean)
        ))].sort();
        return {
            totalGroups: groups.length,
            pendingGroups: currentHrPendingGroups.length,
            completedGroups: currentHrCompletedGroups.length,
            uniqueEmployees: employeeCodes.length,
            employeeCodes
        };
    },
    groupForId(groupId) {
        return currentHrPendingGroups.find((group) => String(group.group_id || '') === String(groupId || '')) || null;
    },
    beginSubmit(groupId) {
        const key = String(groupId || '');
        if (!key || repoTransferDecisionSubmitting.has(key)) return false;
        repoTransferDecisionSubmitting.add(key);
        return true;
    },
    endSubmit(groupId) {
        repoTransferDecisionSubmitting.delete(String(groupId || ''));
    }
};

// Guidance navigation only. Business commands retain their existing handlers.
document.addEventListener('click', event => {
    handleEmploymentReviewGuidanceClick(event).catch(() => {
        const panel = document.querySelector('.review-guidance:not(.d-none)');
        if (panel) panel.insertAdjacentHTML('beforeend', '<p role="status">Δεν ήταν δυνατός ο εντοπισμός της ημέρας. 1. Εκτελέστε ξανά «Αναζήτηση». 2. Αν το πρόβλημα παραμένει, επικοινωνήστε με την τεχνική υποστήριξη. Η μετάβαση δεν αποθήκευσε αλλαγές. Αναφορά: HR-NAVIGATION.</p>');
    });
});

initializeEmploymentReviewGuidancePopover();
