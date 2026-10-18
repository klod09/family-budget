import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../public/domain.js";
function state() {
  const s = D.empty();
  s.accounts = [
    { id: "bank", name: "Карта", initial: 2000000, type: "card" },
    { id: "cash", name: "Наличные", initial: 0, type: "cash" },
  ];
  return s;
}
function loan(s) {
  const l = {
    id: "credit",
    name: "Автокредит",
    initial: 1200000,
    payment: 100000,
    firstDate: "2026-10-20",
    remindDays: 3,
    ownerId: "common",
    schedule: D.makeSchedule(1200000, 100000, "2026-10-20", 12),
  };
  s.loans.push(l);
  return l;
}
test("Три платежа: остаток 900000, три расхода; отмена: 1000000", () => {
  const s = state(),
    l = loan(s);
  for (const p of l.schedule.slice(0, 3))
    D.togglePayment(s, l.id, p.id, "bank");
  assert.equal(D.loanRemaining(s, l), 900000);
  assert.equal(
    s.transactions.filter((t) => t.categoryId === "credits").length,
    3,
  );
  assert.equal(D.balance(s, s.accounts[0]), 1700000);
  D.togglePayment(s, l.id, l.schedule[1].id);
  assert.equal(D.loanRemaining(s, l), 1000000);
  assert.equal(s.transactions.length, 2);
  assert.equal(D.balance(s, s.accounts[0]), 1800000);
  D.validate(s);
});
test("Полное досрочное погашение после трёх оплат", () => {
  const s = state(),
    l = loan(s);
  for (const p of l.schedule.slice(0, 3))
    D.togglePayment(s, l.id, p.id, "bank");
  D.earlyPayment(s, l.id, 900000, "bank", "2027-01-05");
  assert.equal(D.loanRemaining(s, l), 0);
  assert.equal(D.upcomingLoan(s, l), undefined);
  assert.equal(s.transactions.length, 4);
  D.validate(s);
  D.removeTransaction(s, s.transactions.find((t) => t.early).id);
  assert.equal(D.loanRemaining(s, l), 900000);
  assert.equal(
    l.schedule.filter((p) => !s.transactions.some((t) => t.paymentId === p.id))
      .length,
    9,
  );
  D.validate(s);
});
test("Частичное досрочное: сумма графика равна остатку, последний меньше", () => {
  const s = state(),
    l = loan(s);
  D.earlyPayment(s, l.id, 250000, "bank", "2026-10-01");
  assert.equal(D.loanRemaining(s, l), 950000);
  assert.equal(l.schedule.length, 10);
  assert.equal(l.schedule.at(-1).amount, 50000);
  D.validate(s);
});
test("Копия JSON → удаление данных → восстановление", () => {
  let s = state();
  const l = loan(s);
  D.togglePayment(s, l.id, l.schedule[0].id, "bank");
  const text = D.backup(s),
    original = D.clone(s);
  s = D.empty();
  assert.equal(s.transactions.length, 0);
  s = D.restore(text);
  assert.deepEqual(s, original);
  assert.equal(D.loanRemaining(s, s.loans[0]), 1100000);
});
test("Изменение и удаление операции пересчитывают счёт и анализ", () => {
  const s = state();
  const t = D.transaction(s, {
    type: "expense",
    amount: 15000,
    accountId: "bank",
    categoryId: "food",
    date: "2026-10-09",
  });
  assert.equal(D.balance(s, s.accounts[0]), 1985000);
  assert.equal(D.totals(s, "2026-10").expense, 15000);
  D.transaction(s, { ...t, amount: 25000 });
  assert.equal(D.balance(s, s.accounts[0]), 1975000);
  assert.equal(D.totals(s, "2026-10").expense, 25000);
  D.removeTransaction(s, t.id);
  assert.equal(D.balance(s, s.accounts[0]), 2000000);
  assert.equal(D.totals(s, "2026-10").expense, 0);
});
test("Переводы не считаются доходом или расходом", () => {
  const s = state();
  D.transaction(s, {
    type: "transfer",
    amount: 20000,
    accountId: "bank",
    toAccountId: "cash",
    date: "2026-10-09",
  });
  assert.equal(D.balance(s, s.accounts[0]), 1980000);
  assert.equal(D.balance(s, s.accounts[1]), 20000);
  assert.deepEqual(D.totals(s, "2026-10"), {
    income: 0,
    expense: 0,
    difference: 0,
  });
});
test("Конфликт записи выявляется, независимые офлайн изменения объединяются", () => {
  const base = state(),
    a = D.clone(base),
    b = D.clone(base);
  D.transaction(a, {
    id: "a",
    type: "expense",
    amount: 100,
    accountId: "bank",
    categoryId: "food",
    date: "2026-10-09",
  });
  D.transaction(b, {
    id: "b",
    type: "income",
    amount: 200,
    accountId: "bank",
    categoryId: "salary",
    date: "2026-10-09",
  });
  const merged = D.applyOps(D.applyOps(base, D.diff(base, a)), D.diff(base, b));
  assert.equal(merged.transactions.length, 2);
  const changed = D.clone(base);
  changed.accounts[0].name = "Моя карта";
  const competing = D.clone(base);
  competing.accounts[0].name = "Другая карта";
  assert.throws(() => D.applyOps(changed, D.diff(base, competing)), /CONFLICT/);
});
test("Регулярная оплата одного периода не дублируется", () => {
  const s = state(),
    r = {
      id: "r",
      name: "Интернет",
      amount: 7000,
      categoryId: "home",
      nextDate: "2026-10-25",
      remindDays: 3,
    };
  s.recurring = [r];
  const initial = D.clone(r);
  D.payRecurring(s, r, "bank");
  D.payRecurring(s, initial, "bank");
  assert.equal(s.transactions.length, 1);
  assert.equal(r.nextDate, "2026-11-25");
});
test("Даты конца месяца, последний платёж и нестандартное начало месяца", () => {
  assert.equal(D.monthDate("2026-01-31", 1), "2026-02-28");
  assert.equal(
    D.makeSchedule(250000, 100000, "2026-01-31", 3).at(-1).amount,
    50000,
  );
  assert.throws(
    () => D.makeSchedule(250000, 100000, "2026-01-31", 4),
    /нужно 3/,
  );
  const s = state();
  s.settings[0].startDay = 15;
  D.transaction(s, {
    type: "income",
    amount: 1,
    accountId: "bank",
    categoryId: "salary",
    date: "2026-11-14",
  });
  assert.equal(D.totals(s, "2026-10").income, 1);
  assert.equal(D.totals(s, "2026-11").income, 0);
});
test("CSV безопасно экранирует формулы и кавычки", () => {
  const s = state();
  D.transaction(s, {
    type: "expense",
    amount: 1,
    accountId: "bank",
    categoryId: "food",
    date: "2026-10-09",
    comment: '=SUM("A1")',
  });
  assert.match(D.csv(s), /"'=SUM\(""A1""\)"/);
});
test("Импорт отклоняет отсутствующий счёт и повторную оплату", () => {
  const s = state(),
    l = loan(s);
  D.togglePayment(s, l.id, l.schedule[0].id, "bank");
  const bad = D.clone(s);
  bad.accounts = [];
  assert.throws(() => D.restore(D.backup(bad)));
  const duplicate = D.clone(s);
  duplicate.transactions.push({ ...duplicate.transactions[0], id: "another" });
  assert.throws(() => D.validate(duplicate));
});
test("Ошибки дат и неподдерживаемые поля копии отклоняются до синхронизации", () => {
  assert.equal(D.validDate("2026-02-30"), false);
  assert.equal(D.validDate("2028-02-29"), true);
  const s = state();
  assert.throws(() =>
    D.transaction(s, {
      type: "expense",
      amount: 1,
      accountId: "bank",
      categoryId: "food",
      date: "2026-02-30",
    }),
  );
  const bad = { ...s, unexpected: "field" };
  assert.throws(() => D.restore(D.backup(bad)));
});
