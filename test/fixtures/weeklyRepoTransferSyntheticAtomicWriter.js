'use strict';
const fs = require('node:fs');
const Module = require('node:module');
function loadSyntheticAtomicWriter(controls = []) {
    // Execute the real historical-period guard against an explicitly empty
    // synthetic set of reconstructed periods; never reach a buffered real model.
    const periodControlModel = { find: () => ({ session() { return this; }, lean: async () => structuredClone(controls) }) };
    const historicalFile = require.resolve('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService');
    const historical = { exports: {} }, nativeHistorical = Module.createRequire(historicalFile);
    Function('require', 'module', fs.readFileSync(historicalFile, 'utf8'))(
        name => name === '../../models/apasxoliseisPeriodControl' ? periodControlModel : nativeHistorical(name), historical);
    const writerFile = require.resolve('../../server/services/ergazomenoi/apasxoliseisWeeklyRepoTransferAtomicWriterService');
    const writer = { exports: {} }, nativeWriter = Module.createRequire(writerFile);
    Function('require', 'module', fs.readFileSync(writerFile, 'utf8'))(
        name => name === './apasxoliseisHistoricalPeriodReconstructionService' ? historical.exports : nativeWriter(name), writer);
    return writer.exports;
}
module.exports = { loadSyntheticAtomicWriter };
