'use strict';

const assert = require('assert');
const mongoose = require('mongoose');
const {
    removeClientRawCardUpdates,
    canonicalOrphanResolutionMetadata,
    orphanResolutionSemanticView,
    buildReviewCompareAndSetFilter,
    buildEmploymentReviewUpdateErrorResponse,
    persistOrphanResolutionWrite
} = require('./apasxoliseisOrphanResolutionPersistenceService');
const {
    resolveDailyActualWorkFacts,
    WARNING
} = require('./apasxoliseisDailyActualWorkFactsService');

const baseRow = Object.freeze({
    _id: '64b000000000000000000000014', team: 'THA', company_kod: 'company',
    ypokatasthma: '0000', kodikos: '0004', hmeromhnia: new Date('2026-06-14Z'),
    cards_apo_ora_01: '14:51', cards_eos_ora_01: '', cards_ores_ergasias: 0,
    apo_ora_01_apologistika: '', eos_ora_01_apologistika: '',
    ores_ergasias: 8, ores_ergasias_apologistika: 0,
    kathgoria_ergasias: 'ΕΡΓ', kathgoria_ergasias_apologistika: 'ΕΡΓ',
    is_locked: false, orphan_card_resolution: null
});

function metadata(scope = 'ONE_TIME', orphanType = 'START_ONLY') {
    return {
        status: 'HR_APPROVED', policy_version: 'orphan-card-continuous:v1',
        orphan_type: orphanType, reuse_scope: scope,
        approved_interval: { start: '14:51', end: '23:21' },
        rest_violation: false, risk_acknowledged: false,
        rest_conflicts: [], raw_cards_preserved: true, approved_by: 'HR', approved_at: null
    };
}

function harness(initial = baseRow) {
    const state = { row: structuredClone(initial), audits: [], reusable: [] };
    const rowModel = {
        async updateOne(filter, update) {
            if (state.forceStale) return { matchedCount: 0 };
            assert.strictEqual(filter._id, state.row._id);
            Object.assign(state.row, structuredClone(update.$set));
            return { matchedCount: 1 };
        }
    };
    const auditModel = { async create([audit]) {
        if (state.failAudit) throw new Error('forced audit failure');
        state.audits.push(structuredClone(audit));
    } };
    async function transaction(work) {
        const before = structuredClone(state);
        try { return await work(); } catch (error) {
            state.row = before.row; state.audits = before.audits;
            state.reusable = before.reusable; throw error;
        }
    }
    return { state, rowModel, auditModel, transaction };
}

async function save(h, scope = 'ONE_TIME', oldRecord = structuredClone(h.state.row),
    orphanType = 'START_ONLY') {
    return h.transaction(() => persistOrphanResolutionWrite({
        oldRecord,
        semanticUpdates: {
            apo_ora_01_apologistika: '14:51', eos_ora_01_apologistika: '23:21',
            ores_ergasias_apologistika: 8, apologistiko_biblio: false,
            orphan_card_resolution: metadata(scope, orphanType)
        },
        changedBy: 'HR', reason: 'orphan approval', now: new Date('2026-08-24T18:04:50Z'),
        schemaPaths: Object.keys(baseRow), rowModel: h.rowModel, auditModel: h.auditModel,
        session: {}, createReusableApproval: scope === 'FUTURE_IDENTICAL'
            ? async () => { if (!h.state.reusable.length) h.state.reusable.push('active'); }
            : null
    }));
}

async function run() {
    const malicious = removeClientRawCardUpdates({ cards_apo_ora_01: '00:00',
        cards_eos_ora_01: '01:00', apo_ora_01_apologistika: '14:51' });
    assert.deepStrictEqual(malicious, { apo_ora_01_apologistika: '14:51' });

    const oneTime = harness();
    const saved = await save(oneTime);
    assert.strictEqual(saved.updated, true);
    assert.strictEqual(oneTime.state.row.cards_apo_ora_01, '14:51');
    assert.strictEqual(oneTime.state.audits.length, 1);
    assert.strictEqual(oneTime.state.reusable.length, 0);
    assert.strictEqual(oneTime.state.audits[0].newValues.is_locked, true);
    assert.strictEqual(oneTime.state.audits[0].newValues.locked_by, 'HR');
    assert(oneTime.state.audits[0].newValues.locked_at instanceof Date ||
        typeof oneTime.state.audits[0].newValues.locked_at === 'string');
    assert.strictEqual(oneTime.state.row.orphan_card_resolution.status, 'HR_APPROVED');
    assert.strictEqual(oneTime.state.row.orphan_card_resolution.orphan_type, 'START_ONLY');
    assert.strictEqual(oneTime.state.row.orphan_card_resolution.apologistiko_biblio, true);
    assert.strictEqual(oneTime.state.row.apologistiko_biblio, true);
    assert.strictEqual(oneTime.state.row.is_locked, true);
    const facts = resolveDailyActualWorkFacts(oneTime.state.row,
        { calculatedWorkHoursAuthoritative: true });
    assert.strictEqual(facts.warnings.includes(WARNING.INCOMPLETE_CARD_INTERVAL), true);
    assert.strictEqual(facts.warnings.includes('HR_APPROVED_ORPHAN_CARD_RESOLUTION'), true);
    assert.strictEqual(facts.reasons.length, 0);

    const repeated = await save(oneTime, 'ONE_TIME', structuredClone(oneTime.state.row));
    assert.strictEqual(repeated.idempotent, true);
    assert.strictEqual(oneTime.state.audits.length, 1);
    assert.strictEqual(new Date(oneTime.state.row.locked_at).toISOString(),
        '2026-08-24T18:04:50.000Z');

    const future = harness();
    await save(future, 'FUTURE_IDENTICAL');
    assert.strictEqual(future.state.reusable.length, 1);
    assert.strictEqual(future.state.audits.length, 1);

    const endOnly = harness({...baseRow,cards_apo_ora_01:'',cards_eos_ora_01:'23:21'});
    await save(endOnly, 'ONE_TIME', structuredClone(endOnly.state.row), 'END_ONLY');
    assert.strictEqual(endOnly.state.row.orphan_card_resolution.orphan_type, 'END_ONLY');
    assert.strictEqual(endOnly.state.row.apologistiko_biblio, true);
    assert.strictEqual(endOnly.state.row.is_locked, true);

    const changedLocked = harness({ ...baseRow, is_locked: true,
        apologistiko_biblio: true, apo_ora_01_apologistika: '14:51',
        eos_ora_01_apologistika: '23:21', ores_ergasias_apologistika: 8,
        orphan_card_resolution: { ...metadata(), apologistiko_biblio: true,
            approved_at: new Date('2026-08-24T18:04:50Z') },
        locked_by: 'HR', locked_at: new Date('2026-08-24T18:04:50Z') });
    await assert.rejects(() => persistOrphanResolutionWrite({
        oldRecord: structuredClone(changedLocked.state.row),
        semanticUpdates: { apo_ora_01_apologistika: '14:51',
            eos_ora_01_apologistika: '23:30', ores_ergasias_apologistika: 8,
            apologistiko_biblio: true, orphan_card_resolution: {
                ...metadata(), approved_interval: { start: '14:51', end: '23:30' }
            } },
        changedBy: 'HR', reason: 'changed retry', schemaPaths: Object.keys(baseRow),
        rowModel: changedLocked.rowModel, auditModel: changedLocked.auditModel, session: {}
    }), (error) => error.code === 'EMPLOYMENT_REVIEW_RECORD_LOCKED' && error.statusCode === 409);
    assert.strictEqual(changedLocked.state.audits.length, 0);

    const rollback = harness();
    rollback.state.failAudit = true;
    await assert.rejects(() => save(rollback, 'FUTURE_IDENTICAL'), /forced audit failure/);
    assert.deepStrictEqual(rollback.state.row, structuredClone(baseRow));
    assert.strictEqual(rollback.state.audits.length, 0);
    assert.strictEqual(rollback.state.reusable.length, 0);

    const stale = harness();
    stale.state.forceStale = true;
    await assert.rejects(() => save(stale), (error) =>
        error.code === 'EMPLOYMENT_REVIEW_STALE_WRITE' && error.statusCode === 409);
    assert.strictEqual(stale.state.audits.length, 0);

    const filter = buildReviewCompareAndSetFilter({ oldRecord: baseRow,
        schemaPaths: [...Object.keys(baseRow), 'new_field'] });
    assert(filter.$and.some((part) => part.new_field?.$exists === false));

    const previousSanitizeFilter = mongoose.get('sanitizeFilter');
    const casModelName = 'OrphanResolutionCasSanitizeFilterTest';
    try {
        mongoose.set('sanitizeFilter', true);
        const CasModel = mongoose.models[casModelName] || mongoose.model(casModelName,
            new mongoose.Schema({
                team: String,
                company_kod: String,
                unlocked_at: Date
            }));
        const absentDateFilter = buildReviewCompareAndSetFilter({
            oldRecord: {
                _id: new mongoose.Types.ObjectId(),
                team: 'THA',
                company_kod: 'company'
            },
            schemaPaths: ['_id', 'team', 'company_kod', 'unlocked_at']
        });
        const absentDateQuery = CasModel.findOne(absentDateFilter);
        absentDateQuery._castConditions();
        assert.strictEqual(absentDateQuery.error(), undefined);
        const absentDateCondition = absentDateQuery.getFilter().$and
            .find((part) => part.unlocked_at);
        assert.strictEqual(absentDateCondition.unlocked_at.$exists, false);
        assert.strictEqual(Object.hasOwn(absentDateCondition.unlocked_at, '$eq'), false);

        const unlockedAt = new Date('2026-08-24T18:04:50Z');
        const existingDateFilter = buildReviewCompareAndSetFilter({
            oldRecord: {
                _id: new mongoose.Types.ObjectId(),
                team: 'THA',
                company_kod: 'company',
                unlocked_at: unlockedAt
            },
            schemaPaths: ['_id', 'team', 'company_kod', 'unlocked_at']
        });
        const existingDateQuery = CasModel.findOne(existingDateFilter);
        existingDateQuery._castConditions();
        assert.strictEqual(existingDateQuery.error(), undefined);
        assert.strictEqual(existingDateQuery.getFilter().$and
            .find((part) => part.unlocked_at).unlocked_at.getTime(), unlockedAt.getTime());
        assert.strictEqual(mongoose.get('sanitizeFilter'), true);
    } finally {
        mongoose.set('sanitizeFilter', previousSanitizeFilter);
        if (mongoose.models[casModelName]) mongoose.deleteModel(casModelName);
    }

    assert.strictEqual(canonicalOrphanResolutionMetadata({
        status: 'HR_APPROVED', resolution_scope: 'FUTURE_IDENTICAL',
        rest_risk_acknowledged: true, rest_conflicts: ['risk']
    }).reuse_scope, 'FUTURE_IDENTICAL');
    assert.strictEqual(canonicalOrphanResolutionMetadata({
        rest_risk_acknowledged: true
    }).risk_acknowledged, true);
    const pairAware = canonicalOrphanResolutionMetadata({ resolved_pairs: [
        { pairNumber: 2, orphanType: 'START_ONLY', start: '18:04', end: '21:04' },
        { pairNumber: 1, orphanType: 'END_ONLY', start: '09:00', end: '12:00' }
    ] });
    assert.deepStrictEqual(pairAware.resolved_pairs.map((item) => item.pairNumber), [1, 2]);
    assert.notDeepStrictEqual(orphanResolutionSemanticView(pairAware),
        orphanResolutionSemanticView({ ...pairAware, resolved_pairs: [
            ...pairAware.resolved_pairs.slice(0, 1),
            { ...pairAware.resolved_pairs[1], end: '21:05' }
        ] }));

    assert.deepStrictEqual(buildEmploymentReviewUpdateErrorResponse(Object.assign(
        new Error('safe conflict'), { code: 'SAFE_CONFLICT', statusCode: 409 }
    )), { status: 409, body: { success: false, code: 'SAFE_CONFLICT',
        message: 'safe conflict' } });
    const internal = buildEmploymentReviewUpdateErrorResponse(
        new Error('MongoServerError secret internal detail')
    );
    assert.deepStrictEqual(internal, { status: 500, body: { success: false,
        code: 'EMPLOYMENT_REVIEW_UPDATE_FAILED',
        message: 'Η ενημέρωση δεν ολοκληρώθηκε. Παρακαλώ δοκιμάστε ξανά.' } });
    assert.strictEqual(JSON.stringify(internal).includes('MongoServerError'), false);

    console.log('orphan resolution persistence behavioral tests: PASS');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
