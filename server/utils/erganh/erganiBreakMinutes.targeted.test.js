'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const {formatBreakMinutesForErgani:format}=require('./erganiFormatters');
const employee={eponymo:'ΣΥΝΘΕΤΙΚΟΣ',onoma:'ΔΟΚΙΜΗ',patronymo:'ΔΟΚΙΜΗ',mhtronymo:'ΔΟΚΙΜΗ',hmeromhnia_gennhshs:'1990-01-01',
 afm:'000000000',amka:'00000000000',adt:'Α00000000',hmeromhnia_proslhpshs:'2026-11-01',hmeromhnia_metabolhs:'2026-11-28',
 xronos_katabolhs_apodoxon:'ΜΗΝΙΑΙΑ',oysiodeis_oroi:'1',team:'SYNTHETIC'};
test('#2 explicit numeric/string zero remains zero; absent values retain their separate default',()=>{
 for(const value of [0,'0'])assert.equal(format(value),'0');
 for(const value of [undefined,null,'','  '])assert.equal(format(value),'30');
 assert.equal(format(15),'15');assert.equal(format(30),'30');
});
test('#2 all seven E3N/MA XML/JSON generator paths preserve zero and missing-value default, without external writes',async()=>{
 const originalLoad=Module._load,log=console.log,warn=console.warn;let memoryUploads=0;
 try{
  console.log=console.warn=()=>{};
  Module._load=function(r,p,m){if(r==='../s3Helper')return{uploadBufferToS3:async()=>{memoryUploads++;return{success:true,url:'synthetic://memory'};},
   downloadFileFromS3:async()=>{throw Error('DOWNLOAD_FORBIDDEN');}};return originalLoad.call(this,r,p,m);};
  const n1=require('../xmlGenerators/e3N_v1Generator'),n2=require('../xmlGenerators/e3N_v2Generator'),
   ma1=require('../xmlGenerators/e3_MA_v1Generator'),ma2=require('../xmlGenerators/e3_MA_v2Generator'),json=require('../jsonGenerators/e3N_v1JsonGenerator');
  const cases=[['E3N XML v1',e=>n1.generateE3XML(e,{kod:'TEST'},{},{skipSave:true}),x=>x.xml.match(/<f_dialeimma_minutes>(.*?)<\/f_dialeimma_minutes>/)[1]],
   ['E3N XML v2',e=>n2.generateE3XML(e,{kod:'TEST'},{}),x=>x.xml.match(/<f_dialeimma_minutes>(.*?)<\/f_dialeimma_minutes>/)[1]],
   ['MA XML v1',e=>ma1.generateMAXML(e,{kod:'TEST'},{},{hmeromhnia_metabolhs:'2026-11-28'}),x=>x.xml.match(/<f_dialeimma_minutes>(.*?)<\/f_dialeimma_minutes>/)[1]],
   ['MA XML v2',e=>ma2.generateMAXML(e,{kod:'TEST'},{},{hmeromhnia_metabolhs:'2026-11-28'}),x=>x.xml.match(/<f_dialeimma_minutes>(.*?)<\/f_dialeimma_minutes>/)[1]],
   ['E3N JSON v1',e=>n1.generateE3NJSON(e,{},{}),x=>x.payload.AnaggeliesE3N.AnaggeliaE3N[0].f_dialeimma_minutes],
   ['MA JSON v1',e=>ma1.generateMAJSON(e,{},{}),x=>x.payload.AnaggeliesMA.AnaggeliaMA[0].f_dialeimma_minutes],
   ['E3N JSON standalone',e=>json.generateE3NJsonPayload(e,{},{}),x=>x.AnaggeliesE3N.AnaggeliaE3N[0].f_dialeimma_minutes]];
  for(const [name,generate,read]of cases)for(const value of [0,'0',undefined,null,'',15]){
   assert.equal(read(await generate({...employee,dialleima_se_lepta:value})),value===undefined||value===null||value===''?'30':String(value),name);
  }
  assert.ok(memoryUploads>0);
 }finally{Module._load=originalLoad;console.log=log;console.warn=warn;}
});
test('#2 pre-submit comparison treats database 0 and serialized "0" equally while missing is distinct',()=>{
 const field=require('../../services/ergani/e3nPreSubmitComparisonService').fieldRegistry.find(x=>x.jsonPath==='f_dialeimma_minutes');
 assert.equal(field.normalize(0),field.normalize('0'));assert.notEqual(field.normalize(null),field.normalize(0));
});
