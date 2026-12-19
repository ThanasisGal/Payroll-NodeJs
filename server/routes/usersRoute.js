const requireFinalizedEmployee = require('../middlewares/requireFinalizedEmployee');
const { guardDeferredExternalAction } = require('../services/ergazomenoi/employeeDeferredExternalActionService');
const externalRecovery = require('../services/ergazomenoi/employeeExternalRecoveryService');
const express = require('express');
const router = express.Router();
const multer = require('multer'); // ✅ Κρατάμε για error handling
const path = require('path');
const fs = require('fs').promises;

// ============================================================================
// IMPORTS - Controllers
// ============================================================================
const adminController = require('../controllers/adminController.js');
const userController = require('../controllers/userController.js');
const companiesController = require('../controllers/companies/companiesController.js');
const mainAppController = require('../controllers/mainAppController.js');
const pdfDocumentsController = require('../controllers/pdfDocumentsController.js');
const ypokatasthmataController = require('../controllers/companies/ypokatasthmataController.js');
const nomimoiekprosopoiController = require('../controllers/companies/nomimoiekprosopoiController.js');
const passwordsController = require('../controllers/companies/passwordsController.js');
const trapezesController = require('../controllers/companies/trapezesController.js');
const antistoixiseisController = require('../controllers/companies/antistoixiseisController.js');
const krathseisController = require('../controllers/krathseisController.js');
const genikaAPIsController = require('../controllers/genikaAPIsController.js');
const ergazomenoiController = require('../controllers/ergazomenoi/ergazomenoiController.js');
const { employeeHistoryReconstructionPreview } = require('../controllers/ergazomenoi/employeeHistoryReconstructionPreviewController');
const { employeeHistoryReconstructionApply } = require('../controllers/ergazomenoi/employeeHistoryReconstructionApplyController');
const { registerEmployeeHistorySettlementRoutes } = require('./employeeHistorySettlementRoutes');
const employeeRehireController = require('../controllers/ergazomenoi/employeeRehireController.js');
const symbaseisController = require('../controllers/symbaseisController.js');
const programmataController = require('../controllers/ergazomenoi/programmataController.js');
const erganhController = require('../controllers/ergazomenoi/erganhController.js');
const apologistikosPinakasControlReportController = require('../controllers/ergazomenoi/apologistikosPinakasControlReportController.js');
const wtoDailyFinalSubmittedDocumentController = require('../controllers/ergazomenoi/wtoDailyFinalSubmittedDocumentController.js');
const wtoLeaveController = require('../controllers/ergazomenoi/wtoLeaveController.js');
const wtoOvertimeController = require('../controllers/ergazomenoi/wtoOvertimeController.js');
const kinhseisController = require('../controllers/Kinhseis/kinhseisController.js');
const forosController = require('../controllers/Kinhseis/forosContoller.js');
const ektyposhSymbaseonController = require('../controllers/ektyposeis/symbaseis/ektyposhSymbaseonController.js');
const ektyposhApasxolhseonController = require('../controllers/ektyposeis/apasxolhseis/ektyposhApasxolhseonController.js');
const E3NJsonSubmitController = require('../controllers/ergazomenoi/e3nJsonSubmitController');
const userPrivilegesController = require('../controllers/userPrivilegesController');
const disconnectUsersController = require('../controllers/disconnectUsersController');

// const { savePdfFromBase64, deletePdf } = require('../utils/pdfHandler');

// ============================================================================
// IMPORTS - Middleware
// ============================================================================
const checkUserAuth = require('../middlewares/auth-middleware.js');
const getSessionVars = require('../middlewares/session-variables.js');
const checkAuth = require('../middlewares/checkValidUser.js');
const requireUserPrivilegeForm = require('../middlewares/requireUserPrivilegeForm');
const {
    requireUserPrivilegeAction,
    requireUserPrivilegeAnyAction
} = require('../middlewares/requireUserPrivilegeForm');
const {
    authorizeList: authorizeProgrammataList,
    authorizeEmployee: authorizeProgrammataEmployee,
    authorizeUpdate: authorizeProgrammataUpdate,
    authorizeDelete: authorizeProgrammataDelete,
    authorizeCopy: authorizeProgrammataCopy,
    authorizeGetOraria,
    authorizeSessionCompany: authorizeProgrammataSessionCompany,
    authorizeCalculation: authorizeProgrammataCalculation,
    authorizeBorrowedDeclaredScheduleUpdate,
    authorizeBorrowedSourceBranches,
    authorizeExternalAction: authorizeProgrammataExternalAction,
    validatePdfDelete
} = require('../middlewares/programmataAccessScope');
const {
    authorizeCompanyCreate,
    authorizeCompanyUpdate,
    authorizeCompanyChildCreate,
    validateYpokatasthmaCreate,
    validatePasswordCreate,
    authorizeAntistoixishUpdate
} = require('../middlewares/companyWriteAccess');
const requireEmploymentReviewAccess = requireUserPrivilegeForm('ElegxosApasxolhseonPeriodoy');
const requireEmploymentReviewRead = requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'read');
const employmentReviewPerformance = require('../utils/employmentReviewPerformance');
if (employmentReviewPerformance.enabled()) {
    router.get(employmentReviewPerformance.TELEMETRY_PATH, checkAuth,
        requireEmploymentReviewAccess, employmentReviewPerformance.health);
    router.post(employmentReviewPerformance.TELEMETRY_PATH, checkAuth,
        requireEmploymentReviewAccess, employmentReviewPerformance.telemetry);
}
const {
    requireCriticalEmploymentDecisionRole
} = require('../services/ergazomenoi/apasxoliseisCriticalActionAuthorizationService');
const { requireAdminOrSupervisorRole } = require('../middlewares/requireAdminRole.js');
const sanitizeNumberFields = require('../middlewares/sanitizeNumbers');

// ============================================================================
// IMPORTS - Models
// ============================================================================
const TmhmataModel = require('../models/stathera_arxeia.js');
const PeriodsModel = require('../models/stathera_arxeia.js');

// ============================================================================
// ✅ MULTER CONFIGURATION - Import από κεντρικό config
// ============================================================================
const { upload } = require('../config/multer'); // ✅ Destructure

// ============================================================================
// MIDDLEWARE - Route Level
// ============================================================================
router.use('/changepassword', checkUserAuth);

router.use(getSessionVars);
require('./employmentOvertimeApprovalRoutes').registerEmploymentOvertimeApprovalRoutes(router, { checkAuth });

// ============================================================================
// PUBLIC ROUTES - User Authentication
// ============================================================================
router.get('/', userController.homepage);

router.post('/search', (req, res) => res.redirect('/'));

router.get('/login', userController.loginForm);

router.get('/login/verify-email', userController.verifyEmailForm);

router.get('/verify-Email', userController.emailVerification);

router.post(
    '/login/verify-email',
    (req, res, next) => {
        console.log('HIT POST /login/verify-email, body =', req.body);
        res.set('X-Route-Touched', '1');
        next();
    },
    userController.sendUserVerifyEmail
);

router.get('/register', userController.registerForm);

router.post('/register/userRegistration', userController.userRegistration);

router.post('/login/userLogin', userController.userLogin);

router.get('/login/change_password', userController.changePasswordForm);

router.post('/login/send-reset-password-email', userController.sendUserResetPasswordEmail);

router.get('/reset_password', userController.resetPasswordForm);

router.get('/login/reset_old_password/:uid/:token', userController.showResetPasswordForm);

router.post('/login/reset_old_password/:uid/:token', userController.handleResetPassword);

router.get('/login/logout', userController.logoutForm);

router.post('/logout/userLogout', userController.logout);

router.get('/logout/end_Session', userController.logout);

// ============================================================================
// ADMIN ROUTES
// ============================================================================
router.get('/admin', requireAdminOrSupervisorRole, userController.adminHomepage);

router.get('/admin/add', requireAdminOrSupervisorRole, userController.addUser);

router.post('/admin/add', requireAdminOrSupervisorRole, userController.postUser);

router.get('/admin/view/:id', requireAdminOrSupervisorRole, userController.viewUser);

router.get('/admin/edit/:id', requireAdminOrSupervisorRole, userController.editUser);

router.put('/admin/edit/:id', requireAdminOrSupervisorRole, userController.editPostUser);

router.delete('/admin/edit/:id', requireAdminOrSupervisorRole, userController.deletePostUser);

router.get('/admin/delete/:id', requireAdminOrSupervisorRole, userController.checkAndDeletePostUser);

router.post('/admin/search', requireAdminOrSupervisorRole, userController.searchPostUser);

router.get('/admin/search', requireAdminOrSupervisorRole, userController.searchGetUser);

router.get('/admin/user-privileges', requireAdminOrSupervisorRole, userPrivilegesController.renderPage);

router.get('/admin/user-privileges/users', requireAdminOrSupervisorRole, userPrivilegesController.listUsers);

router.get('/admin/user-privileges/:userId', requireAdminOrSupervisorRole, userPrivilegesController.getPrivileges);

router.put('/admin/user-privileges/:userId', requireAdminOrSupervisorRole, userPrivilegesController.updatePrivileges);

router.get('/admin/disconnect-users', requireAdminOrSupervisorRole, disconnectUsersController.renderPage);

router.post('/admin/disconnect-users', requireAdminOrSupervisorRole, disconnectUsersController.disconnectUser);

router.post('/admin/dhmioyrgia-arxeion-neas-xrhshs', requireAdminOrSupervisorRole, adminController.anoigmaNeasXrhshs);

router.get('/admin/active-sessions', requireAdminOrSupervisorRole, userController.activeSessionsPage);

router.post('/admin/send-message', requireAdminOrSupervisorRole, userController.sendMessageToUser);

// ============================================================================
// MAIN APP ROUTES
// ============================================================================
router.get('/mainapp', checkAuth, mainAppController.getMainAppForm);

// ============================================================================
// DATE ROUTES
// ============================================================================
router.get('/dates/getYearsForm', mainAppController.getYearsForm);

router.post('/dates/changeYear', mainAppController.changeYear);

router.get('/dates/getPeriodsForm', mainAppController.getPeriodsForm);

router.post('/dates/changePeriod', mainAppController.changePeriod);

router.get('/dates/getAppDateForm', mainAppController.getAppDateForm);

router.post('/dates/changeAppDate', mainAppController.changeAppDate);

// ============================================================================
// COMPANIES ROUTES
// ============================================================================
router.get('/companies/genikastoixeia', checkAuth, companiesController.mainCompaniesForm);

router.get('/companies/genikastoixeia/add', checkAuth, companiesController.addCompanyForm);

router.post(
    '/companies/genikastoixeia/add',
    requireUserPrivilegeAction('Companies', 'create'),
    authorizeCompanyCreate,
    companiesController.postCompanyForm
);

router.post('/companies/genikastoixeia/search', companiesController.searchPostCompanies);

router.get('/companies/genikastoixeia/search', checkAuth, companiesController.searchGetCompanies);

router.get('/companies/genikastoixeia/select/:id', checkAuth, companiesController.choiseCompanies);

router.get('/companies/genikastoixeia/edit/:id', checkAuth, companiesController.editCompanyForm);

router.delete('/companies/genikastoixeia/delete/:id', checkAuth, companiesController.deleteCompany);

// ============================================================================
// YPOKATASTHMATA ROUTES
// ============================================================================
router.get('/companies/ypokatasthmata', checkAuth, ypokatasthmataController.mainYpokatasthmataForm);

router.get(
    '/companies/ypokatasthmata/add',
    checkAuth,
    ypokatasthmataController.addYpokatasthmataForm
);

router.post(
    '/companies/ypokatasthmata/add',
    requireUserPrivilegeAction('Ypokatasthmata', 'create'),
    validateYpokatasthmaCreate,
    authorizeCompanyChildCreate,
    ypokatasthmataController.postYpokatasthmataForm
);

router.post('/companies/ypokatasthmata/search', ypokatasthmataController.searchPostYpokatasthmata);

router.get(
    '/companies/ypokatasthmata/search',
    checkAuth,
    ypokatasthmataController.searchGetYpokatasthmata
);

router.get(
    '/companies/ypokatasthmata/edit/:id',
    checkAuth,
    ypokatasthmataController.editYpokatasthmataForm
);

router.delete(
    '/companies/ypokatasthmata/delete/:id',
    checkAuth,
    ypokatasthmataController.deleteYpokatasthmata
);

// ============================================================================
// NOMIMOI EKPROSOPOI ROUTES
// ============================================================================
router.get(
    '/companies/nomimoi_ekprosopoi',
    checkAuth,
    nomimoiekprosopoiController.mainNomimoiEkprosopoiForm
);

router.get(
    '/companies/nomimoi_ekprosopoi/add',
    checkAuth,
    nomimoiekprosopoiController.addNomimoiEkprosopoiForm
);

router.post(
    '/companies/nomimoi_ekprosopoi/add',
    nomimoiekprosopoiController.postNomimoiEkprosopoiForm
);

router.get(
    '/companies/nomimoi_ekprosopoi/search',
    checkAuth,
    nomimoiekprosopoiController.searchGetNomimoiEkprosopoi
);

router.post(
    '/companies/nomimoi_ekprosopoi/search',
    nomimoiekprosopoiController.searchPostNomimoiEkprosopoi
);

router.get(
    '/companies/nomimoi_ekprosopoi/edit/:id',
    checkAuth,
    nomimoiekprosopoiController.editNomimoiEkprosopoiForm
);

router.delete(
    '/companies/nomimoi_ekprosopoi/delete/:id',
    checkAuth,
    nomimoiekprosopoiController.deleteNomimoiEkprosopoi
);

// ============================================================================
// PASSWORDS ROUTES
// ============================================================================
router.get('/companies/passwords', checkAuth, passwordsController.mainPasswordsForm);

router.get('/companies/passwords/add', checkAuth, passwordsController.addPasswordsForm);

router.post(
    '/companies/passwords/add',
    requireUserPrivilegeAction('Passwords', 'create'),
    validatePasswordCreate,
    authorizeCompanyChildCreate,
    passwordsController.postPasswordsForm
);

router.get('/companies/passwords/search', checkAuth, passwordsController.searchGetPasswords);

router.post('/companies/passwords/search', passwordsController.searchPostPasswords);

router.get('/companies/passwords/edit/:id', checkAuth, passwordsController.editPasswordsForm);

router.delete('/companies/passwords/delete/:id', checkAuth, passwordsController.deletePasswords);

// ============================================================================
// TRAPEZES ROUTES
// ============================================================================
router.get('/companies/trapezes', checkAuth, trapezesController.mainTrapezesForm);

router.get('/companies/trapezes/add', checkAuth, trapezesController.addTrapezesForm);

router.post('/companies/trapezes/add', trapezesController.postTrapezesForm);

router.get('/companies/trapezes/search', checkAuth, trapezesController.searchGetTrapezes);

router.post('/companies/trapezes/search', trapezesController.searchPostTrapezes);

router.get('/companies/trapezes/edit/:id', checkAuth, trapezesController.editTrapezesForm);

router.delete('/companies/trapezes/delete/:id', checkAuth, trapezesController.deleteTrapezes);

// ============================================================================
// ANTISTOIXISEIS ROUTES
// ============================================================================
router.get('/companies/antistoixiseis', checkAuth, antistoixiseisController.mainAntistoixiseisForm);

router.get(
    '/companies/antistoixiseis/search',
    checkAuth,
    antistoixiseisController.searchGetAntistoixiseis
);

router.post('/companies/antistoixiseis/search', antistoixiseisController.searchPostAntistoixiseis);

router.get(
    '/companies/antistoixiseis/add/:id',
    checkAuth,
    antistoixiseisController.addAntistoixiseisForm
);

router.get(
    '/companies/antistoixiseis/addFromNested/:id',
    checkAuth,
    antistoixiseisController.addAntistoixiseisNestedForm
);

router.post('/companies/antistoixiseis/add', antistoixiseisController.postAntistoixiseisForm);

router.get(
    '/companies/antistoixiseis/edit/:id',
    checkAuth,
    antistoixiseisController.editAntistoixiseisForm
);

router.delete(
    '/companies/antistoixiseis/deleteFromNested/:id',
    antistoixiseisController.deleteAntistoixiseis
);

router.delete(
    '/companies/antistoixiseis/delete/:id',
    antistoixiseisController.deleteAllAntistoixiseis
);

// ============================================================================
// KRATHSEIS ROUTES
// ============================================================================
router.get('/krathseis/krathseis', checkAuth, krathseisController.mainKrathseisForm);

router.get('/krathseis/search', checkAuth, krathseisController.searchGetKrathseis);

router.post('/krathseis/search', krathseisController.searchPostKrathseis);

router.get('/krathseis/genika/add', checkAuth, krathseisController.addKrathseisForm);

router.post('/krathseis/genika/add', krathseisController.postKrathseisForm);

router.get('/krathseis/genika/edit/:id', checkAuth, krathseisController.editKrathseisForm);

router.delete('/krathseis/genika/delete/:id', checkAuth, krathseisController.deleteKrathseis);

router.get('/krathseis/pososta/add', checkAuth, krathseisController.addPosostaKrathseonForm);

router.post('/krathseis/pososta/add', krathseisController.postPosostaKrathseonForm);

router.get(
    '/krathseis/posostaKrathseon/edit/:id',
    checkAuth,
    krathseisController.editPosostaKrathseonForm
);

router.delete('/krathseis/posostaKrathseon/delete/:id', krathseisController.deletePosostaKrathseon);

router.get('/krathseis/updates', checkAuth, krathseisController.posostaKrathseonKrathshId);

router.get('/kad/updates', checkAuth, krathseisController.kadKodikosSort);

// ============================================================================
// ERGAZOMENOI ROUTES
// ============================================================================
router.get('/ergazomenoi/ergazomenoi', checkAuth, ergazomenoiController.mainErgazomenoiForm);

router.get('/ergazomenoi/ergazomenoi/add', checkAuth, ergazomenoiController.addErgazomenoiForm);

router.post(
    '/ergazomenoi/ergazomenoi/add',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'create'),
    sanitizeNumberFields,
    ergazomenoiController.postErgazomenoiForm
);

router.get(
    '/ergazomenoi/ergazomenoi/edit/:id',
    checkAuth,
    ergazomenoiController.editErgazomenoiForm
);

router.get(
    '/api/ergazomenoi/:id/documents/allodapoi/view',
    checkAuth,
    ergazomenoiController.viewAllodapoiPdf
);

router.delete(
    '/api/ergazomenoi/:id/documents/allodapoi',
    checkAuth,
    ergazomenoiController.deleteAllodapoiPdf
);

router.get(
    '/api/ergazomenoi/:id/documents/anhlikoi/view',
    checkAuth,
    ergazomenoiController.viewBibliarioAnhlikoyPdf
);

router.delete(
    '/api/ergazomenoi/:id/documents/anhlikoi',
    checkAuth,
    ergazomenoiController.deleteBibliarioAnhlikoyPdf
);

router.get(
    '/api/ergazomenoi/:id/documents/symbash-daneismoy/view',
    checkAuth,
    ergazomenoiController.viewSymbashDaneismoyPdf
);

router.delete(
    '/api/ergazomenoi/:id/documents/symbash-daneismoy',
    checkAuth,
    ergazomenoiController.deleteSymbashDaneismoyPdf
);

// Employee History previews contain snapshots from multiple protected tabs.
router.use('/api/ergazomenoi/:id/:employeeTabOperation', (req, res, next) => {
    if (!req.params.employeeTabOperation.startsWith('history-')) return next();
    return require('../services/ergazomenoi/employeeFormTabHttpPolicy')
        .requireRelatedEmployeeTabAccess('history')(req, res, next);
});
router.post('/api/getProdhlomenaOraria', checkAuth,
    require('../services/ergazomenoi/employeeFormTabHttpPolicy').requireRelatedEmployeeTabAccess('schedule'));

router.post(
    '/api/ergazomenoi/:id/history-reconstruction-apply',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'update'),
    employeeHistoryReconstructionApply
);

registerEmployeeHistorySettlementRoutes(router, { checkAuth, requireUserPrivilegeAction });

router.get(
    '/api/ergazomenoi/:id/history-reconstruction-preview',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'read'),
    employeeHistoryReconstructionPreview
);

router.get(
    '/api/ergazomenoi/:id',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'read'),
    ergazomenoiController.getErgazomenosById
);

router.get(
    '/api/ergazomenoi',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'read'),
    ergazomenoiController.getAllErgazomenoiWithUrls
);

router.get(
    '/ergazomenoi/ergazomenoi/istoriko/:kod',
    checkAuth,
    ergazomenoiController.getIstorikoData
);

router.post(
    '/ergazomenoi/ergazomenoi/istoriko/update',
    checkAuth,
    requireFinalizedEmployee,
    ergazomenoiController.updateIstorikoData
);

router.delete(
    '/ergazomenoi/ergazomenoi/delete/:id',
    checkAuth,
    ergazomenoiController.deleteErgazomenoi
);

router.get(
    '/ergazomenoi/ergazomenoi/search',
    checkAuth,
    ergazomenoiController.searchGetErgazomenoi
);

router.post('/ergazomenoi/ergazomenoi/search', ergazomenoiController.searchPostErgazomenoi);

router.get('/ergazomenoi/ergazomenoi/:employeeId/external-actions/:key/:type',
    checkAuth, requireUserPrivilegeAction('Ergazomenoi', 'update'), externalRecovery.handler(false));
router.post('/ergazomenoi/ergazomenoi/:employeeId/external-actions/:key/:type/recover',
    checkAuth, requireUserPrivilegeAction('Ergazomenoi', 'update'), externalRecovery.handler(true));

router.post(
    '/ergazomenoi/ergazomenoi/upload-e3-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('E3N'),
    ergazomenoiController.uploadE3ToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/upload-ma-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('MA_XML'),
    ergazomenoiController.uploadMAToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-e7n-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('E7N'),
    erganhController.submitE7NToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-e3n-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('E3N'),
    erganhController.submitE3NToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/e3n/pre-submit-comparison',
    checkAuth,
    requireFinalizedEmployee,
    erganhController.compareE3NBeforeRestSubmit
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-wtoweek-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('WTO'),
    erganhController.submitWTOWeekToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-ma-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('MA'),
    erganhController.submitMAToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-e6n-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('E6N'),
    erganhController.submitE6NToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/submit-e5n-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('E5N'),
    erganhController.submitE5NToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/cancel-e7n-submission',
    checkAuth,
    erganhController.cancelE7NSubmission
);

router.get(
    '/ergazomenoi/ergazomenoi/erganh-dashboard',
    checkAuth,
    erganhController.getCompanyErganhDashboard
);

router.get(
    '/ergazomenoi/ergazomenoi/:ergazomenosId/erganh-history',
    checkAuth,
    erganhController.getErgazomenosErganhHistory
);

router.get('/ergazomenoi/ergazomenoi/ergani/pdf/:id', checkAuth, erganhController.openErganiPdf);

router.post(
    '/ergazomenoi/ergazomenoi/ergani/pdf/:id/retry',
    checkAuth,
    erganhController.retrySubmittedErganiPdf
);

router.post(
    '/ergazomenoi/ergazomenoi/upload-wto-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('WTO'),
    ergazomenoiController.uploadWtoToErganh
);

router.post(
    '/ergazomenoi/ergazomenoi/upload-wto-temporary-to-erganh',
    checkAuth,
    requireFinalizedEmployee,
    guardDeferredExternalAction('WTO'),
    ergazomenoiController.uploadWtoTemporaryToErganh
);

router.post('/ergazomenoi/erganh/openErganh', checkAuth, erganhController.openErganh);

// ============================================================================
// ERGAZOMENOI - PROGRAMMATA ROUTES
// ============================================================================
router.get(
    '/ergazomenoi/programmata/programmaErgasias',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'read'),
    authorizeProgrammataSessionCompany,
    programmataController.mainProgrammaErgasiasForm
);

router.delete(
    '/ergazomenoi/programmata/delete/:selectedTeam/:selectedCompany/:selectedKodikos/:startDate/:endDate',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'delete'),
    authorizeProgrammataDelete,
    programmataController.deleteOrariaErgazomenoyApoEos
);

router.get(
    '/ergazomenoi/programmata/antigrafhProgrammaton',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'read'),
    authorizeProgrammataSessionCompany,
    programmataController.mainAntigrafhProgrammatonForm
);

router.post(
    '/ergazomenoi/programmata/copy',
    requireUserPrivilegeAnyAction('SynthrhshProgrammatosErgasias', ['create', 'update']),
    authorizeProgrammataCopy,
    programmataController.antigrafhProgrammaton
);

// ============================================================================
// ERGAZOMENOI - PROGRAMMATA - ERGANH ROUTES
// ============================================================================
router.get(
    '/ergazomenoi/programmata/lhpshOrarionApoErganh',
    requireUserPrivilegeAction('LhpshOrarionApoErganh', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainLhpshOrarionApoErganhForm
);

router.get(
    '/ergazomenoi/programmata/lhpshProdhlomenonOrarionMonoDaneizomenon',
    requireUserPrivilegeAction('LhpshProdhlomenonOrarionMonoDaneizomenon', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainLhpshProdhlomenonOrarionMonoDaneizomenonForm
);

router.get(
    '/ergazomenoi/programmata/borrowed-source-branches',
    requireUserPrivilegeAction('LhpshProdhlomenonOrarionMonoDaneizomenon', 'read'),
    authorizeBorrowedSourceBranches,
    erganhController.getBorrowedSourceBranches
);

router.post(
    '/ergazomenoi/programmata/updateProdhlomenaOrariaMonoDaneizomenon',
    requireUserPrivilegeAction('LhpshProdhlomenonOrarionMonoDaneizomenon', 'update'),
    authorizeBorrowedDeclaredScheduleUpdate,
    erganhController.updateProdhlomenaOrariaMonoDaneizomenon
);

router.post(
    '/ergazomenoi/programmata/downloadSchedule',
    requireUserPrivilegeAction('LhpshOrarionApoErganh', 'update'),
    authorizeProgrammataExternalAction,
    erganhController.lhpshOrarionApoErganh
);

router.get(
    '/ergazomenoi/programmata/lhpshOrarionApoKartes',
    requireUserPrivilegeAction('LhpshOrarionApoKartes', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainLhpshOrarionApoKartesForm
);

router.get(
    '/ergazomenoi/programmata/lhpshPshfiakonKartonMonoDaneizomenon',
    requireUserPrivilegeAction('LhpshPshfiakonKartonMonoDaneizomenon', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainLhpshPshfiakonKartonMonoDaneizomenonForm
);

router.get(
    '/ergazomenoi/programmata/borrowed-card-source-branches',
    requireUserPrivilegeAction('LhpshPshfiakonKartonMonoDaneizomenon', 'read'),
    authorizeBorrowedSourceBranches,
    erganhController.getBorrowedSourceBranches
);

router.post(
    '/ergazomenoi/programmata/updatePshfiakesKartesMonoDaneizomenon',
    requireUserPrivilegeAction('LhpshPshfiakonKartonMonoDaneizomenon', 'update'),
    authorizeBorrowedDeclaredScheduleUpdate,
    erganhController.updatePshfiakesKartesMonoDaneizomenon
);

router.post(
    '/ergazomenoi/programmata/wtoApologistiko',
    requireUserPrivilegeAction('ApologistikosPinakasOrarion', 'export'),
    authorizeProgrammataExternalAction,
    erganhController.generateWTOApologistiko
);

router.post(
    '/ergazomenoi/programmata/wtoApologistikoYperorion',
    requireUserPrivilegeAction('ApologistikosPinakasYperorion', 'export'),
    authorizeProgrammataSessionCompany,
    wtoOvertimeController.deprecatedLegacy
);

router.post(
    '/ergazomenoi/programmata/downloadCards',
    requireUserPrivilegeAction('LhpshOrarionApoKartes', 'update'),
    authorizeProgrammataExternalAction,
    erganhController.lhpshOrarionApoKartes
);

router.get(
    '/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
    requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainCalcApasxolhseisPeriodoyForm
);

router.post(
    '/ergazomenoi/programmata/delete-pdf',
    requireUserPrivilegeAction('LhpshOrarionApoKartes', 'delete'),
    authorizeProgrammataSessionCompany,
    validatePdfDelete,
    erganhController.deletePdfFile
);

router.get(
    '/ergazomenoi/programmata/exagoghOrarionSeErganh',
    requireUserPrivilegeAction('ExagoghOrarionSeErganh', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainExagoghOrarionSeErganhForm
);

router.get(
    '/ergazomenoi/programmata/apologistikosPinakasOrarion',
    requireUserPrivilegeAction('ApologistikosPinakasOrarion', 'read'),
    authorizeProgrammataSessionCompany,
    erganhController.mainApologistikosPinakasForm
);

router.get(
    '/ergazomenoi/programmata/ypovoliAdeion',
    checkAuth,
    requireUserPrivilegeAction('YpobolhAdeion', 'read'),
    authorizeProgrammataSessionCompany,
    wtoLeaveController.page
);

router.post(
    '/api/ergazomenoi/programmata/wto-leave/preview',
    checkAuth,
    requireUserPrivilegeAction('YpobolhAdeion', 'read'),
    authorizeProgrammataSessionCompany,
    wtoLeaveController.preview
);

router.post(
    '/api/ergazomenoi/programmata/wto-leave/submit',
    checkAuth,
    requireUserPrivilegeAction('YpobolhAdeion', 'export'),
    authorizeProgrammataExternalAction,
    wtoLeaveController.submit
);

router.get(
    '/ergazomenoi/programmata/apologistikosPinakasYperorion',
    checkAuth,
    requireUserPrivilegeAction('ApologistikosPinakasYperorion', 'read'),
    authorizeProgrammataSessionCompany,
    wtoOvertimeController.page
);

router.post(
    '/api/ergazomenoi/programmata/wto-overtime/preview',
    checkAuth,
    requireUserPrivilegeAction('ApologistikosPinakasYperorion', 'read'),
    authorizeProgrammataSessionCompany,
    wtoOvertimeController.preview
);

router.post(
    '/api/ergazomenoi/programmata/wto-overtime/submit',
    checkAuth,
    requireUserPrivilegeAction('ApologistikosPinakasYperorion', 'export'),
    authorizeProgrammataExternalAction,
    wtoOvertimeController.submit
);

router.get(
    '/ergazomenoi/programmata/katastashElegxouApologistikouPinaka',
    requireUserPrivilegeAction('KatastashElegxouApologistikouPinaka', 'read'),
    authorizeProgrammataSessionCompany,
    apologistikosPinakasControlReportController.page
);

router.get(
    '/ergazomenoi/programmata/katastashElegxouApologistikouPinaka/pdf',
    requireUserPrivilegeAction('KatastashElegxouApologistikouPinaka', 'export'),
    authorizeProgrammataSessionCompany,
    apologistikosPinakasControlReportController.pdf
);

router.get(
    '/ergazomenoi/programmata/ektyposhOristikouApologistikouPinaka',
    checkAuth,
    requireUserPrivilegeAction('EktyposhOristikouApologistikouPinaka', 'read'),
    authorizeProgrammataSessionCompany,
    wtoDailyFinalSubmittedDocumentController.page
);

router.get(
    '/api/prodhlomena-oraria/review/period-control/submission/final/document/pdf',
    checkAuth,
    requireUserPrivilegeAction('EktyposhOristikouApologistikouPinaka', 'export'),
    authorizeProgrammataSessionCompany,
    wtoDailyFinalSubmittedDocumentController.pdf
);

router.get(
    '/api/prodhlomena-oraria/review/period-control/submission/final/document',
    checkAuth,
    requireUserPrivilegeAction('EktyposhOristikouApologistikouPinaka', 'export'),
    authorizeProgrammataSessionCompany,
    wtoDailyFinalSubmittedDocumentController.document
);

// ============================================================================
// SYMBASEIS ROUTES
// ============================================================================
router.get('/symbaseis/symbaseis', checkAuth, symbaseisController.mainSymbaseisForm);

router.get('/symbaseis/symbaseis/add', checkAuth, symbaseisController.addSymbaseisForm);

router.post('/symbaseis/symbaseis/add', symbaseisController.postSymbaseisForm);

router.get('/symbaseis/symbaseis/search', checkAuth, symbaseisController.searchGetSymbaseis);

router.post('/symbaseis/symbaseis/search', symbaseisController.searchPostSymbaseis);

router.get('/symbaseis/symbaseis/edit/:id', checkAuth, symbaseisController.editSymbaseisForm);

router.delete('/symbaseis/symbaseis/delete/:id', checkAuth, symbaseisController.deleteSymbaseis);

// ============================================================================
// KATHGORIES SYMBASEON ROUTES
// ============================================================================
router.get('/symbaseis/kathgories', checkAuth, symbaseisController.mainKathgoriesSymbaseonForm);

router.get(
    '/symbaseis/kathgories/add/:kodikosSymbashs',
    checkAuth,
    symbaseisController.addKathgoriesSymbaseonForm
);

router.post('/symbaseis/kathgories/add', symbaseisController.postKathgoriesSymbaseonForm);

router.post(
    '/symbaseis/kathgories/search/:symbash',
    checkAuth,
    symbaseisController.searchPostKathgoriesSymbaseon
);

router.get(
    '/symbaseis/kathgories/search',
    checkAuth,
    symbaseisController.searchGetKathgoriesSymbaseon
);

router.get(
    '/symbaseis/kathgories/edit/:id',
    checkAuth,
    symbaseisController.editKathgoriesSymbaseonForm
);

router.delete(
    '/symbaseis/kathgories/delete/:id',
    checkAuth,
    symbaseisController.deleteKathgoriesSymbaseon
);

// ============================================================================
// EIDIKOTHTES SYMBASEON ROUTES
// ============================================================================
router.get('/symbaseis/eidikothtes', checkAuth, symbaseisController.mainEidikothtesSymbaseonForm);

router.get(
    '/symbaseis/eidikothtes/search',
    checkAuth,
    symbaseisController.searchGetEidikothtesSymbaseon
);

router.post(
    '/symbaseis/eidikothtes/search/:kodikos_symbashs_kathgorias',
    checkAuth,
    symbaseisController.searchPostEidikothtesSymbaseon
);

router.get(
    '/symbaseis/eidikothtes/add/:kodikosSymbashs_Kathgorias',
    checkAuth,
    symbaseisController.addEidikothtesSymbaseonForm
);

router.post('/symbaseis/eidikothtes/add', symbaseisController.postEidikothtesSymbaseonForm);

router.get(
    '/symbaseis/eidikothtes/edit/:id',
    checkAuth,
    symbaseisController.editEidikothtesSymbaseonForm
);

router.delete(
    '/symbaseis/eidikothtes/delete/:id',
    checkAuth,
    symbaseisController.deleteEidikothtesSymbaseon
);

// ============================================================================
// STOIXEIA SYMBASEON ROUTES
// ============================================================================
router.get(
    '/symbaseis/stoixeiaSymbaseon',
    checkAuth,
    symbaseisController.mainStoixeiaSymbaseonForm
);

router.post(
    '/symbaseis/stoixeiaSymbaseon/search/:kodikos_symbashs_kathgorias_eidikothtas',
    checkAuth,
    symbaseisController.searchPostStoixeiaSymbaseon
);

router.get(
    '/symbaseis/stoixeiaSymbaseon/search',
    checkAuth,
    symbaseisController.searchGetStoixeiaSymbaseon
);

router.get(
    '/symbaseis/stoixeiaSymbaseon/add/:kodikosSymbashs_Kathgorias_Eidikothtas',
    checkAuth,
    symbaseisController.addStoixeiaSymbaseonForm
);

router.post('/symbaseis/stoixeiaSymbaseon/add', symbaseisController.postStoixeiaSymbaseonForm);

router.get(
    '/symbaseis/stoixeiaSymbaseon/edit/:id',
    checkAuth,
    symbaseisController.editStoixeiaSymbaseonForm
);

router.delete(
    '/symbaseis/stoixeiaSymbaseon/delete/:id',
    checkAuth,
    symbaseisController.deleteStoixeiaSymbaseon
);

// ============================================================================
// YPOLOGISMOI KLIMAKION ROUTES
// ============================================================================
router.get('/symbaseis/ypologismoiKlimakion', checkAuth, symbaseisController.mainYpologismoiForm);

router.get('/symbaseis/klimakia', checkAuth, symbaseisController.mainKlimakiaForm);

// ============================================================================
// KINHSEIS ROUTES
// ============================================================================
router.get('/kinhseis/apasxolhseis', checkAuth, kinhseisController.mainApasxolhseisForm);

router.post('/kinhseis/apasxolhseis/add', checkAuth, requireFinalizedEmployee, kinhseisController.postApasxolhseisForm);

router.delete(
    '/kinhseis/apasxolhseis/delete/:id',
    checkAuth,
    kinhseisController.deleteApasxolhseis
);

// ============================================================================
// EKTYPOSEIS APASXOLHSEON ROUTES
// ============================================================================
router.get(
    '/ektyposeis/apasxolhseis/ektyposhApasxolhseon',
    checkAuth,
    ektyposhApasxolhseonController.mainApodeixeisErgazomenonForm
);

// ============================================================================
// EKTYPOSEIS SYMBASEON ROUTES
// ============================================================================
router.get(
    '/ektyposeis/symbaseis/ektyposhSymbaseonErgazomenon',
    checkAuth,
    ektyposhSymbaseonController.mainSymbaseisErgazomenonForm
);

// ============================================================================
// PROTECTED ROUTES
// ============================================================================
router.post('/login/change_password/changepassword', userController.changeUserPassword);

// ============================================================================
// ✅ PDF MANAGEMENT API ROUTES
// ============================================================================
router.post(
    '/api/upload-pdf',
    checkAuth,
    upload.single('pdfFile'),
    pdfDocumentsController.uploadPdf
);

router.get('/api/pdf/:ergazomenosId', checkAuth, pdfDocumentsController.getPdfsByErgazomenos);

router.get('/api/download-pdf/:id', checkAuth, pdfDocumentsController.downloadPdf);

router.delete('/api/delete-pdf/:id', checkAuth, pdfDocumentsController.deletePdf);

// ============================================================================
// API ENDPOINTS - Companies
// ============================================================================
router.post('/api/afmEtaireias', companiesController.checkAfmEtaireias);

router.get('/api/allUser', mainAppController.getAllUsers);

router.get(
    '/api/allUsersByTeam/:companyTeam',
    requireUserPrivilegeAction('Companies', 'create'),
    companiesController.getAllUsersByTeam
);

router.get('/api/appDateInUse', mainAppController.getAppDateInUse);

router.get('/api/companies/:companyId', companiesController.getCompanies);

router.get(
    '/api/companies/antistoixiseis/getAntistoixiseis/:krathshId',
    antistoixiseisController.getAntistoixiseis
);

router.post(
    '/api/companies/antistoixiseis/update/:antistoixishId',
    requireUserPrivilegeAction('Antistoixiseis', 'update'),
    authorizeAntistoixishUpdate,
    antistoixiseisController.postAntistoixiseisUpdate
);

router.post(
    '/api/companies/update/:companyId',
    requireUserPrivilegeAction('Companies', 'update'),
    authorizeCompanyUpdate,
    companiesController.postCompanyUpdate
);

router.get('/api/companyDescription', mainAppController.getCompanyDescription);

router.get('/api/companyUsers/:companyId', companiesController.populateCompanyUsers);

// ============================================================================
// API ENDPOINTS - General Data
// ============================================================================
router.get('/api/dhmoi', genikaAPIsController.getDhmoi);

router.post('/api/diadoxosErgodoths', genikaAPIsController.checkDiadoxosErgodoths);

router.get(
    '/api/diadoxosErgodoths/:kodikosDiadoxoyErgodoth',
    genikaAPIsController.getDiadoxosErgodoths
);

router.get('/api/doy', genikaAPIsController.getCompanyDoy);

router.get('/api/dypa', genikaAPIsController.getDypa);

router.post('/api/emmesosErgodoths', genikaAPIsController.checkEmmesosErgodoths);

router.get(
    '/api/emmesosErgodoths/:kodikosEmmesoyErgodoth',
    genikaAPIsController.getEmmesosErgodoths
);

router.get('/api/getKadForEditForm', companiesController.getKadForEditForm);

router.get('/api/getKads/:companyId', companiesController.getCompanyKads);

router.get('/api/handleNomikesMorfes', genikaAPIsController.handleNomikesMorfes);

router.get('/api/handlePararthmataEfka', genikaAPIsController.handlePararthmataEfka);

router.post('/api/iatrosErgasias', genikaAPIsController.checkIatrosErgasias);

router.get('/api/iatrosErgasias/:kodikosIatroy', genikaAPIsController.getIatrosErgasias);

router.get('/api/idiothtes', genikaAPIsController.getIdiothtes);

// ============================================================================
// API ENDPOINTS - Krathseis
// ============================================================================
router.post('/api/krathseis/checkKrathshIfExists', krathseisController.checkKrathshIfExists);

router.get('/api/krathseis/getKrathseis', krathseisController.getKrathseis);

router.get(
    '/api/krathseis/getPosostaKrathseon/:krathshId',
    krathseisController.getPosostaKrathseon
);

router.post(
    '/api/krathseis/PosostaKrathseon/update/:posostaKrathseonId',
    krathseisController.postPosostaKrathseonUpdate
);

router.post('/api/krathseis/update/:krathseisId', krathseisController.postKrathseisUpdate);

// ============================================================================
// API ENDPOINTS - Geographic Data
// ============================================================================
router.get('/api/loadDhmoi/:nomosKodikos', genikaAPIsController.getDhmoiEditForm);

router.get('/api/loadNomoi/:perifereiaKodikos', genikaAPIsController.getNomoiEditForm);

router.get('/api/loadPoleis/:dhmosKodikos', genikaAPIsController.getPoleisEditForm);

router.get('/api/login/getRoles', userController.getUserRoles);

router.post('/api/logisths', genikaAPIsController.checkLogisths);

router.get('/api/logisths/:kodikosLogisth', genikaAPIsController.getLogisths);

// ============================================================================
// API ENDPOINTS - Legal & Administrative
// ============================================================================
router.get('/api/nomikesMorfes', genikaAPIsController.getNomikesMorfes);

router.post('/companies/api/nomimosEkprosopos', genikaAPIsController.checkNomimosEkprosopos);

router.get(
    '/companies/api/nomimosEkprosopos/:kodikosNomimoyEkprosopoy',
    genikaAPIsController.getNomimosEkprosopos
);

router.post(
    '/api/nomimoi_ekprosopoi/update/:nomimosEkprosoposId',
    nomimoiekprosopoiController.postNomimoiEkprosopoiUpdate
);

router.get('/api/nomoi', genikaAPIsController.getNomoi);

router.get('/api/pararthmataEfka', genikaAPIsController.getPararthmataEfka);

router.post('/api/passwords/update/:passwordsId', passwordsController.postPasswordsUpdate);

router.get('/api/perifereies', genikaAPIsController.getPerifereies);

router.get('/api/periodoi', mainAppController.getPeriods);

router.get('/api/periodInUse', mainAppController.getPeriodInUse);

router.get('/api/poleis', genikaAPIsController.getPoleis);

router.get('/api/populatekad', genikaAPIsController.getKad);

router.get('/api/populatetameia', genikaAPIsController.getTameia);

router.get('/api/sepe', genikaAPIsController.getSepe);

// ============================================================================
// API ENDPOINTS - Insurance & Finance
// ============================================================================
router.get('/api/tameia', genikaAPIsController.getAllTameia);

router.post('/api/texnikosAsfaleias', genikaAPIsController.checkTexnikosAsfaleias);

router.get('/api/texnikosAsfaleias/:kodikosTexnikoy', genikaAPIsController.getTexnikosAsfaleias);

router.get('/api/typoiTaytothton', genikaAPIsController.getTypoiTaytothton);

router.get('/api/yphkoothtes', genikaAPIsController.getYphkoothtes);

router.get('/api/eidikesKathgories', genikaAPIsController.getEidikesKathgories);

router.get(
    '/api/oresEidikonKathgorion/:kodikos',
    genikaAPIsController.getOresFromEidikesKathgories
);

router.get('/api/oikogeneiakhKatastash', genikaAPIsController.getOikogeneiakhKatastash);

router.get('/api/trapezes', genikaAPIsController.getBanks);

// ============================================================================
// API ENDPOINTS - Ergazomenoi
// ============================================================================
router.post('/api/afmErgazomenoy', ergazomenoiController.checkAfmErgazomenoy);

router.get('/api/kathestosApasxolhshs', genikaAPIsController.getKathestotaApasxolhshs);

router.get('/api/sxeseisErgasias', genikaAPIsController.getSxeseisErgasias);

router.get('/api/syggenikesSxeseis', genikaAPIsController.getSyggenikesSxeseis);

router.get('/api/theshEythynhs', genikaAPIsController.getTheseisEythynhs);

router.get('/api/eidikhPeriptosh', genikaAPIsController.getEidikesPeriptoseis);

router.get('/api/apasxolhseisBaseiSymbashs', genikaAPIsController.getApasxolhseisBaseiSymbashs);

router.get('/api/asfalistikesKlaseis', genikaAPIsController.getAsfalistikesKlaseis);

router.get('/api/tmhmata', genikaAPIsController.getTmhmata);

router.get('/api/ekpaideytikaEpipeda', genikaAPIsController.getEkpaideytikaEpipeda);

router.get('/api/eidikothtes', genikaAPIsController.getEidikothtes);

router.get('/api/typoiErgazomenon', genikaAPIsController.getTypoiErgazomenon);

router.get('/api/ypokatasthmata', ypokatasthmataController.getYpokatasthmata);

router.get('/api/eidikothtesErganh', genikaAPIsController.getEidikothtesErganh);

router.get('/api/getSelectedEidikothta', genikaAPIsController.getSelectedEidikothta);

// ============================================================================
// API ENDPOINTS - EFKA & KPK
// ============================================================================
router.get('/api/kadEfka', genikaAPIsController.getKadEfka);

router.get('/api/kpkEfkaOtanYparxeiEpa', genikaAPIsController.getKpk);

router.get('/api/antistoixishKadEidikothtesEfka', genikaAPIsController.getEidikothtesEfka);

router.get('/api/antistoixishKadKpkEfka', genikaAPIsController.getKpkEfka);

router.get('/api/epaEfka', genikaAPIsController.getEidikesPeriptoseisEfka);

router.get('/api/getKpkEfkaReset', genikaAPIsController.getKpkEfka);

router.get('/api/programmataDypa', genikaAPIsController.getProgrammataDypa);

router.get('/api/populateKentraKostoys', genikaAPIsController.getKentraKostoys);

// ============================================================================
// API ENDPOINTS - Symbaseis
// ============================================================================
router.get('/api/symbaseis', genikaAPIsController.getSymbaseis);

router.post('/api/symbaseis/update/:symbaseisId', symbaseisController.postSymbaseisUpdate);

router.get('/api/kathgoriesSymbaseon/:symbash', genikaAPIsController.getKathgoriesSymbaseon);

router.post(
    '/api/kathgoriesSymbaseon/update/:kathgoriesId',
    symbaseisController.postKathgoriesSymbaseonUpdate
);

router.get(
    '/api/eidikothtesSymbaseon/:symbash_kathgoria',
    genikaAPIsController.getEidikothtesSymbaseon
);

router.post(
    '/api/eidikothtesSymbaseon/update/:eidikothtesId',
    symbaseisController.postEidikothtesSymbaseonUpdate
);

router.get(
    '/api/stoixeiaSymbaseon/:symbash_kathgoria_eidikothta',
    genikaAPIsController.getStoixeiaSymbaseon
);

router.post(
    '/api/stoixeiaSymbaseon/update/:stoixeiaSymbaseonId',
    symbaseisController.postStoixeiaSymbaseonUpdate
);

router.get(
    '/api/klimakiaSymbaseon/:symbash_kathgoria_eidikothta_stoixeio',
    genikaAPIsController.getKlimakiaSymbaseon
);

// ============================================================================
// API ENDPOINTS - Calculations
// ============================================================================
router.post('/api/apodoxesErgazomenon', symbaseisController.calcApodoxesErgazomenon);

router.post('/api/enhmeroshKlimakion', symbaseisController.postKlimakiaSymbaseon);

router.post('/api/enhmeroshKlimakia', symbaseisController.postKlimakiaSymbaseonUpdates);

router.get('/api/krathseisErgazomenon', symbaseisController.getKrathseisErgazomenon);

router.get('/api/genikesParametroi', genikaAPIsController.getGenikesParametroi);

router.post('/api/getOraria', ergazomenoiController.getOrariaAnaErgazomeno);

router.post(
    '/api/ergazomenoi/update/:ergazomenoiId',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'update'),
    require('../utils/ergazomenoi/employeeSaveTiming').middleware,
    ergazomenoiController.postErgazomenoiUpdate
);

router.post(
    '/api/ergazomenoi/rehire/:ergazomenoiId',
    checkAuth,
    requireUserPrivilegeAction('Ergazomenoi', 'update'),
    employeeRehireController.postEmployeeRehire
);

router.post('/api/forologikes-klimakes/lookup', ergazomenoiController.forologikesKlimakes);

// ============================================================================
// API ENDPOINTS - Programmata
// ============================================================================
router.get(
    '/api/getAllErgazomenoi/:selectedTeam/:selectedCompany',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'read'),
    authorizeProgrammataList,
    programmataController.getAllErgazomenoi
);

router.get(
    '/api/getErgazomeno/:selectedTeam/:selectedCompany/:selectedKodikos',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'read'),
    authorizeProgrammataEmployee,
    programmataController.getErgazomeno
);

router.post(
    '/api/ergazomenoi/programmata/update/:selectedTeam/:selectedCompany/:selectedKodikos',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'update'),
    authorizeProgrammataUpdate,
    programmataController.postOrariaUpdate
);

router.get('/api/erganh/periods', checkAuth, erganhController.getPeriods);

router.post(
    '/api/ergazomenoi/programmata/getOraria',
    requireUserPrivilegeAction('SynthrhshProgrammatosErgasias', 'update'),
    authorizeGetOraria,
    programmataController.getOraria
);

// ============================================================================
// API ENDPOINTS - Additional Employee Data
// ============================================================================
router.get('/api/adeiesDiamonhs/:typosAdeias', genikaAPIsController.getAdeiesDiamonhs);

router.get('/api/thematikaPedia', genikaAPIsController.getThematikaPedia);

router.get('/api/thematikesEnothtes', genikaAPIsController.getThematikesEnothtes);

router.get('/api/foreisEkpaideyshs', genikaAPIsController.getForeisEkpaideyshs);

router.get('/api/languages', genikaAPIsController.getLanguages);

router.post('/api/checkArgies', genikaAPIsController.checkArgies);

router.post('/api/dateDifference', genikaAPIsController.dateDifference);

router.get('/api/kathgoriesErgasias', genikaAPIsController.getKathgoriesErgasias);

router.post('/api/getProdhlomenaOraria', genikaAPIsController.getProdhlomenaOraria);

// ============================================================================
// API ENDPOINTS - User & Session
// ============================================================================
router.get('/api/user', mainAppController.getUser);

router.get('/api/xrhseis', mainAppController.getXrhseis);

router.get('/api/yearInUse', mainAppController.getYearInUse);

router.post(
    '/api/ypokatasthmata/update/:ypokatasthmaId',
    ypokatasthmataController.postYpokatasthmaUpdate
);

router.post('/api/trapezes/update/:trapezesId', trapezesController.postTrapezesUpdate);

// ============================================================================
// API ENDPOINTS - Kinhseis
// ============================================================================
router.get(
    '/api/kinhseis/getErgazomenoi/:selectedTeam/:selectedCompany',
    kinhseisController.getErgazomenoi
);

router.get(
    '/api/kinhseis/getLoipaStoixeiaErgazomenoy/:selectedTeam/:selectedCompany/:selectedKodikos',
    kinhseisController.loipaStoixeiaErgazomenoy
);

router.get('/api/kinhseis/typoiApodoxon', kinhseisController.getTypoiApodoxon);

router.get('/api/kinhseis/calcTotals', kinhseisController.getTotals_Apasxolhseon);

router.get('/api/kinhseis/calcApoysies', kinhseisController.getTotals_Apoysion);

router.get('/api/kinhseis/detectPayrollPhases', kinhseisController.detectPayrollPhases);

router.get('/api/kinhseis/workFactsSnapshot', checkAuth, kinhseisController.getWorkFactsSnapshot);

router.get(
    '/api/kinhseis/payrollCalculationUnits/preview',
    checkAuth,
    kinhseisController.previewPayrollCalculationUnits
);

router.get(
    '/api/kinhseis/workFactsSchedulerSlots/available',
    checkAuth,
    kinhseisController.getAvailableWorkFactsSchedulerSlots
);

router.post(
    '/api/kinhseis/workFactsSchedulerSlots/reserve',
    checkAuth,
    kinhseisController.reserveWorkFactsSchedulerSlot
);

router.post(
    '/api/kinhseis/workFactsSchedulerSlots/configure',
    checkAuth,
    kinhseisController.configureWorkFactsSchedulerSlot
);

router.post(
    '/api/kinhseis/workFactsSnapshot/generate',
    checkAuth,
    kinhseisController.generateWorkFactsSnapshot
);

router.post(
    '/api/kinhseis/workFactsSnapshot/batch-generate',
    checkAuth,
    kinhseisController.batchGenerateWorkFactsSnapshots
);

router.post(
    '/api/kinhseis/workFactsSnapshot/batch-jobs',
    checkAuth,
    kinhseisController.startWorkFactsSnapshotBatchJob
);

router.get(
    '/api/kinhseis/workFactsSnapshot/batch-jobs/:jobId',
    checkAuth,
    kinhseisController.getWorkFactsSnapshotBatchJobStatus
);

router.get('/api/kinhseis/getApasxolhseis', kinhseisController.getApasxolhseis);

router.get('/api/kinhseis/getEthsioSynoloYperorion', kinhseisController.getEthsioSynoloYperorion);

router.get('/api/kinhseis/getKrathseis', kinhseisController.getKrathseisWithPososta);

router.get(
    '/api/kinhseis/getAntistoixiseisByKrathshAndTypoApodoxon',
    kinhseisController.getAntistoixiseisByKrathshAndTypoApodoxon
);

router.get('/ergazomenoi/programmata/approvedHistoricalReassessment',
    requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'update'),
    authorizeProgrammataSessionCompany, erganhController.confirmBoundedHistoricalReassessment);

router.post(
    '/ergazomenoi/programmata/calcApasxolhseisPeriodoy',
    requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'update'),
    authorizeProgrammataCalculation,
    erganhController.calcApasxolhseisPeriodoy
);

router.get(
    '/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy',
    requireEmploymentReviewRead,
    authorizeProgrammataSessionCompany,
    erganhController.mainElegxosApasxolhseonPeriodoyForm
);

const employmentLoanTransfer = require('../controllers/ergazomenoi/employmentLoanTransferController')
    .createEmploymentLoanTransferController(erganhController.employmentLoanTransferDependencies);
const requireLoanTransferRead = requireUserPrivilegeAction('EmploymentLoanTransfer', 'read');
router.get('/ergazomenoi/programmata/employment-loan-transfer', checkAuth, requireLoanTransferRead,
    employmentLoanTransfer.form);
router.get('/ergazomenoi/programmata/employment-loan-publication', checkAuth, requireLoanTransferRead,
    employmentLoanTransfer.publicationForm);
router.get('/api/employment-loan-transfer/agreements', checkAuth, requireLoanTransferRead,
    authorizeProgrammataSessionCompany, employmentLoanTransfer.list);
router.get('/api/employment-loan-transfer/preview', checkAuth, requireLoanTransferRead,
    authorizeProgrammataSessionCompany, employmentLoanTransfer.preview);
router.get('/api/employment-loan-transfer/review-visibility', checkAuth, requireEmploymentReviewRead,
    authorizeProgrammataSessionCompany, employmentLoanTransfer.reviewVisibility);
router.get('/api/employment-loan-transfer/received', checkAuth, requireLoanTransferRead,
    requireEmploymentReviewAccess, authorizeProgrammataSessionCompany, employmentLoanTransfer.received);
router.get('/api/employment-loan-transfer/corrective-preview', checkAuth, requireLoanTransferRead,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    authorizeProgrammataSessionCompany, employmentLoanTransfer.correctivePreview);
router.post('/api/employment-loan-transfer/receive-corrective', checkAuth,
    requireUserPrivilegeAction('EmploymentLoanTransfer', 'update'), requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole, authorizeProgrammataSessionCompany, employmentLoanTransfer.receiveCorrective);
router.post('/api/employment-loan-transfer/:command', checkAuth,
    requireUserPrivilegeAction('EmploymentLoanTransfer', 'update'), requireCriticalEmploymentDecisionRole,
    authorizeProgrammataSessionCompany, employmentLoanTransfer.command);

router.get(
    '/api/prodhlomena-oraria/review/employees',
    checkAuth,
    requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'read'),
    authorizeProgrammataSessionCompany,
    require('../controllers/ergazomenoi/employmentReviewEmployeesController').createHandler()
);

router.get('/api/prodhlomena-oraria/review', checkAuth, requireEmploymentReviewAccess, erganhController.getProdhlomenaOrariaForReview);

router.get(
    '/api/prodhlomena-oraria/review/orphan-quality-check',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaOrphanQualityCheck
);

router.get(
    '/api/prodhlomena-oraria/review/period-control/current',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getEmploymentReviewPeriodControl
);
router.route('/api/prodhlomena-oraria/review/period-control/result-certification')
    .get(checkAuth, requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
        erganhController.certifyEmploymentReviewResult)
    .post(checkAuth, requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
        erganhController.certifyEmploymentReviewResult);
router.route('/api/prodhlomena-oraria/review/period-control/v2-review')
    .get(checkAuth, requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'update'),
        authorizeProgrammataSessionCompany, requireCriticalEmploymentDecisionRole, erganhController.reviewHistoricalEmploymentV2)
    .post(checkAuth, requireUserPrivilegeAction('ElegxosApasxolhseonPeriodoy', 'update'),
        authorizeProgrammataSessionCompany, requireCriticalEmploymentDecisionRole, erganhController.reviewHistoricalEmploymentV2);
router.get('/api/prodhlomena-oraria/review/deferred-cross-period/preview', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.previewDeferredCrossPeriodRepoResolution);
router.post('/api/prodhlomena-oraria/review/deferred-cross-period/resolve', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.resolveDeferredCrossPeriodRepoResolution);

router.post(
    '/api/prodhlomena-oraria/review/period-control/:action(lock|unlock)',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.transitionEmploymentReviewPeriodControl
);

router.post('/api/prodhlomena-oraria/review/period-control/historical-reconstruction/authorize',
    checkAuth, requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.authorizeEmploymentReviewHistoricalReconstruction);

router.post('/api/prodhlomena-oraria/review/period-control/finalize', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.finalizeEmploymentReviewPeriod);
router.post('/api/prodhlomena-oraria/review/period-control/submission/final', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.submitFinalWTODayilyA);
router.post('/api/prodhlomena-oraria/review/period-control/submission/revision/preview', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.previewWtoDailySubmissionRevision);
router.post('/api/prodhlomena-oraria/review/period-control/submission/revision/create', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.createWtoDailySubmissionRevision);
router.post('/api/prodhlomena-oraria/review/period-control/submission/revision/current', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.currentWtoDailySubmissionRevision);
router.post('/api/prodhlomena-oraria/review/period-control/submission/revision/submit', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.submitWtoDailySubmissionRevision);
router.post('/api/prodhlomena-oraria/review/period-control/submission-link', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.linkEmploymentReviewPeriodSubmission);
router.post('/api/prodhlomena-oraria/review/period-control/corrective/open', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.openEmploymentReviewCorrectiveCase);
router.post('/api/prodhlomena-oraria/review/period-control/corrective/supplement', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.supplementEmploymentReviewCorrectiveCase);
router.post('/api/prodhlomena-oraria/review/period-control/corrective/calculate', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.calculateEmploymentReviewCorrectiveCase);
router.post('/api/prodhlomena-oraria/review/period-control/corrective/close', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.closeEmploymentReviewCorrectiveCase);
router.post('/api/prodhlomena-oraria/review/period-control/corrective/payroll-post', checkAuth,
    requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.postEmploymentReviewCorrectivePayroll);

router.get(
    '/api/prodhlomena-oraria/policies/catalog',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getApasxoliseisPolicyCatalog
);

router.get(
    '/api/prodhlomena-oraria/review/policies/preview',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaPolicyPreview
);

router.get(
    '/api/prodhlomena-oraria/review/policies/approvals',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaPolicyPreviewApprovals
);

router.get(
    '/api/prodhlomena-oraria/review/policies/apply-dry-run',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaPolicyPreviewApplyDryRun
);

router.get(
    '/api/prodhlomena-oraria/review/policies/apply-plan',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaPolicyPreviewApplyPlan
);

router.post(
    '/api/prodhlomena-oraria/review/policies/apply-execution',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.runProdhlomenaOrariaPolicyPreviewApplyExecutionLocked
);

router.post(
    '/api/prodhlomena-oraria/review/policies/approvals',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.createProdhlomenaOrariaPolicyPreviewApproval
);

router.post(
    '/api/prodhlomena-oraria/review/policies/approvals/:approvalId/revoke',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.revokeProdhlomenaOrariaPolicyPreviewApproval
);

router.get(
    '/api/prodhlomena-oraria/review/canonical-decisions/current',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyCanonicalDecisionCurrent
);

router.get(
    '/api/prodhlomena-oraria/review/canonical-decisions',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyCanonicalDecisions
);

router.post(
    '/api/prodhlomena-oraria/review/canonical-decisions',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.createWeeklyCanonicalDecision
);

router.get(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions/current',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyRepoTransferDecisionBatch
);

router.get(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyRepoTransferDecisions
);

router.post(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.createWeeklyRepoTransferDecision
);

router.post(
    '/api/prodhlomena-oraria/review/interim-repo-transfer',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.interimWeeklyRepoTransfer
);

router.post(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions/:decisionId/apply',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.applyWeeklyRepoTransferDecision
);

router.get(
    '/api/prodhlomena-oraria/review/scenarios',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaScenarioClassifications
);

router.get(
    '/api/prodhlomena-oraria/review/export-excel',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.exportProdhlomenaOrariaReviewExcel
);

router.get(
    '/api/prodhlomena-oraria/review/export-pdf',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.exportProdhlomenaOrariaReviewPdf
);

router.get(
    '/api/prodhlomena-oraria/review/export-audit-dossier-pdf',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.exportProdhlomenaOrariaReviewAuditDossierPdf
);

router.get(
    '/api/prodhlomena-oraria/review/cached-pdf/:previewId',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.downloadCachedEmploymentReviewPdf
);

router.get(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyHrWorkflowStage1
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-review',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getWeeklyHrWorkflowStage1Bulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/complete',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.completeWeeklyHrWorkflowStage1
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-complete',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.completeWeeklyHrWorkflowStage1Bulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-classify-days',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.saveWeeklyHrStage1DailyClassificationsBulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage2/complete',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.completeWeeklyHrWorkflowStage2
);

router.get(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage2/bulk-preview',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.previewWeeklyHrWorkflowStage2Bulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage2/bulk-complete',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.completeWeeklyHrWorkflowStage2Bulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/bulk-preview',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.previewWeeklyHrStage3Bulk
);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/bulk-apply',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.applyWeeklyHrStage3Bulk
);

router.post('/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/cross-period-rest',
    checkAuth, requireEmploymentReviewAccess, requireCriticalEmploymentDecisionRole,
    erganhController.resolveCrossPeriodRestDay);

router.post(
    '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage3/resolve-day',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.resolveWeeklyHrStage3Day
);

router.patch(
    '/api/prodhlomena-oraria/review/:id',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.updateProdhlomenaOrariaReviewRecord
);

router.post(
    '/api/prodhlomena-oraria/review/:id/daily-actual-work-resolution/preview',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.previewHrDailyActualWorkResolution
);

router.post(
    '/api/prodhlomena-oraria/review/:id/orphan-resolution/preview',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.previewProdhlomenaOrariaOrphanResolution
);

router.get(
    '/api/prodhlomena-oraria/review/:id/audit',
    checkAuth,
    requireEmploymentReviewAccess,
    erganhController.getProdhlomenaOrariaReviewAudit
);

router.patch(
    '/api/prodhlomena-oraria/review/:id/unlock',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.unlockProdhlomenaOrariaReviewRecord
);

router.post(
    '/api/prodhlomena-oraria/review/:id/restore/:auditId',
    checkAuth,
    requireEmploymentReviewAccess,
    requireCriticalEmploymentDecisionRole,
    erganhController.restoreProdhlomenaOrariaReviewRecord
);

router.get('/api/kinhseis/getKlimakiaForoy', forosController.getKlimakiaForoy);

router.get('/api/kinhseis/getEkptoshForoy', forosController.getEkptoshForoy);

router.get('/api/kinhseis/getEisodhmaProForoyMeioshs', forosController.getEisodhmaProForoyMeioshs);

router.post('/api/kinhseis/argies_astheneion', kinhseisController.getSynoloArgion);

router.post('/api/kinhseis/hmeres_mh_ergasias', kinhseisController.getSynoloHmeronMhErgasias);

router.post(
    '/api/kinhseis/prohgoymenes_astheneies',
    kinhseisController.getSynoloProhgoymenonAstheneion
);

router.post('/api/kinhseis/hmeromhnies_astheneias', kinhseisController.get_Hmeromhnies_Astheneion);

router.post(
    '/api/kinhseis/asfalistikes_klaseis',
    kinhseisController.get_Asfalistikes_Klaseis_Gia_Epidothsh_Efka
);

router.get('/api/kinhseis/kathgories_adeion', kinhseisController.get_Kathgories_Adeion);

router.post('/api/kinhseis/prohgoymenes_adeies', kinhseisController.getSynoloProhgoymenonAdeion);

router.post(
    '/api/kinhseis/apodoxes_prohgoymenon_periodon',
    kinhseisController.getSynoloApodoxonProhgoymenonPeriodon
);

// ============================================================================
// API ENDPOINTS - Ektyposeis
// ============================================================================
router.post('/api/ektyposeis/symbaseis/ergazomenoi', ektyposhSymbaseonController.createPdf);

// ============================================================================
// API ENDPOINTS - Session Updates
// ============================================================================
router.post('/api/update_session_typosApodoxon', kinhseisController.update_session_typosApodoxon);

router.post('/api/update_session_periodos', kinhseisController.update_session_periodos);

router.post('/api/usage/heartbeat', checkAuth, userController.heartbeat);

router.get('/admin/usage-report', requireAdminOrSupervisorRole, userController.usageReportPage);

router.get('/admin/usage-report/export', requireAdminOrSupervisorRole, userController.exportUsageReport);
// ============================================================================
// ✅ ERROR HANDLING - Multer & PDF Errors
// ============================================================================
router.use((error, req, res, next) => {
    // Multer-specific errors
    if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({
                success: false,
                message: 'Το αρχείο είναι πολύ μεγάλο. Μέγιστο μέγεθος:  5MB'
            });
        }

        return res.status(400).json({
            success: false,
            message: `Σφάλμα upload: ${error.message}`
        });
    }

    // PDF-specific errors (από fileFilter)
    if (error.message && error.message.includes('PDF')) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }

    // Pass to next error handler
    next(error);
});

module.exports = router;
