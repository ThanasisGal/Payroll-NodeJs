const checkAuth = async (req, res, next) => {
    if (!req.session || !req.session.userId) {
        const path = req.path || String(req.originalUrl || '').split('?')[0];
        if (path === '/api/prodhlomena-oraria/review' ||
            path.startsWith('/api/prodhlomena-oraria/review/')) {
            // fetch follows redirects: a login page must never masquerade as an
            // API result. The command has not reached any business handler.
            return res.status(401).json({
                success: false,
                code: 'EMPLOYMENT_REVIEW_AUTHENTICATION_REQUIRED',
                authentication_required: true,
                changes_saved: false,
                login_url: '/login',
                message: 'Η αποθήκευση ή ανάγνωση του Ελέγχου Απασχολήσεων σταμάτησε επειδή η σύνδεσή σας δεν είναι πλέον ενεργή. ' +
                    '1. Συνδεθείτε ξανά στην εφαρμογή. 2. Ανοίξτε την ίδια εταιρεία, παράρτημα και περίοδο και εκτελέστε Αναζήτηση. ' +
                    '3. Ελέγξτε την ημέρα και καταχωρίστε ξανά τον χαρακτηρισμό εφόσον εκκρεμεί. ' +
                    'Το συγκεκριμένο αίτημα δεν αποθήκευσε καμία αλλαγή. Κωδικός αναφοράς: EMPLOYMENT_REVIEW_AUTHENTICATION_REQUIRED.'
            });
        }
        return res.redirect('/login');
    }
    return next();
};

module.exports = checkAuth;
