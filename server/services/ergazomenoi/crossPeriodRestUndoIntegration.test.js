 'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false); mongoose.set('autoCreate', false);
mongoose.connect = mongoose.createConnection = () => { throw new Error('REAL_DB_FORBIDDEN'); };
const source = fs.readFileSync(require.resolve('./crossPeriodRestReassessmentExecutionStore.test'), 'utf8');
const fixture = Function('require', source.split("test('1 initial")[0] + '\nreturn fixture;')(require);
const { createCrossPeriodRestReassessmentExecutionStore: create } = require('./crossPeriodRestReassessmentExecutionStore');
const { createCrossPeriodRestReassessmentEvidenceVerifier: verifier } = require('./crossPeriodRestReassessmentEvidenceVerifier');
const { createCrossPeriodRestReassessmentCoordinator: coordinator } = require('./crossPeriodRestReassessmentCoordinator');
const { planStage3RepoUndo } = require('./apasxoliseisStage3RepoUndoService');
const { planCanonicalDailyClassification } = require('./apasxoliseisCanonicalDailyClassificationWriterService');
async function setup(mode) {
 const scope = { team: 'T', company_kod: 'C', ypokatasthma: '0000' }, fp = { source: 'a'.repeat(64) };
 const periodScope = { ...scope, period_start: new Date('2026-09-01'), period_end: new Date('2026-09-30') };
 const before = { repo_apologistika: false, kathgoria_ergasias_apologistika: 'ΕΡΓ', kathgoria_adeias_apologistika: 'POSSIBLE_LEAVE', adeia_apologistika: true };
 const after = { repo_apologistika: true, kathgoria_ergasias_apologistika: 'ΑΝ', kathgoria_adeias_apologistika: '', adeia_apologistika: false };
 const row = { _id: 'day', ...scope, kodikos: '001', hmeromhnia: new Date('2026-09-29'), ...after, note: 'preserve' };
 const original = { _id: 'original', ...scope, prodhlomena_oraria_id: 'day', oldValues: before, newValues: after, changedBy: 'Human', reason: 'original reason', changedAt: new Date('2026-09-30') };
 const decision = { _id: 'decision', ...scope, employee_id: 'employee', prodhlomena_oraria_id: 'day', action: 'STAGE3_DAILY_RESOLVED', final_classification: 'REST_REPO', reason_or_notes: original.reason, performed_by_user_name: 'Human', performed_at: new Date('2026-09-30T00:00:01Z') };
 const plan = { scope, requestId: 'undo-integration-001', commandIdentity: 'c'.repeat(64), action: 'UNDO', employeeId: 'employee', confirmed: true, reason: 'Approved undo', actorName: 'Human', actor: { id: 'human', role: 'HR', authorization: 'critical' }, confirmedAt: '2026-10-01', weekStart: '2026-09-28', weekEnd: '2026-10-04', dates: [row.hmeromhnia], periods: [{ scope: periodScope, version: 1, fingerprints: fp }], actionBinding: { decisionId: 'decision', originalAuditId: 'original', sourceId: 'day' } };
 const f = fixture(plan), session = { inTransaction: () => true }, audits = [original];
 const query = value => ({ session(s) { assert.equal(s, session); return this; }, lean: async () => structuredClone(value) });
 const control = { ...periodScope, status: 'OPEN', version: 1, write_fence_version: 2 };
 const periods = { findOne: () => query(control), find: () => query([]), findOneAndUpdate: async () => { control.write_fence_version++; return control; } };
 const daily = { findOne: () => query(row), updateOne: async (filter, update, options) => { assert.equal(options.session, session); Object.assign(row, update.$set); for (const k of Object.keys(update.$unset || {})) delete row[k]; return { matchedCount: 1 }; } };
 const auditModel = { findOne: filter => query(audits.find(a => a._id === filter._id)), create: async docs => { docs[0]._id = 'undo'; audits.push(...docs); return docs; } };
 const verify = verifier({ periodModel: periods, employeeModel: { findOne: () => query({ kodikos: '001' }) }, stage3AuditModel: { findOne: () => query(decision) }, dailyModel: daily, dailyAuditModel: auditModel });
 const store = create({ model: f.model, enabled: true, loadApproval: async () => plan, verifyEvidence: mode === 'proof' ? async () => false : verify });
 const transactionRunner = async work => {
   const snapshot = structuredClone({ row, audits, control, rows: f.rows });
   try { return await work({ session }); } catch (e) {
    for (const target of [row, control, f.rows]) for (const k of Object.keys(target)) delete target[k];
    Object.assign(row, snapshot.row); Object.assign(control, snapshot.control); Object.assign(f.rows, snapshot.rows); audits.splice(0, audits.length, ...snapshot.audits); throw e;
   }
 };
 const writerArguments = { id: 'day', auditId: 'original', sessionTeam: 'T', companyId: 'C', oldRecord: structuredClone(row), changedBy: 'Human', requestedRestoreValues: before, unsetProtectionInput: {}, previouslyMissingKeys: [], assertAuditRepresentable: () => {}, ProdhlomenaOrariaModel: daily, ProdhlomenaOrariaAuditModel: auditModel,
  loadAppliedRepoTransferProtectionContext: async () => ({}), sanitizeAppliedRepoTransferUpdate: ({ update }) => ({ sanitizedUpdate: update }), blocksInteractiveAppliedIdentityChange: () => false, transactionRunner,
  req: { repoUndo: { validate: async ({ fresh }) => { planStage3RepoUndo({ row: fresh, decision, audits }); if (mode === 'stale') throw Object.assign(new Error('stale'), { code: 'STAGE3_INPUT_CHANGED' }); }, afterWrite: async () => {} } } };
 const period = { scope: periodScope, version: 1, fingerprints: fp, status: 'OPEN', permissions: true };
 const run = coordinator({ executionStore: store, prepareApproval: async () => plan, readBefore: async () => ({ permissions: true, actionAllowed: true, previewMatches: true, periods: [period] }),
  buildUndoArguments: async ({ executionToken }) => { if (mode === 'owner') f.rows[executionToken._id].owner_epoch++; return { writerArguments, periodControlModel: periods, fingerprintResolver: async () => fp, authorize: async () => true }; },
  resolveActionCommit: async () => ({ saved: audits.length === 2 }), readAfter: async () => { throw new Error('stop before reassessment'); }, assertExplainedChanges: async () => {}, authorizeReassessment: async () => {}, buildCalculationArguments: async () => {}, verifyPeriod: async () => false, verifyFinal: async () => false, audit: async () => {}, calculationDependencies: {} });
 const actorSession = { userId: 'human', userRole: 'HR', userTeam: 'T', companyInUse: 'C' };
 return { run: () => run({ input: {}, actorSession }), row, audits, f };
}
test('undo real writer/coordinator/verifier commits exact restoration once and permits reclassification', async () => {
 const h = await setup(); const result = await h.run(); assert.equal(result.actionSaved, true); assert.equal(h.audits.length, 2);
 assert.equal(Object.values(h.f.rows)[0].phase1, 'COMMITTED'); assert.equal(h.row.note, 'preserve'); assert.equal(h.row.is_locked, false);
 assert.equal(planCanonicalDailyClassification({ row: h.row, classification: 'REST_REPO' }).repo_apologistika, true);
 await h.run(); assert.equal(h.audits.length, 2);
});
for (const mode of ['owner', 'stale', 'proof']) test(`undo ${mode} rolls back row, audit and execution evidence`, async () => {
 const h = await setup(mode); await h.run(); assert.equal(h.row.repo_apologistika, true); assert.equal(h.audits.length, 1); assert.equal(Object.values(h.f.rows)[0].phase1, 'NOT_SAVED'); assert.equal(Object.values(h.f.rows)[0].evidence.length, 0);
});
