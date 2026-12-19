'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const vm = require('node:vm');
const fs = require('node:fs');
const T = require('./employmentProfileTemporal');
const C = require('./employmentProfileContract');
const H = require('./employmentProfileHistory');
const B = require('./resolveBreakConfigurationForDate');
const Terms = require('./getOrarioTermsForDate');
const W = require('../../services/ergazomenoi/employeeEmploymentProfileWriter');
const Borrowed = require('../../services/ergazomenoi/apasxoliseisBorrowedEmploymentProfileResolverService');
const Review = require('../../services/ergazomenoi/apasxoliseisReviewEmploymentProfileService');
const Weekly = require('../../services/ergazomenoi/apasxoliseisWeeklyCanonicalDecisionContextService');
const Atomic = require('../../services/ergazomenoi/apasxoliseisWeeklyRepoTransferAuthoritativeContextService');
const scope = { team: 'fixture', company_kod: 'fixture', kodikos: '0001' };
const clone = value => JSON.parse(JSON.stringify(value));
// Test-owned observed legacy contract; no terms are inferred from a later V1.
const legacy = () => ({ ...scope, _id: 'employee', krathsh_01: '0952',
    hmeromhnia_proslhpshs: '2026-01-01',
    symbash: 'TEMPORAL_TEST_CONTRACT', kathgoria_symbashs: 'TEMPORAL_TEST_CATEGORY',
    eidikothta_symbashs: 'TEMPORAL_TEST_SPECIALTY', nomimosMisthos: 900,
    pragmatikosMisthos: 1000, synolo_symbashs: 1000, evelikth_proselefsh: 0,
    dialleima_se_lepta: 30,
    dialleima_entos_ektos_orarioy: false, hmeres_ergasias_ebdomadas: 5,
    ores_ergasias_ebdomadas: 40, mo_oron_hmerhsias_ergasias: 8, kathestos_apasxolhshs: '0',
    typos_apasxolhshs: '0', typos_ebdomadas: '5HMERH', symbatikes_ores_ergasias: 40,
    hmeromhnia_allaghs_orarioy_apo: '2026-01-01', hmeromhnia_allaghs_orarioy_eos: '2026-01-07' });
function memory(employee = legacy(), history = [], fail = false) {
    let state = clone({ employee, history }), draft;
    const session = { async withTransaction(work) { draft = clone(state); try { await work(); if (fail) throw Error('rollback'); state = draft; } finally { draft = null; } }, async endSession() {} };
    const matches = (row, filter) => Object.entries(filter).every(([k, v]) =>
        v == null ? row[k] == null : v instanceof Date ? new Date(row[k]).getTime() === v.getTime() : String(row[k]) === String(v));
    const query = read => ({ session(s) { assert.equal(s, session); return this; }, sort() { return this; }, async lean() { return clone(read()); } });
    const employeeModel = {
        findOne: filter => query(() => matches(draft.employee, filter) ? draft.employee : null),
        async updateOne(filter, update, { session: s, timestamps }) {
            assert.equal(s, session); assert(matches(draft.employee, filter));
            // Hidden fence metadata is covered by the serialization suite.
            if (update.$inc?.employee_profile_mutation_sequence === 1) {
                assert.equal(timestamps, false);
                return { matchedCount: 1 };
            }
            Object.assign(draft.employee, clone(update.$set)); return { matchedCount: 1 };
        }
    };
    const historyModel = Object.assign(function HistoryDocument(row) { return clone(row); }, {
        find: filter => query(() => draft.history.filter(row => matches(row, filter))),
        async create([row], { session: s }) { assert.equal(s, session); const saved = { _id: 'h' + draft.history.length, ...clone(row) }; draft.history.push(saved); return [saved]; },
        async updateOne(filter, update, { session: s }) { assert.equal(s, session); const row = draft.history.find(row => matches(row, filter)); if (!row) return { matchedCount: 0 }; Object.assign(row, clone(update.$set || {})); for (const [field, increment] of Object.entries(update.$inc || {})) row[field] = Number(row[field] || 0) + increment; return { matchedCount: 1 }; },
        async updateMany(filter, update, { session: s }) { assert.equal(s, session); const ids = new Set(filter._id.$in.map(String)); const found = draft.history.filter(row => ids.has(String(row._id))); for (const row of found) for (const [field, increment] of Object.entries(update.$inc || {})) row[field] = Number(row[field] || 0) + increment; return { matchedCount: found.length }; },
        async deleteMany(filter, { session: s }) { assert.equal(s, session); const ids = new Set(filter._id.$in.map(String)); const before = draft.history.length; draft.history = draft.history.filter(row => !ids.has(String(row._id))); return { deletedCount: before - draft.history.length }; }
    });
    const deps = { scope, employeeId: employee._id, employeeModel, historyModel,
        connection: { startSession: async () => session }, referenceChecker: async () => [],
        auditModel: { async create() { return [{}]; } },
        auditCollectionChecker: async () => true,
        capabilityProbe: async () => true };
    return { state: () => clone(state), deps, append: (date, minutes, patch = {}) => W.writeEmployeeEmploymentProfile({ ...deps,
        effectiveFrom: date, input: { dialleima_se_lepta: minutes }, maintenance: undefined,
        // New version work-term changes use the existing mapped seam.
        ...(Object.keys(patch).length ? { maintenance: { employeeChanges: patch, historyChanges: patch,
            identity: Object.fromEntries(['hmeromhnia_proslhpshs', 'hmeromhnia_allaghs_symbashs',
                'hmeromhnia_allaghs_orarioy_apo', 'hmeromhnia_allaghs_orarioy_eos', T.START, T.END,
                'hmeromhnia_lhxhs_symbashs', 'hmeromhnia_apoxorhshs'].map(f => [f, f === T.START ? date : null])) } } : {}) }) };
}
const breaks = (db, dates) => { const s = db.state(); return dates.map(d => B.resolveBreakConfigurationForDate(d, s.history, s.employee).break_minutes); };
const project = (row, fields) => Object.fromEntries(Object.entries(row).filter(([key]) => fields.split(/\s+/).includes(key)));

test('first and second transactional V1 transitions preserve exact break and standard work-term chronology', async () => {
    const db = memory();
    await db.append('2026-09-15', 15, { ores_ergasias_ebdomadas: 32, hmeres_ergasias_ebdomadas: 4, kathestos_apasxolhshs: '1', typos_apasxolhshs: '1' });
    assert.deepEqual(breaks(db, ['2026-06-15', '2026-09-14', '2026-09-15', '2026-09-16']), [30, 30, 15, 15]);
    const first = db.state();
    for (const date of ['2026-06-15', '2026-09-14', '2026-09-15']) {
        const p = Terms.getOrarioTermsForDate(date, first.history, first.employee);
        assert.equal(p.ores_ergasias_ebdomadas, date < '2026-09-15' ? 40 : 32);
        assert.equal(p.hmeres_ergasias_ebdomadas, date < '2026-09-15' ? 5 : 4);
        assert.equal(p.kathestos_apasxolhshs, date < '2026-09-15' ? '0' : '1');
    }
    await db.append('2026-10-20', 20);
    assert.deepEqual(breaks(db, ['2026-09-14', '2026-09-15', '2026-10-19', '2026-10-20']), [30, 15, 15, 20]);
    assert.deepEqual(db.state().employee[T.ANCHOR], first.employee[T.ANCHOR]);
});
test('explicit legacy break/work terms win over the observed baseline, V1 wins from its start', async () => {
    const row = { ...scope, _id: 'old', afora_allagh_oron_ergasias: true, afora_allagh_dialleimatos: true,
        hmeromhnia_isxyos_dialleimatos_apo: '2026-06-01', hmeromhnia_allaghs_orarioy_apo: '2026-06-01',
        hmeromhnia_allaghs_orarioy_eos: '2026-08-31', dialleima_se_lepta: 25, ores_ergasias_ebdomadas: 35 };
    // This is a read of existing legacy evidence, not permission to certify a sparse write.
    const current = { ...legacy(), ...H.buildCompleteProfileSnapshot({current:legacy(),input:{dialleima_se_lepta:15},effectiveFrom:'2026-09-15'}),
        [T.ANCHOR]:T.capture(legacy(),[row],'2026-09-15') };
    const db = memory(current,[row,{...current,_id:'v1'}]);
    assert.deepEqual(breaks(db, ['2026-05-01', '2026-06-15', '2026-09-15']), [30, 25, 15]);
    const s = db.state(); assert.equal(Terms.getOrarioTermsForDate('2026-06-15', s.history, s.employee).ores_ergasias_ebdomadas, 35);
    assert.deepEqual(s.history[0], row);
});
test('canonical/atomic production projections preserve selected V1 and all resolver results', async () => {
    const db = memory(); await db.append('2026-09-15', 15); await db.append('2026-10-20', 20);
    const s = db.state();
    for (const [hp, ep] of [[Weekly.HISTORY_SELECT_FIELDS, Weekly.CANONICAL_EMPLOYEE_PROFILE_FIELDS],
        [Atomic.ATOMIC_REPO_TRANSFER_HISTORY_FIELDS, Atomic.ATOMIC_REPO_TRANSFER_EMPLOYEE_FIELDS]]) {
        const rows = s.history.map(row => project(row, hp)), employee = project(s.employee, ep);
        assert(rows.every(T.complete));
        for (const date of ['2026-06-15', '2026-09-16', '2026-12-01']) {
            assert.deepEqual(B.resolveBreakConfigurationForDate(date, rows, employee), B.resolveBreakConfigurationForDate(date, s.history, s.employee));
            assert.deepEqual(Terms.getOrarioTermsForDate(date, rows, employee), Terms.getOrarioTermsForDate(date, s.history, s.employee));
            assert.deepEqual(H.resolveEmploymentProfileFactsForDate(date, rows, { currentEmployee: employee }), H.resolveEmploymentProfileFactsForDate(date, s.history, { currentEmployee: s.employee }));
        }
    }
});
test('open-ended work terms outlive the schedule interval in both formats', () => {
    const row = H.buildCompleteProfileSnapshot({ current: legacy(), effectiveFrom: '2026-09-15' });
    row.hmeromhnia_allaghs_orarioy_eos = '2026-09-30';
    for (const date of ['2026-10-15', '2026-12-01']) assert(Terms.isEffectiveTermsRowForDate(row, date));
    const old = { ...row }; delete old[C.SCHEMA_VERSION];
    assert.equal(Terms.isEffectiveTermsRowForDate(old, '2026-10-15'), true);
    assert.equal(Terms.isEffectiveTermsRowForDate({ ...old, [T.END]: '2026-10-01' }, '2026-10-15'), false);
});
test('legacy terms end at a documented replacement or departure', () => {
    const first = { [T.START]: '2026-04-01', hmeromhnia_allaghs_orarioy_eos: '2026-04-07' };
    const later = { [T.START]: '2026-10-10', [T.END]: '2026-10-15' };
    assert.deepEqual(T.activeWorkTermsRows('2026-10-01', [first, later]), [first]);
    assert.deepEqual(T.activeWorkTermsRows('2026-10-10', [first, later]), [later]);
    assert.deepEqual(T.activeWorkTermsRows('2026-10-16', [first, later]), []);
    assert.deepEqual(T.activeWorkTermsRows('2026-10-06', [first], { hmeromhnia_apoxorhshs: '2026-10-05' }), []);
});
test('exact first/later V1 corrections never overwrite anchor', async () => {
    const db = memory(); await db.append('2026-09-15', 15); await db.append('2026-10-20', 20);
    const s = db.state();
    for (const row of s.history) await W.writeEmployeeEmploymentProfile({ ...db.deps, mode: W.MODE_CORRECT_EXISTING,
        historyId: row._id, effectiveFrom: row[T.START], input: { dialleima_se_lepta: 25 } });
    assert.deepEqual(db.state().employee[T.ANCHOR], s.employee[T.ANCHOR]);
    assert.equal(breaks(db, ['2026-06-15'])[0], 30);
});
test('supported exact legacy Maintenance correction captures only observed pre-change values once', async () => {
    const employee = legacy(); employee[T.START] = '2026-01-01';
    const row = { ...legacy(), _id: 'old', [T.START]: '2026-01-01', [T.END]: null };
    const db = memory(employee, [row]);
    await W.writeEmployeeEmploymentProfile({ ...db.deps, mode: W.MODE_CORRECT_EXISTING, historyId: row._id,
        effectiveFrom: '2026-01-01', input: { dialleima_se_lepta: 15 } });
    assert.equal(db.state().employee[T.ANCHOR].facts.dialleima_se_lepta, 30);
    assert(!Object.hasOwn(db.state().employee[T.ANCHOR].facts, C.ENABLED));
});
test('earliest V1 deletion cannot open a gap or extend the compatibility anchor', async () => {
    const db = memory(); await db.append('2026-09-15', 15); await db.append('2026-10-20', 20);
    const s = db.state();
    await assert.rejects(W.writeEmployeeEmploymentHistoryOperations({ ...db.deps,
        operations: [{ state: 'deleted', historyId: s.history[0]._id }] }),
        {code:'EMPLOYEE_HISTORY_MANUAL_REVIEW_REQUIRED'});
    assert.deepEqual(db.state(),s);
    assert.equal(breaks(db, ['2026-06-15'])[0],30);
    assert.equal(breaks(db, ['2026-09-16'])[0],15);
});
test('later transaction failure rolls back compatibility metadata with current/history', async () => {
    const db = memory(legacy(), [], true), before = db.state();
    await assert.rejects(db.append('2026-09-15', 15)); assert.deepEqual(db.state(), before);
});
test('unanchored future current fails closed; missing observable anchor fields are not invented', () => {
    const current = H.buildCompleteProfileSnapshot({ current: legacy(), effectiveFrom: '2026-09-15' });
    assert.equal(T.fallback('2026-06-15', current).source, 'UNRECORDED_PROFILE');
    const a = T.capture({ dialleima_se_lepta: 30 }, [], '2026-09-15');
    assert.deepEqual(a.facts, { dialleima_se_lepta: 30 });
    assert.equal(T.fallback('2026-09-15', current).source, 'CURRENT_PROFILE');
});
test('pure legacy standard/break resolution matches exact deployed baseline', () => {
    const baseline = file => { const module = { exports: {} }; vm.runInNewContext(require('../../../test/fixtures/readHistoricalBaseline').readHistoricalBaseline(`bba736417cf30ff9d2de6e460496b96b552b21ba:server/utils/ergazomenoi/${file}.js`), { module, exports: module.exports, Date }); return module.exports; };
    const oldTerms = baseline('getOrarioTermsForDate'), oldBreak = baseline('resolveBreakConfigurationForDate');
    const employee = legacy();
    const rows = [{ ...employee, _id: 'old', afora_allagh_oron_ergasias: true, afora_allagh_dialleimatos: true,
        hmeromhnia_isxyos_dialleimatos_apo: '2026-01-01' }];
    for (const date of ['2025-12-01', '2026-01-03', '2026-06-15']) for (const history of [[], rows]) {
        const terms = Terms.getOrarioTermsForDate(date, history, employee);
        if (date === '2026-06-15' && history.length) {
            assert.equal(terms.istorikoId, 'old');
            assert.equal(terms.hmeromhnia_isxyos_oron_ergasias_eos, null);
        } else {
            assert.deepEqual(clone(terms), clone(oldTerms.getOrarioTermsForDate(date, history, employee)));
        }
        assert.deepEqual(clone(B.resolveBreakConfigurationForDate(date, history, employee)), clone(oldBreak.resolveBreakConfigurationForDate(date, history, employee)));
    }
});
test('borrowed and review profiles resolve historical type/days instead of later current', async () => {
    const db = memory(); await db.append('2026-09-15', 15, { hmeres_ergasias_ebdomadas: 6, ores_ergasias_ebdomadas: 36, mo_oron_hmerhsias_ergasias:6, kathestos_apasxolhshs: '1', typos_apasxolhshs:'1', typos_ebdomadas:'6HMERH' });
    const s = db.state();
    const loan = { afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false, hmnia_enarxhs_daneismoy: '2026-01-01' };
    const before = Borrowed.resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: '2026-06-15', normalEmployee: loan,
        borrowedContext: { borrowingEmployee: s.employee, borrowingHistory: s.history } });
    assert.equal(before.hmeres_ergasias_ebdomadas, 5); assert.equal(before.ores_ergasias_ebdomadas, 40);
    assert.equal(before.resolution_blocked, false); assert.equal(Review.resolveReviewIsFullTimeProfile(before), true);
});
test('approved arrangement never derives from compatibility/current fallback', async () => {
    const db = memory(); await db.append('2026-09-15', 15);
    const s = db.state();
    s.employee[C.ENABLED] = true;
    const resolved = H.resolveEmploymentProfileFactsForDate('2026-06-15', s.history, { currentEmployee: s.employee, scheduledWorkingDay: true });
    assert.equal(resolved.arrangementEffective, false); assert.equal(resolved.facts[C.ENABLED], false);
    assert.equal(resolved.facts.dialleima_se_lepta, 30);
});

test('frozen serialization retains V1 and compatibility provenance without changing legacy projection', async () => {
    const Frozen = require('../../services/ergazomenoi/apasxoliseisPeriodFrozenSnapshotService');
    const db = memory(); await db.append('2026-09-15', 15); await db.append('2026-10-20', 20);
    const s = db.state();
    const result = Frozen.buildEmploymentPeriodFrozenSnapshot({ employees: [s.employee], profileHistory: s.history,
        dailyResults: [{ kodikos: scope.kodikos, hmeromhnia: '2026-09-16' }] }).snapshot;
    assert(result.weekly_calculation_context.profile_history.every(T.complete));
    assert.deepEqual(result.employees[0][T.ANCHOR], s.employee[T.ANCHOR]);
    assert.equal(B.resolveBreakConfigurationForDate('2026-06-15', result.weekly_calculation_context.profile_history, result.employees[0]).break_minutes, 30);
    assert.equal(B.resolveBreakConfigurationForDate('2026-09-16', result.weekly_calculation_context.profile_history, result.employees[0]).break_minutes, 15);
});
test('actual borrowed preload projections retain the same canonical temporal fields', async () => {
    const db = memory(); await db.append('2026-09-15', 15);
    const s = db.state(); s.employee.company_kod = 'borrowed'; s.history.forEach(row => { row.company_kod = 'borrowed'; });
    const loan = { _id: 'loan', afora_daneismo_ergazomenoy: true, typos_ergodoth_daneismoy: false,
        afm_daneizomenoy_ergodoth: 'fixture-afm', kodikos_ergazomenoy_alloy_ergodoth: scope.kodikos,
        hmnia_enarxhs_daneismoy: '2026-01-01' };
    const model = rows => ({ find: () => ({ select(fields) { return { lean: async () => rows.map(row => project(row, fields)) }; } }) });
    const contexts = await Borrowed.preloadBorrowedEmploymentProfileContexts({ team: scope.team, employees: [loan], models: {
        companiesModel: model([{ _id: 'borrowed', afm: 'fixture-afm' }]), employeeModel: model([s.employee]), historyModel: model(s.history) } });
    const context = contexts.get('loan'); assert(T.complete(context.borrowingHistory[0]));
    const profile = Borrowed.resolveEffectiveEmploymentProfileForReviewDate({ reviewDate: '2026-06-15', normalEmployee: loan, borrowedContext: context });
    assert.equal(profile.ores_ergasias_ebdomadas, 40); assert.equal(profile.dialleima_se_lepta, 30);
});
test('actual controller temporal merge removes newer current facts for historical requests', async () => {
    const source = fs.readFileSync(__dirname + '/../../controllers/ergazomenoi/erganhController.js', 'utf8');
    const methods = source.slice(source.indexOf('function getOrarioTermsForDate('), source.indexOf('function getWorkTimeRules('));
    const resolve = vm.runInNewContext(`${methods}\ngetEffectiveEmployeeForDate`, {
        require: require('node:module').createRequire(require('node:path').resolve(__dirname,'../../controllers/ergazomenoi/erganhController.js')),
        assertVerifiedHistoryCoverageForDate: require('./employmentHistoryCoverage').assertVerifiedHistoryCoverageForDate,
        resolveEffectiveEmploymentProfileForReviewDate: Borrowed.resolveEffectiveEmploymentProfileForReviewDate,
        temporalProfile: T, resolveTemporalWorkTerms: Terms.getOrarioTermsForDate, resolveTemporalFacts: H.resolveEmploymentProfileFactsForDate });
    const db = memory(); await db.append('2026-09-15', 15, { ores_ergasias_ebdomadas: 32, mo_oron_hmerhsias_ergasias:6.4 });
    const s = db.state(), p = resolve({ hmeromhnia: '2026-06-15' }, s.employee, s.history);
    assert.equal(p.dialleima_se_lepta, 30); assert.equal(p.ores_ergasias_ebdomadas, 40);
    assert.equal(p._workTermsSource, 'PRE_V1_COMPATIBILITY_ANCHOR');
});
test('all known anchor fact families survive; client input cannot replace metadata', async () => {
    const original = { ...legacy(), synexes_diakekomeno: true, typos_orarioy: true,
        evelikth_proselefsh: 15, dialleima_apo_ora_01: '12:00', dialleima_eos_ora_01: '12:30' };
    const db = memory(original);
    await W.writeEmployeeEmploymentProfile({ ...db.deps, effectiveFrom: '2026-09-15', input: {
        dialleima_se_lepta: 15, dialleima_apo_ora_01: '13:00', dialleima_eos_ora_01: '13:15',
        evelikth_proselefsh: 30, synexes_diakekomeno: false, typos_orarioy: false, symbatikes_ores_ergasias: 32 } });
    const s = db.state(), p = H.resolveEmploymentProfileFactsForDate('2026-06-15', s.history, { currentEmployee: s.employee });
    for (const field of T.ANCHOR_FIELDS.filter(f => Object.hasOwn(original, f))) assert.deepEqual(p.facts[field], original[field], field);
    const payload = require('./employmentProfileMaintenance').profileInput({ [T.ANCHOR]: { facts: { dialleima_se_lepta: 99 } } }, 'edit');
    assert.deepEqual(payload, {});
});
test('valid arrangement full vs projected history has identical active provenance', () => {
    const row = H.buildCompleteProfileSnapshot({ effectiveFrom: '2026-09-15', input: { [C.ENABLED]: true,
        [C.TYPE]: 'OTHER_APPROVED_ARRANGEMENT', [C.FROM]: '2026-09-15', [C.DAYS]: [2] } });
    const options = { scheduledWorkingDay: true };
    const full = H.resolveEmploymentProfileFactsForDate('2026-09-15', [row], options);
    assert.equal(full.arrangementEffective, true);
    assert.deepEqual(H.resolveEmploymentProfileFactsForDate('2026-09-15', [project(row, Weekly.HISTORY_SELECT_FIELDS)], options), full);
});

test('anchored first boundary cannot move', async () => {
    const db = memory(); await db.append('2026-09-15', 15); const before = db.state();
    await assert.rejects(W.writeEmployeeEmploymentHistoryOperations({ ...db.deps, operations: [{ state: 'modified', historyId: before.history[0]._id,
        input: {}, effectiveFrom: '2026-09-20', maintenance: { submittedFields: [T.START], historyChanges: { [T.START]: '2026-09-20' } } }] }),
    error => error.code === 'EMPLOYEE_HISTORY_CORRECTION_REQUIRED');
    assert.deepEqual(db.state(), before);
});
