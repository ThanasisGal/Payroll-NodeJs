'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('./employmentProfileContract');
const T = require('./employmentProfileTemporal');

test('completeness equals the full reader for every missing or undefined fact', () => {
    const complete = { ...C.readEmploymentProfile().facts, [C.SCHEMA_VERSION]: 1 };
    assert.equal(T.complete(complete), true);
    for (const field of C.FACT_FIELDS) {
        for (const absent of [true, false]) {
            const row = { ...complete };
            if (absent) delete row[field]; else row[field] = undefined;
            assert.equal(T.complete(row), C.readEmploymentProfile(row).recorded, field);
            assert.equal(T.complete(row), false, field);
        }
    }
});

test('version, inherited fields and stored legacy values keep their original meaning', () => {
    const complete = { ...C.readEmploymentProfile().facts, [C.SCHEMA_VERSION]: 1 };
    const inherited = Object.create({ ...complete });
    for (const row of [undefined, null, false, 0, '', {}, complete, Object.freeze({ ...complete }),
        inherited, { ...complete, [C.SCHEMA_VERSION]: '1' }, { ...complete, [C.SCHEMA_VERSION]: 0 },
        { ...complete, dialleima_se_lepta: 45 }, { ...complete, dialleima_se_lepta: null },
        { ...complete, dialleima_se_lepta: NaN }]) {
        assert.equal(T.complete(row), C.readEmploymentProfile(row || {}).recorded);
    }
});

test('default facts and supplied arrays remain independent between reads', () => {
    const first = C.readEmploymentProfile(), second = C.readEmploymentProfile();
    assert.deepEqual(first, second);
    first.facts[C.DAYS].push(2);
    first.facts.dialleima_se_lepta = 99;
    assert.deepEqual(second.facts[C.DAYS], []);
    assert.equal(second.facts.dialleima_se_lepta, 0);
    const source = { [C.DAYS]: [1, 3], dialleima_se_lepta: 45 };
    const read = C.readEmploymentProfile(source);
    read.facts[C.DAYS].push(5);
    assert.deepEqual(source[C.DAYS], [1, 3]);
    assert.equal(read.facts.dialleima_se_lepta, 45);
    assert.equal(read.recorded, false);
});

test('calendar reads clone native midnight dates and preserve strict date rejection', () => {
    for (const iso of ['0000-02-29', '0099-12-31', '0100-01-01', '1900-03-01',
        '2000-02-29', '2026-12-31', '9999-12-31']) {
        const date = new Date(iso), result = C.calendarDate(date);
        assert.deepEqual(result, C.calendarDate(iso));
        assert.notEqual(result, date);
        assert.equal(date.toISOString().slice(0, 10), iso);
        const oldDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
        assert.deepEqual(T.day(date), oldDay);
    }
    for (const date of [new Date(NaN), new Date('2026-12-01T00:00:00.001Z'),
        new Date('2026-12-01T12:30Z'), new Date('+010000-01-01')])
        assert.throws(() => C.calendarDate(date), { code: 'INVALID_EMPLOYMENT_PROFILE', field: 'date' });
    const override = new Date('2026-12-01');
    override.toISOString = () => '2026-12-02T00:00:00.000Z';
    assert.deepEqual(C.calendarDate(override), new Date('2026-12-02'));
    const invalidOverride = new Date('2026-12-01');
    invalidOverride.getTime = () => NaN;
    assert.throws(() => C.calendarDate(invalidOverride), { code: 'INVALID_EMPLOYMENT_PROFILE' });
    assert.equal(T.day(new Date(NaN)), null);
});
