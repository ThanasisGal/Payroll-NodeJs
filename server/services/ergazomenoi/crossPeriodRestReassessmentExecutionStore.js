'use strict';
const { createHash, randomUUID } = require('node:crypto');
const COLLECTION = 'Cross_Period_Rest_Reassessment_Executions';
const EVIDENCE_COLLECTION = 'Cross_Period_Rest_Reassessment_Evidence';
const EMPTY_HEAD = '0'.repeat(64);
const receiptHash = r => hash([r._id,r.parent_id,r.team,r.company_kod,r.ypokatasthma,r.period_key,r.sequence,r.previous_hash,r.owner_id,r.owner_epoch,r.parent_version,r.payload]);
const evidenceRecords = new WeakSet();
const isVerifiedEvidenceRecord = value => evidenceRecords.has(value);
const chunkRecorders = new WeakSet(); // Capability branding only; durable exclusion is MongoDB CAS.
const isChunkRecorder = value => value && chunkRecorders.has(value);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unknown = record => ({ outcome: 'COMMIT_UNKNOWN', actionSaved: record?.phase1 === 'COMMITTED' ? true : null,
    completedPeriods: (record?.periods || []).filter(p => p.status === 'COMPLETE').map(p => p.key),
    code: 'EXECUTION_REQUIRES_RECONCILIATION' });
function str(value, max = 200) {
    if (typeof value !== 'string' || !value.trim() || value.length > max) fail('INVALID_EXECUTION_APPROVAL');
    return value;
}
function date(value) {
    const d = new Date(value);
    if (!value || !Number.isFinite(d.getTime())) fail('INVALID_EXECUTION_APPROVAL');
    return d.toISOString();
}
function fingerprints(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_EXECUTION_FINGERPRINTS');
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length || entries.length > 12 || entries.some(([k, v]) =>
        !/^[a-z_]{1,60}$/.test(k) || !/^[a-f0-9]{64}$/.test(v))) fail('INVALID_EXECUTION_FINGERPRINTS');
    return Object.fromEntries(entries);
}
function normalize(plan) {
    const scope = Object.fromEntries(['team', 'company_kod', 'ypokatasthma'].map(k => [k, str(plan.scope?.[k])]));
    if (!['CLASSIFY', 'UNDO', 'TRANSFER'].includes(plan.action) || plan.confirmed !== true ||
        !/^[a-f0-9]{64}$/.test(plan.commandIdentity || '') || !Array.isArray(plan.periods) ||
        !plan.periods.length || plan.periods.length > 12 || !Array.isArray(plan.dates) ||
        !plan.dates.length || plan.dates.length > (plan.bulkItems ? 100 : 14)) fail('INVALID_EXECUTION_APPROVAL');
    const periods = plan.periods.map(p => {
        if (Object.keys(scope).some(k => p.scope?.[k] !== scope[k]) || !Number.isSafeInteger(p.version) || p.version < 0)
            fail('EXECUTION_SCOPE_CONFLICT');
        const start = date(p.scope.period_start), end = date(p.scope.period_end);
        if (start > end) fail('INVALID_EXECUTION_APPROVAL');
        return { key: JSON.stringify([start, end]), start, end, version: p.version, reconstructed: p.reconstructed !== false, fingerprints: fingerprints(p.fingerprints),
            ...(p.historicalFingerprints ? { historicalFingerprints: fingerprints(p.historicalFingerprints) } : {}) };
    }).sort((a, b) => a.key.localeCompare(b.key));
    if (new Set(periods.map(p => p.key)).size !== periods.length) fail('INVALID_EXECUTION_APPROVAL');
    const approval = { scope, requestId: str(plan.requestId, 100), employeeId: str(plan.employeeId),
        action: plan.action, reason: str(plan.reason, 2000), confirmed: true,
        actor: { id: str(plan.actor?.id), role: str(plan.actor?.role, 20), authorization: str(plan.actor?.authorization) },
        confirmedAt: date(plan.confirmedAt), weekStart: date(plan.weekStart), weekEnd: date(plan.weekEnd),
        dates: [...new Set(plan.dates.map(date))].sort(), periods };
    if (plan.bulkItems) {
        if (plan.action !== 'CLASSIFY' || !Array.isArray(plan.bulkItems) || !plan.bulkItems.length || plan.bulkItems.length > 100)
            fail('INVALID_EXECUTION_APPROVAL');
        if(plan.correction === true){if(plan.bulkItems.length!==1)fail('BULK_CORRECTION_FORBIDDEN');approval.correction=true;}
        approval.classification = plan.classification || 'REST_REPO';
        approval.leaveCategory = plan.leaveCategory || '';
        if (approval.classification !== 'MIXED' && !require('./apasxoliseisCanonicalDailyClassificationWriterService').ALLOWED.has(approval.classification)) fail('INVALID_EXECUTION_APPROVAL');
        if (['LEAVE', 'SICKNESS'].includes(approval.classification)) {
            if (!approval.leaveCategory.trim()) fail('INVALID_EXECUTION_APPROVAL');
            require('./apasxoliseisHrLeaveCategoryPolicyService').assertHrSelectableLeaveCategory(approval.leaveCategory);
        } else if (approval.leaveCategory) fail('INVALID_EXECUTION_APPROVAL');
        approval.bulkItems = plan.bulkItems.map(item => ({
            employee_id: str(item.employee_id), row_id: str(item.row_id),
            decision_date: date(item.decision_date), week_start: date(item.week_start), week_end: date(item.week_end),
            expected_input_fingerprint: str(item.expected_input_fingerprint),
            expected_stage3_version: item.expected_stage3_version,
            ...(item.final_classification ? {final_classification:item.final_classification,leave_category:item.leave_category} : {})
        })).sort((a,b) => a.row_id.localeCompare(b.row_id));
        for (const item of approval.bulkItems) {
            const classification = item.final_classification || approval.classification;
            const category = item.final_classification ? item.leave_category : approval.leaveCategory;
            if (!require('./apasxoliseisCanonicalDailyClassificationWriterService').ALLOWED.has(classification)) fail('INVALID_EXECUTION_APPROVAL');
            if (['LEAVE','SICKNESS'].includes(classification)) {
                if (!category?.trim()) fail('INVALID_EXECUTION_APPROVAL');
                require('./apasxoliseisHrLeaveCategoryPolicyService').assertHrSelectableLeaveCategory(category);
            } else if (category) fail('INVALID_EXECUTION_APPROVAL');
        }
        if (new Set(approval.bulkItems.map(item => item.row_id)).size !== approval.bulkItems.length ||
            approval.bulkItems.some(item => !/^[a-f0-9]{64}$/.test(item.expected_input_fingerprint) ||
                !Number.isSafeInteger(item.expected_stage3_version) || item.expected_stage3_version < 0 ||
                !approval.dates.includes(item.decision_date) || item.decision_date < item.week_start || item.decision_date > item.week_end))
            fail('INVALID_EXECUTION_APPROVAL');
    }
    // The weekly action digest and the period baseline describe different data.
    // Retain both in the immutable approval instead of overloading period fingerprints.
    if (plan.actionInputFingerprint !== undefined) {
        if (!/^[a-f0-9]{64}$/.test(plan.actionInputFingerprint)) fail('INVALID_EXECUTION_APPROVAL');
        approval.actionInputFingerprint = plan.actionInputFingerprint;
    }
    if (['UNDO', 'TRANSFER'].includes(plan.action)) {
        const b = plan.actionBinding;
        if (plan.action === 'UNDO') approval.actorName = str(plan.actorName);
        approval.actionBinding = Object.fromEntries((plan.action === 'UNDO' ?
            ['decisionId', 'originalAuditId', 'sourceId'] : ['decisionId', 'decisionFingerprint', 'sourceId', 'targetId']).map(k => [k, str(b?.[k])]));
        if (plan.action === 'UNDO' && b?.restoreForDecision === true) approval.actionBinding.restoreForDecision = true;
        if (plan.action === 'TRANSFER' && (b.sourceId === b.targetId || !/^[a-f0-9]{64}$/.test(b.decisionFingerprint))) fail('INVALID_EXECUTION_APPROVAL');
    }
    return { _id: hash([scope.team, scope.company_kod, scope.ypokatasthma, approval.requestId]),
        ...scope, request_id: approval.requestId, command_identity: plan.commandIdentity,
        approval_fingerprint: hash(approval), approval };
}
// No default model, database connection, activation, lease expiry or automatic takeover.
// loadApproval and verifyEvidence are trusted SERVER adapters, never request flags.
function createCrossPeriodRestReassessmentExecutionStore({ model, evidenceModel, loadApproval, verifyEvidence, verifyRecovery, enabled = false }) {
    if (!model || typeof loadApproval !== 'function' || typeof verifyEvidence !== 'function') fail('EXECUTION_ADAPTER_REQUIRED');
    async function ready() {
        if (!enabled) fail('EXECUTION_STORE_DISABLED');
        const db = model.db?.db;
        if (!db || model.collection?.name !== COLLECTION ||
            !(await db.listCollections({ name: COLLECTION }, { nameOnly: true }).toArray()).length)
            fail('EXECUTION_COLLECTION_NOT_PROVISIONED');
        // Never createCollection/init/syncIndexes; provisioning is a separate operation.
    }
    async function preflight({ plannedReceipts = 0 } = {}) {
        await ready();
        if (!evidenceModel || evidenceModel.db !== model.db || evidenceModel.collection.name !== EVIDENCE_COLLECTION ||
            !(await model.db.db.listCollections({name:EVIDENCE_COLLECTION},{nameOnly:true}).toArray()).length)
            fail('EXECUTION_EVIDENCE_COLLECTION_NOT_PROVISIONED');
        const indexes = await evidenceModel.collection.listIndexes().toArray();
        if (!indexes.some(i => i.unique === true && Object.keys(i.key).length === 2 && i.key.parent_id === 1 && i.key.sequence === 1))
            fail('EXECUTION_EVIDENCE_INDEX_NOT_PROVISIONED');
        if (!Number.isSafeInteger(plannedReceipts) || plannedReceipts < 0 || !Number.isSafeInteger(plannedReceipts*8192)) fail('EXECUTION_EVIDENCE_CAPACITY_INVALID');
        const session=await model.db.startSession();
        try {
            session.startTransaction();
            const id='preflight:'+randomUUID();
            const probe={_id:id,parent_id:id,team:'PREFLIGHT',company_kod:'PREFLIGHT',ypokatasthma:'PREFLIGHT',period_key:'PREFLIGHT',sequence:1,previous_hash:EMPTY_HEAD,owner_id:id,owner_epoch:1,parent_version:1,payload:{kind:'CAPABILITY_PROBE'}};
            probe.receipt_hash=receiptHash(probe);
            await evidenceModel.create([probe],{session});
            await model.findOneAndUpdate({_id:id},{$set:{updated_at:new Date()}},{session,upsert:false});
        } finally { if(session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
        return { storageVersion: 2, perReceiptBytes: 8192, plannedReceipts, estimatedPayloadBytes: plannedReceipts*8192 };
    }
    const readParent = async (_id, session) => {
        const q=model.findOne({_id}); return (session?q.session(session):q).lean();
    };
    const read = async (_id, session) => {
        const q = model.findOne({ _id });
        const r = await (session ? q.session(session) : q).lean();
        if (!r || r.evidence_storage_version !== 2) return r;
        if (!evidenceModel) fail('EXECUTION_EVIDENCE_ADAPTER_REQUIRED');
        const query = evidenceModel.find({ parent_id: _id }).sort({sequence:1});
        const receipts = await (session ? query.session(session) : query).lean();
        let head = EMPTY_HEAD;
        for (let i=0;i<receipts.length;i++) {
            const e=receipts[i];
            if (e.sequence !== i+1 || e.previous_hash !== head || receiptHash(e) !== e.receipt_hash ||
                ['team','company_kod','ypokatasthma'].some(k=>e[k]!==r[k]) || e.parent_id !== r._id ||
                !Number.isSafeInteger(e.parent_version) || e.parent_version > r.version ||
                !Number.isSafeInteger(e.owner_epoch) || e.owner_epoch > r.owner_epoch)
                fail('EXECUTION_EVIDENCE_CHAIN_INVALID');
            head=e.receipt_hash;
        }
        if (receipts.length !== r.evidence_count || head !== r.evidence_head) fail('EXECUTION_EVIDENCE_CHAIN_INVALID');
        const hydrated = {...r,evidence:receipts.map(e=>e.payload)};
        evidenceRecords.add(hydrated); return hydrated;
    };
    const token = r => ({ _id: r._id, owner_id: r.owner_id, owner_epoch: r.owner_epoch, version: r.version });
    async function claim(plan) {
        const doc = normalize(plan); await preflight();
        const now = new Date();
        try {
            const [r] = await model.create([{ ...doc, state: 'APPROVED_NOT_SAVED', phase1: 'NOT_SAVED',
                periods: doc.approval.periods.map(p => ({ key: p.key, status: 'PENDING' })),
                owner_id: randomUUID(), owner_epoch: 1, version: 1, evidence: [],
                evidence_storage_version: 2, evidence_count: 0, evidence_head: EMPTY_HEAD, result: null,
                created_at: now, updated_at: now }], { writeConcern: { w: 'majority' } });
            return { acquired: true, record: r.toObject ? r.toObject() : r, token: token(r) };
        } catch (error) {
            // Includes ambiguous insert acknowledgement: only read; never retry the callback.
            const existing = await read(doc._id);
            if (existing && (existing.approval_fingerprint !== doc.approval_fingerprint ||
                existing.command_identity !== doc.command_identity)) fail('EXECUTION_IDENTITY_CONFLICT');
            if (!existing && error.code !== 11000) throw error;
            return { acquired: false, record: existing, uncertain: !existing };
        }
    }
    async function change(t, states, set, session, evidence) {
        await ready();
        const current = await readParent(t._id, session);
        if (!current || current.owner_id !== t.owner_id || current.owner_epoch !== t.owner_epoch ||
            current.version !== t.version) fail('EXECUTION_OWNERSHIP_LOST');
        if (!states.includes(current.state)) fail('EXECUTION_TRANSITION_REJECTED');
        const update = { $set: { ...set, updated_at: new Date() }, $inc: { version: 1 } };
        if (evidence) {
            if (current.evidence_storage_version === 2) {
                if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
                if (Buffer.byteLength(JSON.stringify(evidence),'utf8') > 8192) fail('EXECUTION_EVIDENCE_LIMIT');
                const sequence = current.evidence_count + 1;
                const identity = hash([evidence.kind,evidence.periodKey || 'ACTION',evidence.calculationId || '',evidence.chunkId || evidence.referenceId]);
                const receipt = { _id:hash([current._id,identity]),parent_id:current._id,
                    team:current.team,company_kod:current.company_kod,ypokatasthma:current.ypokatasthma,
                    period_key:evidence.periodKey || 'ACTION',sequence,previous_hash:current.evidence_head,
                    owner_id:t.owner_id,owner_epoch:t.owner_epoch,parent_version:t.version+1,payload:evidence };
                receipt.receipt_hash=receiptHash(receipt);
                await evidenceModel.create([receipt],{session});
                update.$inc.evidence_count=1; update.$set.evidence_head=receipt.receipt_hash;
            } else {
                if (current.evidence.length >= 128 || Buffer.byteLength(JSON.stringify([...current.evidence, evidence]), 'utf8') > 120000)
                    fail('EXECUTION_EVIDENCE_LIMIT');
                update.$push = { evidence };
            }
        }
        const r = await model.findOneAndUpdate({ ...t, state: current.state }, update,
            { new: true, session, runValidators: true, ...(session ? {} : { writeConcern: { w: 'majority' } }) });
        if (!r) fail('EXECUTION_OWNERSHIP_LOST');
        return token(r);
    }
    async function proof(t, kind, value, session) {
        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
        if (!value || JSON.stringify(value).length > 8192 || !Array.isArray(value.auditIds) ||
            (kind !== 'NOT_REQUIRED' && !value.auditIds.length) || value.auditIds.length > (kind === 'PHASE1' ? 100 : 16) || value.auditIds.some(id => typeof id !== 'string' || id.length > 100))
            fail('EXECUTION_EVIDENCE_REQUIRED');
        const record = await read(t._id, session);
        const evidence = { kind, auditIds: value.auditIds.map(id => str(id, 100)),
            before: fingerprints(value.before), after: fingerprints(value.after),
            referenceId: str(value.referenceId), ...(['PERIOD', 'NOT_REQUIRED'].includes(kind) ? { periodKey: str(value.periodKey) } : {}),
            ...(kind === 'PERIOD' ? { calculationId: str(value.calculationId) } : {}),
            ...(kind === 'PHASE1' && record.approval.actionBinding?.restoreForDecision === true ? {postActionPeriods:value.postActionPeriods} : {}),
            ...(kind === 'PHASE1' && record.approval.action === 'CLASSIFY' && value.weeklyCompletion === 'OPEN' ? { weeklyCompletion: 'OPEN' } : {}), at: new Date() };
        if (await verifyEvidence({ record, evidence, session }) !== true) fail('EXECUTION_EVIDENCE_UNVERIFIED');
        return evidence;
    }
    async function commitPhase1(t, value, session) {
        const evidence = await proof(t, 'PHASE1', value, session);
        return change(t, ['APPROVED_NOT_SAVED'], { state: 'PHASE1_COMMITTED', phase1: 'COMMITTED' }, session, evidence);
    }
    async function applyClassification({ plan, executionToken, actorSession, writerArguments,
        periodControlModel, fingerprintResolver, authorize }) {
        const approved = normalize(plan);
        const writer = require('./apasxoliseisWeeklyHrWorkflowStage3ResolutionService');
        const initial = writerArguments?.initialContext;
        const role = require('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole(actorSession);
        if (plan.action !== 'CLASSIFY' || !initial || typeof authorize !== 'function' ||
            typeof fingerprintResolver !== 'function' || !periodControlModel ||
            executionToken?._id !== approved._id || String(actorSession.userId) !== plan.actor.id || role !== plan.actor.role ||
            actorSession.userTeam !== plan.scope.team || actorSession.companyInUse !== plan.scope.company_kod ||
            String(initial.scope.employee_id) !== plan.employeeId ||
            ['team', 'company_kod', 'ypokatasthma'].some(k => initial.scope[k] !== plan.scope[k]) ||
            !plan.dates.map(date).includes(date(initial.row.hmeromhnia))) fail('EXECUTION_CLASSIFICATION_SCOPE_MISMATCH');
        if (await authorize({ plan, actorSession }) !== true) fail('NOT_AUTHORIZED');
        const actor = { user_id: actorSession.userId, user_name: actorSession.userName || actorSession.username, role };
        const input = require('./apasxoliseisStage3FingerprintService').buildStage3InputFingerprint(initial).fingerprint;
        if (input !== plan.actionInputFingerprint || writer.stage3CommandIdentity({ context: initial, fingerprint: input,
            finalClassification: 'REST_REPO', actor: { ...actor, user_id: actorSession.userId }, reason: plan.reason }) !== plan.commandIdentity)
            fail('EXECUTION_IDENTITY_CONFLICT');
        const hook = {
            async begin(session) {
                if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
                const current = await read(approved._id, session);
                if (!current || current.approval_fingerprint !== approved.approval_fingerprint ||
                    current.command_identity !== approved.command_identity) fail('EXECUTION_IDENTITY_CONFLICT');
                if (await authorize({ plan, actorSession, session }) !== true) fail('NOT_AUTHORIZED');
                const next = await fence(executionToken, session);
                let target;
                for (const p of [...plan.periods].sort((a, b) => date(a.scope.period_start).localeCompare(date(b.scope.period_start)))) {
                    let control = await periodControlModel.findOne(p.scope).session(session).lean();
                    if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id || control.active_calculation_id ||
                        control.version !== p.version || !Number.isSafeInteger(control.write_fence_version) || control.write_fence_version < 1)
                        fail('PERIOD_PROTECTED');
                    control = await periodControlModel.findOneAndUpdate({ ...p.scope, status: 'OPEN', version: p.version,
                        write_fence_version: control.write_fence_version, active_calculation_id: control.active_calculation_id || '' },
                        { $inc: { write_fence_version: 1 } }, { new: true, session });
                    if (!control) fail('PERIOD_PROTECTED');
                    if (JSON.stringify(fingerprints(await fingerprintResolver({ scope: p.scope, session }))) !==
                        JSON.stringify(fingerprints(p.fingerprints))) fail('PRECONDITIONS_CHANGED');
                    if (date(initial.row.hmeromhnia) >= date(p.scope.period_start) && date(initial.row.hmeromhnia) <= date(p.scope.period_end)) target = control;
                }
                // Include stored reconstructed dependencies outside the action month.
                const dependencies = await periodControlModel.find({ team: approved.team, company_kod: approved.company_kod, ypokatasthma: approved.ypokatasthma,
                    historical_reconstruction_status: 'COMPLETED' }).session(session).lean();
                for (const dependency of dependencies) {
                    if (!dependency.historical_dependency_window_start || !dependency.historical_dependency_window_end) continue;
                    if (date(initial.row.hmeromhnia) >= date(dependency.historical_dependency_window_start) &&
                        date(initial.row.hmeromhnia) <= date(dependency.historical_dependency_window_end) &&
                        !plan.periods.some(p => date(p.scope.period_start) === date(dependency.period_start) && date(p.scope.period_end) === date(dependency.period_end)))
                        fail('UNAPPROVED_AFFECTED_PERIOD');
                }
                if (!target) fail('EXECUTION_CLASSIFICATION_SCOPE_MISMATCH');
                return { token: next, session, period_control_version: target.version, period_write_fence_version: target.write_fence_version };
            },
            async committed(binding, session, audit) {
                if (binding.session !== session || !audit?._id) fail('EXECUTION_SESSION_MISMATCH');
                await commitPhase1(binding.token, { auditIds: [String(audit._id)], referenceId: plan.requestId,
                    before: { input: audit.input_fingerprint },
                    ...(audit.new_completion_fingerprint === '' && audit.after_stage?.status === 'OPEN'
                        ? { weeklyCompletion: 'OPEN', after: { command: audit.command_identity } }
                        : { after: { completion: audit.new_completion_fingerprint } }) }, session);
            }
        };
        const result = await writer.resolveWeeklyHrStage3Day({ ...writerArguments, final_classification: 'REST_REPO',
            reason_or_notes: plan.reason, request_id: plan.requestId, command_identity: plan.commandIdentity, actor, phase1Execution: hook });
        return { ...result, saved: result.resolved === true };
    }
    async function applyBulkClassification({ plan, executionToken, actorSession, bulkArguments,
        periodControlModel, fingerprintResolver, authorize }) {
        const approved = normalize(plan), bulk = require('./apasxoliseisWeeklyHrWorkflowStage3BulkApplyService');
        const command = bulk.normalizeStage3BulkApplyCommand(bulkArguments.command);
        const actor = { user_id: actorSession.userId, user_name: actorSession.userName || actorSession.username,
            role: require('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole(actorSession) };
        if (!approved.approval.bulkItems || executionToken?._id !== approved._id ||
            actorSession.userTeam !== plan.scope.team || actorSession.companyInUse !== plan.scope.company_kod ||
            String(actor.user_id) !== plan.actor.id || actor.role !== plan.actor.role ||
            command.final_classification !== approved.approval.classification || command.leave_category !== approved.approval.leaveCategory || command.bulk_request_id !== plan.requestId ||
            command.reason_or_notes !== plan.reason || command.expected_preview_fingerprint !== plan.actionInputFingerprint ||
            bulk.bulkCommandIdentity(command, plan.scope, actor) !== plan.commandIdentity)
            fail('EXECUTION_IDENTITY_CONFLICT');
        const selected = normalize({ ...plan, bulkItems: command.items }).approval.bulkItems;
        if (JSON.stringify(selected) !== JSON.stringify(approved.approval.bulkItems)) fail('EXECUTION_IDENTITY_CONFLICT');
        const result = await bulk.applyWeeklyHrStage3Bulk({ ...bulkArguments, actor, requestScope: plan.scope,
            batchExecution: {
                async begin({ session, contexts }) {
                    const current = await read(approved._id, session);
                    if (!current || current.approval_fingerprint !== approved.approval_fingerprint) fail('EXECUTION_IDENTITY_CONFLICT');
                    for (const employeeId of new Set(selected.map(item => item.employee_id)))
                        if (await authorize({ plan: { ...plan, employeeId }, actorSession, session }) !== true) fail('NOT_AUTHORIZED');
                    const next = await fence(executionToken, session), controls = [];
                    for (const p of [...plan.periods].sort((a,b) => date(a.scope.period_start).localeCompare(date(b.scope.period_start)))) {
                        const c = await periodControlModel.findOne(p.scope).session(session).lean();
                        if (!c || c.status !== 'OPEN' || c.frozen_snapshot_id || c.active_calculation_id || c.version !== p.version)
                            fail('PERIOD_PROTECTED');
                        const updated = await periodControlModel.findOneAndUpdate({ ...p.scope, status: 'OPEN', version: p.version,
                            active_calculation_id: c.active_calculation_id || '', write_fence_version: c.write_fence_version },
                            { $inc: { write_fence_version: 1 } }, { new: true, session });
                        if (!updated || JSON.stringify(fingerprints(await fingerprintResolver({ scope: p.scope, session }))) !==
                            JSON.stringify(fingerprints(p.fingerprints))) fail('PRECONDITIONS_CHANGED');
                        controls.push({ ...p.scope, version: updated.version, write_fence_version: updated.write_fence_version });
                    }
                    const dependencies = await periodControlModel.find({ ...plan.scope, historical_reconstruction_status: 'COMPLETED' }).session(session).lean();
                    const window = require('./apasxoliseisHistoricalPeriodReconstructionService').dependencyWindow;
                    for (const c of dependencies) {
                        const w = window(c.period_start);
                        if (plan.dates.some(d => date(d) >= date(c.period_start) && date(d) <= date(c.period_end) ||
                            w.start && date(d) >= date(w.start) && date(d) <= date(w.end)) &&
                            !controls.some(p => date(p.period_start) === date(c.period_start) && date(p.period_end) === date(c.period_end)))
                            fail('UNAPPROVED_AFFECTED_PERIOD');
                    }
                    const envelopes = new Map();
                    for (const item of selected) {
                        const c = controls.find(p => item.decision_date >= date(p.period_start) && item.decision_date <= date(p.period_end));
                        const context = contexts.get(item.row_id);
                        if (!c || String(context?.scope.employee_id) !== item.employee_id) fail('EXECUTION_IDENTITY_CONFLICT');
                        envelopes.set(item.row_id, { period_control_version: c.version, period_write_fence_version: c.write_fence_version });
                    }
                    return { token: next, session, envelopes };
                },
                async committed({ binding, session, audits }) {
                    if (binding.session !== session || audits.length !== selected.length) fail('EXECUTION_SESSION_MISMATCH');
                    await commitPhase1(binding.token, { auditIds: audits.map(a => String(a._id)), referenceId: plan.requestId,
                        before: { input: plan.actionInputFingerprint }, after: { command: plan.commandIdentity } }, session);
                }
            } });
        return { ...result, saved: result.applied_count === selected.length };
    }
    async function applyLinkedAction({ plan, executionToken, actorSession, writerArguments,
        periodControlModel, fingerprintResolver, authorize }) {
        const approved = normalize(plan);
        const role = require('./apasxoliseisCriticalActionAuthorizationService').assertCriticalEmploymentDecisionRole(actorSession);
        if (!['UNDO', 'TRANSFER'].includes(plan.action) || !writerArguments || !periodControlModel ||
            typeof fingerprintResolver !== 'function' || typeof authorize !== 'function' ||
            executionToken?._id !== approved._id || String(actorSession.userId) !== plan.actor.id || role !== plan.actor.role ||
            actorSession.userTeam !== plan.scope.team || actorSession.companyInUse !== plan.scope.company_kod)
            fail('EXECUTION_IDENTITY_CONFLICT');
        const hook = {
            async begin(session) {
                const current = await read(approved._id, session);
                if (!current || current.approval_fingerprint !== approved.approval_fingerprint ||
                    current.command_identity !== plan.commandIdentity) fail('EXECUTION_IDENTITY_CONFLICT');
                if (await authorize({ plan, actorSession, session }) !== true) fail('NOT_AUTHORIZED');
                const next = await fence(executionToken, session);
                for (const p of plan.periods) {
                    const c = await periodControlModel.findOne(p.scope).session(session).lean();
                    if (!c || c.status !== 'OPEN' || c.frozen_snapshot_id || c.active_calculation_id || c.version !== p.version ||
                        !Number.isSafeInteger(c.write_fence_version) || c.write_fence_version < 1) fail('PERIOD_PROTECTED');
                    if (!await periodControlModel.findOneAndUpdate({ ...p.scope, status: 'OPEN', version: p.version,
                        write_fence_version: c.write_fence_version, active_calculation_id: c.active_calculation_id || '' },
                        { $inc: { write_fence_version: 1 } }, { new: true, session })) fail('PERIOD_PROTECTED');
                    if (JSON.stringify(fingerprints(await fingerprintResolver({ scope: p.scope, session }))) !==
                        JSON.stringify(fingerprints(p.fingerprints))) fail('PRECONDITIONS_CHANGED');
                }
                const dependencies = await periodControlModel.find({ ...approved.approval.scope,
                    historical_reconstruction_status: 'COMPLETED' }).session(session).lean();
                for (const c of dependencies) if (c.historical_dependency_window_start && c.historical_dependency_window_end &&
                    plan.dates.some(d => date(d) >= date(c.historical_dependency_window_start) && date(d) <= date(c.historical_dependency_window_end)) &&
                    !plan.periods.some(p => date(p.scope.period_start) === date(c.period_start) && date(p.scope.period_end) === date(c.period_end)))
                    fail('UNAPPROVED_AFFECTED_PERIOD');
                return { token: next, session };
            },
            async committed(binding, session, value) {
                if (binding.session !== session || !value?._id) fail('EXECUTION_SESSION_MISMATCH');
                const postActionPeriods=[];
                for (const p of approved.approval.periods) postActionPeriods.push([p.key, fingerprints(await fingerprintResolver({
                    scope:{...plan.scope,period_start:new Date(p.start),period_end:new Date(p.end)},session}))]);
                await commitPhase1(binding.token, { referenceId: plan.requestId, auditIds: [String(value._id)],
                    ...(approved.approval.actionBinding.restoreForDecision === true ? {postActionPeriods} : {}),
                    before: { binding: hash(approved.approval.actionBinding) }, after: { command: plan.commandIdentity,
                        post_action: hash(postActionPeriods) } }, session);
            }
        };
        if (plan.action === 'TRANSFER') {
            const p = writerArguments.plan, b = approved.approval.actionBinding;
            if (!p || p.request_id !== plan.requestId || p.command_identity !== plan.commandIdentity ||
                String(p.decision._id) !== b.decisionId || String(p.source.id) !== b.sourceId || String(p.target.id) !== b.targetId ||
                String(p.decision.employee_id) !== plan.employeeId || p.decision.snapshot_fingerprint !== b.decisionFingerprint ||
                p.actor.id !== plan.actor.id || p.actor.role !== plan.actor.role ||
                p.scope.team !== plan.scope.team || p.scope.company_kod !== plan.scope.company_kod || p.decision.ypokatasthma !== plan.scope.ypokatasthma ||
                !plan.dates.map(date).includes(date(p.source.date)) || !plan.dates.map(date).includes(date(p.target.date))) fail('EXECUTION_IDENTITY_CONFLICT');
            const result = await require('./apasxoliseisWeeklyRepoTransferAtomicWriterService').writeWeeklyRepoTransferAtomically({
                ...writerArguments, preloadedRowsById: null, phase1Execution: hook,
                transactionRunner: async ({ session, work }) => session.withTransaction(async () => {
                    const binding = await hook.begin(session);
                    const result = await work(); await hook.committed(binding, session, result); return result;
                }) });
            return { saved: result?.execution_status === 'APPLIED' };
        }
        const b = approved.approval.actionBinding, a = writerArguments;
        if (String(a.id) !== b.sourceId || String(a.auditId) !== b.originalAuditId || !a.req?.repoUndo ||
            a.sessionTeam !== plan.scope.team || a.companyId !== plan.scope.company_kod ||
            a.oldRecord?.ypokatasthma !== plan.scope.ypokatasthma || !plan.dates.map(date).includes(date(a.oldRecord?.hmeromhnia)) ||
            typeof a.transactionRunner !== 'function') fail('EXECUTION_IDENTITY_CONFLICT');
        await a.transactionRunner(async ({ session }) => require('./apasxoliseisReviewRestoreWriter').writeReviewRestore({
            ...a, session, phase1Execution: hook }));
        return { saved: true };
    }
    async function beginPeriod(t, periodKey, session) {
        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
        const r = await read(t._id, session), p = r?.periods.find(p => p.key === periodKey);
        if (!p || p.status !== 'PENDING') fail('EXECUTION_TRANSITION_REJECTED');
        return change(t, ['PHASE1_COMMITTED', 'PARTIAL'], { state: 'PHASE2_RUNNING',
            periods: r.periods.map(p => p.key === periodKey ? { ...p, status: 'RUNNING' } : p) }, session);
    }
    async function completePeriod(t, value, session) {
        const evidence = await proof(t, 'PERIOD', value, session), r = await readParent(t._id, session);
        if (!r?.periods.some(p => p.key === evidence.periodKey && p.status === 'RUNNING')) fail('EXECUTION_TRANSITION_REJECTED');
        return change(t, ['PHASE2_RUNNING'], { state: 'PARTIAL', periods: r.periods.map(p =>
            p.key === evidence.periodKey ? { ...p, status: 'COMPLETE' } : p) }, session, evidence);
    }
    async function fence(t, session) {
        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
        return change(t, ['APPROVED_NOT_SAVED', 'PHASE1_COMMITTED', 'PHASE2_RUNNING', 'PARTIAL'], {}, session);
    }
    async function noReassessment(t, value, session) {
        const evidence = await proof(t, 'NOT_REQUIRED', value, session), r = await readParent(t._id, session);
        if (!r?.periods.some(p => p.key === evidence.periodKey && p.status === 'PENDING')) fail('EXECUTION_TRANSITION_REJECTED');
        return change(t, ['PHASE1_COMMITTED', 'PARTIAL'], { state: 'PARTIAL', periods: r.periods.map(p =>
            p.key === evidence.periodKey ? { ...p, status: 'NOT_REQUIRED' } : p) }, session, evidence);
    }
    // Must run inside the SAME transaction as the business writer. The callback
    // receives that exact session; its caller must not substitute another one.
    async function withBusinessWrite(t, { session, businessSession, periodFence, work }) {
        if (session !== businessSession || !session?.inTransaction?.()) fail('EXECUTION_SESSION_MISMATCH');
        if (typeof periodFence !== 'function' || typeof work !== 'function') fail('EXECUTION_WRITE_GUARD_REQUIRED');
        const next = await fence(t, session);
        await periodFence({ session });
        const result = await work({ session, token: next });
        if (!session.inTransaction()) fail('EXECUTION_SESSION_MISMATCH');
        return { token: next, result };
    }
    // Only the never-started case is provable from this journal alone. No writer
    // may run unless it first fences, which increments version in its transaction.
    async function failBeforeWrite(t, code, session) {
        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
        const r = await read(t._id, session);
        if (r?.version !== 1 || r.phase1 !== 'NOT_SAVED' || r.evidence.length ||
            r.periods.some(p => p.status !== 'PENDING')) fail('EXECUTION_FAILURE_UNPROVEN');
        return change(t, ['APPROVED_NOT_SAVED'], { state: 'FAILED', failure_code: str(code, 100),
            result: { outcome: 'NOT_SAVED', actionSaved: false } }, session);
    }
    async function createChunkRecorder({ token: initial, scope, calculationId, periodControlModel, fingerprintResolver, lifecycleAuditModel }) {
        const periodKey = JSON.stringify([date(scope.period_start), date(scope.period_end)]);
        const record = await read(initial._id);
        if (!record || record.phase1 !== 'COMMITTED' || !record.periods.some(p => p.key === periodKey && ['RUNNING', 'COMPLETE'].includes(p.status)) ||
            ['team', 'company_kod', 'ypokatasthma'].some(k => record[k] !== scope[k]) ||
            typeof fingerprintResolver !== 'function' || !periodControlModel || !calculationId) fail('EXECUTION_CHUNK_CONTEXT_INVALID');
        const requestId = require('./crossPeriodRestReassessmentCoordinator').childRequestId(record.request_id, scope);
        let currentToken = { ...initial }, stopped = false, businessWriteAttempted = false;
        const ownTransaction = async work => {
            const session = await model.db.startSession();
            try { let output; await session.withTransaction(async () => { output = await work({ session }); }); return output; }
            finally { await session.endSession(); }
        };
        const recorder = {
            calculationId,
            assertCompletionReady() {
                if (!lifecycleAuditModel) fail('EXECUTION_COMPLETION_AUDIT_MODEL_REQUIRED');
            },
            async completionRunner(work, runTransaction) {
                recorder.assertCompletionReady();
                if (typeof runTransaction !== 'function') fail('EXECUTION_TRANSACTION_REQUIRED');
                await recorder.ensureBudget(4);
                return recorder.run({ chunkId: 'pipeline:complete', calculationId, terminal: 'completion',
                    planFingerprint: hash([initial._id, periodKey, calculationId, requestId, 'completion']),
                    runTransaction, work: ({ session }) => work(session) });
            },
            async historicalRunner(work) {
                if (!lifecycleAuditModel) fail('EXECUTION_COMPLETION_AUDIT_MODEL_REQUIRED');
                await recorder.ensureBudget(3);
                return recorder.run({ chunkId: 'historical:complete', calculationId, terminal: 'historical',
                    planFingerprint: hash([initial._id, periodKey, calculationId, requestId, 'historical']),
                    runTransaction: ownTransaction, work: ({ session }) => work(session) });
            },
            async releaseRunner(work) {
                return recorder.run({ chunkId: 'ownership:release', calculationId, terminal: 'release',
                    planFingerprint: hash([initial._id, periodKey, calculationId, requestId, 'release']),
                    runTransaction: ownTransaction, work: ({ session }) => work(session) });
            },
            async recover() {
                // A new coherent read AFTER the write transaction resolves lost responses.
                // It never invokes a business callback or changes stored state.
                return ownTransaction(async ({ session }) => {
                    const r = await read(initial._id, session);
                    if (!r || r.approval_fingerprint !== record.approval_fingerprint ||
                        ['team', 'company_kod', 'ypokatasthma'].some(k => r[k] !== scope[k])) fail('EXECUTION_CHUNK_CONTEXT_INVALID');
                    const chunks = r.evidence.filter(e => e.kind === 'CHUNK' && e.parentId === r._id &&
                        e.periodKey === periodKey && e.calculationId === calculationId);
                    const period = r.evidence.find(e => e.kind === 'PERIOD' && e.periodKey === periodKey && e.calculationId === calculationId);
                    const released = chunks.some(e => e.chunkId === 'ownership:release');
                    // Final verification already validates this PERIOD and the full chain.
                    // Reuse its verdict only inside this read-only transaction.
                    const complete = !!period && released && r.state === 'COMPLETE' &&
                        await verifyEvidence({ record: r, final: true, session }) === true;
                    const verified = complete || (!!period && released &&
                        await verifyEvidence({ record: r, evidence: period, session }) === true);
                    const control = await periodControlModel.findOne(scope).session(session).lean();
                    return { executionId: r._id, actionSaved: r.phase1 === 'COMMITTED',
                        state: complete ? 'COMPLETE' : ['COMPLETE', 'COMMIT_UNKNOWN'].includes(r.state) ? 'COMMIT_UNKNOWN' :
                            verified ? 'PERIOD_COMPLETE' : chunks.length ? 'PARTIAL_COMMITTED' :
                                control?.active_calculation_id === calculationId ? 'IN_PROGRESS' : 'NOT_STARTED',
                        committedChunks: chunks.map(e => e.chunkId), periodVerified: verified };
                });
            },
            async progress() {
                const r = await read(initial._id);
                if (!r || ['team', 'company_kod', 'ypokatasthma'].some(k => r[k] !== scope[k])) fail('EXECUTION_CHUNK_CONTEXT_INVALID');
                const chunks = r.evidence.filter(e => e.kind === 'CHUNK' && e.periodKey === periodKey && e.calculationId === calculationId);
                const complete = r.state === 'COMPLETE' && await verifyEvidence({ record: r, replay: true }) === true;
                return { requestId: r.request_id, executionId: r._id, phase1: r.phase1,
                    state: complete ? 'COMPLETE' : r.state === 'COMMIT_UNKNOWN' ? 'COMMIT_UNKNOWN' :
                        chunks.length ? 'PARTIAL_COMMITTED' : 'NOT_STARTED',
                    chunks: chunks.map(e => ({ chunkId: e.chunkId, planFingerprint: e.planFingerprint, fenceVersion: e.fenceVersion })) };
            },
            async canRecoverBeforeFirstWrite() {
                if (businessWriteAttempted || stopped) return false;
                try {
                    const r=await read(initial._id);
                    return r?.phase1 === 'COMMITTED' && r.owner_id === currentToken.owner_id &&
                        r.owner_epoch === currentToken.owner_epoch && r.version === currentToken.version &&
                        !r.evidence.some(e=>e.kind==='CHUNK' && e.periodKey===periodKey && e.calculationId===calculationId);
                } catch { return false; }
            },
            async ensureBudget(count) {
                const r = await readParent(currentToken._id);
                if (!Number.isSafeInteger(count) || count < 0 || !r || r.owner_id !== currentToken.owner_id ||
                    r.owner_epoch !== currentToken.owner_epoch || r.version !== currentToken.version ||
                    (r.evidence_storage_version !== 2 && (r.evidence.length + count > 128 ||
                    Buffer.byteLength(JSON.stringify(r.evidence), 'utf8') + count * 8192 > 120000)))
                    fail('EXECUTION_EVIDENCE_BUDGET_REQUIRED');
            },
            async acquisitionRunner(work) {
                if (stopped) fail('EXECUTION_CHUNK_CONTEXT_INVALID');
                const session = await model.db.startSession();
                let output, candidate;
                try {
                    await session.withTransaction(async () => {
                        candidate = await fence(currentToken, session);
                        output = await work(session);
                    });
                    currentToken = candidate;
                    return output;
                } catch (error) { stopped = true; throw error; }
                finally { await session.endSession(); }
            },
            assertScope(actual, historicalRequestId) {
                if (['team', 'company_kod', 'ypokatasthma'].some(k => actual[k] !== scope[k]) ||
                    date(actual.period_start) !== date(scope.period_start) || date(actual.period_end) !== date(scope.period_end) ||
                    historicalRequestId !== requestId) fail('EXECUTION_CHUNK_SCOPE_MISMATCH');
            },
            async run({ chunkId, planFingerprint, runTransaction, work, calculationId: actualId, terminal = '' }) {
                if (stopped || actualId !== calculationId || !/^[a-f0-9]{64}$/.test(planFingerprint)) fail('EXECUTION_CHUNK_CONTEXT_INVALID');
                str(chunkId, 100);
                try {
                    const committed = await runTransaction(async ({ session }) => {
                        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
                        const next = await fence(currentToken, session);
                        const r = terminal === 'release' ? await read(next._id, session) : await readParent(next._id, session);
                        const duplicate = r.evidence_storage_version === 2
                            ? await evidenceModel.findOne({_id:hash([r._id,hash(['CHUNK',periodKey,calculationId,chunkId])])}).session(session).lean()
                            : r.evidence.some(e => e.kind === 'CHUNK' && e.periodKey === periodKey && e.chunkId === chunkId);
                        if (duplicate) fail('EXECUTION_CHUNK_ALREADY_RECORDED');

                        const control = await periodControlModel.findOne(scope).session(session).lean();
                        if (!control || control.status !== 'OPEN' || control.frozen_snapshot_id ||
                            control.active_calculation_id !== calculationId || control.last_historical_reconstruction_request_id !== requestId ||
                            !Number.isSafeInteger(control.write_fence_version) || control.write_fence_version < 1)
                            fail('EXECUTION_CHUNK_PERIOD_PROTECTED');
                        // These trusted calculation chunks write daily results and fence
                        // metadata, never borrowing profiles or company holiday calendars.
                        // No context survives a commit, retry callback or failed chunk.
                        const transactionReadContext = { session };
                        const before = fingerprints(await fingerprintResolver({ scope, session, transactionReadContext }));
                        businessWriteAttempted = true;
                        const result = await work({ session });
                        const after = fingerprints(await fingerprintResolver({ scope, session, transactionReadContext }));
                        const writtenControl = await periodControlModel.findOne(scope).session(session).lean();
                        if (!writtenControl || writtenControl.status !== 'OPEN' || writtenControl.frozen_snapshot_id ||
                            (['release', 'completion'].includes(terminal) ? !!writtenControl.active_calculation_id || writtenControl.last_successful_calculation_id !== calculationId :
                                writtenControl.active_calculation_id !== calculationId) ||
                            writtenControl.write_fence_version < control.write_fence_version) fail('EXECUTION_CHUNK_PERIOD_PROTECTED');
                        const auditIds = [];
                        if (chunkId.startsWith('auto-batch:')) {
                            const references = result?.evidenceAuditIds;
                            if (!Array.isArray(references) || !references.length || references.length > 8 ||
                                references.length % 2 || new Set(references).size !== references.length ||
                                references.some(value => typeof value !== 'string' || value.length > 100))
                                fail('EXECUTION_EVIDENCE_REQUIRED');
                            auditIds.push(...references);
                        }
                        if (['historical', 'completion'].includes(terminal)) {
                            for (const event_type of ['HISTORICAL_RECONSTRUCTION_CALCULATION', 'HISTORICAL_RECONSTRUCTION_COMPLETE']) {
                                const audit = await lifecycleAuditModel.findOne({ ...scope, reference_id: requestId, event_type,
                                    'details.reconstruction_version': writtenControl.historical_reconstruction_version }).session(session).lean();
                                if (!audit) fail('EXECUTION_EVIDENCE_REQUIRED');
                                auditIds.push(String(audit._id));
                            }
                        }
                        if (terminal === 'release' && !r.evidence.some(e => e.kind === 'PERIOD' && e.periodKey === periodKey && e.calculationId === calculationId))
                            fail('EXECUTION_EVIDENCE_REQUIRED');
                        // Completion changes pipeline/control/audit metadata only. Prove
                        // the business digest stayed identical before sharing its witness.
                        if (terminal === 'completion' && JSON.stringify(before) !== JSON.stringify(after))
                            fail('EXECUTION_COMPLETION_FACTS_CHANGED');
                        const evidence = { kind: 'CHUNK', parentId: r._id, periodKey, chunkId, calculationId,
                            ownerEpoch: next.owner_epoch, fenceVersion: writtenControl.write_fence_version,
                            planFingerprint, before, after, auditIds: terminal === 'completion' ? [] : auditIds,
                            result: { modifiedCount: Number(result?.modifiedCount || 0), matchedCount: Number(result?.matchedCount || 0) } };
                        let updated = await change(next, terminal === 'release' ? ['PARTIAL'] : ['PHASE2_RUNNING'], {}, session, evidence);
                        if (terminal === 'completion') {
                            updated = await change(updated, ['PHASE2_RUNNING'], {}, session, {
                                ...evidence, chunkId: 'historical:complete', before: after, auditIds,
                                planFingerprint: hash([initial._id, periodKey, calculationId, requestId, 'historical']) });
                            updated = await completePeriod(updated, { auditIds, referenceId: requestId, periodKey,
                                calculationId, before: record.approval.periods.find(p => p.key === periodKey).fingerprints, after }, session);
                            updated = await change(updated, ['PARTIAL'], {}, session, {
                                ...evidence, chunkId: 'ownership:release', before: after, auditIds: [],
                                planFingerprint: hash([initial._id, periodKey, calculationId, requestId, 'release']) });
                        }
                        if (terminal === 'historical') updated = await completePeriod(updated, { auditIds, referenceId: requestId, periodKey,
                            calculationId, before: record.approval.periods.find(p => p.key === periodKey).fingerprints, after }, session);
                        if (['release', 'completion'].includes(terminal)) {
                            const finished = await read(initial._id, session);
                            if (finished.periods.every(p => ['COMPLETE', 'NOT_REQUIRED'].includes(p.status)))
                                updated = await finalize(updated, { outcome: finished.periods.some(p => p.status === 'COMPLETE') ?
                                    'SAVED_REASSESSED' : 'SAVED_NO_REASSESSMENT' }, session);
                        }
                        return { token: updated, result };
                    });
                    // Never advance this token from inside a retried/aborted callback.
                    currentToken = committed.token;
                    return committed.result;
                } catch (error) { stopped = true; throw error; } // Includes uncertain commit: no automatic replay.
            }
        };
        chunkRecorders.add(recorder);
        return Object.freeze(recorder);
    }
    async function runOnce(command, work) {
        const plan = await loadApproval(command), doc = normalize(plan);
        if (doc.request_id !== command.requestId || doc.command_identity !== command.commandIdentity ||
            ['team', 'company_kod', 'ypokatasthma'].some(k => doc[k] !== command.scope?.[k])) fail('EXECUTION_IDENTITY_CONFLICT');
        let c = await claim(plan);
        if (!c.acquired) {
            if (c.record?.state === 'COMPLETE' && await verifyEvidence({ record: c.record, replay: true }) === true)
                return c.record.result;
            if (c.record?.state === 'FAILED' && c.record.phase1 === 'NOT_SAVED') return c.record.result;
            if (c.record?.state === 'PARTIAL' && c.record.result?.actionSaved === true &&
                typeof verifyRecovery === 'function') {
                const session = await model.db.startSession();
                try { await session.withTransaction(async () => {
                    const r = await read(doc._id, session);
                    if (r.version !== c.record.version || r.phase1 !== 'COMMITTED' ||
                        !await verifyEvidence({record:r,evidence:r.evidence.find(e=>e.kind==='PHASE1'),session}) ||
                        !await verifyRecovery({record:r,session})) fail('EXECUTION_RECOVERY_UNVERIFIED');
                    const pending = r.periods.filter(p=>!['COMPLETE','NOT_REQUIRED'].includes(p.status));
                    if (pending.some(p=>r.evidence.some(e=>e.kind==='CHUNK'&&e.periodKey===p.key))) fail('EXECUTION_REQUIRES_RECONCILIATION');
                    const next = await change(token(r), ['PARTIAL'], {owner_id:randomUUID(),owner_epoch:r.owner_epoch+1,
                        periods:r.periods.map(p=>pending.includes(p)?{...p,status:'PENDING'}:p)}, session);
                    c = {acquired:true,token:next,recovery:r};
                }); } finally { await session.endSession(); }
            } else return unknown(c.record);
        }
        try {
            const result = await work(c.token, c.recovery);
            const r = await read(doc._id);
            if (!r || r.owner_id !== c.token.owner_id || r.owner_epoch !== c.token.owner_epoch) return unknown(r);
            if (r.state === 'FAILED' && r.phase1 === 'NOT_SAVED') return r.result;
            if (r.state === 'COMPLETE' && await verifyEvidence({ record: r, replay: true }) === true) return r.result;
            if (result?.actionSaved === true && ['SAVED_REASSESSMENT_PENDING','SAVED_PARTIALLY_REASSESSED'].includes(result.outcome) &&
                !result.auditPending && typeof verifyRecovery === 'function') {
                const session = await model.db.startSession();
                try { let retained; await session.withTransaction(async () => {
                    const current = await read(doc._id,session);
                    if (!await verifyEvidence({record:current,evidence:current.evidence.find(e=>e.kind==='PHASE1'),session})) fail('EXECUTION_EVIDENCE_UNVERIFIED');
                    const checkpoints = current.approval.periods.map(p=>({key:p.key,fingerprints:
                        current.evidence.filter(e=>e.kind==='CHUNK'&&e.periodKey===p.key).at(-1)?.after ||
                        result.recoveryFingerprints?.find(f=>f.key===p.key)?.fingerprints}));
                    const summary={...result,recoveryFingerprints:checkpoints};
                    if(!await verifyRecovery({record:{...current,result:summary},session})) fail('EXECUTION_RECOVERY_UNVERIFIED');
                    await change(token(current),['PHASE1_COMMITTED','PHASE2_RUNNING','PARTIAL'],{state:'PARTIAL',result:summary},session);
                    retained=summary;
                }); return retained; } finally {await session.endSession();}
            }
            await stop(token(r), result?.primaryError?.code || (result?.auditPending ? 'AUDIT_FAILED' : 'UNVERIFIED_CALLBACK_RESULT'),
                result?.primaryError ? { primaryError: result.primaryError, auditPending: result.auditPending === true } : undefined);
            return unknown(r);
        } catch (error) {
            const r = await read(doc._id);
            if (r && r.owner_id === c.token.owner_id) await stop(token(r), error.code || 'CALLBACK_FAILED');
            return unknown(r);
        }
    }
    async function stop(t, code, failure) {
        return change(t, ['APPROVED_NOT_SAVED', 'PHASE1_COMMITTED', 'PHASE2_RUNNING', 'PARTIAL'],
            { state: 'COMMIT_UNKNOWN', failure_code: str(code, 100), ...(failure ? { result: {
                primaryError: { code: str(failure.primaryError.code, 80), type: str(failure.primaryError.type, 40),
                    fingerprint: /^[a-f0-9]{64}$/.test(failure.primaryError.fingerprint || '') ? failure.primaryError.fingerprint : '' },
                auditPending: failure.auditPending === true } } : {}) });
    }
    async function finalize(t, result, session) {
        if (!session?.inTransaction?.()) fail('EXECUTION_TRANSACTION_REQUIRED');
        const r = await read(t._id, session);
        if (r?.phase1 !== 'COMMITTED' || r.periods.some(p => !['COMPLETE', 'NOT_REQUIRED'].includes(p.status)) ||
            !['SAVED_REASSESSED', 'SAVED_NO_REASSESSMENT'].includes(result?.outcome) ||
            JSON.stringify(result).length > 8192 || await verifyEvidence({ record: r, final: true, session }) !== true)
            fail('EXECUTION_EVIDENCE_UNVERIFIED');
        // Store only bounded coordinator metadata, never arbitrary callback data.
        const outcome = r.periods.some(p => p.status === 'COMPLETE') ? 'SAVED_REASSESSED' : 'SAVED_NO_REASSESSMENT';
        if (result.outcome !== outcome) fail('EXECUTION_RESULT_CONFLICT');
        const summary = { outcome, actionSaved: true,
            completedPeriods: r.periods.filter(p => p.status === 'COMPLETE').map(p => p.key),
            notRequiredPeriods: r.periods.filter(p => p.status === 'NOT_REQUIRED').map(p => p.key), pendingPeriods: [] };
        return change(t, ['PARTIAL'], { state: 'COMPLETE', result: summary }, session);
    }
    return { preflight, claim, runOnce, read, commitPhase1, beginPeriod, completePeriod, fence, stop, finalize,
        noReassessment, withBusinessWrite, failBeforeWrite, createChunkRecorder, applyClassification, applyBulkClassification, applyUndo: applyLinkedAction, applyTransfer: applyLinkedAction };
}
module.exports = { createCrossPeriodRestReassessmentExecutionStore, normalize, COLLECTION, isChunkRecorder, isVerifiedEvidenceRecord };
