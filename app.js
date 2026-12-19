// @ts-nocheck
const dotenv = require('dotenv');
dotenv.config();

const localDev5000 = process.env.NODE_ENV === 'development' &&
    Number(process.env.PORT || 5000) === 5000 &&
    ['localhost', '127.0.0.1', '::1'].includes(process.env.HOST);

if (localDev5000) {
    // Load the approved DEV defaults before any module captures its settings.
    if (process.env.ALLOW_REPO_TRANSFER_APPLY === 'true') {
        process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED ??= 'true';
    }
    process.env.PAYROLL_USAGE_CLEANUP_ENABLED ??= 'false';
}

const mongoose = require('mongoose');
const {
    configureMongooseAutomaticSchemaOperations
} = require('./server/config/automaticDbSchemaOperations');
const automaticDbSchemaOperations = configureMongooseAutomaticSchemaOperations(mongoose);
const employmentReviewPerformance = require('./server/utils/employmentReviewPerformance');
const { approvedRepoTransferReassessmentEnabled } =
    require('./server/services/ergazomenoi/apasxoliseisWeeklyRepoTransferApplyRuntimeGuardService');

const node_env = process.env.NODE_ENV || 'development';

// Ρύθμιση static assets
const STATIC_BASE_DEV = process.env.STATIC_BASE_DEV || '/static/js';
const STATIC_BASE_PROD =
    process.env.STATIC_BASE_PROD || 'https://cdn.webpayrollsolutions.com/static/min.js';
const STATIC_BASE = node_env === 'production' ? STATIC_BASE_PROD : STATIC_BASE_DEV;

// AWS S3/CloudFront domains
const S3_BUCKET = process.env.S3_BUCKET || 'employee-certificates-webpayrollsolutions-central';
const S3_REGION = process.env.AWS_REGION || 'eu-central-1';
const CDN_DOMAIN = process.env.CDN_DOMAIN || 'cdn.webpayrollsolutions.com';
const CLOUDFRONT_DOMAIN = process.env.CLOUDFRONT_DOMAIN;

const express = require('express');
const { urlencoded, json } = require('express');
const fs = require('fs');
const path = require('path');
const expressLayout = require('express-ejs-layouts');
const methodOverride = require('method-override');
const session = require('express-session');
const MongoStore = require('connect-mongo');
const {
    sessionOpts,
    isProd,
    sessionStoreAutomaticIndexCreationEnabled
} = require('./config/sessionOpts');
const flash = require('express-flash-message').default;
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const connectDB = require('./server/config/db');
mongoose.set('sanitizeFilter', true);
const geoGuard = require('./server/middlewares/geoGuard');
const usersRoute = require('./server/routes/usersRoute');
const {
    createRepoTransferDecisionBodyMiddleware
} = require('./server/middlewares/repoTransferDecisionBodyParser');
const {
    createRepoTransferApplyBodyMiddleware
} = require('./server/middlewares/repoTransferApplyBodyParser');
const dropdownRoutes = require('./server/routes/dropdownRoutes');
const apiRoutes = require('./server/routes/apiRoutes');
const adminRoutes = require('./server/routes/adminRoutes');
const sessionRoutes = require('./server/routes/sessionRoute');
const efkaRoutes = require('./server/routes/efkaRoutes');
const efkaTekaRoute = require('./server/routes/efkaTekaRoute');
require('./server/config/aws');

const getSessionVars = require('./server/middlewares/session-variables');
const logger = require('./server/utils/logger');
const { isAdminUserRole, isAdminOrSupervisorRole, isUserPrivilegesManagerRole } = require('./server/constants/userRoles');

// ============================================================================
// ✅ TEXT CACHE SYSTEM IMPORTS
// ============================================================================
const textLoader = require('./server/utils/textLoader');
const textCacheManager = require('./server/utils/textCacheManager');
const {
    startPayrollPrecalcScheduler
} = require('./server/services/kinhseis/workFactsSchedulerRunner');
const { startUsageCleanupGuarded } = require('./server/utils/usageCleanupStartupGuard');

const app = express();
app.disable('x-powered-by');
if (employmentReviewPerformance.enabled()) app.use(employmentReviewPerformance.middleware);
app.locals.isUserPrivilegesManagerRole = isUserPrivilegesManagerRole;
app.locals.isAdminOrSupervisorRole = isAdminOrSupervisorRole;
app.locals.isAdminUserRole = isAdminUserRole;

const cdnProxy = require('./server/middlewares/cdnProxy');
app.use(cdnProxy);

const host = process.env.HOST || 'localhost';
const port = Number(process.env.PORT || 5000);

const diarkeia_session = Number(process.env.DIARKEIA_SESSION || 60);
const grace_period = Number(process.env.GRACE_PERIOD || 5);

const secret = process.env.SESSION_SECRET || process.env.SECRET || 'default-secret';
const mongoUrl = process.env.MONGODB_URL;
const EGGRAFES = Number.parseInt(process.env.EGGRAFES ?? '15', 10) || 15;

// Εκκίνηση - καταγραφή ρυθμίσεων
logger.info('========================================');
logger.info('🔧 ENVIRONMENT CONFIG');
logger.info('========================================');
logger.info(`NODE_ENV:          ${node_env}`);
logger.info(`STATIC_BASE:       ${STATIC_BASE}`);
logger.info(`isProd:            ${isProd}`);
logger.info(`CDN_DOMAIN:        ${CDN_DOMAIN}`);
logger.info(`S3_BUCKET:         ${S3_BUCKET}`);
logger.info(`DB autoIndex:      ${automaticDbSchemaOperations.autoIndex === false ? 'disabled' : 'default'}`);
logger.info(`DB autoCreate:     ${automaticDbSchemaOperations.autoCreate === false ? 'disabled' : 'default'}`);
logger.info(`Session TTL index: ${sessionStoreAutomaticIndexCreationEnabled ? 'default' : 'disabled'}`);
if (CLOUDFRONT_DOMAIN) {
    logger.info(`CloudFront:         ${CLOUDFRONT_DOMAIN}`);
}
logger.info('========================================');

if (isProd) app.set('trust proxy', 1);

/* -------------------------------------------------------------------------- */
/*                         Rate limiters & guards                             */
/* -------------------------------------------------------------------------- */

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    skipSuccessfulRequests: true,
    skip: (req) => req.session?.userId != null,
    standardHeaders: true,
    legacyHeaders: false,
    handler: async (req, res) => {
        const retryAfter = req.rateLimit.resetTime
            ? Math.ceil((req.rateLimit.resetTime - Date.now()) / 1000 / 60)
            : 15;

        logger.warn('⚠️ Επιτεύχθηκε όριο login:', {
            ip: req.ip,
            email: req.body.email || 'άγνωστο',
            προσπάθειες: req.rateLimit.current,
            επανάληψηΣε: `${retryAfter}λεπτά`
        });

        if (req.flash) {
            await res.flash(
                'error',
                `Πάρα πολλές αποτυχημένες προσπάθειες σύνδεσης. Δοκιμάστε ξανά σε ${retryAfter} λεπτά.`
            );
        }

        res.status(429).render('login/login', {
            bodyClass: 'home-bg-cdn',
            csrfToken: res.locals.csrfToken || '',
            title: 'Σύνδεση',
            description: 'Σελίδα σύνδεσης'
        });
    }
});

const resetPasswordLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: async (req, res) => {
        logger.warn('⚠️ Επιτεύχθηκε όριο επαναφοράς κωδικού:', {
            ip: req.ip,
            email: req.body.email || 'άγνωστο'
        });

        if (req.flash) {
            await res.flash(
                'error',
                'Πάρα πολλές αιτήσεις επαναφοράς κωδικού. Δοκιμάστε ξανά σε 1 ώρα.'
            );
        }

        res.status(429).redirect('/login');
    }
});

/* -------------------------------------------------------------------------- */
/*                            Αρχικοποίηση Database                           */
/* -------------------------------------------------------------------------- */
connectDB();

/* -------------------------------------------------------------------------- */
/*                         Σειρά βασικών middlewares                          */
/* -------------------------------------------------------------------------- */

app.use(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions/:decisionId/apply',
    ...createRepoTransferApplyBodyMiddleware()
);
app.use(
    '/api/prodhlomena-oraria/review/repo-transfer-decisions',
    ...createRepoTransferDecisionBodyMiddleware()
);
const {
    beginScheduleDownloadDiagnostics,
    sendScheduleDownloadFailure,
    scheduleDownloadRequestError
} = require('./server/utils/erganh/scheduleDownloadDiagnostics');
app.use(beginScheduleDownloadDiagnostics);
app.use(json({ limit: '50mb' }));
app.use(urlencoded({ extended: true, limit: '50mb' }));
app.use(methodOverride('_method'));
app.use(cookieParser());

app.use(
    '/static',
    express.static(path.join(__dirname, 'public'), {
        maxAge: isProd ? '1d' : '0',
        etag: false,
        setHeaders: (res, filepath) => {
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
            res.set('Access-Control-Allow-Headers', 'Content-Type');

            if (!isProd) {
                res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
                res.set('Pragma', 'no-cache');
                res.set('Expires', '0');
            } else if (filepath.endsWith('.html')) {
                res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
                res.set('Pragma', 'no-cache');
                res.set('Expires', '0');
            } else if (filepath.endsWith('.js') || filepath.endsWith('.css')) {
                res.set('Cache-Control', 'public, max-age=86400, immutable');
            } else {
                res.set('Cache-Control', 'public, max-age=604800');
            }
        }
    })
);

// =========================================================================
// LOCAL S3 MOCK - Serve uploaded files in development
// =========================================================================
if (process.env.NODE_ENV === 'development' || process.env.USE_LOCAL_STORAGE === 'true') {
    const uploadsPath = path.join(__dirname, 'uploads/s3-mock');
    app.use('/uploads/s3-mock', express.static(uploadsPath));
    // logger.info('📁 DEV MODE: Serving local S3 mock files from: ' + uploadsPath);
}

const checkFileAuth = (req, res, next) => {
    if (!req.session || !req.session.userId) {
        logger.warn(`Unauthorized file access attempt: ${req.path} from IP ${req.ip}`);
        return res.status(401).send('Unauthorized - Please login');
    }

    // logger.info(`File access: ${req.path} by user ${req.session.userId}`);
    next();
};

try {
    const packageJsonPath = path.join(__dirname, 'package.json');
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    app.locals.appVersion = packageJson.version;
} catch (error) {
    app.locals.appVersion = '1.0.0';
}

app.locals.script = (scriptPath) => {
    const cleanPath = scriptPath.replace(/\.js$/i, '').trim().replace(/\s+/g, '');
    const baseURL = STATIC_BASE.trim().replace(/\s+/g, '');
    let version = app.locals.appVersion || '1.0.0';

    if (!isProd) {
        try {
            version = fs.statSync(path.join(__dirname, 'public', 'js', `${cleanPath}.js`)).mtimeMs;
        } catch {
            // Keep the application version fallback so a missing asset still resolves to a debuggable URL.
        }
    }

    return `${baseURL}/${cleanPath}.js?v=${version}`.replace(/\s+/g, '');
};

app.locals.STATIC_BASE = STATIC_BASE;
app.locals.NODE_ENV = node_env;

app.locals.cdnUrl = (path) => {
    const isDev = node_env !== 'production';
    const base = isDev ? '/cdn-proxy/assets' : 'https://cdn.webpayrollsolutions.com/assets';
    return `${base}/${path}`;
};

/* -------------------------------------------------------------------------- */
/*                              Ρύθμιση Session                               */
/* -------------------------------------------------------------------------- */
if (!mongoUrl) {
    logger.error('MONGODB_URL δεν έχει οριστεί. Χρήση MemoryStore (μόνο dev).');
}

app.use(session(sessionOpts));

// ============================================================================
// ✅ MIDDLEWARE: Track last activity time
// ============================================================================
app.use((req, res, next) => {
    if (req.session && req.session.userId) {
        // ✅ Update last activity timestamp on EVERY request
        req.session.lastActivity = Date.now();
    }
    next();
});

// ============================================================================
// Serve Uploads (Protected) - UPDATED FOR EDGE COMPATIBILITY
// ============================================================================

app.use(
    '/uploads',
    checkFileAuth,
    express.static(path.join(__dirname, 'uploads'), {
        maxAge: 0,
        dotfiles: 'deny',
        index: false,
        setHeaders: (res, filepath) => {
            res.set('X-Content-Type-Options', 'nosniff');
            res.set('X-Frame-Options', 'SAMEORIGIN'); // ✅ ΑΛΛΑΓΗ ΑΠΟ DENY
            res.set('Referrer-Policy', 'no-referrer');
            res.set('Access-Control-Allow-Origin', '*');
            res.set('Cross-Origin-Resource-Policy', 'cross-origin');

            if (filepath.endsWith('.pdf')) {
                res.set('Content-Type', 'application/pdf');
                res.set('Content-Disposition', 'inline');
                res.set(
                    'Content-Security-Policy',
                    "default-src 'none'; style-src 'unsafe-inline'; object-src 'self';" // ✅ ΕΝΗΜΕΡΩΣΗ
                );
            }
        }
    })
);

logger.info(
    `Sessions: ${mongoUrl ? 'MongoStore' : 'MemoryStore'} ενεργοποιημένο (ttl=${diarkeia_session}m, secure=${isProd})`
);

app.use(flash({ sessionKeyName: 'flashMessage' }));
app.use(getSessionVars);

/* -------------------------------------------------------------------------- */
/*                    Session activity & timeout logic                        */
/* -------------------------------------------------------------------------- */

app.use((req, res, next) => {
    const skipPaths = ['/static', '/api', '/login', '/logout', '/remaining-time', '/csrf-token'];
    const shouldSkip = skipPaths.some((path) => req.path.startsWith(path));

    if (!shouldSkip && req.session && req.session.userId) {
        const now = Date.now();
        const lastActivity = req.session.lastActivity || 0;
        const timeSinceLastActivity = now - lastActivity;

        if (timeSinceLastActivity > 5000) {
            req.session.lastActivity = now;
            // logger.info(`🔄 Session activity reset for user ${req.session.userId} on ${req.path}`);
        }
    }

    next();
});

app.get('/remaining-time', (req, res) => {
    const now = Date.now();

    // ═══════════════════════════════════════════════════════════════════════
    // ✅ AUTHENTICATED USER
    // ═══════════════════════════════════════════════════════════════════════
    if (req.session && req.session.userId) {
        const INACTIVITY_TIMEOUT = Number(process.env.INACTIVITY_TIMEOUT || 60) * 60 * 1000;
        const lastActivity = req.session.lastActivity || now;
        const timeSinceLastActivity = now - lastActivity;
        const remaining = Math.max(0, INACTIVITY_TIMEOUT - timeSinceLastActivity);

        return res.json({
            remainingTime: remaining,
            sessionID: req.sessionID,
            userType: 'authenticated',
            lastActivity: lastActivity,
            inactivityTimeout: INACTIVITY_TIMEOUT
        });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // ✅ NO SESSION → Return default anonymous data (DON'T return 401/500)
    // ═══════════════════════════════════════════════════════════════════════
    if (!req.session) {
        const GRACE_PERIOD_MS = Number(process.env.GRACE_PERIOD || grace_period || 5) * 60 * 1000;

        return res.json({
            // ← 200 OK instead of 500
            remainingTime: GRACE_PERIOD_MS,
            userType: 'anonymous',
            gracePeriod: true,
            message: 'No session - using default grace period'
        });
    }

    // ═══════════════════════════════════════════════════════════════════════
    // ✅ ANONYMOUS USER (Grace Period)
    // ═══════════════════════════════════════════════════════════════════════
    if (!req.session.anonymousStartTime) {
        req.session.anonymousStartTime = now;
    }

    const anonymousStart = req.session.anonymousStartTime;
    const anonymousElapsed = now - anonymousStart;
    const GRACE_PERIOD_MS = Number(process.env.GRACE_PERIOD || grace_period || 5) * 60 * 1000;
    const anonymousRemaining = Math.max(0, GRACE_PERIOD_MS - anonymousElapsed);

    // ═══════════════════════════════════════════════════════════════════════
    // ✅ Even if grace period expired, return 200 with remainingTime: 0
    // ═══════════════════════════════════════════════════════════════════════
    return res.json({
        // ← Always 200 OK
        remainingTime: anonymousRemaining,
        userType: 'anonymous',
        gracePeriod: true,
        sessionID: req.sessionID,
        ...(anonymousRemaining <= 0 && {
            expired: true,
            message: 'Παρακαλώ συνδεθείτε για να συνεχίσετε'
        })
    });
});

function isAuthenticated(req, res, next) {
    if (req.session && req.session.userId) {
        return next();
    }

    return res.status(401).json({
        success: false,
        error: 'Not authenticated',
        message: 'Παρακαλώ συνδεθείτε για να συνεχίσετε'
    });
}

app.post('/api/session/refresh', isAuthenticated, async (req, res) => {
    try {
        // ═══════════════════════════════════════════════════════════════════════
        // ✅ GET INACTIVITY TIMEOUT (60 min) - NOT full session (720 min)
        // ═══════════════════════════════════════════════════════════════════════
        const INACTIVITY_TIMEOUT = Number(process.env.INACTIVITY_TIMEOUT || 60) * 60 * 1000; // 60 λεπτά
        const GRACE_PERIOD_MS = Number(process.env.GRACE_PERIOD || grace_period || 5) * 60 * 1000; // 5 λεπτά

        const now = Date.now();
        const lastActivity = req.session.lastActivity || now;
        const timeSinceLastActivity = now - lastActivity;
        const remainingMs = Math.max(0, INACTIVITY_TIMEOUT - timeSinceLastActivity);

        logger.info('[SESSION REFRESH] Request received', {
            userId: req.session.userId,
            timeSinceLastActivity: Math.floor(timeSinceLastActivity / 60000) + ' min',
            remainingMs: Math.floor(remainingMs / 60000) + ' min'
        });

        // ═══════════════════════════════════════════════════════════════════════
        // ✅ CHECK: If remaining time > grace period → ALLOW REFRESH
        // ═══════════════════════════════════════════════════════════════════════
        if (remainingMs > GRACE_PERIOD_MS) {
            // ✅ REFRESH: Update last activity
            req.session.lastActivity = now;

            // ✅ Touch session (triggers rolling update in MongoDB)
            req.session.touch();

            req.session.save((err) => {
                if (err) {
                    logger.error('[SESSION REFRESH] Save error:', err);
                    return res.status(500).json({
                        success: false,
                        refreshed: false,
                        error: 'Session refresh failed'
                    });
                }

                // ✅ Reset to full INACTIVITY_TIMEOUT (60 min)
                const newRemainingMs = INACTIVITY_TIMEOUT;

                logger.info('[SESSION REFRESH] ✅ Session refreshed', {
                    userId: req.session.userId,
                    newRemaining: Math.floor(newRemainingMs / 60000) + ' min'
                });

                return res.json({
                    success: true,
                    refreshed: true,
                    remainingTime: formatTime(newRemainingMs),
                    remainingMs: newRemainingMs, // ✅ 60 λεπτά
                    gracePeriod: false,
                    message: 'Session refreshed successfully'
                });
            });
        } else {
            // ═══════════════════════════════════════════════════════════════════
            // ✅ GRACE PERIOD: Less than 5 min remaining → DON'T REFRESH
            // ═══════════════════════════════════════════════════════════════════
            logger.warn('[SESSION REFRESH] ⚠️ Grace period active - refresh denied', {
                userId: req.session.userId,
                remaining: Math.floor(remainingMs / 60000) + ' min'
            });

            return res.json({
                success: true,
                refreshed: false,
                remainingTime: formatTime(remainingMs),
                remainingMs: remainingMs,
                gracePeriod: true,
                message: 'Grace period active - session NOT refreshed'
            });
        }
    } catch (error) {
        logger.error('[SESSION REFRESH] ❌ Error:', error);
        res.status(500).json({
            success: false,
            refreshed: false,
            error: 'Server error'
        });
    }
});

function formatTime(ms) {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/* -------------------------------------------------------------------------- */
/*                           Security headers                                 */
/* -------------------------------------------------------------------------- */

app.use(helmet());
app.use(helmet.referrerPolicy({ policy: 'no-referrer' }));
app.use(helmet.permittedCrossDomainPolicies({ permittedPolicies: 'none' }));
app.use(helmet.crossOriginResourcePolicy({ policy: 'same-origin' }));

if (isProd) {
    app.use(
        helmet.hsts({
            maxAge: 31536000,
            includeSubDomains: true,
            preload: false
        })
    );
}

app.use((req, res, next) => {
    res.locals.nonce = crypto.randomBytes(18).toString('base64');
    next();
});

const buildCSPDirectives = () => {
    const cdnDomains = [
        `https://${CDN_DOMAIN}`,
        `https://${S3_BUCKET}.s3.amazonaws.com`,
        `https://${S3_BUCKET}.s3.${S3_REGION}.amazonaws.com`
    ];

    if (CLOUDFRONT_DOMAIN) {
        cdnDomains.push(`https://${CLOUDFRONT_DOMAIN}`);
    }

    logger.info(`CSP: Επιτρέπονται scripts από: ${cdnDomains.join(', ')}`);

    const directives = {
        'default-src': ["'self'"],
        'script-src': ["'self'", (req, res) => `'nonce-${res.locals.nonce}'`, ...cdnDomains],
        'style-src-elem': [
            "'self'",
            'https://fonts.googleapis.com',
            "'unsafe-inline'",
            ...cdnDomains
        ],
        'style-src-attr': ["'unsafe-inline'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com', ...cdnDomains],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:', ...cdnDomains],
        'img-src': ["'self'", 'data:', 'blob:', ...cdnDomains],
        'connect-src': [
            "'self'",
            'https://fonts.googleapis.com',
            'https://fonts.gstatic.com',
            ...cdnDomains
        ],
        'worker-src': ["'self'", 'blob:'],
        'object-src': ["'self'", 'blob:', 'data:'],
        'frame-src': ["'self'", 'blob:', 'data:', ...cdnDomains],
        'child-src': ["'self'", 'blob:', 'data:', ...cdnDomains],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"]
    };

    if (isProd) {
        directives['upgrade-insecure-requests'] = [];
    }

    return directives;
};

const cspDirectives = buildCSPDirectives();

app.use(
    helmet.contentSecurityPolicy({
        useDefaults: false,
        directives: cspDirectives
    })
);

/* -------------------------------------------------------------------------- */
/*                    ✅ CSRF Protection (CUSTOM Implementation)              */
/* -------------------------------------------------------------------------- */

const { exposeToken, validateToken: validateSimpleCsrfToken, tokenEndpoint, isCsrfError } =
    require('./server/middlewares/simpleCsrfToken').createSimpleCsrfToken({
        secure: isProd, domain: isProd ? process.env.DOMAIN : undefined, logger });
app.use(exposeToken);

app.use((req, res, next) => {
    const skipPaths = [
        '/health',
        '/api/webhook',
        '/api/session/refresh',
        '/remaining-time',
        '/csrf-token',
        '/api/session-data',
        '/api/efka/teka',
        '/login/userLogin',
        '/register/userRegistration',
        '/login/send-reset-password-email',
        '/login/verify-email',
        '/login/change_password/changepassword',
        '/logout/userLogout',
        '/public/',
        '/css/',
        '/js/',
        '/images/',
        '/uploads/',
        '/static/',
        '/api/usage/heartbeat'
    ];

    if (skipPaths.some((path) => req.path.startsWith(path))) {
        return next();
    }

    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        return next();
    }

    if (!validateSimpleCsrfToken(req)) {
        if (req.scheduleDownloadDiagnostics) {
            req.scheduleDownloadDiagnostics.stage = 'authorization';
            return sendScheduleDownloadFailure(req, res, 403, 'SCHEDULE_CSRF_REJECTED');
        }
        logger.error('❌ CSRF validation FAILED', {
            path: req.path,
            method: req.method,
            cookieTokenPresent: Boolean(req.cookies['psifl.x-csrf-token']),
            requestTokenPresent: Boolean(
                req.body?._csrf ||
                    req.headers['csrf-token'] ||
                    req.headers['x-csrf-token'] ||
                    req.query?._csrf
            )
        });
        return res.status(403).json({
            code: 'CSRF_TOKEN_INVALID',
            error: 'CSRF validation failed',
            message: 'Invalid or missing CSRF token'
        });
    }

    next();
});

app.get('/csrf-token', tokenEndpoint);

app.use(scheduleDownloadRequestError);
app.use(async (err, req, res, next) => {
    if (isCsrfError(err)) {
        logger.warn('CSRF token απορρίφθηκε', {
            method: req.method,
            path: req.path,
            ip: req.ip,
            bodyCsrfPresent: Boolean(req.body?._csrf),
            headerCsrfPresent: Boolean(
                req.headers['csrf-token'] || req.headers['x-csrf-token']
            ),
            error: err.message || 'No error message'
        });

        if (req.flash) {
            await res.flash(
                'error',
                'Η συνεδρία έληξε ή η φόρμα δεν είναι έγκυρη. Δοκιμάστε ξανά.'
            );
        }

        if (req.xhr || req.headers.accept?.includes('application/json')) {
            return res.status(403).json({
                code: 'CSRF_TOKEN_INVALID',
                success: false,
                error: 'CSRF token invalid',
                message: 'Η συνεδρία έληξε. Παρακαλώ ανανεώστε τη σελίδα.'
            });
        }

        const referrer = req.get('Referrer') || req.get('Referer') || '/login';
        const safeRedirect = referrer.startsWith('/') ? referrer : '/login';
        return res.redirect(safeRedirect);
    }
    next(err);
});

/* -------------------------------------------------------------------------- */
/*                              CSS & Version                                 */
/* -------------------------------------------------------------------------- */

const cssVersion = Date.now();
app.locals.cssVersion = cssVersion;

app.locals.css = (path) => {
    const cleanPath = path
        .replace(/\.css$/i, '')
        .trim()
        .replace(/\s+/g, '');

    if (node_env === 'production') {
        return `https://cdn.webpayrollsolutions.com/assets/own/css/${cleanPath}.min.css?v=${cssVersion}`;
    } else {
        return `/static/css/${cleanPath}.css?v=${cssVersion}`;
    }
};

app.locals.nodeEnv = process.env.NODE_ENV || 'development';
app.locals.isProduction = process.env.NODE_ENV === 'production';
app.locals.isDevelopment = process.env.NODE_ENV !== 'production';

logger.info(`✅ Environment: ${app.locals.nodeEnv}`);

/* -------------------------------------------------------------------------- */
/*                             Views / layouts (EJS)                          */
/* -------------------------------------------------------------------------- */
app.set('view engine', 'ejs');
app.use(expressLayout);
app.set('layout', './layouts/main');

app.use((req, res, next) => {
    res.locals.CONFIG = { EGGRAFES };
    next();
});

/* -------------------------------------------------------------------------- */
/*                                    API                                     */
/* -------------------------------------------------------------------------- */
app.get('/api/session-data', (req, res) => {
    res.json({
        sessionEtos: req.session?.yearInUse || null,
        sessionMhnas: req.session?.periodInUse || null,
        sessionTeam: req.session?.userTeam || null,
        sessionCompanyInUse: req.session?.companyInUse || null
    });
});

/* -------------------------------------------------------------------------- */
/*                                   Routes                                   */
/* -------------------------------------------------------------------------- */
app.use(
    '/login',
    isProd ? loginLimiter : (req, res, next) => next(),
    isProd ? geoGuard : (req, res, next) => next()
);

app.use(
    '/reset_password',
    isProd ? resetPasswordLimiter : (req, res, next) => next(),
    isProd ? geoGuard : (req, res, next) => next()
);

app.use('/api/efka/teka', efkaTekaRoute); // ✅ 1ο — πιο συγκεκριμένο
app.use('/api', efkaRoutes); // ✅ 2ο
app.use('/api', apiRoutes);
app.use('/api/dropdown', dropdownRoutes);
app.use('/', usersRoute);
app.use('/api/admin', adminRoutes);
app.use('/', sessionRoutes);

/* -------------------------------------------------------------------------- */
/*                              Διαχείριση σφαλμάτων                          */
/* -------------------------------------------------------------------------- */

app.use((req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(404).render('404', {
        title: 'Σελίδα δεν βρέθηκε',
        description: '404 - Page not found',
        bodyClass: 'custom-background',
        NODE_ENV: process.env.NODE_ENV,
        nonce: res.locals.nonce
    });
});

// ============================================================================
// ✅ TEXT CACHE SYSTEM INITIALIZATION
// ============================================================================
async function initializeTextCacheSystem() {
    try {
        logger.info('\n' + '='.repeat(70));
        logger.info('🚀 INITIALIZING TEXT CACHE SYSTEM');
        logger.info('='.repeat(70) + '\n');

        // STEP 1: Load Eidikes Kathgories από MongoDB
        logger.info('📚 STEP 1/2: Loading Eidikes Kathgories from MongoDB...\n');

        await textLoader.initializeConditionsMap();

        const categoryMap = textLoader.getCategoryCodeMap();
        const categoryCount = Object.keys(categoryMap).length;

        if (categoryCount === 0) {
            throw new Error('No valid categories loaded from MongoDB!');
        }

        logger.info(`\n✅ STEP 1/2 COMPLETE: ${categoryCount} categories loaded\n`);

        // STEP 2: Initialize Text Cache Manager
        logger.info('☁️  STEP 2/2: Syncing templates from S3 and loading to RAM...\n');

        await textCacheManager.initialize();

        const cacheStats = textCacheManager.getStats();

        if (cacheStats.totalFiles === 0) {
            logger.warn('⚠️  WARNING: No template files found in S3 cache!');
            logger.warn('⚠️  Make sure you have uploaded txt files to S3.');
        } else {
            logger.info(
                `\n✅ STEP 2/2 COMPLETE: ${cacheStats.totalFiles} templates loaded to RAM\n`
            );
        }

        logger.info('='.repeat(70));
        logger.info('✅ TEXT CACHE SYSTEM INITIALIZED SUCCESSFULLY');
        logger.info('='.repeat(70));
        logger.info(`📊 Categories: ${categoryCount}`);
        logger.info(`📊 Templates:  ${cacheStats.totalFiles}`);
        logger.info(`📊 Memory:     ${cacheStats.memory?.cacheSizeMB || 'N/A'} MB`);
        logger.info(`📊 Teams:      ${Object.keys(cacheStats.teams || {}).join(', ') || 'None'}`);
        logger.info('='.repeat(70) + '\n');
    } catch (error) {
        logger.error('\n' + '='.repeat(70));
        logger.error('❌ FATAL ERROR: Text Cache System initialization failed!');
        logger.error('='.repeat(70));
        logger.error('Error:', error.message);
        logger.error('Stack:', error.stack);
        logger.error('='.repeat(70) + '\n');

        logger.error('❌ Application cannot start without text cache system.');
        process.exit(1);
    }
}

async function startServer() {
    try {
        // Wait for MongoDB
        if (mongoose.connection.readyState !== 1) {
            logger.info('⏳ Waiting for MongoDB connection...');
            await new Promise((resolve) => {
                mongoose.connection.once('open', resolve);
            });
        }

        // ✅ Initialize Text Cache System
        await initializeTextCacheSystem();

        // ============================================================================
        // ✅ CREATE HTTP SERVER (Required for Socket.io)
        // ============================================================================
        const http = require('http');
        const server = http.createServer(app);

        // ============================================================================
        // ✅ INITIALIZE SOCKET.IO
        // ============================================================================
        const { initializeSocket } = require('./server/socket');
        initializeSocket(server);

        // ✅ Usage Cleanup Job -- τρέχει κάθε 5 λεπτά
        const { cleanupOrphanedSessions } = require('./server/utils/usageCleanup');

        app.locals.usageCleanup = startUsageCleanupGuarded({
            cleanup: cleanupOrphanedSessions
        });

        app.locals.payrollPrecalcScheduler = startPayrollPrecalcScheduler();

        // ============================================================================
        // ✅ START SERVER (changed from app.listen to server.listen)
        // ============================================================================
        server.listen(port, process.env.HOST || '0.0.0.0', () => {
            require('./server/services/ergazomenoi/employeeHistoryLegacyFenceActivation').initialize({ server });
            require('./server/services/ergazomenoi/employeeHistorySettlementNormalActivation')
                .initializeEmployeeHistorySettlementNormal({ server });
            require('./server/services/ergazomenoi/employeeHistorySettlementDevActivation')
                .initializeEmployeeHistorySettlementDev({ server, appRoot: __dirname });
            require('./server/services/ergazomenoi/employeeHistorySettlementIsolatedTestPolicy')
                .initialize({server,appRoot:__dirname}).catch(() => {
                    logger.warn('Η δοκιμαστική προεπισκόπηση Ιστορικού δεν ενεργοποιήθηκε επειδή δεν επιβεβαιώθηκε η απομόνωση ή το συνθετικό σενάριο. Δεν αποθηκεύτηκε καμία αλλαγή.\n1. Ελέγξτε την εισαγωγή του συνθετικού σεναρίου.\n2. Επαναλάβετε μόνο την ελεγχόμενη εκκίνηση TEST.\nΚωδικός αναφοράς: TEST-ΙΣΤ-01.');
                });
            logger.info('\n' + '='.repeat(70));
            logger.info(`🚀 SERVER STARTED SUCCESSFULLY`);
            logger.info('='.repeat(70));
            logger.info(`📍 HTTP URL: http://${host}:${port}`);
            logger.info(`📍 Socket.io URL: ws://${host}:${port}/socket.io/`);
            logger.info(`🌍 Environment: ${node_env}`);
            if (node_env === 'development')
                logger.info(`Ελεγχόμενη εφαρμογή εγκεκριμένων μεταφορών ΡΕΠΟ: ${approvedRepoTransferReassessmentEnabled() ? 'ενεργή' : 'ανενεργή'}`);
            if (localDev5000) {
                const review = require('./server/controllers/ergazomenoi/erganhController');
                logger.info(`DEV 5000 PID ${process.pid} · Στάδιο 3: μαζική αποθήκευση=${review.bulkRestBackendValidated}, διόρθωση=${review.stage3CorrectionBackendValidated}, επαναφορά=${review.stage3RestoreForDecisionBackendValidated} · καθαρισμός συνεδριών=${app.locals.usageCleanup.enabled}`);
            }
            logger.info(`🔌 Socket.io: ENABLED`);
            logger.info('='.repeat(70) + '\n');
        });
    } catch (error) {
        logger.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

// ============================================================================
// Graceful Shutdown
// ============================================================================
async function gracefulShutdown(signal) {
    logger.info(`\n⚠️  Received ${signal}, starting graceful shutdown...`);

    try {
        textCacheManager.stopAutoRefresh();
        logger.info('✅ Text cache auto-refresh stopped');

        await mongoose.connection.close();
        await employmentReviewPerformance.flush();
        logger.info('✅ MongoDB connection closed');

        logger.info('✅ Graceful shutdown complete');
        process.exit(0);
    } catch (error) {
        logger.error('❌ Error during graceful shutdown:', error);
        process.exit(1);
    }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ============================================================================
// Start Application
// ============================================================================
startServer();
