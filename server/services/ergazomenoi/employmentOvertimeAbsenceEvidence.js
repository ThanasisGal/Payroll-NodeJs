'use strict';

const mongoose = require('mongoose');
const { absence } = require('../../models/employmentOvertimeApprovalManagement');
const { addDays, civilDate } = require('./employmentTimeIntervals');

function absenceModel(connection) {
    return connection.models.EmploymentOvertimeAbsenceConfirmation ??
        connection.model('EmploymentOvertimeAbsenceConfirmation', absence);
}

function loadAbsenceEvidence(model, scope, { start, end, employeeIds, establishmentId, session }) {
    if (!establishmentId || !employeeIds.length) return Promise.resolve([]);
    return model.find({ ...scope, establishmentId, employeeIds: mongoose.trusted({ $in: employeeIds }),
        from: mongoose.trusted({ $lte: civilDate(end - 1) }), through: mongoose.trusted({ $gte: civilDate(start) }) })
        .session(session ?? null).lean();
}

function indexCoverage(records, asOf, from, through) {
    const indexed = new Map();
    for (const record of records) {
        if (record.confirmedAt.getTime() > asOf * 1000 ||
            (record.cancelledAt && record.cancelledAt.getTime() <= asOf * 1000)) continue;
        for (const employeeId of record.employeeIds) {
            if (!indexed.has(employeeId)) indexed.set(employeeId, new Map());
            const dates = indexed.get(employeeId);
            const first = record.from < from ? from : record.from;
            const last = record.through > through ? through : record.through;
            for (let date = first; date <= last; date = addDays(date, 1)) {
                if (!dates.has(date)) dates.set(date, []);
                dates.get(date).push(String(record._id) + ':' + record.version);
            }
        }
    }
    return indexed;
}

function applyAbsenceCoverage(evidence, coverage) {
    if (!coverage?.size) return evidence;
    const days = new Map((evidence?.days ?? []).map(day => [day.date, day]));
    for (const [date, references] of coverage) {
        const day = days.get(date);
        days.set(date, { ...day, date, reference: day?.reference ?? references[0],
            approvalAbsenceReferences: [...references].sort(), approvalsComplete: true });
    }
    return { ...evidence, days: [...days.values()] };
}

module.exports = { absenceModel, loadAbsenceEvidence, indexCoverage, applyAbsenceCoverage };
