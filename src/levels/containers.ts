/**
 * Series: Containers in Memory.
 */

import { preds } from '../engine/checks';
import type { Sequence } from '../engine/types';

export const series: Sequence[] = [
  {
    id: 'containers',
    title: 'Containers in Memory',
    levels: [
      {
        id: 'list-update-in-place',
        eli: 'eli10',
        name: 'List update in place',
        brief: 'Bind `xs` to `[1, 2]`, then set index 0 to 9 so the list becomes `[9, 2]` — same object, new contents.',
        hint: 'xs[0] = 9',
        start: '',
        command: 2,
        difficulty: 2,
        goal: {
          type: 'predicates',
          predicates: [preds.hasType('xs', 'list'), preds.hasRepr('xs', '[9, 2]')],
        },
        solution: 'xs = [1, 2]\nxs[0] = 9',
        lesson: `\`xs[0] = 9\` edits the list **in place** — the same heap object now holds a different first element. No new object, no rebind; the amber edges are unchanged, the box’s contents changed.

Subscript assignment mutates the container it names, which is exactly what you expect for in-place updates.`,
        learning: ['Index assignment mutates the container in place', 'The object identity is preserved across in-place edits'],
        fieldNotes: ['In-place edits change the object, not the name — `xs[0] = 9` leaves `xs` pointing at the same list', 'Be careful mutating a list you are iterating over'],
      },
      {
        id: 'dict-entry',
        eli: 'eli10',
        name: 'Dict entry',
        brief: 'Create `d = {"lang": "Python"}` then add the key `"level"` with value `1`. Keys and values both live inside the heap object.',
        hint: "d['level'] = 1",
        start: '',
        command: 2,
        difficulty: 2,
        goal: {
          type: 'predicates',
          predicates: [preds.hasType('d', 'dict'), preds.hasRepr('d', "{'lang': 'Python', 'level': 1}")],
        },
        solution: 'd = {"lang": "Python"}\nd["level"] = 1',
        lesson: `A dictionary is one heap object holding **key → value pairs**. \`d["level"] = 1\` inserts a new pair into the existing box rather than rebinding \`d\`.

Keys are part of the object; setting a brand-new key grows the object in place. The name \`d\` still points at the very same box it did before.`,
        learning: ['A dict is a single heap object of key/value pairs', 'Setting a new key mutates the dict in place'],
        fieldNotes: ['`dict` lookup is amortized O(1) via a hash table', 'Keys must be hashable — unhashable lists cannot be keys'],
      },
      {
        id: 'tuple-identity',
        eli: 'eli10',
        name: 'Tuple identity',
        brief: 'Create tuple `t = (1, 2)` and bind `u = t`. They are the same object because `u = t` copies the reference.',
        hint: 't = (1, 2) then u = t',
        start: '',
        command: 2,
        difficulty: 2,
        goal: {
          type: 'predicates',
          predicates: [preds.aliased('t', 'u'), preds.hasType('t', 'tuple')],
        },
        solution: 't = (1, 2)\nu = t',
        lesson: `\`u = t\` binds \`u\` to the **same tuple object** \`t\` points at — it copies the reference, exactly as with lists. Two tuples with equal contents (\`t = (1, 2)\`, \`u = (1, 2)\`) would still be two separate objects.

Tuples are immutable, so that shared object can never change: there is no in-place edit to accidentally fall out of. Because tuples cannot change, you can pass them around freely and use them as dictionary keys — something mutable lists cannot do. (A tuple can be a dict key only if *every* element in it is hashable.)`,
        learning: ['Tuples are immutable, so aliasing is safe', 'Immutable objects are usable as dict keys'],
        fieldNotes: ['Use tuples for fixed records (e.g. a pair of coordinates)', 'Named tuples add readable field names to plain tuples'],
      },
      {
        id: 'set-semantics',
        eli: 'eli15',
        name: 'Set semantics',
        brief: 'Build the set `s = {1, 2, 2, 3}`. Sets store only unique values, so the duplicate 2 disappears.',
        hint: 's = {1, 2, 2, 3}',
        start: '',
        command: 1,
        difficulty: 3,
        goal: {
          type: 'predicates',
          predicates: [
            preds.hasType('s', 'set'),
            (snap) => {
              const module = snap.frames[snap.frames.length - 1];
              const id = module.locals.s;
              if (typeof id !== 'string' || !snap.heap[id]) return "'s' must be a set.";
              const members = (snap.heap[id].value as unknown[]).map((v) => snap.heap[v as string]?.repr ?? String(v));
              const has = (n: string) => members.includes(n);
              if (members.length !== 3 || !has('1') || !has('2') || !has('3')) return `'s' has ${members.length} member(s), expected exactly {1, 2, 3}.`;
              return true;
            },
          ],
        },
        solution: 's = {1, 2, 2, 3}',
        lesson: `A set literal looks like a dict but has no \`:\`. \`s = {1, 2, 2, 3}\` allocates a **set** heap object holding only the *unique* values: the repeated \`2\` collapses to one.

Sets are a great fit for “membership” questions — \`x in s\` — and for de-duplicating a list with \`set(my_list)\`.`,
        learning: ['Sets hold unique values only', 'A set is a heap object, like a list or dict'],
        fieldNotes: ['`set(a) | set(b)` unions two collections', 'Empty sets must be written `set()`, not `{}` (that is an empty dict)'],
      },
      {
        id: 'the-grid',
        eli: 'eli20',
        name: 'The grid foot-gun',
        brief: '`[[0] * 3] * 3` looks like a 3×3 grid but is **one inner list, repeated**. Change one cell and the whole column changes. Build a grid where each row is its own list.',
        hint: 'Use a loop (or a list comprehension idea) to make three separate inner lists.',
        start: '',
        command: 3,
        difficulty: 4,
        goal: {
          type: 'predicates',
          predicates: [
            preds.hasType('g', 'list'),
            (snap) => {
              const m = snap.frames[snap.frames.length - 1]!;
              const id = m.locals.g;
              if (typeof id !== 'string' || !snap.heap[id]) return 'Build g as a list of three rows.';
              const rows = snap.heap[id].value as string[];
              if (rows.length !== 3) return `g has ${rows.length} row(s), expected 3.`;
              const rowIds = rows.filter((r) => typeof r === 'string' && r.startsWith('h_obj_'));
              if (rowIds.length !== 3 || new Set(rowIds).size !== 3) return 'Each of the three rows must be its OWN list (not the same one repeated).';
              return true;
            },
          ],
        },
        solution: 'g = []\nfor i in range(3):\n    g.append([0, 0, 0])',
        lesson: `The tempting one-liner \`g = [[0] * 3] * 3\` does **not** build nine independent cells. \`[0] * 3\` makes one inner list \`[0, 0, 0]\`, and \`[inner] * 3\` repeats *the same reference* three times. So \`g[0]\`, \`g[1]\`, and \`g[2]\` are all the **same** list object.

Set \`g[0][0] = 9\` and you see 9 in the first cell of **every** row — because there is only one inner list, aliased three times. The canvas shows three row names converging on one list box.

The fix is to build a *fresh* inner list per row — a loop that \`append\`s a new \`[0, 0, 0]\` three times. Now each row is its own object, and changing one cell touches only that row.`,
        learning: ['`[[0]*3]*3` repeats one list reference, not three lists', 'Build a grid with a fresh inner list per row'],
        fieldNotes: ['The same trap with `defaultdict` or any mutable default', 'List comprehensions (`[[0]*3 for _ in range(3)]`) avoid it in real Python'],
      },
    ],
  },
];
