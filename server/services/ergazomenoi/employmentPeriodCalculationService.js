'use strict';

// The existing full calculation, shared by authorized callers.
// Dependencies and the authenticated scope are explicit; no HTTP/session fabrication.
function createEmploymentPeriodCalculationService(dependencies) {
    const {
        ATOMIC_REPO_TRANSFER_ROW_FIELDS,
        AUTHORITATIVE_DAILY_CALCULATION_OPERATIONS,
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
        completeHistoricalReconstruction,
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
        validateApplySession
    } = dependencies;
    return async function calculateEmploymentPeriod({ input, accessScope, actorSession, resolvePeriodScope, transactionEvidence }) {
        let calculationOwnership = null;
        let periodControlScope = null;
        let historicalRequestId = '';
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

            const apoDate = dateRange.startDate;
            const eosDate = new Date(dateRange.endDate);
            eosDate.setUTCHours(23, 59, 59, 999);
            const calculationStartDate = startOfWeekMondayUtc(apoDate);

            const selectedYpokatasthma = scopedYpokatasthma;
            periodControlScope = await resolvePeriodScope(selectedYpokatasthma);
            if (
                asDateOnlyUtc(periodControlScope.period_start).getTime() !== asDateOnlyUtc(apoDate).getTime() ||
                asDateOnlyUtc(periodControlScope.period_end).getTime() !== asDateOnlyUtc(eosDate).getTime()
            ) {
                const error = new Error('Ο υπολογισμός πρέπει να αφορά ακριβώς την ενεργή περίοδο.');
                error.code = 'PERIOD_CONTROL_SCOPE_MISMATCH';
                error.statusCode = 409;
                throw error;
            }
            historicalRequestId = String(input?.historical_reconstruction_request_id || '').trim();
            if (transactionEvidence) {
                transactionEvidence.assertScope(periodControlScope, historicalRequestId);
                transactionEvidence.assertCompletionReady();
            }
            if (historicalRequestId) assertCriticalEmploymentDecisionRole(actorSession);
            calculationOwnership = await acquirePeriodCalculationOwnership({ scope: periodControlScope,
                historicalRequestId, ...(transactionEvidence ? { calculationId: transactionEvidence.calculationId,
                    transactionRunner: transactionEvidence.acquisitionRunner } : {}) });

            const proorhProseleyshMinutes = parseInt(proorh_proseleysh || 0, 10) || 0;
            let proorhApoxorhshMinutes = parseInt(proorhApoxorhsh_stathera || 0, 10) || 0;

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
                if (transactionEvidence) await transactionEvidence.ensureBudget(3);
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
                calculationOwnership = null;
                if (transactionEvidence && !(await transactionEvidence.recover()).periodVerified)
                    throw Object.assign(new Error('Final evidence could not be verified'), { code: 'EXECUTION_FINAL_VERIFICATION_FAILED' });
                return { statusCode: 200, result: {
                    success: true,
                    message: 'Δεν βρέθηκαν εργαζόμενοι για τα κριτήρια επιλογής.',
                    employeesCount: 0,
                    recordsChecked: 0,
                    recordsUpdated: 0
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

            const kodikoiChunks = chunkArray(kodikoi, 300);
            const prodhlomena = [];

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
                const chunkRecords = await ProdhlomenaOrariaModel.find(prodhlomenaQuery)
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

            assertCardsReceivedForCalculation(prodhlomena.filter(row =>
                isDateInsideRange(row.hmeromhnia, apoDate, eosDate) && row.is_locked !== true));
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
            const historyUnavailableWeeks = new Set();
            const unavailableHistoryResults = [];

            for (const rec of prodhlomena) {
                const ergazomenos = employeesByKodikos.get(rec.kodikos);
                if (!ergazomenos) continue;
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
                    if (effectiveErgazomenos.legacy_fallback_status !== 'LEGACY_FALLBACK_ASSUMED') continue;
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

                const resolvedArrangement = effectiveHolidayContextProvider.resolveArrangementForEmployeeDate({
                    employee: ergazomenos, reviewDate: rec.hmeromhnia, normalHistory: istorikoRows,
                    scheduledWorkingDay: scheduledWorkingDay(rec)
                });
                const approvedHourlyLeave = deriveApprovedHourlyLeave({ row: rec,
                    effectiveEmployee: effectiveErgazomenos, resolvedArrangement, leaveCategories,
                    hrAuthoritative: Boolean(appliedProtectionContext?.entriesByRowId?.[String(rec._id)]) });
                const approvedTimeShift = deriveApprovedTimeShift({ row: rec,
                    effectiveEmployee: effectiveErgazomenos, resolvedArrangement,
                    hrAuthoritative: Boolean(appliedProtectionContext?.entriesByRowId?.[String(rec._id)]) });
                approvedTimeShiftByRowId.set(String(rec._id), approvedTimeShift);
                approvedHourlyLeaveByRowId.set(String(rec._id), approvedHourlyLeave);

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

            const bulkOps = [];
            const sameRunDailyCalculatedRowIds = new Set();

            for (const rec of prodhlomena) {
                const ergazomenos = employeesByKodikos.get(rec.kodikos);
                if (!ergazomenos) continue;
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
                const dailyPlan = buildStage1EffectiveHolidayDailyCalculationUpdate({
                    row: approvedLeaveCalculationRow(rec, approvedHourlyLeaveByRowId.get(String(rec._id)), approvedTimeShiftByRowId.get(String(rec._id))),
                    approvedHourlyLeave: approvedHourlyLeaveByRowId.get(String(rec._id)),
                    approvedTimeShift: approvedTimeShiftByRowId.get(String(rec._id)),
                    effectiveEmployee: effectiveErgazomenos,
                    holidayContext: holidayResolution.holidayContext, weeklyState,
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
                if (Object.keys(dailyPlan.sanitizedUpdate).length === 0) continue;

                sameRunDailyCalculatedRowIds.add(String(rec._id));

                bulkOps.push({
                    updateOne: {
                        filter: {
                            _id: rec._id,
                            team: sessionTeam,
                            company_kod: companyId,
                            kodikos: rec.kodikos,
                            hmeromhnia: rec.hmeromhnia
                        },
                        update: { $set: { ...dailyPlan.sanitizedUpdate,
                            ...(rec.ergani_pipeline ? { ergani_pipeline: {
                                ...rec.ergani_pipeline, calculation_pending: true } } : {}) } },
                        upsert: false
                    }
                });
            }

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
                const autoRangeEnd = endOfWeekSundayUtc(eosDate);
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
            if (historicalRequestId && periodControlScope) {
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
            if (calculationOwnership) {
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
const { isChunkRecorder } = require('./crossPeriodRestReassessmentExecutionStore');
