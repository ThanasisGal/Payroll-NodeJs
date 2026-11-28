'use strict';

const mongoose = require('mongoose');
const {
    EMPLOYEE_FORM_TABS,
    EMPLOYEE_FORM_TAB_FORM_KEYS,
    PARENT_EMPLOYEE_FORM
} = require('../../constants/employeeFormTabPrivileges');

function privilegeAllowsRead(privileges) {
    return privileges?.admin === true || privileges?.read === true;
}

function privilegeAllowsUpdate(privileges) {
    return privileges?.admin === true || privileges?.update === true;
}

function buildDefaultTabAccess(parentPrivileges, writeAction = 'update') {
    const parentRead = privilegeAllowsRead(parentPrivileges);
    const parentUpdate = parentPrivileges?.admin === true || parentPrivileges?.[writeAction] === true;
    const byKey = Object.create(null);
    for (const tab of EMPLOYEE_FORM_TABS) {
        byKey[tab.key] = {
            form: tab.form,
            label: tab.label,
            read: parentRead,
            update: parentUpdate,
            inherited: true
        };
    }
    return byKey;
}

async function resolveEmployeeFormTabAccess({
    actorUserId,
    privilegeModel,
    session = null,
    writeAction = 'update'
}) {
    if (!actorUserId || !privilegeModel?.find) {
        return buildDefaultTabAccess(null);
    }
    const userId = String(actorUserId);
    const forms = [PARENT_EMPLOYEE_FORM, ...EMPLOYEE_FORM_TAB_FORM_KEYS];
    let query = privilegeModel.find({
        userId,
        form: mongoose.trusted({ $in: forms })
    })
        .select('form privileges.admin privileges.read privileges.update privileges.create')
        .lean();
    if (session && typeof query.session === 'function') query = query.session(session);
    const rows = await query;
    const byForm = new Map(rows.map((row) => [String(row.form), row.privileges || {}]));
    const parent = byForm.get(PARENT_EMPLOYEE_FORM);
    const defaults = buildDefaultTabAccess(parent, writeAction);
    const byKey = Object.create(null);
    for (const tab of EMPLOYEE_FORM_TABS) {
        const tabPrivileges = byForm.get(tab.form);
        const base = defaults[tab.key];
        if (!tabPrivileges) {
            byKey[tab.key] = base;
            continue;
        }
        byKey[tab.key] = {
            form: tab.form,
            label: tab.label,
            read: base.read && privilegeAllowsRead(tabPrivileges),
            update: base.update && privilegeAllowsUpdate(tabPrivileges),
            inherited: false
        };
    }
    return byKey;
}

module.exports = {
    resolveEmployeeFormTabAccess,
    privilegeAllowsRead,
    privilegeAllowsUpdate,
    buildDefaultTabAccess
};