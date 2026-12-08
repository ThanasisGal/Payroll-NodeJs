'use strict';

const { CompaniesModel, PasswordsModel, YpokatasthmataModel } = require('../../models/companies');
const { ErgazomenoiErganhModel } = require('../../models/ergazomenoi');
const { UserPrivilegesModel } = require('../../models/privileges');
const { PeriodsModel } = require('../../models/stathera_arxeia');
const { uploadJsonDocumentToErgani } = require('../../utils/erganh/jsonDocumentUploader');
const { loadWtoLeaveDataset } =
    require('../../services/ergazomenoi/wtoLeaveDatasetService');
const { buildWtoLeavePayloadFingerprint } =
    require('../../services/ergazomenoi/wtoLeaveSubmissionService');

function controllerError(code, message, statusCode = 400) {
    const error = new Error(message || code);
    error.code = code;
    error.statusCode = statusCode;
    return error;
}
function parseSubmitDate(value) {
    if (!value) return null;
    const raw = String(value).trim();
    const match = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(raw);
    if (match) {
        const [, day, month, year, hour = '00', minute = '00'] = match;
        const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
        return Number.isNaN(date.getTime()) ? null : date;
    }
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
}
function payloadDate(value) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value || '').trim());
    return match ? new Date(`${match[3]}-${match[2]}-${match[1]}T00:00:00.000Z`) : null;
}
function safeFilenamePart(value, fallback = 'UNKNOWN') {
    const cleaned = String(value || fallback).trim().replace(/[\\/:*?"<>|]/g, '_')
        .replace(/\s+/g, '_').substring(0, 80);
    return cleaned || fallback;
}
function getWtoLeavePdfRoute(id) {
    return id ? `/ergazomenoi/ergazomenoi/ergani/pdf/${id}` : '';
}
function hasWtoLeavePdf(record = {}) {
    return !!(record.pdf_s3_key || record.pdf_relative_path || record.pdf_s3_url);
}
async function saveWtoLeavePdf({ pdfBuffer, contentType, team, company, restResult }) {
    if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.subarray(0, 5).toString() !== '%PDF-') {
        return { pdfSaved: false, pdfS3Key: null, pdfS3Url: null, pdfRelativePath: null,
            pdfFilename: null, pdfContentType: contentType || 'application/pdf', pdfSizeBytes: 0,
            pdfSaveError: 'Δεν υπάρχει έγκυρο PDF από το ΕΡΓΑΝΗ.' };
    }
    try {
        const { uploadBufferToS3 } = require('../../utils/s3Helper');
        const filename = `WTOLeave_${safeFilenamePart(restResult.protocol, 'NO_PROTOCOL')}_${safeFilenamePart(String(restResult.submitDate || '').replace(/\//g, '-'))}.pdf`;
        const companyKod = safeFilenamePart(company.kod || company.kodikos);
        const companyName = safeFilenamePart(company.eponymia || company.perigrafh);
        const key = `ergani-submissions/${safeFilenamePart(team, 'NO_TEAM')}/${companyKod}_${companyName}/WTOLeave/${filename}`;
        const uploaded = await uploadBufferToS3(pdfBuffer, key, contentType || 'application/pdf');
        return { pdfSaved: true, pdfS3Key: uploaded.s3Key,
            pdfS3Url: uploaded.s3Url || uploaded.localPath || null,
            pdfRelativePath: uploaded.s3Key, pdfFilename: filename,
            pdfContentType: contentType || 'application/pdf', pdfSizeBytes: pdfBuffer.length,
            pdfSaveError: null };
    } catch (error) {
        return { pdfSaved: false, pdfS3Key: null, pdfS3Url: null, pdfRelativePath: null,
            pdfFilename: null, pdfContentType: contentType || 'application/pdf',
            pdfSizeBytes: pdfBuffer.length, pdfSaveError: error.message || String(error) };
    }
}
function assertBrowserInput(body, { submit = false } = {}) {
    const allowed = new Set(['ypokatasthma', 'from_date', 'to_date', ...(submit ? ['request_id'] : [])]);
    const forbidden = ['WTOS', 'payload', 'rows', 'canonicalRows', 'employees', 'f_from_date', 'f_to_date'];
    if (forbidden.some((key) => body?.[key] !== undefined) ||
        Object.keys(body || {}).some((key) => !allowed.has(key) && key !== '_csrf')) {
        throw controllerError('WTOLEAVE_FORGED_AUTHORITATIVE_INPUT',
            'Το αίτημα περιέχει μη επιτρεπτά authoritative δεδομένα.', 400);
    }
}
function assertRequestId(value) {
    const requestId = String(value || '').trim();
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(requestId)) {
        throw controllerError('WTOLEAVE_INVALID_REQUEST_ID',
            'Απαιτείται έγκυρο αναγνωριστικό αιτήματος.', 400);
    }
    return requestId;
}
function resolvedSubmissionIdentity(restResult) {
    const code = String(restResult?.submission?.code || '').trim();
    const id = Number(restResult?.submission?.id);
    if (code !== 'WTOLeave' || !Number.isInteger(id) || id !== 195) {
        throw controllerError('WTOLEAVE_RESOLVED_SUBMISSION_INVALID',
            'Το ΕΡΓΑΝΗ δεν επέστρεψε την αναμενόμενη ταυτότητα WTOLeave (195).', 502);
    }
    return { code, id };
}
function sendControllerError(res, error, fallback) {
    return res.status(error.statusCode || 500).json({ success: false,
        code: error.code || 'WTOLEAVE_INTERNAL_ERROR',
        message: error.statusCode ? error.message : fallback });
}

function createWtoLeaveController(dependencies = {}) {
    const Company = dependencies.CompaniesModel || CompaniesModel;
    const Password = dependencies.PasswordsModel || PasswordsModel;
    const Branch = dependencies.YpokatasthmataModel || YpokatasthmataModel;
    const Log = dependencies.ErgazomenoiErganhModel || ErgazomenoiErganhModel;
    const Privilege = dependencies.UserPrivilegesModel || UserPrivilegesModel;
    const Period = dependencies.PeriodsModel || PeriodsModel;
    const loadDataset = dependencies.loadWtoLeaveDataset || loadWtoLeaveDataset;
    const upload = dependencies.uploadJsonDocumentToErgani || uploadJsonDocumentToErgani;
    const savePdf = dependencies.saveWtoLeavePdf || saveWtoLeavePdf;

    const coverageService = require('../../services/ergazomenoi/wtoSubmissionCoverageService');
    const loadCoverage = dependencies.loadSubmissionCoverage || coverageService.loadSubmissionCoverage;
    const claimSubmission = dependencies.claimWtoSubmission || coverageService.claimWtoSubmission;
    const assertClaimIndexReady = dependencies.assertClaimIndexReady ||
        require('../../services/ergazomenoi/wtoDailySubmissionIndexGuardService').assertWtoDailySubmissionIndexesReady;
    return {
        page: async (req, res) => {
            try {
                const scope = req.programmataAccessScope;
                const [company, branches, privilege, periodRec] = await Promise.all([
                    Company.findOne({ _id: scope.companyId, team: scope.effectiveTeam }).lean(),
                    Branch.find({ companykod_object: scope.companyId, team: scope.effectiveTeam })
                        .sort({ kodikos: 1 }).lean(),
                    Privilege.findOne({ userId: req.session.userId, form: 'YpobolhAdeion' }).lean(),
                    Period.findOne({ xrhsh: req.session.yearInUse,
                        kodikos: req.session.periodInUse }).lean()
                ]);
                return res.render('ergazomenoi/programmata/ypovoliAdeion', {
                    locals: { title: 'Υποβολή Αδειών ΕΡΓΑΝΗ ΙΙ', description: 'WTOLeave' },
                    companyName: company?.eponymia || company?.perigrafh || company?.kod || '',
                    branches, userPrivileges: privilege?.privileges || {}, periodRec, rec: {}
                });
            } catch (error) {
                return sendControllerError(res, error, 'Δεν ήταν δυνατή η φόρτωση της σελίδας WTOLeave.');
            }
        },
        preview: async (req, res) => {
            try {
                assertBrowserInput(req.body);
                // This read route uses stored results; submit keeps the default freshness checks.
                const dataset = await loadDataset({ scope: req.programmataAccessScope, input: req.body,
                    requireCurrentResults: false });
                const coverage = await loadCoverage({Log,code:'WTOLeave',scope:dataset.authorized,
                    branch:String(dataset.branch.kodikos),payload:dataset.payload});
                return res.json({...dataset.response,submission_coverage:coverage,
                    submission_eligible:dataset.response.submission_eligible && coverage.submission_eligible});
            } catch (error) {
                return sendControllerError(res, error, 'Η προεπισκόπηση WTOLeave απέτυχε.');
            }
        },
        submit: async (req, res) => {
            let externalSuccess = false;
            let claim = null;
            try {
                assertBrowserInput(req.body, { submit: true });
                const requestId = assertRequestId(req.body.request_id);
                const dataset = await loadDataset({ scope: req.programmataAccessScope, input: req.body });
                if (dataset.response.submission_past_deadline === true) {
                    throw controllerError('WTOLEAVE_SUBMISSION_DEADLINE_EXPIRED',
                        'Η υποβολή αδειών σταμάτησε επειδή έληξε η προθεσμία της περιόδου. 1. Ελέγξτε την προεπισκόπηση. 2. Κρατήστε τα αποτελέσματα για το αρχείο σας. Δεν αποθηκεύτηκε καμία αλλαγή και δεν έγινε υποβολή. Κωδικός αναφοράς: WTOLEAVE_SUBMISSION_DEADLINE_EXPIRED.', 409);
                }
                if (!dataset.response.submission_eligible || !dataset.payload || !dataset.parity.exact) {
                    throw controllerError('WTOLEAVE_PREVIEW_NOT_SUBMITTABLE',
                        'Τα authoritative δεδομένα WTOLeave δεν είναι επιλέξιμα για υποβολή.', 409);
                }
                const scope = dataset.authorized;
                const branchCode = String(dataset.branch.kodikos || '').trim();
                const fingerprint = buildWtoLeavePayloadFingerprint({ team: scope.team,
                    company: scope.company, branch: branchCode, payload: dataset.payload });
                const requestRecord = await Log.findOne({ team: scope.team,
                    companykod_object: scope.company, submission_code: 'WTOLeave',
                    request_id: requestId }).lean();
                if (requestRecord && requestRecord.payload_fingerprint !== fingerprint) {
                    throw controllerError('WTOLEAVE_REQUEST_ID_CONFLICT',
                        'Το request_id έχει χρησιμοποιηθεί για διαφορετικό authoritative payload.', 409);
                }
                if (requestRecord && (requestRecord.submission_status !== 'SUCCESS' ||
                    requestRecord.document_status !== 'ACTIVE')) {
                    throw controllerError('WTOLEAVE_REQUEST_ID_NOT_REUSABLE',
                        'Το request_id αντιστοιχεί σε μη ενεργή ή αποτυχημένη προσπάθεια.', 409);
                }
                const existing = requestRecord || await Log.findOne({ team: scope.team,
                    companykod_object: scope.company, ypokatasthma_kodikos: branchCode,
                    submission_code: 'WTOLeave', payload_fingerprint: fingerprint,
                    submission_status: 'SUCCESS', is_final: true, document_status: 'ACTIVE' }).lean();
                if (existing) {
                    if (existing.submission_status !== 'SUCCESS' || existing.document_status !== 'ACTIVE' ||
                        existing.is_final !== true || existing.reconciliation_required === true || !existing.protocol)
                        throw coverageService.coverageError({status:'UNKNOWN'});
                    const pdfSaved = hasWtoLeavePdf(existing);
                    return res.json({ success: true, idempotent: true,
                        submissionCode: 'WTOLeave', protocol: existing.protocol,
                        submitDate: existing.submit_date_text,
                        erganhSubmissionId: existing.erganh_submission_id,
                        erganhLogId: existing._id, pdfSaved,
                        pdfDeferred: existing.pdf_deferred === true,
                        pdfUrl: pdfSaved ? getWtoLeavePdfRoute(existing._id) : '' });
                }

                const [company, password] = await Promise.all([
                    Company.findOne({ _id: scope.company, team: scope.team }).lean(),
                    Password.findOne({ team: scope.team, companykod_object: scope.company,
                        kodikos: '0002' }).lean()
                ]);
                if (!company || !password?.username || !password?.password) {
                    throw controllerError('WTOLEAVE_SUBMISSION_CONTEXT_MISSING',
                        'Λείπουν authoritative στοιχεία εταιρείας ή κωδικοί ΕΡΓΑΝΗ.', 409);
                }
                await assertClaimIndexReady();
                const claimedOuter = dataset.payload.WTOS.WTO[0];
                claim = await claimSubmission({Log,code:'WTOLeave',scope,branch:branchCode,payload:dataset.payload,
                    record:{team:scope.team,companykod_object:scope.company,companykod:company.kod || company.kodikos || '',
                        ypokatasthma_object:dataset.branch._id,ypokatasthma_kodikos:branchCode,
                        submission_code:'WTOLeave',process_code:'WTOLeave',upload_method:'REST',
                        environment:String(process.env.ERGANI_ENV || 'trial').toLowerCase(),
                        submission_status:'TEMPORARY',is_temporary:true,is_final:false,document_status:'ACTIVE',
                        employment_period_start:payloadDate(claimedOuter.f_from_date),employment_period_end:payloadDate(claimedOuter.f_to_date),
                        request_payload:dataset.payload,payload_fingerprint:fingerprint,request_id:'wtoleave:'+fingerprint,
                        created_by_user:req.session.userId,actor_role:req.session.userRole}});
                const restResult = await upload({ submissionCode: 'WTOLeave', payload: dataset.payload,
                    creds: { username: password.username, password: password.password,
                        userType: process.env.ERGANI_USERTYPE || '01' }, fetchSubmittedPdf: true });
                if (!restResult?.success) {
                    await Log.findOneAndUpdate({_id:claim._id,submission_status:'TEMPORARY'},{$set:{
                        submission_status:'FAILED',is_temporary:false,is_final:true,
                        reconciliation_required:restResult?.outcome !== 'REJECTED',
                        erganh_raw_response:restResult?.raw || null,
                        error_message:restResult?.error || 'Η υποβολή WTOLeave απέτυχε.'}});
                    throw controllerError('WTOLEAVE_REST_SUBMISSION_FAILED',
                        restResult?.error || 'Η υποβολή WTOLeave απέτυχε.', 502);
                }
                externalSuccess = true;
                const identity = resolvedSubmissionIdentity(restResult);
                const submittedAt = parseSubmitDate(restResult.submitDate);
                if (!submittedAt || !restResult.protocol || !restResult.id) {
                    throw controllerError('WTOLEAVE_REST_RESULT_INCOMPLETE',
                        'Το REST αποτέλεσμα δεν περιέχει protocol, id και submitDate.', 502);
                }
                const pdf = await savePdf({ pdfBuffer: restResult?.submittedPdf?.buffer,
                    contentType: restResult?.submittedPdf?.contentType || 'application/pdf',
                    team: scope.team, company, restResult });
                const outer = dataset.payload.WTOS.WTO[0];
                const record = await Log.findOneAndUpdate({_id:claim._id,submission_status:'TEMPORARY'},{$set:{ team: scope.team,
                    companykod_object: scope.company, companykod: company.kod || company.kodikos || '',
                    ypokatasthma_object: dataset.branch._id, ypokatasthma_kodikos: branchCode,
                    submission_code: identity.code, submission_id: identity.id,
                    submission_description: restResult.submission?.description ||
                        'Οργάνωση Χρόνου Εργασίας - Άδειες',
                    process_code: 'WTOLeave', process_description: 'Υποβολή Αδειών',
                    upload_method: 'REST', environment: String(process.env.ERGANI_ENV || 'trial').toLowerCase(),
                    submission_status: 'SUCCESS', is_temporary: false, is_final: true,
                    document_status: 'ACTIVE', protocol: String(restResult.protocol),
                    submit_date_text: String(restResult.submitDate), submit_date: submittedAt,
                    erganh_submission_id: String(restResult.id),
                    employment_period_start: payloadDate(outer.f_from_date),
                    employment_period_end: payloadDate(outer.f_to_date),
                    submission_year: submittedAt.getFullYear(), submission_month: submittedAt.getMonth() + 1,
                    submission_day: submittedAt.getDate(), request_payload: dataset.payload,
                    payload_fingerprint: fingerprint,
                    erganh_raw_response: restResult.raw || null, error_message: pdf.pdfSaveError,
                    pdf_s3_key: pdf.pdfS3Key, pdf_s3_url: pdf.pdfS3Url,
                    pdf_relative_path: pdf.pdfRelativePath, pdf_filename: pdf.pdfFilename,
                    pdf_content_type: pdf.pdfContentType, pdf_size_bytes: pdf.pdfSizeBytes,
                    pdf_deferred: !pdf.pdfSaved, created_by_user: req.session.userId,
                    created_by_username: req.session.userName || req.session.username || '',
                    actor_role: req.session.userRole }},{new:true});
                if(!record) throw controllerError('WTOLEAVE_LOCAL_FINALIZATION_UNKNOWN',
                    'Η αποστολή αδειών ολοκληρώθηκε, αλλά δεν επιβεβαιώθηκε η αποθήκευση του αποτελέσματός της στην εφαρμογή. Η νέα αποστολή σταμάτησε για να αποφευχθεί διπλή υποβολή. 1. Ελέγξτε την καταχωρισμένη δήλωση και το πρωτόκολλο στο ΕΡΓΑΝΗ. 2. Ζητήστε επιβεβαίωση από την υποστήριξη πριν δοκιμάσετε ξανά. Δεν επιβεβαιώθηκε τοπική οριστικοποίηση· ενδέχεται να έχει αποθηκευτεί η αρχική καταγραφή αποστολής. Κωδικός αναφοράς: WTOLEAVE_LOCAL_FINALIZATION_UNKNOWN.',502);
                return res.status(201).json({ success: true, idempotent: false,
                    submissionCode: 'WTOLeave', protocol: record.protocol,
                    submitDate: record.submit_date_text, erganhSubmissionId: record.erganh_submission_id,
                    erganhLogId: record._id, pdfSaved: hasWtoLeavePdf(record),
                    pdfUrl: hasWtoLeavePdf(record) ? getWtoLeavePdfRoute(record._id) : '',
                    pdfDeferred: record.pdf_deferred === true });
            } catch (error) {
                if (externalSuccess && claim) {
                    try { await Log.findOneAndUpdate({_id:claim._id,submission_status:'TEMPORARY'},{$set:{reconciliation_required:true,
                        error_message:'EXTERNAL_SUCCESS_LOCAL_FINALIZATION_FAILED'}}); } catch {}
                }
                if (externalSuccess && !error.statusCode) {
                    error.code = 'WTOLEAVE_POST_SUBMISSION_LOGGING_FAILED';
                    error.statusCode = 500;
                }
                return sendControllerError(res, error, externalSuccess
                    ? 'Η υποβολή έγινε, αλλά απέτυχε η τοπική καταγραφή. Απαιτείται συμφωνία με το ΕΡΓΑΝΗ.'
                    : 'Η υποβολή WTOLeave απέτυχε.');
            }
        }
    };
}

const controller = createWtoLeaveController();
Object.defineProperty(controller, '__testHooks', { value: Object.freeze({ createWtoLeaveController,
    assertBrowserInput, assertRequestId, resolvedSubmissionIdentity, parseSubmitDate,
    getWtoLeavePdfRoute, hasWtoLeavePdf }), enumerable: false });

module.exports = controller;
