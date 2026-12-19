const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const decisionService = read('services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionService.js');
const reconstructionService = read('services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionReconstructionService.js');
const batchService = read('services/ergazomenoi/apasxoliseisWeeklyRepoTransferDecisionBatchService.js');
const routes = read('routes/usersRoute.js');
const frontend = fs.readFileSync(path.resolve(root, '../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'), 'utf8');

[
    decisionService,
    reconstructionService,
    batchService
].forEach((source) => {
    assert.ok(!source.includes('apasxoliseisPolicyPreview' + 'Apply'));
    assert.ok(!/\.updateOne\s*\(|\.updateMany\s*\(|\.findOneAndUpdate\s*\(|\.bulkWrite\s*\(|\.save\s*\(/.test(source));
});
assert.ok(routes.includes("'/api/prodhlomena-oraria/review/repo-transfer-decisions'"));
assert.ok(routes.includes("'/api/prodhlomena-oraria/review/repo-transfer-decisions/current'"));
const submitSource = frontend.slice(frontend.indexOf('async function submitRepoTransferDecision('),
    frontend.indexOf('function crossPeriodRestWorkflowEnabled('));
assert.strictEqual((submitSource.match(/\bfetchEmploymentReviewWrite\s*\(/g) || []).length, 1);
assert.match(submitSource, /fetchEmploymentReviewWrite\('\/api\/prodhlomena-oraria\/review\/repo-transfer-decisions',\s*\{\s*method:\s*'POST'/);
assert.match(submitSource, /'CSRF-Token':\s*token/);
assert.doesNotMatch(submitSource, /\bfetch\s*\(/);
const writeSource = frontend.slice(frontend.indexOf('async function fetchEmploymentReviewWrite('),
    frontend.indexOf('const employmentPeriodModeLabels'));
assert.match(writeSource, /if\s*\(employmentReviewSearchLoading\s*\|\|\s*!employmentReviewResultsMatchFilters\(\)\s*\|\|\s*filters\s*!==\s*loadedEmploymentReviewFilters\)\s*\{\s*throw[\s\S]*?return fetch\(url, options\)/);
assert.ok(frontend.includes('/api/prodhlomena-oraria/review/repo-transfer-decisions/current?'));
const refreshSource = frontend.slice(
    frontend.indexOf('async function refreshRepoTransferDecisions'),
    frontend.indexOf('async function submitRepoTransferDecision')
);
const fetchSource = frontend.slice(frontend.indexOf('async function fetchRepoTransferDecisionRecords'),
    frontend.indexOf('async function refreshRepoTransferDecisions'));
assert.strictEqual((fetchSource.match(/\bfetch\s*\(/g) || []).length, 1);
assert.strictEqual((refreshSource.match(/await fetchRepoTransferDecisionRecords\(params\)/g) || []).length, 1);
assert.ok(refreshSource.includes('recordsPromise ? await recordsPromise'));
assert.ok(!refreshSource.includes('fetch('));
assert.ok(!refreshSource.includes('for (const group'));
assert.ok(frontend.includes('APPROVE_PROPOSAL'));
assert.ok(frontend.includes('REJECT_PROPOSAL'));
assert.ok(frontend.includes('NEEDS_MORE_REVIEW'));
assert.ok(!/atomic-repo-transfer-decision-btn[^>]+on(?:click|submit|change)=/i.test(frontend));
assert.ok(frontend.includes("addEventListener('click'"));
console.log('weekly repo transfer decision safety contract tests passed');
