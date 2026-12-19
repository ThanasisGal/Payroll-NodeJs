'use strict';
const {createRequire}=require('node:module');
const req=createRequire(process.cwd()+'/package.json');
const {test,mock}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const mongoose=req('mongoose');
mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
req('./test/fixtures/forbidRealSettlementMongo').forbidRealSettlementMongo(mock);
const numbers=req('./public/js/ergazomenoi/programmata/employmentReviewNumbers');
const reports=req('./server/services/ergazomenoi/apasxoliseisEmploymentReviewReportService');
const {buildDailyCompensationBreakdown}=req('./server/services/ergazomenoi/apasxoliseisDailyCompensationBreakdownService');
const ExcelJS=req('exceljs');
test('single synthetic absence parameter comparison across shared results and actual exports',async()=>{
 const row={...Object.fromEntries(reports.DAILY_NUMBER_FIELDS.map(([key])=>[key,0])),
  _id:'synthetic',company_kod:'SYNTHETIC',kodikos:'SYNTHETIC',employeeName:'Συνθετικός εργαζόμενος',
  hmeromhnia:'2026-06-03',ypokatasthma:'0000',kathgoria_ergasias:'ΕΡΓ',kathgoria_ergasias_apologistika:'ΕΡΓ',
  ores_ergasias:8,cards_ores_ergasias:457/60,cards_apo_ora_01:'08:00',cards_eos_ora_01:'15:37',
  apo_ora_01:'08:00',eos_ora_01:'16:00',apo_ora_01_apologistika:'08:00',eos_ora_01_apologistika:'15:37',
  ores_ergasias_apologistika:7.62,ores_pragmatikhs_ergasias_apologistika:7.62,ores_apoysias_apologistika:0.38,
  ores_nyxtas_apologistika:1,ores_yperergasias_apologistika:0.1,ores_nominhs_yperorias_apologistika:0.1,
  ores_paranomhs_yperorias_apologistika:0.1};
 const baseline=structuredClone(row),observed=[];
 for(const flag of [true,false]){
  const companySettings={apoysies_meionoyn_apodoxes:flag};
  const compensation=buildDailyCompensationBreakdown({row,companySettings,paidHourlyRate:10,legalHourlyRate:8,
   sixthDayHours:1,weeklyIllegalOvertimeHours:0.1,actualWorkMinutes:457,absenceMinutes:23,calculatedWorkHoursAuthoritative:true});
  const report=reports.buildEmploymentReviewReportProjection({rows:[{...row,compensation_breakdown_apologistika:compensation}],companySettings,
   metadata:{companyName:'Συνθετική εταιρεία',periodStart:'2026-06-01',periodEnd:'2026-06-30'}});
  const workbook=reports.buildEmploymentReviewWorkbook(report);
  const loaded=new ExcelJS.Workbook();await loaded.xlsx.load(await workbook.xlsx.writeBuffer());
  const sheet=loaded.getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ');
  const excelWork=sheet.getRow(2).getCell(7).value,excelAbsence=sheet.getRow(2).getCell(8).value;
  const pdfTexts=[];
  for(const dossier of [false,true]){
   const doc=reports.buildEmploymentReviewPdf(report,{dossier});const chunks=[];
   doc.on('data',chunk=>chunks.push(chunk));
   const done=new Promise((resolve,reject)=>{doc.on('end',resolve);doc.on('error',reject);});doc.end();await done;
   const filename='/tmp/payroll-absence-'+String(flag)+'-'+String(dossier)+'.pdf';
   fs.writeFileSync(filename,Buffer.concat(chunks));
   const pdfText=execFileSync('pdftotext',['-layout',filename,'-'],{encoding:'utf8'});
   assert.match(pdfText,flag ? /7[.,]62/ : /8[.,]00/);assert.match(pdfText,flag ? /0[.,]38/ : /0[.,]00/);pdfTexts.push(true);
  }
  assert.deepEqual(row,baseline);
  assert.equal(report.employees[0].totals.ores_ergasias_apologistika,flag ? 7.62 : 8);
  assert.equal(report.summary.totals.ores_ergasias_apologistika,flag ? 7.62 : 8);
  assert.equal(report.summary.totals.ores_apoysias_apologistika,flag ? 0.38 : 0);
  assert.equal(excelWork,flag ? 7.62 : 8);assert.equal(excelAbsence,flag ? 0.38 : 0);
  observed.push({flag,uiHours:numbers.dailyNumber({...row,compensation_breakdown_apologistika:compensation},'ores_ergasias_apologistika'),
   uiAbsence:numbers.dailyNumber({...row,compensation_breakdown_apologistika:compensation},'ores_apoysias_apologistika'),
   dailyHours:report.daily[0].values.ores_ergasias_apologistika,
   employeeHours:report.employees[0].totals.ores_ergasias_apologistika,
   grandHours:report.summary.totals.ores_ergasias_apologistika,excelWork,excelAbsence,pdfs:pdfTexts,
   actualHours:compensation.hours.actualWorkHours,baseAmount:compensation.amounts.baseActualWorkAmount,grossAmount:compensation.amounts.grossWorkAmount,
   independentHours:compensation.hours,components:compensation.components});
 }
 assert.deepEqual(observed[0].independentHours,observed[1].independentHours);
 assert.deepEqual(observed[0].components,observed[1].components);
 assert.equal(observed[0].grossAmount,79.37); assert.equal(observed[1].grossAmount,83.2);
 const locked={...row,is_locked:true,compensation_breakdown_apologistika:{payable:numbers.buildPayableResult(row,{companySettings:{apoysies_meionoyn_apodoxes:true},actualWorkMinutes:457,absenceMinutes:23})}};
 assert.equal(numbers.buildPayableResult(locked,{companySettings:{apoysies_meionoyn_apodoxes:false}}).payableMinutes,457);
 for(const extra of [{repo:true},{adeia_apologistika:true},{astheneia_apologistika:true},{kathgoria_ergasias_apologistika:'ΜΕ'},{ores_apoysias_apologistika:null}]) {
  assert.equal(numbers.buildPayableResult({...row,...extra},{companySettings:{apoysies_meionoyn_apodoxes:false},actualWorkMinutes:457,absenceMinutes:23}).paidAbsenceHours,0);
 }
 assert.equal(numbers.buildPayableResult(row,{companySettings:{apoysies_meionoyn_apodoxes:false}}).paidAbsenceHours,0);
 const acorn=req('acorn'),vm=require('node:vm');
 const uiSource=fs.readFileSync(process.cwd()+'/public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js','utf8');
 const rendererNames=new Set(['num','hours','escapeHtml','effectiveWorkHoursValue','stage4WorkMinutes','formatStage4HoursMinutes','renderStage4DecimalHours','renderStage4HoursValue','renderHoursCell','searchPayableSeconds']);
 const rendererSource=acorn.parse(uiSource,{ecmaVersion:'latest'}).body.filter(node=>node.type==='FunctionDeclaration'&&rendererNames.has(node.id.name)).map(node=>uiSource.slice(node.start,node.end)).join('\n');
 const uiContext=vm.createContext({EmploymentReviewNumbers:numbers});vm.runInContext(rendererSource,uiContext);
 const scenarios=[
  {name:'HR full absence',extra:{apousia_apologistika:true,hmeres_apoysias_apologistika:1,cards_apo_ora_01:'',cards_eos_ora_01:'',cards_ores_ergasias:0,ores_ergasias_apologistika:8,ores_pragmatikhs_ergasias_apologistika:0,ores_apoysias_apologistika:8},minutes:0,expected:[0,0],absence:[8,8]},
  ...['PAID','UNPAID'].map(category=>({name:'hourly '+category,extra:{kathgoria_adeias_apologistika:category,egkekrimenh_oroadeia_apologistika:true,explicit_hourly_leave_hours:1,egkekrimena_diastimata_oroadeias_apologistika:[{apo_lepto:720,eos_lepto:780}],ores_ergasias_apologistika:6,ores_pragmatikhs_ergasias_apologistika:6,ores_apoysias_apologistika:1},minutes:360,expected:[6,7],absence:[1,0]})),
  {name:'hourly without residual',extra:{egkekrimenh_oroadeia_apologistika:true,explicit_hourly_leave_hours:1,egkekrimena_diastimata_oroadeias_apologistika:[{apo_lepto:720,eos_lepto:780}],ores_ergasias_apologistika:7,ores_pragmatikhs_ergasias_apologistika:7,ores_apoysias_apologistika:0},minutes:420,expected:[7,7],absence:[0,0]}
 ];
 for(const scenario of scenarios)for(const [index,flag]of [true,false].entries()){
  const source={...row,...scenario.extra},unchanged=structuredClone(source);
  const remainder=numbers.remainingAbsenceMinutes(source,scenario.minutes);
  const payable=numbers.buildPayableResult(source,{companySettings:{apoysies_meionoyn_apodoxes:flag},actualWorkMinutes:scenario.minutes,absenceMinutes:remainder});
  const projected={...source,compensation_breakdown_apologistika:{payable}};
  const report=reports.buildEmploymentReviewReportProjection({rows:[projected]});
  const expected=scenario.expected[index],absence=scenario.absence[index];
  assert.equal(numbers.dailyNumber(projected,'ores_ergasias_apologistika'),expected,scenario.name);
  assert.equal(numbers.dailyNumber(projected,'ores_apoysias_apologistika'),absence,scenario.name);
  assert.equal(report.summary.totals.ores_ergasias_apologistika,expected);
  const sheet=reports.buildEmploymentReviewWorkbook(report).getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ');
  assert.equal(sheet.getRow(2).getCell(7).value,expected);assert.equal(sheet.getRow(2).getCell(8).value,absence);
  const recap=reports.buildEmploymentReviewWorkbook(report).getWorksheet('ΑΝΑΚΕΦΑΛΑΙΩΣΗ');assert.equal(recap.getRow(3).getCell(3).value,expected);
  assert.match(uiContext.renderHoursCell(projected),new RegExp(expected.toFixed(2).replace('.','[.,]')));
  if(expected>0)assert.match(uiContext.renderHoursCell(projected),new RegExp(String(expected).padStart(2,'0')+':00'));
  for(const dossier of [false,true]){const doc=reports.buildEmploymentReviewPdf(report,{dossier}),chunks=[];doc.on('data',c=>chunks.push(c));const done=new Promise((resolve,reject)=>{doc.on('end',resolve);doc.on('error',reject);});doc.end();await done;const filename='/tmp/payroll-final-'+index+'-'+dossier+'.pdf';fs.writeFileSync(filename,Buffer.concat(chunks));const text=execFileSync('pdftotext',['-layout',filename,'-'],{encoding:'utf8'});assert.match(text,new RegExp(expected.toFixed(2).replace('.','[.,]')));}
  assert.deepEqual(source,unchanged);
  const frozen={...projected,is_locked:true,apousia_apologistika:!source.apousia_apologistika};
  assert.deepEqual(numbers.buildPayableResult(frozen,{companySettings:{apoysies_meionoyn_apodoxes:!flag}}),payable);
 }
 const basePayable=numbers.buildPayableResult(row,{companySettings:{apoysies_meionoyn_apodoxes:false},actualWorkMinutes:457,absenceMinutes:23});
 assert.match(uiContext.renderHoursCell({...row,compensation_breakdown_apologistika:{payable:basePayable}}),/08:00/);
 console.log('TRUE PASS; FALSE PASS; UI/XLSX/simple PDF/dossier PDF/totals/gross amounts PASS; source and premium facts unchanged; locked snapshot retained');
 assert.equal(observed[0].uiHours,457/60);assert.equal(observed[0].uiAbsence,23/60);
 assert.equal(observed[1].uiHours,8);assert.equal(observed[1].uiAbsence,0);
});
