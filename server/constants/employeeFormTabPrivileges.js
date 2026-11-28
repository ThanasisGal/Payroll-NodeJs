'use strict';

/** Canonical privilege form keys for employee maintenance tabs (add/edit). */
const EMPLOYEE_FORM_TABS = Object.freeze([
    { form: 'ErgazomenoiTabStathera', key: 'stathera', label: 'Σταθερά Στοιχεία', sectionOrder: 1 },
    { form: 'ErgazomenoiTabApodoxes', key: 'apodoxes', label: 'Αποδοχές', sectionOrder: 2 },
    { form: 'ErgazomenoiTabKrathseis', key: 'krathseis', label: 'Κρατήσεις', sectionOrder: 3 },
    { form: 'ErgazomenoiTabAllodapoi', key: 'allodapoi', label: 'Αλλοδαποί', sectionOrder: 4 },
    { form: 'ErgazomenoiTabKatartish', key: 'katartish', label: 'Επαγγ. Κατάρτιση', sectionOrder: 5 },
    { form: 'ErgazomenoiTabDiafora', key: 'diafora', label: 'Διάφορα', sectionOrder: 6 },
    { form: 'ErgazomenoiTabOraria', key: 'oraria', label: 'Ωράρια', sectionOrder: 7 },
    { form: 'ErgazomenoiTabIstoriko', key: 'istoriko', label: 'Ιστορικό', sectionOrder: 8 }
]);

const EMPLOYEE_FORM_TAB_BY_KEY = Object.freeze(
    Object.fromEntries(EMPLOYEE_FORM_TABS.map((tab) => [tab.key, tab]))
);

const EMPLOYEE_FORM_TAB_FORM_KEYS = Object.freeze(EMPLOYEE_FORM_TABS.map((tab) => tab.form));

const PARENT_EMPLOYEE_FORM = 'Ergazomenoi';

module.exports = {
    EMPLOYEE_FORM_TABS,
    EMPLOYEE_FORM_TAB_BY_KEY,
    EMPLOYEE_FORM_TAB_FORM_KEYS,
    PARENT_EMPLOYEE_FORM
};