'use strict';
const acorn = require('acorn');

// Select complete real helper dependencies for isolated presentation tests.
// Explicit browser/fixture state remains supplied by the calling test.
function frontendSyntheticFunctions(source, roots, provided = [], body = '') {
    const ast = acorn.parse(source, { ecmaVersion: 'latest' });
    const functions = new Map(ast.body.filter(node => node.type === 'FunctionDeclaration')
        .map(node => [node.id.name, node]));
    for (const statement of ast.body.filter(node => node.type === 'VariableDeclaration')) {
        for (const declaration of statement.declarations) {
            const value = declaration.init;
            const literal = node => ['Literal', 'ObjectExpression', 'ArrayExpression'].includes(node?.type);
            if (declaration.id.type === 'Identifier' && (!value || literal(value) ||
                value.type === 'NewExpression' && ['Map', 'Set'].includes(value.callee.name) && !value.arguments.length ||
                value?.type === 'CallExpression' && value.callee.object?.name === 'Object' &&
                value.callee.property?.name === 'freeze' && literal(value.arguments[0]))) {
                functions.set(declaration.id.name, { ...declaration, type: 'VariableDeclaration',
                    declarationSource: statement.kind + ' ' + source.slice(declaration.start, declaration.end) + ';' });
            }
        }
    }
    const selected = new Map(), supplied = new Set(provided);
    const bodyAst = body ? acorn.parse(body, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }) : null;
    for (const node of bodyAst?.body || []) {
        if (node.type === 'FunctionDeclaration') supplied.add(node.id.name);
        if (node.type === 'VariableDeclaration')
            node.declarations.forEach(declaration => supplied.add(declaration.id.name));
    }
    function visit(node) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Identifier' && functions.has(node.name) &&
            !selected.has(node.name) && !supplied.has(node.name)) {
            const fn = functions.get(node.name);
            selected.set(node.name, fn);
            visit(fn);
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    }
    roots.forEach(name => visit({ type: 'Identifier', name }));
    if (bodyAst) visit(bodyAst);
    return [...selected.values()].reverse().map(node => node.declarationSource || source.slice(node.start, node.end)).join('\n');
}
module.exports = { frontendSyntheticFunctions };
