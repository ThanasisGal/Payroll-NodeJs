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
assert.match(controller, /finalizeEmploymentReviewPeriod[\s\S]*loadEmploymentPeriodFrozenSnapshotInput[\s\S]*finalizeEmploymentPeriod/);
assert.match(controller, /async function loadStoredFinalizedReview[\s\S]*stored_status !== 'FINALIZED'[\s\S]*projectStoredFrozenReview/);
assert.match(controller, /getProdhlomenaOrariaForReview[\s\S]*loadStoredFinalizedReview\(req\)[\s\S]*storedRead\?\.projection/);
assert.match(controller, /async function getReviewRowsForExport[\s\S]*loadStoredFinalizedReview\(req\)[\s\S]*return storedRead.projection.rows/);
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
assert.match(controller, /loadFreshSnapshotInput: \({ session }\) => loadEmploymentPeriodFrozenSnapshotInput\(req, scope, session\)/);
assert.match(controller, /claimSnapshotInputs:[\s\S]*claimEmploymentPeriodFrozenSnapshotInputs/);
console.log('employment period lifecycle controller/UI contracts: PASS');
