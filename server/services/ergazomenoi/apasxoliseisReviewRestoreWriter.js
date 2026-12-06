'use strict';
// Shared existing restore transaction body; no connection or transaction is opened here.
async function writeReviewRestore({ session, req, id, sessionTeam, companyId, requestedRestoreValues, unsetProtectionInput, previouslyMissingKeys, oldRecord, changedBy, auditId, assertAuditRepresentable, ProdhlomenaOrariaModel, ProdhlomenaOrariaAuditModel, loadAppliedRepoTransferProtectionContext, sanitizeAppliedRepoTransferUpdate, blocksInteractiveAppliedIdentityChange, phase1Execution = null }) {
                    const binding = phase1Execution ? await phase1Execution.begin(session) : null;
                    const fresh = await ProdhlomenaOrariaModel.findOne({
                        _id: id, team: sessionTeam, company_kod: companyId
                    }).session(session).lean();
                    if (!fresh) throw Object.assign(new Error('Η εγγραφή δεν βρέθηκε.'), { statusCode: 409 });
                    if (!phase1Execution && (req.repoUndo || fresh.repo_apologistika === true))
                        await require('./apasxoliseisHistoricalPeriodReconstructionService').assertLegacyRestWriteAllowed({
                            scope: fresh, dates: [fresh.hmeromhnia], session });
                    if (req.repoUndo) await req.repoUndo.validate({ fresh, session });
                    const freshProtectionContext = await loadAppliedRepoTransferProtectionContext({
                        scopes: [{ team: fresh.team, company_kod: fresh.company_kod,
                            ypokatasthma: fresh.ypokatasthma, loadedRowIds: [fresh._id] }],
                        session
                    });
                    const freshProtection = sanitizeAppliedRepoTransferUpdate({
                        rowId: fresh._id, currentRow: fresh,
                        update: { ...requestedRestoreValues, ...unsetProtectionInput },
                        protectionContext: freshProtectionContext
                    });
                    if (blocksInteractiveAppliedIdentityChange(freshProtection)) {
                        throw Object.assign(new Error('Η επαναφορά συγκρούεται με προστατευμένη μεταφορά ρεπό.'),
                            { statusCode: 409 });
                    }
                    const restoreValues = Object.fromEntries(Object.entries(freshProtection.sanitizedUpdate)
                        .filter(([key]) => Object.hasOwn(requestedRestoreValues, key)));
                    restoreValues.is_locked = req.repoUndo ? false : true;
                    restoreValues.locked_by = changedBy;
                    restoreValues.locked_at = new Date();
                    // Restore keeps its historical row-locking behavior. Lock
                    // metadata must not appear in both $set and $unset.
                    const unsetFields = previouslyMissingKeys.filter((key) => !Object.hasOwn(restoreValues, key));
                    const restoreUpdate = { $set: restoreValues };
                    if (unsetFields.length) restoreUpdate.$unset = Object.fromEntries(unsetFields.map((key) => [key, '']));
                    const affectedFields = [...new Set([...Object.keys(restoreValues), ...unsetFields])];
                    const beforeRestore = Object.fromEntries(affectedFields
                        .filter((key) => Object.hasOwn(fresh, key)).map((key) => [key, fresh[key]]));
                    Object.values(beforeRestore).forEach(assertAuditRepresentable);
                    const result = await ProdhlomenaOrariaModel.updateOne(
                        { _id: id, team: sessionTeam, company_kod: companyId },
                        restoreUpdate, { session }
                    );
                    if (result.matchedCount !== 1) throw Object.assign(new Error('Η εγγραφή άλλαξε.'), { statusCode: 409 });
                    const createdAudits = await ProdhlomenaOrariaAuditModel.create([{
                        team: sessionTeam, company_kod: companyId,
                        prodhlomena_oraria_id: oldRecord._id, kodikos: oldRecord.kodikos,
                        ypokatasthma: oldRecord.ypokatasthma, hmeromhnia: oldRecord.hmeromhnia,
                        changedBy, reason: req.repoUndo?.restoreForDecision === true ? `RESTORE FOR DECISION ${auditId}: ${req.body.reason}` : `RESTORE FROM AUDIT ${auditId}`,
                        oldValues: beforeRestore, newValues: restoreValues
                    }], { session });
                    if (req.repoUndo) await req.repoUndo.afterWrite({ session });
                    if (phase1Execution) await phase1Execution.committed(binding, session, createdAudits[0]);
                    return createdAudits[0];
}
module.exports = { writeReviewRestore };
