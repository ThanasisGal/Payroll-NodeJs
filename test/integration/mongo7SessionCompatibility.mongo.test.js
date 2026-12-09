'use strict';
// Owns every socket, key, process and database. Never reads .env or a supplied URI.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {once}=require('node:events'),{execFileSync}=require('node:child_process');
const {MongoClient}=require('mongodb'),{MongoStore}=require('connect-mongo');
const F=require('../fixtures/employeeHistoryApprovedProposalMongo');
const schema=require('../../server/config/automaticDbSchemaOperations');
const binary=process.env.PAYROLL_APPROVED_PROPOSAL_TEST_MONGOD;
const call=(store,method,...args)=>new Promise((resolve,reject)=>store[method](...args,(e,v)=>e?reject(e):resolve(v)));
test('MongoDB 7 / connect-mongo 6: sessions, login/logout, TTL, CSRF, transactions, schema safeguards and verified TLS over SOCKS5',
 {skip:!binary,timeout:60000},async t=>{
 const certDir=await fs.mkdtemp(path.join(os.tmpdir(),'payroll-mongo7-tls-'));
 const key=path.join(certDir,'key.pem'),cert=path.join(certDir,'cert.pem'),pem=path.join(certDir,'server.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',key,'-out',cert],{stdio:'ignore'});
 await fs.writeFile(pem,Buffer.concat([await fs.readFile(key),await fs.readFile(cert)]),{mode:0o600});
 const db=await F.startApprovedProposalMongo(binary,{serverArgs:['--tlsMode','requireTLS','--tlsCertificateKeyFile',pem,'--tlsCAFile',cert,'--tlsAllowConnectionsWithoutCertificates'],clientOptions:{tls:true,tlsCAFile:cert}});t.after(db.close);
 const uri=`mongodb://127.0.0.1:${db.connection.port}/${db.connection.name}?replicaSet=payrollApprovedProposalTest`;
 const sockets=new Set();let tunneled=0;
 const proxy=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  let state=0,buffer=Buffer.alloc(0);
  const receive=chunk=>{buffer=Buffer.concat([buffer,chunk]);
   if(state===0){if(buffer.length<2||buffer.length<2+buffer[1])return;assert.equal(buffer[0],5);buffer=buffer.subarray(2+buffer[1]);socket.write(Buffer.from([5,0]));state=1;}
   if(state===1){if(buffer.length<5)return;const type=buffer[3],length=type===1?10:type===3?7+buffer[4]:0;if(!length){socket.destroy();return;}if(buffer.length<length)return;
    const host=type===1?[...buffer.subarray(4,8)].join('.'):buffer.subarray(5,5+buffer[4]).toString(),port=buffer.readUInt16BE(length-2);
    assert.equal(host,'127.0.0.1');assert.equal(port,db.connection.port);const remaining=buffer.subarray(length);state=2;socket.removeListener('data',receive);
    const upstream=net.connect(port,'127.0.0.1',()=>{tunneled++;socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));if(remaining.length)upstream.write(remaining);socket.pipe(upstream);upstream.pipe(socket);});
    sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));upstream.on('error',()=>socket.destroy());socket.on('close',()=>upstream.destroy());
   }};socket.on('data',receive);
 });proxy.listen(0,'127.0.0.1');await once(proxy,'listening');t.after(async()=>{for(const socket of sockets)socket.destroy();await new Promise(r=>proxy.close(r));});
 const options={proxyHost:'127.0.0.1',proxyPort:proxy.address().port,tls:true,tlsCAFile:cert,tlsAllowInvalidCertificates:false,tlsAllowInvalidHostnames:false,serverSelectionTimeoutMS:5000,monitorCommands:true};
 const client=new MongoClient(uri,options);await client.connect();t.after(()=>client.close());
 await t.test('SOCKS5 preserves TLS certificate and host validation',async()=>{
  assert.ok(tunneled>0);assert.equal(client.options.tls,true);assert.notEqual(client.options.rejectUnauthorized,false);
  await client.db().collection('compatibility').insertOne({_id:'tls-proxy-proof'});
  const bad=new MongoClient(uri,{...options,tlsCAFile:undefined,serverSelectionTimeoutMS:700,connectTimeoutMS:500});
  try{await assert.rejects(bad.connect());}finally{await bad.close();}
 });
 await client.db().createCollection('sessions');const sessions=client.db().collection('sessions');
 await sessions.createIndex({expires:1},{expireAfterSeconds:0,name:'expires_1'});
 const indexesBefore=await sessions.listIndexes().toArray(),commands=[];client.on('commandStarted',e=>commands.push(e.commandName));
 const store=MongoStore.create(schema.buildSessionStoreOptions({clientPromise:Promise.resolve(client),dbName:db.connection.name,ttl:60,touchAfter:600,autoRemove:'native'}, {PAYROLL_AUTOMATIC_DB_SCHEMA_OPERATIONS_ENABLED:'false'}));await store.collectionP;
 await t.test('legacy serialized sessions remain readable; TTL, touch and disabled index creation remain compatible',async()=>{
  await sessions.insertOne({_id:'legacy',session:JSON.stringify({cookie:{expires:new Date(Date.now()+60000)},userId:'legacy-user'}),expires:new Date(Date.now()+60000)});
  assert.equal((await call(store,'get','legacy')).userId,'legacy-user');
  await call(store,'set','new-session',{cookie:{expires:new Date(Date.now()+60000)},userId:'new-user'});
  assert.equal((await call(store,'get','new-session')).userId,'new-user');
  const saved=await sessions.findOne({_id:'new-session'});assert.ok(saved.expires>Date.now());assert.ok(saved.expires<Date.now()+61000);
  await call(store,'touch','new-session',{cookie:{expires:new Date(Date.now()+120000)}});
  assert.deepEqual(await sessions.listIndexes().toArray(),indexesBefore);assert.equal(commands.includes('createIndexes'),false);
  await sessions.insertOne({_id:'expired',session:'{}',expires:new Date(Date.now()-1000)});assert.equal(await call(store,'get','expired'),null);
  const calls=[];schema.configureMongooseAutomaticSchemaOperations({set:(...a)=>calls.push(a)},{PAYROLL_AUTOMATIC_DB_SCHEMA_OPERATIONS_ENABLED:'false'});
  assert.deepEqual(calls,[['autoIndex',false],['autoCreate',false]]);
 });
 await t.test('real HTTP login/session regeneration, CSRF and logout use MongoStore',async()=>{
  const express=require('express'),app=express();app.use(express.json());app.use(require('cookie-parser')());
  app.use(require('express-session')({secret:'isolated-mongo7-session-test-secret',store,resave:false,saveUninitialized:false,cookie:{maxAge:60000}}));
  const csrf=require('../../server/middlewares/simpleCsrfToken').createSimpleCsrfToken();app.use(csrf.exposeToken);
  app.get('/token',csrf.tokenEndpoint);app.use((req,res,next)=>req.method==='POST'&&!csrf.validateToken(req)?res.sendStatus(403):next());
  app.post('/login',(req,res,next)=>req.session.regenerate(e=>{if(e)return next(e);req.session.userId='isolated-user';req.session.save(e=>e?next(e):res.json({ok:true}));}));
  app.get('/private',(req,res)=>res.status(req.session.userId?200:401).json({userId:req.session.userId||null}));
  app.post('/logout',(req,res,next)=>req.session.destroy(e=>e?next(e):res.sendStatus(204)));
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');try{
   const base=`http://127.0.0.1:${server.address().port}`,token=await fetch(base+'/token'),cookies=token.headers.getSetCookie().map(x=>x.split(';')[0]);const data=await token.json();
   assert.equal((await fetch(base+'/login',{method:'POST',headers:{cookie:cookies.join('; ')}})).status,403);
   const login=await fetch(base+'/login',{method:'POST',headers:{cookie:cookies.join('; '),'X-CSRF-Token':data.csrfToken}});assert.equal(login.status,200);
   cookies.push(...login.headers.getSetCookie().map(x=>x.split(';')[0]));const cookie=cookies.join('; ');
   assert.equal((await fetch(base+'/private',{headers:{cookie}})).status,200);
   assert.equal((await fetch(base+'/logout',{method:'POST',headers:{cookie,'X-CSRF-Token':data.csrfToken}})).status,204);
   assert.equal((await fetch(base+'/private',{headers:{cookie}})).status,401);
  }finally{await new Promise(r=>server.close(r));}
 });
 await t.test('MongoDB 7 transactions commit and rollback on the owned replica set',async()=>{
  const session=client.startSession();try{
   await assert.rejects(session.withTransaction(async()=>{await client.db().collection('compatibility').insertOne({_id:'rollback'},{session});throw Error('EXPECTED_ROLLBACK');}),/EXPECTED_ROLLBACK/);
   assert.equal(await client.db().collection('compatibility').findOne({_id:'rollback'}),null);
   await session.withTransaction(()=>client.db().collection('compatibility').insertOne({_id:'committed'},{session}));assert.ok(await client.db().collection('compatibility').findOne({_id:'committed'}));
  }finally{await session.endSession();}
 });
});
