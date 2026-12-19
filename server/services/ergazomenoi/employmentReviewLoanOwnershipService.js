'use strict';
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isReceivedLoan } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');

const LOAN_FIELDS = 'afora_daneismo_ergazomenoy typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy hmnia_lhxhs_daneismoy';

// The dated agreement is evidence only for its own interval. Never infer an
// earlier loan from the current flag, hire date, or profile change date.
function ownsEmploymentReviewDate(value, employee = {}) {
    const date = dateKeyUtc(value);
    if (!date) return false;
    if (employee.afora_daneismo_ergazomenoy !== true) return true;
    const start = dateKeyUtc(employee.hmnia_enarxhs_daneismoy);
    const end = dateKeyUtc(employee.hmnia_lhxhs_daneismoy);
    if (!start || (employee.hmnia_lhxhs_daneismoy && !end) || (end && end < start)) return false;
    const inside = date >= start && (!end || date <= end);
    if (employee.typos_ergodoth_daneismoy === false) return !inside;
    if (employee.typos_ergodoth_daneismoy === true) return inside;
    return false;
}

function isErganiLoanDay(row, employee, intervals) {
    if (isReceivedLoan(row)) return true;
    const date = dateKeyUtc(row.hmeromhnia);
    if (!date) return false;
    if ((intervals?.get(String(row.kodikos)) || []).some(({ from, through }) => date >= from && (!through || date <= through)))
        return true;
    const start = dateKeyUtc(employee?.hmnia_enarxhs_daneismoy);
    const end = dateKeyUtc(employee?.hmnia_lhxhs_daneismoy);
    return Boolean(start && employee.afora_daneismo_ergazomenoy === true &&
        employee.typos_ergodoth_daneismoy === false && (!employee.hmnia_lhxhs_daneismoy || end) &&
        date >= start && (!end || date <= end));
}

async function loadErganiLoanIntervals({ scope, rows, employeeModel, session = null, from, through }) {
    const model = employeeModel || require('../../models/ergazomenoi').ErgazomenoiModel;
    const intervals = new Map();
    const dates = rows.map(row => dateKeyUtc(row.hmeromhnia)).filter(Boolean).sort();
    const codes = [...new Set(rows.map(row => String(row.kodikos || '')).filter(Boolean))];
    if (!dates.length || !codes.length || !model.db) return intervals;
    const { collections } = require('./employmentLoanTransferService');
    const mongoose = require('mongoose');
    const company = String(scope.company_kod);
    const readEmployees = () => model.find({ team: scope.team, company_kod: company,
        kodikos: mongoose.trusted({ $in: codes }), afora_daneismo_ergazomenoy: true,
        typos_ergodoth_daneismoy: false }).select(`kodikos ${LOAN_FIELDS}`).session(session).lean();
    const readAgreements = () => model.db.collection(collections.agreements).find({
        team: scope.team, 'target.company': company, 'target.code': { $in: codes },
        state: { $in: ['APPROVED', 'REVOKED'] }, from: { $lte: through || dates.at(-1) }, through: { $gte: from || dates[0] }
    }, { session, projection: { 'target.code': 1, from: 1, through: 1, state: 1 } }).toArray();
    const [employees, agreements] = session ? [await readEmployees(), await readAgreements()] :
        await Promise.all([readEmployees(), readAgreements()]);
    const revoked = agreements.filter(item => item.state === 'REVOKED').map(item => item._id);
    const previouslyApproved = new Set(revoked.length ? (await model.db.collection(collections.audit).find({
        team: scope.team, agreement: { $in: revoked }, action: 'APPROVED'
    }, { session, projection: { agreement: 1 } }).toArray()).map(item => item.agreement) : []);
    const add = (code, from, through) => {
        if (!from || (through && through < from)) return;
        if (!intervals.has(String(code))) intervals.set(String(code), []);
        intervals.get(String(code)).push({ from, through });
    };
    for (const employee of employees) {
        const from = dateKeyUtc(employee.hmnia_enarxhs_daneismoy);
        const through = dateKeyUtc(employee.hmnia_lhxhs_daneismoy);
        if (!employee.hmnia_lhxhs_daneismoy || through) add(employee.kodikos, from, through);
    }
    for (const item of agreements) if (item.state === 'APPROVED' || previouslyApproved.has(item._id))
        add(item.target.code, item.from, item.through);
    return intervals;
}

module.exports = { LOAN_FIELDS, ownsEmploymentReviewDate, isErganiLoanDay, loadErganiLoanIntervals };
