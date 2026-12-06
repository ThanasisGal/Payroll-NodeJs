'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const timing=require('./operationTiming');
test('aggregate timings isolate concurrent operations and preserve values and errors',async()=>{
 const messages=[],original=console.info;
 console.info=(tag,value)=>messages.push({tag,...JSON.parse(value)});
 try{
  const result=await Promise.all([
   timing.run(()=>timing.measure('first',async()=>{await Promise.resolve();return 7;})),
   timing.run(()=>timing.measure('second',()=>9))]);
  assert.deepEqual(result,[7,9]);
  assert.equal(messages.length,2);
  assert.ok(messages.some(m=>m.phases.first?.calls===1&&!m.phases.second));
  assert.ok(messages.some(m=>m.phases.second?.calls===1&&!m.phases.first));
  const error=new Error('original');
  await assert.rejects(timing.run(()=>timing.measure('failed',()=>{throw error;})),value=>value===error);
  assert.equal(messages[2].phases.failed.calls,1);
  assert.ok(messages.every(m=>m.elapsedMs>=0));
  assert.equal(timing.measure('outside',()=>11),11);
  assert.equal(messages.length,3);
 }finally{console.info=original;}
});
