'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname, 'elegxosApasxolhseonPeriodoy.js'), 'utf8');
const start = source.indexOf('function renderStage3RepoUndoActions(');
const end = source.indexOf('async function sendStage3RepoUndo(', start);

function render({ mode = 'HISTORICAL_RECONSTRUCTION_STALE', permission = '1', canUndo = false } = {}) {
    const node = () => ({ children: [], listeners: {}, append(child) { this.children.push(child); },
        setAttribute() {}, addEventListener(name, callback) { this.listeners[name] = callback; } });
    const container = node();
    let previews = 0;
    const context = {
        currentEmploymentPeriodControl: { effective_mode: mode },
        canRecordCanonicalEmploymentDecision: () => canUndo,
        document: { createElement: node, getElementById: () => ({ value: permission }) },
        stage1PayloadsForDisplay: () => [],
        currentCanonicalLifecyclePayloads: [{ scope: { employee_id: 'synthetic',
            week_start: '2026-09-28', week_end: '2026-10-04',
            period_start: '2026-10-01', period_end: '2026-10-31' },
        repo_undo_candidate_ids: ['day'], repo_undo_items: [
            { _id: 'day', kodikos: '0002', hmeromhnia: '2026-09-29' }] }],
        weeklyHrStage1Key: scope => scope.employee_id + scope.week_start,
        stage1DateKey: value => value, formatStage1DateKey: value => value,
        sendStage3RepoUndo: () => { previews++; throw new Error('Unexpected preview'); }
    };
    vm.createContext(context);
    vm.runInContext(source.slice(start, end), context);
    context.renderStage3RepoUndoActions(container);
    return { container, previews: () => previews };
}

test('previous-month undo stays visible after invalidation, with the write guard intact', async () => {
    const result = render();
    const [button, notice] = result.container.children[0].children;
    assert.match(button.textContent, /2026-09-29.*Αναίρεση χαρακτηρισμού ΡΕΠΟ/);
    assert.equal(button.disabled, true);
    assert.match(notice.textContent, /1\..*2\..*REPO-UNDO-PERIOD-STALE/);
    await button.listeners.click();
    assert.equal(result.previews(), 0);
});

test('writable undo remains enabled without an automatic preview', () => {
    const result = render({ mode: 'HISTORICAL_RECONSTRUCTED', canUndo: true });
    assert.equal(result.container.children[0].children[0].disabled, false);
    assert.equal(result.previews(), 0);
});

test('the stale presentation does not grant privileges or expose locked actions', () => {
    assert.equal(render({ permission: '0' }).container.children.length, 0);
    assert.equal(render({ mode: 'LOCKED' }).container.children.length, 0);
    assert.equal(render({ mode: 'FINALIZED' }).container.children.length, 0);
});
