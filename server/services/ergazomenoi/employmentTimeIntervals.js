'use strict';

const TIME_ZONE = 'Europe/Athens';
const DAY = 86400;
const HOUR = 3600;
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const clockFormat = new Intl.DateTimeFormat('sv-SE', {
    timeZone: TIME_ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
});

function fail(code) {
    throw Object.assign(new RangeError(code), { code });
}

function dateSeconds(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('INVALID_DATE');
    const millis = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 10) !== date) fail('INVALID_DATE');
    return millis / 1000;
}

function instant(value) {
    if (Number.isSafeInteger(value) && Math.abs(value) <= 8640000000000) return value;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-]\d{2}:[0-5]\d)$/.test(value)) {
        fail('EXACT_TIMESTAMP_REQUIRED');
    }
    dateSeconds(value.slice(0, 10));
    const seconds = Date.parse(value) / 1000;
    if (!Number.isSafeInteger(seconds)) fail('EXACT_TIMESTAMP_REQUIRED');
    return seconds;
}

function civilDate(seconds) {
    return dateFormat.format(seconds * 1000);
}

function addDays(date, days) {
    return new Date((dateSeconds(date) + days * DAY) * 1000).toISOString().slice(0, 10);
}

function weekday(date) {
    return new Date(dateSeconds(date) * 1000).getUTCDay();
}

function monday(date) {
    return addDays(date, -((weekday(date) + 6) % 7));
}

function clockSeconds(seconds) {
    const [hour, minute, second] = clockFormat.format(seconds * 1000).split(':').map(Number);
    return hour * HOUR + minute * 60 + second;
}

function localBoundary(date, hour) {
    const wall = dateSeconds(date) + hour * HOUR;
    const represented = dateSeconds(civilDate(wall)) + clockSeconds(wall);
    const boundary = wall - (represented - wall);
    if (civilDate(boundary) !== date || clockSeconds(boundary) !== hour * HOUR) fail('UNRESOLVED_LOCAL_BOUNDARY');
    return boundary;
}

function uniqueLocalMinute(date, minute) {
    const day = addDays(date, Math.floor(minute / 1440));
    const clock = minute - Math.floor(minute / 1440) * 1440;
    const start = localBoundary(day, 0);
    const end = localBoundary(addDays(day, 1), 0);
    const nominal = start + clock * 60;
    const offsetChange = end - start - DAY;
    if (offsetChange === 0) return nominal;
    // On a transition day the two midnight offsets can yield zero or two matches.
    const matches = [nominal, nominal + offsetChange].filter(candidate =>
        candidate >= start && candidate < end && clockSeconds(candidate) === clock * 60);
    return matches.length === 1 ? matches[0] : null;
}

function normalizeIntervals(items, { requireSource = false, allowOverlap = false } = {}) {
    const intervals = items.map(item => {
        if (requireSource && (typeof item.sourceRef !== 'string' || !item.sourceRef.trim() ||
            (item.precision != null && !['EXACT_SECONDS', 'EXACT_MINUTES'].includes(item.precision)))) {
            fail('UNCERTIFIED_WORK_INTERVAL');
        }
        const start = instant(item.start);
        const end = instant(item.end);
        if (end <= start) fail('INVALID_INTERVAL');
        if (item.precision === 'EXACT_MINUTES' && (start % 60 !== 0 || end % 60 !== 0)) fail('INVALID_INTERVAL_PRECISION');
        return { ...item, start, end };
    }).sort((a, b) => a.start - b.start || a.end - b.end);
    if (!allowOverlap && intervals.some((interval, i) => i > 0 && interval.start < intervals[i - 1].end)) {
        fail('OVERLAPPING_INTERVALS');
    }
    return intervals;
}

function cut(interval, boundaries) {
    const edges = [interval.start, ...new Set(boundaries.filter(point =>
        point > interval.start && point < interval.end).sort((a, b) => a - b)), interval.end];
    return edges.slice(1).map((end, i) => ({ ...interval, start: edges[i], end }));
}

function duration(interval) {
    return interval.end - interval.start;
}

module.exports = {
    TIME_ZONE, HOUR, DAY, fail, dateSeconds, instant, civilDate, addDays, weekday, monday, localBoundary, uniqueLocalMinute,
    normalizeIntervals, cut, duration
};
