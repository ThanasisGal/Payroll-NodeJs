function formatCurrencyForErgani(amount) {
    if (amount === null || amount === undefined || amount === '') return '0,00';

    let numeric;

    if (typeof amount === 'number') {
        numeric = amount;
    } else {
        const s = String(amount).trim();

        if (s.includes(',')) {
            numeric = Number(s.replace(/\./g, '').replace(',', '.'));
        } else {
            numeric = Number(s);
        }
    }

    if (!Number.isFinite(numeric)) return '0,00';

    return numeric.toFixed(2).replace('.', ',');
}

// All E3N/MA v1/v2 official XSDs accept 0 ([0-9]{1,3}).
// Keep the legacy default only for an unrecorded value, never explicit zero.
function formatBreakMinutesForErgani(value) {
    return value == null || (typeof value === 'string' && value.trim() === '')
        ? '30' : String(value);
}

module.exports = {
    formatCurrencyForErgani, formatBreakMinutesForErgani
};
