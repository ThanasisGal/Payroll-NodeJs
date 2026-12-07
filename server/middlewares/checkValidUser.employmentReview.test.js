'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const checkAuth = require('./checkValidUser');
function response() {
    return { statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }, redirect(url) { this.redirected = url; return this; } };
}
for (const session of [undefined, {}, { unrelated: true }]) test('unauthenticated save is rejected before the handler, with JSON and no login redirect', async () => {
    const res = response(); let reached = false;
    await checkAuth({ path: '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-classify-days', session }, res, () => { reached = true; });
    assert.equal(reached, false); assert.equal(res.statusCode, 401); assert.equal(res.redirected, undefined);
    assert.equal(res.body.changes_saved, false); assert.equal(res.body.authentication_required, true);
    assert.equal(JSON.parse(JSON.stringify(res.body)).code, 'EMPLOYMENT_REVIEW_AUTHENTICATION_REQUIRED');
    assert.match(res.body.message, /1\..*2\..*3\./);
});
test('authenticated save still reaches the original authorization and business handlers', async () => {
    let next = 0; const res = response();
    await checkAuth({ path: '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1/bulk-classify-days', session: { userId: 'synthetic' } }, res, () => next++);
    assert.equal(next, 1); assert.equal(res.body, undefined);
});
test('navigation keeps its login redirect; review GET and mounted URL fallback use JSON', async () => {
    const page = response(); await checkAuth({ path: '/mainapp' }, page, () => assert.fail()); assert.equal(page.redirected, '/login');
    for (const req of [{ path: '/api/prodhlomena-oraria/review' }, { originalUrl: '/api/prodhlomena-oraria/review/weekly-hr-workflow/stage1?x=1' }]) {
        const res = response(); await checkAuth(req, res, () => assert.fail()); assert.equal(res.statusCode, 401);
    }
});
