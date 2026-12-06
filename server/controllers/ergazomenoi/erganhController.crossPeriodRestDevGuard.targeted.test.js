'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const acorn = require('acorn');
const source = fs.readFileSync(require.resolve('./erganhController'), 'utf8');
const classNode = acorn.parse(source, { ecmaVersion: 'latest' }).body.find(node =>
    node.type === 'ClassDeclaration' && node.id.name === 'erganhController');
const expression = name => {
    const field = classNode.body.body.find(node => node.key?.name === name);
    return source.slice(field.value.start, field.value.end);
};

test('the new cross-period endpoint rejects missing workflow/disabled flags/production before any access and permits enabled DEV', async () => {
    for (const env of [{ NODE_ENV: 'production', PAYROLL_CROSS_PERIOD_REST_ENABLED: 'true' },
        { NODE_ENV: 'production', PAYROLL_CROSS_PERIOD_REST_ENABLED: 'false' },
        { NODE_ENV: 'development', PAYROLL_CROSS_PERIOD_REST_ENABLED: 'false' },
        { NODE_ENV: 'development' },
        { NODE_ENV: 'development', PAYROLL_CROSS_PERIOD_REST_ENABLED: 'true' }]) {
        for (const workflow of [undefined, false, true]) {
            for (const commit of [false, true]) {
                let accessed = 0, delegated = 0;
                const readBoundary = () => { accessed += 1; throw new Error('SYNTHETIC_READ_BOUNDARY'); };
                const controller = vm.runInNewContext(`const erganhController = {
                    crossPeriodRestEnabled: ${expression('crossPeriodRestEnabled')},
                    runCrossPeriodRestWorkflow: async () => { delegated(); return 'DEV_ALLOWED'; },
                    resolveCrossPeriodRestDay: ${expression('resolveCrossPeriodRestDay')}
                }; erganhController;`, {
                    process: { env }, delegated: () => { delegated += 1; },
                    assertWeeklyHrWorkflowIndexesReady: readBoundary,
                    getWeeklyHrWorkflowIndexState: readBoundary
                });
                const body = { commit, ...(workflow === undefined ? {} : { rest_workflow: workflow }) };
                const res = { statusCode: 200, status(code) { this.statusCode = code; return this; },
                    json(value) { this.body = value; return this; } };
                const result = await controller.resolveCrossPeriodRestDay({ body }, res);
                const allowed = env.NODE_ENV === 'development' && env.PAYROLL_CROSS_PERIOD_REST_ENABLED === 'true';
                if (!allowed) {
                    assert.equal(res.statusCode, 409);
                    assert.equal(res.body.code, 'REST_WORKFLOW_DISABLED');
                    assert.match(res.body.message, /Δεν αποθηκεύτηκε καμία αλλαγή/);
                    assert.equal(accessed + delegated, 0);
                } else if (workflow === true) {
                    assert.equal(result, 'DEV_ALLOWED'); assert.equal(delegated, 1); assert.equal(accessed, 0);
                } else {
                    assert.equal(accessed, 1); assert.equal(delegated, 0);
                    assert.equal(res.body.code, 'CROSS_PERIOD_REST_FAILED');
                }
            }
        }
    }
});
