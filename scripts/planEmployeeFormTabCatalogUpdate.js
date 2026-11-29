'use strict';

// Offline plan only: no .env, database connection, seed or apply mode.
const fs = require('node:fs');
const { EMPLOYEE_FORM_TAB_FORM_KEYS } = require('../server/constants/employeeFormTabPrivileges');
const { USER_PRIVILEGE_FORM_CATALOG_SEED } = require('../server/seeds/userPrivilegeFormCatalogSeedData');
function buildEmployeeTabCatalogPlan(existing = []) {
    if (!Array.isArray(existing)) throw new TypeError('Expected an exported catalog array');
    const tabs = USER_PRIVILEGE_FORM_CATALOG_SEED.filter(row => EMPLOYEE_FORM_TAB_FORM_KEYS.includes(row.form));
    const operations = [];
    for (const tab of tabs) {
        const same = existing.find(row => row.form === tab.form);
        if (existing.some(row => row.form !== tab.form && row.sidebarOrder === tab.sidebarOrder))
            throw new Error(`Catalog order collision: ${tab.sidebarOrder}`);
        if (same) {
            if (['formLabel', 'sidebarOrder', 'active', 'showInPrivileges'].some(key => same[key] !== tab[key]))
                throw new Error(`Existing tab metadata needs separate review: ${tab.form}`);
            continue;
        }
        operations.push({ updateOne: { filter: { form: tab.form }, update: { $setOnInsert: tab }, upsert: true } });
    }
    return { mode: 'plan-only', collection: 'User_Privilege_Form_Catalog', operations,
        userPrivilegeWrites: 0, existingFlagChanges: 0 };
}
if (require.main === module) {
    const file = process.argv[2];
    console.log(JSON.stringify(buildEmployeeTabCatalogPlan(file ? JSON.parse(fs.readFileSync(file, 'utf8')) : []), null, 2));
}
module.exports = { buildEmployeeTabCatalogPlan };
