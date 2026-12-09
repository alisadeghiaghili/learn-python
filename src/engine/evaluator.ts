/**
 * Evaluator for learn-python's Python subset.
 *
 * Mutates a memory state (frames + heap) and records stdout / errors.
 */

import { allocObject, cloneState, computeRefCounts, createModuleState } from './memory';
import { parse } from './parser';
import type {
  AstNode,
  Frame,
  FunctionCode,
  HeapObject,
  MemoryState,
  PlotSpec,
  RtValue,
} from './types';

/* —— Python number model ——
 *
 * `int` and `float` are separate types, as in CPython: an int is exact at any
 * size (BigInt) and a float keeps its decimal point (JS number, `3.0 !== 3`).
 * Mixing them follows the promotion rules — int/float arithmetic yields a
 * float, `//` yields an int for int operands — and any operand that is not a
 * number raises TypeError instead of silently coercing through JS `Number()`.
 */
type Num = bigint | number;

function isPyNumber(v: RtValue): v is Num {
  return typeof v === 'bigint' || typeof v === 'number';
}

/**
 * CPython's bool is a subclass of int: in numeric contexts True/False count
 * as 1/0 (`True + True` is 2, `-True` is -1, `True == 1`). Returns the
 * numeric value of any number-or-bool, or null for anything else.
 */
function asNum(v: RtValue): Num | null {
  if (typeof v === 'boolean') return v ? 1n : 0n;
  if (isPyNumber(v)) return v;
  return null;
}

/** The text of a value when it is a heap str object, else null. */
function heapStringValue(v: RtValue, state: MemoryState): string | null {
  if (typeof v === 'string' && state.heap[v]?.type === 'str') return state.heap[v].value as string;
  return null;
}

/** An int/float display form: ints as-is, floats keeping their `.` (3.0, not 3). */
function fmtNum(v: Num): string {
  if (typeof v === 'bigint') return v.toString();
  return Number.isInteger(v) ? `${v}.0` : String(v);
}

/** The Python type name of a number (`int` / `float`). */
function numTypeName(v: Num): string {
  return typeof v === 'bigint' ? 'int' : 'float';
}

function bigAdd(a: bigint, b: bigint): bigint {
  return a + b;
}
function bigSub(a: bigint, b: bigint): bigint {
  return a - b;
}
function bigMul(a: bigint, b: bigint): bigint {
  return a * b;
}
/** Floor division: int // int stays an int (exact, floor semantics). */
function bigFloor(a: bigint, b: bigint, line: number): bigint {
  if (b === 0n) throw new Error(`ZeroDivisionError: integer division or modulo by zero (line ${line})`);
  const q = a / b;
  return a % b !== 0n && (a < 0n) !== (b < 0n) ? q - 1n : q;
}
/** Modulo with the sign of the divisor, like CPython. */
function bigMod(a: bigint, b: bigint, line: number): bigint {
  if (b === 0n) throw new Error(`ZeroDivisionError: integer division or modulo by zero (line ${line})`);
  const r = a % b;
  return r !== 0n && (r < 0n) !== (b < 0n) ? r + b : r;
}
function bigPow(a: bigint, b: bigint): Num {
  if (b < 0n) return Number(a) ** Number(b);
  let r: bigint = 1n;
  for (let i = 0n; i < b; i++) r = r * a;
  return r;
}
function bigNeg(a: bigint): bigint {
  return -a;
}
function bigCmp(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Evaluate a source chunk against (and mutating) `state`.
 *
 * @throws {Error} on parse or runtime errors (also pushed to state.errors)
 */
export function run(source: string, state: MemoryState): MemoryState {
  try {
    if (traceEnabled) state.trace = [cloneState(state)]; // frame 0: state before running
    const ast = parse(source);
    for (const stmt of ast) {
      if (stmt.kind === 'ExprStatement') {
        // REPL-style: a bare top-level expression shows its value. `print()`
        // and mutating calls like `a.append(..)` return None, so they stay
        // silent (they already spoke for themselves, or have no value).
        const result = evalExpr(stmt.expr, state);
        if (result !== null) state.stdout.push(displayValue(result, state));
      } else {
        execStatement(stmt, state);
      }
      recordStep(state); // after each top-level statement
    }
    // A nested child may have been mutated in place (e.g. a[1].append(3)),
    // leaving a parent container's cached repr stale. Recompute container
    // reprs so display, print, and goal checks all see the current value.
    refreshReprs(state);
    // Recompute the refcount column for the RAM view from the now-final graph.
    computeRefCounts(state);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    state.errors.push(message);
    throw err;
  } finally {
    // Flush any line left open by a `print(..., end='')` so the final stdout
    // reflects the complete last line. This runs even when the run errored, so
    // a half-printed line is never silently dropped *or* leaked into the next
    // run's output.
    if (state.pendingLine) { state.stdout.push(state.pendingLine); state.pendingLine = ''; }
  }
  return state;
}

/**
 * Recompute the cached `repr` of every container heap object so parents reflect
 * nested in-place mutations. Cheap: containers only, no allocation.
 */
function refreshReprs(state: MemoryState): void {
  const seen = new Set<string>();
  const refresh = (id: string): void => {
    const obj = state.heap[id];
    if (!obj || seen.has(id)) return;
    seen.add(id);
    // A parent's repr embeds its children's, so refresh nested containers
    // first; otherwise a mutation deep in the tree (b[0].append) leaves every
    // ancestor's cached repr stale (issue #2).
    if (['list', 'tuple', 'set'].includes(obj.type)) {
      for (const v of obj.value as RtValue[]) if (typeof v === 'string' && state.heap[v]) refresh(v);
    } else if (obj.type === 'dict' || obj.type === 'defaultdict') {
      for (const [, v] of dictEntries(obj)) if (typeof v === 'string' && state.heap[v]) refresh(v);
    }
    if (obj.type === 'list' || obj.type === 'dict' || obj.type === 'tuple' || obj.type === 'set' || obj.type === 'defaultdict') {
      obj.repr = formatObject(obj, state);
    }
    if (obj.type === 'ndarray') {
      obj.repr = numpyRepr(ndarrayWindow(obj.id, state));
    }
  };
  for (const obj of Object.values(state.heap)) refresh(obj.id);
}

/**
 * Recompute the cached repr of every ndarray window AND its buffer after a
 * buffer write, so a mutation through one window is visible through every
 * other window (the whole point of a view).
 */
function refreshNdarrayReprs(state: MemoryState): void {
  for (const obj of Object.values(state.heap)) {
    if (obj.type === 'ndarray') obj.repr = numpyRepr(ndarrayWindow(obj.id, state));
    if (obj.type === 'buffer') obj.repr = `[${(obj.value as NumpyBufferValue).data.join(', ')}]`;
  }
}

/**
 * Create an empty module state and run source (tests / sandbox boot).
 */
export function runFresh(source = ''): MemoryState {
  const state = createModuleState();
  if (source) run(source, state);
  return state;
}

/**
 * —— Step-recording ("watch it run") ——
 *
 * When enabled, the engine records a deep clone of the memory state after every
 * top-level statement and after every loop iteration. The replay UI scrubs
 * these frames to animate a loop running on the canvas. It is OFF by default so
 * the normal level/sandbox path (and the solvability tests) never pay for the
 * cloning, and the abstract model (snapshot/goals) is untouched either way.
 */
const TRACE_CAP = 60;
let traceEnabled = false;

/** Turn step-recording on or off for subsequent `run` calls. */
export function setTraceEnabled(on: boolean): void {
  traceEnabled = on;
}

/** Whether step-recording is currently on. */
export function isTraceEnabled(): boolean {
  return traceEnabled;
}

/** Push the current state onto `state.trace` (cloned, trace stripped), if enabled. */
function recordStep(state: MemoryState): void {
  if (!traceEnabled) return;
  const arr = state.trace;
  if (!arr || arr.length >= TRACE_CAP) return;
  const frame = cloneState(state);
  delete frame.trace; // don't nest the growing array inside every frame
  arr.push(frame);
}

/** Run a block of statements, so loop/if bodies recurse through execStatement. */
function execBody(body: AstNode[], state: MemoryState): void {
  for (const stmt of body) {
    execStatement(stmt, state);
    // Record a step inside function/coroutine bodies too, so a call frame is
    // visible on the canvas while it runs — the "watch the call frame appear
    // and disappear" picture (issue #16). Module-level statements are recorded
    // by `run` instead, so only the innermost (function) body records here.
    if (state.frames.length > 1) recordStep(state);
  }
}

/**
 * `break` / `continue` are signalled by thrown markers caught by the innermost
 * For/While executor (the engine is single-threaded, so exception control flow
 * is safe and mirrors how `return` is already done).
 */
class PyBreak extends Error {
  constructor() {
    super('break');
  }
}
class PyContinue extends Error {
  constructor() {
    super('continue');
  }
}

/**
 * Flatten an iterable expression value into the list of element values a `for`
 * loop will bind its target to, one element at a time. Handles list/tuple/set
 * heap objects, heap strings, and raw string literals (strings are raw values
 * in this engine, not heap objects).
 */
function iterableToRtValues(v: RtValue, state: MemoryState, line: number): RtValue[] {
  if (typeof v !== 'string') {
    throw new Error(`TypeError: '${typeName(v, state)}' object is not iterable (line ${line})`);
  }
  const obj = state.heap[v];
  if (!obj) {
    // A raw string literal value (e.g. `for x in 'abc'`).
    const s = v as string;
    const out: RtValue[] = [];
    for (let i = 0; i < s.length; i++) out.push(allocString(s[i]!, state));
    return out;
  }
  if (obj.type === 'str') {
    const s = obj.value as string;
    const out: RtValue[] = [];
    for (let i = 0; i < s.length; i++) out.push(allocString(s[i]!, state));
    return out;
  }
  if (['list', 'tuple', 'set'].includes(obj.type)) {
    return [...(obj.value as RtValue[])];
  }
  // Iterating a dict yields its keys, like CPython.
  if (obj.type === 'dict' || obj.type === 'defaultdict') {
    return (obj.value as Array<[string, RtValue]>).map(([k]) => keyToValue(k, state));
  }
  throw new Error(`TypeError: '${obj.type}' object is not iterable (line ${line})`);
}

/**
 * Consume any iterable value into the elements `list()` should hold: a
 * container (list/tuple/set), a range, a dict-`keys` list, or an iterator
 * (iter/map/filter, drained via `next`). Null yields the empty list.
 */
function drainIterable(v: RtValue | null, state: MemoryState, line: number): RtValue[] {
  if (v === null || v === undefined) return [];
  if (typeof v !== 'string') {
    throw new Error(`TypeError: '${typeName(v, state)}' object is not iterable (line ${line})`);
  }
  const obj = state.heap[v];
  if (!obj) {
    const s = v as string;
    const out: RtValue[] = [];
    for (let i = 0; i < s.length; i++) out.push(allocString(s[i]!, state));
    return out;
  }
  if (obj.type === 'str') {
    const s = obj.value as string;
    const out: RtValue[] = [];
    for (let i = 0; i < s.length; i++) out.push(allocString(s[i]!, state));
    return out;
  }
  if (['list', 'tuple', 'set'].includes(obj.type)) {
    return [...(obj.value as RtValue[])];
  }
  if (obj.type === 'dict' || obj.type === 'defaultdict') {
    return (obj.value as Array<[string, RtValue]>).map(([k]) => keyToValue(k, state));
  }
  if (isIteratorType(obj.type)) {
    const items: RtValue[] = [];
    for (;;) {
      try {
        items.push(nextIterator(v, state, line));
      } catch (e) {
        if (e instanceof Error && e.message.includes('StopIteration')) break;
        throw e;
      }
    }
    return items;
  }
  throw new Error(`TypeError: '${obj.type}' object is not iterable (line ${line})`);
}

/**
 * `range(stop)` / `range(start, stop)` / `range(start, stop, step)` → a list of
 * ints. Returning a concrete list keeps the loop's target a real heap object on
 * the canvas (the beginner "here are the numbers you will walk through" picture).
 */
function makeRange(args: RtValue[], state: MemoryState, line: number): RtValue {
  const nums = args.map((a) => toInt(a, state, line));
  let start = 0n;
  let stop: bigint;
  let step = 1n;
  if (nums.length === 1) stop = nums[0]!;
  else if (nums.length === 2) [start, stop] = [nums[0]!, nums[1]!];
  else if (nums.length === 3) [start, stop, step] = [nums[0]!, nums[1]!, nums[2]!];
  else throw new Error(`TypeError: range() expects 1-3 arguments (line ${line})`);
  if (step === 0n) throw new Error(`ValueError: range() step cannot be zero (line ${line})`);
  const out: bigint[] = [];
  if (step > 0n) for (let i = start; i < stop; i += step) out.push(i);
  else for (let i = start; i > stop; i += step) out.push(i);
  const obj = allocObject('list', out, formatListLike(out, state, '[', ']'));
  state.heap[obj.id] = obj;
  obj.repr = formatObject(obj, state);
  return obj.id;
}

/**
 * Execute one statement.
 */
function execStatement(node: AstNode, state: MemoryState): void {
  switch (node.kind) {
    case 'Assign': {
      const value = evalExpr(node.value, state);
      bindTarget(node.target, value, state);
      return;
    }
    case 'AugAssign': {
      const current = readTarget(node.target, state);
      const rhs = evalExpr(node.value, state);
      // `list += other` is `list.__iadd__`: extend the SAME object so aliases
      // see it (issue #1). Everything else falls back to read-op-rebind.
      if (node.op === '+' && typeof current === 'string' && state.heap[current]?.type === 'list') {
        const target = node.target;
        if (target.kind === 'Name') {
          const value = current as string;
          const src = state.heap[rhs as string];
          if (!src || !['list', 'tuple', 'set'].includes(src.type)) {
            throw new Error(`TypeError: can only concatenate list (not "${typeName(rhs, state)}") to list (line ${node.line})`);
          }
          (state.heap[value].value as RtValue[]).push(...(src.value as RtValue[]));
          state.heap[value].repr = formatObject(state.heap[value], state);
          return;
        }
      }
      // `dict |= other` merges in place (the same object), like `dict.update`.
      if (node.op === '|' && typeof current === 'string' && state.heap[current]?.type === 'dict') {
        const target = node.target;
        if (target.kind === 'Name') {
          const curObj = state.heap[current];
          if (curObj.type !== 'dict') throw new Error(`TypeError: unsupported operand for |= (line ${node.line})`);
          const rhsObj = state.heap[rhs as string];
          if (!rhsObj || rhsObj.type !== 'dict') throw new Error(`TypeError: can only merge a dict (line ${node.line})`);
          const entries = curObj.value as Array<[string, RtValue]>;
          for (const [k, v] of rhsObj.value as Array<[string, RtValue]>) {
            const existing = entries.find(([ek]) => ek === k);
            if (existing) existing[1] = v;
            else entries.push([k, v]);
          }
          curObj.repr = formatObject(curObj, state);
          return;
        }
      }
      const combined = binOp(node.op, current, rhs, state, node.line);
      bindTarget(node.target, combined, state);
      return;
    }
    case 'ExprStatement': {
      evalExpr(node.expr, state);
      return;
    }
    case 'Return': {
      const value = node.value ? evalExpr(node.value, state) : null;
      throw new PyReturn(value);
    }
    case 'FunctionDef': {
      const fn = allocObject('function', {
        name: node.name,
        params: [...node.params],
        defaults: node.defaults?.map((d, i) => (d ? { param: node.params[i]!, value: evalExpr(d, state) } : undefined)),
        body: node.body,
      } as FunctionCode, `function ${node.name}`);
      // Store as a named frame binding to a code object; also keep callables in heap.
      setFrameLocal(currentFrame(state), node.name, fn.id);
      state.heap[fn.id] = fn;
      return;
    }
    case 'CoroutineDef': {
      // An `async def` binds a coroutine-function code object (async: true).
      const fn = allocObject('function', {
        name: node.name,
        params: [...node.params],
        defaults: node.defaults?.map((d, i) => (d ? { param: node.params[i]!, value: evalExpr(d, state) } : undefined)),
        body: node.body,
        async: true,
      } as FunctionCode, `async function ${node.name}`);
      setFrameLocal(currentFrame(state), node.name, fn.id);
      state.heap[fn.id] = fn;
      return;
    }
    case 'Import': {
      const mod = allocObject('module', { name: node.name }, `<module '${node.name}'>`);
      state.heap[mod.id] = mod;
      const localName = node.alias ?? node.name.split('.')[0];
      setFrameLocal(currentFrame(state), localName, mod.id);
      return;
    }
    case 'If': {
      let taken = false;
      if (truthy(evalExpr(node.test, state), state)) {
        execBody(node.body, state);
        taken = true;
      } else {
        for (const branch of node.elifs) {
          if (truthy(evalExpr(branch.test, state), state)) {
            execBody(branch.body, state);
            taken = true;
            break;
          }
        }
      }
      if (!taken && node.elseBody) execBody(node.elseBody, state);
      return;
    }
    case 'For': {
      const items = iterableToRtValues(evalExpr(node.iterable, state), state, node.line);
      for (let i = 0; i < items.length; i++) {
        setFrameLocal(currentFrame(state), node.target, items[i]!);
        try {
          execBody(node.body, state);
        } catch (e) {
          if (e instanceof PyBreak) break;
          if (e instanceof PyContinue) {
            recordStep(state);
            continue;
          }
          throw e;
        }
        recordStep(state);
      }
      return;
    }
    case 'While': {
      // A beginner's `while True:` with no exit must not hang the browser.
      let guard = 0;
      while (truthy(evalExpr(node.test, state), state)) {
        if (++guard > 100000) throw new Error('RuntimeError: while loop did not terminate (infinite loop)');
        try {
          execBody(node.body, state);
        } catch (e) {
          if (e instanceof PyBreak) break;
          if (e instanceof PyContinue) {
            recordStep(state);
            continue;
          }
          throw e;
        }
        recordStep(state);
      }
      return;
    }
    case 'Break':
      throw new PyBreak();
    case 'Continue':
      throw new PyContinue();
    case 'Pass':
      return;
    case 'Global': {
      const frame = currentFrame(state);
      frame.globalNames = [...new Set([...(frame.globalNames ?? []), ...node.names])];
      return;
    }
    case 'Nonlocal': {
      // A nonlocal name binds on the nearest enclosing *function* frame (never
      // the module). Record it so later assignments target that frame, and
      // reject it up front if no enclosing function frame binds the name — the
      // same rejection CPython makes at the declaration.
      const frame = currentFrame(state);
      for (const n of node.names) {
        if (!resolveNonlocal(n, state)) {
          throw new Error(`SyntaxError: no binding for nonlocal '${n}' found (line ${node.line})`);
        }
      }
      frame.nonlocalNames = [...new Set([...(frame.nonlocalNames ?? []), ...node.names])];
      return;
    }
    case 'Del': {
      // Remove the binding from the current frame (object lifetime: the last
      // reference goes, so the heap object becomes unreachable and the canvas
      // drops it). Only a plain Name target is supported.
      if (node.target.kind !== 'Name') {
        throw new Error(`SyntaxError: del supports a name target (line ${node.line})`);
      }
      const frame = currentFrame(state);
      if (!(node.target.id in frame.locals)) {
        throw new Error(`NameError: name '${node.target.id}' is not defined (line ${node.line})`);
      }
      delete frame.locals[node.target.id];
      return;
    }
    default:
      throw new Error(`SyntaxError: '${node.kind}' is not supported in this course yet (line ${node.line})`);
  }
}

class PyReturn extends Error {
  value: RtValue;
  constructor(value: RtValue) {
    super('return');
    this.value = value;
  }
}

/**
 * Raised by `await a.sleep(...)` inside a coroutine to hand the tick back to the
 * event loop (a cooperative-yield suspension point). The coroutine executor
 * catches it, saves the suspended state, and resumes on the next tick.
 */
class PySuspend extends Error {
  constructor() {
    super('suspend');
  }
}

/**
 * The id of the coroutine currently being stepped by the event loop, or null.
 * Lets `evalExpr` on an `Await` know whether a suspension is in force (inside a
 * coroutine) or a plain no-op (a bare `await` outside a running task). The
 * engine is single-threaded, so a module pointer is safe.
 */
let activeCoroutineId: string | null = null;

function currentFrame(state: MemoryState): Frame {
  return state.frames[state.frames.length - 1];
}

function setFrameLocal(frame: Frame, name: string, value: RtValue): void {
  frame.locals[name] = value;
}

/**
 * Resolve a name: local frame then module.
 */
/** Names assigned anywhere in a function body (the local pre-scope). */
const localAssignmentNames: Map<string, Set<string>> = new Map();

/**
 * Resolve a name. Inside a function frame, a name that is *assigned anywhere in
 * that function's body* is local for the whole body: if it has not been bound
 * yet on the read, that is `UnboundLocalError` (CPython's rule, issue #11).
 * Non-local names fall through to the module frame as before.
 */
function lookupName(name: string, state: MemoryState, line: number): RtValue {
  for (let i = state.frames.length - 1; i >= 0; i--) {
    const frame = state.frames[i];
    const frameKey = frame.name + '@' + i;
    if (localAssignmentNames.get(frameKey)?.has(name)) {
      // This name is local to this frame: it must be bound before it is read.
      if (name in frame.locals) return frame.locals[name];
      throw new Error(`UnboundLocalError: cannot access local variable '${name}' where it is not associated with a value (line ${line})`);
    }
    if (name in frame.locals) {
      return frame.locals[name];
    }
  }
  // A bare reference to a constructor (e.g. `defaultdict(int)`, `map(int, xs)`)
  // resolves to a `builtin` object so it can be stored on a map/defaultdict.
  if (BUILTIN_CONSTRUCTORS.has(name)) {
    const b = allocObject('builtin', name, name);
    state.heap[b.id] = b;
    return b.id;
  }
  throw new Error(`NameError: name '${name}' is not defined (line ${line})`);
}

/** Collect the names assigned anywhere in a function/coroutine body. */
function collectAssignedNames(body: AstNode[]): Set<string> {
  const names = new Set<string>();
  const declaredGlobal = new Set<string>();
  const declaredNonlocal = new Set<string>();
  const walk = (node: AstNode): void => {
    if (node.kind === 'Global') { for (const n of node.names) declaredGlobal.add(n); return; }
    if (node.kind === 'Nonlocal') { for (const n of node.names) declaredNonlocal.add(n); return; }
    switch (node.kind) {
      case 'Assign':
        if (node.target.kind === 'Name') names.add(node.target.id);
        walk(node.value);
        break;
      case 'AugAssign':
        if (node.target.kind === 'Name') names.add(node.target.id);
        walk(node.value);
        break;
      case 'FunctionDef':
      case 'CoroutineDef':
        for (const p of node.params) names.add(p);
        for (const s of node.body) walk(s);
        break;
      case 'For':
        names.add(node.target);
        walk(node.iterable);
        for (const s of node.body) walk(s);
        break;
      case 'If':
        walk(node.test);
        for (const s of node.body) walk(s);
        for (const b of node.elifs) { walk(b.test); for (const s of b.body) walk(s); }
        if (node.elseBody) for (const s of node.elseBody) walk(s);
        break;
      case 'While':
        walk(node.test);
        for (const s of node.body) walk(s);
        break;
      case 'ExprStatement':
        walk(node.expr);
        break;
      case 'Return':
        if (node.value) walk(node.value);
        break;
      case 'Call':
        walk(node.func);
        for (const a of node.args) walk(a);
        break;
      case 'BinOp':
        walk(node.left); walk(node.right);
        break;
      case 'Compare':
        walk(node.left); walk(node.right);
        break;
      case 'BoolOp':
        walk(node.left); walk(node.right);
        break;
      case 'UnaryOp':
        walk(node.operand);
        break;
      case 'Subscript':
        walk(node.object);
        if (node.index) walk(node.index);
        break;
      case 'Attribute':
        walk(node.object);
        break;
      case 'List':
      case 'Tuple':
      case 'Set':
        for (const e of node.elts) walk(e);
        break;
      case 'Dict':
        for (const k of node.keys) walk(k);
        for (const v of node.values) walk(v);
        break;
      case 'Slice':
        walk(node.object);
        if (node.start) walk(node.start);
        if (node.stop) walk(node.stop);
        if (node.step) walk(node.step);
        break;
      case 'Await':
        walk(node.value);
        break;
      default:
        break;
    }
  };
  for (const s of body) walk(s);
  // A name declared global or nonlocal is NOT local to this body, so it is
  // exempt from the local pre-scope (reading it falls through to the outer
  // frame, and assigning it targets that frame via bindTarget).
  for (const n of [...names]) {
    if (declaredGlobal.has(n) || declaredNonlocal.has(n)) names.delete(n);
  }
  return names;
}

/**
 * Resolve a `nonlocal` name to the frame it binds on: the *nearest enclosing
 * function* frame (never the module) that already holds the name or assigns it
 * somewhere in its body. Returns null when no enclosing function frame binds it
 * — which CPython rejects with `SyntaxError: no binding for nonlocal`.
 *
 * Frames are laid out `[module, outer, ..., current]`; the walk starts one
 * frame out from the current one and stops before the module (index 0).
 */
function resolveNonlocal(name: string, state: MemoryState): Frame | null {
  for (let i = state.frames.length - 2; i >= 1; i--) {
    const frame = state.frames[i]!;
    if (name in frame.locals || frame.assignedNames?.includes(name)) return frame;
  }
  return null;
}

/**
 * Assign to a target expression.
 */
function bindTarget(target: AstNode, value: RtValue, state: MemoryState): void {
  if (target.kind === 'Name') {
    // A name declared `global` binds on the module frame; a name declared
    // `nonlocal` binds on the nearest enclosing function frame; otherwise the
    // current frame.
    const cur = currentFrame(state);
    let frame = cur;
    if (cur.globalNames?.includes(target.id)) {
      frame = state.frames[0]!;
    } else if (cur.nonlocalNames?.includes(target.id)) {
      const target_ = resolveNonlocal(target.id, state);
      if (!target_) {
        throw new Error(`SyntaxError: no binding for nonlocal '${target.id}' found (line ${target.line})`);
      }
      frame = target_;
    }
    setFrameLocal(frame, target.id, value);
    return;
  }
  if (target.kind === 'Subscript') {
    const objId = evalExpr(target.object, state);
    const index = target.index ? evalExpr(target.index, state) : null;
    const obj = state.heap[objId as string];
    if (!obj) throw new Error('TypeError: cannot subscript immutable value');
    const line = target.line;
    // df.iloc[i] = [..] — position-based row write through the shared buffer
    if (target.attr === 'iloc') {
      frameIlocSet(objId as string, index as RtValue, value, state, line);
      return;
    }
    // df['col'] = [..] — replace a column's values in the shared buffer
    if (obj.type === 'dataframe') {
      frameSetColumn(objId as string, index as RtValue, value, state, line);
      return;
    }
    if (obj.type === 'list') {
      const value_ = obj.value as RtValue[];
      // Mirror the read path: normalise a negative index and bounds-check, so
      // `xs[-1] = 9` works and `xs[5] = 1` raises IndexError (issue #8).
      const i = Number(toInt(index, state, line));
      const idx = i < 0 ? value_.length + i : i;
      if (idx < 0 || idx >= value_.length) {
        throw new Error(`IndexError: list assignment index out of range (line ${line})`);
      }
      value_[idx] = value;
      obj.repr = formatObject(obj, state);
      return;
    }
    if (obj.type === 'ndarray') {
      const v = obj.value as NdarrayValue;
      const n = toFloat(value, state, line);
      const i = Number(toFloat(index, state, line));
      const data = (state.heap[v.buffer].value as NumpyBufferValue).data;
      data[v.offset + i] = n;
      // A buffer write is seen by every ndarray window over it — refresh them all.
      refreshNdarrayReprs(state);
      return;
    }
    if (obj.type === 'dict' || obj.type === 'defaultdict') {
      const keyRepr = dictKeyRepr(index, state, line);
      const entries = dictEntries(obj);
      const existing = entries.find(([k]) => k === keyRepr);
      if (existing) existing[1] = value;
      else entries.push([keyRepr, value]);
      obj.repr = formatObject(obj, state);
      return;
    }
    throw new Error(`TypeError: '${obj.type}' object does not support item assignment`);
  }
  throw new Error(`SyntaxError: cannot assign to ${target.kind}`);
}

/**
 * Read a target used by augmented assignment.
 */
function readTarget(target: AstNode, state: MemoryState): RtValue {
  return evalExpr(target, state);
}

/**
 * Evaluate an expression node to a runtime value.
 */
function evalExpr(node: AstNode, state: MemoryState): RtValue {
  switch (node.kind) {
    case 'Literal':
      // String literals are heap objects (the thesis: strings are objects), so
      // concatenation, .upper(), indexing, `for`, and `in` all flow through the
      // single str code path, and the value is visible on the canvas. Ints are
      // exact BigInts, floats are JS numbers (3.0 stays a float), and booleans
      // and None stay raw in-frame.
      if (typeof node.value === 'string') return allocString(node.value, state);
      return node.value;
    case 'Name':
      return lookupName(node.id, state, node.line);
    case 'List': {
      const elts = node.elts.map((e) => evalExpr(e, state));
      const obj = allocObject('list', elts, formatListLike(elts, state, '[', ']'));
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    case 'Tuple': {
      const elts = node.elts.map((e) => evalExpr(e, state));
      const obj = allocObject('tuple', elts, formatListLike(elts, state, '(', ')'));
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    case 'Dict': {
      const pairs: Array<[string, RtValue]> = [];
      for (let i = 0; i < node.keys.length; i++) {
        const k = evalExpr(node.keys[i], state);
        const v = evalExpr(node.values[i], state);
        pairs.push([dictKeyRepr(k, state, node.line), v]);
      }
      const obj = allocObject('dict', pairs, '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    case 'Set': {
      const seen = new Map<string, RtValue>();
      for (const e of node.elts) {
        const v = evalExpr(e, state);
        // De-duplicate by displayed value (primitive/heap identity).
        const key = displayValue(v, state);
        if (!seen.has(key)) seen.set(key, v);
      }
      const elts = [...seen.values()];
      const obj = allocObject('set', elts, '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    case 'BinOp': {
      const left = evalExpr(node.left, state);
      const right = evalExpr(node.right, state);
      return binOp(node.op, left, right, state, node.line);
    }
    case 'UnaryOp': {
      const val = evalExpr(node.operand, state);
      if (node.op === 'not') return !truthy(val, state);
      const num = asNum(val);
      if (num === null) {
        throw new Error(`TypeError: bad operand type for unary ${node.op}: '${typeName(val, state)}' (line ${node.line})`);
      }
      if (node.op === '-') return typeof num === 'bigint' ? bigNeg(num) : -num;
      return num;
    }
    case 'BoolOp': {
      const left = evalExpr(node.left, state);
      if (node.op === 'and') {
        return truthy(left, state) ? evalExpr(node.right, state) : left;
      }
      return truthy(left, state) ? left : evalExpr(node.right, state);
    }
    case 'Compare': {
      // CPython chains comparisons: `a < b <= c` compares pairwise, left to
      // right, and short-circuits on the first false result (a false
      // comparison skips evaluating the rest). The parser nests chains
      // left-associatively, so unwind them into an operand list here.
      if (node.left.kind === 'Compare') {
        const ops: string[] = [node.op];
        const comparators: AstNode[] = [node.right];
        let cur: AstNode = node.left;
        while (cur.kind === 'Compare') {
          ops.unshift(cur.op);
          comparators.unshift(cur.right);
          cur = cur.left;
        }
        let leftVal = evalExpr(cur, state);
        for (let i = 0; i < ops.length; i++) {
          const rightVal = evalExpr(comparators[i]!, state);
          if (!compareOp(ops[i]!, leftVal, rightVal, state, node.line)) return false;
          leftVal = rightVal;
        }
        return true;
      }
      const left = evalExpr(node.left, state);
      const right = evalExpr(node.right, state);
      return compareOp(node.op, left, right, state, node.line);
    }
    case 'Subscript': {
      const objId = evalExpr(node.object, state);
      const index = evalExpr(node.index!, state);
      if (node.attr === 'loc') return frameLocRow(objId as string, index, state, node.line);
      if (node.attr === 'iloc') return frameIlocRow(objId as string, index, state, node.line);
      return subscriptGet(objId, index, state, node.line);
    }
    case 'Slice': {
      const objId = evalExpr(node.object, state);
      const start = node.start ? evalExpr(node.start, state) : null;
      const stop = node.stop ? evalExpr(node.stop, state) : null;
      const step = node.step ? evalExpr(node.step, state) : null;
      if (node.attr === 'iloc') return frameIlocSlice(objId as string, start, stop, state, node.line);
      return sliceGet(objId, start, stop, step, state, node.line);
    }
    case 'Attribute':
      // Method references are only ever immediately called; resolve in evalCall.
      throw new Error(`SyntaxError: a bare attribute (e.g. a.b) is not supported — call it (a.b()) (line ${node.line})`);
    case 'Call': {
      return evalCall(node, state);
    }
    case 'Await': {
      // `await a.sleep(...)` inside a running coroutine is a suspension point:
      // it hands the tick back to the event loop (a cooperative yield). Outside a
      // running coroutine it is a no-op that just evaluates its operand.
      if (activeCoroutineId) {
        throw new PySuspend();
      }
      return evalExpr(node.value, state);
    }
    default:
      throw new Error(`SyntaxError: '${node.kind}' is not supported in this course yet (line ${node.line})`);
  }
}

/**
 * Evaluate a call expression (builtins, methods, user functions).
 */
function evalCall(node: Extract<AstNode, { kind: 'Call' }>, state: MemoryState): RtValue {
  // Keyword arguments are only modelled for `print` (sep= / end=). Any other
  // call using `name=value` would silently drop the keyword, so fail loudly
  // with a message that names the limitation instead.
  if (node.kwargs && node.kwargs.length > 0) {
    const isPrint = node.func.kind === 'Name' && node.func.id === 'print';
    if (!isPrint) {
      throw new Error(
        `TypeError: keyword arguments are only supported for print (sep=, end=) in this course (line ${node.line})`,
      );
    }
  }
  const args = node.args.map((a) => evalExpr(a, state));

  if (node.func.kind === 'Name') {
    const name = node.func.id;
    if (name === 'print') {
      const parts = args.map((a) => printArg(a, state));
      // Keyword arguments: sep (the string between args) and end (the string
      // after the last arg), both defaulting to CPython's ' ' and '\n'.
      const kw = new Map<string, RtValue>();
      for (const k of node.kwargs ?? []) kw.set(k.name, evalExpr(k.value, state));
      const sep = kw.has('sep') ? printArg(kw.get('sep')!, state) : ' ';
      const end = kw.has('end') ? printArg(kw.get('end')!, state) : '\n';
      const text = parts.join(sep);
      // stdout is an array of lines. A print whose `end` is not a newline leaves
      // the line open: the text is held in `state.pendingLine` and a later print
      // concatenates onto it, so `print('a', end='')` then `print('b')` yields
      // the single line `ab`. The end of a run flushes whatever is left.
      const buf = (state.pendingLine ?? '') + text;
      if (end === '\n') {
        state.stdout.push(buf);
        state.pendingLine = '';
      } else if (end === '') {
        state.pendingLine = buf; // keep the line open
      } else {
        state.pendingLine = buf + end; // custom end: append it, stay open
      }
      return null;
    }
    if (name === 'len') {
      return lengthOf(args[0], state);
    }
    if (name === 'type') {
      return typeClassRepr(args[0], state);
    }
    if (name === 'id') {
      return typeof args[0] === 'string' && state.heap[args[0] as string]
        ? `id(${args[0]})`
        : String(args[0]);
    }
    if (name === 'int') {
      if (args.length !== 1) throw new Error(`TypeError: int() takes at most 1 argument (line ${node.line})`);
      const a = args[0];
      if (typeof a === 'string' && state.heap[a]?.type === 'str') {
        const s = (state.heap[a].value as string).trim();
        const n = Number(s);
        if (!Number.isInteger(n)) throw new Error(`ValueError: invalid literal for int(): '${s}' (line ${node.line})`);
        return BigInt(n);
      }
      if (typeof a === 'bigint') return a;
      if (typeof a === 'number') {
        if (!Number.isFinite(a)) throw new Error(`OverflowError: cannot convert float to int (line ${node.line})`);
        return BigInt(Math.trunc(a));
      }
      if (typeof a === 'boolean') return a ? 1n : 0n;
      throw new Error(`TypeError: int() argument must be a string or a number, not '${typeName(a, state)}' (line ${node.line})`);
    }
    if (name === 'float') {
      if (args.length !== 1) throw new Error(`TypeError: float() takes at most 1 argument (line ${node.line})`);
      const a = args[0];
      if (typeof a === 'string' && state.heap[a]?.type === 'str') {
        const n = Number((state.heap[a].value as string).trim());
        if (Number.isNaN(n)) throw new Error(`ValueError: could not convert string to float (line ${node.line})`);
        return n;
      }
      if (typeof a === 'bigint') return Number(a);
      if (typeof a === 'number') return a;
      if (typeof a === 'boolean') return a ? 1 : 0;
      throw new Error(`TypeError: float() argument must be a string or a number, not '${typeName(a, state)}' (line ${node.line})`);
    }
    if (name === 'str') {
      // str() of an existing str is that same object in CPython; anything
      // else becomes a real str heap object, so the result concatenates,
      // indexes, and carries string methods like a literal.
      if (typeof args[0] === 'string' && state.heap[args[0] as string]?.type === 'str') return args[0];
      return allocString(displayValue(args[0], state), state);
    }
    if (name === 'bool') {
      return truthy(args[0], state);
    }
    if (name === 'abs') {
      if (args.length !== 1) throw new Error(`TypeError: abs() takes exactly one argument (line ${node.line})`);
      const a = args[0];
      if (typeof a === 'bigint') return a < 0n ? -a : a;
      if (typeof a === 'number') return Math.abs(a);
      throw new Error(`TypeError: bad operand type for abs(): '${typeName(a, state)}' (line ${node.line})`);
    }
    if (name === 'min' || name === 'max') {
      return minMaxBuiltin(name, args, state, node.line);
    }
    if (name === 'range') {
      return makeRange(args, state, node.line);
    }
    if (name === 'iter') {
      return makeIterator(args[0], state, node.line);
    }
    if (name === 'next') {
      return nextIterator(args[0], state, node.line);
    }
    if (name === 'map') {
      return makeMapFilter(args, state, node.line, false);
    }
    if (name === 'filter') {
      return makeMapFilter(args, state, node.line, true);
    }
    if (name === 'reduce') {
      return reduce(args, state, node.line);
    }
    if (name === 'list') {
      const items = drainIterable(args.length > 0 ? args[0] : null, state, node.line);
      const obj = allocObject('list', items, '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    if (name === 'dict') {
      const pairs: Array<[string, RtValue]> = [];
      if (typeof args[0] === 'string' && state.heap[args[0] as string]?.type === 'dict') {
        pairs.push(...(state.heap[args[0] as string].value as Array<[string, RtValue]>));
      }
      const obj = allocObject('dict', pairs, '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    if (name === 'set') {
      const seen = new Map<string, RtValue>();
      const src = typeof args[0] === 'string' ? state.heap[args[0] as string] : undefined;
      if (src && ['list', 'tuple', 'set'].includes(src.type)) {
        for (const v of src.value as RtValue[]) {
          const key = displayValue(v, state);
          if (!seen.has(key)) seen.set(key, v);
        }
      }
      const obj = allocObject('set', [...seen.values()], '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    if (name === 'scatter' || name === 'line') {
      // Title is a display label, so use the unquoted (print-style) value,
      // not the repr form with surrounding quotes.
      const title = args.length >= 3 ? printArg(args[2], state) : name;
      const points = zipPoints(args[0], args[1], state, node.line);
      state.plots.push({ kind: name, title, points });
      return null;
    }
    if (name === 'area') {
      const title = args.length >= 3 ? printArg(args[2], state) : name;
      state.plots.push({ kind: 'area', title, points: zipPoints(args[0], args[1], state, node.line) });
      return null;
    }
    if (name === 'reg') {
      const title = args.length >= 3 ? printArg(args[2], state) : name;
      const points = zipPoints(args[0], args[1], state, node.line);
      const { slope, intercept } = leastSquares(points);
      state.plots.push({ kind: 'reg', title, points, slope, intercept });
      return null;
    }
    if (name === 'bar' || name === 'pie') {
      if (args.length !== 2) throw new Error(`TypeError: ${name}() takes (labels, values) (line ${node.line})`);
      const title = name;
      state.plots.push({ kind: name, title, labels: readStringList(args[0], state), values: readNumberSeries(args[1], state) });
      return null;
    }
    if (name === 'countplot' || name === 'hist' || name === 'boxplot') {
      if (args.length !== 1) throw new Error(`TypeError: ${name}() takes one argument (line ${node.line})`);
      const title = name;
      const spec: PlotSpec = { kind: name, title };
      if (name === 'countplot') spec.labels = readStringList(args[0], state);
      else spec.values = readNumberSeries(args[0], state);
      state.plots.push(spec);
      return null;
    }
    if (name === 'heatmap') {
      if (args.length !== 3) throw new Error(`TypeError: heatmap() takes (rows, cols, matrix) (line ${node.line})`);
      state.plots.push({
        kind: 'heatmap',
        title: name,
        labels: readStringList(args[0], state),
        cols: readStringList(args[1], state),
        matrix: readMatrix(args[2], state),
      });
      return null;
    }

    if (CALL_BUILTINS.has(name)) {
      return callBuiltinByName(name, args, state, node.line);
    }
    const fnId = lookupName(name, state, node.line);
    return callUserFunction(fnId, args, state, node.line);
  }

  if (node.func.kind === 'Attribute') {
    const method = node.func.attr;
    const objId = evalExpr(node.func.object, state);
    return callMethod(objId, method, args, state, node.line);
  }

  const fnVal = evalExpr(node.func, state);
  return callUserFunction(fnVal, args, state, node.line);
}

/**
 * Call a user-defined function (heap function object).
 */
function callUserFunction(fnId: RtValue, args: RtValue[], state: MemoryState, line: number): RtValue {
  const fn = state.heap[fnId as string];
  if (!fn || fn.type !== 'function') {
    throw new Error(`TypeError: object is not callable (line ${line})`);
  }
  const { name, params, defaults, body, async: isAsync } = fn.value as FunctionCode;
  // A parameter with no default is required; one with a default may be omitted.
  // `required` = the count of leading params that have NO default. A param with a
  // default (or any param after the first defaulted one) can be left out.
  let required = 0;
  while (required < params.length && !defaults?.[required]) required++;
  if (args.length < required || args.length > params.length) {
    throw new Error(
      `TypeError: ${name}() takes ${params.length} positional argument(s) but ${args.length} were given (line ${line})`,
    );
  }
  // Fill omitted trailing parameters with their default values (evaluated once
  // at def time — the classic mutable-default foot-gun).
  const bound: RtValue[] = [...args];
  for (let i = args.length; i < params.length; i++) {
    const d = defaults?.[i];
    if (!d) throw new Error(`TypeError: ${name}() missing required argument '${params[i]}' (line ${line})`);
    bound.push(d.value);
  }
  // Calling a coroutine function does NOT run it — it returns a suspended
  // coroutine object (the whole point of async: the body runs later, on ticks).
  if (isAsync) {
    return makeCoroutine(name, params, body, bound, fnId as string, state);
  }
  const frame: Frame = { name, locals: {} };
  params.forEach((p, i) => {
    frame.locals[p] = bound[i];
  });
  state.frames.push(frame);
  // Pre-scope the frame's locals (CPython rule): any name assigned in the body
  // is local for the whole body, so reading it before assignment is
  // UnboundLocalError, not a fall-through to the module value (issue #11). The
  // same set also lets `nonlocal` resolve to this frame before the name is
  // assigned, so store it on the frame as well as the lookup map.
  const frameKey = name + '@' + (state.frames.length - 1); // top frame's index
  const preScope = collectAssignedNames(body);
  localAssignmentNames.set(frameKey, preScope);
  frame.assignedNames = [...preScope];
  let result: RtValue;
  try {
    result = runFunctionBody(body, state, frame, name);
  } finally {
    state.frames.pop();
    localAssignmentNames.delete(frameKey);
  }
  return result;
}

/** Run a function body, translating the `return` marker into the result. */
function runFunctionBody(body: AstNode[], state: MemoryState, _frame: Frame, _name: string): RtValue {
  try {
    for (const stmt of body) {
      execStatement(stmt, state);
      // A step inside the call body keeps the live function frame on the canvas
      // (issue #16): the learner sees `double` with its local `n`/`x`, then the
      // frame disappears when the call returns.
      recordStep(state);
    }
    return null;
  } catch (err) {
    if (err instanceof PyReturn) return err.value;
    throw err;
  }
}

/**
 * Dispatch a method on a heap object.
 */
function callMethod(objId: RtValue, method: string, args: RtValue[], state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId as string];
  if (!obj) throw new Error(`TypeError: bad method target (line ${line})`);

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'collections') {
    if (method === 'defaultdict') return makeDefaultdict(args, state, line);
    throw new Error(`AttributeError: module 'collections' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'functools') {
    if (method === 'reduce') return reduce(args, state, line);
    throw new Error(`AttributeError: module 'functools' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'copy') {
    if (args.length !== 1) throw new Error(`TypeError: copy() takes exactly one argument (line ${line})`);
    if (method === 'copy') return shallowClone(args[0], state, line);
    if (method === 'deepcopy') return deepClone(args[0], state, line);
    throw new Error(`AttributeError: module 'copy' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'numpy') {
    if (method === 'array') return makeNdarray(args, state, line);
    throw new Error(`AttributeError: module 'numpy' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'pandas') {
    if (method === 'Series') return makeSeries(args, state, line);
    if (method === 'DataFrame') return makeDataFrame(args, state, line);
    if (method === 'read_csv') return readCsv(args, state, line);
    throw new Error(`AttributeError: module 'pandas' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'asyncio') {
    if (method === 'create_task') return makeTask(args, state, line);
    if (method === 'gather') return gather(args, state, line);
    if (method === 'sleep') return asyncSleep(args, state, line);
    if (method === 'run') {
      runEventLoop(args, state, line);
      return null;
    }
    throw new Error(`AttributeError: module 'asyncio' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'module' && (obj.value as { name: string }).name === 'threading') {
    if (method === 'Thread') return makeThread(args, state, line);
    if (method === 'Lock') return makeLock(state, line);
    throw new Error(`AttributeError: module 'threading' has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'thread') {
    if (method === 'start') { threadStart(objId as string, state, line); return null; }
    if (method === 'join') { threadJoin(objId as string, state, line); return null; }
    throw new Error(`AttributeError: 'thread' object has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'lock') {
    if (method === 'acquire') return lockAcquire(objId as string, state, line);
    if (method === 'release') return lockRelease(objId as string, state, line);
    throw new Error(`AttributeError: 'lock' object has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'ndarray') {
    if (method === 'copy') return copyNdarray(objId as string, state, line);
    if (method === 'sum') return ndarraySum(objId as string, state, line);
    throw new Error(`AttributeError: 'ndarray' object has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'series' || obj.type === 'dataframe') {
    // .loc / .iloc are not called — they are subscripts handled by bindTarget
    // and evalExpr (subscriptGet). Only callable methods land here.
    if (method === 'copy') return frameCopy(objId as string, state, line);
    if (method === 'sum') return frameSum(objId as string, state, line);
    throw new Error(`AttributeError: '${obj.type}' object has no attribute '${method}' (line ${line})`);
  }

  if (obj.type === 'list') {
    const value = obj.value as RtValue[];
    if (method === 'append') {
      value.push(args[0]);
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'pop') {
      if (value.length === 0) {
        throw new Error(`IndexError: pop from empty list (line ${line})`);
      }
      const popped = value.pop() as RtValue;
      obj.repr = formatObject(obj, state);
      return popped;
    }
    if (method === 'extend') {
      const src = state.heap[args[0] as string];
      if (!src || !['list', 'tuple', 'set'].includes(src.type)) {
        throw new Error(`TypeError: extend() requires an iterable (line ${line})`);
      }
      value.push(...(src.value as RtValue[]));
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'insert') {
      value.splice(Number(toInt(args[0], state, line)), 0, args[1]);
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'remove') {
      const idx = findIndexOfValue(value, args[0], state);
      if (idx < 0) throw new Error(`ValueError: list.remove(x): x not in list (line ${line})`);
      value.splice(idx, 1);
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'clear') {
      obj.value = [];
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'copy') {
      const clone = allocObject('list', [...value], '');
      state.heap[clone.id] = clone;
      clone.repr = formatObject(clone, state);
      return clone.id;
    }
    if (method === 'sort') {
      value.sort((a, b) => {
        const x = a as number;
        const y = b as number;
        return Number(x) - Number(y);
      });
      obj.repr = formatObject(obj, state);
      return null;
    }
  }

  if (obj.type === 'dict') {
    const entries = obj.value as Array<[string, RtValue]>;
    if (method === 'keys') {
      // A list of the keys, unquoted, registered in the heap so it behaves like
      // any other list: type/len/list/for/in all see the real key values.
      const out = allocObject('list', entries.map(([k]) => keyToValue(k, state)), '');
      state.heap[out.id] = out;
      out.repr = formatObject(out, state);
      return out.id;
    }
    if (method === 'clear') {
      obj.value = [];
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'get') {
      const keyRepr = dictKeyRepr(args[0], state, line);
      const found = entries.find(([k]) => k === keyRepr);
      return found ? found[1] : (args.length > 1 ? args[1] : null);
    }
    if (method === 'update') {
      const src = state.heap[args[0] as string];
      if (!src || src.type !== 'dict') throw new Error(`TypeError: update() requires a dict (line ${line})`);
      const srcEntries = src.value as Array<[string, RtValue]>;
      for (const [k, v] of srcEntries) {
        const existing = entries.find(([ek]) => ek === k);
        if (existing) existing[1] = v;
        else entries.push([k, v]);
      }
      obj.repr = formatObject(obj, state);
      return null;
    }
    if (method === 'pop') {
      const keyRepr = dictKeyRepr(args[0], state, line);
      const idx = entries.findIndex(([k]) => k === keyRepr);
      if (idx < 0) {
        if (args.length > 1) return args[1];
        throw new Error(`KeyError: ${keyRepr} (line ${line})`);
      }
      const [, v] = entries.splice(idx, 1)[0];
      obj.repr = formatObject(obj, state);
      return v;
    }
    if (method === 'copy') {
      const clone = allocObject('dict', entries.map(([k, v]) => [k, v] as [string, RtValue]), '');
      state.heap[clone.id] = clone;
      clone.repr = formatObject(clone, state);
      return clone.id;
    }
  }

  if (obj.type === 'str') {
    // methods on string objects stored as heap ids
    const s = obj.value as string;
    if (method === 'upper') return allocString(s.toUpperCase(), state);
    if (method === 'lower') return allocString(s.toLowerCase(), state);
  }

  throw new Error(`AttributeError: '${obj.type}' object has no attribute '${method}' (line ${line})`);
}

/**
 * Allocate a string heap object (strings are objects in this visualizer).
 */
function allocString(s: string, state: MemoryState): string {
  const obj = allocObject('str', s, formatStr(s));
  state.heap[obj.id] = obj;
  return obj.id;
}

/**
 * Shallow clone a heap container: a new outer box whose nested container slots
 * point at the SAME child objects (Python `copy.copy` / `.copy()` semantics).
 */
function shallowClone(srcId: RtValue, state: MemoryState, line: number): RtValue {
  if (typeof srcId !== 'string' || !state.heap[srcId]) {
    throw new Error(`TypeError: argument of type '${typeName(srcId, state)}' is not a container (line ${line})`);
  }
  const src = state.heap[srcId];
  const obj = allocObject(src.type, cloneContainerValue(src.type, src.value, state, false), '');
  state.heap[obj.id] = obj;
  obj.repr = formatObject(obj, state);
  return obj.id;
}

/**
 * Deep clone a heap container: a new outer box whose nested containers are
 * themselves cloned (Python `copy.deepcopy` semantics).
 */
function deepClone(srcId: RtValue, state: MemoryState, line: number): RtValue {
  if (typeof srcId !== 'string' || !state.heap[srcId]) {
    throw new Error(`TypeError: argument of type '${typeName(srcId, state)}' is not a container (line ${line})`);
  }
  const src = state.heap[srcId];
  const obj = allocObject(src.type, cloneContainerValue(src.type, src.value, state, true), '');
  state.heap[obj.id] = obj;
  obj.repr = formatObject(obj, state);
  return obj.id;
}

/**
 * Rebuild a container's `value`, cloning nested containers in place.
 * When `deep` is false, nested containers are reused (their ids pass through);
 * when true, each nested container gets its own fresh (recursively cloned) box.
 */
function cloneContainerValue(type: string, value: unknown, state: MemoryState, deep: boolean): unknown {
  const cloneChild = (child: RtValue): RtValue =>
    typeof child === 'string' && state.heap[child] && isContainer(state.heap[child].type) && deep
      ? deepClone(child, state, 0)
      : child;
  if (type === 'list' || type === 'tuple' || type === 'set') {
    return (value as RtValue[]).map(cloneChild);
  }
  if (type === 'dict') {
    return (value as Array<[string, RtValue]>).map(([k, v]) => [k, cloneChild(v)] as [string, RtValue]);
  }
  return value;
}

function isContainer(type: string): boolean {
  return type === 'list' || type === 'tuple' || type === 'set' || type === 'dict';
}

/**
 * Iterator object value: a reference to the iterable it walks plus a cursor.
 */
interface IteratorValue {
  source: string;
  index: number;
}

// Containers the subset can walk. (Strings are raw values in this engine, not
// heap objects, so they are not iterable — a pre-existing model limitation.)
function isIterableType(type: string): boolean {
  return type === 'list' || type === 'tuple' || type === 'set';
}

function isIteratorType(type: string): boolean {
  return type.endsWith('iter');
}

/** `iter(x)` → a fresh stateful iterator object over container `x`. */
function makeIterator(v: RtValue, state: MemoryState, line: number): RtValue {
  if (typeof v !== 'string' || !state.heap[v]) {
    throw new Error(`TypeError: '${typeName(v, state)}' object is not iterable (line ${line})`);
  }
  const src = state.heap[v];
  if (!isIterableType(src.type)) {
    throw new Error(`TypeError: '${src.type}' object is not iterable (line ${line})`);
  }
  const obj = allocObject(src.type + 'iter', { source: v, index: 0 } as IteratorValue, `<${src.type}_iterator>`);
  state.heap[obj.id] = obj;
  return obj.id;
}

/** `next(it)` → advance the cursor one step and return the element. */
function nextIterator(v: RtValue, state: MemoryState, line: number): RtValue {
  if (typeof v !== 'string' || !state.heap[v] || !isIteratorType(state.heap[v].type)) {
    throw new Error(`TypeError: argument of type '${typeName(v, state)}' is not an iterator (line ${line})`);
  }
  const obj = state.heap[v];
  // map/filter iterators delegate to their source and apply the function.
  if (isMapFilterValue(obj.value)) {
    return stepMapFilter(v, state, line);
  }
  const itv = obj.value as IteratorValue;
  const src = state.heap[itv.source];
  if (!src) throw new Error(`RuntimeError: iterator source was released (line ${line})`);
  const len = src.type === 'str' ? (src.value as string).length : (src.value as RtValue[]).length;
  if (itv.index >= len) {
    throw new Error(`StopIteration (line ${line})`);
  }
  const elem = src.type === 'str'
    ? allocString((src.value as string)[itv.index]!, state)
    : (src.value as RtValue[])[itv.index]!;
  itv.index += 1;
  return elem;
}

/**
 * Names that can be referenced as *values* (e.g. passed to `defaultdict`).
 * A bare occurrence allocates a `builtin` object; a call uses the real builtin.
 */
const BUILTIN_CONSTRUCTORS = new Set(['list', 'dict', 'int', 'float', 'str', 'tuple', 'set', 'bool', 'len', 'range', 'sorted', 'min', 'max', 'abs', 'sum', 'print', 'type', 'id', 'iter', 'next', 'map', 'filter', 'reduce']);

/**
 * A defaultdict's stored value: the default factory name plus its entry map.
 * Kept parallel to a plain `dict` (entries array) so the shared dict code
 * paths in bindTarget / subscriptGet / formatObject work unchanged.
 */
interface DefaultDictValue {
  factory: string;
  entries: Array<[string, RtValue]>;
}

/** `defaultdict(factory)` → a dict-like box carrying a factory (bare value). */
function makeDefaultdict(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 1) throw new Error(`TypeError: defaultdict() takes one argument (the default factory) (line ${line})`);
  const factory = bareBuiltinName(args[0], state, line);
  const obj = allocObject('defaultdict', { factory, entries: [] } as DefaultDictValue, '');
  state.heap[obj.id] = obj;
  obj.repr = formatObject(obj, state);
  return obj.id;
}

/** Read the entry map from a plain `dict` or a `defaultdict`. */
function dictEntries(obj: HeapObject): Array<[string, RtValue]> {
  if (obj.type === 'defaultdict') return (obj.value as DefaultDictValue).entries;
  return obj.value as Array<[string, RtValue]>;
}

/**
 * Resolve a bare builtin argument to its canonical name. Accepts a `builtin`
 * object (from a bare value) or an ordinary name; errors otherwise.
 */
function bareBuiltinName(v: RtValue, state: MemoryState, line: number): string {
  if (typeof v === 'string' && state.heap[v]) {
    const o = state.heap[v];
    if (o.type === 'builtin') return o.value as string;
    throw new Error(`TypeError: expected a bare builtin, got a ${o.type} (line ${line})`);
  }
  throw new Error(`TypeError: expected a bare builtin (e.g. list or int), not ${typeName(v, state)} (line ${line})`);
}

/**
 * Produce the value a defaultdict factory yields for a fresh key.
 */
function applyFactory(factory: string, state: MemoryState, line: number): RtValue {
  if (factory === 'list') {
    const o = allocObject('list', [], '');
    state.heap[o.id] = o;
    o.repr = formatObject(o, state);
    return o.id;
  }
  if (factory === 'dict') {
    const o = allocObject('dict', [], '');
    state.heap[o.id] = o;
    o.repr = formatObject(o, state);
    return o.id;
  }
  if (factory === 'int') return 0n;
  if (factory === 'float') return 0;
  if (factory === 'bool') return false;
  if (factory === 'str') {
    const s = allocString('', state);
    return s;
  }
  throw new Error(`TypeError: default factory '${factory}' is not supported (line ${line})`);
}

/**
 * A map/filter iterator value: a reference to a source iterator plus the
 * function it applies (a `builtin` or user-function object id).
 */
interface MapFilterValue {
  source: string;
  fn: string;
  isFilter: boolean;
}

function isMapFilterValue(value: unknown): value is MapFilterValue {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { source?: unknown; fn?: unknown; isFilter?: unknown };
  return typeof v.source === 'string' && v.source.startsWith('obj_')
    && typeof v.fn === 'string' && v.fn.startsWith('obj_')
    && typeof v.isFilter === 'boolean';
}

/** `map(fn, it)` / `filter(pred, it)` → a lazy iterator over `it`. */
function makeMapFilter(args: RtValue[], state: MemoryState, line: number, isFilter: boolean): RtValue {
  if (args.length !== 2) throw new Error(`TypeError: ${isFilter ? 'filter' : 'map'}() takes exactly two arguments (line ${line})`);
  const fn = resolveCallableName(args[0], state, line);
  const src = ensureIterator(args[1], state, line);
  const obj = allocObject(isFilter ? 'filteriter' : 'mapiter', { source: src, fn, isFilter } as MapFilterValue, `<${isFilter ? 'filter' : 'map'} object>`);
  state.heap[obj.id] = obj;
  return obj.id;
}

/** Resolve the function argument to an object id (builtin object or user fn). */
function resolveCallableName(v: RtValue, state: MemoryState, line: number): string {
  if (typeof v === 'string' && state.heap[v]) {
    const o = state.heap[v];
    if (o.type === 'builtin' || o.type === 'function') return v;
  }
  throw new Error(`TypeError: first argument must be a function (line ${line})`);
}

/** Ensure an argument is an iterator object (auto-wrap iterables with iter()). */
function ensureIterator(v: RtValue, state: MemoryState, line: number): string {
  if (typeof v === 'string' && state.heap[v]) {
    const t = state.heap[v].type;
    if (isIteratorType(t)) return v;
    if (isIterableType(t)) return makeIterator(v, state, line) as string;
  }
  throw new Error(`TypeError: argument of type '${typeName(v, state)}' is not iterable (line ${line})`);
}

/**
 * A single `next` step for a map/filter iterator: pull from the source,
 * (for filter) discard falsy elements, and (for map) apply the function.
 */
function stepMapFilter(objId: string, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId];
  const mf = obj.value as MapFilterValue;
  for (;;) {
    if (state.heap[mf.source] && isIteratorType(state.heap[mf.source].type)) {
      const elem = nextIterator(mf.source, state, line);
      if (!mf.isFilter || truthy(elem, state)) {
        return mf.isFilter ? elem : applyFoldBuiltin(mf.fn, [elem], state, line);
      }
    } else {
      throw new Error(`StopIteration (line ${line})`);
    }
  }
}

/**
 * Call a `builtin` object (or user function) that operates on *values* (map /
 * filter / reduce / a function body). Numeric arguments are Python ints, so a
 * user function like `def add(a, b): return a + b` stays exact for any size.
 */
function applyFoldBuiltin(fnId: string, args: RtValue[], state: MemoryState, line: number): RtValue {
  return applyBuiltinCall(fnId, args.map((a) => (typeof a === 'number' && Number.isInteger(a) ? BigInt(a) : a)), state, line);
}

/** Call a `builtin` object (or user function) with the given args. */
function applyBuiltinCall(fnId: string, args: RtValue[], state: MemoryState, line: number): RtValue {
  const fn = state.heap[fnId];
  if (!fn) throw new Error(`RuntimeError: function reference was released (line ${line})`);
  if (fn.type === 'function') return callUserFunction(fnId, args, state, line);
  if (fn.type === 'builtin') {
    const b = fn.value as string;
    const a = args[0];
    if (b === 'int') return toInt(a, state, line);
    if (b === 'float') return toFloat(a, state, line);
    if (b === 'str') {
      if (typeof a === 'string' && state.heap[a]?.type === 'str') return a;
      return allocString(displayValue(a, state), state);
    }
    if (b === 'bool') return truthy(a, state);
    if (b === 'list' || b === 'tuple' || b === 'set') {
      const o = allocObject(b, Array.isArray(a) ? [...(a as unknown as RtValue[])] : [a], '');
      state.heap[o.id] = o;
      o.repr = formatObject(o, state);
      return o.id;
    }
    if (b === 'len') return lengthOf(a, state);
    if (b === 'abs') {
      if (typeof a === 'bigint') return a < 0n ? -a : a;
      if (typeof a === 'number') return Math.abs(a);
      throw new Error(`TypeError: bad operand type for abs(): '${typeName(a, state)}' (line ${line})`);
    }
    throw new Error(`TypeError: builtin '${b}' is not supported here (line ${line})`);
  }
  throw new Error(`TypeError: object of type '${fn.type}' is not callable (line ${line})`);
}

/**
 * Names that work both as a bare *value* (a `builtin` object for
 * `map`/`defaultdict`) AND as a direct call (`float(3.9)`, `sum(xs)`). `evalCall`
 * routes any of these to `callBuiltinByName` before falling back to user frames,
 * so `float(4.5)` no longer hits the "not callable" path.
 */
const CALL_BUILTINS = new Set(['float', 'tuple', 'sum', 'sorted', 'list', 'dict', 'set', 'int', 'str', 'bool', 'abs', 'min', 'max', 'len', 'range']);

/**
 * Direct call for a builtin that has a bare-value form. Each accepts every
 * CPython spelling it reasonably can: a single iterable, or a spread of values.
 */
function callBuiltinByName(name: string, args: RtValue[], state: MemoryState, line: number): RtValue {
  switch (name) {
    case 'float': {
      // Handled by evalCall's `float` branch (with proper type checking).
      if (args.length !== 1) throw new Error(`TypeError: float() takes exactly one argument (line ${line})`);
      return toFloat(args[0], state, line);
    }
    case 'sum': {
      if (args.length < 1 || args.length > 2) throw new Error(`TypeError: sum() takes at most two arguments (line ${line})`);
      const acc0 = args.length === 2 ? args[1]! : 0n;
      if (!isPyNumber(acc0)) throw new Error(`TypeError: sum() start value must be a number (line ${line})`);
      let acc: Num = acc0;
      for (const e of readNumbers(args[0], state)) {
        acc = typeof acc === 'number' || typeof e === 'number' ? Number(acc) + Number(e) : (acc as bigint) + (e as bigint);
      }
      return acc;
    }
    case 'sorted': {
      if (args.length !== 1) throw new Error(`TypeError: sorted() takes exactly one argument (line ${line})`);
      return sortedBuiltin(args[0], state, line);
    }
    case 'tuple': {
      const items = args.length === 1 ? drainIterable(args[0], state, line) : args;
      const o = allocObject('tuple', items, '');
      state.heap[o.id] = o;
      o.repr = formatObject(o, state);
      return o.id;
    }
    default:
      // list/dict/set/int/str/bool/abs/min/max/len/range — evalCall handles them
      // above, so we only land here for the not-yet-handled names. Route the
      // common ones so a future edit that moves them still works.
      if (name === 'abs') {
        if (args.length !== 1) throw new Error(`TypeError: abs() takes exactly one argument (line ${line})`);
        const a = args[0];
        if (typeof a === 'bigint') return a < 0n ? -a : a;
        if (typeof a === 'number') return Math.abs(a);
        throw new Error(`TypeError: bad operand type for abs(): '${typeName(a, state)}' (line ${line})`);
      }
      if (name === 'min' || name === 'max') return minMaxBuiltin(name, args, state, line);
      throw new Error(`TypeError: object is not callable (line ${line})`);
  }
}

/** `min`/`max` — either one iterable (`min([3,1,2])`) or a spread of values (`min(3,1,2)`). */
function minMaxBuiltin(name: string, args: RtValue[], state: MemoryState, line: number): RtValue {
  let nums: Num[];
  if (args.length === 1) {
    nums = readNumbers(args[0]!, state);
  } else {
    if (args.length === 0) throw new Error(`TypeError: ${name}() expected at least one argument, got 0 (line ${line})`);
    nums = args.map((a) => {
      if (!isPyNumber(a)) throw new Error(`TypeError: ${name}() argument '${typeName(a, state)}' is not a number (line ${line})`);
      return a;
    });
  }
  if (nums.length === 0) throw new Error(`ValueError: ${name}() arg is an empty sequence (line ${line})`);
  const less = (x: Num, y: Num): boolean =>
    typeof x === 'bigint' && typeof y === 'bigint' ? x < y : Number(x) < Number(y);
  const greater = (x: Num, y: Num): boolean =>
    typeof x === 'bigint' && typeof y === 'bigint' ? x > y : Number(x) > Number(y);
  return name === 'min'
    ? nums.reduce((best, cur) => (less(cur, best) ? cur : best))
    : nums.reduce((best, cur) => (greater(cur, best) ? cur : best));
}

/** Read the numeric elements of a container (list/tuple/set) or a range. */
function readNumbers(v: RtValue, state: MemoryState): Num[] {
  if (typeof v !== 'string' || !state.heap[v]) throw new Error('TypeError: expected a list of numbers');
  const obj = state.heap[v];
  if (['list', 'tuple', 'set'].includes(obj.type)) {
    return (obj.value as RtValue[]).map((e) => {
      if (!isPyNumber(e)) throw new Error(`TypeError: expected numeric values, got ${typeName(e, state)}`);
      return e;
    });
  }
  throw new Error(`TypeError: ${obj.type} is not an iterable of numbers`);
}

/** `sorted(xs)` → a new list, ascending (numeric or lexicographic by display). */
function sortedBuiltin(v: RtValue, state: MemoryState, line: number): RtValue {
  const items = drainIterable(v, state, line);
  const allNumeric = items.length > 0 && items.every((e) => isPyNumber(e));
  const sortedItems = [...items].sort(allNumeric
    ? (a, b) => {
        const x = a as Num;
        const y = b as Num;
        if (typeof x === 'bigint' && typeof y === 'bigint') return bigCmp(x, y);
        return Number(x) - Number(y);
      }
    : (a, b) => displayValue(a, state).localeCompare(displayValue(b, state)));
  const o = allocObject('list', sortedItems, '');
  state.heap[o.id] = o;
  o.repr = formatObject(o, state);
  return o.id;
}

/**
 * `reduce(fn, iterable)` → eager fold. The first element seeds the accumulator;
 * each following element is passed as (acc, elem) to fn.
 */
function reduce(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 2) throw new Error(`TypeError: reduce() takes exactly two arguments (line ${line})`);
  const fn = resolveCallableName(args[0], state, line);
  const it = ensureIterator(args[1], state, line);
  let acc: RtValue | undefined;
  for (;;) {
    let elem: RtValue;
    try {
      elem = nextIterator(it, state, line);
    } catch (e) {
      if (acc === undefined) throw new Error(`TypeError: reduce() of empty iterable with no initial value (line ${line})`);
      return acc;
    }
    acc = acc === undefined ? elem : applyFoldBuiltin(fn, [acc, elem], state, line);
  }
}

/**
 * A numpy buffer's payload: a flat run of numbers. Rendered as a separate
 * box on the canvas so a view-vs-copy distinction becomes visible — the
 * ndarray points at a buffer, and a copy mints a *second* buffer.
 */
interface NumpyBufferValue {
  data: number[];
  dtype: string;
}

/**
 * An ndarray's payload: a *window* onto a buffer. `buffer` is the id of the
 * heap buffer box; `offset` + `shape` carve the view's slice out of that
 * buffer's flat run. `view` is true when this window is not the buffer's full
 * extent (i.e. it is a slice) and false when it owns its own full buffer.
 */
interface NdarrayValue {
  buffer: string;
  offset: number;
  shape: number;
  dtype: string;
  view: boolean;
}

/** numpy-style repr of a number run: `[1. 2. 3.]` (float-ish, trailing dot). */
function numpyRepr(data: number[]): string {
  const body = data.map((n) => (Number.isInteger(n) ? `${n}.` : String(n)));
  return `[${body.join(' ')}]`;
}

/** The numeric window an ndarray currently shows (offset+shape over buffer). */
function ndarrayWindow(ndId: string, state: MemoryState): number[] {
  const v = state.heap[ndId].value as NdarrayValue;
  const data = (state.heap[v.buffer].value as NumpyBufferValue).data;
  return data.slice(v.offset, v.offset + v.shape);
}

/** Allocate a buffer object holding a flat numeric run. */
function makeBuffer(data: number[], dtype: string, state: MemoryState): string {
  const obj = allocObject('buffer', { data, dtype } as NumpyBufferValue, `[${data.join(', ')}]`);
  state.heap[obj.id] = obj;
  return obj.id;
}

/**
 * `np.array([...])` → a fresh buffer + an ndarray that owns its full buffer.
 */
function makeNdarray(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 1) throw new Error(`TypeError: array() takes exactly one argument (line ${line})`);
  const data = readNumberSeries(args[0], state);
  const bufId = makeBuffer(data, 'float64', state);
  const obj = allocObject('ndarray', { buffer: bufId, offset: 0, shape: data.length, dtype: 'float64', view: false } as NdarrayValue, '');
  state.heap[obj.id] = obj;
  obj.repr = numpyRepr(data);
  return obj.id;
}

/**
 * `a.copy()` → a new buffer holding the array's current window. The new
 * buffer is fully independent: mutating one is invisible to the other.
 */
function copyNdarray(ndId: string, state: MemoryState, line: number): RtValue {
  const nd = state.heap[ndId];
  if (!nd || nd.type !== 'ndarray') throw new Error(`TypeError: ${typeName(ndId, state)} has no .copy() (line ${line})`);
  const data = ndarrayWindow(ndId, state);
  const bufId = makeBuffer([...data], (nd.value as NdarrayValue).dtype, state);
  const obj = allocObject('ndarray', { buffer: bufId, offset: 0, shape: data.length, dtype: 'float64', view: false } as NdarrayValue, '');
  state.heap[obj.id] = obj;
  obj.repr = numpyRepr(data);
  return obj.id;
}

/**
 * `a[start:stop]` → a *view*: a new ndarray window onto the SAME buffer. This
 * is the flagship identity idea — slicing does not copy the data, it makes a
 * second window onto it. Writing through the view edits the shared buffer.
 */
function ndarraySlice(ndId: string, start: RtValue, stop: RtValue, state: MemoryState, line: number): RtValue {
  const nd = state.heap[ndId];
  if (!nd || nd.type !== 'ndarray') throw new Error(`TypeError: ${typeName(ndId, state)} is not sliceable (line ${line})`);
  const v = nd.value as NdarrayValue;
  const full = (state.heap[v.buffer].value as NumpyBufferValue).data;
  const s = start === null ? 0 : Number(toInt(start, state, line));
  const e = stop === null ? v.shape : Number(toInt(stop, state, line));
  const offset = v.offset + s;
  const shape = Math.max(0, e - s);
  const obj = allocObject('ndarray', { buffer: v.buffer, offset, shape, dtype: v.dtype, view: true } as NdarrayValue, '');
  state.heap[obj.id] = obj;
  obj.repr = numpyRepr(full.slice(offset, offset + shape));
  void line;
  return obj.id;
}

/**
 * `a + scalar` (vectorized) → a brand-new buffer holding the element-wise
 * result. The operand is read; a new buffer is minted for the result.
 */
function vecAdd(left: RtValue, right: RtValue, state: MemoryState, line: number): RtValue {
  const a = state.heap[left as string];
  if (!a || a.type !== 'ndarray') throw new Error(`TypeError: unsupported operand (line ${line})`);
  const b = toFloat(right, state, line);
  const data = ndarrayWindow(left as string, state).map((n) => n + b);
  const bufId = makeBuffer(data, 'float64', state);
  const obj = allocObject('ndarray', { buffer: bufId, offset: 0, shape: data.length, dtype: 'float64', view: false } as NdarrayValue, '');
  state.heap[obj.id] = obj;
  obj.repr = numpyRepr(data);
  return obj.id;
}

/** `a.sum()` → fold the array's window into a scalar. */
function ndarraySum(ndId: string, state: MemoryState, line: number): RtValue {
  const nd = state.heap[ndId];
  if (!nd || nd.type !== 'ndarray') throw new Error(`TypeError: ${typeName(ndId, state)} has no .sum() (line ${line})`);
  return ndarrayWindow(ndId, state).reduce((acc, n) => acc + n, 0);
}

/* ————————————————— asyncio (concurrency exemplar) —————————————————
 *
 * A coroutine is an object that holds a function's state across `await` points;
 * a Task is a named handle to one; the event loop is a tick-based scheduler that
 * round-robins ready tasks — each tick advances one task to its next `await`,
 * then moves on. There is no real loop or wall clock (the fidelity boundary):
 * the *schedule* is simulated so two coroutines visibly interleave.
 */

type AsyncStatus = 'pending' | 'ready' | 'suspended' | 'done';

interface CoroutineValue {
  fn: string;
  status: AsyncStatus;
  pc: number;
  name: string;
  params: string[];
  body: AstNode[];
  locals: Record<string, unknown>;
  returnValue: RtValue;
}

interface TaskValue {
  coro: string;
  name: string;
  status: AsyncStatus;
}

interface EventLoopValue {
  running: boolean;
  ready: string[];
  done: string[];
  tick: number;
}

function asyncRepr(type: string, v: unknown, state: MemoryState): string {
  if (type === 'coroutine') {
    const c = v as CoroutineValue;
    return `coro ${c.name}() · ${c.status}`;
  }
  if (type === 'task') {
    const t = v as TaskValue;
    return `Task(${t.name}) · ${t.status}`;
  }
  const l = v as EventLoopValue;
  const readyNames = l.ready.map((id) => (state.heap[id]?.value as TaskValue | undefined)?.name ?? '?').join(', ');
  const doneNames = l.done.map((id) => (state.heap[id]?.value as TaskValue | undefined)?.name ?? '?').join(', ');
  return `EventLoop · tick ${l.tick} · running ${l.running ? 'True' : 'False'} · [ready ${readyNames || '∅'} | done ${doneNames || '∅'}]`;
}

/**
 * Bind a coroutine function's call to a *suspended* coroutine object. Its
 * `locals` are seeded with the parameters; `pc` starts at 0 and the body has not
 * yet run — it only runs when the event loop ticks it.
 */
function makeCoroutine(
  name: string,
  params: string[],
  body: AstNode[],
  args: RtValue[],
  fnId: string,
  state: MemoryState,
): string {
  const locals: Record<string, unknown> = {};
  params.forEach((p, i) => (locals[p] = args[i]));
  const v: CoroutineValue = {
    fn: fnId,
    status: 'pending',
    pc: 0,
    name,
    params: [...params],
    body,
    locals,
    returnValue: null,
  };
  const obj = allocObject('coroutine', v, asyncRepr('coroutine', v, state));
  state.heap[obj.id] = obj;
  return obj.id;
}

/** `a.create_task(coro)` → a Task wrapping the given coroutine (initially ready). */
function makeTask(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 1) throw new Error(`TypeError: create_task() takes one argument (a coroutine) (line ${line})`);
  const coroId = args[0];
  if (typeof coroId !== 'string' || state.heap[coroId]?.type !== 'coroutine') {
    throw new Error(`TypeError: create_task() takes a coroutine, got ${typeName(coroId, state)} (line ${line})`);
  }
  const coro = state.heap[coroId].value as CoroutineValue;
  const v: TaskValue = { coro: coroId, name: coro.name, status: coro.status === 'done' ? 'done' : 'ready' };
  const obj = allocObject('task', v, asyncRepr('task', v, state));
  state.heap[obj.id] = obj;
  return obj.id;
}

/** `a.sleep(secs)` → a no-op builtin; the waiting is the surrounding `await`. */
function asyncSleep(args: RtValue[], state: MemoryState, line: number): RtValue {
  void state; // sleep is a no-op builtin — the waiting is the surrounding `await`
  if (args.length !== 1) throw new Error(`TypeError: sleep() takes one argument (line ${line})`);
  toFloat(args[0], state, line);
  return null;
}

/** `a.gather(t1, t2, ...)` → a list of the task results (eager, for display). */
function gather(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length < 1) throw new Error(`TypeError: gather() takes at least one awaitable (line ${line})`);
  const results: RtValue[] = args.map((a) => taskReturnValue(a, state, line));
  const obj = allocObject('list', results, '');
  state.heap[obj.id] = obj;
  obj.repr = formatObject(obj, state);
  return obj.id;
}

/** The value a finished task's coroutine returned (None if not done yet). */
function taskReturnValue(v: RtValue, state: MemoryState, line: number): RtValue {
  if (typeof v !== 'string' || state.heap[v]?.type !== 'task') {
    throw new Error(`TypeError: gather() takes tasks, got ${typeName(v, state)} (line ${line})`);
  }
  const t = state.heap[v].value as TaskValue;
  const coro = state.heap[t.coro];
  if (!coro || coro.type !== 'coroutine') throw new Error(`RuntimeError: task coroutine was released (line ${line})`);
  const cv = coro.value as CoroutineValue;
  return cv.status === 'done' ? cv.returnValue : null;
}

/**
 * Advance one coroutine by exactly one tick: run statements from its `pc` until
 * it suspends on a cooperative `await` (handing the tick back to the loop) or it
 * returns. The suspended frame's locals are saved back onto the coroutine object
 * so the next tick resumes where it left off — a coroutine is a function that
 * remembers its place.
 */
function stepCoroutine(state: MemoryState): void {
  const coroId = activeCoroutineId!;
  const c = state.heap[coroId].value as CoroutineValue;
  const frame: Frame = { name: c.name, locals: {} };
  for (const [k, v] of Object.entries(c.locals)) frame.locals[k] = v as RtValue;
  state.frames.push(frame);
  try {
    while (c.pc < c.body.length) {
      try {
        execStatement(c.body[c.pc]!, state);
      } catch (err) {
        if (err instanceof PySuspend) {
          // Cooperative yield: move past the `await` statement so the next tick
          // resumes after it, not by re-running it.
          c.pc += 1;
          c.status = 'suspended';
          return;
        }
        if (err instanceof PyReturn) {
          c.returnValue = err.value;
          c.pc = c.body.length;
          c.status = 'done';
          return;
        }
        throw err;
      }
      c.pc += 1;
    }
    c.returnValue = null;
    c.status = 'done';
  } finally {
    for (const [k, v] of Object.entries(frame.locals)) c.locals[k] = v;
    state.frames.pop();
    refreshAsyncReprs(state);
  }
}

/** Recompute the repr of every async object (status / queue change each tick). */
function refreshAsyncReprs(state: MemoryState): void {
  for (const obj of Object.values(state.heap)) {
    if (obj.type === 'coroutine' || obj.type === 'task' || obj.type === 'eventloop') {
      obj.repr = asyncRepr(obj.type, obj.value, state);
    }
  }
}

/**
 * `a.run(t1, t2, ...)` — the event loop. It builds a loop object whose ready
 * queue holds the tasks, then steps them round-robin, one task per tick, until
 * all are done. Each tick is one unit of interleaving; the round-robined stdout
 * is the visible proof the tasks ran cooperatively (A, B, A, B, …), not one
 * after the other.
 */
function runEventLoop(args: RtValue[], state: MemoryState, line: number): void {
  if (args.length < 1) throw new Error(`TypeError: run() takes at least one task (line ${line})`);
  const taskIds = args.map((a) => ensureTaskId(a, state, line));
  const ready = taskIds.filter((id) => (state.heap[id].value as TaskValue).status !== 'done');
  const done = taskIds.filter((id) => (state.heap[id].value as TaskValue).status === 'done');
  const loop: EventLoopValue = { running: true, ready, done, tick: 0 };
  const loopObj = allocObject('eventloop', loop, asyncRepr('eventloop', loop, state));
  state.heap[loopObj.id] = loopObj;

  let guard = 0;
  while (loop.ready.length > 0) {
    const taskId = loop.ready.shift()!;
    const task = state.heap[taskId];
    if (!task || task.type !== 'task') {
      loop.ready = [];
      break;
    }
    const tv = task.value as TaskValue;
    activeCoroutineId = tv.coro; // this step runs inside the task's coroutine
    stepCoroutine(state);
    activeCoroutineId = null;
    loop.tick += 1;
    state.ticks += 1;
    const nowDone = (state.heap[tv.coro].value as CoroutineValue).status === 'done';
    tv.status = nowDone ? 'done' : 'ready';
    if (nowDone) loop.done.push(taskId);
    else loop.ready.push(taskId);
    // Refresh all async reprs after the state/queue update so the boxes agree.
    refreshAsyncReprs(state);
    if (guard++ > 10000) {
      loop.running = false;
      break;
    }
  }
  loop.running = false;
  refreshAsyncReprs(state);
}

/** Resolve a run() argument to a task object id (rejects lists / non-tasks). */
function ensureTaskId(v: RtValue, state: MemoryState, line: number): string {
  if (typeof v === 'string' && state.heap[v]?.type === 'task') return v;
  throw new Error(`TypeError: run() takes tasks, got ${typeName(v, state)} (line ${line})`);
}

/* ————————————————— threading (concurrency exemplar) —————————————————
 *
 * A thread is a call running in its own frame that SHARES the module heap. The
 * faithful difference from asyncio: a thread is preempted after EVERY statement,
 * not just at an await. `join` is the scheduler — it round-robins the started
 * threads one statement at a time, so two threads visibly interleave on the
 * shared memory. A lock's acquire() on a held lock suspends the caller until the
 * holder release()s — mutual exclusion that makes an interleaved read-modify-write
 * (the classic lost-update race) safe.
 */

type ThreadStatus = 'not-started' | 'running' | 'blocked' | 'done';

interface ThreadValue {
  target: string; // the function code object id this thread runs
  name: string;
  status: ThreadStatus;
  pc: number;
  body: AstNode[];
  locals: Record<string, unknown>;
  returnValue: RtValue;
  blocked: boolean; // true while suspended on a held lock
}

interface LockValue {
  held: boolean;
  holder: string | null; // the thread id holding it, null when free
}

/**
 * The id of the thread currently being stepped by `threadJoin`, or null. Lets
 * `lockAcquire`/`lockRelease` know which thread is running (is the lock already
 * held by THIS thread?) and who to record as holder. The engine is
 * single-threaded, so a module pointer is safe — exactly how `activeCoroutineId`
 * works for asyncio.
 */
let activeThreadId: string | null = null;

function threadRepr(type: string, v: unknown): string {
  if (type === 'thread') {
    const t = v as ThreadValue;
    return `Thread-${t.name} · ${t.status}`;
  }
  const l = v as LockValue;
  return `Lock · ${l.held ? 'HELD' : 'free'}`;
}

/**
 * `t.Thread(target, args_tuple)` — make a thread that runs `target` with the
 * `args_tuple` elements as its parameters. It starts in **not-started**: the
 * target has not run yet. The parser has no keyword args, so `target` and the
 * `args` tuple are positional (`t.Thread(bump, (box,))`).
 */
function makeThread(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length < 1 || args.length > 2) {
    throw new Error(`TypeError: Thread() takes (target[, args_tuple]) (line ${line})`);
  }
  const fnId = args[0];
  const fn = typeof fnId === 'string' ? state.heap[fnId] : undefined;
  if (!fn || fn.type !== 'function') {
    throw new Error(`TypeError: Thread() target must be a function, got ${typeName(fnId, state)} (line ${line})`);
  }
  const code = fn.value as FunctionCode;
  const params = code.params;
  // Args come as a tuple (or list); its elements bind to the target's params.
  let callArgs: RtValue[] = [];
  if (args.length === 2) {
    const tup = typeof args[1] === 'string' ? state.heap[args[1] as string] : undefined;
    if (tup && ['tuple', 'list'].includes(tup.type)) {
      callArgs = [...(tup.value as RtValue[])];
    }
  }
  if (callArgs.length !== params.length) {
    throw new Error(`TypeError: Thread() target ${code.name}() takes ${params.length} arg(s), got ${callArgs.length} (line ${line})`);
  }
  const locals: Record<string, unknown> = {};
  params.forEach((p, i) => (locals[p] = callArgs[i]));
  const v: ThreadValue = {
    target: fnId as string,
    name: code.name,
    status: 'not-started',
    pc: 0,
    body: code.body,
    locals,
    returnValue: null,
    blocked: false,
  };
  const obj = allocObject('thread', v, threadRepr('thread', v));
  state.heap[obj.id] = obj;
  return obj.id;
}

/** `t.Lock()` → a free lock. */
function makeLock(state: MemoryState, line: number): RtValue {
  void line;
  const v: LockValue = { held: false, holder: null };
  const obj = allocObject('lock', v, threadRepr('lock', v));
  state.heap[obj.id] = obj;
  return obj.id;
}

/** `thread.start()` — the thread becomes running (it runs under `join`). */
function threadStart(objId: string, state: MemoryState, line: number): void {
  const th = state.heap[objId].value as ThreadValue;
  if (th.status === 'running' || th.status === 'blocked') {
    throw new Error(`RuntimeError: cannot start thread ${th.name} (already started) (line ${line})`);
  }
  th.status = 'running';
  th.pc = 0;
  refreshThreadReprs(state);
}

/**
 * `lock.acquire()` — take the lock. Free (or already held by THIS thread) takes
 * immediately; held by ANOTHER thread suspends the caller (PySuspend) so it is
 * retried next round until the holder releases. Acquiring never advances `pc` —
 * a suspended thread re-runs `acquire()` on its next turn, which is what makes
 * blocking different from asyncio's one-shot `await`.
 */
function lockAcquire(objId: string, state: MemoryState, line: number): RtValue {
  void line;
  const lk = state.heap[objId].value as LockValue;
  if (lk.held && lk.holder !== activeThreadId) {
    throw new PySuspend();
  }
  lk.held = true;
  lk.holder = activeThreadId;
  refreshThreadReprs(state);
  return null;
}

/** `lock.release()` — free the lock. Only the holder (or a free lock) may. */
function lockRelease(objId: string, state: MemoryState, line: number): RtValue {
  const lk = state.heap[objId].value as LockValue;
  if (lk.held && lk.holder !== activeThreadId) {
    throw new Error(`RuntimeError: cannot release lock (not held by this thread) (line ${line})`);
  }
  lk.held = false;
  lk.holder = null;
  refreshThreadReprs(state);
  return null;
}

/**
 * `thread.join()` — the scheduler. Every started (running or blocked) thread is
 * driven in a round-robin, ONE statement at a time, until they all finish. This
 * preemption is what makes threads race: a thread reads box[0], then the other
 * thread reads it too, THEN both write — so a write can be lost. A thread that
 * blocks on a held lock is suspended and retried the next round. A full round
 * with zero real progress is a deadlock (circular lock wait); we stop it rather
 * than hang, leaving the threads visibly blocked.
 */
function threadJoin(objId: string, state: MemoryState, line: number): void {
  const self = state.heap[objId];
  if (!self || self.type !== 'thread') {
    throw new Error(`TypeError: join() called on a non-thread (line ${line})`);
  }
  const selfTh = self.value as ThreadValue;
  if (selfTh.status === 'not-started') threadStart(objId, state, line);

  const active = Object.values(state.heap).filter((o) => o.type === 'thread');
  let stalledRounds = 0;
  for (;;) {
    const live = active.filter((t) => {
      const tv = t.value as ThreadValue;
      return tv.status === 'running' || tv.status === 'blocked';
    });
    if (live.length === 0) break;
    let progressed = false;
    for (const t of live) {
      const tv = t.value as ThreadValue;
      if (tv.status === 'blocked') { tv.blocked = false; tv.status = 'running'; }
      if (tv.pc >= tv.body.length) { tv.status = 'done'; progressed = true; continue; }
      const before = tv.pc;
      stepThread(t.id, state);
      // A re-block (pc unchanged, back to blocked) is no real progress — the
      // signal of a circular-wait deadlock.
      if (tv.status === 'done' || tv.pc > before) progressed = true;
    }
    refreshThreadReprs(state);
    if (!progressed) {
      if (++stalledRounds > 10000) break; // deadlock: leave them blocked
      continue;
    }
    stalledRounds = 0;
  }
  refreshThreadReprs(state);
}

/**
 * Step one thread by exactly ONE statement (not to its next suspension). This is
 * the preemption that lets threads interleave: read box[0], THEN hand off, THEN
 * write. Locals are saved back onto the thread across the yield; a lock-suspension
 * leaves `pc` on the `acquire()` so it retries.
 */
function stepThread(threadId: string, state: MemoryState): void {
  const th = state.heap[threadId].value as ThreadValue;
  if (th.pc >= th.body.length) { th.status = 'done'; return; }
  const frame: Frame = { name: `thread:${th.name}`, locals: {} };
  for (const [k, v] of Object.entries(th.locals)) frame.locals[k] = v as RtValue;
  state.frames.push(frame);
  activeThreadId = threadId;
  try {
    try {
      execStatement(th.body[th.pc]!, state);
    } catch (err) {
      if (err instanceof PySuspend) {
        // Blocking on a held lock: stay on the acquire() (pc NOT advanced) and
        // mark the thread blocked; the next round retries it.
        th.blocked = true;
        th.status = 'blocked';
        return;
      }
      if (err instanceof PyReturn) {
        th.returnValue = err.value;
        th.pc = th.body.length;
        th.status = 'done';
        return;
      }
      throw err;
    }
    th.pc += 1;
    if (th.pc >= th.body.length) th.status = 'done';
  } finally {
    for (const [k, v] of Object.entries(frame.locals)) th.locals[k] = v;
    state.frames.pop();
    activeThreadId = null;
    refreshThreadReprs(state);
    refreshReprs(state);
  }
}

/** Recompute the repr of every thread (status) and lock (held/free). */
function refreshThreadReprs(state: MemoryState): void {
  for (const obj of Object.values(state.heap)) {
    if (obj.type === 'thread' || obj.type === 'lock') {
      obj.repr = threadRepr(obj.type, obj.value);
    }
  }
}

/* ————————————————— pandas (Phase 2) —————————————————
 *
 * A Series/DataFrame is *windows over a buffer*, the numpy picture lifted to a
 * table. `buffer` here reuses the numpy 'buffer' box (a flat run of numbers),
 * so the RAM view shows the same byte layout and a copy is a genuinely new
 * buffer. Two identities are taught: loc/iloc give a *live view* (shares the
 * buffer), and .copy() gives an *independent* buffer.
 */

interface PandasBufferValue {
  data: number[];
  dtype: string;
}

/** A Series: a window over a buffer plus its row labels. */
interface PandasSeriesValue {
  buffer: string;
  offset: number;
  length: number;
  dtype: string;
  index: string[];
  view: boolean;
  name?: string;
  /** The shared buffer a row/iloc view derives from (its `base`). */
  source?: string;
}

/** A DataFrame: a window over a row-major buffer, plus labels. */
interface PandasDataFrameValue {
  buffer: string;
  columns: string[];
  index: string[];
  dtype: string;
  view: boolean;
  /** First row of this window into the buffer (0 for an owning frame; a row-slice shares the buffer at an offset). */
  rowOffset?: number;
  source?: string;
}

/** The number of rows an object currently shows. */
function frameRowCount(v: { length?: number; index?: string[] }): number {
  if (typeof v.length === 'number') return v.length;
  return v.index?.length ?? 0;
}

/**
 * Strip a display label down to a bare name: `'x'` → `x`. Dict keys are stored
 * as display labels (quoted for strings); pandas column names are the unquoted
 * value, so normalize on read and on lookup.
 */
function colName(label: string): string {
  if (label.startsWith("'") && label.endsWith("'") && label.length >= 2) {
    return label.slice(1, -1).replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
  }
  return label;
}

/** The numbers a Series window currently shows. */
function seriesValues(sId: string, state: MemoryState): number[] {
  const s = state.heap[sId].value as PandasSeriesValue;
  const data = (state.heap[s.buffer].value as PandasBufferValue).data;
  return data.slice(s.offset, s.offset + s.length);
}

/** First buffer row a DataFrame window starts at (0 for an owning frame). */
function frameRowStart(v: PandasDataFrameValue): number {
  return v.rowOffset ?? 0;
}

/** Read one column of a DataFrame window as a plain number run (row-major). */
function frameColumn(dfId: string, col: string, state: MemoryState): number[] {
  const v = state.heap[dfId].value as PandasDataFrameValue;
  const data = (state.heap[v.buffer].value as PandasBufferValue).data;
  const ci = v.columns.indexOf(col);
  if (ci < 0) return [];
  const rowStart = frameRowStart(v);
  const nRows = frameRowCount(v);
  const out: number[] = [];
  for (let r = 0; r < nRows; r++) out.push(data[(rowStart + r) * v.columns.length + ci]!);
  return out;
}

/** Column-major: the buffer layout for a set of rows × columns. */
function frameBufferData(rows: Record<string, number[]>, columns: string[], nRows: number): number[] {
  const out: number[] = [];
  for (let r = 0; r < nRows; r++) for (const c of columns) out.push(rows[c]?.[r] ?? 0);
  return out;
}

function makePandasBuffer(data: number[], dtype: string, state: MemoryState): string {
  const obj = allocObject('buffer', { data, dtype } as PandasBufferValue, `[${data.join(', ')}]`);
  state.heap[obj.id] = obj;
  return obj.id;
}

/**
 * Build the canonical label + header repr for a Series or DataFrame so the box
 * and the RAM view both read like a pandas object (labels, column headers).
 */
function pandasRepr(type: string, v: PandasSeriesValue | PandasDataFrameValue, state: MemoryState): string {
  if (type === 'series') {
    const s = v as PandasSeriesValue;
    const data = (state.heap[s.buffer].value as PandasBufferValue).data;
    const shown = data.slice(s.offset, s.offset + s.length);
    const labels = s.index.slice(s.offset, s.offset + s.length);
    const lines = labels.map((label, i) => `${String(label).padEnd(8)} ${shown[i] ?? 0}`);
    const header = s.name ? `Series: ${s.name}` : 'Series';
    return `${header}\n${lines.join('\n')}`;
  }
  const f = v as PandasDataFrameValue;
  const data = (state.heap[f.buffer].value as PandasBufferValue).data;
  const nRows = frameRowCount(f);
  const rowStart = frameRowStart(f);
  const head = f.columns.join('  ');
  const lines: string[] = [head];
  for (let r = 0; r < nRows; r++) {
    const cells: string[] = [];
    for (const c of f.columns) cells.push(String(data[(rowStart + r) * f.columns.length + f.columns.indexOf(c)] ?? 0));
    lines.push(`${f.index[r] ?? ''}  ${cells.join('  ')}`);
  }
  return `DataFrame\n${lines.join('\n')}`;
}

/** `pd.Series([v0, v1, ...], index=[...])` → a Series window owning its buffer. */
function makeSeries(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 1) throw new Error(`TypeError: Series() takes one argument (line ${line})`);
  const data = readNumberSeries(args[0], state);
  const bufId = makePandasBuffer(data, 'float64', state);
  const v: PandasSeriesValue = {
    buffer: bufId,
    offset: 0,
    length: data.length,
    dtype: 'float64',
    index: data.map((_, i) => String(i)),
    view: false,
  };
  const obj = allocObject('series', v, '');
  state.heap[obj.id] = obj;
  obj.repr = pandasRepr('series', v, state);
  return obj.id;
}

/** `pd.DataFrame({col: [...], ...})` → a DataFrame with one buffer (row-major). */
function makeDataFrame(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 1) throw new Error(`TypeError: DataFrame() takes one argument (line ${line})`);
  const obj = state.heap[args[0] as string];
  if (!obj || obj.type !== 'dict') throw new Error(`TypeError: DataFrame() takes a dict of columns (line ${line})`);
  const entries = obj.value as Array<[string, RtValue]>;
  const columns = entries.map(([k]) => colName(k));
  const colData = entries.map(([, v]) => readNumberSeries(v, state));
  const nRows = Math.max(0, ...colData.map((c) => c.length));
  const rows: Record<string, number[]> = {};
  columns.forEach((c, ci) => (rows[c] = colData[ci]!));
  const bufId = makePandasBuffer(frameBufferData(rows, columns, nRows), 'float64', state);
  const v: PandasDataFrameValue = {
    buffer: bufId,
    columns,
    index: Array.from({ length: nRows }, (_, i) => String(i)),
    dtype: 'float64',
    view: false,
  };
  const df = allocObject('dataframe', v, '');
  state.heap[df.id] = df;
  df.repr = pandasRepr('dataframe', v, state);
  return df.id;
}

/**
 * Select one or more columns of a DataFrame. Returns a single Series for a
 * scalar column key, a new owning DataFrame for a list of columns.
 */
function frameGetColumn(dfId: string, key: RtValue, state: MemoryState, line: number): RtValue {
  const v = state.heap[dfId].value as PandasDataFrameValue;
  const isList = typeof key === 'string' && state.heap[key] && state.heap[key].type === 'list';
  const cols: string[] = [];
  if (isList) {
    for (const e of state.heap[key].value as RtValue[]) {
      const c = colName(displayValue(e, state));
      if (!v.columns.includes(c)) throw new Error(`KeyError: column '${c}' (line ${line})`);
      cols.push(c);
    }
  } else {
    const c = colName(displayValue(key, state));
    if (!v.columns.includes(c)) throw new Error(`KeyError: column '${c}' (line ${line})`);
    cols.push(c);
  }

  const nRows = frameRowCount(v);

  if (cols.length === 1 && !isList) {
    // a single named column is a Series. A column is not a contiguous run of
    // the row-major buffer, so it gets its own single-column buffer.
    const col = frameColumn(dfId, cols[0]!, state);
    const s: PandasSeriesValue = {
      buffer: makePandasBuffer(col, v.dtype, state),
      offset: 0,
      length: nRows,
      dtype: v.dtype,
      index: [...v.index],
      view: false,
      name: cols[0],
    };
    const so = allocObject('series', s, '');
    state.heap[so.id] = so;
    so.repr = pandasRepr('series', s, state);
    return so.id;
  }

  // subset of columns → new owning DataFrame over a fresh buffer
  const rows: Record<string, number[]> = {};
  for (const c of cols) rows[c] = frameColumn(dfId, c, state);
  const nbuf = makePandasBuffer(frameBufferData(rows, cols, nRows), v.dtype, state);
  const nf: PandasDataFrameValue = {
    buffer: nbuf,
    columns: cols,
    index: [...v.index],
    dtype: v.dtype,
    view: false,
  };
  const nd = allocObject('dataframe', nf, '');
  state.heap[nd.id] = nd;
  nd.repr = pandasRepr('dataframe', nf, state);
  return nd.id;
}

/** `df.loc[rowIndex]` / `s.loc[rowIndex]` → a live row view (shares buffer). */
function frameLocRow(objId: string, key: RtValue, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad loc target (line ${line})`);
  const label = displayValue(key, state);

  if (obj.type === 'series') {
    const s = obj.value as PandasSeriesValue;
    const i = s.index.indexOf(label);
    if (i < 0) throw new Error(`KeyError: ${label} (line ${line})`);
    // a row of a Series is a scalar
    return seriesValues(objId, state)[i]!;
  }

  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const i = f.index.indexOf(label);
    if (i < 0) throw new Error(`KeyError: ${label} (line ${line})`);
    // a row of a DataFrame is a Series view over the shared buffer
    const row: number[] = [];
    for (const c of f.columns) row.push(frameColumn(objId, c, state)[i]!);
    const s: PandasSeriesValue = {
      buffer: state.heap[f.buffer].id,
      offset: 0,
      length: f.columns.length,
      dtype: f.dtype,
      index: [...f.columns],
      view: true,
    };
    // materialize the row into its own single-row buffer so the RAM view shows
    // a live window over the shared (row-major) store.
    const rbuf = makePandasBuffer(row, f.dtype, state);
    s.buffer = rbuf;
    s.source = state.heap[f.buffer].id;
    const so = allocObject('series', s, '');
    state.heap[so.id] = so;
    so.repr = pandasRepr('series', s, state);
    return so.id;
  }
  throw new Error(`TypeError: '${obj.type}' has no .loc (line ${line})`);
}

/** `df.iloc[i]` / `s.iloc[i]` → a live position-based row view. */
function frameIlocRow(objId: string, i0: RtValue, state: MemoryState, line: number): RtValue {
  const i = Number(toInt(i0, state, line));
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad iloc target (line ${line})`);

  if (obj.type === 'series') {
    const s = obj.value as PandasSeriesValue;
    const n = frameRowCount(s);
    const idx = i < 0 ? n + i : i;
    if (idx < 0 || idx >= n) throw new Error(`IndexError: iloc out of range (line ${line})`);
    return seriesValues(objId, state)[idx]!;
  }
  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const n = frameRowCount(f);
    const idx = i < 0 ? n + i : i;
    if (idx < 0 || idx >= n) throw new Error(`IndexError: iloc out of range (line ${line})`);
    const row: number[] = [];
    for (const c of f.columns) row.push(frameColumn(objId, c, state)[idx]!);
    const s: PandasSeriesValue = {
      buffer: makePandasBuffer(row, f.dtype, state),
      offset: 0,
      length: f.columns.length,
      dtype: f.dtype,
      index: [...f.columns],
      view: true,
      source: state.heap[f.buffer].id,
    };
    const so = allocObject('series', s, '');
    state.heap[so.id] = so;
    so.repr = pandasRepr('series', s, state);
    return so.id;
  }
  throw new Error(`TypeError: '${obj.type}' has no .iloc (line ${line})`);
}

/** `s.iloc[a:b]` / `df.iloc[a:b]` → a window (view) over a row range. */
function frameIlocSlice(objId: string, start: RtValue, stop: RtValue, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad iloc target (line ${line})`);
  const a = start === null ? 0 : Number(toInt(start, state, line));
  let e = stop === null ? 0 : Number(toInt(stop, state, line));

  if (obj.type === 'series') {
    const s = obj.value as PandasSeriesValue;
    const n = frameRowCount(s);
    e = stop === null ? n : e;
    // a row-range of a Series is a *view*: a new window over the same buffer.
    const v: PandasSeriesValue = {
      buffer: s.buffer,
      offset: s.offset + a,
      length: Math.max(0, e - a),
      dtype: s.dtype,
      index: s.index.slice(a, e),
      view: true,
      name: s.name,
    };
    const o = allocObject('series', v, '');
    state.heap[o.id] = o;
    o.repr = pandasRepr('series', v, state);
    return o.id;
  }

  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const n = frameRowCount(f);
    e = stop === null ? n : e;
    // a row-range of a DataFrame is a *view*: a new window onto the SAME
    // buffer at an offset. No data is copied — exactly the numpy idea.
    const rowStart = frameRowStart(f) + a;
    const v: PandasDataFrameValue = {
      buffer: state.heap[f.buffer].id,
      columns: [...f.columns],
      index: f.index.slice(a, e),
      dtype: f.dtype,
      view: true,
      rowOffset: rowStart,
      source: state.heap[f.buffer].id,
    };
    const o = allocObject('dataframe', v, '');
    state.heap[o.id] = o;
    o.repr = pandasRepr('dataframe', v, state);
    return o.id;
  }
  throw new Error(`TypeError: '${obj.type}' has no .iloc (line ${line})`);
}

/** `s.iloc[i] = v` / `df.iloc[i] = v` → write through the shared buffer. */
function frameIlocSet(objId: string, i0: RtValue, value: RtValue, state: MemoryState, line: number): void {
  const i = Number(toInt(i0, state, line));
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad iloc target (line ${line})`);
  if (obj.type === 'series') {
    const s = obj.value as PandasSeriesValue;
    const n = frameRowCount(s);
    const idx = i < 0 ? n + i : i;
    if (idx < 0 || idx >= n) throw new Error(`IndexError: iloc out of range (line ${line})`);
    const data = (state.heap[s.buffer].value as PandasBufferValue).data;
    data[s.offset + idx] = toFloat(value, state, line);
    obj.repr = pandasRepr('series', s, state);
    return;
  }
  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const n = frameRowCount(f);
    const idx = i < 0 ? n + i : i;
    if (idx < 0 || idx >= n) throw new Error(`IndexError: iloc out of range (line ${line})`);
    // value is a list (one per column); write the whole row into the buffer
    const listObj = state.heap[value as string];
    if (!listObj || listObj.type !== 'list') throw new Error(`TypeError: df.iloc row needs a list (line ${line})`);
    const cells = listObj.value as RtValue[];
    const rowStart = frameRowStart(f);
    const data = (state.heap[f.buffer].value as PandasBufferValue).data;
    for (let c = 0; c < f.columns.length; c++) data[(rowStart + idx) * f.columns.length + c] = toFloat(cells[c] ?? 0, state, line);
    obj.repr = pandasRepr('dataframe', f, state);
    return;
  }
  throw new Error(`TypeError: '${obj.type}' has no .iloc (line ${line})`);
}

/** `x.copy()` on a Series/DataFrame → a new owning buffer. */
function frameCopy(objId: string, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad copy target (line ${line})`);
  if (obj.type === 'series') {
    const s = obj.value as PandasSeriesValue;
    const win = seriesValues(objId, state);
    const v: PandasSeriesValue = {
      buffer: makePandasBuffer([...win], s.dtype, state),
      offset: 0,
      length: win.length,
      dtype: s.dtype,
      index: s.index.slice(s.offset, s.offset + s.length),
      view: false,
      name: s.name,
    };
    const o = allocObject('series', v, '');
    state.heap[o.id] = o;
    o.repr = pandasRepr('series', v, state);
    return o.id;
  }
  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const data = (state.heap[f.buffer].value as PandasBufferValue).data;
    const rowStart = frameRowStart(f);
    const nRows = frameRowCount(f);
    const win = data.slice(rowStart * f.columns.length, (rowStart + nRows) * f.columns.length);
    const v: PandasDataFrameValue = {
      buffer: makePandasBuffer([...win], f.dtype, state),
      columns: [...f.columns],
      index: [...f.index],
      dtype: f.dtype,
      view: false,
    };
    const o = allocObject('dataframe', v, '');
    state.heap[o.id] = o;
    o.repr = pandasRepr('dataframe', v, state);
    return o.id;
  }
  throw new Error(`TypeError: '${obj.type}' has no .copy() (line ${line})`);
}

/** `s.sum()` / `df.sum()` → reduce (Series: one scalar; DF: per-column Series). */
function frameSum(objId: string, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId];
  if (!obj) throw new Error(`TypeError: bad sum target (line ${line})`);
  if (obj.type === 'series') {
    return seriesValues(objId, state).reduce((a, b) => a + b, 0);
  }
  if (obj.type === 'dataframe') {
    const f = obj.value as PandasDataFrameValue;
    const sums = f.columns.map((c) => frameColumn(objId, c, state).reduce((a, b) => a + b, 0));
    const s: PandasSeriesValue = {
      buffer: makePandasBuffer(sums, 'float64', state),
      offset: 0,
      length: sums.length,
      dtype: 'float64',
      index: [...f.columns],
      view: false,
      name: 'sum',
    };
    const o = allocObject('series', s, '');
    state.heap[o.id] = o;
    o.repr = pandasRepr('series', s, state);
    return o.id;
  }
  throw new Error(`TypeError: '${obj.type}' has no .sum() (line ${line})`);
}

/** `df['col']` / `df[['c1','c2']]` → a Series or column-subset DataFrame. */
function frameSubscript(dfId: string, key: RtValue, state: MemoryState, line: number): RtValue {
  return frameGetColumn(dfId, key, state, line);
}

/** `df['col'] = list` → replace a column's values in the shared buffer. */
function frameSetColumn(dfId: string, colKey: RtValue, value: RtValue, state: MemoryState, line: number): void {
  const f = state.heap[dfId].value as PandasDataFrameValue;
  const col = colName(displayValue(colKey, state));
  if (!f.columns.includes(col)) throw new Error(`KeyError: column '${col}' (line ${line})`);
  const listObj = state.heap[value as string];
  if (!listObj || listObj.type !== 'list') throw new Error(`TypeError: assigning a column needs a list (line ${line})`);
  const cells = listObj.value as RtValue[];
  const nRows = frameRowCount(f);
  const ci = f.columns.indexOf(col);
  const rowStart = frameRowStart(f);
  const data = (state.heap[f.buffer].value as PandasBufferValue).data;
  for (let r = 0; r < nRows; r++) data[(rowStart + r) * f.columns.length + ci] = toFloat(cells[r] ?? 0, state, line);
  state.heap[dfId].repr = pandasRepr('dataframe', f, state);
}

/**
 * `pd.read_csv(name, {col: [...], ...})` → a DataFrame. Structure-only (the
 * fidelity boundary: the sandbox has no disk): the file's parsed content is
 * supplied explicitly, and the result is a real DataFrame whose structure is
 * the teaching point — the box is labeled with the source filename.
 */
function readCsv(args: RtValue[], state: MemoryState, line: number): RtValue {
  if (args.length !== 2) throw new Error(`TypeError: read_csv(name, data) takes two arguments (line ${line})`);
  // a string-literal filename is a raw value; a bound name resolves to its str
  const name = typeof args[0] === 'string' && state.heap[args[0]]?.type === 'str'
    ? (state.heap[args[0]].value as string)
    : displayValue(args[0], state);
  const dfId = makeDataFrame([args[1]], state, line) as string;
  const df = state.heap[dfId];
  // label the box with the file it "came from" — the memory-model story
  df.repr = `DataFrame (from ${name})\n${df.repr.slice('DataFrame\n'.length)}`;
  return dfId;
}

/**
 * Python-style string repr using single quotes.
 */
function formatStr(s: string): string {
  const escaped = s
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return `'${escaped}'`;
}

/**
 * Canonical dict key label.
 */
function dictKeyRepr(k: RtValue, state: MemoryState, line: number): string {
  ensureHashable(k, state, line);
  return displayValue(k, state);
}

/**
 * A dict key must be hashable: a list, dict, or set is not, and a tuple is
 * only hashable if every element is (issue #9). CPython's message names the
 * unhashable type.
 */
function ensureHashable(k: RtValue, state: MemoryState, line: number): void {
  if (typeof k !== 'string' || !state.heap[k]) return; // primitives are hashable
  const obj = state.heap[k];
  if (['list', 'dict', 'set', 'defaultdict'].includes(obj.type)) {
    throw new Error(`TypeError: unhashable type: '${obj.type}' (line ${line})`);
  }
  if (obj.type === 'tuple') {
    for (const e of obj.value as RtValue[]) ensureHashable(e, state, line);
  }
}

/**
 * Rebuild a runtime string value from a dict key label.
 */
function keyToValue(keyRepr: string, state: MemoryState): string {
  let s = keyRepr;
  if (s.startsWith("'") && s.endsWith("'")) {
    s = s.slice(1, -1).replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
  }
  return allocString(s, state);
}

/**
 * Value equality via display form. Two *sets* are equal when they hold the
 * same members, regardless of insertion order — a set has no order (issue #10).
 */
function valuesEqual(a: RtValue, b: RtValue, state: MemoryState): boolean {
  const oa = typeof a === 'string' ? state.heap[a] : undefined;
  const ob = typeof b === 'string' ? state.heap[b] : undefined;
  if (oa && ob && oa.type === 'set' && ob.type === 'set') {
    const av = oa.value as RtValue[];
    const bv = ob.value as RtValue[];
    if (av.length !== bv.length) return false;
    return av.every((x) => bv.some((y) => valuesEqual(x, y, state)))
      && bv.every((y) => av.some((x) => valuesEqual(x, y, state)));
  }
  // CPython's int/float/bool form one numeric equality domain: `1 == 1.0 ==
  // True` is True. Compare numerically when both sides are numbers-or-bools;
  // everything else keeps the repr comparison below.
  const na = asNum(a);
  const nb = asNum(b);
  if (na !== null && nb !== null) {
    if (typeof na === 'bigint' && typeof nb === 'bigint') return na === nb;
    return Number(na) === Number(nb);
  }
  return displayValue(a, state) === displayValue(b, state);
}

/**
 * Index of first value equal to `target`.
 */
function findIndexOfValue(arr: RtValue[], target: RtValue, state: MemoryState): number {
  for (let i = 0; i < arr.length; i++) {
    if (valuesEqual(arr[i], target, state)) return i;
  }
  return -1;
}

function truthy(v: RtValue, state: MemoryState): boolean {
  if (v === null || v === false || v === 0 || v === 0n || v === '') return false;
  if (typeof v === 'string' && state.heap[v]) {
    const obj = state.heap[v];
    if (obj.type === 'list' || obj.type === 'tuple' || obj.type === 'set') return (obj.value as RtValue[]).length > 0;
    if (obj.type === 'dict' || obj.type === 'defaultdict') return dictEntries(obj).length > 0;
    if (obj.type === 'str') return (obj.value as string).length > 0;
  }
  return Boolean(v);
}

/**
 * Coerce a runtime value to a float for numeric contexts that always produce a
 * float (index math, numpy/pandas buffers, `float()`). Strings dereference to
 * their text; booleans count as 0/1. A non-numeric operand raises TypeError,
 * like CPython, instead of coercing silently.
 */
function toFloat(v: RtValue, state: MemoryState, line: number): number {
  if (typeof v === 'string' && state.heap[v]?.type === 'str') {
    const n = Number(state.heap[v].value);
    if (Number.isNaN(n)) throw new Error(`TypeError: bad float argument (line ${line})`);
    return n;
  }
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new Error(`TypeError: bad float argument (line ${line})`);
}

/**
 * Coerce a runtime value to an exact int for index math. `int(3.0)` truncates
 * (float → int); an int stays an int. Non-numeric operands raise TypeError.
 */
function toInt(v: RtValue, state: MemoryState, line: number): bigint {
  if (typeof v === 'string' && state.heap[v]?.type === 'str') {
    const s = state.heap[v].value;
    const n = Number(s);
    if (!Number.isInteger(n)) throw new Error(`TypeError: bad int argument (line ${line})`);
    return BigInt(n);
  }
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`OverflowError: cannot convert float to int (line ${line})`);
    return BigInt(Math.trunc(v));
  }
  if (typeof v === 'boolean') return v ? 1n : 0n;
  throw new Error(`TypeError: bad int argument (line ${line})`);
}

function lengthOf(v: RtValue, state: MemoryState): bigint {
  if (typeof v === 'string' && state.heap[v]) {
    const obj = state.heap[v];
    if (['list', 'tuple', 'set', 'dict'].includes(obj.type)) return BigInt((obj.value as unknown[]).length);
    if (obj.type === 'defaultdict') return BigInt(dictEntries(obj).length);
    if (obj.type === 'ndarray') return BigInt((obj.value as NdarrayValue).shape);
    if (obj.type === 'str') return BigInt((obj.value as string).length);
  }
  if (typeof v === 'string') return BigInt(v.length);
  throw new Error(`TypeError: object of type '${typeName(v, state)}' has no len() (line 0)`);
}

/**
 * Build numeric (x, y) point pairs from two containers for scatter()/line().
 * Each arg must be a heap list/tuple/set of numbers (or a raw number list).
 */
function zipPoints(xs: RtValue, ys: RtValue, state: MemoryState, line: number): Array<[number, number]> {
  const xArr = readNumberSeries(xs, state);
  const yArr = readNumberSeries(ys, state);
  // Aligned series must be the same length: silently truncating a mismatch
  // hides a real bug (issue #30).
  if (xArr.length !== yArr.length) {
    throw new Error(`ValueError: x and y must be the same length (got ${xArr.length} and ${yArr.length}) (line ${line})`);
  }
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < xArr.length; i++) pts.push([xArr[i]!, yArr[i]!]);
  return pts;
}

function readNumberSeries(v: RtValue, state: MemoryState): number[] {
  if (typeof v === 'string' && state.heap[v]) {
    const obj = state.heap[v];
    if (['list', 'tuple', 'set'].includes(obj.type)) {
      return (obj.value as RtValue[]).map((e) => {
        if (!isPyNumber(e)) throw new Error(`TypeError: expected numeric points, got ${typeName(e, state)}`);
        return Number(e);
      });
    }
    throw new Error(`TypeError: ${obj.type} is not an iterable of numbers`);
  }
  throw new Error('TypeError: expected a list of numbers');
}

/**
 * Read a list/tuple of labels (heap strings or raw values) into bare strings —
 * the category labels a bar/pie/countplot/heatmap axis needs. A str element is
 * its text; anything else falls back to its print form.
 */
function readStringList(v: RtValue, state: MemoryState): string[] {
  if (typeof v !== 'string' || !state.heap[v]) throw new Error('TypeError: expected a list of labels');
  const obj = state.heap[v];
  if (!['list', 'tuple', 'set'].includes(obj.type)) throw new Error(`TypeError: ${obj.type} is not a list of labels`);
  return (obj.value as RtValue[]).map((e) => {
    if (typeof e === 'string' && state.heap[e]?.type === 'str') return state.heap[e].value as string;
    return printArg(e, state);
  });
}

/** Read a list-of-lists into a row-major numeric matrix (a heatmap payload). */
function readMatrix(v: RtValue, state: MemoryState): number[][] {
  if (typeof v !== 'string' || !state.heap[v]) throw new Error('TypeError: expected a matrix (a list of lists)');
  const obj = state.heap[v];
  if (obj.type !== 'list') throw new Error(`TypeError: ${obj.type} is not a matrix`);
  return (obj.value as RtValue[]).map((row) => readNumberSeries(row, state));
}

/** Ordinary least-squares fit of y on x: returns the slope and y-intercept. */
function leastSquares(points: Array<[number, number]>): { slope: number; intercept: number } {
  const n = points.length;
  if (n === 0) return { slope: 0, intercept: 0 };
  if (n === 1) return { slope: 0, intercept: points[0]![1]! };
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (const [x, y] of points) { sx += x; sy += y; sxy += x * y; sxx += x * x; }
  const denom = n * sxx - sx * sx;
  const slope = denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  return { slope, intercept };
}

function typeName(v: RtValue, state: MemoryState): string {
  if (typeof v === 'string' && state.heap[v]) return state.heap[v].type;
  if (v === null) return 'NoneType';
  if (typeof v === 'boolean') return 'bool';
  if (isPyNumber(v)) return numTypeName(v);
  return typeof v;
}

/**
 * CPython class names for the simulated library types, so `type()` of an
 * ndarray or a DataFrame reads like the real thing.
 */
const TYPE_CLASS_NAMES: Record<string, string> = {
  ndarray: 'numpy.ndarray',
  dataframe: 'pandas.DataFrame',
  series: 'pandas.Series',
  defaultdict: 'collections.defaultdict',
  builtin: 'builtin_function_or_method',
  lock: '_thread.lock',
  listiter: 'list_iterator',
  tupleiter: 'tuple_iterator',
  setiter: 'set_iterator',
  mapiter: 'map',
  filteriter: 'filter',
};

/** CPython's `type(x)` display form: `<class 'int'>`, never a bare `int`. */
function typeClassRepr(v: RtValue, state: MemoryState): string {
  const t = typeName(v, state);
  return `<class '${TYPE_CLASS_NAMES[t] ?? t}'>`;
}

function binOp(op: string, left: RtValue, right: RtValue, state: MemoryState, line: number): RtValue {
  // string concatenation
  const lt = typeName(left, state);
  const rt = typeName(right, state);

  // vectorized ndarray + scalar → a fresh buffer
  if (op === '+' && (lt === 'ndarray' || rt === 'ndarray')) {
    const scalar = lt === 'ndarray' ? right : left;
    const arr = lt === 'ndarray' ? left : right;
    if (!isPyNumber(scalar)) throw new Error(`TypeError: unsupported operand for + (line ${line})`);
    return vecAdd(arr, scalar, state, line);
  }

  if (op === '+' && lt === 'str' && rt === 'str') {
    const lv = state.heap[left as string].value as string;
    const rv = state.heap[right as string].value as string;
    return allocString(lv + rv, state);
  }
  if (op === '+' && lt === 'list' && rt === 'list') {
    const merged = [...(state.heap[left as string].value as RtValue[]), ...(state.heap[right as string].value as RtValue[])];
    const obj = allocObject('list', merged, '');
    state.heap[obj.id] = obj;
    obj.repr = formatObject(obj, state);
    return obj.id;
  }
  if (op === '*' && lt === 'list' && rt === 'int') {
    const n = Number(right);
    const src = state.heap[left as string].value as RtValue[];
    const merged: RtValue[] = [];
    for (let i = 0; i < n; i++) merged.push(...src);
    const obj = allocObject('list', merged, '');
    state.heap[obj.id] = obj;
    obj.repr = formatObject(obj, state);
    return obj.id;
  }
  if (op === '*' && lt === 'str' && rt === 'int') {
    const n = toInt(right, state, line);
    if (n < 0n) throw new Error(`TypeError: string repetition must be non-negative (line ${line})`);
    return allocString((state.heap[left as string].value as string).repeat(Number(n)), state);
  }

  // Dict merge: `a | b` builds a NEW dict with b's entries over a's; `|=` is
  // handled in the AugAssign case. This is the only use of `|` in the subset.
  if (op === '|' && lt === 'dict' && rt === 'dict') {
    const src = state.heap[left as string];
    const dst = state.heap[right as string];
    const merged: Array<[string, RtValue]> = [...(src.value as Array<[string, RtValue]>)];
    for (const [k, v] of dst.value as Array<[string, RtValue]>) {
      const existing = merged.find(([ek]) => ek === k);
      if (existing) existing[1] = v;
      else merged.push([k, v]);
    }
    const obj = allocObject('dict', merged, '');
    state.heap[obj.id] = obj;
    obj.repr = formatObject(obj, state);
    return obj.id;
  }
  // Set union: `a | b` with a set on either side and a set/list/tuple on the
  // other builds a NEW set of both collections' unique members (CPython's
  // `set.__or__` / `__ror__`). Dicts keep their own merge above.
  if (op === '|') {
    const setSide = lt === 'set' ? left : rt === 'set' ? right : null;
    const otherSide = setSide === left ? right : left;
    const otherType = setSide === null ? '' : typeName(otherSide, state);
    if (setSide !== null && ['set', 'list', 'tuple'].includes(otherType)) {
      const a = (state.heap[setSide as string].value as RtValue[]) ?? [];
      const b = (state.heap[otherSide as string]?.value as RtValue[]) ?? [];
      const seen = new Map<string, RtValue>();
      for (const v of [...a, ...b]) seen.set(displayValue(v, state), v);
      const obj = allocObject('set', [...seen.values()], '');
      state.heap[obj.id] = obj;
      obj.repr = formatObject(obj, state);
      return obj.id;
    }
    throw new Error(`TypeError: unsupported operand type(s) for |: '${lt}' and '${rt}' (line ${line})`);
  }

  // Numeric operands: enforce Python's type rules. A non-number on either side
  // is a TypeError (e.g. `list * list`, `1 + 'a'`), and int/float follow the
  // promotion rules — int+int stays exact, mixing in a float yields a float.
  const numericOps = new Set(['+', '-', '*', '/', '//', '%', '**']);
  if (numericOps.has(op)) {
    // bool counts as int here (CPython's bool is an int subclass), so
    // `True + True` is 2 and `True * 3` is 3, not a TypeError.
    const l = asNum(left);
    const r = asNum(right);
    if (l === null || r === null) {
      throw new Error(
        `TypeError: unsupported operand type(s) for ${op}: '${typeName(left, state)}' and '${typeName(right, state)}' (line ${line})`,
      );
    }
    const bothInt = typeof l === 'bigint' && typeof r === 'bigint';
    if (bothInt) {
      // int + int / - / * / // / % / ** stay exact bigints (true division / is a float).
      if (op === '+') return bigAdd(l, r);
      if (op === '-') return bigSub(l, r);
      if (op === '*') return bigMul(l, r);
      if (op === '//') return bigFloor(l, r, line);
      if (op === '%') return bigMod(l, r, line);
      if (op === '**') return bigPow(l, r);
      if (r === 0n) throw new Error(`ZeroDivisionError: division by zero (line ${line})`);
      return Number(l) / Number(r); // /
    }
    const a = typeof l === 'bigint' ? Number(l) : l;
    const b = typeof r === 'bigint' ? Number(r) : r;
    if (b === 0) throw new Error(`ZeroDivisionError: division by zero (line ${line})`);
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case '//': return Math.floor(a / b);
      case '%': return a - Math.floor(a / b) * b; // result takes the divisor's sign
      case '**': return a ** b;
    }
  }

  throw new Error(`RuntimeError: unsupported operator ${op} (line ${line})`);
}

/** Membership test for `x in y` / `x not in y`. */
function membershipOf(left: RtValue, right: RtValue, state: MemoryState): boolean {
  const container = state.heap[right as string];
  if (container) {
    if (['list', 'tuple', 'set'].includes(container.type)) {
      return (container.value as RtValue[]).some((v) => valuesEqual(v, left, state));
    }
    if (container.type === 'dict') {
      return (container.value as Array<[string, RtValue]>).some(([k]) => k === dictKeyRepr(left, state, 0));
    }
    // substring membership: `'a' in 'abc'`
    if (container.type === 'str') {
      const needle = heapStringValue(left, state);
      return needle !== null && (container.value as string).includes(needle);
    }
  }
  // right was a raw value (defensive; strings are heap objects now)
  if (typeof right === 'string' && typeof left === 'string') return right.includes(left);
  return false;
}

function compareOp(op: string, left: RtValue, right: RtValue, state: MemoryState, line: number): boolean {
  if (op === 'is') return left === right;
  if (op === 'is not') return left !== right;
  if (op === '==') return valuesEqual(left, right, state);
  if (op === '!=') return !valuesEqual(left, right, state);
  if (op === 'in' || op === 'not in') {
    const found = membershipOf(left, right, state);
    return op === 'in' ? found : !found;
  }
  // Ordering comparisons need numeric operands of a comparable kind (bool
  // counts as int); strings order lexicographically, like CPython.
  if (['<', '<=', '>', '>='].includes(op)) {
    const l = asNum(left);
    const r = asNum(right);
    if (l !== null && r !== null) {
      const c = typeof l === 'bigint' && typeof r === 'bigint' ? bigCmp(l, r) : Number(l) - Number(r);
      if (op === '<') return c < 0;
      if (op === '<=') return c <= 0;
      if (op === '>') return c > 0;
      return c >= 0;
    }
    const ls = heapStringValue(left, state);
    const rs = heapStringValue(right, state);
    if (ls !== null && rs !== null) {
      const c = ls < rs ? -1 : ls > rs ? 1 : 0;
      if (op === '<') return c < 0;
      if (op === '<=') return c <= 0;
      if (op === '>') return c > 0;
      return c >= 0;
    }
    throw new Error(
      `TypeError: '${op}' not supported between instances of '${typeName(left, state)}' and '${typeName(right, state)}' (line ${line})`,
    );
  }
  return false;
}

function subscriptGet(objId: RtValue, index: RtValue, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId as string];
  if (!obj) throw new Error(`TypeError: object is not subscriptable (line ${line})`);
  // df['col'] / df[['c1','c2']] — read a column or column subset
  if (obj.type === 'dataframe') {
    return frameSubscript(objId as string, index, state, line);
  }
  if (obj.type === 'list' || obj.type === 'tuple') {
    const value = obj.value as RtValue[];
    const i = Number(toInt(index, state, line));
    const idx = i < 0 ? value.length + i : i;
    if (idx < 0 || idx >= value.length) {
      throw new Error(`IndexError: index out of range (line ${line})`);
    }
    return value[idx];
  }
  if (obj.type === 'ndarray') {
    const v = obj.value as NdarrayValue;
    const i = Number(toInt(index, state, line));
    const idx = i < 0 ? v.shape + i : i;
    if (idx < 0 || idx >= v.shape) throw new Error(`IndexError: index out of range (line ${line})`);
    return (state.heap[v.buffer].value as NumpyBufferValue).data[v.offset + idx]!;
  }
  if (obj.type === 'dict' || obj.type === 'defaultdict') {
    const keyRepr = dictKeyRepr(index, state, line);
    const entries = dictEntries(obj);
    const found = entries.find(([k]) => k === keyRepr);
    if (found) return found[1];
    if (obj.type === 'dict') throw new Error(`KeyError: ${keyRepr} (line ${line})`);
    // defaultdict auto-creates the factory value and stores it on read.
    const factory = (obj.value as DefaultDictValue).factory;
    const created = applyFactory(factory, state, line);
    entries.push([keyRepr, created]);
    obj.repr = formatObject(obj, state);
    return created;
  }
  if (obj.type === 'str') {
    const i = Number(toInt(index, state, line));
    const s = obj.value as string;
    const idx = i < 0 ? s.length + i : i;
    if (idx < 0 || idx >= s.length) throw new Error(`IndexError: string index out of range (line ${line})`);
    return allocString(s[idx], state);
  }
  throw new Error(`TypeError: '${obj.type}' object is not subscriptable (line ${line})`);
}

function sliceGet(objId: RtValue, start: RtValue, stop: RtValue, step: RtValue | null, state: MemoryState, line: number): RtValue {
  const obj = state.heap[objId as string];
  if (!obj) throw new Error(`TypeError: object is not sliceable (line ${line})`);
  if (step !== null) {
    const st = Number(toInt(step, state, line));
    if (st === 0) throw new Error(`ValueError: slice step cannot be zero (line ${line})`);
    const length = obj.type === 'str' ? (obj.value as string).length : (obj.value as RtValue[]).length;
    const [lo, hi] = st > 0
      ? [start === null ? 0 : Number(toInt(start, state, line)), stop === null ? length : Number(toInt(stop, state, line))]
      : [start === null ? length - 1 : Number(toInt(start, state, line)), stop === null ? -1 : Number(toInt(stop, state, line))];
    const idx: number[] = [];
    if (st > 0) for (let i = Math.max(0, lo); i < Math.min(length, hi); i += st) idx.push(i);
    else for (let i = Math.max(0, lo); i > Math.max(-1, hi); i += st) idx.push(i);
    if (obj.type === 'list' || obj.type === 'tuple') {
      const src = obj.value as RtValue[];
      const out = allocObject(obj.type, idx.map((i) => src[i]!), '');
      state.heap[out.id] = out;
      out.repr = formatObject(out, state);
      return out.id;
    }
    if (obj.type === 'str') {
      const s = obj.value as string;
      return allocString(idx.map((i) => s[i] ?? '').join(''), state);
    }
    throw new Error(`TypeError: '${obj.type}' object is not sliceable (line ${line})`);
  }
  const s = start === null ? 0 : Number(toInt(start, state, line));
  const e = stop === null
    ? (obj.type === 'str' ? (obj.value as string).length : (obj.value as RtValue[]).length)
    : Number(toInt(stop, state, line));
  if (obj.type === 'list' || obj.type === 'tuple') {
    const elts = (obj.value as RtValue[]).slice(s, e);
    const out = allocObject(obj.type, elts, '');
    state.heap[out.id] = out;
    out.repr = formatObject(out, state);
    return out.id;
  }
  if (obj.type === 'ndarray') {
    return ndarraySlice(objId as string, start, stop, state, line);
  }
  if (obj.type === 'str') {
    return allocString((obj.value as string).slice(s, e), state);
  }
  throw new Error(`TypeError: '${obj.type}' object is not sliceable (line ${line})`);
}

function formatListLike(elts: RtValue[], state: MemoryState, open: string, close: string): string {
  return open + elts.map((e) => displayValue(e, state)).join(', ') + close;
}

function formatObject(obj: HeapObject, state: MemoryState): string {
  if (obj.type === 'list') return formatListLike(obj.value as RtValue[], state, '[', ']');
  if (obj.type === 'tuple') {
    const value = obj.value as RtValue[];
    const body = formatListLike(value, state, '(', ')');
    return value.length === 1 ? `(${displayValue(value[0], state)},)` : body;
  }
  if (obj.type === 'set') {
    return '{' + (obj.value as RtValue[]).map((e) => displayValue(e, state)).join(', ') + '}';
  }
  if (obj.type === 'dict' || obj.type === 'defaultdict') {
    return '{' + dictEntries(obj).map(([k, v]) => `${k}: ${displayValue(v, state)}`).join(', ') + '}';
  }
  if (obj.type === 'str') return formatStr(obj.value as string);
  return String(obj.repr ?? obj.value);
}

/**
 * Live repr for a heap object. Containers are recomputed from their current
 * `value` so that a parent reflects a nested child's in-place mutation
 * (e.g. `a[1].append(3)` shows up in `print(a)`); scalars/strings/functions
 * use their stored repr.
 */
export function liveRepr(obj: HeapObject, state: MemoryState): string {
  if (obj.type === 'list' || obj.type === 'dict' || obj.type === 'tuple' || obj.type === 'set' || obj.type === 'defaultdict') {
    return formatObject(obj, state);
  }
  return obj.repr;
}

/**
 * Human-facing display of a runtime value (repr-style).
 */
export function displayValue(v: RtValue, state: MemoryState): string {
  if (v === null) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (isPyNumber(v)) return fmtNum(v);
  if (typeof v === 'string' && state.heap[v]) {
    return liveRepr(state.heap[v], state);
  }
  if (typeof v === 'string') return formatStr(v);
  return String(v);
}

/**
 * print()/str() style — strings unquoted, like CPython's print.
 */
function printArg(v: RtValue, state: MemoryState): string {
  if (v === null) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (isPyNumber(v)) return fmtNum(v);
  if (typeof v === 'string' && state.heap[v]) {
    const obj = state.heap[v];
    return obj.type === 'str' ? (obj.value as string) : liveRepr(obj, state);
  }
  if (typeof v === 'string') return v;
  return String(v);
}

export { cloneState, createModuleState };
