 'use strict';
const mongoose = require('mongoose');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: same } = require('node:util');
const { validateApplySession } = require('./apasxoliseisWeeklyRepoTransferApplyCommandService');
const { planCanonicalDailyClassification } = require('./apasxoliseisCanonicalDailyClassificationWriterService');
const { normalize } = require('./crossPeriodRestReassessmentExecutionStore');
const { dependencyWindow, calculateHistoricalFingerprints, isHistoricalDependencyCurrent } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const { buildStage3InputFingerprint } = require('./apasxoliseisStage3FingerprintService');
const { stage3CommandIdentity } = require('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService');
const { planStage3RepoUndo } = require('./apasxoliseisStage3RepoUndoService');
const { preflightWeeklyRepoTransferApply } = require('./apasxoliseisWeeklyRepoTransferApplyPreflightService');
const { createCrossPeriodRestReassessmentCoordinator } = require('./crossPeriodRestReassessmentCoordinator');
const fail = code => { throw Object.assign(new Error(code), { code }); };
const iso = d => new Date(d).toISOString();
const key = s => JSON.stringify([s.team, s.company_kod, s.ypokatasthma, iso(s.period_start), iso(s.period_end)]);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const compact = f => ({ source: f.source_fingerprint, dependency: f.dependency_fingerprint, holiday: f.holiday_dependency_fingerprint, result: f.result_fingerprint });
// Composition only. Existing controller context/writer builders are supplied by
// the server; no route, connection, cache, schema or alternate writer is installed.
function createCrossPeriodRestBusinessAdapters({ models, loadStage3Context, writerBuilders, readTransaction,
    fingerprintResolver = calculateHistoricalFingerprints, verifyActionChanges, coordinatorDependencies,
    transferReconstruct }) {
 if (typeof readTransaction !== 'function' || typeof loadStage3Context !== 'function' ||
     ['Classification', 'Undo', 'Transfer'].some(k => typeof writerBuilders?.[k] !== 'function')) fail('BUSINESS_ADAPTER_REQUIRED');
 const query = async (model, filter, session) => model.findOne(filter).session(session).lean();
 async function authorize({ plan, actorSession, session }) {
  const s = validateApplySession(actorSession);
  if (s.team !== plan.scope.team || s.company_kod !== plan.scope.company_kod || s.created_by_user_id !== plan.actor.id || s.created_by_user_role !== plan.actor.role) return false;
  const privilege = await query(models.privileges, { userId: s.created_by_user_id, form: 'ElegxosApasxolhseonPeriodoy' }, session);
  if (privilege?.privileges?.admin !== true && privilege?.privileges?.read !== true) return false;
  const scope = { team: s.team, company_kod: s.company_kod, ypokatasthma: plan.scope.ypokatasthma };
  if (!plan.bulkItems) return !!await query(models.employee, { ...scope, _id: plan.employeeId }, session);
  const ids = new Set(plan.bulkItems.map(item => item.employee_id));
  const employees = await models.employee.find({ ...scope, _id: mongoose.trusted({ $in: [...ids] }) })
   .select('_id').session(session).lean();
  const found = new Set(employees.map(employee => String(employee._id)));
  return [...ids].every(id => found.has(id));
 }
 async function affected({ scope, dates, session, diagnoseBaseline = true }) {
  const controls = await models.period.find(scope).session(session).lean(), result = [];
  for (const c of controls) {
   const window = dependencyWindow(c.period_start);
   if (c.historical_dependency_window_start && (iso(c.historical_dependency_window_start) !== iso(window.start) || iso(c.historical_dependency_window_end) !== iso(window.end))) fail('DEPENDENCY_WINDOW_MISMATCH');
   if (!dates.some(d => (iso(d) >= iso(c.period_start) && iso(d) <= iso(c.period_end)) ||
       (window.start && iso(d) >= iso(window.start) && iso(d) <= iso(window.end)))) continue;
   const periodScope = { ...scope, period_start: c.period_start, period_end: c.period_end };
   const raw = await fingerprintResolver({ scope: periodScope, session });
   if (process.env.NODE_ENV === 'development') {
    // Diagnose BOTH affected periods using this same snapshot. No employee data,
    // write, persisted hash adjustment or relaxation of the baseline gate.
    const stored = { source: c.historical_source_fingerprint, dependency: c.historical_dependency_fingerprint,
     holiday: c.historical_holiday_dependency_fingerprint, result: c.historical_result_fingerprint };
    const actual = compact(raw);
    const mismatches = Object.keys(stored).filter(name => stored[name] !== actual[name]);
    let independent = null, diagnosticError = false;
    if (diagnoseBaseline && c.historical_reconstruction_status === 'COMPLETED' && mismatches.length) {
     try { independent = compact(await fingerprintResolver({ scope: periodScope, session, reuseSnapshotReads: false })); }
     catch { diagnosticError = true; }
    }
    try { console.info('[crossPeriodRestBaselineDiagnostic]', JSON.stringify({
     period_start: iso(c.period_start), period_end: iso(c.period_end),
     reconstruction_version: c.historical_reconstruction_version, status: c.historical_reconstruction_status,
     stored, actual, mismatches, independent,
     reuse_equivalent: independent ? same(actual, independent) : null, diagnostic_error: diagnosticError
    })); } catch { /* Diagnostics never change the baseline decision. */ }
   }
   result.push({ scope: periodScope, version: c.version, fingerprints: compact(raw), status: c.status,
    frozen: !!c.frozen_snapshot_id, finalized: c.status === 'FINALIZED', permissions: true,
    reconstructed: c.historical_reconstruction_status === 'COMPLETED',
    historicalFingerprints: c.historical_reconstruction_status === 'COMPLETED' ? { source: c.historical_source_fingerprint, dependency: c.historical_dependency_fingerprint, holiday: c.historical_holiday_dependency_fingerprint, result: c.historical_result_fingerprint } : undefined,
    current: isHistoricalDependencyCurrent(c, raw) });
  }
  if (dates.some(d => !result.some(p => iso(d) >= iso(p.scope.period_start) && iso(d) <= iso(p.scope.period_end)))) fail('ACTION_PERIOD_MISSING');
  return result.sort((a,b) => key(a.scope).localeCompare(key(b.scope)));
 }
 function assertActionPeriodsReady(periods, dates) {
  for (const p of periods) {
   if (p.status !== 'OPEN' || p.frozen || p.finalized) fail('PERIOD_PROTECTED');
   if (!p.reconstructed) continue;
   if (!p.current) fail('PREEXISTING_STALE_PERIOD');
   // PERIOD evidence needs a coherent persisted historical witness. Detect an
   // incompatible pre-existing baseline before committing the new rest action.
   if (!same(p.historicalFingerprints, p.fingerprints)) fail('REASSESSMENT_BASELINE_INCONSISTENT');
  }
 }
 const snapshot = p => [key(p.scope), p.version, p.fingerprints, p.historicalFingerprints, p.reconstructed, p.current];
 async function prepareApproval({ input, actorSession, prepareItems = false }) {
  if (!input || input.confirmed !== true || typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000 ||
      !['CLASSIFY', 'UNDO', 'TRANSFER'].includes(input.action) || !/^[A-Za-z0-9][A-Za-z0-9:._-]{7,99}$/.test(input.request_id || '')) fail('INVALID_APPROVED_PLAN');
  const s = validateApplySession(actorSession), actor = { id: s.created_by_user_id, role: s.created_by_user_role, authorization: 'ElegxosApasxolhseonPeriodoy' };
  const base = { requestId: input.request_id, action: input.action, reason: input.reason.trim(), confirmed: true, confirmedAt: new Date(), actor, actorName: s.created_by_user_name };
  return readTransaction(async session => {
   let plan;
   if (input.action === 'CLASSIFY' && Array.isArray(input.items)) {
    const bulk = require('./apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
    const command = { ypokatasthma: input.ypokatasthma, period_start: input.period_start,
     period_end: input.period_end, final_classification: input.final_classification || 'REST_REPO', leave_category: input.leave_category || '', items: input.items, ...(input.correction === true ? {correction:true} : {}) };
    const preview = await require('./apasxoliseisWeeklyHrStage3BulkPreviewService').buildWeeklyHrStage3BulkPreview({
     command, requestScope: { team: s.team, company_kod: s.company_kod }, loadConcurrency: 1, prepareItems,
     loadAuthoritativeContext: item => loadStage3Context({ input: { ...item, ypokatasthma: input.ypokatasthma,
       period_start: input.period_start, period_end: input.period_end, final_classification: item.final_classification || command.final_classification, leave_category:item.final_classification ? item.leave_category : command.leave_category, ...(command.correction === true ? {correction:true} : {}) }, actorSession, session }) });
    if (!preview.can_apply || preview.items.some(item => item.outcome !== 'APPLY')) fail('STAGE3_BULK_VALIDATION_FAILED');
    const items = prepareItems ? command.items.map((item, index) => ({ ...item,
     expected_input_fingerprint: preview.items[index].expected_input_fingerprint,
     expected_stage3_version: preview.items[index].expected_stage3_version })) : command.items;
    const bulkCommand = { ...command, items, bulk_request_id: input.request_id, reason_or_notes: base.reason,
     expected_preview_fingerprint: preview.preview_fingerprint };
    const normalized = bulk.normalizeStage3BulkApplyCommand(bulkCommand), first = normalized.items[0];
    plan = { ...base, scope: { team: s.team, company_kod: s.company_kod, ypokatasthma: normalized.ypokatasthma },
     employeeId: first.employee_id, rowId: first.row_id, weekStart: first.week_start, weekEnd: first.week_end,
     dates: [...new Set(normalized.items.map(item => item.decision_date))], bulkItems: normalized.items,
     bulkCommand: normalized, ...(normalized.correction === true ? {correction:true} : {}), classification: normalized.final_classification, leaveCategory: normalized.leave_category, actionInputFingerprint: preview.preview_fingerprint,
     commandIdentity: bulk.bulkCommandIdentity(normalized, { team: s.team, company_kod: s.company_kod },
      { user_id: actor.id, user_name: base.actorName, role: actor.role }) };
   } else if (input.action === 'TRANSFER') {
    const result = await preflightWeeklyRepoTransferApply({ session: actorSession, payload: { decision_id: input.decision_id, request_id: input.request_id }, decisionModel: models.transferDecision, executionModel: models.transferExecution,
        ...(transferReconstruct ? { reconstruct: transferReconstruct } : {}) });
    if (result.idempotent) fail('EXECUTION_ACTION_ALREADY_EXISTS');
    const p = result.plan;
    plan = { ...base, scope: { team: s.team, company_kod: s.company_kod, ypokatasthma: p.decision.ypokatasthma }, employeeId: String(p.decision.employee_id), commandIdentity: p.command_identity,
     dates: [p.source.date, p.target.date], weekStart: p.decision.week_start, weekEnd: p.decision.week_end,
     actionBinding: { decisionId: String(p.decision._id), decisionFingerprint: p.decision.snapshot_fingerprint, sourceId: String(p.source.id), targetId: String(p.target.id) } };
   } else {
    // The existing loader resolves and authorizes these selectors afresh.
    const selectors = Object.fromEntries(['row_id','employee_id','decision_date','week_start','week_end','ypokatasthma','period_start','period_end'].filter(k => Object.hasOwn(input,k)).map(k => [k,input[k]]));
    const context = await loadStage3Context({ input: selectors, actorSession, session });
    const fingerprint = buildStage3InputFingerprint(context).fingerprint;
    if (fingerprint !== input.expected_input_fingerprint) fail('STAGE3_INPUT_CHANGED');
    plan = { ...base, scope: { team: context.scope.team, company_kod: context.scope.company_kod, ypokatasthma: context.scope.ypokatasthma }, employeeId: String(context.scope.employee_id), rowId: String(context.row._id), dates: [context.row.hmeromhnia], weekStart: context.scope.week_start, weekEnd: context.scope.week_end, actionInputFingerprint: fingerprint };
    if (input.action === 'UNDO') {
     const decision = await models.stage3Audit.findOne({ ...plan.scope, prodhlomena_oraria_id: context.row._id, action: 'STAGE3_DAILY_RESOLVED' }).sort({ performed_at: -1, _id: -1 }).session(session).lean();
     const audits = await models.dailyAudit.find({ ...plan.scope, prodhlomena_oraria_id: context.row._id }).session(session).lean();
     const undo = (input.restore_for_decision === true ? require('./apasxoliseisStage3RepoUndoService').planRestoreForDecision : planStage3RepoUndo)({ row: context.row, decision, audits });
     plan.actionBinding = { decisionId: String(decision._id), originalAuditId: undo.audit_id, sourceId: String(context.row._id), ...(input.restore_for_decision === true ? {restoreForDecision:true} : {}) };
     plan.commandIdentity = digest(['UNDO', plan.actionBinding, fingerprint, actor.id, base.reason]);
    } else plan.commandIdentity = stage3CommandIdentity({ context, fingerprint, finalClassification: 'REST_REPO', actor: { user_id: actor.id, user_name: base.actorName, role: actor.role }, reason: base.reason });
   }
   if (!await authorize({ plan, actorSession, session })) fail('NOT_AUTHORIZED');
   plan.periods = await affected({ ...plan, session }); assertActionPeriodsReady(plan.periods, plan.dates); normalize(plan); return plan;
  });
 }
 async function dailySnapshot(plan, periods, session) {
  const ranges = periods.map(p => { const w = dependencyWindow(p.scope.period_start); return { hmeromhnia: mongoose.trusted({ $gte: w.start || p.scope.period_start, $lte: p.scope.period_end }) }; });
  const rows = await models.daily.find({ ...plan.scope, $or: ranges }).session(session).lean();
  return rows.sort((a,b) => String(a._id).localeCompare(String(b._id)));
 }
 async function expectedChanges(envelope, rows, session) {
  const { plan } = envelope;
  if (plan.bulkItems) return plan.bulkItems.map(item => {
   const row = rows.find(row => String(row._id) === item.row_id);
   if (!row) fail('ACTION_CHANGES_UNVERIFIED');
   return { id: item.row_id, set: { ...planCanonicalDailyClassification({ row, classification: item.final_classification || plan.classification || 'REST_REPO', leave_category: item.final_classification ? item.leave_category : plan.leaveCategory || '' }),
    is_locked: true, locked_by: plan.actorName }, unset: [], lockTime: true };
  });
  if (plan.action === 'CLASSIFY') {
   const args = await writerBuilders.Classification(envelope), row = args.writerArguments.initialContext.row;
   return [{ id: String(row._id), set: { ...planCanonicalDailyClassification({ row, classification: 'REST_REPO' }), is_locked: true, locked_by: plan.actorName }, unset: [], lockTime: true }];
  }
  if (plan.action === 'UNDO') {
   const a = await query(models.dailyAudit, { _id: plan.actionBinding.originalAuditId, ...plan.scope }, session);
   if (!a) fail('ACTION_CHANGES_UNVERIFIED');
   const snapshot=(plan.actionBinding.restoreForDecision ? require('./apasxoliseisStage3RepoUndoService').restoreForDecisionSnapshot : require('./apasxoliseisStage3RepoUndoService').undoSnapshot)(a,{audits:await models.dailyAudit.find({...plan.scope,prodhlomena_oraria_id:plan.actionBinding.sourceId}).session(session).lean()});
   return [{ id: plan.actionBinding.sourceId, set: { ...snapshot.set, is_locked: false, locked_by: plan.actorName },
    unset: snapshot.unset.filter(k => !['is_locked','locked_by','locked_at'].includes(k)), lockTime: true }];
  }
  const args = await writerBuilders.Transfer(envelope), p = args.writerArguments.plan;
  return [p.source,p.target].map(r => { const row = rows.find(v => String(v._id) === String(r.id)); return {
   id: String(r.id), set: { ...r.after, ...(Number.isInteger(row?.__v) ? { __v: row.__v + 1 } : {}) }, unset: [] }; });
 }
 function exactChanges({ before, after }) {
  if (!Array.isArray(before.dailyRows) || !Array.isArray(after.dailyRows) || !Array.isArray(before.expectedChanges) ||
      before.dailyRows.length !== after.dailyRows.length) return false;
  for (const row of before.dailyRows) {
   const actual = after.dailyRows.find(r => String(r._id) === String(row._id));
   if (!actual) return false;
   const change = before.expectedChanges.find(c => c.id === String(row._id));
   if (!change) { if (!same(row, actual)) return false; continue; }
   const expected = { ...row, ...change.set };
   for (const k of change.unset) delete expected[k];
   if (change.lockTime) {
    if (!actual.locked_at || +new Date(actual.locked_at) < before.readAt || +new Date(actual.locked_at) > after.readAt) return false;
    expected.locked_at = actual.locked_at;
   }
   // Mongoose timestamps are generated by the existing writer in this interval.
   if (!same(row.updatedAt, actual.updatedAt)) {
    if (!actual.updatedAt || +new Date(actual.updatedAt) < before.readAt || +new Date(actual.updatedAt) > after.readAt) return false;
    expected.updatedAt = actual.updatedAt;
   }
   if (!same(expected, actual)) return false;
  }
  return before.expectedChanges.every(c => before.dailyRows.some(r => String(r._id) === c.id));
 }
 async function readBefore(envelope) {
  return readTransaction(async session => {
   const permissions = await authorize({ ...envelope, session });
   const periods = await affected({ ...envelope.plan, session });
   assertActionPeriodsReady(periods, envelope.plan.dates);
   const readAt = Date.now(), dailyRows = await dailySnapshot(envelope.plan, periods, session);
   const changes = await expectedChanges(envelope, dailyRows, session);
   return { readAt, dailyRows, expectedChanges: changes, permissions, actionAllowed: permissions, previewMatches: same(periods.map(snapshot), envelope.plan.periods.map(snapshot)), periods };
  });
 }
 async function readAfter(envelope) {
  return readTransaction(async session => {
   const permissions = await authorize({ ...envelope, session });
   const periods = await affected({ ...envelope.plan, session, diagnoseBaseline: !envelope.plan.bulkItems && envelope.plan.actionBinding?.restoreForDecision !== true });
   const record = await coordinatorDependencies.executionStore.read(envelope.executionToken._id, session);
   return { readAt: Date.now(), dailyRows: await dailySnapshot(envelope.plan, periods, session), permissions, actionSaved: record?.phase1 === 'COMMITTED', affectedPeriods: periods.map(p => ({ ...p, needsReassessment: p.reconstructed && (!p.current || !same(p.historicalFingerprints, p.fingerprints)) })) };
  });
 }
 async function assertExplainedChanges({ plan, before, after }) {
  // Aggregate hashes alone cannot distinguish a concurrent change to another row.
  // The existing action adapter must prove the exact changed rows and fields.
  if (!exactChanges({ before, after }) || (typeof verifyActionChanges === 'function' && await verifyActionChanges({ plan, before, after }) !== true)) fail('ACTION_CHANGES_UNVERIFIED');
  if (!same(before.periods.map(p => key(p.scope)), after.affectedPeriods.map(p => key(p.scope)))) fail('UNAPPROVED_AFFECTED_PERIOD');
  for (const p of after.affectedPeriods) {
   const old = before.periods.find(b => key(b.scope) === key(p.scope)), window = dependencyWindow(p.scope.period_start);
   if (p.version !== old.version || p.reconstructed !== old.reconstructed || !same(p.historicalFingerprints, old.historicalFingerprints) || p.fingerprints.holiday !== old.fingerprints.holiday) fail('UNEXPLAINED_DEPENDENCY_CHANGE');
   const natural = plan.dates.some(d => iso(d) >= iso(p.scope.period_start) && iso(d) <= iso(p.scope.period_end));
   const dependency = window.start && plan.dates.some(d => iso(d) >= iso(window.start) && iso(d) <= iso(window.end));
   if ((!natural && (p.fingerprints.source !== old.fingerprints.source || p.fingerprints.result !== old.fingerprints.result)) ||
       (!dependency && p.fingerprints.dependency !== old.fingerprints.dependency)) fail('UNEXPLAINED_DEPENDENCY_CHANGE');
  }
 }
 const adapters = { prepareApproval, readBefore, readAfter, assertExplainedChanges };
 for (const family of ['Classification','BulkClassification','Undo','Transfer']) adapters[`build${family}Arguments`] = async envelope => ({
  ...await writerBuilders[family](envelope), periodControlModel: models.period,
  fingerprintResolver: async args => compact(await fingerprintResolver(args)), authorize });
 return { ...adapters, authorize, affected, exactChanges, assertActionPeriodsReady, createCoordinator: () => createCrossPeriodRestReassessmentCoordinator({ ...coordinatorDependencies, ...adapters }) };
}
module.exports = { createCrossPeriodRestBusinessAdapters };
