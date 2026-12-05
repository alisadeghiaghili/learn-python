# learn-python — ADR 001: Simulated Python subset, not CPython

## Status

Accepted

## Context

LearnGitBranching succeeds because it *simulates* git in JS and draws the invisible commit DAG.
The Python analogue of that invisible state is the object memory model (stack frames, heap objects, reference edges).

Options for executing learner Python in the browser:

1. CPython via Pyodide / WASM — real semantics, heavy, hard to step/visualize every mutation.
2. Skulpt / other partial runtimes — similar tradeoffs, less control.
3. **Own teaching subset** — full control of alloc/bind/mutate, tiny, testable in Node.

## Decision

Implement a deliberate Python **subset** (`src/engine/*`) that models heap identity and frame locals explicitly. Not CPython. The subset has grown well past v0: `if`/`elif`/`else`, `for`/`while`/`break`/`continue`, `def`/`async def`/`await`, `import` (simulated modules), `global`/`nonlocal`, `UnboundLocalError`, `del`, default parameters, the `|`/`|=` dict-merge operators, and `print`'s `sep=`/`end=` keyword arguments are all in. The number model is faithful too — `int` is an exact BigInt, `float` keeps its decimal point, and unsupported operands raise `TypeError`. Truly unsupported constructs (`class`, `lambda`, `from`-imports, general keyword arguments) are still hard errors, and are labelled as "not supported in this course yet" rather than failing opaquely.

## Consequences

- Visualization can show every reference edge at the moment it is created.
- Goal checking compares normalized snapshots / predicates (LGB TreeCompare analogue).
- The subset is kept honest by a **differential test suite** (`tests/differential/`): a corpus of snippets is run through both the simulator and real CPython and must agree on stdout and exception type. Known divergences are tracked as `drift` cases that flip to `parity` as each gap is closed.
- Learners may hit subset gaps; README states the scope honestly, and the lessons mark where real-Python behaviour is not yet simulated.
- We can grow the grammar level by level without shipping a full interpreter.
