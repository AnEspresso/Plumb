'use strict';
/* money-checks/mutation-report.cjs <report.json>... : prints each Stryker run's mutation score and every planted bug
   that survived (file:line, the function it is in, what was changed), and appends the same as Markdown to the GitHub
   job summary when $GITHUB_STEP_SUMMARY is set. Report only: it exits 0 whatever the score (Peter 12/9: report a low
   score, do not block on it yet). It exits 1 only when a report is missing or unreadable (the run itself broke). */
const fs = require('fs');
const path = require('path');

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node money-checks/mutation-report.cjs <mutation.json>...'); process.exit(2); }

/* the function a line is in: the nearest "function name(" or "name(...){" at or above it */
function fnAt(src, line) {
  const L = src.split('\n');
  for (let i = Math.min(line, L.length) - 1; i >= 0; i--) {
    const m = /^\s*(?:async\s+)?function\s+([\w$]+)\s*\(/.exec(L[i]) || /^\s{2}(?:async\s+)?([\w$]+)\s*\([^)]*\)\s*\{/.exec(L[i]) || /^(?:const|let|var)\s+([\w$]+)\s*=/.exec(L[i]);
    if (m && !/^(if|for|while|switch|catch|return|else|do|try)$/.test(m[1])) return m[1];
  }
  return '?';
}
const short = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; };

let md = '', broken = 0;
for (const f of files) {
  let rep;
  try { rep = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { console.error('mutation report: cannot read ' + f + ': ' + e.message); broken++; continue; }
  const name = path.basename(f, '.json');
  const all = [], survived = [];
  for (const [file, fr] of Object.entries(rep.files || {})) {
    const src = fr.source || '';
    for (const m of fr.mutants || []) {
      all.push(m);
      if (m.status === 'Survived' || m.status === 'NoCoverage') {
        const line = m.location.start.line, col = m.location.start.column;
        const orig = src.split('\n')[line - 1] || '';
        const endCol = m.location.end.line === line ? m.location.end.column : orig.length + 1;
        survived.push({ file, line, col, fn: fnAt(src, line), mutator: m.mutatorName, was: orig.slice(col - 1, endCol - 1), now: m.replacement, status: m.status });
      }
    }
  }
  const n = s => all.filter(m => m.status === s).length;
  const killed = n('Killed') + n('Timeout');
  const valid = all.filter(m => !['CompileError', 'RuntimeError', 'Ignored'].includes(m.status)).length;
  const score = valid ? (100 * killed / valid) : 0;
  const byFn = {};
  survived.forEach(s => { byFn[s.fn] = (byFn[s.fn] || 0) + 1; });
  const head = 'Mutation score (' + name + '): ' + score.toFixed(2) + '%  (' + killed + ' of ' + valid + ' planted bugs caught; ' + survived.length + ' survived'
    + (n('Timeout') ? ', ' + n('Timeout') + ' by timeout' : '') + (n('RuntimeError') + n('CompileError') ? ', ' + (n('RuntimeError') + n('CompileError')) + ' did not run' : '') + ')';
  console.log('\n' + head);
  console.log('Survivors by function: ' + Object.entries(byFn).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + v).join(', '));
  survived.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col)
    .forEach(s => console.log('  SURVIVED ' + s.file + ':' + s.line + ':' + s.col + ' [' + s.fn + '] ' + s.mutator + ': ' + short(s.was, 70) + '  ->  ' + short(s.now, 70)));
  md += '### ' + head + '\n\n';
  md += '| Function | Survived |\n|---|---|\n' + Object.entries(byFn).sort((a, b) => b[1] - a[1]).map(([k, v]) => '| `' + k + '` | ' + v + ' |').join('\n') + '\n\n';
  md += '<details><summary>Every surviving planted bug (' + survived.length + ')</summary>\n\n| Where | Function | Kind | Was | Planted |\n|---|---|---|---|---|\n'
    + survived.map(s => '| ' + s.file + ':' + s.line + ' | `' + s.fn + '` | ' + s.mutator + ' | `' + short(s.was, 60).replace(/\|/g, '\\|').replace(/`/g, "'") + '` | `' + short(s.now, 60).replace(/\|/g, '\\|').replace(/`/g, "'") + '` |').join('\n')
    + '\n\n</details>\n\n';
}
if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Money mutation test (report only)\n\n' + md); } catch (e) { /* the log has it */ } }
if (process.env.MONEY_REPORT_MD) { try { fs.writeFileSync(process.env.MONEY_REPORT_MD, md); } catch (e) { /* the log has it */ } }
process.exit(broken ? 1 : 0);
