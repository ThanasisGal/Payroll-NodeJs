const { assertErganiScopeCurrent, pendingResultResponse } = require('../../services/ergazomenoi/erganiResultFreshnessService');
const { finalizedEmployeeFilter } = require('./../../utils/ergazomenoi/finalizedEmployeeFilter');
const mongoose = require('mongoose');
const { exec } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const fs = require('fs-extra');
const { PDFDocument } = require('pdf-lib');

const Models_A = require('../../models/stathera_arxeia');
const Models_B = require('../../models/privileges');
const Models_C = require('../../models/companies');
const Models_D = require('../../models/ergazomenoi');
const Models_E = require('../../models/kinhseis');

const {
    KathestosApasxolhshsModel,
    SxeseisErgasiasModel,
    OikogeneiakhKatastashModel,
    TypoiErgazomenonModel,
    Typoi_ApodoxonModel,
    ArgiesModel,
    GenikesParametroiModel,
    AsfalistikesKlaseisModel,
    KrathseisModel,
    PosostaKrathseonModel,
    KathgoriesAdeiasModel
} = Models_A;

const { UserPrivilegesModel } = Models_B;

const { CompaniesModel, AntistoixiseisModel } = Models_C;

const { ErgazomenoiModel, OrariaModel, ProdhlomenaOrariaModel } = Models_D;

// Το ApoysiesModel δεν χρησιμοποιείται πλέον στις Απασχολήσεις.
// Οι ώρες απουσίας διαβάζονται από ProdhlomenaOrariaModel.ores_apoysias_apologistika.
const { ApasxolhseisModel, AstheneiesModel } = Models_E;
const phaseDetectorService = require('../../services/kinhseis/phaseDetectorService');
const {
    generateAndSaveWorkFactsForEmployeePeriod,
    findWorkFactsSnapshot,
    loadPayrollWeeklyTimeSettlements,
    resolveWorkFactsAsOfContext
} = require('../../services/kinhseis/workFactsPrecalcService');
const {
    generateWorkFactsForCompanyPeriod,
    startWorkFactsBatchJob,
    getWorkFactsBatchJobStatus
} = require('../../services/kinhseis/workFactsBatchService');
const {
    getAvailablePayrollPrecalcSchedulerSlots,
    reservePayrollPrecalcSchedulerSlot,
    configurePayrollPrecalcSchedulerSlotForSetting
} = require('../../services/kinhseis/workFactsSchedulerSlotService');
const {
    buildPayrollCalculationUnitsPreview
} = require('../../services/kinhseis/payrollCalculationUnitsPreviewService');

// Έλεγχος αν είμαστε σε παραγωγή (production)
const isProduction = process.env.NODE_ENV === 'production';

const host = process.env.HOST || 'localhost';
const port = process.env.PORT || 5000;

function normalizeSnapshotDateParam(value) {
    const raw = String(value || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';

    const [year, month, day] = raw.split('-').map((part) => Number.parseInt(part, 10));
    const date = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));

    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        return '';
    }

    return raw;
}

function resolveRequestWorkFactsAsOfContext(req) {
    return resolveWorkFactsAsOfContext({
        explicitAsOfDate: req.session?.appDate,
        explicitSource: 'SESSION_APP_DATE'
    });
}

function buildSnapshotCapabilities(snapshot = {}) {
    return {
        hasDailyFacts: Array.isArray(snapshot.dailyFacts) && snapshot.dailyFacts.length > 0,
        hasTotals:
            snapshot.totals &&
            typeof snapshot.totals === 'object' &&
            Object.keys(snapshot.totals).length > 0,
        hasPhaseSummary:
            Array.isArray(snapshot.phaseSummary) && snapshot.phaseSummary.length > 0,
        hasOperationalPhases:
            Array.isArray(snapshot.operationalPhases) && snapshot.operationalPhases.length > 0,
        hasPayrollAmounts: false
    };
}

function buildSnapshotPayload(snapshot = {}) {
    const payload = {
        id: snapshot._id ? String(snapshot._id) : '',
        team: snapshot.team || '',
        company_kod: snapshot.company_kod || '',
        ypokatasthma: snapshot.ypokatasthma || '',
        kodikos: snapshot.kodikos || '',
        apo: snapshot.apo || '',
        eos: snapshot.eos || '',
        scope: snapshot.scope || '',
        generatedAt: snapshot.generatedAt || null,
        generatedBy: snapshot.generatedBy || '',
        sourceVersion: snapshot.sourceVersion || '',
        asOfDate: snapshot.asOfDate || '',
        asOfDateSource: snapshot.asOfDateSource || '',
        inputFingerprint: snapshot.inputFingerprint || '',
        locked: snapshot.locked === true,
        totals: snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {},
        phaseSummary: Array.isArray(snapshot.phaseSummary) ? snapshot.phaseSummary : [],
        phases: Array.isArray(snapshot.phases) ? snapshot.phases : [],
        dailyFacts: Array.isArray(snapshot.dailyFacts) ? snapshot.dailyFacts : [],
        warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings : []
    };

    if (Array.isArray(snapshot.operationalPhases)) {
        payload.operationalPhases = snapshot.operationalPhases;
    }

    return payload;
}

function buildSnapshotSummaryPayload(snapshot = {}) {
    return {
        id: snapshot._id ? String(snapshot._id) : '',
        kodikos: snapshot.kodikos || '',
        apo: snapshot.apo || '',
        eos: snapshot.eos || '',
        scope: snapshot.scope || '',
        generatedAt: snapshot.generatedAt || null,
        asOfDate: snapshot.asOfDate || '',
        asOfDateSource: snapshot.asOfDateSource || '',
        totals: snapshot.totals && typeof snapshot.totals === 'object' ? snapshot.totals : {},
        phaseSummary: Array.isArray(snapshot.phaseSummary) ? snapshot.phaseSummary : [],
        dailyFactsCount: Array.isArray(snapshot.dailyFacts) ? snapshot.dailyFacts.length : 0,
        warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings : []
    };
}

function parseBooleanParam(value, defaultValue = false) {
    if (value === undefined || value === null || value === '') return defaultValue;
    if (typeof value === 'boolean') return value;

    const normalized = String(value).trim().toLowerCase();
    return ['true', '1', 'yes', 'y', 'on'].includes(normalized);
}

function parseBatchMaxEmployees(value) {
    if (value === undefined || value === null || value === '') {
        return { value: 5 };
    }

    const parsed = Number.parseInt(String(value), 10);

    if (!Number.isInteger(parsed) || parsed < 1) {
        return {
            error: {
                reason: 'invalid_max_employees',
                message: 'Το maxEmployees πρέπει να είναι θετικός ακέραιος.'
            }
        };
    }

    if (parsed > 5) {
        return {
            error: {
                reason: 'max_employees_limit',
                message: 'Το maxEmployees δεν μπορεί να είναι μεγαλύτερο από 5.'
            }
        };
    }

    return { value: parsed };
}

function parseOptionalPositiveIntegerParam(value, fieldName) {
    if (value === undefined || value === null || value === '') {
        return { value: null };
    }

    const raw = String(value).trim();
    if (!/^\d+$/.test(raw)) {
        return {
            error: {
                reason: `invalid_${fieldName}`,
                message: `Το ${fieldName} πρέπει να είναι θετικός ακέραιος.`
            }
        };
    }

    const parsed = Number.parseInt(raw, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return {
            error: {
                reason: `invalid_${fieldName}`,
                message: `Το ${fieldName} πρέπει να είναι θετικός ακέραιος.`
            }
        };
    }

    return { value: parsed };
}

function parseSnapshotDateUTC(dateString) {
    const normalized = normalizeSnapshotDateParam(dateString);
    if (!normalized) return null;

    const [year, month, day] = normalized.split('-').map((part) => Number.parseInt(part, 10));
    return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

function normalizeBatchKodikoi(value) {
    if (!Array.isArray(value)) return [];

    return [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))];
}

function buildBatchEmployeeQuery({ team, company_kod, apoDate, eosDate, ypokatasthma, kodikoi }) {
    const query = {
        team,
        company_kod,
        hmeromhnia_proslhpshs: mongoose.trusted({ $lte: eosDate }),
        $or: mongoose.trusted([
            { hmeromhnia_apoxorhshs: null },
            { hmeromhnia_apoxorhshs: mongoose.trusted({ $gte: apoDate }) }
        ])
    };

    const cleanYpokatasthma = String(ypokatasthma || '').trim();
    if (cleanYpokatasthma) {
        query.ypokatasthma = cleanYpokatasthma;
    }

    if (kodikoi.length > 0) {
        query.kodikos = mongoose.trusted({ $in: kodikoi });
    }

    return query;
}

function snapshotYpokatasthmaMatches(snapshot, ypokatasthma) {
    const requestedYpokatasthma = String(ypokatasthma || '').trim();
    const snapshotYpokatasthma = String(snapshot?.ypokatasthma || '').trim();

    if (!requestedYpokatasthma) return true;
    if (!snapshotYpokatasthma) return true;

    return snapshotYpokatasthma === requestedYpokatasthma;
}

function hasPrivilegeValue(value) {
    return value === true || String(value || '').trim().toLowerCase() === 'true';
}

async function hasApasxolhseisBatchPrivilege(req) {
    const userId = String(req.session?.userId || '').trim();
    if (!userId) return false;

    const userPrivileges = await UserPrivilegesModel.findOne({
        userId,
        form: 'Apasxolhseis'
    }).lean();
    const privileges = userPrivileges?.privileges || {};

    return (
        hasPrivilegeValue(privileges.admin) ||
        hasPrivilegeValue(privileges.update) ||
        hasPrivilegeValue(privileges.create)
    );
}

// Έλεγχος και δημιουργία του φακέλου downloads αν δεν υπάρχει
const handleProductionDownloadPath = async () => {
    if (isProduction) {
        const downloadPath = '/tmp/downloads';

        const checkIfExists = async (path) => {
            try {
                await fs.access(path);
                console.log('Download path exists');
            } catch {
                console.warn('Download path does not exist. Creating...');
                await fs.mkdir(path, { recursive: true });
                await fs.chmod(path, 0o777);
            }
        };

        await checkIfExists(downloadPath);
    }
};

const fieldsStoixeionKrathseon = [
    'kodikos',
    'krathsh',
    'asfalistikesApodoxes',
    'pososto_krathshs_ergazomenoy',
    'pososto_krathshs_ergodoth',
    'synolo_pososton_krathshs',
    'poso_krathshs_ergazomenoy',
    'poso_krathshs_ergodoth',
    'synolo_poson_krathshs',
    'axia_krathshs_ergazomenoy',
    'axia_krathshs_ergodoth',
    'ypologizomenoStoForo',
    'ypologizomenoEpiPlasmatikhs',
    'plasmatikh_axia',
    'apaiteitai_apodoxes_asfalishs',
    'anotato_orio_palion',
    'anotato_orio_neon',
    'kad',
    'eidikothta',
    'kpk',
    'se_typos_apodoxon',
    'epa'
];
const aa_krathseon = 7;
const numberFieldsKrathseon = new Set([
    'asfalistikesApodoxes',
    'pososto_krathshs_ergazomenoy',
    'pososto_krathshs_ergodoth',
    'synolo_pososton_krathshs',
    'poso_krathshs_ergazomenoy',
    'poso_krathshs_ergodoth',
    'synolo_poson_krathshs',
    'axia_krathshs_ergazomenoy',
    'axia_krathshs_ergodoth',
    'plasmatikh_axia',
    'anotato_orio_palion',
    'anotato_orio_neon'
]); // Ορίζουμε ποια fields είναι numbers
const booleanFieldsKrathseon = new Set([
    'ypologizomenoStoForo',
    'ypologizomenoEpiPlasmatikhs',
    'apaiteitai_apodoxes_asfalishs'
]);

const fieldsStoixeionAstheneion = [
    'apo_hmeromhnia_astheneias',
    'eos_hmeromhnia_astheneias',
    'idios_logos',
    'days_less_3',
    'days_greater_3',
    'synolo_astheneias',
    'adeia_kyhshs_loxeias',
    'epidothsh_efka',
    'apodoxes_astheneias',
    'eidos_astheneias'
];
const aa_astheneion = 5;
const numberFieldsAstheneion = new Set([
    'days_less_3',
    'days_greater_3',
    'synolo_astheneias',
    'epidothsh_efka',
    'apodoxes_astheneias'
]); // Ορίζουμε ποια fields είναι numbers
const booleanFieldsAstheneion = new Set(['idios_logos', 'adeia_kyhshs_loxeias']);

const fieldsStoixeionAdeion = [
    'apo_hmeromhnia_adeias',
    'eos_hmeromhnia_adeias',
    'hmeres_adeias',
    'eidos_adeias',
    'apo_ora',
    'eos_ora',
    'ores_adeias',
    'apodoxes_epidomatos_adeias',
    'apodoxes_adeias'
];
const aa_adeion = 5;
const numberFieldsAdeion = new Set([
    'hmeres_adeias',
    'apodoxes_epidomatos_adeias',
    'apodoxes_adeias'
]); // Ορίζουμε ποια fields είναι numbers

function toUTCDate(dateString) {
    const date = new Date(dateString);
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

const normalizeApasxolhshKeyValue = (value, defaultValue = '') => {
    if (value === undefined || value === null) return defaultValue;
    return String(value).trim();
};

const getFirstApasxolhshValue = (...values) => {
    for (const value of values) {
        const normalizedValue = normalizeApasxolhshKeyValue(value);

        if (normalizedValue !== '') {
            return normalizedValue;
        }
    }

    return '';
};

const buildApasxolhshKey = (req, source = {}) => {
    return {
        team: getFirstApasxolhshValue(source.team, source.selectedTeam, req.session?.userTeam),

        company_kod: getFirstApasxolhshValue(
            source.company_kod,
            source.company,
            source.selectedCompany,
            req.session?.companyInUse
        ),

        ypokatasthma: getFirstApasxolhshValue(
            source.ypokatasthma,
            source.ypokatasthma_Hidden,
            source.ypokatasthmaHidden,
            req.session?.ypokatasthma
        ),

        kodikos: getFirstApasxolhshValue(
            source.kodikos,
            source.employeeKod,
            source.selectedKodikos,
            source.ergazomenos,
            source.ergazomenos_Hidden,
            source.ergazomenosHidden,
            source.kodikosHidden
        ),

        xrhsh: getFirstApasxolhshValue(
            source.xrhsh,
            source.etos,
            source.sessionEtos,
            req.session?.yearInUse
        ),

        periodos: getFirstApasxolhshValue(
            source.periodos,
            source.periodos_Hidden,
            source.periodosHidden,
            source.mhnas,
            req.session?.periodInUse
        ),

        typos_apodoxon: getFirstApasxolhshValue(
            source.typos_apodoxon,
            source.typosApodoxon,
            source.typosApodoxon_Hidden,
            source.typosApodoxonHidden,
            source.typ_apod,
            req.session?.currentTyposApodoxon
        ),

        aa_misthodosias: getFirstApasxolhshValue(
            source.aa_misthodosias,
            source.aaMisthodosias,
            source.aa_misth,
            '1'
        )
    };
};

const validateApasxolhshKey = (key) => {
    const requiredFields = [
        'team',
        'company_kod',
        'ypokatasthma',
        'kodikos',
        'xrhsh',
        'periodos',
        'typos_apodoxon',
        'aa_misthodosias'
    ];

    return requiredFields.filter((field) => !key[field]);
};

const sanitizeApasxolhshPayload = (source = {}) => {
    const blockedFields = new Set(['_id', 'id', '__v', 'createdAt', 'updatedAt']);

    const cleanPayload = {};

    for (const [key, value] of Object.entries(source)) {
        if (!key) continue;
        if (blockedFields.has(key)) continue;

        // Προστασία από περίεργα Mongo update keys
        if (key.startsWith('$')) continue;
        if (key.includes('.')) continue;

        cleanPayload[key] = value;
    }

    return cleanPayload;
};
class kinhseisController {
    static mainApasxolhseisForm = async (req, res) => {
        const locals = {
            title: 'Απασχολήσεις',
            description: 'Web Payroll Solutions'
        };

        await handleProductionDownloadPath();

        const companyId = req.session.companyInUse;
        const sessionUserId = req.session.userId;
        const sessionTeam = req.session.userTeam;
        const sessionMhnas = req.session.periodInUse;
        const sessionEtos = req.session.yearInUse;
        const sessionTyposApodoxon = req.session.currentTyposApodoxon;
        const sessionEnergoi = req.session.energoi;
        const sessionYpokatasthma = req.session.ypokatasthma;

        // console.log(req.session);

        try {
            // Έλεγχος CRUD των δικαιωμάτων του χρήστη
            const userPrivileges = await UserPrivilegesModel.findOne({
                userId: sessionUserId,
                form: 'Apasxolhseis'
            }).exec();

            // Έλεγχος CRUD των δικαιωμάτων του χρήστη
            const genikesParametroi = await GenikesParametroiModel.find()
                .sort({ kodikos: 1 })
                .lean();

            res.render('kinhseis/apasxolhseis', {
                userPrivileges: userPrivileges ? userPrivileges.privileges : {},
                locals,
                sessionTeam: sessionTeam,
                sessionMhnas: sessionMhnas,
                sessionEtos: sessionEtos,
                sessionTyposApodoxon: sessionTyposApodoxon,
                sessionEnergoi: sessionEnergoi,
                sessionYpokatasthma: sessionYpokatasthma,
                companyId: companyId,
                arithmos_grammon_astheneion: genikesParametroi[51].timh,
                arithmos_grammon_adeion: genikesParametroi[52].timh
            });
        } catch (error) {
            console.log('Error into kinhseisController -> mainApasxolhseisForm :', error);
        }
    };

    static getErgazomenoi = async (req, res) => {
        const { selectedTeam, selectedCompany } = req.params;
        const { energoi, ypokatasthma, hmeromhnia_arxhs_periodoy } = req.query; // Διαβάζουμε την παράμετρο από το query string

        try {
            // Δημιουργία βασικού φίλτρου με team και company_kod
            const filter = { team: selectedTeam, company_kod: selectedCompany };

            // Αν η παράμετρος `energoi` είναι αληθής, προσθέτουμε φίλτρο για ενεργούς
            if (energoi === 'true') {
                filter.energos = true; // Χρήση του πεδίου energos με τιμή true
            }

            // Αν η παράμετρος `ypokatasthma` είναι παρούσα και δεν είναι κενή, προσθέτουμε φίλτρο
            if (ypokatasthma && ypokatasthma.trim() !== '') {
                filter.ypokatasthma = ypokatasthma; // Χρήση του πεδίου ypokatasthma
            }

            // Αν η παράμετρος `hmeromhnia_arxhs_periodoy` είναι παρούσα, προσθέτουμε φίλτρο για ημερομηνία
            const startDate = new Date(hmeromhnia_arxhs_periodoy);

            if (!Number.isNaN(startDate.getTime())) {
                filter.$or = [
                    {
                        hmeromhnia_apoxorhshs: mongoose.trusted({
                            $exists: false
                        })
                    },
                    {
                        hmeromhnia_apoxorhshs: null
                    },
                    {
                        hmeromhnia_apoxorhshs: mongoose.trusted({
                            $gt: startDate
                        })
                    }
                ];
            }

            // Εκτέλεση του ερωτήματος με βάση το φίλτρο
            const ergazomenoi = await ErgazomenoiModel.find(finalizedEmployeeFilter(filter)).sort('eponymo onoma');

            res.json(ergazomenoi);
        } catch (error) {
            console.error('Error into kinhseisController -> getErgazomenoi :', error);

            return res.status(500).json({
                success: false,
                message: 'Error in kinhseisController -> getErgazomenoi',
                error: error.message
            });
        }
    };

    static loipaStoixeiaErgazomenoy = async (req, res) => {
        const { selectedTeam, selectedCompany, selectedKodikos } = req.params;
        const sessionEtos = req.session.yearInUse;
        const sessionMhnas = req.session.periodInUse;

        try {
            const ergazomenoi = await ErgazomenoiModel.findOne(finalizedEmployeeFilter({
                team: selectedTeam,
                company_kod: selectedCompany,
                kodikos: selectedKodikos
            })).lean();
            const sxeshErgasias = await SxeseisErgasiasModel.findOne({
                kodikos: ergazomenoi.sxesh_ergasias
            }).lean();
            const kathestosApasxolhshs = await KathestosApasxolhshsModel.findOne({
                kodikos: ergazomenoi.kathestos_apasxolhshs
            }).lean();
            const oikogeneiakhKatastash = await OikogeneiakhKatastashModel.findOne({
                kodikos: ergazomenoi.oikogeneiakh_katastash
            }).lean();
            const typosErgazomenoy = await TypoiErgazomenonModel.findOne({
                kodikos: ergazomenoi.typos_ergazomenon
            }).lean();
            const genikesParametroi = await GenikesParametroiModel.find()
                .sort({ kodikos: 1 })
                .lean();
            const asfalistikesKlaseis = await AsfalistikesKlaseisModel.find({ etos: sessionEtos })
                .lean()
                .sort('kodikos');
            const etaireia = await CompaniesModel.findById(selectedCompany);
            const argies = await ArgiesModel.find({
                team: selectedTeam,
                company_kod: etaireia.kod,
                etos: sessionEtos
            }).lean();
            const astheneies = await AstheneiesModel.find({
                team: selectedTeam,
                company_kod: selectedCompany,
                kodikos: selectedKodikos,
                xrhsh: sessionEtos,
                periodos: sessionMhnas
            }).lean();

            res.json({
                ergazomenoi: ergazomenoi,
                sxeshErgasias: sxeshErgasias,
                kathestosApasxolhshs: kathestosApasxolhshs,
                oikogeneiakhKatastash: oikogeneiakhKatastash,
                typosErgazomenoy: typosErgazomenoy,
                genikesParametroi: genikesParametroi,
                argies: argies,
                asfalistikesKlaseis: asfalistikesKlaseis,
                etaireia: etaireia,
                astheneies: astheneies
            });
        } catch (error) {
            console.error('Error in kinhseisController -> getAlloipaStoixeiaErgazomenoy :', error);
            res.status(500).send({
                message: 'Error in kinhseisController -> getAlloipaStoixeiaErgazomenoy',
                error: error.message // Ή error.stack για περισσότερες πληροφορίες
            });
        }
    };

    static getTypoiApodoxon = async (req, res) => {
        try {
            const typoiApodoxon = await Typoi_ApodoxonModel.find({ epilogh: true })
                .lean()
                .sort('kodikos');
            res.json(typoiApodoxon);
        } catch (error) {
            console.error('Error into kinhseisController -> getTypoiApodoxon :', error);

            return res.status(500).json({
                success: false,
                message: 'Error into kinhseisController -> getTypoiApodoxon',
                error: error.message
            });
        }
    };

    static async getTotalValues(team, company, ypokatasthma, employeeKod, startDate, endDate) {
        try {
            // Δημιουργία των ημερομηνιών σε UTC
            const start = new Date(
                Date.UTC(
                    parseInt(startDate.substring(0, 4)), // Έτος
                    parseInt(startDate.substring(5, 7)) - 1, // Μήνας (0-11)
                    parseInt(startDate.substring(8, 10)), // Ημέρα
                    0,
                    0,
                    0,
                    0 // Ώρα, λεπτά, δευτερόλεπτα, milliseconds
                )
            );

            const end = new Date(
                Date.UTC(
                    parseInt(endDate.substring(0, 4)),
                    parseInt(endDate.substring(5, 7)) - 1,
                    parseInt(endDate.substring(8, 10)),
                    23,
                    59,
                    59,
                    999
                )
            );

            const matchFilter = {
                team: team,
                company_kod: company,
                kodikos: employeeKod,
                hmeromhnia: {
                    $gte: start, // Ημερομηνία από
                    $lte: end // Ημερομηνία έως
                }
            };

            if (
                ypokatasthma !== undefined &&
                ypokatasthma !== null &&
                String(ypokatasthma).trim() !== ''
            ) {
                matchFilter.ypokatasthma = String(ypokatasthma).trim();
            }

            const payroll = require('../../services/kinhseis/payrollEmploymentHoursService');
            if (endDate >= payroll.FIRST) {
                const rows = await ProdhlomenaOrariaModel.collection.find(matchFilter).toArray();
                const evidence = await payroll.resolvePayrollEvidence({ ...matchFilter, from: start, through: end, rows });
                if (evidence.projected.size || evidence.settlements.length || evidence.frozenScopes.length) {
                    if (!evidence.frozenScopes.length) await assertErganiScopeCurrent(ProdhlomenaOrariaModel, matchFilter);
                    else require('../../services/ergazomenoi/erganiResultFreshnessService').assertErganiResultsCurrent(evidence.rows);
                    return payroll.buildPayrollHourTotals(evidence);
                }
            }

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, matchFilter);

            // Δημιουργία του aggregation pipeline από ProdhlomenaOrariaModel.
            // Το total_ores_ergasias παραμένει backward-compatible με τις απολογιστικές ώρες.
            const result = await ProdhlomenaOrariaModel.aggregate([
                {
                    $match: matchFilter
                },
                {
                    $group: {
                        _id: null, // Δεν χρειαζόμαστε ομαδοποίηση με βάση κάποιο πεδίο
                        total_ores_ergasias: { $sum: '$ores_ergasias_apologistika' },
                        total_ores_ergasias_apologistika: {
                            $sum: '$ores_ergasias_apologistika'
                        },
                        total_ores_ergasias_prodhlomenes: { $sum: '$ores_ergasias' },
                        total_ores_nyxtas: { $sum: '$ores_nyxtas_apologistika' },
                        total_ores_apoysias: {
                            $sum: { $ifNull: ['$ores_apoysias_apologistika', 0] }
                        },
                        total_ores_argion: { $sum: '$ores_argion_prosayxhsh_apologistika' },
                        total_ores_yperergasias: { $sum: '$ores_yperergasias_apologistika' },
                        total_ores_yperergasias_argion: {
                            $sum: '$ores_yperergasias_argion_apologistika'
                        },
                        total_ores_yperergasias_nyxtas: {
                            $sum: '$ores_yperergasias_nyxtas_apologistika'
                        },
                        total_ores_yperergasias_argion_nyxtas: {
                            $sum: '$ores_yperergasias_argion_nyxtas_apologistika'
                        },
                        total_ores_nomimhs_yperorias: {
                            $sum: '$ores_nominhs_yperorias_apologistika'
                        },
                        total_ores_nomimhs_yperorias_argion: {
                            $sum: '$ores_nominhs_yperorias_argion_apologistika'
                        },
                        total_ores_nomimhs_yperorias_nyxtas: {
                            $sum: '$ores_nominhs_yperorias_nyxtas_apologistika'
                        },
                        total_ores_nomimhs_yperorias_argion_nyxtas: {
                            $sum: '$ores_nominhs_yperorias_argion_nyxtas_apologistika'
                        },
                        total_ores_paranomhs_yperorias: {
                            $sum: '$ores_paranomhs_yperorias_apologistika'
                        },
                        total_ores_paranomhs_yperorias_argion: {
                            $sum: '$ores_paranomhs_yperorias_argion_apologistika'
                        },
                        total_ores_paranomhs_yperorias_nyxtas: {
                            $sum: '$ores_paranomhs_yperorias_nyxtas_apologistika'
                        },
                        total_ores_paranomhs_yperorias_argion_nyxtas: {
                            $sum: '$ores_paranomhs_yperorias_argion_nyxtas_apologistika'
                        },
                        countNotAN_ME: {
                            $sum: {
                                $cond: [
                                    {
                                        $and: [
                                            {
                                                $not: [
                                                    {
                                                        $in: [
                                                            '$kathgoria_ergasias_apologistika',
                                                            ['ΑΝ', 'ΜΕ']
                                                        ]
                                                    }
                                                ]
                                            },
                                            { $ne: ['$kathgoria_ergasias_apologistika', null] }
                                        ]
                                    },
                                    1,
                                    0
                                ]
                            }
                        }
                    }
                },
                {
                    $project: {
                        _id: 0, // Αφαιρούμε το _id από τα αποτελέσματα
                        total_ores_ergasias: 1, // Προσθέτουμε το total_ores_.... στα αποτελέσματα
                        total_ores_ergasias_apologistika: 1,
                        total_ores_ergasias_prodhlomenes: 1,
                        total_ores_nyxtas: 1,
                        total_ores_apoysias: 1,
                        total_ores_argion: 1,
                        total_ores_yperergasias: 1,
                        total_ores_yperergasias_argion: 1,
                        total_ores_yperergasias_nyxtas: 1,
                        total_ores_yperergasias_argion_nyxtas: 1,
                        total_ores_nomimhs_yperorias: 1,
                        total_ores_nomimhs_yperorias_argion: 1,
                        total_ores_nomimhs_yperorias_nyxtas: 1,
                        total_ores_nomimhs_yperorias_argion_nyxtas: 1,
                        total_ores_paranomhs_yperorias: 1,
                        total_ores_paranomhs_yperorias_argion: 1,
                        total_ores_paranomhs_yperorias_nyxtas: 1,
                        total_ores_paranomhs_yperorias_argion_nyxtas: 1,
                        countNotAN_ME: 1
                    }
                }
            ]);

            return result.length > 0 ? result[0] : {}; // Επιστροφή του αποτελέσματος ως αντικείμενο
        } catch (error) {
            console.error('Σφάλμα κατά την ανάκτηση των συνολικών τιμών:', error);
            throw error;
        }
    }

    static async getApoysies(team, company, xrhsh, employeeKod, startDate, endDate, ypokatasthma = '') {
        try {
            // ΑΚΥΡΩΜΕΝΗ παλιά διαδικασία ApoysiesModel:
            // Δεν γίνεται πλέον καμία ανάγνωση από ApoysiesModel.
            // Κρατάμε το ίδιο method name για συμβατότητα με υπάρχοντα routes/frontend.

            const start = new Date(
                Date.UTC(
                    parseInt(startDate.substring(0, 4)),
                    parseInt(startDate.substring(5, 7)) - 1,
                    parseInt(startDate.substring(8, 10)),
                    0,
                    0,
                    0,
                    0
                )
            );

            const end = new Date(
                Date.UTC(
                    parseInt(endDate.substring(0, 4)),
                    parseInt(endDate.substring(5, 7)) - 1,
                    parseInt(endDate.substring(8, 10)),
                    23,
                    59,
                    59,
                    999
                )
            );

            const matchFilter = {
                team: team,
                company_kod: company,
                kodikos: employeeKod,
                hmeromhnia: {
                    $gte: start,
                    $lte: end
                }
            };

            if (
                ypokatasthma !== undefined &&
                ypokatasthma !== null &&
                String(ypokatasthma).trim() !== ''
            ) {
                matchFilter.ypokatasthma = String(ypokatasthma).trim();
            }

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, matchFilter);
            const result = await ProdhlomenaOrariaModel.aggregate([
                {
                    $match: matchFilter
                },
                {
                    $group: {
                        _id: null,
                        total_hmeres_apoysias: {
                            $sum: {
                                $cond: [
                                    {
                                        $gt: [
                                            { $ifNull: ['$ores_apoysias_apologistika', 0] },
                                            0
                                        ]
                                    },
                                    1,
                                    0
                                ]
                            }
                        },
                        total_ores_apoysias: {
                            $sum: { $ifNull: ['$ores_apoysias_apologistika', 0] }
                        }
                    }
                },
                {
                    $project: {
                        _id: 0,
                        total_hmeres_apoysias: 1,
                        total_ores_apoysias: 1
                    }
                }
            ]);

            return result.length > 0
                ? result[0]
                : {
                      total_hmeres_apoysias: 0,
                      total_ores_apoysias: 0
                  };
        } catch (error) {
            console.error(
                'Σφάλμα κατά την ανάκτηση απουσιών από ProdhlomenaOrariaModel:',
                error
            );
            throw error;
        }
    }

    static getTotals_Apasxolhseon = async (req, res) => {
        try {
            const team = req.query.team;
            const company = req.query.company;
            const ypokatasthma = req.query.ypokatasthma;
            const employeeKod = req.query.employeeKod;
            const startDate = req.query.startDate;
            const endDate = req.query.endDate;

            // Έλεγχος αν οι παράμετροι υπάρχουν
            if (!employeeKod || !startDate || !endDate) {
                return res.status(400).json({ error: 'Επιλέξτε εργαζόμενο και περίοδο' });
            }

            // Κλήση της συνάρτησης για να λάβουμε τα δεδομένα
            const totals = await kinhseisController.getTotalValues(
                team,
                company,
                ypokatasthma,
                employeeKod,
                startDate,
                endDate
            );

            // Αποστολή των αποτελεσμάτων στον πελάτη
            res.json(totals);
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('Σφάλμα στο API endpoint:', error);
            res.status(500).json({ error: 'Κάτι πήγε στραβά' });
        }
    };

    static getTotals_Apoysion = async (req, res) => {
        try {
            const team = req.query.team;
            const company = req.query.company;
            const xrhsh = req.query.xrhsh; // Διατηρείται για συμβατότητα, δεν χρησιμοποιείται στο ProdhlomenaOrariaModel.
            const ypokatasthma = req.query.ypokatasthma;
            const employeeKod = req.query.employeeKod;
            const startDate = req.query.startDate;
            const endDate = req.query.endDate;

            // Έλεγχος αν οι παράμετροι υπάρχουν
            if (!employeeKod || !startDate || !endDate) {
                return res
                    .status(400)
                    .json({ error: 'Παρακαλώ παρέχετε τα employeeKod, startDate και endDate' });
            }

            // Κλήση της συνάρτησης για να λάβουμε τα δεδομένα από ProdhlomenaOrariaModel.
            // Δεν γίνεται πλέον καμία ανάγνωση από ApoysiesModel.
            const apoysies = await kinhseisController.getApoysies(
                team,
                company,
                xrhsh,
                employeeKod,
                startDate,
                endDate,
                ypokatasthma
            );

            // Αποστολή των αποτελεσμάτων στον πελάτη
            res.json(apoysies);
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('Σφάλμα στο API endpoint:', error);
            res.status(500).json({ error: 'Κάτι πήγε στραβά' });
        }
    };

    static detectPayrollPhases = async (req, res) => {
        try {
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const year = String(req.session?.yearInUse || '').trim();
            const period = String(req.session?.periodInUse || '').trim();
            const kodikos = String(req.query.employeeKod || req.query.kodikos || '').trim();
            const ypokatasthma = String(
                req.query.ypokatasthma || req.query.ypokatasthma_Hidden || ''
            ).trim();

            const missingFields = [];
            if (!team) missingFields.push('session.userTeam');
            if (!company_kod) missingFields.push('session.companyInUse');
            if (!year) missingFields.push('session.yearInUse');
            if (!period) missingFields.push('session.periodInUse');
            if (!kodikos) missingFields.push('employeeKod');

            if (missingFields.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία για την ανίχνευση φάσεων.',
                    missingFields
                });
            }
            const asOfContext = resolveRequestWorkFactsAsOfContext(req);
            if (!asOfContext.ok) {
                return res.status(400).json({
                    success: false,
                    reason: asOfContext.reason,
                    message: 'Η ημερομηνία εφαρμογής της συνεδρίας δεν είναι έγκυρη.'
                });
            }

            const data = await phaseDetectorService.detectPayrollPhases({
                team,
                company_kod,
                kodikos,
                ypokatasthma,
                year,
                period,
                asOfDate: asOfContext.asOfDate,
                asOfDateSource: asOfContext.asOfDateSource
            });

            return res.json({ success: true, data });
        } catch (error) {
            console.error('Error into kinhseisController -> detectPayrollPhases :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά την ανίχνευση φάσεων απασχόλησης.'
            });
        }
    };

    static getWorkFactsSnapshot = async (req, res) => {
        try {
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const kodikos = String(req.query.kodikos || req.query.employeeKod || '').trim();
            const apo = normalizeSnapshotDateParam(req.query.apo || req.query.apo_hmeromhnia);
            const eos = normalizeSnapshotDateParam(req.query.eos || req.query.eos_hmeromhnia);
            const scope = String(req.query.scope || 'MONTHLY').trim().toUpperCase() || 'MONTHLY';
            const ypokatasthma = String(req.query.ypokatasthma || '').trim();

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }

            if (!kodikos) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο κωδικός εργαζομένου.'
                });
            }

            if (!apo || !eos) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ή δεν είναι έγκυρο το ημερομηνιακό διάστημα.'
                });
            }

            const [snapshot, weeklyTimeSettlements] = await Promise.all([
                findWorkFactsSnapshot({ team, company_kod, kodikos, apo, eos, scope }),
                loadPayrollWeeklyTimeSettlements({ team, company_kod, kodikos, apo, eos, ypokatasthma })
            ]);
            const weeklyEvidence = weeklyTimeSettlements.length ? { weeklyTimeSettlements } : {};

            if (!snapshot) {
                return res.json({
                    success: true,
                    found: false,
                    ...weeklyEvidence,
                    source: 'none',
                    usable: false,
                    reason: 'not_found'
                });
            }

            const capabilities = buildSnapshotCapabilities(snapshot);
            const status = String(snapshot.status || '').trim();

            if (status !== 'READY') {
                return res.json({
                    success: true,
                    found: true,
                    ...weeklyEvidence,
                    source: 'snapshot',
                    usable: false,
                    reason: 'status_not_ready',
                    status,
                    sourceVersion: snapshot.sourceVersion || '',
                    generatedAt: snapshot.generatedAt || null,
                    inputFingerprint: snapshot.inputFingerprint || '',
                    locked: snapshot.locked === true,
                    capabilities
                });
            }

            if (
                ypokatasthma &&
                String(snapshot.ypokatasthma || '').trim() &&
                String(snapshot.ypokatasthma || '').trim() !== ypokatasthma
            ) {
                return res.json({
                    success: true,
                    found: true,
                    ...weeklyEvidence,
                    source: 'snapshot',
                    usable: false,
                    reason: 'ypokatasthma_mismatch',
                    status,
                    sourceVersion: snapshot.sourceVersion || '',
                    generatedAt: snapshot.generatedAt || null,
                    inputFingerprint: snapshot.inputFingerprint || '',
                    locked: snapshot.locked === true,
                    snapshotYpokatasthma: snapshot.ypokatasthma || '',
                    requestedYpokatasthma: ypokatasthma,
                    capabilities
                });
            }

            return res.json({
                success: true,
                found: true,
                ...weeklyEvidence,
                usable: true,
                source: 'snapshot',
                status: 'READY',
                snapshot: buildSnapshotPayload(snapshot),
                capabilities
            });
        } catch (error) {
            console.error('Error into kinhseisController -> getWorkFactsSnapshot :', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ανάκτηση του precalc snapshot.'
            });
        }
    };

    static previewPayrollCalculationUnits = async (req, res) => {
        try {
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const periodInUse = String(req.session?.periodInUse || '').trim();
            const periodInUseDescr = String(req.session?.periodInUseDescr || '').trim();
            const yearInUse = String(req.session?.yearInUse || '').trim();
            const apoDate = req.query.apoDate || req.query.apo;
            const eosDate = req.query.eosDate || req.query.eos;

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }

            const result = await buildPayrollCalculationUnitsPreview({
                team,
                company_kod,
                period: {
                    period: periodInUse,
                    description: periodInUseDescr,
                    year: yearInUse
                },
                apoDate,
                eosDate,
                employeeId: req.query.employeeId,
                ypokatasthma: req.query.ypokatasthma
            });

            return res.status(200).json(result);
        } catch (error) {
            console.error('Error into kinhseisController -> previewPayrollCalculationUnits :', error);

            if (error.statusCode === 400) {
                return res.status(400).json({
                    success: false,
                    message: error.message || 'Λείπουν ή δεν είναι έγκυρα στοιχεία.',
                    warnings: Array.isArray(error.warnings) ? error.warnings : []
                });
            }

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά το preview calculation units μισθοδοσίας.'
            });
        }
    };

    static getAvailableWorkFactsSchedulerSlots = async (req, res) => {
        try {
            const result = await getAvailablePayrollPrecalcSchedulerSlots({
                startDate: req.query.startDate,
                startTime: req.query.startTime,
                timezone: req.query.timezone,
                stepMinutes: req.query.stepMinutes,
                limit: req.query.limit,
                maxDays: req.query.maxDays
            });

            if (result.success !== true) {
                return res.status(result.statusCode || 400).json({
                    success: false,
                    warnings: result.warnings || [],
                    message: result.message || 'Δεν ήταν δυνατή η ανάκτηση διαθέσιμων slots.'
                });
            }

            return res.json({
                success: true,
                slots: result.slots || []
            });
        } catch (error) {
            console.error('Error into kinhseisController -> getAvailableWorkFactsSchedulerSlots :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά την ανάκτηση διαθέσιμων scheduler slots.'
            });
        }
    };

    static reserveWorkFactsSchedulerSlot = async (req, res) => {
        try {
            const body = req.body || {};
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const reservedBy = String(
                req.session?.userName || req.session?.userId || req.session?.user || ''
            ).trim();

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    reason: 'missing_session',
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }

            const hasPrivilege = await hasApasxolhseisBatchPrivilege(req);
            if (!hasPrivilege) {
                return res.status(403).json({
                    success: false,
                    reason: 'insufficient_privileges',
                    message: 'Δεν έχετε δικαίωμα για scheduler slot reservations Απασχολήσεων.'
                });
            }

            const result = await reservePayrollPrecalcSchedulerSlot({
                team,
                company_kod,
                ypokatasthma: body.ypokatasthma,
                slotDate: body.slotDate,
                slotTime: body.slotTime,
                timezone: body.timezone,
                stepMinutes: body.stepMinutes,
                reservedBy
            });

            if (result.success === true) {
                return res.json({
                    success: true,
                    conflict: false,
                    slot: result.slot
                });
            }

            if (result.conflict === true) {
                return res.status(409).json({
                    success: false,
                    conflict: true,
                    message: result.message || 'Η ώρα δεσμεύτηκε ήδη. Επιλέξτε άλλη διαθέσιμη ώρα.'
                });
            }

            return res.status(result.statusCode || 400).json({
                success: false,
                conflict: false,
                warnings: result.warnings || [],
                message: result.message || 'Δεν ήταν δυνατή η δέσμευση scheduler slot.'
            });
        } catch (error) {
            console.error('Error into kinhseisController -> reserveWorkFactsSchedulerSlot :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά τη δέσμευση scheduler slot.'
            });
        }
    };

    static configureWorkFactsSchedulerSlot = async (req, res) => {
        try {
            const body = req.body || {};
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const requestedBy = String(
                req.session?.userName || req.session?.userId || req.session?.user || ''
            ).trim();

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    reason: 'missing_session',
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }

            const hasPrivilege = await hasApasxolhseisBatchPrivilege(req);
            if (!hasPrivilege) {
                return res.status(403).json({
                    success: false,
                    reason: 'insufficient_privileges',
                    message: 'Δεν έχετε δικαίωμα για scheduler slot configuration Απασχολήσεων.'
                });
            }

            const result = await configurePayrollPrecalcSchedulerSlotForSetting({
                team,
                company_kod,
                ypokatasthma: body.ypokatasthma,
                slotDate: body.slotDate,
                slotTime: body.slotTime,
                timezone: body.timezone,
                stepMinutes: body.stepMinutes,
                periodMode: body.periodMode,
                scope: body.scope,
                reservedBy: requestedBy,
                updatedBy: requestedBy,
                notes: body.notes
            });

            if (result.success === true) {
                return res.json({
                    success: true,
                    slot: result.slot,
                    setting: result.setting,
                    releasedPreviousSlots: result.releasedPreviousSlots || 0
                });
            }

            if (result.conflict === true) {
                return res.status(409).json({
                    success: false,
                    conflict: true,
                    message: result.message || 'Η ώρα δεσμεύτηκε ήδη. Επιλέξτε άλλη διαθέσιμη ώρα.'
                });
            }

            return res.status(result.statusCode || 400).json({
                success: false,
                conflict: false,
                warnings: result.warnings || [],
                message: result.message || 'Δεν ήταν δυνατή η ρύθμιση scheduler slot.'
            });
        } catch (error) {
            console.error('Error into kinhseisController -> configureWorkFactsSchedulerSlot :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά τη ρύθμιση scheduler slot.'
            });
        }
    };

    static generateWorkFactsSnapshot = async (req, res) => {
        try {
            const body = req.body || {};
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const requestedBy = String(
                req.session?.userName || req.session?.userId || req.session?.user || ''
            ).trim();
            const kodikos = String(body.kodikos || body.employeeKod || '').trim();
            const apo = normalizeSnapshotDateParam(body.apo || body.apo_hmeromhnia);
            const eos = normalizeSnapshotDateParam(body.eos || body.eos_hmeromhnia);
            const ypokatasthma = String(body.ypokatasthma || '').trim();
            const scope = String(body.scope || 'MONTHLY').trim().toUpperCase() || 'MONTHLY';
            const force = parseBooleanParam(body.force, false);
            const asOfContext = resolveRequestWorkFactsAsOfContext(req);

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }
            if (!asOfContext.ok) {
                return res.status(400).json({
                    success: false,
                    reason: asOfContext.reason,
                    message: 'Η ημερομηνία εφαρμογής της συνεδρίας δεν είναι έγκυρη.'
                });
            }

            if (!kodikos) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ο κωδικός εργαζομένου.'
                });
            }

            if (!apo || !eos) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπει ή δεν είναι έγκυρο το ημερομηνιακό διάστημα.'
                });
            }

            if (apo > eos) {
                return res.status(400).json({
                    success: false,
                    message: 'Το apo πρέπει να είναι μικρότερο ή ίσο από το eos.'
                });
            }

            const existingSnapshot = await findWorkFactsSnapshot({
                team,
                company_kod,
                kodikos,
                apo,
                eos,
                scope
            });
            const hasYpokatasthmaMismatch = Boolean(
                ypokatasthma &&
                    String(existingSnapshot?.ypokatasthma || '').trim() &&
                    String(existingSnapshot?.ypokatasthma || '').trim() !== ypokatasthma
            );

            if (
                existingSnapshot?.locked === true ||
                String(existingSnapshot?.status || '').trim() === 'LOCKED'
            ) {
                return res.status(409).json({
                    success: false,
                    generated: false,
                    reused: false,
                    status: String(existingSnapshot.status || 'LOCKED').trim() || 'LOCKED',
                    reason: 'locked_snapshot',
                    message: 'Το snapshot είναι locked και δεν έγινε regenerate.',
                    snapshotId: existingSnapshot._id ? String(existingSnapshot._id) : '',
                    source: 'existing',
                    snapshot: buildSnapshotSummaryPayload(existingSnapshot)
                });
            }

            if (
                force !== true &&
                existingSnapshot &&
                String(existingSnapshot.status || '').trim() === 'READY' &&
                !hasYpokatasthmaMismatch
            ) {
                return res.json({
                    success: true,
                    generated: false,
                    reused: true,
                    status: 'READY',
                    snapshotId: existingSnapshot._id ? String(existingSnapshot._id) : '',
                    source: 'existing',
                    snapshot: buildSnapshotSummaryPayload(existingSnapshot)
                });
            }

            const snapshot = await generateAndSaveWorkFactsForEmployeePeriod({
                team,
                company_kod,
                kodikos,
                apo,
                eos,
                scope,
                ypokatasthma,
                requestedBy,
                force,
                asOfDate: asOfContext.asOfDate,
                asOfDateSource: asOfContext.asOfDateSource
            });
            const status = String(snapshot?.status || '').trim() || 'FAILED';

            if (status !== 'READY') {
                return res.status(500).json({
                    success: false,
                    generated: true,
                    reused: false,
                    status,
                    message: 'Η παραγωγή snapshot δεν ολοκληρώθηκε ως READY.',
                    snapshotId: snapshot?._id ? String(snapshot._id) : '',
                    source: 'generated',
                    snapshot: buildSnapshotSummaryPayload(snapshot)
                });
            }

            return res.json({
                success: true,
                generated: true,
                reused: false,
                status: 'READY',
                snapshotId: snapshot._id ? String(snapshot._id) : '',
                source: 'generated',
                snapshot: buildSnapshotSummaryPayload(snapshot)
            });
        } catch (error) {
            console.error('Error into kinhseisController -> generateWorkFactsSnapshot :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά την παραγωγή του precalc snapshot.'
            });
        }
    };

    static batchGenerateWorkFactsSnapshots = async (req, res) => {
        try {
            const body = req.body || {};
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const requestedBy = String(
                req.session?.userName || req.session?.userId || req.session?.user || ''
            ).trim();
            const apo = normalizeSnapshotDateParam(body.apo || body.apo_hmeromhnia);
            const eos = normalizeSnapshotDateParam(body.eos || body.eos_hmeromhnia);
            const apoDate = parseSnapshotDateUTC(apo);
            const eosDate = parseSnapshotDateUTC(eos);
            const ypokatasthma = String(body.ypokatasthma || '').trim();
            const scope = String(body.scope || 'MONTHLY').trim().toUpperCase() || 'MONTHLY';
            const force = parseBooleanParam(body.force, false);
            const dryRun = parseBooleanParam(body.dryRun, false);
            const maxEmployeesResult = parseBatchMaxEmployees(body.maxEmployees);
            const asOfContext = resolveRequestWorkFactsAsOfContext(req);

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    reason: 'missing_session',
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }
            if (!asOfContext.ok) {
                return res.status(400).json({
                    success: false,
                    reason: asOfContext.reason,
                    message: 'Η ημερομηνία εφαρμογής της συνεδρίας δεν είναι έγκυρη.'
                });
            }

            if (!apo || !eos || !apoDate || !eosDate) {
                return res.status(400).json({
                    success: false,
                    reason: 'invalid_period',
                    message: 'Λείπει ή δεν είναι έγκυρο το ημερομηνιακό διάστημα.'
                });
            }

            if (apo > eos) {
                return res.status(400).json({
                    success: false,
                    reason: 'invalid_period_order',
                    message: 'Το apo πρέπει να είναι μικρότερο ή ίσο από το eos.'
                });
            }

            if (scope !== 'MONTHLY') {
                return res.status(400).json({
                    success: false,
                    reason: 'unsupported_scope',
                    message: 'Για batch generate υποστηρίζεται μόνο scope MONTHLY.'
                });
            }

            if (force === true) {
                return res.status(400).json({
                    success: false,
                    reason: 'force_not_allowed',
                    message: 'Το force:true δεν επιτρέπεται στο batch generate.'
                });
            }

            if (maxEmployeesResult.error) {
                return res.status(400).json({
                    success: false,
                    ...maxEmployeesResult.error
                });
            }

            const maxEmployees = maxEmployeesResult.value;
            const kodikoi = normalizeBatchKodikoi(body.kodikoi);
            const employees = await ErgazomenoiModel.find(
                finalizedEmployeeFilter(buildBatchEmployeeQuery({
                    team,
                    company_kod,
                    apoDate,
                    eosDate,
                    ypokatasthma,
                    kodikoi
                }))
            )
                .select('kodikos ypokatasthma hmeromhnia_proslhpshs hmeromhnia_apoxorhshs')
                .sort({ kodikos: 1 })
                .limit(maxEmployees)
                .lean();

            const totals = {
                eligible: employees.length,
                generated: 0,
                reused: 0,
                locked: 0,
                failed: 0,
                skippedExistingReady: 0,
                dryRunEligible: 0
            };
            const items = [];
            const warnings = [];

            for (const employee of employees) {
                const kodikos = String(employee?.kodikos || '').trim();

                if (!kodikos) {
                    totals.failed += 1;
                    items.push({
                        kodikos: '',
                        status: 'FAILED',
                        reason: 'missing_kodikos',
                        message: 'Λείπει ο κωδικός εργαζομένου.'
                    });
                    continue;
                }

                try {
                    const existingSnapshot = await findWorkFactsSnapshot({
                        team,
                        company_kod,
                        kodikos,
                        apo,
                        eos,
                        scope
                    });
                    const existingStatus = String(existingSnapshot?.status || '').trim();

                    if (
                        existingSnapshot?.locked === true ||
                        existingStatus === 'LOCKED'
                    ) {
                        totals.locked += 1;
                        items.push({ kodikos, status: 'LOCKED_SKIPPED' });
                        continue;
                    }

                    if (existingSnapshot && existingStatus === 'READY') {
                        if (snapshotYpokatasthmaMatches(existingSnapshot, ypokatasthma)) {
                            totals.reused += 1;
                            items.push({ kodikos, status: 'REUSED_READY' });
                            continue;
                        }

                        totals.skippedExistingReady += 1;
                        warnings.push(`SKIPPED_EXISTING_READY_YP_MISMATCH:${kodikos}`);
                        items.push({
                            kodikos,
                            status: 'SKIPPED_EXISTING_READY',
                            reason: 'ypokatasthma_mismatch'
                        });
                        continue;
                    }

                    if (dryRun) {
                        totals.dryRunEligible += 1;
                        items.push({ kodikos, status: 'DRY_RUN_ELIGIBLE' });
                        continue;
                    }

                    const snapshot = await generateAndSaveWorkFactsForEmployeePeriod({
                        team,
                        company_kod,
                        kodikos,
                        apo,
                        eos,
                        scope,
                        ypokatasthma,
                        requestedBy,
                        force: false,
                        asOfDate: asOfContext.asOfDate,
                        asOfDateSource: asOfContext.asOfDateSource
                    });
                    const generatedStatus = String(snapshot?.status || '').trim();

                    if (snapshot?.saveStatus === 'LOCKED_SKIPPED') {
                        totals.locked += 1;
                        items.push({ kodikos, status: 'LOCKED_SKIPPED' });
                        continue;
                    }

                    if (generatedStatus === 'READY') {
                        totals.generated += 1;
                        items.push({ kodikos, status: 'GENERATED' });
                        continue;
                    }

                    totals.failed += 1;
                    items.push({
                        kodikos,
                        status: generatedStatus || 'FAILED',
                        message: Array.isArray(snapshot?.warnings)
                            ? snapshot.warnings.join(' | ')
                            : 'Η παραγωγή snapshot δεν ολοκληρώθηκε ως READY.'
                    });
                } catch (error) {
                    totals.failed += 1;
                    items.push({
                        kodikos,
                        status: 'FAILED',
                        message: error.message || 'Σφάλμα παραγωγής snapshot εργαζομένου.'
                    });
                }
            }

            if (employees.length === 0) {
                warnings.push('Δεν βρέθηκαν εργαζόμενοι που τέμνουν το ζητούμενο διάστημα.');
            }

            const hasSuccessfulItems =
                totals.generated +
                    totals.reused +
                    totals.locked +
                    totals.skippedExistingReady +
                    totals.dryRunEligible >
                0;
            const partialFailure = totals.failed > 0 && hasSuccessfulItems;
            const success = totals.failed === 0 || partialFailure;

            if (partialFailure) {
                warnings.push('PARTIAL_FAILURE: Κάποιοι εργαζόμενοι απέτυχαν.');
            }

            return res.status(success ? 200 : 500).json({
                success,
                partialFailure,
                dryRun,
                scope,
                apo,
                eos,
                ypokatasthma,
                maxEmployees,
                totals,
                items,
                warnings
            });
        } catch (error) {
            console.error('Error into kinhseisController -> batchGenerateWorkFactsSnapshots :', error);

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά το batch generate precalc snapshots.'
            });
        }
    };

    static startWorkFactsSnapshotBatchJob = async (req, res) => {
        try {
            const body = req.body || {};
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const requestedBy = String(
                req.session?.userName || req.session?.userId || req.session?.user || ''
            ).trim();
            const apo = normalizeSnapshotDateParam(body.apo || body.apo_hmeromhnia);
            const eos = normalizeSnapshotDateParam(body.eos || body.eos_hmeromhnia);
            const apoDate = parseSnapshotDateUTC(apo);
            const eosDate = parseSnapshotDateUTC(eos);
            const ypokatasthma = String(body.ypokatasthma || '').trim();
            const scope = String(body.scope || 'MONTHLY').trim().toUpperCase() || 'MONTHLY';
            const force = parseBooleanParam(body.force, false);
            const dryRun = parseBooleanParam(body.dryRun, false);
            const limitResult = parseOptionalPositiveIntegerParam(body.limit, 'limit');
            const maxEmployeesResult = parseOptionalPositiveIntegerParam(
                body.maxEmployees,
                'maxEmployees'
            );
            const asOfContext = resolveRequestWorkFactsAsOfContext(req);

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    reason: 'missing_session',
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }
            if (!asOfContext.ok) {
                return res.status(400).json({
                    success: false,
                    reason: asOfContext.reason,
                    message: 'Η ημερομηνία εφαρμογής της συνεδρίας δεν είναι έγκυρη.'
                });
            }

            const hasPrivilege = await hasApasxolhseisBatchPrivilege(req);
            if (!hasPrivilege) {
                return res.status(403).json({
                    success: false,
                    reason: 'insufficient_privileges',
                    message: 'Δεν έχετε δικαίωμα για batch snapshots Απασχολήσεων.'
                });
            }

            if (!apo || !eos || !apoDate || !eosDate) {
                return res.status(400).json({
                    success: false,
                    reason: 'invalid_period',
                    message: 'Λείπει ή δεν είναι έγκυρο το ημερομηνιακό διάστημα.'
                });
            }

            if (apoDate > eosDate) {
                return res.status(400).json({
                    success: false,
                    reason: 'invalid_period_order',
                    message: 'Το apo πρέπει να είναι μικρότερο ή ίσο από το eos.'
                });
            }

            if (scope !== 'MONTHLY') {
                return res.status(400).json({
                    success: false,
                    reason: 'unsupported_scope',
                    message: 'Για batch job υποστηρίζεται μόνο scope MONTHLY.'
                });
            }

            if (force === true) {
                return res.status(400).json({
                    success: false,
                    reason: 'force_not_allowed',
                    message: 'Το force:true δεν επιτρέπεται στο batch job.'
                });
            }

            if (limitResult.error) {
                return res.status(400).json({
                    success: false,
                    ...limitResult.error
                });
            }

            if (maxEmployeesResult.error) {
                return res.status(400).json({
                    success: false,
                    ...maxEmployeesResult.error
                });
            }

            const kodikoi = normalizeBatchKodikoi(body.kodikoi);
            const limit = limitResult.value;
            const maxEmployees = maxEmployeesResult.value;
            const startedJob = await startWorkFactsBatchJob({
                team,
                company_kod,
                apo,
                eos,
                scope,
                requestedBy,
                force: false,
                ypokatasthma,
                kodikoi,
                dryRun,
                limit,
                maxEmployees,
                asOfDate: asOfContext.asOfDate,
                asOfDateSource: asOfContext.asOfDateSource
            });

            if (startedJob.success !== true) {
                return res.status(startedJob.statusCode || 400).json({
                    success: false,
                    reason: startedJob.reason || 'invalid_batch_job',
                    message: 'Δεν ήταν δυνατή η εκκίνηση του batch snapshot job.',
                    details: startedJob.result || null
                });
            }

            const job = startedJob.job || {};
            const responsePayload = {
                success: true,
                jobId: job._id ? String(job._id) : '',
                jobKey: startedJob.jobKey || job.jobKey || '',
                status: job.status || 'RUNNING',
                message: startedJob.alreadyRunning
                    ? 'Υπάρχει ήδη ενεργό batch snapshot job.'
                    : 'Το batch snapshot job ξεκίνησε.'
            };

            if (startedJob.alreadyRunning) {
                responsePayload.reason = 'already_running';
                return res.json(responsePayload);
            }

            res.json(responsePayload);

            setImmediate(() => {
                generateWorkFactsForCompanyPeriod({
                    team,
                    company_kod,
                    apo,
                    eos,
                    scope,
                    requestedBy,
                    force: false,
                    ypokatasthma,
                    kodikoi,
                    reuseExistingReady: true,
                    dryRun,
                    limit,
                    maxEmployees,
                    updateProgressEachEmployee: true,
                    startedJob: job
                }).catch((error) => {
                    console.error(
                        'Background work facts snapshot batch job failed:',
                        error
                    );
                });
            });
        } catch (error) {
            console.error(
                'Error into kinhseisController -> startWorkFactsSnapshotBatchJob :',
                error
            );

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα κατά την εκκίνηση batch snapshot job.'
            });
        }
    };

    static getWorkFactsSnapshotBatchJobStatus = async (req, res) => {
        try {
            const team = String(req.session?.userTeam || '').trim();
            const company_kod = String(req.session?.companyInUse || '').trim();
            const jobId = String(req.params?.jobId || '').trim();

            if (!team || !company_kod) {
                return res.status(400).json({
                    success: false,
                    reason: 'missing_session',
                    message: 'Λείπουν απαραίτητα στοιχεία συνεδρίας.'
                });
            }

            const job = await getWorkFactsBatchJobStatus({
                idOrJobKey: jobId,
                team,
                company_kod
            });

            if (!job) {
                return res.status(404).json({
                    success: false,
                    reason: 'not_found',
                    message: 'Δεν βρέθηκε batch snapshot job.'
                });
            }

            return res.json({
                success: true,
                job
            });
        } catch (error) {
            console.error(
                'Error into kinhseisController -> getWorkFactsSnapshotBatchJobStatus :',
                error
            );

            return res.status(error.statusCode || 500).json({
                success: false,
                message: error.statusCode
                    ? error.message
                    : 'Σφάλμα ανάγνωσης batch snapshot job.'
            });
        }
    };

    static async getSynoloYperorion(team, company, employeeKod, xrhsh) {
        try {
            // Δημιουργία του aggregation pipeline
            const result = await ApasxolhseisModel.aggregate([
                {
                    $match: {
                        team: team,
                        company_kod: company,
                        kodikos: employeeKod,
                        xrhsh: xrhsh
                    }
                },
                {
                    $group: {
                        _id: null, // Δεν χρειαζόμαστε ομαδοποίηση με βάση κάποιο πεδίο
                        _id: null, // Δεν χρειαζόμαστε ομαδοποίηση με βάση κάποιο πεδίο

                        total_ores_yperorias: {
                            $sum: {
                                $add: [
                                    '$ores_nomimhs_yperorias',
                                    '$ores_nomimhs_yperorias_argion',
                                    '$ores_nomimhs_yperorias_nyxtas',
                                    '$ores_nomimhs_yperorias_argion_nyxtas',
                                    '$ores_paranomhs_yperorias',
                                    '$ores_paranomhs_yperorias_argion',
                                    '$ores_paranomhs_yperorias_nyxtas',
                                    '$ores_paranomhs_yperorias_argion_nyxtas'
                                ]
                            }
                        }
                    }
                },
                {
                    $project: {
                        _id: 0, // Αφαιρούμε το _id από τα αποτελέσματα
                        total_ores_yperorias: 1 // Προσθέτουμε το total_ores_yperorias στα αποτελέσματα
                    }
                }
            ]);

            return result.length > 0 ? result[0] : {}; // Επιστροφή του αποτελέσματος ως αντικείμενο
        } catch (error) {
            console.error('Σφάλμα κατά την ανάκτηση των συνολικών τιμών:', error);
            throw error;
        }
    }

    static getEthsioSynoloYperorion = async (req, res) => {
        const { team, company, employeeKod, xrhsh } = req.query;
        try {
            const synoloYperorion = await kinhseisController.getSynoloYperorion(
                team,
                company,
                employeeKod,
                xrhsh
            );

            // Αποστολή των αποτελεσμάτων στον πελάτη
            res.json(synoloYperorion);
        } catch (error) {
            console.error('Σφάλμα στο API endpoint:', error);
            res.status(500).json({ error: 'Κάτι πήγε στραβά' });
        }
    };

    static getApasxolhseis = async (req, res) => {
        try {
            const filter = buildApasxolhshKey(req, {
                team: req.query.team,
                company_kod: req.query.company_kod || req.query.company,
                ypokatasthma: req.query.ypokatasthma || req.query.ypokatasthma_Hidden,
                kodikos:
                    req.query.kodikos ||
                    req.query.employeeKod ||
                    req.query.kodikosHidden ||
                    req.query.ergazomenos_Hidden,
                xrhsh: req.query.xrhsh,
                periodos: req.query.periodos || req.query.periodos_Hidden,
                typos_apodoxon:
                    req.query.typos_apodoxon ||
                    req.query.typosApodoxon_Hidden ||
                    req.query.typ_apod,
                aa_misthodosias:
                    req.query.aa_misthodosias || req.query.aa_misthodosias_Hidden || '1'
            });

            const missingFields = validateApasxolhshKey(filter);

            if (missingFields.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία για την ανάκτηση απασχόλησης.',
                    missingFields,
                    filter
                });
            }

            const apasxolhseis = await ApasxolhseisModel.findOne(filter).lean();

            /*
            Προσοχή:
            Επιστρέφουμε apasxolhseis || null και ΟΧΙ { success, data },
            για να μη σπάσει ακόμα το υπάρχον frontend JS που πιθανότατα
            περιμένει κατευθείαν το object της απασχόλησης.
        */
            return res.json(apasxolhseis || null);
        } catch (error) {
            console.error('Error into kinhseisController -> getApasxolhseis :', error);

            return res.status(500).json({
                success: false,
                message: 'Σφάλμα κατά την ανάκτηση της απασχόλησης.',
                error: error.message
            });
        }
    };

    static update_session_typosApodoxon = async (req, res) => {
        const { typosApodoxon } = req.body;

        if (!typosApodoxon) {
            return res.json({ success: false, message: 'Λείπει η τιμή typosApodoxon' });
        }

        req.session.currentTyposApodoxon = typosApodoxon;

        res.json({ success: true });
    };

    static update_session_periodos = async (req, res) => {
        const { periodos } = req.body;

        if (!periodos) {
            return res.json({ success: false, message: 'Λείπει η τιμή periodos' });
        }

        req.session.periodInUse = periodos;

        res.json({ success: true });
    };

    static getKrathseisWithPososta = async (req, res) => {
        try {
            // Παράδειγμα λήψης startDate / endDate από query params
            const { startDate, endDate } = req.query;

            // Έλεγχος validity
            if (!startDate || isNaN(new Date(startDate).valueOf())) {
                return res.status(400).send('Invalid or missing startDate');
            }
            if (!endDate || isNaN(new Date(endDate).valueOf())) {
                return res.status(400).send('Invalid or missing endDate');
            }

            // Μετατροπή σε Date
            const start = new Date(startDate);
            const end = new Date(endDate);

            // Παράδειγμα: ο επιλεγμένος τύπος αποδοχών από session
            // (Αν δεν έχεις session, βάλε π.χ. query param ?typos=001)
            const selectedTyposApodoxon = req.query.typos || '001';
            const fieldName = `typos_apodoxon_${selectedTyposApodoxon}`;

            // 1) Φτιάχνουμε το aggregation pipeline
            const pipeline = [
                // Φιλτράρουμε με βάση τις ημερομηνίες
                {
                    $match: {
                        isxyei_apo: { $lte: end },
                        isxyei_eos: { $gte: start }
                    }
                },
                // Ενώνουμε (lookup) με το collection "krathseis"
                {
                    $lookup: {
                        from: 'krathseis', // το πραγματικό όνομα collection
                        localField: 'krathshId',
                        foreignField: '_id',
                        as: 'krathsh'
                    }
                },
                // Ξεπακετάρουμε τον πίνακα "krathsh" (θα έχει το πολύ 1 στοιχείο)
                {
                    $unwind: '$krathsh'
                },
                // Κάνουμε project μόνο τα απαραίτητα
                {
                    $project: {
                        _id: 0,
                        kodikos: '$krathsh.kodikos',
                        perigrafh: '$krathsh.perigrafh',
                        ypologizetaiStoForo: '$krathsh.ypologizetai_sto_foro',
                        ypologizetaiStisApodoxesAsfalishs: '$krathsh.apaiteitai_apodoxes_asfalishs',
                        ypologizetaiEpiPlasmatikhs: '$krathsh.ypologismos_epi_plasmatikhs',

                        // Φέρνουμε τα ποσοστά
                        pososta: {
                            pososto_ergazomenoy: '$pososto_ergazomenoy',
                            pososto_ergodoth: '$pososto_ergodoth',
                            synolo_pososton: '$synolo_pososton',
                            poso_ergazomenoy: '$poso_ergazomenoy',
                            poso_ergodoth: '$poso_ergodoth',
                            synolo_poson: '$synolo_poson',
                            plasmatikh_axia: '$poso_plasmatikhs_axias',
                            anotato_orio_palion: '$anotato_orio_palion',
                            anotato_orio_neon: '$anotato_orio_neon'
                        },

                        // Φέρνουμε δυναμικά το πεδίο "typos_apodoxon_XXX"
                        typosApodoxon: {
                            $toBool: `$krathsh.${fieldName}`
                            // Εναλλακτικά μπορούσαμε να κάνουμε απλώς `$krathsh.${fieldName}`
                        }
                    }
                },
                // Προαιρετικά ταξινομούμε βάσει "kodikos"
                {
                    $sort: { kodikos: 1 }
                }
            ];

            // 2) Τρέχουμε το aggregate
            const combinedData = await PosostaKrathseonModel.aggregate(pipeline);

            // 3) Φιλτράρουμε όσα έχουν το επιλεγμένο typosApodoxon === true
            const finalData = combinedData.filter((item) => item.typosApodoxon === true);

            // 4) Στέλνουμε το αποτέλεσμα
            res.json(finalData);
        } catch (error) {
            console.error('Error:', error);
            res.status(500).send('Error fetching data');
        }
    };

    static getAntistoixiseisByKrathshAndTypoApodoxon = async (req, res) => {
        const { team, etaireia, krathshKod, apo_typos_apodoxon } = req.query;

        // Έλεγχος παραμέτρων
        if (!team || !etaireia || !krathshKod || !apo_typos_apodoxon) {
            return res.status(400).json({ error: 'Missing required query parameters' });
        }

        try {
            const antistoixish = await AntistoixiseisModel.findOne({
                team: team,
                companyKod: etaireia,
                krathshKod: krathshKod,
                apo_typos_apodoxon: apo_typos_apodoxon
            })
                .select('kad eidikothta kpk se_typos_apodoxon epa')
                .lean();

            res.json(antistoixish);
        } catch (error) {
            console.error(error);
            res.status(500).json({ error: 'Internal Server Error' });
        }
    };

    static getSynoloArgion = async (req, res) => {
        try {
            const { team, company_kod, etos, startDate, endDate } = req.body;
            const rangeStart = new Date(startDate);
            const rangeEnd = new Date(endDate);
            if (!Number.isFinite(rangeStart.getTime()) || !Number.isFinite(rangeEnd.getTime())) {
                return res.status(400).json({ error: 'Μη έγκυρο διάστημα ημερομηνιών.' });
            }

            // Δημιουργούμε το φίλτρο για το ArgiesModel
            const filter = {
                team: team,
                company_kod: company_kod,
                etos: etos,
                hmeromhnia: mongoose.trusted({
                    $gte: rangeStart,
                    $lte: rangeEnd
                })
            };

            // Ανακτούμε τις εγγραφές που ταιριάζουν
            const argies = await ArgiesModel.find(filter, 'hmeromhnia'); // Επιλέγουμε μόνο την ημερομηνία

            // Εξαγωγή των ημερομηνιών σε έναν πίνακα
            const hmeromhnies = argies.map((argia) => argia.hmeromhnia);

            // Μετράμε τον αριθμό των αργιών
            const count = hmeromhnies.length;

            return res.json({ count, hmeromhnies });
        } catch (error) {
            console.error('Σφάλμα στο argies_astheneion:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static getSynoloHmeronMhErgasias = async (req, res) => {
        try {
            const { team, company_kod, ypokatasthma, kodikos, startDate, endDate } = req.body;

            const dateFilter = mongoose.trusted({
                $gte: new Date(startDate),
                $lte: new Date(endDate)
            });

            const baseFilter = {
                team: team,
                company_kod: company_kod,
                kodikos: kodikos,
                hmeromhnia: dateFilter
            };

            if (
                ypokatasthma !== undefined &&
                ypokatasthma !== null &&
                String(ypokatasthma).trim() !== ''
            ) {
                baseFilter.ypokatasthma = String(ypokatasthma).trim();
            }

            await assertErganiScopeCurrent(ProdhlomenaOrariaModel, baseFilter);

            // Φίλτρο ProdhlomenaOrariaModel για εργάσιμες ημέρες.
            const filter_ergasia = {
                ...baseFilter,
                kathgoria_ergasias_apologistika: 'ΕΡΓ'
            };

            // Φίλτρο ProdhlomenaOrariaModel για μη εργάσιμες ημέρες.
            const filter_mh_ergasia = {
                ...baseFilter,
                kathgoria_ergasias_apologistika: 'ΜΕ'
            };

            // Φίλτρο ProdhlomenaOrariaModel για ασθένεια.
            const filter_astheneia = {
                ...baseFilter,
                astheneia_apologistika: true
            };

            // Φίλτρο ProdhlomenaOrariaModel για ρεπό.
            const filter_repo = {
                ...baseFilter,
                kathgoria_ergasias_apologistika: 'ΑΝ'
            };

            // Ανακτούμε τις εργάσιμες ημερομηνίες
            const ergasimes = await ProdhlomenaOrariaModel.countDocuments(filter_ergasia);

            // Ανακτούμε τις μη εργάσιμες ημερομηνίες
            const mhErgasimesDocs = await ProdhlomenaOrariaModel.find(
                filter_mh_ergasia,
                'hmeromhnia'
            );
            const mhErgasimesDates = mhErgasimesDocs.map((doc) => doc.hmeromhnia);

            // Μετράμε τον αριθμό των μη εργασίμων ημερών
            const mhErgasimes = mhErgasimesDates.length;

            // Ανακτούμε τις ημέρες ασθένειας από τα απολογιστικά πεδία
            const astheneiaDocs = await ProdhlomenaOrariaModel.find(filter_astheneia, 'hmeromhnia');
            const astheneiaDates = astheneiaDocs.map((doc) => doc.hmeromhnia);

            // Μετράμε τον αριθμό των ημερών αυτών
            const astheneia = astheneiaDates.length;

            // Ανακτούμε τις ημερομηνίες των ρεπό
            const repoDocs = await ProdhlomenaOrariaModel.find(filter_repo, 'hmeromhnia');
            const repoDates = repoDocs.map((doc) => doc.hmeromhnia);

            // Μετράμε τον αριθμό των ρεπό
            const repo = repoDates.length;

            // Συνδυάζουμε τις μη εργάσιμες ημερομηνίες και τα ρεπό
            const mhErgasimesKaiRepoDates = [...mhErgasimesDates, ...repoDates];

            return res.json({
                ergasimes,
                mhErgasimes,
                astheneia,
                repo,
                mhErgasimesDates,
                repoDates,
                mhErgasimesKaiRepoDates
            });
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('Σφάλμα στο Hmeres_Mh_Ergasias:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static getSynoloProhgoymenonAstheneion = async (req, res) => {
        try {
            const { team, company_kod, xrhsh, kodikos, startDate, endDate } = req.body;
            const rangeStart = new Date(startDate);
            const rangeEnd = new Date(endDate);
            if (!Number.isFinite(rangeStart.getTime()) || !Number.isFinite(rangeEnd.getTime())) {
                return res.status(400).json({ error: 'Μη έγκυρο διάστημα ημερομηνιών.' });
            }

            // Δημιουργούμε το φίλτρο για το AstheneiesModel
            const filter = {
                team: team,
                company_kod: company_kod,
                xrhsh: xrhsh,
                kodikos: kodikos,
                apo_hmeromhnia_01: mongoose.trusted({
                    $gte: rangeStart,
                    $lte: rangeEnd
                })
            };

            const prohgoymenesAstheneies = await AstheneiesModel.find(filter);

            // Υπολογισμός συνόλων
            const synola = prohgoymenesAstheneies.reduce(
                (acc, record) => {
                    for (let i = 1; i <= 5; i++) {
                        acc.synolo_hmeron_less_3 += record[`days_less_3_0${i}`] || 0;
                        acc.synolo_hmeron_greater_3 += record[`days_greater_3_0${i}`] || 0;
                        acc.synolo_hmeron_astheneias += record[`synolo_astheneias_0${i}`] || 0;
                    }
                    return acc;
                },
                {
                    synolo_hmeron_less_3: 0,
                    synolo_hmeron_greater_3: 0,
                    synolo_hmeron_astheneias: 0
                }
            );

            return res.json({ synola });
            // return synola;
        } catch (error) {
            const pending = pendingResultResponse(error);
            if (pending) return res.status(409).json(pending);
            console.error('Σφάλμα στο argies_astheneion:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static get_Asfalistikes_Klaseis_Gia_Epidothsh_Efka = async (req, res) => {
        try {
            const { etos, pragmatikoHmeromisthioParsed } = req.body;
            const dailyWage = Number(pragmatikoHmeromisthioParsed);
            if (pragmatikoHmeromisthioParsed === null || pragmatikoHmeromisthioParsed === '' ||
                !Number.isFinite(dailyWage)) {
                return res.status(400).json({ error: 'Μη έγκυρο ημερομίσθιο.' });
            }

            const query = {
                $or: [
                    { kodikos: mongoose.trusted({ $in: ['03', '08'] }), etos: etos },
                    {
                        etos: etos,
                        apo_orio: mongoose.trusted({ $lte: dailyWage }),
                        eos_orio: mongoose.trusted({ $gte: dailyWage })
                    }
                ]
            };

            const results = await AsfalistikesKlaseisModel.find(query).limit(3).lean();
            res.json(results);
        } catch (error) {
            console.error('Σφάλμα στο Asfalistikes_Klaseis_Gia_Epidothsh_Efka:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static get_Kathgories_Adeion = async (req, res) => {
        try {
            const results = await KathgoriesAdeiasModel.find().sort({ aa: 1 }).lean();
            res.json(results);
        } catch (error) {
            console.error('Σφάλμα στο get_Kathgories_Adeion:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static get_Hmeromhnies_Astheneion = async (req, res) => {
        try {
            const { team, company_kod, ypokatasthma, kodikos, ...dates } = req.body;

            // --- Διαχωρισμός σε ασθένειες & άδειες ---
            const hmeromhniesAstheneion = {};
            const hmeromhniesAdeion = {};

            Object.keys(dates).forEach((key) => {
                if (
                    key.startsWith('apo_hmeromhnia_adeias_') ||
                    key.startsWith('eos_hmeromhnia_adeias_')
                ) {
                    hmeromhniesAdeion[key] = dates[key];
                } else {
                    hmeromhniesAstheneion[key] = dates[key];
                }
            });

            let sicknessDatesGrouped = [];
            let totalSicknessDays = 0;

            // --- Χρησιμοποιούμε `for...of` αντί για `forEach` για να λειτουργεί το `await` ---
            for (const key of Object.keys(hmeromhniesAdeion).filter((k) =>
                k.startsWith('apo_hmeromhnia_adeias_')
            )) {
                const eosKey = key.replace('apo_hmeromhnia_adeias_', 'eos_hmeromhnia_adeias_');
                const startAdeia = new Date(hmeromhniesAdeion[key]);
                const endAdeia = new Date(hmeromhniesAdeion[eosKey]);

                let currentSicknessDates = [];

                for (const sicknessKey of Object.keys(hmeromhniesAstheneion).filter((k) =>
                    k.startsWith('apo_hmeromhnia_')
                )) {
                    const eosSicknessKey = sicknessKey.replace(
                        'apo_hmeromhnia_',
                        'eos_hmeromhnia_'
                    );
                    const apoDate = new Date(hmeromhniesAstheneion[sicknessKey]);
                    const eosDate = new Date(hmeromhniesAstheneion[eosSicknessKey]);

                    // Αν η ασθένεια βρίσκεται εντός της τρέχουσας άδειας
                    if (apoDate <= endAdeia && eosDate >= startAdeia) {
                        currentSicknessDates.push({ apoDate, eosDate });
                    }
                }

                let sicknessDatesForCurrentAdeia = [];

                for (const { apoDate, eosDate } of currentSicknessDates) {
                    const sicknessFilter = {
                        team,
                        company_kod,
                        kodikos,
                        astheneia_apologistika: true,
                        hmeromhnia: mongoose.trusted({ $gte: apoDate, $lte: eosDate })
                    };

                    if (
                        ypokatasthma !== undefined &&
                        ypokatasthma !== null &&
                        String(ypokatasthma).trim() !== ''
                    ) {
                        sicknessFilter.ypokatasthma = String(ypokatasthma).trim();
                    }

                    await assertErganiScopeCurrent(ProdhlomenaOrariaModel, sicknessFilter);
                    const sicknessDocs = await ProdhlomenaOrariaModel.find(
                        sicknessFilter,
                        'hmeromhnia'
                    );

                    let foundDates = sicknessDocs.map(
                        (d) => new Date(d.hmeromhnia).toISOString().split('T')[0]
                    );
                    foundDates = Array.from(new Set(foundDates)).sort();

                    foundDates = foundDates.map((dateStr) => {
                        const realDate = new Date(dateStr);
                        return realDate.toLocaleDateString('el-GR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric'
                        });
                    });

                    sicknessDatesForCurrentAdeia.push(...foundDates);
                }

                // Αφαίρεση διπλότυπων και ταξινόμηση
                sicknessDatesForCurrentAdeia = Array.from(
                    new Set(sicknessDatesForCurrentAdeia)
                ).sort();

                // --- Προσθήκη στο grouped array (μία εγγραφή ανά άδεια) ---
                sicknessDatesGrouped.push(sicknessDatesForCurrentAdeia);
                totalSicknessDays += sicknessDatesForCurrentAdeia.length;
            }

            // --- Μετατροπή σε ενιαίο string με ", " ---
            const allDatesFlat = sicknessDatesGrouped.flat();
            const sicknessDatesString = allDatesFlat.join(', ');

            return res.json({
                sicknessDatesGrouped,
                sicknessDatesString,
                totalSicknessDays
            });
        } catch (error) {
            console.error('Σφάλμα στο /get-sickness-dates:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static getSynoloProhgoymenonAdeion = async (req, res) => {
        try {
            const { team, company_kod, xrhsh, kodikos, startDate, endDate } = req.body;

            const rangeStart = new Date(startDate);
            const rangeEnd = new Date(endDate);
            if (!Number.isFinite(rangeStart.getTime()) || !Number.isFinite(rangeEnd.getTime()) || rangeStart > rangeEnd) {
                return res.status(400).json({ error: 'Μη έγκυρο διάστημα ημερομηνιών.' });
            }

            // Οι θέσεις άδειας αποθηκεύονται στην εγγραφή απασχόλησης της περιόδου.
            const filter = {
                team, company_kod, xrhsh, kodikos,
                $or: [
                    { apo_hmeromhnia_adeias_01: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) },
                    { apo_hmeromhnia_adeias_02: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) },
                    { apo_hmeromhnia_adeias_03: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) },
                    { apo_hmeromhnia_adeias_04: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) },
                    { apo_hmeromhnia_adeias_05: mongoose.trusted({ $gte: rangeStart, $lte: rangeEnd }) }
                ]
            };

            const prohgoymenesAdeies = await ApasxolhseisModel.find(filter);

            // Υπολογισμός συνόλων
            const synola = prohgoymenesAdeies.reduce(
                (acc, record) => {
                    for (let i = 1; i <= 5; i++) {
                        const leaveStart = record[`apo_hmeromhnia_adeias_0${i}`];
                        if (leaveStart && leaveStart >= rangeStart && leaveStart <= rangeEnd) {
                            acc.synolo_hmeron_adeias += record[`hmeres_adeias_0${i}`] || 0;
                        }
                    }
                    return acc;
                },
                {
                    synolo_hmeron_adeias: 0
                }
            );

            return res.json({ synola });
        } catch (error) {
            console.error('Σφάλμα στο getSynoloProhgoymenonAdeion:', error);
            return res.status(500).json({ error: error.message });
        }
    };

    static getSynoloApodoxonProhgoymenonPeriodon = async (req, res) => {
        try {
            const { team, company_kod, xrhsh, kodikos, periodos, typos_apodoxon } = req.body;
            if (typeof periodos !== 'string' && typeof periodos !== 'number') {
                return res.status(400).json({ error: 'Μη έγκυρη περίοδος.' });
            }

            // 🔹 Βρίσκουμε όλες τις εγγραφές με periodos < periodos
            const apodoxes = await ApasxolhseisModel.find({
                team: team,
                company_kod: company_kod,
                xrhsh: xrhsh,
                kodikos: kodikos,
                typos_apodoxon: typos_apodoxon,
                periodos: mongoose.trusted({ $lt: periodos }) // ✅ MongoDB τρόπος για periodos < periodos
            });

            // ✅ Αν δεν βρεθούν εγγραφές, επιστρέφουμε 0 (για αποφυγή undefined errors)
            if (!apodoxes || apodoxes.length === 0) {
                return res.status(200).json({
                    synolo_apodoxon: 0,
                    synolo_hmeres_asfalishs: 0
                });
            }

            // ✅ Χρησιμοποιούμε reduce() αντί για forEach() 🚀
            const { synolo_apodoxon, synolo_hmeres_asfalishs } = apodoxes.reduce(
                (acc, entry) => {
                    acc.synolo_apodoxon +=
                        (entry.synolo_mikton_apodoxon || 0) - (entry.paranomes_yperories || 0);
                    acc.synolo_hmeres_asfalishs += entry.hmeres_asfalishs || 0;
                    return acc;
                },
                { synolo_apodoxon: 0, synolo_hmeres_asfalishs: 0 } // Αρχικές τιμές
            );

            // ✅ Επιστροφή αποτελεσμάτων
            return res.status(200).json({
                synolo_apodoxon,
                synolo_hmeres_asfalishs
            });
        } catch (error) {
            console.error('Σφάλμα στο getSynoloApodoxonProhgoymenonPeriodon:', error);
            return res.status(500).json({ error: 'Σφάλμα διακομιστή, δοκιμάστε ξανά.' });
        }
    };

    static postApasxolhseisForm = async (req, res) => {
        const sessionUserTeam = req.session.userTeam;
        const sessionCompanyInUse = req.session.companyInUse;
        const sessionEtos = req.session.yearInUse;

        const { formData, filesToUpdate } = req.body;

        if (filesToUpdate.enhmeroshApasxolhseon) {
            const filter = buildApasxolhshKey(req, {
                team: sessionUserTeam,
                company_kod: sessionCompanyInUse,
                ypokatasthma: formData.ypokatasthma_Hidden,
                kodikos: formData.kodikosHidden,
                xrhsh: sessionEtos,
                periodos: formData.periodos_Hidden,
                typos_apodoxon: formData.typosApodoxon_Hidden,
                aa_misthodosias: formData.aa_misthodosias_Hidden
            });

            const missingFields = validateApasxolhshKey(filter);

            if (missingFields.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Λείπουν απαραίτητα στοιχεία για την αποθήκευση απασχόλησης.',
                    missingFields,
                    filter
                });
            }

            try {
                const toDate = new Date(formData.eosHmeromhnia);
                toDate.setUTCHours(23, 59, 59, 999);
                await assertErganiScopeCurrent(ProdhlomenaOrariaModel, {
                    team: sessionUserTeam, company_kod: sessionCompanyInUse,
                    ypokatasthma: filter.ypokatasthma, kodikos: filter.kodikos,
                    hmeromhnia: mongoose.trusted({ $gte: new Date(formData.apoHmeromhnia), $lte: toDate })
                });
            } catch (error) {
                const pending = pendingResultResponse(error);
                if (pending) return res.status(409).json(pending);
                throw error;
            }

            let updateData = {
                $set: {
                    ...filter,

                    exoflhsh: formData.exoflhsh_Hidden,
                    poso_plhromhs: parseFloat(formData.poso_plhromhs_Hidden.replace(',', '.')),
                    synolo_apodoxon: parseFloat(formData.synoloApodoxon.replace(',', '.')),
                    symfonhtheis_misthos: parseFloat(
                        formData.symfonhtheisMisthos.replace(',', '.')
                    ),
                    nomimo_hmeromisthio: parseFloat(formData.nomimoHmeromisthio.replace(',', '.')),
                    pragmatiko_hmeromisthio: parseFloat(
                        formData.pragmatikoHmeromisthio.replace(',', '.')
                    ),
                    nomimo_oromisthio: parseFloat(formData.nomimoOromisthio.replace(',', '.')),
                    pragmatiko_oromisthio: parseFloat(
                        formData.pragmatikoOromisthio.replace(',', '.')
                    ),
                    hmeres_ergasias: parseFloat(formData.hmeresErgasias.replace(',', '.')),
                    ores_ergasias: parseFloat(formData.oresErgasias.replace(',', '.')),
                    hmeres_apoysias: parseFloat(formData.hmeresApoysias.replace(',', '.')),
                    ores_apoysias: parseFloat(formData.oresApoysias.replace(',', '.')),
                    hmeres_ergasias_meion_apoysies: parseFloat(
                        formData.hmeresErgasiasMeionApoysies.replace(',', '.')
                    ),
                    ores_ergasias_meion_apoysies: parseFloat(
                        formData.oresErgasiasMeionApoysies.replace(',', '.')
                    ),
                    hmeres_asfalishs: parseFloat(formData.hmeresAsfalishs.replace(',', '.')),
                    ores_argion: parseFloat(formData.oresArgion.replace(',', '.')),
                    axia_argion: parseFloat(formData.axiaArgion.replace(',', '.')),
                    asfalistikh_axia_argion: parseFloat(
                        formData.asfalistikhAxiaArgion.replace(',', '.')
                    ),
                    ores_nyxtas: parseFloat(formData.oresNyxtas.replace(',', '.')),
                    axia_nyxtas: parseFloat(formData.axiaNyxtas.replace(',', '.')),
                    asfalistikh_axia_nyxtas: parseFloat(
                        formData.asfalistikhAxiaNyxtas.replace(',', '.')
                    ),
                    ores_yperergasias: parseFloat(formData.oresYperergasias.replace(',', '.')),
                    axia_yperergasias: parseFloat(formData.axiaYperergasias.replace(',', '.')),
                    asfalistikh_axia_yperergasias: parseFloat(
                        formData.asfalistikhAxiaYperergasias.replace(',', '.')
                    ),
                    ores_yperergasias_nyxtas: parseFloat(
                        formData.oresYperergasiasNyxtas.replace(',', '.')
                    ),
                    axia_yperergasias_nyxtas: parseFloat(
                        formData.axiaYperergasiasNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_yperergasias_nyxtas: parseFloat(
                        formData.asfalistikhAxiaYperergasiasNyxtas.replace(',', '.')
                    ),
                    ores_yperergasias_argion: parseFloat(
                        formData.oresYperergasiasArgion.replace(',', '.')
                    ),
                    axia_yperergasias_argion: parseFloat(
                        formData.axiaYperergasiasArgion.replace(',', '.')
                    ),
                    asfalistikh_axia_yperergasias_argion: parseFloat(
                        formData.asfalistikhAxiaYperergasiasArgion.replace(',', '.')
                    ),
                    ores_yperergasias_argion_nyxtas: parseFloat(
                        formData.oresYperergasiasArgionNyxtas.replace(',', '.')
                    ),
                    axia_yperergasias_argion_nyxtas: parseFloat(
                        formData.axiaYperergasiasArgionNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_yperergasias_argion_nyxtas: parseFloat(
                        formData.asfalistikhAxiaYperergasiasArgionNyxtas.replace(',', '.')
                    ),
                    ores_nomimhs_yperorias: parseFloat(
                        formData.oresNomimhsYperorias.replace(',', '.')
                    ),
                    axia_nomimhs_yperorias: parseFloat(
                        formData.axiaNomimhsYperorias.replace(',', '.')
                    ),
                    asfalistikh_axia_nomimhs_yperorias: parseFloat(
                        formData.asfalistikhAxiaNomimhsYperorias.replace(',', '.')
                    ),
                    ores_nomimhs_yperorias_nyxtas: parseFloat(
                        formData.oresNomimhsYperoriasNyxtas.replace(',', '.')
                    ),
                    axia_nomimhs_yperorias_nyxtas: parseFloat(
                        formData.axiaNomimhsYperoriasNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_nomimhs_yperorias_nyxtas: parseFloat(
                        formData.asfalistikhAxiaNomimhsYperoriasNyxtas.replace(',', '.')
                    ),
                    ores_nomimhs_yperorias_argion: parseFloat(
                        formData.oresNomimhsYperoriasArgion.replace(',', '.')
                    ),
                    axia_nomimhs_yperorias_argion: parseFloat(
                        formData.axiaNomimhsYperoriasArgion.replace(',', '.')
                    ),
                    asfalistikh_axia_nomimhs_yperorias_argion: parseFloat(
                        formData.asfalistikhAxiaNomimhsYperoriasArgion.replace(',', '.')
                    ),
                    ores_nomimhs_yperorias_argion_nyxtas: parseFloat(
                        formData.oresNomimhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    axia_nomimhs_yperorias_argion_nyxtas: parseFloat(
                        formData.axiaNomimhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_nomimhs_yperorias_argion_nyxtas: parseFloat(
                        formData.asfalistikhAxiaNomimhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    ores_paranomhs_yperorias: parseFloat(
                        formData.oresParanomhsYperorias.replace(',', '.')
                    ),
                    axia_paranomhs_yperorias: parseFloat(
                        formData.axiaParanomhsYperorias.replace(',', '.')
                    ),
                    asfalistikh_axia_paranomhs_yperorias: parseFloat(
                        formData.asfalistikhAxiaParanomhsYperorias.replace(',', '.')
                    ),
                    ores_paranomhs_yperorias_nyxtas: parseFloat(
                        formData.oresParanomhsYperoriasNyxtas.replace(',', '.')
                    ),
                    axia_paranomhs_yperorias_nyxtas: parseFloat(
                        formData.axiaParanomhsYperoriasNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_paranomhs_yperorias_nyxtas: parseFloat(
                        formData.asfalistikhAxiaParanomhsYperoriasNyxtas.replace(',', '.')
                    ),
                    ores_paranomhs_yperorias_argion: parseFloat(
                        formData.oresParanomhsYperoriasArgion.replace(',', '.')
                    ),
                    axia_paranomhs_yperorias_argion: parseFloat(
                        formData.axiaParanomhsYperoriasArgion.replace(',', '.')
                    ),
                    asfalistikh_axia_paranomhs_yperorias_argion: parseFloat(
                        formData.axiaParanomhsYperoriasArgion.replace(',', '.')
                    ),
                    ores_paranomhs_yperorias_argion_nyxtas: parseFloat(
                        formData.oresParanomhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    axia_paranomhs_yperorias_argion_nyxtas: parseFloat(
                        formData.axiaParanomhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    asfalistikh_axia_paranomhs_yperorias_argion_nyxtas: parseFloat(
                        formData.asfalistikhAxiaParanomhsYperoriasArgionNyxtas.replace(',', '.')
                    ),
                    ores_ergasias_6_hmeras: parseFloat(
                        formData.oresErgasias6Hmeras.replace(',', '.')
                    ),
                    axia_ergasias_6_hmeras: parseFloat(
                        formData.axiaErgasias6Hmeras.replace(',', '.')
                    ),
                    ores_prostheths_ergasias: parseFloat(
                        formData.oresProsthethsErgasias.replace(',', '.')
                    ),
                    axia_prostheths_ergasias: parseFloat(
                        formData.axiaProsthethsErgasias.replace(',', '.')
                    ),
                    synolo_prosayxhseon: parseFloat(formData.synoloProsayxhseon.replace(',', '.')),
                    taktikes_apodoxes_mh_ypologizomenes_se_dora_text:
                        formData.taktikesApodoxesMhYpologizomenesSeDoraText,
                    taktikes_apodoxes_mh_ypologizomenes_se_dora: parseFloat(
                        formData.taktikesApodoxesMhYpologizomenesSeDora.replace(',', '.')
                    ),
                    taktikes_apodoxes_ypologizomenes_se_dora_text:
                        formData.taktikesApodoxesYpologizomenesSeDoraText,
                    taktikes_apodoxes_ypologizomenes_se_dora: parseFloat(
                        formData.taktikesApodoxesYpologizomenesSeDora.replace(',', '.')
                    ),
                    sympsifistees_apodoxes: parseFloat(
                        formData.sympsifisteesApodoxes.replace(',', '.')
                    ),
                    synolo_taktika_kataballomenon_apodoxon: parseFloat(
                        formData.synoloTaktikaKataballomenonApodoxon.replace(',', '.')
                    ),
                    epimerizomenes_se_mhnes_ergasias_text:
                        formData.epimerizomenesSeMhnesErgasiasText,
                    epimerizomenes_se_mhnes_ergasias: parseFloat(
                        formData.epimerizomenesSeMhnesErgasias.replace(',', '.')
                    ),
                    prim_bonus_text: formData.primBonusText,
                    prim_bonus: parseFloat(formData.primBonus.replace(',', '.')),
                    apallassomenes_foroy_text: formData.apallassomenesForoyText,
                    apallassomenes_foroy: parseFloat(
                        formData.apallassomenesForoy.replace(',', '.')
                    ),
                    apallassomenes_krathseon_text: formData.apallassomenesKrathseonText,
                    apallassomenes_krathseon: parseFloat(
                        formData.apallassomenesKrathseon.replace(',', '.')
                    ),
                    synolo_ektakta_kataballomenon_apodoxon: parseFloat(
                        formData.synoloEktaktaKataballomenonApodoxon.replace(',', '.')
                    ),
                    meiosh_ergatikhs_eisforas: parseFloat(
                        formData.meioshErgatikhsEisforas.replace(',', '.')
                    ),
                    meiosh_ergodotikhs_eisforas: parseFloat(
                        formData.epidothshErgodotikhsEisforas.replace(',', '.')
                    ),
                    neo_pragmatiko_hmeromisthio: parseFloat(
                        formData.neoPragmatikoHmeromisthio.replace(',', '.')
                    ),
                    pragmatiko_hmeromisthio_astheneias: parseFloat(
                        formData.pragmatikoHmeromisthioAstheneias.replace(',', '.')
                    ),
                    apo_hmeromhnia: formData.apoHmeromhnia,
                    eos_hmeromhnia: formData.eosHmeromhnia,
                    synolo_asfalistikhs_axias_prosayxhseon: parseFloat(
                        formData.synoloAsfalistikhsAxias.replace(',', '.')
                    ),
                    synolo_mikton_apodoxon: parseFloat(
                        formData.synoloMiktonApodoxon.replace(',', '.')
                    ),
                    synolo_krathseon_i: parseFloat(formData.synoloKrathseon_I.replace(',', '.')),
                    synolo_foroy:
                        formData.dotoPlhroteo_Hidden === 'true'
                            ? parseFloat(formData.synoloForoy.replace(',', '.'))
                            : parseFloat(formData.synolo_foroy.replace(',', '.')),
                    prokatabolh: parseFloat(formData.prokatabolh.replace(',', '.')),
                    plhroteo: parseFloat(formData.plhroteo.replace(',', '.')),
                    asfalistikes_apodoxes: parseFloat(
                        formData.asfalistikes_apodoxes.replace(',', '.')
                    ),
                    asfalistikes_apodoxes_hidden: parseFloat(
                        formData.asfalistikes_apodoxes_hidden.replace(',', '.')
                    ),
                    synolo_axias_krathshs_ergazomenoy: parseFloat(
                        formData.synolo_axias_krathshs_ergazomenoy.replace(',', '.')
                    ),
                    synolo_axias_krathshs_ergodoth: parseFloat(
                        formData.synolo_axias_krathshs_ergodoth.replace(',', '.')
                    ),
                    synolo_axias_krathshs_ergazomenoy_ypologizomenh_sto_foro: parseFloat(
                        formData.synolo_axias_krathshs_ergazomenoy_ypologizomenh_sto_foro.replace(
                            ',',
                            '.'
                        )
                    ),
                    synolo_axias_krathshs_ergodoth_ypologizomenh_sto_foro: parseFloat(
                        formData.synolo_axias_krathshs_ergodoth_ypologizomenh_sto_foro.replace(
                            ',',
                            '.'
                        )
                    ),
                    synolo_axias_krathshs_ergazomenoy_mh_ypologizomenh_sto_foro: parseFloat(
                        formData.synolo_axias_krathshs_ergazomenoy_mh_ypologizomenh_sto_foro.replace(
                            ',',
                            '.'
                        )
                    ),
                    synolo_axias_krathshs_ergodoth_mh_ypologizomenh_sto_foro: parseFloat(
                        formData.synolo_axias_krathshs_ergodoth_mh_ypologizomenh_sto_foro.replace(
                            ',',
                            '.'
                        )
                    ),
                    ethsio_forologhteo_poso_taktikon_apodoxon: parseFloat(
                        formData.ethsio_forologhteo_poso_taktikon_apodoxon.replace(',', '.')
                    ),
                    forologhteo_poso_taktikon_apodoxon: parseFloat(
                        formData.forologhteo_poso_taktikon_apodoxon.replace(',', '.')
                    ),
                    analogoyn_foros_pro_ekptoshs: parseFloat(
                        formData.analogoyn_foros_pro_ekptoshs.replace(',', '.')
                    ),
                    mhniaios_analogoyn_foros_pro_ekptoshs: parseFloat(
                        formData.mhniaios_analogoyn_foros_pro_ekptoshs.replace(',', '.')
                    ),
                    eisfora_allhleggyhs: parseFloat(formData.eisfora_allhleggyhs.replace(',', '.')),
                    ekptosh_logo_oikogeneiakhs_katastashs: parseFloat(
                        formData.ekptosh_logo_oikogeneiakhs_katastashs.replace(',', '.')
                    ),
                    mhniaia_ekptosh_logo_oikogeneiakhs_katastashs: parseFloat(
                        formData.mhniaia_ekptosh_logo_oikogeneiakhs_katastashs.replace(',', '.')
                    ),
                    analogoyn_foros_meta_thn_ekptosh: parseFloat(
                        formData.analogoyn_foros_meta_thn_ekptosh.replace(',', '.')
                    ),
                    analogoyn_foros_epoxikon:
                        parseFloat((formData.analogoyn_foros_epoxikon || '0').replace(',', '.')) ||
                        0,
                    synolo_ektakton_amoibon: parseFloat(
                        formData.synolo_ektakton_amoibon.replace(',', '.')
                    ),
                    analogoyn_foros_ektakton_amoibon: parseFloat(
                        formData.analogoyn_foros_ektakton_amoibon.replace(',', '.')
                    ),
                    synolo_less_3: formData.synolo_less_3,
                    synolo_greater_3: formData.synolo_greater_3,
                    geniko_synolo_hmeron_astheneias: formData.geniko_synolo_hmeron_astheneias,
                    geniko_synolo_epidothshs_efka: parseFloat(
                        formData.geniko_synolo_epidothshs_efka.replace(',', '.')
                    ),
                    geniko_synolo_astheneias: parseFloat(
                        formData.geniko_synolo_astheneias.replace(',', '.')
                    ),
                    ergasiako_etos: formData.ergasiako_etos,
                    epomeno_ergasiako_etos: formData.epomeno_ergasiako_etos,
                    diasthma_apasxolhshs: formData.diasthma_apasxolhshs,
                    dikaioymenh_astheneia_trexontos_ergasiakoy_etoys:
                        formData.dikaioymenh_astheneia_trexontos_ergasiakoy_etoys,
                    diasthma_hmeron_astheneias: formData.diasthma_hmeron_astheneias,
                    lhfteisa_adeia_asteneias_prohgoymenon_mhnon:
                        formData.lhfteisa_adeia_asteneias_prohgoymenon_mhnon,
                    mh_ergasimes_basei_orarioy: formData.mh_ergasimes_basei_orarioy,
                    mh_ergasimes_hmeromhnies: formData.mh_ergasimes_hmeromhnies,
                    ypoloipo_adeias_astheneias_trexontos_etoys:
                        formData.ypoloipo_adeias_astheneias_trexontos_etoys,
                    repo: formData.repo,
                    repo_hmeromhnies: formData.repo_hmeromhnies,
                    argies: formData.argies,
                    argies_hmeromhnies: formData.argies_hmeromhnies,
                    argies_mh_ergasimon_repo: formData.argies_mh_ergasimon_repo,
                    argies_mh_ergasimon_repo_hmeromhnies:
                        formData.argies_mh_ergasimon_repo_hmeromhnies,
                    synolo_hmeron_adeias: formData.synolo_hmeron_adeias,
                    synolo_oron_adeias: formData.synolo_oron_adeias,
                    synolo_apodoxon_epidomatos_adeias: parseFloat(
                        formData.synolo_apodoxon_epidomatos_adeias.replace(',', '.')
                    ),
                    synolo_apodoxon_adeias: parseFloat(
                        formData.synolo_apodoxon_adeias.replace(',', '.')
                    ),
                    hmerologiako_etos_adeias: formData.hmerologiako_etos_adeias,
                    epomeno_hmerologiako_etos_adeias: formData.epomeno_hmerologiako_etos_adeias,
                    ergasiako_etos_adeias: formData.ergasiako_etos_adeias,
                    etos_adeias: formData.etos_adeias,
                    dikaioymenh_adeia: formData.dikaioymenh_adeia,
                    lhfteisa_adeia_prohgoymenon_mhnon: formData.lhfteisa_adeia_prohgoymenon_mhnon,
                    ypoloipo_adeias_trexontos_etoys: formData.ypoloipo_adeias_trexontos_etoys,
                    diasthma_hmeron_adeias: formData.diasthma_hmeron_adeias_timh,
                    repo_adeias: formData.repo_adeias,
                    repo_adeias_hmeromhnies: formData.repo_adeias_hmeromhnies,
                    argies_adeias: formData.argies_adeias,
                    argies_adeias_hmeromhnies: formData.argies_adeias_hmeromhnies,
                    astheneies_adeias: formData.astheneies_adeias,
                    astheneies_adeias_hmeromhnies: formData.astheneies_adeias_hmeromhnies,
                    koines_hmeres_repo_argion_astheneion_adeias:
                        formData.koines_hmeres_repo_argion_astheneion_adeias,
                    koines_hmeres_repo_argion_astheneion_adeias_hmeromhnies:
                        formData.koines_hmeres_repo_argion_astheneion_adeias_hmeromhnies,
                    ypoloipo_adeias: formData.ypoloipo_adeias
                }
            };

            fieldsStoixeionKrathseon.forEach((fieldStoixeio) => {
                for (let i = 1; i <= aa_krathseon; i++) {
                    const fieldNameStoixeioy = `${fieldStoixeio}_${i < 10 ? '0' + i : i}`;

                    if (numberFieldsKrathseon.has(fieldStoixeio)) {
                        const rawValue = formData[fieldNameStoixeioy];
                        const parsedValue = parseFloat(String(rawValue || '0').replace(',', '.'));
                        updateData.$set[fieldNameStoixeioy] = parsedValue || 0;
                    } else if (booleanFieldsKrathseon.has(fieldStoixeio)) {
                        updateData.$set[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || false;
                    } else {
                        updateData.$set[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || null;
                    }
                }
            });

            fieldsStoixeionAstheneion.forEach((fieldStoixeio) => {
                for (let i = 1; i <= aa_astheneion; i++) {
                    const fieldNameStoixeioy = `${fieldStoixeio}_${i < 10 ? '0' + i : i}`;

                    if (numberFieldsAstheneion.has(fieldStoixeio)) {
                        const rawValue = formData[fieldNameStoixeioy];
                        const parsedValue = parseFloat(String(rawValue || '0').replace(',', '.'));
                        updateData.$set[fieldNameStoixeioy] = parsedValue || 0;
                    } else if (booleanFieldsAstheneion.has(fieldStoixeio)) {
                        updateData.$set[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || false;
                    } else {
                        updateData.$set[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || null;
                    }
                }
            });

            fieldsStoixeionAdeion.forEach((fieldStoixeio) => {
                for (let i = 1; i <= aa_adeion; i++) {
                    const fieldNameStoixeioy = `${fieldStoixeio}_${i < 10 ? '0' + i : i}`;

                    if (numberFieldsAdeion.has(fieldStoixeio)) {
                        const rawValue = formData[fieldNameStoixeioy];
                        const parsedValue = parseFloat(String(rawValue || '0').replace(',', '.'));
                        updateData.$set[fieldNameStoixeioy] = parsedValue || 0;
                    } else {
                        updateData.$set[fieldNameStoixeioy] = formData[fieldNameStoixeioy] || null;
                    }
                }
            });

            const options = {
                upsert: true,
                new: true,
                runValidators: true,
                setDefaultsOnInsert: true
            };

            try {
                const savedApasxolhsh = await ApasxolhseisModel.findOneAndUpdate(
                    filter,
                    updateData,
                    options
                ).lean();

                return res.json({
                    success: true,
                    message: 'Η απασχόληση αποθηκεύτηκε επιτυχώς.',
                    data: savedApasxolhsh
                });
            } catch (error) {
                console.error('Error into kinhseisController -> postApasxolhseisForm :', error);

                if (error?.code === 11000) {
                    return res.status(409).json({
                        success: false,
                        message: 'Υπάρχει ήδη απασχόληση με τα ίδια βασικά στοιχεία.',
                        error: error.message
                    });
                }

                return res.status(500).json({
                    success: false,
                    message: 'Σφάλμα κατά την αποθήκευση της απασχόλησης.',
                    error: error.message
                });
            }
        }

        if (filesToUpdate.enhmeroshAstheneion) {
        }
    };

    static deleteApasxolhseis = async (req, res) => {
        try {
            await ApasxolhseisModel.deleteOne({ _id: req.params.id });
            res.json({ success: true, redirectUrl: '/companies/genikastoixeia' });
        } catch (error) {
            throw error;
        }
    };
}

module.exports = kinhseisController;
