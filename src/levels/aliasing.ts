/**
 * Series: Aliasing & Copy.
 */

import { preds } from '../engine/checks';
import type { Sequence } from '../engine/types';

export const series: Sequence[] = [
  {
    id: 'aliasing',
    title: 'Aliasing & Copy',
    predict: true,
    levels: [
      {
        id: 'two-names-one-list',
        eli: 'eli10',
        name: 'Two names, one list',
        brief: 'Create `a = [1]` and `b = a` so both names reference the same list. Then append 2 through `a`. `b` must see it.',
        hint: 'b = a copies the reference, not the list.',
        start: '',
        command: 3,
        difficulty: 2,
        goal: { type: 'predicates', predicates: [preds.sharedMutation('a', 'b', '[1, 2]')] },
        solution: 'a = [1]\nb = a\na.append(2)',
        variants: [
          {
            id: 'grown-shared',
            eli: 'eli10',
            name: 'Two names, one list (again)',
            brief: 'Same idea, new data: create `a = [10]` and `b = a`, then append 20 through `a`. `b` must see `[10, 20]`.',
            hint: 'b = a copies the reference, not the list.',
            start: '',
            command: 3,
            difficulty: 2,
            goal: { type: 'predicates', predicates: [preds.sharedMutation('a', 'b', '[10, 20]')] },
            solution: 'a = [10]\nb = a\na.append(20)',
          },
        ],
        lesson: `This is the classic Python gotcha. \`b = a\` does **not** copy the list — it binds \`b\` to the *same* object \`a\` points at. Two amber edges now reach one teal box.

When you call \`a.append(2)\`, you mutate the shared object, so \`b\` sees \`[1, 2]\` too. Aliasing is the single most common source of surprising mutations.`,
        learning: ['`b = a` shares the object; it does not copy it', 'Mutating through one alias is visible through all of them'],
        fieldNotes: ['This is why default `list` arguments are a foot-gun', 'Detect aliasing with `a is b` (the course already teaches `is`)'],
      },
      {
        id: 'copy-dont-alias',
        eli: 'eli10',
        name: 'Copy, do not alias',
        brief: 'Create `a = [1]`. Bind `b` to a *new* list with the same contents using `.copy()`. `a` and `b` must be different objects.',
        hint: 'b = a.copy()',
        start: '',
        command: 2,
        difficulty: 2,
        goal: {
          type: 'predicates',
          predicates: [preds.notAliased('a', 'b'), preds.hasRepr('a', '[1]'), preds.hasRepr('b', '[1]')],
        },
        solution: 'a = [1]\nb = a.copy()',
        lesson: `Sometimes you want the same *contents* but a separate object. \`b = a.copy()\` allocates a **new** list with the same elements.

Now \`a\` and \`b\` point at two different heap boxes. Mutating one no longer affects the other. \`.copy()\` is a shallow copy — nested objects inside are still shared (the Copy Semantics series makes that "leak" visible).`,
        learning: ['`.copy()` makes a shallow, independent container', 'Shallow copy copies references to nested objects, not the nested objects'],
        fieldNotes: ['The Copy Semantics series covers what a shallow copy shares', 'Reach for `.copy()` before mutating a list you do not own'],
      },
      {
        id: 'rebind-vs-mutate',
        eli: 'eli15',
        name: 'Rebind vs mutate',
        brief: 'Start with `a = [1]` and `b = a`. Rebind `a` to a new list `[9]`. `b` must still be the old list `[1]`.',
        hint: 'a = [9] rebinds the name; it does not edit the shared object.',
        start: '',
        command: 3,
        difficulty: 3,
        goal: {
          type: 'predicates',
          predicates: [preds.notAliased('a', 'b'), preds.hasRepr('a', '[9]'), preds.hasRepr('b', '[1]')],
        },
        solution: 'a = [1]\nb = a\na = [9]',
        variants: [
          {
            id: 'names-split',
            eli: 'eli15',
            name: 'Rebind vs mutate (again)',
            brief: 'Same idea, new data: start with `a = [4]` and `b = a`. Rebind `a` to a new list `[8]`; `b` must keep `[4]`.',
            hint: 'a = [8] rebinds the name; it does not edit the shared object.',
            start: '',
            command: 3,
            difficulty: 3,
            goal: {
              type: 'predicates',
              predicates: [preds.notAliased('a', 'b'), preds.hasRepr('a', '[8]'), preds.hasRepr('b', '[4]')],
            },
            solution: 'a = [4]\nb = a\na = [8]',
          },
        ],
        lesson: `There are two very different things you can do: **mutate** the object, or **rebind** the name.

Here \`a = [9]\` rebinds \`a\` to a *new* list. The old \`[1]\` is untouched, and \`b\` — which still references it — keeps pointing at \`[1]\`. The two names have split apart. Mutation edits in place; rebinding just moves a label.`,
        learning: ['Rebinding one name does not affect other names on the same object', 'Mutating affects all aliases; rebinding does not'],
        fieldNotes: ['Confusing these two is the source of many “why did my list change?” bugs', 'Linters and type-checkers do not stop you — the model does'],
      },
      {
        id: 'identity-is',
        eli: 'eli15',
        name: 'Identity: `is`',
        brief: 'Bind `a = [1]` and `b = a`, then compute `ok = a is b`. `is` tests whether two names are the same object.',
        hint: 'ok = a is b',
        start: '',
        command: 3,
        difficulty: 3,
        goal: {
          type: 'predicates',
          predicates: [preds.aliased('a', 'b'), preds.hasRepr('ok', 'True')],
        },
        solution: 'a = [1]\nb = a\nok = a is b',
        lesson: `The \`is\` operator asks a sharper question than \`==\`: are these the **same object**, or just equal? Since \`b = a\`, both names hold the same heap id, so \`a is b\` is \`True\`.

Use \`==\` to compare *values* and \`is\` to compare *identity*. For container objects they genuinely diverge: two lists can be \`==\` but not \`is\`.`,
        learning: ['`is` compares object identity, `==` compares value', 'Two aliased names are `is` the same object'],
        fieldNotes: ['`is None` is idiomatic because `None` is a singleton', 'Never use `is` for numeric equality — that is `==`'],
      },
      {
        id: 'equals-not-identity',
        eli: 'eli15',
        name: 'Equal is not the same',
        brief: 'Make two *separate* lists that are equal: `a = [1, 2]` and `b = [1, 2]`. They must be `==` but not `is`.',
        hint: 'Two list literals with the same items are two objects.',
        start: '',
        command: 3,
        difficulty: 3,
        goal: {
          type: 'predicates',
          predicates: [preds.hasRepr('a', '[1, 2]'), preds.hasRepr('b', '[1, 2]'), preds.notAliased('a', 'b')],
        },
        solution: 'a = [1, 2]\nb = [1, 2]',
        lesson: `Two list literals with the same items build **two different objects**. \`a == b\` asks "do they hold the same values?" — yes, so it is \`True\`. \`a is b\` asks "are they the *same object*?" — no, so it is \`False\`.

This is the pair that trips people up: equality is about *contents*, identity is about *which box*. Two lists can be \`==\` without being \`is\`. When you write \`b = a\` you copy the arrow (one box); when you write \`b = [1, 2]\` you build a second box.`,
        learning: ['`==` compares values, `is` compares identity', 'Two equal lists can be different objects'],
        fieldNotes: ['For lists, prefer `==` when you care about contents', 'Use `is` for identity and for the `is None` idiom'],
      },
    ],
  },
];
