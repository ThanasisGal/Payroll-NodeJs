'use strict';

(function expose(root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.EmploymentTimeReadProjection = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, () => {
    const variants = ['DAY', 'NIGHT', 'HOLIDAY', 'HOLIDAY_NIGHT'];
    const suffixes = ['', '_nyxtas', '_argion', '_argion_nyxtas'];
    const variantNames = ['', ' νύχτας', ' αργίας', ' νύχτας αργίας'];
    const kinds = [
        ['overwork', 'yperergasias', 'Υπερεργασία', ['OVERWORK']],
        ['general', 'nominhs_yperorias', 'Νόμιμη υπερωρία 40%', ['CONFIRMED_LEGAL']],
        ['special', 'eidika_egkekrimenhs_yperorias', 'Υπερωρία ειδικής έγκρισης 60%', ['SPECIAL_APPROVAL']],
        ['illegal', 'paranomhs_yperorias', 'Παράνομη υπερωρία 120%', ['CONFIRMED_ILLEGAL', 'BUSINESS_RULE_ILLEGAL']]
    ];
    const columns = kinds.flatMap(([kind, field, label, statuses]) => variants.map((variant, index) => ({
        kind, variant, statuses, field: 'ores_' + field + suffixes[index] + '_apologistika',
        label: label + variantNames[index]
    })));
    const contractExcessTitle = 'Υπέρβαση Συμβατικού Ωραρίου';
    const contractExcessColumns = ['', ' Νύχτας', ' Αργιών', ' Νύχτας Αργιών'].map((name, index) => ({
        variant: variants[index], field: 'ores_ypervasis_symvatikou_orariou' + suffixes[index] + '_apologistika',
        label: contractExcessTitle + name
    }));
    const seconds = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
    const sum = values => values.every(value => seconds(value) !== null)
        ? values.reduce((total, value) => total + value, 0) : null;
    const add = (a, b) => sum([a, b]);
    const pendingStatuses = ['AWAITING_DECLARATION', 'EXPIRED_UNVERIFIED', 'INSUFFICIENT_EVIDENCE'];
    const cache = new WeakMap();

    function seventhDaySeconds(result, intervals = result.intervals) {
        if (!Object.hasOwn(result.categories || {}, 'SEVENTH')) {
            return result.dayRole === 'UNKNOWN' ? null : result.dayRole === 'SEVENTH' ? seconds(result.actualSeconds) : 0;
        }
        const base = seconds(result.categories.SEVENTH);
        if (base === null || !intervals) return base;
        return add(base, sum(intervals.filter(interval => interval.overtimeOrigin === 'SEVENTH_DAY' &&
            interval.dayRole === 'SEVENTH').map(interval => interval.seconds)));
    }

    function read(row) {
        const result = row?.employment_time_result;
        if (result == null) return null;
        if (typeof result === 'object' && cache.has(result)) return cache.get(result);
        const supported = result.version === 'employment-time:v1' &&
            /^GR-employment-time:2026-10:v[1-6]$/.test(result.ruleVersion) && result.unit === 'seconds' &&
            result.timeZone === 'Europe/Athens' && Array.isArray(result.intervals);
        let intervals = null;
        if (supported) {
            let previousEnd = -Infinity;
            const valid = result.intervals.every(interval => {
                const exact = seconds(interval.start) !== null && seconds(interval.end) !== null &&
                    interval.end > interval.start && interval.end - interval.start === interval.seconds &&
                    interval.start >= previousEnd && interval.date === result.date;
                previousEnd = interval.end;
                return exact;
            });
            if (valid) intervals = result.intervals;
        }
        const byField = Object.fromEntries(columns.map(column => [column.field, sum(column.statuses.map(status =>
            intervals ? seconds(result.combinations?.[status]?.[column.variant]) : null))]));
        const knownByField = Object.fromEntries(columns.map(column => [column.field, sum(column.statuses.map(status =>
            intervals ? seconds(result.knownCombinations?.[status]?.[column.variant]) : null))]));
        const grouped = Object.fromEntries(kinds.map(([kind]) =>
            [kind, sum(columns.filter(column => column.kind === kind).map(column => byField[column.field]))]));
        const classification = !intervals || result.coverage !== 'CERTIFIED' ? null :
            sum(intervals.filter(item => item.category === 'UNRESOLVED').map(item => item.seconds));
        const legality = !intervals || result.coverage !== 'CERTIFIED' ? null :
            sum(intervals.filter(item => item.category === 'OVERTIME' && pendingStatuses.includes(item.legalStatus))
                .map(item => item.seconds));
        const projection = { result, supported, intervals, byField, knownByField, grouped, classification, legality,
            actual: supported ? seconds(result.actualSeconds) : null,
            payable: supported ? seconds(result.payableSeconds) : null,
            absence: supported ? seconds(result.provenance?.payable?.deductibleAbsenceSeconds) : null,
            recognized: supported ? seconds(result.recognizedSeconds) : null,
            night: supported ? seconds(result.premiums?.nightSeconds) : null,
            holiday: intervals && result.coverage === 'CERTIFIED' ? sum(intervals.filter(item => item.holiday || item.sunday)
                .map(item => item.seconds)) : null,
            additional: supported ? seconds(result.categories?.ADDITIONAL) : null,
            sixth: supported ? seconds(result.categories?.SIXTH) : null,
            seventh: supported ? seventhDaySeconds(result, intervals) : null };
        if (typeof result === 'object') cache.set(result, projection);
        return projection;
    }

    function contractExcess(row) {
        const sourceDate = row?.hmeromhnia;
        const date = typeof sourceDate === 'string' ? sourceDate.slice(0, 10)
            : Number.isFinite(+sourceDate) && sourceDate?.toISOString ? sourceDate.toISOString().slice(0, 10) : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2026-11-01') return null;
        const exact = read(row);
        const buckets = exact?.intervals && exact.result.date === date ? exact.result.combinations?.CONTRACT_EXCESS : null;
        // The separate V2 buckets and the B.2 stored fields are the approved sources.
        // The legacy internal category total is never a presentation source.
        return Object.fromEntries(contractExcessColumns.map(({ field, variant }) => {
            const hours = row[field];
            return [field, buckets ? seconds(buckets[variant])
                : typeof hours === 'number' && Number.isFinite(hours) && hours >= 0 ? seconds(Math.round(hours * 3600)) : null];
        }));
    }

    function display(value) {
        if (seconds(value) === null) return '—';
        const clock = [Math.floor(value / 3600), Math.floor(value / 60) % 60].map(unit => String(unit).padStart(2, '0')).join(':');
        return value % 60 ? clock + ':' + String(value % 60).padStart(2, '0') : clock;
    }

    const metrics = ['actual', 'payable', 'recognized', 'night', 'holiday', 'additional', 'sixth', 'seventh', 'classification', 'legality'];
    function accumulate(total, entry, trackPartial = false) {
        const next = total || { byField: Object.fromEntries(columns.map(column => [column.field, 0])) };
        for (const field of metrics) next[field] = add(next[field] === undefined ? 0 : next[field], entry[field]);
        if (trackPartial) next.partial ||= {};
        for (const field of Object.keys(next.byField)) {
            const value = entry.byField[field];
            next.byField[field] = add(next.byField[field], value);
            if (trackPartial) {
                const known = value ?? entry.knownByField[field];
                if (value !== null || known > 0) next.partial[field] = (next.partial[field] ?? 0) + known;
            }
        }
        next.grouped = Object.fromEntries(kinds.map(([kind]) =>
            [kind, sum(columns.filter(column => column.kind === kind).map(column => next.byField[column.field]))]));
        return next;
    }

    function weekStart(date) {
        const day = new Date(date + 'T00:00:00Z');
        if (!Number.isFinite(+day)) return '';
        day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
        return day.toISOString().slice(0, 10);
    }

    return { columns, read, display, sum, add, pendingStatuses, accumulate, weekStart, metrics, seventhDaySeconds,
        contractExcess, contractExcessColumns, contractExcessTitle };
});
