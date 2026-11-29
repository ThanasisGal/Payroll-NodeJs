'use strict';

const assert = require('assert');
const {
    resolveEmployeeFormTabAccess,
    buildDefaultTabAccess
} = require('./employeeFormTabAccessService');

const privilegeModel = {
    find(filter) {
        const forms = filter.form?.$in || [];
        const rows = forms.map((form) => {
            if (form === 'Ergazomenoi') {
                return { form, privileges: { read: true, update: false } };
            }
            if (form === 'ErgazomenoiTabApodoxes') {
                return { form, privileges: { read: false, update: false } };
            }
            return null;
        }).filter(Boolean);
        return { select() { return this; }, lean: async () => rows };
    }
};

(async () => {
    const inherited = buildDefaultTabAccess({ read: true, update: true });
    assert.strictEqual(inherited.apodoxes.read, true);

    const access = await resolveEmployeeFormTabAccess({
        actorUserId: 'user-1',
        privilegeModel
    });
    assert.strictEqual(access.stathera.read, true);
    assert.strictEqual(access.apodoxes.read, false);
    assert.strictEqual(access.krathseis.read, true);

    const captured = [];
    await resolveEmployeeFormTabAccess({
        actorUserId: 'user-2',
        privilegeModel: {
            find(filter) {
                captured.push(filter);
                return { select() { return this; }, lean: async () => [] };
            }
        }
    });
    assert.ok(Array.isArray(captured[0]?.form?.$in));
    assert.ok(captured[0].form.$in.includes('ErgazomenoiTabStathera'));
    const modelFor = rows => ({ find() { return { select() { return this; }, lean: async () => rows }; } });
    const childCannotExpand = await resolveEmployeeFormTabAccess({ actorUserId: 'user', privilegeModel: modelFor([
        { form: 'Ergazomenoi', privileges: { read: true, update: false } },
        { form: 'ErgazomenoiTabApodoxes', privileges: { admin: true } }
    ]) });
    assert.equal(childCannotExpand.apodoxes.read, true);
    assert.equal(childCannotExpand.apodoxes.update, false);
    const parentDeniesRead = await resolveEmployeeFormTabAccess({ actorUserId: 'user', privilegeModel: modelFor([
        { form: 'Ergazomenoi', privileges: { read: false, update: true } },
        { form: 'ErgazomenoiTabApodoxes', privileges: { admin: true } }
    ]) });
    assert.equal(parentDeniesRead.apodoxes.read, false);
    assert.equal(parentDeniesRead.apodoxes.update, true);
    assert.equal(buildDefaultTabAccess({ update: true }).stathera.update, true);
    const createOnly = await resolveEmployeeFormTabAccess({ actorUserId: 'user', writeAction: 'create', privilegeModel: modelFor([
        { form: 'Ergazomenoi', privileges: { read: true, create: true, update: false } }
    ]) });
    assert.equal(createOnly.stathera.update, true);
    console.log('PASS employeeFormTabAccessService');
})();