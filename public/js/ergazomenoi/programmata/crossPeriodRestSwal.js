(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory;
    else root.createCrossPeriodRestSwal = factory;
}(typeof globalThis === 'object' ? globalThis : this, function createCrossPeriodRestSwal({
    enabled = false, showDialog, swal, preview, execute, loader, processing, transferFailure
}) {
    let busy = false;
    const labels = { CLASSIFY: 'Ο χαρακτηρισμός ως ΡΕΠΟ', UNDO: 'Η αναίρεση χαρακτηρισμού', TRANSFER: 'Η μεταφορά ΡΕΠΟ' };
    const defaultTransferReason = 'Εφαρμογή εγκεκριμένης μεταφοράς ΡΕΠΟ βάσει των πραγματικών στοιχείων απασχόλησης και του ελέγχου της εβδομαδιαίας ανάπαυσης του εργαζομένου.';
    const failMessage = (action, result) => {
        if (action === 'TRANSFER' && transferFailure) return transferFailure(result);
        const saved = result?.actionSaved === true;
        let text = saved ? `${labels[action]} αποθηκεύτηκε, αλλά η αυτόματη επανεκτίμηση δεν ολοκληρώθηκε.`
            : result?.actionSaved === false ? `${labels[action]} δεν αποθηκεύτηκε.`
                : `Η αποθήκευση για την ενέργεια «${labels[action]}» δεν επιβεβαιώθηκε.`;
        if (result?.outcome === 'SAVED_PARTIALLY_REASSESSED' || result?.calculations?.length)
            text += ' Ενδέχεται να έχουν αποθηκευτεί ενδιάμεσα αποτελέσματα υπολογισμών.';
        if (saved && Array.isArray(result.completedPeriods) && Array.isArray(result.pendingPeriods))
            text += ` Ολοκληρωμένες περίοδοι: ${result.completedPeriods.length}. Περίοδοι με εκκρεμή επανεκτίμηση: ${result.pendingPeriods.length}.`;
        text += ' 1. Ελέγξτε το ιστορικό και την κατάσταση των επηρεαζόμενων περιόδων. 2. Ζητήστε έλεγχο από την υποστήριξη πριν επαναλάβετε την ενέργεια.';
        return text + ' Κωδικός αναφοράς: ' + (result?.code || result?.outcome || 'REST_EXECUTION_UNCONFIRMED') + '.';
    };
    return async function run({ action, command, reason = '', button, details }) {
        // No callers are installed while the new workflow remains inactive.
        if (!enabled) return { disabled: true };
        if (busy) return { busy: true };
        if (!labels[action]) throw new Error('INVALID_REST_ACTION');
        busy = true;
        const wasDisabled = button?.disabled;
        if (button) button.disabled = true;
        let loading = false, submitted = false, stopProcessing = () => {};
        try {
            stopProcessing = processing?.(command, true) || (() => {});
            const proposal = await preview({ action, command });
            stopProcessing();
            if (!proposal || !Array.isArray(proposal.affectedPeriods)) throw new Error('REST_PREVIEW_UNCONFIRMED');
            const periods = proposal.affectedPeriods.filter(p => p.needsReassessment).map(p =>
                `${new Date(p.scope.period_start).toLocaleDateString('el-GR')}–${new Date(p.scope.period_end).toLocaleDateString('el-GR')}`);
            const periodText = periods.length ? `Περίοδοι επανεκτίμησης: ${periods.join(', ')}.` : 'Δεν απαιτείται επανεκτίμηση περιόδου.';
            const answer = await showDialog({ icon: 'question', title: command.restore_for_decision === true ? 'Επαναφορά προς νέα απόφαση' : labels[action],
                ...(action === 'TRANSFER' && details?.transferHtml
                    ? { html: details.transferHtml + '<p class="text-start mt-2">' + periodText + '</p>' }
                    : { text: (details ? `${details.employee_name || ''} · Κωδικός: ${details.employee_kodikos || ''} · ${details.date || ''} · Χαρακτηρισμός προς αναίρεση: ${details.classification || ''}${details.category ? ' / '+details.category : ''}. ` : '') + periodText }),
                input: 'textarea', inputLabel: 'Αιτιολογία', inputValue: reason || (command.restore_for_decision === true ? 'Επαναφορά λόγω λανθασμένης επιλογής ημέρας ή χαρακτηρισμού.' : action === 'UNDO' ? 'Αναίρεση λόγω λανθασμένου χαρακτηρισμού της ημέρας.' : action === 'TRANSFER' ? defaultTransferReason : ''),
                inputValidator: value => !value?.trim() ? 'Συμπληρώστε αιτιολογία για να συνεχίσετε.' : undefined,
                showCancelButton: true, confirmButtonText: 'Επιβεβαίωση', cancelButtonText: 'Ακύρωση' });
            if (!answer.isConfirmed) return { cancelled: true };
            loading = true; if (!processing) loader.show();
            if (processing) stopProcessing = processing(command, false);
            else { void showDialog({ title: 'Εκτέλεση πράξης ΡΕΠΟ', text: 'Αναμονή επιβεβαίωσης αποθήκευσης και αποτελέσματος.',
                showConfirmButton: false, allowOutsideClick: false, allowEscapeKey: false,
                didOpen: () => swal.showLoading() }); }
            submitted = true;
            const result = await execute({ action, command, approval: proposal.approval, reason: answer.value.trim(),
                onStage: text => swal.update({ text: String(text) }) });
            stopProcessing(); swal.close(); loader.hide(); loading = false;
            if (!['SAVED_REASSESSED','SAVED_NO_REASSESSMENT'].includes(result?.outcome))
                await showDialog({ icon: 'warning', title: result?.actionSaved === true ? 'Απαιτείται επανεκτίμηση' : 'Απαιτείται έλεγχος',
                    text: failMessage(action, result), confirmButtonText: 'Κλείσιμο' });
            else await showDialog({ icon: 'success', title: 'Η πράξη ολοκληρώθηκε',
                text: command.restore_for_decision === true && result.actionSaved === true && result.outcome === 'SAVED_REASSESSED'
                    ? 'Η επαναφορά προς νέα απόφαση ολοκληρώθηκε επιτυχώς.'
                    : `${labels[action]} αποθηκεύτηκε. ` + (result.outcome === 'SAVED_REASSESSED'
                    ? 'Η απαιτούμενη επανεκτίμηση ολοκληρώθηκε.' : 'Δεν απαιτήθηκε επανεκτίμηση.'), confirmButtonText: 'Κλείσιμο' });
            return result;
        } catch (error) {
            const referenceCode = /^[A-Z][A-Z0-9_]{0,99}$/.test(error?.code || '')
                ? error.code : 'REST_PREVIEW_UNCONFIRMED';
            if (loading) { swal.close(); loader.hide(); loading = false; }
            const actionSaved = submitted && error.actionSaved !== false ? null : false;
            await showDialog({ icon: 'warning', title: submitted ? 'Η εκτέλεση χρειάζεται έλεγχο' : `Προεπισκόπηση — ${labels[action]}`, text: submitted || (action === 'TRANSFER' && transferFailure)
                ? failMessage(action, { code: error.code, actionSaved })
                : 'Η προετοιμασία της πράξης δεν ολοκληρώθηκε και η αποθήκευση δεν ξεκίνησε. 1. Ανανεώστε τα στοιχεία. 2. Ελέγξτε την επιλεγμένη ημέρα πριν επαναλάβετε. Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: ' + referenceCode + '.', confirmButtonText: 'Κλείσιμο' });
            return { outcome: actionSaved === null ? 'COMMIT_UNKNOWN' : 'NOT_SAVED', actionSaved };
        } finally {
            stopProcessing();
            if (loading) { swal.close(); loader.hide(); }
            if (button) button.disabled = wasDisabled;
            busy = false;
        }
    };
}));
