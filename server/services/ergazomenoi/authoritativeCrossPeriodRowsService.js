'use strict';

// Read-only composition. Cached evidence belongs to one request/invocation only.
const mongoose = require('mongoose');
const { dateKeyUtc: day, startOfWeekMondayUtc, endOfWeekSundayUtc } = require('../../utils/date/mondaySundayWeek');
const { storedFrozenFingerprint } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { frozenReadError } = require('./apasxoliseisStoredReviewReadService');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const clone = value => mongoose.mongo.BSON.deserialize(mongoose.mongo.BSON.serialize({ value })).value;
const rowKey = row => `${String(row.ypokatasthma || '').padStart(4, '0')}|${row.kodikos}|${day(row.hmeromhnia)}`;
const weekKey = row => `${String(row.ypokatasthma || '').padStart(4, '0')}|${row.kodikos}|${day(startOfWeekMondayUtc(row.hmeromhnia))}`;
function validateSnapshot(document, control) {
    const snapshot = document?.frozen_snapshot;
    if (!snapshot || String(document._id) !== String(control.frozen_snapshot_id)) throw frozenReadError();
    if (!['employment-period-frozen:v1', 'employment-period-frozen:v2', 'employment-period-frozen:v3'].includes(snapshot.snapshot_schema_version))
        throw frozenReadError('FINALIZED_SNAPSHOT_VERSION_UNSUPPORTED');
    for (const field of ['team', 'company_kod', 'ypokatasthma', 'period_start', 'period_end']) {
        const normalize = field.startsWith('period_') ? day : String;
        if (normalize(document[field]) !== normalize(control[field]) || normalize(snapshot.scope?.[field]) !== normalize(control[field]))
            throw frozenReadError('FINALIZED_SNAPSHOT_SCOPE_MISMATCH');
    }
    const fingerprint = document.frozen_snapshot_fingerprint;
    if (!fingerprint || fingerprint !== control.frozen_snapshot_fingerprint ||
        (storedFrozenFingerprint(snapshot) !== fingerprint && !(snapshot.snapshot_schema_version === 'employment-period-frozen:v1' &&
            storedFrozenFingerprint(snapshot, true) === fingerprint)))
        throw frozenReadError('FINALIZED_SNAPSHOT_FINGERPRINT_MISMATCH');
    if (!Array.isArray(snapshot.daily_results)) throw frozenReadError();
    return snapshot;
}
async function readAuthoritativeDailySlice({ document, control, model, session, from, through, employeeCodes }) {
    if (!document?.storage_manifest) return validateSnapshot(document, control).daily_results.filter(row => {
        const date = day(row.hmeromhnia);
        return (!from || date >= from) && (!through || date <= through) &&
            (!employeeCodes || employeeCodes.has(String(row.kodikos)));
    });
    if (String(document._id) !== String(control.frozen_snapshot_id) ||
        document.frozen_snapshot_fingerprint !== control.frozen_snapshot_fingerprint ||
        document.snapshot_schema_version !== 'employment-period-frozen:v3') throw frozenReadError();
    for (const field of ['team', 'company_kod', 'ypokatasthma', 'period_start', 'period_end']) {
        const normalize = field.startsWith('period_') ? day : String;
        if (normalize(document[field]) !== normalize(control[field]) ||
            normalize(document.storage_manifest.structure?.scope?.[field]) !== normalize(control[field]))
            throw frozenReadError('FINALIZED_SNAPSHOT_SCOPE_MISMATCH');
    }
    return require('./employmentFrozenSnapshotStorageService').readFrozenDailySlice(model.db, document,
        { session, from, through, employeeCodes });
}

async function composeAuthoritativeCrossPeriodRows({ rows, scope, from, to, cache = new Map(), models = {}, session = null, tolerant = false, employeeCodes }) {
    rows = rows.filter(row => !isReceivedLoan(row));
    if (!rows.length) return { rows: [], blockedWeeks: [] };
    if (rows.some(row => row.team != null && String(row.team) !== String(scope.team) ||
        row.company_kod != null && String(row.company_kod) !== String(scope.company_kod)))
        throw frozenReadError('FINALIZED_SNAPSHOT_SCOPE_MISMATCH');
    const dates = rows.map(row => day(row.hmeromhnia)).filter(Boolean).sort();
    // Keep invalid dates available to the existing review diagnostics.
    if (!dates.length) return { rows: rows.map(row => ({ ...row })), blockedWeeks: [] };
    const start = (day(from) || dates[0]).slice(0, 7) + '-01';
    const last = new Date((day(to) || dates.at(-1)).slice(0, 7) + '-01T00:00:00Z');
    last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCMilliseconds(-1);
    const branches = [...new Set(rows.map(row => String(row.ypokatasthma || scope.ypokatasthma || '').padStart(4, '0')))].sort();
    const lower = [day(from), dates[0]].filter(Boolean).sort()[0];
    const upper = [day(to), dates.at(-1)].filter(Boolean).sort().at(-1);
    const key = JSON.stringify([scope.team, String(scope.company_kod), branches, start, day(last), lower, upper, employeeCodes]);
    const read = query => (session ? query.session(session) : query).lean();
    if (!cache.has(key)) cache.set(key, (async () => {
        const controlModel = models.periodControlModel || require('../../models/apasxoliseisPeriodControl');
        const frozenModel = models.frozenModel || require('../../models/apasxoliseisPeriodFrozenSnapshot');
        const controls = await read(controlModel.find({ team: scope.team, company_kod: String(scope.company_kod),
            ypokatasthma: mongoose.trusted({ $in: branches }), status: 'FINALIZED',
            period_start: mongoose.trusted({ $lte: last }), period_end: mongoose.trusted({ $gte: new Date(start) }) }));
        const ids = controls.map(control => control.frozen_snapshot_id).filter(Boolean);
        const snapshotQuery = ids.length && frozenModel.find({ team: scope.team, company_kod: String(scope.company_kod),
            _id: mongoose.trusted({ $in: ids }) });
        if (typeof snapshotQuery?.mongooseOptions === 'function') snapshotQuery.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
        const documents = snapshotQuery ? await read(snapshotQuery) : [];
        const results = [];
        for (const control of controls) {
            try {
                const snapshotRows = await readAuthoritativeDailySlice({
                    document: documents.find(doc => String(doc._id) === String(control.frozen_snapshot_id)), control,
                    model: frozenModel, session, from: lower, through: upper,
                    employeeCodes: employeeCodes ? new Set(employeeCodes) : undefined
                });
                const byKey = new Map();
                for (const row of snapshotRows) {
                    if (isReceivedLoan(row)) continue;
                    const identity = rowKey(row);
                    if (byKey.has(identity)) throw frozenReadError('FINALIZED_SNAPSHOT_DUPLICATE_DAY');
                    byKey.set(identity, row);
                }
                results.push({ control, byKey });
            } catch (error) { results.push({ control, error }); }
        }
        return results;
    })());
    const evidence = await cache.get(key);
    const identities = new Set(rows.map(row => `${String(row.ypokatasthma || '').padStart(4, '0')}|${row.kodikos}`));
    const known = new Set(rows.map(rowKey));
    const expandedRows = rows.slice();
    for (const { byKey } of evidence) for (const [identity, stored] of byKey || []) {
        if (!known.has(identity) && identities.has(`${String(stored.ypokatasthma || '').padStart(4, '0')}|${stored.kodikos}`) &&
            day(stored.hmeromhnia) >= (day(from) || dates[0]) && day(stored.hmeromhnia) <= (day(to) || dates.at(-1))) {
            expandedRows.push(stored); known.add(identity);
        }
    }
    const blocked = new Map();
    const composed = expandedRows.map(row => {
        const date = day(row.hmeromhnia);
        const matches = evidence.filter(({ control }) => String(control.ypokatasthma) === String(row.ypokatasthma || scope.ypokatasthma).padStart(4, '0') &&
            date >= day(control.period_start) && date <= day(control.period_end));
        if (!matches.length) return { ...row };
        const { control, byKey, error } = matches[0];
        const stored = byKey?.get(rowKey(row));
        const failure = error || (matches.length !== 1 ? frozenReadError('FINALIZED_PERIOD_SCOPE_AMBIGUOUS') :
            !stored ? frozenReadError('FINALIZED_SNAPSHOT_DAY_MISSING') : null);
        if (failure) { blocked.set(weekKey(row), { error: failure, row }); return null; }
        // Never merge live business values into frozen evidence.
        const result = { ...clone(stored), team: control.team, company_kod: control.company_kod,
            authoritative_source: 'FROZEN_FINALIZED', authoritative_read_only: true, current_period_writable: false };
        const profile = result.effective_profile_resolved || {};
        for (const [target, source] of Object.entries({ effective_weekly_workdays: 'hmeres_ergasias_ebdomadas',
            effective_weekly_hours: 'ores_ergasias_ebdomadas', effective_daily_hours: 'mo_oron_hmerhsias_ergasias',
            effective_kathestos_apasxolhshs: 'kathestos_apasxolhshs', effective_typos_apasxolhshs: 'typos_apasxolhshs', effective_typos_ebdomadas: 'typos_ebdomadas' }))
            if (profile[source] !== undefined) result[target] = profile[source];
        return result;
    });
    if (blocked.size && !tolerant) throw blocked.values().next().value.error;
    return { rows: composed.filter(row => row && !blocked.has(weekKey(row))),
        blockedWeeks: [...blocked.values()].map(({ error, row }) => ({ code: error.code, message: error.message,
            scope: { ...scope, ypokatasthma: row.ypokatasthma, employee_kodikos: row.kodikos,
                week_start: day(startOfWeekMondayUtc(row.hmeromhnia)), week_end: day(endOfWeekSundayUtc(row.hmeromhnia)) } })) };
}
function blockedWeekPayload(issue) {
    const stages = Object.fromEntries([1, 2, 3, 4].map(number => ['stage' + number, {
        business_status: 'BLOCKED', presentation_status: 'BLOCKED', enabled: false,
        pending_count: 1, pending_reasons: [issue.code], blockers: [issue.code],
        diagnostics: [{ code: issue.code, message: issue.message }],
        final_weekly_analysis_available: false, upstream_stages_completed: false
    }]));
    return { success: true, scope: issue.scope, rows: [], write_enabled: false,
        write_disabled_code: issue.code, stage1_status: 'BLOCKED',
        read_warnings: [{ code: issue.code, message: issue.message, blocking: true }],
        workflow: { blocking_reasons: [issue.code] }, stage1_daily_presentation: [],
        lifecycle_projection: { read_only: true, requires_hr_action: true, total_pending_count: 1,
            current_stage: 'STAGE1', stages, diagnostics: [{ code: issue.code, message: issue.message }] } };
}
module.exports = { composeAuthoritativeCrossPeriodRows, validateSnapshot, readAuthoritativeDailySlice, blockedWeekPayload };
