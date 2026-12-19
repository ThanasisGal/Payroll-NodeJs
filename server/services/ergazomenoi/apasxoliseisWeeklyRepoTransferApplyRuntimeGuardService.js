function getWeeklyRepoTransferApplyRuntimeState(env = process.env) {
    const generallyEnabled = env.ALLOW_REPO_TRANSFER_APPLY === 'true';
    const production = env.NODE_ENV === 'production';
    const productionEnabled = env.ALLOW_PRODUCTION_REPO_TRANSFER_APPLY === 'true';
    const enabled = generallyEnabled && (!production || productionEnabled);
    return Object.freeze({ enabled, code: enabled ? null : 'APPLY_RUNTIME_DISABLED' });
}

function approvedRepoTransferReassessmentEnabled(env = process.env) {
    const setting = env.PAYROLL_CROSS_PERIOD_REST_ENABLED;
    return env.NODE_ENV === 'development' &&
        (setting === undefined || setting === 'true') &&
        getWeeklyRepoTransferApplyRuntimeState(env).enabled;
}

module.exports = { getWeeklyRepoTransferApplyRuntimeState, approvedRepoTransferReassessmentEnabled };
