'use strict';

// Server-owned field ownership, aligned with the Add/Edit tab bodies.
const TAB_FIELDS = Object.freeze({
    "apodoxes": [
        "eidikothta_symbashs",
        "eidikothta_symbashs_stathera",
        "eidikothta_symbashs_table",
        "kathgoria_symbashs",
        "kathgoria_symbashs_stathera",
        "kathgoria_symbashs_table",
        "kodikosSymbashs_Kathgorias_Eidikothtas",
        "nomimoHmeromisthio",
        "nomimoOromisthio",
        "nomimosMisthos",
        "pragmatikoHmeromisthio",
        "pragmatikoOromisthio",
        "pragmatikosMisthos",
        "reCalcButton",
        "symbash",
        "symbash_stathera",
        "synolo_symbashs",
        "synolo_symbashs_basei_oron_ergasias"
    ],
    "krathseis": [
        "astheneia_xoris_efka",
        "astheneia_xoris_efka_stathera",
        "epikoyrikh_xoris_efka",
        "epikoyrikh_xoris_efka_stathera",
        "idiothta_sto_ergo_39",
        "idiothta_sto_ergo_39_stathera",
        "krathseis_table"
    ],
    "allodapoi": [
        "adeia_diamonhs_me_amesh_prosbash_gia_ergasia",
        "adeia_diamonhs_xwris_amesh_prosbash_gia_ergasia",
        "adeia_eisodoy_gia_epoxikh_apasxolhsh",
        "apo_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh",
        "arithmos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia",
        "arithmos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia",
        "arithmos_adeias_eisodoy_gia_epoxikh_apasxolhsh",
        "eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia",
        "eidos_adeias_diamonhs_me_amesh_prosbash_gia_ergasia_stathera",
        "eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia",
        "eidos_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia_stathera",
        "eos_hmeromhnia_eisodoy_gia_epoxikh_apasxolhsh",
        "hmeromhnia_lhxhs_adeias_diamonhs_me_amesh_prosbash_gia_ergasia",
        "hmeromhnia_lhxhs_adeias_diamonhs_xwris_amesh_prosbash_gia_ergasia"
    ],
    "katartish": [
        "allo_proson",
        "antikeimeno_katartishs",
        "diarkeia_se_ores",
        "epaggelmatikh_katartish",
        "etos_apokthshs",
        "foreas_katartishs",
        "foreas_katartishs_stathera",
        "gnosh_ypologiston",
        "katartish_apo",
        "katartish_eos",
        "thematikh_enothta",
        "thematikh_enothta_stathera",
        "thematiko_pedio",
        "thematiko_pedio_stathera"
    ],
    "diafora": [
        "arithmos_apofashs_gia_omadikh_apolysh",
        "corrective_payroll_withholding_rate_percent",
        "epidosh_me_dikastiko_epimelhth",
        "hmeromhnia_apofashs_gia_omadikh_apolysh",
        "hmeromhnia_eggrafhs_proeidopoihshs",
        "hmeromhnia_epidoshs",
        "hmeromhnia_katabolhs_ths_apozhmioshs",
        "kataggelia_katopin_eggrafhs_proeidopoihshs",
        "omadikh_apolysh",
        "oros_sth_symbash_n_3986_2011",
        "oysiodeis_oroi",
        "oysiodeis_oroi_stathera",
        "paketo_apodoxon",
        "parathrhseis",
        "pososto_prosayxhshs_6hs_hmeras",
        "shmeioseis_apozhmioshs",
        "symfonhtheis_misthos_apasxolhseis",
        "symfonhtheis_misthos_genikos",
        "ypologismos_foroy"
    ]
});

const FORM_ALIASES = Object.freeze({
    eponymoHidden: 'eponymo', onomaHidden: 'onoma', afm_ergazomenoyHidden: 'afm',
    amka_ergazomenoyHidden: 'amka', kodikosHidden: 'kodikos',
    kataggelia_me_proeidopoihsh: 'afora_kataggelia_me_proeidopoihsh',
    hmnia_koinopoihshs_kataggelias: 'hmeromhnia_koinopoihshs_kataggelias',
    logos_peratoshs_stathera: 'logos_peratosis', parathrhseis_peratoshs: 'parathrhseis_peratosis',
    parathrhseis_efarmosteas_sse: 'efarmostea_sse_parathrhseis',
    evelikth_proselefsh_edit: 'evelikth_proselefsh', evelikth_proselefsh_add: 'evelikth_proselefsh',
    symbash_table: 'symbash', kathgoria_symbashs_table: 'kathgoria_symbashs', eidikothta_symbashs_table: 'eidikothta_symbashs',
    tmp_kpk_efka_stathera: 'kpk_efka_basei_symbashs'
});
function canonicalField(field) {
    return FORM_ALIASES[field] || field.replace(/^select_(krathsh_\d+)$/, '$1').replace(/^kathgoria_ergasias_st(?:h)?athera_(\d+)$/, 'kathgoria_ergasias_$1').replace(/_stathera$|Hidden$|_hidden$/, '');
}
function tabForField(field) {
    const canonical = canonicalField(field);
    if (/^(?:stoixeio_symbashs|poso_symbashs|poso_symbashs_basei_oron_ergasias|times_symbashs|times_symbashs_basei_oron_ergasias)_\d+$/.test(canonical) ||
        /^(?:extra_apodoxes_calc_mode|synolo_symbashs|nomimosMisthos|nomimoHmeromisthio|nomimoOromisthio|pragmatikosMisthos|pragmatikoHmeromisthio|pragmatikoOromisthio)$/.test(canonical)) return 'apodoxes';
    if (/^krathsh_\d+$/.test(canonical)) return 'krathseis';
    if (/^allh_glossa_\d+$/.test(canonical)) return 'katartish';
    if (/^(?:arxeio_nomimopoihtikon_eggrafon|allodapoi_pdf)/.test(canonical)) return 'allodapoi';
    if (/^(?:arxeio_apodoxhs_oron_atomikhs_symbashs|arxeio_apodoxhs_oysiodon_oron|arxeio_atomikhs_symbashs|arxeio_oysiodeis_oroi)/.test(canonical)) return 'diafora';
    if (/^(?:(?:apo_ora|eos_ora|dialleima_apo_ora|dialleima_eos_ora)_\d+_\d+|(?:workDate|hmeromhnia|repo|adeia|astheneia|argia|kathgoria_adeias|kathgoria_ergasias|perigrafh_argias)_?\d+)$/.test(canonical) ||
        /hours_day_\d+$/.test(canonical) || ['employee_draft_schedule', 'orariaData'].includes(canonical)) return 'oraria';
    if (/^(?:employee_history|employee_pending_history|istorikoData)/.test(canonical)) return 'istoriko';
    for (const [key, fields] of Object.entries(TAB_FIELDS)) {
        if (fields.some(name => canonicalField(name) === canonical)) return key;
    }
    return 'stathera';
}
module.exports = { TAB_FIELDS, FORM_ALIASES, canonicalField, tabForField };
