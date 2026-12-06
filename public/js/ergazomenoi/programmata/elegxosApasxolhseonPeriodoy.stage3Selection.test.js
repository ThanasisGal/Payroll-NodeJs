'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'elegxosApasxolhseonPeriodoy.js'),'utf8');
const functions = source.slice(source.indexOf('function isWeeklyHrStage3BulkEligible('),
    source.indexOf('async function previewCrossPeriodRestDay('));
const click = source.slice(source.indexOf("    if (event.target.closest('.weekly-hr-stage3-select-visible'))"),
    source.indexOf("    if (event.target.closest('.weekly-hr-stage3-bulk-preview'))"));
const change = source.slice(source.indexOf("    const stage3BulkCheckbox = event.target.closest('.weekly-hr-stage3-bulk-select');"),
    source.indexOf("    if (event.target.closest('#weeklyHrStage3BulkClassification'))"));

test('visible selection counts eligible rows, excludes protected rows, and clears exactly', () => {
    const item = id => ({row_id:id,employee_id:'employee',date:'2026-10-01',
        week_start:'2026-09-28',week_end:'2026-10-04',allowed_classifications:['LEAVE']});
    const items = [item('a'),item('b'),{...item('protected'),current_period_writable:false},
        {...item('cross-period'),cross_period_rest:true,allowed_classifications:[],presentation_facts:{context_only:true}}];
    const boxes = items.map(entry => ({dataset:{rowId:entry.row_id},checked:false,closest:()=>false}));
    const c = {weeklyHrStage3BulkSelected:new Set(),weeklyHrStage3BulkClassification:'',
        weeklyHrStage3BulkLeaveCategory:'',weeklyHrStage3BulkSubmitting:false,
        weeklyHrStage3FrozenApplyCommand:null,weeklyHrStage3BulkRetryPending:false,
        currentEmploymentReviewLifecyclePresentation:{stages:{STAGE3:{pending_items:items}}},
        escapeHtml:String,stage1LeaveCategoryOptions:()=>'',
        document:{querySelectorAll:()=>boxes}};
    vm.createContext(c);
    vm.runInContext(functions + '\nupdateWeeklyHrStage3BulkToolbar = () => {};\n' +
        'function click(event){'+click+'}\nfunction change(event){'+change+'}',c);
    const event = selector => ({target:{closest:query=>query===selector}});
    c.click(event('.weekly-hr-stage3-select-visible'));
    assert.deepEqual([...c.weeklyHrStage3BulkSelected],['a','b']);
    assert.ok(boxes.slice(2).every(box=>!box.checked));
    assert.equal(c.weeklyHrStage3BulkSelectedItems().length,2);
    c.change({target:{closest:()=>({dataset:{rowId:'b'},checked:false,disabled:false})}});
    assert.deepEqual([...c.weeklyHrStage3BulkSelected],['a']);
    c.click(event('.weekly-hr-stage3-clear-selection'));
    assert.equal(c.weeklyHrStage3BulkSelectedItems().length,0);
    assert.ok(boxes.every(box=>!box.checked));
    c.change({target:{closest:()=>({dataset:{rowId:'a'},checked:true,disabled:false})}});
    assert.equal(c.weeklyHrStage3BulkSelectedItems().length,1);
    c.currentEmploymentReviewLifecyclePresentation.stages.STAGE3.pending_items=[];
    assert.match(c.renderWeeklyHrStage3BulkToolbar(),/weekly-hr-stage3-select-visible" disabled/);
});
