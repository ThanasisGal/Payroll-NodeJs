const SaveState = require('../../utils/ergazomenoi/employeeSaveState');
const HistoryDeferral = require('../../services/ergazomenoi/employeeHistoryDeferralService');
const { contractParentKey, contractItemsForDisplay } = require('../../services/ergazomenoi/employeeContractDescriptionService');
const { sendReconstructionSaveError, validateApproval } = require('../../services/ergazomenoi/employeeHistoryAutomaticReconstructionSaveContract');
const { resolveEmployeeAddPersistenceTarget } = require('../../services/ergazomenoi/employeeAddPersistenceTargetService');
const { submittedAddPatch, submittedProfileForm } = require('../../services/ergazomenoi/employeeAddSubmittedPatchService');
const { getEmploymentProfileUiContext } = require('../../utils/ergazomenoi/employmentProfileUiContext');
const { writeEmployeeDraft, writeEmployeeMaintenance, writeEmployeeEmploymentProfile, writeEmployeeRehire,
    writeEmployeeEmploymentHistoryOperations,
    deleteEmployeeAndEmploymentHistory, selectMaintenanceMode } =
    require('../../services/ergazomenoi/employeeEmploymentProfileWriter');
const { buildEmployeeMaintenanceIdentity } =
    require('../../services/ergazomenoi/employeeMaintenanceHistoryPlannerService');
const { normalizeEmployeeHistoryResolutionConfirmation } =
    require('../../services/ergazomenoi/employeeHistoryResolutionAnalysisService');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { ACCESS_MODES, getEmployeeHistoryAccess, authorizationFailure } =
    require('../../services/ergazomenoi/employeeHistoryAuthorizationService');
const { identifyEmployeeHistoryProblemScope } =
    require('../../services/ergazomenoi/employeeHistoryProblemScopeService');
const {
    rejectEmployeeScheduleDailyRest,
    validateEmployeeScheduleDailyRest
} = require('../../services/ergazomenoi/employeeScheduleDailyRestValidationService');
const { profileInput, profileError, isEmploymentProfileError, historyEditorChanges, submittedEmployeeMaintenanceFields, normalizeBaseExperienceValue, normalizeEmployeeHistoryChange } = require('../../utils/ergazomenoi/employmentProfileMaintenance');
const { buildEmployeeHistoryEditorStateToken, isEmployeeHistoryEditorStateToken,
    employeeHistoryEditorStaleError } = require('../../services/ergazomenoi/employeeHistoryEditorStateService');
const { semanticHistoryRows } = require('../../utils/ergazomenoi/employmentHistoryCanonicalStatus');
const { sortHistoryForPresentation } = require('../../utils/ergazomenoi/employmentHistoryPresentation');
const { generatePersistedEmployeeContract } = require('../../services/ergazomenoi/persistedEmployeeContractService');
const mongoose = require('mongoose');
const { ObjectId } = mongoose.Types;

const path = require('path');
const fs = require('fs-extra');
const logger = require('../../utils/logger');
const os = require('os');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');

const { generateE5NXML } = require('../../utils/xmlGenerators/e5N_v1Generator');
const { generateE7NXML } = require('../../utils/xmlGenerators/e7N_v1Generator');

const { s3Client, S3_BUCKET_NAME } = require('../../config/aws');
const { resolveXmlUploadReference, xmlReferenceFailure } = require('../../utils/erganh/xmlUploadReference');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { requireScopedEmployeeForUpdate } = require('./employeeUpdateScope');

const Models_A = require('../../models/stathera_arxeia');
const Models_B = require('../../models/privileges');
const Models_C = require('../../models/companies');
const Models_D = require('../../models/ergazomenoi');
const Models_E = require('../../models/pdfDocument');
const Models_Symbaseis = require('../../models/symbaseis');

const {
    KrathseisModel,
    PerifereiesModel,
    GenikesParametroiModel,
    ForologikesKlimakesModel,
    ProgrammataDypaModel,
    EidikothtesEfarmoghsModel
} = Models_A;

const { UserPrivilegesModel } = Models_B;

const { CompaniesModel, YpokatasthmataModel, PasswordsModel, NomimoiEkprosopoiModel } = Models_C;

const { ErgazomenoiModel, ProdhlomenaOrariaModel, IstorikoProslhpseonAllagonModel } = Models_D;

const { pdfDocumentl } = Models_E;

const {
    SymbaseisModel,
    KathgoriesSymbaseonModel,
    EidikothtesAnaKathgoriaSymbaseonModel,
    StoixeiaSymbaseonModel
} = Models_Symbaseis;

// ✅ IMPORTS
const { savePdfFromBase64, deletePdf } = require('../../utils/pdfHandler');
const { addPdfUrlsToErgazomenos } = require('../../utils/s3UrlHelper');
const { getUserContext } = require('../../utils/userContext');
const {
    resolveEmploymentTypeFromFormData,
    buildCanonicalWorkTermsSnapshotFields
} = require('../../utils/ergazomenoi/getOrarioTermsForDate');
const {
    extractForologikhKlimakaSuffix,
    buildForologikhKlimakaLookup
} = require('../../utils/ergazomenoi/forologikhKlimakaCode');
const {
    generatePresignedUrl,
    downloadS3UriToTempFile,
    isS3Url,
    fileExistsInS3,
    convertHttpsToS3Uri
} = require('../../utils/s3Helper');

let nextPageSearchTerm = '';
let nextPageAnenergh = '';

function sendTemporaryEmployeeSaved(res, result, status = 200) {
    const employee = result.employee;
    return res.status(status).json({ success: true, temporary: true, historyUpdated: false,
        message: 'Τα στοιχεία του εργαζομένου αποθηκεύτηκαν προσωρινά. Δεν δημιουργήθηκε Ιστορικό.',
        data: { _id: employee._id, kodikos: employee.kodikos, oristikh_enhmerosh: false },
        employeeStateToken: result.employeeStateToken,
        redirectUrl: `/ergazomenoi/ergazomenoi/edit/${employee._id}` });
}

function buildEmployeeDraftSchedules(formData, scope, mode = 'add') {
    const start = formData.hmeromhnia_allaghs_orarioy_apo;
    const end = formData.hmeromhnia_allaghs_orarioy_eos;
    if (!start && !end) return undefined;
    if (!validateOrarioDateRangeFields(formData).valid) throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
    const rows = [], from = new Date(start), until = new Date(end);
    if ((until - from) / 86400000 > 366) throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_DATA', 400);
    for (let date = new Date(from), i = 1; date <= until; date.setUTCDate(date.getUTCDate() + 1), i++) {
        const i1 = String(i).padStart(2, '0');
        const { kathgoriaErgasias, getTimeValue, getHourMetricValue } = normalizeTemporaryOrarioValue(formData, i1);
        const row = {
                    team: scope.team,
                    company_kod: scope.company_kod,
                    kodikos: scope.kodikos,
                    hmeromhnia: new Date(date),
                    kathgoria_ergasias: kathgoriaErgasias,
                    apo_ora_01: getTimeValue(`apo_ora_01_${i1}`),
                    eos_ora_01: getTimeValue(`eos_ora_01_${i1}`),
                    dialleima_apo_ora_01: getTimeValue(`dialleima_apo_ora_01_${i1}`),
                    dialleima_eos_ora_01: getTimeValue(`dialleima_eos_ora_01_${i1}`),
                    apo_ora_02: getTimeValue(`apo_ora_02_${i1}`),
                    eos_ora_02: getTimeValue(`eos_ora_02_${i1}`),
                    dialleima_apo_ora_02: getTimeValue(`dialleima_apo_ora_02_${i1}`),
                    dialleima_eos_ora_02: getTimeValue(`dialleima_eos_ora_02_${i1}`),
                    apo_ora_03: getTimeValue(`apo_ora_03_${i1}`),
                    eos_ora_03: getTimeValue(`eos_ora_03_${i1}`),
                    dialleima_apo_ora_03: getTimeValue(`dialleima_apo_ora_03_${i1}`),
                    dialleima_eos_ora_03: getTimeValue(`dialleima_eos_ora_03_${i1}`),
                    repo: formData[`repo_${i1}`] || false,
                    adeia: false,
                    astheneia: false,
                    argia: formData[`argia_${i1}`] || false,
                    perigrafh_argias: formData[`perigrafh_argias_${i1}`] || '',
                    kathgoria_adeias: '',
                    ores_ergasias: firstPositiveHours(
                        getHourMetricValue(`total_hours_day_${i1}`),
                        calcHoursFromTimePairs(formData, i1)
                    )
                };
        // Match Maintenance's existing mapping without recalculating any payroll value.
        if (mode === 'edit') Object.assign(row, {
            ores_nyxtas: getHourMetricValue(`night_hours_day_${i1}`),
            ores_argion: getHourMetricValue(`holiday_hours_day_${i1}`),
            ores_yperergasias: getHourMetricValue(`overwork_hours_day_${i1}`),
            ores_yperergasias_nyxtas: getHourMetricValue(`night_overwork_hours_day_${i1}`),
            ores_yperergasias_argion: getHourMetricValue(`holiday_overwork_hours_day_${i1}`),
            ores_yperergasias_argion_nyxtas: getHourMetricValue(`night_holiday_overwork_hours_day_${i1}`),
            ores_nominhs_yperorias: getHourMetricValue(`overtimeNomimh_hours_day_${i1}`),
            ores_nominhs_yperorias_nyxtas: getHourMetricValue(`night_overtimeNomimh_hours_day_${i1}`),
            ores_nominhs_yperorias_argion: getHourMetricValue(`holiday_overtimeNomimh_hours_day_${i1}`),
            ores_nominhs_yperorias_argion_nyxtas: getHourMetricValue(`night_holiday_overtimeNomimh_hours_day_${i1}`),
            ores_paranomhs_yperorias: getHourMetricValue(`overtimeParanomh_hours_day_${i1}`),
            ores_paranomhs_yperorias_nyxtas: getHourMetricValue(`night_overtimeParanomh_hours_day_${i1}`),
            ores_paranomhs_yperorias_argion: getHourMetricValue(`holiday_overtimeParanomh_hours_day_${i1}`),
            ores_paranomhs_yperorias_argion_nyxtas: getHourMetricValue(`night_holiday_overtimeParanomh_hours_day_${i1}`)
        });
        rows.push(row);
    }
    return rows;
}

function wantsInactiveErgazomenoi(req) {
    return req?.query?.anenergh === 'on' || req?.body?.anenergh === 'on';
}

function buildErgazomenoiActiveInactiveFilter(showInactive) {
    return {
        archived: { $ne: true },
        ...(showInactive ? {} : { $and: [{ $or: [{ energos: true }, { oristikh_enhmerosh: false }] }] })
    };
}

async function getEidikothtaCodesForSearch(searchRegex) {
    const eidikothtes = await EidikothtesEfarmoghsModel.find({
        perigrafh: mongoose.trusted({ $regex: searchRegex })
    })
        .select('kodikos')
        .lean();

    return eidikothtes.map(({ kodikos }) => String(kodikos || '').trim()).filter(Boolean);
}

async function attachEidikothtaDescriptions(ergazomenoi) {
    const codes = [
        ...new Set(
            ergazomenoi
                .map(({ eidikothta }) => String(eidikothta || '').trim())
                .filter(Boolean)
        )
    ];

    if (codes.length === 0) {
        return ergazomenoi.map((ergazomenos) => ({
            ...ergazomenos,
            eidikothta_perigrafh: ''
        }));
    }

    const eidikothtes = await EidikothtesEfarmoghsModel.find({
        kodikos: mongoose.trusted({ $in: codes })
    })
        .select('kodikos perigrafh')
        .lean();
    const descriptionsByCode = new Map(
        eidikothtes.map(({ kodikos, perigrafh }) => [String(kodikos), perigrafh || ''])
    );

    return ergazomenoi.map((ergazomenos) => ({
        ...ergazomenos,
        eidikothta_perigrafh:
            descriptionsByCode.get(String(ergazomenos.eidikothta || '').trim()) || ''
    }));
}

function resolveStoredPdfS3Key(storedValue) {
    const value = String(storedValue ?? '').trim();
    const safeDecode = (rawValue) => {
        try {
            return decodeURIComponent(rawValue);
        } catch {
            return rawValue;
        }
    };

    if (!value) {
        return '';
    }

    if (value.startsWith('/uploads/s3-mock/')) {
        return safeDecode(value.replace('/uploads/s3-mock/', ''));
    }

    if (value.startsWith('uploads/s3-mock/')) {
        return safeDecode(value.replace('uploads/s3-mock/', ''));
    }

    if (value.startsWith('s3://')) {
        return parseS3Uri(value)?.key || '';
    }

    if (value.startsWith('http://') || value.startsWith('https://')) {
        try {
            const parsedUrl = new URL(value);

            if (parsedUrl.pathname.startsWith('/uploads/s3-mock/')) {
                return safeDecode(parsedUrl.pathname.replace('/uploads/s3-mock/', ''));
            }
        } catch {
            return '';
        }

        if (isS3Url(value)) {
            const s3Uri = convertHttpsToS3Uri(value);
            return parseS3Uri(s3Uri)?.key || '';
        }

        return '';
    }

    return value.replace(/^\/+/, '');
}

async function buildVerifiedPdfUrl(storedValue) {
    const s3Key = resolveStoredPdfS3Key(storedValue);

    if (!s3Key) {
        return null;
    }

    const exists = await fileExistsInS3(s3Key);

    if (!exists) {
        return null;
    }

    return generatePresignedUrl(s3Key, 600);
}

const fieldsStoixeionSymbashs = [
    'stoixeio_symbashs',
    'poso_symbashs',
    'poso_symbashs_basei_oron_ergasias'
];
const fieldsKrathseon = ['krathsh', 'ama_krathshs'];
const fieldsKrathseis = ['krathsh'];
// const checkboxFields = new Set(['repo', 'argia']); // Ορίζουμε ποια fields είναι checkboxes
const numberFields = new Set(['poso_symbashs', 'poso_symbashs_basei_oron_ergasias']); // Ορίζουμε ποια fields είναι numbers

const arithmosStoixeionSymbashs = 15;
const arithmosKrathseon = 7;

function parseS3Uri(s3Uri) {
    // s3://bucket/key
    if (!s3Uri || typeof s3Uri !== 'string' || !s3Uri.startsWith('s3://')) return null;
    const rest = s3Uri.slice('s3://'.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) return null;
    return { bucket: rest.slice(0, slash), key: rest.slice(slash + 1) };
}

// =========================================================================
// ✅ HELPER FUNCTION: Validation για Ωράριο Εργασίας
// =========================================================================
function validateOrarioFields(formData) {
    const apoDate = formData.hmeromhnia_allaghs_orarioy_apo;
    const eosDate = formData.hmeromhnia_allaghs_orarioy_eos;
    const hmeres = parseFloat(formData.hmeres_ergasias_ebdomadas);
    const ores = parseFloat(formData.ores_ergasias_ebdomadas);

    // Check 1: Dates exist and are not empty
    if (!apoDate || apoDate === '' || !eosDate || eosDate === '') {
        return { valid: false, reason: 'Missing date fields (APO or EOS)' };
    }

    // Check 2: Apo <= Eos
    if (apoDate > eosDate) {
        return { valid: false, reason: 'Start date is after end date' };
    }

    // Check 3: Hmeres exists and > 0
    if (!formData.hmeres_ergasias_ebdomadas || isNaN(hmeres) || hmeres <= 0) {
        return { valid: false, reason: 'Invalid or missing hmeres_ergasias_ebdomadas' };
    }

    // Check 4: Ores exists and > 0
    if (!formData.ores_ergasias_ebdomadas || isNaN(ores) || ores <= 0) {
        return { valid: false, reason: 'Invalid or missing ores_ergasias_ebdomadas' };
    }

    // ✅ All checks passed
    return { valid: true };
}

// =========================================================================
// ✅ HELPER FUNCTION: Ελάχιστο validation για προσωρινή αποθήκευση ωραρίων
// =========================================================================
// Στην προσωρινή αποθήκευση μπορεί να μην έχουν συμπληρωθεί ημέρες/ώρες
// εβδομάδας ή αναλυτικά ωράρια.  Παρ' όλα αυτά, αν υπάρχει έγκυρο διάστημα
// ΑΠΟ/ΕΩΣ, θέλουμε να δημιουργηθούν εγγραφές ProdhlomenaOraria στη ΒΔ,
// με default ΕΡΓ και κενές ώρες, ώστε να υπάρχουν όλα τα πεδία.
function validateOrarioDateRangeFields(formData) {
    const apoDate = formData.hmeromhnia_allaghs_orarioy_apo;
    const eosDate = formData.hmeromhnia_allaghs_orarioy_eos;

    if (!apoDate || apoDate === '' || !eosDate || eosDate === '') {
        return { valid: false, reason: 'Missing date fields (APO or EOS)' };
    }

    const apoDateObj = new Date(apoDate);
    const eosDateObj = new Date(eosDate);

    if (Number.isNaN(apoDateObj.getTime()) || Number.isNaN(eosDateObj.getTime())) {
        return { valid: false, reason: 'Invalid date fields (APO or EOS)' };
    }

    if (apoDateObj > eosDateObj) {
        return { valid: false, reason: 'Start date is after end date' };
    }

    return { valid: true };
}

function valueOrEmpty(value) {
    return value === null || value === undefined ? '' : String(value);
}

function cleanFormValue(value) {
    return value === null || value === undefined ? '' : String(value).trim();
}

function resolveKpkEfkaBaseiSymbashsForSave(formData) {
    const epaEfka = cleanFormValue(formData?.epa_efka_stathera || formData?.epa_efka);

    // Αν δεν υπάρχει EPA, δεν χρειάζεται ξεχωριστός ΚΠΚ βάσει σύμβασης.
    // Κρατάμε τη μέχρι τώρα συμπεριφορά: αποθηκεύεται κενό, εκτός αν έρθει ήδη τιμή από τη φόρμα.
    if (!epaEfka) {
        return cleanFormValue(
            formData?.kpk_efka_basei_symbashs_stathera ||
                formData?.kpk_efka_basei_symbashs ||
                formData?.tmp_kpk_efka_stathera
        );
    }

    // Με EPA ο τρέχων kpk_efka είναι ο mapped ΚΠΚ, π.χ. 0111.
    // Ο ΚΠΚ βάσει σύμβασης πρέπει να έρθει από το dedicated hidden ή το tmp backup, π.χ. 0115.
    // Δεν χρησιμοποιούμε formData.kpk_efka_stathera ως πρώτο fallback, γιατί τότε αποθηκεύεται λάθος 0111.
    return cleanFormValue(
        formData?.kpk_efka_basei_symbashs_stathera ||
            formData?.kpk_efka_basei_symbashs ||
            formData?.tmp_kpk_efka_stathera
    );
}

function parseHoursOrEmpty(value) {
    if (value === null || value === undefined || value === '') return '';
    const n = parseFloat(value);
    return Number.isFinite(n) ? n.toFixed(4) : '';
}

function hasIncompleteWorkTimeForTemporarySave(formData, i1) {
    // Για ΜΕ δεν απαιτούνται ώρες. Για εργάσιμη/άλλη κατηγορία θέλουμε
    // τουλάχιστον ένα πλήρες ζεύγος από-έως και κανένα μισοσυμπληρωμένο ζεύγος.
    let hasCompleteWorkPair = false;

    for (let j = 1; j <= 3; j++) {
        const jj = String(j).padStart(2, '0');
        const apo = valueOrEmpty(formData[`apo_ora_${jj}_${i1}`]).trim();
        const eos = valueOrEmpty(formData[`eos_ora_${jj}_${i1}`]).trim();
        const dialApo = valueOrEmpty(formData[`dialleima_apo_ora_${jj}_${i1}`]).trim();
        const dialEos = valueOrEmpty(formData[`dialleima_eos_ora_${jj}_${i1}`]).trim();

        const hasAnyInRow = Boolean(apo || eos || dialApo || dialEos);
        const hasWorkPair = Boolean(apo && eos);

        // Μισοσυμπληρωμένο ωράριο ή διάλειμμα χωρίς πλήρες από-έως.
        if (hasAnyInRow && !hasWorkPair) return true;
        if ((dialApo && !dialEos) || (!dialApo && dialEos)) return true;

        if (hasWorkPair) hasCompleteWorkPair = true;
    }

    return !hasCompleteWorkPair;
}

function normalizeTemporaryOrarioValue(formData, i1) {
    const rawKathgoria =
        valueOrEmpty(formData[`kathgoria_ergasias_stathera_${i1}`]).trim() ||
        valueOrEmpty(formData[`kathgoria_ergasias_sthathera_${i1}`]).trim() ||
        valueOrEmpty(formData[`kathgoria_ergasias_${i1}`]).trim();

    // Κατηγορίες που ΔΕΝ απαιτούν ώρες εργασίας.
    const categoriesWithoutWorkTime = new Set(['ΜΕ', 'ΑΝ']);

    const isNoWorkTimeCategory = categoriesWithoutWorkTime.has(rawKathgoria);

    const forceTemporaryErg =
        !rawKathgoria ||
        (!isNoWorkTimeCategory && hasIncompleteWorkTimeForTemporarySave(formData, i1));

    const kathgoriaErgasias = forceTemporaryErg ? 'ΕΡΓ' : rawKathgoria;

    const shouldClearTimeFields =
        forceTemporaryErg || categoriesWithoutWorkTime.has(kathgoriaErgasias);

    const getTimeValue = (fieldName) => {
        if (shouldClearTimeFields) return '';
        return valueOrEmpty(formData[fieldName]);
    };

    const getHourMetricValue = (fieldName) => {
        if (shouldClearTimeFields) return '';
        return parseHoursOrEmpty(formData[fieldName]);
    };

    return {
        forceTemporaryErg,
        kathgoriaErgasias,
        getTimeValue,
        getHourMetricValue
    };
}

function minutesFromHHMM(value) {
    if (!value || !String(value).includes(':')) return null;

    const [h, m] = String(value).split(':').map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;

    return h * 60 + m;
}

function calcHoursFromTimePairs(formData, i1) {
    let totalMinutes = 0;

    for (let j = 1; j <= 3; j++) {
        const jj = String(j).padStart(2, '0');

        const apo = minutesFromHHMM(formData[`apo_ora_${jj}_${i1}`]);
        const eos = minutesFromHHMM(formData[`eos_ora_${jj}_${i1}`]);

        if (apo === null || eos === null) continue;

        let diff = eos - apo;

        // Αν περνάει μεσάνυχτα
        if (diff < 0) diff += 24 * 60;

        totalMinutes += diff;
    }

    return totalMinutes > 0 ? (totalMinutes / 60).toFixed(4) : '';
}

function firstPositiveHours(...values) {
    for (const value of values) {
        const n = toNumberOrNull(value);
        if (n && n > 0) return n.toFixed(4);
    }

    return '0.0000';
}

// =========================================================================
// ✅ HELPERS: Snapshot όρων εργασίας για το ιστορικό
// =========================================================================
// Το ιστορικό δεν πρέπει να κρατά μόνο ημερομηνίες μεταβολών.
// Πρέπει να κρατά και τους όρους εργασίας που ίσχυαν στη συγκεκριμένη περίοδο,
// ώστε ο απολογιστικός υπολογισμός να ξέρει αν μια ημέρα ανήκε σε 5ήμερο/6ήμερο,
// 40h/30h κλπ.
// =========================================================================
function toNumberOrNull(value) {
    if (value === null || value === undefined || value === '') return null;

    const normalized = String(value).replace(',', '.').trim();
    const n = Number(normalized);

    return Number.isFinite(n) ? n : null;
}

function toDateOrNull(value) {
    if (!value) return null;

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }

    // Τα input date πεδία έρχονται συνήθως ως YYYY-MM-DD.
    // Το T00:00:00.000+00:00 βοηθά να αποφεύγονται off-by-one προβλήματα.
    const d = new Date(String(value).includes('T') ? value : `${value}T00:00:00.000+00:00`);

    return Number.isNaN(d.getTime()) ? null : d;
}

function getTyposEbdomadasFromHmeres(hmeres) {
    const n = toNumberOrNull(hmeres);

    if (n === 6) return '6HMERH';
    if (n === 5) return '5HMERH';

    return '';
}

function getTyposApasxolhshsFromFormData(formData = {}) {
    return resolveEmploymentTypeFromFormData(formData);
}

function parseSixthDayPremiumRate(value, { defaultForNew = false } = {}) {
    if (value === null || value === undefined || String(value).trim() === '') {
        return defaultForNew ? 40 : null;
    }
    const number = Number(String(value).replace(',', '.').trim());
    return Number.isFinite(number) && number >= 0 ? number : null;
}

function parseCorrectivePayrollWithholdingRate(value) {
    if (value === null || value === undefined || String(value).trim() === '') return 0;
    const normalized = String(value).replace(',', '.').trim();
    const number = Number(normalized);
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(normalized) || !Number.isFinite(number) || number < 0 || number > 100) return null;
    return number;
}

function buildIstorikoWorkTermsSnapshot(formData = {}, fallbackErgazomenos = {}) {
    const hmeres = toNumberOrNull(formData.hmeres_ergasias_ebdomadas);
    const weeklyHours = toNumberOrNull(formData.ores_ergasias_ebdomadas);
    const averageDailyHours =
        toNumberOrNull(formData.mo_oron_hmerhsias_ergasias) ||
        (hmeres && weeklyHours ? +(weeklyHours / hmeres).toFixed(4) : null);

    const canonicalSnapshotFields = buildCanonicalWorkTermsSnapshotFields(
        formData,
        fallbackErgazomenos
    );

    const orarioApo = toDateOrNull(formData.hmeromhnia_allaghs_orarioy_apo);
    const orarioEos = toDateOrNull(formData.hmeromhnia_allaghs_orarioy_eos);

    // Τα παρακάτω δύο πεδία είναι ΑΠΟΚΛΕΙΣΤΙΚΑ για την ισχύ των όρων εργασίας.
    // Δεν αντικαθιστούν τα hmeromhnia_allaghs_orarioy_* που χρησιμοποιούνται
    // για τον ορισμό/δημιουργία των εβδομαδιαίων ωραρίων.
    const oroiApo = toDateOrNull(formData.hmeromhnia_isxyos_oron_ergasias_apo) || orarioApo;
    const oroiEos = toDateOrNull(formData.hmeromhnia_isxyos_oron_ergasias_eos) || null;

    return {
        // Ημερομηνίες περιόδου ωραρίων.
        // Μένουν ως έχουν και συνεχίζουν να αφορούν τα προδηλωμένα/εβδομαδιαία ωράρια.
        hmeromhnia_allaghs_orarioy_apo: orarioApo,
        hmeromhnia_allaghs_orarioy_eos: orarioEos,

        // Ημερομηνίες ισχύος όρων εργασίας.
        // Αυτές διαβάζει ο απολογιστικός υπολογισμός για 5ήμερο/6ήμερο/40h/30h.
        hmeromhnia_isxyos_oron_ergasias_apo: oroiApo,
        hmeromhnia_isxyos_oron_ergasias_eos: oroiEos,

        // Snapshot όρων εργασίας.
        hmeres_ergasias_ebdomadas: hmeres,
        ores_ergasias_ebdomadas: weeklyHours,
        mo_oron_hmerhsias_ergasias: averageDailyHours,
        ...canonicalSnapshotFields,
        employment_profile_source: formData.employment_profile_source || 'ERGOMENOI_CONTROLLER',

        // Flag ότι η εγγραφή μπορεί να χρησιμοποιηθεί από τον απολογιστικό υπολογισμό.
        afora_allagh_oron_ergasias: Boolean(oroiApo || hmeres || weeklyHours || averageDailyHours)
    };
}

// =========================================================================
// ✅ HELPERS: Εμπλουτισμός ιστορικού για αναλυτικό modal
// =========================================================================
// Το EJS/JS δεν διαβάζουν απευθείας MongoDB.  Οι περιγραφές για σύμβαση,
// κατηγορία, ειδικότητα, στοιχεία σύμβασης και κρατήσεις φορτώνονται εδώ
// server-side και περνάνε στο istoriko.ejs μέσα στο __lookups κάθε γραμμής.
function uniqueTruthy(values = []) {
    return [
        ...new Set(
            values
                .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
                .map((v) => String(v).trim())
        )
    ];
}

function mapByKey(docs = [], keyBuilder) {
    const map = new Map();
    docs.forEach((doc) => map.set(keyBuilder(doc), doc));
    return map;
}

async function enrichIstorikoRowsForDetails(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return [];

    const symbashCodes = uniqueTruthy(rows.map((row) => row.symbash));

    const symbaseis = symbashCodes.length
        ? await SymbaseisModel.find({
              $or: symbashCodes.map((kodikos) => ({ kodikos }))
          })
              .select('kodikos perigrafh')
              .lean()
        : [];

    const symbaseisMap = mapByKey(symbaseis, (doc) => String(doc.kodikos));

    const kathgoriaQueries = rows
        .filter((row) => row.symbash && row.kathgoria_symbashs)
        .map((row) => ({
            afora_thn_symbash: String(row.symbash),
            kodikos: String(row.kathgoria_symbashs)
        }));

    const kathgories = kathgoriaQueries.length
        ? await KathgoriesSymbaseonModel.find({ $or: kathgoriaQueries })
              .select('afora_thn_symbash kodikos perigrafh')
              .lean()
        : [];

    const kathgoriesMap = mapByKey(kathgories, (doc) => `${doc.afora_thn_symbash}||${doc.kodikos}`);

    const eidikothtaQueries = rows
        .filter((row) => row.symbash && row.kathgoria_symbashs && row.eidikothta_symbashs)
        .map((row) => ({
            afora_thn_symbash_kathgoria: contractParentKey(row.symbash, row.kathgoria_symbashs),
            kodikos: String(row.eidikothta_symbashs)
        }));

    const eidikothtes = eidikothtaQueries.length
        ? await EidikothtesAnaKathgoriaSymbaseonModel.find({ $or: eidikothtaQueries })
              .select('afora_thn_symbash_kathgoria kodikos perigrafh')
              .lean()
        : [];

    const eidikothtesMap = mapByKey(
        eidikothtes,
        (doc) => `${doc.afora_thn_symbash_kathgoria}||${doc.kodikos}`
    );

    const stoixeiaQueries = [];
    rows.forEach((row) => {
        const parentKey = contractParentKey(row.symbash, row.kathgoria_symbashs, row.eidikothta_symbashs);
        if (!parentKey.trim()) return;

        for (let i = 1; i <= 15; i += 1) {
            const ii = String(i).padStart(2, '0');
            const code = row[`stoixeio_symbashs_${ii}`];
            if (!code) continue;

            stoixeiaQueries.push({
                afora_thn_symbash_kathgoria_eidikothta: parentKey,
                kodikos: String(code)
            });
        }
    });

    const stoixeia = stoixeiaQueries.length
        ? await StoixeiaSymbaseonModel.find({ $or: stoixeiaQueries })
              .select('afora_thn_symbash_kathgoria_eidikothta kodikos perigrafh')
              .lean()
        : [];

    const stoixeiaMap = mapByKey(
        stoixeia,
        (doc) => `${doc.afora_thn_symbash_kathgoria_eidikothta}||${doc.kodikos}`
    );

    const krathseisCodes = [];
    rows.forEach((row) => {
        for (let i = 1; i <= 7; i += 1) {
            const ii = String(i).padStart(2, '0');
            const code = row[`krathsh_${ii}`];
            if (code) krathseisCodes.push(code);
        }
    });

    const krathseisCodeList = uniqueTruthy(krathseisCodes);
    const krathseis = krathseisCodeList.length
        ? await KrathseisModel.find({
              $or: krathseisCodeList.map((kodikos) => ({ kodikos }))
          })
              .select('kodikos perigrafh')
              .lean()
        : [];

    const krathseisMap = mapByKey(krathseis, (doc) => String(doc.kodikos));

    return rows.map((row) => {
        const symbash = row.symbash || '';
        const kathgoria = row.kathgoria_symbashs || '';
        const eidikothta = row.eidikothta_symbashs || '';
        const eidikothtaParentKey = contractParentKey(symbash, kathgoria);
        const stoixeioParentKey = contractParentKey(symbash, kathgoria, eidikothta);

        const stoixeiaSymbaseon = {};
        for (let i = 1; i <= 15; i += 1) {
            const ii = String(i).padStart(2, '0');
            const code = row[`stoixeio_symbashs_${ii}`];
            if (!code) continue;

            const doc = stoixeiaMap.get(`${stoixeioParentKey}||${code}`);
            if (doc) {
                stoixeiaSymbaseon[ii] = {
                    kodikos: doc.kodikos,
                    perigrafh: doc.perigrafh || ''
                };
            }
        }

        const krathseisLookup = {};
        for (let i = 1; i <= 7; i += 1) {
            const ii = String(i).padStart(2, '0');
            const code = row[`krathsh_${ii}`];
            if (!code) continue;

            const doc = krathseisMap.get(String(code));
            if (doc) {
                krathseisLookup[ii] = {
                    kodikos: doc.kodikos,
                    perigrafh: doc.perigrafh || ''
                };
            }
        }

        const symbashDoc = symbaseisMap.get(String(symbash));
        const kathgoriaDoc = kathgoriesMap.get(`${symbash}||${kathgoria}`);
        const eidikothtaDoc = eidikothtesMap.get(`${eidikothtaParentKey}||${eidikothta}`);

        return {
            ...row,
            __lookups: {
                symbaseis: symbashDoc
                    ? {
                          [symbash]: {
                              kodikos: symbashDoc.kodikos,
                              perigrafh: symbashDoc.perigrafh || ''
                          }
                      }
                    : {},
                kathgoriesSymbaseon: kathgoriaDoc
                    ? {
                          [kathgoria]: {
                              kodikos: kathgoriaDoc.kodikos,
                              perigrafh: kathgoriaDoc.perigrafh || ''
                          }
                      }
                    : {},
                eidikothtesAnaKathgoriaSymbaseon: eidikothtaDoc
                    ? {
                          [eidikothta]: {
                              kodikos: eidikothtaDoc.kodikos,
                              perigrafh: eidikothtaDoc.perigrafh || ''
                          }
                      }
                    : {},
                contractItems: contractItemsForDisplay(row,
                    (_code, index) => stoixeiaSymbaseon[index]?.perigrafh || '',
                    value => new Intl.NumberFormat('el-GR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)),
                stoixeiaSymbaseon,
                krathseis: krathseisLookup
            }
        };
    });
}

// Server-side guards (in-memory)
// Αν έχεις PM2 cluster / multiple instances, αυτό θέλει DB/Redis. Για single instance είναι ΟΚ.
const erganiInflight = new Map(); // key -> true
const erganiLastStart = new Map(); // key -> timestamp

const ERGANI_COOLDOWN_MS = process.env.NODE_ENV === 'production' ? 10_000 : 1_000;

class ergazomenoiController {
    static mainErgazomenoiForm = async (req, res) => {
        const locals = { title: 'Εργαζόμενοι', description: 'Web Payroll Solutions' };

        const companyId = req.session.companyInUse;
        const sessionUserId = req.session.userId;
        const basePer = 1000; // Number(process.env.EGGRAFES) || 10;
        const perx = Math.min(5, Math.max(1, parseInt(req.query.perx, 10) || 1)); // 1..5
        const perPage = basePer * perx;
        const page = Math.max(Number(req.query.page) || 1, 1);
        const anenergh = wantsInactiveErgazomenoi(req) ? 'on' : '';

        if (!ObjectId.isValid(sessionUserId)) throw new Error('invalid sessionUserId');
        const userId = ObjectId.createFromHexString(sessionUserId);

        try {
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'Ergazomenoi'
            }).lean();

            const matchFilter = {
                company_kod: companyId,
                ...buildErgazomenoiActiveInactiveFilter(anenergh === 'on')
            };

            const countPipeline = [{ $match: matchFilter }, { $count: 'total' }];
            const countResults = await ErgazomenoiModel.aggregate(countPipeline).exec();

            const totalRecords = countResults.length > 0 ? countResults[0].total : 0;
            const totalPages = Math.ceil(totalRecords / Math.max(perPage, 1));
            const skipRecords = Math.max(0, (page - 1) * perPage);
            const limitPerPage = Math.min(
                perPage,
                totalRecords - skipRecords <= 0 ? 1 : totalRecords - skipRecords
            );

            const queryPipeline = [
                { $match: matchFilter },
                { $sort: { kodikos: 1 } },
                { $skip: skipRecords },
                { $limit: limitPerPage }
            ];

            const ergazomenoi = await attachEidikothtaDescriptions(
                await ErgazomenoiModel.aggregate(queryPipeline).exec()
            );

            res.render('ergazomenoi/ergazomenoi/ergazomenoi', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                current: page,
                pages: totalPages,
                ergazomenoi,
                perx,
                basePer,
                entries: perPage,
                totalRecs: totalRecords,
                anenergh
            });
        } catch (error) {
            console.error(error);
            res.status(500).send('Σφάλμα');
        }
    };

    static editErgazomenoiForm = async (req, res, next) => {
        const locals = {
            title: 'Συντήρηση Στοιχείων Εργαζομένων',
            description: 'Web Payroll Solutions'
        };

        try {
            const userTeam = req.session.userTeam;
            const sessionYearInUse = req.session.yearInUse;
            const companyId = req.session.companyInUse;

            const companyData = await CompaniesModel.findById(companyId).lean();

            const ergazomenoiId = req.params.id;
            const ergazomenoiData = await ErgazomenoiModel.findOne({ _id: ergazomenoiId, team: userTeam, company_kod: companyId }).lean().exec();

            if (!ergazomenoiData) return SaveState.sendEmployeeSaveStateError(res, SaveState.saveStateError('EMPLOYEE_SAVE_NOT_FOUND', 404));
            // const ergazomenoiKod = req.params.kod;
            const ergazomenoiKod = ergazomenoiData.kodikos;

            const persistedIstorikoQuery = IstorikoProslhpseonAllagonModel.find({
                team: userTeam,
                company_kod: companyId,
                kodikos: ergazomenoiKod
            });
            persistedIstorikoQuery.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const persistedIstorikoData = await persistedIstorikoQuery
                .sort({ aa_eggrafhs: 1 })
                .lean();

            const employeeHistoryStateToken = buildEmployeeHistoryEditorStateToken({
                currentEmployee: ergazomenoiData, historyRows: persistedIstorikoData
            });
            const employeePendingHistoryView = ergazomenoiData.employee_pending_history
                ? await require('../../services/ergazomenoi/employeePendingHistoryPresentationService')
                    .presentPendingHistory({ pending: ergazomenoiData.employee_pending_history,
                        actorUserId: req.session.userId, privilegeModel: UserPrivilegesModel })
                : null;
            const employeeHistoryAccess = await getEmployeeHistoryAccess(req.session.userId);
            const withdrawalAccess = await getEmployeeHistoryAccess(req.session.userId, {
                allowWithdrawal: true, scope: { team: userTeam }
            });
            const historyProblemScope = employeeHistoryAccess.mode === ACCESS_MODES.SUPERVISOR_PROBLEM_SCOPE
                ? identifyEmployeeHistoryProblemScope({
                    scope: { team: userTeam, company_kod: companyId, kodikos: String(ergazomenoiKod) },
                    currentEmployee: ergazomenoiData, completeHistoryRows: persistedIstorikoData
                }) : null;
            const historyDisplay = await require('../../services/ergazomenoi/employeeApprovedHistoryDisplayProjectionService')
                .verifiedEmployeeHistoryDisplay({
                    scope:{team:userTeam,company_kod:companyId,kodikos:String(ergazomenoiKod)},
                    currentEmployee:ergazomenoiData,physicalRows:persistedIstorikoData,
                    auditModel:require('../../models/employeeHistoryRepairAudit')
                });
            const archiveInput = { scope: { team: userTeam, company_kod: companyId, kodikos: String(ergazomenoiKod) },
                currentEmployee: ergazomenoiData, completeHistoryRows: persistedIstorikoData };
            archiveInput.archiveAudits = await require('../../services/ergazomenoi/employeeHistoryArchiveStateService')
                .loadArchives(archiveInput, require('../../models/employeeHistoryRepairAudit'));
            // Strict validation uses the verified business timeline only for
            // displaying a review status, NEVER for editing or physical writes.
            let inspectedHistorySave;
            try {
                inspectedHistorySave = SaveState.inspectEmployeeHistorySave({
                    scope:{team:userTeam,company_kod:companyId,kodikos:String(ergazomenoiKod)},
                    currentEmployee:ergazomenoiData,historyRows:historyDisplay.historyRows,
                    approvedHistoryInput:archiveInput });
            } catch(error) {
                if (!historyDisplay.hasAtomic) throw error;
                inspectedHistorySave={status:'REVIEW_REQUIRED'};
            }
            const historySaveInspection = ergazomenoiData.employee_pending_history
                ? { ...inspectedHistorySave, status:'PENDING_EMPLOYEE_RECONCILIATION', accessMode:'READ_ONLY' }
                : historyDisplay.hasAtomic && !historyDisplay.verified
                    ? { ...inspectedHistorySave,status:'REVIEW_REQUIRED',accessMode:'READ_ONLY' }
                    : inspectedHistorySave;
            const rawIstorikoData = semanticHistoryRows(persistedIstorikoData);
            const istorikoData = await enrichIstorikoRowsForDetails(sortHistoryForPresentation(require('../../services/ergazomenoi/employeeHistoryArchiveStateService')
                .visibleRows(archiveInput, historyDisplay.historyRows)));
            let originalEmploymentHistoryId = '';
            try {
                originalEmploymentHistoryId = selectMaintenanceMode(rawIstorikoData,
                    buildEmployeeMaintenanceIdentity(ergazomenoiData), ergazomenoiData).historyId || '';
            } catch (error) {
                if (error.code !== 'INVALID_EMPLOYMENT_PROFILE' &&
                    !String(error.code || '').startsWith('EMPLOYEE_PROFILE_') &&
                    !String(error.code || '').startsWith('EMPLOYMENT_CYCLE_')) throw error;
                // A stored History selection problem must not block Employee Maintenance.
            }
            let originalEmploymentHistoryRevision = rawIstorikoData.find(row =>
                String(row._id) === String(originalEmploymentHistoryId))?.updatedAt?.toISOString?.() || '';
            if (!originalEmploymentHistoryRevision) {
                const currentDeparture = dateKeyUtc(ergazomenoiData.hmeromhnia_apoxorhshs);
                const currentHire = dateKeyUtc(ergazomenoiData.hmeromhnia_proslhpshs);
                const matchingDepartureRows = rawIstorikoData.filter(row =>
                    currentDeparture && currentHire &&
                    dateKeyUtc(row.hmeromhnia_apoxorhshs) === currentDeparture &&
                    dateKeyUtc(row.hmeromhnia_proslhpshs) === currentHire);
                if (matchingDepartureRows.length === 1) {
                    originalEmploymentHistoryRevision =
                        matchingDepartureRows[0].updatedAt?.toISOString?.() || '';
                }
            }
            const perifereies = await PerifereiesModel.find().sort('perigrafh');
            const genikesParametroi = await GenikesParametroiModel.find()
                .sort({ kodikos: 1 })
                .lean();
            const orariaData = SaveState.isTemporaryEmployee(ergazomenoiData)
                ? (ergazomenoiData.employee_draft_schedule || []).map(row => ProdhlomenaOrariaModel.hydrate(row))
                : await ProdhlomenaOrariaModel.find({
                team: userTeam,
                company_kod: companyId,
                kodikos: ergazomenoiKod,
                hmeromhnia: mongoose.trusted({
                    $gte: new Date(ergazomenoiData.hmeromhnia_allaghs_orarioy_apo),
                    $lte: new Date(ergazomenoiData.hmeromhnia_allaghs_orarioy_eos)
                })
            })
                .sort({ hmeromhnia: 1 })
                .exec();

            let url_link_programma_dypa = '';

            if (ergazomenoiData.programma_dypa) {
                const programma = await ProgrammataDypaModel.findOne({
                    kodikos: ergazomenoiData.programma_dypa
                })
                    .select('url_link')
                    .lean();

                url_link_programma_dypa = programma?.url_link || '';
            }

            res.render('ergazomenoi/ergazomenoi/edit', {
                employmentProfileUi: await getEmploymentProfileUiContext(),
                canManageEmployeeHistory: employeeHistoryAccess.mode === ACCESS_MODES.ADMIN_FULL,
                // An audited logical boundary is for display/calculation, not
                // a grant to physically edit a preserved predecessor.
                employeeHistoryAccessMode: historyDisplay.hasAtomic ? 'READ_ONLY' :
                    historySaveInspection.status === 'CLEAN' || employeeHistoryAccess.mode === ACCESS_MODES.NONE
                        ? employeeHistoryAccess.mode : 'READ_ONLY',
                verifiedHistoryEffectiveEnds:historyDisplay.boundaryEnds,
                historyBoundaryVerificationFailed:historyDisplay.hasAtomic && !historyDisplay.verified,
                employeeHistoryReviewStatus: historySaveInspection.status,
                employeePendingHistoryView,
                // Match Editor identities even when presentation sorts retained artifacts last.
                historyPresentationPreserveSequence: true,
                canWithdrawEmployeeHistory: withdrawalAccess.mode === ACCESS_MODES.ADMIN_FULL ||
                    withdrawalAccess.mode === ACCESS_MODES.WITHDRAWAL_ONLY,
                problematicHistoryIds: historyProblemScope?.deterministicallyResolved
                    ? historyProblemScope.problematicHistoryIds : [],
                locals,
                perifereies,
                companyData,
                genikesParametroi,
                istorikoData,
                originalEmploymentHistoryId,
                originalEmploymentHistoryRevision,
                employeeStateToken: SaveState.employeeStateToken(ergazomenoiData),
                employeeHistoryComparison: ergazomenoiData.employee_pending_history ? null :
                    require('../../utils/ergazomenoi/historicalProfileComparison').clientBaseline(ergazomenoiData),
                employeeHistoryStateToken,
                orariaData,
                ergazomenoiData: {
                    ...ergazomenoiData,
                    url_link_programma_dypa // ✅ Πέρασέ το στο view
                },
                sessionYearInUse,
                mode: 'edit',
                context: 'ergazomenoi',
                rec: ergazomenoiData
            });
        } catch (error) {
            console.error('Σφάλμα κατά τη φόρτωση της Συντήρησης εργαζομένου:', error);
            if (isEmploymentProfileError(error)) {
                const message = error.code === 'EMPLOYEE_PROFILE_AMBIGUOUS_IDENTITY'
                    ? 'Δεν είναι δυνατή η ασφαλής επιλογή της ιστορικής εγγραφής του εργαζομένου. Εντοπίστηκαν περισσότερες από μία αντίστοιχες εγγραφές ιστορικού. Απαιτείται έλεγχος από διαχειριστή.'
                    : 'Η Συντήρηση του εργαζομένου δεν μπορεί να ανοίξει με ασφάλεια. Απαιτείται έλεγχος από διαχειριστή.';
                return res.status(error.statusCode || 409).render(
                    'ergazomenoi/ergazomenoi/employment-profile-conflict',
                    {
                        locals: {
                            title: 'Αδυναμία φόρτωσης Συντήρησης εργαζομένου',
                            description: 'Web Payroll Solutions'
                        },
                        message
                    }
                );
            }
            return next(error);
        }
    };

    static getIstorikoData = async (req, res) => {
        const locals = {
            title: 'Συντήρηση Στοιχείων Εργαζομένων',
            description: 'Web Payroll Solutions'
        };

        try {
            const userTeam = req.session.userTeam;
            const companyId = req.session.companyInUse;

            const ergazomenoiKod = req.params.kod;
            const historyQuery = IstorikoProslhpseonAllagonModel.find({
                team: userTeam, company_kod: companyId, kodikos: ergazomenoiKod
            });
            historyQuery.mongooseOptions({ includeRedundantHistoryArtifacts: true });
            const rawIstorikoData = await historyQuery.lean();
            const currentEmployee = await ErgazomenoiModel.findOne({ team: userTeam, company_kod: companyId, kodikos: ergazomenoiKod }).lean();
            if (!currentEmployee) return res.status(404).json([]);
            const Archive = require('../../services/ergazomenoi/employeeHistoryArchiveStateService');
            const archiveInput = { scope: { team: userTeam, company_kod: companyId, kodikos: ergazomenoiKod }, currentEmployee, completeHistoryRows: rawIstorikoData };
            archiveInput.archiveAudits = await Archive.loadArchives(archiveInput, require('../../models/employeeHistoryRepairAudit'));
            const historyDisplay = await require('../../services/ergazomenoi/employeeApprovedHistoryDisplayProjectionService')
                .verifiedEmployeeHistoryDisplay({scope:archiveInput.scope,currentEmployee,
                    physicalRows:rawIstorikoData,auditModel:require('../../models/employeeHistoryRepairAudit')});
            const istorikoData = await enrichIstorikoRowsForDetails(sortHistoryForPresentation(Archive.visibleRows(archiveInput, historyDisplay.historyRows)));

            res.json(istorikoData);
        } catch (err) {
            res.status(500).send('Σφάλμα κατά την αναζήτηση στη βάση δεδομένων');
        }
    };

    static updateIstorikoData = async (req, res) => {
        const userTeam = req.session.userTeam;
        const companyId = req.session.companyInUse;

        try {
            const { employeeId, expectedStateToken, updates = [], correction = null } = req.body;

            if (!employeeId) {
                return res.status(400).json({
                    success: false,
                    message: 'Δεν δόθηκε employeeId.'
                });
            }

            if (!Array.isArray(updates) || updates.some(update => !['modified', 'inserted', 'deleted'].includes(update.state))) {
                return res.status(400).json({ success: false, message: 'Μη έγκυρη μεταβολή ιστορικού.' });
            }

            const access = await getEmployeeHistoryAccess(req.session.userId, {
                allowWithdrawal: Boolean(correction && ['REVIEW', 'REMOVE_ROW'].includes(correction.intent)),
                scope: { team: userTeam }
            });
            if (access.mode === ACCESS_MODES.NONE) {
                throw authorizationFailure('EMPLOYEE_HISTORY_MANAGEMENT_FORBIDDEN');
            }

            if (!isEmployeeHistoryEditorStateToken(expectedStateToken)) {
                throw employeeHistoryEditorStaleError();
            }

            const ergazomenos = await ErgazomenoiModel.findOne({
                _id: employeeId,
                team: userTeam,
                company_kod: companyId
            }).lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος.'
                });
            }

            const kodikos = ergazomenos.kodikos;

            const buildUpdateData = (data = {}) => ({
                hmeromhnia_proslhpshs: toDateOrNull(data.hmeromhnia_proslhpshs),
                hmeromhnia_allaghs_symbashs: toDateOrNull(data.hmeromhnia_allaghs_symbashs),
                hmeromhnia_allaghs_orarioy_apo: toDateOrNull(data.hmeromhnia_allaghs_orarioy_apo),
                hmeromhnia_allaghs_orarioy_eos: toDateOrNull(data.hmeromhnia_allaghs_orarioy_eos),
                hmeromhnia_isxyos_oron_ergasias_apo:
                    toDateOrNull(data.hmeromhnia_isxyos_oron_ergasias_apo) ||
                    toDateOrNull(data.hmeromhnia_allaghs_orarioy_apo),
                hmeromhnia_isxyos_oron_ergasias_eos:
                    toDateOrNull(data.hmeromhnia_isxyos_oron_ergasias_eos) || null,
                hmeromhnia_lhxhs_symbashs: toDateOrNull(data.hmeromhnia_lhxhs_symbashs),
                hmeromhnia_apoxorhshs: toDateOrNull(data.hmeromhnia_apoxorhshs),

                hmeres_ergasias_ebdomadas: toNumberOrNull(data.hmeres_ergasias_ebdomadas),
                ores_ergasias_ebdomadas: toNumberOrNull(data.ores_ergasias_ebdomadas),
                mo_oron_hmerhsias_ergasias: toNumberOrNull(data.mo_oron_hmerhsias_ergasias),
                kathestos_apasxolhshs: getTyposApasxolhshsFromFormData(data),
                typos_apasxolhshs: getTyposApasxolhshsFromFormData(data),
                typos_ebdomadas:
                    data.typos_ebdomadas ||
                    getTyposEbdomadasFromHmeres(data.hmeres_ergasias_ebdomadas),
                pososto_prosayxhshs_6hs_hmeras:
                    Object.prototype.hasOwnProperty.call(data, 'pososto_prosayxhshs_6hs_hmeras')
                        ? toNumberOrNull(data.pososto_prosayxhshs_6hs_hmeras)
                        : toNumberOrNull(ergazomenos.pososto_prosayxhshs_6hs_hmeras),
                employment_profile_source: data.employment_profile_source || 'ERGOMENOI_CONTROLLER',
                afora_allagh_oron_ergasias:
                    data.afora_allagh_oron_ergasias === true ||
                    data.afora_allagh_oron_ergasias === 'true' ||
                    Boolean(
                        data.hmeromhnia_isxyos_oron_ergasias_apo ||
                        data.hmeromhnia_allaghs_orarioy_apo
                    )
            });

            const operations = updates.map(({ _id, state, data = {}, anchorHistoryId }) => {
                if (state === 'deleted') return { state, historyId: _id };
                const rate = parseSixthDayPremiumRate(data.pososto_prosayxhshs_6hs_hmeras);
                if (Object.prototype.hasOwnProperty.call(data, 'pososto_prosayxhshs_6hs_hmeras') && rate === null) {
                    const error = new Error('Invalid sixth day premium rate');
                    error.code = 'MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE'; error.statusCode = 400; throw error;
                }
                const historyChanges = historyEditorChanges(buildUpdateData(data), data);
                return { state, historyId: _id, input: profileInput(data, 'edit'),
                    ...(state === 'inserted' ? { anchorHistoryId } : {}),
                    effectiveFrom: data.hmeromhnia_isxyos_oron_ergasias_apo || data.hmeromhnia_allaghs_orarioy_apo,
                    maintenance: { historyChanges, employeeChanges: historyChanges, submittedFields: Object.keys(data),
                        identity: buildEmployeeMaintenanceIdentity(data) } };
            });
            const historyResult = await writeEmployeeEmploymentHistoryOperations({
                scope: { team: userTeam, company_kod: companyId, kodikos: String(kodikos) },
                employeeId: String(ergazomenos._id), operations, expectedStateToken,
                ...(correction ? { correction } : {}),
                actorUserId: req.session.userId
            });
            if (historyResult?.selectedCaseStatus === 'APPROVED_RESOLVED') return res.status(200).json(historyResult);

            return res.status(200).json({
                success: true,
                message: 'Το Ιστορικό ενημερώθηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('updateIstorikoData error:', error);

            if (isEmploymentProfileError(error)) return profileError(res, error,
                req.body?.correction ? { resolutionStatusCode: 200 } : undefined);
            if (error.code === 'MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE') return res.status(400).json({
                success: false, reason: error.code,
                message: 'Η προσαύξηση 6ης ημέρας του ιστορικού πρέπει να είναι μη αρνητικός αριθμός.'
            });
            if (req.body?.correction && req.body.correction.confirmation === null) {
                return res.status(500).json({
                    success: false,
                    reason: 'EMPLOYEE_HISTORY_CORRECTION_REVIEW_UNAVAILABLE',
                    message: 'Ο έλεγχος της επιλεγμένης εγγραφής δεν ολοκληρώθηκε, επειδή η εφαρμογή δεν μπόρεσε να προετοιμάσει τις επιλογές διόρθωσης. Δεν έχει αποθηκευτεί καμία αλλαγή. 1. Ανοίξτε ξανά τον εργαζόμενο και δοκιμάστε τον έλεγχο. 2. Αν το πρόβλημα παραμένει, ζητήστε βοήθεια από διαχειριστή. Κωδικός αναφοράς: EMPLOYEE_HISTORY_CORRECTION_REVIEW_UNAVAILABLE.'
                });
            }
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ενημέρωση του Ιστορικού.',
                error: error.message
            });
        }
    };

    static searchPostErgazomenoi = async (req, res) => {
        const locals = {
            title: 'Αναζήτηση Εργαζομένων',
            description: 'Web Payroll Solutions'
        };

        try {
            const searchTerm = String(req.body?.searchTerm || '').trim();
            nextPageSearchTerm = searchTerm;

            const anenergh = wantsInactiveErgazomenoi(req) ? 'on' : '';
            nextPageAnenergh = anenergh;

            const sessionUserId = req.session.userId;
            const companyId = req.session.companyInUse;
            const perPage = Number(process.env.EGGRAFES) || 10;
            const page = Math.max(Number(req.query.page) || 1, 1);

            if (!ObjectId.isValid(sessionUserId)) throw new Error('invalid sessionUserId');
            const userId = ObjectId.createFromHexString(sessionUserId);

            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'Ergazomenoi'
            }).lean();

            const re = new RegExp(this.escapeRegExp(searchTerm), 'i');
            const eidikothtaCodes = await getEidikothtaCodesForSearch(re);

            const matchFilter = {
                company_kod: companyId,
                ...buildErgazomenoiActiveInactiveFilter(anenergh === 'on'),
                $or: [
                    { kodikos: { $regex: re } },
                    { eponymo: { $regex: re } },
                    { onoma: { $regex: re } },
                    { patronymo: { $regex: re } },
                    { eidikothta: { $regex: re } },
                    ...(eidikothtaCodes.length > 0
                        ? [{ eidikothta: { $in: eidikothtaCodes } }]
                        : []),
                    { afm: { $regex: re } },
                    { amka: { $regex: re } },
                    { adt: { $regex: re } }
                ]
            };

            const matchStage = { $match: matchFilter };
            const countPipeline = [matchStage, { $count: 'total' }];
            const countResults = await ErgazomenoiModel.aggregate(countPipeline).exec();

            const totalRecords = countResults.length > 0 ? countResults[0].total : 0;
            const totalPages = Math.ceil(totalRecords / Math.max(perPage, 1));
            const skipRecords = Math.max(0, (page - 1) * perPage);
            const limitPerPage = Math.min(
                perPage,
                totalRecords - skipRecords <= 0 ? 1 : totalRecords - skipRecords
            );

            const ergazomenoiFilteredRecs = await attachEidikothtaDescriptions(
                await ErgazomenoiModel.aggregate([matchStage, { $sort: { kodikos: 1 } }])
                    .skip(skipRecords)
                    .limit(limitPerPage)
            );

            const highlightedRecords = ergazomenoiFilteredRecs.map((record) => ({
                ...record,
                kodikos: this.highlightText(record.kodikos, searchTerm),
                eponymo: this.highlightText(record.eponymo, searchTerm),
                onoma: this.highlightText(record.onoma, searchTerm),
                patronymo: this.highlightText(record.patronymo, searchTerm),
                eidikothta_perigrafh_plain: record.eidikothta_perigrafh,
                eidikothta_perigrafh: this.highlightText(
                    record.eidikothta_perigrafh || record.eidikothta,
                    searchTerm
                ),
                afm: this.highlightText(record.afm, searchTerm),
                amka: this.highlightText(record.amka, searchTerm),
                adt: this.highlightText(record.adt, searchTerm)
            }));

            res.render('ergazomenoi/ergazomenoi/search', {
                userPrivileges,
                ergazomenoiFilteredRecs: highlightedRecords,
                locals,
                current: page,
                pages: totalPages,
                sTerm: searchTerm,
                entries: perPage,
                totalRecs: totalRecords,
                anenergh
            });
        } catch (error) {
            console.log('Σφάλμα :', error);
            res.status(500).send('Σφάλμα');
        }
    };

    static searchGetErgazomenoi = async (req, res) => {
        const locals = {
            title: 'Αναζήτηση Εργαζομένων',
            description: 'Web Payroll Solutions'
        };

        try {
            const searchTerm = String(nextPageSearchTerm || '').trim();
            const anenergh = req.query?.anenergh === 'on' || nextPageAnenergh === 'on' ? 'on' : '';
            nextPageAnenergh = anenergh;

            const sessionUserId = req.session.userId;
            const companyId = req.session.companyInUse;
            const perPage = Number(process.env.EGGRAFES) || 10;
            const page = Math.max(Number(req.query.page) || 1, 1);

            if (!ObjectId.isValid(sessionUserId)) throw new Error('invalid sessionUserId');
            const userId = ObjectId.createFromHexString(sessionUserId);

            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'Ergazomenoi'
            }).lean();

            const re = new RegExp(this.escapeRegExp(searchTerm), 'i');
            const eidikothtaCodes = await getEidikothtaCodesForSearch(re);

            const matchFilter = {
                company_kod: companyId,
                ...buildErgazomenoiActiveInactiveFilter(anenergh === 'on'),
                $or: [
                    { kodikos: { $regex: re } },
                    { eponymo: { $regex: re } },
                    { onoma: { $regex: re } },
                    { patronymo: { $regex: re } },
                    { eidikothta: { $regex: re } },
                    ...(eidikothtaCodes.length > 0
                        ? [{ eidikothta: { $in: eidikothtaCodes } }]
                        : []),
                    { afm: { $regex: re } },
                    { amka: { $regex: re } },
                    { adt: { $regex: re } }
                ]
            };

            const matchStage = { $match: matchFilter };
            const countPipeline = [matchStage, { $count: 'total' }];
            const countResults = await ErgazomenoiModel.aggregate(countPipeline).exec();

            const totalRecords = countResults.length > 0 ? countResults[0].total : 0;
            const totalPages = Math.ceil(totalRecords / Math.max(perPage, 1));
            const skipRecords = Math.max(0, (page - 1) * perPage);
            const limitPerPage = Math.min(
                perPage,
                totalRecords - skipRecords <= 0 ? 1 : totalRecords - skipRecords
            );

            const ergazomenoiFilteredRecs = await attachEidikothtaDescriptions(
                await ErgazomenoiModel.aggregate([matchStage, { $sort: { kodikos: 1 } }])
                    .skip(skipRecords)
                    .limit(limitPerPage)
            );

            const highlightedRecords = ergazomenoiFilteredRecs.map((record) => ({
                ...record,
                kodikos: this.highlightText(record.kodikos, searchTerm),
                eponymo: this.highlightText(record.eponymo, searchTerm),
                onoma: this.highlightText(record.onoma, searchTerm),
                patronymo: this.highlightText(record.patronymo, searchTerm),
                eidikothta_perigrafh_plain: record.eidikothta_perigrafh,
                eidikothta_perigrafh: this.highlightText(
                    record.eidikothta_perigrafh || record.eidikothta,
                    searchTerm
                ),
                afm: this.highlightText(record.afm, searchTerm),
                amka: this.highlightText(record.amka, searchTerm),
                adt: this.highlightText(record.adt, searchTerm)
            }));

            res.render('ergazomenoi/ergazomenoi/search', {
                userPrivileges,
                ergazomenoiFilteredRecs: highlightedRecords,
                locals,
                current: page,
                pages: totalPages,
                sTerm: searchTerm,
                entries: perPage,
                totalRecs: totalRecords,
                anenergh
            });
        } catch (error) {
            console.log('Σφάλμα :', error);
            res.status(500).send('Σφάλμα');
        }
    };

    static addErgazomenoiForm = async (req, res) => {
        const locals = {
            title: 'Προσθήκη Νέου Εργαζόμενου',
            description: 'Web Payroll Solutions'
        };

        const sessionYearInUse = req.session.yearInUse;
        const companyId = req.session.companyInUse;

        try {
            const companyData = await CompaniesModel.findById(companyId).lean();

            const data = await PerifereiesModel.find().sort('kodikos');
            res.render('ergazomenoi/ergazomenoi/add', {
                employmentProfileUi: await getEmploymentProfileUiContext(),
                locals,
                companyData,
                data,
                mode: 'add',
                context: 'ergazomenoi',
                sessionYearInUse,
                companyInUse: req.session.companyInUse,
                userTeam: req.session.userTeam,
                csrfToken: res.locals.csrfToken,
                nonce: res.locals.nonce,
                rec: {}
            });
        } catch (error) {
            console.log('Σφάλμα :', error);
        }
    };

    static checkAfmErgazomenoy = async (req, res) => {
        try {
            const { afm } = req.body;

            const companyKod = req.session?.companyInUse;

            if (!companyKod) {
                return res.status(400).json({
                    error: 'Δεν έχει επιλεγεί εταιρεία στο session'
                });
            }

            if (!afm) {
                return res.status(400).json({
                    error: 'Δεν δόθηκε ΑΦΜ εργαζομένου'
                });
            }

            const doc = await ErgazomenoiModel.findOne({
                company_kod: companyKod,
                team: req.session?.userTeam,
                afm: String(afm).trim()
            }).lean();

            if (doc) {
                return res.json(doc);
            }

            return res.json(null);
        } catch (err) {
            console.error('checkAfmErgazomenoy error:', err);

            return res.status(500).json({
                error: 'Σφάλμα κατά την αναζήτηση στη βάση δεδομένων'
            });
        }
    };

    static postErgazomenoiForm = async (req, res) => {
        const sessionUserTeam = req.session.userTeam;
        const sessionCompanyInUse = req.session.companyInUse;
        const sessionUserId = req.session.userId;

        let aa_kod = null,
            kodikosValue = 0;

        const { formData = {} } = req.body || {};
        let saveMode;
        try { saveMode = SaveState.employeeSaveMode(req.body); }
        catch (error) { return SaveState.sendEmployeeSaveStateError(res, error); }
        const dailyRestValidation = validateEmployeeScheduleDailyRest(formData);
        if (!dailyRestValidation.valid) {
            return rejectEmployeeScheduleDailyRest(res, dailyRestValidation);
        }
        const submittedFormKeys = new Set(Object.keys(formData).filter(field =>
            !req.employeeTabPolicy || req.employeeTabPolicy.access[require('../../constants/employeeFormTabFields').tabForField(field)]?.update === true));
        const filesToUpdate = req.body?.filesToUpdate || {};
        const aforaDaneismoErgazomenoy = formData.afora_daneismo_ergazomenoy === true;
        const sixthDayPremiumRate = parseSixthDayPremiumRate(
            formData?.pososto_prosayxhshs_6hs_hmeras,
            { defaultForNew: true }
        );
        if (sixthDayPremiumRate === null) {
            return res.status(400).json({
                success: false,
                reason: 'MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE',
                message: 'Η προσαύξηση 6ης ημέρας πρέπει να είναι μη αρνητικός αριθμός.'
            });
        }
        formData.pososto_prosayxhshs_6hs_hmeras = sixthDayPremiumRate;
        const correctiveWithholdingRate = parseCorrectivePayrollWithholdingRate(
            formData.corrective_payroll_withholding_rate_percent);
        if (correctiveWithholdingRate === null) return res.status(400).json({ success: false,
            reason: 'INVALID_CORRECTIVE_PAYROLL_WITHHOLDING_RATE',
            message: 'Το ποσοστό παρακράτησης διορθωτικής μισθοδοσίας πρέπει να είναι από 0 έως 100 με έως 2 δεκαδικά.' });
        formData.corrective_payroll_withholding_rate_percent = correctiveWithholdingRate;

        // ============================================================================
        // ✅ AUTO ENABLE E7N / MA_222
        // Λύση Σύμβασης Ορισμένου Χρόνου
        // ============================================================================
        const hasLhxhSymbashs = !!String(formData?.hmeromhnia_lhxhs_symbashs || '').trim();

        const hasApoxorhsh = !!String(
            formData?.hmeromhnia_apoxorhshs || formData?.hmeromhnia_apoxwrhshs || ''
        ).trim();

        const hasLogosPeratoshs = !!String(
            formData?.logos_peratoshs_stathera ||
                formData?.logos_peratoshs ||
                formData?.logos_peratosis ||
                ''
        ).trim();

        const isOrismenouXronou =
            String(formData?.sxesh_ergasias_stathera || formData?.sxesh_ergasias || '') === '1';

        if (hasLhxhSymbashs && hasApoxorhsh && hasLogosPeratoshs && isOrismenouXronou) {
            filesToUpdate.ma_222 = true;
        }

        let persistenceTarget;
        try {
            persistenceTarget = await resolveEmployeeAddPersistenceTarget({
                employeeModel: ErgazomenoiModel,
                historyModel: IstorikoProslhpseonAllagonModel,
                scope: { team: sessionUserTeam, company_kod: sessionCompanyInUse },
                formData, existingEmployeeId: req.body?.existingEmployeeId
            });
        } catch (error) {
            if (SaveState.sendEmployeeSaveStateError(res, error)) return;
            if (error.statusCode === 409) return res.status(409).json({
                success: false, reason: error.code, message: error.message
            });
            console.error('Employee add persistence target check failed', {
                team: sessionUserTeam,
                company_kod: sessionCompanyInUse,
                errorName: error.name,
                errorCode: error.code,
                errorPath: error.path,
                errorKind: error.kind
            });
            const safeMessage = 'Δεν ήταν δυνατός ο έλεγχος του εργαζομένου. ' +
                'Η αποθήκευση δεν πραγματοποιήθηκε. ' +
                'Παρακαλώ δοκιμάστε ξανά ή επικοινωνήστε με τον διαχειριστή.';
            return res.status(500).json({ success: false, message: safeMessage, errorMessage: safeMessage });
        }
        formData.afm_ergazomenoyHidden = persistenceTarget.afm;

        if (persistenceTarget.action === 'CREATE_NEW') try {
            const lastRecord = await ErgazomenoiModel.find({
                team: sessionUserTeam,
                company_kod: sessionCompanyInUse
            })
                .sort({ kodikos: -1 })
                .limit(1);
            let kodValue =
                lastRecord[0] && lastRecord[0].kodikos ? parseInt(lastRecord[0].kodikos, 10) : null;
            if (kodValue !== null) {
                kodValue++;
            } else {
                kodValue = 1;
            }
            aa_kod = kodValue;
            kodikosValue = kodValue;
        } catch (error) {
            console.log('Σφάλμα :', error);
        }

        const days = 7;
        const sessions = 3;

        const addEmployeeValues = {
            team: sessionUserTeam,
            company_kod: sessionCompanyInUse,
            kodikos: persistenceTarget.employee?.kodikos || aa_kod.toString().padStart(4, '0'),
            eponymo: formData.eponymoHidden,
            onoma: formData.onomaHidden,
            afm: formData.afm_ergazomenoyHidden,
            amka: formData.amka_ergazomenoyHidden,
            eponymo_patera: formData.eponymo_patera,
            patronymo: formData.patronymo,
            eponymo_mhteras: formData.eponymo_mhteras,
            mhtronymo: formData.mhtronymo,
            energos: formData.energos,
            fylo: formData.fylo,
            doy: formData.doy_stathera,
            typos_taytothtas: formData.taytothta_stathera,
            adt: formData.adt,
            hmeromhnia_ekdoshs: formData.hmeromhnia_ekdoshs || null,
            hmeromhnia_lhxhs_nomimopoihtikoy_eggrafoy:
                formData.hmeromhnia_lhxhs_nomimopoihtikoy_eggrafoy || null,
            arxh_ekdoshs: formData.arxh_ekdoshs,
            hmeromhnia_gennhshs: formData.hmeromhnia_gennhshs || null,
            topos_gennhshs: formData.topos_gennhshs,
            arithmos_bibliarioy_anhlikoy: formData.arithmos_bibliarioy_anhlikoy,
            email: formData.email,
            yphkoothta: formData.yphkoothta_stathera,
            eidikh_kathgoria_ergazomenoy: formData.eidikh_kathgoria_stathera,
            oikogeneiakh_katastash: formData.oikogeneiakh_katastash_stathera,
            arithmos_teknon: formData.arithmos_teknon,
            odos: formData.odos,
            arithmos: formData.arithmos,
            tk: formData.tk,
            thlefono: formData.thlefono,
            perifereia: formData.perifereia_stathera,
            nomos: formData.nomos_stathera,
            dhmos: formData.dhmos_stathera,
            polh: formData.polh_stathera,
            ekpaideytiko_epipedo: formData.ekpaideytiko_epipedo_stathera,
            forologikh_klimaka:
                extractForologikhKlimakaSuffix(formData.forologikh_klimaka) || '',
            trapeza: formData.trapeza_stathera,
            iban: formData.iban,

            hmeromhnia_proslhpshs: formData.hmeromhnia_proslhpshs || null,
            hmeromhnia_allaghs_symbashs: formData.hmeromhnia_allaghs_symbashs || null,
            hmeromhnia_allaghs_orarioy_apo: formData.hmeromhnia_allaghs_orarioy_apo || null,
            hmeromhnia_allaghs_orarioy_eos: formData.hmeromhnia_allaghs_orarioy_eos || null,

            // Ημερομηνίες ισχύος όρων εργασίας.
            // Διατηρούνται και στο ErgazomenoiModel ως current snapshot,
            // ενώ το αναλυτικό/ιστορικό διάστημα αποθηκεύεται στο Istoriko.
            hmeromhnia_isxyos_oron_ergasias_apo:
                formData.hmeromhnia_isxyos_oron_ergasias_apo ||
                formData.hmeromhnia_allaghs_orarioy_apo ||
                null,
            hmeromhnia_isxyos_oron_ergasias_eos:
                formData.hmeromhnia_isxyos_oron_ergasias_eos || null,

            hmeromhnia_lhxhs_symbashs: formData.hmeromhnia_lhxhs_symbashs || null,
            hmeromhnia_apoxorhshs: formData.hmeromhnia_apoxorhshs || null,
            afora_kataggelia_me_proeidopoihsh: formData.kataggelia_me_proeidopoihsh || false,
            hmeromhnia_koinopoihshs_kataggelias: formData.hmnia_koinopoihshs_kataggelias || null,
            mhnes_proeidopoihshs: formData.mhnes_proeidopoihshs || 0,
            logos_peratosis: formData.logos_peratoshs_stathera || '',
            parathrhseis_peratosis: formData.parathrhseis_peratoshs || '',
            afora_daneismo_ergazomenoy: aforaDaneismoErgazomenoy,
            typos_daneismoy: formData.typos_daneismoy_stathera,
            hmnia_enarxhs_daneismoy: formData.hmnia_enarxhs_daneismoy || null,
            hmnia_lhxhs_daneismoy: formData.hmnia_lhxhs_daneismoy || null,
            afm_daneizontos_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.afm_daneizontos_ergodoth || '').trim() : '',
            afm_daneizomenoy_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.afm_daneizomenoy_ergodoth || '').trim() : '',
            typos_ergodoth_daneismoy: aforaDaneismoErgazomenoy
                ? formData.typos_ergodoth_daneismoy === true : false,
            kodikos_ergazomenoy_alloy_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.kodikos_ergazomenoy_alloy_ergodoth || '').trim() : '',
            afora_dokimastikh_periodo: formData.afora_dokimastikh_periodo,
            hmnia_lhxhs_dokimastikhs_periodoy: formData.hmnia_lhxhs_dokimastikhs_periodoy || null,
            kathestos_apasxolhshs: formData.kathestos_apasxolhshs_stathera,
            sxesh_ergasias: formData.sxesh_ergasias_stathera,
            proyphresia_se_eth: formData.proyphresia_se_eth,
            proyphresia_apozhmioshs_se_eth: formData.proyphresia_apozhmioshs_se_eth,
            proyphresia_se_mhnes: formData.proyphresia_se_mhnes,
            proyphresia_adeias_se_eth: formData.proyphresia_adeias_se_eth,
            synolo_proyphresias_se_eth: formData.synolo_proyphresias_se_eth,
            synolo_proyphresias_se_mhnes: formData.synolo_proyphresias_se_mhnes,
            misthologiko_klimakio: formData.misthologiko_klimakio,
            syggeneia: formData.syggeneia,
            syggenikh_sxesh: formData.syggenikh_sxesh_stathera,
            thesh_eythynhs: formData.thesh_eythynhs_stathera,
            eidikh_periptosh: formData.eidikh_periptosh_stathera,
            topos_ergasias: formData.topos_ergasias,
            topos_ergasias_parathrhseis: formData.topos_ergasias_parathrhseis,
            xronos_katabolhs_apodoxon: formData.xronos_katabolhs_apodoxon,
            efarmostea_sse: formData.efarmostea_sse,
            efarmostea_sse_parathrhseis: formData.parathrhseis_efarmosteas_sse || '',

            plhrhs_apasxolhsh: formData.plhrhs_apasxolhsh,
            mh_problepsimo_programma: formData.mh_problepsimo_programma,
            hmeres_ores_anaforas: formData.hmeres_ores_anaforas,
            eidopoihsh_prin_thn_anathesh: formData.eidopoihsh_prin_thn_anathesh,
            prothesmia_akyroshs_ths_anatheshs: formData.prothesmia_akyroshs_ths_anatheshs,
            dieythethsh_xronoy_ergasias: formData.dieythethsh_xronoy_ergasias,
            hmnia_enarxhs_dieythethshs_ergasias: formData.hmnia_enarxhs_dieythethshs_ergasias,
            hmnia_lhxhs_dieythethshs_ergasias: formData.hmnia_lhxhs_dieythethshs_ergasias,
            hmeres_ergasias_ebdomadas: formData.hmeres_ergasias_ebdomadas,
            ores_ergasias_ebdomadas: formData.ores_ergasias_ebdomadas,
            mo_oron_hmerhsias_ergasias: formData.mo_oron_hmerhsias_ergasias,
            dialleima_se_lepta: formData.dialleima_se_lepta,
            dialleima_entos_ektos_orarioy: formData.dialleima_entos_ektos_orarioy,
            symbatikes_ores_ergasias: formData.symbatikes_ores_ergasias,
            typos_orarioy: formData.typos_orarioy,
            synexes_diakekomeno: formData.synexes_diakekomeno,
            pshfiakh_organosh: formData.pshfiakh_organosh,
            apasxolhsh_basei_symbashs: formData.apasxolhsh_basei_symbashs_stathera,
            karta_ergasias: formData.karta_ergasias,
            evelikth_proselefsh: formData.evelikth_proselefsh_add,
            apasxolhsh_gia_proth_fora: formData.apasxolhsh_gia_proth_fora,
            ora_enarxhs_proths_foras: formData.ora_enarxhs_proths_foras,
            ora_apoxorhshs_proths_foras: formData.ora_apoxorhshs_proths_foras,
            asfalish_me_tekmarta: formData.asfalish_me_tekmarta,
            asfalistikh_klash: formData.asfalistikh_klash_stathera,
            epoxikos: formData.epoxikos,
            tmhma: formData.tmhma_stathera,
            eidikothta_erganh: formData.eidikothta_erganh_stathera,
            antikeimeno_ergasion: formData.antikeimeno_ergasion,
            typos_ergazomenon: formData.typos_ergazomenon_stathera,
            ypokatasthma: formData.ypokatasthma_stathera,
            xarakthrismos_ergazomenon: formData.xarakthrismos_ergazomenon,
            eidikothta: formData.eidikothta_stathera,
            diathesimothta: formData.diathesimothta,
            enarxh_diathesimothtas: formData.enarxh_diathesimothtas || null,
            lhxh_diathesimothtas: formData.lhxh_diathesimothtas || null,
            foreas_kyrias_asfalishs: formData.foreas_kyrias_asfalishs_stathera,
            foreas_epikoyrikhs_asfalishs: formData.foreas_epikoyrikhs_asfalishs || [],
            kad_efka: formData.kad_efka_stathera,
            eidikothta_efka: formData.eidikothta_efka_stathera,
            kpk_efka: formData.kpk_efka_stathera,
            kpk_efka_basei_symbashs: resolveKpkEfkaBaseiSymbashsForSave(formData),
            epa_efka: formData.epa_efka_stathera,
            prosthetes_asfalistikes_apodoxes: formData.prosthetes_asfalistikes_apodoxes,
            meiosh_eisforon_ergazomenon: formData.meiosh_eisforon_ergazomenon,
            kodikos_meioshs: formData.kodikos_meioshs_stathera,
            pososto_asfalismenoy_meioshs: formData.pososto_asfalismenoy_meioshs_stathera,
            pososto_ergodoth_meioshs: formData.pososto_ergodoth_meioshs_stathera,
            isxyei_apo_meioshs: formData.isxyei_apo_meioshs_stathera,
            isxyei_eos_meioshs: formData.isxyei_eos_meioshs_stathera,
            epidothsh_eisforon_ergodoth: formData.epidothsh_eisforon_ergodoth,
            kodikos_epidothshs: formData.kodikos_epidothshs_stathera,
            pososto_asfalismenoy_epidothshs: formData.pososto_asfalismenoy_epidothshs_stathera,
            pososto_ergodoth_epidothshs: formData.pososto_ergodoth_epidothshs_stathera,
            isxyei_apo_epidothshs: formData.isxyei_apo_epidothshs_stathera,
            isxyei_eos_epidothshs: formData.isxyei_eos_epidothshs_stathera,
            meiosh_eisforon_mhteron: formData.meiosh_eisforon_mhteron_stathera,
            kodikos_meioshs_eisforon_mhteron: formData.kodikos_meioshs_eisforon_mhteron_stathera,
            pososto_asfalismenoy_eisforon_mhteron:
                formData.pososto_asfalismenoy_eisforon_mhteron_stathera,
            pososto_ergodoth_eisforon_mhteron: formData.pososto_ergodoth_eisforon_mhteron_stathera,
            isxyei_apo_eisforon_mhteron: formData.isxyei_apo_eisforon_mhteron_stathera || null,
            isxyei_eos_eisforon_mhteron: formData.isxyei_eos_eisforon_mhteron_stathera || null,
            palios_neos: formData.palios_neos,
            amoibetai_me_sse: formData.amoibetai_me_sse,

            epidoma_anergias: formData.epidoma_anergias,
            dypa: formData.dypa_stathera,
            arithmos_deltioy_anergias: formData.arithmos_deltioy_anergias,
            systatiko_shmeioma: formData.systatiko_shmeioma,
            topothethsh_me_programma: formData.topothethsh_me_programma,
            ypoxreotikh_ek_toy_nomoy_katartish: formData.ypoxreotikh_ek_toy_nomoy_katartish,
            programma_dypa: formData.programma_dypa_stathera,
            egkritikh_apofash_dypa: formData.egkritikh_apofash_dypa,
            hmeromhnia_enarxhs_programmatos: formData.hmeromhnia_enarxhs_programmatos || null,
            hmeromhnia_lhxhs_programmatos: formData.hmeromhnia_lhxhs_programmatos || null,
            antikatastash_ergazomenoy: formData.antikatastash_ergazomenoy,
            afm_antikatastath: formData.afm_antikatastath,
            amka_antikatastath: formData.amka_antikatastath,

            kentro_kostoys_1: formData.kentro_kostoys_1_stathera,
            pososto_apasxolhshs_kk1: formData.pososto_apasxolhshs_kk1 || 0,
            kentro_kostoys_2: formData.kentro_kostoys_2_stathera,
            pososto_apasxolhshs_kk2: formData.pososto_apasxolhshs_kk2 || 0,
            kentro_kostoys_3: formData.kentro_kostoys_3_stathera,
            pososto_apasxolhshs_kk3: formData.pososto_apasxolhshs_kk3 || 0,
            kentro_kostoys_4: formData.kentro_kostoys_4_stathera,
            pososto_apasxolhshs_kk4: formData.pososto_apasxolhshs_kk4 || 0,

            symbash: formData.symbash_stathera,
            kathgoria_symbashs: formData.kathgoria_symbashs_stathera,
            eidikothta_symbashs: formData.eidikothta_symbashs_stathera
        };
        const newErgazomenos = ErgazomenoiModel(addEmployeeValues);
        const addEmployeeOwnedFields = new Set(Object.keys(addEmployeeValues));
        const setAddEmployeeField = (field, value) => {
            addEmployeeOwnedFields.add(field);
            newErgazomenos[field] = value;
        };

        const fieldsWithHidden = new Set(['stoixeio_symbashs']);
        const numberFields = new Set(['poso_symbashs', 'poso_symbashs_basei_oron_ergasias']);

        for (let i = 1; i <= arithmosStoixeionSymbashs; i++) {
            const idNum = i.toString().padStart(2, '0');

            // Σειρά fields ανά row
            const fieldsInOrder = [
                'stoixeio_symbashs',
                'poso_symbashs',
                'poso_symbashs_basei_oron_ergasias'
            ];

            fieldsInOrder.forEach((fieldStoixeio) => {
                const fieldName = `${fieldStoixeio}_${idNum}`;

                // Assign main field
                if (numberFields.has(fieldStoixeio)) {
                    setAddEmployeeField(fieldName, formData[fieldName] || 0);
                } else {
                    setAddEmployeeField(fieldName, formData[fieldName] || null);
                }

                // Assign hidden field (μόνο για stoixeio_symbashs)
                if (fieldsWithHidden.has(fieldStoixeio)) {
                    const hiddenFieldName = `${fieldName}_hidden`;
                    setAddEmployeeField(hiddenFieldName, formData[hiddenFieldName] || null);
                }
            });
        }

        setAddEmployeeField("synolo_symbashs", formData.synolo_symbashs);
        setAddEmployeeField("synolo_symbashs_basei_oron_ergasias", formData.synolo_symbashs_basei_oron_ergasias);
        setAddEmployeeField("nomimosMisthos", formData.nomimosMisthos);
        setAddEmployeeField("nomimoHmeromisthio", formData.nomimoHmeromisthio);
        setAddEmployeeField("nomimoOromisthio", formData.nomimoOromisthio);
        setAddEmployeeField("pragmatikosMisthos", formData.pragmatikosMisthos);
        setAddEmployeeField("pragmatikoHmeromisthio", formData.pragmatikoHmeromisthio);
        setAddEmployeeField("pragmatikoOromisthio", formData.pragmatikoOromisthio);

        // Ορισμός σειράς fields
        const fieldsKrathseonInOrder = ['krathsh', 'ama_krathshs'];

        for (let i = 1; i <= arithmosKrathseon; i++) {
            const idNum = i < 10 ? '0' + i : i;

            fieldsKrathseonInOrder.forEach((fieldKrathsh) => {
                const fieldNameKrathshs = `${fieldKrathsh}_${idNum}`;
                setAddEmployeeField(fieldNameKrathshs, formData[fieldNameKrathshs] || null);
            });
        }

        setAddEmployeeField("epikoyrikh_xoris_efka", formData.epikoyrikh_xoris_efka || null);
        setAddEmployeeField("astheneia_xoris_efka", formData.astheneia_xoris_efka || null);
        setAddEmployeeField("idiothta_sto_ergo_39", formData.idiothta_sto_ergo_39 || null);

        setAddEmployeeField("adeia_diamonhs_me_amesh_prosbash_gia_ergasia", formData.adeia_diamonhs_me_amesh_prosbash_gia_ergasia);
        setAddEmployeeField("eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia", formData.eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia_stathera);
        setAddEmployeeField("arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia", formData.arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia);
        setAddEmployeeField("hmeromhnia_lhxhs_adeias_diamonhs_me_amesh_prosbash_gia_ergasia", formData.hmeromhnia_lhxhs_adeias_diamonhs_me_amesh_prosbash_gia_ergasia || null);
        setAddEmployeeField("adeia_diamonhs_xwris_amesh_prosbash_gia_ergasia", formData.adeia_diamonhs_xwris_amesh_prosbash_gia_ergasia);
        setAddEmployeeField("eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia", formData.eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia_stathera);
        setAddEmployeeField("arithmos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia", formData.arithmos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia);
        setAddEmployeeField("hmeromhnia_lhxhs_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia", formData.hmeromhnia_lhxhs_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia || null);
        setAddEmployeeField("adeia_eisodoy_gia_epoxikh_apasxolhsh", formData.adeia_eisodoy_gia_epoxikh_apasxolhsh);
        setAddEmployeeField("arithmos_adeias_eisodoy_gia_epoxikh_apasxolhsh", formData.arithmos_adeias_eisodoy_gia_epoxikh_apasxolhsh);
        setAddEmployeeField("apo_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh", formData.apo_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh || null);
        setAddEmployeeField("eos_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh", formData.eos_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh || null);

        setAddEmployeeField("epaggelmatikh_katartish", formData.epaggelmatikh_katartish);
        setAddEmployeeField("antikeimeno_katartishs", formData.antikeimeno_katartishs);
        setAddEmployeeField("thematiko_pedio", formData.thematiko_pedio_stathera);
        setAddEmployeeField("thematikh_enothta", formData.thematikh_enothta_stathera);
        setAddEmployeeField("foreas_katartishs", formData.foreas_katartishs_stathera);
        setAddEmployeeField("katartish_apo", formData.katartish_apo);
        setAddEmployeeField("katartish_eos", formData.katartish_eos);
        setAddEmployeeField("diarkeia_se_ores", formData.diarkeia_se_ores);
        setAddEmployeeField("etos_apokthshs", formData.etos_apokthshs);
        setAddEmployeeField("allh_glossa_01", formData.allh_glossa_01);
        setAddEmployeeField("allh_glossa_02", formData.allh_glossa_02);
        setAddEmployeeField("allh_glossa_03", formData.allh_glossa_03);
        setAddEmployeeField("allh_glossa_04", formData.allh_glossa_04);
        setAddEmployeeField("gnosh_ypologiston", formData.gnosh_ypologiston);
        setAddEmployeeField("allo_proson", formData.allo_proson);

        setAddEmployeeField("symfonhtheis_misthos_genikos", formData.symfonhtheis_misthos_genikos);
        setAddEmployeeField("symfonhtheis_misthos_apasxolhseis", formData.symfonhtheis_misthos_apasxolhseis);
        setAddEmployeeField("paketo_apodoxon", formData.paketo_apodoxon);
        setAddEmployeeField("pososto_prosayxhshs_6hs_hmeras", toNumberOrNull(formData.pososto_prosayxhshs_6hs_hmeras));
        setAddEmployeeField("corrective_payroll_withholding_rate_percent", formData.corrective_payroll_withholding_rate_percent);
        setAddEmployeeField("ypologismos_foroy", formData.ypologismos_foroy);
        setAddEmployeeField("oysiodeis_oroi", formData.oysiodeis_oroi_stathera || '0');
        setAddEmployeeField("oros_sth_symbash_n_3986_2011", formData.oros_sth_symbash_n_3986_2011);
        setAddEmployeeField("kataggelia_katopin_eggrafhs_proeidopoihshs", formData.kataggelia_katopin_eggrafhs_proeidopoihshs);
        setAddEmployeeField("hmeromhnia_eggrafhs_proeidopoihshs", formData.hmeromhnia_eggrafhs_proeidopoihshs || null);
        setAddEmployeeField("omadikh_apolysh", formData.omadikh_apolysh);
        setAddEmployeeField("arithmos_apofashs_gia_omadikh_apolysh", formData.arithmos_apofashs_gia_omadikh_apolysh);
        setAddEmployeeField("hmeromhnia_apofashs_gia_omadikh_apolysh", formData.hmeromhnia_apofashs_gia_omadikh_apolysh || null);
        setAddEmployeeField("epidosh_me_dikastiko_epimelhth", formData.epidosh_me_dikastiko_epimelhth);
        setAddEmployeeField("hmeromhnia_epidoshs", formData.hmeromhnia_epidoshs || null);
        setAddEmployeeField("hmeromhnia_katabolhs_ths_apozhmioshs", formData.hmeromhnia_katabolhs_ths_apozhmioshs || null);
        setAddEmployeeField("shmeioseis_apozhmioshs", formData.shmeioseis_apozhmioshs);
        setAddEmployeeField("parathrhseis", formData.parathrhseis);

        const addHistoryValues = {
            team: sessionUserTeam,
            company_kod: sessionCompanyInUse,
            kodikos: persistenceTarget.employee?.kodikos || aa_kod.toString().padStart(4, '0'),
            hmeromhnia_proslhpshs: formData.hmeromhnia_proslhpshs,
            hmeromhnia_allaghs_symbashs: formData.hmeromhnia_allaghs_symbashs,
            hmeromhnia_allaghs_orarioy_apo: formData.hmeromhnia_allaghs_orarioy_apo,
            hmeromhnia_allaghs_orarioy_eos: formData.hmeromhnia_allaghs_orarioy_eos,
            hmeromhnia_lhxhs_symbashs: formData.hmeromhnia_lhxhs_symbashs,
            hmeromhnia_apoxorhshs: formData.hmeromhnia_apoxorhshs,
            afora_proslhpsh: true,

            // Snapshot όρων εργασίας κατά την αρχική εισαγωγή εργαζόμενου.
            // Αυτά τα πεδία είναι απαραίτητα για να μη διαβάζει ο απολογιστικός
            // υπολογισμός μόνο την τρέχουσα εικόνα του εργαζόμενου.
            ...buildIstorikoWorkTermsSnapshot(formData),

            misthologiko_klimakio: formData.misthologiko_klimakio,

            symbash: formData.symbash_stathera,
            kathgoria_symbashs: formData.kathgoria_symbashs_stathera,
            eidikothta_symbashs: formData.eidikothta_symbashs_stathera
        };
        const newIstoriko = IstorikoProslhpseonAllagonModel(addHistoryValues);
        const addHistoryOwnedFields = new Set(Object.keys(addHistoryValues));
        const setAddHistoryField = (field, value) => {
            addHistoryOwnedFields.add(field);
            newIstoriko[field] = value;
        };

        for (let i = 1; i <= arithmosStoixeionSymbashs; i++) {
            const idNum = i.toString().padStart(2, '0');

            // Σειρά fields ανά row
            const fieldsInOrder = [
                'stoixeio_symbashs',
                'poso_symbashs',
                'poso_symbashs_basei_oron_ergasias'
            ];

            fieldsInOrder.forEach((fieldStoixeio) => {
                const fieldName = `${fieldStoixeio}_${idNum}`;

                // Assign main field
                if (numberFields.has(fieldStoixeio)) {
                    setAddHistoryField(fieldName, formData[fieldName] || 0);
                } else {
                    setAddHistoryField(fieldName, formData[fieldName] || null);
                }

                // Assign hidden field (μόνο για stoixeio_symbashs)
                if (fieldsWithHidden.has(fieldStoixeio)) {
                    const hiddenFieldName = `${fieldName}_hidden`;
                    setAddHistoryField(hiddenFieldName, formData[hiddenFieldName] || null);
                }
            });
        }

        setAddHistoryField("synolo_symbashs", formData.synolo_symbashs);
        setAddHistoryField("synolo_symbashs_basei_oron_ergasias", formData.synolo_symbashs_basei_oron_ergasias);
        setAddHistoryField("nomimosMisthos", formData.nomimosMisthos);
        setAddHistoryField("nomimoHmeromisthio", formData.nomimoHmeromisthio);
        setAddHistoryField("nomimoOromisthio", formData.nomimoOromisthio);
        setAddHistoryField("pragmatikosMisthos", formData.pragmatikosMisthos);
        setAddHistoryField("pragmatikoHmeromisthio", formData.pragmatikoHmeromisthio);
        setAddHistoryField("pragmatikoOromisthio", formData.pragmatikoOromisthio);

        fieldsKrathseon.forEach((fieldKrathsh) => {
            for (let i = 1; i <= arithmosKrathseon; i++) {
                const fieldNameKrathshs = `${fieldKrathsh}_${i < 10 ? '0' + i : i}`;
                setAddHistoryField(fieldNameKrathshs, formData[fieldNameKrathshs] || null);
            }
        });

        setAddHistoryField("createdAt", Date.now());
        setAddHistoryField("updatedAt", Date.now());

        if (persistenceTarget.action === 'CREATE_NEW') {
            newErgazomenos._id = new mongoose.Types.ObjectId(SaveState.employeeCreationId({
                team: sessionUserTeam, company_kod: sessionCompanyInUse, kodikos: newErgazomenos.kodikos
            }));
        }
        if (saveMode === 'temporary') {
            try {
                if (persistenceTarget.action !== 'CREATE_NEW') throw SaveState.saveStateError('EMPLOYEE_SAVE_ALREADY_FINAL');
                const scope = { team: sessionUserTeam, company_kod: sessionCompanyInUse, kodikos: newErgazomenos.kodikos };
                const result = await writeEmployeeDraft({ scope, newEmployee: { ...newErgazomenos.toObject(), ...SaveState.draftAttachmentFields(formData) },
                    input: profileInput(formData, 'add'), draftSchedule: buildEmployeeDraftSchedules(formData, scope),
                    actorUserId: sessionUserId });
                return sendTemporaryEmployeeSaved(res, result, 201);
            } catch (error) {
                if (SaveState.sendEmployeeSaveStateError(res, error)) return;
                if (isEmploymentProfileError(error)) return profileError(res, error);
                return SaveState.sendEmployeeSaveStateError(res, SaveState.saveStateError('EMPLOYEE_SAVE_FAILED', 400));
            }
        }
        let initialSchedulesWritten = false;
        let savedErgazomenos = null; // ✅ Δήλωση

        try {
            const correcting = persistenceTarget.action === 'CORRECT_EXISTING';
            const result = await writeEmployeeEmploymentProfile({
                scope: { team: sessionUserTeam, company_kod: sessionCompanyInUse, kodikos: newErgazomenos.kodikos },
                input: profileInput(correcting
                    ? submittedProfileForm(formData, submittedFormKeys) : formData, 'add'),
                ...(correcting ? {
                    employeeId: String(persistenceTarget.employee._id),
                    mode: 'MODE_CORRECT_EXISTING',
                    historyId: String(persistenceTarget.history._id)
                } : { newEmployee: { ...newErgazomenos.toObject(), oristikh_enhmerosh: true },
                    initialSchedules: buildEmployeeDraftSchedules(formData, { team: sessionUserTeam, company_kod: sessionCompanyInUse, kodikos: newErgazomenos.kodikos }) }),
                effectiveFrom: formData.hmeromhnia_isxyos_oron_ergasias_apo || formData.hmeromhnia_allaghs_orarioy_apo,
                maintenance: correcting ? {
                    employeeChanges: submittedAddPatch(newErgazomenos, submittedFormKeys, addEmployeeOwnedFields),
                    historyChanges: submittedAddPatch(newIstoriko, submittedFormKeys, addHistoryOwnedFields)
                } : { historyChanges: newIstoriko.toObject() }
            });
            initialSchedulesWritten = result.initialSchedulesWritten === true;
            savedErgazomenos = correcting
                ? await ErgazomenoiModel.findOne({ team: sessionUserTeam,
                    company_kod: sessionCompanyInUse, _id: persistenceTarget.employee._id })
                : result.employee;
        } catch (error) {
            if (SaveState.sendEmployeeSaveStateError(res, error)) return;
            if (isEmploymentProfileError(error)) return profileError(res, error);
            return res.status(500).json({
                success: false,
                errorMessage: 'Σφάλμα κατά τη αποθήκευση του εργαζόμενου'
            });
        }

        // ✅ Έλεγχος ότι το _id υπάρχει
        if (!savedErgazomenos || !savedErgazomenos._id) {
            console.error('ΣΦΑΛΜΑ: Ο εργαζόμενος δημιουργήθηκε αλλά δεν έχει _id!');
            return res.status(500).json({
                success: false,
                errorMessage: 'Εσωτερικό σφάλμα:  Δεν βρέθηκε ID εργαζόμενου'
            });
        }

        // ======================================================================
        // ✅ ΕΠΕΞΕΡΓΑΣΙΑ PDF BASE64 DATA (Updated για S3)
        // ======================================================================

        const { savePdfFromBase64 } = require('../../utils/pdfHandler');

        console.log(
            '📎 PDF DEBUG formData keys:',
            Object.keys(formData).filter(
                (key) =>
                    key.toLowerCase().includes('pdf') ||
                    key.toLowerCase().includes('base64') ||
                    key.toLowerCase().includes('bibliario') ||
                    key.toLowerCase().includes('symbash') ||
                    key.toLowerCase().includes('nomimopoihtikon')
            )
        );

        console.log('📎 PDF DEBUG expected fields:', {
            bibliario_anhlikoy_base64: !!formData.bibliario_anhlikoy_base64,
            arxeio_symbashs_daneismoy_base64: !!formData.arxeio_symbashs_daneismoy_base64,
            symbash_daneismoy_base64: !!formData.symbash_daneismoy_base64,
            arxeio_nomimopoihtikon_eggrafon_base64:
                !!formData.arxeio_nomimopoihtikon_eggrafon_base64
        });

        const pdfFieldMappings = {
            arxeio_apodoxhs_oron_atomikhs_symbashs_base64: {
                documentType: 'arxeio_symbashs',
                dbField: 'arxeio_apodoxhs_oron_atomikhs_symbashs_path'
            },

            arxeio_apodoxhs_oysiodon_oron_base64: {
                documentType: 'oysiodeis_oroi',
                dbField: 'arxeio_apodoxhs_oysiodon_oron_path'
            },

            bibliario_anhlikoy_base64: {
                documentType: 'anhlikoi',
                dbField: 'bibliario_anhlikoy_path'
            },

            bibliario_anhlikoy: {
                documentType: 'anhlikoi',
                dbField: 'bibliario_anhlikoy_path'
            },

            arxeio_symbashs_daneismoy_base64: {
                documentType: 'symbash_daneismoy',
                dbField: 'arxeio_symbashs_daneismoy_path'
            },

            symbash_daneismoy: {
                documentType: 'symbash_daneismoy',
                dbField: 'arxeio_symbashs_daneismoy_path'
            },

            arxeio_nomimopoihtikon_eggrafon_base64: {
                documentType: 'allodapoi',
                dbField: 'arxeio_nomimopoihtikon_eggrafon_path'
            },

            allodapoi: {
                documentType: 'allodapoi',
                dbField: 'arxeio_nomimopoihtikon_eggrafon_path'
            }
        };

        const pdfResults = [];
        const ergazomenosId = savedErgazomenos._id.toString();

        for (const [base64Field, mapping] of Object.entries(pdfFieldMappings)) {
            const base64Data = formData[base64Field];

            if (base64Data && base64Data.startsWith('data:application/pdf;base64,')) {
                try {
                    const s3Key = await savePdfFromBase64(
                        base64Data,
                        mapping.documentType,
                        ergazomenosId,
                        {
                            userTeam: req.session.userTeam,
                            companyKodikos: req.session.companyKodikos || req.session.companyInUse,
                            eponymo: savedErgazomenos.eponymo,
                            onoma: savedErgazomenos.onoma
                        }
                    );
                    savedErgazomenos[mapping.dbField] = s3Key;

                    pdfResults.push({
                        documentType: mapping.documentType,
                        success: true,
                        s3Key: s3Key
                    });
                } catch (error) {
                    console.error(`❌ Failed to process ${mapping.documentType}:`, error.message);
                    pdfResults.push({
                        documentType: mapping.documentType,
                        success: false,
                        error: error.message
                    });
                }
            } else {
                console.log(`⏭️  Skipping ${mapping.documentType} (no data)`);
            }
        }

        // ✅ Save το document με τα S3 keys
        if (pdfResults.length > 0) {
            try {
                await savedErgazomenos.save();
            } catch (error) {
                console.error(`❌ Failed to save PDF paths:`, error);
            }
        }

        // ✅ Logging
        const successCount = pdfResults.filter((r) => r.success).length;
        const failCount = pdfResults.filter((r) => !r.success).length;

        if (failCount > 0) {
            console.warn(`⚠️ Failed to upload ${failCount} PDFs`);
        }

        newErgazomenos.createdAt = Date.now();
        newErgazomenos.updatedAt = Date.now();

        // ============================================================================
        // ✅ AUTOMATIC CONTRACT PDF GENERATION
        // ============================================================================

        const { generateContractPDF } = require('../../utils/contractGenerator');
        // const { generatePresignedUrl } = require('../../utils/s3Helper'); // ✅ FIXED!

        let contractPdfData = null;

        const skipContract = req.body.skipContract === true;

        if (!skipContract) {
            try {
                const userContext = await getUserContext(req);

                const contractS3Key = await generateContractPDF(savedErgazomenos, userContext);

                // ✅ Generate signed URL (10 minutes expiration)
                const pdfUrl = await generatePresignedUrl(contractS3Key, 600);

                // Save S3 key στο document
                savedErgazomenos.arxeio_apodoxhs_oron_atomikhs_symbashs_path = contractS3Key;
                await savedErgazomenos.save();

                contractPdfData = {
                    url: pdfUrl,
                    s3Key: contractS3Key,
                    showPreview: true
                };
            } catch (pdfError) {
                console.error('⚠️ Error generating contract PDF:', pdfError);
                console.error('Stack:', pdfError.stack);

                contractPdfData = {
                    error: pdfError.message,
                    errorCode: pdfError.code || 'CONTRACT_PDF_GENERATION_FAILED',
                    showPreview: false
                };
            }
        } else {
            console.log('⏭️ [CONTRACT] Skipped (skipContract=true)');
            contractPdfData = { showPreview: false };
        }
        const orarioValidation = validateOrarioFields(formData);
        const orarioDateRangeValidation = validateOrarioDateRangeFields(formData);

        if (orarioDateRangeValidation.valid && !initialSchedulesWritten) {
            function createOrarioData(i1) {
                const { kathgoriaErgasias, getTimeValue, getHourMetricValue } =
                    normalizeTemporaryOrarioValue(formData, i1);

                return {
                    team: sessionUserTeam,
                    company_kod: sessionCompanyInUse,
                    kodikos: persistenceTarget.employee?.kodikos || aa_kod.toString().padStart(4, '0'),
                    hmeromhnia: formData[`hmeromhnia_${i1}`],
                    kathgoria_ergasias: kathgoriaErgasias,
                    apo_ora_01: getTimeValue(`apo_ora_01_${i1}`),
                    eos_ora_01: getTimeValue(`eos_ora_01_${i1}`),
                    dialleima_apo_ora_01: getTimeValue(`dialleima_apo_ora_01_${i1}`),
                    dialleima_eos_ora_01: getTimeValue(`dialleima_eos_ora_01_${i1}`),
                    apo_ora_02: getTimeValue(`apo_ora_02_${i1}`),
                    eos_ora_02: getTimeValue(`eos_ora_02_${i1}`),
                    dialleima_apo_ora_02: getTimeValue(`dialleima_apo_ora_02_${i1}`),
                    dialleima_eos_ora_02: getTimeValue(`dialleima_eos_ora_02_${i1}`),
                    apo_ora_03: getTimeValue(`apo_ora_03_${i1}`),
                    eos_ora_03: getTimeValue(`eos_ora_03_${i1}`),
                    dialleima_apo_ora_03: getTimeValue(`dialleima_apo_ora_03_${i1}`),
                    dialleima_eos_ora_03: getTimeValue(`dialleima_eos_ora_03_${i1}`),
                    repo: formData[`repo_${i1}`] || false,
                    adeia: false,
                    astheneia: false,
                    argia: formData[`argia_${i1}`] || false,
                    perigrafh_argias: formData[`perigrafh_argias_${i1}`] || '',
                    kathgoria_adeias: '',
                    ores_ergasias: firstPositiveHours(
                        getHourMetricValue(`total_hours_day_${i1}`),
                        calcHoursFromTimePairs(formData, i1)
                    )
                };
            }

            let promises = [];
            const fromDate = new Date(formData.hmeromhnia_allaghs_orarioy_apo);
            const toDate = new Date(formData.hmeromhnia_allaghs_orarioy_eos);

            let currentDate = new Date(fromDate); // Ξεκινάμε από την αρχική ημερομηνία
            let i = 1;

            while (currentDate <= toDate) {
                let i1 = i < 10 ? '0' + i : i;
                const orarioData = createOrarioData(i1);
                const { team, company_kod, kodikos, hmeromhnia, adeia, astheneia,
                    kathgoria_adeias, ...addOwnedFields } = orarioData;
                promises.push(ProdhlomenaOrariaModel.findOneAndUpdate(
                    { team, company_kod, kodikos, hmeromhnia },
                    { $set: addOwnedFields,
                        $setOnInsert: { team, company_kod, kodikos, hmeromhnia } },
                    { returnDocument: 'after', upsert: true }
                ));

                currentDate.setDate(currentDate.getDate() + 1); // Προσθέτουμε μία ημέρα
                i++;
            }

            try {
                await Promise.all(promises);
            } catch (error) {
                console.error('Σφάλμα κατά τη αποθήκευση των οραρίων:', error);
            }

            if (!orarioValidation.valid) {
                console.warn(
                    `⚠️ Ωράριο Εργασίας saved as temporary/default rows: ${orarioValidation.reason}`
                );
            }
        } else {
            // ❌ Δεν υπάρχει καν έγκυρο διάστημα ημερομηνιών για να δημιουργηθούν rows.
            console.warn(
                `⚠️ Ωράριο Εργασίας date range validation failed: ${orarioDateRangeValidation.reason}`
            );
            console.warn('Debug info:', {
                apoDate: formData.hmeromhnia_allaghs_orarioy_apo,
                eosDate: formData.hmeromhnia_allaghs_orarioy_eos,
                hmeres: formData.hmeres_ergasias_ebdomadas,
                ores: formData.ores_ergasias_ebdomadas
            });
        }

        try {
            // ✅ Get company data for email
            let company = req.session?.companyData || null;
            let ypokatasthmata = null;

            if (!company && sessionCompanyInUse) {
                try {
                    company = await CompaniesModel.findById(sessionCompanyInUse).lean();
                } catch (error) {
                    console.error('❌ [BACKEND] Error fetching company:', error.message);
                    company = null;
                }
            }

            // ✅ Extract company contact info
            const companyTeam = company?.team || null;
            const companyEmail = company?.email || null;
            const companyPhone = company?.thlefono || null;
            const companyName = company
                ? `${company.eponymia || ''} ${company.firstname || ''}`.trim()
                : null;

            // ✅ Determine company type (ΕΤΑΙΡΕΙΑ vs ΕΠΙΧΕΙΡΗΣΗ)
            let companyType = 'ΕΠΙΧΕΙΡΗΣΗ'; // Default
            if (company && company.eponymia) {
                const firstname = (company.firstname || '').trim();
                if (!firstname || firstname === '') {
                    companyType = 'ΕΤΑΙΡΕΙΑ'; // Εταιρεία (no firstname)
                } else {
                    companyType = 'ΕΠΙΧΕΙΡΗΣΗ'; // Ατομική επιχείρηση (has firstname)
                }
            }

            // ✅ Get ypokatasthmata data
            try {
                ypokatasthmata = await YpokatasthmataModel.findOne({
                    companykod_object: sessionCompanyInUse,
                    kodikos: savedErgazomenos.ypokatasthma
                }).lean();

                if (!ypokatasthmata) {
                    console.warn(
                        '⚠️  [BACKEND] No ypokatasthmata found for:',
                        savedErgazomenos.ypokatasthma
                    );
                }
            } catch (error) {
                console.error('❌ [BACKEND] Error fetching ypokatasthmata:', error.message);
                ypokatasthmata = null;
            }

            // =====================================================================
            // ✅ CONDITIONAL E3 XML GENERATION
            // =====================================================================

            let e3XmlData = null;

            // ✅ DEBUG: Log received data BEFORE if statement
            logger.debug('E3 Generation block reached', {
                module: 'E3-XML-DEBUG',
                filesToUpdate: filesToUpdate,
                e3_flag: filesToUpdate?.e3_anaggelia_proslhpshs,
                e3_flag_type: typeof filesToUpdate?.e3_anaggelia_proslhpshs,
                e3_flag_strict_check: filesToUpdate?.e3_anaggelia_proslhpshs === true
            });

            if (filesToUpdate?.e3_anaggelia_proslhpshs === true) {
                logger.info('E3 XML generation requested', {
                    module: 'E3-XML',
                    employee_kod: savedErgazomenos.kodikos,
                    employee_afm: savedErgazomenos.afm,
                    company: company?.eponymia || 'N/A'
                });

                try {
                    const { generateE3XML } = require('../../utils/xmlGenerators/e3N_v1Generator');

                    // ✅ Generate XML (returns object with xml + storage info)
                    const xmlResult = await generateE3XML(
                        savedErgazomenos,
                        company,
                        ypokatasthmata
                    );

                    logger.info('E3 XML generated successfully', {
                        module: 'E3-XML',
                        s3_key: xmlResult.s3Key,
                        filename: xmlResult.filename,
                        s3_url: xmlResult.s3Url
                    });

                    // // ✅ Save S3 key to employee record (if saved successfully)
                    // if (xmlResult.s3Key) {
                    //     savedErgazomenos.e3_xml_path = xmlResult.s3Key;
                    //     await savedErgazomenos.save();
                    //     console.log('✅ [E3-XML] Path saved to employee record');
                    // }

                    // ✅ Generate presigned download URL (10 min expiration)
                    if (xmlResult.s3Key) {
                        // ✅ Helper once (used in both try/catch)
                        const toRelativeUploadsPath = (p) => {
                            if (!p) return null;

                            // URL → pathname
                            if (p.startsWith('http://') || p.startsWith('https://')) {
                                p = new URL(p).pathname;
                            }

                            // file:/// → filesystem
                            if (p.startsWith('file:///')) {
                                p = p.replace('file:///', '/');
                            }

                            // normalize slashes
                            p = p.replace(/\\/g, '/');

                            // keep only "uploads/..."
                            const idx = p.indexOf('/uploads/');
                            if (idx !== -1) return p.slice(idx + 1); // -> "uploads/..."
                            if (p.startsWith('/uploads/')) return p.slice(1);
                            if (p.startsWith('uploads/')) return p;

                            return null;
                        };

                        const relativePath = toRelativeUploadsPath(xmlResult.s3Url);

                        try {
                            const downloadUrl = await generatePresignedUrl(xmlResult.s3Key, 600);

                            e3XmlData = {
                                success: true,
                                s3Key: xmlResult.s3Key,
                                downloadUrl,
                                filename: xmlResult.filename,
                                relativePath
                            };

                            logger.info('[E3PATH] generated', {
                                filename: e3XmlData.filename,
                                relativePath: e3XmlData.relativePath
                            });
                        } catch (urlError) {
                            e3XmlData = {
                                success: true,
                                s3Key: xmlResult.s3Key,
                                downloadUrl: null,
                                filename: xmlResult.filename,
                                relativePath,
                                urlError: urlError.message
                            };

                            logger.warn('[E3PATH] generated WITHOUT presigned URL', {
                                filename: e3XmlData.filename,
                                relativePath: e3XmlData.relativePath,
                                urlError: urlError.message
                            });
                        }
                    } else {
                        logger.warn('[E3PATH] xml generated but NOT saved', {
                            saveError: xmlResult.saveError
                        });

                        e3XmlData = {
                            success: false,
                            error: xmlResult.saveError || 'XML not saved'
                        };
                    }
                } catch (e3Error) {
                    logger.error('E3 XML generation failed', {
                        module: 'E3-XML',
                        error: e3Error.message,
                        stack: e3Error.stack
                    });

                    e3XmlData = {
                        success: false,
                        error: e3Error.message
                    };
                }
            } else {
                logger.info('E3 XML generation skipped (checkbox not checked)', {
                    module: 'E3-XML',
                    checkbox_value: filesToUpdate?.e3_anaggelia_proslhpshs
                });
            }

            // =====================================================================
            // ✅ CONDITIONAL WTO XML GENERATION
            // =====================================================================
            // =====================================================================
            // ✅ 4) GENERATE WTO XML (if schedules enabled AND isPermanent)
            // =====================================================================

            let wtoXmlData = { success: false };
            let maXmlData = null;

            // ✅ CRITICAL: Only generate WTO XML if:
            //    1. WTO is selected
            //    2. isPermanent is TRUE
            //    3. It is NOT a REST WTOWeek submission (REST builds JSON directly)
            const isWTOWeekRestSubmit =
                (filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias === true ||
                    filesToUpdate?.schedules === true) &&
                filesToUpdate?.isPermanent === true &&
                filesToUpdate?.erganiUploadMethod === 'rest';

            if (
                (filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias === true ||
                    filesToUpdate?.schedules === true) &&
                filesToUpdate?.isPermanent === true &&
                !isWTOWeekRestSubmit
            ) {
                try {
                    logger.info('WTO XML generation requested (Οριστική)', {
                        module: 'WTO-XML',
                        employee_kod: newErgazomenos.kodikos_ergazomenoy,
                        employee_afm: newErgazomenos.afm,
                        company: companyData?.eponymia || 'N/A',
                        isPermanent: true
                    });

                    const { generateWtoXML } = require('../../utils/xmlGenerators/wtoGenerator');

                    wtoXmlData = await generateWtoXML(
                        newErgazomenos._id,
                        newErgazomenos,
                        companyData,
                        ypokatasthmataData
                    );

                    if (wtoXmlData.success) {
                        logger.info('WTO XML generated successfully', {
                            module: 'WTO-XML',
                            s3_key: wtoXmlData.s3Key,
                            filename: wtoXmlData.filename,
                            s3_url: wtoXmlData.s3Url
                        });

                        logger.info('[WTO-PATH] generated', {
                            filename: wtoXmlData.filename,
                            relativePath: wtoXmlData.relativePath
                        });
                    }
                } catch (wtoError) {
                    logger.error('WTO XML generation failed', {
                        module: 'WTO-XML',
                        error: wtoError.message
                    });
                }
            } else {
                logger.info('WTO XML generation skipped (checkbox not checked)', {
                    module: 'WTO-XML',
                    checkbox_value:
                        filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias ??
                        filesToUpdate?.schedules,
                    isRestSubmit: isWTOWeekRestSubmit
                });
            }

            // =====================================================================
            // ✅ FINAL RESPONSE (with E3 data if generated)
            // =====================================================================

            return res.status(persistenceTarget.action === 'CREATE_NEW' ? 201 : 200).json({
                success: true,
                persistenceAction: persistenceTarget.action === 'CREATE_NEW' ? 'created' : 'corrected',
                message: persistenceTarget.action === 'CREATE_NEW'
                    ? 'Εργαζόμενος δημιουργήθηκε επιτυχώς'
                    : 'Τα στοιχεία του ήδη καταχωρημένου εργαζομένου διορθώθηκαν επιτυχώς',
                data: {
                    _id: savedErgazomenos._id,
                    kodikos: savedErgazomenos.kodikos,
                    eponymo: savedErgazomenos.eponymo,
                    onoma: savedErgazomenos.onoma,
                    email: savedErgazomenos.email,
                    fylo: savedErgazomenos.fylo,
                    yphkoothta: savedErgazomenos.yphkoothta,
                    arxeio_apodoxhs_oron_atomikhs_symbashs_path:
                        savedErgazomenos.arxeio_apodoxhs_oron_atomikhs_symbashs_path,
                    arxeio_apodoxhs_oysiodon_oron_path:
                        savedErgazomenos.arxeio_apodoxhs_oysiodon_oron_path,
                    bibliario_anhlikoy_path: savedErgazomenos.bibliario_anhlikoy_path,
                    arxeio_symbashs_daneismoy_path: savedErgazomenos.arxeio_symbashs_daneismoy_path,
                    arxeio_nomimopoihtikon_eggrafon_path:
                        savedErgazomenos.arxeio_nomimopoihtikon_eggrafon_path
                    // e3_xml_path: savedErgazomenos.e3_xml_path,
                    // wto_xml_path: savedErgazomenos.wto_xml_path
                },
                pdfResults: pdfResults,
                contractPdf: contractPdfData,
                e3XmlData: e3XmlData,
                wtoXmlData: wtoXmlData,
                maXmlData: maXmlData,
                companyEmail: companyEmail,
                companyPhone: companyPhone,
                companyName: companyName,
                companyType: companyType,
                redirectUrl: '/ergazomenoi/ergazomenoi',
                waitingForPdfConfirmation: true
            });
        } catch (error) {
            console.log('Σφάλμα κατά τη δημιουργία απάντησης:', error);
            return res.status(500).json({
                success: false,
                errorMessage: 'Σφάλμα κατά την ολοκλήρωση'
            });
        }
    };

    // ======================================================================
    // ✅ UPLOAD E3 TO ERGANH - PROD SAFE (S3) + DEV SAFE (LOCAL)
    // Uses Playwright uploader that requires a local file path.
    // ======================================================================
    static uploadE3ToErganh = async (req, res) => {
        const sessionCompanyInUse = req.session?.companyInUse;
        const sessionUserId = req.session?.userId;

        const { ergazomenosId, s3Url, isPermanent, processCode } = req.body || {};

        // ✅ FIX: χωρίς "(default)" στο log
        console.log('[ERGANH-E3] Upload options:', {
            ergazomenosId,
            s3Url: s3Url?.substring(0, 80),
            isPermanent: isPermanent === true,
            processCode: processCode || 'e3_anaggelia_proslhpshs',
            resolvedNote: !processCode ? '(using default)' : '(from request)'
        });

        const key = `${sessionCompanyInUse || 'NO_COMPANY'}:${ergazomenosId || 'NO_EMP'}:E3`;

        const { emitToUser } = require('../../socket');

        function emitErganhStep(userId, step, message) {
            const totalSteps = 4;
            const percentByStep = { 1: 0, 2: 30, 3: 60, 4: 90 };
            const percent = percentByStep[step] ?? 0;
            if (!userId) return;
            emitToUser(userId, 'erganh:progress', { percent, message, step, totalSteps });
        }

        let localXmlPath = s3Url;
        let tempDownloaded = false;
        let xmlPrepared = false;

        try {
            // ------------------------------------------------------------------
            // ✅ 0) Basic validation
            // ------------------------------------------------------------------
            if (!ergazomenosId || !s3Url) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν στοιχεία αιτήματος.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν στοιχεία αιτήματος (εργαζόμενος / αρχείο).',
                    errorDetails: 'Missing ergazomenosId or s3Url',
                    messages: []
                });
            }

            if (!sessionCompanyInUse) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Δεν έχει οριστεί εταιρεία στη συνεδρία.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Δεν έχει οριστεί εταιρεία στη συνεδρία (companyInUse).',
                    errorDetails: 'Missing session.companyInUse',
                    messages: []
                });
            }

            emitErganhStep(sessionUserId, 1, 'Είσοδος στο ΕΡΓΑΝΗ ΙΙ');

            // ------------------------------------------------------------------
            // ✅ 0.1) Cooldown
            // ------------------------------------------------------------------
            const now = Date.now();
            const last = erganiLastStart.get(key) || 0;
            const left = ERGANI_COOLDOWN_MS - (now - last);

            if (left > 0) {
                const secondsLeft = Math.ceil(left / 1000);
                console.log(
                    `[Ε3 COOLDOWN] User ${sessionUserId}, Key: ${key}, ${secondsLeft}s remaining`
                );
                emitToUser(sessionUserId, 'erganh:error', {
                    message: `Cooldown ενεργό. Περιμένετε ${secondsLeft} δευτερόλεπτα.`,
                    cooldownMs: left,
                    cooldownSeconds: secondsLeft
                });
                return res.status(200).json({
                    success: false,
                    userMessage: `⏳ Πολύ γρήγορη ενέργεια. Περιμένετε ${secondsLeft} δευτερόλεπτα και ξαναπροσπαθήστε.`,
                    errorDetails: `Cooldown: ${secondsLeft}s / ${Math.ceil(ERGANI_COOLDOWN_MS / 1000)}s total`,
                    cooldownMs: left,
                    cooldownSeconds: secondsLeft,
                    messages: []
                });
            }

            // ------------------------------------------------------------------
            // ✅ 0.2) Concurrent lock
            // ------------------------------------------------------------------
            if (erganiInflight.has(key)) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Υπάρχει ήδη υποβολή σε εξέλιξη.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Υπάρχει ήδη υποβολή σε εξέλιξη για αυτόν τον εργαζόμενο.',
                    errorDetails: 'ERGANH upload inflight (server-side lock)',
                    messages: []
                });
            }

            erganiInflight.set(key, true);
            erganiLastStart.set(key, now);

            // ------------------------------------------------------------------
            // ✅ 1) Resolve local XML path (DEV vs PROD)
            // ------------------------------------------------------------------
            const prepMsg =
                typeof s3Url === 'string' && isS3Url(s3Url)
                    ? 'Προετοιμασία Αποστολής (λήψη XML από S3)'
                    : 'Προετοιμασία Αποστολής';

            emitErganhStep(sessionUserId, 2, prepMsg);

            ({ localXmlPath, tempDownloaded } = await resolveXmlUploadReference(
                s3Url, sessionCompanyInUse, {
                    downloadS3UriToTempFile,
                    bucket: S3_BUCKET_NAME,
                    useLocalStorage: process.env.USE_LOCAL_STORAGE === 'true' || process.env.NODE_ENV !== 'production'
                }
            ));

            console.log('[ERGANH-E3] Resolved localXmlPath:', localXmlPath);

            // ------------------------------------------------------------------
            // ✅ 2) Ensure file exists + non-empty
            // ------------------------------------------------------------------
            const exists = await fs.pathExists(localXmlPath);
            if (!exists) {
                logger.warn('[ERGANH-UPLOAD] XML disappeared before upload', { localXmlPath });
                const failure = xmlReferenceFailure({ code: 'XML_REFERENCE_NOT_FOUND' });
                emitToUser(sessionUserId, 'erganh:error', { message: failure.userMessage });
                return res.status(200).json(failure);
            }

            const stats = await fs.stat(localXmlPath);
            if (!stats.size) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Το XML αρχείο είναι κενό.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Το XML αρχείο είναι κενό.',
                    errorDetails: `XML file is empty: ${localXmlPath}`,
                    messages: []
                });
            }

            logger.info('[ERGANH-UPLOAD] Local XML ready', { localXmlPath, size: stats.size });
            xmlPrepared = true;

            // ------------------------------------------------------------------
            // ✅ 3) Load ERGANH credentials
            // ------------------------------------------------------------------
            const passwordsData = await PasswordsModel.findOne({
                companykod_object: sessionCompanyInUse,
                kodikos: '0002'
            }).lean();

            const erganhUsername = passwordsData?.username;
            const erganhPassword = passwordsData?.password;

            if (!erganhUsername || !erganhPassword) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ για την εταιρεία.',
                    errorDetails: 'Missing ERGANH credentials (PasswordsModel kodikos=0002)',
                    messages: []
                });
            }

            emitErganhStep(sessionUserId, 3, 'Επιλογή XML αρχείου');

            // ------------------------------------------------------------------
            // ✅ 4) Run uploader
            // ------------------------------------------------------------------
            const { uploadE3ToErganh } = require('../../utils/erganh/e3Uploader');

            emitErganhStep(sessionUserId, 4, 'Αποστολή');

            const uploadResult = await uploadE3ToErganh(
                sessionCompanyInUse,
                localXmlPath,
                sessionUserId,
                { username: erganhUsername, password: erganhPassword },
                {
                    isPermanent: isPermanent === true,
                    processCode: processCode || 'e3_anaggelia_proslhpshs' // → '213'
                }
            );

            // ------------------------------------------------------------------
            // ✅ 5) Return result
            // ------------------------------------------------------------------
            emitToUser(sessionUserId, 'erganh:done', { message: 'Ολοκληρώθηκε' });

            return res.status(200).json({
                success: !!uploadResult?.success,
                protocol: uploadResult?.protocol || null,
                screenshot: uploadResult?.screenshot || null,
                userMessage:
                    uploadResult?.userMessage ||
                    (uploadResult?.success
                        ? 'Η υποβολή ολοκληρώθηκε. (Προσωρινή Αποθήκευση.)'
                        : 'Η υποβολή απέτυχε.'),
                errorDetails: uploadResult?.errorDetails || uploadResult?.error || '',
                messages: uploadResult?.messages || []
            });
        } catch (error) {
            const referenceFailure = !xmlPrepared && xmlReferenceFailure(error);
            if (referenceFailure) {
                logger.warn('[ERGANH-UPLOAD] XML preparation stopped', { code: error.code || error.name });
                emitToUser(sessionUserId, 'erganh:error', { message: referenceFailure.userMessage });
                return res.status(200).json(referenceFailure);
            }
            logger.error('[ERGANH-UPLOAD] Blocking endpoint failed', {
                error: error.message,
                stack: error.stack
            });
            emitToUser(sessionUserId, 'erganh:error', {
                message: 'Αποτυχία υποβολής στο ΕΡΓΑΝΗ'
            });
            return res.status(500).json({
                success: false,
                userMessage: 'Failed to upload to ERGANH',
                errorDetails: error.message,
                messages: []
            });
        } finally {
            if (tempDownloaded && localXmlPath) {
                fs.remove(localXmlPath).catch(() => {});
            }
            erganiInflight.delete(key);
        }
    };

    // ======================================================================
    // ✅ UPLOAD MA TO ERGANH
    // ======================================================================
    static uploadMAToErganh = async (req, res) => {
        const sessionCompanyInUse = req.session?.companyInUse;
        const sessionUserId = req.session?.userId;

        const { ergazomenosId, s3Url, isPermanent, processCode } = req.body || {};

        // ✅ FIX: χωρίς "(default)" στο log
        console.log('[ERGANH-MA] Upload options:', {
            ergazomenosId,
            s3Url: s3Url?.substring(0, 80),
            isPermanent: isPermanent === true,
            processCode: processCode || 'e3_metaboles_ergasiakhs_sxeshs',
            resolvedNote: !processCode ? '(using default)' : '(from request)'
        });

        const key = `${sessionCompanyInUse || 'NO_COMPANY'}:${ergazomenosId || 'NO_EMP'}:MA`;

        const { emitToUser } = require('../../socket');

        function emitErganhStep(userId, step, message) {
            const totalSteps = 4;
            const percentByStep = { 1: 0, 2: 30, 3: 60, 4: 90 };
            const percent = percentByStep[step] ?? 0;
            if (!userId) return;
            emitToUser(userId, 'erganh:progress', { percent, message, step, totalSteps });
        }

        let localXmlPath = s3Url;
        let tempDownloaded = false;

        try {
            // ------------------------------------------------------------------
            // ✅ 0) Basic validation
            // ------------------------------------------------------------------
            if (!ergazomenosId || !s3Url) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν στοιχεία αιτήματος (MA).'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν στοιχεία αιτήματος (εργαζόμενος / αρχείο MA).',
                    errorDetails: 'Missing ergazomenosId or s3Url',
                    messages: []
                });
            }

            if (!sessionCompanyInUse) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Δεν έχει οριστεί εταιρεία στη συνεδρία.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Δεν έχει οριστεί εταιρεία στη συνεδρία (companyInUse).',
                    errorDetails: 'Missing session.companyInUse',
                    messages: []
                });
            }

            emitErganhStep(sessionUserId, 1, 'Είσοδος στο ΕΡΓΑΝΗ ΙΙ (MA)');

            // ------------------------------------------------------------------
            // ✅ 0.1) Cooldown
            // ------------------------------------------------------------------
            const now = Date.now();
            const last = erganiLastStart.get(key) || 0;
            const left = ERGANI_COOLDOWN_MS - (now - last);

            if (left > 0) {
                const secondsLeft = Math.ceil(left / 1000);
                emitToUser(sessionUserId, 'erganh:error', {
                    message: `Cooldown ενεργό. Περιμένετε ${secondsLeft} δευτερόλεπτα.`,
                    cooldownMs: left,
                    cooldownSeconds: secondsLeft
                });
                return res.status(200).json({
                    success: false,
                    userMessage: `⏳ Πολύ γρήγορη ενέργεια. Περιμένετε ${secondsLeft} δευτερόλεπτα.`,
                    errorDetails: `Cooldown: ${secondsLeft}s`,
                    cooldownMs: left,
                    cooldownSeconds: secondsLeft,
                    messages: []
                });
            }

            // ------------------------------------------------------------------
            // ✅ 0.2) Concurrent lock
            // ------------------------------------------------------------------
            if (erganiInflight.has(key)) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Υπάρχει ήδη υποβολή MA σε εξέλιξη.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Υπάρχει ήδη υποβολή MA σε εξέλιξη για αυτόν τον εργαζόμενο.',
                    errorDetails: 'MA upload inflight (server-side lock)',
                    messages: []
                });
            }

            erganiInflight.set(key, true);
            erganiLastStart.set(key, now);

            // ------------------------------------------------------------------
            // ✅ 1) Resolve local XML path (DEV vs PROD)
            // ------------------------------------------------------------------
            const prepMsg =
                typeof s3Url === 'string' && isS3Url(s3Url)
                    ? 'Προετοιμασία Αποστολής MA (λήψη XML από S3)'
                    : 'Προετοιμασία Αποστολής MA';

            emitErganhStep(sessionUserId, 2, prepMsg);

            if (typeof s3Url === 'string' && isS3Url(s3Url)) {
                logger.info('[MA-UPLOAD] S3 download start', { s3Url });
                localXmlPath = await downloadS3UriToTempFile(s3Url, sessionCompanyInUse);
                tempDownloaded = true;
                logger.info('[MA-UPLOAD] S3 download ok', { localXmlPath });
            } else {
                // ✅ FIX: Ίδια λογική με uploadE3ToErganh
                const cwd = process.cwd();

                // Βήμα 1: file:/// protocol → absolute path
                if (localXmlPath.startsWith('file:///')) {
                    localXmlPath = localXmlPath.replace('file:///', '/');
                }

                // Βήμα 2: /uploads/... ή uploads/... → prepend cwd
                if (localXmlPath.startsWith('/uploads/') || localXmlPath.startsWith('uploads/')) {
                    const cleaned = localXmlPath.replace(/^\//, '');
                    localXmlPath = path.join(cwd, cleaned);
                } else if (!path.isAbsolute(localXmlPath)) {
                    localXmlPath = path.join(cwd, localXmlPath);
                }

                localXmlPath = path.resolve(path.normalize(localXmlPath));
            }

            console.log('[ERGANH-MA] Resolved localXmlPath:', localXmlPath);

            // ------------------------------------------------------------------
            // ✅ 2) Ensure file exists + non-empty
            // ------------------------------------------------------------------
            const exists = await fs.pathExists(localXmlPath);
            if (!exists) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Δεν βρέθηκε το MA XML αρχείο.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: `Δεν βρέθηκε το MA XML αρχείο: ${path.basename(localXmlPath)}`,
                    errorDetails: `MA XML file not found: ${localXmlPath}`,
                    messages: []
                });
            }

            const stats = await fs.stat(localXmlPath);
            if (!stats.size) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Το MA XML αρχείο είναι κενό.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Το MA XML αρχείο είναι κενό.',
                    errorDetails: `MA XML file is empty: ${localXmlPath}`,
                    messages: []
                });
            }

            logger.info('[MA-UPLOAD] Local XML ready', { localXmlPath, size: stats.size });

            // ------------------------------------------------------------------
            // ✅ 3) Load ERGANH credentials
            // ------------------------------------------------------------------
            const passwordsData = await PasswordsModel.findOne({
                companykod_object: sessionCompanyInUse,
                kodikos: '0002'
            }).lean();

            const erganhUsername = passwordsData?.username;
            const erganhPassword = passwordsData?.password;

            if (!erganhUsername || !erganhPassword) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ για την εταιρεία.',
                    errorDetails: 'Missing ERGANH credentials (PasswordsModel kodikos=0002)',
                    messages: []
                });
            }

            emitErganhStep(sessionUserId, 3, 'Επιλογή MA XML αρχείου');

            // ------------------------------------------------------------------
            // ✅ 4) Run uploader με processCode για MA
            // ------------------------------------------------------------------
            const { uploadE3ToErganh } = require('../../utils/erganh/e3Uploader');

            emitErganhStep(sessionUserId, 4, 'Αποστολή MA');

            const uploadResult = await uploadE3ToErganh(
                sessionCompanyInUse,
                localXmlPath,
                sessionUserId,
                { username: erganhUsername, password: erganhPassword },
                {
                    isPermanent: isPermanent === true,
                    processCode: String(processCode || '230')
                }
            );

            // ------------------------------------------------------------------
            // ✅ 5) Return result
            // ------------------------------------------------------------------
            emitToUser(sessionUserId, 'erganh:done', { message: 'Ολοκληρώθηκε MA' });

            return res.status(200).json({
                success: !!uploadResult?.success,
                protocol: uploadResult?.protocol || null,
                screenshot: uploadResult?.screenshot || null,
                userMessage:
                    uploadResult?.userMessage ||
                    (uploadResult?.success
                        ? 'Η υποβολή MA ολοκληρώθηκε. (Προσωρινή Αποθήκευση.)'
                        : 'Η υποβολή MA απέτυχε.'),
                errorDetails: uploadResult?.errorDetails || uploadResult?.error || '',
                messages: uploadResult?.messages || []
            });
        } catch (error) {
            logger.error('[MA-UPLOAD] Blocking endpoint failed', {
                error: error.message,
                stack: error.stack
            });
            emitToUser(sessionUserId, 'erganh:error', {
                message: 'Αποτυχία υποβολής MA στο ΕΡΓΑΝΗ'
            });
            return res.status(500).json({
                success: false,
                userMessage: 'Failed to upload MA to ERGANH',
                errorDetails: error.message,
                messages: []
            });
        } finally {
            if (tempDownloaded && localXmlPath) {
                fs.remove(localXmlPath).catch(() => {});
            }
            erganiInflight.delete(key);
        }
    };

    static uploadWtoToErganh = async (req, res) => {
        const sessionCompanyInUse = req.session?.companyInUse;
        const sessionUserId = req.session?.userId;

        const { ergazomenosId, s3Url } = req.body || {};

        // ✅ Σταθερό key για lock/cooldown
        const key = `${sessionCompanyInUse || 'NO_COMPANY'}:${ergazomenosId || 'NO_EMP'}:WTO`;

        // ✅ Socket emitter (rooms: user_<userId>)
        const { emitToUser } = require('../../socket');

        function emitErganhStep(userId, step, message) {
            const totalSteps = 4;
            const percentByStep = { 1: 0, 2: 30, 3: 60, 4: 90 };
            const percent = percentByStep[step] ?? 0;

            if (!userId) return;

            emitToUser(userId, 'erganh:progress', {
                percent,
                message,
                step,
                totalSteps
            });
        }

        let localXmlPath = s3Url;
        let tempDownloaded = false;

        try {
            // ------------------------------------------------------------------
            // ✅ 0) Basic validation
            // ------------------------------------------------------------------
            if (!ergazomenosId || !s3Url) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν στοιχεία αιτήματος (WTO).'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν στοιχεία αιτήματος (εργαζόμενος / αρχείο WTO).',
                    errorDetails: 'Missing ergazomenosId or s3Url',
                    messages: []
                });
            }

            if (!sessionCompanyInUse) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Δεν έχει οριστεί εταιρεία στη συνεδρία.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Δεν έχει οριστεί εταιρεία στη συνεδρία (companyInUse).',
                    errorDetails: 'Missing session.companyInUse',
                    messages: []
                });
            }

            // ✅ Step 1: login entry (user sees loader immediately)
            emitErganhStep(sessionUserId, 1, 'Είσοδος στο ΕΡΓΑΝΗ ΙΙ (WTO)');

            // ------------------------------------------------------------------
            // ✅ 0.1) Cooldown
            // ------------------------------------------------------------------
            const now = Date.now();
            const last = erganiLastStart.get(key) || 0;
            const left = ERGANI_COOLDOWN_MS - (now - last);

            if (left > 0) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Πολύ σύντομα επαναλαμβανόμενο αίτημα (cooldown WTO).'
                });
                return res.status(200).json({
                    success: false,
                    userMessage:
                        'Έγινε ήδη προσπάθεια πολύ πρόσφατα. Περιμένετε λίγο και ξαναδοκιμάστε.',
                    errorDetails: `Cooldown active (${Math.ceil(left / 1000)}s left)`,
                    messages: []
                });
            }

            // ------------------------------------------------------------------
            // ✅ 0.2) Concurrent lock
            // ------------------------------------------------------------------
            if (erganiInflight.has(key)) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Υπάρχει ήδη υποβολή WTO σε εξέλιξη.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Υπάρχει ήδη υποβολή WTO σε εξέλιξη για αυτόν τον εργαζόμενο.',
                    errorDetails: 'WTO upload inflight (server-side lock)',
                    messages: []
                });
            }

            // ✅ lock + start cooldown timer
            erganiInflight.set(key, true);
            erganiLastStart.set(key, now);

            // ------------------------------------------------------------------
            // ✅ 1) Resolve local XML path (DEV vs PROD)
            // ------------------------------------------------------------------
            const prepMsg =
                typeof s3Url === 'string' && isS3Url(s3Url)
                    ? 'Προετοιμασία Αποστολής WTO (λήψη XML από S3)'
                    : 'Προετοιμασία Αποστολής WTO';

            emitErganhStep(sessionUserId, 2, prepMsg);

            if (typeof s3Url === 'string' && isS3Url(s3Url)) {
                logger.info('[WTO-UPLOAD] S3 download start', { s3Url });

                localXmlPath = await downloadS3UriToTempFile(s3Url, sessionCompanyInUse);
                tempDownloaded = true;

                logger.info('[WTO-UPLOAD] S3 download ok', { localXmlPath });
            } else {
                const cwd = process.cwd();

                if (
                    !path.isAbsolute(localXmlPath) &&
                    !localXmlPath.startsWith('file:///') &&
                    !localXmlPath.startsWith('http')
                ) {
                    localXmlPath = path.join(cwd, localXmlPath.replace(/^\//, ''));
                }

                if (localXmlPath.startsWith('file:///')) {
                    localXmlPath = localXmlPath.replace('file:///', '/');
                }

                localXmlPath = path.resolve(path.normalize(localXmlPath));
            }

            // ------------------------------------------------------------------
            // ✅ 2) Ensure file exists + non-empty
            // ------------------------------------------------------------------
            const exists = await fs.pathExists(localXmlPath);
            if (!exists) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Δεν βρέθηκε το WTO XML αρχείο.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: `Δεν βρέθηκε το WTO XML αρχείο: ${path.basename(localXmlPath)}`,
                    errorDetails: `WTO XML file not found: ${localXmlPath}`,
                    messages: []
                });
            }

            const stats = await fs.stat(localXmlPath);
            if (!stats.size) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Το WTO XML αρχείο είναι κενό.'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Το WTO XML αρχείο είναι κενό.',
                    errorDetails: `WTO XML file is empty: ${localXmlPath}`,
                    messages: []
                });
            }

            logger.info('[WTO-UPLOAD] Local XML ready', { localXmlPath, size: stats.size });

            // ------------------------------------------------------------------
            // ✅ 3) Load ERGANH credentials
            // ------------------------------------------------------------------
            const passwordsData = await PasswordsModel.findOne({
                companykod_object: sessionCompanyInUse,
                kodikos: '0002'
            }).lean();

            const erganhUsername = passwordsData?.username;
            const erganhPassword = passwordsData?.password;

            if (!erganhUsername || !erganhPassword) {
                emitToUser(sessionUserId, 'erganh:error', {
                    message: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ (WTO).'
                });
                return res.status(200).json({
                    success: false,
                    userMessage: 'Λείπουν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ για την εταιρεία.',
                    errorDetails: 'Missing ERGANH credentials (PasswordsModel kodikos=0002)',
                    messages: []
                });
            }

            // ✅ Step 3: selecting file
            emitErganhStep(sessionUserId, 3, 'Επιλογή WTO XML αρχείου');

            // ------------------------------------------------------------------
            // ✅ 4) Run WTO uploader (BLOCKING)
            // ------------------------------------------------------------------
            const { uploadWtoToErganh } = require('../../utils/erganh/wtoUploader');

            // ✅ Step 4: sending/uploading
            emitErganhStep(sessionUserId, 4, 'Αποστολή WTO');

            const { processCode } = req.body || {};

            const uploadResult = await uploadWtoToErganh(
                sessionCompanyInUse,
                localXmlPath,
                sessionUserId,
                { username: erganhUsername, password: erganhPassword },
                {
                    processCode: processCode || 'wto_pshfiakh_organosh_xronoy_ergasias' // → '182'
                }
            );

            // ------------------------------------------------------------------
            // ✅ 5) Save protocol OR errors to DB
            // ------------------------------------------------------------------
            // ------------------------------------------------------------------
            // ✅ 5) DB Save skipped (Temporary storage in ERGANH only)
            // ------------------------------------------------------------------
            // ℹ️ ERGANH stores in "Προσωρινή" state, no need to save protocol yet
            // Can be enabled later if needed
            // ------------------------------------------------------------------
            // ✅ 6) Return result to frontend
            // ------------------------------------------------------------------
            emitToUser(sessionUserId, 'erganh:done', { message: 'Ολοκληρώθηκε WTO' });

            return res.status(200).json({
                success: !!uploadResult?.success,
                protocol: uploadResult?.protocol || null,
                screenshot: uploadResult?.screenshot || null,
                userMessage:
                    uploadResult?.userMessage ||
                    (uploadResult?.success
                        ? 'Η υποβολή WTO ολοκληρώθηκε. (Προσωρινή Αποθήκευση.)'
                        : 'Η υποβολή WTO απέτυχε.'),
                errorDetails: uploadResult?.errorDetails || uploadResult?.error || '',
                messages: uploadResult?.messages || []
            });
        } catch (error) {
            logger.error('[WTO-UPLOAD] Blocking endpoint failed', {
                error: error.message,
                stack: error.stack
            });

            emitToUser(sessionUserId, 'erganh:error', {
                message: 'Αποτυχία υποβολής WTO στο ΕΡΓΑΝΗ'
            });

            return res.status(500).json({
                success: false,
                userMessage: 'Failed to upload WTO to ERGANH',
                errorDetails: error.message,
                messages: []
            });
        } finally {
            // ✅ cleanup temp file (only if downloaded from S3)
            if (tempDownloaded && localXmlPath) {
                fs.remove(localXmlPath).catch(() => {});
            }

            // ✅ always unlock
            erganiInflight.delete(key);
        }
    };

    static uploadWtoTemporaryToErganh = async (req, res) => {
        const sessionCompanyInUse = req.session?.companyInUse;
        const sessionUserId = req.session?.userId;

        const { ergazomenosId } = req.body || {};
        try {
            console.log('[WTO-TEMP] Controller received:', {
                ergazomenosId,
                hasSession: !!req.session,
                userId: sessionUserId,
                companyInUse: sessionCompanyInUse
            });

            // =====================================================================
            // ✅ VALIDATION
            // =====================================================================
            if (!ergazomenosId) {
                console.error('[WTO-TEMP] Missing ergazomenosId');
                return res.status(400).json({
                    success: false,
                    userMessage: 'Λείπουν στοιχεία αιτήματος (WTO).',
                    errorDetails: 'ergazomenosId is required'
                });
            }

            if (!sessionUserId || !sessionCompanyInUse) {
                console.error('[WTO-TEMP] Missing session data');
                return res.status(401).json({
                    success: false,
                    userMessage: 'Η συνεδρία έχει λήξει. Παρακαλώ συνδεθείτε ξανά.',
                    errorDetails: 'Session expired'
                });
            }

            // =====================================================================
            // ✅ FETCH EMPLOYEE DATA FROM DATABASE
            // =====================================================================
            const ergazomenos = await ErgazomenoiModel.findById(ergazomenosId).lean();

            if (!ergazomenos) {
                console.error('[WTO-TEMP] Employee not found:', ergazomenosId);
                return res.status(404).json({
                    success: false,
                    userMessage: 'Δεν βρέθηκε ο εργαζόμενος.',
                    errorDetails: `Employee ${ergazomenosId} not found`
                });
            }

            console.log('[WTO-TEMP] Employee found:', {
                afm: ergazomenos.afm,
                eponymo: ergazomenos.eponymo,
                onoma: ergazomenos.onoma,
                ypokatasthma: ergazomenos.ypokatasthma
            });

            // =====================================================================
            // ✅ PREPARE EMPLOYEE DATA FOR WTO FORM (COMPLETE VERSION)
            // =====================================================================
            const ergazomenosData = {
                // ✅ Database query fields
                team: ergazomenos.team,
                company_kod: ergazomenos.company_kod,
                kodikos: ergazomenos.kodikos,

                // ✅ Date range
                hmeromhnia_allaghs_orarioy_apo: ergazomenos.hmeromhnia_allaghs_orarioy_apo,
                hmeromhnia_allaghs_orarioy_eos: ergazomenos.hmeromhnia_allaghs_orarioy_eos,

                // ✅ Form fields
                ypokatasthma: ergazomenos.ypokatasthma || '0000',
                afm: ergazomenos.afm || '',
                eponymo: ergazomenos.eponymo || '',
                onoma: ergazomenos.onoma || ''
            };

            console.log('[WTO-TEMP] Prepared data (FULL):', ergazomenosData);

            // =====================================================================
            // ✅ GET ERGANH CREDENTIALS
            // =====================================================================
            const passwordsData = await PasswordsModel.findOne({
                companykod_object: sessionCompanyInUse,
                kodikos: '0002'
            }).lean();

            const erganhUsername = passwordsData?.username;
            const erganhPassword = passwordsData?.password;

            if (!erganhUsername || !erganhPassword) {
                console.error('[WTO-TEMP] Missing ERGANH credentials');
                return res.status(400).json({
                    success: false,
                    userMessage: 'Δεν βρέθηκαν τα στοιχεία σύνδεσης ΕΡΓΑΝΗ.',
                    errorDetails: 'ERGANH credentials not configured'
                });
            }

            console.log('[WTO-TEMP] ERGANH credentials found');

            // =====================================================================
            // ✅ CALL WTO TEMPORARY UPLOADER (NO XML PATH NEEDED!)
            // =====================================================================
            const { uploadWtoTemporary } = require('../../utils/erganh/wtoTemporaryUploader');

            console.log('[WTO-TEMP] Calling uploadWtoTemporary...');

            const uploadResult = await uploadWtoTemporary(
                sessionCompanyInUse,
                null, // ✅ NO XML PATH - manual form navigation
                ergazomenosData,
                sessionUserId,
                { username: erganhUsername, password: erganhPassword }
            );

            console.log('[WTO-TEMP] Upload result:', uploadResult);

            // =====================================================================
            // ✅ RETURN RESULT
            // =====================================================================
            if (uploadResult?.success) {
                return res.status(200).json({
                    success: true,
                    userMessage:
                        uploadResult.userMessage ||
                        'Η φόρμα WTO_weekly συμπληρώθηκε επιτυχώς. Ολοκλήρωσε την υποβολή στο παράθυρο του ΕΡΓΑΝΗ.',
                    protocol: uploadResult.protocol || null
                });
            } else {
                return res.status(500).json({
                    success: false,
                    userMessage:
                        uploadResult?.userMessage || 'Αποτυχία συμπλήρωσης φόρμας WTO_weekly.',
                    errorDetails:
                        uploadResult?.error || uploadResult?.errorDetails || 'Unknown error',
                    screenshot: uploadResult?.screenshot || null
                });
            }
        } catch (error) {
            console.error('[WTO-TEMP] Controller error:', error);

            return res.status(500).json({
                success: false,
                userMessage: 'Σφάλμα κατά την επεξεργασία του αιτήματος.',
                errorDetails: error.message
            });
        }
    };

    static getOrariaAnaErgazomeno = async (req, res) => {
        try {
            const {
                team,
                company_kod,
                kodikos,
                hmeromhnia_allaghs_orarioy_apo,
                hmeromhnia_allaghs_orarioy_eos
            } = req.body;

            // Μετατροπή των ημερομηνιών σε αντικείμενα τύπου Date για MongoDB
            const startDate = new Date(hmeromhnia_allaghs_orarioy_apo);
            const endDate = new Date(hmeromhnia_allaghs_orarioy_eos);

            // Χρήση aggregate pipeline για να φιλτράρουμε τα ωράρια και να κάνουμε group ή άλλες λειτουργίες
            const results = await ProdhlomenaOrariaModel.aggregate([
                {
                    $match: {
                        team: team,
                        company_kod: company_kod,
                        kodikos: kodikos,
                        hmeromhnia: mongoose.trusted({ $gte: startDate, $lte: endDate })
                    }
                },
                {
                    $sort: { hmeromhnia: 1 }
                }
                // {
                //   $group: {
                //     _id: '$kodikos',  // Μπορείς να αλλάξεις το grouping field ανάλογα με την ανάγκη σου
                //     totalHours: { $sum: '$hours' }, // Παράδειγμα ομαδοποίησης: Υπολογισμός συνολικών ωρών
                //     details: { $push: '$$ROOT' }  // Προσθήκη όλων των εγγραφών στο πεδίο "details"
                //   }
                // }
            ]);

            // Επιστροφή των αποτελεσμάτων στο frontend
            res.status(200).json(results);
        } catch (error) {
            console.error('Error fetching oraria with aggregation:', error);
            res.status(500).json({ message: 'Σφάλμα κατά την λήψη των ωραρίων με aggregate.' });
        }
    };

    static postErgazomenoiUpdate = async (req, res) => {
        const ergazomenoiId = req.params.ergazomenoiId;
        let saveMode;
        try { saveMode = SaveState.employeeSaveMode(req.body); }
        catch (error) { return SaveState.sendEmployeeSaveStateError(res, error); }
        const { formData = {}, filesToUpdate, rehireIntent = false, rehireDate = null } =
            req.body || {};
        if ((req.body?.historyPreflight === true || req.body?.historyDecision) &&
            (rehireIntent === true || saveMode !== 'final')) {
            return HistoryDeferral.sendError(res, HistoryDeferral.failure('UNSUPPORTED_LIFECYCLE',
                'Η επαναπρόσληψη ή η προσωρινή αποθήκευση χρειάζεται τη δική της ελεγχόμενη διαδικασία.'));
        }
        let resolutionConfirmation;
        try {
            validateApproval(req.body?.reconstruction, req.body);
            resolutionConfirmation = normalizeEmployeeHistoryResolutionConfirmation(
                req.body?.resolution);
        } catch (error) {
            if (sendReconstructionSaveError(res, error)) return;
            return profileError(res, error);
        }
        const aforaDaneismoErgazomenoy = formData.afora_daneismo_ergazomenoy === true;

        const omadaErgasias = req.session?.userTeam;
        const kodikosEtaireias = req.session?.companyInUse;

        const scopedAccess = await requireScopedEmployeeForUpdate({
            req,
            res,
            model: ErgazomenoiModel,
            objectId: mongoose.Types.ObjectId
        });
        if (!scopedAccess) return;
        if (rehireIntent === true && SaveState.isTemporaryEmployee(scopedAccess.employee)) {
            return SaveState.sendEmployeeSaveStateError(res, SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_MODE', 400));
        }
        const dailyRestValidation = validateEmployeeScheduleDailyRest(formData);
        if (!dailyRestValidation.valid) {
            return rejectEmployeeScheduleDailyRest(res, dailyRestValidation);
        }
        const sixthDayPremiumRate = parseSixthDayPremiumRate(
            formData.pososto_prosayxhshs_6hs_hmeras
        );
        if (sixthDayPremiumRate === null) {
            return res.status(400).json({
                success: false,
                reason: 'MISSING_OR_INVALID_SIXTH_DAY_PREMIUM_RATE',
                message: 'Η προσαύξηση 6ης ημέρας πρέπει να είναι μη αρνητικός αριθμός.'
            });
        }
        formData.pososto_prosayxhshs_6hs_hmeras = sixthDayPremiumRate;
        const correctiveWithholdingRate = parseCorrectivePayrollWithholdingRate(
            formData.corrective_payroll_withholding_rate_percent);
        if (correctiveWithholdingRate === null) return res.status(400).json({ success: false,
            reason: 'INVALID_CORRECTIVE_PAYROLL_WITHHOLDING_RATE',
            message: 'Το ποσοστό παρακράτησης διορθωτικής μισθοδοσίας πρέπει να είναι από 0 έως 100 με έως 2 δεκαδικά.' });
        formData.corrective_payroll_withholding_rate_percent = correctiveWithholdingRate;
        const { employeeScope, employeeCode: kodikosErgazomenoy } = scopedAccess;

        formData.team = omadaErgasias;
        formData.company_kod = kodikosEtaireias;
        formData.kodikosHidden = kodikosErgazomenoy;

        // =========================================================================
        // ✅ 2) FILTERED DATA ΕΡΓΑΖΟΜΕΝΟΥ
        // =========================================================================
        const filteredDataErgazomenoi = {
            eponymo: formData.eponymoHidden,
            onoma: formData.onomaHidden,
            afm: formData.afm_ergazomenoyHidden,
            amka: formData.amka_ergazomenoyHidden,
            eponymo_patera: formData.eponymo_patera,
            patronymo: formData.patronymo,
            eponymo_mhteras: formData.eponymo_mhteras,
            mhtronymo: formData.mhtronymo,
            energos: formData.energos,
            fylo: formData.fylo,
            doy: formData.doy,
            typos_taytothtas: formData.typos_taytothtas,
            adt: formData.adt,
            hmeromhnia_ekdoshs: formData.hmeromhnia_ekdoshs || null,
            hmeromhnia_lhxhs_nomimopoihtikoy_eggrafoy:
                formData.hmeromhnia_lhxhs_nomimopoihtikoy_eggrafoy || null,
            arxh_ekdoshs: formData.arxh_ekdoshs,
            hmeromhnia_gennhshs: formData.hmeromhnia_gennhshs || null,
            topos_gennhshs: formData.topos_gennhshs,
            arithmos_bibliarioy_anhlikoy: formData.arithmos_bibliarioy_anhlikoy,
            yphkoothta: formData.yphkoothta,
            odos: formData.odos,
            arithmos: formData.arithmos,
            tk: formData.tk,
            thlefono: formData.thlefono,
            perifereia: formData.perifereia,
            nomos: formData.nomos,
            dhmos: formData.dhmos,
            polh: formData.polh,
            email: formData.email,
            ekpaideytiko_epipedo: formData.ekpaideytiko_epipedo,
            forologikh_klimaka:
                extractForologikhKlimakaSuffix(formData.forologikh_klimaka) || '',
            trapeza: formData.trapeza,
            iban: formData.iban,
            hmeromhnia_proslhpshs: formData.hmeromhnia_proslhpshs || null,
            hmeromhnia_allaghs_symbashs: formData.hmeromhnia_allaghs_symbashs || null,
            hmeromhnia_allaghs_orarioy_apo: formData.hmeromhnia_allaghs_orarioy_apo || null,
            hmeromhnia_allaghs_orarioy_eos: formData.hmeromhnia_allaghs_orarioy_eos || null,

            // Ημερομηνίες ισχύος όρων εργασίας.
            // Διατηρούνται και στο ErgazomenoiModel ως current snapshot,
            // ενώ το αναλυτικό/ιστορικό διάστημα αποθηκεύεται στο Istoriko.
            hmeromhnia_isxyos_oron_ergasias_apo:
                formData.hmeromhnia_isxyos_oron_ergasias_apo ||
                formData.hmeromhnia_allaghs_orarioy_apo ||
                null,
            hmeromhnia_isxyos_oron_ergasias_eos:
                formData.hmeromhnia_isxyos_oron_ergasias_eos || null,

            hmeromhnia_lhxhs_symbashs: formData.hmeromhnia_lhxhs_symbashs || null,
            hmeromhnia_apoxorhshs: formData.hmeromhnia_apoxorhshs || null,
            afora_kataggelia_me_proeidopoihsh: formData.kataggelia_me_proeidopoihsh || false,
            hmeromhnia_koinopoihshs_kataggelias: formData.hmnia_koinopoihshs_kataggelias || null,
            mhnes_proeidopoihshs: formData.mhnes_proeidopoihshs || 0,
            logos_peratosis: formData.logos_peratoshs_stathera,
            parathrhseis_peratosis: formData.parathrhseis_peratoshs || '',
            afora_daneismo_ergazomenoy: aforaDaneismoErgazomenoy,
            typos_daneismoy: formData.typos_daneismoy,
            hmnia_enarxhs_daneismoy: formData.hmnia_enarxhs_daneismoy || null,
            hmnia_lhxhs_daneismoy: formData.hmnia_lhxhs_daneismoy || null,
            afm_daneizontos_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.afm_daneizontos_ergodoth || '').trim() : '',
            afm_daneizomenoy_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.afm_daneizomenoy_ergodoth || '').trim() : '',
            typos_ergodoth_daneismoy: aforaDaneismoErgazomenoy
                ? formData.typos_ergodoth_daneismoy === true : false,
            kodikos_ergazomenoy_alloy_ergodoth: aforaDaneismoErgazomenoy
                ? String(formData.kodikos_ergazomenoy_alloy_ergodoth || '').trim() : '',
            afora_dokimastikh_periodo: formData.afora_dokimastikh_periodo,
            hmnia_lhxhs_dokimastikhs_periodoy: formData.hmnia_lhxhs_dokimastikhs_periodoy || null,
            kathestos_apasxolhshs: formData.kathestos_apasxolhshs,
            sxesh_ergasias: formData.sxesh_ergasias,
            proyphresia_se_eth: normalizeBaseExperienceValue(formData.proyphresia_se_eth),
            proyphresia_apozhmioshs_se_eth: formData.proyphresia_apozhmioshs_se_eth,
            proyphresia_se_mhnes: normalizeBaseExperienceValue(formData.proyphresia_se_mhnes),
            proyphresia_adeias_se_eth: normalizeBaseExperienceValue(formData.proyphresia_adeias_se_eth),
            synolo_proyphresias_se_eth: formData.synolo_proyphresias_se_eth,
            synolo_proyphresias_se_mhnes: formData.synolo_proyphresias_se_mhnes,
            misthologiko_klimakio: formData.misthologiko_klimakio,
            syggeneia: formData.syggeneia,
            syggenikh_sxesh: formData.syggenikh_sxesh,
            thesh_eythynhs: formData.thesh_eythynhs,
            eidikh_periptosh: formData.eidikh_periptosh,
            topos_ergasias: formData.topos_ergasias,
            topos_ergasias_parathrhseis: formData.topos_ergasias_parathrhseis,
            xronos_katabolhs_apodoxon: formData.xronos_katabolhs_apodoxon,
            efarmostea_sse: formData.efarmostea_sse,
            efarmostea_sse_parathrhseis: formData.parathrhseis_efarmosteas_sse || '',
            plhrhs_apasxolhsh: formData.plhrhs_apasxolhsh,
            mh_problepsimo_programma: formData.mh_problepsimo_programma,
            hmeres_ores_anaforas: formData.hmeres_ores_anaforas,
            eidopoihsh_prin_thn_anathesh: formData.eidopoihsh_prin_thn_anathesh,
            prothesmia_akyroshs_ths_anatheshs: formData.prothesmia_akyroshs_ths_anatheshs,
            dieythethsh_xronoy_ergasias: formData.dieythethsh_xronoy_ergasias,
            hmnia_enarxhs_dieythethshs_ergasias:
                formData.hmnia_enarxhs_dieythethshs_ergasias || null,
            hmnia_lhxhs_dieythethshs_ergasias: formData.hmnia_lhxhs_dieythethshs_ergasias || null,
            hmeres_ergasias_ebdomadas: formData.hmeres_ergasias_ebdomadas,
            ores_ergasias_ebdomadas: formData.ores_ergasias_ebdomadas,
            mo_oron_hmerhsias_ergasias: formData.mo_oron_hmerhsias_ergasias,
            dialleima_se_lepta: formData.dialleima_se_lepta,
            dialleima_entos_ektos_orarioy: formData.dialleima_entos_ektos_orarioy,
            symbatikes_ores_ergasias: formData.symbatikes_ores_ergasias,
            typos_orarioy: formData.typos_orarioy,
            synexes_diakekomeno: formData.synexes_diakekomeno,
            pshfiakh_organosh: formData.pshfiakh_organosh,
            apasxolhsh_basei_symbashs: formData.apasxolhsh_basei_symbashs,
            karta_ergasias: formData.karta_ergasias,
            evelikth_proselefsh: formData.evelikth_proselefsh_edit,
            apasxolhsh_gia_proth_fora: formData.apasxolhsh_gia_proth_fora,
            ora_enarxhs_proths_foras: formData.ora_enarxhs_proths_foras,
            ora_apoxorhshs_proths_foras: formData.ora_apoxorhshs_proths_foras,
            asfalish_me_tekmarta: formData.asfalish_me_tekmarta,
            asfalistikh_klash: formData.asfalistikh_klash,
            epoxikos: formData.epoxikos,
            tmhma: formData.tmhma,
            eidikh_kathgoria_ergazomenoy: formData.eidikh_kathgoria_ergazomenoy,
            oikogeneiakh_katastash: formData.oikogeneiakh_katastash,
            arithmos_teknon: formData.arithmos_teknon,
            eidikothta: formData.eidikothta_stathera,
            antikeimeno_ergasion: formData.antikeimeno_ergasion,
            typos_ergazomenon: formData.typos_ergazomenon,
            ypokatasthma: formData.ypokatasthma,
            xarakthrismos_ergazomenon: formData.xarakthrismos_ergazomenon,
            eidikothta_erganh: formData.eidikothta_erganh,
            kad_efka: formData.kad_efka_stathera,
            eidikothta_efka: formData.eidikothta_efka_stathera,
            kpk_efka: formData.kpk_efka_stathera,
            kpk_efka_basei_symbashs: resolveKpkEfkaBaseiSymbashsForSave(formData),
            epa_efka: formData.epa_efka_stathera,
            prosthetes_asfalistikes_apodoxes: formData.prosthetes_asfalistikes_apodoxes,
            meiosh_eisforon_ergazomenon: formData.meiosh_eisforon_ergazomenon,
            kodikos_meioshs: formData.kodikos_meioshs,
            pososto_asfalismenoy_meioshs: formData.pososto_asfalismenoy_meioshs,
            pososto_ergodoth_meioshs: formData.pososto_ergodoth_meioshs,
            isxyei_apo_meioshs: formData.isxyei_apo_meioshs || null,
            isxyei_eos_meioshs: formData.isxyei_eos_meioshs || null,
            epidothsh_eisforon_ergodoth: formData.epidothsh_eisforon_ergodoth,
            kodikos_epidothshs: formData.kodikos_epidothshs,
            pososto_asfalismenoy_epidothshs: formData.pososto_asfalismenoy_epidothshs,
            pososto_ergodoth_epidothshs: formData.pososto_ergodoth_epidothshs,
            isxyei_apo_epidothshs: formData.isxyei_apo_epidothshs || null,
            isxyei_eos_epidothshs: formData.isxyei_eos_epidothshs || null,
            meiosh_eisforon_mhteron: formData.meiosh_eisforon_mhteron,
            kodikos_meioshs_eisforon_mhteron: formData.kodikos_meioshs_eisforon_mhteron,
            pososto_asfalismenoy_eisforon_mhteron: formData.pososto_asfalismenoy_eisforon_mhteron,
            pososto_ergodoth_eisforon_mhteron: formData.pososto_ergodoth_eisforon_mhteron,
            isxyei_apo_eisforon_mhteron: formData.isxyei_apo_eisforon_mhteron || null,
            isxyei_eos_eisforon_mhteron: formData.isxyei_eos_eisforon_mhteron || null,
            foreas_kyrias_asfalishs: formData.foreas_kyrias_asfalishs,
            foreas_epikoyrikhs_asfalishs: formData.foreas_epikoyrikhs_asfalishs || [],
            diathesimothta: formData.diathesimothta,
            enarxh_diathesimothtas: formData.enarxh_diathesimothtas || null,
            lhxh_diathesimothtas: formData.lhxh_diathesimothtas || null,
            palios_neos: formData.palios_neos,
            amoibetai_me_sse: formData.amoibetai_me_sse,
            epidoma_anergias: formData.epidoma_anergias,
            dypa: formData.dypa,
            arithmos_deltioy_anergias: formData.arithmos_deltioy_anergias,
            systatiko_shmeioma: formData.systatiko_shmeioma,
            topothethsh_me_programma: formData.topothethsh_me_programma,
            ypoxreotikh_ek_toy_nomoy_katartish: formData.ypoxreotikh_ek_toy_nomoy_katartish,
            programma_dypa: formData.programma_dypa,
            egkritikh_apofash_dypa: formData.egkritikh_apofash_dypa,
            hmeromhnia_enarxhs_programmatos: formData.hmeromhnia_enarxhs_programmatos || null,
            hmeromhnia_lhxhs_programmatos: formData.hmeromhnia_lhxhs_programmatos || null,
            antikatastash_ergazomenoy: formData.antikatastash_ergazomenoy,
            afm_antikatastath: formData.afm_antikatastath,
            amka_antikatastath: formData.amka_antikatastath,
            kentro_kostoys_1: formData.kentro_kostoys_1,
            pososto_apasxolhshs_kk1: formData.pososto_apasxolhshs_kk1 || 0,
            kentro_kostoys_2: formData.kentro_kostoys_2,
            pososto_apasxolhshs_kk2: formData.pososto_apasxolhshs_kk2 || 0,
            kentro_kostoys_3: formData.kentro_kostoys_3,
            pososto_apasxolhshs_kk3: formData.pososto_apasxolhshs_kk3 || 0,
            kentro_kostoys_4: formData.kentro_kostoys_4,
            pososto_apasxolhshs_kk4: formData.pososto_apasxolhshs_kk4 || 0,
            symbash: formData.symbash,
            kathgoria_symbashs: formData.kathgoria_symbashs,
            eidikothta_symbashs: formData.eidikothta_symbashs,
            synolo_symbashs: formData.synolo_symbashs,
            synolo_symbashs_basei_oron_ergasias: formData.synolo_symbashs_basei_oron_ergasias,
            nomimosMisthos: formData.nomimosMisthos,
            nomimoHmeromisthio: formData.nomimoHmeromisthio,
            nomimoOromisthio: formData.nomimoOromisthio,
            pragmatikosMisthos: formData.pragmatikosMisthos,
            pragmatikoHmeromisthio: formData.pragmatikoHmeromisthio,
            pragmatikoOromisthio: formData.pragmatikoOromisthio,
            epikoyrikh_xoris_efka: formData.epikoyrikh_xoris_efka || null,
            astheneia_xoris_efka: formData.astheneia_xoris_efka || null,
            idiothta_sto_ergo_39: formData.idiothta_sto_ergo_39 || null,
            adeia_diamonhs_me_amesh_prosbash_gia_ergasia:
                formData.adeia_diamonhs_me_amesh_prosbash_gia_ergasia,
            eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia:
                formData.eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia_stathera,
            arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia:
                formData.arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia,
            hmeromhnia_lhxhs_adeias_diamonhs_me_amesh_prosbash_gia_ergasia:
                formData.hmeromhnia_lhxhs_adeias_diamonhs_me_amesh_prosbash_gia_ergasia || null,
            adeia_diamonhs_xwris_amesh_prosbash_gia_ergasia:
                formData.adeia_diamonhs_xwris_amesh_prosbash_gia_ergasia,
            eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia:
                formData.eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia_stathera,
            arithmos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia:
                formData.arithmos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia,
            hmeromhnia_lhxhs_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia:
                formData.hmeromhnia_lhxhs_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia || null,
            adeia_eisodoy_gia_epoxikh_apasxolhsh: formData.adeia_eisodoy_gia_epoxikh_apasxolhsh,
            arithmos_adeias_eisodoy_gia_epoxikh_apasxolhsh:
                formData.arithmos_adeias_eisodoy_gia_epoxikh_apasxolhsh,
            apo_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh:
                formData.apo_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh || null,
            eos_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh:
                formData.eos_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh || null,
            epaggelmatikh_katartish: formData.epaggelmatikh_katartish,
            antikeimeno_katartishs: formData.antikeimeno_katartishs,
            thematiko_pedio: formData.thematiko_pedio,
            thematikh_enothta: formData.thematikh_enothta,
            foreas_katartishs: formData.foreas_katartishs,
            katartish_apo: formData.katartish_apo,
            katartish_eos: formData.katartish_eos,
            diarkeia_se_ores: formData.diarkeia_se_ores,
            etos_apokthshs: formData.etos_apokthshs,
            allh_glossa_01: formData.allh_glossa_01,
            allh_glossa_02: formData.allh_glossa_02,
            allh_glossa_03: formData.allh_glossa_03,
            allh_glossa_04: formData.allh_glossa_04,
            gnosh_ypologiston: formData.gnosh_ypologiston,
            allo_proson: formData.allo_proson,
            oysiodeis_oroi: formData.oysiodeis_oroi || '0',
            oros_sth_symbash_n_3986_2011: formData.oros_sth_symbash_n_3986_2011,
            kataggelia_katopin_eggrafhs_proeidopoihshs:
                formData.kataggelia_katopin_eggrafhs_proeidopoihshs,
            hmeromhnia_eggrafhs_proeidopoihshs: formData.hmeromhnia_eggrafhs_proeidopoihshs || null,
            omadikh_apolysh: formData.omadikh_apolysh,
            arithmos_apofashs_gia_omadikh_apolysh: formData.arithmos_apofashs_gia_omadikh_apolysh,
            hmeromhnia_apofashs_gia_omadikh_apolysh:
                formData.hmeromhnia_apofashs_gia_omadikh_apolysh || null,
            epidosh_me_dikastiko_epimelhth: formData.epidosh_me_dikastiko_epimelhth,
            hmeromhnia_epidoshs: formData.hmeromhnia_epidoshs || null,
            hmeromhnia_katabolhs_ths_apozhmioshs:
                formData.hmeromhnia_katabolhs_ths_apozhmioshs || null,
            shmeioseis_apozhmioshs: formData.shmeioseis_apozhmioshs,
            parathrhseis: formData.parathrhseis,
            typos_metabolhs: formData.typos_metabolhs || null,
            typos_metabolhs_table: formData.typos_metabolhs_table || '[]',
            allo_parathrhseis: formData.allo_parathrhseis || '',
            symfonhtheis_misthos_genikos: formData.symfonhtheis_misthos_genikos,
            symfonhtheis_misthos_apasxolhseis: formData.symfonhtheis_misthos_apasxolhseis,
            paketo_apodoxon: formData.paketo_apodoxon,
            pososto_prosayxhshs_6hs_hmeras:
                toNumberOrNull(formData.pososto_prosayxhshs_6hs_hmeras),
            corrective_payroll_withholding_rate_percent:
                formData.corrective_payroll_withholding_rate_percent,
            ypologismos_foroy: formData.ypologismos_foroy,
            updatedAt: Date.now()
        };

        // =========================================================================
        // ✅ 3) DYNAMIC FIELDS: Στοιχεία Σύμβασης
        // =========================================================================
        const fieldsWithHidden = new Set(['stoixeio_symbashs']);

        fieldsStoixeionSymbashs.forEach((fieldStoixeio) => {
            for (let i = 1; i <= arithmosStoixeionSymbashs; i++) {
                const fieldNameStoixeioy = `${fieldStoixeio}_${i < 10 ? '0' + i : i}`;

                if (numberFields.has(fieldStoixeio)) {
                    filteredDataErgazomenoi[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || 0;
                } else {
                    filteredDataErgazomenoi[fieldNameStoixeioy] =
                        formData[fieldNameStoixeioy] || null;
                }

                if (fieldsWithHidden.has(fieldStoixeio)) {
                    const hiddenFieldName = `${fieldNameStoixeioy}_hidden`;
                    filteredDataErgazomenoi[hiddenFieldName] = formData[hiddenFieldName] || null;
                }
            }
        });

        // =========================================================================
        // ✅ 4) DYNAMIC FIELDS: Κρατήσεις
        // =========================================================================
        fieldsKrathseon.forEach((fieldKrathsh) => {
            for (let i = 1; i <= arithmosKrathseon; i++) {
                const fieldNameKrathshs = `${fieldKrathsh}_${i < 10 ? '0' + i : i}`;
                filteredDataErgazomenoi[fieldNameKrathshs] = formData[fieldNameKrathshs] || null;
            }
        });

        const updateFieldsIstoriko = {
            hmeromhnia_proslhpshs: toDateOrNull(formData.hmeromhnia_proslhpshs),
            hmeromhnia_allaghs_symbashs: toDateOrNull(formData.hmeromhnia_allaghs_symbashs),
            hmeromhnia_allaghs_orarioy_apo: toDateOrNull(
                formData.hmeromhnia_allaghs_orarioy_apo
            ),
            hmeromhnia_allaghs_orarioy_eos: toDateOrNull(
                formData.hmeromhnia_allaghs_orarioy_eos
            ),
            hmeromhnia_isxyos_oron_ergasias_apo: toDateOrNull(formData.hmeromhnia_isxyos_oron_ergasias_apo) ||
                toDateOrNull(formData.hmeromhnia_allaghs_orarioy_apo),
            hmeromhnia_isxyos_oron_ergasias_eos:
                toDateOrNull(formData.hmeromhnia_isxyos_oron_ergasias_eos) || null,
            hmeromhnia_lhxhs_symbashs: toDateOrNull(formData.hmeromhnia_lhxhs_symbashs),
            hmeromhnia_apoxorhshs: toDateOrNull(formData.hmeromhnia_apoxorhshs),
            afora_proslhpsh:
                formData.hmeromhnia_proslhpshs === formData.hmeromhnia_allaghs_symbashs,

            // Snapshot όρων εργασίας για τη συγκεκριμένη μεταβολή.
            ...buildIstorikoWorkTermsSnapshot(formData),

            misthologiko_klimakio: formData.misthologiko_klimakio,
            symbash: formData.symbash,
            kathgoria_symbashs: formData.kathgoria_symbashs,
            eidikothta_symbashs: formData.eidikothta_symbashs,
            synolo_symbashs: formData.synolo_symbashs,
            synolo_symbashs_basei_oron_ergasias: formData.synolo_symbashs_basei_oron_ergasias,
            nomimosMisthos: formData.nomimosMisthos,
            nomimoHmeromisthio: formData.nomimoHmeromisthio,
            nomimoOromisthio: formData.nomimoOromisthio,
            pragmatikosMisthos: formData.pragmatikosMisthos,
            pragmatikoHmeromisthio: formData.pragmatikoHmeromisthio,
            pragmatikoOromisthio: formData.pragmatikoOromisthio,
            updatedAt: Date.now()
        };

        fieldsStoixeionSymbashs.forEach((fieldStoixeio) => {
            for (let i = 1; i <= arithmosStoixeionSymbashs; i++) {
                const fieldNameStoixeioy = `${fieldStoixeio}_${i < 10 ? '0' + i : i}`;
                if (numberFields.has(fieldStoixeio)) {
                    updateFieldsIstoriko[fieldNameStoixeioy] =
                        formData[fieldNameStoixeioy] || 0;
                } else {
                    updateFieldsIstoriko[fieldNameStoixeioy] =
                        formData[fieldNameStoixeioy] || null;
                }
            }
        });

        fieldsKrathseis.forEach((fieldKrathsh) => {
            for (let i = 1; i <= arithmosKrathseon; i++) {
                const fieldNameKrathshs = `${fieldKrathsh}_${i < 10 ? '0' + i : i}`;
                updateFieldsIstoriko[fieldNameKrathshs] = formData[fieldNameKrathshs] || null;
            }
        });

        if (req.employeeTabPolicy) require('../../services/ergazomenoi/employeeFormTabHttpPolicy').preserveProtectedMappedFields(
            req, formData, filteredDataErgazomenoi, updateFieldsIstoriko);

        // =========================================================================
        // ✅ 5) UPDATE ΕΡΓΑΖΟΜΕΝΟΥ ΣΤΗ ΒΔ
        // =========================================================================
        let updatedErgazomenos = null;
        let automaticReconstructionApplied = false;
        let maintenanceResult = null;

        try {
            // Helper για ελληνικά δεκαδικά
            const toNumber = (v) => {
                if (v === null || v === undefined || v === '') return undefined;
                if (typeof v === 'number') return v;
                const n = parseFloat(String(v).replace(',', '.'));
                return isNaN(n) ? undefined : n;
            };

            // Παράδειγμα μέσα στο postErgazomenoiUpdate, πριν το findOneAndUpdate:
            const numericFields = [
                'mo_oron_hmerhsias_ergasias',
                'pososto_asfalismenoy_meioshs',
                'pososto_ergodoth_meioshs',
                'pososto_asfalismenoy_epidothshs',
                'pososto_ergodoth_epidothshs',
                'pososto_asfalismenoy_epidothshs',
                'pososto_ergodoth_epidothshs',
                'pososto_asfalismenoy_eisforon_mhteron',
                'pososto_ergodoth_eisforon_mhteron',
                'pososto_apasxolhshs_kk1',
                'pososto_apasxolhshs_kk2',
                'pososto_apasxolhshs_kk3',
                'pososto_apasxolhshs_kk4',
                'poso_symbashs_01',
                'poso_symbashs_02',
                'poso_symbashs_03',
                'poso_symbashs_04',
                'poso_symbashs_05',
                'poso_symbashs_06',
                'poso_symbashs_07',
                'poso_symbashs_08',
                'poso_symbashs_09',
                'poso_symbashs_10',
                'poso_symbashs_11',
                'poso_symbashs_12',
                'poso_symbashs_13',
                'poso_symbashs_14',
                'poso_symbashs_15',
                'poso_symbashs_basei_oron_ergasias_15',
                'synolo_symbashs',
                'synolo_symbashs_basei_oron_ergasias',
                'nomimosMisthos',
                'nomimoHmeromisthio',
                'nomimoOromisthio',
                'pragmatikosMisthos',
                'pragmatikoHmeromisthio',
                'pragmatikoOromisthio',
                'diarkeia_se_ores',
                'symfonhtheis_misthos_genikos',
                'symfonhtheis_misthos_apasxolhseis'
            ];

            numericFields.forEach((f) => {
                if (filteredDataErgazomenoi[f] !== undefined) {
                    filteredDataErgazomenoi[f] = toNumber(filteredDataErgazomenoi[f]);
                }
            });

            if (saveMode === 'temporary') {
                if (rehireIntent === true || req.body?.reconstruction || req.body?.resolution) {
                    throw SaveState.saveStateError('EMPLOYEE_SAVE_INVALID_MODE', 400);
                }
                const scope = { team: omadaErgasias, company_kod: kodikosEtaireias, kodikos: kodikosErgazomenoy };
                const result = await writeEmployeeDraft({ scope, employeeId: ergazomenoiId,
                    employeeChanges: { ...Object.fromEntries(submittedEmployeeMaintenanceFields(filteredDataErgazomenoi, formData)
                        .map(field => [field, filteredDataErgazomenoi[field]])), ...SaveState.draftAttachmentFields(formData) },
                    input: profileInput(formData, 'edit'), draftSchedule: buildEmployeeDraftSchedules(formData, scope, 'edit'),
                    expectedEmployeeStateToken: req.body?.expectedEmployeeStateToken,
                    actorUserId: req.session?.userId });
                return sendTemporaryEmployeeSaved(res, result);
            }
            const submittedDeparture = typeof formData.hmeromhnia_apoxorhshs === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(formData.hmeromhnia_apoxorhshs) &&
                dateKeyUtc(formData.hmeromhnia_apoxorhshs);
            const storedDeparture = dateKeyUtc(scopedAccess.employee.hmeromhnia_apoxorhshs);
            const departureUnchanged = Boolean(storedDeparture && submittedDeparture &&
                storedDeparture === submittedDeparture);
            if (departureUnchanged) {
                if (Object.hasOwn(filteredDataErgazomenoi, 'energos')) {
                    filteredDataErgazomenoi.energos = false;
                }
                const authoritativeReason = scopedAccess.employee.logos_peratosis;
                const echoedReason = formData.logos_peratosis ?? formData.logos_peratoshs;
                if (filteredDataErgazomenoi.logos_peratosis === '' &&
                    echoedReason === authoritativeReason && authoritativeReason) {
                    filteredDataErgazomenoi.logos_peratosis = authoritativeReason;
                }
                for (const field of ['foreas_epikoyrikhs_asfalishs', 'typos_metabolhs']) {
                    const value = filteredDataErgazomenoi[field];
                    if (!Array.isArray(value) || value.length !== 1 ||
                        typeof value[0] !== 'string') continue;
                    try {
                        const decoded = JSON.parse(value[0]);
                        if (Array.isArray(decoded)) filteredDataErgazomenoi[field] = decoded;
                    } catch {
                        // A genuine non-JSON selection remains unchanged.
                    }
                }
                for (let index = 1; index <= 15; index += 1) {
                    const suffix = String(index).padStart(2, '0');
                    const field = `stoixeio_symbashs_${suffix}`;
                    const hidden = `${field}_hidden`;
                    if (filteredDataErgazomenoi[hidden] === filteredDataErgazomenoi[field] &&
                        filteredDataErgazomenoi[field] === scopedAccess.employee[field]) {
                        delete filteredDataErgazomenoi[hidden];
                    }
                }
            }
            if (rehireIntent !== true && formData.hmeromhnia_apoxorhshs && !submittedDeparture) {
                const error = new Error('EMPLOYEE_DEPARTURE_INVALID_DATE');
                error.code = 'EMPLOYEE_DEPARTURE_INVALID_DATE';
                error.statusCode = 409;
                throw error;
            }
            const isDepartureCancellation = storedDeparture &&
                Object.hasOwn(formData, 'hmeromhnia_apoxorhshs') &&
                (formData.hmeromhnia_apoxorhshs === '' ||
                    formData.hmeromhnia_apoxorhshs === null);
            const isDepartureCorrection = storedDeparture && submittedDeparture &&
                storedDeparture !== submittedDeparture;
            const isFirstDeparture = submittedDeparture && !storedDeparture;
            if (resolutionConfirmation && (rehireIntent === true || isDepartureCancellation ||
                isDepartureCorrection || isFirstDeparture)) {
                const code = !Object.hasOwn(resolutionConfirmation, 'choiceId')
                    ? resolutionConfirmation.responsibilityAccepted === true
                        ? 'EMPLOYEE_HISTORY_USER_CORRECTION_STALE'
                        : 'EMPLOYEE_HISTORY_BUSINESS_FACT_STALE'
                    : resolutionConfirmation.choiceId === 'APPLY_UNIQUE_SAFE_PLAN'
                        ? 'EMPLOYEE_HISTORY_UNIQUE_SAFE_REPAIR_STALE'
                        : 'EMPLOYEE_HISTORY_MULTIPLE_SAFE_STALE';
                const error = new Error(code);
                error.code = code;
                error.statusCode = 409;
                throw error;
            }
            if (req.body?.reconstruction && rehireIntent === true) {
                throw Object.assign(new Error('EMPLOYEE_HISTORY_AUTOMATIC_RECONSTRUCTION_SAVE_CONFLICT'), {
                    code: 'EMPLOYEE_HISTORY_AUTOMATIC_RECONSTRUCTION_SAVE_CONFLICT', statusCode: 409 });
            }
            const result = rehireIntent === true
                ? await writeEmployeeRehire({
                    scope: {
                        team: omadaErgasias,
                        company_kod: kodikosEtaireias,
                        kodikos: kodikosErgazomenoy
                    },
                    employeeId: ergazomenoiId,
                    rehireDate: rehireDate || formData.hmeromhnia_proslhpshs,
                    input: profileInput(formData, 'edit'),
                    employeeChanges: filteredDataErgazomenoi,
                    historyChanges: {
                        ...updateFieldsIstoriko,
                        afora_proslhpsh: true
                    }
                })
                : await writeEmployeeMaintenance({
                    change: req.body?.change ? normalizeEmployeeHistoryChange(req.body.change,scopedAccess.employee) : undefined,
                    historyPreflight: req.body?.historyPreflight === true,
                    historyDecision: req.body?.historyDecision,
                    historyConfirmation: req.body?.historyConfirmation,
                    pendingResolution: req.body?.pendingResolution,
                    confirmationSession: req.sessionID,
                    externalIntent: filesToUpdate || {},
                    expectedEmployeeStateToken: req.body?.expectedEmployeeStateToken,
                    expectedTemporary: req.body?.expectedTemporary === true,
                    draftSchedule: SaveState.isTemporaryEmployee(scopedAccess.employee)
                        ? buildEmployeeDraftSchedules(formData, { team: omadaErgasias, company_kod: kodikosEtaireias, kodikos: kodikosErgazomenoy }, 'edit') : undefined,
                    expectedStoredDeparture: storedDeparture,
                    scope: { team: omadaErgasias, company_kod: kodikosEtaireias,
                        kodikos: kodikosErgazomenoy },
                    employeeId: ergazomenoiId,
                    input: profileInput(formData, 'edit'),
                    maintenance: {
                        expectedRevision: formData.historyExpectedRevision || null,
                        employeeChanges: filteredDataErgazomenoi,
                        submittedEmployeeFields: submittedEmployeeMaintenanceFields(filteredDataErgazomenoi, formData),
                        historyChanges: updateFieldsIstoriko,
                        submittedHistoryChanges: historyEditorChanges(updateFieldsIstoriko, formData),
                        submittedProfileFields: Object.keys(profileInput(formData, 'edit')),
                        submittedFormValues: formData,
                        submittedFormFields: Object.keys(formData)
                    },
                    reconstruction: req.body?.reconstruction,
                    actorUserId: req.session?.userId ?? null
                });
            maintenanceResult = result;
            if (result.preflight === true) return res.json(result);
            req.employeeSaveTiming?.postTransaction();
            if (result.pendingResolved === true) return res.json({ success: true,
                employeeUpdated: true, historyUpdated: true, historyDeferred: false,
                historyStatus: 'CLEAN', pendingResolved: true, externalActionsAllowed: false,
                message: 'Συμπληρώθηκε η αρχική εκκρεμότητα και ενημερώθηκε το Ιστορικό. Οι προηγούμενες ενέργειες εγγράφων και ΕΡΓΑΝΗ δεν επαναλήφθηκαν.',
                data: { _id: result.employee._id }, historyChangedRows: result.historyChangedRows,
                employeeStateToken: SaveState.employeeStateToken(result.employee) });
            if (result.firstFinalization) {
                for (const [field, value] of Object.entries(result.employee)) {
                    if (field.endsWith('_base64') && value && !formData[field]) formData[field] = value;
                }
            }
            automaticReconstructionApplied = result.automaticReconstructionApplied === true;
            updatedErgazomenos = ErgazomenoiModel.hydrate(result.employee);

            if (!updatedErgazomenos) {
                return res.status(404).json({
                    success: false,
                    errorMessage: 'Ο εργαζόμενος δεν βρέθηκε'
                });
            }
        } catch (error) {
            if (HistoryDeferral.sendError(res, error)) return;
            if (SaveState.sendEmployeeSaveStateError(res, error)) return;
            if (sendReconstructionSaveError(res, error)) return;
            if (isEmploymentProfileError(error) ||
                String(error?.code || '').startsWith('EMPLOYEE_DEPARTURE_')) {
                return profileError(res, error, { employeeSaveActionRequired: true,
                    resolutionStatusCode: 200 });
            }
            if (String(error?.code || '').startsWith('EMPLOYEE_REHIRE_')) {
                const message = 'Η επαναπρόσληψη δεν ολοκληρώθηκε. Ελέγξτε τα στοιχεία της νέας πρόσληψης και δοκιμάστε ξανά.';
                return res.status(error.statusCode || 409).json({
                    success: false,
                    reason: error.code,
                    operation: 'REHIRE',
                    message,
                    errorMessage: message
                });
            }
            console.error('❌ Απρόβλεπτο σφάλμα ενημέρωσης εργαζομένου', {
                correlationId: req.id || req.headers?.['x-request-id'] || null,
                team: omadaErgasias,
                company_kod: kodikosEtaireias,
                kodikos: kodikosErgazomenoy,
                operation: rehireIntent === true ? 'REHIRE' : 'EMPLOYEE_MAINTENANCE',
                errorCode: error?.code || null,
                errorMessage: error?.message || String(error)
            });
            return res.status(500).json({
                success: false,
                reason: 'EMPLOYEE_PROFILE_SAVE_FAILED',
                operation: rehireIntent === true ? 'REHIRE' : 'EMPLOYEE_MAINTENANCE',
                message: 'Σφάλμα κατά την ενημέρωση εργαζόμενου',
                errorMessage: 'Σφάλμα κατά την ενημέρωση εργαζόμενου'
            });
        }

        // =========================================================================
        // ✅ 6) ΕΝΗΜΕΡΩΣΗ ΩΡΑΡΙΩΝ (Upsert ανά ημέρα)
        // =========================================================================
        function createOrarioData(i1) {
            const { kathgoriaErgasias, getTimeValue, getHourMetricValue } =
                normalizeTemporaryOrarioValue(formData, i1);

            return {
                team: omadaErgasias,
                company_kod: kodikosEtaireias,
                kodikos: kodikosErgazomenoy,
                hmeromhnia: formData[`hmeromhnia_${i1}`],
                // kathgoria_ergasias: kathgoriaErgasias,
                kathgoria_ergasias: kathgoriaErgasias,
                apo_ora_01: getTimeValue(`apo_ora_01_${i1}`),
                eos_ora_01: getTimeValue(`eos_ora_01_${i1}`),
                dialleima_apo_ora_01: getTimeValue(`dialleima_apo_ora_01_${i1}`),
                dialleima_eos_ora_01: getTimeValue(`dialleima_eos_ora_01_${i1}`),
                apo_ora_02: getTimeValue(`apo_ora_02_${i1}`),
                eos_ora_02: getTimeValue(`eos_ora_02_${i1}`),
                dialleima_apo_ora_02: getTimeValue(`dialleima_apo_ora_02_${i1}`),
                dialleima_eos_ora_02: getTimeValue(`dialleima_eos_ora_02_${i1}`),
                apo_ora_03: getTimeValue(`apo_ora_03_${i1}`),
                eos_ora_03: getTimeValue(`eos_ora_03_${i1}`),
                dialleima_apo_ora_03: getTimeValue(`dialleima_apo_ora_03_${i1}`),
                dialleima_eos_ora_03: getTimeValue(`dialleima_eos_ora_03_${i1}`),
                repo: formData[`repo_${i1}`] || false,
                adeia: false,
                astheneia: false,
                argia: formData[`argia_${i1}`] || false,
                perigrafh_argias: formData[`perigrafh_argias_${i1}`] || '',
                kathgoria_adeias: '',
                ores_ergasias: firstPositiveHours(
                    getHourMetricValue(`total_hours_day_${i1}`),
                    calcHoursFromTimePairs(formData, i1)
                ),
                ores_nyxtas: getHourMetricValue(`night_hours_day_${i1}`),
                ores_argion: getHourMetricValue(`holiday_hours_day_${i1}`),
                ores_yperergasias: getHourMetricValue(`overwork_hours_day_${i1}`),
                ores_yperergasias_nyxtas: getHourMetricValue(`night_overwork_hours_day_${i1}`),
                ores_yperergasias_argion: getHourMetricValue(`holiday_overwork_hours_day_${i1}`),
                ores_yperergasias_argion_nyxtas: getHourMetricValue(
                    `night_holiday_overwork_hours_day_${i1}`
                ),
                ores_nominhs_yperorias: getHourMetricValue(`overtimeNomimh_hours_day_${i1}`),
                ores_nominhs_yperorias_nyxtas: getHourMetricValue(
                    `night_overtimeNomimh_hours_day_${i1}`
                ),
                ores_nominhs_yperorias_argion: getHourMetricValue(
                    `holiday_overtimeNomimh_hours_day_${i1}`
                ),
                ores_nominhs_yperorias_argion_nyxtas: getHourMetricValue(
                    `night_holiday_overtimeNomimh_hours_day_${i1}`
                ),
                ores_paranomhs_yperorias: getHourMetricValue(`overtimeParanomh_hours_day_${i1}`),
                ores_paranomhs_yperorias_nyxtas: getHourMetricValue(
                    `night_overtimeParanomh_hours_day_${i1}`
                ),
                ores_paranomhs_yperorias_argion: getHourMetricValue(
                    `holiday_overtimeParanomh_hours_day_${i1}`
                ),
                ores_paranomhs_yperorias_argion_nyxtas: getHourMetricValue(
                    `night_holiday_overtimeParanomh_hours_day_${i1}`
                )
            };
        }

        const orarioPromises = [];
        const fromDate = new Date(formData.hmeromhnia_allaghs_orarioy_apo);
        const toDate = new Date(formData.hmeromhnia_allaghs_orarioy_eos);
        let currentDate = new Date(fromDate);
        let i = 1;

        while (currentDate <= toDate && maintenanceResult?.firstFinalization !== true && req.employeeTabPolicy?.access?.oraria?.update !== false) {
            const i1 = i < 10 ? '0' + i : i;
            const orarioData = createOrarioData(i1);

            const updatePromise = ProdhlomenaOrariaModel.findOneAndUpdate(
                {
                    team: orarioData.team,
                    company_kod: orarioData.company_kod,
                    kodikos: orarioData.kodikos,
                    hmeromhnia: orarioData.hmeromhnia
                },
                {
                    $set: {
                        kathgoria_ergasias: orarioData.kathgoria_ergasias,
                        apo_ora_01: orarioData.apo_ora_01,
                        eos_ora_01: orarioData.eos_ora_01,
                        dialleima_apo_ora_01: orarioData.dialleima_apo_ora_01,
                        dialleima_eos_ora_01: orarioData.dialleima_eos_ora_01,
                        apo_ora_02: orarioData.apo_ora_02,
                        eos_ora_02: orarioData.eos_ora_02,
                        dialleima_apo_ora_02: orarioData.dialleima_apo_ora_02,
                        dialleima_eos_ora_02: orarioData.dialleima_eos_ora_02,
                        apo_ora_03: orarioData.apo_ora_03,
                        eos_ora_03: orarioData.eos_ora_03,
                        dialleima_apo_ora_03: orarioData.dialleima_apo_ora_03,
                        dialleima_eos_ora_03: orarioData.dialleima_eos_ora_03,
                        repo: orarioData.repo,
                        adeia: orarioData.adeia,
                        astheneia: orarioData.astheneia,
                        argia: orarioData.argia,
                        perigrafh_argias: orarioData.perigrafh_argias,
                        kathgoria_adeias: orarioData.kathgoria_adeias,
                        ores_ergasias: orarioData.ores_ergasias,
                        ores_nyxtas: orarioData.ores_nyxtas,
                        ores_argion: orarioData.ores_argion,
                        ores_yperergasias: orarioData.ores_yperergasias,
                        ores_yperergasias_nyxtas: orarioData.ores_yperergasias_nyxtas,
                        ores_yperergasias_argion: orarioData.ores_yperergasias_argion,
                        ores_yperergasias_argion_nyxtas: orarioData.ores_yperergasias_argion_nyxtas,
                        ores_nominhs_yperorias: orarioData.ores_nominhs_yperorias,
                        ores_nominhs_yperorias_nyxtas: orarioData.ores_nominhs_yperorias_nyxtas,
                        ores_nominhs_yperorias_argion: orarioData.ores_nominhs_yperorias_argion,
                        ores_nominhs_yperorias_argion_nyxtas:
                            orarioData.ores_nominhs_yperorias_argion_nyxtas,
                        ores_paranomhs_yperorias: orarioData.ores_paranomhs_yperorias,
                        ores_paranomhs_yperorias_nyxtas: orarioData.ores_paranomhs_yperorias_nyxtas,
                        ores_paranomhs_yperorias_argion: orarioData.ores_paranomhs_yperorias_argion,
                        ores_paranomhs_yperorias_argion_nyxtas:
                            orarioData.ores_paranomhs_yperorias_argion_nyxtas
                    },
                    $setOnInsert: {
                        team: orarioData.team,
                        company_kod: orarioData.company_kod,
                        kodikos: orarioData.kodikos,
                        hmeromhnia: orarioData.hmeromhnia
                    }
                },
                { returnDocument: 'after', upsert: true }
            );

            orarioPromises.push(updatePromise);
            currentDate.setDate(currentDate.getDate() + 1);
            i++;
        }

        try {
            await Promise.all(orarioPromises);
        } catch (error) {
            console.error('❌ Σφάλμα κατά την ενημέρωση των ωραρίων:', error);
        }

        // =========================================================================
        // ✅ 8) ΕΠΕΞΕΡΓΑΣΙΑ PDF ΑΡΧΕΙΩΝ (Base64 → S3)
        //       Ενημερώνει ΜΟΝΟ τα PDF που έχουν σταλεί (δεν αντικαθιστά τα υπόλοιπα)
        // =========================================================================
        const { savePdfFromBase64 } = require('../../utils/pdfHandler');

        const pdfFieldMappings = {
            arxeio_apodoxhs_oron_atomikhs_symbashs_base64: {
                documentType: 'arxeio_symbashs',
                dbField: 'arxeio_apodoxhs_oron_atomikhs_symbashs_path'
            },

            arxeio_apodoxhs_oysiodon_oron_base64: {
                documentType: 'oysiodeis_oroi',
                dbField: 'arxeio_apodoxhs_oysiodon_oron_path'
            },

            bibliario_anhlikoy_base64: {
                documentType: 'anhlikoi',
                dbField: 'bibliario_anhlikoy_path'
            },

            bibliario_anhlikoy: {
                documentType: 'anhlikoi',
                dbField: 'bibliario_anhlikoy_path'
            },

            arxeio_symbashs_daneismoy_base64: {
                documentType: 'symbash_daneismoy',
                dbField: 'arxeio_symbashs_daneismoy_path'
            },

            symbash_daneismoy: {
                documentType: 'symbash_daneismoy',
                dbField: 'arxeio_symbashs_daneismoy_path'
            },

            arxeio_nomimopoihtikon_eggrafon_base64: {
                documentType: 'allodapoi',
                dbField: 'arxeio_nomimopoihtikon_eggrafon_path'
            },

            allodapoi: {
                documentType: 'allodapoi',
                dbField: 'arxeio_nomimopoihtikon_eggrafon_path'
            }
        };

        const pdfResults = [];
        const pdfPathUpdates = {}; // ✅ Θα αποθηκεύσουμε τα S3 keys για bulk update

        for (const [base64Field, mapping] of Object.entries(pdfFieldMappings)) {
            const base64Data = formData[base64Field];

            if (base64Data && base64Data.startsWith('data:application/pdf;base64,')) {
                try {
                    const s3Key = await savePdfFromBase64(
                        base64Data,
                        mapping.documentType,
                        ergazomenoiId,
                        {
                            userTeam: req.session.userTeam,
                            companyKodikos: req.session.companyKodikos || req.session.companyInUse,
                            eponymo: updatedErgazomenos.eponymo,
                            onoma: updatedErgazomenos.onoma
                        }
                    );
                    pdfPathUpdates[mapping.dbField] = s3Key;
                    // ✅ Ενημέρωσε και το local object για χρήση στο contract PDF
                    updatedErgazomenos[mapping.dbField] = s3Key;

                    pdfResults.push({
                        documentType: mapping.documentType,
                        success: true,
                        s3Key
                    });

                    console.log(`✅ [UPDATE] PDF uploaded: ${mapping.documentType} → ${s3Key}`);
                } catch (error) {
                    console.error(
                        `❌ [UPDATE] Failed to process ${mapping.documentType}:`,
                        error.message
                    );
                    pdfResults.push({
                        documentType: mapping.documentType,
                        success: false,
                        error: error.message
                    });
                }
            } else {
                console.log(`⏭️  [UPDATE] Skipping ${mapping.documentType} (no new data)`);
            }
        }

        // ✅ ΠΡΟΣΤΑΣΙΑ PDF PATHS
        // Τα PDF paths ενημερώνονται μόνο από το ειδικό pdfPathUpdates block.
        // Δεν πρέπει το γενικό update της φόρμας να τα μηδενίζει.
        delete filteredDataErgazomenoi.arxeio_nomimopoihtikon_eggrafon_path;
        delete filteredDataErgazomenoi.bibliario_anhlikoy_path;
        delete filteredDataErgazomenoi.arxeio_symbashs_daneismoy_path;

        delete filteredDataErgazomenoi.arxeio_apodoxhs_oron_atomikhs_symbashs_path;
        delete filteredDataErgazomenoi.arxeio_apodoxhs_oysiodon_oron_path;

        // ✅ Αποθήκευση S3 keys στη ΒΔ (μόνο αν υπάρχουν νέα PDFs)
        if (Object.keys(pdfPathUpdates).length > 0) {
            try {
                await ErgazomenoiModel.updateOne(employeeScope, { $set: pdfPathUpdates });
                console.log(`✅ [UPDATE] PDF paths saved to DB:`, Object.keys(pdfPathUpdates));
            } catch (error) {
                console.error('❌ [UPDATE] Failed to save PDF paths:', error);
            }
        }

        const pdfSuccessCount = pdfResults.filter((r) => r.success).length;
        const pdfFailCount = pdfResults.filter((r) => !r.success).length;
        if (pdfFailCount > 0) {
            console.warn(`⚠️ [UPDATE] Failed to upload ${pdfFailCount} PDF(s)`);
        }

        // =========================================================================
        // ✅ 9) ΑΥΤΟΜΑΤΗ ΔΗΜΙΟΥΡΓΙΑ PDF ΣΥΜΒΑΣΗΣ
        //       Παρακάμπτεται αν create_contract === false
        // =========================================================================
        const { generateContractPDF } = require('../../utils/contractGenerator');
        const { getUserContext } = require('../../utils/userContext');

        let contractPdfData = null;

        if (filesToUpdate?.create_contract === true) {
            // ✅ Ο χρήστης ζήτησε δημιουργία σύμβασης
            try {
                const userContext = await getUserContext(req);

                const contractS3Key = await generatePersistedEmployeeContract({
                    employeeModel: ErgazomenoiModel,
                    employeeScope,
                    generateContractPDF,
                    userContext
                });
                const pdfUrl = await generatePresignedUrl(contractS3Key, 600);

                await ErgazomenoiModel.updateOne(employeeScope, {
                    arxeio_apodoxhs_oron_atomikhs_symbashs_path: contractS3Key
                });

                contractPdfData = {
                    url: pdfUrl,
                    s3Key: contractS3Key,
                    showPreview: true
                };

                console.log('✅ [UPDATE] Contract PDF generated:', contractS3Key);
            } catch (pdfError) {
                console.error('⚠️ [UPDATE] Σφάλμα δημιουργίας PDF σύμβασης:', pdfError.message);
                contractPdfData = {
                    error: pdfError.message,
                    errorCode: pdfError.code || 'CONTRACT_PDF_GENERATION_FAILED',
                    showPreview: false
                };
            }
        } else {
            // ⏭️ Ο χρήστης ΔΕΝ ζήτησε δημιουργία σύμβασης — παράκαμψη
            console.log('⏭️ [UPDATE] Contract PDF generation skipped (create_contract=false)');
            contractPdfData = {
                showPreview: false,
                skipped: true
            };
        }
        // =========================================================================
        // ✅ 10) ΑΝΑΚΤΗΣΗ ΔΕΔΟΜΕΝΩΝ ΕΤΑΙΡΕΙΑΣ & ΥΠΟΚΑΤΑΣΤΗΜΑΤΟΣ
        // =========================================================================
        let company = null,
            ypokatasthmata = null,
            companyEmail = null,
            companyPhone = null,
            companyName = null,
            companyType = 'ΕΠΙΧΕΙΡΗΣΗ';

        try {
            const sessionCompanyInUse = req.session.companyInUse;
            company = await CompaniesModel.findById(sessionCompanyInUse).lean();

            companyEmail = company?.email || null;
            companyPhone = company?.thlefono || null;
            companyName = company
                ? `${company.eponymia || ''} ${company.firstname || ''}`.trim()
                : null;

            if (company?.eponymia && !(company.firstname || '').trim()) {
                companyType = 'ΕΤΑΙΡΕΙΑ';
            }
        } catch (e) {
            console.error('❌ [UPDATE] Σφάλμα κατά την ανάγνωση εταιρείας:', e.message);
        }

        // ✅ Ανάκτηση υποκαταστήματος (απαραίτητο για E3/WTO XML)
        try {
            ypokatasthmata = await YpokatasthmataModel.findOne({
                companykod_object: req.session.companyInUse,
                kodikos: updatedErgazomenos.ypokatasthma
            }).lean();

            if (!ypokatasthmata) {
                console.warn(
                    '⚠️ [UPDATE] No ypokatasthmata found for:',
                    updatedErgazomenos.ypokatasthma
                );
            }
        } catch (error) {
            console.error('❌ [UPDATE] Error fetching ypokatasthmata:', error.message);
            ypokatasthmata = null;
        }

        // =========================================================================
        // ✅ 11) ΔΗΜΙΟΥΡΓΙΑ E3 XML (ΕΡΓΑΝΗ) — Υπό συνθήκη
        // =========================================================================
        let e3XmlData = null;

        logger.debug('E3 Generation block reached (UPDATE)', {
            module: 'E3-XML-DEBUG',
            filesToUpdate,
            e3_flag: filesToUpdate?.e3_anaggelia_proslhpshs
        });

        if (filesToUpdate?.e3_anaggelia_proslhpshs === true) {
            logger.info('E3 XML generation requested (UPDATE)', {
                module: 'E3-XML',
                employee_kod: updatedErgazomenos.kodikos,
                company: company?.eponymia || 'N/A'
            });

            try {
                const { generateE3XML } = require('../../utils/xmlGenerators/e3N_v1Generator');

                const xmlResult = await generateE3XML(updatedErgazomenos, company, ypokatasthmata);

                logger.info('E3 XML generated successfully (UPDATE)', {
                    module: 'E3-XML',
                    s3_key: xmlResult.s3Key,
                    filename: xmlResult.filename
                });

                if (xmlResult.s3Key) {
                    const toRelativeUploadsPath = (p) => {
                        if (!p) return null;
                        if (p.startsWith('http://') || p.startsWith('https://')) {
                            p = new URL(p).pathname;
                        }
                        if (p.startsWith('file:///')) p = p.replace('file:///', '/');
                        p = p.replace(/\\/g, '/');
                        const idx = p.indexOf('/uploads/');
                        if (idx !== -1) return p.slice(idx + 1);
                        if (p.startsWith('/uploads/')) return p.slice(1);
                        if (p.startsWith('uploads/')) return p;
                        return null;
                    };

                    const relativePath = toRelativeUploadsPath(xmlResult.s3Url);

                    try {
                        const downloadUrl = await generatePresignedUrl(xmlResult.s3Key, 600);
                        e3XmlData = {
                            success: true,
                            s3Key: xmlResult.s3Key,
                            downloadUrl,
                            filename: xmlResult.filename,
                            relativePath
                        };
                        logger.info('[E3PATH] generated (UPDATE)', {
                            filename: e3XmlData.filename,
                            relativePath
                        });
                    } catch (urlError) {
                        e3XmlData = {
                            success: true,
                            s3Key: xmlResult.s3Key,
                            downloadUrl: null,
                            filename: xmlResult.filename,
                            relativePath,
                            urlError: urlError.message
                        };
                        logger.warn('[E3PATH] generated WITHOUT presigned URL (UPDATE)', {
                            filename: e3XmlData.filename,
                            urlError: urlError.message
                        });
                    }
                } else {
                    e3XmlData = {
                        success: false,
                        error: xmlResult.saveError || 'XML not saved'
                    };
                }
            } catch (e3Error) {
                logger.error('E3 XML generation failed (UPDATE)', {
                    module: 'E3-XML',
                    error: e3Error.message,
                    stack: e3Error.stack
                });
                e3XmlData = {
                    success: false,
                    error: e3Error.message
                };
            }
        } else {
            logger.info('E3 XML generation skipped (UPDATE — checkbox not checked)', {
                module: 'E3-XML',
                checkbox_value: filesToUpdate?.e3_anaggelia_proslhpshs
            });
        }

        // =========================================================================
        // ✅ 12) ΔΗΜΙΟΥΡΓΙΑ WTO XML (Ωράριο ΕΡΓΑΝΗ) — Υπό συνθήκη
        // =========================================================================
        let wtoXmlData = { success: false };

        const isWTOWeekRestSubmit =
            filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias === true &&
            filesToUpdate?.isPermanent === true &&
            filesToUpdate?.erganiUploadMethod === 'rest';

        if (
            (filesToUpdate?.schedules === true ||
                filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias === true) &&
            filesToUpdate?.isPermanent === true &&
            !isWTOWeekRestSubmit
        ) {
            try {
                logger.info('WTO XML generation requested (UPDATE — Οριστική)', {
                    module: 'WTO-XML',
                    employee_kod: updatedErgazomenos.kodikos,
                    company: company?.eponymia || 'N/A',
                    isPermanent: true
                });

                const { generateWtoXML } = require('../../utils/xmlGenerators/wtoGenerator');

                const schedulesForWto = await ProdhlomenaOrariaModel.find({
                    team: omadaErgasias,
                    company_kod: kodikosEtaireias,
                    kodikos: kodikosErgazomenoy,
                    hmeromhnia: mongoose.trusted({
                        $gte: new Date(formData.hmeromhnia_allaghs_orarioy_apo),
                        $lte: new Date(formData.hmeromhnia_allaghs_orarioy_eos)
                    })
                })
                    .sort({ hmeromhnia: 1 })
                    .lean();

                wtoXmlData = await generateWtoXML(
                    updatedErgazomenos,
                    company,
                    ypokatasthmata,
                    schedulesForWto
                );

                if (wtoXmlData.success) {
                    logger.info('WTO XML generated successfully (UPDATE)', {
                        module: 'WTO-XML',
                        s3_key: wtoXmlData.s3Key,
                        filename: wtoXmlData.filename
                    });
                }
            } catch (wtoError) {
                logger.error('WTO XML generation failed (UPDATE)', {
                    module: 'WTO-XML',
                    error: wtoError.message
                });
                wtoXmlData = { success: false, error: wtoError.message };
            }
        } else {
            logger.info('WTO XML generation skipped (UPDATE — checkbox not checked)', {
                module: 'WTO-XML',
                checkbox_value: filesToUpdate?.schedules,
                isPermanent: filesToUpdate?.isPermanent
            });
        }

        // =====================================================================
        // ✅ CONDITIONAL MA XML GENERATION (Μεταβολή Στοιχείων Εργασιακής Σχέσης)
        // =====================================================================

        let maXmlData = null;

        const wantsMA =
            filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs === true ||
            filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs_daneizomenoy_prosopikoy === true ||
            filesToUpdate?.ma_217 === true ||
            filesToUpdate?.ma_222 === true;

        if (wantsMA) {
            logger.info('MA XML generation requested', {
                module: 'MA-XML',
                employee_kod: updatedErgazomenos.kodikos,
                company: company?.eponymia || 'N/A',
                type: filesToUpdate?.ma_222
                    ? 'ΛΥΣΗ ΣΥΜΒΑΣΗΣ ΟΡΙΣΜΕΝΟΥ ΧΡΟΝΟΥ'
                    : filesToUpdate?.ma_217
                      ? 'ΟΙΚΕΙΟΘΕΛΗΣ ΑΠΟΧΩΡΗΣΗ'
                      : filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs
                        ? 'ΜΕΤΑΒΟΛΗ'
                        : 'ΜΕΤΑΒΟΛΗ ΔΑΝΕΙΖΟΜΕΝΟΥ'
            });

            try {
                const formData = req.body.formData || {};

                let maResult;
                let maProcessCode;

                if (filesToUpdate?.ma_222 === true) {
                    maProcessCode = '222';

                    const hmeromhniaApoxorhshs =
                        formData.hmeromhnia_apoxorhshs ||
                        formData.hmeromhnia_apoxwrhshs ||
                        updatedErgazomenos.hmeromhnia_apoxorhshs ||
                        updatedErgazomenos.hmeromhnia_apoxwrhshs ||
                        '';

                    const hmeromhniaLhxhsSymbashs =
                        formData.hmeromhnia_lhxhs_symbashs ||
                        updatedErgazomenos.hmeromhnia_lhxhs_symbashs ||
                        '';

                    const logosPeratosis =
                        formData.logos_peratoshs_stathera ||
                        formData.logos_peratoshs ||
                        formData.logos_peratosis ||
                        updatedErgazomenos.logos_peratosis ||
                        updatedErgazomenos.logos_peratoshs ||
                        '0';

                    const logosPeratosisComments =
                        formData.parathrhseis_peratoshs ||
                        updatedErgazomenos.parathrhseis_peratosis ||
                        '';

                    maResult = await generateE7NXML(updatedErgazomenos, company, ypokatasthmata, {
                        hmeromhnia_lhxhs_symbashs: hmeromhniaLhxhsSymbashs,
                        hmeromhnia_apoxorhshs: hmeromhniaApoxorhshs,
                        logosperatosis: logosPeratosis,
                        logosperatosiscomments: logosPeratosisComments,
                        processCode: maProcessCode
                    });
                } else if (filesToUpdate?.ma_217 === true) {
                    // const { generateE5NXML } = require('../../utils/xmlGenerators/e5N_v1Generator');
                    const {
                        generateE5NPdf
                    } = require('../../utils/pdfGenerators/e5nTemplatePdfGenerator');

                    maProcessCode = '217';

                    const hmeromhniaApoxwrhshs =
                        formData.hmeromhnia_apoxorhshs ||
                        formData.hmeromhnia_apoxwrhshs ||
                        updatedErgazomenos.hmeromhnia_apoxorhshs ||
                        updatedErgazomenos.hmeromhnia_apoxwrhshs ||
                        updatedErgazomenos.hmeromhnia_apoxorisis ||
                        updatedErgazomenos.apoxwrisidate ||
                        '';

                    const e5PdfResult = await generateE5NPdf(
                        updatedErgazomenos,
                        company,
                        ypokatasthmata,
                        {
                            hmeromhnia_apoxwrhshs: hmeromhniaApoxwrhshs
                        }
                    );

                    if (!e5PdfResult?.success || !e5PdfResult?.s3Key) {
                        throw new Error(
                            e5PdfResult?.error ||
                                'Αποτυχία δημιουργίας PDF εντύπου Ε5Ν για επισύναψη στο XML.'
                        );
                    }

                    maResult = await generateE5NXML(updatedErgazomenos, company, ypokatasthmata, {
                        hmeromhnia_apoxwrhshs: hmeromhniaApoxwrhshs,
                        e5_pdf_path: e5PdfResult.s3Key,
                        processCode: maProcessCode
                    });
                } else {
                    const {
                        generateMAXML
                    } = require('../../utils/xmlGenerators/e3_MA_v1Generator');

                    maProcessCode = filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs ? '230' : '231';

                    maResult = await generateMAXML(updatedErgazomenos, company, ypokatasthmata, {
                        hmeromhnia_metabolhs: formData.hmeromhnia_metabolhs || '',
                        processCode: maProcessCode
                    });
                }

                maXmlData = {
                    success: true,
                    xml: maResult.xml,
                    s3Key: maResult.s3Key,
                    s3Url: maResult.s3Url,
                    relativePath: maResult.relativePath,
                    downloadUrl: maResult.downloadUrl,
                    filename: maResult.filename,
                    processCode: maProcessCode
                };

                logger.info('MA XML generated successfully', {
                    module: 'MA-XML',
                    processCode: maProcessCode,
                    s3_key: maResult.s3Key,
                    filename: maResult.filename
                });
            } catch (maError) {
                logger.error('MA XML generation failed', {
                    module: 'MA-XML',
                    error: maError.message
                });
                maXmlData = { success: false, error: maError.message };
            }
        } else {
            logger.info('MA XML generation skipped', {
                module: 'MA-XML',
                e3_metaboles: filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs,
                e3_metaboles_daneizomenoy:
                    filesToUpdate?.e3_metaboles_ergasiakhs_sxeshs_daneizomenoy_prosopikoy
            });
        }

        // =========================================================================
        // ✅ 13) ΤΕΛΙΚΟ RESPONSE
        // =========================================================================
        let deferredDocumentStatus = null;
        if (maintenanceResult?.externalActionsAllowed === true && maintenanceResult?.idempotencyKey) {
            const results = [
                ...pdfResults.map(item => ({ type: item.documentType, success: item.success === true })),
                ...(filesToUpdate?.create_contract === true ? [{ type: 'CONTRACT_PDF', success: Boolean(contractPdfData?.s3Key) }] : []),
                ...[['E3_XML', e3XmlData, filesToUpdate?.e3_anaggelia_proslhpshs === true],
                    ['WTO_XML', wtoXmlData, (filesToUpdate?.schedules === true || filesToUpdate?.wto_pshfiakh_organosh_xronoy_ergasias === true) && filesToUpdate?.isPermanent === true && !isWTOWeekRestSubmit],
                    ['MA_XML', maXmlData, wantsMA]]
                    .filter(([,result,selected]) => result && selected).map(([type,result]) => ({ type, success: result.success === true,
                        locations: [result.s3Key, result.s3Url, result.relativePath, result.downloadUrl].filter(Boolean) }))
            ];
            try {
                deferredDocumentStatus = await require('../../services/ergazomenoi/employeeDeferredExternalActionService').updateAction({
                    scope: { team: omadaErgasias, company_kod: kodikosEtaireias, kodikos: kodikosErgazomenoy },
                    employeeId: ergazomenoiId, actorUserId: req.session?.userId,
                    key: maintenanceResult.idempotencyKey, documents: results });
            } catch {
                deferredDocumentStatus = { status: 'UNKNOWN', message: 'Ο εργαζόμενος αποθηκεύτηκε, αλλά δεν επιβεβαιώθηκε η καταγραφή όλων των εγγράφων. ' +
                    '1. Ελέγξτε τα έγγραφα του εργαζομένου. 2. Μην επαναλάβετε ολόκληρη την αποθήκευση για υποβολή. Κωδικός αναφοράς: DOCUMENT_RESULT_UNCERTAIN.' };
            }
        }
        return res.json({
            success: true,
            message: maintenanceResult?.historyDeferred === true
                ? 'Ο εργαζόμενος αποθηκεύτηκε. Το Ιστορικό δεν ενημερώθηκε και διατηρείται η αρχική εκκρεμότητα. Οι επιλεγμένες ενέργειες εγγράφων και ΕΡΓΑΝΗ έχουν χωριστό αποτέλεσμα.'
                : maintenanceResult?.historyAlreadyClean === true
                ? 'Η αποθήκευση ολοκληρώθηκε. Τα στοιχεία του εργαζομένου ενημερώθηκαν. Το Ιστορικό ελέγχθηκε και ήταν ήδη σωστό· δεν χρειάστηκε καμία ιστορική μεταβολή.'
                : maintenanceResult?.historyUpdated
                ? 'Η αποθήκευση ολοκληρώθηκε. Ενημερώθηκαν τα στοιχεία του εργαζομένου και το Ιστορικό.'
                : 'Η αποθήκευση ολοκληρώθηκε. Ενημερώθηκαν τα στοιχεία του εργαζομένου.',
            employeeUpdated: maintenanceResult?.employeeUpdated === true,
            historyDeferred: maintenanceResult?.historyDeferred === true,
            externalActionsAllowed: maintenanceResult?.externalActionsAllowed === true,
            idempotencyKey: maintenanceResult?.idempotencyKey || null,
            pendingHistory: maintenanceResult?.pendingHistory || null,
            protectedHistoryCount: maintenanceResult?.protectedHistoryCount,
            deferredDocumentStatus,
            historyChecksum: maintenanceResult?.historyChecksum,
            employeeStateToken: SaveState.employeeStateToken(maintenanceResult?.employee),
            historyUpdated: maintenanceResult?.historyUpdated === true,
            ambiguousHistoryPreserved: maintenanceResult?.ambiguousHistoryPreserved === true,
            historyStatus: maintenanceResult?.historyStatus || null,
            historyAccessMode: maintenanceResult?.historyAccessMode || null,
            historyAlreadyClean: maintenanceResult?.historyAlreadyClean === true,
            historyPreservationReason: maintenanceResult?.historyPreservationReason || null,
            historyChangedRows: maintenanceResult?.historyChangedRows || 0,
            lifecycleOperation: maintenanceResult?.lifecycleOperation || null,
            automaticReconstructionApplied,
            data: {
                _id: ergazomenoiId,
                oristikh_enhmerosh: true,
                kodikos: updatedErgazomenos.kodikos,
                eponymo: updatedErgazomenos.eponymo,
                onoma: updatedErgazomenos.onoma,
                email: updatedErgazomenos.email,
                fylo: updatedErgazomenos.fylo,
                yphkoothta: updatedErgazomenos.yphkoothta,
                arxeio_apodoxhs_oron_atomikhs_symbashs_path:
                    updatedErgazomenos.arxeio_apodoxhs_oron_atomikhs_symbashs_path,
                arxeio_apodoxhs_oysiodon_oron_path:
                    updatedErgazomenos.arxeio_apodoxhs_oysiodon_oron_path,
                bibliario_anhlikoy_path: updatedErgazomenos.bibliario_anhlikoy_path,
                arxeio_symbashs_daneismoy_path: updatedErgazomenos.arxeio_symbashs_daneismoy_path,
                arxeio_nomimopoihtikon_eggrafon_path:
                    updatedErgazomenos.arxeio_nomimopoihtikon_eggrafon_path
            },
            pdfResults,
            contractPdf: contractPdfData,
            e3XmlData,
            wtoXmlData,
            maXmlData,
            companyEmail,
            companyPhone,
            companyName,
            companyType,
            redirectUrl: '/ergazomenoi/ergazomenoi',
            waitingForPdfConfirmation: true
        });
    };

    static deleteErgazomenoi = async (req, res) => {
        try {
            console.log('🗑️  [DELETE-EMPLOYEE] Starting deletion for ID:', req.params.id);

            const ergazomenoiData = await ErgazomenoiModel.findOne({ _id: req.params.id });

            if (!ergazomenoiData) {
                console.log('❌ [DELETE-EMPLOYEE] Employee not found');
                return res.status(404).json({ success: false, message: 'Εργαζόμενος δεν βρέθηκε' });
            }

            const team = ergazomenoiData.team;
            const company = ergazomenoiData.company_kod;
            const kodikos = ergazomenoiData.kodikos;
            const employeeId = req.params.id; // MongoDB _id
            const { loanRecordCondition, lockedLoanError } = require('../../utils/ergazomenoi/employmentLoanRecordProtection');
            if (await ProdhlomenaOrariaModel.exists({ team, company_kod: company, kodikos, ...loanRecordCondition(true) })) {
                return res.status(409).json({ success: false, message: lockedLoanError().message });
            }

            console.log('📋 [DELETE-EMPLOYEE] Employee data:', {
                employeeId,
                team,
                company,
                kodikos
            });

            // =====================================================================
            // ✅ GET COMPANY DATA (ONCE, USED BY BOTH XML & CONTRACT DELETION)
            // =====================================================================

            let companyKod = 'UNKNOWN';
            let companyName = 'UNKNOWN';

            try {
                const { CompaniesModel } = require('../../models/companies');
                const companyData = await CompaniesModel.findById(company).lean();

                companyKod = companyData?.kod || 'UNKNOWN';
                companyName =
                    companyData?.eponymia?.replace(/\s+/g, '_').substring(0, 50) || 'UNKNOWN';

                console.log('📋 [DELETE-EMPLOYEE] Company kod:', companyKod);
                console.log('📋 [DELETE-EMPLOYEE] Company name:', companyName);
            } catch (e) {
                console.error('❌ [DELETE-EMPLOYEE] Failed to get company data:', e.message);
            }

            // =====================================================================
            // ✅ DELETE XML FILES FROM S3 (E3N & WTO_weekly)
            // =====================================================================

            try {
                console.log(`🔍 [DELETE-EMPLOYEE] Calling deleteXmlFilesForEmployee...`);

                const { deleteXmlFilesForEmployee } = require('../../utils/s3Helper');

                const deletionResult = await deleteXmlFilesForEmployee(employeeId, {
                    team,
                    companyKod,
                    companyName
                });

                console.log(`✅ [DELETE-EMPLOYEE] XML deletion result:`, deletionResult);
            } catch (xmlError) {
                console.error(`❌ [DELETE-EMPLOYEE] Failed to delete XML files:`, xmlError.message);
            }

            // =====================================================================
            // ✅ DELETE CONTRACT PDF FILES
            // =====================================================================

            try {
                console.log(`🔍 [DELETE-EMPLOYEE] Calling deleteContractsForEmployee...`);

                const { deleteContractsForEmployee } = require('../../utils/s3Helper');

                const contractDeletionResult = await deleteContractsForEmployee(employeeId, {
                    team,
                    companyKod,
                    companyName
                });

                console.log(
                    `✅ [DELETE-EMPLOYEE] Contract deletion result:`,
                    contractDeletionResult
                );
            } catch (contractError) {
                console.error(
                    `❌ [DELETE-EMPLOYEE] Failed to delete contracts:`,
                    contractError.message
                );
            }

            // =====================================================================
            // ✅ DELETE EMPLOYEE FROM DATABASE
            // =====================================================================

            console.log('🗑️  [DELETE-EMPLOYEE] Deleting from database...');

            await deleteEmployeeAndEmploymentHistory({
                scope: { team, company_kod: company, kodikos },
                employeeId: String(req.params.id)
            });

            await ProdhlomenaOrariaModel.deleteMany({
                team: team,
                company_kod: company,
                kodikos: kodikos
            });

            console.log(`✅ [DELETE-EMPLOYEE] Employee deleted: ${kodikos} (${employeeId})`);

            res.json({ success: true, redirectUrl: '/ergazomenoi/ergazomenoi' });
        } catch (error) {
            console.error('❌ [DELETE-EMPLOYEE] Error:', error);
            console.error('   Stack:', error.stack);
            res.status(500).json({ success: false, message: error.message });
        }
    };

    // ======================================================================
    // ✅ GET ERGAZOMENOS BY ID (with presigned PDF URLs)
    // ======================================================================
    static getErgazomenosById = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;

            const ergazomenos = await ErgazomenoiModel.findOne({
                _id: ergazomenosId,
                team: req.session?.userTeam,
                company_kod: req.session?.companyInUse
            });

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Εργαζόμενος δεν βρέθηκε'
                });
            }

            // ✅ Add presigned URLs for PDFs
            const ergazomenosWithUrls = await addPdfUrlsToErgazomenos(ergazomenos);

            return res.status(200).json({
                success: true,
                data: ergazomenosWithUrls
            });
        } catch (error) {
            console.error('❌ Error fetching ergazomenos:', error);
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα server'
            });
        }
    };

    // ======================================================================
    // ✅ GET ALL ERGAZOMENOI (with presigned PDF URLs)
    // ======================================================================
    static getAllErgazomenoiWithUrls = async (req, res) => {
        try {
            const companyId = req.session.companyInUse;
            const sessionTeam = req.session.userTeam;

            const ergazomenoi = await ErgazomenoiModel.find({
                team: sessionTeam,
                company_kod: companyId
            });

            // ✅ Add presigned URLs for all ergazomenoi
            const ergazomenoiWithUrls = await Promise.all(
                ergazomenoi.map((erg) => addPdfUrlsToErgazomenos(erg))
            );

            return res.status(200).json({
                success: true,
                data: ergazomenoiWithUrls
            });
        } catch (error) {
            console.error('❌ Error fetching ergazomenoi:', error);
            return res.status(500).json({
                success: false,
                message: 'Σφάλμα server'
            });
        }
    };

    static forologikesKlimakes = async (req, res) => {
        try {
            const incomingValue = req.body?.kodikos ?? req.body?.forologikh_klimaka;
            const resolved = buildForologikhKlimakaLookup(
                incomingValue,
                req.session?.yearInUse
            );

            if (!resolved) {
                return res.status(400).json({ success: false, message: 'Missing data' });
            }

            // READ from ForologikesKlimakesModel
            const taxScale = await ForologikesKlimakesModel.findOne({
                xrhsh: resolved.xrhsh,
                kodikos: resolved.kodikos
            });

            if (taxScale) {
                return res.json({
                    success: true,
                    kodikos: resolved.kodikos,
                    xrhsh: resolved.xrhsh,
                    taxScale: {
                        perigrafh: taxScale.perigrafh
                    }
                });
            } else {
                return res.json({
                    success: false,
                    kodikos: resolved.kodikos,
                    xrhsh: resolved.xrhsh,
                    taxScale: null
                });
            }
        } catch (error) {
            console.error(error);
            return res.status(500).json({ success: false, message: 'Server error' });
        }
    };

    static escapeRegExp(string) {
        return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // Διαφυγή όλων των ειδικών χαρακτήρων
    }

    static viewAllodapoiPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).send('Μη έγκυρο ID εργαζόμενου.');
            }

            const query = {
                _id: ergazomenosId
            };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('arxeio_nomimopoihtikon_eggrafon_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).send('Δεν βρέθηκε ο εργαζόμενος.');
            }

            const pdfUrl = await buildVerifiedPdfUrl(
                ergazomenos.arxeio_nomimopoihtikon_eggrafon_path
            );

            if (!pdfUrl) {
                return res.status(404).send('Δεν βρέθηκε PDF νομιμοποιητικών εγγράφων.');
            }

            const escapeHtml = (value) =>
                String(value ?? '').replace(/[&<>"']/g, (char) => {
                    return {
                        '&': '&amp;',
                        '<': '&lt;',
                        '>': '&gt;',
                        '"': '&quot;',
                        "'": '&#39;'
                    }[char];
                });

            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');

            return res.send(`
<!doctype html>
<html lang="el">
    <head>
        <meta charset="utf-8">
        <title>Προβολή PDF Αρχείου</title>
        <style>
            html,
            body {
                margin: 0;
                padding: 0;
                width: 100%;
                height: 100%;
                overflow: hidden;
                font-family: Arial, sans-serif;
                background: #2f2f2f;
            }

            .pdf-toolbar {
                height: 52px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 0 16px;
                box-sizing: border-box;
                background: #212529;
                color: #ffffff;
                border-bottom: 1px solid rgba(255, 255, 255, 0.15);
            }

            .pdf-title {
                font-size: 15px;
                font-weight: 600;
                overflow: hidden;
                white-space: nowrap;
                text-overflow: ellipsis;
            }

            .pdf-close-btn {
                border: 0;
                border-radius: 8px;
                padding: 8px 16px;
                background: #dc3545;
                color: #ffffff;
                font-size: 14px;
                font-weight: 600;
                cursor: pointer;
            }

            .pdf-close-btn:hover {
                background: #bb2d3b;
            }

            .pdf-frame {
                width: 100%;
                height: calc(100vh - 52px);
                border: 0;
                background: #ffffff;
            }

            .close-warning {
                display: none;
                position: fixed;
                top: 64px;
                right: 16px;
                max-width: 360px;
                padding: 12px 14px;
                border-radius: 10px;
                background: #fff3cd;
                color: #664d03;
                box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
                font-size: 14px;
                z-index: 1000;
            }
        </style>
    </head>
    <body>
        <div class="pdf-toolbar">
            <div class="pdf-title">
                Προβολή pdf Αρχείου Νομιμοποιητικών Εγγράφων
            </div>

            <button
                type="button"
                id="closePdfTab"
                class="pdf-close-btn">
                Κλείσιμο
            </button>
        </div>

        <div id="closeWarning" class="close-warning">
            Ο browser δεν επέτρεψε το αυτόματο κλείσιμο του tab. Κλείσε το tab από το X του browser.
        </div>

        <iframe
            class="pdf-frame"
            src="${escapeHtml(pdfUrl)}"
            title="PDF Αρχείο Νομιμοποιητικών Εγγράφων">
        </iframe>

        <script src="/static/js/ergazomenoi/genika/allodapoiPdfViewer.js" defer></script>
    </body>
</html>
        `);
        } catch (error) {
            console.error('❌ [VIEW-ALLODAPOI-PDF] Error:', error);

            return res.status(500).send('Σφάλμα κατά την προβολή του PDF.');
        }
    };

    static deleteAllodapoiPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εργαζόμενου.'
                });
            }

            const query = {
                _id: ergazomenosId
            };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('arxeio_nomimopoihtikon_eggrafon_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος.'
                });
            }

            const oldS3Key = ergazomenos.arxeio_nomimopoihtikon_eggrafon_path;

            await ErgazomenoiModel.updateOne(query, {
                $set: {
                    arxeio_nomimopoihtikon_eggrafon_path: ''
                }
            });

            if (
                oldS3Key &&
                String(oldS3Key).trim() !== '' &&
                !String(oldS3Key).startsWith('http://') &&
                !String(oldS3Key).startsWith('https://')
            ) {
                try {
                    await deletePdf(String(oldS3Key).trim());
                } catch (deleteError) {
                    console.error('⚠️ [DELETE-ALLODAPOI-PDF] S3 delete failed:', deleteError);
                }
            }

            return res.json({
                success: true,
                message: 'Το PDF διαγράφηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('❌ [DELETE-ALLODAPOI-PDF] Error:', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά τη διαγραφή του PDF.'
            });
        }
    };

    static viewBibliarioAnhlikoyPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).send('Μη έγκυρο ID εργαζόμενου.');
            }

            const query = {
                _id: ergazomenosId
            };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('bibliario_anhlikoy_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).send('Δεν βρέθηκε ο εργαζόμενος.');
            }

            const pdfUrl = await buildVerifiedPdfUrl(ergazomenos.bibliario_anhlikoy_path);

            if (!pdfUrl) {
                return res.status(404).send('Δεν βρέθηκε PDF βιβλιαρίου ανηλίκου.');
            }

            const escapeHtml = (value) =>
                String(value ?? '')
                    .replace(/&/g, '&amp;')
                    .replace(/</g, '&lt;')
                    .replace(/>/g, '&gt;')
                    .replace(/"/g, '&quot;')
                    .replace(/'/g, '&#39;');

            // Στέλνουμε HTML viewer (όπως κάναμε για allodapoi), με loader-close messaging support
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');

            return res.send(`
<!doctype html>
<html lang="el">
    <head>
        <meta charset="utf-8">
        <title>Προβολή PDF Βιβλιαρίου Ανηλίκου</title>
        <style>
            html,
            body {
                margin: 0;
                padding: 0;
                width: 100%;
                height: 100%;
                overflow: hidden;
                font-family: Arial, sans-serif;
                background: #2f2f2f;
            }

            .pdf-toolbar {
                height: 52px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 0 16px;
                box-sizing: border-box;
                background: #212529;
                color: #ffffff;
                border-bottom: 1px solid rgba(255, 255, 255, 0.15);
            }

            .pdf-title {
                font-size: 15px;
                font-weight: 600;
                overflow: hidden;
                white-space: nowrap;
                text-overflow: ellipsis;
            }

            .pdf-close-btn {
                border: 0;
                border-radius: 8px;
                padding: 8px 16px;
                background: #dc3545;
                color: #ffffff;
                font-size: 14px;
                font-weight: 600;
                cursor: pointer;
            }

            .pdf-close-btn:hover {
                background: #bb2d3b;
            }

            .pdf-frame {
                width: 100%;
                height: calc(100vh - 52px);
                border: 0;
                background: #ffffff;
            }

            .close-warning {
                display: none;
                position: fixed;
                top: 64px;
                right: 16px;
                max-width: 360px;
                padding: 12px 14px;
                border-radius: 10px;
                background: #fff3cd;
                color: #664d03;
                box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
                font-size: 14px;
                z-index: 1000;
            }
        </style>
    </head>
    <body>
        <div class="pdf-toolbar">
            <div class="pdf-title">Προβολή PDF Βιβλιαρίου Ανηλίκου</div>
            <button id="closePdfTab" class="pdf-close-btn">Κλείσιμο</button>
        </div>

        <div id="closeWarning" class="close-warning">
            Ο browser δεν επέτρεψε το αυτόματο κλείσιμο του tab. Κλείσε το tab από το X του browser.
        </div>

        <iframe class="pdf-frame" src="${escapeHtml(pdfUrl)}" title="PDF Βιβλιαρίου Ανηλίκου"></iframe>

        <script src="/static/js/ergazomenoi/genika/anhlikoiPdfViewer.js" defer></script>
    </body>
</html>
    `);
        } catch (error) {
            console.error('❌ [VIEW-BIBLIARIO-ANHLIKOU-PDF] Error:', error);
            return res.status(500).send('Σφάλμα κατά την προβολή του PDF.');
        }
    };

    static deleteBibliarioAnhlikoyPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εργαζόμενου.'
                });
            }

            const query = { _id: ergazomenosId };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('bibliario_anhlikoy_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος.'
                });
            }

            const oldS3Key = ergazomenos.bibliario_anhlikoy_path;

            await ErgazomenoiModel.updateOne(query, {
                $set: {
                    bibliario_anhlikoy_path: ''
                }
            });

            if (
                oldS3Key &&
                String(oldS3Key).trim() !== '' &&
                !String(oldS3Key).startsWith('http://') &&
                !String(oldS3Key).startsWith('https://')
            ) {
                try {
                    await deletePdf(String(oldS3Key).trim());
                } catch (deleteError) {
                    console.error('⚠️ [DELETE-ANHLIKOI-PDF] S3 delete failed:', deleteError);
                }
            }

            return res.json({
                success: true,
                message: 'Το PDF βιβλιαρίου ανηλίκου διαγράφηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('❌ [DELETE-ANHLIKOI-PDF] Error:', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά τη διαγραφή του PDF βιβλιαρίου ανηλίκου.'
            });
        }
    };

    static viewSymbashDaneismoyPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).send('Μη έγκυρο ID εργαζόμενου.');
            }

            const query = {
                _id: ergazomenosId
            };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('arxeio_symbashs_daneismoy_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).send('Δεν βρέθηκε ο εργαζόμενος.');
            }

            const pdfUrl = await buildVerifiedPdfUrl(ergazomenos.arxeio_symbashs_daneismoy_path);

            if (!pdfUrl) {
                return res.status(404).send('Δεν βρέθηκε PDF σύμβασης δανεισμού.');
            }

            const escapeHtml = (value) =>
                String(value ?? '').replace(/[&<>"']/g, (char) => {
                    return {
                        '&': '&amp;',
                        '<': '&lt;',
                        '>': '&gt;',
                        '"': '&quot;',
                        "'": '&#39;'
                    }[char];
                });

            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');

            return res.send(`
<!doctype html>
<html lang="el">
    <head>
        <meta charset="utf-8">
        <title>Προβολή PDF Σύμβασης Δανεισμού</title>
        <style>
            html,
            body {
                margin: 0;
                padding: 0;
                width: 100%;
                height: 100%;
                overflow: hidden;
                font-family: Arial, sans-serif;
                background: #2f2f2f;
            }

            .pdf-toolbar {
                height: 52px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 0 16px;
                box-sizing: border-box;
                background: #212529;
                color: #ffffff;
                border-bottom: 1px solid rgba(255, 255, 255, 0.15);
            }

            .pdf-title {
                font-size: 15px;
                font-weight: 600;
                overflow: hidden;
                white-space: nowrap;
                text-overflow: ellipsis;
            }

            .pdf-close-btn {
                border: 0;
                border-radius: 8px;
                padding: 8px 16px;
                background: #dc3545;
                color: #ffffff;
                font-size: 14px;
                font-weight: 600;
                cursor: pointer;
            }

            .pdf-close-btn:hover {
                background: #bb2d3b;
            }

            .pdf-frame {
                width: 100%;
                height: calc(100vh - 52px);
                border: 0;
                background: #ffffff;
            }

            .close-warning {
                display: none;
                position: fixed;
                top: 64px;
                right: 16px;
                max-width: 360px;
                padding: 12px 14px;
                border-radius: 10px;
                background: #fff3cd;
                color: #664d03;
                box-shadow: 0 4px 18px rgba(0, 0, 0, 0.25);
                font-size: 14px;
                z-index: 1000;
            }
        </style>
    </head>

    <body>
        <div class="pdf-toolbar">
            <div class="pdf-title">
                Προβολή pdf Αρχείου Σύμβασης Δανεισμού
            </div>

            <button
                type="button"
                id="closePdfTab"
                class="pdf-close-btn">
                Κλείσιμο
            </button>
        </div>

        <div id="closeWarning" class="close-warning">
            Ο browser δεν επέτρεψε το αυτόματο κλείσιμο του tab. Κλείσε το tab από το X του browser.
        </div>

        <iframe
            class="pdf-frame"
            src="${escapeHtml(pdfUrl)}"
            title="PDF Αρχείο Σύμβασης Δανεισμού">
        </iframe>

        <script src="/static/js/ergazomenoi/genika/symbashDaneismoyPdfViewer.js" defer></script>
    </body>
</html>
        `);
        } catch (error) {
            console.error('❌ [VIEW-SYMBASH-DANEISMOY-PDF] Error:', error);

            return res.status(500).send('Σφάλμα κατά την προβολή του PDF σύμβασης δανεισμού.');
        }
    };

    static deleteSymbashDaneismoyPdf = async (req, res) => {
        try {
            const ergazomenosId = req.params.id;
            const companyId = req.session?.companyInUse;

            if (!ergazomenosId || !ObjectId.isValid(ergazomenosId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Μη έγκυρο ID εργαζόμενου.'
                });
            }

            const query = { _id: ergazomenosId };

            if (companyId) {
                query.company_kod = companyId;
            }

            const ergazomenos = await ErgazomenoiModel.findOne(query)
                .select('arxeio_symbashs_daneismoy_path')
                .lean();

            if (!ergazomenos) {
                return res.status(404).json({
                    success: false,
                    message: 'Δεν βρέθηκε ο εργαζόμενος.'
                });
            }

            const oldS3Key = ergazomenos.arxeio_symbashs_daneismoy_path;

            await ErgazomenoiModel.updateOne(query, {
                $set: {
                    arxeio_symbashs_daneismoy_path: ''
                }
            });

            if (
                oldS3Key &&
                String(oldS3Key).trim() !== '' &&
                !String(oldS3Key).startsWith('http://') &&
                !String(oldS3Key).startsWith('https://')
            ) {
                try {
                    await deletePdf(String(oldS3Key).trim());
                } catch (deleteError) {
                    console.error(
                        '⚠️ [DELETE-SYMBASH-DANEISMOY-PDF] S3 delete failed:',
                        deleteError
                    );
                }
            }

            return res.json({
                success: true,
                message: 'Το PDF σύμβασης δανεισμού διαγράφηκε επιτυχώς.'
            });
        } catch (error) {
            console.error('❌ [DELETE-SYMBASH-DANEISMOY-PDF] Error:', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά τη διαγραφή του PDF σύμβασης δανεισμού.'
            });
        }
    };

    static highlightText(text, term) {
        if (!text) return ''; // Επιστρέφει ένα κενό string αν το text είναι falsy (π.χ., undefined, null, '')
        const highlightStartTag = "<span class='highlight'>";
        const highlightEndTag = '</span>';

        const escapedTerm = this.escapeRegExp(term);

        const regex = new RegExp(`(${escapedTerm})`, 'gi');
        // const regex = new RegExp(`(${term})`, "gi");
        const highlightedText = text.replace(regex, `${highlightStartTag}$1${highlightEndTag}`);
        return highlightedText;
    }
}

module.exports = ergazomenoiController;
module.exports.getErgazomenosById = ergazomenoiController.getErgazomenosById;
module.exports.getAllErgazomenoiWithUrls = ergazomenoiController.getAllErgazomenoiWithUrls;
module.exports.uploadE3ToErganh = ergazomenoiController.uploadE3ToErganh;
module.exports.uploadMAToErganh = ergazomenoiController.uploadMAToErganh;

module.exports.viewAllodapoiPdf = ergazomenoiController.viewAllodapoiPdf;
module.exports.viewBibliarioAnhlikoyPdf = ergazomenoiController.viewBibliarioAnhlikoyPdf;
module.exports.viewSymbashDaneismoyPdf = ergazomenoiController.viewSymbashDaneismoyPdf;

module.exports.deleteAllodapoiPdf = ergazomenoiController.deleteAllodapoiPdf;
module.exports.deleteBibliarioAnhlikoyPdf = ergazomenoiController.deleteBibliarioAnhlikoyPdf;
module.exports.deleteSymbashDaneismoyPdf = ergazomenoiController.deleteSymbashDaneismoyPdf;

// Apply server authorization to all employee form entry points, including direct HTTP access.
require('../../services/ergazomenoi/employeeFormTabHttpPolicy').secureEmployeeTabControllers(module.exports);
