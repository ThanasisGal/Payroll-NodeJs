'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const numbers=require('../../../public/js/ergazomenoi/programmata/employmentReviewNumbers');
const reports=require('./apasxoliseisEmploymentReviewReportService');
const {buildEmploymentPeriodFrozenSnapshot,projectFrozenReview}=require('./apasxoliseisPeriodFrozenSnapshotService');
const Period = require('../../models/apasxoliseisPeriodControl');
const {detectPayrollPhasesForDateRange}=require('../kinhseis/phaseDetectorService');
const {completeSyntheticEmploymentTerms}=require('../../../test/fixtures/employeeCompleteProfileFixture');
const {CALCULATION_SEMANTICS_VERSION}=require('../../utils/ergazomenoi/payrollCalculationSemantics');
const minuteRows=()=>[...Array(15).fill(480),464,461].map((minutes,index)=>{
 const row={...Object.fromEntries(reports.DAILY_NUMBER_FIELDS.map(([field])=>[field,0])),
  _id:String(index+1).padStart(24,'0'),team:'THA',company_kod:'610000000000000000000001',ypokatasthma:'0000',kodikos:'0001',
  hmeromhnia:`2026-11-${String(index+1).padStart(2,'0')}`,employeeName:'Συνθετικός εργαζόμενος',
  kathgoria_ergasias:'ΕΡΓ',kathgoria_ergasias_apologistika:'ΕΡΓ',ores_ergasias:8,cards_ores_ergasias:minutes/60,
  apo_ora_01:'10:00',eos_ora_01:'18:00',cards_apo_ora_01:'10:00',cards_eos_ora_01:`${Math.floor((600+minutes)/60)}:${String((600+minutes)%60).padStart(2,'0')}`,
  ores_ergasias_apologistika:Number((minutes/60).toFixed(2)),ores_pragmatikhs_ergasias_apologistika:Number((minutes/60).toFixed(2)),
  ores_apoysias_apologistika:(480-minutes)/60,history_terms_unavailable:true};
 row.compensation_breakdown_apologistika={history_terms_unavailable:true,calculation_semantics_version:CALCULATION_SEMANTICS_VERSION,
  payable:numbers.buildPayableResult(row,{companySettings:{apoysies_meionoyn_apodoxes:true},actualWorkMinutes:minutes,absenceMinutes:480-minutes})};
 return row;
});
test('8125 exact minutes aggregate once to 135.42 in shared results, Excel, PDF, new frozen snapshot and downstream payroll',async t=>{
 const findControls = t.mock.method(Period, 'find', () => ({ lean: async () => [] }));
 const rows=minuteRows(),before=JSON.stringify(rows),report=reports.buildEmploymentReviewReportProjection({rows});
 assert.equal(numbers.sum(rows.map(row=>numbers.payableResult(row).payableMinutes)),8125);
 assert.equal(report.summary.totals.ores_ergasias_apologistika,135.42);
 assert.equal(report.employees[0].totals.ores_ergasias_apologistika,135.42);
 assert.equal(reports.buildEmploymentReviewWorkbook(report).getWorksheet('ΣΥΝΟΛΑ ΑΝΑ ΕΡΓΑΖΟΜΕΝΟ').getRow(2).getCell(3).value,135.42);
 const frozen=buildEmploymentPeriodFrozenSnapshot({scope:{team:'THA',company_kod:rows[0].company_kod,ypokatasthma:'0000'},dailyResults:rows});
 assert.equal(projectFrozenReview(frozen.snapshot).rows.reduce((sum,row)=>sum+row.compensation_breakdown_apologistika.payable.payableMinutes,0),8125);
 assert.deepEqual(frozen.snapshot.calculation_semantics_versions,[CALCULATION_SEMANTICS_VERSION]);
 const payroll=await detectPayrollPhasesForDateRange({team:'THA',company_kod:rows[0].company_kod,kodikos:'0001',
  apo:'2026-11-01',eos:'2026-11-17',asOfDate:'2026-11-30',preparedContext:{employee:{...completeSyntheticEmploymentTerms(),kodikos:'0001',karta_ergasias:true,hmeromhnia_proslhpshs:'2025-09-16'},
   contractStatusHistoryRows:[],workingTermsHistoryRows:[],rows}});
 assert.equal(findControls.mock.callCount(), 1);
 assert.equal(Math.round(payroll.phases.flatMap(phase=>phase.daily).reduce((sum,day)=>sum+day.payHours*60,0)),8125);
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'payroll114-results-'));
 for(const dossier of [false,true]){const doc=reports.buildEmploymentReviewPdf(report,{dossier}),chunks=[];doc.on('data',chunk=>chunks.push(chunk));
  const done=new Promise((resolve,reject)=>{doc.on('end',resolve);doc.on('error',reject);});doc.end();await done;
  const file=path.join(folder,String(dossier)+'.pdf');fs.writeFileSync(file,Buffer.concat(chunks));
  assert.match(execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8'}),/135[.,]42/);
 }
 assert.equal(JSON.stringify(rows),before);
});
test('FINALIZED is visible independently of historical uncertainty without changing numbers, validity or locks',async()=>{
 const source={...minuteRows()[0],is_locked:true},before=JSON.stringify(source);
 const report=reports.buildEmploymentReviewReportProjection({rows:[source],metadata:{periodStatus:'FINALIZED'}});
 assert.equal(report.daily[0].resultStatus,'Οριστικοποιημένο · εκκρεμεί τεκμηρίωση Ιστορικού');
 assert.equal(report.daily[0].validity.ores_ergasias_apologistika,'DOCUMENTED');
 assert.equal(report.daily[0].values.ores_ergasias_apologistika,8);
 const sheet=reports.buildEmploymentReviewWorkbook(report).getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ');
 assert.match(sheet.getRow(2).getCell(2).value,/Οριστικοποιημένο.*Ιστορικού/);
 assert.equal(JSON.stringify(source),before);
});
