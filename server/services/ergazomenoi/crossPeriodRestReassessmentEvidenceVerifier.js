'use strict';
const { isDeepStrictEqual: same } = require('node:util');
const { createHash } = require('node:crypto');
const { childRequestId } = require('./crossPeriodRestReassessmentCoordinator');
const { isVerifiedEvidenceRecord } = require('./crossPeriodRestReassessmentExecutionStore');
const { isHistoricalDependencyCurrent } = require('./apasxoliseisHistoricalPeriodReconstructionService');
const id = value => String(value ?? '');
const iso = value => value ? new Date(value).toISOString() : '';
const scopeMatches = (a, b) => ['team', 'company_kod', 'ypokatasthma'].every(k => a?.[k] === b?.[k]);
const fp = value => ({ source: value.source_fingerprint, dependency: value.dependency_fingerprint,
    holiday: value.holiday_dependency_fingerprint, result: value.result_fingerprint });
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Models are explicitly injected. This module never opens a connection or writes data.
function createCrossPeriodRestReassessmentEvidenceVerifier({ periodModel, lifecycleAuditModel,
    stage3AuditModel, stage3StateModel, employeeModel, dailyModel, dailyAuditModel, transferDecisionModel, transferExecutionModel, fingerprintResolver, readTransaction }) {
    const find = async (model, filter, session) => {
        if (!model) return null;
        return model.findOne(filter).session(session).lean();
    };
    async function verify({ record, evidence, session, final = false, replay = false }, reassessed = false, allowUnstartedPeriods = false, periodsVerified = false) {
        if (!session?.inTransaction?.()) {
            if (replay && typeof readTransaction === 'function')
                return readTransaction(s => verify({ record, session: s, final: true }));
            return false;
        }
        if (record?.evidence_storage_version === 2 && !isVerifiedEvidenceRecord(record)) return false;
        if (!record?.approval || !scopeMatches(record, record.approval.scope)) return false;
        if (record.request_id !== record.approval.requestId || record.approval_fingerprint !== digest(record.approval) ||
            record._id !== digest([record.team, record.company_kod, record.ypokatasthma, record.request_id])) return false;
        if (final) {
            if (record.phase1 !== 'COMMITTED' || !record.evidence.some(e => e.kind === 'PHASE1')) return false;
            for (const p of record.periods) {
                const e = record.evidence.find(e => e.periodKey === p.key && ['PERIOD', 'NOT_REQUIRED'].includes(e.kind));
                if (e?.kind === 'PERIOD') {
                    const chunks = record.evidence.filter(c => c.kind === 'CHUNK' && c.periodKey === p.key && c.calculationId === e.calculationId);
                    const names = chunks.map(c => c.chunkId);
                    if (new Set(names).size !== names.length || !names.includes('historical:complete') || !names.includes('ownership:release') ||
                        (names.some(n => n.startsWith('daily:')) && (!names.includes('pipeline:complete') || !names.includes('weekly:deviations')))) return false;
                    for (let i = 0; i < chunks.length; i++) {
                        const c = chunks[i];
                        if (c.parentId !== record._id || !Number.isSafeInteger(c.ownerEpoch) || c.ownerEpoch < 1 ||
                            !Number.isSafeInteger(c.fenceVersion) || c.fenceVersion < 1 || !/^[a-f0-9]{64}$/.test(c.planFingerprint || '') ||
                            (i && (c.fenceVersion < chunks[i - 1].fenceVersion || !same(c.before, chunks[i - 1].after)))) return false;
                    }
                }
                if (e?.kind === 'PERIOD' && !record.evidence.some(receipt => receipt.kind === 'CHUNK' &&
                    receipt.parentId === record._id && receipt.periodKey === p.key && receipt.calculationId === e.calculationId &&
                    receipt.chunkId === 'ownership:release' && same(receipt.after, e.after))) return false;
                if (!e || !await verify({ record, evidence: e, session })) return false;
            }
            // Revalidate the actual stored action, too; never trust phase1 alone.
            return verify({ record, evidence: record.evidence.find(e => e.kind === 'PHASE1'), session }, true, false, true);
        }
        if (!evidence || !Array.isArray(evidence.auditIds)) return false;
        const approval = record.approval;
        if (evidence.kind === 'PHASE1') {
            if (approval.action === 'CLASSIFY' && approval.bulkItems) {
                const bulk = require('./apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
                if (evidence.referenceId !== record.request_id || evidence.auditIds.length !== approval.bulkItems.length ||
                    new Set(evidence.auditIds).size !== evidence.auditIds.length ||
                    !same(evidence.before, { input: approval.actionInputFingerprint }) ||
                    !same(evidence.after, { command: record.command_identity })) return false;
                const audits = [];
                for (const auditId of evidence.auditIds) audits.push(await find(stage3AuditModel,
                    { _id: auditId, ...approval.scope }, session));
                for (const selected of approval.bulkItems) {
                    const classification = selected.final_classification || approval.classification || 'REST_REPO';
                    const category = selected.final_classification ? selected.leave_category : approval.leaveCategory;
                    const item = { ...selected, decision_date: selected.decision_date.slice(0,10),
                        week_start: selected.week_start.slice(0,10), week_end: selected.week_end.slice(0,10) };
                    const child = bulk.childRequestId(record.request_id, item);
                    const a = audits.find(a => a?.request_id === child);
                    if (!a || a.command_identity !== bulk.childCommandIdentity(record.command_identity, item) ||
                        a.action !== 'STAGE3_DAILY_RESOLVED' || a.final_classification !== classification ||
                        id(a.employee_id) !== selected.employee_id || id(a.prodhlomena_oraria_id) !== selected.row_id ||
                        id(a.performed_by_user_id) !== approval.actor.id || a.performed_by_user_role !== approval.actor.role ||
                        a.reason_or_notes !== approval.reason || iso(a.decision_date) !== selected.decision_date ||
                        iso(a.week_start) !== selected.week_start || iso(a.week_end) !== selected.week_end ||
                        !/^[a-f0-9]{64}$/.test(a.input_fingerprint || '')) return false;
                    const employee = await find(employeeModel, { _id: selected.employee_id, ...approval.scope }, session);
                    const row = await find(dailyModel, { _id: selected.row_id, ...approval.scope }, session);
                    const p = approval.periods.find(p => selected.decision_date >= p.start && selected.decision_date <= p.end);
                    if (!p || !employee || !row || row.kodikos !== employee.kodikos || iso(row.hmeromhnia) !== selected.decision_date ||
                        (classification === 'REST_REPO' ? row.repo_apologistika !== true || row.kathgoria_ergasias_apologistika !== 'ΑΝ' :
                        require('./apasxoliseisStage3FingerprintService').positiveClassification(row) !== classification) ||
                        (['LEAVE','SICKNESS'].includes(classification) && row.kathgoria_adeias_apologistika !== category)) return false;
                    const c = await find(periodModel, { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) }, session);
                    if (!c || c.status !== 'OPEN' || c.frozen_snapshot_id || !Number.isSafeInteger(a.period_write_fence_version) ||
                        a.period_write_fence_version < 1 || c.write_fence_version < a.period_write_fence_version) return false;
                }
                return true;
            }

            if (['UNDO', 'TRANSFER'].includes(approval.action)) {
                const b = approval.actionBinding;
                if (!b || evidence.referenceId !== record.request_id || evidence.auditIds.length !== 1 ||
                    !same(evidence.before, { binding: digest(b) }) || evidence.after?.command !== record.command_identity ||
                    !/^[a-f0-9]{64}$/.test(evidence.after?.post_action || '')) return false;
                const postAction = [];
                for (const p of approval.periods) {
                    let value;
                    if (reassessed) {
                        const first = record.evidence.find(e => e.kind === 'CHUNK' && e.periodKey === p.key);
                        const unchanged = record.evidence.find(e => e.kind === 'NOT_REQUIRED' && e.periodKey === p.key);
                        value = first?.before || unchanged?.after;
                        if (!value && allowUnstartedPeriods && record.periods.some(v => v.key === p.key && v.status === 'PENDING')) {
                            const scope = { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) };
                            const control = await find(periodModel, scope, session);
                            if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id ||
                                control.active_calculation_id || control.version !== p.version || typeof fingerprintResolver !== 'function') return false;
                            value = fp(await fingerprintResolver({ scope, session }));
                        }
                    } else {
                        if (typeof fingerprintResolver !== 'function') return false;
                        value = fp(await fingerprintResolver({ scope: { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) }, session }));
                    }
                    if (!value) return false;
                    postAction.push([p.key, Object.fromEntries(Object.entries(value).sort(([a],[b]) => a.localeCompare(b)))]);
                }
                if (b.restoreForDecision === true && evidence.postActionPeriods) {
                    const baseline=evidence.postActionPeriods;
                    if (!Array.isArray(baseline) || baseline.length!==approval.periods.length ||
                        digest(baseline)!==evidence.after.post_action) return false;
                    for (let index=0;index<approval.periods.length;index++) {
                        const p=approval.periods[index],initial=baseline[index];
                        if (!Array.isArray(initial) || initial[0]!==p.key) return false;
                        const actual=postAction[index][1];
                        if (same(actual,initial[1])) continue;
                        if (!reassessed || ['source','holiday','result'].some(k=>actual[k]!==initial[1][k])) return false;
                        // A preceding approved reconstruction may change the next
                        // month's dependency. Its durable completion and the live
                        // dependency must both prove this exact transition.
                        const window=require('./apasxoliseisHistoricalPeriodReconstructionService').dependencyWindow(new Date(p.start));
                        const predecessors=approval.periods.slice(0,index).filter(previous=>window.start &&
                            previous.end>=iso(window.start) && previous.start<=iso(window.end));
                        if (!predecessors.length) return false;
                        for (const previous of predecessors) {
                            const completed=record.evidence.find(e=>e.kind==='PERIOD' && e.periodKey===previous.key);
                            if (!completed || (!periodsVerified && !await verify({record,evidence:completed,session}))) return false;
                        }
                        // Final verification has just validated every period in this same
                        // read-only transaction. Reuse that proof, without another read.
                        const completedPeriod=periodsVerified && record.evidence.find(e=>e.kind==='PERIOD' && e.periodKey===p.key);
                        const live=completedPeriod ? completedPeriod.after : fp(await fingerprintResolver({scope:{...approval.scope,period_start:new Date(p.start),period_end:new Date(p.end)},session}));
                        if(actual.dependency!==live.dependency) return false;
                    }
                } else if (digest(postAction) !== evidence.after.post_action) return false;
                for (const p of approval.periods) {
                    const c = await find(periodModel, { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) }, session);
                    if (!c || c.status !== 'OPEN' || c.frozen_snapshot_id || !Number.isSafeInteger(c.write_fence_version) || c.write_fence_version < 2) return false;
                }
                const employee = await find(employeeModel, { _id: approval.employeeId, team: record.team, company_kod: record.company_kod }, session);
                if (!employee) return false;
                if (approval.action === 'UNDO') {
                    const decision = await find(stage3AuditModel, { _id: b.decisionId, ...approval.scope }, session);
                    const original = await find(dailyAuditModel, { _id: b.originalAuditId, ...approval.scope }, session);
                    const undo = await find(dailyAuditModel, { _id: evidence.auditIds[0], ...approval.scope }, session);
                    const row = await find(dailyModel, { _id: b.sourceId, ...approval.scope }, session);
                    if (!decision || !original || !undo || !row || row.kodikos !== employee.kodikos ||
                        id(decision.employee_id) !== approval.employeeId || id(decision.prodhlomena_oraria_id) !== b.sourceId ||
                        decision.action !== 'STAGE3_DAILY_RESOLVED' || !['REST_REPO','LEAVE','SICKNESS','ABSENCE','NON_WORK'].includes(decision.final_classification) ||
                        id(original.prodhlomena_oraria_id) !== b.sourceId || id(undo.prodhlomena_oraria_id) !== b.sourceId ||
                        original.reason !== decision.reason_or_notes || original.changedBy !== decision.performed_by_user_name ||
                        undo.reason !== (b.restoreForDecision === true ? `RESTORE FOR DECISION ${b.originalAuditId}: ${approval.reason}` : `RESTORE FROM AUDIT ${b.originalAuditId}`) || undo.changedBy !== approval.actorName ||
                        !approval.dates.includes(iso(row.hmeromhnia)) || iso(undo.hmeromhnia) !== iso(row.hmeromhnia) ||
                        row.is_locked !== false ||
                        (!reassessed && !Object.entries(undo.newValues || {}).every(([k,v]) => same(row[k], v)))) return false;
                    if (b.restoreForDecision === true) {
                        const service=require('./apasxoliseisStage3RepoUndoService');
                        const audits=await dailyAuditModel.find({...approval.scope,prodhlomena_oraria_id:b.sourceId}).session(session).lean();
                        const planned=service.planRestoreForDecision({row:{...undo.oldValues,_id:b.sourceId},decision,
                            audits:audits.filter(a=>id(a._id)!==id(undo._id) && +new Date(a.changedAt)<=+new Date(undo.changedAt))});
                        const snapshot=service.restoreForDecisionSnapshot(original);
                        return planned.audit_id===b.originalAuditId && undo.newValues?.is_locked===false &&
                            undo.newValues?.locked_by===approval.actorName &&
                            Object.entries(snapshot.set).every(([k,v])=>same(undo.newValues[k],v) && (reassessed || same(row[k],v))) &&
                            snapshot.unset.every(k=>!Object.hasOwn(undo.newValues,k) && (reassessed || !Object.hasOwn(row,k)));
                    }
                    const snapshot=require('./apasxoliseisStage3RepoUndoService').undoSnapshot(original,{audits:await dailyAuditModel.find({...approval.scope,prodhlomena_oraria_id:b.sourceId}).session(session).lean()});
                    const fields = [...new Set([...Object.keys(snapshot.set), ...Object.keys(original.newValues || {})])];
                    return fields.length > 0 && fields.every(k => same(undo.oldValues?.[k], original.newValues?.[k]) &&
                        (Object.hasOwn(snapshot.set, k) ? same(undo.newValues?.[k], snapshot.set[k]) && (reassessed || same(row[k], snapshot.set[k])) : !Object.hasOwn(undo.newValues || {},k) && (reassessed || !Object.hasOwn(row,k))));
                }
                const decision = await find(transferDecisionModel, { _id: b.decisionId, ...approval.scope }, session);
                const execution = await find(transferExecutionModel, { _id: evidence.auditIds[0], ...approval.scope, request_id: record.request_id }, session);
                if (!decision || !execution || decision.decision_status !== 'RECORDED' || execution.execution_status !== 'APPLIED' ||
                    id(execution.decision_id) !== b.decisionId || decision.snapshot_fingerprint !== b.decisionFingerprint ||
                    execution.decision_fingerprint !== b.decisionFingerprint || execution.command_identity !== record.command_identity ||
                    id(execution.employee_id) !== approval.employeeId || id(decision.employee_id) !== approval.employeeId ||
                    id(execution.created_by_user_id) !== approval.actor.id || execution.created_by_user_role !== approval.actor.role ||
                    iso(execution.week_start) !== approval.weekStart || iso(execution.week_end) !== approval.weekEnd) return false;
                for (const [side, rowId] of [['source', b.sourceId], ['target', b.targetId]]) {
                    const row = await find(dailyModel, { _id: rowId, ...approval.scope }, session);
                    const audit = await find(dailyAuditModel, { prodhlomena_oraria_id: rowId, ...approval.scope, changedAt: execution.applied_at }, session);
                    if (!row || !audit || row.kodikos !== employee.kodikos || !approval.dates.includes(iso(row.hmeromhnia)) ||
                        id(execution[`${side}_prodhlomena_oraria_id`]) !== rowId || id(decision[`${side}_prodhlomena_oraria_id`]) !== rowId ||
                        !same(audit.oldValues, execution.before_snapshot[side]) || !same(audit.newValues, execution.after_snapshot[side]) ||
                        !Object.entries(execution.after_snapshot[side]).every(([k,v]) => reassessed && !['repo_apologistika','kathgoria_ergasias_apologistika','apologistiko_biblio'].includes(k) || same(row[k],v))) return false;
                }
                return true;
            }
            // Other action families have different identity contracts. Fail closed.
            if (approval.action !== 'CLASSIFY' || evidence.referenceId !== record.request_id || evidence.auditIds.length !== 1) return false;
            const a = await find(stage3AuditModel, { _id: evidence.auditIds[0], team: record.team,
                company_kod: record.company_kod, request_id: record.request_id }, session);
            if (!a || !scopeMatches(a, record) || a.action !== 'STAGE3_DAILY_RESOLVED' ||
                a.final_classification !== 'REST_REPO' || a.command_identity !== record.command_identity ||
                id(a.employee_id) !== approval.employeeId || id(a.performed_by_user_id) !== approval.actor.id ||
                a.performed_by_user_role !== approval.actor.role || a.reason_or_notes !== approval.reason ||
                iso(a.week_start) !== approval.weekStart || iso(a.week_end) !== approval.weekEnd ||
                !approval.dates.includes(iso(a.decision_date)) ||
                !same(evidence.before, { input: a.input_fingerprint })) return false;
            if (a.new_completion_fingerprint === '') {
                if (evidence.weeklyCompletion !== 'OPEN' || a.after_stage?.status !== 'OPEN' ||
                    a.after_stage.completion_fingerprint !== '' || !same(evidence.after, { command: a.command_identity })) return false;
                const state = await find(stage3StateModel, { ...approval.scope, employee_id: approval.employeeId,
                    week_start: new Date(approval.weekStart), week_end: new Date(approval.weekEnd) }, session);
                if (!state || state.stage3?.status !== 'OPEN' || state.stage3.completion_fingerprint !== '' ||
                    !Number.isSafeInteger(a.stage_version) || a.stage_version < 1 || state.stage3.version !== a.stage_version) return false;
            } else if (evidence.weeklyCompletion || !/^[a-f0-9]{64}$/.test(a.new_completion_fingerprint || '') ||
                !same(evidence.after, { completion: a.new_completion_fingerprint })) return false;
            const p = approval.periods.find(p => iso(a.decision_date) >= p.start && iso(a.decision_date) <= p.end);
            if (!p || (approval.actionInputFingerprint || p.fingerprints.input) !== a.input_fingerprint) return false;
            const scope = { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) };
            const control = await find(periodModel, scope, session);
            if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id ||
                !Number.isSafeInteger(a.period_write_fence_version) || a.period_write_fence_version < 1 ||
                control.write_fence_version < a.period_write_fence_version) return false;
            const employee = await find(employeeModel, { _id: approval.employeeId, team: record.team,
                company_kod: record.company_kod }, session);
            const row = await find(dailyModel, { _id: a.prodhlomena_oraria_id, ...approval.scope }, session);
            return !!employee && !!row && row.kodikos === employee.kodikos && iso(row.hmeromhnia) === iso(a.decision_date) &&
                row.repo_apologistika === true && row.kathgoria_ergasias_apologistika === 'ΑΝ';
        }
        if (!['PERIOD', 'NOT_REQUIRED'].includes(evidence.kind) || typeof fingerprintResolver !== 'function') return false;
        const p = approval.periods.find(p => p.key === evidence.periodKey);
        if (!p) return false;
        const scope = { ...approval.scope, period_start: new Date(p.start), period_end: new Date(p.end) };
        const control = await find(periodModel, scope, session);
        if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id) return false;
        const actualRaw = await fingerprintResolver({ scope, session });
        const actual = fp(actualRaw);
        // The first NOT_REQUIRED is proved against the committed action and live
        // snapshots of periods that have not started. Final verification uses
        // only the persisted receipt/chunk witnesses and never this fallback.
        const verifyCommittedAction = async () => {
            const phase1 = record.evidence.find(e => e.kind === 'PHASE1');
            const creating = !record.evidence.some(e => e.kind === 'NOT_REQUIRED' && e.periodKey === p.key);
            return record.phase1 === 'COMMITTED' && !!phase1 &&
                await verify({ record, evidence: phase1, session }, true, creating);
        };
        if (evidence.kind === 'NOT_REQUIRED' && p.reconstructed === false) {
            // No historical calculation is claimed. Prove the approved baseline,
            // the actual post-action fingerprints and the independently stored action.
            const phase1 = record.evidence.find(e => e.kind === 'PHASE1');
            return !['COMPLETED', 'AUTHORIZED', 'RUNNING'].includes(control.historical_reconstruction_status) &&
                !control.active_calculation_id && control.version === p.version &&
                evidence.referenceId === record.request_id && evidence.auditIds.length === 0 &&
                Object.values(actual).every(v => /^[a-f0-9]{64}$/.test(v || '')) &&
                same(evidence.before, p.fingerprints) && same(evidence.after, actual) &&
                !!phase1 && await verifyCommittedAction();
        }
        if (control.historical_reconstruction_status !== 'COMPLETED') return false;
        const stored = { source: control.historical_source_fingerprint, dependency: control.historical_dependency_fingerprint,
            holiday: control.historical_holiday_dependency_fingerprint, result: control.historical_result_fingerprint };
        if (evidence.kind === 'NOT_REQUIRED' && p.historicalFingerprints) {
            // Business validity follows the existing dependency policy. Historical
            // results and the live approved baseline are separate witnesses.
            const phase1 = record.evidence.find(e => e.kind === 'PHASE1');
            return !control.active_calculation_id && control.version === p.version &&
                isHistoricalDependencyCurrent(control, actualRaw) && same(stored, p.historicalFingerprints) &&
                Object.values(actual).every(v => /^[a-f0-9]{64}$/.test(v || '')) &&
                evidence.referenceId === record.request_id && evidence.auditIds.length === 0 &&
                same(evidence.before, p.fingerprints) && same(evidence.after, actual) &&
                !!phase1 && await verifyCommittedAction();
        }
        if (Object.values(actual).some(v => !/^[a-f0-9]{64}$/.test(v || '')) || !same(actual, stored) || !same(actual, evidence.after)) return false;
        if (evidence.kind === 'NOT_REQUIRED') {
            // Prove unchanged approved baseline; no calculation is claimed.
            return same(p.fingerprints, actual) && same(evidence.before, actual) && evidence.auditIds.length === 0;
        }
        const child = childRequestId(record.request_id, scope);
        if (evidence.referenceId !== child || control.last_historical_reconstruction_request_id !== child ||
            evidence.auditIds.length !== 2 || new Set(evidence.auditIds.map(id)).size !== 2 ||
            !same(evidence.before, p.fingerprints) ||
            !Number.isSafeInteger(control.historical_reconstruction_version) || control.historical_reconstruction_version < 2 ||
            control.historical_reconstruction_pending_version !== 0 ||
            !Number.isSafeInteger(control.version) || control.version <= p.version ||
            !Number.isSafeInteger(control.write_fence_version) || control.write_fence_version < 1 ||
            (control.active_calculation_id ? control.active_calculation_id !== evidence.calculationId :
                control.last_successful_calculation_id !== evidence.calculationId)) return false;
        // The approved BEFORE digest must also have a persisted historical witness.
        // Completion flags and a matching request alone cannot establish that baseline.
        const baseline = await find(lifecycleAuditModel, { ...scope,
            event_type: 'HISTORICAL_RECONSTRUCTION_COMPLETE',
            'details.reconstruction_version': control.historical_reconstruction_version - 1,
            'details.source_fingerprint': evidence.before.source,
            'details.dependency_fingerprint': evidence.before.dependency,
            'details.holiday_dependency_fingerprint': evidence.before.holiday,
            'details.result_fingerprint': evidence.before.result }, session);
        if (!baseline || !scopeMatches(baseline, record) || iso(baseline.period_start) !== p.start ||
            iso(baseline.period_end) !== p.end || !same(fp(baseline.details || {}), evidence.before) ||
            !Number.isSafeInteger(baseline.details.reconstruction_version) || baseline.details.reconstruction_version < 1 ||
            baseline.details.reconstruction_version !== control.historical_reconstruction_version - 1 ||
            baseline.reference_id === child || evidence.auditIds.includes(id(baseline._id))) return false;
        const audits = [];
        for (const auditId of evidence.auditIds) audits.push(await find(lifecycleAuditModel, { _id: auditId, ...scope, reference_id: child }, session));
        const complete = audits.find(a => a?.event_type === 'HISTORICAL_RECONSTRUCTION_COMPLETE');
        const calculation = audits.find(a => a?.event_type === 'HISTORICAL_RECONSTRUCTION_CALCULATION');
        return !!complete && !!calculation && audits.every(a => scopeMatches(a, record) && a.reference_id === child &&
            id(a.actor_user_id) === approval.actor.id && a.actor_user_role === approval.actor.role && a.reason === approval.reason &&
            iso(a.period_start) === p.start && iso(a.period_end) === p.end &&
            a.details?.reconstruction_version === control.historical_reconstruction_version) &&
            calculation.details.calculation_id === evidence.calculationId && same(fp(complete.details), actual) &&
            (!control.active_calculation_id || control.active_calculation_id === evidence.calculationId);
    }
    // Missing/malformed records and failed/ambiguous reads never establish success.
    return async args => { try { return await verify(args); } catch { return false; } };
}
module.exports = { createCrossPeriodRestReassessmentEvidenceVerifier };
