'use strict';

const { FLAG: employmentTimeFlag, withIsolatedEmploymentTimeCalculation, withNormalEmploymentTimeCalculation, employmentTimeCalculationContext,
    buildEmploymentTimeResults, isLoanEmploymentTimeRow, isProtectedEmploymentTimeRow } =
    require('./employmentCalculationEvidenceService');
const { buildWeeklyRepoPostCheckWritePlan } = require('./apasxoliseisWeeklyPostCheckWritePlanService');
const { withoutReceivedLoans } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');

const isolatedDatabases = new WeakMap();

async function runVerifiedVersionedPeriod({ dependencies, configuration, accessScope, now }, calculate) {
    const model = dependencies.ProdhlomenaOrariaModel;
    const connection = model.db;
    if (!String(accessScope.effectiveTeam).startsWith('SYNTHETIC_') || !process.env.NODE_TEST_CONTEXT ||
        connection?.host !== '127.0.0.1' || connection !== require('mongoose').connection) {
        throw Object.assign(new Error('Ο Υπολογισμός V2 απαιτεί επαληθευμένη απομονωμένη βάση.'), {
            code: 'EMPLOYMENT_TIME_V2_REQUIRES_ISOLATION', statusCode: 409
        });
    }
    const { verifyEmploymentTimeTestDatabase } = require('./employmentTimeIsolatedDatabase');
    let verified = isolatedDatabases.get(connection);
    if (verified?.configuration !== configuration) {
        const { folder, pid, port } = JSON.parse(configuration);
        const proof = verifyEmploymentTimeTestDatabase({ connection, folder, pid, port });
        verified = { configuration, proof };
        isolatedDatabases.set(connection, verified);
        proof.catch(() => { if (isolatedDatabases.get(connection) === verified) isolatedDatabases.delete(connection); });
    }
    const database = await verified.proof;
    const { buildEmploymentTimePayableEvidence } = require('./employmentTimePayableEvidence');
    let leaveCategories;
    return withIsolatedEmploymentTimeCalculation({ database, model, asOf: Math.floor(now.getTime() / 1000),
        evidenceReadOptions: { calculatePayableEvidence: async (input) => {
            if (input.arrangement?.arrangementEffective) {
                leaveCategories ??= dependencies.Models_A.KathgoriesAdeiasModel.find(
                    dependencies.buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh').lean();
            }
            return buildEmploymentTimePayableEvidence({ ...input, leaveCategories: await leaveCategories }, dependencies);
        } }
    }, calculate);
}

// The existing full calculation, shared by authorized callers.
// Dependencies and the authenticated scope are explicit; no HTTP/session fabrication.
function createEmploymentPeriodCalculationService(dependencies) {
    const {
        ATOMIC_REPO_TRANSFER_ROW_FIELDS,
        ErgazomenoiModel,
        IstorikoProslhpseonAllagonModel,
        Models_A,
        ProdhlomenaOrariaModel,
        acquirePeriodCalculationOwnership,
        approvedLeaveCalculationRow,
        asDateOnlyUtc,
        assertCardsReceivedForCalculation,
        assertCriticalEmploymentDecisionRole,
        assertWeeklyRepoTransferApplyIndexesReady,
        automaticRepoTransferCallbacks,
        borrowedProfileEmployeeKey,
        buildAtomicRepoTransferPolicyPreviewProjection,
        buildEmploymentDailyPreliminaryUpdate,
        buildHrSelectableLeaveCategoryQuery,
        buildNoCardsDisplayContext,
        buildStage1EffectiveHolidayDailyCalculationUpdate,
        chunkArray,
        completeCalculationPipeline,
        dateKeyUtc,
        deriveApprovedHourlyLeave,
        deriveApprovedTimeShift,
        endOfWeekSundayUtc,
        failHistoricalReconstruction,
        finalizedEmployeeFilter,
        getPayrollDailyWorkMinutes,
        getWeekKeyMonday,
        getWeeklyRepoTransferApplyRuntimeState,
        getWorkTimeRules,
        isDateInsideRange,
        isDateWithinEmploymentPeriod,
        isRegularWorkingDayForOverwork,
        listActiveReusablePolicyDecisionRecords,
        loadAppliedRepoTransferProtectionContext,
        mongoose,
        normalizeZeroLengthCardPairs,
        preloadBorrowedEmploymentProfileContexts,
        preloadEffectiveHolidayContextProvider,
        readOperationalHistory,
        releasePeriodCalculationOwnership,
        runPossibleLeaveRepoAutoRuntime,
        runWeeklyRepoPostCheck,
        runWithPeriodCalculationWriteFence,
        scheduledWorkingDay,
        startOfWeekMondayUtc,
        temporalProfile,
        validateApplySession,
        loadIncrementalScope
    } = dependencies;
    const dailyOperations = dependencies.AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS;
    const EmployeeModel = ErgazomenoiModel;
    return async function calculateEmploymentPeriod({ input, accessScope, actorSession, resolvePeriodScope,
        transactionEvidence, enforceBusinessDate = false, now = new Date() }) {
        let calculationOwnership = null;
        let periodControlScope = null;
        let historicalRequestId = '';
        let historicalV2;
        try {
            if (transactionEvidence && !isChunkRecorder(transactionEvidence))
                throw Object.assign(new Error('Invalid internal execution context'), { code: 'EXECUTION_CHUNK_CONTEXT_INVALID' });
            const {
                effectiveTeam: sessionTeam,
                companyId,
                dateRange,
                ypokatasthma: scopedYpokatasthma
            } = accessScope;

            const {
                apo_hmeromhnia,
                eos_hmeromhnia,
                ypokatasthmata_stathera,
                proorh_proseleysh,
                proorhApoxorhsh_stathera
            } = input;

            if (!apo_hmeromhnia || !eos_hmeromhnia) {
                return { statusCode: 400, result: {
                    success: false,
                    message: 'Παρακαλώ συμπληρώστε Από και Έως ημερομηνία.'
                } };
            }

            const calculationContext = employmentTimeCalculationContext(ProdhlomenaOrariaModel);
            const isolatedConfiguration = process.env.PAYROLL_V2_ISOLATED_REPLICA;
            if (!calculationContext && !input.historical_reconstruction_request_id && isolatedConfiguration &&
                process.env[employmentTimeFlag]?.toLowerCase() === 'true') {
                return await runVerifiedVersionedPeriod({ dependencies, configuration: isolatedConfiguration, accessScope, now },
                    () => calculateEmploymentPeriod({ input, accessScope, actorSession, resolvePeriodScope,
                        transactionEvidence, enforceBusinessDate, now }));
            }
            const normalVersionedWorkflow = Boolean(calculationContext && (calculationContext.normal || isolatedConfiguration) &&
                !input.historical_reconstruction_request_id);
            if (calculationContext && transactionEvidence)
                throw Object.assign(new Error('Η συνθετική διαδρομή απαιτεί ανοικτή περίοδο.'), { statusCode: 409 });
            historicalV2 = dependencies.prepareApprovedHistoricalV2
                ? await dependencies.prepareApprovedHistoricalV2({ accessScope, input, actorSession, now, dependencies })
                : calculationContext && input.historical_reconstruction_request_id
                ? await require('./employmentHistoricalV2ExecutionService').prepareIsolatedEmploymentHistoricalV2({
                    employmentTime: calculationContext, accessScope, input, now,
                    loadFrozenContext: dependencies.loadInterimFrozenContext
                }) : null;
            const employmentTime = historicalV2?.calculationContext ?? (historicalV2
                ? { ...calculationContext, loadEvidenceBatch: historicalV2.loadEvidenceBatch } : calculationContext);
            const loadInterimFrozenContext = historicalV2?.loadFrozenContext ?? dependencies.loadInterimFrozenContext;
            const completeHistoricalReconstruction = options => {
                if (historicalV2 && !options.transactionRunner)
                    throw Object.assign(new Error('Η ιστορική ολοκλήρωση V2 απαιτεί επαληθευμένη συναλλαγή.'),
                        { code: 'HISTORICAL_V2_WRITE_PLAN_CHANGED', statusCode: 409 });
                return dependencies.completeHistoricalReconstruction(options);
            };
            if (historicalV2) {
                const resolveApprovedPeriod = resolvePeriodScope;
                resolvePeriodScope = async branch => historicalV2.assertScope(await resolveApprovedPeriod(branch));
            }

            const apoDate = dateRange.startDate;
            const eosDate = new Date(dateRange.endDate);
            eosDate.setUTCHours(23, 59, 59, 999);
            const interim = input.calculation_mode === 'INTERIM';
            const deferFollowingMonth = enforceBusinessDate && !interim && !input.historical_reconstruction_request_id &&
                dateKeyUtc(endOfWeekSundayUtc(eosDate)) > dateKeyUtc(eosDate);
            const calculationStartDate = interim ? apoDate : startOfWeekMondayUtc(apoDate);

            const selectedYpokatasthma = scopedYpokatasthma;
            periodControlScope = await resolvePeriodScope(selectedYpokatasthma);
            if (!calculationContext && !input.historical_reconstruction_request_id &&
                process.env.PAYROLL_NORMAL_EMPLOYMENT_V2_ENABLED === 'true' &&
                dateKeyUtc(periodControlScope.period_start) >= '2026-11-01') {
                if (!enforceBusinessDate || transactionEvidence || !actorSession?.userId ||
                    periodControlScope.team !== sessionTeam || String(periodControlScope.company_kod) !== String(companyId) ||
                    periodControlScope.ypokatasthma !== selectedYpokatasthma ||
                    !loadIncrementalScope || !dependencies.claimIncrementalInputs) {
                    throw Object.assign(new Error('Δεν επιβεβαιώθηκε το εξουσιοδοτημένο πλαίσιο του Υπολογισμού Απασχολήσεων.'), {
                        code: 'EMPLOYMENT_TIME_NORMAL_SCOPE_MISMATCH', statusCode: 403
                    });
                }
                const { buildEmploymentTimePayableEvidence } = require('./employmentTimePayableEvidence');
                let leaveCategories;
                return await withNormalEmploymentTimeCalculation({ scope: periodControlScope, model: ProdhlomenaOrariaModel,
                    asOf: Math.floor(now.getTime() / 1000), calculatePayableEvidence: async (evidence) => {
                        if (evidence.arrangement?.arrangementEffective) {
                            leaveCategories ??= Models_A.KathgoriesAdeiasModel.find(buildHrSelectableLeaveCategoryQuery())
                                .select('kodikos perigrafh').lean();
                        }
                        return buildEmploymentTimePayableEvidence({ ...evidence, leaveCategories: await leaveCategories }, dependencies);
                    }
                }, () => calculateEmploymentPeriod({ input, accessScope, actorSession, resolvePeriodScope: () => periodControlScope,
                    enforceBusinessDate, now }));
            }
            let interimRange;
            if (interim) {
                if (transactionEvidence || input.historical_reconstruction_request_id) {
                    throw interimError('EMPLOYMENT_INTERIM_HISTORICAL_CONFLICT',
                        'Ο ενδιάμεσος υπολογισμός σταμάτησε επειδή ζητήθηκε μαζί με ιστορική επανεκτίμηση.',
                        'Επιλέξτε ανοικτή περίοδο για τον ενδιάμεσο υπολογισμό.');
                }
                interimRange = validateInterimRange(periodControlScope, apoDate, eosDate, athensBusinessDate(now));
            } else if (
                asDateOnlyUtc(periodControlScope.period_start).getTime() !== asDateOnlyUtc(apoDate).getTime() ||
                asDateOnlyUtc(periodControlScope.period_end).getTime() !== asDateOnlyUtc(eosDate).getTime()
            ) {
                const error = new Error('Ο υπολογισμός πρέπει να αφορά ακριβώς την ενεργή περίοδο.');
                error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH';
                error.statusCode = 409;
                throw error;
            }
            historicalRequestId = String(input?.historical_reconstruction_request_id || '').trim();
            if (enforceBusinessDate && !interim && !historicalRequestId &&
                dateKeyUtc(eosDate) >= athensBusinessDate(now)) {
                throw interimError('EMPLOYMENT_MONTH_DAY_NOT_COMPLETE',
                    'Ο μηνιαίος υπολογισμός σταμάτησε επειδή ο μήνας περιλαμβάνει ημέρες που δεν έχουν ολοκληρωθεί.',
                    'Περιορίστε τις ημερομηνίες στις ολοκληρωμένες ημέρες για ενδιάμεσο υπολογισμό.');
            }
            if (transactionEvidence) {
                transactionEvidence.assertScope(periodControlScope, historicalRequestId);
                transactionEvidence.assertCompletionReady();
            }
            if (historicalRequestId) assertCriticalEmploymentDecisionRole(actorSession);
            calculationOwnership = historicalV2?.staged ? { historical: true } :
                await acquirePeriodCalculationOwnership({ scope: periodControlScope,
                historicalRequestId, ...(transactionEvidence ? { calculationId: transactionEvidence.calculationId,
                    transactionRunner: transactionEvidence.acquisitionRunner } : {}) });
            if (calculationContext?.normal && calculationOwnership.state?.effective_mode !== 'NORMAL') {
                throw Object.assign(new Error('Ο Υπολογισμός Απασχολήσεων απαιτεί ανοικτή κανονική περίοδο.'), {
                    code: 'EMPLOYMENT_TIME_NORMAL_PERIOD_REQUIRED', statusCode: 409
                });
            }

            const useIncremental = loadIncrementalScope && !calculationOwnership.historical && !transactionEvidence &&
                (interim || enforceBusinessDate);
            const verifyMonthlyLoanCoverage = Boolean(calculationContext?.normal && !interim);
            const scopeInput = { scope: periodControlScope, from: apoDate, through: eosDate, monthly: !interim,
                verifyMonthlyLoanCoverage };
            const sourceScope = useIncremental ? await loadIncrementalScope(scopeInput) : null;
            if (calculationContext?.normal && !sourceScope) throw sourceChangedError();
            const options = calculationOptions(input);
            if (employmentTime) options.push('employment-time:v1');
            const permitsReuse = interim || !getWeeklyRepoTransferApplyRuntimeState().enabled;
            const selection = sourceScope && permitsReuse && !employmentTime ? selectWeeks(sourceScope, options, { monthly: !interim }) : null;
            if (sourceScope && interim) assertInterimCardsReceived(employmentTime
                ? sourceScope.rows.filter(row => !isLoanEmploymentTimeRow(row)) : sourceScope.rows);
            if (sourceScope && !interim) assertMonthlyCoverage(periodControlScope, sourceScope);
            const recalculate = selection && interim ? new Set([...selection.dirty].flatMap(key =>
                sourceScope.weeks.get(key).days.map(row => String(row._id)))) : null;
            const verifyScope = async session => {
                if (calculationContext?.normal && (!session?.inTransaction() || session.client !== ProdhlomenaOrariaModel.db.getClient())) {
                    throw sourceChangedError();
                }
                await dependencies.claimIncrementalInputs?.({ scope: periodControlScope, session });
                const current = await loadIncrementalScope({ ...scopeInput, session });
                if (current.sourceRevision !== sourceScope.sourceRevision) throw sourceChangedError();
                return current;
            };
            const settleWithoutDailyRows = (current, session) => verifyMonthlyLoanCoverage &&
                require('./employmentTimeResultPersistence').settleEmploymentTimeWithoutDailyRows({
                    scheduleModel: employmentTime.model, scope: periodControlScope, calculationId: calculationOwnership.calculationId,
                    detachedWeeks: current.detachedWeeks, loadFrozenContext: loadInterimFrozenContext,
                    asOf: employmentTime.asOf, session
                });
            const finishMonthly = async rows => {
                const { calculationId } = calculationOwnership;
                await runWithPeriodCalculationWriteFence({ scope: periodControlScope, calculationId,
                    work: async ({ session }) => {
                        await dependencies.claimIncrementalInputs?.({ scope: periodControlScope, session });
                        const current = await loadIncrementalScope({ ...scopeInput, session });
                        assertMonthlyCoverage(periodControlScope, current);
                        if (current.monthlyRevision !== sourceScope.monthlyRevision ||
                            (verifyMonthlyLoanCoverage && current.rows.length)) throw sourceChangedError(true);
                        await settleWithoutDailyRows(current, session);
                        const transactionRunner = work => work(session);
                        await completeCalculationPipeline({
                            rows,
                            model: ProdhlomenaOrariaModel, runTransaction: transactionRunner
                        });
                        await releasePeriodCalculationOwnership({ scope: periodControlScope, calculationId,
                            successful: true, certifiedRevision: current.monthlyRevision, transactionRunner });
                    } });
            };
            const finishInterim = async (persist = () => {}) => {
                const { calculationId } = calculationOwnership;
                await runWithPeriodCalculationWriteFence({ scope: periodControlScope, calculationId,
                    work: async ({ session }) => {
                        if (sourceScope) await verifyScope(session);
                        await persist(session);
                        await releasePeriodCalculationOwnership({ scope: periodControlScope, calculationId,
                            transactionRunner: work => work(session) });
                    } });
                calculationOwnership = null;
            };
            if (recalculate && !recalculate.size) {
                await finishInterim();
                return { statusCode: 200, result: { success: true, calculation_executed: true,
                    interim_calculation: interimRange, pipelineComplete: false, pendingStages: ['REVIEW'],
                    employeesCount: new Set(sourceScope.rows.map(row => row.kodikos)).size, recordsUpdated: 0,
                    all_results_documented: sourceScope.rows.every(row => row.ergani_pipeline?.interim?.available === true) } };
            }
            const selectedCodes = historicalV2?.employeeCodes ?? (employmentTime && sourceScope
                ? [...new Set(sourceScope.rows.map(row => row.kodikos))]
                : recalculate && [...new Set(sourceScope.rows.filter(row =>
                    recalculate.has(String(row._id))).map(row => row.kodikos))]);
            const ErgazomenoiModel = selectedCodes ? { find: filter => EmployeeModel.find({ ...filter,
                kodikos: mongoose.trusted({ $in: selectedCodes }) }) } : EmployeeModel;

            const proorhProseleyshMinutes = parseInt(proorh_proseleysh || 0, 10) || 0;
            let proorhApoxorhshMinutes = proorhApoxorhsh_stathera == null || proorhApoxorhsh_stathera === ''
                ? undefined : parseInt(proorhApoxorhsh_stathera, 10) || 0;

            const employeeQuery = {
                team: sessionTeam,
                company_kod: companyId,
                $and: mongoose.trusted([
                    {
                        $or: mongoose.trusted([
                            { hmeromhnia_proslhpshs: null },
                            { hmeromhnia_proslhpshs: mongoose.trusted({ $lte: eosDate }) }
                        ])
                    },
                    {
                        $or: mongoose.trusted([
                            { hmeromhnia_apoxorhshs: null },
                            { hmeromhnia_apoxorhshs: mongoose.trusted({ $gte: apoDate }) }
                        ])
                    }
                ])
            };

            if (selectedYpokatasthma) {
                employeeQuery.ypokatasthma = selectedYpokatasthma;
            }

            const ergazomenoi = await ErgazomenoiModel.find(finalizedEmployeeFilter(employeeQuery))
                .select(temporalProfile.profileSelect(
                    'company_kod kodikos eponymo onoma ypokatasthma ' +
                        'hmeromhnia_proslhpshs hmeromhnia_apoxorhshs ' +
                        'aa_eggrafhs hmeres_ergasias_ebdomadas ' +
                        'ores_ergasias_ebdomadas mo_oron_hmerhsias_ergasias ' +
                        'typos_apasxolhshs typos_ebdomadas ' +
                        'dialleima_entos_ektos_orarioy dialleima_se_lepta ' +
                        'plhrhs_apasxolhsh pliris_apasxolisi plhrhs ' +
                        'merikh_apasxolhsh meriki_apasxolisi ' +
                        'evelikth_proselefsh afora_daneismo_ergazomenoy ' +
                        'typos_ergodoth_daneismoy hmnia_enarxhs_daneismoy ' +
                        'hmnia_lhxhs_daneismoy afm_daneizomenoy_ergodoth ' +
                        'kodikos_ergazomenoy_alloy_ergodoth'
                ))
                .sort({ kodikos: 1 })
                .lean();

            console.log(`[calcApasxolhseisPeriodoy] Εργαζόμενοι: ${ergazomenoi.length}`);

            if (ergazomenoi.length === 0) {
                if (historicalV2?.staged) throw sourceChangedError();
                if (transactionEvidence) await transactionEvidence.ensureBudget(3);
                if (calculationOwnership.historical) {
                    await completeHistoricalReconstruction({ scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId,
                        requestId: calculationOwnership.historicalRequestId,
                        ...(transactionEvidence ? { transactionRunner: transactionEvidence.historicalRunner } : {}) });
                }
                if (verifyMonthlyLoanCoverage) await finishMonthly([]);
                else if (employmentTime) await finishInterim();
                else if (sourceScope && !interim) await finishMonthly([]);
                else await releasePeriodCalculationOwnership({
                    scope: periodControlScope,
                    calculationId: calculationOwnership.calculationId,
                    successful: !interim,
                    ...(transactionEvidence ? { transactionRunner: transactionEvidence.releaseRunner } : {})
                });
                calculationOwnership = null;
                if (transactionEvidence && !(await transactionEvidence.recover()).periodVerified)
                    throw Object.assign(new Error('Final evidence could not be verified'), { code: 'EXECUTION_FINAL_VERIFICATION_FAILED' });
                return { statusCode: 200, result: {
                    success: true,
                    message: 'Δεν βρέθηκαν εργαζόμενοι για τα κριτήρια επιλογής.',
                    employeesCount: 0,
                    recordsChecked: 0,
                    recordsUpdated: 0,
                    ...(interim ? { interim_calculation: interimRange, pipelineComplete: false } : {})
                } };
            }

            const employeesByKodikos = new Map();

            for (const erg of ergazomenoi) {
                employeesByKodikos.set(erg.kodikos, erg);
            }

            const kodikoi = ergazomenoi.map((e) => e.kodikos).filter(Boolean);

            // ============================================================
            // Ιστορικό όρων εργασίας για την περίοδο υπολογισμού.
            // Χρειαζόμαστε εγγραφές που τέμνονται με την περίοδο από την
            // αρχή της εβδομάδας υπολογισμού έως την ημερομηνία λήξης.
            // Έτσι ο υπολογισμός μπορεί να αλλάζει κανόνες ανά ημέρα.
            // ============================================================
            const istorikoRowsByKodikos = new Map();

            if (IstorikoProslhpseonAllagonModel && kodikoi.length > 0) {
                const istorikoQuery = {
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: kodikoi }),
                    // Hiring snapshots can establish terms without being a terms-change event.
                    // Date bounds and the shared resolver still validate applicability/overlaps.
                    $and: mongoose.trusted([{ $or: mongoose.trusted([
                        { afora_allagh_oron_ergasias: true },
                        { afora_proslhpsh: true }
                    ]) }]),

                    // ------------------------------------------------------------
                    // Θέλουμε ιστορικές εγγραφές όρων εργασίας που τέμνονται με
                    // την περίοδο υπολογισμού.
                    //
                    // Προτεραιότητα έχουν τα νέα πεδία:
                    //   hmeromhnia_isxyos_oron_ergasias_apo/eos
                    //
                    // Για παλιά δεδομένα, όπου αυτά δεν υπάρχουν, κρατάμε fallback
                    // στα παλιά hmeromhnia_allaghs_orarioy_apo/eos.
                    //
                    // ΣΗΜΑΝΤΙΚΟ:
                    // Δεν χρησιμοποιούμε { $exists: false } σε Date fields εδώ,
                    // γιατί με sanitizeFilter/Mongoose μπορεί να γίνει cast σαν Date
                    // και να σκάσει CastError. Το { field: null } σε MongoDB
                    // καλύπτει και null και missing πεδία.
                    // ------------------------------------------------------------
                    $or: mongoose.trusted([
                        {
                            hmeromhnia_isxyos_oron_ergasias_apo: mongoose.trusted({
                                $lte: eosDate
                            }),
                            $or: mongoose.trusted([
                                {
                                    hmeromhnia_isxyos_oron_ergasias_eos: mongoose.trusted({
                                        $gte: calculationStartDate
                                    })
                                },
                                { hmeromhnia_isxyos_oron_ergasias_eos: null }
                            ])
                        },
                        {
                            // Fallback για παλιές εγγραφές χωρίς τα νέα πεδία ισχύος όρων.
                            hmeromhnia_isxyos_oron_ergasias_apo: null,
                            hmeromhnia_allaghs_orarioy_apo: mongoose.trusted({
                                $lte: eosDate
                            }),
                            $or: mongoose.trusted([
                                {
                                    hmeromhnia_allaghs_orarioy_eos: mongoose.trusted({
                                        $gte: calculationStartDate
                                    })
                                },
                                { hmeromhnia_allaghs_orarioy_eos: null }
                            ])
                        }
                    ])
                };

                const istorikoRows = await readOperationalHistory(IstorikoProslhpseonAllagonModel.find(istorikoQuery)
                    .select(temporalProfile.profileSelect(
                        'kodikos aa_eggrafhs hmeromhnia_allaghs_orarioy_apo hmeromhnia_allaghs_orarioy_eos ' +
                            'hmeromhnia_isxyos_oron_ergasias_apo hmeromhnia_isxyos_oron_ergasias_eos ' +
                            'hmeres_ergasias_ebdomadas ores_ergasias_ebdomadas ' +
                            'mo_oron_hmerhsias_ergasias kathestos_apasxolhshs ' +
                            'typos_apasxolhshs typos_ebdomadas ' +
                            'afora_allagh_oron_ergasias createdAt'
                    ))
                    .sort({
                        kodikos: 1,
                        hmeromhnia_isxyos_oron_ergasias_apo: 1,
                        hmeromhnia_allaghs_orarioy_apo: 1,
                        createdAt: 1
                    })
                    .lean());

                for (const row of istorikoRows) {
                    const key = row.kodikos;
                    if (!istorikoRowsByKodikos.has(key)) {
                        istorikoRowsByKodikos.set(key, []);
                    }
                    istorikoRowsByKodikos.get(key).push(row);
                }

                console.log(
                    `[calcApasxolhseisPeriodoy] Ιστορικές εγγραφές όρων εργασίας: ${istorikoRows.length}`
                );
            } else {
                console.warn(
                    '[calcApasxolhseisPeriodoy] Δεν βρέθηκε διαθέσιμο IstorikoProslhpseonAllagonModel. Θα χρησιμοποιηθούν τα τρέχοντα στοιχεία εργαζομένων.'
                );
            }

            const borrowedProfileContexts = await preloadBorrowedEmploymentProfileContexts({
                team: sessionTeam, employees: ergazomenoi
            });
            const calculationHistoryByEmployeeKey = new Map(ergazomenoi.map((employee) => [
                borrowedProfileEmployeeKey(employee),
                istorikoRowsByKodikos.get(String(employee.kodikos || '').trim()) || []
            ]));
            const effectiveHolidayContextProvider =
                await preloadEffectiveHolidayContextProvider({
                    team: sessionTeam,
                    employees: ergazomenoi,
                    etos: actorSession.yearInUse,
                    periodStart: calculationStartDate,
                    periodEnd: eosDate,
                    normalHistoryByEmployeeKey: calculationHistoryByEmployeeKey,
                    borrowedProfileContexts
                });

            const kodikoiChunks = historicalV2?.staged ? [] : chunkArray(kodikoi, 300);
            let prodhlomena = historicalV2?.rows?.slice() ?? [];

            for (const kodikoiChunk of kodikoiChunks) {
                const prodhlomenaQuery = {
                    team: sessionTeam,
                    company_kod: companyId,
                    kodikos: mongoose.trusted({ $in: kodikoiChunk }),
                    hmeromhnia: mongoose.trusted({
                        $gte: calculationStartDate,
                        $lte: eosDate
                    })
                };

                if (selectedYpokatasthma) {
                    prodhlomenaQuery.ypokatasthma = selectedYpokatasthma;
                }
                const chunkRecords = await ProdhlomenaOrariaModel.find(verifyMonthlyLoanCoverage
                    ? withoutReceivedLoans(prodhlomenaQuery) : prodhlomenaQuery)
                    .select(
                        '_id kodikos ypokatasthma hmeromhnia repo argia is_locked apologistiko_biblio ergani_pipeline ' +
                            'kathgoria_ergasias adeia_apologistika kathgoria_adeias_apologistika orphan_card_resolution zero_length_card_resolution hr_daily_actual_work_resolution ' +
                            'ektakth_oroadeia_apologistika ektakta_diastimata_oroadeias_apologistika ores_ektakths_oroadeias_apologistika ' +
                            'egkekrimenh_anaplhrosh_apologistika egkekrimenh_oroadeia_apologistika egkekrimena_diastimata_oroadeias_apologistika ' +
                            'apo_ora_egkekrimenhs_oroadeias_apologistika eos_ora_egkekrimenhs_oroadeias_apologistika explicit_hourly_leave_hours ' +
                            'kathgoria_ergasias_apologistika repo_apologistika ' +
                            'adeia kathgoria_adeias ores_apoysias hr_declared_leave astheneia astheneia_apologistika apousia_apologistika argia_apologistika ' +
                            'ores_ergasias cards_ores_ergasias ' +
                            'apo_ora_01 eos_ora_01 apo_ora_02 eos_ora_02 apo_ora_03 eos_ora_03 ' +
                            'dialleima_apo_ora_01 dialleima_eos_ora_01 dialleima_apo_ora_02 dialleima_eos_ora_02 dialleima_apo_ora_03 dialleima_eos_ora_03 ' +
                            'cards_apo_ora_01 cards_eos_ora_01 ' +
                            'cards_apo_ora_02 cards_eos_ora_02 ' +
                            'cards_apo_ora_03 cards_eos_ora_03'
                    )
                    .sort({ kodikos: 1, hmeromhnia: 1 })
                    .lean();

                prodhlomena.push(
                    ...chunkRecords.filter((row) => {
                        const employee = employeesByKodikos.get(String(row.kodikos || ''));
                        return employee
                            ? isDateWithinEmploymentPeriod(row.hmeromhnia, employee)
                            : false;
                    })
                );
            }

            if (recalculate) {
                const selected = prodhlomena.filter(row => recalculate.has(String(row._id)));
                if (selected.length !== recalculate.size) throw sourceChangedError();
                prodhlomena = selected;
            }

            assertCardsReceivedForCalculation(prodhlomena.filter(row =>
                (!employmentTime || !isLoanEmploymentTimeRow(row)) && isDateInsideRange(row.hmeromhnia, apoDate, eosDate) && row.is_locked !== true));
            const interimRows = interim ? prodhlomena.slice() : null;
            let interimWeeks;
            let frozenContext = [];
            let frozenRevision;
            if (interim) {
                assertInterimCardsReceived(employmentTime ? interimRows.filter(row => !isLoanEmploymentTimeRow(row)) : interimRows);
                if (dateKeyUtc(apoDate) === dateKeyUtc(periodControlScope.period_start) &&
                    dateKeyUtc(startOfWeekMondayUtc(apoDate)) < dateKeyUtc(apoDate)) {
                    frozenContext = sourceScope ? sourceScope.frozenRows.filter(row => !selection || selection.dirty.has(interimWeekKey(row)))
                        : await loadInterimFrozenContext({ scope: periodControlScope,
                            rows: interimRows, from: startOfWeekMondayUtc(apoDate), to: apoDate });
                    frozenRevision = interimFrozenRevision(frozenContext);
                }
                interimWeeks = classifyInterimWeeks([...interimRows, ...frozenContext], interimRange.through);
            }
            prodhlomena.sort((a, b) => {
                const kodikosCompare = String(a.kodikos || '').localeCompare(
                    String(b.kodikos || '')
                );
                if (kodikosCompare !== 0) return kodikosCompare;

                return new Date(a.hmeromhnia).getTime() - new Date(b.hmeromhnia).getTime();
            });

            const appliedProtectionRowIdsByBranch = new Map();
            for (const row of prodhlomena) {
                const branch = String(row.ypokatasthma || '').trim();
                if (!branch) continue;
                if (!appliedProtectionRowIdsByBranch.has(branch)) {
                    appliedProtectionRowIdsByBranch.set(branch, []);
                }
                appliedProtectionRowIdsByBranch.get(branch).push(row._id);
            }
            const loadedAppliedProtectionContext = await loadAppliedRepoTransferProtectionContext({
                scopes: [...appliedProtectionRowIdsByBranch].map(([ypokatasthma, loadedRowIds]) => ({
                    team: sessionTeam,
                    company_kod: companyId,
                    ypokatasthma,
                    loadedRowIds
                })),
                includeExecutions: true
            });
            const appliedProtectionContext = { ...loadedAppliedProtectionContext,
                entriesByRowId: { ...loadedAppliedProtectionContext.entriesByRowId } };
            // These are the persisted classifications already consumed as HR
            // decisions by the weekly workflow. Preserve them even after unlock,
            // using the same sanitizer as applied repo transfers in both passes.
            const classificationFields = ['kathgoria_ergasias_apologistika',
                'repo_apologistika', 'apologistiko_biblio', 'adeia_apologistika',
                'kathgoria_adeias_apologistika', 'astheneia_apologistika', 'apousia_apologistika'];
            for (const row of prodhlomena) {
                if (!require('./apasxoliseisStage3FingerprintService').positiveClassification(row) &&
                    row.repo_apologistika !== true) continue;
                const id = String(row._id), existing = appliedProtectionContext.entriesByRowId[id];
                if (existing?.state === 'CONFLICT') continue;
                appliedProtectionContext.entriesByRowId[id] = { ...existing, state: 'PROTECTED',
                    protectedValues: { ...Object.fromEntries(classificationFields
                        .filter(field => Object.hasOwn(row, field)).map(field => [field, row[field]])),
                        ...existing?.protectedValues } };
            }
            const calculationDatabase = calculationContext?.model?.db;
            if (!historicalV2 && calculationDatabase) {
                const auditModel = calculationDatabase.models?.ProdhlomenaOrariaAudit;
                const { fields, hasProtectedAccounting, loadManualAccountingRowIds } =
                    require('./employmentFlexibleAccountingService');
                let manual;
                try {
                    if (!auditModel) throw new Error('ProdhlomenaOrariaAudit is unavailable');
                    manual = await loadManualAccountingRowIds({ rows: prodhlomena,
                        scope: periodControlScope, model: auditModel });
                } catch (cause) {
                    throw Object.assign(new Error('Ο Υπολογισμός Απασχολήσεων σταμάτησε επειδή δεν επαληθεύτηκαν οι χειροκίνητες καταχωρίσεις. '
                        + '1. Επαναλάβετε τον υπολογισμό. 2. Αν το πρόβλημα παραμένει, ενημερώστε την υποστήριξη. '
                        + 'Δεν αποθηκεύτηκαν αποτελέσματα υπολογισμού.', { cause }), {
                        code: 'EMPLOYMENT_MANUAL_ACCOUNTING_AUDIT_UNAVAILABLE', statusCode: 409
                    });
                }
                for (const row of prodhlomena) {
                    if (!hasProtectedAccounting(row) && !manual.has(String(row._id))) continue;
                    const id = String(row._id), existing = appliedProtectionContext.entriesByRowId[id];
                    if (existing?.state === 'CONFLICT') continue;
                    appliedProtectionContext.entriesByRowId[id] = { ...existing, state: 'PROTECTED',
                        protectedValues: { ...Object.fromEntries(fields.filter(field => Object.hasOwn(row, field))
                            .map(field => [field, row[field]])), ...existing?.protectedValues } };
                }
            }
            const appliedProtectionReasonsByWeek = new Map();

            const noCardsDisplayContext = await buildNoCardsDisplayContext({
                team: sessionTeam,
                companyId,
                companyKodikos: actorSession.companyKodikos,
                etos: actorSession.yearInUse,
                periodStart: calculationStartDate,
                periodEnd: eosDate
            });
            const recordedTolerance = noCardsDisplayContext.companySettings?.xronos_epitrepomenhs_proorhs_apoxorhshs_se_lepta;
            if (Number.isFinite(recordedTolerance)) proorhApoxorhshMinutes = Math.max(0,recordedTolerance);

            console.log(
                `[calcApasxolhseisPeriodoy] Προδηλωμένα προς έλεγχο: ${prodhlomena.length}`
            );

            const approvedTimeShiftByRowId = new Map();
            const approvedHourlyLeaveByRowId = new Map();
            const leaveCategories = await Models_A.KathgoriesAdeiasModel.find(
                buildHrSelectableLeaveCategoryQuery()).select('kodikos perigrafh').lean();

            const weeklyStateMap = new Map();
            const evidenceEntries = employmentTime ? [] : null;
            const AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS = !employmentTime && (interim || deferFollowingMonth)
                ? dateScopedDailyOperations(dailyOperations, interimWeeks, interimRange, deferFollowingMonth ? eosDate : null)
                : dailyOperations;
            const promoteWeek = row => !interim && selection?.reused.has(interimWeekKey(row)) &&
                row.ergani_pipeline?.interim?.fields;
            const historyUnavailableWeeks = new Set();
            const unavailableHistoryResults = [];

            for (const rec of prodhlomena) {
                const ergazomenos = employeesByKodikos.get(rec.kodikos);
                if (!ergazomenos) continue;
                if (promoteWeek(rec)) continue;
                if (employmentTime && (!isDateInsideRange(rec.hmeromhnia, apoDate, eosDate) ||
                    isLoanEmploymentTimeRow(rec))) continue;
                const calculationRec = normalizeZeroLengthCardPairs(rec);

                const istorikoRows = istorikoRowsByKodikos.get(calculationRec.kodikos) || [];
                const holidayResolution = effectiveHolidayContextProvider.resolveForEmployeeDate({
                    employee: ergazomenos,
                    reviewDate: calculationRec.hmeromhnia,
                    normalHistory: istorikoRows
                });
                if (holidayResolution.blocked === true) {
                    throw Object.assign(new Error(
                        'Απαιτείται έλεγχος HR για το profile δανεισμού.'), {
                        code: holidayResolution.resolution_reason,
                        statusCode: 409
                    });
                }
                const effectiveErgazomenos = {
                    ...ergazomenos,
                    ...holidayResolution.effectiveProfile
                };
                const effectiveArgiesDateSet = new Set(
                    holidayResolution.holidayContext.argiesByDateKey.keys());

                const weekKey = `${calculationRec.kodikos}|${getWeekKeyMonday(calculationRec.hmeromhnia)}`;
                if (effectiveErgazomenos.unavailable_financial_fields?.length &&
                    rec.is_locked !== true && isDateInsideRange(rec.hmeromhnia, apoDate, eosDate)) {
                    unavailableHistoryResults.push({ employee_kodikos: rec.kodikos,
                        date: dateKeyUtc(rec.hmeromhnia), blocking: false,
                        code: 'EMPLOYEE_HISTORY_FINANCIAL_TERMS_UNAVAILABLE',
                        unavailable_fields: effectiveErgazomenos.unavailable_financial_fields });
                }
                if (effectiveErgazomenos.history_terms_unavailable === true) {
                    historyUnavailableWeeks.add(weekKey);
                    if (rec.is_locked !== true && isDateInsideRange(rec.hmeromhnia, apoDate, eosDate))
                        unavailableHistoryResults.push({ employee_kodikos: rec.kodikos,
                            date: dateKeyUtc(rec.hmeromhnia), blocking: false,
                            code: 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED',
                            diagnostics: effectiveErgazomenos.history_warning?.diagnostics || [] });
                    if (!employmentTime && effectiveErgazomenos.legacy_fallback_status !== 'LEGACY_FALLBACK_ASSUMED') continue;
                }

                const resolvedArrangement = effectiveHolidayContextProvider.resolveArrangementForEmployeeDate({
                    employee: ergazomenos, reviewDate: rec.hmeromhnia, normalHistory: istorikoRows,
                    scheduledWorkingDay: scheduledWorkingDay(rec)
                });
                const rowId = String(rec._id);
                // A projected declared rest day still keeps its protected classification.
                // It does not by itself establish an HR-approved arrangement on rerun.
                const projectedDeclaredRest = calculationContext?.normal && !interim && rec.repo === true &&
                    rec.repo_apologistika === true && rec.kathgoria_ergasias_apologistika === 'ΑΝ' &&
                    !rec.apologistiko_biblio && !rec.apousia_apologistika && !rec.adeia_apologistika &&
                    !rec.astheneia_apologistika && !resolvedArrangement?.arrangementEffective &&
                    !loadedAppliedProtectionContext.entriesByRowId?.[rowId];
                const hrAuthoritative = Boolean(appliedProtectionContext.entriesByRowId[rowId]) && !projectedDeclaredRest;
                const approvedHourlyLeave = deriveApprovedHourlyLeave({ row: rec,
                    effectiveEmployee: effectiveErgazomenos, resolvedArrangement, leaveCategories,
                    hrAuthoritative });
                const approvedTimeShift = deriveApprovedTimeShift({ row: rec,
                    effectiveEmployee: effectiveErgazomenos, resolvedArrangement, hrAuthoritative });
                approvedTimeShiftByRowId.set(rowId, approvedTimeShift);
                approvedHourlyLeaveByRowId.set(rowId, approvedHourlyLeave);

                if (employmentTime) {
                    evidenceEntries.push({ row: rec, profile: effectiveErgazomenos, origin: 'OPEN',
                        holidays: effectiveArgiesDateSet });
                    continue;
                }

                if (!weeklyStateMap.has(weekKey)) {
                    const rules = getWorkTimeRules(effectiveErgazomenos);

                    const periodStartDate = new Date(apoDate);
                    const weekStartDate = startOfWeekMondayUtc(calculationRec.hmeromhnia);

                    const isFirstPartialWeek =
                        weekStartDate < periodStartDate &&
                        dateKeyUtc(startOfWeekMondayUtc(periodStartDate)) !==
                            dateKeyUtc(periodStartDate);

                    weeklyStateMap.set(weekKey, {
                        weeklyRegularCardsMinutes: 0,
                        processedRegularMinutes: 0,
                        weeklyOverworkCapMinutes: rules.weeklyOverworkCapMinutes,
                        weeklyLegalLimitMinutes: rules.weeklyLegalLimitMinutes,
                        usedOverworkMinutes: 0,

                        // true μόνο για την 1η εβδομάδα όταν η περίοδος δεν ξεκινά Δευτέρα
                        isFirstPartialWeek
                    });
                }

                const preliminary = buildEmploymentDailyPreliminaryUpdate({ row: approvedLeaveCalculationRow(rec, approvedHourlyLeave, approvedTimeShift),
                    approvedHourlyLeave, approvedTimeShift,
                    effectiveEmployee: effectiveErgazomenos,
                    argiesDateSet: effectiveArgiesDateSet, proorhProseleyshMinutes,
                    proorhApoxorhshMinutes, operations: AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS });
                const weeklyRec = preliminary.workingRow;

                if (isRegularWorkingDayForOverwork(weeklyRec, effectiveErgazomenos)) {
                    weeklyStateMap.get(weekKey).weeklyRegularCardsMinutes +=
                        getPayrollDailyWorkMinutes(weeklyRec, effectiveErgazomenos);
                }
            }

            let employmentTimeResults;
            if (employmentTime) {
                const from = dateKeyUtc(startOfWeekMondayUtc(apoDate));
                const through = dateKeyUtc(eosDate);
                const employeeCodes = [...new Set(evidenceEntries.map(entry => String(entry.row.kodikos)))];
                if (!interim && from < dateKeyUtc(apoDate) && loadInterimFrozenContext) {
                    frozenContext = await loadInterimFrozenContext({ scope: periodControlScope,
                        rows: evidenceEntries.map(entry => entry.row), from: startOfWeekMondayUtc(apoDate), to: apoDate });
                }
                    const evidenceByEmployee = await employmentTime.loadEvidenceBatch?.({
                    scope: periodControlScope, employeeCodes, from, through, asOf: employmentTime.asOf
                });
                employmentTimeResults = buildEmploymentTimeResults({ entries: evidenceEntries, frozenRows: frozenContext,
                    evidenceByEmployee, outsideDays: verifyMonthlyLoanCoverage ? sourceScope.outsideDays : undefined,
                    from, through, asOf: employmentTime.asOf });
            }
            const bulkOps = [];
            const preservedHistoricalDays = new Map();
            const sameRunDailyCalculatedRowIds = new Set();

            if (interim) for (const row of frozenContext) {
                const week = interimWeekKey(row);
                const state = weeklyStateMap.get(week);
                const profile = row.effective_profile_resolved;
                if (state && profile && isRegularWorkingDayForOverwork(row, profile)) {
                    const minutes = getPayrollDailyWorkMinutes(row, profile);
                    state.weeklyRegularCardsMinutes += minutes;
                    state.processedRegularMinutes += minutes;
                }
            }
            if (!interim && selection) for (const rec of prodhlomena) {
                const fields = promoteWeek(rec);
                if (!fields || !isDateInsideRange(rec.hmeromhnia, apoDate, eosDate) || rec.is_locked === true) continue;
                sameRunDailyCalculatedRowIds.add(String(rec._id));
                bulkOps.push({ updateOne: { filter: { _id: rec._id, team: sessionTeam, company_kod: companyId,
                    kodikos: rec.kodikos, hmeromhnia: rec.hmeromhnia },
                    update: { $set: { ...fields, ergani_pipeline: { ...rec.ergani_pipeline, calculation_pending: true } } },
                    upsert: false } });
            }
            const monthlyRows = !interim && selection ? prodhlomena.slice() : null;
            if (monthlyRows) prodhlomena = monthlyRows.filter(row => !promoteWeek(row));
            for (const rec of prodhlomena) {
                const ergazomenos = employeesByKodikos.get(rec.kodikos);
                if (!ergazomenos) continue;
                const employmentTimeResult = employmentTimeResults?.get(String(rec._id));
                if (employmentTime && !employmentTimeResult) continue;
                const calculationRec = normalizeZeroLengthCardPairs(rec);

                const istorikoRows = istorikoRowsByKodikos.get(calculationRec.kodikos) || [];
                const holidayResolution = effectiveHolidayContextProvider.resolveForEmployeeDate({
                    employee: ergazomenos,
                    reviewDate: calculationRec.hmeromhnia,
                    normalHistory: istorikoRows
                });
                if (holidayResolution.blocked === true) {
                    throw Object.assign(new Error(
                        'Απαιτείται έλεγχος HR για το profile δανεισμού.'), {
                        code: holidayResolution.resolution_reason,
                        statusCode: 409
                    });
                }
                const effectiveErgazomenos = {
                    ...ergazomenos,
                    ...holidayResolution.effectiveProfile
                };

                const weekKey = `${rec.kodikos}|${getWeekKeyMonday(rec.hmeromhnia)}`;
                effectiveErgazomenos.weekly_history_terms_unavailable = historyUnavailableWeeks.has(weekKey);
                const weeklyState = weeklyStateMap.get(weekKey);
                const rowId = String(rec._id);
                const approvedHourlyLeave = approvedHourlyLeaveByRowId.get(rowId);
                const approvedTimeShift = approvedTimeShiftByRowId.get(rowId);
                const dailyPlan = buildStage1EffectiveHolidayDailyCalculationUpdate({
                    row: approvedLeaveCalculationRow(rec, approvedHourlyLeave, approvedTimeShift),
                    approvedHourlyLeave,
                    approvedTimeShift,
                    effectiveEmployee: effectiveErgazomenos,
                    holidayContext: holidayResolution.holidayContext, weeklyState, employmentTimeResult,
                    ...(normalVersionedWorkflow ? { preserveVersionedPayableEvidence: true } : {}),
                    appliedProtectionContext, proorhProseleyshMinutes, proorhApoxorhshMinutes,
                    operations: AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS });

                if (!isDateInsideRange(rec.hmeromhnia, apoDate, eosDate)) continue;
                if (rec.is_locked === true) continue;

                if (dailyPlan.protectionDiagnostics.length > 0) {
                    const diagnosticWeekKey = `${rec.kodikos}|${getWeekKeyMonday(rec.hmeromhnia)}`;
                    if (!appliedProtectionReasonsByWeek.has(diagnosticWeekKey)) {
                        appliedProtectionReasonsByWeek.set(diagnosticWeekKey, new Set());
                    }
                    for (const reason of dailyPlan.protectionDiagnostics) {
                        appliedProtectionReasonsByWeek.get(diagnosticWeekKey).add(reason);
                    }
                }
                if (Object.keys(dailyPlan.sanitizedUpdate).length === 0) {
                    if (historicalV2?.staged && (approvedHourlyLeave?.protected || approvedTimeShift?.protected)) {
                        preservedHistoricalDays.set(rowId, {
                            reason: approvedHourlyLeave?.reason || approvedTimeShift?.reason,
                            candidate: employmentTimeResult
                        });
                    }
                    continue;
                }

                sameRunDailyCalculatedRowIds.add(String(rec._id));

                bulkOps.push({
                    updateOne: {
                        filter: {
                            _id: rec._id,
                            team: sessionTeam,
                            company_kod: companyId,
                            kodikos: rec.kodikos,
                            hmeromhnia: rec.hmeromhnia,
                            ...(calculationContext?.normal ? { ypokatasthma: selectedYpokatasthma,
                                is_locked: mongoose.trusted({ $ne: true }), 'ergani_pipeline.cards_pending': false } : {})
                        },
                        update: { $set: { ...dailyPlan.sanitizedUpdate,
                            ...(rec.ergani_pipeline ? { ergani_pipeline: {
                                ...rec.ergani_pipeline, calculation_pending: true } } : {}) } },
                        upsert: false
                    }
                });
            }

            if (monthlyRows) prodhlomena = monthlyRows;
            const employmentTimeWeekPlan = employmentTime && buildWeeklyRepoPostCheckWritePlan({
                rows: prodhlomena, employmentTimeResults
            });
            if (historicalV2?.staged) {
                const settled = await historicalV2.settle(bulkOps, preservedHistoricalDays, employmentTimeWeekPlan.diagnostics);
                calculationOwnership = null;
                return { statusCode: 200, result: { success: true, calculation_executed: !historicalV2.preview,
                    pipelineComplete: false, pendingStages: ['REVIEW'], employeesCount: ergazomenoi.length,
                    recordsUpdated: historicalV2.preview ? 0 : bulkOps.length, ...settled } };
            }
            if (employmentTime && !interim) {
                const { calculationId } = calculationOwnership;
                await runWithPeriodCalculationWriteFence({ scope: periodControlScope, calculationId,
                    work: async ({ session }) => {
                        let certifiedRevision;
                        let current;
                        if (calculationContext?.normal) {
                            current = await verifyScope(session);
                            if (dateKeyUtc(calculationStartDate) < dateKeyUtc(apoDate)) {
                                const prior = await loadInterimFrozenContext({ scope: periodControlScope,
                                    rows: evidenceEntries.map(entry => entry.row), from: calculationStartDate, to: apoDate, session });
                                if (interimFrozenRevision(prior) !== interimFrozenRevision(frozenContext)) throw sourceChangedError();
                            }
                        }
                        if (sourceScope) {
                            if (!current) {
                                await dependencies.claimIncrementalInputs?.({ scope: periodControlScope, session });
                                current = await loadIncrementalScope({ ...scopeInput, session });
                            }
                            assertMonthlyCoverage(periodControlScope, current);
                            if (current.monthlyRevision !== sourceScope.monthlyRevision ||
                                current.rows.some(row => !isProtectedEmploymentTimeRow(row) &&
                                    !sameRunDailyCalculatedRowIds.has(String(row._id)))) throw sourceChangedError(true);
                            certifiedRevision = current.monthlyRevision;
                        }
                        const boundary = certifiedRevision && (employmentTime.database || calculationContext?.normal)
                            ? await require('./employmentTimeResultPersistence').prepareEmploymentTimeBoundary({
                                database: employmentTime.database, scheduleModel: employmentTime.model,
                                scope: periodControlScope, operations: bulkOps, loadFrozenContext: loadInterimFrozenContext,
                                calculationId, outsideDays: current.outsideDays, session
                            }) : null;
                        const operations = historicalV2
                            ? await historicalV2.verifyWritePlan(calculationOwnership, bulkOps, session)
                            : boundary?.operations ?? bulkOps;
                        for (const chunk of chunkArray(operations, 1000)) {
                            const written = await ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false, session });
                            if (written.matchedCount !== chunk.length) throw sourceChangedError();
                        }
                        const transactionRunner = work => work(session);
                        if (certifiedRevision || historicalV2) await completeCalculationPipeline({
                            rows: prodhlomena.filter(row => sameRunDailyCalculatedRowIds.has(String(row._id))),
                            model: ProdhlomenaOrariaModel, runTransaction: transactionRunner
                        });
                        await boundary?.settle();
                        if (current) await settleWithoutDailyRows(current, session);
                        if (historicalV2) await completeHistoricalReconstruction({ scope: periodControlScope, calculationId,
                            requestId: calculationOwnership.historicalRequestId, now, transactionRunner });
                        await releasePeriodCalculationOwnership({ scope: periodControlScope, calculationId,
                            successful: Boolean(certifiedRevision || historicalV2), certifiedRevision, transactionRunner });
                    }
                });
                calculationOwnership = null;
                return { statusCode: 200, result: { success: true, calculation_executed: true,
                    pipelineComplete: false, pendingStages: ['REVIEW'],
                    ...(calculationContext?.normal ? { calculation_engine: 'V2', calculation_entry: 'NORMAL' }
                        : { certification: normalVersionedWorkflow ? 'ISOLATED_APPLICATION' : 'SYNTHETIC_ONLY' }),
                    employeesCount: ergazomenoi.length, recordsUpdated: bulkOps.length,
                    weekly_diagnostics: employmentTimeWeekPlan.diagnostics } };
            }
            if (interim) {
                const calculationId = calculationOwnership.calculationId;
                const dailyUpdates = new Map(bulkOps.map(({ updateOne }) => {
                    const { ergani_pipeline, ...fields } = updateOne.update.$set;
                    return [String(updateOne.filter._id), fields];
                }));
                const weeklyResult = employmentTime ? { interimUpdates: new Map(), cleanWeeks: new Set() }
                    : await runWeeklyRepoPostCheck({
                    sessionTeam, companyId, apoDate, eosDate, selectedYpokatasthma, noCardsDisplayContext,
                    appliedProtectionContext, appliedProtectionReasonsByWeek, periodControlScope, calculationId,
                    sameRunDailyCalculatedRowIds, effectiveHolidayContextProvider,
                    interim: { frozenContext, dailyUpdates, weeks: interimWeeks, selectedCodes,
                        selectedIds: recalculate, collectiveHolidays: sourceScope?.collectiveHolidays }
                });
                const unavailable = new Set(unavailableHistoryResults.map(result =>
                    `${result.employee_kodikos}|${result.date}`));
                const operations = interimRows.filter(row => !employmentTime || !isProtectedEmploymentTimeRow(row)).map(row => {
                    const id = String(row._id);
                    return { updateOne: { filter: { _id: row._id, team: sessionTeam, company_kod: companyId,
                        ypokatasthma: selectedYpokatasthma, hmeromhnia: row.hmeromhnia,
                        is_locked: mongoose.trusted({ $ne: true }), 'ergani_pipeline.cards_pending': false },
                    update: { $set: { 'ergani_pipeline.interim': { ...interimRange, calculationId,
                        ...(frozenRevision ? { frozenRevision } : {}),
                        ...(sourceScope ? { input_revision: sourceScope.weeks.get(interimWeekKey(row)).inputRevision, options,
                            monthly_equivalent: sourceScope.weeks.get(interimWeekKey(row)).monthlyEquivalent &&
                                dailyUpdates.has(id) && !unavailable.has(`${row.kodikos}|${dateKeyUtc(row.hmeromhnia)}`) &&
                                weeklyResult.cleanWeeks.has(interimWeekKey(row)) } : {}),
                        week_status: interimWeeks.get(interimWeekKey(row)),
                        available: dailyUpdates.has(id), fields: { ...dailyUpdates.get(id),
                            ...weeklyResult.interimUpdates.get(id) } } } }, upsert: false, timestamps: false } };
                });
                await finishInterim(async session => {
                    for (const chunk of chunkArray(operations, 1000)) {
                        const written = await ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false, session });
                        if (written.matchedCount !== chunk.length) throw sourceChangedError();
                    }
                });
                return { statusCode: 200, result: { success: true, calculation_executed: true,
                    interim_calculation: interimRange, pipelineComplete: false, pendingStages: ['REVIEW'],
                    employeesCount: ergazomenoi.length, recordsUpdated: operations.length,
                    ...(employmentTime ? {
                        ...(calculationContext?.normal ? { calculation_engine: 'V2', calculation_entry: 'NORMAL' }
                            : { certification: 'SYNTHETIC_ONLY' }),
                        weekly_diagnostics: employmentTimeWeekPlan.diagnostics
                    } : {}),
                    all_results_documented: employmentTime ? [...employmentTimeResults.values()].every(result =>
                        result.coverage !== 'UNKNOWN' && result.pending.length === 0) : sourceScope ? sourceScope.rows.every(row =>
                        recalculate.has(String(row._id)) ? row.is_locked === true || dailyUpdates.has(String(row._id))
                            : row.ergani_pipeline?.interim?.available === true) : dailyUpdates.size === operations.length } };
            }

            if (sourceScope) await runWithPeriodCalculationWriteFence({ scope: periodControlScope,
                calculationId: calculationOwnership.calculationId, work: ({ session }) => verifyScope(session) });
            const CHUNK_SIZE = 1000;
            let totalModified = 0;
            if (transactionEvidence) {
                // Reserve conservatively before any daily business chunk. Automatic
                // decision/transfer transactions still have no evidence seam.
                await transactionEvidence.ensureBudget(Math.ceil(bulkOps.length / CHUNK_SIZE) +
                    Math.ceil(prodhlomena.length / CHUNK_SIZE) + 5 +
                    (getWeeklyRepoTransferApplyRuntimeState().enabled ? 2 * prodhlomena.length : 0));
            }

            for (let i = 0; i < bulkOps.length; i += CHUNK_SIZE) {
                const chunk = bulkOps.slice(i, i + CHUNK_SIZE);
                const write = ({ session }) => ProdhlomenaOrariaModel.bulkWrite(chunk, { ordered: false, session });
                const result = transactionEvidence ? await transactionEvidence.run({
                    chunkId: `daily:${i / CHUNK_SIZE}`, calculationId: calculationOwnership.calculationId,
                    planFingerprint: createHash('sha256').update(JSON.stringify(chunk)).digest('hex'),
                    runTransaction: work => runWithPeriodCalculationWriteFence({ scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId, work }), work: write
                }) : await runWithPeriodCalculationWriteFence({
                    scope: periodControlScope,
                    calculationId: calculationOwnership.calculationId,
                    work: write
                });
                totalModified += result.modifiedCount || 0;
            }

            const weeklyRepoPostCheck = await runWeeklyRepoPostCheck({
                sessionTeam,
                companyId,
                apoDate,
                eosDate,
                selectedYpokatasthma,
                noCardsDisplayContext,
                appliedProtectionContext,
                appliedProtectionReasonsByWeek,
                periodControlScope,
                calculationId: calculationOwnership.calculationId,
                sameRunDailyCalculatedRowIds,
                effectiveHolidayContextProvider,
                ...(deferFollowingMonth ? { deferFollowingMonth } : {}),
                ...(selection?.reused.size ? { promotedWeeks: selection.reused } : {}),
                ...(transactionEvidence ? { transactionEvidence } : {})
            });

            let automaticRepoTransfer = {
                enabled: false,
                approvalQueries: 0,
                executionQueries: 0,
                applied: 0,
                results: []
            };
            const automaticRuntime = getWeeklyRepoTransferApplyRuntimeState();
            if (automaticRuntime.enabled) {
                validateApplySession(actorSession);
                await assertWeeklyRepoTransferApplyIndexesReady();
                const activeReusableApprovals = await listActiveReusablePolicyDecisionRecords({
                    session: actorSession,
                    ypokatasthma: selectedYpokatasthma
                });
                const autoRangeStart = startOfWeekMondayUtc(apoDate);
                const autoRangeEnd = deferFollowingMonth ? eosDate : endOfWeekSundayUtc(eosDate);
                const autoFilter = {
                    team: sessionTeam,
                    company_kod: companyId,
                    ypokatasthma: selectedYpokatasthma,
                    hmeromhnia: mongoose.trusted({ $gte: autoRangeStart, $lte: autoRangeEnd })
                };
                const autoRows = await ProdhlomenaOrariaModel.find(autoFilter)
                        .select(ATOMIC_REPO_TRANSFER_ROW_FIELDS)
                        .sort({ kodikos: 1, hmeromhnia: 1, _id: 1 })
                        .lean();
                const appliedAutoExecutions = appliedProtectionContext.executions || [];
                const atomicProjection = await buildAtomicRepoTransferPolicyPreviewProjection({
                    sessionTeam,
                    companyId,
                    fullPeriodFilter: {
                        team: sessionTeam,
                        company_kod: companyId,
                        ypokatasthma: selectedYpokatasthma
                    },
                    requestedPeriodStart: apoDate,
                    requestedPeriodEnd: eosDate,
                    ...(deferFollowingMonth ? { deferFollowingMonth } : {}),
                    authoritativeAsOfDate: actorSession.appDate,
                    holidayByDateKey: noCardsDisplayContext.argiesByDateKey,
                    holidayContextResolved: noCardsDisplayContext.argiesByDateKey instanceof Map,
                    reusableApprovals: activeReusableApprovals,
                    includeContextGroups: true,
                    sameRunDailyCalculatedRowIds
                });
                const runtimeResult = await runPossibleLeaveRepoAutoRuntime({
                    periodScope: periodControlScope,
                    rows: autoRows,
                    groups: atomicProjection.groups,
                    approvals: activeReusableApprovals,
                    appliedExecutions: appliedAutoExecutions,
                    ...automaticRepoTransferCallbacks({ session: actorSession,
                        periodScope: periodControlScope, calculationId: calculationOwnership.calculationId,
                        ...(transactionEvidence ? { transactionEvidence } : {}) })
                });
                automaticRepoTransfer = {
                    enabled: true,
                    approvalQueries: 1,
                    executionQueries: 0,
                    applied: runtimeResult.results.filter((item) => item.status === 'AUTO_APPLIED').length,
                    results: runtimeResult.results
                };
            }

            // Attest preserved decisions before completing a historical run.
            if (calculationOwnership.historical) {
                const protectedEntries = Object.entries(appliedProtectionContext.entriesByRowId)
                    .filter(([, entry]) => entry.state === 'PROTECTED');
                if (protectedEntries.length) await runWithPeriodCalculationWriteFence({
                    scope: periodControlScope, calculationId: calculationOwnership.calculationId,
                    work: async ({ session }) => {
                        const rows = await ProdhlomenaOrariaModel.find({ team: sessionTeam,
                            company_kod: companyId, _id: mongoose.trusted({ $in: protectedEntries.map(([id]) => id) }) })
                            .session(session).lean();
                        const byId = new Map(rows.map(row => [String(row._id), row]));
                        for (const [id, entry] of protectedEntries) {
                            if (!byId.has(id) || Object.entries(entry.protectedValues).some(([field, value]) =>
                                !require('node:util').isDeepStrictEqual(byId.get(id)[field], value))) {
                                throw Object.assign(new Error('Η επανεκτίμηση δεν ολοκληρώθηκε επειδή δεν επιβεβαιώθηκε η διατήρηση απόφασης HR. 1. Μην οριστικοποιήσετε την περίοδο. 2. Ζητήστε έλεγχο των εφαρμοσμένων αποφάσεων. Ενδέχεται να έχουν αποθηκευτεί μερικά αποτελέσματα. Κωδικός αναφοράς: HR_DECISION_PRESERVATION_FAILED.'),
                                    { code: 'HR_DECISION_PRESERVATION_FAILED', statusCode: 409 });
                            }
                        }
                    }
                });
            }
            console.log(
                `[calcApasxolhseisPeriodoy] ✅ Checked: ${prodhlomena.length}, Updated: ${totalModified}, RepoPostCheckUpdated: ${weeklyRepoPostCheck.recordsUpdated}, RepoDeviations: ${weeklyRepoPostCheck.deviations.length}`
            );

            if (transactionEvidence && calculationOwnership.historical) {
                await transactionEvidence.completionRunner(async dbSession => {
                    const transactionRunner = work => work(dbSession);
                    await completeCalculationPipeline({ recordNoop: true,
                        rows: prodhlomena.filter(row => sameRunDailyCalculatedRowIds.has(String(row._id))),
                        model: ProdhlomenaOrariaModel, runTransaction: transactionRunner });
                    await completeHistoricalReconstruction({ scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId,
                        requestId: calculationOwnership.historicalRequestId, transactionRunner });
                    await releasePeriodCalculationOwnership({ scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId, successful: true, transactionRunner });
                }, work => runWithPeriodCalculationWriteFence({ scope: periodControlScope,
                    calculationId: calculationOwnership.calculationId, work }));
            } else if (sourceScope) {
                await finishMonthly(prodhlomena.filter(row => sameRunDailyCalculatedRowIds.has(String(row._id))));
            } else {
            await completeCalculationPipeline({
                recordNoop: !!transactionEvidence,
                rows: prodhlomena.filter(row => sameRunDailyCalculatedRowIds.has(String(row._id))),
                model: ProdhlomenaOrariaModel,
                runTransaction: work => transactionEvidence ? transactionEvidence.run({
                    chunkId: 'pipeline:complete', calculationId: calculationOwnership.calculationId,
                    planFingerprint: createHash('sha256').update(JSON.stringify([...sameRunDailyCalculatedRowIds].sort())).digest('hex'),
                    runTransaction: callback => runWithPeriodCalculationWriteFence({ scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId, work: callback }),
                    work: ({ session }) => work(session)
                }) : runWithPeriodCalculationWriteFence({ scope: periodControlScope,
                    calculationId: calculationOwnership.calculationId, work: ({ session }) => work(session) })
            });
            if (calculationOwnership.historical) {
                await completeHistoricalReconstruction({ scope: periodControlScope,
                    calculationId: calculationOwnership.calculationId,
                    requestId: calculationOwnership.historicalRequestId,
                    ...(transactionEvidence ? { transactionRunner: transactionEvidence.historicalRunner } : {}) });
            }
            await releasePeriodCalculationOwnership({
                scope: periodControlScope,
                calculationId: calculationOwnership.calculationId,
                successful: true,
                ...(transactionEvidence ? { transactionRunner: transactionEvidence.releaseRunner } : {})
            });
            }
            calculationOwnership = null;
            if (transactionEvidence && !(await transactionEvidence.recover()).periodVerified)
                throw Object.assign(new Error('Final evidence could not be verified'), { code: 'EXECUTION_FINAL_VERIFICATION_FAILED' });
            return { statusCode: 200, result: {
                success: true,
                calculation_executed: true,
                pendingStages: ['REVIEW'],
                pipelineComplete: false,
                all_results_documented: unavailableHistoryResults.length === 0,
                unavailable_results: unavailableHistoryResults,
                message: unavailableHistoryResults.length
                    ? 'Ο υπολογισμός εκτελέστηκε. Ορισμένα επιμέρους αποτελέσματα δεν είναι διαθέσιμα λόγω εκκρεμότητας παλαιού Ιστορικού. Αποθηκεύτηκαν μόνο τα τεκμηριωμένα στοιχεία και η ένδειξη μη διαθεσιμότητας. 1. Ελέγξτε τις αναφερόμενες ημέρες στο Ιστορικό. 2. Ζητήστε τεκμηριωμένη επιβεβαίωση των όρων από τον αρμόδιο υπεύθυνο. Κωδικός αναφοράς: ΙΣΤ-ΚΑΛΥΨΗ-01.'
                    : 'Ο υπολογισμός ολοκληρώθηκε. Εκκρεμεί ο Έλεγχος των αποτελεσμάτων.',
                employeesCount: ergazomenoi.length,
                recordsChecked: prodhlomena.length,
                ...(selection ? { reused_employment_rows: monthlyRows.filter(promoteWeek).length } : {}),
                recordsUpdated: totalModified,
                weeklyRepoPostCheck: {
                    recordsChecked: weeklyRepoPostCheck.recordsChecked,
                    recordsUpdated: weeklyRepoPostCheck.recordsUpdated,
                    deviationsCount: weeklyRepoPostCheck.deviations.length,
                    automaticRepoTransfer,
                    deviationsSaved: weeklyRepoPostCheck.deviationsSaved || 0,
                    compensationBreakdowns: weeklyRepoPostCheck.compensationBreakdowns,
                    deviations: weeklyRepoPostCheck.deviations
                }
            } };
        } catch (error) {
            if (transactionEvidence && calculationOwnership?.historical &&
                await transactionEvidence.canRecoverBeforeFirstWrite()) {
                try { await failHistoricalReconstruction({ scope: periodControlScope, requestId: historicalRequestId,
                    calculationId: calculationOwnership.calculationId, errorCode: error.code || 'CALCULATION_FAILED' }); }
                catch { return {statusCode:409,result:{success:false,code:error.code||'CALCULATION_FAILED',recoveryPending:true,outcome:'COMMIT_UNKNOWN'}}; }
            }
            if (transactionEvidence) return { statusCode: 409, result: { success: false,
                code: error.code || 'EXECUTION_COMMIT_UNKNOWN', outcome: 'COMMIT_UNKNOWN',
                message: 'Η αυτόματη επανεκτίμηση σταμάτησε. Η αποθηκευμένη πράξη ΡΕΠΟ διατηρείται. Ενδέχεται να έχουν αποθηκευτεί επιμέρους υπολογισμοί και η ολοκλήρωση δεν επιβεβαιώθηκε. 1. Ζητήστε έλεγχο των αποθηκευμένων αποτελεσμάτων. 2. Μην επαναλάβετε την ενέργεια πριν επιβεβαιωθεί η κατάστασή της. Κωδικός αναφοράς: ' + (error.code || 'EXECUTION_COMMIT_UNKNOWN') } };
            console.error('[calcApasxolhseisPeriodoy] ❌', error);

            let responseError = error;
            if (!historicalV2?.staged && historicalRequestId && periodControlScope) {
                try {
                    const recovery = await failHistoricalReconstruction({
                        scope: periodControlScope,
                        requestId: historicalRequestId,
                        calculationId: calculationOwnership?.historical
                            ? calculationOwnership.calculationId
                            : '',
                        errorCode: error?.code || 'HISTORICAL_RECONSTRUCTION_CALCULATION_FAILED'
                    });
                    if (recovery.recovered) calculationOwnership = null;
                } catch (recoveryError) {
                    console.error('[calcApasxolhseisPeriodoy] historical recovery failed ❌', {
                        calculationError: error?.code || error?.message,
                        recoveryError: recoveryError?.code || recoveryError?.message
                    });
                    responseError = recoveryError;
                }
            }
            if (!historicalV2?.staged && calculationOwnership) {
                try {
                    await releasePeriodCalculationOwnership({
                        scope: periodControlScope,
                        calculationId: calculationOwnership.calculationId
                    });
                    calculationOwnership = null;
                } catch (releaseError) {
                    console.error('[calcApasxolhseisPeriodoy] ownership release failed ❌', releaseError);
                    responseError = releaseError;
                }
            }
            const status = responseError?.statusCode || 500;
            return { statusCode: status, result: {
                success: false,
                code: responseError?.code || undefined,
                ...(responseError?.code === 'EMPLOYEE_HISTORY_COVERAGE_REQUIRED'
                    ? { diagnostics: responseError.diagnostics || [] } : {}),
                message: status < 500
                    ? responseError.message
                    : 'Σφάλμα κατά τον υπολογισμό απασχολήσεων περιόδου.'
            } };
        }

    };
}
module.exports = { createEmploymentPeriodCalculationService };
const { createHash } = require('node:crypto');
const { assertMonthlyCoverage, calculationOptions, selectWeeks, sourceChangedError } = require('./employmentIncrementalScopeService');
const { isChunkRecorder } = require('./crossPeriodRestReassessmentExecutionStore');
const { dateKeyUtc, startOfWeekMondayUtc: monday, endOfWeekSundayUtc: sunday } = require('../../utils/date/mondaySundayWeek');
const { athensBusinessDate, validateInterimRange, assertInterimCardsReceived, interimError,
    interimWeekKey, classifyInterimWeeks, interimFrozenRevision } = require('./employmentInterimScopeService');

function dateScopedDailyOperations(operations, weeks, range, finalMonthDay) {
    return { ...operations, calculateAdditionalAndOverworkForDay(context, state) {
        const day = context.rec.hmeromhnia;
        const weekEnd = sunday(day);
        if (finalMonthDay ? weekEnd <= finalMonthDay : weeks.get(interimWeekKey(context.rec)) === 'COMPLETE') {
            return operations.calculateAdditionalAndOverworkForDay(context, state);
        }
        // Compare the unchanged classifier at the weekly limits. Keep only
        // classifications determined by the evidence available so far.
        const missingPriorDays = range && range.from > dateKeyUtc(monday(day));
        const alternativeState = { ...state, weeklyRegularCardsMinutes: Number.MAX_SAFE_INTEGER,
            processedRegularMinutes: missingPriorDays ? Number.MAX_SAFE_INTEGER : state.processedRegularMinutes };
        const actual = operations.calculateAdditionalAndOverworkForDay(context, state);
        const alternative = operations.calculateAdditionalAndOverworkForDay(context, alternativeState);
        return Object.fromEntries(Object.entries(actual).map(([field, value]) =>
            [field, Object.is(value, alternative[field]) ? value : !finalMonthDay
                ? null : typeof value === 'number' ? Math.min(value, alternative[field]) : '']));
    } };
}
