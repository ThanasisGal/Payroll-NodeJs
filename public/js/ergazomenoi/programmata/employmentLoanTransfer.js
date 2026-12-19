'use strict';

(() => {
    const field = id => document.getElementById(id);
    const page = field('employmentLoanTransferPage');
    const review = field('employmentLoanReceivedReview');
    if (!page && !review) return;
    const endpoint = '/api/employment-loan-transfer/';
    const receiptAccessMessage = 'Δεν έχετε δικαίωμα προβολής των παραλαβών. Επικοινωνήστε με τον διαχειριστή.';
    const states = { REQUESTED: 'Αναμονή έγκρισης', APPROVED: 'Εγκεκριμένη', REVOKED: 'Ανακληθείσα',
        MISSING: 'Αναμονή δημοσίευσης', STALE: 'Χρειάζεται επανέλεγχος', RECEIVED: 'Παραλήφθηκε',
        READY: 'Διαθέσιμο για παραλαβή', INCOMPLETE: 'Ελλιπής τεκμηρίωση', CONFLICT: 'Υπάρχει προηγούμενη παραλαβή' };
    const intervalColumns = new Map([
        ['ores_ergasias', ['apo_ora', 'eos_ora']],
        ['cards_ores_ergasias', ['cards_apo_ora', 'cards_eos_ora']]
    ]);
    const showDialog = options => review ? window.employmentReviewSwal(options) : window.ErganiFormsSwal.fire({
        ...options,
        customClass: { popup: 'employment-loan-swal rounded-4 shadow-sm' }
    });
    const displayDate = value => review ? window.formatPolicyPreviewDate(value) : window.formatDateRepoArgies(value);
    const displayRange = ({ from, through }) => `${displayDate(from)} – ${displayDate(through)}`;
    const displayDayCount = count => count === 1 ? 'μία ημέρα' : `${count} ημέρες`;
    const publicError = (text, code) => Object.assign(new Error(text), { publicMessage: text, code });

    async function request(target, data) {
        const response = await fetch(endpoint + target, data ? {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': page.dataset.csrfToken },
            body: JSON.stringify(data), skipLoader: true
        } : { cache: 'no-store', skipLoader: true });
        if (target.startsWith('received?') && response.status === 403) {
            console.warn('[employmentLoanTransfer] LOAN_ACCESS: receipt read rejected');
            throw publicError(receiptAccessMessage, 'LOAN_ACCESS');
        }
        const result = await response.json().catch(() => null);
        if (response.redirected || response.status === 401) throw publicError('Η ενέργεια σταμάτησε επειδή η σύνδεση έληξε. ' +
            '1. Συνδεθείτε ξανά. 2. Ανοίξτε την ίδια εταιρεία και συμφωνία. Δεν αποθηκεύτηκε αλλαγή.');
        if (response.status === 403 && !result?.message) throw publicError('Η ενέργεια σταμάτησε επειδή δεν επιβεβαιώθηκε το δικαίωμά σας. ' +
            '1. Ελέγξτε την επιλεγμένη εταιρεία. 2. Ζητήστε έλεγχο των δικαιωμάτων σας. Δεν αποθηκεύτηκε αλλαγή.');
        if (!response.ok || !result?.success) {
            if (result?.message) throw publicError(result.message, result.code);
            throw new Error();
        }
        return result;
    }

    function showRows(body, records, display) {
        body.replaceChildren(...records.map(record => {
            const row = document.createElement('tr');
            for (const value of display(record)) {
                const cell = row.insertCell();
                cell.textContent = value ?? '—';
            }
            return row;
        }));
    }

    const weekday = new Intl.DateTimeFormat('el-GR', { weekday: 'long', timeZone: 'UTC' });
    const displayMinutes = minutes =>
        `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    const decimals = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 12 });
    const previewDecimals = new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const settlementMonth = new Intl.DateTimeFormat('el-GR', { year: 'numeric', month: 'long', timeZone: 'UTC' });
    const numericTypes = ['hours', 'decimalHours', 'number'];
    const undocumented = 'Δεν υπάρχει τεκμηριωμένη αριθμητική τιμή.';
    const storedHours = {
        ores_pragmatikhs_ergasias_apologistika: 'actual', ores_ergasias_apologistika: 'payable',
        ores_nyxtas_apologistika: 'night', ores_prostheths_ergasias_apologistika: 'additional',
        ores_apoysias_apologistika: 'absence', sixth_day_hours: 'sixth', seventh_day_hours: 'seventh'
    };

    function certifiedTime(row) {
        const time = window.EmploymentTimeReadProjection?.read(row.facts);
        return time?.intervals && time.result.date === row.day && time.result.coverage === 'CERTIFIED' ? time : null;
    }

    function deferredSettlement(time) {
        const settlement = time?.result.weeklySettlement;
        if (settlement?.status !== 'PENDING' || settlement.reasons?.length !== 1 ||
            settlement.reasons[0] !== 'WEEKLY_EVIDENCE_INCOMPLETE' || !settlement.missingDates?.length) return null;
        const month = time.result.date.slice(0, 7);
        const weekEnd = new Date(`${window.EmploymentTimeReadProjection.weekStart(time.result.date)}T00:00:00Z`);
        weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);
        const end = weekEnd.toISOString().slice(0, 10);
        return settlement.targetMonth === end.slice(0, 7) && settlement.targetMonth > month &&
            settlement.missingDates.every(day => day.slice(0, 7) === settlement.targetMonth && day <= end) ? settlement : null;
    }

    function recordedWeeklyHours(time, column) {
        if (!column || !deferredSettlement(time) || time.byField[column.field] !== null) return null;
        const intervals = time.intervals.filter(span => span.premiumVariant === column.variant);
        const unresolved = intervals.filter(span => span.category === 'UNRESOLVED');
        if (!unresolved.length || unresolved.some(span => span.reason !== 'WEEKLY_EVIDENCE_INCOMPLETE')) return null;
        if (column.kind !== 'overwork' && intervals.some(span =>
            window.EmploymentTimeReadProjection.pendingStatuses.includes(span.legalStatus) &&
            !(Number.isFinite(span.payrollTreatment?.rate) && span.payrollTreatment?.reason))) return null;
        return time.knownByField[column.field];
    }

    function numericResult(row, { key, restWork }, time) {
        const facts = row.facts;
        const value = restWork ? row.restWorkHours : facts?.[key];
        if (Number.isFinite(value)) return value;
        const overtimeColumn = window.EmploymentTimeReadProjection?.columns.find(column => column.field === key);
        // The stored known buckets are the hours already assigned to this date.
        // The separate weekly settlement may add a difference in the next month.
        const exact = time && (time[storedHours[key]] ?? (time.legality === 0 ? time.byField[key] : null) ??
            recordedWeeklyHours(time, overtimeColumn));
        if (Number.isFinite(exact)) return exact / 3600;
        const legacyNonWork = facts?.employment_time_result == null && facts?.ores_pragmatikhs_ergasias_apologistika === 0 &&
            (facts.adeia_apologistika === true || facts.astheneia_apologistika === true ||
                facts.repo_apologistika === true || facts.argia_apologistika === true);
        return legacyNonWork && (overtimeColumn || ['sixth', 'seventh', 'night', 'additional'].includes(storedHours[key])) ? 0 : null;
    }

    function showNumeric(cell, value, type, loanPreview, unknown = value === null ? undocumented : null) {
        if (Number.isFinite(value)) {
            cell.textContent = loanPreview ? previewDecimals.format(value) : value === 0 ? decimals.format(0) :
                type === 'hours' ? displayMinutes(Math.round(value * 60)) : decimals.format(value);
        }
        if (unknown) {
            const note = document.createElement('span');
            note.className = 'd-block small';
            note.textContent = 'Άγνωστο';
            note.title = unknown;
            note.setAttribute('aria-label', `Άγνωστο. ${unknown}`);
            cell.append(note);
        }
    }

    function showResults({ header, body, footer, result, employeeColumn = false, loanPreview = false }) {
        function heading(label, scope = 'col') {
            const cell = document.createElement('th');
            cell.scope = scope;
            cell.textContent = label;
            return cell;
        }
        const { rows, labels } = result;
        const columns = loanPreview ? result.columns.filter(({ type }) => numericTypes.includes(type)) : result.columns;
        const numericColumns = columns.filter(({ type }) => numericTypes.includes(type));
        const numericRows = rows.map(row => {
            const time = certifiedTime(row);
            return new Map(numericColumns.map(column => [column.key, numericResult(row, column, time)]));
        });
        const decimalPreviewHours = type => loanPreview && (type === 'hours' || type === 'decimalHours');
        const decimalColumn = (key, type) => decimalPreviewHours(type) && !intervalColumns.has(key);
        header.replaceChildren(heading('Ημερομηνία / ημέρα'),
            ...(employeeColumn ? [heading('Εργαζόμενος')] : []), ...columns.map(({ key, label, type }) => {
                const cell = heading(label);
                if (loanPreview && intervalColumns.has(key)) cell.classList.add('loan-interval-heading');
                if (decimalColumn(key, type)) cell.classList.add('loan-decimal-column');
                return cell;
            }));
        body.replaceChildren(...rows.map((row, index) => {
            const tr = document.createElement('tr');
            const date = heading(`${displayDate(row.day)} · ${weekday.format(new Date(row.day))}`, 'row');
            tr.append(date);
            if (row.is_locked) {
                const lock = document.createElement('span');
                lock.className = 'ms-2';
                lock.textContent = 'Κλειδωμένη';
                lock.title = `Ολοκληρωμένα στάδια ${row.completed_stages.join(', ')}`;
                date.append(lock);
            }
            if (!['READY', 'RECEIVED'].includes(row.state)) {
                tr.className = 'loan-results-gap';
                const missing = row.missing?.map(key => labels[key] || key).join(', ');
                date.title = [states[row.state], missing].filter(Boolean).join(' · ');
                date.setAttribute('aria-label', `${date.textContent} · ${date.title}`);
            }
            if (employeeColumn) tr.insertCell().textContent = row.code;
            const parts = row.facts?.compensation_breakdown_apologistika?.components || [];
            for (const { key, label, type, component, restWork } of columns) {
                const part = component ? parts.find(item => item.code === key) : null;
                const value = component ? part?.ratePercent : restWork ? row.restWorkHours : row.facts?.[key];
                const cell = tr.insertCell();
                if (decimalColumn(key, type)) cell.classList.add('loan-decimal-column');
                if (loanPreview && intervalColumns.has(key)) {
                    for (const interval of window.EmploymentReviewNumbers.intervalLines(row.facts || {}, ...intervalColumns.get(key))) {
                        const line = document.createElement('div');
                        line.className = 'review-interval-line';
                        line.textContent = interval;
                        cell.append(line);
                    }
                    const total = document.createElement('div');
                    total.className = 'loan-interval-total';
                    showNumeric(total, numericRows[index].get(key), type, loanPreview);
                    cell.append(total);
                    continue;
                }
                if (numericTypes.includes(type)) {
                    showNumeric(cell, numericRows[index].get(key), type, loanPreview);
                    continue;
                }
                if (value && typeof value === 'object') {
                    const details = document.createElement('details');
                    details.className = 'loan-field-details';
                    const summary = document.createElement('summary');
                    summary.textContent = Array.isArray(value) ? `Στοιχεία (${value.length})` : 'Ανάλυση';
                    summary.setAttribute('aria-label', label);
                    const data = document.createElement('pre');
                    data.textContent = JSON.stringify(value, null, 2);
                    details.append(summary, data);
                    cell.append(details);
                    continue;
                }
                cell.textContent = type === 'percent' ? (Number.isFinite(value) ? `${value}%` : 'Άγνωστο') :
                    typeof value === 'boolean' ? (value ? 'Ναι' : 'Όχι') : value || (value === 0 ? '0' : '—');
                if (part?.rateBasis) {
                    cell.title = part.rateBasis === 'LEGAL_HOURLY_RATE' ? 'Νόμιμο ωρομίσθιο' : 'Καταβαλλόμενο ωρομίσθιο';
                }
            }
            return tr;
        }));
        footer?.replaceChildren(heading('Σύνολο διαστήματος', 'row'), ...columns.map(({ key, type }) => {
            const cell = heading('');
            if (!numericTypes.includes(type)) return cell;
            const known = numericRows.map(row => row.get(key)).filter(Number.isFinite);
            if (decimalColumn(key, type)) cell.classList.add('loan-decimal-column');
            const unknown = known.length < rows.length ? 'Το σύνολο περιλαμβάνει μόνο τις τεκμηριωμένες τιμές.' : null;
            showNumeric(cell, known.length ? known.reduce((sum, value) => sum + value, 0) : null, type, loanPreview, unknown);
            return cell;
        }));
    }

    async function perform(root, message, work, dialog) {
        if (root.dataset.busy) return;
        root.dataset.busy = 'true';
        root.setAttribute('aria-busy', 'true');
        message.textContent = '';
        const loader = dialog ? null : window.AppLoader;
        loader?.begin();
        let closeProgress = null;
        try {
            if (dialog?.confirmation) {
                const answer = await showDialog({ icon: 'warning', title: dialog.title, text: dialog.confirmation,
                    showCancelButton: true, focusCancel: true, confirmButtonText: dialog.confirm, cancelButtonText: 'Ακύρωση' });
                if (!answer.isConfirmed) return;
            }
            if (dialog && root === review) {
                closeProgress = window.showEmploymentReviewProcessing(dialog.progress, '', {
                    width: '22rem',
                    customClass: { popup: 'employment-loan-swal employment-loan-receipts-loading rounded-4 shadow-sm' }
                });
            } else if (dialog) {
                void showDialog({ title: dialog.progress, showConfirmButton: false,
                    allowOutsideClick: false, allowEscapeKey: false, didOpen: () => window.Swal.showLoading() });
                closeProgress = () => window.Swal.close();
            }
            const feedback = await work();
            closeProgress?.();
            closeProgress = null;
            if (feedback) {
                message.textContent = feedback;
                if (dialog) await showDialog({ icon: 'success', title: 'Η ενέργεια ολοκληρώθηκε', text: feedback });
            }
        } catch (error) {
            closeProgress?.();
            const fallback = dialog?.confirmation || dialog?.writes
                ? 'Η αποθήκευση δεν επιβεβαιώθηκε. 1. Ανανεώστε τη φόρμα και ελέγξτε την κατάσταση της συμφωνίας και των αποτελεσμάτων. 2. Επαναλάβετε μόνο αν η ενέργεια εκκρεμεί.'
                : 'Η φόρτωση δεν ολοκληρώθηκε. 1. Ελέγξτε τη σύνδεσή σας. 2. Δοκιμάστε ξανά. Δεν αποθηκεύτηκε αλλαγή.';
            message.textContent = error.publicMessage || fallback;
            if (dialog) await showDialog({ icon: 'error', title: dialog.failure, text: message.textContent });
        } finally {
            delete root.dataset.busy;
            root.setAttribute('aria-busy', 'false');
            loader?.end();
        }
    }

    async function refreshAfterSave(feedback, refreshView) {
        try { await refreshView(); }
        catch { return `${feedback} Η προβολή δεν ανανεώθηκε. 1. Ανανεώστε τη φόρμα. 2. Ελέγξτε την ενημερωμένη κατάσταση.`; }
        return feedback;
    }

    if (review) {
        let pageNumber = 1;
        const previous = field('loanReceivedPrevious'), next = field('loanReceivedNext');
        const loadButton = field('loanReceivedLoad');
        const message = field('loanReceivedMessage');
        const receiptContent = review.querySelectorAll('[data-loan-receipt-content]');
        const branchSelect = field('ypokatasthma');
        const selectedBranch = () => String(field('ypokatasthma_stathera_advanced')?.value ||
            branchSelect?.tomselect?.getValue() || branchSelect?.value || '').trim();
        const selectedRange = () => ({ from: field('apo_hmeromhnia').value, through: field('eos_hmeromhnia').value });
        let visibilityScope;
        let visibilityTimer;
        let visibilityRequest;
        let canReadReceipts = false;

        function setReceiptAccess(allowed) {
            canReadReceipts = allowed;
            loadButton.disabled = !allowed;
            receiptContent.forEach(element => { element.hidden = !allowed; });
            message.textContent = !review.hidden && !allowed ? receiptAccessMessage : '';
        }

        function refreshVisibility() {
            const { from, through } = selectedRange();
            const branch = selectedBranch();
            const scope = from && through && from <= through && (!branch || /^\d{4}$/.test(branch))
                ? new URLSearchParams({ from, through, branch }).toString() : '';
            if (scope === visibilityScope) return;
            visibilityScope = scope;
            review.hidden = true;
            review.open = false;
            setReceiptAccess(false);
            clearTimeout(visibilityTimer);
            visibilityRequest?.abort();
            if (!scope) return;

            visibilityTimer = setTimeout(async () => {
                const controller = new AbortController();
                visibilityRequest = controller;
                try {
                    const response = await fetch(endpoint + 'review-visibility?' + scope, {
                        cache: 'no-store', skipLoader: true, signal: controller.signal
                    });
                    if (controller.signal.aborted) return;
                    if (response.status === 401 || response.status === 403) return;
                    if (!response.ok) throw new Error();
                    const result = await response.json();
                    if (controller.signal.aborted) return;
                    review.hidden = result.visible !== true;
                    setReceiptAccess(!review.hidden && result.canReadReceipts === true);
                    if (canReadReceipts && /^\d{4}$/.test(branch) && review.closest('.accordion-collapse')?.classList.contains('show')) {
                        review.open = true;
                        if (!field('loanReceivedRows').childElementCount) load(1);
                    }
                } catch {
                    if (!controller.signal.aborted) visibilityScope = undefined;
                }
            }, 120);
        }

        const load = number => canReadReceipts && perform(review, message, async () => {
            field('loanReceivedRows').replaceChildren();
            previous.disabled = next.disabled = true;
            const branch = selectedBranch();
            if (!/^\d{4}$/.test(branch)) {
                throw publicError('Η εμφάνιση των παραλαβών σταμάτησε επειδή δεν επιλέχθηκε συγκεκριμένο παράρτημα. ' +
                    '1. Επιλέξτε το παράρτημα από τη λίστα. 2. Πατήστε ξανά «Εμφάνιση για το επιλεγμένο εύρος». ' +
                    'Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: LOAN_REVIEW_BRANCH_REQUIRED.');
            }
            const scope = visibilityScope;
            const code = field('kodikos')?.value || '';
            const params = new URLSearchParams({ page: number, ...selectedRange(), code, branch });
            let result;
            try { result = await request('received?' + params); }
            catch (error) {
                if (error.code !== 'LOAN_ACCESS') throw error;
                if (scope === visibilityScope) {
                    setReceiptAccess(false);
                    throw error;
                }
                return;
            }
            if (scope !== visibilityScope || code !== (field('kodikos')?.value || '')) return;
            pageNumber = number;
            previous.disabled = number <= 1;
            next.disabled = !result.hasNext;
            const companies = [...new Set(result.rows.map(row => row.source).filter(Boolean))];
            message.textContent = companies.length ? `Εταιρείες προέλευσης · ${companies.join(', ')}` :
                'Δεν βρέθηκαν παραλαβές για το διάστημα.';
            showResults({ header: field('loanReceivedHead'), body: field('loanReceivedRows'), result,
                employeeColumn: true });
        }, { progress: 'Φόρτωση παραλαβών…', failure: 'Οι παραλαβές δεν εμφανίστηκαν' });
        loadButton.addEventListener('click', () => load(1));
        previous.addEventListener('click', () => load(pageNumber - 1));
        next.addEventListener('click', () => load(pageNumber + 1));
        review.closest('.accordion-collapse')?.addEventListener('shown.bs.collapse', () => {
            if (!canReadReceipts || !/^\d{4}$/.test(selectedBranch())) return;
            review.open = true;
            if (!field('loanReceivedRows').childElementCount) load(1);
        });
        for (const id of ['searchBtn', 'apo_hmeromhnia', 'eos_hmeromhnia', 'ypokatasthma', 'ypokatasthma_stathera_advanced', 'kodikos']) {
            field(id)?.addEventListener(id === 'searchBtn' ? 'click' : 'change', () => {
                field('loanReceivedRows').replaceChildren();
                previous.disabled = next.disabled = true;
                message.textContent = !review.hidden && !canReadReceipts ? receiptAccessMessage : '';
                if (id !== 'kodikos') queueMicrotask(refreshVisibility);
            });
        }
        refreshVisibility();
        return;
    }

    const message = field('loanTransferMessage');
    const employeeSelect = field('loanEmployeeSelect');
    const select = field('loanAgreementSelect');
    const form = field('loanResultsForm');
    const side = page.dataset.side;
    const publishing = side === 'source';
    const period = { from: page.dataset.periodFrom, through: page.dataset.periodThrough };
    const inputValues = form => Object.fromEntries(new FormData(form));
    const employeePages = new Map();
    let employees = [], employeePage = 1, total = 0, pageSize = 25, preview = null, preferredDates = null;
    let shownEmployee = '', shownAgreement = '';
    const worker = () => employees.find(item => item._id === employeeSelect.value);
    const selected = () => worker()?.agreements.find(item => item._id === select.value);
    const workerLabel = item => [item.code, item.fullName].filter(Boolean).join(' · ');
    const matchesSelection = data => data.agreement === selected()?._id && data.from === form.elements.from.value &&
        data.through === form.elements.through.value;

    function clearPreview() {
        preview = null;
        if (publishing) return;
        field('loanPreview').classList.add('d-none');
        field('loanReceive').disabled = true;
        field('loanReceive').classList.add('d-none');
        field('loanCorrectivePreview').classList.add('d-none');
        field('loanCorrectiveRows').replaceChildren();
        field('loanReceiveCorrective').disabled = true;
    }

    function presentAgreement() {
        clearPreview();
        const item = selected();
        shownAgreement = item?._id || '';
        const from = item && period.from && (item.from > period.from ? item.from : period.from);
        const through = item && period.through && (item.through < period.through ? item.through : period.through);
        const inPeriod = Boolean(from && through && from <= through);
        const approve = field('loanApproveForm');
        if (approve) {
            approve.classList.toggle('d-none', item?.state !== 'REQUESTED');
            approve.elements.evidence.value = '';
            field('loanAgreementEvidence').textContent = item?.evidence || '';
        }
        form.classList.toggle('d-none', item?.state !== 'APPROVED' || !inPeriod);
        field('loanRevoke')?.classList.toggle('d-none', !item || item.state === 'REVOKED');
        const status = field('loanAgreementStatus');
        status.textContent = item?.state === 'APPROVED' ?
            (inPeriod ? '' : 'Η συμφωνία βρίσκεται εκτός της επιλεγμένης περιόδου.') : (states[item?.state] || '');
        status.hidden = !status.textContent;
        const overlaps = inPeriod && preferredDates?.from && preferredDates.through &&
            preferredDates.from <= through && preferredDates.through >= from;
        const dates = overlaps ? {
            from: preferredDates.from < from ? from : preferredDates.from,
            through: preferredDates.through > through ? through : preferredDates.through
        } : { from, through };
        for (const key of ['from', 'through']) {
            form.elements[key].min = inPeriod ? from : '';
            form.elements[key].max = inPeriod ? through : '';
            form.elements[key].value = inPeriod ? dates[key] : '';
        }
    }

    function presentEmployee(keepAgreement) {
        shownEmployee = employeeSelect.value;
        const agreements = worker()?.agreements || [];
        select.replaceChildren(...agreements.map(item => new Option(`${states[item.state]} · ${displayRange(item)}`, item._id)));
        const preferred = agreements.find(item => item._id === keepAgreement) ||
            agreements.find(item => item.state === 'APPROVED' && item.from <= period.through && item.through >= period.from) ||
            agreements.find(item => item.state !== 'REVOKED') || agreements[0];
        select.value = preferred?._id || '';
        field('loanAgreementChoice').classList.toggle('d-none', agreements.length < 2);
        const position = employees.length ? (employeePage - 1) * pageSize + employeeSelect.selectedIndex + 1 : 0;
        field('loanEmployeePosition').textContent = `${position} από ${total}`;
        field('loanAgreementPrevious').disabled = position <= 1;
        field('loanAgreementNext').disabled = position >= total;
        presentAgreement();
    }

    async function loadEmployees(number, keepEmployee, keepAgreement, last = false) {
        if (!employeePages.has(number)) {
            employeePages.set(number, await request('agreements?' + new URLSearchParams({ page: number, side })));
        }
        const result = employeePages.get(number);
        if (number > 1 && !result.employees.length) return loadEmployees(number - 1, keepEmployee, keepAgreement, true);
        employeePage = number;
        ({ employees, total, pageSize } = result);
        const options = employees.map(item => new Option(workerLabel(item), item._id));
        employeeSelect.replaceChildren(...(options.length ? options : [new Option('Δεν βρέθηκαν εργαζόμενοι', '')]));
        employeeSelect.disabled = !options.length;
        const existing = employees.find(item => item.agreements.some(agreement => agreement._id === keepAgreement)) ||
            employees.find(item => item._id === keepEmployee);
        employeeSelect.value = (existing || employees[last ? employees.length - 1 : 0])?._id || '';
        presentEmployee(keepAgreement);
    }

    function refresh(keepAgreement = select.value, number = employeePage) {
        employeePages.clear();
        return loadEmployees(number, employeeSelect.value, keepAgreement);
    }

    async function changeSelection(change) {
        const reopenPreview = Boolean(preview);
        const { from, through } = inputValues(form);
        if (!preferredDates && from && through) preferredDates = { from, through };
        await change();
        if (!publishing && reopenPreview && !form.classList.contains('d-none') && form.checkValidity()) {
            await showPreview({ agreement: select.value, from: form.elements.from.value, through: form.elements.through.value });
        }
    }

    function navigateEmployee(step) {
        const next = employeeSelect.selectedIndex + step;
        const change = () => {
            if (next < 0 || next >= employees.length) return loadEmployees(employeePage + step, null, null, step < 0);
            employeeSelect.selectedIndex = next;
            presentEmployee();
        };
        perform(page, message, () => changeSelection(change), preview ? previewDialog : undefined);
    }

    function onForm(id, work, dialogFor) {
        field(id)?.addEventListener('submit', event => {
            event.preventDefault();
            const values = inputValues(event.currentTarget);
            perform(page, message, () => work(values), dialogFor(values));
        });
    }

    employeeSelect.addEventListener('change', () => {
        if (page.dataset.busy) { employeeSelect.value = shownEmployee; return; }
        perform(page, message, () => changeSelection(presentEmployee), preview ? previewDialog : undefined);
    });
    select.addEventListener('change', () => {
        if (page.dataset.busy) { select.value = shownAgreement; return; }
        perform(page, message, () => changeSelection(presentAgreement), preview ? previewDialog : undefined);
    });
    form.addEventListener('change', event => {
        const { from, through } = inputValues(form);
        if (event.target.type === 'date' && from && through && from <= through) preferredDates = { from, through };
        clearPreview();
    });
    field('loanAgreementPrevious').addEventListener('click', () => navigateEmployee(-1));
    field('loanAgreementNext').addEventListener('click', () => navigateEmployee(1));
    onForm('loanAgreementForm', async data => {
        const result = await request('propose', data);
        field('loanAgreementForm').reset();
        return refreshAfterSave('Το αίτημα αποθηκεύτηκε και αναμένει έγκριση της εταιρείας που θα κοινοποιήσει τα αποτελέσματα.',
            () => refresh(result.agreement, 1));
    }, () => ({ writes: true, progress: 'Υποβολή αιτήματος…', failure: 'Το αίτημα δεν επιβεβαιώθηκε' }));
    onForm('loanApproveForm', async data => {
        await request('approve', { ...data, agreement: select.value });
        return refreshAfterSave('Η κοινοποίηση εγκρίθηκε.', refresh);
    }, () => ({ writes: true, progress: 'Έγκριση συμφωνίας…', failure: 'Η έγκριση δεν επιβεβαιώθηκε' }));
    field('loanRevoke')?.addEventListener('click', () => {
        const agreement = selected();
        if (!agreement) return;
        perform(page, message, async () => {
            await request('revoke', { agreement: agreement._id });
            return refreshAfterSave('Η συμφωνία ανακλήθηκε.', refresh);
        }, { title: 'Ανάκληση συμφωνίας', confirmation: `Να ανακληθεί η συμφωνία για το διάστημα ${displayRange(agreement)};`,
            confirm: 'Ανάκληση συμφωνίας', progress: 'Ανάκληση συμφωνίας…', failure: 'Η ανάκληση δεν επιβεβαιώθηκε' });
    });
    function pendingWeeksNotice(result) {
        const settlements = new Map();
        const evidencedWeeks = new Set();
        for (const row of result.rows) {
            const time = certifiedTime(row);
            if (!time?.result.weeklySettlement) continue;
            const settlement = deferredSettlement(time);
            const { week, status } = time.result.weeklySettlement;
            if (settlement || status === 'DETERMINED') evidencedWeeks.add(week);
            if (settlement) settlements.set(week, settlement);
        }
        const messages = [...settlements.values()].map(({ targetMonth, missingDates }) =>
            `Εκκρεμεί διαμηνιαία εκκαθάριση για ${settlementMonth.format(new Date(`${targetMonth}-01T00:00:00Z`))}. ` +
            `Λείπουν στοιχεία για ${missingDates.map(displayDate).join(', ')}.`);
        const otherWeeks = result.completeness.pendingWeeks.filter(week => !evidencedWeeks.has(week)).length;
        if (otherWeeks) messages.push(`Εκκρεμούν διαμηνιαίες διαφορές για ${otherWeeks} ${otherWeeks === 1 ? 'εβδομάδα' : 'εβδομάδες'}.`);
        return messages.join(' ');
    }

    async function showPreview(data) {
        const result = await request('preview?' + new URLSearchParams({ ...data, page: 'all' }));
        if (!matchesSelection(data)) return;
        preview = { data, confirmation: result.confirmation };
        field('loanPreviewEmployee').textContent = workerLabel(worker());
        field('loanPreview').classList.remove('d-none');
        field('loanReceive').disabled = !result.canWrite;
        field('loanReceive').classList.toggle('d-none', result.targetFinalized);
        const { completeness: coverage, labels } = result;
        const missing = coverage.missing.map(key => labels[key] || key).join(', ');
        const pending = field('loanPreviewPendingWeeks');
        pending.textContent = pendingWeeksNotice(result);
        pending.hidden = !pending.textContent;
        const notice = field('loanPreviewCompleteness');
        notice.textContent = [
            coverage.ready < result.total && `${coverage.ready} από ${result.total} ημέρες διαθέσιμες για παραλαβή.`,
            missing && `Ελλείψεις · ${missing}.`
        ].filter(Boolean).join(' ');
        notice.hidden = !notice.textContent;
        showResults({ header: field('loanPreviewHead'), body: field('loanPreviewRows'),
            footer: field('loanPreviewTotals'), result, loanPreview: true });
        if (result.targetFinalized) {
            const block = field('loanCorrectivePreview');
            block.classList.remove('d-none');
            field('loanCorrectiveScope').textContent = 'Ο προορισμός είναι οριστικοποιημένος. Η παραλαβή καταγράφεται στη διορθωτική υπόθεση.';
            const correction = await request('corrective-preview?' + new URLSearchParams(data));
            if (!matchesSelection(data)) return;
            preview = { ...preview, correctiveConfirmation: correction.confirmation, caseId: correction.case_id };
            const displayValue = value => typeof value === 'boolean' ? (value ? 'Ναι' : 'Όχι') :
                typeof value === 'object' && value !== null ? 'Τεκμηριωμένο' : value;
            showRows(field('loanCorrectiveRows'), correction.rows.flatMap(row => row.differences.map(change => ({
                ...change, day: row.day, source: row.source_case_id
            }))), row => [displayDate(row.day), row.source, row.label, displayValue(row.before), displayValue(row.after), row.difference]);
            field('loanCorrectiveScope').textContent = correction.canApprove
                ? `Διορθωτική υπόθεση ${correction.case_id}.`
                : 'Δεν υπάρχουν νέες διορθωτικές διαφορές για το επιλεγμένο διάστημα.';
            field('loanReceiveCorrective').disabled = !correction.canApprove;
        }
    }
    const previewDialog = { progress: 'Φόρτωση προεπισκόπησης…', failure: 'Η προεπισκόπηση δεν εμφανίστηκε' };
    onForm('loanResultsForm', async ({ from, through, mode }) => {
        clearPreview();
        const data = { agreement: select.value, from, through };
        if (!publishing) return showPreview(data);
        const result = await request('publish', { ...data, mode });
        return result.changed ? `Δημοσιεύτηκαν αποτελέσματα για ${displayDayCount(result.changed)}.` : 'Τα αποτελέσματα του διαστήματος έχουν ήδη δημοσιευτεί.';
    }, data => publishing ? { title: 'Δημοσίευση Απασχολήσεων', confirmation: `Να δημοσιευτούν τα αποτελέσματα για το διάστημα ${displayRange(data)};`,
        confirm: 'Δημοσίευση', progress: 'Δημοσίευση αποτελεσμάτων…', failure: 'Η δημοσίευση δεν ολοκληρώθηκε' } : previewDialog);
    field('loanReceive')?.addEventListener('click', () => {
        if (!preview || !matchesSelection(preview.data)) return;
        const { data, confirmation } = preview;
        perform(page, message, async () => {
            const result = await request('receive', { ...data, confirmation });
            clearPreview();
            return refreshAfterSave(result.changed ? `Παραλήφθηκαν αποτελέσματα για ${displayDayCount(result.changed)}.`
                : 'Τα αποτελέσματα του διαστήματος έχουν ήδη παραληφθεί.', () => showPreview(data));
        }, { title: 'Έγκριση παραλαβής', confirmation: `Να παραληφθούν τα αποτελέσματα για το διάστημα ${displayRange(data)};`,
            confirm: 'Έγκριση παραλαβής', progress: 'Παραλαβή αποτελεσμάτων…', failure: 'Η παραλαβή δεν ολοκληρώθηκε' });
    });
    field('loanReceiveCorrective')?.addEventListener('click', () => {
        if (!preview?.caseId || !matchesSelection(preview.data)) return;
        const { data, correctiveConfirmation: confirmation, caseId } = preview;
        perform(page, message, async () => {
            const result = await request('receive-corrective', { ...data, confirmation, confirmed: true });
            clearPreview();
            return result.changed
                ? `Εγκρίθηκαν διαφορές για ${displayDayCount(result.changed)} στην υπόθεση ${result.case_id}. Ολοκληρώστε την υπόθεση από τον Έλεγχο Απασχολήσεων.`
                : 'Οι διαφορές έχουν ήδη παραληφθεί.';
        }, { title: 'Έγκριση διορθωτικών διαφορών', confirm: 'Έγκριση διαφορών', progress: 'Αποθήκευση διορθωτικών διαφορών…',
            failure: 'Η διορθωτική παραλαβή δεν ολοκληρώθηκε', confirmation:
                `Να αποθηκευτούν οι διαφορές του εργαζομένου ${workerLabel(worker())} για το διάστημα ${displayRange(data)} στην υπόθεση ${caseId};` });
    });
    perform(page, message, () => refresh());
})();
