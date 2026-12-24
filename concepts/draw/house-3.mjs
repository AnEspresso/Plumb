/* HOUSE 3: European storybook, limestone, limewash and oak. Every number is inches from grade (y) or from the left corner (x). */
import { ft, rng } from './sheet.mjs';

const F1 = 21, C1 = F1 + ft(10), F2 = C1 + 14, P2 = F2 + ft(9); /* 21, 141, 155, 263 */
const HEAD1 = F1 + 96, HEAD2 = F2 + 90; /* 8'-0" and 7'-6" heads */

const W = { l: 168, r: 408, ridge: 288, t: 13, over: 12 }; /* the timbered gable, 20'-0" wide */
const wUnder = (x) => P2 + 120 - Math.abs(x - W.ridge); /* 12:12 */
const M = { l: 408, r: 720, wall: 171, half: ft(13) }; /* the main house, roof surface at the wall line */
const E = { l: 498, r: 630, c: 564, plate: 155, t: 11, over: 8 }; /* the entry gablet, 11'-0" wide, 5'-0" in front of the wall */
const eUnder = (x) => E.plate + 66 - Math.abs(x - E.c);
const P = { l: 720, r: 936, wall: 281 }; /* the hipped stone pavilion, 18'-0" wide */

const ASHLAR = { courses: [8, 10, 12, 12], len: [14, 30], rough: 0.25 };

function gutter(S, x, w, y) { S.rect('cu2 w1', x, y - 5, w, 5).segs('cu2h', [[x + 1, y - 1.6, x + w - 1, y - 1.6]]); }
function downspout(S, x, top) {
  S.rect('cu2 w1', x - 1.75, 6, 3.5, top - 6).poly('cu2 w1', [[x - 5, top + 5], [x + 5, top + 5], [x + 3, top - 5], [x - 3, top - 5]]);
  S.segs('w1', [60, 120, 180].filter((y) => y < top - 12).map((y) => [x - 3, y, x + 3, y])).poly('cu2 w1', [[x - 1.75, 9], [x + 1.75, 9], [x + 6, 4], [x + 4, 1.5]]);
}
function quoins(S, x, dir, top, from = F1 + 3) {
  let y = from, i = 0;
  while (y < top - 4) { const h = Math.min(11, top - y), w = i++ % 2 ? 11 : 17; S.rect(`st${(i * 3) % 4 === 1 ? 2 : i % 3} w1`, dir > 0 ? x : x - w, y, w, h); y += h; }
}
/* a tall French casement in a dressed stone surround */
function french(S, x, sill, w, h, o = {}) {
  const lint = o.lintel ?? 9;
  S.rect('cp w1', x - 7, sill, w + 14, h);
  S.poly('cp w2', [[x - 9, sill + h], [x + w + 9, sill + h], [x + w + 12, sill + h + lint], [x - 12, sill + h + lint]]);
  const m = x + w / 2; S.poly('cp w1', [[m - 4, sill + h - 1], [m + 4, sill + h - 1], [m + 6, sill + h + lint + 1.5], [m - 6, sill + h + lint + 1.5]]);
  S.window({ x, y: sill, w, h, units: 2, cols: 2, rows: 5, casing: 0, sill: false, curtain: true, ...o });
  S.rect('cp w2', x - 10, sill - 4, w + 20, 4).shade(S.box(x - 8, sill - 7, w + 16, 3));
}
const lantern = (S, x, y) => {
  S.d('w2 nf', `M${S.p(x, y + 21)}v-5`).rect('ir', x - 3, y + 20, 6, 2.5).poly('ir w1', [[x - 5, y + 11], [x + 5, y + 11], [x + 2, y + 16], [x - 2, y + 16]]);
  S.poly('li w1', [[x - 4, y + 11], [x + 4, y + 11], [x + 2.8, y], [x - 2.8, y]]).segs('w1', [[x, y + 11, x, y]]).rect('ir w0', x - 3.4, y - 1.6, 6.8, 1.8);
};
const oakBeam = (S, pts) => S.timber(pts, 'tb');

function draw(S, oak) {
  S.raw(oak(-104));

  S.note('GARDEN WALL: 6\'-0" limestone with an oak gate');
  S.stone(S.box(936, 0, 78, 72), { seed: 71, ...ASHLAR }).rect('cp w2', 934, 72, 82, 4).rect('w2 nf', 936, 0, 78, 72);
  S.d('cp w2', `M${S.p(954, 0)}V${S.py(60)}a21 21 0 0 1 42 0V${S.py(0)}Z`);
  const gate = `M${S.p(959, 0)}V${S.py(60)}a16 16 0 0 1 32 0V${S.py(0)}Z`;
  S.inside(gate, () => S.battens(S.box(959, 0, 32, 80), { oc: 5.4, from: 961, cls: 'tb' }).segs('w3', [[959, 16, 985, 16], [959, 54, 985, 54]])).d('w1 nf', gate);

  S.note('CHIMNEY: limestone stack on the entry axis, cap 5\'-3" above the main ridge and above every roof within 10\'-0"');
  S.stone(S.box(538, 300, 52, 78), { seed: 81, courses: [7, 8, 10], len: [10, 20], rough: 0.3 }).shade(S.box(576, 300, 14, 78)).shade(S.box(538, 370, 52, 8));
  S.rect('w3 nf', 538, 300, 52, 78).rect('cp w1', 535, 378, 58, 4).rect('cp w1', 532, 382, 64, 4).rect('cp w2', 529, 386, 70, 4);
  for (const x of [546, 572]) S.rect('cp w1', x - 1, 390, 12, 3).poly('cu2 w1', [[x, 393], [x + 10, 393], [x + 8.6, 409], [x + 1.4, 409]]).rect('cu2 w1', x + 0.4, 409, 9.2, 2.4).segs('w1', [[x + 5, 411, x + 5, 415]]).poly('cu2 w1', [[x - 1, 414], [x + 11, 414], [x + 5, 419]]);

  S.note('MAIN HOUSE: 26\'-0" wide, slate at 12:12, 13\'-0" from wall to ridge, ridge 27\'-3"');
  const ridge = M.wall + M.half, tip = M.wall - 12;
  S.rect('lw3', M.l, 0, M.r - M.l, M.wall);
  S.stone(S.box(M.l, F1, M.r - M.l, tip - F1), { seed: 82, ...ASHLAR, cls: 'li2' });
  const meet = P.l - 12 + (ridge - (P.wall - 10)) * 12 / 10; /* where the main ridge dies into the pavilion's side slope */
  S.shingles([[M.l - 60, tip], [M.r, tip], [meet, ridge], [M.l - 60, ridge]], { exposure: 9, pitch: 12, seed: 83 });
  S.rect('cu2 w1', M.l - 60, ridge - 1, meet - M.l + 62, 4).segs('w3', [[M.l - 60, ridge + 3, meet + 3, ridge + 3]]);
  S.shade([[M.l, tip], [M.l + 58, tip], [M.l - 20, ridge], [M.l - 60, ridge]]);
  S.shade([[590, ridge], [600, ridge], [624, ridge - 24], [576, ridge - 24], [576, ridge]]);

  S.note('DORMERS: 4\'-0" wide, face set 1\'-0" behind the wall line, sill 3\'-0" above the floor and clear of the eave, 12:12 caps');
  for (const c of [455, 673]) {
    const foot = M.wall + 12, plate = HEAD2 + 7, l = c - 24, r = c + 24;
    S.shade([[r, foot], [r + 30, foot], [r + 12, plate + 6], [r, plate]]);
    S.rect('lm w2', l, foot, 48, plate - foot).rect('cu2 w1', l - 2, foot - 3, 52, 4);
    S.rect('cp w1', l, foot + 1, 6, plate - foot - 1).rect('cp w1', r - 6, foot + 1, 6, plate - foot - 1);
    S.window({ x: c - 16, y: F2 + 36, w: 32, h: HEAD2 - F2 - 36, units: 2, cols: 1, rows: 4, casing: 0, sill: false });
    S.rect('cp w1', c - 20, F2 + 32.5, 40, 3.5);
    S.shade(S.box(l, plate - 6, 48, 6));
    /* the hipped cap: 12:12 on the front and the sides */
    const cap = [[l - 6, plate], [r + 6, plate], [c, plate + 30]];
    S.shingles(cap, { exposure: 8, pitch: 12, seed: c }).segs('cu2h', [[l - 6, plate, c, plate + 30], [r + 6, plate, c, plate + 30]]).poly('w2 nf', cap).rect('cu2 w1', l - 7, plate - 3, 62, 4);
    S.d('cu2 w1', `M${S.p(c, plate + 30)}m-2 1l2 -9l2 9ZM${S.p(c - 2.2, plate + 31)}a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0`);
  }
  for (const c of [455, 673]) french(S, c - 24, F1 + 24, 48, 72);
  S.shade(S.box(M.l, tip - 26, M.r - M.l, 26)).shade([[M.l, F1], [M.l + 36, F1], [M.l + 36, tip - 26], [M.l, tip - 26]]);
  S.shade([[E.r, F1], [E.r + 34, F1], [E.r + 34, 120], [E.r, tip - 26]]);
  S.rect('cp w1', M.l, tip - 17, M.r - M.l, 9).rect('cp w1', M.l, tip - 9, M.r - M.l, 5);
  gutter(S, M.l, M.r - M.l, tip);

  S.note('PAVILION: 18\'-0" wide, dressed limestone, 10:12 slate hip to a copper finial. Heads line up floor to floor');
  S.stone(S.box(P.l, 0, 216, 254), { seed: 84, ...ASHLAR });
  S.rect('cp w1', P.l - 1.5, F1, 219, 4).rect('cp w1', P.l, C1 + 2, 216, 8).shade(S.box(P.l, C1 - 1, 216, 3));
  quoins(S, P.l, 1, 250); quoins(S, P.r, -1, 250);
  for (const c of [784, 872]) { french(S, c - 24, F1 + 24, 48, 72); french(S, c - 24, F2 + 24, 48, 66, { lintel: 7 }); }
  let rail = ''; /* iron guards, 3'-0" above the floor, bars at 4" */
  for (const c of [784, 872]) { for (let x = c - 24; x <= c + 24; x += 4) rail += `M${S.p(x, F2 + 24)}V${S.py(F2 + 36)}`; rail += `M${S.p(c - 27, F2 + 36.5)}H${S.px(c + 27)}M${S.p(c - 27, F2 + 26)}H${S.px(c + 27)}`; }
  S.d('w1 nf', rail);
  S.shade(S.box(P.l, 236, 216, 18)).shade(S.box(P.r - 10, 0, 10, 254));
  const pt = P.wall - 10, apex = P.wall + 90, hipL = [[P.l - 12, pt], [P.r + 12, pt], [828, apex]];
  S.shingles(hipL, { exposure: 9, pitch: 10, seed: 85 });
  S.inside(hipL, () => S.shade([[828, apex], [P.r + 12, pt], [P.r - 26, pt]]));
  S.poly('cu2h', [[P.l - 12, pt], [828, apex], [P.r + 12, pt]], false).poly('w3', [[P.l - 12, pt], [828, apex], [P.r + 12, pt]], false);
  S.rect('cp w1', P.l - 2, 254, 220, 5).rect('cp w1', P.l - 5, 259, 226, 7).rect('w2 nf', P.l - 5, 254, 226, 12);
  gutter(S, P.l - 12, 240, pt); S.d('w3', `M${S.p(P.l, 0)}V${S.py(254)}M${S.p(P.r, 0)}V${S.py(254)}`);
  S.poly('cu2 w1', [[823, apex - 5], [833, apex - 5], [829.4, apex + 5], [826.6, apex + 5]]).d('cu2 w1', `M${S.p(824.6, apex + 8)}a3.4 3.4 0 1 0 6.8 0a3.4 3.4 0 1 0 -6.8 0`).poly('cu2 w1', [[826.8, apex + 11], [829.2, apex + 11], [828, apex + 25]]);
  downspout(S, P.l + 5, 250); downspout(S, P.r - 5, 250);

  S.note('GARDEN ROOM: 14\'-0" wide, one story, three pairs of French doors under a copper standing-seam roof at 8:12');
  S.stone(S.box(0, 0, 168, 141), { seed: 86, ...ASHLAR });
  for (const c of [30, 84, 138]) {
    S.rect('cp w1', c - 23, F1, 46, 96).window({ x: c - 18, y: F1, w: 36, h: 96, units: 2, cols: 1, rows: 5, casing: 0, sill: false, curtain: true });
    S.rect('frw', c - 16, F1 + 2.5, 14.2, 15).rect('frw', c + 1.8, F1 + 2.5, 14.2, 15);
  }
  S.rect('cp w1', 0, HEAD1, 168, 9).rect('cp w1', -2, 131, 170, 5).rect('cp w1', -4, 136, 172, 5).shade(S.box(0, 113, 168, 18));
  const cop = [[-10, 143], [168, 143], [168, 143 + 62.7], [84, 143 + 62.7]];
  S.seams(cop, { panel: 16, cls: 'cu2', from: 4 }).poly('cu2h', [[-10, 143], [84, 205.7]], false).poly('w3', [[-10, 143], [84, 205.7], [168, 205.7]], false).rect('cu2 w1', 82, 204.5, 86, 3.5);
  gutter(S, -11, 179, 145); S.segs('w3', [[0, 0, 0, 136]]);
  S.rect('cp w2', -8, 0, 176, 7).rect('cp w2', -4, 7, 172, 7).rect('cp w2', 0, 14, 168, 7).shade(S.box(0, 17.4, 168, 1.6)).shade(S.box(-4, 10.4, 172, 1.6)).shade(S.box(-8, 3.4, 176, 1.6));

  S.note('TIMBERED GABLE: 20\'-0" wide, 12:12, ridge 33\'-0". Limewash over a 1\'-9" limestone base, dressed quoins');
  const wall = [[W.l, 0], [W.l, P2], [W.ridge, P2 + 120], [W.r, P2], [W.r, 0]];
  S.stone(wall, { seed: 87, ...ASHLAR, cls: 'li2' });
  S.stone(S.box(W.l, 0, 240, F1), { seed: 88, courses: [10, 11], len: [16, 32], rough: 0.25 }).rect('cp w1', W.l - 1.5, F1, 243, 4);
  quoins(S, W.l, 1, 258); quoins(S, W.r, -1, 258);
  french(S, W.ridge - 44, F2 + 24, 88, 66, { units: 4, cols: 1, rows: 4 });
  let jr = ''; for (let x = W.ridge - 44; x <= W.ridge + 44; x += 4) jr += `M${S.p(x, F2 + 24)}V${S.py(F2 + 36)}`;
  S.d('w1 nf', `${jr}M${S.p(W.ridge - 47, F2 + 36.5)}H${S.px(W.ridge + 47)}M${S.p(W.ridge - 47, F2 + 26)}H${S.px(W.ridge + 47)}`);
  S.note('Oak truss in the gable: tie beam bears on corbels at the plate, king post, principal rafters, curved struts');
  S.shade([[W.l, P2 - 14], [W.r, P2 - 14], [W.r, P2 - 2], [W.l, P2 - 2]]);
  for (const s of [-1, 1]) {
    oakBeam(S, [[W.ridge + s * 118, P2 + 1], [W.ridge + s * 106, P2 + 1], [W.ridge, P2 + 107], [W.ridge, P2 + 119]]);
    S.d('tb w2', `M${S.p(W.ridge + s * 4, P2 + 18)}Q${S.p(W.ridge + s * 30, P2 + 26)} ${S.p(W.ridge + s * 50, P2 + 58)}L${S.p(W.ridge + s * 44, P2 + 64)}Q${S.p(W.ridge + s * 24, P2 + 34)} ${S.p(W.ridge + s * 4, P2 + 27)}Z`);
    S.poly('cp w1', [[W.ridge + s * 120, P2 - 2], [W.ridge + s * 106, P2 - 2], [W.ridge + s * 110, P2 - 10], [W.ridge + s * 120, P2 - 16]]);
  }
  oakBeam(S, S.box(W.ridge - 5, P2 + 8, 10, 113)); oakBeam(S, S.box(W.l - 4, P2 - 2, 248, 11));
  S.segs('h1', [[W.l, P2 + 2, W.r, P2 + 2], [W.l, P2 + 5.5, W.r, P2 + 5.5], [W.ridge - 1.6, P2 + 10, W.ridge - 1.6, P2 + 106], [W.ridge + 1.8, P2 + 10, W.ridge + 1.8, P2 + 106]]);
  for (const [x, y] of [[-3, 3.5], [3, 3.5], [0, 90], [0, 94]]) S.d('ir', `M${S.p(W.ridge + x - 1, P2 + y)}a1 1 0 1 0 2 0a1 1 0 1 0 -2 0`);

  S.note('Box bay: 11\'-0" wide on a limestone base, copper roof, French casements with 8\'-0" heads');
  S.shade(S.box(W.ridge + 66, F1, 16, 118));
  S.stone(S.box(W.ridge - 66, 0, 132, F1 + 20), { seed: 89, courses: [10, 10, 11], len: [18, 34], rough: 0.25 }).rect('w2 nf', W.ridge - 66, 0, 132, F1 + 20);
  S.rect('cp w2', W.ridge - 66, F1 + 20, 132, 80).rect('cp w2', W.ridge - 69, F1 + 20, 138, 4);
  S.window({ x: W.ridge - 59, y: F1 + 24, w: 118, h: 72, units: 3, cols: 2, rows: 5, casing: 0, sill: false, mull: 7, curtain: true });
  S.rect('cp w1', W.ridge - 68, HEAD1 + 3, 136, 6).shade(S.box(W.ridge - 66, HEAD1 - 8, 132, 11));
  S.seams([[W.ridge - 72, HEAD1 + 11], [W.ridge + 72, HEAD1 + 11], [W.ridge + 54, HEAD1 + 29], [W.ridge - 54, HEAD1 + 29]], { panel: 14, cls: 'cu2', from: W.ridge - 63 });
  S.poly('w2 nf', [[W.ridge - 72, HEAD1 + 11], [W.ridge + 72, HEAD1 + 11], [W.ridge + 54, HEAD1 + 29], [W.ridge - 54, HEAD1 + 29]]).rect('cu2 w1', W.ridge - 73, HEAD1 + 8, 146, 4).rect('cu2 w1', W.ridge - 55, HEAD1 + 28, 110, 3);
  S.shade([[W.l, wUnder(W.l)], [W.ridge, wUnder(W.ridge)], [W.r, wUnder(W.r)], [W.r, P2 - 12], [W.ridge, P2 + 108], [W.l, P2 - 12]]);
  const a = W.l - W.over, b = W.r + W.over;
  S.poly('fa w2', [[a, wUnder(a)], [a, wUnder(a) + W.t], [W.ridge, wUnder(W.ridge) + W.t], [b, wUnder(b) + W.t], [b, wUnder(b)], [W.ridge, wUnder(W.ridge)]]);
  S.poly('tb w1', [[a, wUnder(a)], [a, wUnder(a) + 8.5], [W.ridge, wUnder(W.ridge) + 8.5], [b, wUnder(b) + 8.5], [b, wUnder(b)], [W.ridge, wUnder(W.ridge)]]);
  S.poly('w3', [[a, wUnder(a)], [a, wUnder(a) + W.t], [W.ridge, wUnder(W.ridge) + W.t], [b, wUnder(b) + W.t], [b, wUnder(b)]], false);
  S.segs('w3', [[W.l, 145, W.l, P2 - 14]]).segs('w2', [[W.r, 0, W.r, P2 - 14], [W.l, 0, W.l, 145]]);
  downspout(S, W.r + 6, tip - 10);

  S.note('ENTRY: 11\'-0" stone gablet, 12:12. 3\'-0" x 8\'-0" oak door, half-round transom on a 1\'-9" radius, 14" voussoirs, 3 risers at 7"');
  const front = [[E.l, 0], [E.l, E.plate], [E.c, E.plate + 66], [E.r, E.plate], [E.r, 0]];
  S.stone(front, { seed: 90, ...ASHLAR });
  const spring = HEAD1 + 4, R = 21, Ro = 35;
  for (let y = F1; y < spring - 1; y += 12.5) for (const s of [-1, 1]) { const w = Math.round((y - F1) / 12.5) % 2 ? 11 : 15; S.rect('cp w1', s > 0 ? E.c + R : E.c - R - w, y, w, 12.5); }
  const N = 11; /* an odd count puts a keystone at the crown */
  for (let i = 0; i < N; i++) { const t0 = Math.PI * i / N, t1 = Math.PI * (i + 1) / N, k = i === 5 ? Ro + 4 : Ro; S.poly('cp w1', [[E.c + Math.cos(t0) * R, spring + Math.sin(t0) * R], [E.c + Math.cos(t0) * k, spring + Math.sin(t0) * k], [E.c + Math.cos(t1) * k, spring + Math.sin(t1) * k], [E.c + Math.cos(t1) * R, spring + Math.sin(t1) * R]]); }
  const arch = `M${S.p(E.c - R, F1)}V${S.py(spring)}a${R} ${R} 0 0 1 ${2 * R} 0V${S.py(F1)}Z`;
  S.d('frw w2', arch).d('gl', `M${S.p(E.c - 17.5, spring + 1)}a17.5 17.5 0 0 1 35 0Z`);
  S.d('muw nf', [30, 60, 90, 120, 150].map((d) => `M${S.p(E.c + Math.cos(d * Math.PI / 180) * 6, spring + 1 + Math.sin(d * Math.PI / 180) * 6)}L${S.p(E.c + Math.cos(d * Math.PI / 180) * 17.5, spring + 1 + Math.sin(d * Math.PI / 180) * 17.5)}`).join('') + `M${S.p(E.c - 6, spring + 1)}a6 6 0 0 1 12 0`);
  S.rect('dr w2', E.c - 18, F1, 36, 96);
  for (const s of [-1, 1]) for (const [y, h] of [[8, 24], [36, 12], [52, 38]]) S.rect('tbd w1', E.c + (s < 0 ? -14 : 2), F1 + y, 12, h).rect('dr w0', E.c + (s < 0 ? -12 : 4), F1 + y + 2, 8, h - 4);
  S.d('ir', `M${S.p(E.c + 13, F1 + 41)}h3v-9h-3Z`).segs('w1', [[E.c - 18, F1 + 14, E.c - 11, F1 + 14], [E.c - 18, F1 + 84, E.c - 11, F1 + 84]]);
  S.inside(arch, () => S.shade(S.box(E.c - R, F1, 7, 140)).shade(S.box(E.c - R, spring + 6, 42, 20)));
  S.d('w2 nf', arch);
  for (const s of [-1, 1]) lantern(S, E.c + s * 48, F1 + 60);
  S.d('cp w1', `M${S.p(E.c - 11, 186)}a11 11 0 1 0 22 0a11 11 0 1 0 -22 0`).d('gl w1', `M${S.p(E.c - 7, 186)}a7 7 0 1 0 14 0a7 7 0 1 0 -14 0`).segs('mu', [[E.c - 7, 186, E.c + 7, 186], [E.c, 179, E.c, 193]]);
  S.shade([[E.l, eUnder(E.l)], [E.c, eUnder(E.c)], [E.r, eUnder(E.r)], [E.r, E.plate - 8], [E.c, E.plate + 58], [E.l, E.plate - 8]]);
  const el = E.l - E.over, er = E.r + E.over, rk = [[el, eUnder(el)], [el, eUnder(el) + E.t], [E.c, eUnder(E.c) + E.t], [er, eUnder(er) + E.t], [er, eUnder(er)], [E.c, eUnder(E.c)]];
  S.poly('cp w2', rk).poly('fa w1', [[el, eUnder(el) + 7.5], [el, eUnder(el) + E.t], [E.c, eUnder(E.c) + E.t], [er, eUnder(er) + E.t], [er, eUnder(er) + 7.5], [E.c, eUnder(E.c) + 7.5]]).poly('w3', rk.slice(0, 5), false);
  S.segs('w3', [[E.l, 0, E.l, E.plate - 8], [E.r, 0, E.r, E.plate - 8]]);
  for (let i = 0; i < 3; i++) S.rect('cp w1', E.c - 46 + i * 5, i * 7, 92 - i * 10, 7).shade(S.box(E.c - 46 + i * 5, i * 7 + 3.6, 92 - i * 10, 1.6)).segs('w1', [[E.c - 46 + i * 5, i * 7 + 5.4, E.c + 46 - i * 5, i * 7 + 5.4]]);

  S.stone(S.box(M.l, 0, E.l - M.l, F1), { seed: 91, courses: [10, 11], len: [16, 32], rough: 0.25 }).rect('cp w1', M.l, F1, E.l - M.l, 4);
  S.stone(S.box(E.r, 0, M.r - E.r, F1), { seed: 92, courses: [10, 11], len: [16, 32], rough: 0.25 }).rect('cp w1', E.r, F1, M.r - E.r, 4);

  S.note('PLANTING');
  const Q = rng(6);
  for (const [x, w, h] of [[174, 40, 20], [212, 44, 17], [254, 46, 18], [300, 44, 17], [344, 48, 19], [416, 40, 22], [454, 36, 20], [636, 40, 20], [674, 38, 23], [740, 44, 20], [784, 46, 18], [830, 44, 19], [876, 48, 21]]) S.shrub(x, w, h, Math.floor(Q() * 999));
  for (const x of [506, 622]) S.poly('cp w2', [[x - 9, 0], [x + 9, 0], [x + 11, 17], [x - 11, 17]]).rect('cp w1', x - 12, 17, 24, 3).shrub(x - 11, 22, 24, x, 'lf', 19);
  S.cone(-24, 30, 118, 41, 4);
  S.lawn(-S.x0, -40);
  S.family(-140);
}

export default {
  name: 'French Country Limestone', x0: 312, bar: 40, draw,
  day: { sl: '#5A5C5F', rl: '#25272A', sla: '.12', frw: '#5D4A33', s0: '#DDD3BF', s1: '#D3C8B1', s2: '#E7DFCE', s3: '#CBBEA5', cp: '#EFE8DA', mo: '#C2B59D' },
  stops: [0, 168, 408, 720, 936],
  datums: [['T.O. RIDGE', 396, 306, [534, 594], [818, 838]], ['2ND FL PLATE', P2], ['2ND FL', F2], ['1ST FL', F1], ['GRADE', 0]],
  alt: 'Architect’s front elevation of House 3, drawn to scale: a French country house in limestone and limewash with a steep oak-timbered gable, an arched stone entry with an oak door, slate roofs, copper accents, tall casement windows and a hipped stone pavilion. A family of three stands beside an oak.',
  schedule: [
    ['Limestone base', '1\'-9" (3 risers at 7")'], ['First floor', '1\'-9" above grade, 10\'-0" ceiling'], ['Rim band', '1\'-2"'],
    ['Second floor', '12\'-11" above grade, 9\'-0" ceiling, plate at 21\'-11"'], ['Window and door heads', '8\'-0" first floor, 7\'-6" second floor'],
    ['Timbered gable', '20\'-0" wide, 12:12, top of ridge 33\'-0"'], ['Main roof', '12:12 slate, ridge 27\'-3"'], ['Pavilion', '18\'-0" wide, 10:12 hip, peak 30\'-11"'],
    ['Entry', '3\'-0" x 8\'-0" door, 1\'-9" radius arch, 12:12 gablet'], ['Chimney', 'cap 32\'-6", 5\'-3" above the main ridge'],
  ],
  parts: [
    { id: 'd', at: [564, 48], look: 490, label: 'Front door', r: 'Entry', c: 'Front door', i: 'Paneled oak, 8 foot, iron strap', pl: 'Price', p: '+$2,850.00', al: 'Homeowner', a: 'Approved', s: 'Ordered', k: 3 },
    { id: 'w', at: [288, 212], look: 354, label: 'Windows', r: 'Whole House', c: 'Windows', i: 'French casement, limestone sills', pl: 'Price', p: '+$4,100.00', al: 'Homeowner', a: 'Needs an answer', s: 'Selected', k: 2 },
    { id: 'r', at: [146, 176], look: 200, label: 'Copper roof', r: 'Garden Room', c: 'Roofer’s packet', i: 'Copper standing seam, 16 inch', pl: 'Dates', p: 'Jan 11 to 14', al: 'Roofer', a: 'Dates work', s: 'What the crew sees', t: 'Specs and dates. No prices.' },
    { id: 'c', at: [564, 290], look: 640, label: 'Slate roof', r: 'Roof', c: 'Field note', i: 'Slate on, chimney flashing in', pl: 'Logged', p: 'Dec 18', al: 'Homeowner', a: 'Shared', s: 'Filed under', t: 'House log' },
    { id: 's', at: [828, 128], look: 770, label: 'Stonework', r: 'Exterior', c: 'Limestone', i: 'Dressed ashlar, buff', pl: 'Allowance', p: '$46,000.00', al: 'Picked', a: '$44,750.00', s: 'Installed', k: 5 },
  ],
};
