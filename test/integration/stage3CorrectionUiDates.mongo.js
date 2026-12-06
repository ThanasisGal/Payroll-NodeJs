'use strict';
// Existing isolated single-day correction scenario; transport bounds come from
// the actual browser-generated commands, never from business data.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const commands=JSON.parse(fs.readFileSync('/tmp/payroll-correction-ui-commands.json','utf8'));
if(commands.length!==2||commands.some(c=>!c.period_start||!c.period_end))throw Error('BROWSER_CORRECTION_SCOPE_MISSING');
const filename=path.join(__dirname,'stage3LegacyCorrection.e2e.mongo.js');
let code=fs.readFileSync(filename,'utf8');
code=code.replace("period_start:'2026-10-01',period_end:'2026-10-31',rest_workflow:true,correction:true",`period_start:${JSON.stringify(commands[0].period_start)},period_end:${JSON.stringify(commands[0].period_end)},rest_workflow:true,correction:true`);
const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(__dirname);fixture._compile(code,filename);
