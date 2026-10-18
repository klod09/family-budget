import test from "node:test";
import assert from "node:assert/strict";
import { Api } from "../public/api.js";
globalThis.location = { origin: "https://budget.example", pathname: "/" };
const values = new Map();
globalThis.localStorage = {
  getItem: (k) => values.get(k) || null,
  setItem: (k, v) => values.set(k, v),
  removeItem: (k) => values.delete(k),
};
const config = {
  supabaseUrl: "https://example.supabase.co",
  supabaseAnonKey: "test-public-key",
};
test("E-mail password / code / recovery / password update payloads", async () => {
  values.clear();
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return Response.json({
      access_token: "test-access",
      refresh_token: "test-refresh",
      expires_in: 3600,
      user: { id: "u" },
    });
  };
  const api = new Api(config);
  await api.password("a@example.com", "password");
  await api.otp("a@example.com");
  await api.verify("a@example.com", "123456");
  await api.recover("a@example.com");
  await api.setPassword("new-password");
  assert.match(calls[0].url, /grant_type=password/);
  assert.equal(JSON.parse(calls[1].opts.body).create_user, false);
  assert.equal(JSON.parse(calls[2].opts.body).type, "email");
  assert.match(decodeURIComponent(calls[3].url), /recovery=1/);
  assert.equal(calls[4].opts.method, "PUT");
  assert.equal(calls[4].opts.headers.Authorization, "Bearer test-access");
});
test("Concurrent expired-token requests refresh once", async () => {
  values.clear();
  let refreshes = 0;
  const api = new Api(config);
  api.save({
    access_token: "old",
    refresh_token: "refresh",
    expires_at: 1,
    user: { id: "u" },
  });
  globalThis.fetch = async (url) => {
    if (url.includes("grant_type=refresh_token")) {
      refreshes++;
      await new Promise((r) => setTimeout(r, 10));
      return Response.json({
        access_token: "new",
        refresh_token: "new-refresh",
        expires_in: 3600,
        user: { id: "u" },
      });
    }
    return Response.json({ data: [], revision: 1 });
  };
  await Promise.all([api.rpc("get_budget"), api.rpc("budget_members")]);
  assert.equal(refreshes, 1);
  assert.equal(api.session.access_token, "new");
});
test("Auth errors translated, signup without session not treated as authenticated", async () => {
  values.clear();
  const api = new Api(config);
  globalThis.fetch = async () => Response.json({ id: "new-user" });
  await api.signup("a@example.com", "password", "Имя");
  assert.equal(api.session, null);
  globalThis.fetch = async () =>
    Response.json({ msg: "Invalid login credentials" }, { status: 400 });
  await assert.rejects(
    () => api.password("a@example.com", "wrong"),
    /Неверный e-mail или пароль/,
  );
});
