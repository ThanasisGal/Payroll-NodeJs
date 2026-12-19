'use strict';

const { createEmploymentLoanTransferService, hasEmploymentLoanTransferAccess, hasEmploymentLoanPublicationAccess,
    readEmploymentLoanPeriod, restricted } =
    require('../../services/ergazomenoi/employmentLoanTransferService');
const { UserPrivilegesModel } = require('../../models/privileges');
const { dateKeyUtc } = require('../../utils/date/mondaySundayWeek');
const { isCriticalEmploymentDecisionRoleAllowed } = require('../../services/ergazomenoi/apasxoliseisCriticalActionAuthorizationService');

async function canOpenEmploymentLoanPublication(req, period, readAlreadyChecked = false) {
    if (!isCriticalEmploymentDecisionRoleAllowed(req.session?.userRole) || !req.authenticatedUserTeam ||
        !req.session.userId || !req.session.companyInUse || period === null) return false;
    const user = String(req.session.userId);
    const permission = await UserPrivilegesModel.exists({ userId: user, form: 'EmploymentLoanTransfer',
        $or: [{ 'privileges.admin': true }, { 'privileges.update': true,
            ...(readAlreadyChecked ? {} : { 'privileges.read': true }) }] });
    if (!permission) return false;
    if (period === undefined) period = await readEmploymentLoanPeriod(req.session);
    return hasEmploymentLoanPublicationAccess({ team: req.authenticatedUserTeam,
        company: String(req.session.companyInUse).trim(), user }, period);
}

function createEmploymentLoanTransferController(options) {
    const service = createEmploymentLoanTransferService(undefined, options);
    const actor = req => ({ team: req.programmataAccessScope?.effectiveTeam,
        company: req.programmataAccessScope?.companyId, user: req.programmataAccessScope?.userId,
        role: req.session?.userRole, name: req.session?.userName });
    const handle = work => async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        try { return res.json({ success: true, ...(await work(actor(req), req)) }); }
        catch (error) {
            const status = Number(error.statusCode);
            if (status >= 400 && status < 500 && error.code?.startsWith('LOAN_')) {
                if (error.code === 'LOAN_RESULTS_PENDING' && req.params?.command === 'publish') {
                    console.warn('[employmentLoanTransfer]', error.code);
                }
                return res.status(status).json({ success: false, code: error.code, message: error.message });
            }
            console.error('[employmentLoanTransfer]', error.code || error.name);
            return res.status(503).json({ success: false, code: 'LOAN_TRANSFER_UNAVAILABLE',
                message: 'Η ολοκλήρωση της ενέργειας δεν επιβεβαιώθηκε. 1. Ανανεώστε τη φόρμα και ελέγξτε την κατάσταση της συμφωνίας και των αποτελεσμάτων. ' +
                    '2. Αν η κατάσταση παραμένει ασαφής, ενημερώστε την υποστήριξη πριν επαναλάβετε. Η αποθήκευση δεν επιβεβαιώθηκε.' });
        }
    };
    const commands = { propose: service.propose, approve: service.approve, revoke: service.revoke,
        publish: service.publish, receive: service.receive };
    const periodDates = period => ({ from: dateKeyUtc(period?.apo), through: dateKeyUtc(period?.eos) });
    return {
        form: async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            try {
                const period = await readEmploymentLoanPeriod(req.session);
                const allowed = await hasEmploymentLoanTransferAccess({
                    team: req.authenticatedUserTeam,
                    company: String(req.session.companyInUse || '').trim(),
                    user: String(req.session.userId)
                }, req.session, undefined, period);
                if (allowed) return res.render('ergazomenoi/programmata/employmentLoanTransfer', {
                    locals: { title: 'Ενημέρωση από Δανειζόμενη Εταιρεία' }, loanPeriod: periodDates(period)
                });

                console.warn('[employmentLoanTransfer] LOAN_LENDING_COMPANY_REQUIRED');
                return res.status(403).send('Η φόρμα δεν άνοιξε επειδή δεν επιβεβαιώθηκε σχέση δανεισμού ως δανείζουσα εταιρεία για την επιλεγμένη περίοδο. ' +
                    '1. Επιλέξτε τη δανείζουσα εταιρεία. 2. Επιλέξτε την περίοδο του δανεισμού και ανοίξτε ξανά τη φόρμα. Δεν αποθηκεύτηκε αλλαγή.');
            } catch (error) {
                console.error('[employmentLoanTransfer] LOAN_ACCESS_UNAVAILABLE', error.code || error.name);
                return res.status(503).send('Η φόρμα δεν άνοιξε επειδή ο έλεγχος πρόσβασης δεν ολοκληρώθηκε. ' +
                    '1. Δοκιμάστε ξανά. 2. Αν το πρόβλημα συνεχιστεί, ενημερώστε την υποστήριξη. Δεν αποθηκεύτηκε αλλαγή.');
            }
        },
        publicationForm: async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            try {
                const period = await readEmploymentLoanPeriod(req.session);
                if (await canOpenEmploymentLoanPublication(req, period, true)) {
                    return res.render('ergazomenoi/programmata/employmentLoanTransfer', {
                        locals: { title: 'Κοινοποίηση Απασχολήσεων' }, loanTransferSide: 'source', loanPeriod: periodDates(period)
                    });
                }
                console.warn('[employmentLoanTransfer] LOAN_PUBLICATION_ACCESS');
                return res.status(403).send('Η κοινοποίηση δεν άνοιξε επειδή δεν επιβεβαιώθηκε το δικαίωμα ή ο ρόλος της επιλεγμένης εταιρείας στην περίοδο. ' +
                    '1. Επιλέξτε τη δανειζόμενη εταιρεία και την περίοδο του δανεισμού. 2. Αν η φόρμα παραμένει κλειστή, ζητήστε έλεγχο των δικαιωμάτων σας. Δεν αποθηκεύτηκε αλλαγή.');
            } catch (error) {
                console.error('[employmentLoanTransfer] LOAN_PUBLICATION_UNAVAILABLE', error.code || error.name);
                return res.status(503).send('Η κοινοποίηση δεν άνοιξε επειδή ο έλεγχος πρόσβασης δεν ολοκληρώθηκε. ' +
                    '1. Δοκιμάστε ξανά. 2. Αν το πρόβλημα συνεχιστεί, ενημερώστε την υποστήριξη. Δεν αποθηκεύτηκε αλλαγή.');
            }
        },
        list: handle((user, req) => service.list(user, Number(req.query.page || 1), req.query.side)),
        preview: handle((user, req) => service.preview(user, req.query)),
        correctivePreview: handle((user, req) => service.previewCorrective(user, req.query)),
        receiveCorrective: handle((user, req) => service.receiveCorrective(user, req.body || {})),
        reviewVisibility: handle(async (user, req) => {
            const { visible } = await service.reviewVisibility(user, req.query);
            const canReadReceipts = visible && Boolean(await UserPrivilegesModel.exists({
                userId: user.user, form: 'EmploymentLoanTransfer',
                $or: [{ 'privileges.admin': true }, { 'privileges.read': true }]
            }));
            if (visible && !canReadReceipts) console.warn('[employmentLoanTransfer] LOAN_ACCESS: receipt read privilege missing');
            return { visible, canReadReceipts };
        }),
        received: handle((user, req) => service.receivedForReview(user, req.query)),
        command: handle((user, req) => {
            const command = Object.hasOwn(commands, req.params.command) && commands[req.params.command];
            if (!command || !req.body) throw restricted('ενημέρωση', 'Η ζητούμενη ενέργεια είναι μη έγκυρη.', 'LOAN_INVALID_COMMAND', 400);
            return command(user, req.body);
        })
    };
}

module.exports = { createEmploymentLoanTransferController, canOpenEmploymentLoanPublication };
