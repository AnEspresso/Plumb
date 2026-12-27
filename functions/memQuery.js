'use strict';
/* Test helper: collection(c).where(field, '==', value) for the in-memory Firestore in the billing tests. As in Firestore,
   == null matches a field that is there and null, never a missing one. */
module.exports = (docs, snap, ref) => (c) => {
  const q = (conds) => ({
    where: (f, op, v) => { if (op !== '==') throw new Error('memQuery: operator ' + op); return q(conds.concat([[f, v]])); },
    get: async () => {
      const out = [];
      for (const [p, d] of docs) if (p.startsWith(c + '/') && p.split('/').length === 2 && conds.every(([f, v]) => d[f] === v)) out.push(snap(p));
      return { docs: out, size: out.length };
    } });
  return Object.assign(q([]), { doc: (id) => ref(c + '/' + id) });
};
