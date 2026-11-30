'use strict';
// Types for explicit, approved history edits; reconstruction rules stay separate.
const C = require('./employeeHistoryAutomaticReconstructionContract');
module.exports = Object.freeze({ ...C.PROFILE_FIELD_TYPES,
    [C.CHANGE]: 'Date', [C.START]: 'Date', [C.END]: 'Date', [C.CONTRACT_END]: 'Date',
    hmeromhnia_allaghs_orarioy_apo: 'Date', hmeromhnia_allaghs_orarioy_eos: 'Date',
    afora_proslhpsh: 'Boolean', afora_allagh_oron_ergasias: 'Boolean', afora_allagh_dialleimatos: 'Boolean' });
