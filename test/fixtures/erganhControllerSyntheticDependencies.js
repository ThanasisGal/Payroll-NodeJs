'use strict';

const acorn = require('acorn');
const fs = require('node:fs');
const Module = require('node:module');
const controllerFile = require.resolve('../../server/controllers/ergazomenoi/erganhController');
const source = fs.readFileSync(controllerFile, 'utf8');
const ast = acorn.parse(source, { ecmaVersion: 'latest' });
const functions = new Map(), imports = new Map();
for (const node of ast.body) {
    if (node.type === 'FunctionDeclaration') functions.set(node.id.name, node);
    if (node.type !== 'VariableDeclaration') continue;
    for (const declaration of node.declarations) {
        const call = declaration.init;
        if (call?.type !== 'CallExpression' || call.callee.name !== 'require' ||
            typeof call.arguments[0]?.value !== 'string') continue;
        if (declaration.id.type === 'ObjectPattern') {
            for (const property of declaration.id.properties)
                imports.set(property.value.name, [call.arguments[0].value, property.key.name]);
        } else if (declaration.id.type === 'Identifier')
            imports.set(declaration.id.name, [call.arguments[0].value, null]);
    }
}

// Compose real transitive helpers while retaining the caller's synthetic model
// I/O. Tests must supply all reachable models and keep their MongoDB guard active.
function completeControllerDependencies(body, dependencies) {
    const deps = { ...dependencies }, selected = new Map();
    const native = Module.createRequire(controllerFile);
    if (!('require' in deps)) deps.require = native;
    function visit(node) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Identifier' && !(node.name in deps) && !selected.has(node.name)) {
            if (functions.has(node.name)) {
                const fn = functions.get(node.name);
                selected.set(node.name, fn);
                visit(fn);
            } else if (imports.has(node.name)) {
                const [file, key] = imports.get(node.name), imported = native(file);
                deps[node.name] = key ? imported[key] : imported;
            }
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else if (value && typeof value === 'object') visit(value);
        }
    }
    visit(acorn.parse(body, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }));
    if (selected.size) {
        const code = [...selected.values()].map(node => source.slice(node.start, node.end)).join('\n');
        Object.assign(deps, Function(...Object.keys(deps), code + '\nreturn {' +
            [...selected.keys()].join(',') + '};')(...Object.values(deps)));
    }
    return deps;
}

module.exports = { completeControllerDependencies };
