/* HOUSE 1: Modern Transitional, warm custom craft. Every number is inches from grade (y) or from the left corner (x). */
import { ft, rng } from './sheet.mjs';

export const F1 = 21, C1 = F1 + ft(10), F2 = C1 + 14, P2 = F2 + ft(9); /* 21, 141, 155, 263 */
const HEAD1 = F1 + 96, HEAD2 = F2 + 96; /* 8'-0" heads on both floors */

/* the tall gable: 12:12 both sides, the left side sweeping down past the second floor */
const G = { l: 0, r: 324, ridge: 204, plate: P2, t: 13, over: 14 };
const under = (x) => G.plate + (G.r - G.ridge) - Math.abs(x - G.ridge); /* underside of the rafters */
/* the main body: 10:12 roof, 16'-0" from wall to ridge, porch roof breaks to 3:12 at the wall */
const B = { l: 324, r: 720, spring: F2 + 24, half: ft(16) };
const RIDGE_B = B.spring + B.half * 10 / 12; /* 339 */
const PORCH = { l: 324, r: 657, deep: ft(8), over: 12, posts: [333, 437, 541, 645] };
const beamTop = B.spring - PORCH.deep * 3 / 12 - 9; /* 146 */
const GAR = { l: 720, r: 1008, floor: 6, plate: 6 + ft(10, 6), t: 12, over: 14 };
const garUnder = (x) => GAR.plate + 120 - Math.abs(x - 864) * 10 / 12;

function rake(S, x0, x1, ridge, u, t, over) {
  const a = x0 - over, b = x1 + over;
  S.shade([[x0, u(x0)], [ridge, u(ridge)], [x1, u(x1)], [x1, u(x1) - over], [ridge, u(ridge) - over], [x0, u(x0) - over]]);
  S.poly('fa w2', [[a, u(a)], [a, u(a) + t], [ridge, u(ridge) + t], [b, u(b) + t], [b, u(b)], [ridge, u(ridge)]]);
  S.poly('h2 nf', [[a, u(a) + t - 3.5], [ridge, u(ridge) + t - 3.5], [b, u(b) + t - 3.5]], false);
  S.poly('w3', [[a, u(a)], [a, u(a) + t], [ridge, u(ridge) + t], [b, u(b) + t], [b, u(b)]], false);
}
const bracket = (S, x, y, dir, reach = 13, drop = 26) => { /* a knee brace: leg on the wall, arm under the load, brace between */
  S.timber([[x, y], [x, y - drop], [x + dir * 4, y - drop], [x + dir * 4, y]]);
  S.timber([[x + dir * 4, y - drop + 3], [x + dir * 4, y - drop + 8], [x + dir * (reach - 1), y - 3], [x + dir * (reach - 1), y - 8]]);
};
/* An outlooker carrying the rake: seen end on, so it reads as a square beam end on a short wall leg. */
const outlooker = (S, x, y) => { S.shade(S.box(x + 1, y - 27, 6, 24)).timber(S.box(x - 2.5, y - 26, 5, 22)).timber(S.box(x - 4, y - 9, 8, 9)); };

function draw(S, oak) {
  S.raw(oak(-88));

  S.note('MAIN BODY: 33\'-0" wide. Shakes at 10:12, ridge 28\'-3" above grade, 16\'-0" from the wall line to the ridge');
  S.rect('lp', B.l, 0, B.r - B.l, B.spring);
  S.boards(S.box(B.l, F1, B.r - B.l, B.spring - F1), { exposure: 6 });
  S.shingles([[B.l, B.spring], [B.r + 12, B.spring], [B.r + 12, RIDGE_B], [G.ridge, RIDGE_B]], { exposure: 10, pitch: 10, seed: 4, cls: 'sl' });
  S.rect('fa w1', G.ridge, RIDGE_B - 1, B.r + 12 - G.ridge, 4);
  S.poly('w3', [[G.ridge, RIDGE_B + 3], [B.r + 12, RIDGE_B + 3], [B.r + 12, B.spring - 7]], false).rect('fa w2', 717, B.spring - 7, 15, 7);
  /* shade the tall gable throws on the roof beside it */
  S.shade([[G.r, B.spring], [G.r + 46, B.spring], [G.r - 4, RIDGE_B], [G.r - 60, RIDGE_B]]);

  S.note('SHED DORMER: 14\'-0" face set 1\'-6" behind the wall line, cheeks die into the 10:12 roof, 3:12 roof ties in at 25\'-2"');
  const D = { l: 405, r: 573, foot: B.spring + 15, plate: P2 };
  const tie = D.plate + 7 + 32.5;
  S.shade([[D.r, D.foot], [D.r + 34, D.foot], [D.r + 12, tie - 6], [D.r, D.plate]]);
  S.boards(S.box(D.l, D.foot, D.r - D.l, D.plate - D.foot), { exposure: 6 });
  S.rect('tr w1', D.l, D.foot, 5, D.plate - D.foot).rect('tr w1', D.r - 5, D.foot, 5, D.plate - D.foot).rect('mt w1', D.l - 2, D.foot - 3, D.r - D.l + 4, 4);
  for (const c of [429, 469, 509, 549]) S.window({ x: c - 16, y: 201, w: 32, h: HEAD2 - 201, units: 1, cols: 2, rows: 3, casing: 3.5, head: 4 });
  S.shade(S.box(D.l, D.plate - 11, D.r - D.l, 11));
  S.seams([[D.l - 10, D.plate + 5], [D.r + 10, D.plate + 5], [D.r + 10, tie], [D.l - 10, tie]], { panel: 16, from: D.l - 7 });
  S.rect('fa w2', D.l - 10, D.plate - 1, D.r - D.l + 20, 7).rect('w2 nf', D.l - 10, D.plate - 1, D.r - D.l + 20, tie - D.plate + 1);

  S.note('CHIMNEY: ledgestone, 5\'-0" wide breast, shoulders in to 3\'-8". Cap 2\'-8" above the ridge 16\'-0" behind it (IRC wants 2\'-0" within 10\'-0")');
  const ch = [[657, 0], [717, 0], [717, 176], [709, 200], [709, 358], [665, 358], [665, 200], [657, 176]];
  S.shade([[709, 200], [709, 339], [732, 339], [732, 179], [717, 179]]);
  S.stone(ch, { seed: 21, courses: [5, 6, 8, 9], len: [8, 22], rough: 1.1 });
  S.shade([[700, 0], [717, 0], [717, 176], [709, 200], [709, 358], [697, 358], [697, 200], [702, 176]]);
  S.rect('cp w1', 662, 358, 50, 4).rect('cp w1', 659, 362, 56, 4).rect('cp w2', 656, 366, 62, 5);
  S.poly('cp w1', [[655, 176], [667, 200], [663, 203], [655, 180]]).poly('cp w1', [[719, 176], [707, 200], [711, 203], [719, 180]]);
  S.shade(S.box(665, 347, 44, 11));
  S.rect('ir w1', 672, 371, 30, 3).rect('ir w1', 674, 374, 26, 10).poly('ir w2', [[669, 384], [705, 384], [700, 389], [674, 389]]);
  S.poly('w3', ch.slice(1).concat([[657, 0]]), false);

  S.note('PORCH WALL: 8\'-0" wood and glass door (3\'-0" x 8\'-0") with sidelights and a transom, two casement units with matching heads');
  const c = 385;
  S.rect('tr w1', c - 41, F1, 82, 118);
  S.rect('dr w1', c - 37, F1, 74, 111);
  S.window({ x: c - 36, y: HEAD1 + 3, w: 72, h: 12, units: 3, cols: 1, rows: 1, casing: 0, sill: false, mull: 3 });
  for (const s of [-1, 1]) S.window({ x: c + s * 28 - 7, y: F1 + 24, w: 14, h: 72, units: 1, cols: 1, rows: 4, casing: 0, sill: false }).rect('dr w1', c + s * 28 - 6, F1 + 4, 12, 17);
  S.rect('tb w2', c - 18, F1, 36, 96).window({ x: c - 13, y: F1 + 30, w: 26, h: 61, units: 1, cols: 2, rows: 3, casing: 0, sill: false, frame: 'tbd' });
  S.rect('tbd w1', c - 13, F1 + 7, 26, 18).rect('tb w1', c - 10, F1 + 10, 20, 12);
  S.d('w3', `M${S.p(c + 15.4, F1 + 32)}v-15`);
  for (const w of [489, 593]) S.window({ x: w - 36, y: F1 + 24, w: 72, h: 87, units: 2, cols: 2, rows: 4, transom: 15, curtain: true });
  S.shade(S.box(PORCH.l, F1, PORCH.r - PORCH.l, beamTop - F1)).shade(S.box(PORCH.l, 92, PORCH.r - PORCH.l, beamTop - 92));
  S.d('ir w1', `M${S.p(437, 134)}v6`).rect('ir w1', 434.5, 112, 5, 3);

  S.note('PORCH: 27\'-9" x 8\'-0" deep, 3 risers at 7" up to it. 9" chamfered posts stand under the beam and on 20" stone piers');
  S.stone(S.box(PORCH.l, 0, PORCH.r - PORCH.l, F1 - 3), { seed: 5, courses: [6, 6, 6], rough: 0.9 });
  S.rect('cp w2', PORCH.l, F1 - 3, PORCH.r - PORCH.l, 3);
  for (let i = 0; i < 3; i++) { const w = 100 - i * 0, y = i * 7; S.rect('cp w1', c - w / 2 + 6, y, w - 12, 7).rect('cp w1', c - w / 2 + 5, y + 5, w - 10, 2); S.shade(S.box(c - w / 2 + 6, y + 3.4, w - 12, 1.6)); }
  for (const s of [-1, 1]) S.stone(S.box(c + s * 50 - 7, 0, 14, 21), { seed: 31 + s, courses: [7, 7, 7], len: [9, 16] }).rect('w2 nf', c + s * 50 - 7, 0, 14, 21).rect('cp w1', c + s * 50 - 8.5, 21, 17, 2.5);
  for (const x of PORCH.posts) {
    S.shade(S.box(x + 10, F1, 7, 36));
    S.stone(S.box(x - 10, F1, 20, 33), { seed: x, courses: [6, 7, 8], len: [8, 14], rough: 0.9 });
    S.rect('w2 nf', x - 10, F1, 20, 33).rect('cp w2', x - 11.5, F1 + 33, 23, 3);
    S.rect('tb w1', x - 6, F1 + 36, 12, 5).rect('tb w2', x - 4.5, F1 + 41, 9, beamTop - 12 - F1 - 41);
    S.shade(S.box(x + 1.5, F1 + 41, 3, beamTop - 12 - F1 - 41)).segs('h2', [[x - 3, F1 + 47, x - 3, beamTop - 20], [x + 1.6, F1 + 47, x + 1.6, beamTop - 20]]);
    if (x > 340) bracket(S, x - 4.5, beamTop - 12, -1, 18, 20);
    if (x < 640) bracket(S, x + 4.5, beamTop - 12, 1, 18, 20);
  }
  S.timber(S.box(PORCH.l, beamTop - 12, PORCH.r - PORCH.l, 12)).segs('h1', [[PORCH.l, beamTop - 8, PORCH.r, beamTop - 8], [PORCH.l, beamTop - 4.5, PORCH.r, beamTop - 4.5]]);
  S.shade(S.box(PORCH.l, beamTop - 12, PORCH.r - PORCH.l, 9));
  const tip = B.spring - (PORCH.deep + PORCH.over) * 3 / 12; /* 152 */
  S.seams([[PORCH.l, tip], [PORCH.r, tip], [PORCH.r, B.spring], [PORCH.l, B.spring]], { panel: 16, from: PORCH.l + 7 });
  S.rect('fa w2', PORCH.l, tip - 7, PORCH.r - PORCH.l, 7).rect('mt w1', PORCH.l, B.spring - 1, PORCH.r - PORCH.l, 3);
  S.shade([[G.r, tip], [G.r + 22, tip], [G.r + 48, B.spring], [G.r, B.spring]]);

  S.note('GARAGE WING: 24\'-0" wide, set back 10\'-0", 10:12 gable, two 9\'-0" x 8\'-0" carriage doors between 2\'-0" piers');
  const top = [[GAR.l, GAR.plate], [864, GAR.plate + 120], [GAR.r, GAR.plate]];
  S.battens([[GAR.l, 0], ...top, [GAR.r, 0]], { oc: 12, from: GAR.l, cls: 'b2' });
  for (const [x, w] of [[720, 24], [852, 24], [984, 24]]) S.stone(S.box(x, 0, w, 36), { seed: x, courses: [6, 7, 8], len: [9, 17], rough: 0.9 }).rect('cp w1', x - 1, 36, w + 2, 3);
  for (const x of [744, 876]) {
    S.rect('tbd w1', x - 4, GAR.floor, 116, 100).rect('dr w2', x, GAR.floor, 108, 96);
    for (const h of [0, 1]) {
      const a = x + 1 + h * 53.5, w = 52.5;
      S.battens(S.box(a, GAR.floor + 1, w, 94), { oc: 6, from: a + 3, cls: 'tb' });
      S.rect('tb w1', a, GAR.floor + 1, 6, 94).rect('tb w1', a + w - 6, GAR.floor + 1, 6, 94).rect('tb w1', a + 6, GAR.floor + 1, w - 12, 8).rect('tb w1', a + 6, GAR.floor + 56, w - 12, 6);
      S.inside(S.box(a + 6, 15, w - 12, 47), () => S.poly('tb w1', h ? [[a + 2, 62], [a + 9, 65], [a + w - 2, 15], [a + w - 9, 12]] : [[a + 2, 15], [a + 9, 12], [a + w - 2, 62], [a + w - 9, 65]]));
      S.window({ x: a + 6, y: GAR.floor + 63, w: w - 12, h: 25, units: 1, cols: 4, rows: 2, casing: 0, sill: false });
      for (const y of [GAR.floor + 5, GAR.floor + 59]) S.d('w2', `M${S.p(h ? a + w - 1 : a + 1, y)}h${h ? -16 : 16}`);
      S.d('w3', `M${S.p(x + (h ? 58 : 50), GAR.floor + 46)}v-9`);
    }
    S.shade(S.box(x, GAR.floor + 74, 108, 22));
  }
  S.window({ x: 840, y: 166, w: 48, h: 44, units: 2, cols: 2, rows: 3 });
  S.note('Timber pergola: 4 x 12 beam on knee braces over the piers, 3 x 6 tails at 16" on center');
  S.shade(S.box(726, 98, 276, 12));
  for (const x of [732, 864, 996]) { S.timber(S.box(x - 3, 84, 6, 34)); for (const s of x === 732 ? [1] : x === 996 ? [-1] : [-1, 1]) S.timber([[x + s * 3, 90], [x + s * 3, 96], [x + s * 17, 110], [x + s * 21, 110]]); }
  S.timber(S.box(724, 110, 280, 10)); S.segs('h1', [[724, 113.5, 1004, 113.5], [724, 116.5, 1004, 116.5]]);
  for (let x = 728; x < 1002; x += 16) S.timber(S.box(x - 1.5, 119, 3, 6));
  S.shade(S.box(GAR.l, 0, 12, GAR.plate));
  S.poly('w2', [[GAR.l, 0], [GAR.l, GAR.plate]], false).poly('w3', [[GAR.r, 0], [GAR.r, GAR.plate]], false);
  rake(S, GAR.l, GAR.r, 864, garUnder, GAR.t, GAR.over);
  for (const s of [-1, 1]) outlooker(S, 864 + s * 72, garUnder(864 + s * 72) - 2);
  S.rect('ir w1', 862, 131, 4, 5).poly('ir w1', [[857, 126], [871, 126], [868, 131], [860, 131]]).rect('li', 860, 124.5, 8, 1.6);

  S.note('TALL GABLE: 27\'-0" wide, 12:12 both sides. Ridge 33\'-0" above grade. 1\'-9" stone water table, rim band at the second floor');
  const wall = [[G.l, 0], [G.l, under(G.l)], [G.ridge, under(G.ridge)], [G.r, G.plate], [G.r, 0]];
  S.battens(wall, { oc: 14, from: 8 });
  S.stone(S.box(G.l, 0, G.r, F1), { seed: 3, courses: [6, 7, 8], rough: 1.1 }).rect('cp w2', G.l - 1.5, F1, G.r + 3, 3.5);
  S.rect('tr w1', G.l, C1, G.r, 14).rect('tr w1', G.l, C1 + 14, G.r, 2).shade(S.box(G.l, C1 - 3, G.r, 3));
  S.rect('tr w1', G.l, F1 + 3.5, 6, C1 - F1 - 3.5).rect('tr w1', G.r - 6, F1 + 3.5, 6, C1 - F1 - 3.5).rect('tr w1', G.r - 6, C1 + 16, 6, G.plate - C1 - 16).rect('tr w1', G.l, C1 + 16, 6, 24);
  S.window({ x: G.ridge - 63, y: F1 + 24, w: 126, h: 87, units: 3, cols: 2, rows: 4, transom: 15, curtain: true });
  S.window({ x: G.ridge - 54, y: F2 + 28, w: 108, h: 68, units: 3, cols: 2, rows: 4, curtain: true });
  S.window({ x: 40, y: F1 + 32, w: 60, h: 64, units: 2, cols: 2, rows: 3 });
  S.window({ x: G.ridge - 13, y: 296, w: 26, h: 42, units: 1, cols: 2, rows: 3 });
  S.poly('w3', [[G.l, 0], [G.l, under(G.l)]], false).poly('w2', [[G.r, 0], [G.r, G.plate]], false);
  rake(S, G.l, G.r, G.ridge, under, G.t, G.over);
  for (const x of [G.ridge - 180, G.ridge - 92, G.ridge + 92]) outlooker(S, x, under(x) - 2);

  S.note('PLANTING');
  const R = rng(8);
  for (const [x, w, h] of [[-26, 40, 26], [10, 36, 20], [104, 34, 17], [132, 46, 22], [174, 42, 19], [212, 46, 23], [254, 40, 19]]) S.shrub(x, w, h, Math.floor(R() * 999));
  S.shrub(286, 34, 30, 77).grass(446, 34, 26, 4).grass(476, 30, 22, 5).shrub(500, 44, 17, 6).grass(546, 32, 27, 7).shrub(572, 46, 18, 8).grass(622, 30, 25, 9);
  S.shrub(1006, 34, 30, 12).lawn(-S.x0, -20);
  S.family(-110);
}

export default {
  name: 'Modern Transitional', x0: 300, bar: 40, draw,
  stops: [0, 324, 720, 1008],
  datums: [['T.O. RIDGE', 396, 222], ['2ND FL PLATE', P2], ['2ND FL', F2], ['1ST FL', F1], ['GRADE', 0]],
  alt: 'Architect’s front elevation of House 1, drawn to scale: a tall 12 in 12 board and batten gable, a deep timber porch with a standing-seam metal roof, a stone chimney, and a set-back garage with two carriage doors. A family of three stands beside an oak.',
  schedule: [
    ['Stone water table', '1\'-9" (3 risers at 7")'], ['First floor', '1\'-9" above grade, 10\'-0" ceiling'], ['Rim band', '1\'-2"'],
    ['Second floor', '12\'-11" above grade, 9\'-0" ceiling, plate at 21\'-11"'], ['Window and door heads', '8\'-0" above each floor'],
    ['Tall gable', '27\'-0" wide, 12:12, top of ridge 33\'-0"'], ['Main roof', '10:12, ridge 28\'-3"'], ['Porch', '8\'-0" deep, 3:12 standing seam at 16"'],
    ['Garage', '24\'-0" wide, 10:12, ridge 22\'-0"'], ['Chimney', 'cap 30\'-11", 2\'-8" above the main ridge'],
  ],
  parts: [
    { id: 'w', at: [204, 217], look: 190, label: 'Windows', r: 'Whole House', c: 'Windows', i: 'Black-clad casement', pl: 'Price', p: '+$1,525.00', al: 'Homeowner', a: 'Approved', s: 'Installed', k: 5 },
    { id: 'r', at: [541, 165], look: 500, label: 'Porch roof', r: 'Front Porch', c: 'Roofer’s packet', i: 'Standing seam, 16 inch, matte bronze', pl: 'Dates', p: 'Jan 11 to 13', al: 'Roofer', a: 'Dates work', s: 'What the crew sees', t: 'Specs and dates. No prices.' },
    { id: 'd', at: [385, 40], look: 400, label: 'Front door', r: 'Entry', c: 'Front door', i: 'White oak and glass, 8 foot', pl: 'Price', p: '+$2,850.00', al: 'Homeowner', a: 'Needs an answer', s: 'Selected', k: 2 },
    { id: 'c', at: [687, 270], look: 660, label: 'Chimney', r: 'Chimney', c: 'Field note', i: 'Flashing in, cap set, ready for photos', pl: 'Logged', p: 'Dec 18', al: 'Homeowner', a: 'Shared', s: 'Filed under', t: 'House log' },
    { id: 'g', at: [864, 60], look: 850, label: 'Garage doors', r: 'Garage', c: 'Carriage doors', i: 'Cedar, two at 9 by 8', pl: 'Allowance', p: '$9,000.00', al: 'Picked', a: '$8,640.00', s: 'Ordered', k: 3 },
  ],
};
