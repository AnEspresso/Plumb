/* Load with NODE_OPTIONS=--require so a test runs the way CI runs it: with no installed packages.
 *
 * Why (docs/audits/2026-12-25-failure-evals.md, E1): the guard jobs in CI run the harness and functions tests with no
 * npm ci. A test that needs jsdom or any other package passes on a computer that has node_modules and fails in CI, so a run
 * pushed, CI failed, and a whole retry run was spent. This refuses any module that resolves inside a node_modules folder,
 * for require and for import, in the test and in every program the test starts (NODE_OPTIONS is inherited).
 *
 * Plain Node, no packages. Node 22.15 and later use module.registerHooks; an older Node falls back to the CommonJS resolver.
 */
'use strict';
const Module = require('module');

const INSIDE = /[\\/]node_modules[\\/]/;
const refuse = (spec) => {
  const e = new Error(`Cannot find module '${spec}' (this test runs in a CI job with no installed packages)`);
  e.code = 'MODULE_NOT_FOUND';
  return e;
};

if (typeof Module.registerHooks === 'function') {
  Module.registerHooks({
    resolve(spec, ctx, next) {
      const r = next(spec, ctx);
      if (INSIDE.test(decodeURIComponent(String(r.url || '')))) throw refuse(spec);
      return r;
    },
  });
} else {
  const orig = Module._resolveFilename;
  Module._resolveFilename = function (spec, ...rest) {
    const file = orig.call(this, spec, ...rest);
    if (INSIDE.test(file)) throw refuse(spec);
    return file;
  };
}
