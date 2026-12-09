'use strict';
// New executions identify their actual rules. Historical invalidation remains
// separately controlled: do not globally stale existing periods without an
// approved impact inventory and an explicit reassessment command.
module.exports = Object.freeze({ CALCULATION_SEMANTICS_VERSION:'employment-calculation-semantics:v7' });
