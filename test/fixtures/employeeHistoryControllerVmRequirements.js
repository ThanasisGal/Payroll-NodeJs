'use strict';
const assert = require('node:assert/strict');
const { verifiedEmployeeHistoryDisplay } =
    require('../../server/services/ergazomenoi/employeeApprovedHistoryDisplayProjectionService');
const B = require('../../server/services/ergazomenoi/employeeApprovedHistoryImmutableBoundaryService');
const P = require('../../server/services/ergazomenoi/employeeHistoryApprovedProposalContract');
const Row = require('../../server/services/ergazomenoi/employeeHistoryRowApprovalService');

function readOnlyHistoryDisplayVmRequire({ onAuditRead } = {}) {
    const Archive = require('../../server/services/ergazomenoi/employeeHistoryArchiveStateService');
    const audit = { find(filter) {
        if (filter?.mutationSource === Archive.OPERATION) {
            assert.equal(filter['diagnostics.version'], Archive.VERSION);
            assert.equal(filter['diagnostics.newState'], Archive.STATUS);
            for (const key of ['team', 'company_kod', 'kodikos', 'employee_id']) assert.ok(filter['employeeScope.' + key]);
            return { sort() { return this; }, session() { return this; }, async lean() { return []; } };
        }
        // Fail closed if the production display service changes its query.
        if (filter?.mutationSource === B.OPERATION) {
            assert.equal(filter['diagnostics.version'], B.WRITER_VERSION);
            assert.equal(filter['diagnostics.operation'], 'NEW_CHANGE');
        } else {
            assert.equal(filter?.mutationSource, P.OPERATION);
            assert.equal(filter['diagnostics.rowApproval.version'], Row.VERSION);
            assert.equal(filter['diagnostics.rowApproval.status'], Row.STATUS);
        }
        assert.ok(filter?.['employeeScope.team']);
        assert.ok(filter?.['employeeScope.company_kod']);
        assert.ok(filter?.['employeeScope.kodikos']);
        assert.ok(filter?.['employeeScope.employee_id']);
        if (onAuditRead) onAuditRead(filter);
        return { sort() { return this; }, session() { return this; }, async lean() { return []; } };
    } };
    return function restrictedRequire(id) {
        if (id === '../../utils/ergazomenoi/historicalProfileComparison')
            return require('../../server/utils/ergazomenoi/historicalProfileComparison');
        if (id === '../../services/ergazomenoi/employeeApprovedHistoryDisplayProjectionService')
            return { verifiedEmployeeHistoryDisplay };
        if (id === '../../services/ergazomenoi/employeeHistoryArchiveStateService') return Archive;
        if (id === '../../models/employeeHistoryRepairAudit') return audit;
        throw new Error('Unexpected controller VM dependency: ' + id);
    };
}
module.exports = { readOnlyHistoryDisplayVmRequire };
