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
        command: 2,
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
        command: 3,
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
        command: 4,
        difficulty: 4,
        goal: { type: 'vars', vars: { x: { type: 'int', repr: '1' } } },
        solution: 'x = 1\ndef bump():\n    x = 2\nbump()',
        lesson: `The rule is short and worth stating exactly: **if a name is assigned anywhere in a function body, it is local to the whole function**, from its first line to its last.

So \`x = 2\` inside \`bump\` creates a brand-new local \`x\` in the function’s own frame. It does not touch the module-level \`x\`, which stays \`1\`. When \`bump\` returns, that local \`x\` disappears with the frame.

This is the most common “my function didn’t change my global” surprise. (The rule also explains a subtler error: if \`bump\` *read* \`x\` first and assigned it later, Python would raise \`UnboundLocalError\`, because that \`x\` is local but has no value yet.) To deliberately rebind the module’s name, declare \`global x\` first.`,
        learning: ['An assignment to a name inside a function creates a local', 'Rebinding a local does not affect the outer scope'],
        fieldNotes: ['`global x` rebinds the module name from inside a function; `nonlocal x` (in a nested function) rebinds an enclosing name — both run here', 'Mutating a shared mutable object *does* escape the function — rebinding does not'],
      },
      {
        id: 'mutate-argument',
        eli: 'eli20',
        name: 'Mutate the argument',
        brief: 'A parameter is a *local name* for the object you passed in. In `f`, **mutate** the list in place so the caller\'s `xs` grows to `[1, 2]` (do not rebind `xs` to a new list).',
        hint: 'Append through the parameter: xs.append(2).',
        start: 'xs = [1]\ndef f(xs):\n    pass',
        command: 4,
        difficulty: 4,
        goal: {
          type: 'predicates',
          predicates: [preds.hasRepr('xs', '[1, 2]'), preds.hasFunction('f')],
        },
        solution: 'xs = [1]\ndef f(xs):\n    xs.append(2)\nf(xs)',
        lesson: `When you call \`f(xs)\`, the parameter \`xs\` inside \`f\` is a **local name in the new frame** that points at the *same* list object the caller's \`xs\` points at. There are two very different things the body can do:

- **Mutate** the object — \`xs.append(2)\` edits the shared list in place, so the caller's \`xs\` grows too. That is the goal here.
- **Rebind** the local name — \`xs = [99]\` only moves the *local* \`xs\` to a brand-new list. The caller's \`xs\` is untouched, and the canvas shows two boxes again.

Fill the body with the mutate-in-place version, then call \`f(xs)\`. The split — mutation escapes, rebinding does not — is the whole point.`,
        learning: ['A parameter is a local name for the object you passed in', 'Mutating the object escapes the call; rebinding the name does not'],
        fieldNotes: ['This is why `def f(xs=[]):` is a foot-gun (mutable defaults)', 'Pass a copy if the callee must not mutate your data'],
      },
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
