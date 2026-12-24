/* A small drafting kit for the Concept A house elevations.
 *
 * SCALE: 12 px = 1'-0", so 1 px = 1". Every number handed to this file is a real inch: x runs right from the left corner of the
 * house, y runs UP from finished grade. Sheet turns those into SVG pixels in one place (px/py), so a drawing cannot drift off scale.
 * Sun: upper left at 45 degrees, the drafting convention, so an overhang of n inches throws a shadow n inches down. */
import { drawFamily } from './people.mjs';

export const GRADE = 540;
export const ft = (f, i = 0) => f * 12 + i;
const r1 = (n) => String(Math.round(n * 10) / 10);

export const feet = (inches) => {
  const n = Math.round(inches);
  return `${Math.floor(n / 12)}'-${n % 12}"`;
};

/* The same seed gives the same stones and leaves every time. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* Keep the part of a polygon inside a rectangle (used for the sheen on glass). */
function clipRect(pts, x0, y0, x1, y1) {
  const cut = (P, inside, meet) => P.flatMap((b, i) => {
    const a = P[(i + P.length - 1) % P.length];
    if (inside(b)) return inside(a) ? [b] : [meet(a, b), b];
    return inside(a) ? [meet(a, b)] : [];
  });
  const atX = (X) => (a, b) => [X, a[1] + (b[1] - a[1]) * (X - a[0]) / (b[0] - a[0])];
  const atY = (Y) => (a, b) => [a[0] + (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1]), Y];
  let p = pts;
  for (const [i, m] of [[(q) => q[0] >= x0, atX(x0)], [(q) => q[0] <= x1, atX(x1)], [(q) => q[1] >= y0, atY(y0)], [(q) => q[1] <= y1, atY(y1)]]) {
    if (p.length) p = cut(p, i, m);
  }
  return p;
}

export class Sheet {
  constructor(x0, id) { this.x0 = x0; this.id = id; this.out = []; this.defs = []; this.n = 0; }
  px(x) { return r1(this.x0 + x); }
  py(y) { return r1(GRADE - y); }
  p(x, y) { return `${this.px(x)} ${this.py(y)}`; }
  note(t) { this.out.push(`<!-- ${t} -->`); return this; }
  raw(s) { this.out.push(s); return this; }
  d(cls, d, extra = '') { if (d) this.out.push(`<path class="${cls}" d="${d}"${extra}/>`); return this; }
  pts(pts, close = true) { return `M${pts.map(([x, y]) => this.p(x, y)).join('L')}${close ? 'Z' : ''}`; }
  poly(cls, pts, close = true) { return this.d(cls, this.pts(pts, close)); }
  box(x, y, w, h) { return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; }
  rect(cls, x, y, w, h) { return this.poly(cls, this.box(x, y, w, h)); }
  segs(cls, segs) { return this.d(cls, segs.map(([a, b, c, e]) => `M${this.p(a, b)}L${this.p(c, e)}`).join('')); }
  /* a smooth closed outline through points, for people and plants */
  smooth(pts, close = true) {
    const n = pts.length;
    const at = (i) => (close ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
    let d = `M${this.p(...pts[0])}`;
    for (let i = 0; i < (close ? n : n - 1); i++) {
      const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      d += `C${this.p(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6)} ${this.p(c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6)} ${this.p(...c)}`;
    }
    return d + (close ? 'Z' : '');
  }
  /* draw fn inside an outline */
  inside(pts, fn) {
    const id = `${this.id}c${++this.n}`;
    this.defs.push(`<clipPath id="${id}"><path d="${typeof pts === 'string' ? pts : this.pts(pts)}"/></clipPath>`);
    this.out.push(`<g clip-path="url(#${id})">`); fn(); this.out.push('</g>');
    return this;
  }
  shade(pts, deep = false) { return this.poly(deep ? 'sh2' : 'sh', pts); }

  /* ---- materials ---- */
  /* Coursed stone. Real course heights and stone lengths, in inches, three tints. */
  stone(pts, { seed = 1, courses = [6, 7, 8, 10], len = [9, 26], rough = 0.5, cls = 'st' } = {}) {
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const R = rng(seed), tone = ['', '', '', ''], j = () => (R() - 0.5) * rough;
    let prev = -1;
    this.poly(`${cls}m`, pts);
    return this.inside(pts, () => {
      for (let y = y0; y < y1 - 0.5;) {
        let k = Math.floor(R() * courses.length); if (k === prev && courses.length > 1) k = (k + 1) % courses.length;
        prev = k;
        let h = courses[k]; if (y1 - y - h < 3.5) h = y1 - y;
        for (let x = x0 - R() * len[0]; x < x1;) {
          const w = len[0] + R() * (len[1] - len[0]);
          tone[Math.floor(R() * 4)] += this.pts([[x + 0.4 + j(), y + 0.4 + j()], [x + w - 0.4 + j(), y + 0.4 + j()], [x + w - 0.4 + j(), y + h - 0.4 + j()], [x + 0.4 + j(), y + h - 0.4 + j()]]);
          x += w;
        }
        y += h;
      }
      tone.forEach((d, i) => this.d(`${cls}s ${cls}${i}`, d));
    });
  }
  /* Slate or shakes: courses at the true projected exposure (exposure x sin of the pitch) with staggered joints. */
  shingles(pts, { exposure = 10, pitch = 12, seed = 1, w = [7, 13], cls = 'sl' } = {}) {
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const v = exposure * Math.sin(Math.atan(pitch / 12)), R = rng(seed);
    let course = '', joints = '', a = '', b = '';
    this.poly(cls, pts);
    return this.inside(pts, () => {
      for (let y = y0; y < y1; y += v) {
        course += `M${this.p(x0, y)}H${this.px(x1)}`;
        for (let x = x0 - R() * 10; x < x1;) {
          const q = w[0] + R() * (w[1] - w[0]), t = R();
          if (t < 0.13) a += this.pts(this.box(x, y, q, v)); else if (t > 0.9) b += this.pts(this.box(x, y, q, v));
          joints += `M${this.p(x, y)}v${r1(-v)}`; x += q;
        }
      }
      this.d(`${cls}a`, a).d(`${cls}b`, b).d('h1 rj', joints).d('h2 rj', course);
    });
  }
  /* Standing seam: ribs run straight up the slope, so in elevation they are dead vertical at the true panel width. */
  seams(pts, { panel = 16, cls = 'mt', from = null } = {}) {
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let lo = '', hi = '';
    this.poly(cls, pts);
    return this.inside(pts, () => {
      for (let x = from ?? x0 + ((x1 - x0) % panel) / 2; x < x1; x += panel) { lo += `M${this.p(x + 0.7, y0)}V${this.py(y1)}`; hi += `M${this.p(x - 0.5, y0)}V${this.py(y1)}`; }
      this.d(`${cls}l`, lo).d(`${cls}h`, hi);
    });
  }
  /* Board and batten: 2 1/2" battens at a true spacing. */
  battens(pts, { oc = 14, from, cls = 'bb' } = {}) {
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    let l = '', s = '';
    this.poly(cls, pts);
    return this.inside(pts, () => {
      for (let x = from ?? x0; x < x1; x += oc) { l += `M${this.p(x - 1.25, y0)}V${this.py(y1)}`; s += `M${this.p(x + 1.25, y0)}V${this.py(y1)}`; }
      this.d('h1', l).d('h2', s);
    });
  }
  /* Horizontal boards: lap siding or cedar, at the true exposure, with a few butt joints and tints. */
  boards(pts, { exposure = 6, seed = 1, cls = 'lp', tint = 0 } = {}) {
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const R = rng(seed); let l = '', a = '', b = '';
    this.poly(cls, pts);
    return this.inside(pts, () => {
      for (let y = y0; y < y1; y += exposure) {
        l += `M${this.p(x0, y)}H${this.px(x1)}`;
        if (tint) for (let x = x0 - R() * 90; x < x1;) { const w = 60 + R() * 110, t = R(); if (t < 0.3) a += this.pts(this.box(x, y, w, exposure)); else if (t > 0.72) b += this.pts(this.box(x, y, w, exposure)); l += `M${this.p(x, y)}v${-exposure}`; x += w; }
      }
      this.d('tl', a).d('td', b).d('h2', l);
    });
  }
  /* A timber with a little grain. */
  timber(pts, cls = 'tb') { return this.poly(`${cls} w2`, pts); }

  /* ---- openings ---- */
  /* One window unit. x, y is the bottom left of the frame, w x h its size. units = casements side by side, cols x rows = true
   * divided lites in each, transom = height of a transom above the casements (inside h). */
  window({ x, y, w, h, units = 2, cols = 2, rows = 4, transom = 0, casing = 4, head = 6, sill = true, curtain = false, frame = 'fr', mull = 2.5, dark = false, trim = 'tr' }) {
    if (casing) {
      this.rect(`${trim} w1`, x - casing, y, w + 2 * casing, h + head);
      this.rect(`${trim} w1`, x - casing - 1.5, y + h + head, w + 2 * casing + 3, 1.8);
    }
    if (sill) this.rect(`${trim} w1`, x - casing - 1.5, y - 2.8, w + 2 * casing + 3, 2.8);
    this.rect(`${frame} w0`, x, y, w, h);
    const f = 2.6, panes = [], uw = (w - 2 * (f - mull / 2)) / units, base = h - transom;
    for (let u = 0; u < units; u++) {
      const ux = x + f - mull / 2 + u * uw + mull / 2, gw = uw - mull;
      panes.push([ux + 0.9, y + f + 0.9, gw - 1.8, base - f * (transom ? 1.4 : 2) - 1.8, cols, rows]);
      if (transom) panes.push([ux + 0.9, y + base + 0.9, gw - 1.8, transom - f - 1.8, cols, 1]);
    }
    let g = '', bars = '', sheen = '', sash = '', cur = '', fold = '';
    for (const [a, b, c, e, m, n] of panes) {
      g += this.pts(this.box(a, b, c, e));
      sash += this.pts(this.box(a - 1.1, b - 1.1, c + 2.2, e + 2.2));
      for (let i = 1; i < m; i++) bars += `M${this.p(a + (c * i) / m, b)}v${r1(-e)}`;
      for (let i = 1; i < n; i++) bars += `M${this.p(a, b + (e * i) / n)}h${r1(c)}`;
      for (const [o, t] of [[0.06, 0.2], [0.34, 0.08]]) {
        const q = clipRect([[a + c * o - e * 0.1, b], [a + c * (o + t) - e * 0.1, b], [a + c * (o + t) + e * 0.42, b + e], [a + c * o + e * 0.42, b + e]], a, b, a + c, b + e);
        if (q.length > 2) sheen += this.pts(q);
      }
    }
    if (curtain) {
      const [a, b, , e] = panes[0], z = panes[transom ? panes.length - 2 : panes.length - 1], cw = Math.min(9, z[2] * 0.42);
      for (const [q, s] of [[a, 1], [z[0] + z[2], -1]]) {
        cur += this.pts([[q, b], [q + s * cw * 0.8, b], [q + s * cw * 0.65, b + e * 0.5], [q + s * cw, b + e], [q, b + e]]);
        for (let i = 1; i < 4; i++) fold += `M${this.p(q + (s * cw * i) / 4.6, b)}v${r1(-e)}`;
      }
    }
    this.d('gl', g).d('cu', cur).d('h1', fold).d('gt', panes.map(([a, b, c, e]) => this.pts(this.box(a, b + e * 0.72, c, e * 0.28))).join(''));
    this.d('sn', sheen).d('ss', sash).d('mu', bars);
    if (dark) this.rect('sh', x, y, w, h);
    return this;
  }
  /* ---- planting ---- */
  shrub(x, w, h, seed = 1, cls = 'lf', base = 0) {
    const R = rng(seed), top = [], n = Math.max(6, Math.round(w / 6));
    for (let i = 0; i <= n; i++) { const t = i / n; top.push([x + w * t, base + h * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * t)), 0.45) * (0.84 + R() * 0.2)]); }
    this.d('lw', this.smooth([[x + 2, base], ...top, [x + w - 2, base]]));
    let d = '', dk = '';
    for (let i = 0; i < w * h * 0.09; i++) {
      const t = R(), q = R(), a = R() * 6.28, y = base + 1 + q * h * 0.93 * Math.pow(Math.sin(Math.PI * (0.05 + 0.9 * t)), 0.5);
      const s = `M${this.p(x + w * t, y)}q${r1(Math.cos(a) * 2)} ${r1(-1.4)} ${r1(Math.cos(a) * 2.8)} ${r1(Math.sin(a) * 2.6)}`;
      if (q < 0.45 && t > 0.3) dk += s; else d += s;
    }
    return this.d(cls, d).d('lk', dk);
  }
  grass(x, w, h, seed = 1) {
    const R = rng(seed); let d = '', e = '';
    for (let i = 0; i < w * 0.9; i++) {
      const b = x + w * (0.35 + R() * 0.3), t = (R() - 0.5) * 1.15, k = h * (0.62 + R() * 0.4) * (1 - Math.abs(t) * 0.45);
      const s = `M${this.p(b, 0)}Q${this.p(b + t * w * 0.2, k * 0.75)} ${this.p(b + t * w, k)}`;
      if (R() < 0.7) d += s; else e += s;
    }
    return this.d('lf', d).d('lk', e);
  }
  lawn(a, b, seed = 9) {
    const R = rng(seed); let d = '';
    for (let x = a; x < b; x += 3 + R() * 12) d += `M${this.p(x, 0)}l${r1((R() - 0.5) * 3)} ${r1(-2.5 - R() * 5)}`;
    return this.d('lf', d);
  }
  /* A cone or column of clipped green (hornbeam, cypress). */
  cone(x, w, h, seed = 1, trunk = 14) {
    const R = rng(seed), l = [], r = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12, k = (w / 2) * Math.pow(Math.sin(Math.PI * (0.13 + 0.87 * t)), 0.72) * (1.02 - 0.15 * t); l.push([x - k * (0.93 + R() * 0.12), trunk + (h - trunk) * t]); r.unshift([x + k * (0.93 + R() * 0.12), trunk + (h - trunk) * t]); }
    this.rect('tk w1', x - 2, 0, 4, trunk + 4);
    this.d('lw2', this.smooth([...l, ...r]));
    let d = '', dk = '';
    for (let i = 0; i < w * h * 0.07; i++) {
      const t = Math.pow(R(), 1.15), s = R() * 2 - 1, k = (w / 2) * Math.pow(Math.sin(Math.PI * (0.13 + 0.87 * t)), 0.72) * (1.02 - 0.15 * t);
      const q = `M${this.p(x + s * k, trunk + (h - trunk) * t)}q${r1((R() - 0.5) * 3)} -2.6 ${r1((R() - 0.5) * 4)} -4.6`;
      if (s > 0.15) dk += q; else d += q;
    }
    return this.d('lf', d).d('lk', dk);
  }
  /* A light multi-stem tree. stems = [[foot x, lean], ...] */
  tree(x, h, seed = 1, stems = [[-9, -0.2], [2, 0.05], [11, 0.26]], leaves = 1) {
    const R = rng(seed), limb = [], tips = [];
    const grow = (a, b, dir, len, wd, depth) => {
      const c = a + Math.cos(dir) * len, e = b + Math.sin(dir) * len, bend = (R() - 0.5) * len * 0.2;
      limb.push([a, b, (a + c) / 2 + bend, (b + e) / 2, c, e, wd]);
      if (depth === 0 || len < 9) { tips.push([c, e]); return; }
      if (depth < 4) tips.push([c, e]);
      const k = depth > 3 ? 2 : 2 + (R() > 0.5 ? 1 : 0);
      for (let i = 0; i < k; i++) grow(c, e, dir + (i - (k - 1) / 2) * (0.62 + R() * 0.3) + (R() - 0.5) * 0.24 + (1.57 - dir) * 0.08, len * (0.64 + R() * 0.17), wd * 0.62, depth - 1);
    };
    for (const [o, lean] of stems) grow(x + o, 0, Math.PI / 2 - lean, h * 0.31, 6.5, 6);
    const q = (l) => `M${this.p(l[0], l[1])}Q${this.p(l[2], l[3])} ${this.p(l[4], l[5])}`;
    this.raw(`<g class="lws">${tips.filter((_, i) => i % 5 === 0).map(([a, b]) => `<circle cx="${this.px(a)}" cy="${this.py(b)}" r="${r1(12 + R() * 12)}"/>`).join('')}</g>`);
    for (const w of [6.5, 4.03, 2.5]) {
      const d = limb.filter((l) => Math.abs(l[6] - w) < 0.1).map(q).join('');
      this.d('bko', d, ` style="stroke-width:${w + 1.4}"`).d('bki', d, ` style="stroke-width:${w}"`);
    }
    this.d('w1 nf', limb.filter((l) => l[6] < 2.4 && l[6] > 1.2).map(q).join('')).d('h2', limb.filter((l) => l[6] <= 1.2).map(q).join(''));
    let d = '', dk = '';
    for (const [a, b] of tips) for (let i = 0; i < 3 * leaves; i++) { const s = `M${this.p(a + (R() - 0.5) * 22, b + (R() - 0.5) * 20)}q${r1((R() - 0.5) * 5)} 1 ${r1((R() - 0.5) * 6)} ${r1(2 + R() * 3)}`; if (R() < 0.6) d += s; else dk += s; }
    return this.d('lf', d).d('lk', dk);
  }

  /* ---- the family, for scale: 5'-11", 5'-6" and a 3'-7" child, seen from behind as they look at their house ---- */
  family(x) { drawFamily(this, x); return this; }

  /* ---- drafting marks ---- */
  dims(stops) {
    let d = '', t = '';
    for (const x of stops) d += `M${this.px(x)} 558v20M${r1(this.x0 + x - 3.5)} 575.5l7 -7`;
    d += `M${this.px(stops[0] - 8)} 572H${this.px(stops[stops.length - 1] + 8)}`;
    for (let i = 1; i < stops.length; i++) t += `<text class="dimt" text-anchor="middle" x="${this.px((stops[i] + stops[i - 1]) / 2)}" y="567">${feet(stops[i] - stops[i - 1])}</text>`;
    this.d('dim', d); this.raw(t.replaceAll('"</text>', '&quot;</text>'));
    return this;
  }
  /* datum lines: [label, height above grade, x where the dashed leader starts, ...gaps as [from, to] so it never crosses a chimney] */
  datums(list, x = 1346) {
    let dash = '', line = '', dot = '', t = '';
    for (const [label, y, from, ...gaps] of list) {
      const Y = this.py(y);
      if (from !== undefined) dash += `M${this.px(from)} ${Y}${gaps.map(([a, b]) => `H${this.px(a)}M${this.px(b)} ${Y}`).join('')}H${x - 4}`;
      line += `M${x} ${Y}H${x + 90}M${x + 0.5} ${Y}a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0M${x + 5} ${r1(GRADE - y - 6.5)}v13`;
      dot += `M${x + 5} ${Y}v-4.5a4.5 4.5 0 0 1 4.5 4.5ZM${x + 5} ${Y}v4.5a4.5 4.5 0 0 1 -4.5 -4.5Z`;
const h = y ? feet(y).replace('"', '&quot;') : "0'-0&quot;", tx = (o, v) => `<text class="dimt" x="${x + 14}" y="${r1(GRADE - y + o)}">${v}</text>`;
      t += y > 40 ? tx(-4.5, label) + tx(11.5, h) : tx(y ? -4.5 : 11.5, `${label}&#160; ${h}`); /* the two lowest sit 1'-9" apart, so each takes one line */
    }
    return this.d('dim', dash, ' stroke-dasharray="7 4"').d('dim', line).d('dimf', dot).raw(t);
  }
  /* graphic scale: 0 to 16 feet, true at any size on any screen */
  scalebar(x = 40) {
    this.raw(`<path class="dimf" d="M${x} 566h48v4h-48ZM${x + 96} 566h96v4h-96Z"/><path class="dim" d="M${x} 566h192v4h-192Z"/>` + [[0, '0'], [48, "4'"], [96, "8'"], [192, "16'"]].map(([a, t]) => `<text class="dimt" text-anchor="middle" x="${x + a}" y="583">${t}</text>`).join(''));
    return this;
  }
}
