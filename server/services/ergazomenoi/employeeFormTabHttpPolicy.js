'use strict';

const mongoose = require('mongoose');
const { resolveEmployeeFormTabAccess } = require('./employeeFormTabAccessService');
const { tabForField, canonicalField, FORM_ALIASES } = require('../../constants/employeeFormTabFields');
const { ErgazomenoiModel, ProdhlomenaOrariaModel } = require('../../models/ergazomenoi');
const { UserPrivilegesModel } = require('../../models/privileges');
const UserModel = require('../../models/userModel');
const { CANONICAL_ALL_TEAMS_CODE, normalizeUserTeam } = require('../userTeamScopeService');
const { CompaniesModel } = require('../../models/companies');

function forbidden(res, status = 403) {
    const message = 'Η πρόσβαση ή η αποθήκευση των στοιχείων εργαζομένου σταμάτησε επειδή δεν έχετε τα απαιτούμενα δικαιώματα. ' +
        'Δεν αποθηκεύτηκε καμία αλλαγή. 1. Επαναφορτώστε τη φόρμα. 2. Ζητήστε από τον διαχειριστή πρόσβαση στην απαιτούμενη καρτέλα. Κωδικός αναφοράς: EMPLOYEE_TAB_ACCESS_DENIED.';
    return res.status(status).json({ success: false, reason: 'EMPLOYEE_TAB_ACCESS_DENIED', message, errorMessage: message });
}
const identityKeys = new Set(['_id', '__v', 'team', 'company_kod', 'oristikh_enhmerosh', 'createdAt', 'updatedAt']);
function projectEmployee(record, access) {
    if (!record) return record;
    const plain = record.toObject ? record.toObject() : record;
    const result = {};
    const readableDocumentKeys = new Set(Object.entries(plain)
        .filter(([field]) => field.endsWith('_path') && access[tabForField(field)]?.read === true)
        .map(([, key]) => key));
    for (const [field, value] of Object.entries(plain)) {
        // Presigned URLs are indexed by storage key rather than by tab field.
        if (field === '_pdfUrls') {
            result[field] = Object.fromEntries(Object.entries(value || {}).filter(([key]) => readableDocumentKeys.has(key)));
            continue;
        }
        if (identityKeys.has(field) || access[tabForField(field)]?.read === true) result[field] = value;
    }
    // Pending proposals contain cross-tab snapshots: expose only the safe lifecycle identity.
    if (result.employee_pending_history) result.employee_pending_history = {
        id: result.employee_pending_history.id, status: result.employee_pending_history.status,
        ...(Object.hasOwn(result.employee_pending_history, 'effectiveFrom') ? { effectiveFrom: result.employee_pending_history.effectiveFrom } : {})
    };
    return result;
}
function comparable(field, value) {
    if (value == null || value === '') return null;
    if (tabForField(field) === 'oraria') {
        if (/hours_day_/.test(field)) return Number(String(value).replace(',', '.'));
        if (/^(?:repo|argia)_/.test(field)) return value === true || value === 'true';
    }
    const schema = ErgazomenoiModel.schema.path(canonicalField(field));
    try { if (schema) value = schema.cast(value); } catch { return Symbol('invalid'); }
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? Symbol('invalid-date') : value.toISOString().slice(0, 10);
    if (Array.isArray(value)) {
        if (value.length === 1 && typeof value[0] === 'string') {
            try { const decoded = JSON.parse(value[0]); if (Array.isArray(decoded)) value = decoded; } catch { /* regular selection */ }
        }
        return JSON.stringify(value);
    }
    return value;
}
function equal(field, left, right) {
    const a = comparable(field, left), b = comparable(field, right);
    // Empty browser controls normalize unset numeric/boolean defaults.
    if (a === b) return true;
    const schema = ErgazomenoiModel.schema.path(canonicalField(field));
    return (a == null || b == null) &&
        (schema?.instance === 'Number' && (a ?? b) === 0 ||
         schema?.instance === 'Boolean' && (a ?? b) === false);
}
function protectForm(req, current) {
    const { access } = req.employeeTabPolicy;
    const form = req.body?.formData;
    if (!form || typeof form !== 'object' || Array.isArray(form)) return false;
    for (const [field, value] of Object.entries(form)) {
        if (identityKeys.has(field) || ['ergazomenoiId', 'historyExpectedRevision', 'dateDifference', 'differenceInDays', 'differenceDaysToEndOfMonth', 'kodikosSymbashs_Kathgorias_Eidikothtas', 'krathseis_table'].includes(field)) continue;
        if (access[tabForField(field)]?.update === true) continue;
        if (!equal(field, value, req.employeeTabPolicy.scheduleEcho?.[canonicalField(field)] ?? current?.[canonicalField(field)])) return false;
    }
    // Remove echoed read-only values; only the server's stored snapshot can supply them.
    for (const field of Object.keys(form)) {
        if (!identityKeys.has(field) && access[tabForField(field)]?.update !== true) delete form[field];
    }
    // Existing validators need the authoritative work terms and rates before mapping.
    const factFields = new Set(require('../../utils/ergazomenoi/employmentProfileContract').FACT_FIELDS);
    for (const [field, value] of Object.entries(current || {})) {
        if (!factFields.has(field) && !['pososto_prosayxhshs_6hs_hmeras', 'corrective_payroll_withholding_rate_percent', 'afora_daneismo_ergazomenoy'].includes(field)) continue;
        if (access[tabForField(field)]?.update !== true && !identityKeys.has(field)) form[field] = value;
    }
    for (const [alias, field] of Object.entries(FORM_ALIASES)) {
        if (access[tabForField(field)]?.update !== true && current && Object.hasOwn(current, field)) form[alias] = current[field];
    }
    return true;
}
function preserveProtectedMappedFields(req, form, employee, history) {
    const policy = req.employeeTabPolicy;
    if (!policy?.current) return;
    for (const target of [employee, history]) {
        for (const field of Object.keys(target)) {
            if (identityKeys.has(field) || policy.access[tabForField(field)]?.update === true) continue;
            if (Object.hasOwn(policy.current, field)) target[field] = policy.current[field];
            else delete target[field];
        }
    }
    // Do not turn server-restored values into user intent, history completion or lifecycle facts.
    for (const field of Object.keys(form)) {
        if (!identityKeys.has(field) && policy.access[tabForField(field)]?.update !== true) delete form[field];
    }
}
// Existing schedule serialization is compared with stored rows, never with a client baseline.
async function scheduleFormEcho(current) {
    const rows = current.oristikh_enhmerosh === false ? current.employee_draft_schedule || [] :
        await ProdhlomenaOrariaModel.find({ team: current.team, company_kod: current.company_kod, kodikos: current.kodikos }).lean();
    const start = new Date(current.hmeromhnia_allaghs_orarioy_apo);
    const echo = {};
    for (const row of rows) {
        const index = Math.round((new Date(row.hmeromhnia) - start) / 86400000) + 1;
        if (index < 1 || !Number.isFinite(index)) continue;
        const suffix = String(index).padStart(2, '0');
        for (const [field, value] of Object.entries(row)) echo[`${field}_${suffix}`] = value;
        const metrics = { total: 'ores_ergasias', night: 'ores_nyxtas', holiday: 'ores_argion', overwork: 'ores_yperergasias', night_overwork: 'ores_yperergasias_nyxtas', holiday_overwork: 'ores_yperergasias_argion', night_holiday_overwork: 'ores_yperergasias_argion_nyxtas', overtimeNomimh: 'ores_nominhs_yperorias', overtimeParanomh: 'ores_paranomhs_yperorias' };
        for (const [metric, field] of Object.entries(metrics)) echo[`${metric}_hours_day_${suffix}`] = row[field];
        echo[`hmeromhnia_${suffix}`] = new Date(row.hmeromhnia).toISOString().slice(0, 10);
    }
    return echo;
}
function projectPayload(value, access) {
    if (!value || typeof value !== 'object' || value instanceof Date || value.toHexString) return value;
    if (Array.isArray(value)) return value.map(item => projectPayload(item, access)).filter(item => item !== undefined);
    const namedField = value.field || value.fieldName;
    if (typeof namedField === 'string' && ErgazomenoiModel.schema.path(namedField) && !access[tabForField(namedField)].read) return undefined;
    return Object.fromEntries(Object.entries(value).filter(([field]) =>
        identityKeys.has(field) || !ErgazomenoiModel.schema.path(field) || access[tabForField(field)].read)
        .map(([field, item]) => [field, projectPayload(item, access)]));
}

// Also protect form-related schedule and history endpoints registered outside this controller.
function requireRelatedEmployeeTabAccess(kind) {
    return async (req, res, next) => {
        try {
            const actorId = req.session?.userId;
            if (!mongoose.isValidObjectId(actorId)) return forbidden(res, 401);
            if (!mongoose.isValidObjectId(req.session?.companyInUse)) return forbidden(res);
            const actor = await UserModel.findById(actorId).select('team situation').lean();
            if (!actor || String(actor.situation || '').trim().toUpperCase() !== 'A' || (normalizeUserTeam(actor.team) !== CANONICAL_ALL_TEAMS_CODE && normalizeUserTeam(actor.team) !== normalizeUserTeam(req.session?.userTeam))) return forbidden(res);
            const company = await CompaniesModel.findOne({ _id: req.session.companyInUse, team: req.session.userTeam }).select('_id').lean();
            if (!company) return forbidden(res);
            const access = await resolveEmployeeFormTabAccess({ actorUserId: actorId, privilegeModel: UserPrivilegesModel });
            if (kind === 'schedule') {
                if (!access.oraria.read || typeof req.body?.kodikos !== 'string') return forbidden(res);
                if (!await ErgazomenoiModel.exists({ team: req.session.userTeam, company_kod: req.session.companyInUse, kodikos: req.body.kodikos })) return forbidden(res, 404);
                return next();
            }
            const operation = req.params.employeeTabOperation || '';
            const maintenance = operation.startsWith('history-approved-maintenance-');
            const writes = /(?:apply|archive|recover|confirm)$/.test(operation);
            if (!Object.values(access).some(tab => tab.read) || !maintenance && !access.istoriko.read ||
                writes && !maintenance && !access.istoriko.update) return forbidden(res);
            // Binary workbooks cannot be redacted after generation.
            if ((operation.endsWith('.xlsx') || operation.endsWith('-editor')) &&
                ['stathera', 'apodoxes', 'krathseis', 'diafora'].some(key => !access[key].read)) return forbidden(res);
            if (writes) {
                const current = await ErgazomenoiModel.findOne({ _id: req.params.id, team: req.session.userTeam, company_kod: req.session.companyInUse }).lean();
                if (!current) return forbidden(res, 404);
                const terms = req.body?.change?.correctedTerms;
                if (maintenance && terms && typeof terms === 'object') {
                    if (Object.entries(terms).some(([field, value]) => !access[tabForField(field)].update && !equal(field, value, current[field]))) return forbidden(res);
                } else if (['stathera', 'apodoxes', 'krathseis', 'diafora'].some(key => !access[key].update)) return forbidden(res);
            }
            const json = res.json.bind(res);
            res.json = payload => json(projectPayload(payload, access));
            return next();
        } catch (error) { return next(error); }
    };
}

const readMethods = ['mainErgazomenoiForm', 'editErgazomenoiForm', 'addErgazomenoiForm',
    'searchPostErgazomenoi', 'searchGetErgazomenoi', 'checkAfmErgazomenoy',
    'getErgazomenosById', 'getAllErgazomenoiWithUrls', 'getIstorikoData', 'getOrariaAnaErgazomeno',
    'viewAllodapoiPdf', 'viewBibliarioAnhlikoyPdf', 'viewSymbashDaneismoyPdf'];
const tabMethods = {
    getIstorikoData: ['istoriko', 'read'], updateIstorikoData: ['istoriko', 'update'],
    getOrariaAnaErgazomeno: ['oraria', 'read'],
    viewAllodapoiPdf: ['allodapoi', 'read'], deleteAllodapoiPdf: ['allodapoi', 'update'],
    viewBibliarioAnhlikoyPdf: ['stathera', 'read'], deleteBibliarioAnhlikoyPdf: ['stathera', 'update'],
    viewSymbashDaneismoyPdf: ['stathera', 'read'], deleteSymbashDaneismoyPdf: ['stathera', 'update']
};
function secureEmployeeTabControllers(controller) {
    const methods = new Set([...readMethods, ...Object.keys(tabMethods), 'postErgazomenoiForm', 'postErgazomenoiUpdate']);
    for (const name of methods) {
        const original = controller[name];
        if (typeof original !== 'function') throw new Error(`Missing employee tab endpoint: ${name}`);
        controller[name] = async function employeeTabAuthorizedController(req, res, next) {
            try {
                res.set('Cache-Control', 'no-store');
                const actorId = req.session?.userId;
                if (!mongoose.isValidObjectId(actorId)) return forbidden(res, 401);
                if (!mongoose.isValidObjectId(req.session?.companyInUse)) return forbidden(res);
                const actor = await UserModel.findById(actorId).select('team situation privileges').lean();
                if (!actor || String(actor.situation || '').trim().toUpperCase() !== 'A' || (normalizeUserTeam(actor.team) !== CANONICAL_ALL_TEAMS_CODE && normalizeUserTeam(actor.team) !== normalizeUserTeam(req.session?.userTeam))) return forbidden(res);
                const company = await CompaniesModel.findOne({ _id: req.session?.companyInUse, team: req.session?.userTeam }).select('_id').lean();
                if (!company) return forbidden(res);
                const action = name === 'postErgazomenoiForm' ? 'create' : readMethods.includes(name) ? 'read' : 'update';
                const parent = await UserPrivilegesModel.findOne({ userId: String(actorId), form: 'Ergazomenoi' }).lean();
                if (parent?.privileges?.admin !== true && parent?.privileges?.[action] !== true) return forbidden(res);
                const access = await resolveEmployeeFormTabAccess({ actorUserId: actorId, privilegeModel: UserPrivilegesModel, writeAction: name === 'postErgazomenoiForm' || name === 'addErgazomenoiForm' ? 'create' : 'update' });
                req.employeeTabPolicy = { access };
                const tabRule = tabMethods[name];
                if (tabRule && access[tabRule[0]]?.[tabRule[1]] !== true) return forbidden(res);
                // History rows expose multiple tab snapshots, not just history dates.
                if (name === 'getIstorikoData' && ['stathera', 'apodoxes', 'krathseis', 'diafora'].some(key => !access[key].read)) return forbidden(res);
                if (name === 'getOrariaAnaErgazomeno') {
                    if (req.body?.team !== req.session.userTeam || req.body?.company_kod !== req.session.companyInUse || typeof req.body?.kodikos !== 'string') return forbidden(res);
                    if (!await ErgazomenoiModel.exists({ team: req.session.userTeam, company_kod: req.session.companyInUse, kodikos: req.body.kodikos })) return forbidden(res, 404);
                }
                if (name === 'postErgazomenoiUpdate' || name === 'postErgazomenoiForm') {
                    const employeeId = req.params?.ergazomenoiId || req.body?.existingEmployeeId;
                    let current = null;
                    if (employeeId) {
                        current = await ErgazomenoiModel.findOne({ _id: employeeId, team: req.session.userTeam, company_kod: req.session.companyInUse }).lean();
                        if (!current) return forbidden(res, 404);
                    }
                    // Add can be an idempotent correction of an existing hire, identified by AFM.
                    if (!current && name === 'postErgazomenoiForm') {
                        const afm = req.body?.formData?.afm_ergazomenoyHidden;
                        if (typeof afm === 'string' && afm.trim()) {
                            const escaped = afm.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                            current = await ErgazomenoiModel.findOne({ team: req.session.userTeam, company_kod: req.session.companyInUse,
                                afm: mongoose.trusted({ $regex: `^\\s*${escaped}\\s*$` }) }).lean();
                        }
                    }
                    if (current && name === 'postErgazomenoiForm') {
                        if (parent.privileges.admin !== true && parent.privileges.update !== true) return forbidden(res);
                        req.employeeTabPolicy.access = await resolveEmployeeFormTabAccess({ actorUserId: actorId, privilegeModel: UserPrivilegesModel });
                    }
                    req.employeeTabPolicy.current = current;
                    if (current && !access.oraria.update) req.employeeTabPolicy.scheduleEcho = await scheduleFormEcho(current);
                    for (const [field, expected] of [['team', req.session.userTeam], ['company_kod', req.session.companyInUse], ['ergazomenoiId', current?._id], ['kodikosHidden', current?.kodikos]]) {
                        const value = req.body?.formData?.[field];
                        if (value != null && expected != null && String(value) !== String(expected)) return forbidden(res);
                    }
                    if (!Object.values(access).some(tab => tab.update) || !protectForm(req, current)) return forbidden(res);
                    if (!access.stathera.update && (req.body?.reconstruction || req.body?.resolution)) return forbidden(res);
                    if (req.body?.rehireIntent && !access.stathera.update) return forbidden(res);
                    // Structured corrections carry profile changes outside formData.
                    if (req.body?.change?.correctedTerms) {
                        for (const [field, value] of Object.entries(req.body.change.correctedTerms)) {
                            if (!access[tabForField(field)].update && !equal(field, value, current?.[field])) return forbidden(res);
                        }
                    }
                }
                const json = res.json.bind(res);
                res.json = payload => {
                    if (name === 'checkAfmErgazomenoy' && payload?._id) return json(projectEmployee(payload, access));
                    if (payload?.data && typeof payload.data === 'object') payload = { ...payload,
                        data: Array.isArray(payload.data) ? payload.data.map(row => projectEmployee(row, access)) : projectEmployee(payload.data, access) };
                    return json(projectPayload(payload, access));
                };
                const render = res.render.bind(res);
                res.render = (view, options, ...args) => {
                    const historyReadable = access.istoriko.read && ['stathera', 'apodoxes', 'krathseis', 'diafora'].every(key => access[key].read);
                    options = { ...options, employeeTabAccess: { ...access, istoriko: { ...access.istoriko, read: historyReadable, update: historyReadable && access.istoriko.update } } };
                    if (access.oraria.read && options.ergazomenoiData) options.employeeScheduleTabContext = {
                        kodikos: options.ergazomenoiData.kodikos,
                        dates: (options.orariaData || []).map(row => row.hmeromhnia).filter(Boolean).map(date => new Date(date).toISOString().slice(0, 10)).sort()
                    };
                    for (const key of ['ergazomenoiData', 'rec', 'ergazomenoi', 'ergazomenoiFilteredRecs']) {
                        if (Array.isArray(options[key])) options[key] = options[key].map(row => projectEmployee(row, access));
                        else if (options[key]) options[key] = projectEmployee(options[key], access);
                    }
                    if (!access.istoriko.read || ['stathera', 'apodoxes', 'krathseis', 'diafora'].some(key => !access[key].read)) options.istorikoData = [];
                    if (!access.oraria.read) options.orariaData = [];
                    if (options.employeeHistoryComparison) options.employeeHistoryComparison = projectPayload(options.employeeHistoryComparison, access);
                    return render(view, options, ...args);
                };
                return await original(req, res, next);
            } catch (error) {
                if (typeof next === 'function') return next(error);
                return forbidden(res, 500);
            }
        };
    }
}
module.exports = { secureEmployeeTabControllers, preserveProtectedMappedFields, projectEmployee, equal, protectForm, requireRelatedEmployeeTabAccess };
