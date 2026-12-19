'use strict';

const { randomBytes, timingSafeEqual } = require('node:crypto');
const multer = require('multer');
const { assertEmploymentTimeTestDatabase } = require('../services/ergazomenoi/employmentTimeIsolatedDatabase');
const { createEmploymentOvertimeApprovalManagement, route, maxFileSize } =
    require('../services/ergazomenoi/employmentOvertimeApprovalManagementService');

const receiveFile = multer({ storage: multer.memoryStorage(),
    limits: { fileSize: maxFileSize, fields: 1, files: 1, fieldSize: 64 * 1024, parts: 3 } }).single('document');
const codeMessages = {
    OVERTIME_APPROVAL_MANAGEMENT_CHANGED: 'Η απόφαση άλλαξε. Ανανεώστε την και επανελέγξτε το τεκμήριο.',
    OVERTIME_APPROVAL_INVALID_TRANSITION: 'Η κατάσταση της απόφασης δεν επιτρέπει αυτή την ενέργεια.',
    OVERTIME_APPROVAL_REVOCATION_REQUIRES_CORRECTION: 'Υπάρχουν επηρεαζόμενες χρεώσεις. Απαιτείται εγκεκριμένη διόρθωση πριν από την ανάκληση.',
    OVERTIME_ABSENCE_CONFLICTING_DECISION: 'Υπάρχει εφαρμοστέα ή εκκρεμής απόφαση στο διάστημα. Ελέγξτε την απόφαση πριν επιβεβαιώσετε απουσία.',
    OVERTIME_APPROVAL_CONFLICTING_ABSENCE: 'Υπάρχει ενεργή επιβεβαίωση απουσίας για το ίδιο πεδίο. Ελέγξτε την και, αν απαιτείται, ακυρώστε την.',
    OVERTIME_APPROVAL_SEARCH_TOO_BROAD: 'Περιορίστε το χρονικό εύρος ή την εγκατάσταση.'
};

function registerEmploymentOvertimeApprovalRoutes(router, { checkAuth, getDatabase =
    req => req.app.locals.employmentOvertimeApprovalDatabase, now } = {}) {
    const services = new WeakMap();
    router.use((req, res, next) => {
        const database = getDatabase(req);
        if (database) {
            try {
                assertEmploymentTimeTestDatabase(database);
                res.locals.employmentOvertimeApprovalMenuAvailable = true;
            } catch {
                res.locals.employmentOvertimeApprovalMenuAvailable = false;
            }
        }
        next();
    });

    function privateOnly(req, res, next) {
        const database = getDatabase(req);
        if (!res.locals.employmentOvertimeApprovalMenuAvailable || !database)
            return res.status(404).send('Η λειτουργία διατίθεται στο απομονωμένο τοπικό περιβάλλον.');
        if (!services.has(database)) services.set(database, createEmploymentOvertimeApprovalManagement({ database, now }));
        req.overtimeManagement = services.get(database);
        return next();
    }

    function handle(action, callback) {
        return async (req, res) => {
            try {
                const company = req.query.company;
                if (company != null && typeof company !== 'string')
                    return res.status(400).json({ message: 'Μη έγκυρη εταιρεία.' });
                const ctx = await req.overtimeManagement.authorize(req.session, company, action);
                if (req.method !== 'GET') {
                    const supplied = req.get('X-Overtime-CSRF');
                    const expected = req.session?.overtimeApprovalCsrf;
                    if (!supplied || !expected || supplied.length !== expected.length ||
                        !timingSafeEqual(Buffer.from(supplied, 'latin1'), Buffer.from(expected, 'latin1'))) {
                        return res.status(403).json({ message: 'Η συνεδρία της φόρμας έληξε. Ανανεώστε τη σελίδα.' });
                    }
                    await new Promise((resolve, reject) => receiveFile(req, res, error => error ? reject(error) : resolve()));
                }
                res.set('Cache-Control', 'no-store');
                let input = {};
                if (req.method !== 'GET') {
                    try { input = JSON.parse(req.body?.payload || '{}'); } catch { input = null; }
                    if (!input || typeof input !== 'object' || Array.isArray(input))
                        return res.status(400).json({ message: 'Μη έγκυρα στοιχεία φόρμας.' });
                }
                return await callback(req, res, ctx, input);
            } catch (error) {
                if (error instanceof multer.MulterError) return res.status(400).json({ message: 'Μη έγκυρο συνημμένο. Επιτρέπεται ένα PDF έως 2 MB.' });
                const status = error.code === 11000 ? 409 : error.name === 'ValidationError' ? 400 : error.statusCode || 500;
                const message = codeMessages[error.code] || (error.code === 11000 ? 'Υπάρχει απόφαση με τον ίδιο αριθμό ή πρωτόκολλο.' :
                    error.name === 'ValidationError' ? 'Ελέγξτε το πεδίο εφαρμογής, τις ημερομηνίες και τα εγκεκριμένα όρια.' :
                    status >= 500 ? 'Παρουσιάστηκε σφάλμα στην επεξεργασία του αιτήματος.' : error.message);
                return res.status(status).json({ message, code: error.code });
            }
        };
    }

    const read = (suffix, callback, action = 'read') => router.get(route + suffix, privateOnly, checkAuth, handle(action, callback));
    const post = (suffix, action, callback) => router.post(route + suffix, privateOnly, checkAuth, handle(action, callback));

    read('', (req, res, ctx) => {
        req.session.overtimeApprovalCsrf ||= randomBytes(32).toString('hex');
        return res.render('ergazomenoi/programmata/employmentOvertimeApprovals', { title: 'Ειδικές εγκρίσεις υπερωρίας',
            approvalRoute: route, overtimeCtx: ctx, overtimeCsrf: req.session.overtimeApprovalCsrf });
    });
    read('/search', async (req, res, ctx) => res.json(await req.overtimeManagement.search(ctx, req.query)));
    read('/export', async (req, res, ctx) => res.attachment('eidikes-egkriseis.json')
        .json(await req.overtimeManagement.search(ctx, req.query)), 'export');
    read('/decision/:id', async (req, res, ctx) => res.json(await req.overtimeManagement.detail(ctx, req.params.id)));
    read('/document/:id', async (req, res, ctx) => {
        const file = await req.overtimeManagement.document(ctx, req.params.id);
        return res.set('X-Content-Type-Options', 'nosniff').attachment('tekmirio.pdf').type('application/pdf').send(file);
    });
    post('/decision', 'create', async (req, res, ctx, input) =>
        res.status(201).json(await req.overtimeManagement.saveDecision(ctx, input, req.file)));
    post('/decision/:id/edit', 'edit', async (req, res, ctx, input) =>
        res.json(await req.overtimeManagement.saveDecision(ctx, input, req.file, req.params.id)));
    post('/decision/:id/verify', 'verify', async (req, res, ctx, input) =>
        res.json(await req.overtimeManagement.verify(ctx, req.params.id, input)));
    post('/decision/:id/revoke', 'revoke', async (req, res, ctx, input) =>
        res.json(await req.overtimeManagement.revoke(ctx, req.params.id, input)));
    post('/absence', 'verify', async (req, res, ctx, input) =>
        res.status(201).json(await req.overtimeManagement.confirmAbsence(ctx, input, req.file)));
    post('/absence/:id/cancel', 'revoke', async (req, res, ctx, input) =>
        res.json(await req.overtimeManagement.cancelAbsence(ctx, req.params.id, input)));
}

module.exports = { registerEmploymentOvertimeApprovalRoutes };
