'use strict';
const assert = require('node:assert/strict');
const { assertWtoDailyBoundaryReady } = require('./wtoDailyDeferredBoundaryContextService');
const { prepareFinalWtoDailyInput } = require('./wtoDailyDeferredBoundaryIntegrationService');
const { canSubmitFinalWtoDaily } = require('./wtoDailyPeriodControlActionService');
const employeeId = '507f1f77bcf86cd799439011';
const query = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
(async () => {
    for (const [team, company_kod, ypokatasthma] of [['T', 'C', '0001'], ['OTHER', 'ANOTHER', '0007']]) {
        const scope = { team, company_kod, ypokatasthma, period_start: new Date('2026-05-01'), period_end: new Date('2026-05-31') };
        const employee = { _id: employeeId, kodikos: '0012', eponymo: 'ΔΟΚΙΜΗ', onoma: 'ΑΝΝΑ', afora_daneismo_ergazomenoy: false,
            hmeromhnia_proslhpshs: new Date('2026-01-01'), typos_apasxolhshs: '0', hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40 };
        const rows = Array.from({ length: 7 }, (_, index) => {
            const date = new Date('2026-04-27'); date.setUTCDate(date.getUTCDate() + index);
            return { _id: 'r' + index, ...scope, kodikos: employee.kodikos, hmeromhnia: date,
                effective_profile_resolved: { profile_employee_id: employeeId },
                kathgoria_ergasias: index < 5 ? 'ΕΡΓ' : 'ΑΝ', ores_ergasias: index < 5 ? 8 : 0,
                apo_ora_01: index < 5 ? '09:00' : '', eos_ora_01: index < 5 ? '17:00' : '',
                cards_ores_ergasias: index < 5 ? 8 : 0, cards_apo_ora_01: index < 5 ? '09:00' : '', cards_eos_ora_01: index < 5 ? '17:00' : '' };
        });
        // May owns Sunday 03/05; April supplies the immutable source-side evidence.
        const sourceSnapshot = { daily_results: rows.slice(0, 4), employees: [employee] };
        const snapshot = { scope, daily_results: rows.slice(4), employees: [employee] };
        let live = rows.slice(4);
        const models = { workflowModel: { find: () => query([]), findOne: () => query(null) },
            decisionModel: { find: () => query([]) }, submissionModel: { findOne: () => query(null) }, frozenModel: { findOne: () => query({ frozen_snapshot: sourceSnapshot }) },
            employeeModel: { findOne: () => query(employee) }, rowModel: { find: () => query(live) },
            historyModel: { find: () => query([]) }, borrowedContexts: new Map(),
            holidayProvider: { resolveForEmployeeDate: () => ({ blocked: false, holidayContext: { argiesByDateKey: new Map() } }) } };
        const before = JSON.stringify(snapshot);
        // A: No workflow or stage confirmations exist in either period.
        const ready = await assertWtoDailyBoundaryReady({ scope, frozenSnapshot: snapshot, models });
        assert.equal(ready.status, 'READY');
        assert.equal(canSubmitFinalWtoDaily({ state: { stored_status: 'FINALIZED' }, frozenSnapshot: snapshot,
            lifecycleIndexesReady: true, submissionIndexesReady: true, finalProjection: {}, deferredBoundaryReadiness: ready }), true);
        // B: The absent existing day is named exactly, before any finalization write.
        live = rows.slice(5);
        snapshot.daily_results = rows.slice(5);
        await assert.rejects(assertWtoDailyBoundaryReady({ scope, frozenSnapshot: snapshot, models }), error => {
            assert.match(error.message, /0012 ΔΟΚΙΜΗ ΑΝΝΑ/);
            assert.match(error.message, /01\/05\/2026/);
            assert.deepEqual(error.details.pending[0].missing_dates, ['2026-05-01']);
            assert.match(error.message, /προδηλωμένα ωράρια και τις ψηφιακές κάρτες/);
            return true;
        });
        // C: A real cross-period rest transfer still needs HR approval.
        live = rows.slice(4);
        sourceSnapshot.daily_results[3] = { ...rows[3], kathgoria_ergasias: 'ΑΝ' };
        live[0] = { ...live[0], cards_ores_ergasias: 0, cards_apo_ora_01: '', cards_eos_ora_01: '' };
        live[1] = { ...rows[0], _id: 'r5', hmeromhnia: rows[5].hmeromhnia };
        snapshot.daily_results = live;
        const pendingBefore = JSON.stringify(snapshot);
        await assert.rejects(assertWtoDailyBoundaryReady({ scope, frozenSnapshot: snapshot, models }), error => {
            assert.match(error.message, /απαιτούμενη απόφαση μεταφοράς ρεπό/); return true;
        });
        assert.equal(JSON.stringify(snapshot), pendingBefore);
        sourceSnapshot.daily_results[3] = rows[3];
        snapshot.daily_results = rows.slice(4);
        assert.equal(JSON.stringify(snapshot), before);
        // D: Submission preparation still enforces unresolved requirements.
        assert.throws(() => prepareFinalWtoDailyInput({ frozenSnapshot: snapshot, periodStart: scope.period_start, periodEnd: scope.period_end,
            deferredWeeks: [{ deferred_week_id: 'required', week_start: '2026-04-27', week_end: '2026-05-03', current_period_dates: ['2026-05-01'], requirement_status: 'REQUIRED' }], decisions: [] }),
        { code: 'WTODAILY_DEFERRED_BOUNDARY_RESOLUTION_REQUIRED' });
        assert.equal(JSON.stringify(snapshot), before);
    }
    console.log('PASS A/B/C/D: existing cross-period evidence, missing dates, HR gate and immutable frozen results');
})().catch(error => { console.error(error); process.exitCode = 1; });
