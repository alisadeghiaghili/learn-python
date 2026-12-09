/**
 * Series: Real Programs.
 *
 * The course so far teaches concepts one statement at a time. This series is
 * the deliberate counterweight: two *programs* — multi-statement scripts that
 * compose loops, functions, containers, aliasing, and a plot into something
 * that reports on data. They exist to answer the question every learner asks
 * after 90 puzzle levels: "now what do I build?"
 *
 * Both levels are meant to be written in the script editor (`script`), not
 * typed one line at a time — the editor is the tool real programmers use to
 * compose a program, and these are the first levels that need it.
 */

import { preds } from '../engine/checks';
import type { Sequence } from '../engine/types';

export const series: Sequence[] = [
  {
    id: 'programs',
    title: 'Real Programs',
    levels: [
      {
        id: 'prog-grade-report',
        eli: 'eli20',
        name: 'Grade report program',
        brief: 'Your first real program. Write a `mean` function that loops over a dict of scores and returns the average, call it, and print the report line. Tip: open the script editor with `script` — this is a program, not a one-liner.',
        hint: 'def mean(d): loop over d, total = total + d[name], then return total / n. Start:',
        start: 'scores = {"ada": 14, "bob": 9, "cy": 11, "dev": 8}',
        command: 9,
        difficulty: 4,
        goal: { type: 'stdout', lines: ['average: 10.5'] },
        solution: 'def mean(d):\n    total = 0\n    n = 0\n    for name in d:\n        total = total + d[name]\n        n = n + 1\n    return total / n\navg = mean(scores)\nprint("average:", avg)',
        lesson: `This is the shape of real code: **data** (the \`scores\` dict), a **function that transforms it** (\`mean\` loops over the keys, reads each value with \`d[name]\`, accumulates, and returns one number), and a **report line** that prints the result.

Notice what the function does *not* do: it never touches the dict, it only reads it. A function that transforms data without mutating it is the safest kind — you can call it twice, in two places, with no surprises. The loop inside is the same \`for\` you have used all course, now doing accumulation: \`total = total + d[name]\` reads the old total, adds one score, and writes it back.

Run it in the script editor (\`script\`) so you can see the whole program at once — that is how programs are actually written and read.`,
        learning: ['A program composes data, a transforming function, and a report', 'A function can loop over a dict and accumulate a result'],
        fieldNotes: ['Real code reads data → transforms it → reports it; this level is that shape', 'Accumulating in a loop (`total = total + x`) is older than sum() and works everywhere'],
        variants: [
          {
            id: 'mean-of-prices',
            eli: 'eli20',
            name: 'Average of prices',
            brief: 'Same program, new data: the dict now holds prices. Write `mean` and print the average price. (Check your mean by hand first.)',
            hint: 'Same shape: loop, accumulate, divide. The dict is different.',
            start: 'prices = {"pen": 3, "bag": 25, "cup": 8}',
            command: 9,
            difficulty: 4,
            goal: { type: 'stdout', lines: ['average: 12.0'] },
            solution: 'def mean(d):\n    total = 0\n    n = 0\n    for name in d:\n        total = total + d[name]\n        n = n + 1\n    return total / n\navg = mean(prices)\nprint("average:", avg)',
          },
        ],
      },
      {
        id: 'prog-sales-report',
        eli: 'eliphd',
        name: 'Daily sales report',
        brief: 'The finale program — everything at once: loop a sales dict into parallel `days`/`vals` lists, alias `chart = vals`, compute the peak, print two report lines, and `scatter` the result. Write it in the script editor.',
        hint: 'for day in sales: vals.append(sales[day]); chart = vals; peak = max(vals); scatter(days, vals)',
        start: 'sales = {"mon": 3, "tue": 5, "wed": 2, "thu": 6, "fri": 4}\ndays = [1, 2, 3, 4, 5]',
        command: 8,
        difficulty: 5,
        goal: {
          type: 'predicates',
          predicates: [
            preds.hasRepr('vals', '[3, 5, 2, 6, 4]'),
            preds.aliased('chart', 'vals'),
            preds.hasPlot('scatter'),
            preds.hasPrinted('days: 5'),
            preds.hasPrinted('peak: 6'),
          ],
        },
        solution: 'vals = []\nfor day in sales:\n    vals.append(sales[day])\nchart = vals\npeak = max(vals)\nprint("days:", len(days))\nprint("peak:", peak)\nscatter(days, vals)',
        lesson: `Five ideas, one program:

1. **Loop a dict into lists.** \`for day in sales\` walks the keys; \`vals.append(sales[day])\` gathers each value. The two lists stay aligned by position — \`days[i]\` is the day of \`vals[i]\`.
2. **Aliasing on purpose.** \`chart = vals\` does *not* copy: the Plot tab will read the very same list object. That is the identity lesson, now a design choice — one object, two consumers.
3. **A computed stat.** \`max(vals)\` folds the list to its peak; binding it to \`peak\` names the result.
4. **A report.** Two \`print\` lines — the program's output is its *reason to exist*.
5. **Data becomes a chart.** \`scatter(days, vals)\` draws the same objects the canvas shows.

This is the whole course in one script: names, containers, mutation, aliasing, functions, and the plot — composed the way real reporting code is composed.`,
        learning: ['Parallel lists stay aligned by position', 'A report program: gather → alias → compute → print → plot'],
        fieldNotes: ['Real pipelines look like this: raw data → aligned series → stats → chart', 'If `chart` must not change when `vals` does, insert `chart = vals.copy()`'],
      },
    ],
  },
];