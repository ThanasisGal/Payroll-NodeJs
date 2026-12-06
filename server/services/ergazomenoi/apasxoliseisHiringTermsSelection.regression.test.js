'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const { resolveEffectiveEmploymentProfileForReviewDate: resolve } =
    require('./apasxoliseisBorrowedEmploymentProfileResolverService');
const fixture = () => ({
    employee: { kodikos: 'SYNTHETIC', hmeres_ergasias_ebdomadas: 6,
        ores_ergasias_ebdomadas: 30, mo_oron_hmerhsias_ergasias: 5,
        kathestos_apasxolhshs: '1', dialleima_se_lepta: 30, evelikth_proselefsh: 120 },
    history: [{ _id: '507f1f77bcf86cd799439101', afora_proslhpsh: true,
        afora_allagh_oron_ergasias: false,
        hmeromhnia_isxyos_oron_ergasias_apo: '2026-04-23',
        hmeromhnia_isxyos_oron_ergasias_eos: '2026-10-04',
        hmeres_ergasias_ebdomadas: 5, ores_ergasias_ebdomadas: 40,
        mo_oron_hmerhsias_ergasias: 8, kathestos_apasxolhshs: '0',
        typos_apasxolhshs: '0', typos_ebdomadas: '5HMERH',
        dialleima_se_lepta: 15, dialleima_entos_ektos_orarioy: false,
        evelikth_proselefsh: 45, nomimoOromisthio: 7, pragmatikoOromisthio: 8,
        pososto_prosayxhshs_6hs_hmeras: 40 }]
});
const profile = (f, date = '2026-10-02') => resolve({ reviewDate: date,
    normalEmployee: f.employee, normalHistory: f.history });
test('hiring terms survive the month boundary without inheriting current break/flexibility', () => {
    const f = fixture(), before = structuredClone(f);
    for (const date of ['2026-09-28', '2026-09-30', '2026-10-01', '2026-10-04']) {
        const p = profile(f, date);
        assert.notEqual(p.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
        assert.equal(p.istorikoId, f.history[0]._id);
        assert.equal(p.hmeres_ergasias_ebdomadas, 5);
        assert.equal(p.ores_ergasias_ebdomadas, 40);
        assert.equal(p.mo_oron_hmerhsias_ergasias, 8);
        assert.equal(p.dialleima_se_lepta, 15);
        assert.equal(p.evelikth_proselefsh, 45);
    }
    assert.deepEqual(f, before);
});
test('a later terms change takes effect at its boundary', () => {
    const f = fixture(); f.history[0].hmeromhnia_isxyos_oron_ergasias_eos = '2026-09-30';
    f.history.push({ ...f.history[0], _id: '507f1f77bcf86cd799439102',
        afora_proslhpsh: false, afora_allagh_oron_ergasias: true,
        hmeromhnia_isxyos_oron_ergasias_apo: '2026-10-01',
        hmeromhnia_isxyos_oron_ergasias_eos: '2026-10-04',
        ores_ergasias_ebdomadas: 30, mo_oron_hmerhsias_ergasias: 6 });
    assert.equal(profile(f, '2026-09-30').ores_ergasias_ebdomadas, 40);
    assert.equal(profile(f, '2026-10-01').ores_ergasias_ebdomadas, 30);
});
test('referenced redundant history cannot create an overlap', () => {
    const f = fixture(); f.history.push({ ...f.history[0],
        _id: '507f1f77bcf86cd799439103', employment_history_canonical_status: 'REDUNDANT_REFERENCED' });
    assert.equal(profile(f).istorikoId, f.history[0]._id);
    delete f.history[1].employment_history_canonical_status;
    assert.equal(profile(f).legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(profile(f).history_warning.diagnostics[0].evidence.coverage_reason, 'OVERLAPPING_WORK_TERMS');
});
test('missing legacy workdays remain explicitly provisional', () => {
    const f = fixture(); delete f.history[0].hmeres_ergasias_ebdomadas;
    assert.equal(profile(f).legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(profile(f).history_terms_unavailable, true);
});
test('expired hiring history does not silently supply terms for a later contract', () => {
    const p = profile(fixture(), '2026-10-05');
    assert.equal(p.legacy_fallback_status, 'LEGACY_FALLBACK_ASSUMED');
    assert.equal(p.history_warning.diagnostics[0].evidence.coverage_reason, 'NO_VERIFIED_PROFILE_FOR_DATE');
});
test('invalid new history remains subject to strict validation', () => {
    const f = fixture(); f.history[0].employment_profile_schema_version = 1;
    f.history[0].hmeres_ergasias_ebdomadas = 99;
    assert.equal(profile(f).history_terms_unavailable, true);
    assert.notEqual(profile(f).hmeres_ergasias_ebdomadas, 99);
});
