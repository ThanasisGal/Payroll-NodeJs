const { MongoStore } = require('connect-mongo');
const performanceDiagnostics = require('../server/utils/employmentReviewPerformance');
const {
    automaticDbSchemaOperationsEnabled,
    buildSessionStoreOptions
} = require('../server/config/automaticDbSchemaOperations');

const isProd = process.env.NODE_ENV === 'production';
const diarkeia_session = Number(process.env.DIARKEIA_SESSION || 60);
const secret = process.env.SESSION_SECRET || process.env.SECRET || "default-secret";
const mongoUrl = process.env.MONGODB_URL;
const sessionStoreAutomaticIndexCreationEnabled = automaticDbSchemaOperationsEnabled();

const sessionOpts = {
    secret: process.env.SESSION_SECRET || process.env.SECRET || "default-secret",
    resave: false,
    saveUninitialized: false,
    store: mongoUrl
        ? MongoStore.create(buildSessionStoreOptions({
                mongoUrl,
                ...(performanceDiagnostics.enabled() ? { mongoOptions: performanceDiagnostics.mongoOptions() } : {}),
                ttl: 60 * diarkeia_session,
                autoRemove: 'native',
                touchAfter: 60 * 10,
            }))
        : undefined,
    cookie: {
        maxAge  : 1000 * 60 * diarkeia_session,
        httpOnly: true,
        secure  : isProd,
        sameSite: isProd ? 'lax' : 'lax',
        path    : '/',
        // ✅ NO domain - let browser set it automatically
    },
    rolling: true,
    proxy: isProd,  // ✅ CRITICAL: Trust proxy for HTTPS
    unset: 'destroy',  // ✅ Clear session on logout
};

if (performanceDiagnostics.enabled() && sessionOpts.store?.clientP) {
    sessionOpts.store.clientP.then(client => performanceDiagnostics.attachMongoClient(client, 'session'))
        .catch(() => { /* Preserve the store's existing error handling. */ });
}

module.exports = { sessionOpts, isProd, sessionStoreAutomaticIndexCreationEnabled };
