'use strict';

const { resolvePayrollBreakIntervals } = require('./resolvePayrollBreakIntervals');

// Credits belong only to basic pay. The returned net intervals remain the
// sole input to night, holiday, overtime and sixth/seventh-day classifications.
function resolveBaseWorkMinuteFacts({ row = {}, effectiveEmployee = {}, workIntervals = [],
    toleranceMinutes = 0, leaveMinutes = 0 } = {}) {
    const breaks = resolvePayrollBreakIntervals({ row, effectiveEmployee, workIntervals });
    const clock = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value || '')
        ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : null;
    let declaredMinutes = 0;
    for (const suffix of ['01', '02', '03']) {
        const from = clock(row[`apo_ora_${suffix}`]), to = clock(row[`eos_ora_${suffix}`]);
        if (from !== null && to !== null && from !== to) declaredMinutes += (to - from + 1440) % 1440;
    }
    if (!declaredMinutes && Number.isFinite(Number(row.ores_ergasias)))
        declaredMinutes = Math.round(Number(row.ores_ergasias) * 60);
    const shortage = Math.max(0, declaredMinutes - breaks.netMinutes - leaveMinutes);
    const tolerance = Math.max(0, Number(toleranceMinutes) || 0);
    const breakToleranceCreditMinutes = !breaks.insideSchedule && !breaks.splitSchedule &&
        breaks.removedMinutes > 0 && shortage > 0 && shortage <= tolerance
        ? Math.min(shortage, breaks.removedMinutes) : 0;
    return Object.freeze({ ...breaks, declaredMinutes,
        actualWorkMinutes: breaks.netMinutes, breakToleranceCreditMinutes,
        recognizedWorkMinutes: breaks.netMinutes + breakToleranceCreditMinutes,
        absenceMinutes: Math.max(0, shortage - breakToleranceCreditMinutes) });
}

module.exports = { resolveBaseWorkMinuteFacts };
