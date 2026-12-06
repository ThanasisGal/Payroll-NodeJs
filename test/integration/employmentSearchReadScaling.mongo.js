'use strict';
// Measures the batched read/CPU/serialization floor, NOT the complete Search.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const file=path.resolve(__dirname,'crossPeriodRestManualBaselineRepair.mongo.js'),fixture=new Module(file,module);fixture.filename=file;fixture.paths=Module._nodeModulePaths(path.dirname(file));const source=fs.readFileSync(file,'utf8');fixture._compile(source.slice(0,source.indexOf('(async()=>{'))+'\nmodule.exports={connect,models,fullCalculationFixture,history};',file);
(async()=>{const {connect,models,fullCalculationFixture,history}=fixture.exports,c=await connect();try{
const seed=fullCalculationFixture().data('clean'),m=models(c,'search_scale_'+Date.now());
for(const key of ['employee','history','daily'])await c.db.createCollection(m[key].collection.name);
const results=[];
for(const size of [11,100,1000]){
const team='synthetic_search_'+size,employees=[],histories=[],days=[];
for(let i=0;i<size;i++){const code=String(i).padStart(4,'0');employees.push({...seed.employee,_id:team+'_'+i,team,kodikos:code});histories.push({...seed.history[0],_id:team+'_'+i,team,kodikos:code});for(let d=0;d<31;d++)days.push({...seed.rows[0],_id:team+'_'+i+'_'+d,team,kodikos:code,hmeromhnia:new Date(Date.UTC(2026,9,d+1))});}
await m.employee.insertMany(employees);await m.history.insertMany(histories);for(let i=0;i<days.length;i+=2000)await m.daily.insertMany(days.slice(i,i+2000));
const rssBefore=process.memoryUsage().rss,t=performance.now();let queries=0;
const load=model=>{queries++;return model.find({team}).lean();};
const [e,h,r]=await Promise.all([load(m.employee),load(m.history),load(m.daily)]);assert.equal(e.length,size);assert.equal(h.length,size);assert.equal(r.length,size*31);
const readMs=performance.now()-t,cpuStart=performance.now(),byEmployee=new Map();for(const row of r){if(!byEmployee.has(row.kodikos))byEmployee.set(row.kodikos,[]);byEmployee.get(row.kodikos).push(row);}
for(const rows of byEmployee.values()){history.fingerprintRows(rows,history.SOURCE_FIELDS);history.fingerprintRows(rows,history.RESULT_FIELDS);}
const computeMs=performance.now()-cpuStart,jsonStart=performance.now(),bytes=Buffer.byteLength(JSON.stringify({employees:e,history:h,rows:r})),serializationMs=performance.now()-jsonStart;
results.push({employees:size,rows:r.length,elapsedMs:performance.now()-t,readMs,computeMs,serializationMs,mongoFindQueries:queries,jsonBytes:bytes,rssBefore,rssAfter:process.memoryUsage().rss,processPeakRssBytes:process.resourceUsage().maxRSS*1024});console.log(JSON.stringify(results.at(-1)));
}
fs.writeFileSync('/tmp/payroll-search-read-scaling.json',JSON.stringify({scope:'Batched MongoDB read + grouping + fingerprints + serialization only; excludes full Search, guards, boundary, workflow and DOM',results},null,2));
}finally{await c.close();}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
