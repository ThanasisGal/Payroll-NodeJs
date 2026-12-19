const assert = require('assert');
const fs = require('fs');
const { REPO_TRANSFER_APPLY_BODY_LIMIT, validateRepoTransferApplyBody, handleRepoTransferApplyBodyParserError } = require('./repoTransferApplyBodyParser');

function invoke(body, contentType = 'application/json') {
    let result = null; let nextCalled = false;
    const req = { body, is: (type) => type === contentType ? type : false };
    const res = { status(code) { result = { code }; return this; }, json(payload) { result.payload = payload; return result; } };
    validateRepoTransferApplyBody(req, res, () => { nextCalled = true; });
    return { result, nextCalled };
}
assert.strictEqual(REPO_TRANSFER_APPLY_BODY_LIMIT, '32kb');
assert.strictEqual(invoke({ request_id: 'request-123' }).nextCalled, true);
for (const body of [[], 'x', 1, { request_id: 'x', decision_id: 'abc' }, { other: 'x' }, { '$set': 'x' }, { 'a.b': 'x' }, { request_id: {} }, { request_id: [] }]) assert.strictEqual(invoke(body).result.code, 400);
assert.strictEqual(invoke({ request_id: 'x' }, 'text/plain').result.code, 415);
const workflowEnv = ['NODE_ENV', 'ALLOW_REPO_TRANSFER_APPLY', 'PAYROLL_CROSS_PERIOD_REST_ENABLED'];
const originalEnv = workflowEnv.map(key => process.env[key]);
const preview = { request_id: 'request-123', rest_workflow: true, commit: false };
const commit = { ...preview, commit: true, approval: 'signed-approval', reason: 'Reason', confirmed: true };
try {
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_REPO_TRANSFER_APPLY = 'true';
    delete process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED;
    assert.strictEqual(invoke(preview).nextCalled, true);
    assert.strictEqual(invoke(commit).nextCalled, true);
    assert.strictEqual(invoke({ ...commit, confirmed: false }).result.code, 400);
    process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED = 'false';
    assert.strictEqual(invoke(preview).result.code, 400);
    process.env.PAYROLL_CROSS_PERIOD_REST_ENABLED = 'true';
    process.env.ALLOW_REPO_TRANSFER_APPLY = 'false';
    assert.strictEqual(invoke(preview).result.code, 400);
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_REPO_TRANSFER_APPLY = 'true';
    assert.strictEqual(invoke(preview).result.code, 400);
} finally {
    workflowEnv.forEach((key, index) => {
        if (originalEnv[index] === undefined) delete process.env[key];
        else process.env[key] = originalEnv[index];
    });
}
let parserResult; handleRepoTransferApplyBodyParserError({ type: 'entity.too.large' }, {}, { status(code) { parserResult = { code }; return this; }, json(value) { parserResult.value = value; } }, () => {});
assert.strictEqual(parserResult.code, 413);
const syntax = new SyntaxError('bad'); syntax.status = 400;
handleRepoTransferApplyBodyParserError(syntax, {}, { status(code) { parserResult = { code }; return this; }, json(value) { parserResult.value = value; } }, () => {});
assert.strictEqual(parserResult.code, 400);
const source = fs.readFileSync(__filename.replace(/\.test\.js$/, '.js'), 'utf8');
assert.ok(source.includes("limit: REPO_TRANSFER_APPLY_BODY_LIMIT"));
assert.ok(!source.includes('syncIndexes') && !source.includes('createIndexes'));
console.log('PASS repo-transfer apply dedicated body parser');
