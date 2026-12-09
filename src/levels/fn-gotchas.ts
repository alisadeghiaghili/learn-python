/**
 * Series: Function Gotchas.
 *
 * The two classic function foot-guns, deliberately placed AFTER the memory
 * model (names → containers → mutation → aliasing → copy-semantics) instead
 * of inside the Functions & Frames series. Both are aliasing/scope traps:
 * understanding the mutable default requires seeing that `def` evaluates the
 * default ONCE and stores it on the function object — which is a heap story
 * the canvas tells. Meeting them at catalog position ~55 (not ~29) means the
 * learner already has the object model that makes them click.
 *
 * The series is a `predict` series: every level is a "guess the outcome,
 * then run" exercise.
 */

import { preds } from '../engine/checks';
import type { Sequence } from '../engine/types';

export const series: Sequence[] = [
  {
    id: 'fn-gotchas',
    title: 'Function Gotchas',
    predict: true,
    levels: [
      {
        id: 'mutable-default-arg',
        eli: 'eli20',
        name: 'The mutable default',
        brief: 'A default value is evaluated **once**, at `def` time, and shared by every call that omits it. Call `f()` twice and both calls grow the *same* list.',
        hint: 'Define f(x=[]) that appends 1, then call it twice.',
        start: '',
        command: 5,
        difficulty: 4,
        goal: {
          type: 'predicates',
          predicates: [preds.hasFunction('f'), preds.aliased('a', 'b'), preds.hasRepr('a', '[1, 1]'), preds.hasRepr('b', '[1, 1]')],
        },
        solution: 'def f(x=[]):\n    x.append(1)\n    return x\na = f()\nb = f()',
        lesson: `When a parameter has a **default** like \`x=[]\`, Python evaluates that \`[]\` **once**, when the function is defined, and stores the result on the function. Every call that omits \`x\` then uses that *same* list object.

So \`a = f()\` appends 1 to the shared list and returns it; \`b = f()\` appends 1 to **the same list** again. \`a\` and \`b\` are not two single-element lists — they are two names for one list that is now \`[1, 1]\`. That is the classic mutable-default foot-gun.

(If you want a fresh list per call, use \`def f(x=None): if x is None: x = []\`.)`,
        learning: ['A default value is evaluated once, at def time', 'A mutable default is shared across every call that omits it'],
        fieldNotes: ['Use `None` as the default and build the container inside the body', 'This is one of the most-cited Python gotchas'],
      },
      {
        id: 'unbound-local',
        eli: 'eli20',
        name: 'The unbound local',
        brief: 'A name assigned anywhere in a function is local to the *whole* body. Define `bump` that reads `x` and then assigns it — reading before the assignment is what Python flags.',
        hint: 'def bump(): print(x) first, then x = 2.',
        start: 'x = 1',
        command: 3,
        difficulty: 4,
        goal: {
          type: 'predicates',
          predicates: [preds.hasFunction('bump'), preds.hasReadBeforeAssign('bump')],
        },
        solution: 'x = 1\ndef bump():\n    print(x)\n    x = 2',
        lesson: `The scope rule is: **if a name is assigned anywhere in a function body, it is local to the whole body** — from the first line to the last. So in \`bump\`, the \`x = 2\` makes \`x\` local everywhere in the function, including the \`print(x)\` line that runs *before* the assignment.

At that \`print\`, the local \`x\` has no value yet, so Python raises \`UnboundLocalError\`. The module-level \`x = 1\` is never consulted, because the name is local, not a fall-through.

This is the "subtle one" the rebinding lesson warned about. Defining \`bump\` is the whole task — but the moment you call it (\`bump()\` in the console), Python raises \`UnboundLocalError\`, because the read of \`x\` happens before the assignment that makes it local.`,
        learning: ['A name assigned in a function is local to the whole body', 'Reading it before the assignment raises UnboundLocalError'],
        fieldNotes: ['Declare `global x` to deliberately read/write the module name', 'A linter (pyflakes) catches this before you run it'],
      },
    ],
  },
];