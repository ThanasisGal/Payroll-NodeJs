'use strict';

const mongoose = require('mongoose');
const {
    buildAutoAttendanceReset, buildDurationAnchoredInterval, buildFlexibleArrivalComparison,
    buildValidSplitProgramCardProjection, intervalDurationMinutes
} = require('./apasxoliseisAttendanceDerivedScheduleService');
const { resolveCardPairVerification } = require('./apasxoliseisCardPairResolverService');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
const { timeToMinutes } = require('./apasxoliseisScenarioFactsService');

const reset = Object.freeze(buildAutoAttendanceReset());
const fields = Object.keys(reset);
const pairFields = fields.filter(field => field !== 'apologistiko_biblio');
const pairs = ['01', '02', '03'];

function hasStoredAccounting(row) {
    return fields.some(field => Boolean(row[field]));
}

function hasProtectedAccounting(row) {
    return row.is_locked || row.locked_at || row.locked_by || row.period_finalized ||
        row.authoritative_read_only || row.employment_loan_received || isReceivedLoan(row) ||
        [row.orphan_card_resolution, row.zero_length_card_resolution, row.hr_daily_actual_work_resolution]
            .some(decision => decision?.status === 'HR_APPROVED');
}

function hasPotentialFlexibleArrival(row) {
    for (const pair of pairs) {
        const declared = timeToMinutes(row[`apo_ora_${pair}`]);
        if (declared === null) continue;
        const arrival = timeToMinutes(row[`cards_apo_ora_${pair}`]);
        return arrival !== null && arrival > declared;
    }
    return false;
}

function changesScheduleStructure(row) {
    const declared = pairs.filter(pair => intervalDurationMinutes(row[`apo_ora_${pair}`], row[`eos_ora_${pair}`]));
    const cards = resolveCardPairVerification(row);
    return !cards.hasUnresolvedCardEvidence && declared.length > 0 && cards.completePairs.length > 0 &&
        (declared.length === 1) !== (cards.completePairs.length === 1);
}

async function loadManualAccountingRowIds({ rows, scope, model, session = null }) {
    const ids = rows.map(row => row._id).filter(mongoose.isValidObjectId);
    if (!ids.length) return new Set();
    const { team, company_kod } = scope;
    const query = model.find({ team, company_kod, prodhlomena_oraria_id: mongoose.trusted({ $in: ids }),
        $or: fields.map(field => ({ ['newValues.' + field]: mongoose.trusted({ $exists: true }) }))
    }).select('prodhlomena_oraria_id');
    if (session) query.session(session);
    const audits = await query.lean();
    return new Set(audits.map(audit => String(audit.prodhlomena_oraria_id)));
}

function resolveFlexibleAccounting(row, profile, earlyDepartureToleranceMinutes, manual = false, operations) {
    if (manual || hasProtectedAccounting(row) || row.ergani_pipeline?.cards_pending !== false ||
        row.repo || row.repo_apologistika || row.adeia || row.adeia_apologistika || row.hr_declared_leave ||
        row.astheneia || row.astheneia_apologistika || row.apousia_apologistika ||
        row.egkekrimenh_oroadeia_apologistika || row.ektakth_oroadeia_apologistika ||
        row.egkekrimenh_anaplhrosh_apologistika || profile?.resolution_blocked ||
        (row.employment_time_result?.dayRole && !['REGULAR', 'SIXTH'].includes(row.employment_time_result.dayRole))) return null;

    if (changesScheduleStructure(row)) {
        if (!operations) return null;
        const context = { rec: row };
        const update = { ...reset, ...operations.checkContinuousVsBrokenCards(context),
            ...operations.checkBrokenProgramVsContinuousCards(context) };
        return update.apologistiko_biblio && fields.some(field => (row[field] ?? reset[field]) !== update[field])
            ? { update } : null;
    }
    if (profile?.flexible_arrival_recorded_independently !== true) return null;
    const comparison = buildFlexibleArrivalComparison(row, {
        flexibleArrivalMinutes: profile.evelikth_proselefsh, earlyDepartureToleranceMinutes
    });
    if (!comparison?.shift) return null;

    const after = comparison.pairs.map(({ start, end }) => `${start}–${end}`).join(', ');
    if (!hasStoredAccounting(row)) return { shift: comparison.shift, after };

    // Older automatic results can carry either the corresponding split
    // projection or the single duration-anchored pair.
    const split = comparison.pairs.length > 1 && buildValidSplitProgramCardProjection(row, {
        flexibleArrivalMinutes: 0, earlyDepartureToleranceMinutes
    });
    const { start, end } = buildDurationAnchoredInterval({ row, actualArrival: comparison.pairs[0].start });
    const legacy = split || { apo_ora_01_apologistika: start, eos_ora_01_apologistika: end };
    if (!pairFields.every(field => (row[field] || '') === (legacy[field] || ''))) return null;
    return { shift: comparison.shift, after, update: reset };
}

module.exports = { fields, hasStoredAccounting, hasProtectedAccounting, hasPotentialFlexibleArrival, changesScheduleStructure,
    loadManualAccountingRowIds, resolveFlexibleAccounting };
