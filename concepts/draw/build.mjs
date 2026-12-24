/* Draws the Concept A houses.
 *   node concepts/draw/build.mjs      all three
 *   node concepts/draw/build.mjs 1    house 1 only: the live home page
 * House 1 is the live home page (#490): its drawing, line weights, pins and first record are written into the marked blocks of
 * index.html, and the rest of that page is edited by hand. concepts/concept-a-house-1.html is kept as Peter picked it, with the
 * garage wing, and is no longer rebuilt. Houses 2 and 3 are still whole concept pages around concepts/concept-a.html.
 * The house data (every dimension, in inches) lives in house-1.mjs, house-2.mjs and house-3.mjs. scripts/build-site.sh never
 * copies concepts/, so nothing in this folder is public. */
import { readFileSync, writeFileSync } from 'node:fs';
import { GRADE, feet, Sheet } from './sheet.mjs';

const dir = new URL('../', import.meta.url);
const base = readFileSync(new URL('concept-a.html', dir), 'utf8');
const TOP = 108, H = 480; /* the sheet: 36'-0" of sky above grade, 4'-0" below it for the dimension string */

const swap = (s, a, b) => { if (s.split(a).length !== 2) throw new Error(`concept-a.html changed: expected exactly one "${String(a).slice(0, 60)}"`); return s.replace(a, () => b); };
const between = (s, a, b, mid) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`concept-a.html changed: ${a.slice(0, 60)}`); return s.slice(0, i) + mid + s.slice(j); };

/* Line weights follow drafting practice: w3 outlines a mass against the sky, w2 its edges, w1 trim and frames, h1 and h2 texture. */
const css = `#elev path{fill:none;stroke:none;stroke-linecap:round;stroke-linejoin:round}#elev .w0,#elev .w1,#elev .w2,#elev .w3{stroke:var(--ln)}
#elev .w3{stroke-width:2.3;stroke-linejoin:miter}#elev .w2{stroke-width:1.15}#elev .w1{stroke-width:.6}#elev .w0{stroke-width:.4}
#elev .h1,#elev .h2{stroke:var(--ln);stroke-width:.4;opacity:.42}#elev .h2{opacity:.6}#elev .rj{stroke:var(--rl);opacity:.7}
#elev .nf{fill:none}#elev .tr{fill:var(--tr)}#elev .fr{fill:var(--fr)}#elev .frw{fill:var(--frw)}#elev .gl{fill:var(--gl)}#elev .gt{fill:var(--gt);opacity:.34}#elev .cu{fill:var(--cu);opacity:.6}#elev .sn{fill:var(--sn);opacity:.34}
#elev .ss{stroke:var(--ss);stroke-width:.5;opacity:.6}#elev .mu{stroke:var(--fr);stroke-width:1.15}#elev .muw{stroke:var(--frw);stroke-width:1.15}
#elev .sh{fill:#1B1410;opacity:var(--sh)}#elev .sh2{fill:#1B1410;opacity:var(--sh2)}#elev .gsh{fill:#1B1410;opacity:.17}
#elev .stm{fill:var(--mo)}#elev .sts{stroke:var(--ln);stroke-width:.3}#elev .st0{fill:var(--s0)}#elev .st1{fill:var(--s1)}#elev .st2{fill:var(--s2)}#elev .st3{fill:var(--s3)}
#elev .li2m,#elev .lm,#elev .lw3{fill:var(--lm)}#elev .li2s{stroke:var(--ln);stroke-width:.25;stroke-opacity:.28}#elev .li20,#elev .li22{fill:var(--lm)}#elev .li21{fill:var(--l1)}#elev .li23{fill:var(--l2)}
#elev .cp{fill:var(--cp)}#elev .bb{fill:var(--bb)}#elev .b2{fill:var(--b2)}#elev .lp{fill:var(--lp)}#elev .cd{fill:var(--cd)}#elev .tl{fill:#fff;opacity:var(--tl)}#elev .td{fill:#1B1410;opacity:.09}
#elev .sl{fill:var(--sl)}#elev .sla{fill:#fff;opacity:var(--sla)}#elev .slb{fill:#000;opacity:.13}
#elev .mt{fill:var(--mt)}#elev .mtl{stroke:var(--mtl);stroke-width:.9}#elev .mth{stroke:var(--mth);stroke-width:.5;opacity:.6}
#elev .cu2{fill:var(--co)}#elev .cu2l{stroke:var(--col);stroke-width:.9}#elev .cu2h{stroke:var(--coh);stroke-width:.5;opacity:.7}
#elev .fa{fill:var(--fa)}#elev .tb{fill:var(--tb)}#elev .tbd{fill:var(--tbd)}#elev .dr{fill:var(--dr)}#elev .bf{fill:var(--cc)}#elev .ir{fill:var(--ir)}#elev .li{fill:var(--li)}
#elev .cp3{fill:var(--cp3)}#elev .in1{fill:var(--in1);opacity:.5}#elev .in2{stroke:var(--in2);stroke-width:.5;opacity:.6}#elev .in3{stroke:var(--fr);stroke-width:.8;opacity:.75}
#elev .lf,#elev .lk{stroke:var(--lf);stroke-width:.9;opacity:.85}#elev .lk{stroke:var(--lk)}#elev .lw{fill:var(--lw);opacity:.93}#elev .lw2{fill:var(--lw);opacity:.95}#elev .lws circle{fill:var(--lw);opacity:.13}
#elev .bko{stroke:var(--ln)}#elev .bki{stroke:var(--bk)}#elev .tk{fill:var(--bk)}
#elev .pe0{fill:var(--pe0)}#elev .pe1{fill:var(--pe1)}#elev .pe2{fill:var(--pe2)}#elev .pe3{fill:var(--pe3)}#elev .pe4{fill:var(--pe4)}#elev .pe5{fill:var(--pe5)}#elev .pel{stroke:#1B1916;stroke-width:.4;opacity:.45}#elev .pes{fill:#140E08;opacity:.26}
#elev .oak .l0{stroke:var(--ln);stroke-width:.35;opacity:.55}#elev .oak .l1{stroke:var(--ln);stroke-width:.8}#elev .oak .leaf{stroke:var(--lf);stroke-width:1.1;opacity:.75}#elev .lwash circle{fill:var(--lw);opacity:.1}
#elev .oak path.bk{stroke:var(--ln);fill:var(--ln)}#elev .oak path.bf{stroke:var(--bk);fill:var(--bk)}#elev .oak path.bk[style],#elev .oak path.bf[style]{fill:none}
`;
const DAY = { lm: '#F3EDE0', l1: '#EFE8D9', l2: '#F7F2E8', cp3: '#4A3F33', in1: '#5C5548', in2: '#6A6255', ln: '#1B1916', tr: '#FBF9F4', fr: '#25221E', frw: '#6F5638', gl: '#A9B6B6', gt: '#3F4B4D', cu: '#F6F0E2', sn: '#fff', ss: '#CFC6B5', sh: '.2', sh2: '.36', mo: '#B9AD98', s0: '#DAD0BD', s1: '#CFC3AD', s2: '#E3DBCB', s3: '#C6B9A2', cp: '#EBE4D6',
  bb: '#F7F3EA', b2: '#D5CCBA', lp: '#E9E2D3', cd: '#B98A58', tl: '.13', sl: '#5E574D', sla: '.1', rl: '#2A2620', mt: '#4B4640', mtl: '#24211D', mth: '#A89F90', co: '#A8683F', col: '#6B3D22', coh: '#E0AC83', fa: '#35302A', tb: '#A97C4C', tbd: '#7C5731', dr: '#8B5E34', cc: '#C9C3B7', ir: '#24211D', li: '#F2D9A6',
  lf: '#5F6A4A', lk: '#414B31', lw: '#A3AC86', bk: '#CFC6B4', pe0: '#29211A', pe1: '#463B30', pe2: '#63523F', pe3: '#7A5442', pe4: '#9A7B5F', pe5: '#86704F' };
const NIGHT = { lm: '#38332B', l1: '#352F28', l2: '#3B362E', cp3: '#2B241D', in1: '#8A5A2B', in2: '#8A5A2B', ln: '#8F8573', tr: '#3A352E', fr: '#15130F', frw: '#3E3020', gl: '#F0BE72', gt: '#B9783A', cu: '#FFE3B0', sn: '#FFE9C4', ss: '#6B5637', sh: '.22', sh2: '.34', mo: '#2A2620', s0: '#3A352D', s1: '#353028', s2: '#403A31', s3: '#312C25', cp: '#464036',
  bb: '#36312A', b2: '#2D2923', lp: '#302B25', cd: '#4A3723', tl: '.04', sl: '#221F1B', sla: '.04', rl: '#4A443A', mt: '#1F1C18', mtl: '#0F0D0B', mth: '#5A5245', co: '#4A2E1D', col: '#28180E', coh: '#8A6040', fa: '#4B4439', tb: '#5A4229', tbd: '#3E2D1B', dr: '#6B4826', cc: '#34302A', ir: '#0E0C0A', li: '#FFE0A0',
  lf: '#5C6748', lk: '#3C452E', lw: '#38402B', bk: '#3E382F', pe0: '#0F0D0B', pe1: '#1C1813', pe2: '#2A231A', pe3: '#35231A', pe4: '#4A3A2A', pe5: '#3B3020' };
const vars = (o) => Object.entries(o).map(([k, v]) => `--${k}:${v}`).join(';');
const dots = '<div class="trk" aria-hidden="true">' + '<i></i>'.repeat(5) + '</div>';

const trackAt = (k) => { let n = 0; return dots.replace(/<i>/g, () => { n++; return k === 5 || n < k ? '<i class="on">' : n === k ? '<i class="now">' : '<i>'; }); }; /* part 1 always has a track */

/* Concept A's own oak, moved along the grade line. */
export const oak = (dx, k = 1) => {
  const a = base.indexOf('<g class="oak">'), b = base.indexOf('</g>\n<g class="house">', a);
  if (a < 0 || b < 0) throw new Error('concept-a.html changed: no oak');
  const move = k === 1 ? `translate(${dx})` : `translate(${+dx.toFixed(2)} ${+(GRADE * (1 - k)).toFixed(2)}) scale(${k})`;
  return `<!-- The oak at the drive: about ${Math.round(32 * k)}'-0" tall --><g class="oak"><g transform="${move}">${base.slice(a + 15, b)}</g></g>`;
};

/* On a phone the drawing slides to the part you tap, and a number outside the view is hidden. Every number must be reachable from
 * every other one by tapping what is on screen, on any phone from 320 to 760 px wide. The view math matches box() and place(). */
const PHONE = { h: 446, px: 316 };
function reachable(n, parts) {
  for (let w = 320; w <= 760; w += 10) {
    const view = PHONE.h * w / PHONE.px;
    const sees = (p) => parts.filter((q) => { const l = (q.at[0] - (p.look ?? p.at[0]) + view / 2) / view; return l >= 0.03 && l <= 0.97; });
    for (const from of parts) {
      const got = new Set([from]);
      for (const p of got) sees(p).forEach((q) => got.add(q));
      if (got.size < parts.length) throw new Error(`house ${n}: at ${w} px a thumb that starts on "${from.label}" cannot reach ${parts.filter((p) => !got.has(p)).map((p) => p.label).join(', ')}`);
    }
  }
}

/* The drawing itself, its dimension marks and its scale note. */
function drawing(n, house) {
  const S = new Sheet(house.x0, `h${n}`);
  house.draw(S, oak);
  const D = new Sheet(house.x0, `h${n}d`);
  D.scalebar(house.bar ?? 40).dims(house.stops).datums(house.datums, (house.w ?? 1440) - 94);
  const art = `<!--
  FRONT ELEVATION, HOUSE ${n}: ${house.name}
  SCALE GRID: 12 px = 1'-0", so 1 px = 1 inch. Finished grade is y = ${GRADE}. Height above grade in inches = ${GRADE} - y.
${house.schedule.map(([a, b]) => `  ${a.padEnd(26)}${b}`).join('\n')}
-->
<defs>${S.defs.join('')}</defs>
${S.out.join('\n')}`;
  return { art, dims: D.out.join('') };
}

/* The live home page: only the text between the markers in index.html changes. */
function home(house) {
  const { art, dims } = drawing(1, house), W = house.w, top = 126, h = 588 - top; /* 34'-6" of sky, 4'-0" below grade */
  const file = new URL('../index.html', dir);
  let s = readFileSync(file, 'utf8');
  const put = (name, open, close, text) => {
    const a = `${open} ${name}:start ${close}`, b = `${open} ${name}:end ${close}`;
    if (s.split(a).length !== 2 || s.split(b).length !== 2) throw new Error(`index.html needs exactly one ${name}:start and one ${name}:end`);
    s = s.slice(0, s.indexOf(a) + a.length) + `\n${text}\n` + s.slice(s.indexOf(b));
  };
  put('elevation-css', '/*', '*/', `${css}.day{${vars({ ...DAY, ...house.day })}}\n.night{${vars({ ...NIGHT, ...house.night })}}`);
  put('elevation', '<!--', '-->', `<svg viewBox="0 ${top} ${W} ${h}" role="img" aria-label="${house.alt}">
<g id="elev">${art}</g>
<path class="grade" d="M-900 ${GRADE}H2400"/>
<g class="dims">${dims}</g>
</svg>
${house.parts.map((p, i) => `<button class="pin" type="button" data-id="${p.id}" style="left:${((house.x0 + p.at[0]) / W * 100).toFixed(2)}%;top:${((GRADE - p.at[1] - top) / h * 100).toFixed(2)}%" aria-pressed="${i === 0}" aria-label="${i + 1} ${p.label}"><span>${i + 1}</span></button>`).join('\n')}`);
  const rec = Object.fromEntries(house.parts.map(({ id, at, look, label, ...r }) => [id, r]));
  put('elevation-parts', '/*', '*/', `  var parts=${JSON.stringify(rec, null, 1).replace(/\n\s{2,}/g, '').replace(/\n\s?/g, '\n    ').replace(/\n {4}}$/, '\n  }')};`);
  writeFileSync(file, s.replace(/[ \t]+$/gm, ''));
  return s.length;
}

function page(n, house) {
  reachable(n, house.parts);
  const { art, dims } = drawing(n, house);
  let s = base;
  s = swap(s, '<title>SitePlumb concept A: Architectural Editorial</title>', `<title>SitePlumb concept A, house ${n}: ${house.name}</title>`);
  s = between(s, '#elev path{fill:none', '.grade{stroke', `${css}.day{${vars({ ...DAY, ...house.day })}}\n.night{${vars({ ...NIGHT, ...house.night })}}\n`);
  s = swap(s, '.dimt{font:500 11.5px var(--sans);fill:#5C564C;letter-spacing:.01em}', '.dimf{fill:#8C8475}\n.dimt{font:500 11px var(--sans);fill:#5C564C;letter-spacing:.01em}');
  s = between(s, '<svg id="cam"', '<button class="pin"', `<svg id="cam" viewBox="0 ${TOP} 1440 ${H}" preserveAspectRatio="xMidYMax slice" role="img" aria-label="${house.alt}">
        <g id="elev">${art}</g>
        <path class="grade" d="M-900 ${GRADE}H2400"/>
        <g class="dims">${dims}</g>
      </svg>
      `);
  const pins = house.parts.map((p, i) => {
    const X = house.x0 + p.at[0], Y = GRADE - p.at[1];
    return `<button class="pin" type="button" data-id="${p.id}" data-x="${X}" data-y="${Y}" style="left:${(X / 14.4).toFixed(2)}%;top:${((Y - TOP) / H * 100).toFixed(2)}%" aria-pressed="${i === 0}" aria-label="${i + 1} ${p.label}"><span>${i + 1}</span></button>`;
  }).join('');
  s = between(s, '<button class="pin"', '\n    </div>\n    <dl', pins);
  const f = house.parts[0];
  s = between(s, '<dl class="tb" id="tb"', '<p class="cap">', `<dl class="tb" id="tb" aria-live="polite">
      <div><dt>288 Calderwood Ln</dt><dd id="tb-r">${f.r}</dd></div>
      <div class="w2"><dt id="tb-c">${f.c}</dt><dd id="tb-i">${f.i}</dd></div>
      <div><dt id="tb-pl">${f.pl}</dt><dd id="tb-p">${f.p}</dd></div>
      <div><dt id="tb-al">${f.al}</dt><dd id="tb-a">${f.a}</dd></div>
      <div class="full"><dt id="tb-s">${f.s}</dt><dd class="ap" id="tb-t">${trackAt(f.k)}</dd></div>
    </dl>
    `);
  s = swap(s, '<span>From the live example build. The names and numbers are made up.</span>', '<span>An example record. The names and numbers are made up.</span>');
  s = swap(s, '<svg viewBox="0 156 1440 386" aria-hidden="true">', `<svg viewBox="0 ${TOP} 1440 ${GRADE + 2 - TOP}" aria-hidden="true">`);
  /* the script: this house's records, its phone view, and a title block that can hold a note or a packet as well as a price */
  const rec = Object.fromEntries(house.parts.map((p) => [p.id, { r: p.r, c: p.c, i: p.i, pl: p.pl, p: p.p, al: p.al, a: p.a, s: p.s, k: p.k || 0, t: p.t || '', x: house.x0 + (p.look ?? p.at[0]) }]));
  s = between(s, '  var parts={', '  var draw=$(', `  var parts=${JSON.stringify(rec, null, 1).replace(/\n\s{2,}/g, '').replace(/\n\s?/g, '\n    ').replace(/\n {4}}$/, '\n  }')};\n  var dots='${dots}';\n`);
  s = swap(s, 'cur=746,', `cur=${rec[f.id].x},`);
  s = swap(s, 'return {x:0,y:156,w:1440,h:432};', `return {x:0,y:${TOP},w:1440,h:${H}};`);
  s = swap(s, 'var h=402,', `var h=${PHONE.h},`);
  s = swap(s, "y:166,w:w,h:h}", `y:${TOP - 4},w:w,h:h}`);
  s = swap(s, "$('tb-a').textContent=d.a;", "$('tb-al').textContent=d.al;$('tb-a').textContent=d.a;");
  s = between(s, "    var dots=$('tb-t')", '    pan(d.x);', `    if(!d.k){$('tb-t').textContent=d.t;}else{$('tb-t').innerHTML=dots;
    $('tb-t').querySelectorAll('.trk i').forEach(function(i,n){n++;i.className=d.k===5||n<d.k?'on':n===d.k?'now':''});}
`);
  s = s.replace('.draw{height:300px}.draw svg{height:300px;width:100%}', `.draw{height:${PHONE.px}px}.draw svg{height:${PHONE.px}px;width:100%}`);
  writeFileSync(new URL(`concept-a-house-${n}.html`, dir), s.replace(/[ \t]+$/gm, ''));
  return s.length;
}

const only = process.argv[2];
for (const n of [1, 2, 3]) {
  if (only && only !== String(n)) continue;
  const { default: house } = await import(`./house-${n}.mjs`);
  console.log(`house ${n}: ${feet(house.stops.at(-1) - house.stops[0])} wide, ${Math.round((n === 1 ? home(house) : page(n, house)) / 1024)} KB`);
}
