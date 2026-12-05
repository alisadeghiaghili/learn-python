/**
 * Series: Functions & Frames.
 */

import { preds } from '../engine/checks';
import type { Sequence } from '../engine/types';

export const series: Sequence[] = [
  {
    id: 'functions',
    title: 'Functions & Frames',
    levels: [
      {
        id: 'define-function',
        eli: 'eli10',
        name: 'Define a function',
        brief: 'Define `double(n)` that returns `n * 2`. You don\'t need to call it yet — defining it is enough to put a function object on the heap.',
        hint: 'def double(n):\n    return n * 2',
        start: '',
        par: 2,
        difficulty: 2,
        goal: { type: 'predicates', predicates: [preds.hasFunction('double')] },
        solution: 'def double(n):\n    return n * 2',
        lesson: `\`def\` creates a **function object** on the heap and binds its name in the current frame. Until you call it, the body never runs.

The name \`double\` is just another name — one that happens to point at a callable object. Defining and calling are two separate steps. You don't need to call it here: defining it is enough to put a function object on the heap.`,
        learning: ['`def` builds a function object and binds its name', 'A function does not run until it is called'],
        fieldNotes: ['Functions are first-class values: you can pass them around', 'The body runs fresh on every call'],
      },
      {
        id: 'call-and-bind',
        eli: 'eli10',
        name: 'Call and bind',
        brief: 'Define `double(n)` returning `n * 2`, then bind `r = double(21)` so `r` is 42. Watch the call frame appear and disappear.',
        hint: 'r = double(21)',
        start: '',
        par: 3,
        difficulty: 2,
        goal: { type: 'vars', vars: { r: { type: 'int', repr: '42' } } },
        solution: 'def double(n):\n    return n * 2\nr = double(21)',
        lesson: `Calling \`double(21)\` pushes a **new frame** onto the stack with its own local \`n = 21\`, runs the body, and returns \`42\` back to the module frame where \`r\` captures it.

When the call returns, the temporary frame is popped and its local names vanish — the **return value** is what travels back to \`r\`. (A call can also change things on the outside by *mutating* an object you passed in; that is a different path than the return value, and you will meet it again in the mutation series.) That push/pop of frames is how Python keeps local variables isolated.

Use the step controls under the canvas after you run it: scrub through the run and you will see the \`double\` frame appear with its local \`n\`, do its work, and disappear.`,
        learning: ['A call creates a temporary frame that is popped on return', 'Local variables exist only while the call is running'],
        fieldNotes: ['Deep call stacks are how recursion works', 'Each frame has its own `locals()` namespace'],
      },
      {
        id: 'rebind-in-fn-is-local',
        eli: 'eli20',
        name: 'Rebind inside a function',
        brief: 'This is the subtle one. After `x = 1`, a function that does `x = 2` should NOT change the module-level `x` — it stays 1.',
        hint: 'The inner x = 2 is a local rebind.',
        start: '',
        par: 4,
        difficulty: 4,
        goal: { type: 'vars', vars: { x: { type: 'int', repr: '1' } } },
        solution: 'x = 1\ndef bump():\n    x = 2\nbump()',
        lesson: `The rule is short and worth stating exactly: **if a name is assigned anywhere in a function body, it is local to the whole function**, from its first line to its last.

So \`x = 2\` inside \`bump\` creates a brand-new local \`x\` in the function’s own frame. It does not touch the module-level \`x\`, which stays \`1\`. When \`bump\` returns, that local \`x\` disappears with the frame.

This is the most common “my function didn’t change my global” surprise. (The rule also explains a subtler error: if \`bump\` *read* \`x\` first and assigned it later, Python would raise \`UnboundLocalError\`, because that \`x\` is local but has no value yet.) To deliberately rebind the module’s name, declare \`global x\` first.`,
        learning: ['An assignment to a name inside a function creates a local', 'Rebinding a local does not affect the outer scope'],
        fieldNotes: ['Use `global x` (or `nonlocal`) to deliberately rebind an outer name', 'Mutating a shared mutable object *does* escape the function — rebinding does not'],
      },
    ],
  },
];
