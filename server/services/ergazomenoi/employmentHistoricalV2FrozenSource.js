'use strict';

const Control = require('../../models/apasxoliseisPeriodControl');
const Frozen = require('../../models/apasxoliseisPeriodFrozenSnapshot');
const Corrective = require('../../models/apasxoliseisPeriodCorrectiveCase');
const { readAuthoritativeDailySlice } = require('./authoritativeCrossPeriodRowsService');
const { projectCorrectiveReviewGroup } = require('./employmentCorrectiveSnapshotOverlayService');
const { hashCanonical } = require('./apasxoliseisPeriodFrozenSnapshotService');
const { employeeCodes } = require('./employmentHistoricalV2PreflightService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');

async function loadHistoricalV2FrozenSource({ scope, session, from, through, employeeCodes: employees }) {
    const { team, company_kod, ypokatasthma } = scope;
    const identity = { team, company_kod, ypokatasthma };
    const fail = () => Object.assign(new Error('HISTORICAL_V2_FROZEN_SCOPE_CHANGED'),
        { code: 'HISTORICAL_V2_FROZEN_SCOPE_CHANGED', statusCode: 409 });
    const end = new Date(through);
    if (dateKeyUtc(end) !== through || dateKeyUtc(new Date(from)) !== from || from > through ||
        from.slice(0, 7) !== through.slice(0, 7) || end >= scope.period_start || !employees?.length ||
        new Set(employees).size !== employees.length) throw fail();
    const period = { ...identity, period_start: new Date(through.slice(0, 7) + '-01'),
        period_end: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)) };
    const controls = await Control.find(period).limit(2).session(session).lean();
    const [control] = controls;
    if (controls.length !== 1 || control.status !== 'FINALIZED' || !control.frozen_snapshot_id) throw fail();
    const baselineQuery = Frozen.findOne({ ...period, _id: control.frozen_snapshot_id });
    baselineQuery.mongooseOptions({ employmentFrozenEnvelopeOnly: true });
    const baseline = await baselineQuery.session(session).lean();
    const codes = new Set(employees);
    const originalRows = await readAuthoritativeDailySlice({ document: baseline, control, model: Frozen,
        session, from, through, employeeCodes: codes });
    const correctionQuery = Corrective.findOne({ ...period, baseline_snapshot_reference: control.frozen_snapshot_id,
        baseline_fingerprint: control.frozen_snapshot_fingerprint, status: 'CLOSED' });
    correctionQuery.mongooseOptions({ employmentCorrectiveEnvelopeOnly: true });
    const correction = await correctionQuery.sort({ closed_at: -1, _id: -1 }).session(session).lean();
    let rows = originalRows;
    if (correction) {
        if (!correction.corrected_result) throw fail();
        await projectCorrectiveReviewGroup(correction, baseline, originalRows, codes, from, through);
        rows = correction.corrected_result.daily_results;
    }
    const byKey = new Map(rows.map(row => [`${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`, row]));
    const dates = [];
    for (const date = new Date(from); date <= end; date.setUTCDate(date.getUTCDate() + 1)) dates.push(dateKeyUtc(date));
    const expected = employees.flatMap(code => dates.map(date => `${code}|${date}`));
    if (rows.length !== expected.length || expected.some(key => {
        const row = byKey.get(key);
        return !row || row.ypokatasthma !== ypokatasthma || (row.team != null && row.team !== team) ||
            (row.company_kod != null && String(row.company_kod) !== company_kod) || isReceivedLoan(row);
    })) throw fail();
    rows = expected.map(key => byKey.get(key));
    return { rows, provenance: { snapshotId: String(control.frozen_snapshot_id),
        snapshotFingerprint: control.frozen_snapshot_fingerprint,
        correctionId: correction ? String(correction._id) : null,
        correctionFingerprint: correction?.corrected_result_fingerprint ?? null,
        sliceFingerprint: hashCanonical(rows) } };
}

function loadSeptemberHistoricalV2Source({ scope, session }) {
    return loadHistoricalV2FrozenSource({ scope, session, from: '2026-09-28', through: '2026-09-30', employeeCodes });
}

module.exports = { loadHistoricalV2FrozenSource, loadSeptemberHistoricalV2Source };
