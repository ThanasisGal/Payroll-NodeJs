'use strict';

(() => {
    const field = id => document.getElementById(id);
    const page = field('employmentLoanTransferPage');
    const review = field('employmentLoanReceivedReview');
    if (!page && !review) return;
    const endpoint = '/api/employment-loan-transfer/';
    const states = { REQUESTED: 'Αναμονή έγκρισης', APPROVED: 'Εγκεκριμένη', REVOKED: 'Ανακληθείσα',
        MISSING: 'Αναμονή δημοσίευσης', STALE: 'Χρειάζεται επανέλεγχος', RECEIVED: 'Παραλήφθηκε',
        READY: 'Διαθέσιμο για παραλαβή' };
    const modes = { APPROVED: 'Ελεγμένο', INTERIM: 'Ενδιάμεσο', FINALIZED: 'Οριστικοποιημένο', CORRECTED: 'Διορθωμένο' };

    async function request(target, data) {
        const response = await fetch(endpoint + target, data ? {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'CSRF-Token': page.dataset.csrfToken },
            body: JSON.stringify(data), skipLoader: true
        } : { cache: 'no-store', skipLoader: true });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Η πρόσβαση στην ενημέρωση δεν επιβεβαιώθηκε.');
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

    function perform(root, message, work) {
        if (root.dataset.busy) return;
        root.dataset.busy = 'true';
        root.setAttribute('aria-busy', 'true');
        message.textContent = '';
        const loader = window.AppLoader;
        loader?.begin();
        Promise.resolve().then(work).catch(error => {
            message.textContent = error.message || 'Η ενημέρωση δεν επιβεβαιώθηκε.';
        }).finally(() => {
            delete root.dataset.busy;
            root.setAttribute('aria-busy', 'false');
            loader?.end();
        });
    }

    if (review) {
        let pageNumber = 1;
        const previous = field('loanReceivedPrevious'), next = field('loanReceivedNext');
        const branchSelect = field('ypokatasthma');
        const load = number => perform(review, field('loanReceivedMessage'), async () => {
            field('loanReceivedRows').replaceChildren();
            previous.disabled = next.disabled = true;
            const branch = String(branchSelect?.tomselect?.getValue() || branchSelect?.value ||
                field('ypokatasthma_stathera_advanced')?.value || '').trim();
            if (!/^\d{4}$/.test(branch)) {
                throw new Error('Η εμφάνιση των παραλαβών σταμάτησε επειδή δεν επιλέχθηκε συγκεκριμένο παράρτημα. ' +
                    '1. Επιλέξτε το παράρτημα από τη λίστα. 2. Πατήστε ξανά «Εμφάνιση για το επιλεγμένο εύρος». ' +
                    'Δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: LOAN_REVIEW_BRANCH_REQUIRED.');
            }
            const params = new URLSearchParams({ page: number, from: field('apo_hmeromhnia').value,
                through: field('eos_hmeromhnia').value, code: field('kodikos')?.value || '', branch });
            const result = await request('received?' + params);
            pageNumber = number;
            previous.disabled = number <= 1;
            next.disabled = !result.hasNext;
            if (!result.rows.length) field('loanReceivedMessage').textContent = 'Δεν βρέθηκαν παραλαβές ή συμφωνίες για το διάστημα.';
            showRows(field('loanReceivedRows'), result.rows, row => [row.code, row.day, row.source,
                row.correctiveCaseId ? `Παραλήφθηκε στην υπόθεση ${row.correctiveCaseId}` : states[row.state],
                modes[row.mode], row.facts?.ores_pragmatikhs_ergasias_apologistika]);
        });
        field('loanReceivedLoad').addEventListener('click', () => load(1));
        previous.addEventListener('click', () => load(pageNumber - 1));
        next.addEventListener('click', () => load(pageNumber + 1));
        for (const id of ['searchBtn', 'apo_hmeromhnia', 'eos_hmeromhnia', 'ypokatasthma', 'ypokatasthma_stathera_advanced', 'kodikos']) {
            field(id)?.addEventListener(id === 'searchBtn' ? 'click' : 'change', () => {
                field('loanReceivedRows').replaceChildren();
                previous.disabled = next.disabled = true;
                field('loanReceivedMessage').textContent = '';
            });
        }
        return;
    }

    const message = field('loanTransferMessage');
    const select = field('loanAgreementSelect');
    const form = field('loanResultsForm');
    const inputValues = form => Object.fromEntries(new FormData(form));
    let agreements = [], agreementPage = 1, preview = null;
    const selected = () => agreements.find(item => item._id === select.value);
    const matchesSelection = data => data.agreement === select.value && data.from === form.elements.from.value &&
        data.through === form.elements.through.value;

    function clearPreview() {
        preview = null;
        field('loanPreview').classList.add('d-none');
        field('loanReceive').disabled = true;
        field('loanCorrectivePreview').classList.add('d-none');
        field('loanCorrectiveRows').replaceChildren();
        field('loanReceiveCorrective').disabled = true;
    }

    function presentAgreement() {
        clearPreview();
        const item = selected();
        const source = item?.side === 'source';
        field('loanAgreementEvidence').textContent = item ?
            `${item.from} – ${item.through} · ${item.evidence}` : '';
        field('loanApproveForm').classList.toggle('d-none', !source || item.state !== 'REQUESTED');
        form.classList.toggle('d-none', item?.state !== 'APPROVED');
        field('loanPublishMode').classList.toggle('d-none', !source);
        field('loanPreviewOrPublish').textContent = source ? 'Δημοσίευση διαστήματος' : 'Προεπισκόπηση διαστήματος';
        field('loanRevoke').classList.toggle('d-none', !item || item.state === 'REVOKED');
        for (const key of ['from', 'through']) {
            form.elements[key].value = '';
            form.elements[key].min = item?.from || '';
            form.elements[key].max = item?.through || '';
        }
    }

    async function refresh(number = agreementPage, keep = select.value) {
        const result = await request('agreements?' + new URLSearchParams({ page: number }));
        agreementPage = number;
        agreements = result.agreements;
        select.replaceChildren(new Option('Επιλογή συμφωνίας', ''), ...agreements.map(item =>
            new Option(`${item.code} · ${item.side === 'source' ? 'Κοινοποίηση' : 'Παραλαβή'} · ${states[item.state]} · ${item.from}`, item._id)));
        select.value = agreements.some(item => item._id === keep) ? keep : '';
        field('loanAgreementPrevious').disabled = number <= 1;
        field('loanAgreementNext').disabled = agreements.length < 25;
        presentAgreement();
    }

    function onForm(id, work) {
        field(id).addEventListener('submit', event => {
            event.preventDefault();
            const values = inputValues(event.currentTarget);
            perform(page, message, () => work(values));
        });
    }

    select.addEventListener('change', presentAgreement);
    form.addEventListener('change', clearPreview);
    field('loanAgreementPrevious').addEventListener('click', () => perform(page, message, () => refresh(agreementPage - 1)));
    field('loanAgreementNext').addEventListener('click', () => perform(page, message, () => refresh(agreementPage + 1)));
    onForm('loanAgreementForm', async data => {
        const result = await request('propose', data);
        field('loanAgreementForm').reset();
        await refresh(1, result.agreement);
        message.textContent = 'Το αίτημα αποθηκεύτηκε και αναμένει έγκριση της εταιρείας που θα κοινοποιήσει τα αποτελέσματα.';
    });
    onForm('loanApproveForm', async data => {
        await request('approve', { ...data, agreement: select.value });
        await refresh();
        message.textContent = 'Η κοινοποίηση εγκρίθηκε.';
    });
    field('loanRevoke').addEventListener('click', () => perform(page, message, async () => {
        if (!window.confirm('Να ανακληθεί η συμφωνία κοινοποίησης;')) return;
        await request('revoke', { agreement: select.value });
        await refresh();
        message.textContent = 'Η συμφωνία ανακλήθηκε.';
    }));
    async function showPreview(data, number) {
        const result = await request('preview?' + new URLSearchParams({ ...data, page: number }));
        if (!matchesSelection(data)) return;
        if (result.targetFinalized) {
            const block = field('loanCorrectivePreview');
            block.classList.remove('d-none');
            field('loanCorrectiveScope').textContent = 'Ο προορισμός είναι οριστικοποιημένος. Η παραλαβή καταγράφεται στη διορθωτική υπόθεση.';
            const correction = await request('corrective-preview?' + new URLSearchParams(data));
            if (!matchesSelection(data)) return;
            preview = { data, confirmation: correction.confirmation, caseId: correction.case_id };
            const displayValue = value => typeof value === 'boolean' ? (value ? 'Ναι' : 'Όχι') : value;
            showRows(field('loanCorrectiveRows'), correction.rows.flatMap(row => row.differences.map(change => ({
                ...change, day: row.day, source: row.source_case_id
            }))), row => [row.day, row.source, row.label, displayValue(row.before), displayValue(row.after), row.difference]);
            field('loanCorrectiveScope').textContent = correction.canApprove
                ? `Διορθωτική υπόθεση ${correction.case_id} · ${data.from} – ${data.through}. Η οικονομική απόδοση εκκρεμεί.`
                : 'Δεν υπάρχουν νέες διορθωτικές διαφορές για το επιλεγμένο διάστημα.';
            field('loanReceiveCorrective').disabled = !correction.canApprove;
            return;
        }
        preview = { data, number, confirmation: result.confirmation };
        field('loanPreview').classList.remove('d-none');
        field('loanPreviewScope').textContent = `${data.from} – ${data.through} · Σελίδα ${number} από ${result.pages}`;
        field('loanPreviewPrevious').disabled = number <= 1;
        field('loanPreviewNext').disabled = number >= result.pages;
        field('loanReceive').disabled = !result.canWrite;
        showRows(field('loanPreviewRows'), result.rows, row => [row.day, states[row.state], modes[row.mode],
            row.facts?.ores_pragmatikhs_ergasias_apologistika]);
    }
    onForm('loanResultsForm', async ({ from, through, mode }) => {
        clearPreview();
        const data = { agreement: select.value, from, through };
        if (selected()?.side === 'source') {
            if (!window.confirm(`Να δημοσιευτούν τα αποτελέσματα από ${from} έως ${through};`)) return;
            const result = await request('publish', { ...data, mode });
            message.textContent = `Δημοσιεύτηκαν μεταβολές για ${result.changed} ημέρες.`;
        } else await showPreview(data, 1);
    });
    field('loanPreviewPrevious').addEventListener('click', () =>
        perform(page, message, () => showPreview(preview.data, preview.number - 1)));
    field('loanPreviewNext').addEventListener('click', () =>
        perform(page, message, () => showPreview(preview.data, preview.number + 1)));
    field('loanReceive').addEventListener('click', () => perform(page, message, async () => {
        const { data, confirmation } = preview;
        if (!window.confirm(`Να παραληφθούν οι μεταβολές για όλο το επιλεγμένο διάστημα ${data.from} – ${data.through};`)) return;
        const result = await request('receive', { ...data, confirmation });
        await showPreview(data, 1);
        message.textContent = `Ενημερώθηκαν ${result.changed} ημέρες.`;
    }));
    field('loanReceiveCorrective').addEventListener('click', () => perform(page, message, async () => {
        if (!preview?.caseId || !matchesSelection(preview.data)) return;
        const { data, confirmation, caseId } = preview;
        if (!window.confirm(`Να αποθηκευτούν οι εμφανιζόμενες διαφορές του εργαζομένου ${selected().code} από ${data.from} έως ${data.through} στην υπόθεση ${caseId};`)) return;
        const result = await request('receive-corrective', { ...data, confirmation, confirmed: true });
        clearPreview();
        const days = result.changed === 1 ? 'μία ημέρα' : `${result.changed} ημέρες`;
        message.textContent = result.changed
            ? `Εγκρίθηκαν διαφορές για ${days} στην υπόθεση ${result.case_id}. Ολοκληρώστε την υπόθεση από τον Έλεγχο Απασχολήσεων.`
            : 'Οι διαφορές έχουν ήδη παραληφθεί.';
    }));
    perform(page, message, () => refresh());
})();
