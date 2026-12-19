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
    const display = value => EmploymentTimeReadProjection.display(value);
    const states = {
        SUBMITTABLE: 'Προς υποβολή', SUBMITTED: 'Υποβλήθηκε', SUBMITTED_TIMELY: 'Εμπρόθεσμη κάλυψη',
        UNKNOWN_PROTOCOL: 'Άγνωστη έκβαση υποβολής', CONFIRMED_VIOLATION: 'Επιβεβαιωμένη παράβαση',
        DEADLINE_EXPIRED: 'Εκπρόθεσμη εκκρεμότητα', PRECISION_SCHEMA_PENDING: 'Ακρίβεια δευτερολέπτων',
        MIDNIGHT_SCHEMA_PENDING: 'Τεχνικός έλεγχος μεσονυκτίου', SPECIAL_SCHEMA_PENDING: 'Διαδικασία ειδικής έγκρισης',
        GENERAL_LIMIT_UNVERIFIED: 'Ανεπιβεβαίωτο όριο', LEGALITY_PENDING: 'Εκκρεμεί τεκμηρίωση',
        HISTORICAL_RECEIPT_UNVERIFIED: 'Ανεπιβεβαίωτο ιστορικό πρωτόκολλο',
        LOCAL_TIME_SCHEMA_PENDING: 'Αμφίσημη τοπική ώρα'
    };
    const legality = { CONFIRMED_LEGAL: '40%', SPECIAL_APPROVAL: '60%', CONFIRMED_ILLEGAL: '120%',
        BUSINESS_RULE_ILLEGAL: '120%', AWAITING_DECLARATION: 'Εκκρεμεί δήλωση',
        EXPIRED_UNVERIFIED: 'Εκπρόθεσμη εκκρεμότητα', INSUFFICIENT_EVIDENCE: 'Άγνωστη νομιμότητα' };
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
        const spans = row.spans || [];
        const timeline = spans.map(span => {
            const endDate = span.endDate !== row.date ? ' ' + formatGreekDate(span.endDate) : '';
            const variant = { NIGHT: ' νύχτας', HOLIDAY: ' αργίας', HOLIDAY_NIGHT: ' νύχτας αργίας' };
            return '<div>' + escapeHtml(span.from + '–' + span.to + endDate + (variant[span.premiumVariant] || '')) +
                ' · ' + display(span.seconds) + '</div>';
        }).join('');
        const submission = spans.map(span => {
            const label = (legality[span.legalStatus] || 'Άγνωστο') + ' · ' + (states[span.state] || 'Εκκρεμότητα');
            const detail = [...(span.protocols || []), span.statusReason].filter(Boolean).join(' · ');
            return '<div>' + escapeHtml(label) + (detail ? '<small class="d-block text-muted">' + escapeHtml(detail) + '</small>' : '') + '</div>';
        }).join('');
        const group = row.grouped_seconds || {};
        const legacy = row.legacyRecorded || {};
        const visible = (kind, key) => row.legacy
            ? (legacy[key] == null ? '—' : escapeHtml(legacy[key]) + ' ώρ.') : display(group[kind]);
        const recorded = row.legacyInterval;
        const oldTimeline = recorded ? escapeHtml(recorded.from + '–' + recorded.to) : '—';
        const pending = row.legacy ? '—' : '<div>Ταξινόμηση ' + display(row.classification_pending_seconds) +
            '</div><div>Νομιμότητα ' + display(row.legality_pending_seconds) + '</div>';
        return `<tr>
            <td>${escapeHtml(row.employee_code)}</td><td>${escapeHtml(row.afm || '—')}</td>
            <td>${escapeHtml((row.eponymo + ' ' + row.onoma).trim() || '—')}</td><td>${escapeHtml(formatGreekDate(row.date))}</td>
            <td>${visible('general', 'ores_nominhs_yperorias_apologistika')}</td>
            <td>${visible('special', 'ores_eidika_egkekrimenhs_yperorias_apologistika')}</td>
            <td>${visible('illegal', 'ores_paranomhs_yperorias_apologistika')}</td><td>${pending}</td>
            <td>${timeline || oldTimeline}</td><td>${display(row.submittable_seconds)}</td>
            <td>${display(row.covered_seconds)}</td><td>${display(row.uncovered_seconds)}</td>
            <td>${submission || (row.warning ? 'Εκκρεμεί τεκμηρίωση διαστήματος' : '—')}</td>
        </tr>`;
    }
    function render(data) {
        summary.hidden = false;
        document.getElementById('wtoOvertimeEmployeeCount').textContent = data.employee_count;
        document.getElementById('wtoOvertimeDayCount').textContent = data.employee_day_count;
        document.getElementById('wtoOvertimeSubmittedTotal').textContent = display(data.total_submittable_seconds);
        document.getElementById('wtoOvertimeCoveredTotal').textContent = display(data.total_covered_seconds);
        hoveredTooltipTarget = null;
        focusedTooltipTarget = null;
        hideHelpTooltip();
        rowsBody.innerHTML = data.rows?.length ? data.rows.map(renderSubmissionRow).join('') :
            '<tr><td colspan="13" class="text-center text-muted">Δεν βρέθηκαν υπερωρίες στο επιλεγμένο διάστημα.</td></tr>';
        const coverage = data.submission_coverage;
        const previousCoverage = coverage && !['NEW', 'EMPTY'].includes(coverage.status);
        validPreview = !previousCoverage && data.submission_eligible && data.parity?.exact &&
            /^[a-f0-9]{64}$/.test(String(data.preview_fingerprint || '')) ? data : null;
        submitButton.disabled = !validPreview || !canExport;
        status.className = 'alert mt-3 mb-0 ' + (validPreview ? 'alert-success' : 'alert-info');
        if (previousCoverage) {
            const submitted = coverage.status === 'SUBMITTED';
            const labels = {
                PARTIAL: 'Μερική κάλυψη από προηγούμενες υποβολές',
                OVERLAP_CHANGED: 'Επικάλυψη με διαφορετικά ήδη υποβληθέντα αποτελέσματα',
                UNKNOWN: 'Μη επιβεβαιωμένη προηγούμενη προσπάθεια'
            };
            const protocols = coverage.protocols?.length ? ' · Πρωτόκολλο: ' + coverage.protocols.join(', ') : '';
            status.className = 'alert mt-3 mb-0 ' + (submitted ? 'alert-success' : 'alert-warning');
            status.textContent = (submitted ? 'ΥΠΟΒΛΗΘΗΚΕ' :
                labels[coverage.status] || 'Απαιτείται έλεγχος προηγούμενης υποβολής') + protocols;
            if (data.history_documentation_pending) status.textContent += ' · Εκκρεμεί τεκμηρίωση Ιστορικού.';
        } else if (validPreview) status.textContent = 'Η προεπισκόπηση περιλαμβάνει τα ακριβή υποβλητέα διαστήματα.';
        else if (data.submission_mode === 'READ_ONLY' && data.total_submittable_seconds > 0)
            status.textContent = 'Τα υποβλητέα διαστήματα είναι διαθέσιμα για έλεγχο. Η δοκιμαστική υποβολή απαιτεί απομονωμένη προσομοίωση.';
        else if (data.submission_past_deadline) status.textContent = 'Η απολογιστική προθεσμία έληξε για τις επισημασμένες εγγραφές.';
        else status.textContent = 'Δεν υπάρχουν διαθέσιμα διαστήματα προς υποβολή.';
        if (data.warning_count || data.blocker_count)
            status.textContent += ' Οι εκκρεμότητες εμφανίζονται στις αντίστοιχες γραμμές.';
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
            if (data.submission_past_deadline && !data.frozen_interval_pending_count && window.ErganiFormsSwal) await window.ErganiFormsSwal.fire({
                title: 'Εκπρόθεσμη περίοδος', icon: 'info',
                text: 'Δεν είναι δυνατή η υποβολή λόγω εκπροθέσμου.', confirmButtonText: 'Κλείσιμο'
            });
        } catch (error) {
            if (requestedRevision !== inputRevision) return;
            status.className = 'alert alert-danger mt-3 mb-0';
            status.textContent = error.status ? error.message :
                'Η επικοινωνία με τον διακομιστή διακόπηκε. Επαναλάβετε την προεπισκόπηση για το ίδιο υποκατάστημα και διάστημα.';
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
            <strong>Σύνολο υποβαλλόμενων υπερωριών:</strong> ${display(validPreview.total_submittable_seconds)}</p>
            <p class="text-danger"><strong>Η ενέργεια θα χρησιμοποιήσει την τοπική προσομοίωση WTOOvA.</strong></p></div>`;
        const result = window.Swal ? await window.ErganiFormsSwal.fire({ title: 'Οριστική υποβολή υπερωριών',
            html: confirmationHtml, icon: 'warning', showCancelButton: true,
            confirmButtonText: 'Οριστική υποβολή', cancelButtonText: 'Ακύρωση', focusCancel: true }) :
            { isConfirmed: window.confirm('Η ενέργεια θα χρησιμοποιήσει την τοπική προσομοίωση WTOOvA.') };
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
