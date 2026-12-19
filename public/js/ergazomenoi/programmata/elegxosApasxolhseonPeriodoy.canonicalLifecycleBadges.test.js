'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const frontend = fs.readFileSync(path.join(__dirname,
    'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const controller = fs.readFileSync(path.join(__dirname,
    '../../../../server/controllers/ergazomenoi/erganhController.js'), 'utf8');

assert.match(controller,
    /canonicalLifecycleProjections[\s\S]*?__lifecycleByWeek[\s\S]*?lifecycle_projection: lifecycleProjection/);
assert.match(controller,
    /return res\.json\(\{[\s\S]*?canonicalLifecycleProjections[\s\S]*?boundaryContextPreflight/);

const loadStart = frontend.indexOf('async function loadResults(');
const loadEnd = frontend.indexOf('function pairNo(', loadStart);
assert.notEqual(loadStart, -1, 'loadResults start boundary must exist');
assert.notEqual(loadEnd, -1, 'loadResults end boundary must exist');
assert.ok(loadEnd > loadStart, 'loadResults end boundary must follow its start boundary');
const loadSource = frontend.slice(loadStart, loadEnd);
assert.ok(loadSource.indexOf('payload.canonicalLifecycleProjections') >= 0);
const lazyLoadStart = loadSource.indexOf('prepareWeeklyHrStage1LazyLoad(workingRows');
assert.ok(lazyLoadStart > loadSource.indexOf('payload.canonicalLifecycleProjections'));
assert.doesNotMatch(loadSource, /await renderWeeklyHrStage1\(rows/);

const updateStart = frontend.indexOf('function updateEmploymentReviewWorkflowPresentation()');
const updateEnd = frontend.indexOf('function renderWeeklyHrStage1BulkToolbar()', updateStart);
const updateSource = frontend.slice(updateStart, updateEnd);
assert.match(updateSource, /const merged = new Map\(currentCanonicalLifecyclePayloads\.map/);
assert.match(updateSource, /weeklyHrStage1Payloads\.forEach\([\s\S]*if \(payload\.lifecycle_projection\) merged\.set/);
assert.match(updateSource, /const allPayloads = \[\.\.\.merged\.values\(\)\]\.sort\(compareWeeklyHrStage1Payloads\)/);
assert.doesNotMatch(updateSource, /previousLifecycle|weeklyHrStage1Payloads\.values/);

const refreshStart = frontend.indexOf('async function refreshWeeklyHrStage1Scope(scope)');
const refreshEnd = frontend.indexOf('async function renderWeeklyHrStage1(', refreshStart);
const refreshSource = frontend.slice(refreshStart, refreshEnd);
assert.match(refreshSource, /await loadResults\(\)/);
assert.match(refreshSource, /await loadPreparedWeeklyHrStage1\(\)/);
assert.doesNotMatch(frontend, /replaceCanonicalLifecyclePayload\(/);

const reconstructionStart = frontend.indexOf('async function runHistoricalReconstruction()');
const reconstructionEnd = frontend.indexOf('function currentCorrectiveBranch()',
    reconstructionStart);
assert.match(frontend.slice(reconstructionStart, reconstructionEnd), /await loadResults\(\)/);

console.log('canonical persisted lifecycle badge source contracts: PASS');
