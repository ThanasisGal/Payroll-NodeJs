'use strict';
// One shared real transaction fixture for the newly generalized classification seam.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const file=path.join(__dirname,'stage3BulkRestAtomic.mongo.js');
let code=fs.readFileSync(file,'utf8');
code=code.replace('for(const failAfter of [0,2]){',"for(const [classification,failAfter] of [['REST_REPO',0],['LEAVE',0],['SICKNESS',0],['ABSENCE',0],['NON_WORK',0],['ABSENCE',2]]){");
code=code.replace('const ctx=context({full:true,',"const ctx=context({full:classification!=='NON_WORK',");
code=code.replace("allowed_classifications:['REST_REPO']",'allowed_classifications:[classification]');
code=code.replace("final_classification:'REST_REPO',items", "final_classification:classification,leave_category:['LEAVE','SICKNESS'].includes(classification)?'ΑΔΚΑΝ':'',items");
code=code.replace('  let approvals=0,writes=0,commits=0;',`  const before=await daily.find({_id:{$in:contexts.map(ctx=>ctx.row._id)}}).sort({_id:1}).lean();
  const unselected=await daily.create({...contexts[0].row,_id:new mongoose.Types.ObjectId().toString(),kodikos:'UNSELECTED',is_locked:true,adeia_apologistika:true,kathgoria_adeias_apologistika:'ΑΔΚΑΝ'});
  const preserved=await daily.findById(unselected._id).lean();
  const bulkId='unified-'+new mongoose.Types.ObjectId();
  let approvals=0,writes=0,commits=0;`);
code=code.replace("bulk_request_id:'bulk-'+new mongoose.Types.ObjectId()",'bulk_request_id:bulkId');
code=code.replace("classification:'REST_REPO',reason:","classification,leave_category:command.leave_category,reason:");
code=code.replace("final_classification:'REST_REPO',after_stage",'final_classification:classification,after_stage');
const start=code.indexOf('  if(failAfter){'),end=code.indexOf("  assert.equal(approvals,1);",start);
code=code.slice(0,start)+`  if(failAfter){
    await assert.rejects(apply(),/INJECTED_BULK_FAILURE/);
    assert.deepEqual(await daily.find({_id:{$in:contexts.map(ctx=>ctx.row._id)}}).sort({_id:1}).lean(),before);
    assert.equal(await audit.countDocuments(scope),0);assert.equal(commits,0);
  }else{
    const result=await apply();assert.equal(result.applied_count,2);assert.equal(commits,1);
    for(const ctx of contexts){
      const saved=await daily.findById(ctx.row._id).lean();
      const expected=require(base+'/apasxoliseisCanonicalDailyClassificationWriterService').planCanonicalDailyClassification({row:ctx.row,classification,leave_category:command.leave_category});
      for(const [field,value] of Object.entries(expected))assert.deepEqual(saved[field],value,classification+':'+field);
    }
    const auditCount=await audit.countDocuments(scope);
    assert.equal((await apply()).idempotent,true);
    assert.equal(await audit.countDocuments(scope),auditCount);
  }
  assert.deepEqual(await daily.findById(unselected._id).lean(),preserved);
`+code.slice(end);
code=code.replace("'REAL_BULK_ATOMIC_PASS'","'REAL_UNIFIED_CLASSIFICATION_PASS'").replace('{failAfter,approvals,commits,workers:2,periods:2}','{classification,failAfter,approvals,commits,workers:2,periods:2}');
const loaded=new Module(file,module);loaded.filename=file;loaded.paths=Module._nodeModulePaths(__dirname);loaded._compile(code,file);
