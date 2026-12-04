/* Test fixture only (imported by vitest files, never by the app). */
/**
 * In-memory stand-in for the Realtime Database client SDK: multi-path updates, transactions,
 * listeners (notified synchronously per write, like one SDK event batch) and rule-style
 * denials for chosen paths. Rejects `undefined` values exactly like the real SDK.
 */
function createFakeRtdb() {
  type Json = any;
  type Listener = { path: string; cb: (snap: unknown) => void; cancel?: (err: Error) => void };
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const split = (p: string) => p.split("/").filter(Boolean);
  const state = {
    root: {} as Json,
    updates: [] as Array<{ path: string; values: Record<string, unknown> }>,
    transactions: [] as string[],
    gets: [] as string[],
    listeners: new Set<Listener>(),
    denyWrites: [] as RegExp[]
  };

  const getAt = (path: string): Json => {
    let cur = state.root;
    for (const seg of split(path)) {
      if (cur === null || typeof cur !== "object" || !(seg in cur)) return null;
      cur = cur[seg];
    }
    return cur ?? null;
  };
  const prune = (value: Json): Json => {
    if (value === null || typeof value !== "object") return value;
    const out: Json = Array.isArray(value) ? [] : {};
    for (const [k, v] of Object.entries(value)) {
      const pv = prune(v);
      if (pv !== null && !(typeof pv === "object" && Object.keys(pv).length === 0)) out[k] = pv;
    }
    return out;
  };
  const setAt = (path: string, value: Json) => {
    const segs = split(path);
    if (segs.length === 0) {
      state.root = value ?? {};
      return;
    }
    let cur = state.root;
    for (const seg of segs.slice(0, -1)) {
      if (cur[seg] === null || typeof cur[seg] !== "object") cur[seg] = {};
      cur = cur[seg];
    }
    const last = segs[segs.length - 1];
    if (value === null || value === undefined) delete cur[last];
    else cur[last] = prune(clone(value));
  };
  const snapshot = (path: string, value: Json) => ({
    key: split(path).pop() ?? null,
    exists: () => value !== null && value !== undefined,
    val: () => (value === null || value === undefined ? null : clone(value)),
    forEach(fn: (child: unknown) => void) {
      if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) fn(snapshot(`${path}/${k}`, v));
      }
    }
  });
  const assertNoUndefined = (value: Json, path: string) => {
    if (value === undefined) throw new Error(`update failed: values argument contains undefined in property '${path}'`);
    if (value && typeof value === "object" && !("__increment" in value)) {
      for (const [k, v] of Object.entries(value)) assertNoUndefined(v, `${path}/${k}`);
    }
  };
  const permissionDenied = () => Object.assign(new Error("PERMISSION_DENIED: Permission denied"), { code: "PERMISSION_DENIED" });
  const isDenied = (path: string) => state.denyWrites.some((re) => re.test(path));
  const notify = (changed: string[]) => {
    for (const l of [...state.listeners]) {
      if (changed.some((p) => p.startsWith(l.path) || l.path.startsWith(p))) l.cb(snapshot(l.path, getAt(l.path)));
    }
  };

  return {
    state,
    getAt,
    setAt,
    seed(path: string, value: Json) {
      setAt(path, value);
    },
    reset() {
      state.root = {};
      state.updates = [];
      state.transactions = [];
      state.gets = [];
      state.listeners.clear();
      state.denyWrites = [];
    },
    sdk: {
      ref: (_db: unknown, path = "") => ({ path }),
      increment: (n: number) => ({ __increment: n }),
      get: async (r: { path: string }) => {
        state.gets.push(r.path);
        return snapshot(r.path, getAt(r.path));
      },
      update: async (r: { path: string }, values: Record<string, unknown>) => {
        const entries = Object.entries(values).map(([k, v]) => [r.path ? `${r.path}/${k}` : k, v] as const);
        for (const [p, v] of entries) assertNoUndefined(v, p);
        if (entries.some(([p]) => isDenied(p))) throw permissionDenied();
        state.updates.push({ path: r.path, values: clone(values) });
        for (const [p, v] of entries) {
          const inc = v && typeof v === "object" && "__increment" in (v as object) ? (v as { __increment: number }).__increment : null;
          setAt(p, inc === null ? v : (Number(getAt(p)) || 0) + inc);
        }
        notify(entries.map(([p]) => p));
      },
      set: async (r: { path: string }, value: unknown) => {
        if (isDenied(r.path)) throw permissionDenied();
        setAt(r.path, value);
        notify([r.path]);
      },
      runTransaction: async (r: { path: string }, fn: (v: unknown) => unknown) => {
        state.transactions.push(r.path);
        const current = getAt(r.path);
        const next = fn(current === null ? null : clone(current));
        if (next === undefined) return { committed: false, snapshot: snapshot(r.path, current) };
        if (isDenied(r.path)) throw new Error("permission_denied");
        setAt(r.path, next);
        notify([r.path]);
        return { committed: true, snapshot: snapshot(r.path, getAt(r.path)) };
      },
      onValue: (r: { path: string }, cb: (snap: unknown) => void, cancel?: (err: Error) => void) => {
        const listener = { path: r.path, cb, cancel };
        state.listeners.add(listener);
        cb(snapshot(r.path, getAt(r.path)));
        return () => {
          state.listeners.delete(listener);
        };
      }
    }
  };
}

/** One shared instance per test module: `vi.mock("firebase/database", ...)` returns `fake.sdk`. */
export const fake = createFakeRtdb();
