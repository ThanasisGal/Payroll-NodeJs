/* Shared read-only accounting result for Stage 4 and control printing. */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.AccountingControlResult = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
    'use strict';
    return function accountingControlResult(row = {}) {
        const category = String(row.kathgoria_ergasias_apologistika || '').trim().toUpperCase();
        const preservedRest = row.repo === true && row.repo_apologistika === true && category === 'ΑΝ';
        if (row.apologistiko_biblio === true && !preservedRest && ['ΑΝ', 'ΜΕ'].includes(category)) {
            return { category, intervals: [], text: category === 'ΑΝ' ? 'ΑΝΑΠΑΥΣΗ / ΡΕΠΟ' : 'ΜΗ ΕΡΓΑΣΙΑ' };
        }
        const intervals = [];
        for (let index = 1; index <= 3; index += 1) {
            const suffix = String(index).padStart(2, '0');
            const from = String(row[`apo_ora_${suffix}_apologistika`] || '').trim();
            const to = String(row[`eos_ora_${suffix}_apologistika`] || '').trim();
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(from) && /^([01]\d|2[0-3]):[0-5]\d$/.test(to) && from !== to) intervals.push({ from, to });
        }
        return { category: intervals.length ? 'ΕΡΓ' : '', intervals,
            text: intervals.map(item => `${item.from} – ${item.to}`).join(' / ') };
    };
});
