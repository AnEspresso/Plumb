/* The environment a harness test must give to git (and to any child that runs git).
 *
 * Why: run 49681598533 warned that "a harness test pushed toward GitHub main". In the Claude job, the step "Arm the push
 * credential" writes git settings into GITHUB_ENV (GIT_CONFIG_COUNT and its KEY and VALUE pairs): a credential helper
 * that holds the push token, and remote.origin.pushurl set to the real repository on github.com. A test that ran
 * `git push origin main` against a throwaway local "origin" inherited that environment, and git sent the push to the
 * real repository (the pushurl beats the url). Nothing landed only because the throwaway history was not a descendant of
 * the real main, so GitHub refused it. This helper strips every such setting, so a test can only reach what it built.
 *
 * Use it for every git command in a harness test: env: cleanGitEnv(). scripts/harness-tests/harnessNoRealPush.test.js
 * fails if a test that runs git does not.
 */
'use strict';

const DROP = /^(GIT_CONFIG_(COUNT|PARAMETERS|KEY_\d+|VALUE_\d+|GLOBAL|SYSTEM)|GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|GIT_ASKPASS|SSH_ASKPASS|GIT_SSH|GIT_SSH_COMMAND|GIT_EXEC_PATH|GIT_TRACE.*|GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|CLAUDE_PUSH_TOKEN|CLAUDE_PUSH_ARMED)$/;

/* base: the environment to start from (default: this process's). extra: more variables to set after the clean. */
function cleanGitEnv(extra, base) {
  const out = {};
  const src = base || process.env;
  Object.keys(src).forEach((k) => { if (!DROP.test(k)) out[k] = src[k]; });
  return Object.assign(out, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
  }, extra || {});
}

module.exports = { cleanGitEnv, DROP };
