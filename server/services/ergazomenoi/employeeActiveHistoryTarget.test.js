'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../../test/fixtures/employeeHistoryResolvedProposal');
const C = require('./employeeHistoryAutomaticReconstructionContract');
const A = require('./employeeHistoryAutomaticReconstructionApplyContract');
const S = require('./employeeApprovedHistoryChangeIntentService');
const P = require('./employeeApprovedHistoryAtomicProposalService');
const {proposalHistoryState} = require('./employeeHistoryProposalReadService');
const UI = require('../../../public/js/ergazomenoi/genika/employeeApprovedHistoryAtomicSaveUi');
const R = require('../../utils/ergazomenoi/historicalProfileComparison');
const day = value => value && new Date(value).toISOString().slice(0,10);

test('0001 retained / 0002 approved / 0003 current: unchanged Save, new period and same-period correction', async () => {
    const input = F.resolvedProposalFixture({independent:false});
    const [retained,older,current] = input.completeHistoryRows;
    older.aa_eggrafhs='0002';current.aa_eggrafhs='0003';
    for (const row of [...input.completeHistoryRows,input.currentEmployee]) {
        row[C.HIRE]=new Date('2019-09-11');
        row[C.START]=new Date(row===older?'2019-09-11':'2026-04-01');
        row[C.CHANGE]=row[C.START];
    }
    older[C.END]=new Date('2026-03-31');current[C.END]=null;
    retained.employment_history_canonical_status='REDUNDANT_REFERENCED';
    retained.employment_history_canonical_survivor_id=String(current._id);
    delete input.currentEmployee.pososto_prosayxhshs_6hs_hmeras;
    delete current.pososto_prosayxhshs_6hs_hmeras;
    input.protectedReferenceSummary=Object.fromEntries(input.completeHistoryRows.map(r=>[String(r._id),[]]));
    input.completeHistoryRows=[older,retained,current];F.approveSyntheticEdition(input,{}, {n:1,mode:'APPROVAL_ONLY'});
    input.completeHistoryRows=[current,retained,older];F.approveSyntheticEdition(input,{}, {n:2,mode:'APPROVAL_ONLY'});
    input.completeHistoryRows=[retained,older,current];
    const before=A.stringify(input);
    const effective=proposalHistoryState(input),target=S.latestCurrentRow(effective.historyRows,input.currentEmployee);
    assert.equal(effective.decisions.length,2);assert.equal(target.aa_eggrafhs,'0003');
    const e=input.currentEmployee;
    const node={dataset:{atomicDays:String(e.hmeres_ergasias_ebdomadas),atomicWeek:e.typos_ebdomadas,
        atomicContract:'5',atomicHours:String(e.ores_ergasias_ebdomadas),atomicDaily:String(e.mo_oron_hmerhsias_ergasias),
        profileBaseline:JSON.stringify(R.clientBaseline(e))}};
    const unexpected=async()=>{throw Error('No historical dialog/request for unchanged form');};
    assert.deepEqual(await UI.createClient().tryHandle({formData:{...e,pososto_prosayxhshs_6hs_hmeras:0},
        baselineNode:node,swal:{fire:unexpected},fetcher:unexpected}),{handled:false});
    const change={kind:'NEW_CHANGE',effectiveFrom:'2026-11-29',correctedTerms:{pososto_prosayxhshs_6hs_hmeras:40}};
    const next=P.prepareApprovedHistoryAtomicProposal(input,change);
    assert.equal(next.status,'ATOMIC_NEW_VERSION_PREPARED_READ_ONLY',JSON.stringify(next));
    assert.equal(S.planApprovedHistoryChangeIntent(input,change).fromHistoryId,String(current._id));
    assert.equal(day(next.historyInsertDraft[C.START]),'2026-11-29');
    assert.equal(next.historyInsertDraft.pososto_prosayxhshs_6hs_hmeras,40);
    assert.equal(next.signedConfirmationRequired,true);
    const correction={...change,kind:'CORRECT_SAVED_ERROR',effectiveFrom:'2026-04-01',targetHistoryId:String(current._id)};
    const fixed=P.prepareApprovedHistoryAtomicProposal(input,correction);
    assert.equal(fixed.status,'EXISTING_ERROR_CORRECTION_PREPARED_READ_ONLY',JSON.stringify(fixed));
    assert.equal(fixed.targetHistoryId,String(current._id));assert.equal(fixed.noInventedSecondPeriod,true);
    assert.equal(fixed.signedConfirmationRequired,true);assert.deepEqual(fixed.physicalHistoryRowsToInsert,[]);
    assert.equal(A.stringify(input),before,'both previews preserve every original row and approval');
    // Existing immutable correction-edition receipt, verified by the real Row verifier.
    const previous=input.approvedHistoryDecisions.at(-1);
    input.completeHistoryRows=[current,retained,older];
    F.approveSyntheticEdition(input,{pososto_prosayxhshs_6hs_hmeras:40},{n:3,previous});
    const corrected=proposalHistoryState(input).historyRows.find(r=>String(r._id)===String(current._id));
    assert.equal(corrected.pososto_prosayxhshs_6hs_hmeras,40);
    assert.equal(day(corrected[C.START]),'2026-04-01');assert.equal(corrected[C.END],null);
    assert.equal(input.completeHistoryRows.length,3);assert.deepEqual(older,effective.historyRows.find(r=>String(r._id)===String(older._id)));
});
