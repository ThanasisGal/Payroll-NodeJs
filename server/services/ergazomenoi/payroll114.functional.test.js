'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveBaseWorkMinuteFacts } = require('../../utils/ergazomenoi/baseWorkMinuteFacts');
const numbers = require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const { recordedFlexibleArrival } = require('../../utils/ergazomenoi/recordedFlexibleArrival');
const { buildDailyCompensationBreakdown } = require('./apasxoliseisDailyCompensationBreakdownService');
const controller = require('../../controllers/ergazomenoi/erganhController');
const hooks = controller.__orphanDailyCalculationTestHooks;
const { resolveOrphanCardResolution, isApprovedOrphanResolution } = require('./apasxoliseisOrphanCardResolutionService');
const row = extra => ({ _id:'650000000000000000000001', kodikos:'0001', hmeromhnia:new Date('2026-11-28'),
    kathgoria_ergasias:'ΕΡΓ', kathgoria_ergasias_apologistika:'ΕΡΓ',
    apo_ora_01:'10:00', eos_ora_01:'18:00', ores_ergasias:8,
    cards_apo_ora_01:'10:00', cards_eos_ora_01:'18:00', cards_ores_ergasias:8, ...extra });
const profile = extra => ({ dialleima_entos_ektos_orarioy:false, dialleima_se_lepta:30,
    hmeres_ergasias_ebdomadas:5, ores_ergasias_ebdomadas:40, mo_oron_hmerhsias_ergasias:8, ...extra });

test('absence policy and external-break tolerance are independent; credit never changes premium minutes', () => {
    for (const inside of [true,false]) for (const breakMinutes of [0,30]) for (const tolerance of [0,30])
    for (const end of [1079,1080,1081,1109,1110,1111]) for (const reducesPay of [true,false]) {
        const source = row({ cards_eos_ora_01:`${Math.floor(end/60)}:${String(end%60).padStart(2,'0')}` });
        const employee = profile({dialleima_entos_ektos_orarioy:inside,dialleima_se_lepta:breakMinutes});
        const facts = resolveBaseWorkMinuteFacts({row:source,effectiveEmployee:employee,
            workIntervals:[{start:600,end}],toleranceMinutes:tolerance});
        const net = end-600-(!inside?breakMinutes:0);
        assert.equal(facts.actualWorkMinutes,net);
        const shortage=Math.max(0,480-net);
        const credit=!inside && breakMinutes>0 && shortage>0 && shortage<=tolerance?Math.min(shortage,breakMinutes):0;
        assert.equal(facts.breakToleranceCreditMinutes,credit);
        const resultRow={...source,ores_ergasias_apologistika:facts.recognizedWorkMinutes/60,
            ores_pragmatikhs_ergasias_apologistika:net/60,ores_apoysias_apologistika:facts.absenceMinutes/60};
        const pay=numbers.buildPayableResult(resultRow,{companySettings:{apoysies_meionoyn_apodoxes:reducesPay},
            actualWorkMinutes:net,absenceMinutes:facts.absenceMinutes});
        assert.equal(pay.payableMinutes,net+credit+(reducesPay?0:facts.absenceMinutes));
        assert.equal(pay.paidAbsenceHours,reducesPay?0:facts.absenceMinutes/60);
        assert.equal(pay.deductibleAbsenceHours,reducesPay?facts.absenceMinutes/60:0);
        assert.equal(facts.workIntervals.reduce((sum,x)=>sum+x.end-x.start,0),net);
    }
    const source=row({cards_eos_ora_01:'17:56'}),employee=profile({dialleima_se_lepta:0});
    const result=hooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS.checkOresApoysias({rec:source,ergazomenos:employee,proorhApoxorhshMinutes:30});
    assert.equal(result.ores_apoysias_apologistika*60,4);
    for (const flag of [true,false]) assert.equal(numbers.buildPayableResult({...source,...result},
        {companySettings:{apoysies_meionoyn_apodoxes:flag},actualWorkMinutes:476,absenceMinutes:4}).payableMinutes,flag?476:480);
});

test('30-minute break tolerance only credits an evidenced external break at the inclusive limit', () => {
    for (const [shortage, credit] of [[0, 0], [29, 29], [30, 30], [31, 0], [235, 0]]) {
        for (const breakTaken of [true, false]) {
            const source = row();
            const employee = profile(breakTaken
                ? { dialleima_apo_ora_01: '11:00', dialleima_eos_ora_01: '11:30' }
                : { dialleima_se_lepta: 0 });
            const actual = 480 - shortage;
            const recognizedCredit = breakTaken ? credit : 0;
            const facts = resolveBaseWorkMinuteFacts({ row: source, effectiveEmployee: employee,
                workIntervals: [{ start: 600, end: 600 + actual + (breakTaken ? 30 : 0) }], toleranceMinutes: 30 });
            assert.equal(facts.actualWorkMinutes, actual);
            assert.equal(facts.breakToleranceCreditMinutes, recognizedCredit);
            const calculated = { ...source, ores_ergasias_apologistika: facts.recognizedWorkMinutes / 60,
                ores_apoysias_apologistika: facts.absenceMinutes / 60 };
            const payable = reducesPay => numbers.buildPayableResult(calculated, {
                companySettings: { apoysies_meionoyn_apodoxes: reducesPay }, actualWorkMinutes: actual,
                absenceMinutes: facts.absenceMinutes });
            assert.equal(payable(true).payableMinutes, actual + recognizedCredit);
            assert.equal(Math.round(payable(true).deductibleAbsenceHours * 60), shortage - recognizedCredit);
            assert.equal(payable(false).payableMinutes, 480);
        }
    }
});

test('split schedules never deduct or credit a break; night and Sunday classifications do not receive tolerance credit',()=>{
    const source=row({apo_ora_01:'08:00',eos_ora_01:'12:00',apo_ora_02:'16:00',eos_ora_02:'20:00'});
    const facts=resolveBaseWorkMinuteFacts({row:source,effectiveEmployee:profile(),
        workIntervals:[{start:480,end:720},{start:960,end:1200}],toleranceMinutes:30});
    assert.equal(facts.actualWorkMinutes,480);assert.equal(facts.removedMinutes,0);assert.equal(facts.breakToleranceCreditMinutes,0);
    const night=row({hmeromhnia:new Date('2026-11-29'),apo_ora_01:'22:00',eos_ora_01:'06:00',
        cards_apo_ora_01:'22:00',cards_eos_ora_01:'06:00'});
    const operations=hooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS;
    const premiums=[];
    for(const tolerance of [0,30]){const context={rec:night,ergazomenos:profile(),argiesDateSet:new Set(),proorhApoxorhshMinutes:tolerance};
        premiums.push({...operations.checkNightHours(context),...operations.checkSundayHolidayHours(context)});
        const actual=operations.checkOresApoysias(context);assert.equal(actual.ores_pragmatikhs_ergasias_apologistika,7.5);
        assert.equal(actual.ores_ergasias_apologistika,tolerance?8:7.5);
    }assert.deepEqual(premiums[0],premiums[1]);
});

test('recorded flexibility ignores contract end only, keeps historical changes, departure and cycle boundaries',()=>{
    const base={hmeromhnia_proslhpshs:'2025-09-16',hmeromhnia_isxyos_oron_ergasias_apo:'2026-04-01',
        hmeromhnia_lhxhs_symbashs:'2026-09-30',evelikth_proselefsh:120};
    const future={...base,hmeromhnia_isxyos_oron_ergasias_apo:'2026-12-01',evelikth_proselefsh:0};
    const current={...future,evelikth_proselefsh:0};
    assert.equal(recordedFlexibleArrival('2026-11-28',[base,future],current),120);
    assert.equal(recordedFlexibleArrival('2026-11-28',[base],{...base,evelikth_proselefsh:0}),120);
    assert.equal(recordedFlexibleArrival('2026-12-01',[base,future],current),0);
    assert.equal(recordedFlexibleArrival('2026-03-31',[base,future],current),null);
    assert.equal(recordedFlexibleArrival('2026-11-28',[{...base,hmeromhnia_apoxorhshs:'2026-10-31'}],
        {...current,hmeromhnia_apoxorhshs:'2026-10-31'}),null);
    assert.equal(recordedFlexibleArrival('2026-12-05',[base,{...future,hmeromhnia_proslhpshs:'2026-12-01',evelikth_proselefsh:0}],
        {...current,hmeromhnia_proslhpshs:'2026-12-01'}),0);
});

test('approved orphan refreshes exact payable and actual minutes without changing raw cards; stale approvals are rejected',()=>{
    for(const type of ['START_ONLY','END_ONLY'])for(const reducesPay of [true,false])for(const tolerance of [0,30]){
        const source=row({cards_apo_ora_01:type==='START_ONLY'?'10:00':'',cards_eos_ora_01:type==='END_ONLY'?'18:00':'',cards_ores_ergasias:0,
            compensation_breakdown_apologistika:{payable:{payableMinutes:0,payableHours:0}}});
        const original=structuredClone(source),employee=profile();
        const approval=resolveOrphanCardResolution({row:source,contextRows:[source],effectiveEmployee:employee,
            manualInterval:{start:'10:00',end:'18:00'},riskAcknowledged:true});
        assert.equal(approval.canApprove,true);
        const result=hooks.buildApprovedOrphanDailyDerivedUpdate({row:source,effectiveEmployee:employee,argiesDateSet:new Set(),
            approvedOrphanResolution:approval,companySettings:{apoysies_meionoyn_apodoxes:reducesPay,
                xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta:tolerance}});
        const pay=result.derivedUpdate.compensation_breakdown_apologistika.payable;
        assert.equal(pay.actualMinutes,450);assert.equal(pay.payableMinutes,tolerance||!reducesPay?480:450);
        assert.deepEqual(source,original);
        assert.equal(isApprovedOrphanResolution(result.workingRow),true);
        const stale={...result.workingRow,[type==='START_ONLY'?'cards_apo_ora_01':'cards_eos_ora_01']:type==='START_ONLY'?'10:01':'18:01'};
        assert.equal(isApprovedOrphanResolution(stale),false);
        assert.equal(hooks.getPayrollDailyWorkMinutes(stale,employee),0);
    }
});

test('November 28 shape: post-expiry recorded 120-minute flexibility does not itself require an accounting book',()=>{
    const {resolveEffectiveEmploymentProfileForReviewDate:resolve}=require('./apasxoliseisBorrowedEmploymentProfileResolverService');
    const {buildEmploymentDailyPreliminaryUpdate}=require('./apasxoliseisEmploymentDailyCalculationAdapterService');
    const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
    const terms={...completeSyntheticEmploymentTerms({evelikth_proselefsh:120}),hmeromhnia_proslhpshs:'2025-09-16',
        hmeromhnia_isxyos_oron_ergasias_apo:'2026-04-01',hmeromhnia_lhxhs_symbashs:'2026-09-30',
        hmeromhnia_isxyos_oron_ergasias_eos:null,afora_allagh_oron_ergasias:true};
    for(const version of [undefined,1])for(const flexible of [0,120])for(const [arrival,needsBook]of [['09:59',true],['10:04',flexible===0],['12:00',flexible===0],['12:01',true]]){
        const history=[{...terms,evelikth_proselefsh:flexible,employment_profile_schema_version:version}];
        const effective=resolve({reviewDate:'2026-11-28',normalHistory:history,normalEmployee:{...terms,evelikth_proselefsh:0,
            hmeromhnia_isxyos_oron_ergasias_apo:'2026-12-01'}});
        assert.equal(effective.evelikth_proselefsh,flexible);assert.equal(effective.history_terms_unavailable,true);
        const result=buildEmploymentDailyPreliminaryUpdate({row:row({cards_apo_ora_01:arrival,cards_eos_ora_01:'18:03'}),
            effectiveEmployee:effective,argiesDateSet:new Set(),operations:hooks.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS});
        assert.equal(result.update.apologistiko_biblio,needsBook,`${version}/${flexible}/${arrival}`);
    }
});
