 'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const create = require('./crossPeriodRestSwal');
for(const action of ['CLASSIFY','UNDO','TRANSFER']) for(const outcome of ['SAVED_REASSESSED','SAVED_NO_REASSESSMENT'])
test(`explicit success notice ${action} ${outcome}`,async()=>{
 const dialogs=[];let show=0,hide=0;
 const run=create({enabled:true,showDialog:async options=>{dialogs.push(options);return options.showCancelButton?{isConfirmed:true,value:'Εγκεκριμένη αιτιολογία'}:{};},
 swal:{showLoading(){},close(){}},loader:{show(){show++;},hide(){hide++;}},preview:async()=>({affectedPeriods:[]}),
 execute:async()=>({actionSaved:true,outcome})});
 await run({action});assert.equal(dialogs.filter(d=>d.showCancelButton).length,1);assert.equal(dialogs.at(-1).title,'Η πράξη ολοκληρώθηκε');
 assert.match(dialogs.at(-1).text,/αποθηκεύτηκε/);assert.equal(dialogs.at(-1).confirmButtonText,'Κλείσιμο');assert.equal(show,1);assert.equal(hide,1);
});
