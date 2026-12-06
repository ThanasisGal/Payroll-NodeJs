'use strict';
// Explicit offline benchmark of complete server handlers and JSON serialization.
// Reuses the existing full-week business fixture; all persistence is in memory.
// Source manifests pin the original 1.11.0 and PR #447 / ceb97870d.
// The earlier four-source 089571487 comparison remains reproducible as well.
// See docs/reviews/payroll-whole-operation-performance-2026-12-06.json for commands.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict'),inspector=require('node:inspector');
const ROOT=path.resolve(__dirname,'../..'),req=Module.createRequire(ROOT+'/package.json');
const option=name=>{const index=process.argv.indexOf(name);return index>=0?process.argv[index+1]:null;};
const OUT=path.resolve(option('--output-dir')||path.join(require('node:os').tmpdir(),'payroll-whole-operation-benchmark'));
const BASELINE=path.resolve(option('--baseline-dir')||OUT);
fs.mkdirSync(OUT,{recursive:true,mode:0o700});

const mongoose=req('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
const net=require('node:net');net.Socket.prototype.connect=()=>{throw Error('NETWORK_FORBIDDEN');};globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
const n=Number(process.argv[2]||30),label=process.argv[3]||'optimized';assert.ok([11,30,55,1000].includes(n));
assert.match(label,/^(baseline|optimized)(?:-[a-zA-Z0-9]+)*$/);
const baselineHashes={"contract": "0563ec326e5af3fc643320ff82f16d08a155e9401909af8548605a1b29f90808", "temporal": "5a5ba35a6b9360a78a99155ff93c1bdfade2be919f2951fc4cca9d36f29ac43a", "boundary": "c31c4c14854a3d04542aeb73d23da4976cc501de2caeed018e7a687cc686c301", "controller": "3161805da93136ddb711d837071a2fb7c683a5830969d00c0e9f29c849435f8f"};
function baselineSource(name){const source=fs.readFileSync(path.join(BASELINE,name+'-baseline.js'),'utf8');assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),baselineHashes[name],name+' pinned source');return source;}
if(process.argv.includes('--uncached'))process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED='false';
let sourceCommit = 'working-tree';
if (option('--source-dir')) {
 const directory=path.resolve(option('--source-dir')),manifest=JSON.parse(fs.readFileSync(directory+'/manifest.json','utf8'));
 assert.ok(['1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2','ceb97870de5de41734e32552512ced33459a4554'].includes(manifest.commit));
 const crypto=require('node:crypto'),snapshots=new Map(),pinned=require('./payrollWholeOperationSources.json')[manifest.commit];
 assert.deepEqual(manifest.files,pinned,'complete pinned source manifest');
 for(const [relative,hash]of Object.entries(manifest.files)){
  assert.match(relative,/^server\/[a-zA-Z0-9_/.]+\.js$/);assert.ok(!relative.includes('..'));
  const buffer=fs.readFileSync(path.join(directory,relative));
  assert.equal(crypto.createHash('sha256').update(buffer).digest('hex'),hash,relative+' pinned Git source');snapshots.set(path.join(ROOT,relative),buffer);
 }
 const read=fs.readFileSync;
 fs.readFileSync=function(file,...args){const buffer=snapshots.get(path.resolve(String(file)));if(!buffer)return read.call(this,file,...args);const encoding=typeof args[0]==='string'?args[0]:args[0]?.encoding;return encoding?buffer.toString(encoding):Buffer.from(buffer);};
 sourceCommit=manifest.commit;
} else if(label.startsWith('baseline')){
 sourceCommit='089571487a45b42cea0517261c112e0fed006216';
 for(const [relative,snapshot]of [['./server/utils/ergazomenoi/employmentProfileContract','contract'],['./server/utils/ergazomenoi/employmentProfileTemporal','temporal'],['./server/services/ergazomenoi/wtoDailyDeferredBoundaryContextService','boundary']]){
  const name=req.resolve(relative),m=new Module(name,module);m.filename=name;m.paths=Module._nodeModulePaths(path.dirname(name));m._compile(baselineSource(snapshot),name);require.cache[name]=m;
 }
 const originalRead=fs.readFileSync,controllerPath=req.resolve('./server/controllers/ergazomenoi/erganhController'),controllerSource=baselineSource('controller');
 const nativeLoad=Module._load;
 Module._load=function(name,parent,main){
  if(Module._resolveFilename(name,parent)===controllerPath){if(!require.cache[controllerPath]){const m=new Module(controllerPath,module);m.filename=controllerPath;m.paths=Module._nodeModulePaths(path.dirname(controllerPath));require.cache[controllerPath]=m;m._compile(controllerSource,controllerPath);}return require.cache[controllerPath].exports;}
  return nativeLoad.call(this,name,parent,main);
 };
 fs.readFileSync=function(file,...args){if(path.resolve(String(file))===controllerPath)return controllerSource;return originalRead.call(this,file,...args);};
}
const file=req.resolve('./server/controllers/ergazomenoi/erganhController.legacyHistoryCompatibility.http.test.js');
let code=fs.readFileSync(file,'utf8');assert.equal(require('node:crypto').createHash('sha256').update(code).digest('hex'),'28ea487230e1bafcb95d7e29144cccae42350c959dbffeb96bbab21b08f21815','existing fixture source');code=code.slice(0,code.indexOf(' const app=express();'));
code=code.replace('before(()=>{','function initialize(){').replace("});\nafter(()=>{console.log('Synthetic HTTP requests:',httpRequests);mock.restoreAll();});",'}');
code=code.replace("if(request==='libxmljs2')","if(request==='dotenv')return {config:()=>({})};if(request==='libxmljs2')");
code=code.replace(' const model={find:'," const syntheticRowsById=new Map(f.rows.map(row=>[String(row._id),row]));\n const model={find:");
code=code.replace('const row=f.rows.find(r=>String(r._id)===String(op.updateOne.filter._id));','const row=syntheticRowsById.get(String(op.updateOne.filter._id));');
code=code.replace('async lean(){','async lean(){globalThis.__totalReadCount++;');
code=code.replace("const a=row[k];if(v==null)","const a=row[k];if(v?._bsontype==='ObjectId')return String(a)===String(v);if(v==null)");
code=code.replace("ErgazomenoiModel:{find:()=>query(f.employees||[f.employee]),findOne:()=>query(f.employee)}","ErgazomenoiModel:{find:filter=>query((f.employees||[f.employee]).filter(row=>matches(row,filter))),findOne:filter=>query((f.employees||[f.employee]).find(row=>matches(row,filter))||null)}");
code=code.replace('countDocuments:async filter=>f.rows.filter(r=>matches(r,filter)).length','countDocuments:async filter=>(globalThis.__totalReadCount++,f.rows.filter(r=>matches(r,filter)).length)');
if (process.argv.includes('--complete-boundary-reads')) {
 code=code.replace('CompaniesModel:{findOne:()=>query({})}', "CompaniesModel:{collection:{name:'Companies'},find:()=>query([{_id:f.scope.company_kod,team:f.scope.team,kod:'SYNTHETIC'}]),findOne:()=>query({_id:f.scope.company_kod,team:f.scope.team,kod:'SYNTHETIC'})}");
 code=code.replace('const empty={find:',"const empty={collection:{name:'SyntheticEmpty'},find:");
 code=code.replace('workflowModel:empty,decisionModel:empty,frozenModel:deps.ApasxoliseisPeriodFrozenSnapshotModel', 'workflowModel:empty,decisionModel:empty,frozenModel:deps.ApasxoliseisPeriodFrozenSnapshotModel,companiesModel:deps.CompaniesModel,argiesModel:empty');
 code=code.replace(' const model={find:', " const syntheticRowsByCode=new Map();for(const row of f.rows){const key=String(row.kodikos);if(!syntheticRowsByCode.has(key))syntheticRowsByCode.set(key,[]);syntheticRowsByCode.get(key).push(row);}\n const model={find:");
 code=code.replace('find:filter=>query(f.rows.filter(r=>matches(r,filter)))',"find:filter=>query((typeof filter.kodikos==='string'?(syntheticRowsByCode.get(filter.kodikos)||[]):f.rows).filter(r=>matches(r,filter)))");
}
const whole=fs.readFileSync(file,'utf8'),first=whole.indexOf('function fullWeekData('),last=whole.indexOf('for(const [days,weekendWork]',first);
assert.ok(first>=0&&last>first);code+=' return {f,before,writes,deps,calc,review,historyQueries}; }\n'+whole.slice(first,last)+'\nmodule.exports={start,fullWeekData,initialize};';
const fixture=new Module(file,module);fixture.filename=file;fixture.paths=Module._nodeModulePaths(path.dirname(file));fixture._compile(code,file);fixture.exports.initialize();

function data(){const f=fixture.exports.fullWeekData('clean'),seed=structuredClone(f),employees=[],history=[],rows=[];
for(let i=0;i<n;i++){const code=String(i+1).padStart(4,'0'),id=(100000+i).toString(16).padStart(24,'0'),employee={...structuredClone(seed.employee),_id:id,kodikos:code,eponymo:'SYNTHETIC',onoma:code};employees.push(employee);history.push(...seed.history.map((r,j)=>({...structuredClone(r),_id:(200000+i*10+j).toString(16).padStart(24,'0'),kodikos:code})));
for(let j=0;j<35;j++){const date=new Date(Date.UTC(2026,3,27+j)),working=![0,6].includes(date.getUTCDay());rows.push({...seed.scope,_id:(500000+i*40+j).toString(16).padStart(24,'0'),kodikos:code,ypokatasthma:'0000',hmeromhnia:date,kathgoria_ergasias:working?'ΕΡΓ':'ΑΝ',repo:!working,ores_ergasias:working?8:0,apo_ora_01:working?'08:00':'',eos_ora_01:working?'16:00':'',cards_apo_ora_01:working?'08:00':'',cards_eos_ora_01:working?'16:00':'',cards_ores_ergasias:working?8:0,is_locked:false,ores_ergasias_apologistika:0});}}
f.employee=employees[0];f.employees=employees;f.history=history;f.rows=rows;return f;}
async function profile(work,file){if(!process.argv.includes('--profile'))return work();const session=new inspector.Session();session.connect();const post=(name,p={})=>new Promise((resolve,reject)=>session.post(name,p,(e,r)=>e?reject(e):resolve(r)));await post('Profiler.enable');await post('Profiler.start');try{return await work();}finally{const {profile}=await post('Profiler.stop');fs.writeFileSync(file,JSON.stringify(profile));session.disconnect();}}
async function invoke(handler,f,operation){let status=200,payload,serialized,headers={};const request={session:{userId:'507f191e810c19729de860ea',userRole:'HR',userStatus:'A',userName:'Synthetic HR',companyKodikos:'SYNTHETIC',userTeam:f.scope.team,companyInUse:f.scope.company_kod,yearInUse:'2026',appDate:'2026-05-31'},body:operation==='calculation'?{apo_hmeromhnia:'2026-05-01',eos_hmeromhnia:'2026-05-31'}:{},query:operation==='search'?{apo_hmeromhnia:'2026-05-01',eos_hmeromhnia:'2026-05-31',ypokatasthma:'0000',limit:'5000'}:{},params:{},headers:{},method:operation==='search'?'GET':'POST',path:operation==='search'?'/api/prodhlomena-oraria/review':'/ergazomenoi/programmata/calcApasxolhseisPeriodoy',programmataAccessScope:{effectiveTeam:f.scope.team,companyId:f.scope.company_kod,ypokatasthma:'0000',dateRange:{startDate:new Date('2026-05-01'),endDate:new Date('2026-05-31')}}};
const response={status(code){status=code;return this;},setHeader(k,v){headers[k]=v;},json(value){serialized=JSON.stringify(value);payload=value;return value;}};await handler(request,response);assert.equal(status,200,(payload?.code||'')+' '+(f.lastError||''));assert.equal(payload.success,true);return{payload,headers,serialized};}
(async()=>{const f=data(),h=await fixture.exports.start(f,{fullWeekly:true}),source=structuredClone({employees:f.employees,history:f.history,rows:f.rows}),metrics=[];
for(const [operation,handler]of [['calculation',h.calc],['search',h.review]]){globalThis.__totalReadCount=0;const cpu=process.cpuUsage(),start=performance.now();const response=await profile(()=>invoke(handler,f,operation),OUT+'/'+label+'-'+n+'-'+operation+'.cpuprofile');const elapsed=performance.now()-start,used=process.cpuUsage(cpu);const boundaryAssessmentErrors=(response.payload.deferredRepoPending||[]).filter(week=>week.assessment_error).length;if(process.argv.includes('--complete-boundary-reads'))assert.equal(boundaryAssessmentErrors,0,'complete boundary assessments must not hide synthetic I/O errors');const sample={operation,employees:n,milliseconds:elapsed,cpuUserMs:used.user/1000,cpuSystemMs:used.system/1000,cpuPercent:(used.user+used.system)/1000/elapsed*100,processPeakRssKiB:process.resourceUsage().maxRSS,boundaryAssessmentErrors,completeBoundaryReads:process.argv.includes('--complete-boundary-reads'),serverTiming:response.headers['Server-Timing']||null,readAdapterCalls:globalThis.__totalReadCount,responseRows:response.payload.rows?.length,totalRows:response.payload.total,result:operation==='calculation'?response.payload:undefined};metrics.push(sample);fs.writeFileSync(OUT+'/'+label+'-'+n+'-'+operation+'-response.json',response.serialized);console.log('WHOLE_OPERATION',JSON.stringify(sample));}
assert.deepEqual(f.employees,source.employees);assert.deepEqual(f.history,source.history);fs.writeFileSync(OUT+'/'+label+'-'+n+'-source.json',JSON.stringify(source));fs.writeFileSync(OUT+'/'+label+'-'+n+'-rows.json',JSON.stringify(f.rows));fs.writeFileSync(OUT+'/'+label+'-'+n+'-writes.json',JSON.stringify(h.writes));fs.writeFileSync(OUT+'/'+label+'-'+n+'-metrics.json',JSON.stringify({label,scope:'Πλήρεις χειριστές διακομιστή και σειριοποίηση JSON, με τους υπάρχοντες προσαρμογείς στη μνήμη. Δεν περιλαμβάνονται MongoDB, δίκτυο ή πρόγραμμα περιήγησης. Η δοκιμή παρακάμπτει readOperationalHistory και απενεργοποιεί batchReads. Δεν μετρά όλα τα HTTP αιτήματα της Αναζήτησης.',baselineCommit:'1e1dbdc78d3b1d05fecd2577e60c0995fbc735f2',sourceCommit,requestReadCacheEnabled:process.env.PAYROLL_REQUEST_READ_CACHE_ENABLED!=='false',memoryScope:'processPeakRssKiB: σωρευτική κορυφή διεργασίας έως το τέλος κάθε χειριστή, μαζί με την προετοιμασία δεδομένων',metrics},null,2));
})().catch(error=>{fs.writeFileSync(OUT+'/'+label+'-'+n+'-failure.json',JSON.stringify({sourceCommit,employees:n,code:error.code,message:error.message,processPeakRssKiB:process.resourceUsage().maxRSS,cpuUsage:process.cpuUsage()},null,2));console.error(error.stack);process.exitCode=1;});
