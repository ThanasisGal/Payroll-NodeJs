'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const filename=path.join(__dirname,'stage3SequentialBackend.e2e.mongo.js');let source=fs.readFileSync(filename,'utf8');
source=source.replace('index<11','index<12').replace('countDocuments(scope),11','countDocuments(scope),12');
source=source.replace("index===3&&key==='2026-10-01'","(index===3&&key==='2026-10-01'||index===11&&key==='2026-10-02')");
source=source.replace("    originalFlag=controller.bulkRestBackendValidated;",`    await employees.ProdhlomenaOrariaModel.collection.updateOne({...scope,kodikos:'0001',hmeromhnia:new Date('2026-09-29')},{$set:{adeia_apologistika:true,kathgoria_adeias_apologistika:'ΑΔΚΑΝ',is_locked:true}});
    originalFlag=controller.bulkRestBackendValidated;`);
const a=source.indexOf("        const applied=await invoke('applyWeeklyHrStage3Bulk'");const b=source.indexOf('\n    }',a);if(a<0||b<0)throw Error('TARGETED_FIXTURE_CHANGED');source=source.slice(0,a)+'        return preview;'+source.slice(b);
const start=source.indexOf("    await perform('A_LEAVE'");const end=source.indexOf("})().catch(error=>",start);
source=source.slice(0,start)+`
    const target=await employees.ProdhlomenaOrariaModel.findOne({...scope,kodikos:'0012',hmeromhnia:new Date('2026-10-02')}).lean();assert.ok(target);
    const controlBefore=await period.findOne({...scope,period_start:new Date('2026-10-01')}).lean();
    const prior=await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:target._id}}).sort({_id:1}).lean();
    operation='STAGE1';
    const saved=await invoke('saveWeeklyHrStage1DailyClassificationsBulk',session,{ypokatasthma:'0000',period_start:'2026-10-01',period_end:'2026-10-31',reason:'Χαρακτηρισμός επιλεγμένων ημερών κατόπιν ελέγχου και επιβεβαίωσης από το HR.',changes:[{row_id:String(target._id),classification:'SICKNESS',kathgoria_adeias_apologistika:'ΑΔΚΑΝ'}]});
    assert.equal(saved.saved_count,1,JSON.stringify(saved));assert.equal(saved.reassessment_pending,undefined,JSON.stringify(saved));assert.deepEqual(saved.reassessed_periods,['2026-10-01']);
    assert.equal(calculations['STAGE1:2026-10-01'],1);assert.equal(calculations['STAGE1:2026-09-01'],undefined);
    const after=await employees.ProdhlomenaOrariaModel.findById(target._id).lean();assert.equal(after.astheneia_apologistika,true);assert.equal(after.kathgoria_adeias_apologistika,'ΑΔΚΑΝ');
    const control=await period.findById(controlBefore._id).lean();assert.equal(control.historical_reconstruction_version,controlBefore.historical_reconstruction_version+1);
    const fp=await require('../../server/services/ergazomenoi/apasxoliseisHistoricalPeriodReconstructionService').calculateHistoricalFingerprints({scope:control});
    for(const kind of ['source','dependency','holiday_dependency','result'])assert.equal(control['historical_'+kind+'_fingerprint'],fp[kind+'_fingerprint'],kind);
    const current=await employees.ProdhlomenaOrariaModel.find({...scope,_id:{$ne:target._id}}).lean();
    for(const row of prior){const next=current.find(value=>String(value._id)===String(row._id));for(const field of ['adeia_apologistika','astheneia_apologistika','apousia_apologistika','repo_apologistika','kathgoria_adeias_apologistika'])assert.deepEqual(next[field],row[field],row.kodikos+':'+field);}
    const cell=leaveCells.find(cell=>cell.employee_kodikos==='0004'&&cell.decision_date==='2026-10-01');assert.ok(cell);
    const nextPreview=await perform('NEXT_PREVIEW','LEAVE',[cell]);assert.ok(nextPreview.approval);
    console.log('STAGE1_REASSESSMENT_NEXT_PREVIEW_PASS',JSON.stringify({versionBefore:controlBefore.historical_reconstruction_version,versionAfter:control.historical_reconstruction_version,calculations,preserved:true,nextPreview:true}));
`+source.slice(end);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(source,filename);
