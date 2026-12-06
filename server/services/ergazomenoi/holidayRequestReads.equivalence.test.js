'use strict';
const assert=require('node:assert/strict');
const mongoose=require('mongoose');mongoose.set('autoIndex',false);mongoose.set('autoCreate',false);
mongoose.connect=mongoose.createConnection=()=>{throw Error('REAL_DB_FORBIDDEN');};
const {buildNoCardsDisplayContext:build}=require('./apasxoliseisWeeklyRepoTransferAuthoritativeContextService');
const {BoundedMemoryCache}=require('../../utils/boundedMemoryCache');
async function scenario(shared){let companies=0,calendars=0;const holidays=[{hmeromhnia:new Date('2026-10-28'),ypoxreotikh_argia:true,perigrafh:'Αργία'},{hmeromhnia:new Date('2026-10-31T12:00:00Z'),ypoxreotikh_argia:false,leitoyrgia_etaireias:true}];const q=fn=>({select(){return this;},lean:async()=>fn()});
const companiesModel={collection:{name:'Companies'},findOne:filter=>q(()=>{companies++;return{team:filter.team,kod:'0004',apasxolhsh_kata_tis_argies:false,leitoyrgia_stis_mh_ypoxreotikes_argies:true};})};
const argiesModel={collection:{name:'Argies'},find:filter=>q(()=>{calendars++;return holidays.filter(h=>h.hmeromhnia>=filter.hmeromhnia.$gte&&h.hmeromhnia<=filter.hmeromhnia.$lte);})};
const args={team:'T',companyId:'507f191e810c19729de860ea',etos:'2026',periodStart:new Date('2026-10-01'),periodEnd:new Date('2026-10-31'),companiesModel,argiesModel,...(shared?{requestReadCache:new BoundedMemoryCache({enabled:true})}:{})};
const values=await Promise.all([build(args),build({...args,periodEnd:new Date('2026-10-31T23:59:59.999Z')}),build(args)]);return{values,companies,calendars};}
(async()=>{const before=await scenario(false),after=await scenario(true);assert.deepEqual(after.values,before.values);assert.equal(before.companies,3);assert.equal(after.companies,1);assert.equal(before.calendars,3);assert.equal(after.calendars,2);assert.equal(after.values[0].argiesByDateKey.has('2026-10-31'),false);assert.equal(after.values[1].argiesByDateKey.has('2026-10-31'),true);after.values[0].companyFlags.apasxolhsh_kata_tis_argies=true;assert.equal(after.values[2].companyFlags.apasxolhsh_kata_tis_argies,false);console.log('PASS equal holiday contexts: companies 3→1; calendars 3→2; timestamp windows, mandatory/optional flags and result isolation retained');})().catch(e=>{console.error(e.stack);process.exitCode=1;});
