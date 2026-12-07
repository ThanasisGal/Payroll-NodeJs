/* Loaded only by the DEV Employment Review view with explicit server opt-in. */
(() => {
    'use strict';
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ||
        !document.querySelector('.employment-review-page-shell') || window.__payrollPerformanceDiagnostics) return;
    const telemetry = '/api/prodhlomena-oraria/review/dev-performance';
    const originalFetch = window.fetch;
    const OUTBOX = 'payroll.performance.outbox.v2';
    let outbox = [];
    try { outbox = JSON.parse(sessionStorage.getItem(OUTBOX) || '[]').slice(-20); } catch { /* Optional persistence. */ }
    let sending = false;
    const persist = () => { try { sessionStorage.setItem(OUTBOX, JSON.stringify(outbox)); } catch {} };
    const functions = [
        'runHistoricalReconstruction', 'loadResults', 'loadEmploymentPeriodControl',
        'renderEmploymentPeriodControl', 'renderPolicyPreviewGroups',
        'renderEmploymentReviewReadWarnings', 'updateEmploymentReviewWorkflowPresentation',
        'renderWeeklyHrStage1', 'renderWeeklyHrStage2', 'renderWeeklyHrStage3',
        'fetchPolicyPreviewGrouping', 'fetchRepoTransferDecisionRecords',
        'loadWeeklyHrLeaveCategories', 'ensureReviewTableStructure',
        'transitionEmploymentPeriod', 'runEmploymentPeriodLifecycleAction',
        'calculateCorrectivePayroll', 'submitFinalWTODayilyA',
        'saveStage1DailyClassificationDrafts', 'completeWeeklyHrStage1BulkFromUi',
        'completeWeeklyHrStage1FromUi', 'classifySelectedStage1Days',
        'showDetailsModal', 'loadAuditHistory', 'restoreFromAudit',
        'exportExcel', 'openPdfPreview', 'refreshOrphanResolutionPreview'
    ];
    const now = () => performance.now();
    const afterPaint = work => requestAnimationFrame(() => requestAnimationFrame(work));
    let active = null, timer = null, lastMutation = now();
    const health = window.__payrollPerformanceDiagnostics = {
        enabled: true, version: 2, origin: location.origin, loggingHealthy: null, instrumentedFunctions: [], longTasksSupported: false
    };
    async function sendPending() {
        if (sending || !outbox.length) return;
        sending = true;
        try {
            const payload = outbox[0];
            const response = await originalFetch.call(window, telemetry, { method: 'POST',
                headers: { 'Content-Type': 'application/json',
                    'CSRF-Token': document.querySelector('meta[name="csrf-token"]')?.content || '' },
                body: JSON.stringify(payload), keepalive: true });
            health.loggingHealthy = response.status === 204 &&
                response.headers.get('X-Payroll-Performance-Ack') === payload.actionId;
            if (health.loggingHealthy) {
                outbox.shift(); persist();
                console.info('[PayrollPerformance] Αποθηκεύτηκε', payload.actionId,
                    `${payload.metrics.activeClickToReadyMs.toFixed(1)} ms`);
            }
        } catch { health.loggingHealthy = false; }
        finally {
            sending = false;
            if (outbox.length) setTimeout(sendPending, health.loggingHealthy ? 0 : 1500);
        }
    }
    function begin(operation) {
        if (active) {
            if (operation === 'initial_load') return active;
            finish(active, 'interrupted');
        }
        const state = { actionId: crypto.randomUUID(), operation, started: now(),
            pending: 0, asyncFunctions: 0, failed: false, cancelled: false,
            functions: {}, requests: [], droppedRequests: 0, droppedFunctions: 0,
            humanWaitMs: 0, modalOpenedAt: null, modalOpenMs: null, confirmedAt: null,
            longTaskMs: 0, longTaskCount: 0, sent: false };
        active = state;
        // A watchdog marks an incomplete trace; it never cancels a real action.
        state.watchdog = setTimeout(() => finish(state, 'timeout'), 30 * 60 * 1000);
        return state;
    }
    function finish(state, outcome) {
        if (!state || state.sent) return;
        state.sent = true;
        clearTimeout(state.watchdog);
        const elapsed = now() - state.started;
        const functionMs = Object.values(state.functions).reduce((sum, item) => sum + item.totalMs, 0);
        const renderMs = Object.entries(state.functions).filter(([name]) => /^(render|ensure|update)/.test(name))
            .reduce((sum, [, item]) => sum + item.totalMs, 0);
        const payload = { actionId: state.actionId, operation: state.operation, outcome,
            metrics: { clickToReadyMs: elapsed,
                activeClickToReadyMs: Math.max(0, elapsed - state.humanWaitMs),
                confirmToReadyMs: state.confirmedAt === null ? null : now() - state.confirmedAt,
                modalOpenMs: state.modalOpenMs, humanWaitMs: state.humanWaitMs,
                frontendFunctionMs: functionMs, renderFunctionMs: renderMs,
                longTaskMs: state.longTaskMs, longTaskCount: state.longTaskCount,
                paintWaitMs: state.paintWaitMs || 0,
                totalFetchMs: state.requests.reduce((sum, item) => sum + item.durationMs, 0),
                fetchCount: state.requests.length + state.droppedRequests,
                httpErrorCount: state.requests.filter(item => item.status >= 400).length,
                abortedCount: state.requests.filter(item => item.failed).length,
                droppedRequests: state.droppedRequests, droppedFunctions: state.droppedFunctions },
            functions: state.functions, requests: state.requests };
        window.__payrollPerformanceLastAction = payload;
        if (active === state) active = null;
        outbox.push(payload);
        if (outbox.length > 20) { outbox.shift(); console.warn('[PayrollPerformance] Η ουρά μετρήσεων έφτασε το όριο.'); }
        persist(); sendPending();
    }
    function scheduleReady(state) {
        if (!state || state !== active || state.sent) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (state !== active || state.pending || state.asyncFunctions) return;
            if (now() - lastMutation < 120) { scheduleReady(state); return; }
            const started = now();
            afterPaint(() => {
                if (state !== active || state.pending || state.asyncFunctions || now() - lastMutation < 100) {
                    scheduleReady(state); return;
                }
                state.paintWaitMs = now() - started;
                finish(state, state.failed ? 'failed' : state.cancelled ? 'cancelled' : 'ready');
            });
        }, 150);
    }
    function observePromise(value, state, ended) {
        if (!value || typeof value.then !== 'function') { ended(value); return value; }
        state.asyncFunctions++;
        return value.then(result => {
            state.asyncFunctions--; ended(result); scheduleReady(state); return result;
        }, error => {
            state.asyncFunctions--; state.failed = true; ended(); scheduleReady(state); throw error;
        });
    }
    for (const name of functions) {
        const original = window[name];
        if (typeof original !== 'function') continue;
        window[name] = function (...args) {
            const state = name === 'loadResults' && (!active || active.operation === 'initial_load')
                ? begin('review_action') : active;
            if (!state) return original.apply(this, args);
            const started = now();
            const ended = result => {
                try {
                    const item = state.functions[name] ||= { calls: 0, totalMs: 0, maxMs: 0 };
                    const ms = now() - started;
                    item.calls++; item.totalMs += ms; item.maxMs = Math.max(item.maxMs, ms);
                    if (name === 'loadResults' && result === false) state.failed = true;
                } catch { state.droppedFunctions++; }
            };
            try { return observePromise(original.apply(this, args), state, ended); }
            catch (error) { ended(); state.failed = true; scheduleReady(state); throw error; }
        };
        health.instrumentedFunctions.push(name);
    }
    window.fetch = function (input, options) {
        let url;
        try { url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href); }
        catch { return originalFetch.call(this, input, options); }
        if (url.origin !== location.origin || url.pathname === telemetry || url.pathname.startsWith('/static/') ||
            /^\/(api\/usage(?:\/|$)|remaining-time(?:\/|$)|api\/session(?:\/|$))/.test(url.pathname)) {
            return originalFetch.call(this, input, options);
        }
        const state = active || begin('initial_load');
        let headers;
        try { headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined)); }
        catch { return originalFetch.call(this, input, options); }
        const request = { requestId: crypto.randomUUID(),
            method: String(options?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase(),
            startMs: now() - state.started, durationMs: 0, jsonMs: 0, backendMs: null,
            status: 0, failed: false };
        headers.set('X-Payroll-Performance-Action', state.actionId);
        headers.set('X-Payroll-Performance-Request', request.requestId);
        const started = now();
        state.pending++;
        if (state.requests.length < 128) state.requests.push(request);
        else state.droppedRequests++;
        const failed = error => {
            state.pending--; request.durationMs = now() - started;
            request.failed = true; state.failed = true; scheduleReady(state); throw error;
        };
        let promise;
        try { promise = originalFetch.call(this, input, { ...options, headers }); }
        catch (error) { return failed(error); }
        return promise.then(response => {
            state.pending--; request.durationMs = now() - started; request.status = response.status;
            if (!response.ok) state.failed = true;
            const server = response.headers.get('Server-Timing')?.match(/(?:^|,\s*)dev_backend;dur=([\d.]+)/);
            if (server) request.backendMs = Number(server[1]);
            const json = response.json;
            response.json = function (...args) {
                const jsonStarted = now();
                state.pending++;
                let result;
                try { result = json.apply(this, args); }
                catch (error) { state.pending--; scheduleReady(state); throw error; }
                return result.then(value => {
                    request.jsonMs += now() - jsonStarted; state.pending--; scheduleReady(state); return value;
                }, error => { state.pending--; state.failed = true; scheduleReady(state); throw error; });
            };
            scheduleReady(state); return response;
        }, failed);
    };
    document.addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target.closest('button, a, [role="button"], input[type="submit"]') : null;
        if (!target) return;
        if (target.closest('.swal2-popup')) {
            if (active?.modalOpenedAt !== null && active?.modalOpenedAt !== undefined) {
                active.humanWaitMs += Math.max(0, now() - active.modalOpenedAt);
                active.modalOpenedAt = null;
                if (active.confirmedAt === null && active.operation === 'historical_reconstruction' &&
                    target.classList.contains('swal2-confirm')) active.confirmedAt = now();
                if (active.confirmedAt === null && target.classList.contains('swal2-cancel')) active.cancelled = true;
            }
            return;
        }
        if (!target.closest('.employment-review-page-shell')) return;
        const state = begin(target.id === 'historicalReconstructionBtn' ? 'historical_reconstruction' : 'review_action');
        scheduleReady(state);
    }, true);
    if (window.Swal?.fire) {
        const fire = window.Swal.fire;
        window.Swal.fire = function (...args) {
            const state = active;
            if (!state) return fire.apply(this, args);
            return observePromise(fire.apply(this, args), state, result => {
                if (state.modalOpenedAt !== null) {
                    state.humanWaitMs += Math.max(0, now() - state.modalOpenedAt);
                    state.modalOpenedAt = null;
                }
                if (state.operation === 'historical_reconstruction' && state.confirmedAt === null) {
                    if (result?.isConfirmed) state.confirmedAt = now();
                    else state.cancelled = true;
                }
            });
        };
    }
    let observedPopup = null;
    const pageRoot = document.querySelector('.employment-review-page-shell');
    const mutations = new MutationObserver(records => {
        const relevant = records.some(record => pageRoot.contains(record.target) ||
            record.target.closest?.('.swal2-container') || [...record.addedNodes, ...record.removedNodes]
                .some(node => node instanceof Element && node.matches('.swal2-container')));
        if (!relevant) return;
        lastMutation = now();
        const state = active;
        if (!state) return;
        const popup = document.querySelector('.swal2-popup');
        if (popup && popup !== observedPopup) {
            observedPopup = popup;
            afterPaint(() => {
                if (state !== active || !popup.isConnected) return;
                state.modalOpenedAt = now();
                if (state.modalOpenMs === null) state.modalOpenMs = now() - state.started;
            });
        }
        if (!popup) observedPopup = null;
        scheduleReady(state);
    });
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true });
    try {
        new PerformanceObserver(list => {
            for (const entry of list.getEntries()) if (active && entry.startTime >= active.started) {
                active.longTaskMs += entry.duration; active.longTaskCount++;
            }
        }).observe({ type: 'longtask', buffered: true });
        health.longTasksSupported = true;
    } catch { /* Older browsers still capture functions, HTTP, DOM and paint. */ }
    window.addEventListener('pagehide', () => { if (active) finish(active, 'interrupted'); });
    window.addEventListener('online', sendPending);
    sendPending();
    console.info('[PayrollPerformance] Ενεργά διαγνωστικά v2', location.origin);
})();
