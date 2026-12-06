'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const service=require('./apasxoliseisEmploymentReviewReportService');
const {reviewTotalsRow}=require('../../../test/fixtures/employmentReviewTotalsFixture');
test('all exports preserve known grand sums, true zero and genuinely unknown components',async()=>{
 const family=['yperergasias','nominhs_yperorias','paranomhs_yperorias'];
 const suffix=['','_nyxtas','_argion','_argion_nyxtas'];
 const make=(code,scale,policy)=>reviewTotalsRow({_id:code,kodikos:code,employeeName:'Συνθετικός '+code,hmeromhnia:'2026-10-01',policy,
  ores_prostheths_ergasias_apologistika:scale*2,
  ...Object.fromEntries(family.flatMap(f=>suffix.map((s,i)=>['ores_'+f+s+'_apologistika',scale*(i+1)])))});
 const rows=[make('0001',1,{classification:'SIXTH',sixthDayHours:6,sixthDayRate:30}),make('0002',.5,{classification:'SEVENTH',seventhDayHours:7}),make('0003',0,{})];
 const before=structuredClone(rows),report=service.buildEmploymentReviewReportProjection({rows});
 const totals=report.summary.totals;assert.equal(totals.ores_prostheths_ergasias_apologistika,3);assert.equal(totals.sixthDayHours,6);assert.equal(totals.seventhDayHours,7);
 for(const field of family.flatMap(f=>suffix.map(s=>'ores_'+f+s+'_apologistika')))assert.equal(totals[field],report.employees.reduce((sum,e)=>sum+e.totals[field],0));
 const book=service.buildEmploymentReviewWorkbook(report),daily=book.getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ'),recap=book.getWorksheet('ΑΝΑΚΕΦΑΛΑΙΩΣΗ');
 const grand=daily.getRow(daily.rowCount),recapGrand=recap.getRow(recap.rowCount);
 assert.deepEqual([11,12,13].map(c=>grand.getCell(c).value),[3,6,7]);assert.deepEqual([7,8,9].map(c=>recapGrand.getCell(c).value),[3,6,7]);
 for(const c of [14,15,16])assert.equal(grand.getCell(c).value,'Σύνολο: 15,00\nΑπλή: 1,50\nΝύχτα: 3,00\nΑργία: 4,50\nΑργία+Νύχτα: 6,00');
 const zero=service.buildEmploymentReviewReportProjection({rows:[rows[2]]});const zeroSheet=service.buildEmploymentReviewWorkbook(zero).getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ');assert.equal(zeroSheet.getRow(zeroSheet.rowCount).getCell(11).value,0);assert.equal(zeroSheet.getRow(zeroSheet.rowCount).getCell(11).numFmt,'0.00');
 const missing=service.buildEmploymentReviewReportProjection({rows:[rows[0],{...rows[1],ores_prostheths_ergasias_apologistika:null,ores_yperergasias_nyxtas_apologistika:null}]});
 assert.equal(missing.summary.totals.ores_prostheths_ergasias_apologistika,null);const mb=service.buildEmploymentReviewWorkbook(missing);const md=mb.getWorksheet('ΗΜΕΡΗΣΙΑ ΣΤΟΙΧΕΙΑ'),mr=mb.getWorksheet('ΑΝΑΚΕΦΑΛΑΙΩΣΗ');assert.equal(md.getRow(md.rowCount).getCell(11).value,'Μη διαθέσιμο');assert.equal(mr.getRow(mr.rowCount).getCell(7).value,'Μη διαθέσιμο');
 assert.match(service.buildSimplePdfSummaryRows(missing).grandTotal.overwork,/Νύχτα: Μη διαθέσιμο/);assert.equal(service.buildSimplePdfSummaryRows(missing).grandTotal.extra,'Μη διαθέσιμο');
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 for(const dossier of [false,true]){
  const doc=service.buildEmploymentReviewPdf(report,{dossier}),chunks=[];const done=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.on('end',resolve);doc.on('error',reject);});doc.end();await done;
  const pdf=await pdfjs.getDocument({data:new Uint8Array(Buffer.concat(chunks)),useSystemFonts:true}).promise;let text='';for(let p=1;p<=pdf.numPages;p++)text+=(await (await pdf.getPage(p)).getTextContent()).items.map(v=>v.str).join(' ');
  assert.match(text,/ΓΕΝΙΚΑ ΣΥΝΟΛΑ/);assert.match(text,/15,00/);assert.match(text,/1,50/);assert.match(text,/6\.00/);assert.match(text,/7\.00/);await pdf.destroy();
 }
 assert.deepEqual(rows,before);console.log('GRAND_TOTALS_EXCEL_RECAP_PDF_DOSSIER_PASS');
});
