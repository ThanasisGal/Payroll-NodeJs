'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const acorn = require('acorn');
const { chromium } = require('playwright');
const reviewFile = 'public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js';
const employeeFile = 'public/js/ergazomenoi/genika/putFieldValues.js';
const sizes = [[1920,1080],[1680,1050],[1600,900],[1440,900],[1280,1024],[1280,800],[1280,720],[800,600],[390,600]];

function extract(file, names) {
    const source = fs.readFileSync(file, 'utf8');
    const wanted = new Set(names);
    return acorn.parse(source, { ecmaVersion: 'latest' }).body
        .filter(node => wanted.has(node.id?.name) || node.declarations?.some(decl => wanted.has(decl.id.name)))
        .map(node => source.slice(node.start, node.end)).join('\n');
}
async function setup(t) {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ timezoneId: 'Europe/Athens' });
    await page.route('**/*', route => route.abort());
    await page.setContent(`<!doctype html><html lang="el"><body><aside hidden style="position:fixed;width:210px;height:100dvh">Μενού</aside>
        <main><input id="apo_hmeromhnia" type="date" value="2026-10-25"><input id="eos_hmeromhnia" type="date" value="2026-10-27">
        <input id="ypokatasthma_stathera_advanced" value="0000">
        <select id="reviewEmployee"><option value="">Όλοι</option><option value="0002">0002 — Δεύτερη Επιλογή</option></select>
        <div id="employeeApprovedHistoryAtomicBaseline" hidden></div></main></body></html>`);
    for (const path of ['public/css/bootstrap.min.css', 'public/css/main.css']) await page.addStyleTag({ path });
    await page.addScriptTag({ path: 'node_modules/sweetalert2/dist/sweetalert2.all.min.js' });
    await page.addScriptTag({ path: 'public/js/ergazomenoi/programmata/employmentReviewNumbers.js' });
    return page;
}
async function viewport(page, width, height, open) {
    await page.setViewportSize({ width, height });
    await page.evaluate(open => {
        document.querySelector('aside').hidden = !open;
        document.querySelector('main').style.marginLeft = open ? '210px' : '0';
    }, open);
}
async function assertFits(page) {
    const rects = await page.locator('.swal2-popup').evaluate(popup => {
        document.getAnimations().forEach(animation => animation.finish());
        const box = element => element.getBoundingClientRect().toJSON();
        const body = popup.querySelector('.swal2-html-container');
        return { popup: box(popup), actions: box(popup.querySelector('.swal2-actions')), width: innerWidth, height: innerHeight,
            overflow: body.scrollWidth - body.clientWidth };
    });
    const { popup, actions, width, height, overflow } = rects;
    assert.ok(popup.left >= -1 && popup.right <= width + 1 && popup.top >= -1 && popup.bottom <= height + 1 &&
        actions.bottom <= height + 1 && overflow <= 2, JSON.stringify(rects));
}

test('corrective dialogs fit nine viewports, preserve typed reasons, and use only already-loaded people and dates', { timeout: 60000 }, async t => {
    const page = await setup(t);
    await page.addScriptTag({ content: `let currentEmploymentPeriodControl = { corrective_case: { case_id:'case' },
        final_submission_summary:{period_start:'2026-10-01',period_end:'2026-10-31'} };
        let currentReviewRowsScope='0000|2026-10-25|2026-10-27', currentReviewRows=[{kodikos:'0003',eponymo:'ΤΡΙΤΗ',onoma:'ΕΠΙΛΟΓΗ'}];
        const csrfToken='synthetic'; let calls=[]; let controlRefreshes=0;
        const currentCorrectiveBranch=()=> '0000', loadEmploymentPeriodControl=async()=>{controlRefreshes++};
        const getActiveEmploymentReviewScope=()=>({ypokatasthma:'0000'});
        window.fetch=async (url,options)=>{calls.push({url,body:JSON.parse(options.body)});
          return {ok:true,json:async()=>url.endsWith('/open')?{success:true}: {success:true,result_status:'PARTIAL',can_approve:false,before:[],after:[],delta:{totals:{}}}}};
        ${extract(reviewFile, ['employmentReviewSwalCommonClasses','mergeEmploymentReviewSwalClasses','employmentReviewSwal','escapeHtml',
        'correctiveFormContext','calculateCorrectivePayroll','runEmploymentPeriodLifecycleAction','buildCorrectiveDerivedPreviewHtml', 'correctiveRowKey', 'correctiveDate', 'correctiveTime',
    'correctiveMinutes', 'correctivePayableMinutes', 'correctiveIntervals', 'correctiveComparison',
    'renderIntervalCell', 'intervalTextHtml', 'pairNo', 'hasMeaningfulValue','correctiveDeltaLabels'])}` });
    for (const [width, height] of sizes) for (const open of [false, true]) {
        await viewport(page, width, height, open);
        await page.evaluate(() => { window.operation = calculateCorrectivePayroll(); });
        await page.getByRole('heading', { name: 'Διόρθωση αποτελεσμάτων' }).waitFor();
        await assertFits(page);
        const metrics = await page.locator('#correctiveType').evaluate(select => {
            const label = document.querySelector('.employment-corrective-check');
            const check = label.querySelector('input').getBoundingClientRect();
            const text = label.querySelector('span').getBoundingClientRect();
            return { height: select.offsetHeight, full: select.previousElementSibling.textContent,
                noClip: select.previousElementSibling.scrollWidth <= select.previousElementSibling.clientWidth,
                gap: text.left - check.right, aligned: text.top <= check.top && text.bottom >= check.bottom };
        });
        assert.ok(metrics.height >= 38 && metrics.noClip && metrics.aligned && metrics.gap > 0 && metrics.gap < 12, JSON.stringify(metrics));
        assert.match(metrics.full, /αμετάβλητες κάρτες$/);
        await page.evaluate(async () => { Swal.close(); await window.operation; window.operation = runEmploymentPeriodLifecycleAction('corrective'); });
        await page.getByRole('heading', { name: 'Άνοιγμα διορθωτικής μισθοδοσίας' }).waitFor();
        await assertFits(page);
        assert.match(await page.locator('.swal2-textarea').inputValue(), /Επανυπολογισμός μισθολογικών αποτελεσμάτων/);
        await page.evaluate(async () => { Swal.close(); await window.operation; });
    }
    assert.equal(await page.evaluate(() => calls.length), 0);
    await page.evaluate(() => { window.operation = calculateCorrectivePayroll(); });
    assert.equal(await page.locator('#correctiveEmployee').inputValue(), '');
    assert.match(await page.locator('#correctiveEmployee').textContent(), /0003 — ΤΡΙΤΗ ΕΠΙΛΟΓΗ/);
    await page.evaluate(async () => {
        Swal.close(); await window.operation;
        document.getElementById('reviewEmployee').value = '0002';
        window.operation = calculateCorrectivePayroll();
    });
    assert.equal(await page.locator('#correctiveEmployee').inputValue(), '0002');
    assert.equal(await page.locator('#correctiveDate').inputValue(), '2026-10-25');
    assert.equal(await page.locator('#correctiveDateEnd').inputValue(), '2026-10-27');
    await page.locator('#correctiveReason').fill('Επεξεργασμένο κείμενο');
    await page.locator('#correctiveType').selectOption('REPLACE_HISTORICAL_CARD_INTERVALS');
    assert.equal(await page.locator('#correctiveReason').inputValue(), '');
    assert.equal(await page.locator('#correctiveDateEnd').isVisible(), false);
    await page.locator('#correctiveType').selectOption('RECALCULATE_DERIVED_RESULTS');
    assert.equal(await page.locator('#correctiveReason').inputValue(), 'Επεξεργασμένο κείμενο');
    await page.locator('.employment-corrective-check span').click();
    assert.equal(await page.locator('#correctiveSubmission').isChecked(), true);
    await page.locator('#correctiveDateEnd').fill('2026-11-01');
    await page.getByRole('button', { name: 'Προεπισκόπηση αποτελεσμάτων' }).click();
    await page.locator('.swal2-validation-message').waitFor();
    assert.equal(await page.evaluate(() => calls.length), 0);
    await page.locator('#correctiveDateEnd').fill('');
    await page.getByRole('button', { name: 'Προεπισκόπηση αποτελεσμάτων' }).click();
    await page.getByRole('heading', { name: /Μερική προεπισκόπηση/ }).waitFor();
    const sent = await page.evaluate(() => calls[0].body);
    assert.deepEqual(sent.corrections, [{ type:'RECALCULATE_DERIVED_RESULTS',employee_kodikos:'0002',date:'2026-10-25' }]);
    assert.equal(sent.requires_new_submission, true);
    await page.evaluate(async () => { Swal.close(); await window.operation; window.operation = runEmploymentPeriodLifecycleAction('corrective'); });
    await page.locator('.swal2-textarea').fill('Τελική αιτιολογία');
    await page.getByRole('button', { name: 'Άνοιγμα διορθωτικής μισθοδοσίας' }).click();
    await page.getByRole('heading', { name: 'Διορθωτική μισθοδοσία σε εξέλιξη' }).waitFor();
    assert.equal(await page.evaluate(() => calls[1].body.reason), 'Τελική αιτιολογία');
    assert.equal(await page.evaluate(() => controlRefreshes), 1);
});

test('employee preview shows real before/after, dates and external selections, with separate approval', { timeout: 60000 }, async t => {
    const page = await setup(t);
    await page.addScriptTag({ content: `const employeeSaveTiming={body(){},confirmationStart(){},confirmed(){}};
        let approved=[]; const payload={change:{kind:'NEW_CHANGE',effectiveFrom:'2026-11-02'},
          formData:{salary:'1250',hours:'40',day:'2026-11-02'},filesToUpdate:{create_contract:true,
          wto_pshfiakh_organosh_xronoy_ergasias:true,erganiUploadMethod:'xml'}};
        document.getElementById('employeeApprovedHistoryAtomicBaseline').dataset.profileBaseline=JSON.stringify({version:1,fields:[
            {field:'salary',type:'Number',label:'Αποδοχές',value:1000,formAliases:['salary']},
            {field:'hours',type:'Number',label:'Ώρες',value:40,formAliases:['hours']},
            {field:'day',type:'Date',label:'Ημερομηνία',value:'2026-11-01T00:00:00.000Z',formAliases:['day']}]});
        const preview=()=>continueEmployeeSaveWithHistoryDecision({response:new Response(JSON.stringify({preflight:true,success:true,
            decision:'COMBINED_SAVE',historyConfirmation:'signed'}),{headers:{'Content-Type':'application/json'}}),
            originalPayload:payload,retryRequest:async body=>{approved.push(body)},swal:Swal,documentRef:document});
        ${extract(employeeFile, ['employeeSavePreviewContent','continueEmployeeSaveWithHistoryDecision','withEmployeeMaintenanceButtonStyles',
          'withCompactOrdinarySwalClasses','isEmployeeHistoryCorrectionDialog'])}` });
    for (const [width, height] of sizes) for (const open of [false, true]) {
        await viewport(page, width, height, open);
        await page.evaluate(() => { window.operation = preview(); });
        await page.getByRole('heading', { name: 'Προεπισκόπηση αποθήκευσης' }).waitFor();
        await assertFits(page);
        const body = page.locator('.employee-save-preview');
        assert.match(await body.innerText(), /Δεν αποθηκεύτηκε καμία αλλαγή.*02\/11\/2026/s);
        assert.match(await body.locator('.employee-save-preview-before').allTextContents().then(x=>x.join(' ')), /1\.000.*01\/11\/2026/);
        assert.match(await body.locator('.employee-save-preview-after').allTextContents().then(x=>x.join(' ')), /1\.250.*02\/11\/2026/);
        assert.match(await body.innerText(), /Αμετάβλητα στοιχεία \(1\).*Δημιουργία σύμβασης.*WTO.*XML/s);
        await page.evaluate(async () => { Swal.close(); await window.operation; });
    }
    assert.equal(await page.evaluate(() => approved.length), 0);
    await page.evaluate(() => { window.operation = preview(); });
    await page.getByRole('button',{name:'Έγκριση και αποθήκευση'}).click();
    await page.evaluate(() => window.operation);
    assert.deepEqual(await page.evaluate(() => approved.map(item => [item.historyPreflight,item.historyConfirmation])), [[false,'signed']]);
});

test('Stage 4 accounting cells omit history notices and retain accounting pairs and actionable warnings', async t => {
    const page = await setup(t);
    await page.addScriptTag({ path: 'public/js/ergazomenoi/programmata/accountingControlResult.js' });
    await page.addScriptTag({ content: `
        const weeklyLifecyclePayloadForDeviation=()=>({lifecycle_projection:{stages:{stage4:{business_status:'BLOCKED',blockers:['CARD']}}}});
        const reviewHrReasonLabel=()=> 'Απαιτείται έλεγχος κάρτας';
        ${extract(reviewFile, ['escapeHtml','renderStage4StatusCell','renderStage4ClassificationPill'])}
        window.accounting=()=>{
            const base={apologistiko_biblio:true,kathgoria_ergasias_apologistika:'ΕΡΓ',
                apo_ora_01_apologistika:'08:00',eos_ora_01_apologistika:'12:00',
                apo_ora_02_apologistika:'16:00',eos_ora_02_apologistika:'20:00'};
            const states=[{}, {history_terms_unavailable:true}, {is_locked:true,history_terms_unavailable:true},
                {period_finalized:true,history_terms_unavailable:true,compensation_breakdown_apologistika:{history_terms_unavailable:true}},
                {period_finalized:true,submission_status:'SUCCESS',history_terms_unavailable:true}];
            const table=document.createElement('table');
            table.innerHTML='<tbody>'+states.map(state=>'<tr><td class="accounting">'+
                renderStage4ClassificationPill('',{...base,...state})+'</td><td class="warning">'+renderStage4StatusCell()+'</td></tr>').join('')+
                '<tr><td id="emptyAccounting">'+renderStage4ClassificationPill('',{history_terms_unavailable:true})+'</td></tr></tbody>';
            document.querySelector('main').append(table);
        };
    ` });
    await page.evaluate(() => window.accounting());
    const pairs = await page.locator('.accounting').allTextContents();
    assert.deepEqual(pairs, Array(5).fill('08:00 – 12:00 / 16:00 – 20:00'));
    assert.equal(await page.locator('.accounting .text-warning').count(), 0);
    assert.equal(await page.locator('#emptyAccounting').evaluate(node => node.childNodes.length), 0);
    assert.equal(await page.locator('.warning .text-bg-danger').count(), 5);
    assert.match(await page.locator('.warning').first().textContent(), /Απαιτείται έλεγχος κάρτας/);
});
