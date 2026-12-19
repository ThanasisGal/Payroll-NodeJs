'use strict';

(() => {
    const page = document.getElementById('overtimeApprovals');
    if (!page) return;

    const get = id => document.getElementById(id);
    const searchForm = get('overtimeSearch');
    const decisionForm = get('overtimeDecisionForm');
    const absenceForm = get('overtimeAbsenceForm');
    const actionForm = get('overtimeActionForm');
    const detail = get('overtimeDetail');
    const permissions = Object.fromEntries(['create', 'edit', 'verify', 'revoke'].map(key => [key, page.dataset[key] === 'true']));
    const statusLabels = { PENDING: 'Σε επαλήθευση', VERIFIED: 'Επαληθευμένη', REVOKED: 'Ανακληθείσα' };
    const changeLabels = { REGISTER: 'Καταχώριση', EDIT: 'Επεξεργασία', VERIFY: 'Επαλήθευση', REVOKE: 'Ανάκληση' };
    const athensDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Athens', dateStyle: 'short' });
    const dateTime = new Intl.DateTimeFormat('el-GR', { timeZone: 'Europe/Athens', dateStyle: 'short', timeStyle: 'medium' });
    const day = value => value ? athensDate.format(new Date(value)) : '—';
    const endDay = value => athensDate.format(new Date(new Date(value).getTime() - 1));
    const stamp = value => value ? dateTime.format(new Date(value)) : '—';
    const pad = value => String(value).padStart(2, '0');
    const hours = seconds => Number.isSafeInteger(seconds) && seconds >= 0
        ? [pad(Math.floor(seconds / 3600)), pad(Math.floor(seconds / 60) % 60), pad(seconds % 60)].join(':') : '—';
    let selectedDecision = null;
    let action = null;
    let searchRequest = 0;

    function duration(value) {
        const match = /^(\d{1,8}):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
        if (!match) throw new Error('Συμπληρώστε διάρκεια με μορφή ΩΩ:ΛΛ:ΔΔ.');
        return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
    }

    function node(tag, value) {
        const element = document.createElement(tag);
        if (value !== undefined) element.textContent = String(value);
        return element;
    }
    function button(label, event) {
        const element = node('button', label);
        element.type = 'button';
        element.className = 'btn btn-sm btn-outline-secondary';
        element.addEventListener('click', event);
        return element;
    }
    function url(path, query = {}) {
        const target = new URL(page.dataset.url + path, location.origin);
        target.search = new URLSearchParams({ company: page.dataset.company, ...query });
        return target;
    }
    async function request(path, query = {}, payload, document) {
        const headers = { Accept: 'application/json' };
        let body;
        if (payload) {
            headers['X-Overtime-CSRF'] = page.dataset.token;
            if (page.dataset.appToken) headers['X-CSRF-Token'] = page.dataset.appToken;
            body = new FormData();
            body.set('payload', JSON.stringify(payload));
            if (document?.size) body.set('document', document);
        }
        const response = await fetch(url(path, query), { headers, body, method: body ? 'POST' : 'GET' });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || 'Το αίτημα δεν ολοκληρώθηκε.');
        }
        return response.json();
    }

    function message(target, text, isError = false) {
        target.textContent = text;
        target.classList.toggle('text-danger', isError);
    }
    function tableRow(tbody, cells) {
        const row = node('tr');
        for (const cell of cells) {
            const column = node('td');
            column.append(cell instanceof Node ? cell : document.createTextNode(cell || '—'));
            row.append(column);
        }
        tbody.append(row);
    }
    function proofLink(record) {
        if (!record.proofId) return node('span', record.proofLabel || '—');
        const anchor = node('a', record.proofLabel);
        anchor.href = url('/document/' + record.proofId);
        return anchor;
    }

    function renderSearch(result) {
        const decisions = get('overtimeDecisionRows'), absences = get('overtimeAbsenceRows');
        decisions.replaceChildren();
        absences.replaceChildren();
        for (const record of result.decisions) {
            tableRow(decisions, [record.decisionNumber + ' / ' + record.protocolNumber,
                record.establishmentIds.join(', ') + ' · ' + (record.employeeIds.join(', ') || 'Όλη η εγκατάσταση'),
                day(record.validFrom) + ' – ' + endDay(record.validUntil), statusLabels[record.status],
                hours(record.balance.approvedSeconds), hours(record.balance.usedSeconds), hours(record.balance.availableSeconds),
                button('Προβολή ' + record.decisionNumber, () => {
                    openDetail(record._id).catch(error => message(get('overtimeStatus'), error.message, true));
                })]);
        }
        for (const record of result.absences) {
            const source = node('span', record.source + ' / ' + record.version);
            if (record.proofId) source.append(document.createElement('br'), proofLink(record));
            tableRow(absences, [record.establishmentId, record.employeeIds.join(', '), record.from + ' – ' + record.through,
                source, stamp(record.confirmedAt) + ' · ' + record.confirmedBy,
                record.cancelledAt ? stamp(record.cancelledAt) + ' · ' + record.cancelledBy + ' · ' + record.cancellationReason : '',
                record.cancelledAt || !permissions.revoke ? '' :
                    button('Ακύρωση επιβεβαίωσης', () => openAction('cancel', record))]);
        }
        return result.decisions.length + ' αποφάσεις · ' + result.absences.length + ' έλεγχοι απουσίας';
    }

    async function search() {
        const ticket = ++searchRequest;
        const params = Object.fromEntries([...new FormData(searchForm)].filter(([, value]) => value));
        if (get('overtimeExport')) get('overtimeExport').href = url('/export', params);
        const status = get('overtimeStatus');
        try {
            const result = await request('/search', params);
            if (ticket === searchRequest) message(status, renderSearch(result));
        } catch (error) {
            if (ticket === searchRequest) message(status, error.message, true);
        }
    }

    function description(parent, pairs) {
        const list = node('dl');
        for (const [label, value] of pairs) {
            const definition = node('dd');
            definition.append(value instanceof Node ? value : String(value ?? '—'));
            list.append(node('dt', label), definition);
        }
        parent.append(list);
    }
    function historyList(parent, title, records, format) {
        parent.append(node('h3', title));
        if (!records.length) {
            parent.append(node('p', 'Δεν υπάρχουν εγγραφές.'));
            return;
        }
        const list = node('ul');
        for (const record of records) list.append(node('li', format(record)));
        parent.append(list);
    }

    async function openDetail(id) {
        const { decision, charges } = await request('/decision/' + id);
        const content = get('overtimeDetailContent');
        content.replaceChildren();
        const actions = node('div');
        actions.className = 'overtime-actions mb-3';
        if (decision.status === 'PENDING' && permissions.edit)
            actions.append(button('Επεξεργασία', () => { detail.close(); editDecision(decision); }));
        if (decision.status === 'PENDING' && permissions.verify)
            actions.append(button('Επαλήθευση', () => openAction('verify', decision)));
        if (decision.status === 'VERIFIED' && permissions.revoke)
            actions.append(button('Ανάκληση', () => openAction('revoke', decision)));
        content.append(actions);
        description(content, [
            ['Απόφαση', decision.decisionNumber], ['Πρωτόκολλο', decision.protocolNumber], ['Εκδούσα αρχή', decision.authority],
            ['Έκδοση', day(decision.issuedAt)], ['Ισχύς', day(decision.validFrom) + ' – ' + endDay(decision.validUntil)],
            ['Εγκαταστάσεις', decision.establishmentIds.join(', ')], ['Εργαζόμενοι', decision.employeeIds.join(', ') || 'Όλη η εγκατάσταση'],
            ['Κατάσταση', statusLabels[decision.status]], ['Ανάκληση από', day(decision.revokedAt)],
            ['Τεκμήριο', proofLink(decision)], ['Εγκεκριμένες ώρες', hours(decision.balance.approvedSeconds)],
            ['Χρησιμοποιημένες ώρες', hours(decision.balance.usedSeconds)], ['Διαθέσιμες ώρες', hours(decision.balance.availableSeconds)]
        ]);
        if (decision.balance.employeeLimits.length) historyList(content, 'Ατομικά υπόλοιπα', decision.balance.employeeLimits, limit =>
            limit.employeeId + ' · εγκεκριμένες ' + hours(limit.approvedSeconds) + ' · χρησιμοποιημένες ' +
                hours(limit.usedSeconds) + ' · διαθέσιμες ' + hours(limit.availableSeconds));
        if (decision.historyRestricted) content.append(node('p', 'Το ιστορικό απαιτεί πρόσβαση στο προηγούμενο πεδίο εφαρμογής.'));
        else historyList(content, 'Ιστορικό μεταβολών', decision.history, record =>
            changeLabels[record.action] + ' · ' + stamp(record.audit.at) + ' · ' + record.audit.actorId + ' · ' + record.audit.reason +
                (record.previous ? ' · προηγούμενη απόφαση ' + record.previous.decisionNumber + ' / ' + record.previous.protocolNumber : ''));
        historyList(content, 'Ιστορικό καταναλώσεων και αντισταθμίσεων', charges, record =>
            (record.kind === 'CHARGE' ? 'Χρέωση' : 'Αντιστάθμιση') + ' · ' + record.employeeId + ' · ' +
                stamp(record.start * 1000) + ' – ' + stamp(record.end * 1000) + ' · ' + hours(record.seconds) +
                (record.correctionId ? ' · διόρθωση ' + record.correctionId : ''));
        if (!detail.open) detail.showModal();
    }

    function formStatus(form) {
        return form.querySelector('.overtime-dialog-status');
    }

    function editDecision(record) {
        selectedDecision = record || null;
        decisionForm.reset();
        message(formStatus(decisionForm), '');
        if (record) {
            for (const field of ['decisionNumber', 'protocolNumber', 'authority']) decisionForm.elements[field].value = record[field];
            for (const field of ['issuedAt', 'validFrom']) decisionForm.elements[field].value = day(record[field]);
            decisionForm.elements.validThrough.value = endDay(record.validUntil);
            for (const field of ['establishmentIds', 'employeeIds']) {
                for (const option of decisionForm.elements[field].options) option.selected = record[field].includes(option.value);
            }
            decisionForm.elements.limitType.value = record.shared ? 'shared' : 'individual';
            decisionForm.elements.approved.value = hours(record.approvedSeconds);
            decisionForm.elements.employeeLimits.value = record.employeeLimits.map(limit =>
                limit.employeeId + ' ' + hours(limit.seconds)).join('\n');
            decisionForm.elements.allowAnnualExcess.checked = record.allowAnnualExcess;
            decisionForm.elements.allowDailyExcess.checked = record.allowDailyExcess;
        }
        get('overtimeDecisionEditor').showModal();
    }

    function openAction(type, record) {
        action = { type, record };
        actionForm.reset();
        message(formStatus(actionForm), '');
        get('overtimeActionTitle').textContent = ({
            verify: 'Επαλήθευση απόφασης', revoke: 'Ανάκληση απόφασης', cancel: 'Ακύρωση επιβεβαίωσης'
        })[type];
        get('overtimeEffectiveDate').hidden = type !== 'revoke';
        actionForm.elements.effectiveDate.required = type === 'revoke';
        get('overtimeReviewed').hidden = type !== 'verify';
        actionForm.elements.reviewed.required = type === 'verify';
        get('overtimeAction').showModal();
    }

    function workingForm(form, perform) {
        form?.addEventListener('submit', async event => {
            event.preventDefault();
            const submit = event.submitter || form.querySelector('button:not([type]),button[type="submit"]');
            if (submit.disabled) return;
            submit.disabled = true;
            message(formStatus(form), '');
            try {
                await perform(new FormData(form));
                form.closest('dialog').close();
                await search();
            } catch (error) { message(formStatus(form), error.message, true); }
            finally { submit.disabled = false; }
        });
    }

    workingForm(decisionForm, async data => {
        const input = Object.fromEntries(data);
        input.employeeIds = data.getAll('employeeIds');
        input.establishmentIds = data.getAll('establishmentIds');
        input.allowAnnualExcess = data.has('allowAnnualExcess');
        input.allowDailyExcess = data.has('allowDailyExcess');
        input.shared = data.get('limitType') === 'shared';
        if (input.shared) input.approvedSeconds = duration(data.get('approved'));
        input.employeeLimits = data.get('employeeLimits').trim().split(/\n/).filter(line => line.trim()).map(line => {
            const [employeeId, amount, ...extra] = line.trim().split(/\s+/);
            if (!amount || extra.length) throw new Error('Χρησιμοποιήστε έναν κωδικό και μία διάρκεια ανά γραμμή.');
            return { employeeId, seconds: duration(amount) };
        });
        if (selectedDecision) input.version = selectedDecision.managementVersion;
        await request(selectedDecision ? '/decision/' + selectedDecision._id + '/edit' : '/decision', {}, input, data.get('document'));
    });
    workingForm(absenceForm, data => request('/absence', {}, {
        ...Object.fromEntries(data), employeeIds: data.getAll('employeeIds'), reviewed: data.has('reviewed')
    }, data.get('document')));
    workingForm(actionForm, async data => {
        const { type, record } = action;
        const input = { ...Object.fromEntries(data), version: record.managementVersion, reviewed: data.has('reviewed') };
        await request(type === 'cancel' ? '/absence/' + record._id + '/cancel' : '/decision/' + record._id + '/' + type, {}, input);
        if (type !== 'cancel') await openDetail(record._id);
    });

    function filterEmployees(branch, employees) {
        if (!branch || !employees) return;
        for (const option of employees.options) {
            const hidden = Boolean(branch.value && option.dataset.branch && option.dataset.branch !== branch.value);
            option.hidden = hidden;
            option.disabled = hidden;
            if (hidden) option.selected = false;
        }
    }

    searchForm.elements.company.addEventListener('change', () => {
        location.assign(url('', { company: searchForm.elements.company.value }));
    });
    searchForm.elements.establishmentId.addEventListener('change', () =>
        filterEmployees(searchForm.elements.establishmentId, searchForm.elements.employeeId));
    absenceForm?.elements.establishmentId.addEventListener('change', () =>
        filterEmployees(absenceForm.elements.establishmentId, absenceForm.elements.employeeIds));
    searchForm.addEventListener('submit', event => { event.preventDefault(); search(); });
    get('newOvertimeDecision')?.addEventListener('click', () => editDecision());
    get('newOvertimeAbsence')?.addEventListener('click', () => {
        absenceForm.reset();
        filterEmployees(absenceForm.elements.establishmentId, absenceForm.elements.employeeIds);
        message(formStatus(absenceForm), '');
        get('overtimeAbsenceEditor').showModal();
    });
    for (const element of page.querySelectorAll('[data-close]'))
        element.addEventListener('click', () => element.closest('dialog').close());
    search();
})();
