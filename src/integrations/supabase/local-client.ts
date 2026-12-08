import { createIsomorphicFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import type { QueryOp } from "./local-store.server";

type LocalRpcPayload =
  | { kind: "query"; query: unknown }
  | { kind: "rpc"; fn: string; args: Record<string, unknown> }
  | { kind: "auth"; action: string; payload: Record<string, unknown> };

type LocalSession = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token: string;
  user: Record<string, unknown>;
};

type LocalApiResult = {
  data?: unknown;
  error?: { message: string; code?: string } | null;
  count?: number | null;
};

type QueryBuilder = {
  select: (cols?: string, opts?: { count?: string; head?: boolean }) => QueryBuilder;
  insert: (rows: unknown) => QueryBuilder;
  update: (patch: unknown) => QueryBuilder;
  upsert: (rows: unknown, opts?: { onConflict?: string }) => QueryBuilder;
  delete: () => QueryBuilder;
  eq: (col: string, val: unknown) => QueryBuilder;
  neq: (col: string, val: unknown) => QueryBuilder;
  gt: (col: string, val: unknown) => QueryBuilder;
  lt: (col: string, val: unknown) => QueryBuilder;
  gte: (col: string, val: unknown) => QueryBuilder;
  lte: (col: string, val: unknown) => QueryBuilder;
  in: (col: string, val: unknown[]) => QueryBuilder;
  is: (col: string, val: unknown) => QueryBuilder;
  not: (col: string, subOp: string, val: unknown) => QueryBuilder;
  order: (col: string, opts?: { ascending?: boolean }) => QueryBuilder;
  limit: (n: number) => QueryBuilder;
  range: (from: number, to: number) => QueryBuilder;
  single: () => QueryBuilder;
  maybeSingle: () => QueryBuilder;
  then: <TResult1 = LocalApiResult, TResult2 = never>(
    onFulfilled?: ((val: LocalApiResult) => TResult1 | PromiseLike<TResult1>) | null,
    onRejected?: ((err: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) => Promise<TResult1 | TResult2>;
};

const SESSION_KEY = "ms_local_session";

const dispatchLocal = createIsomorphicFn()
  .server(async (body: LocalRpcPayload, token?: string): Promise<LocalApiResult> => {
    const store = await import("./local-store.server");
    if (body.kind === "query") return store.executeLocalQuery(body.query as QueryOp);
    if (body.kind === "rpc") return store.executeLocalRpc(body.fn, body.args);
    return store.executeLocalAuth(body.action, body.payload, token);
  })
  .client(async (body: LocalRpcPayload, token?: string): Promise<LocalApiResult> => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch("/api/local-db", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return (await res.json()) as LocalApiResult;
  });

function readStoredSession(): LocalSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as LocalSession) : null;
  } catch {
    return null;
  }
}

function writeStoredSession(session: LocalSession | null) {
  if (typeof window === "undefined") return;
  try {
    if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

export function createLocalSupabaseClient(fixedToken?: string): SupabaseClient<Database> {
  const listeners = new Set<(event: string, session: LocalSession | null) => void>();

  const getToken = () => {
    if (fixedToken) return fixedToken;
    return readStoredSession()?.access_token;
  };

  const notify = (event: string, session: LocalSession | null) => {
    for (const cb of listeners) {
      try {
        cb(event, session);
      } catch {
        // ignore listener errors
      }
    }
  };

  const from = (table: string): QueryBuilder => {
    const state = {
      table,
      action: "select" as "select" | "insert" | "update" | "upsert" | "delete",
      select: undefined as string | undefined,
      selectOptions: undefined as { count?: string; head?: boolean } | undefined,
      payload: undefined as unknown,
      upsertOptions: undefined as { onConflict?: string } | undefined,
      filters: [] as Array<{ op: string; col: string; val: unknown; subOp?: string }>,
      orders: [] as Array<{ col: string; ascending: boolean }>,
      limit: undefined as number | undefined,
      range: undefined as [number, number] | undefined,
      single: false,
      maybeSingle: false,
    };

    const builder: QueryBuilder = {
      select(cols = "*", opts?: { count?: string; head?: boolean }) {
        state.select = cols;
        if (opts) state.selectOptions = opts;
        return builder;
      },
      insert(rows: unknown) {
        state.action = "insert";
        state.payload = rows;
        return builder;
      },
      update(patch: unknown) {
        state.action = "update";
        state.payload = patch;
        return builder;
      },
      upsert(rows: unknown, opts?: { onConflict?: string }) {
        state.action = "upsert";
        state.payload = rows;
        if (opts) state.upsertOptions = opts;
        return builder;
      },
      delete() {
        state.action = "delete";
        return builder;
      },
      eq(col: string, val: unknown) {
        state.filters.push({ op: "eq", col, val });
        return builder;
      },
      neq(col: string, val: unknown) {
        state.filters.push({ op: "neq", col, val });
        return builder;
      },
      gt(col: string, val: unknown) {
        state.filters.push({ op: "gt", col, val });
        return builder;
      },
      lt(col: string, val: unknown) {
        state.filters.push({ op: "lt", col, val });
        return builder;
      },
      gte(col: string, val: unknown) {
        state.filters.push({ op: "gte", col, val });
        return builder;
      },
      lte(col: string, val: unknown) {
        state.filters.push({ op: "lte", col, val });
        return builder;
      },
      in(col: string, val: unknown[]) {
        state.filters.push({ op: "in", col, val });
        return builder;
      },
      is(col: string, val: unknown) {
        state.filters.push({ op: "is", col, val });
        return builder;
      },
      not(col: string, subOp: string, val: unknown) {
        state.filters.push({ op: "not", col, val, subOp });
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.orders.push({ col, ascending: opts?.ascending ?? true });
        return builder;
      },
      limit(n: number) {
        state.limit = n;
        return builder;
      },
      range(from: number, to: number) {
        state.range = [from, to];
        return builder;
      },
      single() {
        state.single = true;
        return builder;
      },
      maybeSingle() {
        state.maybeSingle = true;
        return builder;
      },
      then(onFulfilled, onRejected) {
        return dispatchLocal({ kind: "query", query: state }, getToken()).then(onFulfilled, onRejected);
      },
    };
    return builder;
  };

  const auth = {
    async getSession() {
      const session = readStoredSession();
      return { data: { session }, error: null };
    },
    async getUser(jwt?: string) {
      const token = jwt || getToken();
      if (!token) return { data: { user: null }, error: null };
      const res = await dispatchLocal({ kind: "auth", action: "getUser", payload: { jwt: token } }, token);
      const userData = res.data as { user?: Record<string, unknown> | null } | undefined;
      if (res.error || !userData?.user) {
        if (!jwt && typeof window !== "undefined") writeStoredSession(null);
        return { data: { user: null }, error: res.error ?? null };
      }
      return res;
    },
    async signInWithPassword(creds: { email: string; password: string }) {
      const res = await dispatchLocal({ kind: "auth", action: "signInWithPassword", payload: creds });
      const data = res.data as { session?: LocalSession | null } | undefined;
      if (!res.error && data?.session) {
        writeStoredSession(data.session);
        notify("SIGNED_IN", data.session);
      }
      return res;
    },
    async signUp(creds: { email: string; password: string; options?: Record<string, unknown> }) {
      const res = await dispatchLocal({ kind: "auth", action: "signUp", payload: creds });
      const data = res.data as { session?: LocalSession | null } | undefined;
      if (!res.error && data?.session) {
        writeStoredSession(data.session);
        notify("SIGNED_IN", data.session);
      }
      return res;
    },
    async signOut() {
      writeStoredSession(null);
      notify("SIGNED_OUT", null);
      return { error: null };
    },
    async updateUser(attrs: { password?: string }) {
      const token = getToken();
      const res = await dispatchLocal({ kind: "auth", action: "updateUser", payload: attrs }, token);
      if (!res.error) notify("USER_UPDATED", readStoredSession());
      return res;
    },
    async resetPasswordForEmail(email: string, opts?: Record<string, unknown>) {
      return dispatchLocal({ kind: "auth", action: "resetPasswordForEmail", payload: { email, opts } });
    },
    async setSession(tokens: { access_token: string; refresh_token: string }) {
      const res = await auth.getUser(tokens.access_token);
      const user = (res.data as { user?: Record<string, unknown> | null } | undefined)?.user;
      if (user) {
        const session: LocalSession = { ...tokens, user };
        writeStoredSession(session);
        notify("SIGNED_IN", session);
        return { data: { session, user }, error: null };
      }
      return { data: { session: null, user: null }, error: { message: "Invalid session" } };
    },
    onAuthStateChange(cb: (event: string, session: LocalSession | null) => void) {
      listeners.add(cb);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              listeners.delete(cb);
            },
          },
        },
      };
    },
  };

  const rpc = (fn: string, args: Record<string, unknown> = {}) =>
    dispatchLocal({ kind: "rpc", fn, args }, getToken());

  const storage = {
    from: (_bucket: string) => ({
      createSignedUrl: async (_path: string, _ttl: number) => ({ data: { signedUrl: "" }, error: null }),
      upload: async () => ({ data: null, error: { message: "Storage requires Supabase configuration" } }),
      getPublicUrl: (p: string) => ({ data: { publicUrl: p } }),
    }),
  };

  return { from, auth, rpc, storage } as unknown as SupabaseClient<Database>;
}
