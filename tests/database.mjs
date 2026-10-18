// npm install --no-save @electric-sql/pglite; node tests/database.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import * as D from "../public/domain.js";
const { PGlite } = await import(
  process.env.PGLITE_PATH
    ? pathToFileURL(process.env.PGLITE_PATH).href
    : "@electric-sql/pglite"
);
const db = new PGlite();
await db.exec(
  `create schema auth;create role anon;create role authenticated;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('email',current_setting('request.jwt.claim.email',true))$$;grant usage on schema auth to authenticated,anon;grant execute on function auth.uid(),auth.jwt() to authenticated,anon;`,
);
let schema = await readFile(
  new URL("../supabase/schema.sql", import.meta.url),
  "utf8",
);
schema = schema
  .replace(
    "create extension if not exists pgcrypto with schema extensions;",
    "",
  )
  .replace("alter publication supabase_realtime add table public.budgets;", "");
await db.exec(schema);
const uid = "11111111-1111-4111-8111-111111111111",
  wife = "22222222-2222-4222-8222-222222222222",
  stranger = "33333333-3333-4333-8333-333333333333";
await db.query(
  `insert into auth.users values($1,'one@example.com','{"name":"Первый"}'),($2,'two@example.com','{"name":"Второй"}'),($3,'other@example.com','{}')`,
  [uid, wife, stranger],
);
async function session(user, email) {
  await db.query(
    "select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.email',$2,false)",
    [user, email],
  );
}
async function rpc(name, args = []) {
  const r = await db.query(
    `select public.${name}(${args.map((_, i) => "$" + (i + 1)).join(",")}) as result`,
    args,
  );
  return r.rows[0].result;
}
await session(uid, "one@example.com");
await db.exec("set role authenticated");
const bid = await rpc("create_budget", ["Тест", JSON.stringify(D.empty())]);
const inv = await rpc("create_invitation", ["two@example.com"]);
await session(stranger, "other@example.com");
assert.equal(await rpc("my_budget"), null);
assert.deepEqual(await rpc("my_invitations"), []);
await assert.rejects(() => rpc("accept_invitation", [inv]));
await assert.rejects(() => rpc("get_budget"));
await assert.rejects(() => db.query("select * from budget_memberships"));
await session(wife, "two@example.com");
assert.equal((await rpc("my_invitations")).length, 1);
await rpc("accept_invitation", [inv]);
assert.equal((await rpc("my_budget")).id, bid);
assert.equal((await rpc("budget_members")).members.length, 2);
await session(uid,"one@example.com");await assert.rejects(()=>rpc("create_invitation",["other@example.com"]),/два участника/);
await session(uid, "one@example.com");
const base = (await rpc("get_budget")).data,
  next = D.clone(base);
next.accounts = [{ id: "bank", name: "Карта", initial: 2000000, type: "card" }];
const op = D.id(),
  ops = D.diff(base, next);
await rpc("apply_changes", [op, JSON.stringify(ops)]);
await rpc("apply_changes", [op, JSON.stringify(ops)]);
assert.equal((await rpc("get_budget")).revision, 1);
await session(wife, "two@example.com");
let state = (await rpc("get_budget")).data;
assert.equal(state.accounts[0].name, "Карта");
const changed = D.clone(state);
D.transaction(changed, {
  type: "expense",
  amount: 500,
  accountId: "bank",
  categoryId: "food",
  date: "2026-10-09",
});
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, changed))]);
await session(uid, "one@example.com");
assert.equal((await rpc("get_budget")).data.transactions.length, 1);
state = (await rpc("get_budget")).data;
let candidate = D.clone(state);
candidate.loans.push({
  id: "l",
  name: "Кредит",
  initial: 1200000,
  payment: 100000,
  firstDate: "2026-10-20",
  ownerId: "common",
  remindDays: 3,
  schedule: D.makeSchedule(1200000, 100000, "2026-10-20", 12),
});
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, candidate))]);
state = (await rpc("get_budget")).data;
candidate = D.clone(state);
for (const p of candidate.loans[0].schedule.slice(0, 3))
  D.togglePayment(candidate, "l", p.id, "bank");
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, candidate))]);
state = (await rpc("get_budget")).data;
assert.equal(D.loanRemaining(state, state.loans[0]), 900000);
assert.equal(
  state.transactions.filter((t) => t.categoryId === "credits").length,
  3,
);
candidate = D.clone(state);
D.togglePayment(candidate, "l", candidate.loans[0].schedule[1].id);
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, candidate))]);
state = (await rpc("get_budget")).data;
assert.equal(D.loanRemaining(state, state.loans[0]), 1000000);
const conflict = D.clone(state);
conflict.accounts[0].name = "Изменён";
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, conflict))]);
await assert.rejects(
  () => rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, conflict))]),
  /CONFLICT/,
);
state = (await rpc("get_budget")).data;
candidate = D.clone(state);
D.earlyPayment(candidate, "l", 1000000, "bank", "2027-01-05");
await rpc("apply_changes", [D.id(), JSON.stringify(D.diff(state, candidate))]);
state = (await rpc("get_budget")).data;
assert.equal(D.loanRemaining(state, state.loans[0]), 0);
await db.exec("reset role");
const saved = state;
await db.query("update budgets set data=$1 where id=$2", [
  JSON.stringify(D.empty()),
  bid,
]);
await db.query("update budgets set data=$1 where id=$2", [
  JSON.stringify(D.restore(D.backup(saved))),
  bid,
]);
await session(wife, "two@example.com");
await db.exec("set role authenticated");
assert.equal(
  (await rpc("get_budget")).data.transactions.length,
  saved.transactions.length,
);
await session(stranger, "other@example.com");
const strangerRows = await db.query("select id from budgets");
assert.equal(strangerRows.rows.length, 0);
await session(wife, "two@example.com");
await rpc("delete_my_account");
await session(uid, "one@example.com");
assert.equal((await rpc("budget_members")).members.length, 1);
await rpc("delete_my_account");
await db.exec("reset role");
assert.equal((await db.query("select * from budgets")).rows.length, 0);
console.log(
  "PASS: SQL schema; membership invitation acceptance; two users sharing; third-user isolation; idempotent retry; conflict; three loan payments/cancellation/early closure; backup restoration; account deletion. Supabase Auth/email/Realtime not tested by this harness.",
);
await db.close();
