/* HOUSE 2: Contemporary Prairie. Every number is inches from grade (y) or from the left corner of the terrace (x). */
import { ft, rng } from './sheet.mjs';

const F1 = 21, C1 = F1 + ft(10), F2 = C1 + 14, P2 = F2 + ft(9); /* 21, 141, 155, 263 */
const HEAD1 = F1 + 96, HEAD2 = F2 + 90; /* 8'-0" and 7'-6" heads */
const OVER = 36, FASCIA = 10, PITCH = 4 / 12;
const LOW = 129, HIGH = 251; /* boxed soffits: 9'-0" above the first floor, 8'-0" above the second */

/* A 4:12 hip seen from the front. The hip runs at 45 degrees in plan, so the hip line in elevation is also 4:12. */
function hip(S, { l, r, soffit, half, openL = true, openR = true, seed }) {
  const e = soffit + FASCIA, run = half + OVER, top = e + run * PITCH, a = l - (openL ? OVER : 0), b = r + (openR ? OVER : 0);
  const pts = [[a, e], [b, e], [openR ? b - run : b, top], [openL ? a + run : a, top]];
  S.shingles(pts, { exposure: 10, pitch: 4, seed, w: [9, 16] });
  S.rect('fa w1', openL ? a + run - 2 : a, top - 1, (openR ? b - run : b) - (openL ? a + run : a) + (openR ? 2 : 0) + (openL ? 2 : 0), 3.5);
  S.poly('w3', [pts[1], pts[2], pts[3], pts[0]], false);
  S.rect('cp3 w2', a, soffit, b - a, FASCIA).segs('h2', [[a, soffit + 7.5, b, soffit + 7.5]]).rect('w3 nf', a, soffit, b - a, FASCIA);
  return top;
}

function draw(S) {
  S.tree(-150, 330, 5, [[-14, -0.2], [0, 0.03], [13, 0.24]], 1.4);

  S.note('UPPER HOUSE: 35\'-0" wide, 4:12 hip, 3\'-0" overhang on every side, ridge 27\'-1"');
  const U = { l: 312, r: 732 };
  S.boards(S.box(U.l, F2 - 14, U.r - U.l, HIGH - F2 + 14), { exposure: 5.5, seed: 6, cls: 'cd', tint: 1 });
  S.stone(S.box(516, 0, U.r - 516, 141), { seed: 12, courses: [8, 12, 12, 16], len: [22, 44], rough: 0.2 });

  S.stone(S.box(U.l, 0, 36, 141), { seed: 16, courses: [8, 12, 12, 16], len: [22, 44], rough: 0.2 });

  S.note('RIBBON CLERESTORY: six 2\'-4" lites, 14\'-0" long, sill 4\'-6" above the second floor');
  S.window({ x: 552, y: F2 + 48, w: 168, h: HEAD2 - F2 - 48, units: 6, cols: 1, rows: 1, casing: 0, sill: false, curtain: false });
  S.rect('cp w1', 540, F2 + 44, 192, 4);
  S.shade(S.box(U.l, HIGH - OVER, U.r - U.l, OVER));

  S.note('GREAT ROOM: 14\'-0" x 19\'-2" double-height window wall, four 3\'-6" bays, heads at 8\'-0" and mullions on the floor lines');
  const W = { x: 348, w: 168, y: F1 + 2, top: HIGH };
  S.rect('fr w2', W.x, W.y, W.w, W.top - W.y);
  const rows = [[W.y + 3, HEAD1 - 1.5], [HEAD1 + 1.5, 154], [158, 203.5], [206.5, W.top - 3]];
  let g = '', sheen = '';
  S.inside(S.box(W.x + 2, W.y + 2, W.w - 4, W.top - W.y - 4), () => {
    S.rect('gl', W.x, W.y, W.w, W.top - W.y);
    /* inside: a far wall, the bridge at the second floor, a hanging light and the stair */
    S.rect('in1', W.x, F2 - 12, W.w, 12).segs('in2', Array.from({ length: 22 }, (_, i) => [W.x + 8 * i, F2, W.x + 8 * i, F2 + 38])).segs('in3', [[W.x, F2 + 38, W.x + W.w, F2 + 38]]);
    for (const [x, y] of [[418, 176], [432, 190], [446, 170]]) S.segs('in3', [[x, 251, x, y + 7]]).d('li w0', `M${S.p(x - 4.5, y)}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0`);
    const st = W.x + 92, up = Array.from({ length: 13 }, (_, k) => k); /* stair: 7 1/2" risers, 10" treads */
    S.poly('in1', [[st, F1], [st + 13, F1], [st + 140, F1 + 95.3], [st + 140, F1 + 105]]).segs('in3', up.map((k) => [st + 10 * k, F1 + 7.5 * (k + 1), st + 10 * k + 11, F1 + 7.5 * (k + 1)])).segs('in3', [[st, F1 + 40, st + 140, F1 + 145], [st + 1, F1, st + 1, F1 + 41]]);
    S.rect('in1', W.x + 14, F1 + 2, 66, 17).rect('in1', W.x + 14, F1 + 19, 8, 13).rect('in1', W.x + 72, F1 + 19, 8, 10);
    S.d('gt', S.pts(S.box(W.x, 214, W.w, 37)));
    for (const [a, w] of [[-70, 34], [-26, 12], [70, 26]]) sheen += S.pts([[W.x + a, W.y], [W.x + a + w, W.y], [W.x + a + w + 108, W.top], [W.x + a + 108, W.top]]);
    S.d('sn', sheen);
  });
  for (const [a, b] of rows) for (let i = 0; i < 4; i++) g += S.pts(S.box(W.x + 3 + i * 41, a, 39, b - a));
  let bars = '';
  for (let i = 1; i < 4; i++) bars += S.pts(S.box(W.x + i * 41 + 1, W.y, 2.6, W.top - W.y));
  for (const y of [HEAD1 - 1.5, 203.5]) bars += S.pts(S.box(W.x, y, W.w, 3));
  S.d('fr', bars + S.pts(S.box(W.x, 154, W.w, 4)) + S.pts(S.box(W.x, W.y, W.w, 3)) + S.pts(S.box(W.x, W.top - 3, W.w, 3)) + S.pts(S.box(W.x, W.y, 3, W.top - W.y)) + S.pts(S.box(W.x + W.w - 3, W.y, 3, W.top - W.y)));
  S.d('ss', g);
  S.shade(S.box(W.x, W.top - OVER, W.w, OVER));

  S.note('ENTRY: 3\'-0" x 8\'-0" oak pivot door with 1\'-6" sidelights under a cantilevered canopy');
  const c = 594;
  S.rect('fr w2', c - 42, F1, 84, 100);
  for (const s of [-1, 1]) S.window({ x: c + s * 30 - 10.5, y: F1 + 1, w: 21, h: 97, units: 1, cols: 1, rows: 1, casing: 0, sill: false });
  S.boards(S.box(c - 18, F1 + 1, 36, 96), { exposure: 8, seed: 3, cls: 'dr' }).rect('w2 nf', c - 18, F1 + 1, 36, 96).rect('ir', c + 11, F1 + 24, 2, 50);
  S.window({ x: 654, y: F1 + 44, w: 66, h: 52, units: 3, cols: 1, rows: 1, casing: 0, sill: false }).rect('cp w1', 651, F1 + 40.5, 72, 3.5);
  S.rect('ir', 545, F1 + 58, 3, 14).rect('li', 545.7, F1 + 60, 1.6, 10);
  S.shade(S.box(540, LOW - 58, U.r - 540, 58));

  S.note('LIMESTONE PIER: 2\'-0" wide, plinth to soffit');
  S.stone(S.box(516, 0, 24, HIGH), { seed: 44, courses: [12, 16, 16], len: [24, 60], rough: 0.2 }).rect('w2 nf', 516, 0, 24, HIGH).shade(S.box(516, HIGH - OVER, 24, OVER)).shade(S.box(534, 0, 6, HIGH));

  hip(S, { l: U.l, r: U.r, soffit: HIGH, half: ft(13), seed: 2 });

  S.note('GARAGE WING: 25\'-0" wide, one story, the same 4:12 hip and 3\'-0" eave, two 9\'-0" x 8\'-0" cedar doors');
  const K = { l: 732, r: 1032 };
  S.stone(S.box(K.l, 0, 300, LOW), { seed: 14, courses: [8, 12, 12, 16], len: [16, 34], rough: 0.2 });
  S.boards(S.box(K.l, 102, 300, LOW - 102), { exposure: 5.5, seed: 9, cls: 'cd', tint: 1 }).segs('w1', [[K.l, 102, K.r, 102]]);
  for (const x of [760, 896]) {
    S.rect('fr w2', x - 2, 6, 112, 98);
    S.boards(S.box(x, 6, 108, 96), { exposure: 6, seed: x, cls: 'cd', tint: 1 });
    S.segs('w1', [24, 48, 72].map((h) => [x, 6 + h, x + 108, 6 + h]));
    S.window({ x: x + 86, y: 8, w: 16, h: 92, units: 1, cols: 1, rows: 4, casing: 0, sill: false });
  }
  for (const x of [746, 882, 1018]) S.rect('ir w1', x - 2.5, 74, 5, 15).rect('li', x - 1.5, 72.5, 3, 2);
  S.shade(S.box(K.l, LOW - OVER, 300, OVER)).poly('w3', [[K.r, 0], [K.r, LOW]], false).poly('w2', [[K.l, 0], [K.l, LOW]], false);
  hip(S, { l: K.l, r: K.r, soffit: LOW, half: ft(13), openL: false, seed: 7 });

  S.note('ENTRY CANOPY: cantilevers 5\'-0" on steel, its edge in line with the garage fascia');
  S.rect('cp3 w2', 528, LOW, 204, FASCIA).segs('h2', [[528, LOW + 7.5, 732, LOW + 7.5]]).rect('cd w1', 534, LOW - 3, 198, 3).poly('w3', [[732, LOW], [528, LOW], [528, LOW + FASCIA], [732, LOW + FASCIA]], false);

  S.note('TERRACE: 20\'-0" covered, cedar soffit, glass wall set back 12\'-0", limestone corner pier');
  S.boards(S.box(0, F1, 240, LOW - F1), { exposure: 5.5, seed: 17, cls: 'cd', tint: 1 });
  S.window({ x: 44, y: F1, w: 184, h: 96, units: 4, cols: 1, rows: 1, casing: 0, sill: false, mull: 4 });
  S.inside(S.box(46, F1 + 3, 180, 91), () => S.rect('in1', 140, F1, 40, 29).segs('in3', [[160, 117, 160, 84]]).poly('li w0', [[150, 76], [170, 76], [164, 84], [156, 84]]));
  S.shade(S.box(0, F1, 240, LOW - F1), true);
  S.rect('cd w1', 0, LOW - 9, 240, 9);
  for (let x = 14; x < 240; x += 24) S.rect('tbd w1', x, LOW - 6, 4, 6);
  /* lounge chairs and a low fire table on the terrace */
  for (const [x, s] of [[76, 1], [172, -1]]) S.poly('ir w0', [[x - s * 14, F1 + 13], [x + s * 14, F1 + 16], [x + s * 14, F1 + 13], [x - s * 13, F1 + 10]]).poly('ir', [[x - s * 14, F1 + 12], [x - s * 21, F1 + 32], [x - s * 18.5, F1 + 32], [x - s * 10.5, F1 + 13]]).segs('w2', [[x - s * 11, F1 + 11, x - s * 13, F1], [x + s * 12, F1 + 14, x + s * 13, F1]]);
  S.rect('bf w1', 106, F1, 36, 14).d('li', S.smooth([[116, F1 + 14], [118, F1 + 20], [121, F1 + 17], [124, F1 + 24], [127, F1 + 18], [130, F1 + 21], [132, F1 + 14]]));
  S.stone(S.box(0, F1, 24, LOW - F1), { seed: 50, courses: [12, 16, 16], len: [24, 60], rough: 0.2 }).rect('w2 nf', 0, F1, 24, LOW - F1).shade(S.box(17, F1, 7, LOW - F1)).shade(S.box(0, LOW - 14, 24, 14));
  S.stone(S.box(-12, 0, 252, F1 - 3), { seed: 51, courses: [9], len: [24, 44], rough: 0.2 }).rect('cp w2', -14, F1 - 3, 254, 3).segs('w3', [[-12, 0, -12, F1 - 3]]);
  hip(S, { l: 0, r: 240, soffit: LOW, half: ft(13), openR: false, seed: 3 });

  S.note('FIREPLACE MASS: board-formed concrete, 8\'-0" wide, 30\'-6" tall, 3\'-0" above every roof within 10\'-0"');
  const M = { x: 240, w: 96, h: 366 };
  S.boards(S.box(M.x, 0, M.w, M.h), { exposure: 7.5, seed: 13, cls: 'bf', tint: 1 });
  S.segs('w1', [[288, 0, 288, M.h], ...[90, 180, 270].map((y) => [M.x, y, M.x + M.w, y])]);
  let ties = ''; for (const y of [30, 60, 120, 150, 210, 240, 300, 330]) for (const x of [252, 276, 300, 324]) ties += `M${S.p(x - 0.9, y)}a.9 .9 0 1 0 1.8 0a.9 .9 0 1 0 -1.8 0`;
  S.d('ir', ties);
  S.shade(S.box(M.x + M.w - 14, 0, 14, M.h)).shade([[336, 0], [350, 0], [350, HIGH - 8], [336, HIGH]]);
  S.rect('cp w2', M.x - 3, M.h, M.w + 6, 5).rect('ir w1', 258, M.h + 5, 60, 7).rect('ir w2', 254, M.h + 12, 68, 3).rect('w3 nf', M.x, 0, M.w, M.h);

  S.note('PLINTH AND STEPS: 1\'-9" limestone, 3 risers at 7"');
  S.stone(S.box(336, 0, 396, F1 - 3), { seed: 60, courses: [9], len: [24, 44], rough: 0.2 }).rect('cp w2', 336, F1 - 3, 396, 3);
  for (let i = 0; i < 3; i++) S.rect('cp w1', c - 66 + i * 5, i * 7, 132 - i * 10, 7).shade(S.box(c - 66 + i * 5, i * 7 + 3.6, 132 - i * 10, 1.6)).segs('w1', [[c - 66 + i * 5, i * 7 + 5.4, c + 66 - i * 5, i * 7 + 5.4]]);

  S.note('PLANTING');
  const R = rng(4);
  for (const x of [-8, 20, 50, 82, 112, 146, 176, 206]) S.grass(x, 34, 20 + R() * 12, Math.floor(R() * 999));
  for (const [x, w, h] of [[342, 44, 15], [384, 50, 18], [432, 46, 14], [664, 40, 16]]) S.shrub(x, w, h, Math.floor(R() * 999));
  for (const x of [478, 502, 700]) S.grass(x, 30, 26, x);
  S.shrub(1030, 40, 20, 71).lawn(-S.x0, -30);
  S.family(-100);
}

export default {
  name: 'Contemporary Prairie', x0: 272, bar: 40, draw,
  day: { sl: '#645C50', s0: '#DDD5C5', s1: '#D3CAB8', s2: '#E6DFD1', s3: '#CDC3AF', cd: '#B07F4E' },
  stops: [0, 240, 336, 732, 1032],
  datums: [['T.O. CHIMNEY', 371, 342], ['T.O. RIDGE', 325, 580], ['2ND FL', F2], ['1ST FL', F1], ['GRADE', 0]],
  alt: 'Architect’s front elevation of House 2, drawn to scale: a long, low Prairie house with 4 in 12 hipped roofs, three-foot eaves, a double-height window wall, a board-formed concrete fireplace mass, a covered terrace and a cedar garage. A family of three stands on the lawn.',
  schedule: [
    ['Limestone plinth', '1\'-9" (3 risers at 7")'], ['First floor', '1\'-9" above grade, 10\'-0" ceiling'], ['Rim band', '1\'-2"'],
    ['Second floor', '12\'-11" above grade, 9\'-0" ceiling'], ['Window and door heads', '8\'-0" first floor, 7\'-6" second floor'],
    ['Roofs', 'all 4:12 hips, 3\'-0" overhang, 10" fascia'], ['Ridges', '27\'-1" upper, 16\'-11" wings'],
    ['Window wall', '14\'-0" wide, first floor to upper soffit'], ['Fireplace mass', '8\'-0" x 30\'-6", cap 30\'-11"'], ['Garage doors', 'two at 9\'-0" x 8\'-0"'],
  ],
  parts: [
    { id: 'g', at: [432, 137], look: 440, label: 'Window wall', r: 'Great Room', c: 'Window wall', i: 'Bronze frames, clear low-E glass', pl: 'Price', p: '+$6,400.00', al: 'Homeowner', a: 'Approved', s: 'Ordered', k: 3 },
    { id: 'c', at: [288, 285], look: 330, label: 'Fireplace wall', r: 'Fireplace', c: 'Field note', i: 'Forms stripped, board marks look right', pl: 'Logged', p: 'Dec 17', al: 'Homeowner', a: 'Shared', s: 'Filed under', t: 'House log' },
    { id: 't', at: [124, 80], look: 150, label: 'Terrace ceiling', r: 'Terrace', c: 'Trim carpenter’s packet', i: 'Clear cedar soffit, hidden nails', pl: 'Dates', p: 'Jan 18 to 20', al: 'Carpenter', a: 'Dates work', s: 'What the crew sees', t: 'Specs and dates. No prices.' },
    { id: 'd', at: [594, 45], look: 640, label: 'Front door', r: 'Entry', c: 'Front door', i: 'White oak pivot, 8 foot', pl: 'Price', p: '+$3,200.00', al: 'Homeowner', a: 'Needs an answer', s: 'Selected', k: 2 },
    { id: 'r', at: [840, 164], look: 800, label: 'Roof', r: 'Roof', c: 'Draw 4 of 8', i: 'Dried in, roof complete', pl: 'Amount', p: '$84,000.00', al: 'Homeowner', a: 'Paid Dec 18', s: 'Filed under', t: 'Invoices and draws' },
  ],
};
