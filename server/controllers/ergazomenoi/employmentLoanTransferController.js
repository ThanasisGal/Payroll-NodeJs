'use strict';

const { createEmploymentLoanTransferService, restricted } = require('../../services/ergazomenoi/employmentLoanTransferService');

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
                return res.status(status).json({ success: false, code: error.code, message: error.message });
            }
            console.error('[employmentLoanTransfer]', error.code || error.name);
            const failure = restricted('ενημέρωση', 'Δεν επιβεβαιώθηκε η ολοκλήρωση της ενέργειας.',
                'LOAN_TRANSFER_UNAVAILABLE', 503);
            return res.status(503).json({ success: false, code: failure.code,
                message: failure.message.replace('Δεν αποθηκεύτηκε αλλαγή.', 'Η αποθήκευση δεν επιβεβαιώθηκε. Ελέγξτε την προεπισκόπηση.') });
        }
    };
    const commands = { propose: service.propose, approve: service.approve, revoke: service.revoke,
        publish: service.publish, receive: service.receive };
    return {
        form: (_req, res) => res.render('ergazomenoi/programmata/employmentLoanTransfer', {
            locals: { title: 'Ενημέρωση από Δανειζόμενη Εταιρεία' }
        }),
        list: handle(async (user, req) => ({ agreements: await service.list(user, Number(req.query.page || 1)) })),
        preview: handle((user, req) => service.preview(user, req.query)),
        correctivePreview: handle((user, req) => service.previewCorrective(user, req.query)),
        receiveCorrective: handle((user, req) => service.receiveCorrective(user, req.body || {})),
        received: handle((user, req) => service.receivedForReview(user, req.query)),
        command: handle((user, req) => {
            const command = Object.hasOwn(commands, req.params.command) && commands[req.params.command];
            if (!command || !req.body) throw restricted('ενημέρωση', 'Η ζητούμενη ενέργεια είναι μη έγκυρη.', 'LOAN_INVALID_COMMAND', 400);
            return command(user, req.body);
        })
    };
}

module.exports = { createEmploymentLoanTransferController };
