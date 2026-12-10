'use strict';
(function () {
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const defaultReason = 'Επανεξέταση και διόρθωση των απολογιστικών χρονικών διαστημάτων βάσει των πραγματικών και εγκεκριμένων στοιχείων απασχόλησης, με διατήρηση του αρχικού οριστικοποιημένου αποτελέσματος.';
    const dateEl = value => String(value || '').slice(0, 10).split('-').reverse().join('/');
    const intervalHtml = intervals => (intervals || []).map(({ start, end }) => `${escape(start)} – ${escape(end)}`).join('<br>');
    function submissionContext(scope, submission) {
        const labels = { SUCCESS: 'Επιτυχής ενεργή υποβολή', FAILED: 'Αποτυχημένη απόπειρα',
            UNKNOWN: 'Εκκρεμεί επιβεβαίωση', NOT_RECORDED: 'Δεν βρέθηκε καταγεγραμμένη υποβολή' };
        return '<dl class="wto-revision-context">' +
            `<div><dt>Περίοδος</dt><dd>${escape(dateEl(scope.apo_hmeromhnia))} – ${escape(dateEl(scope.eos_hmeromhnia))}</dd></div>` +
            `<div><dt>Παράρτημα</dt><dd>${escape(scope.ypokatasthma)}</dd></div>` +
            `<div><dt>Κατάσταση WTODailyA</dt><dd>${escape(labels[submission?.status] || labels.NOT_RECORDED)}</dd></div>` +
            (submission?.protocol ? `<div><dt>Πρωτόκολλο</dt><dd>${escape(submission.protocol)}</dd></div>` : '') + '</dl>';
    }
    const defaultEvidence = 'Πραγματοποιήθηκε έλεγχος της προηγούμενης απόπειρας WTODailyA στο ΕΡΓΑΝΗ. Η απόπειρα απορρίφθηκε και δεν καταχωρίστηκε επιτυχής υποβολή ή αριθμός πρωτοκόλλου.';
    const hasIntervals = row => ['zeugos1', 'zeugos2', 'zeugos3'].some(key => String(row?.[key] || '').replace(/[\s—–-]/g, '').length > 0);
    const duration = option => { const minute = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
        const total = (minute(option.end) - minute(option.start) + 1440) % 1440;
        return `${Math.floor(total / 60)} ώρες και ${total % 60} λεπτά`; };
    const pairs = row => ['01', '02', '03'].map(pair => {
        const start = row?.[`apo_ora_${pair}_apologistika`];
        const end = row?.[`eos_ora_${pair}_apologistika`];
        return start || end ? `${escape(start)}–${escape(end)}` : '';
    }).filter(Boolean).join('<br>');
    function toggleUnchanged(event) {
        const checkbox = event.currentTarget.querySelector('#wto-show-unchanged');
        if (!checkbox) return;
        event.currentTarget.querySelectorAll('[data-wto-unchanged]').forEach(node => { node.hidden = !checkbox.checked; });
    }
    function comparisonHtml(preview, allowUnchanged) {
        const rows = preview.comparison_rows || [];
        const originalLabel = preview.comparison_source === 'SUBMITTED' ? 'υποβληθέν' : 'οριστικοποιημένο';
        const content = rows.map(row => {
            if (!allowUnchanged && !row.changed && !row.unresolved) return '';
            return `<tr ${row.changed || row.unresolved ? '' : 'data-wto-unchanged hidden'}>
                <td>${escape(row.employee_code)} ${escape(row.employee_name)}</td><td>${escape(dateEl(row.date))}</td>
                <td>${intervalHtml(row.declared)}</td><td>${intervalHtml(row.cards)}</td>
                <td>${intervalHtml(row.before)}</td>
                <td class="${row.changed ? 'wto-revision-changed' : ''}">${row.unresolved ?
                    'Απαιτείται έλεγχος' : intervalHtml(row.after) || (row.before.length ? 'Χωρίς διαστήματα' : '')}</td></tr>`;
        }).join('');
        return (allowUnchanged ? '<label class="wto-revision-option"><input id="wto-show-unchanged" type="checkbox"> Εμφάνιση και αμετάβλητων ημερών</label>' : '') +
            (!rows.some(row => row.changed || row.unresolved) ? '<p>Δεν εντοπίστηκαν διαφορές Απολογιστικού.</p>' : '') +
            '<div class="wto-revision-table-wrap" tabindex="0" role="region" aria-label="Σύγκριση απολογιστικών διαστημάτων">' +
            '<table class="table table-sm wto-revision-table"><thead><tr><th>Εργαζόμενος</th><th>Ημερομηνία</th><th>Προδηλωμένο</th><th>Κάρτες</th>' +
            `<th>Αρχικό Απολογιστικό (${originalLabel})</th><th>Διορθωμένο Απολογιστικό</th></tr></thead><tbody>` +
            content + '</tbody></table></div>';
    }
    function reportHtml(preview, allowUnchanged = false) {
        if (preview.comparison_rows) return comparisonHtml(preview, allowUnchanged);
        const before = preview.before_report?.rows || [];
        const after = new Map((preview.control_report?.rows || []).map(row => [row.source_record_id, row]));
        const unresolved = new Set((preview.unresolved || []).map(row => row.row_id));
        return '<div class="wto-revision-table-wrap" tabindex="0" aria-label="Συνολική προεπισκόπηση περιόδου">' +
            '<table class="table table-sm wto-revision-table"><thead><tr><th>Εργαζόμενος</th><th>Ημερομηνία</th><th>ΠΡΙΝ — Παγωμένα</th><th>ΜΕΤΑ — Διορθωτική έκδοση</th></tr></thead><tbody>' +
            before.filter(row => hasIntervals(row) || hasIntervals(after.get(row.source_record_id))).map(row => {
                const next = after.get(row.source_record_id) || {};
                const intervals = item => [item.zeugos1, item.zeugos2, item.zeugos3]
                    .filter(value => value && value !== '—').map(escape).join('<br>');
                return `<tr><td>${escape(row.kodikos)} · ${escape(row.eponymo)} ${escape(row.onoma)}</td>` +
                    `<td>${escape(row.hmeromhnia)}</td><td>${intervals(row)}</td>` +
                    `<td>${unresolved.has(row.source_record_id) ? 'Απαιτείται επιλογή πραγματικών ωρών' : intervals(next)}</td></tr>`;
            }).join('') + '</tbody></table></div>';
    }
    function jsonHtml(payload, label) {
        return payload ? `<details class="wto-revision-json"><summary>${escape(label)}</summary><pre tabindex="0">${escape(JSON.stringify(payload, null, 2))}</pre></details>` : '';
    }
    function editableRows(preview) {
        const unresolved = preview.unresolved || [];
        const ids = new Set(unresolved.map(row => row.row_id));
        const legacy = new Map([...unresolved, ...(preview.editable_rows || []).filter(row => !ids.has(row.row_id))]
            .map(row => [row.row_id, row]));
        if (!preview.comparison_rows) return [...legacy.values()].map(row => ({ ...row, optional: !ids.has(row.row_id) }));
        return preview.comparison_rows.filter(row => row.editable).map(row => ({
            ...legacy.get(row.row_id), ...row,
            optional: !row.unresolved, options: legacy.get(row.row_id)?.options || []
        })).sort((a, b) => Number(a.optional) - Number(b.optional) || Number(b.changed) - Number(a.changed));
    }
    function choicesHtml(preview) {
        return editableRows(preview).map((row, index) => {
            const employee = preview.before_report?.rows.find(item => item.source_record_id === row.row_id);
            const name = row.employee_name || [employee?.eponymo, employee?.onoma].filter(Boolean).join(' ');
            const label = `${escape(name)} · ${escape(dateEl(row.date))}`;
            const original = row.before instanceof Array ? intervalHtml(row.before) : pairs(row.before);
            const keep = row.optional && row.after ? `<label class="wto-revision-option"><input type="radio" name="wto-choice-${index}" value="keep"> Διατήρηση διορθωμένης εικόνας</label>` : '';
            const keepOriginal = row.optional && row.changed && Array.isArray(row.before) && row.before.length
                ? `<label class="wto-revision-option"><input type="radio" name="wto-choice-${index}" value="original"> Διατήρηση αρχικών διαστημάτων</label>` : '';
            const choices = row.optional ? '' : row.options.map(option => `<label class="wto-revision-option"><input type="radio" name="wto-choice-${index}" value="${option.pairNumber}"> Διατήρηση ${escape(option.start)}–${escape(option.end)} (${duration(option)}) και αφαίρεση των άλλων ζευγών</label>`).join('');
            const manual = `<details class="wto-revision-manual"><summary>Χειροκίνητη διόρθωση διαστημάτων</summary>
                <label class="wto-revision-option"><input type="radio" name="wto-choice-${index}" value="manual"> Χρήση των ακόλουθων διαστημάτων</label>
                ${[0, 1, 2].map(pair => `<div class="wto-revision-time-pair"><span>Διάστημα ${pair + 1}</span><label>Από <input type="time" id="wto-manual-${index}-${pair}-start" value="${row.optional ? escape(row.after?.[pair]?.start || '') : ''}"></label><label>Έως <input type="time" id="wto-manual-${index}-${pair}-end" value="${row.optional ? escape(row.after?.[pair]?.end || '') : ''}"></label></div>`).join('')}</details>`;
            const editor = `<fieldset class="wto-revision-choice"><legend>${label}</legend>
                ${original ? '<p>Αρχικά διαστήματα<br>' + original + '</p>' : ''}
                ${keep}${keepOriginal}${choices}${manual}
                <label class="wto-revision-option"><input type="radio" name="wto-choice-${index}" value="remove"> Πλήρης αφαίρεση διαστημάτων από την πρόταση</label>
                <label class="wto-revision-option"><input type="checkbox" id="wto-hours-confirm-${index}"> Επιβεβαιώνω την επιλογή διαστημάτων για την ημέρα.</label></fieldset>`;
            return row.optional ? `<details ${row.changed ? '' : 'data-wto-unchanged hidden'}><summary>Επιλογές · ${label}</summary>${editor}</details>` : editor;
        }).join('');
    }
    async function open({ scope, getScope, csrfToken, showDialog, failure = null }) {
        const unchangedScope = () => {
            if (getScope && JSON.stringify(getScope()) !== JSON.stringify(scope)) {
                throw new Error('Η επιλεγμένη περίοδος ή το παράρτημα άλλαξε. 1. Κλείστε την προεπισκόπηση. 2. Ανοίξτε τη ξανά για τη σωστή περίοδο. Δεν αποθηκεύτηκε αλλαγή.');
            }
        };
        const post = async (action, command) => {
            unchangedScope();
            const response = await fetch(`/api/prodhlomena-oraria/review/period-control/submission/revision/${action}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'CSRF-Token': csrfToken },
                body: JSON.stringify({ ypokatasthma: scope.ypokatasthma, ...command })
            });
            const result = await response.json();
            if (!response.ok || !result.success) throw new Error(result.message ||
                'Η ενέργεια δεν επιβεβαιώθηκε. 1. Ζητήστε έλεγχο της διορθωτικής έκδοσης. 2. Επαναλάβετε μόνο αφού επιβεβαιωθεί η κατάστασή της. Η κατάσταση αποθήκευσης χρειάζεται επιβεβαίωση. Δεν στάλθηκε υποβολή.');
            return result;
        };
        const approved = await post('current', {});
        if (approved.submission?.status === 'SUCCESS') failure = null;
        if (failure?.rejected_payload) {
            await showDialog({ title: 'Περιεχόμενο προηγούμενης απόπειρας', customClass: { popup: 'wto-revision-swal' },
                html: '<div class="wto-revision-content"><p>' + escape(failure.message || '') + '</p>' +
                    jsonHtml(failure.rejected_payload, 'Πλήρες JSON προηγούμενης απόπειρας — μόνο για ανάγνωση') + '</div>',
                confirmButtonText: 'Συνέχεια στον έλεγχο', showCancelButton: true, cancelButtonText: 'Κλείσιμο' }).then(result => {
                    if (!result.isConfirmed) failure = { submission_outcome: 'CANCELLED' };
                });
        }
        if (failure?.reconciliation_required || failure?.code === 'WTODAILY_RECONCILIATION_REQUIRED') failure.submission_outcome = 'UNKNOWN';
        if (failure && ['UNKNOWN', 'CANCELLED'].includes(failure.submission_outcome)) {
            if (failure.submission_outcome === 'UNKNOWN') await showDialog({ icon: 'warning', title: 'Η προηγούμενη αποστολή χρειάζεται επιβεβαίωση',
                text: 'Δεν είναι γνωστό αν η προηγούμενη υποβολή έγινε δεκτή. 1. Ελέγξτε την κατάσταση στο ΕΡΓΑΝΗ. 2. Ζητήστε συμφωνία της καταγραφής πριν από νέα αποστολή. Δεν δημιουργήθηκε διορθωτική έκδοση και δεν έγινε νέα αποστολή. Κωδικός αναφοράς: WTODAILY_PREVIOUS_ATTEMPT_UNKNOWN.' });
            return;
        }
        failure = failure || approved.failed_source || null;
        if (failure?.submission_outcome === 'UNKNOWN') {
            await showDialog({ icon: 'warning', title: 'Απαιτείται επιβεβαίωση προηγούμενης απόπειρας',
                text: 'Η προηγούμενη αποστολή έχει άγνωστη κατάσταση. 1. Ελέγξτε την στο ΕΡΓΑΝΗ. 2. Ζητήστε συμφωνία της καταγραφής πριν συνεχίσετε. Δεν δημιουργήθηκε έκδοση και δεν έγινε νέα αποστολή. Κωδικός αναφοράς: WTODAILY_PREVIOUS_ATTEMPT_UNKNOWN.' });
            return;
        }
        if (approved.revision) {
            const revision = approved.revision;
            const transmission = approved.transmission;
            if (revision.accounting_review || approved.submission?.status === 'SUCCESS' && !transmission) {
                await showDialog({ title: 'Εγκεκριμένος έλεγχος διαφορών Απολογιστικού',
                    customClass: { popup: 'wto-revision-swal' },
                    html: '<div class="wto-revision-content">' + submissionContext(scope, approved.submission) +
                        (revision.accounting_review ? reportHtml(revision.accounting_review) : reportHtml({
                            before_report: revision.control_report, control_report: revision.control_report })) +
                        '<p>Η πραγματική αποστολή είναι αποκλεισμένη.</p></div>' });
                return;
            }
            if (transmission && approved.retry_allowed !== true) {
                await showDialog({ icon: transmission.status === 'SUCCESS' ? 'success' : 'warning',
                    customClass: { popup: 'wto-revision-swal' },
                    title: transmission.status === 'SUCCESS' ? 'Καταγεγραμμένη επιτυχής υποβολή' : 'Υπάρχει ήδη απόπειρα αποστολής',
                    html: transmission.status === 'SUCCESS' ? '<div class="wto-revision-content"><p>Πρωτόκολλο: ' +
                        escape(transmission.result?.protocol || '') + '. Δεν θα σταλεί ξανά.</p>' +
                        jsonHtml(revision.payload, 'Εγκεκριμένη έκδοση — μόνο για ανάγνωση') +
                        jsonHtml(approved.attempts || [], 'Ιστορικό προσπαθειών — μόνο για ανάγνωση') + '</div>' : undefined,
                    text: transmission.status === 'SUCCESS' ? `Πρωτόκολλο: ${transmission.result?.protocol || ''}. Δεν θα σταλεί ξανά.` :
                        (transmission.status === 'REJECTED' ? 'Απόρριψη ΕΡΓΑΝΗ: ' + (transmission.result?.error || 'Δεν δόθηκε αιτιολογία.') + ' ' : '') + 'Η προηγούμενη απόπειρα αποκλείει νέα αποστολή. 1. Ελέγξτε την κατάσταση στο ΕΡΓΑΝΗ. 2. Ζητήστε συμφωνία της καταγραφής. Δεν έγινε νέα αποστολή ή αποθήκευση από αυτή την ενέργεια.' }); return;
            }
            const requestId = `wto-revision-send-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
            let submissionAttempted = false;
            const sent = await showDialog({ title: 'Εγκεκριμένη διορθωτική έκδοση — χωριστή αποστολή',
                customClass: { popup: 'wto-revision-swal' }, showCancelButton: true, cancelButtonText: 'Κλείσιμο',
                showConfirmButton: approved.send_enabled === true, confirmButtonText: 'Εγκρίνω την πραγματική αποστολή στο ΕΡΓΑΝΗ',
                showLoaderOnConfirm: true, allowOutsideClick: () => !Swal.isLoading(),
                html: '<div class="wto-revision-content">' + (transmission ? '<p role="status">Προηγούμενη απόρριψη ΕΡΓΑΝΗ: ' + escape(transmission.result?.error || '') + '</p>' : '') + '<p>Το αρχικό στιγμιότυπο παραμένει αμετάβλητο. Θα αποσταλούν ακριβώς τα παρακάτω εγκεκριμένα διαστήματα.</p>' +
                    reportHtml({ before_report: revision.control_report, control_report: revision.control_report }) +
                    jsonHtml(revision.payload, 'Πλήρες εγκεκριμένο JSON προς αποστολή — μόνο για ανάγνωση') +
                    (approved.send_enabled ?
                        '<label class="wto-revision-option"><input type="checkbox" id="wto-send-previous"> Έλεγξα στο ΕΡΓΑΝΗ ότι η προηγούμενη απόπειρα δεν έγινε δεκτή.</label>' +
                        '<div class="wto-revision-field"><label for="wto-send-evidence">Τεκμηρίωση ελέγχου προηγούμενης απόπειρας</label><textarea id="wto-send-evidence" class="swal2-textarea">' + escape(defaultEvidence) + '</textarea></div><p>Το προτεινόμενο κείμενο χρειάζεται έλεγχο και ρητή επιβεβαίωσή σας.</p>' +
                        '<label class="wto-revision-option"><input type="checkbox" id="wto-send-review"> Έλεγξα όλο το περιεχόμενο και τις οριακές εβδομάδες και εγκρίνω χωριστά την πραγματική αποστολή.</label>' :
                        '<p>Η πραγματική αποστολή παραμένει απενεργοποιημένη μέχρι τον επιτυχή υποχρεωτικό έλεγχο και τη χωριστή εξουσιοδότηση ενεργοποίησης.</p>') + '</div>',
                preConfirm: async () => {
                    if (submissionAttempted) return false;
                    const evidence = document.getElementById('wto-send-evidence')?.value.trim();
                    if (!evidence || !document.getElementById('wto-send-previous')?.checked || !document.getElementById('wto-send-review')?.checked) {
                        Swal.showValidationMessage('Η αποστολή δεν εγκρίθηκε πλήρως. 1. Επιβεβαιώστε και τεκμηριώστε την προηγούμενη απόπειρα. 2. Ελέγξτε όλο το περιεχόμενο και τις οριακές εβδομάδες. Δεν αποθηκεύτηκε αλλαγή και δεν έγινε αποστολή.'); return false;
                    }
                    try {
                        submissionAttempted = true;
                        const response = await post('submit', { revision_id: revision._id,
                            ...(transmission ? { previous_attempt_id: transmission._id } : {}),
                            expected_preview_fingerprint: revision.preview_fingerprint, request_id: requestId,
                            approve_submission: true, previous_attempt_not_accepted: true, previous_attempt_evidence: evidence,
                            reviewed_entire_payload: true, boundary_reviewed: true });
                        return response;
                    } catch (error) {
                        Swal.showValidationMessage(error.message);
                        const popup = Swal.getPopup();
                        // SweetAlert reenables after preConfirm resolves; keep this
                        // review single-use even after its loading cycle completes.
                        setTimeout(() => { if (Swal.getPopup() === popup) Swal.getConfirmButton().disabled = true; }, 0);
                        return false;
                    }
                } });
            if (sent.isConfirmed) await showDialog({ icon: 'success', title: 'Η υποβολή καταγράφηκε',
                text: sent.value.message + ` Πρωτόκολλο: ${sent.value.transmission?.result?.protocol || ''}` });
            return;
        }
        const reasonResult = await showDialog({ title: 'Διορθωτική έκδοση απολογιστικών διαστημάτων',
            html: submissionContext(scope, approved.submission),
            customClass: { popup: 'wto-revision-swal wto-revision-reason' },
            input: 'textarea', inputLabel: 'Αιτιολογία', inputValue: defaultReason, showCancelButton: true,
            confirmButtonText: 'Προεπισκόπηση', cancelButtonText: 'Ακύρωση',
            inputValidator: value => String(value || '').trim() ? undefined :
                'Δεν δόθηκε αιτιολογία. 1. Περιγράψτε τη διόρθωση. 2. Πατήστε Προεπισκόπηση. Δεν αποθηκεύτηκε αλλαγή.' });
        if (!reasonResult.isConfirmed) return;
        const command = { reason: String(reasonResult.value).trim(), corrections: [],
            ...(failure?.source_submission_id ? { source_submission_id: failure.source_submission_id } : {}) };
        let preview = (await post('preview', command)).preview;
        const dialogOptions = { customClass: { popup: 'wto-revision-swal' }, showCancelButton: true,
            cancelButtonText: 'Ακύρωση', showLoaderOnConfirm: true, allowOutsideClick: () => !Swal.isLoading() };
        if (preview.comparison_rows || editableRows(preview).length) {
            const rows = editableRows(preview);
            const overlaps = (preview.unresolved || []).some(row =>
                row.issues?.some(issue => issue.code === 'ACCOUNTING_INTERVALS_OVERLAP'));
            const selection = await showDialog({ ...dialogOptions, title: 'Έλεγχος διαφορών Απολογιστικού',
                html: '<div class="wto-revision-content">' +
                    (overlaps ? '<p role="status"><strong>Επιβεβαίωση αντικρουόμενων ωρών</strong></p>' : '') +
                    (approved.submission?.status === 'SUCCESS' && preview.comparison_source !== 'SUBMITTED'
                        ? '<p role="status">Οι ώρες της αρχικής υποβολής δεν είναι διαθέσιμες για επαλήθευση. 1. Ελέγξτε το πρωτόκολλο. 2. Συγκρίνετε με την αποθηκευμένη δήλωση αν είναι διαθέσιμη. Η προβολή χρησιμοποιεί τα οριστικοποιημένα στοιχεία και δεν αποθήκευσε αλλαγές.</p>' : '') +
                    jsonHtml(preview.before_payload, preview.source_submission_id ? 'Περιεχόμενο απορριφθείσας απόπειρας' : 'Περιεχόμενο από το αρχικό οριστικοποιημένο αποτέλεσμα') +
                    reportHtml(preview, true) + choicesHtml(preview) + '</div>', confirmButtonText: 'Συνέχεια στην έγκριση',
                didOpen: popup => popup.addEventListener('change', event => {
                    if (event.target.id === 'wto-show-unchanged') toggleUnchanged(event);
                }),
                preConfirm: async () => {
                    const corrections = [];
                    for (const [index, row] of rows.entries()) {
                        const value = document.querySelector(`input[name="wto-choice-${index}"]:checked`)?.value;
                        if (row.optional && !value) continue;
                        const selected = row.options.find(option => option.pairNumber === Number(value));
                        if ((!selected && !['manual', 'remove', 'keep', 'original'].includes(value)) ||
                            !document.getElementById(`wto-hours-confirm-${index}`)?.checked) {
                            Swal.showValidationMessage('Η επιλογή διαστημάτων εκκρεμεί. 1. Επιλέξτε διαστήματα για την ημέρα. 2. Επιβεβαιώστε την επιλογή στο αντίστοιχο πλαίσιο. Δεν αποθηκεύτηκε αλλαγή.'); return false;
                        }
                        if (value === 'keep') continue;
                        let intervals = [];
                        if (value === 'manual') {
                            intervals = [0, 1, 2].map(pair => ({
                                start: document.getElementById(`wto-manual-${index}-${pair}-start`)?.value || '',
                                end: document.getElementById(`wto-manual-${index}-${pair}-end`)?.value || ''
                            })).filter(item => item.start || item.end);
                            if (!intervals.length || intervals.some(item => !item.start || !item.end)) {
                                Swal.showValidationMessage('Οι ώρες της χειροκίνητης διόρθωσης είναι ελλιπείς. 1. Συμπληρώστε Από και Έως για κάθε διάστημα. 2. Για πλήρη αφαίρεση, επιλέξτε την αντίστοιχη ενέργεια. Δεν αποθηκεύτηκε αλλαγή.'); return false;
                            }
                        } else if (value === 'original') intervals = row.before;
                        else if (selected) intervals = [{ start: selected.start, end: selected.end }];
                        corrections.push({ row_id: row.row_id, date: row.date,
                            ...(selected ? { keep_pair: Number(value) } : {}), confirmed_actual_hours: true, intervals });
                    }
                    if (!corrections.length) return { corrections, preview };
                    try { return { corrections, preview: (await post('preview', { ...command, corrections })).preview }; }
                    catch (error) { Swal.showValidationMessage(error.message); return false; }
                } });
            if (!selection.isConfirmed) return;
            command.corrections = selection.value.corrections; preview = selection.value.preview;
        }
        if (!preview.ready_to_create) {
            await showDialog({ icon: 'info', title: 'Δεν προκύπτει διαθέσιμη διορθωτική έκδοση',
                text: 'Οι ώρες δεν χρειάζονται συνένωση ή υπάρχουν ανεπίλυτες διαφορές. 1. Ελέγξτε την επιλεγμένη περίοδο. 2. Ζητήστε έλεγχο των πραγματικών ωρών εφόσον χρειάζεται. Δεν αποθηκεύτηκε αλλαγή.' }); return;
        }
        const requestId = `wto-revision-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
        const approval = await showDialog({ ...dialogOptions, title: preview.review_only ? 'Έγκριση καταγραφής διαφορών Απολογιστικού' : 'Συνολική προεπισκόπηση ΠΡΙΝ / ΜΕΤΑ',
            html: '<div class="wto-revision-content">' + reportHtml(preview) +
                jsonHtml(preview.payload, 'Εγκεκριμένα διαστήματα προς χωριστή υποβολή') +
                '<label class="wto-revision-option"><input type="checkbox" id="wto-revision-approve"> Έλεγξα την προεπισκόπηση και εγκρίνω ρητά την καταγραφή των αλλαγών.</label>' +
                (preview.review_only ? '<p>Αποθηκεύονται οι διαφορές Απολογιστικού. Η πραγματική αποστολή παραμένει αποκλεισμένη.</p>' :
                    '<p>Δεν θα γίνει αποστολή στο ΕΡΓΑΝΗ.</p>') + '</div>',
            confirmButtonText: preview.review_only ? 'Έγκριση και καταγραφή διαφορών' : 'Έγκριση και δημιουργία διορθωτικής έκδοσης',
            preConfirm: async () => {
                if (!document.getElementById('wto-revision-approve')?.checked) {
                    Swal.showValidationMessage('Δεν δόθηκε ρητή έγκριση. 1. Ελέγξτε όλη την προεπισκόπηση. 2. Επιλέξτε το πλαίσιο έγκρισης για να συνεχίσετε. Δεν αποθηκεύτηκε αλλαγή.'); return false;
                }
                try { return await post('create', { ...command, approve: true, reviewed_entire_preview: true,
                    expected_preview_fingerprint: preview.preview_fingerprint, request_id: requestId }); }
                catch (error) { Swal.showValidationMessage(error.message); return false; }
            } });
        if (approval.isConfirmed) await showDialog({ icon: 'success', title: preview.review_only ? 'Καταγράφηκαν οι διαφορές Απολογιστικού' : 'Δημιουργήθηκε διορθωτική έκδοση',
            text: approval.value.message });
    }
    window.WtoDailySubmissionRevisionUi = { open, reportHtml, choicesHtml, jsonHtml };
})();
