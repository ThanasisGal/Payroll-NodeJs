'use strict';
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const controller = fs.readFileSync(path.join(__dirname, 'erganhController.js'), 'utf8');
const routes = fs.readFileSync(path.join(__dirname, '../../routes/usersRoute.js'), 'utf8');
const browser = fs.readFileSync(path.join(__dirname, '../../../public/js/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.js'), 'utf8');
const view = fs.readFileSync(path.join(__dirname, '../../../views/ergazomenoi/programmata/elegxosApasxolhseonPeriodoy.ejs'), 'utf8');
const correctiveWeekly = fs.readFileSync(path.join(__dirname, '../../services/ergazomenoi/apasxoliseisCorrectiveWeeklyRecalculationService.js'), 'utf8');
assert.match(routes, /period-control\/finalize'[\s\S]*requireCriticalEmploymentDecisionRole[\s\S]*finalizeEmploymentReviewPeriod/);
assert.match(routes, /period-control\/submission-link'[\s\S]*requireCriticalEmploymentDecisionRole[\s\S]*linkEmploymentReviewPeriodSubmission/);
assert.match(routes, /period-control\/corrective\/open'[\s\S]*requireCriticalEmploymentDecisionRole[\s\S]*openEmploymentReviewCorrectiveCase/);
assert.match(routes, /period-control\/corrective\/calculate'[\s\S]*requireCriticalEmploymentDecisionRole[\s\S]*calculateEmploymentReviewCorrectiveCase/);
assert.match(routes, /period-control\/corrective\/close'[\s\S]*requireCriticalEmploymentDecisionRole[\s\S]*closeEmploymentReviewCorrectiveCase/);
assert.match(controller, /calculateEmploymentReviewCorrectiveCase[\s\S]*normalizeCorrectionCommands\(req\.body\)[\s\S]*saveCorrectiveResult/);
assert.match(controller, /runFrozenAuthoritativeEmploymentWeek[\s\S]*buildEmploymentDailyCalculationUpdate\(\{/);
assert.match(controller, /function buildApprovedOrphanDailyDerivedUpdate\([\s\S]*checkNightHours\(context\)[\s\S]*checkSundayHolidayHours\(context\)[\s\S]*checkRepoAdeiaAstheneiaApologistika\(context\)/);
assert.match(controller, /buildApprovedOrphanDerivedPreview[\s\S]*buildApprovedOrphanDailyDerivedUpdate\(\{/);
assert.match(controller, /updateProdhlomenaOrariaReviewRecord[\s\S]*buildApprovedOrphanDailyDerivedUpdate\(\{/);
assert.match(controller, /runFrozenAuthoritativeEmploymentWeek[\s\S]*buildWeeklyRepoPostCheckWritePlan\(/);
assert.match(controller, /runAuthoritativeWeek:\s*runFrozenAuthoritativeEmploymentWeek/);
for (const duplicatedRule of ['ordinal < 480', 'ordinal < 540', 'ordinal < 720', '22:00', '06:00',
    'analyzeWeeklySixthSeventhDay', 'buildWeeklyIllegalOvertimePersistenceMapping']) {
    assert.ok(!correctiveWeekly.includes(duplicatedRule), `corrective-specific rule remained: ${duplicatedRule}`);
}
assert.match(controller, /closeEmploymentReviewCorrectiveCase[\s\S]*closeCorrectiveCase/);
assert.match(controller, /generateWTOApologistiko[\s\S]*xmlType:\s*'wto_variable_apologistiko'[\s\S]*isPermanent:\s*false/);
assert.ok(!/submitWTOWeekToErganh[\s\S]*employment_period_start/.test(controller));
const finalize = controller.slice(controller.indexOf('static finalizeEmploymentReviewPeriod'),
    controller.indexOf('static previewWtoDailySubmissionRevision'));
assert.match(finalize, /const loadInput = async \(\{ control, session, verificationOnly \}\) => \{([\s\S]*?)\n\s*\};/);
const loadInput = finalize.match(/const loadInput = async[^\n]*\n([\s\S]*?)\n\s*\};/)[1];
assert.match(loadInput, /certification\.assertNormalResultCertification\(\{\s*scope, control, session, dependencies: \{ loadInterimFrozenContext \}/);
assert.match(loadInput, /normalEvidence \? normalEvidence\.boundary\s*: await certification\.assertResultCertification\(scope, control, session\)/);
assert.match(loadInput, /if \(!normalEvidence\) await assertIncrementalMonthlyRevision\(scope, control, session\);/);
assert.match(loadInput, /return loadEmploymentPeriodFrozenSnapshotInput\(req, scope, session, \{ segmented: true, verificationOnly,\s*normalEvidence, certifiedResult: Boolean\(control\?\.historical_result_certification\), certifiedBoundary \}\);/);
assert.match(finalize, /await finalizeEmploymentPeriod\(\{[\s\S]*requireMonthlyCalculation: true/);
assert.match(finalize, /loadSnapshotInput: \(\{ control \}\) => certification\.requiresNormalResultCertificate\(scope, control\)\s*\? certification\.mongoTransaction\(async session => loadInput\(\{\s*control: await require\('\.\.\/\.\.\/models\/apasxoliseisPeriodControl'\)\.findOne\(scope\)\.session\(session\)\.lean\(\),\s*session\s*\}\), false\)\s*: loadInput\(\{ control, session: null \}\)/);
assert.match(controller, /async function loadStoredFinalizedReview[\s\S]*stored_status !== 'FINALIZED'[\s\S]*projectStoredFrozenReview/);
assert.match(controller, /const storedRead = await timeReviewRead\(req, 'review_initial_period_gate', \(\) => loadStoredFinalizedReview\(req, req\.query, \{ deferValidation: true \}\)\);\s*presentationPeriodState = storedRead\?\.state \|\| null;\s*if \(storedRead\?\.projection\)/);
assert.match(controller, /async function getReviewRowsForExport[\s\S]*const storedRead = await loadStoredFinalizedReview\(req, groupOptions \? req\.query : \{ \.\.\.req\.query, employee_limit: undefined \}\);\s*if \(storedRead\?\.projection\) return storedRead\.projection\.rows;/);
assert.ok(!/apologistiko_biblio[\s\S]{0,100}(submission|FINALIZED|corrective)/i.test(controller));
for (const label of ['Οριστικοποιημένη περίοδος', 'Ημερομηνία οριστικοποίησης', 'Υποβολή', 'Πρωτόκολλο',
    'Εμπρόθεσμη', 'Εκπρόθεσμη', 'Άνοιγμα διορθωτικής μισθοδοσίας', 'Διορθωτική μισθοδοσία σε εξέλιξη',
    'Αρχικό οριστικοποιημένο αποτέλεσμα', 'Διορθωτική διαφορά', 'Διορθωμένο αποτέλεσμα',
    'Καταχώρηση διορθωτικών στοιχείων', 'Διόρθωση αποτελεσμάτων']) {
    assert.ok(`${view}\n${browser}`.includes(label), `missing Greek UI label: ${label}`);
}
assert.match(view, /id="closeCorrectivePayrollBtn">Ολοκλήρωση διορθωμένων Απασχολήσεων<\/button>/);
assert.match(browser, /title: 'Ολοκλήρωση διορθωμένων Απασχολήσεων'/);
assert.doesNotMatch(`${view}\n${browser}`, /Κλείσιμο διορθωτικής μισθοδοσίας/);
assert.ok(browser.includes("FINALIZED: 'Οριστικοποιημένη περίοδος'"));
assert.ok(!browser.includes("textContent = state?.frozen_snapshot_fingerprint"));
assert.match(browser, /payload\.finalized !== true[\s\S]*fetchScenarioClassifications/);
assert.match(browser, /if \(payload\.finalized !== true\) \{[\s\S]*Promise\.allSettled/);
assert.match(finalize, /loadFreshSnapshotInput: loadInput,/);
assert.match(finalize, /claimSnapshotInputs: claimEmploymentPeriodFrozenSnapshotInputs/);
console.log('employment period lifecycle controller/UI contracts: PASS');
