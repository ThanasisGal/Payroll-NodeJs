'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const policy = require('./correctiveHistoricalPolicyService');
const { saveCorrectiveResult } = require('./apasxoliseisPeriodLifecycleService');
const { canonicalize, buildEmploymentPeriodFrozenSnapshot } = require('./apasxoliseisPeriodFrozenSnapshotService');
const hooks = require('../../controllers/ergazomenoi/erganhController').__orphanDailyCalculationTestHooks;
const { completeSyntheticEmploymentTerms } = require('../../../test/fixtures/employeeCompleteProfileFixture');
const sha = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const scope = { team:'THA', company_kod:'610000000000000000000001', ypokatasthma:'0000', period_start:'2026-11-01', period_end:'2026-11-30' };
const actor = { userRole:'HR', userId:'630000000000000000000001', userName:'Ελεγκτής' };
const supplement = { value:30, from:'2026-11-02', to:'2026-11-08', source:'Υπογεγραμμένη ιστορική απόφαση', reason:'Αποκατάσταση μη καταγεγραμμένης παραμέτρου', confirmed:true };
function fixture() {
    const employee = { ...completeSyntheticEmploymentTerms({ dialleima_se_lepta:30, pragmatikoOromisthio:10, nomimoOromisthio:8 }),
        kodikos:'0001', ...scope, dialleima_entos_ektos_orarioy:false,
        hmeromhnia_proslhpshs:'2025-09-16', hmeromhnia_isxyos_oron_ergasias_apo:'2025-09-16', energos:true };
    const rows = Array.from({length:7},(_,i)=>({ ...scope, _id:'65000000000000000000000'+i, kodikos:'0001',
        hmeromhnia:new Date(Date.UTC(2026,10,2+i)), kathgoria_ergasias:'ΜΕ', kathgoria_ergasias_apologistika:'ΜΕ',
        ores_ergasias:0, ores_ergasias_apologistika:0, ores_pragmatikhs_ergasias_apologistika:0,
        ores_apoysias_apologistika:0, cards_ores_ergasias:0, is_locked:true, effective_profile_resolved:employee }));
    Object.assign(rows[3], { kathgoria_ergasias:'ΕΡΓ', kathgoria_ergasias_apologistika:'ΕΡΓ',
        apo_ora_01:'10:00', eos_ora_01:'18:00', cards_apo_ora_01:'10:00', cards_eos_ora_01:'18:00', cards_ores_ergasias:8, ores_ergasias:8 });
    const baseline = canonicalize({ scope, snapshot_schema_version:'employment-period-frozen:v3', source_calculation_version:'employment-calculation:v2',
        employees:[employee], daily_results:rows, weekly_calculation_context:{rows, profile_history:[employee], calendar_facts:[]},
        policy_context:{rules:[], suspicious_short_card_policy:{apoysies_meionoyn_apodoxes:false}}, deviations:[], payroll_results:[] });
    let state = { record:{ case_id:'case', status:'ACTIVE', result_version:0, baseline_snapshot_reference:'650000000000000000000099', baseline_fingerprint:sha(baseline) }, audits:[] };
    let active, failAudit = false;
    const query = value => ({session(){return this;},async lean(){return structuredClone(value());}});
    const input = { session:actor, scope, caseId:'case', reason:'Έλεγχος ιστορικής συμπλήρωσης', requestId:'historical-policy-001',
        corrections:[{type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:'0001',date:'2026-11-05'}],
        runAuthoritativeWeek:hooks.runFrozenAuthoritativeEmploymentWeek,
        loadCurrentCompanyPolicy:async()=>({[policy.FIELD]:777}),
        correctiveModel:{findOne(filter){assert.equal(filter.company_kod,scope.company_kod);return query(()=>active.record);},
            async findOneAndUpdate(_filter,change){Object.assign(active.record,change.$set);active.record.result_version++;return structuredClone(active.record);}},
        frozenModel:{findOne:()=>query(()=>({frozen_snapshot:baseline}))},
        auditModel:{async create(docs){active.audits.push(...structuredClone(docs));if(failAudit)throw Error('AUDIT_FAILURE');}},
        transactionRunner:async work=>{active=structuredClone(state);const out=await work({});state=active;return out;} };
    return { baseline, input, state:()=>state, failAudit:()=>{failAudit=true;} };
}
test('missing policy gives metadata only; no automatic current value, no apply and existing authorization remains mandatory', async()=>{
    const f=fixture(), before=sha(f.baseline);
    const preview=await saveCorrectiveResult({...f.input,previewOnly:true});
    assert.equal(preview.policy_required,true);assert.equal(preview.current_company_value,777);
    assert.equal(preview.after,undefined);assert.equal(preview.preview_fingerprint,undefined);
    await assert.rejects(saveCorrectiveResult(f.input),{code:'CORRECTIVE_FROZEN_POLICY_REQUIRED'});
    await assert.rejects(saveCorrectiveResult({...f.input,session:{...actor,userRole:'USER'},previewOnly:true}),{code:'CRITICAL_EMPLOYMENT_DECISION_NOT_AUTHORIZED'});
    assert.equal(sha(f.baseline),before);assert.equal(f.state().audits.length,0);
});
test('explicit policy is signed, audited and atomic; altered evidence and stale case version cannot reuse preview',async()=>{
    const f=fixture(), before=sha(f.baseline), input={...f.input,historicalPolicySupplement:supplement};
    const preview=await saveCorrectiveResult({...input,previewOnly:true});
    assert.equal(preview.historical_policy_supplement.value,30);
    const row=preview.after.find(r=>r.hmeromhnia.startsWith('2026-11-05'));
    assert.equal(row.is_locked,true);assert.equal(row.compensation_breakdown_apologistika.payable.actualMinutes,450);
    assert.equal(row.compensation_breakdown_apologistika.payable.breakToleranceCreditMinutes,30,JSON.stringify(row));
    for (const change of [{value:0},{source:'Άλλη πηγή'},{reason:'Άλλη αιτιολογία'},{from:'2026-11-01'}])
        await assert.rejects(saveCorrectiveResult({...input,historicalPolicySupplement:{...supplement,...change},confirmed:true,previewFingerprint:preview.preview_fingerprint}),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
    f.state().record.result_version++;
    await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint}),{code:'CORRECTIVE_PREVIEW_CONFIRMATION_REQUIRED'});
    f.state().record.result_version--;
    await saveCorrectiveResult({...input,confirmed:true,previewFingerprint:preview.preview_fingerprint});
    const evidence=f.state().audits[0].details.historical_policy_supplement;
    assert.equal(evidence.attested_by,actor.userId);assert.equal(evidence.value,30);assert.ok(evidence.attested_at);
    assert.equal(evidence.reason,supplement.reason);assert.equal(f.state().record.result_version,1);assert.equal(sha(f.baseline),before);
});
test('audit failure rolls back correction and supplementary policy together',async()=>{
    const f=fixture(), input={...f.input,historicalPolicySupplement:supplement}, before=sha(f.baseline);
    const p=await saveCorrectiveResult({...input,previewOnly:true});f.failAudit();
    await assert.rejects(saveCorrectiveResult({...input,confirmed:true,previewFingerprint:p.preview_fingerprint}),/AUDIT_FAILURE/);
    assert.equal(f.state().record.result_version,0);assert.equal(f.state().audits.length,0);assert.equal(sha(f.baseline),before);
});
test('invalid, unconfirmed, partial or overwriting supplements fail; new snapshots retain complete policy without defaults',()=>{
    const f=fixture();
    for(const change of [{value:''},{value:null},{value:-1},{value:1.5},{confirmed:false},{source:''},{reason:''},{from:'2026-11-03'},{to:'2026-11-07'},{from:'2026-02-30'}])
        assert.throws(()=>policy.supplement(f.baseline,{...supplement,...change}),{code:'CORRECTIVE_HISTORICAL_POLICY_INVALID'});
    const full=policy.supplement(f.baseline,supplement).snapshot;
    assert.throws(()=>policy.supplement(full,supplement));
    const captured=policy.capture(full.policy_context.suspicious_short_card_policy);
    const frozen=buildEmploymentPeriodFrozenSnapshot({scope,policyContext:{suspicious_short_card_policy:captured}}).snapshot;
    assert.equal(frozen.policy_context.suspicious_short_card_policy[policy.FIELD],30);
    assert.equal(frozen.policy_context.suspicious_short_card_policy.apoysies_meionoyn_apodoxes,false);
    assert.throws(()=>policy.capture({apoysies_meionoyn_apodoxes:false}));
});
test('SUPER RULE: explicit policy supplement does not block provisional history or relabel its evidence as documented',async()=>{
    const f=fixture();
    for(const row of [...f.baseline.daily_results,...f.baseline.weekly_calculation_context.rows]) {
        row.effective_profile_resolved.history_terms_unavailable=true;
        row.effective_profile_resolved.legacy_fallback_status='LEGACY_FALLBACK_ASSUMED';
    }
    const before=sha(f.baseline);
    const p=await saveCorrectiveResult({...f.input,historicalPolicySupplement:supplement,previewOnly:true});
    assert.equal(p.preview,true);
    const row=p.after.find(r=>r.hmeromhnia.startsWith('2026-11-05'));
    assert.equal(row.effective_profile_resolved.history_terms_unavailable,true);
    assert.equal(row.compensation_breakdown_apologistika.history_terms_unavailable,true);
    assert.equal(row.is_locked,true);assert.equal(sha(f.baseline),before);
});
test('current lean company defaults are explicit for new captures, never historical frozen evidence',()=>{
    const company={_id:'synthetic'},before=sha(company);
    const current=policy.captureCurrentCompanyPolicy(company);
    assert.equal(current.apoysies_meionoyn_apodoxes,false);assert.equal(current[policy.FIELD],0);assert.equal(sha(company),before);
    assert.deepEqual(policy.captureCurrentCompanyPolicy({apoysies_meionoyn_apodoxes:true,[policy.FIELD]:30}),{apoysies_meionoyn_apodoxes:true,[policy.FIELD]:30});
    for(const bad of [{apoysies_meionoyn_apodoxes:null},{[policy.FIELD]:null},{[policy.FIELD]:-1}])assert.throws(()=>policy.captureCurrentCompanyPolicy(bad));
    assert.throws(()=>policy.capture({apoysies_meionoyn_apodoxes:false}),{code:'CORRECTIVE_SNAPSHOT_POLICY_REQUIRED'});
    const frozen=fixture().baseline;assert.equal(policy.missing(frozen),true);
    assert.equal(policy.missing({...frozen,policy_context:{suspicious_short_card_policy:current}}),false);
});

test('company certificate is reused with original approver, stable fingerprint and no second certification', async () => {
    const f = fixture();
    const loader = async () => f.state().audits.flatMap(row => row.details.historical_policy_supplement || []);
    const first = { ...f.input, loadCertifiedCompanyPolicy: loader, historicalPolicySupplement: { value: 30, confirmed: true } };
    const preview = await saveCorrectiveResult({ ...first, previewOnly: true });
    assert.equal(f.state().audits.length, 0);
    await saveCorrectiveResult({ ...first, confirmed: true, previewFingerprint: preview.preview_fingerprint });
    const original = f.state().audits[0].details.historical_policy_supplement;
    assert.match(original.certificate_fingerprint, /^[a-f0-9]{64}$/);
    const reuse = { ...f.input, requestId: 'company-policy-reuse', loadCertifiedCompanyPolicy: loader,
        session: { ...actor, userId: '630000000000000000000002', userName: 'Δεύτερος χρήστης' } };
    const next = await saveCorrectiveResult({ ...reuse, previewOnly: true });
    assert.equal(next.policy_required, undefined);
    await saveCorrectiveResult({ ...reuse, confirmed: true, previewFingerprint: next.preview_fingerprint });
    assert.deepEqual(f.state().record.corrected_context.historical_policy_supplement, original);
    assert.equal(f.state().audits[2].details.reused_company_certificate, original.certificate_fingerprint);
    assert.equal(f.state().audits.filter(row => row.details.historical_policy_supplement).length, 1);
    await assert.rejects(saveCorrectiveResult({ ...reuse, previewOnly: true,
        historicalPolicySupplement: { value: 0, confirmed: true } }), { code: 'CORRECTIVE_HISTORICAL_POLICY_INVALID' });
});

test('leading week uses distinct October and November tolerances and refuses only material unknowns', async () => {
    const f = fixture(), rows = f.baseline.weekly_calculation_context.rows;
    const working = structuredClone(rows[3]);
    for (let i = 0; i < rows.length; i++) rows[i].hmeromhnia = new Date(Date.UTC(2026, 9, 26 + i)).toISOString();
    for (const i of [3, 6]) rows[i] = { ...working, _id: rows[i]._id, hmeromhnia: rows[i].hmeromhnia };
    f.baseline.daily_results = [structuredClone(rows[6])];
    const before = sha(f.baseline);
    let calculated, previousReads = 0;
    const input = { ...f.input, corrections: [{ type: 'RECALCULATE_DERIVED_RESULTS', employee_kodikos: '0001', date: '2026-11-01' }],
        historicalPolicySupplement: { value: 30, confirmed: true },
        runAuthoritativeWeek(options) {
            calculated = hooks.runFrozenAuthoritativeEmploymentWeek(options);
            return calculated;
        } };
    await assert.rejects(saveCorrectiveResult({ ...input, previewOnly: true }), { code: 'CORRECTIVE_BOUNDARY_POLICY_REQUIRED' });
    const result = await saveCorrectiveResult({ ...input, previewOnly: true, loadPreviousFrozenCompanyPolicy: async ({ scope }) => {
        previousReads++;
        assert.equal(scope.period_start.toISOString().slice(0, 10), '2026-10-01');
        return { frozen_snapshot_fingerprint: 'b'.repeat(64), frozen_snapshot: {
            policy_context: { suspicious_short_card_policy: { [policy.FIELD]: 0 } } } };
    } });
    assert.equal(previousReads, 1);
    const previousDay = calculated.correctedRows.find(row => row.hmeromhnia.startsWith('2026-10-29'));
    assert.equal(previousDay.ores_apoysias_apologistika, 0.5);
    assert.equal(result.after[0].ores_apoysias_apologistika, 0);
    assert.equal(sha(f.baseline), before);
});
