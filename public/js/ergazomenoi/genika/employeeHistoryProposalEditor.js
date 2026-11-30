'use strict';
(() => {
    const main = document.querySelector('.proposal-page'), importForm = document.getElementById('historyProposalImport');
    if (!main || !importForm) return;
    let form = document.getElementById('historyProposalEditor');
    const warning = document.getElementById('proposalSelectionWarning'), file = document.getElementById('proposalImportFile');
    const status = document.getElementById('proposalImportStatus'), issues = document.getElementById('proposalImportIssues');
    const pending = document.getElementById('proposalImportPending'), selectionStatus = document.getElementById('proposalSelectionStatus');
    const filename = document.getElementById('proposalImportFilename'), editorUrl = new URL(main.dataset.editorUrl, location.origin);
    const scopeContext = main.dataset.scopeContext;
    if (editorUrl.origin !== location.origin) return;
    let unsaved = false, busy = false, serial = 0, selectedFile = null, consent;
    let applyPreview = null, pendingApplication = null, pendingControls = [];
    const applyStatus = () => document.getElementById('proposalApplyStatus');
    const applyButton = () => document.getElementById('approveProposalApply');
    function invalidateApproval() {
        applyPreview = null;
        const problems = document.getElementById('proposalApplyIssues');
        if (problems) { problems.replaceChildren(); problems.hidden = true; }
        if (applyButton()) applyButton().disabled = true;
        const preview = document.getElementById('proposalApplyPreview');
        if (preview) { preview.replaceChildren(); preview.hidden = true; }
        if (applyStatus() && !pendingApplication) applyStatus().textContent = 'Οι συμπληρώσεις άλλαξαν. Απαιτείται νέος έλεγχος πριν από την εφαρμογή. Δεν αποθηκεύτηκε αλλαγή στο Ιστορικό.';
    }
    const applicationUrl = suffix => editorUrl.pathname.replace(/history-proposal-editor$/, `history-proposal-${suffix}`);
    function completion(all = false) {
        const controls = [...form.querySelectorAll('[data-edit-index]')];
        return { caseId: form.dataset.caseId, snapshotFingerprint: form.dataset.snapshot, context: form.dataset.context,
            changes: controls.filter(control => (control.tagName !== 'SELECT' || control.value !== 'current' || control.dataset.rawCompletion === 'true') && (all || control.dataset.rawCompletion === 'true' || control.dataset.edited === 'true' || ['EVIDENCE', 'DECLARATION'].includes(control.dataset.fieldId))).map(control => ({ index: Number(control.dataset.editIndex),
                value: control.dataset.clearUntil === 'true' ? 'Διαγραφή τιμής' : control.dataset.rawCompletion === 'true' && control.value ? JSON.parse(control.selectedOptions[0].dataset.rawValue) : control.multiple ? control.selectedOptions.length || control.dataset.explicitEmpty === 'true' ? [...control.selectedOptions].map(option => Number(option.value)) : '' : control.value })) };
    }
    function currentProposal() {
        return { selection: activeSelection(), completion: completion(form.dataset.operation === 'INSERT') };
    }
    async function applicationRequest(suffix, body) {
        const readOnly = ['apply-preview', 'apply-reconcile'].includes(suffix);
        const response = await editorRequest(applicationUrl(suffix), () => ({
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { readOnly });
        const result = await response.json().catch(() => null);
        if (!result || response.redirected) throw Error();
        if (!readOnly && response.status === 403 && result.code === 'CSRF_TOKEN_INVALID')
            return { success: false, saved: false, outcome: 'REJECTED', message: failure(
                'Η εφαρμογή σταμάτησε πριν από την αποθήκευση επειδή έληξε η επιβεβαίωση της σύνδεσης. Πατήστε «Έλεγχος πριν από την εφαρμογή» για νέα επαλήθευση.', 'CSRF_TOKEN_INVALID') };
        return result;
    }
    async function archiveHistoryRow() {
        const button = document.getElementById('archiveHistoryRow');
        if (busy || pendingApplication || !button) return;
        if (!window.Swal?.fire) {
            applyStatus().textContent = failure('Δεν φορτώθηκε η επιβεβαίωση διαγραφής. Ανοίξτε ξανά την καρτέλα.'); return;
        }
        const { release } = freezeControls();
        const style = icon => ({ icon, customClass: { popup: 'custom-swal-popup employee-maintenance-swal employee-history-deferral-popup employee-history-archive-popup',
            title: 'custom-title', htmlContainer: 'custom-html-container',
            confirmButton: `class-${icon === 'success' ? 'success' : icon === 'error' ? 'error' : 'warning'} custom-confirm-button custom-swal-button`,
            cancelButton: 'custom-cancel-button custom-swal-button' }, buttonsStyling: false });
        let sent = false;
        try {
            const answer = await window.Swal.fire({ ...style('warning'), titleText: 'Διαγραφή εγγραφής Ιστορικού',
                text: 'Η επιλεγμένη εγγραφή θα χαρακτηριστεί ολοκληρωμένη και θα αφαιρεθεί από το εμφανιζόμενο Ιστορικό του εργαζομένου. Τα εξαρτώμενα αρχεία και οι ήδη καταχωρισμένες κινήσεις δεν θα τροποποιηθούν. Επιθυμείτε να συνεχίσετε;',
                showCancelButton: true, confirmButtonText: 'Ναι', cancelButtonText: 'Όχι', focusCancel: true,
                allowOutsideClick: false });
            if (!answer.isConfirmed) return;
            const body = { ...JSON.parse(button.dataset.archive), confirmed: true };
            sent = true;
            const response = await editorRequest(applicationUrl('archive'), () => ({
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { readOnly: false });
            const result = await response.json();
            if (!response.ok || result.success !== true || result.saved !== true ||
                result.targetHistoryId !== body.targetHistoryId || result.state !== 'ARCHIVED_MANAGEMENT') {
                await window.Swal.fire({ ...style('error'), titleText: 'Η διαγραφή δεν ολοκληρώθηκε',
                    text: result.message || failure('Δεν επιβεβαιώθηκε η διαγραφή της εγγραφής.'), confirmButtonText: 'Κλείσιμο' }); return;
            }
            invalidateApproval(); markUnsaved(false);
            // Retire this exact row immediately; other tabs reload management
            // state from the server. No parent form save or renumbering occurs.
            try {
                const channel = new BroadcastChannel('payroll-history-archive');
                channel.postMessage({ employeeId: editorUrl.pathname.split('/')[3], targetHistoryId: result.targetHistoryId });
                channel.close();
            } catch { /* Refresh reads the same durable audit state. */ }
            document.getElementById('proposalEditorContent').replaceChildren();
            for (const option of document.querySelectorAll('#proposalSelection option'))
                if (option.value === `UPDATE:${result.targetHistoryId}`) option.remove();
            await window.Swal.fire({ ...style('success'), titleText: 'Η εγγραφή Ιστορικού διαγράφηκε',
                text: result.message, confirmButtonText: 'Κλείσιμο' });
            location.assign(editorUrl.pathname);
        } catch {
            applyStatus()?.replaceChildren(document.createTextNode(sent
                ? 'Δεν επιβεβαιώθηκε η απάντηση της διαγραφής. Δεν γνωρίζουμε αν αποθηκεύτηκε η αρχειοθέτηση.\n1. Ανοίξτε ξανά το Ιστορικό και ελέγξτε αν εμφανίζεται η εγγραφή.\n2. Αν το πρόβλημα παραμένει, ζητήστε έλεγχο από την τεχνική υποστήριξη.\nΚωδικός αναφοράς: ΙΣΤ-ΑΡΧΕΙΟ-ΣΥΝΔΕΣΗ.'
                : failure('Δεν ολοκληρώθηκε η επιβεβαίωση της διαγραφής.')));
        } finally { release(); }
    }
    function renderApplicationPreview(result) {
        const region = document.getElementById('proposalApplyPreview'); region.replaceChildren();
        const context = document.createElement('p');
        context.textContent = `Εργαζόμενος ${result.employeeCode} · ${result.operation} · ${result.historySequence ? `Εγγραφή ${result.historySequence}` : 'Νέα ιστορική εγγραφή'} · ${result.period.from} – ${result.period.to || 'χωρίς λήξη'}`;
        region.append(context);
        const scroll = document.createElement('div'); scroll.className = 'proposal-table-scroll'; scroll.tabIndex = 0;
        scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'Ακριβείς αλλαγές προς έγκριση');
        const table = document.createElement('table'), head = table.createTHead().insertRow();
        for (const text of ['Πεδίο', 'Αποθηκευμένο ΠΡΙΝ', 'ΜΕΤΑ προς έγκριση']) { const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = text; head.append(cell); }
        const body = table.createTBody();
        for (const item of result.rows) {
            const row = body.insertRow();
            for (const value of [item.sequence ? `Εγγραφή ${item.sequence} · ${item.field}` : item.field, item.before, item.after]) row.insertCell().textContent = value === null ? 'Κενό' :
                typeof value === 'boolean' ? value ? 'Ναι' : 'Όχι' : Array.isArray(value) ? JSON.stringify(value) : String(value);
        }
        scroll.append(table); region.append(scroll);
        const declaration = document.createElement('p'); declaration.textContent = `Έγκριση μεταβολών: ${result.declaration}`; region.append(declaration);
        const evidence = document.createElement('p'); evidence.textContent = `Αιτιολογία μεταβολών${result.departureCorrection ? '' : ' (προαιρετική)'}: ${result.evidence}`; region.append(evidence); region.hidden = false;
        if (!result.rows.length) {
            const notice = document.createElement('p');
            notice.textContent = 'Δεν ορίστηκε διαφορετική μη κενή τιμή ΜΕΤΑ. Η εφαρμογή θα καταγράψει την έγκριση της υπάρχουσας εγγραφής χωρίς μεταβολή των επιχειρησιακών πεδίων.';
            region.append(notice);
        }
        if (result.physicalWrites?.history.mode === 'CORRECTION_EDITION') {
            const notice = document.createElement('p');
            notice.textContent = 'Οι εγκεκριμένες τιμές θα καταγραφούν σε χωριστή διορθωτική έκδοση του Ιστορικού. Το πρωτότυπο, οι προστατευμένες περίοδοι και τα οικονομικά αποτελέσματα διατηρούνται αμετάβλητα.';
            region.append(notice);
        }
    }
    function showApplicationMessage(result) {
        applyStatus().textContent = result.message;
        if (result.departureGuidance !== true || typeof result.message !== 'string') return;
        const marker = '\nΚωδικός αναφοράς:', position = result.message.indexOf(marker);
        if (position < 0) return;
        applyStatus().textContent = result.message.slice(0, position);
        const details = document.createElement('details'), summary = document.createElement('summary');
        summary.textContent = 'Στοιχεία για την τεχνική υποστήριξη';
        details.append(summary, document.createTextNode(result.message.slice(position + 1)));
        applyStatus().append(details);
    }
    async function previewApplication() {
        if (busy || pendingApplication || !form?.reportValidity()) return;
        invalidateApproval(); const proposal = currentProposal(), { release } = freezeControls();
        applyStatus().textContent = 'Γίνεται νέος έλεγχος των τρεχόντων στοιχείων…';
        try {
            const result = await applicationRequest('apply-preview', proposal);
            if (!result.success || result.saved !== false || result.previewOnly !== true || !Array.isArray(result.rows) || !result.approval?.token) {
                showProblems(result.problems, document.getElementById('proposalApplyIssues'));
                showApplicationMessage({ ...result, message: result.message || failure('Δεν επιβεβαιώθηκε η προεπισκόπηση.') });
                return;
            }
            renderApplicationPreview(result); applyPreview = { proposal, result };
            applyStatus().textContent = result.departureCorrection ? result.message : result.message + (result.approved === false ? ' Με «Όχι» εμφανίζεται μόνο η αναγνωστική προεπισκόπηση.' : result.executionEnabled ? '' : ' Η πραγματική εφαρμογή παραμένει απενεργοποιημένη.');
        } catch { applyStatus().textContent = failure('Η προεπισκόπηση δεν φορτώθηκε.'); }
        finally { release(); if (applyButton()) applyButton().disabled = !applyPreview?.result.executionEnabled; }
    }
    function showPendingApplication() {
        if (!pendingControls.length) {
            pendingControls = [...main.querySelectorAll('[data-edit-index], #proposalSelection, #historyProposalImport input, #historyProposalImport button')]
                .map(control => [control, control.disabled]);
            pendingControls.forEach(([control]) => { control.disabled = true; });
        }
        document.getElementById('reconcileProposalApply').hidden = false;
        document.getElementById('previewProposalApply').disabled = true; applyButton().disabled = true;
    }
    async function executeApplication(reconcile = false) {
        if (busy || !reconcile && !applyPreview?.result.executionEnabled) return;
        if (!reconcile) {
            if (JSON.stringify(currentProposal()) !== JSON.stringify(applyPreview.proposal)) { invalidateApproval(); return; }
            pendingApplication = { proposal: applyPreview.proposal, approval: { token: applyPreview.result.approval.token, confirmed: true } };
        }
        if (!pendingApplication) return;
        const { id, release } = freezeControls();
        let advance = false;
        applyStatus().textContent = reconcile ? 'Ελέγχεται μόνο το αποθηκευμένο αποτέλεσμα…' : 'Επανελέγχονται και εφαρμόζονται οι συγκεκριμένες εγκεκριμένες αλλαγές…';
        try {
            const result = await applicationRequest(reconcile ? 'apply-reconcile' : 'apply', reconcile ?
                { proposal: pendingApplication.proposal, token: pendingApplication.approval.token } : pendingApplication);
            showApplicationMessage(result);
            if (result.success && result.outcome === 'COMMITTED' && result.saved === true &&
                (result.verification?.persisted !== true || result.verification.auditId !== result.auditId)) throw Error();
            if (result.success && result.outcome === 'COMMITTED' && result.saved === true &&
                result.verification?.persisted === true && result.verification.auditId === result.auditId &&
                ['APPROVED_RESOLVED', 'VERIFIED_RESOLVED', 'COMMITTED_REVIEW_REQUIRED'].includes(result.selectedCaseStatus)) {
                pendingApplication = null; applyPreview = null;
                advance = ['APPROVED_RESOLVED', 'VERIFIED_RESOLVED'].includes(result.selectedCaseStatus);
                markUnsaved(false);
                document.getElementById('proposalEditState').textContent = ['APPROVED_RESOLVED', 'VERIFIED_RESOLVED'].includes(result.selectedCaseStatus) ?
                    'Εγκεκριμένη — Ολοκληρωμένη. Η απόφαση επαληθεύτηκε με νέα ανάγνωση. Δεν απαιτείται επανεισαγωγή τους. ' +
                        (result.historyStatus === 'CLEAN' ? 'Το πλήρες Ιστορικό επαληθεύτηκε ως καθαρό.' : 'Άλλες εκκρεμότητες του Ιστορικού παραμένουν προς έλεγχο.') :
                    'Οι εγκεκριμένες αλλαγές αποθηκεύτηκαν. Η επιλεγμένη περίπτωση παραμένει προς έλεγχο με τα ήδη αποθηκευμένα ΜΕΤΑ. Ανοίξτε ξανά το Ιστορικό για τις συγκεκριμένες εκκρεμότητες.';
                document.getElementById('proposalActiveCase').textContent = ['APPROVED_RESOLVED', 'VERIFIED_RESOLVED'].includes(result.selectedCaseStatus) ?
                    'Εγκεκριμένη — Ολοκληρωμένη.' :
                    'Αποθηκευμένη επιλεγμένη περίπτωση — παραμένουν εκκρεμότητες επαλήθευσης.';
                const context = document.querySelector('#proposalCaseContent .proposal-context');
                if (context) context.textContent = 'Η οθόνη διατηρεί τα ΠΡΙΝ και ΜΕΤΑ της εγκεκριμένης ενέργειας. Για νέα επεξεργασία ανοίξτε το αποθηκευμένο αποτέλεσμα.';
                status.textContent = 'Τα συγκεκριμένα ΜΕΤΑ αποθηκεύτηκαν και επαναδιαβάστηκαν ανεξάρτητα από την προεπισκόπηση.';
                pending.textContent = result.historyStatus === 'CLEAN' ? 'Ο πλήρης έλεγχος επιβεβαίωσε καθαρό Ιστορικό.' :
                    'Το πλήρες Ιστορικό παραμένει προς έλεγχο. Οι υπόλοιπες εκκρεμότητες εμφανίζονται στο αποθηκευμένο αποτέλεσμα.';
                const fresh = new URL(editorUrl); fresh.searchParams.set('selection', `UPDATE:${result.targetHistoryId}`);
                const link = document.createElement('a'); link.id = 'openPersistedProposal'; link.href = fresh.href;
                link.className = 'btn btn-outline-secondary rounded-4'; link.textContent = 'Προβολή αποθηκευμένου αποτελέσματος';
                document.querySelector('.proposal-approval-actions').append(link);
                // Retain the reviewed values. The old snapshot cannot issue
                // another write; a fresh editor is a separate user action.
                document.getElementById('previewProposalApply').dataset.completed = 'true';
            } else if (!['UNKNOWN', 'COMMITTED_VERIFICATION_REQUIRED'].includes(result.outcome)) { pendingApplication = null; applyPreview = null; }
        } catch {
            applyStatus().textContent = 'Η επιβεβαίωση της εφαρμογής δεν έφθασε. Δεν γνωρίζουμε αν αποθηκεύτηκε η αλλαγή. Οι τοπικές συμπληρώσεις διατηρούνται.\n1. Μην επαναλάβετε την εφαρμογή και διατηρήστε ανοικτή την καρτέλα.\n2. Πατήστε «Έλεγχος αποτελέσματος» ή ζητήστε έλεγχο από διαχειριστή.\nΚωδικός αναφοράς: ΙΣΤ-ΕΓΚΡΙΣΗ-ΣΥΝΔΕΣΗ.';
        } finally {
            release(); applyButton().disabled = true;
            if (pendingApplication) showPendingApplication();
            else { pendingControls.forEach(([control, disabled]) => { control.disabled = disabled; }); pendingControls = [];
                document.getElementById('reconcileProposalApply').hidden = true;
                document.getElementById('previewProposalApply').disabled = document.getElementById('previewProposalApply').dataset.completed === 'true'; }
            if (document.getElementById('previewProposalApply').dataset.completed === 'true')
                form.querySelectorAll('[data-edit-index], #saveProposalXlsx').forEach(control => { control.disabled = true; });
            if (advance) {
                try {
                    const candidate = await fetchEditor('', id, undefined, true);
                    commitEditor(candidate, id); markUnsaved(false); clearImportResult();
                    selectionStatus.textContent = form ? 'Άνοιξε αυτόματα η επόμενη εγγραφή προς διόρθωση.' :
                        'Δεν υπάρχουν άλλες εγγραφές προς διόρθωση';
                    focusEditor();
                } catch {
                    selectionStatus.textContent = 'Οι αλλαγές αποθηκεύτηκαν και επαληθεύτηκαν, αλλά η επόμενη εγγραφή δεν φορτώθηκε. Οι εμφανιζόμενες συμπληρώσεις διατηρούνται.\n1. Διατηρήστε ανοικτή την καρτέλα.\n2. Επιλέξτε την επόμενη εγγραφή όταν αποκατασταθεί η σύνδεση.\nΚωδικός αναφοράς: ΙΣΤ-ΕΠΟΜΕΝΗ-ΣΥΝΔΕΣΗ.';
                }
            }
        }
    }
    // Reserve the actual fixed bar height, including wrapped buttons and status.
    // Rebind after case replacement so detached bars are never observed.
    const actionsObserver = new ResizeObserver(updateActionSpace);
    function updateActionSpace() {
        const height = form?.querySelector('.proposal-actions')?.getBoundingClientRect().height || 0;
        document.documentElement.style.setProperty('--proposal-actions-height', `${height}px`);
    }
    function observeActions() {
        actionsObserver.disconnect();
        const actions = form?.querySelector('.proposal-actions');
        if (actions) actionsObserver.observe(actions);
        updateActionSpace();
    }
    const activeSelection = () => document.getElementById('proposalActiveCase').dataset.selection;
    const select = () => document.getElementById('proposalSelection');
    const failure = (reason, code = 'EMPLOYEE_HISTORY_EDITOR_TRANSITION_FAILED') =>
        `${reason} Οι προηγούμενες συμπληρώσεις διατηρούνται. Δεν αποθηκεύτηκε καμία αλλαγή στη βάση.\n1. Διατηρήστε την τρέχουσα εργασία.\n2. Ελέγξτε την επιλογή και τη σύνδεση και επαναλάβετε.\nΚωδικός αναφοράς: ${code}.`;
    function freezeControls() {
        busy = true; const id = ++serial; main.setAttribute('aria-busy', 'true');
        const states = [form, importForm, document.getElementById('proposalCaseSelector')].filter(Boolean)
            .flatMap(node => [...node.querySelectorAll('input,select,textarea,button')]).map(control => [control, control.disabled]);
        states.forEach(([control]) => { control.disabled = true; });
        return { id, release() {
            states.forEach(([control, disabled]) => { control.disabled = disabled; });
            if (id === serial) { busy = false; main.setAttribute('aria-busy', 'false'); }
        } };
    }
    function markUnsaved(value) {
        if (value) invalidateApproval();
        unsaved = value;
        const state = document.getElementById('proposalEditState');
        if (state) state.textContent = value ? 'Υπάρχουν τοπικές συμπληρώσεις που δεν έχουν εξαχθεί σε XLSX. Δεν έχει γίνει αποθήκευση στη βάση.' :
            'Οι τιμές παραμένουν τοπικά στην καρτέλα. Δεν έχει γίνει αποθήκευση στη βάση.';
    }
    function confirmReplacement() {
        if (!unsaved) return Promise.resolve(true);
        return new Promise(resolve => { consent = resolve; warning.showModal(); });
    }
    function finishConsent(accepted) {
        const resolve = consent; consent = null; warning.close(); resolve?.(accepted);
    }
    document.getElementById('keepProposalEdits').addEventListener('click', () => finishConsent(false));
    document.getElementById('confirmProposalSwitch').addEventListener('click', () => finishConsent(true));
    warning.addEventListener('cancel', event => { event.preventDefault(); finishConsent(false); });
    warning.addEventListener('close', () => { if (consent) finishConsent(false); });
    function clearImportResult() { status.textContent = ''; issues.replaceChildren(); issues.hidden = true; pending.hidden = true; }
    function showProblems(problems, target = issues) {
        // These rows come only from actual server-side field rejections. Neither
        // BEFORE/AFTER differences nor provenance rows are diagnostics.
        if (!Array.isArray(problems) || !problems.length) return;
        const table = document.createElement('table'); table.className = 'proposal-issues';
        const caption = table.createCaption(); caption.textContent = 'Πεδία που χρειάζονται διόρθωση';
        const headings = [target === issues ? 'Πεδίο' : 'Πεδίο ή έλεγχος', 'Πρόβλημα', 'Απαιτούμενη ενέργεια'];
        const header = table.createTHead().insertRow();
        for (const label of headings) { const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; header.append(cell); }
        const body = table.createTBody();
        for (const item of problems) {
            if (!item || !['fieldId','field','problem','action'].every(key => typeof item[key] === 'string' && item[key])) continue;
            const row = body.insertRow();
            [item.field,[item.problem,item.cause].filter(Boolean).join(' '),item.action].forEach((text, i) => { const cell = row.insertCell(); cell.textContent = text; cell.dataset.label = headings[i]; });
        }
        if (body.rows.length) { target.replaceChildren(table); target.hidden = false; }
    }
    function focusEditor(showImportResult = false) {
        const title = document.getElementById('proposalEditorTitle');
        title?.focus({ preventScroll: true }); (showImportResult ? status : title)?.scrollIntoView({ block: 'start' });
    }
    async function fetchEditor(selection, id, expected, afterApplication = false) {
        if (typeof selection !== 'string' || selection && !/^(UPDATE:[a-f\d]{24}|INSERT:history-case-[A-Za-z\d_-]{24})$/i.test(selection)) throw new Error();
        const url = new URL(editorUrl); url.searchParams.delete('selection'); if (selection) url.searchParams.set('selection', selection);
        if (url.origin !== location.origin) throw new Error();
        const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { Accept: 'text/html' } });
        if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('text/html')) {
            const body = await response.json().catch(() => null);
            throw new Error(failure('Η εφαρμογή δεν επιβεβαίωσε το άνοιγμα της επιλεγμένης περίπτωσης.', body?.code));
        }
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const page = doc.querySelector('.proposal-page'), nextCase = doc.getElementById('proposalCaseContent'), nextEditor = doc.getElementById('proposalEditorContent');
        const nextForm = nextEditor?.querySelector('#historyProposalEditor'), active = nextCase?.querySelector('#proposalActiveCase');
        if (afterApplication) {
            const actual = active?.dataset.selection;
            if (typeof actual !== 'string' || actual && !/^(UPDATE:[a-f\d]{24}|INSERT:history-case-[A-Za-z\d_-]{24})$/i.test(actual)) throw Error();
            selection = actual;
            if (selection) url.searchParams.set('selection', selection);
            if (!nextForm && nextEditor?.dataset.noCorrections === 'true' && !nextCase?.querySelector('#proposalSelection') &&
                id === serial && scopeContext && page?.dataset.scopeContext === scopeContext && page.dataset.editorUrl === editorUrl.pathname)
                return { nextCase: document.importNode(nextCase, true), nextEditor: document.importNode(nextEditor, true), url };
        }
        const caseSelect = nextCase?.querySelector('#proposalSelection');
        const hasChoice = [...(caseSelect?.options || [])].some(option => option.value === selection);
        const exportUrl = new URL(editorUrl); exportUrl.pathname = exportUrl.pathname.replace(/history-proposal-editor$/, 'history-proposal.xlsx');
        if (selection) exportUrl.searchParams.set('selection', selection);
        if (id !== serial || !scopeContext || page?.dataset.scopeContext !== scopeContext || page.dataset.editorUrl !== editorUrl.pathname ||
            !nextForm || !active || active.dataset.selection !== selection || (caseSelect?.value || '') !== (hasChoice ? selection : '') ||
            !nextForm.dataset.caseId || !nextForm.dataset.snapshot || !nextForm.dataset.context || !nextForm.dataset.filename ||
            active.dataset.caseId !== nextForm.dataset.caseId || active.dataset.snapshot !== nextForm.dataset.snapshot ||
            new URL(nextForm.dataset.exportUrl, location.origin).href !== exportUrl.href)
            throw new Error(failure('Η νέα περίπτωση δεν συμφωνεί με τα επαληθευμένα στοιχεία. Η μετάβαση σταμάτησε.'));
        if (expected && (nextForm.dataset.caseId !== expected.caseId || nextForm.dataset.snapshot !== expected.snapshotFingerprint))
            throw Error(failure('Τα αρχικά στοιχεία ή η ιστορική περίπτωση άλλαξαν. Ο έλεγχος σταμάτησε.', 'EMPLOYEE_HISTORY_XLSX_STALE'));
        return { nextCase: document.importNode(nextCase, true), nextEditor: document.importNode(nextEditor, true), url,
            token: doc.querySelector('meta[name="csrf-token"]')?.content, context: nextForm.dataset.context };
    }
    async function refreshEditorCredentials() {
        if (!form) throw Error(failure('Δεν υπάρχει επαληθευμένη περίπτωση για ανανέωση σύνδεσης.'));
        const candidate = await fetchEditor(activeSelection(), serial, {
            caseId: form.dataset.caseId, snapshotFingerprint: form.dataset.snapshot });
        if (!candidate.token || candidate.context !== form.dataset.context)
            throw Error(failure('Η σύνδεση ή τα αρχικά στοιχεία άλλαξαν. Η ανανέωση σταμάτησε.', 'EMPLOYEE_HISTORY_EDITOR_SESSION_CHANGED'));
        // Do not replace the form: typed/imported AFTER values and edit markers
        // remain untouched. The HMAC binds actor, session, team, company and id.
        document.querySelector('meta[name="csrf-token"]').content = candidate.token;
        window.__CSRF_TOKEN__ = candidate.token;
        form.dataset.context = candidate.context;
    }
    async function editorRequest(url, build, { readOnly = true, preflight = false } = {}) {
        const target = new URL(url, location.origin);
        if (target.origin !== location.origin) throw Error();
        if (preflight) await refreshEditorCredentials();
        const send = () => {
            const options = build();
            const headers = new Headers(options.headers);
            headers.set('X-CSRF-Token', document.querySelector('meta[name="csrf-token"]').content);
            return fetch(target, { ...options, method: 'POST', credentials: 'same-origin', redirect: 'error', headers });
        };
        let response = await send();
        if (readOnly && response.status === 403) {
            const rejected = await response.clone().json().catch(() => null);
            // Only the CSRF middleware's exact response authorizes a safe replay.
            if (rejected?.code === 'CSRF_TOKEN_INVALID' ||
                rejected?.error === 'CSRF validation failed' && rejected?.message === 'Invalid or missing CSRF token') {
                await refreshEditorCredentials();
                response = await send();
            }
        }
        return response;
    }
    function commitEditor(candidate, id) {
        if (id !== serial) throw new Error();
        // All network, scope, case, snapshot and value checks finish before this
        // synchronous replacement. The file input stays in the original DOM.
        history.replaceState(null, '', candidate.url.pathname + candidate.url.search);
        document.getElementById('proposalCaseContent').replaceWith(candidate.nextCase);
        document.getElementById('proposalEditorContent').replaceWith(candidate.nextEditor);
        form = document.getElementById('historyProposalEditor'); filterCatalogs(); observeActions();
        invalidateApproval();
    }
    async function switchCase(selection) {
        if (select()) select().value = activeSelection();
        if (busy || pendingApplication || selection === activeSelection()) return;
        const { id, release } = freezeControls();
        selectionStatus.textContent = 'Άνοιγμα επιλεγμένης περίπτωσης…';
        try {
            if (!await confirmReplacement()) { selectionStatus.textContent = 'Η μετάβαση ακυρώθηκε. Οι προηγούμενες συμπληρώσεις διατηρούνται. Δεν αποθηκεύτηκε καμία αλλαγή στη βάση.'; return; }
            const candidate = await fetchEditor(selection, id); filterCatalogs(candidate.nextEditor.querySelector('form'));
            commitEditor(candidate, id); markUnsaved(false); clearImportResult();
            selectionStatus.textContent = 'Άνοιξε η επιλεγμένη περίπτωση. Δεν αποθηκεύτηκε καμία αλλαγή στη βάση.'; focusEditor();
        } catch (error) {
            selectionStatus.textContent = error.message?.includes('Κωδικός αναφοράς:') ? error.message : failure('Η επιλεγμένη περίπτωση δεν φορτώθηκε.');
        } finally { if (select()) select().value = activeSelection(); release(); }
    }
    function prepareImportedValues(payload, targetForm) {
        const controls = [...targetForm.querySelectorAll('[data-field-id][data-edit-index]')];
        const byField = new Map(controls.map(control => [control.dataset.fieldId, control]));
        if (!Array.isArray(payload.values) || payload.values.length !== controls.length || byField.size !== controls.length) throw new Error();
        const values = new Map();
        for (const item of payload.values) {
            if (!item || !byField.has(item.fieldId) || values.has(item.fieldId) || !Object.hasOwn(item, 'value')) throw new Error();
            values.set(item.fieldId, item.value);
        }
        // Resolve against raw option values and the complete imported parent set.
        // The DOM remains untouched until every field has passed this preflight.
        return controls.map(control => {
            const raw = values.get(control.dataset.fieldId);
            const clearing = control.dataset.fieldId === 'hmeromhnia_isxyos_oron_ergasias_eos' && raw === 'Διαγραφή τιμής';
            let value = raw === null || clearing ? '' : raw, historical;
            if (control.tagName === 'SELECT') {
                if (control.multiple) {
                    if (raw !== null && (!Array.isArray(raw) || new Set(raw).size !== raw.length)) throw new Error();
                    value = (raw || []).map(item => {
                        const options = [...control.options].filter(option => option.dataset.rawValue === JSON.stringify(item));
                        if (options.length !== 1) throw new Error();
                        return options[0].value;
                    });
                } else if (raw !== null) {
                    const parents = (control.dataset.parents || '').split(',').filter(Boolean);
                    const key = parents.map(index => {
                        const parent = controls.find(item => item.dataset.editIndex === index);
                        if (!parent) throw new Error();
                        return values.get(parent.dataset.fieldId) ?? JSON.parse(parent.dataset.recordedRaw || 'null') ?? '';
                    }).join('');
                    const options = [...control.options].filter(option => option.dataset.rawValue === JSON.stringify(raw) &&
                        (!parents.length || option.dataset.parent === key));
                    if (!options.length && control.dataset.rawCompletion === 'true' && typeof raw === 'string') {
                        historical = document.createElement('option');
                        historical.value = `historical-${control.options.length}`; historical.textContent = raw;
                        historical.dataset.rawValue = JSON.stringify(raw); historical.disabled = true;
                        options.push(historical);
                    }
                    if (options.length !== 1) throw new Error();
                    value = options[0].value;
                }
            } else {
                if (raw !== null && (control.dataset.type === 'Number' ? typeof raw !== 'number' || !Number.isFinite(raw) : typeof raw !== 'string')) throw new Error();
                value = String(value);
                const probe = control.cloneNode(true); probe.value = value;
                if (probe.value !== value) throw new Error();
            }
            return { control, value, raw, historical, clearing };
        });
    }
    function filterCatalogs(targetForm = form) {
        window.refreshProposalDropdowns?.();
        for (const select of targetForm?.querySelectorAll('select[data-parents]') || []) {
            const parents = select.dataset.parents.split(',').filter(Boolean);
            if (!parents.length) continue;
            const key = parents.map(index => {
                const parent = targetForm.querySelector(`[data-edit-index="${index}"]`);
                return parent?.selectedOptions[0]?.dataset.code || JSON.parse(parent?.dataset.recordedRaw || 'null') || '';
            }).join('');
            for (const option of select.options) {
                if (!option.value || option.value === 'current') continue;
                option.hidden = option.dataset.parent !== key; option.disabled = option.hidden;
            }
        }
    }
    async function importXlsx() {
        if (busy || pendingApplication) return;
        clearImportResult();
        const currentFile = selectedFile;
        if (!currentFile) { status.textContent = failure('Δεν έχει επιλεγεί XLSX. Πατήστε «Επιλέξτε αρχείο».', 'EMPLOYEE_HISTORY_XLSX_IMPORT_FORMAT'); return; }
        const { id, release } = freezeControls();
        status.textContent = 'Γίνεται αναγνωστικός έλεγχος του XLSX…';
        try {
            if (currentFile.size > 5 * 1024 * 1024) throw new Error(failure('Το XLSX υπερβαίνει τα 5 MB.', 'EMPLOYEE_HISTORY_XLSX_IMPORT_SIZE'));
            const data = new FormData(); data.append('proposal', currentFile);
            const response = await editorRequest(importForm.dataset.importUrl, () => ({ body: data }));
            const result = await response.json().catch(() => null);
            if (id !== serial) return;
            if (!response.ok || !result?.success || result.previewOnly !== true || result.executionEnabled !== false || result.saved !== false || result.historyStatus !== 'REVIEW_REQUIRED') {
                showProblems(result?.problems);
                throw new Error(result?.message?.includes('Κωδικός αναφοράς:') ? result.message : failure('Το XLSX απορρίφθηκε από την εφαρμογή.', result?.code));
            }
            const payload = result.editorValues;
            if (!payload || typeof payload.caseId !== 'string' || typeof payload.snapshotFingerprint !== 'string' || typeof result.editorSelection !== 'string') throw new Error();
            let candidate;
            if (!form || payload.caseId !== form.dataset.caseId || payload.snapshotFingerprint !== form.dataset.snapshot || result.editorSelection !== activeSelection())
                candidate = await fetchEditor(result.editorSelection, id, payload);
            const targetForm = candidate ? candidate.nextEditor.querySelector('#historyProposalEditor') : form;
            if (payload.caseId !== targetForm.dataset.caseId || payload.snapshotFingerprint !== targetForm.dataset.snapshot) throw new Error();
            const prepared = prepareImportedValues(payload, targetForm);
            if (!await confirmReplacement()) { status.textContent = 'Η φόρτωση ακυρώθηκε. Οι προηγούμενες συμπληρώσεις και το επιλεγμένο XLSX διατηρούνται. Δεν αποθηκεύτηκε καμία αλλαγή στη βάση.'; return; }
            if (id !== serial) return;
            for (const { control, value, raw, historical, clearing } of prepared) {
                if (historical) control.append(historical);
                if (control.multiple) for (const option of control.options) option.selected = value.includes(option.value);
                else control.value = value;
                control.dataset.clearUntil = String(clearing);
                const clearStatus = targetForm.querySelector(`[data-clear-until-status="${control.dataset.editIndex}"]`);
                if (clearStatus) clearStatus.textContent = clearing ? 'Θα αποθηκευτεί κενό μετά την έγκριση.' : '';
                control.dataset.edited = 'true'; control.dataset.importedNull = String(raw === null);
                control.dataset.explicitEmpty = String(Array.isArray(raw) && raw.length === 0);
            }
            filterCatalogs(targetForm);
            if (candidate) commitEditor(candidate, id);
            markUnsaved(true); selectionStatus.textContent = '';
            status.textContent = `Ο έλεγχος ολοκληρώθηκε επιτυχώς. Τα ΜΕΤΑ φορτώθηκαν ${result.operation === 'UPDATE' ? `στα πεδία της ιστορικής εγγραφής ${result.historySequence || 'χωρίς αρίθμηση'}` : 'στα πεδία της επιλεγμένης ελλείπουσας περιόδου'}. Δεν πραγματοποιήθηκε αποθήκευση στη βάση.`;
            pending.textContent = `Το Ιστορικό παραμένει προς έλεγχο. ${Number.isInteger(result.pendingCases) ? `${result.pendingCases} άλλες περιπτώσεις παραμένουν εκκρεμείς.` : 'Ενδέχεται να υπάρχουν άλλες εκκρεμείς περιπτώσεις.'}`;
            pending.hidden = false; focusEditor(true);
        } catch (error) {
            status.textContent = error.message?.includes('Κωδικός αναφοράς:') ? error.message : failure('Δεν επιβεβαιώθηκαν η φόρτωση ή η απάντηση της εφαρμογής.', 'EMPLOYEE_HISTORY_XLSX_IMPORT_RESPONSE');
        } finally { if (select()) select().value = activeSelection(); release(); }
    }
    document.getElementById('chooseProposalFile').addEventListener('click', () => { if (!busy) file.click(); });
    file.addEventListener('change', () => {
        if (busy || pendingApplication) return;
        selectedFile = file.files[0] || null;
        filename.textContent = selectedFile?.name || 'Δεν έχει επιλεγεί αρχείο';
        if (selectedFile) importXlsx();
    });
    importForm.addEventListener('submit', event => { event.preventDefault(); importXlsx(); });
    function edited(event) {
        if (busy || !event.target.matches('#historyProposalEditor [data-edit-index]')) return;
        event.target.dataset.clearUntil = 'false';
        const clearStatus = form.querySelector(`[data-clear-until-status="${event.target.dataset.editIndex}"]`);
        if (clearStatus) clearStatus.textContent = '';
        event.target.dataset.edited = 'true'; delete event.target.dataset.importedNull; delete event.target.dataset.explicitEmpty; markUnsaved(true);

    }
    main.addEventListener('input', edited);
    main.addEventListener('change', event => {
        if (event.target.id === 'proposalSelection') { switchCase(event.target.value); return; }
        edited(event); if (!busy && form?.contains(event.target)) filterCatalogs();
    });
    main.addEventListener('submit', event => {
        if (event.target.id === 'proposalCaseSelector' || event.target.id === 'historyProposalEditor') event.preventDefault();
    });
    main.addEventListener('click', event => {
        const clear = event.target.closest('button[data-clear-until]');
        if (clear && !busy && !pendingApplication) {
            const control = form.querySelector(`[data-edit-index="${clear.dataset.clearUntil}"]`);
            control.value = ''; control.dataset.clearUntil = 'true'; control.dataset.edited = 'true';
            clear.setAttribute('aria-pressed', 'true');
            form.querySelector(`[data-clear-until-status="${clear.dataset.clearUntil}"]`).textContent = 'Θα αποθηκευτεί κενό μετά την έγκριση.';
            markUnsaved(true);
        }
        if (event.target.closest('#archiveHistoryRow')) archiveHistoryRow();
        if (event.target.closest('#saveProposalXlsx')) saveProposal();
        if (event.target.closest('#previewProposalApply')) previewApplication();
        if (event.target.closest('#approveProposalApply')) executeApplication();
        if (event.target.closest('#reconcileProposalApply')) executeApplication(true);
    });
    window.addEventListener('beforeunload', event => { if (unsaved || pendingApplication) { event.preventDefault(); event.returnValue = ''; } });
    filterCatalogs(); observeActions();
    function download(blob) {
        const url = URL.createObjectURL(blob), anchor = document.createElement('a');
        anchor.href = url; anchor.download = form.dataset.filename; anchor.hidden = true;
        document.body.append(anchor); anchor.click(); anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    async function validateXlsx(blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer()), view = new DataView(bytes.buffer);
        const invalid = () => { throw Error(failure('Η παραγωγή XLSX επέστρεψε κενό ή μη έγκυρο αρχείο. Δεν ξεκίνησε τοπική λήψη.', 'EMPLOYEE_HISTORY_XLSX_INVALID')); };
        if (bytes.length < 22 || view.getUint32(0, true) !== 0x04034b50) invalid();
        // Verify a complete ZIP central directory, its bounds and the mandatory
        // OOXML parts. A ZIP signature alone would accept truncated/error bodies.
        let end = bytes.length - 22;
        while (end >= Math.max(0, bytes.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end--;
        if (end < Math.max(0, bytes.length - 65557) || end + 22 + view.getUint16(end + 20, true) !== bytes.length) invalid();
        const count = view.getUint16(end + 10, true), size = view.getUint32(end + 12, true), offset = view.getUint32(end + 16, true);
        if (!count || view.getUint16(end + 4, true) || view.getUint16(end + 6, true) ||
            view.getUint16(end + 8, true) !== count || offset + size !== end) invalid();
        const parts = new Map(); let cursor = offset;
        for (let i = 0; i < count; i++) {
            if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) invalid();
            const length = view.getUint16(cursor + 28, true), extra = view.getUint16(cursor + 30, true), comment = view.getUint16(cursor + 32, true);
            const local = view.getUint32(cursor + 42, true), compressed = view.getUint32(cursor + 20, true);
            const method = view.getUint16(cursor + 10, true), name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + length));
            if (cursor + 46 + length + extra + comment > end || local + 30 > offset || view.getUint32(local, true) !== 0x04034b50 ||
                local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true) + compressed > offset ||
                ![0, 8].includes(method) || view.getUint16(cursor + 8, true) & 1 || view.getUint16(local + 8, true) !== method || parts.has(name) ||
                view.getUint16(local + 26, true) !== length ||
                new TextDecoder().decode(bytes.subarray(local + 30, local + 30 + length)) !== name) invalid();
            parts.set(name, view.getUint32(cursor + 24, true));
            cursor += 46 + length + extra + comment;
        }
        if (cursor !== end || !['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'].every(name => parts.get(name) > 0)) invalid();
    }
    async function saveProposal() {
        const status = document.getElementById('proposalSaveStatus');
        if (busy || !form.reportValidity()) return;
        // Freeze the current edits until this file has been generated/saved.
        const changes = completion().changes;
        const { release } = freezeControls();
        status.textContent = 'Δημιουργία αρχείου με τις συμπληρωμένες τιμές…';
        try {
            const response = await editorRequest(form.dataset.exportUrl, () => ({
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ caseId: form.dataset.caseId, snapshotFingerprint: form.dataset.snapshot,
                    context: form.dataset.context, changes }) }), { preflight: true });
            if (response.status !== 200 || response.redirected || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
                const body = await response.json().catch(() => null);
                throw new Error(body?.message || 'Η αποθήκευση XLSX σταμάτησε επειδή η σύνδεση ή η απάντηση της εφαρμογής δεν επιβεβαιώθηκε. Δεν αποθηκεύτηκε αλλαγή στην εφαρμογή ή συμπληρωμένο αρχείο.\n1. Διατηρήστε την καρτέλα ανοικτή.\n2. Συνδεθείτε ξανά σε άλλη καρτέλα και επαναλάβετε την αποθήκευση.\nΚωδικός αναφοράς: ΙΣΤ-XLSX-ΣΥΝΔΕΣΗ.');
            }
            const encodedName = response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
            if (!encodedName || decodeURIComponent(encodedName) !== form.dataset.filename)
                throw new Error('Ζητήσατε αποθήκευση XLSX, αλλά το όνομα της απάντησης δεν συμφωνεί με την επιλεγμένη πρόταση. Η αποθήκευση σταμάτησε. Δεν αποθηκεύτηκε αλλαγή στην εφαρμογή ή συμπληρωμένο αρχείο.\n1. Διατηρήστε τις συμπληρώσεις στην τρέχουσα καρτέλα.\n2. Ανοίξτε νέα πρόταση σε άλλη καρτέλα και συγκρίνετε τα στοιχεία.\nΚωδικός αναφοράς: ΙΣΤ-XLSX-ΟΝΟΜΑ.');
            const blob = await response.blob();
            await validateXlsx(blob);
            // Browser downloads retain the generated bytes without requiring
            // transient user activation. No local destination exists before this.
            download(blob);
            status.textContent = 'Το ελεγμένο XLSX παραδόθηκε στο πρόγραμμα περιήγησης για λήψη. Ελέγξτε ότι ολοκληρώθηκε στις λήψεις σας. Οι συμπληρώσεις διατηρούνται στην καρτέλα. Δεν αποθηκεύτηκε αλλαγή στην εφαρμογή.';


        } catch (error) {
            status.textContent = error.message?.includes('Κωδικός αναφοράς:') ? error.message :
                'Η αποθήκευση XLSX σταμάτησε λόγω προβλήματος επικοινωνίας. Οι συμπληρώσεις παραμένουν στην καρτέλα. Δεν αποθηκεύτηκε αλλαγή στην εφαρμογή και δεν επιβεβαιώθηκε αποθήκευση αρχείου.\n1. Ελέγξτε τη σύνδεσή σας.\n2. Πατήστε ξανά «Αποθήκευση XLSX στον υπολογιστή».\nΚωδικός αναφοράς: ΙΣΤ-XLSX-ΔΙΚΤΥΟ.';
        } finally { release(); }
    }
})();
