const phaseDetectorService = require('./phaseDetectorService');
const { ApasxolhseisPeriodFactsModel } = require('../../models/kinhseis');
const {
    createWeeklyPayrollCarryOver,
    materializeInMemory
} = require('./weeklyPayrollCarryOverService');

const ALLOWED_SCOPES = new Set(['MONTHLY', 'TERMINATION', 'MANUAL']);
const SOURCE_VERSION = 'workFactsPrecalc:v2';
const HOURS_FIELDS = [
    'workingHours',
    'absenceHours',
    'nightHours',
    'holidayHours',
    'yperergasiaHours',
    'nomimiYperoriaHours',
    'paranomiYperoriaHours',
    'sixthDayHours',
    'prosthetiErgasiaHours'
];

function toTrimmedString(value) {
    return String(value ?? '').trim();
}

function toNumberOrZero(value) {
    if (value === null || value === undefined || value === '') return 0;

    const n = Number(String(value).replace(',', '.').trim());
    return Number.isFinite(n) ? n : 0;
}

function roundHours(value) {
    return +toNumberOrZero(value).toFixed(4);
}

function parseDateOnlyUTC(value) {
    const raw = toTrimmedString(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;

    const [year, month, day] = raw.split('-').map((part) => Number.parseInt(part, 10));
    const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));

    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        return null;
    }

    return date;
}

function formatDateYMD(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';

    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
}

function dateOnlyUTC(value) {
    const date = parseDateOnlyUTC(value);
    return date ? date : null;
}

function normalizeWorkFactsAsOfDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return formatDateYMD(new Date(Date.UTC(
            value.getUTCFullYear(),
            value.getUTCMonth(),
            value.getUTCDate()
        )));
    }
    const raw = toTrimmedString(value);
    const greekDate = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const candidate = greekDate
        ? `${greekDate[3]}-${greekDate[2]}-${greekDate[1]}`
        : raw;
    const parsed = parseDateOnlyUTC(candidate);
    return parsed ? formatDateYMD(parsed) : null;
}

function resolveWorkFactsAsOfContext({
    explicitAsOfDate,
    explicitSource = 'SESSION_APP_DATE',
    clock = () => new Date()
} = {}) {
    const hasExplicitValue =
        explicitAsOfDate !== null &&
        explicitAsOfDate !== undefined &&
        toTrimmedString(explicitAsOfDate) !== '';
    if (hasExplicitValue) {
        const normalized = normalizeWorkFactsAsOfDate(explicitAsOfDate);
        return normalized
            ? Object.freeze({
                ok: true,
                asOfDate: normalized,
                asOfDateSource: toTrimmedString(explicitSource) || 'SESSION_APP_DATE',
                reason: null
            })
            : Object.freeze({
                ok: false,
                asOfDate: null,
                asOfDateSource: toTrimmedString(explicitSource) || 'SESSION_APP_DATE',
                reason: 'INVALID_AS_OF_DATE'
            });
    }

    const normalized = normalizeWorkFactsAsOfDate(
        typeof clock === 'function' ? clock() : null
    );
    return normalized
        ? Object.freeze({
            ok: true,
            asOfDate: normalized,
            asOfDateSource: 'SYSTEM_CLOCK',
            reason: null
        })
        : Object.freeze({
            ok: false,
            asOfDate: null,
            asOfDateSource: 'SYSTEM_CLOCK',
            reason: 'INVALID_AS_OF_DATE'
        });
}

function normalizeScope(scope, warnings) {
    const normalizedScope = toTrimmedString(scope).toUpperCase();

    if (ALLOWED_SCOPES.has(normalizedScope)) {
        return normalizedScope;
    }

    warnings.push(
        `Invalid scope "${toTrimmedString(scope)}". Χρησιμοποιήθηκε scope MANUAL.`
    );
    return 'MANUAL';
}

function normalizeScopeValue(scope) {
    const warnings = [];
    return normalizeScope(scope, warnings);
}

function buildFailedPayload({
    team,
    company_kod,
    ypokatasthma,
    kodikos,
    apo,
    eos,
    scope,
    requestedBy,
    warnings,
    asOfDate = null,
    asOfDateSource = ''
}) {
    return {
        team: toTrimmedString(team),
        company_kod: toTrimmedString(company_kod),
        ypokatasthma: toTrimmedString(ypokatasthma),
        kodikos: toTrimmedString(kodikos),
        apo,
        eos,
        scope,
        requestedBy: toTrimmedString(requestedBy),
        asOfDate,
        asOfDateSource,
        status: 'FAILED',
        generatedAt: new Date().toISOString(),
        phases: [],
        phaseSummary: [],
        dailyFacts: [],
        weeklyCarryOverDifferences: [],
        totals: buildEmptyTotals(),
        warnings
    };
}

function buildEmptyTotals() {
    return HOURS_FIELDS.reduce((totals, field) => {
        totals[field] = 0;
        return totals;
    }, {});
}

function hasSourcePhaseNo(operationalPhase, phaseNo) {
    const phaseNumber = Number.parseInt(phaseNo, 10);
    if (!Number.isInteger(phaseNumber)) return false;

    const sourcePhaseNos = Array.isArray(operationalPhase?.sourcePhaseNos)
        ? operationalPhase.sourcePhaseNos
        : [];

    return sourcePhaseNos.map((value) => Number.parseInt(value, 10)).includes(phaseNumber);
}

function isDateInsideOperationalPhase(dateValue, operationalPhase) {
    const date = parseDateOnlyUTC(dateValue);
    const apo = parseDateOnlyUTC(operationalPhase?.apo);
    const eos = parseDateOnlyUTC(operationalPhase?.eos);

    return Boolean(date && apo && eos && date >= apo && date <= eos);
}

function findOperationalPhaseForDay({ phaseNo, day, operationalPhases }) {
    const bySourcePhase = operationalPhases.find((operationalPhase) =>
        hasSourcePhaseNo(operationalPhase, phaseNo)
    );

    if (bySourcePhase) return bySourcePhase;

    return operationalPhases.find((operationalPhase) =>
        isDateInsideOperationalPhase(day?.date, operationalPhase)
    ) || null;
}

function buildOperationalPhaseKey(operationalPhase, phase) {
    if (!operationalPhase) {
        return [
            'diagnostic',
            phase?.phaseNo || 'NA',
            toTrimmedString(phase?.detectedKathestosCode) || 'NA',
            toTrimmedString(phase?.apo) || 'NA',
            toTrimmedString(phase?.eos) || 'NA'
        ].join('|');
    }

    return [
        'operational',
        operationalPhase.phaseNo || 'NA',
        toTrimmedString(operationalPhase.detectedKathestosCode || operationalPhase.kathestosCode) ||
            'NA',
        toTrimmedString(operationalPhase.apo) || 'NA',
        toTrimmedString(operationalPhase.eos) || 'NA'
    ].join('|');
}

function buildBaseDailyFacts({ detectorResult }) {
    const phases = Array.isArray(detectorResult?.phases) ? detectorResult.phases : [];
    const operationalPhases = Array.isArray(detectorResult?.operationalPhases)
        ? detectorResult.operationalPhases
        : [];

    return phases.flatMap((phase) => {
        const diagnosticPhaseNo = phase?.phaseNo || null;
        const dailyRows = Array.isArray(phase?.daily) ? phase.daily : [];

        return dailyRows.map((day) => {
            const operationalPhase = findOperationalPhaseForDay({
                phaseNo: diagnosticPhaseNo,
                day,
                operationalPhases
            });
            const effectiveKathestosCode = toTrimmedString(
                operationalPhase?.detectedKathestosCode ||
                    operationalPhase?.kathestosCode ||
                    phase?.detectedKathestosCode
            );
            const effectiveKathestos = toTrimmedString(
                operationalPhase?.detectedKathestos || phase?.detectedKathestos
            );

            return {
                date: toTrimmedString(day?.date),
                phaseKey: buildOperationalPhaseKey(operationalPhase, phase),
                phaseNo: diagnosticPhaseNo,
                diagnosticPhaseNo,
                operationalPhaseNo: operationalPhase?.phaseNo || null,
                effectiveKathestosCode,
                effectiveKathestos,
                source: operationalPhase ? 'OPERATIONAL_PHASE' : 'DIAGNOSTIC_PHASE_FALLBACK',
                workingHours: roundHours(day?.payHours ?? day?.hours),
                actualWorkHours: roundHours(day?.actualWorkHours),
                leaveHours: roundHours(day?.leaveHours),
                sicknessHours: roundHours(day?.sicknessHours),
                countsAsActualWorkDay: day?.countsAsActualWorkDay === true,
                actualWorkFactReasons: Array.isArray(day?.actualWorkFactReasons)
                    ? day.actualWorkFactReasons
                    : [],
                weeklySixthSeventhPolicyVersion:
                    day?.weeklySixthSeventhPolicyVersion || null,
                weeklyComplianceStatus: day?.weeklyComplianceStatus || null,
                weeklyComplianceReasons: Array.isArray(day?.weeklyComplianceReasons)
                    ? day.weeklyComplianceReasons
                    : [],
                weeklyComplianceWarnings: Array.isArray(day?.weeklyComplianceWarnings)
                    ? day.weeklyComplianceWarnings
                    : [],
                isSixthDay: day?.isSixthDay === true,
                isSeventhDay: day?.isSeventhDay === true,
                absenceHours: roundHours(day?.absenceHours),
                nightHours: roundHours(day?.nightHours),
                holidayHours: roundHours(day?.holidayHours),
                yperergasiaHours: roundHours(day?.yperergasiaHours),
                nomimiYperoriaHours: roundHours(day?.nomimiYperoriaHours),
                paranomiYperoriaHours: roundHours(day?.paranomiYperoriaHours),
                sixthDayHours: roundHours(day?.sixthDayHours),
                prosthetiErgasiaHours: roundHours(day?.prosthetiErgasiaHours),
                ...day?.approvedPayrollHours,
                insuranceExemptionEligible: effectiveKathestosCode === '0',
                warnings: Array.isArray(day?.warnings) ? day.warnings : []
            };
        });
    });
}

function buildPhaseSummary({ dailyFacts, detectorResult }) {
    const operationalPhases = Array.isArray(detectorResult?.operationalPhases)
        ? detectorResult.operationalPhases
        : [];
    const factsByPhaseKey = new Map();

    dailyFacts.forEach((fact) => {
        if (!factsByPhaseKey.has(fact.phaseKey)) {
            factsByPhaseKey.set(fact.phaseKey, []);
        }

        factsByPhaseKey.get(fact.phaseKey).push(fact);
    });

    return operationalPhases
        .map((operationalPhase) => {
            const phaseKey = buildOperationalPhaseKey(operationalPhase);
            const facts = factsByPhaseKey.get(phaseKey) || [];
            if (facts.length === 0) return null;

            const effectiveKathestosCode = toTrimmedString(
                operationalPhase.detectedKathestosCode || operationalPhase.kathestosCode
            );
            const dates = facts.map((fact) => fact.date).filter(Boolean).sort();

            return {
                phaseKey,
                phaseNo: facts[0]?.phaseNo || null,
                operationalPhaseNo: operationalPhase.phaseNo || null,
                apo: dates[0] || toTrimmedString(operationalPhase.apo),
                eos: dates[dates.length - 1] || toTrimmedString(operationalPhase.eos),
                effectiveKathestosCode,
                effectiveKathestos: toTrimmedString(operationalPhase.detectedKathestos),
                source: 'OPERATIONAL_PHASE',
                workingHours: roundHours(
                    facts.reduce((sum, fact) => sum + toNumberOrZero(fact.workingHours), 0)
                ),
                absenceHours: roundHours(
                    facts.reduce((sum, fact) => sum + toNumberOrZero(fact.absenceHours), 0)
                ),
                insuranceExemptionEligible: effectiveKathestosCode === '0',
                warnings: [
                    ...new Set(facts.flatMap((fact) => Array.isArray(fact.warnings)
                        ? fact.warnings
                        : []))
                ]
            };
        })
        .filter(Boolean);
}

function buildTotals(dailyFacts) {
    const totals = buildEmptyTotals();
    const certifiedFields = Object.keys(dailyFacts.find(fact => Object.hasOwn(fact, 'seventhDayHours')) || {})
        .filter(field => field.endsWith('Hours') || field.startsWith('ores_'));
    const { contractExcessColumns } = require('../../../public/js/ergazomenoi/programmata/employmentTimeReadProjection');
    const excessFields = new Set(contractExcessColumns.map(({ field }) => field));
    const applicable = dailyFacts.filter(fact => fact.date && fact.date >= '2026-11-01');
    for (const field of new Set([...HOURS_FIELDS, ...certifiedFields])) {
        if (excessFields.has(field)) continue;
        const values = dailyFacts.map(fact => fact[field]);
        totals[field] = values.includes(null) ? null : roundHours(values.reduce((sum, value) =>
            sum + toNumberOrZero(value), 0));
    }
    for (const field of excessFields) {
        if (!applicable.some(fact => Object.hasOwn(fact, field))) continue;
        const values = applicable.map(fact => fact[field]);
        totals[field] = values.some(value => !Number.isFinite(value)) ? null
            : values.reduce((sum, value) => sum + Math.round(value * 3600), 0) / 3600;
    }
    return totals;
}

function buildWeeklyCarryOverDifferences({
    detectorResult,
    scopeKey,
    materializedStore = null
} = {}) {
    const analyses = Array.isArray(detectorResult?.weeklyAnalyses)
        ? detectorResult.weeklyAnalyses
        : [];
    const carryOvers = [];

    analyses.forEach((analysis) => {
        const sourcePayrollMonth = toTrimmedString(analysis?.weekStart).slice(0, 7);
        const targetPayrollMonth = toTrimmedString(analysis?.weekEnd).slice(0, 7);
        const requestedPayrollMonth =
            toTrimmedString(analysis?.requestedPeriod?.start).slice(0, 7);
        if (
            analysis?.complete !== true ||
            analysis?.status !== 'READY' ||
            !sourcePayrollMonth ||
            !targetPayrollMonth ||
            sourcePayrollMonth === targetPayrollMonth ||
            requestedPayrollMonth !== targetPayrollMonth
        ) {
            return;
        }

        const dailyFacts = (Array.isArray(analysis.dailyFacts)
            ? analysis.dailyFacts
            : [])
            .filter((fact) =>
                toTrimmedString(fact?.date).slice(0, 7) === sourcePayrollMonth
            );
        const sourceFactDates = [
            ...new Set(
                dailyFacts
                    .filter((fact) =>
                        [
                            fact?.yperergasiaHours,
                            fact?.nomimiYperoriaHours,
                            fact?.paranomiYperoriaHours,
                            fact?.sixthDayHours
                        ].some((value) => toNumberOrZero(value) !== 0)
                    )
                    .map((fact) => toTrimmedString(fact?.date))
                    .filter(Boolean)
            )
        ].sort();
        const breakdown = {
            yperergasia: roundHours(dailyFacts.reduce(
                (sum, fact) => sum + toNumberOrZero(fact.yperergasiaHours),
                0
            )),
            yperoria: roundHours(dailyFacts.reduce(
                (sum, fact) =>
                    sum +
                    toNumberOrZero(fact.nomimiYperoriaHours) +
                    toNumberOrZero(fact.paranomiYperoriaHours),
                0
            )),
            sixthDay: roundHours(dailyFacts.reduce(
                (sum, fact) => sum + toNumberOrZero(fact.sixthDayHours),
                0
            )),
            otherWeekly: 0
        };
        if (Object.values(breakdown).every((value) => value === 0)) return;

        const carryOver = createWeeklyPayrollCarryOver({
            scopeKey,
            sourceWeekDate: analysis.weekStart,
            sourcePayrollMonth,
            targetPayrollMonth,
            breakdown
        });
        if (carryOver.ok !== true) return;
        const auditableCarryOver = {
            ...carryOver,
            sourceFactDates
        };

        if (materializedStore instanceof Map) {
            const materialized = materializeInMemory(materializedStore, auditableCarryOver);
            carryOvers.push({
                ...auditableCarryOver,
                materializationStatus: materialized.status
            });
            return;
        }
        carryOvers.push(auditableCarryOver);
    });

    return carryOvers;
}

function validateInput({ team, company_kod, kodikos, apo, eos }) {
    const warnings = [];
    const cleanTeam = toTrimmedString(team);
    const cleanCompany = toTrimmedString(company_kod);
    const cleanKodikos = toTrimmedString(kodikos);
    const apoDate = parseDateOnlyUTC(apo);
    const eosDate = parseDateOnlyUTC(eos);

    if (!cleanTeam) warnings.push('Λείπει team.');
    if (!cleanCompany) warnings.push('Λείπει company_kod.');
    if (!cleanKodikos) warnings.push('Λείπει kodikos.');
    if (!apoDate) warnings.push('Το apo δεν είναι έγκυρη ημερομηνία.');
    if (!eosDate) warnings.push('Το eos δεν είναι έγκυρη ημερομηνία.');
    if (apoDate && eosDate && apoDate > eosDate) warnings.push('Το apo πρέπει να είναι <= eos.');

    return {
        isValid: warnings.length === 0,
        warnings,
        team: cleanTeam,
        company_kod: cleanCompany,
        kodikos: cleanKodikos,
        apo: apoDate ? formatDateYMD(apoDate) : toTrimmedString(apo),
        eos: eosDate ? formatDateYMD(eosDate) : toTrimmedString(eos)
    };
}

function normalizeSnapshotKey({ team, company_kod, kodikos, apo, eos, scope = 'MANUAL' }) {
    const input = validateInput({ team, company_kod, kodikos, apo, eos });
    const warnings = [...input.warnings];
    const normalizedScope = normalizeScope(scope, warnings);
    const apoDate = dateOnlyUTC(input.apo);
    const eosDate = dateOnlyUTC(input.eos);

    return {
        isValid: input.isValid && Boolean(apoDate && eosDate),
        warnings,
        team: input.team,
        company_kod: input.company_kod,
        kodikos: input.kodikos,
        apo: apoDate,
        eos: eosDate,
        apoYMD: input.apo,
        eosYMD: input.eos,
        scope: normalizedScope
    };
}

function snapshotQueryFromKey(key) {
    return {
        team: key.team,
        company_kod: key.company_kod,
        kodikos: key.kodikos,
        apo: key.apo,
        eos: key.eos,
        scope: key.scope
    };
}

function normalizeSnapshotForReturn(snapshot, extra = {}) {
    if (!snapshot) return null;

    const plain = typeof snapshot.toObject === 'function' ? snapshot.toObject() : { ...snapshot };

    return {
        ...plain,
        ...extra,
        apo: formatDateYMD(plain.apo),
        eos: formatDateYMD(plain.eos),
        asOfDate: formatDateYMD(plain.asOfDate),
        generatedAt: plain.generatedAt instanceof Date
            ? plain.generatedAt.toISOString()
            : plain.generatedAt
    };
}

function buildSnapshotDocument(payload, key) {
    const generatedAtDate = payload.generatedAt
        ? new Date(payload.generatedAt)
        : new Date();

    return {
        team: key.team,
        company_kod: key.company_kod,
        ypokatasthma: toTrimmedString(payload.ypokatasthma),
        kodikos: key.kodikos,
        apo: key.apo,
        eos: key.eos,
        scope: key.scope,
        status: ['READY', 'LOCKED', 'STALE', 'FAILED'].includes(toTrimmedString(payload.status))
            ? toTrimmedString(payload.status)
            : 'FAILED',
        generatedAt: Number.isNaN(generatedAtDate.getTime()) ? new Date() : generatedAtDate,
        generatedBy: toTrimmedString(payload.generatedBy || payload.requestedBy),
        sourceVersion: toTrimmedString(payload.sourceVersion) || SOURCE_VERSION,
        asOfDate: payload.asOfDate ? parseDateOnlyUTC(payload.asOfDate) : null,
        asOfDateSource: toTrimmedString(payload.asOfDateSource) || undefined,
        phases: Array.isArray(payload.phases) ? payload.phases : [],
        phaseSummary: Array.isArray(payload.phaseSummary) ? payload.phaseSummary : [],
        dailyFacts: Array.isArray(payload.dailyFacts) ? payload.dailyFacts : [],
        weeklyCarryOverDifferences: Array.isArray(payload.weeklyCarryOverDifferences)
            ? payload.weeklyCarryOverDifferences
            : [],
        totals: payload.totals && typeof payload.totals === 'object' ? payload.totals : {},
        warnings: Array.isArray(payload.warnings) ? payload.warnings.map(toTrimmedString) : [],
        inputFingerprint: toTrimmedString(payload.inputFingerprint)
    };
}

function buildReadyWorkFactsPayload({
    input,
    normalizedScope,
    ypokatasthma = '',
    requestedBy = '',
    warnings = [],
    detectorResult,
    asOfContext = null
}) {
    const dailyFacts = buildBaseDailyFacts({ detectorResult });
    const phaseSummary = buildPhaseSummary({ dailyFacts, detectorResult });
    const weeklyCarryOverDifferences = buildWeeklyCarryOverDifferences({
        detectorResult,
        scopeKey: [input.team, input.company_kod, input.kodikos].join('|')
    });
    const detectorWarnings = Array.isArray(detectorResult?.warnings)
        ? detectorResult.warnings
        : [];

    return {
        team: input.team,
        company_kod: input.company_kod,
        ypokatasthma,
        kodikos: input.kodikos,
        apo: input.apo,
        eos: input.eos,
        scope: normalizedScope,
        requestedBy: toTrimmedString(requestedBy),
        status: 'READY',
        generatedAt: new Date().toISOString(),
        asOfDate: asOfContext?.asOfDate || detectorResult?.asOfDate || null,
        asOfDateSource:
            asOfContext?.asOfDateSource || detectorResult?.asOfDateSource || '',
        phases: Array.isArray(detectorResult?.phases) ? detectorResult.phases : [],
        phaseSummary,
        dailyFacts,
        weeklyCarryOverDifferences,
        totals: buildTotals(dailyFacts),
        warnings: [...warnings, ...detectorWarnings]
    };
}

async function generateWorkFactsForEmployeePeriod({
    team,
    company_kod,
    kodikos,
    apo,
    eos,
    scope = 'MANUAL',
    ypokatasthma = '',
    requestedBy = '',
    asOfDate = null,
    asOfDateSource = '',
    clock
}) {
    const input = validateInput({ team, company_kod, kodikos, apo, eos });
    const warnings = [...input.warnings];
    const normalizedScope = normalizeScope(scope, warnings);
    const asOfContext = resolveWorkFactsAsOfContext({
        explicitAsOfDate: asOfDate,
        explicitSource: asOfDateSource,
        clock
    });

    if (!input.isValid) {
        return buildFailedPayload({
            team: input.team,
            company_kod: input.company_kod,
            ypokatasthma: toTrimmedString(ypokatasthma),
            kodikos: input.kodikos,
            apo: input.apo,
            eos: input.eos,
            scope: normalizedScope,
            requestedBy,
            warnings,
            asOfDate: asOfContext.asOfDate,
            asOfDateSource: asOfContext.asOfDateSource
        });
    }
    if (!asOfContext.ok) {
        return buildFailedPayload({
            team: input.team,
            company_kod: input.company_kod,
            ypokatasthma: toTrimmedString(ypokatasthma),
            kodikos: input.kodikos,
            apo: input.apo,
            eos: input.eos,
            scope: normalizedScope,
            requestedBy,
            warnings: [...warnings, asOfContext.reason],
            asOfDate: null,
            asOfDateSource: asOfContext.asOfDateSource
        });
    }

    try {
        const detectorResult = await phaseDetectorService.detectPayrollPhasesForDateRange({
            team: input.team,
            company_kod: input.company_kod,
            kodikos: input.kodikos,
            ypokatasthma,
            apo: input.apo,
            eos: input.eos,
            asOfDate: asOfContext.asOfDate,
            asOfDateSource: asOfContext.asOfDateSource
        });
        return buildReadyWorkFactsPayload({
            input,
            normalizedScope,
            ypokatasthma,
            requestedBy,
            warnings,
            detectorResult,
            asOfContext
        });
    } catch (error) {
        return buildFailedPayload({
            team: input.team,
            company_kod: input.company_kod,
            ypokatasthma,
            kodikos: input.kodikos,
            apo: input.apo,
            eos: input.eos,
            scope: normalizedScope,
            requestedBy,
            warnings: [...warnings, error.message || 'Σφάλμα παραγωγής work facts.'],
            asOfDate: asOfContext.asOfDate,
            asOfDateSource: asOfContext.asOfDateSource
        });
    }
}

async function findWorkFactsSnapshot({ team, company_kod, kodikos, apo, eos, scope = 'MANUAL' }) {
    const key = normalizeSnapshotKey({ team, company_kod, kodikos, apo, eos, scope });

    if (!key.isValid) {
        return null;
    }

    const snapshot = await ApasxolhseisPeriodFactsModel.findOne(snapshotQueryFromKey(key)).lean();
    return normalizeSnapshotForReturn(snapshot);
}

async function loadPayrollWeeklyTimeSettlements({ team, company_kod, kodikos, apo, eos, ypokatasthma }) {
    const key = normalizeSnapshotKey({ team, company_kod, kodikos, apo, eos });
    if (!key.isValid) return [];
    const { settlements, frozenScopes } = await require('./payrollEmploymentHoursService').resolvePayrollEvidence({
        team: key.team, company_kod: key.company_kod, kodikos: key.kodikos, ypokatasthma,
        from: key.apo, through: key.eos
    });
    const mongoose = require('mongoose');
    const controls = await require('../../models/apasxoliseisPeriodControl').find({
        team: key.team, company_kod: key.company_kod, ...(ypokatasthma && { ypokatasthma }),
        ...(frozenScopes.length && { _id: mongoose.trusted({ $nin: frozenScopes.map(control => control._id) }) }),
        period_start: mongoose.trusted({ $lte: key.eos }), period_end: mongoose.trusted({ $gte: key.apo }),
        'weekly_time_settlements.employeeCode': key.kodikos
    }).select('ypokatasthma weekly_time_settlements').sort({ period_start: 1, ypokatasthma: 1 }).lean();
    return [...settlements, ...controls.flatMap(control => control.weekly_time_settlements
        .filter(record => record.employeeCode === key.kodikos && record.sunday >= key.apoYMD && record.sunday <= key.eosYMD)
        .map(record => ({ ...record, ypokatasthma: control.ypokatasthma })))];
}

async function saveWorkFactsSnapshot(payload, { force = false } = {}) {
    const key = normalizeSnapshotKey({
        team: payload?.team,
        company_kod: payload?.company_kod,
        kodikos: payload?.kodikos,
        apo: payload?.apo,
        eos: payload?.eos,
        scope: payload?.scope
    });

    if (!key.isValid) {
        const error = new Error(`Invalid work facts snapshot key: ${key.warnings.join(' ')}`);
        error.statusCode = 400;
        throw error;
    }

    const query = snapshotQueryFromKey(key);
    const existing = await ApasxolhseisPeriodFactsModel.findOne(query).lean();

    if (existing?.locked === true && force !== true) {
        return normalizeSnapshotForReturn(existing, {
            saveStatus: 'LOCKED_SKIPPED',
            warnings: [
                ...new Set([
                    ...(Array.isArray(existing.warnings) ? existing.warnings : []),
                    'LOCKED_SNAPSHOT_SKIPPED: Το snapshot είναι locked και δεν έγινε overwrite.'
                ])
            ]
        });
    }

    const snapshotDocument = buildSnapshotDocument(payload, key);

    if (force === true && existing?.locked === true) {
        snapshotDocument.locked = false;
        snapshotDocument.lockedAt = undefined;
        snapshotDocument.lockedBy = '';
        snapshotDocument.lockReason = '';
    }

    const saved = await ApasxolhseisPeriodFactsModel.findOneAndUpdate(
        query,
        {
            $set: snapshotDocument,
            $setOnInsert: {
                locked: false
            }
        },
        {
            upsert: true,
            returnDocument: 'after',
            runValidators: true,
            setDefaultsOnInsert: true
        }
    ).lean();

    return normalizeSnapshotForReturn(saved, {
        saveStatus: existing ? 'UPDATED' : 'CREATED'
    });
}

async function generateAndSaveWorkFactsForEmployeePeriod({
    team,
    company_kod,
    kodikos,
    apo,
    eos,
    scope = 'MANUAL',
    ypokatasthma = '',
    requestedBy = '',
    force = false,
    asOfDate = null,
    asOfDateSource = '',
    clock
}) {
    const normalizedScope = normalizeScopeValue(scope);
    const key = normalizeSnapshotKey({
        team,
        company_kod,
        kodikos,
        apo,
        eos,
        scope: normalizedScope
    });

    if (key.isValid) {
        const existing = await ApasxolhseisPeriodFactsModel.findOne(snapshotQueryFromKey(key)).lean();

        if (existing?.locked === true && force !== true) {
            return normalizeSnapshotForReturn(existing, {
                saveStatus: 'LOCKED_SKIPPED',
                warnings: [
                    ...new Set([
                        ...(Array.isArray(existing.warnings) ? existing.warnings : []),
                        'LOCKED_SNAPSHOT_SKIPPED: Το snapshot είναι locked και δεν έγινε overwrite.'
                    ])
                ]
            });
        }
    }

    const payload = await generateWorkFactsForEmployeePeriod({
        team,
        company_kod,
        kodikos,
        apo,
        eos,
        scope: normalizedScope,
        ypokatasthma,
        requestedBy,
        asOfDate,
        asOfDateSource,
        clock
    });

    return saveWorkFactsSnapshot(
        {
            ...payload,
            generatedBy: requestedBy,
            sourceVersion: SOURCE_VERSION
        },
        { force }
    );
}

module.exports = {
    generateWorkFactsForEmployeePeriod,
    generateAndSaveWorkFactsForEmployeePeriod,
    findWorkFactsSnapshot,
    loadPayrollWeeklyTimeSettlements,
    saveWorkFactsSnapshot,
    buildWeeklyCarryOverDifferences,
    buildReadyWorkFactsPayload,
    normalizeWorkFactsAsOfDate,
    resolveWorkFactsAsOfContext
};
