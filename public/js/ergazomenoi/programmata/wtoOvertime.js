'use strict';

(() => {
    const app = document.getElementById('wtoOvertimeApp');
    if (!app) return;
    const card = document.getElementById('wtoOvertimeCard');
    const branch = document.getElementById('wtoOvertimeBranch');
    const from = document.getElementById('wtoOvertimeFrom');
    const to = document.getElementById('wtoOvertimeTo');
    const previewButton = document.getElementById('wtoOvertimePreviewButton');
    const submitButton = document.getElementById('wtoOvertimeSubmitButton');
    const status = document.getElementById('wtoOvertimeStatus');
    const summary = document.getElementById('wtoOvertimeSummary');
    const rowsBody = document.getElementById('wtoOvertimeRows');
    const helpTooltip = document.getElementById('wtoOvertimeHelpTooltip');
    const canExport = app.dataset.canExport === 'true';
    const excessTooltipText = 'Η απολογιστική νόμιμη υπερωρία της ημέρας υπερβαίνει τις 3 ώρες. Στην αυτόματη υποβολή θα συμπεριληφθούν έως 3 ώρες. Ο επιπλέον χρόνος δεν περιλαμβάνεται στην αυτόματη υποβολή.';
    let validPreview = null;
    let inputRevision = 0;
    let layoutFrame = null;
    let hoveredTooltipTarget = null;
    let focusedTooltipTarget = null;
    let activeTooltipTarget = null;

    function syncCardHeight() {
        if (!card) return;
        const cardTop = card.getBoundingClientRect().top;
        const footer = document.querySelector('.footer');
        const footerTop = footer ? Math.min(footer.getBoundingClientRect().top, window.innerHeight) : window.innerHeight;
        const cardHeight = Math.max(360, Math.floor(footerTop - cardTop - 25));
        card.style.height = `${cardHeight}px`;
        card.style.maxHeight = `${cardHeight}px`;
    }
    function scheduleCardHeightSync() {
        if (layoutFrame !== null) window.cancelAnimationFrame(layoutFrame);
        layoutFrame = window.requestAnimationFrame(() => { layoutFrame = null; syncCardHeight(); });
    }
    function initLayout() {
        syncCardHeight();
        window.addEventListener('resize', scheduleCardHeightSync);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initLayout, { once: true });
    } else initLayout();

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>'"]/g, (char) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
        })[char]);
    }
    function formatGreekDate(value) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
        return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value ?? '');
    }
    function formatMinutes(value) {
        const minutes = Math.max(0, Number.parseInt(value, 10) || 0);
        return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
    }
    function csrfHeaders() {
        const token = document.getElementById('wtoOvertimeCsrf')?.value || '';
        return { 'Content-Type': 'application/json', ...(token ? { 'x-csrf-token': token } : {}) };
    }
    function input() {
        return { ypokatasthma: branch.value, from_date: from.value, to_date: to.value };
    }
    function invalidatePreview(message = 'Τα φίλτρα άλλαξαν. Εκτελέστε νέα προεπισκόπηση.') {
        inputRevision += 1;
        validPreview = null;
        submitButton.disabled = true;
        status.className = 'alert alert-secondary mt-3 mb-0';
        status.textContent = message;
    }
    function setBusy(busy) {
        previewButton.disabled = busy;
        submitButton.disabled = busy || !validPreview || !canExport;
    }
    function tooltipTarget(node) {
        const target = node?.closest?.('[data-wto-overtime-tooltip]');
        return target && rowsBody.contains(target) ? target : null;
    }
    function hideHelpTooltip() {
        if (!helpTooltip) return;
        activeTooltipTarget?.removeAttribute('aria-describedby');
        activeTooltipTarget = null;
        helpTooltip.style.visibility = 'hidden';
        helpTooltip.style.opacity = '0';
        helpTooltip.style.top = '-9999px';
        helpTooltip.style.left = '-9999px';
    }
    function showHelpTooltip(target) {
        if (!helpTooltip || !target) return;
        const text = target.dataset.wtoOvertimeTooltip || '';
        if (!text) return;

        hideHelpTooltip();
        helpTooltip.textContent = text;
        helpTooltip.style.top = '0px';
        helpTooltip.style.left = '0px';

        const viewportPadding = 10;
        const gap = 8;
        const targetRect = target.getBoundingClientRect();
        const tooltipRect = helpTooltip.getBoundingClientRect();
        const maximumLeft = Math.max(viewportPadding,
            window.innerWidth - tooltipRect.width - viewportPadding);
        const finalLeft = Math.min(maximumLeft, Math.max(viewportPadding,
            targetRect.left + targetRect.width / 2 - tooltipRect.width / 2));
        const preferredTop = targetRect.top - tooltipRect.height - gap;
        const bottomTop = targetRect.bottom + gap;
        const maximumTop = Math.max(viewportPadding,
            window.innerHeight - tooltipRect.height - viewportPadding);
        const finalTop = Math.min(maximumTop, Math.max(viewportPadding,
            preferredTop >= viewportPadding ? preferredTop : bottomTop));

        helpTooltip.style.top = `${Math.round(finalTop)}px`;
        helpTooltip.style.left = `${Math.round(finalLeft)}px`;
        activeTooltipTarget = target;
        target.setAttribute('aria-describedby', helpTooltip.id);
        helpTooltip.style.visibility = 'visible';
        helpTooltip.style.opacity = '1';
    }
    function renderSubmissionRow(row) {
        const requiresAttention = Number(row.excess_minutes) > 0;
        const statusCell = row.result_validity === 'PROVISIONAL'
            ? '<td class="text-warning fw-semibold">ΠΡΟΣΩΡΙΝΟ ΑΠΟΤΕΛΕΣΜΑ</td>'
            : row.result_validity === 'UNAVAILABLE'
            ? '<td class="text-warning fw-semibold">ΜΗ ΔΙΑΘΕΣΙΜΟ ΑΠΟΤΕΛΕΣΜΑ</td>'
            : requiresAttention
            ? `<td class="wto-overtime-status-attention fw-semibold" tabindex="0"
                data-wto-overtime-tooltip="${escapeHtml(excessTooltipText)}">ΠΡΟΣΟΧΗ</td>`
            : '<td class="text-success fw-semibold">ΕΤΟΙΜΟ</td>';
        return `<tr>
            <td>${escapeHtml(row.employee_code)}</td><td>${escapeHtml(row.afm)}</td>
            <td>${escapeHtml(`${row.eponymo} ${row.onoma}`)}</td><td>${escapeHtml(formatGreekDate(row.date))}</td>
            <td>${escapeHtml(formatMinutes(row.submitted_overtime_minutes))}</td>
            <td>${escapeHtml(row.f_type)}</td><td>${escapeHtml(row.f_from)}</td>
            <td>${escapeHtml(row.f_to)}</td>${statusCell}
        </tr>`;
    }
    function renderBlockingRow(item) {
        return `<tr>
            <td>${escapeHtml(item.employee_code || '—')}</td><td>—</td><td>—</td>
            <td>${escapeHtml(formatGreekDate(item.date || ''))}</td>
            <td>—</td><td>—</td><td>—</td><td>—</td>
            <td class="text-danger fw-semibold" tabindex="0"
                data-wto-overtime-tooltip="${escapeHtml(item.message || '')}">ΑΠΑΙΤΕΙ ΕΛΕΓΧΟ</td>
        </tr>`;
    }
    function render(data) {
        summary.hidden = false;
        document.getElementById('wtoOvertimeEmployeeCount').textContent = data.employee_count;
        document.getElementById('wtoOvertimeDayCount').textContent = data.employee_day_count;
        document.getElementById('wtoOvertimeSubmittedTotal').textContent = formatMinutes(data.total_submitted_overtime_minutes);
        hoveredTooltipTarget = null;
        focusedTooltipTarget = null;
        hideHelpTooltip();
        const visibleRows = [
            ...(Array.isArray(data.rows) ? data.rows.map(renderSubmissionRow) : []),
            ...(Array.isArray(data.blockers) ? data.blockers.map(renderBlockingRow) : [])
        ];
        rowsBody.innerHTML = visibleRows.length ? visibleRows.join('') :
            '<tr><td colspan="9" class="text-center text-muted">Δεν βρέθηκαν υποβλητέες νόμιμες υπερωρίες.</td></tr>';
        validPreview = data.submission_eligible && data.parity?.exact &&
            /^[a-f0-9]{64}$/.test(String(data.preview_fingerprint || '')) ? data : null;
        submitButton.disabled = !validPreview || !canExport;
        status.className = validPreview ? (data.warning_count ? 'alert alert-warning mt-3 mb-0' :
            'alert alert-success mt-3 mb-0') : data.blocker_count ? 'alert alert-danger mt-3 mb-0' :
            'alert alert-info mt-3 mb-0';
        status.textContent = data.submission_past_deadline
            ? `Η προεπισκόπηση είναι διαθέσιμη για έλεγχο. Η προθεσμία υποβολής έληξε στις ${formatGreekDate(data.submission_deadline)}. Η τελική υποβολή δεν επιτρέπεται. Δεν αποθηκεύτηκε καμία αλλαγή.`
            : validPreview
            ? data.warning_count
                ? 'Η προεπισκόπηση είναι έτοιμη για υποβολή στο ΕΡΓΑΝΗ.\nΟι ημέρες που χρειάζονται προσοχή επισημαίνονται στη στήλη «Κατάσταση».'
                : 'Η προεπισκόπηση είναι έτοιμη για υποβολή στο ΕΡΓΑΝΗ.'
            : data.blocker_count ? 'Η προεπισκόπηση δεν μπορεί να υποβληθεί ακόμη.\nΕλέγξτε τις γραμμές με ένδειξη στη στήλη «Κατάσταση».'
                : 'Δεν υπάρχουν υποβλητέες νόμιμες υπερωρίες στο επιλεγμένο φίλτρο.';
        const coverage = data.submission_coverage;
        if (coverage && !['NEW','EMPTY'].includes(coverage.status)) {
            validPreview = null; submitButton.disabled = true;
            const submitted = coverage.status === 'SUBMITTED';
            status.className = submitted ? 'alert alert-success mt-3 mb-0' : 'alert alert-warning mt-3 mb-0';
            const labels = {PARTIAL:'Μερική κάλυψη από προηγούμενες υποβολές',
                OVERLAP_CHANGED:'Επικάλυψη με διαφορετικά ήδη υποβληθέντα αποτελέσματα',
                UNKNOWN:'Μη επιβεβαιωμένη προηγούμενη προσπάθεια'};
            status.textContent = submitted ? 'ΥΠΟΒΛΗΘΗΚΕ · Πρωτόκολλο: ' + coverage.protocols.join(', ')
                : (labels[coverage.status] || 'Απαιτείται έλεγχος προηγούμενης υποβολής') +
                    '. 1. Ελέγξτε τα προηγούμενα πρωτόκολλα. 2. Ζητήστε συμφωνία πριν από νέα υποβολή. ' +
                    'Δεν δημιουργήθηκε νέα υποβολή και δεν αποθηκεύτηκε αλλαγή. Κωδικός αναφοράς: WTO_SUBMISSION_' + coverage.status + '.';
            if (data.history_documentation_pending) status.textContent += ' · Εκκρεμεί τεκμηρίωση Ιστορικού.';
        }
    }
    rowsBody.addEventListener('mouseover', (event) => {
        const target = tooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        hoveredTooltipTarget = target;
        showHelpTooltip(target);
    });
    rowsBody.addEventListener('mouseout', (event) => {
        const target = tooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        if (hoveredTooltipTarget === target) hoveredTooltipTarget = null;
        if (focusedTooltipTarget !== target) hideHelpTooltip();
    });
    rowsBody.addEventListener('focusin', (event) => {
        const target = tooltipTarget(event.target);
        if (!target) return;
        focusedTooltipTarget = target;
        showHelpTooltip(target);
    });
    rowsBody.addEventListener('focusout', (event) => {
        const target = tooltipTarget(event.target);
        if (!target || target.contains(event.relatedTarget)) return;
        if (focusedTooltipTarget === target) focusedTooltipTarget = null;
        if (hoveredTooltipTarget !== target) hideHelpTooltip();
    });
    window.addEventListener('scroll', hideHelpTooltip, true);
    window.addEventListener('resize', hideHelpTooltip);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') hideHelpTooltip();
    });
    async function requestJson(url, body) {
        const response = await fetch(url, { method: 'POST', headers: csrfHeaders(),
            credentials: 'same-origin', body: JSON.stringify(body) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success !== true) {
            const error = new Error(data.message || 'Αποτυχία αιτήματος.');
            error.code = data.code || '';
            error.status = response.status;
            throw error;
        }
        return data;
    }
    previewButton.addEventListener('click', async () => {
        if (!branch.value || !from.value || !to.value || from.value > to.value) {
            if (window.Swal) await window.ErganiFormsSwal.fire({ title: 'Μη έγκυρα φίλτρα',
                text: 'Συμπληρώστε υποκατάστημα και έγκυρο διάστημα ημερομηνιών.', icon: 'warning' });
            return;
        }
        invalidatePreview('Φόρτωση προεπισκόπησης…');
        const requestedInput = input();
        const requestedRevision = inputRevision;
        setBusy(true);
        try {
            const data = await requestJson('/api/ergazomenoi/programmata/wto-overtime/preview', requestedInput);
            if (requestedRevision !== inputRevision || JSON.stringify(requestedInput) !== JSON.stringify(input())) return;
            render(data);
            if (data.submission_past_deadline && window.Swal) await window.ErganiFormsSwal.fire({
                title: 'Εκπρόθεσμη περίοδος', icon: 'info',
                text: 'Δεν είναι δυνατή η υποβολή λόγω εκπροθέσμου.', confirmButtonText: 'Κλείσιμο'
            });
        } catch (error) {
            status.className = 'alert alert-danger mt-3 mb-0';
            status.textContent = error.message;
            if (window.Swal) await window.ErganiFormsSwal.fire({ title: 'Σφάλμα προεπισκόπησης', text: error.message, icon: 'error' });
        } finally { setBusy(false); }
    });
    submitButton.addEventListener('click', async () => {
        if (!validPreview || !canExport) return;
        const selectedBranch = branch.options[branch.selectedIndex]?.textContent?.trim() || branch.value;
        const confirmationHtml = `<div class="text-start">
            <p><strong>Εταιρεία:</strong> ${escapeHtml(app.dataset.companyName)}</p>
            <p><strong>Υποκατάστημα:</strong> ${escapeHtml(selectedBranch)}</p>
            <p><strong>Πραγματικό διάστημα:</strong> ${escapeHtml(validPreview.actual_from)} – ${escapeHtml(validPreview.actual_to)}</p>
            <p><strong>Εργαζόμενοι:</strong> ${validPreview.employee_count}<br>
            <strong>Ημέρες υπερωρίας:</strong> ${validPreview.employee_day_count}<br>
            <strong>Σύνολο υποβαλλόμενων υπερωριών:</strong> ${formatMinutes(validPreview.total_submitted_overtime_minutes)}</p>
            <p class="text-danger"><strong>Η ενέργεια θα πραγματοποιήσει οριστική υποβολή WTOOvA στο ΕΡΓΑΝΗ.</strong></p></div>`;
        const result = window.Swal ? await window.ErganiFormsSwal.fire({ title: 'Οριστική υποβολή υπερωριών',
            html: confirmationHtml, icon: 'warning', showCancelButton: true,
            confirmButtonText: 'Οριστική υποβολή', cancelButtonText: 'Ακύρωση', focusCancel: true }) :
            { isConfirmed: window.confirm('Η ενέργεια θα πραγματοποιήσει οριστική υποβολή WTOOvA στο ΕΡΓΑΝΗ.') };
        if (!result.isConfirmed) return;
        setBusy(true);
        try {
            const requestId = window.crypto?.randomUUID ? window.crypto.randomUUID() :
                `wtoova-${Date.now()}-${Math.random().toString(16).slice(2)}`;
            const data = await requestJson('/api/ergazomenoi/programmata/wto-overtime/submit',
                { ...input(), request_id: requestId,
                    preview_fingerprint: validPreview.preview_fingerprint });
            validPreview = null;
            submitButton.disabled = true;
            if (data.idempotent === true && window.Swal) {
                await window.ErganiFormsSwal.fire({ title: 'Ήδη υποβλημένο', icon: 'success',
                    html: `<p>Η ίδια υποβολή WTOOvA έχει ήδη ολοκληρωθεί.</p>
                        <p>Πρωτόκολλο: <strong>${escapeHtml(data.protocol || '—')}</strong></p>
                        <p>Δεν πραγματοποιήθηκε νέα υποβολή.</p>` });
            }
            await window.ErganiRestSubmissionUi.presentSubmissionResultSafely({
                ...data, processDescription: 'Οργάνωση Χρόνου Εργασίας - Υπερωρίες - Απολογιστικό',
                pdfViewerVariant: 'compact-portrait'
            }, { showDialog: options => window.ErganiFormsSwal.fire(options) });
        } catch (error) {
            if (error.code === 'WTOOVA_PREVIEW_STALE' ||
                error.code === 'WTOOVA_INVALID_PREVIEW_FINGERPRINT') {
                invalidatePreview('Τα δεδομένα άλλαξαν. Εκτελέστε νέα προεπισκόπηση πριν από την υποβολή.');
            }
            if (window.Swal) await window.ErganiFormsSwal.fire({ title: 'Αποτυχία υποβολής', text: error.message, icon: 'error' });
        } finally { setBusy(false); }
    });
    [branch, from, to].forEach((element) => element.addEventListener('change', () => invalidatePreview()));
})();
