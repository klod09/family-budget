export const clone = (x) => structuredClone(x);
export const id = () => crypto.randomUUID();
export const today = () => new Date().toLocaleDateString("en-CA");
export function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function empty() {
  return {
    version: 1,
    accounts: [],
    transactions: [],
    loans: [],
    recurring: [],
    categories: [
      { id: "food", name: "Продукты", type: "expense", icon: "🛒" },
      { id: "credits", name: "Кредиты", type: "expense", icon: "▤" },
      { id: "home", name: "Коммунальные", type: "expense", icon: "⌂" },
      { id: "transport", name: "Транспорт", type: "expense", icon: "🚗" },
      { id: "shopping", name: "Покупки", type: "expense", icon: "🛍" },
      { id: "cafe", name: "Кафе", type: "expense", icon: "☕" },
      { id: "other", name: "Прочее", type: "expense", icon: "•" },
      { id: "salary", name: "Зарплата", type: "income", icon: "↗" },
      { id: "extra", name: "Дополнительный доход", type: "income", icon: "+" },
    ],
    limits: [],
    settings: [
      {
        id: "main",
        currency: "KZT",
        startDay: 1,
        theme: "light",
        remindDays: 3,
      },
    ],
  };
}
export function validDate(v) {
  return (
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(new Date(v + "T12:00:00").getTime()) &&
    isoDate(new Date(v + "T12:00:00")) === v
  );
}
export const money = (n) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(n) + " ₸";
export function amount(v) {
  const n = Number(String(v).replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 1e12)
    throw Error("Введите сумму больше нуля.");
  return Math.round(n * 100) / 100;
}
export function monthDate(base, offset) {
  const [y, m, d] = base.split("-").map(Number),
    date = new Date(y, m - 1 + offset, 1),
    last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(d, last));
  return isoDate(date);
}
export function period(month, startDay = 1) {
  const start = monthDate(month + "-" + String(startDay).padStart(2, "0"), 0);
  return { start, end: monthDate(start, 1) };
}
export function monthTx(s, month) {
  const p = period(month, s.settings[0].startDay);
  return s.transactions.filter((t) => t.date >= p.start && t.date < p.end);
}
export function totals(s, month) {
  const ts = monthTx(s, month),
    income = ts
      .filter((t) => t.type === "income")
      .reduce((a, t) => a + t.amount, 0),
    expense = ts
      .filter((t) => t.type === "expense")
      .reduce((a, t) => a + t.amount, 0);
  return { income, expense, difference: income - expense };
}
export function balance(s, account) {
  return (
    Math.round(
      (account.initial +
        s.transactions.reduce(
          (n, t) =>
            n +
            (t.accountId === account.id
              ? t.type === "income"
                ? t.amount
                : -t.amount
              : 0) +
            (t.type === "transfer" && t.toAccountId === account.id
              ? t.amount
              : 0),
          0,
        )) *
        100,
    ) / 100
  );
}
export function loanPaid(s, l) {
  return s.transactions
    .filter((t) => t.loanId === l.id)
    .reduce((n, t) => n + t.amount, 0);
}
export function loanRemaining(s, l) {
  return Math.max(0, Math.round((l.initial - loanPaid(s, l)) * 100) / 100);
}
export function makeSchedule(initial, payment, date, count) {
  initial = amount(initial);
  payment = amount(payment);
  const needed = Math.ceil(initial / payment);
  if (needed > 600) throw Error("График ограничен 600 платежами.");
  if (!validDate(date)) throw Error("Укажите корректную дату.");
  if (count && Number(count) !== needed)
    throw Error(
      `Для этой суммы нужно ${needed} платежей. Измените количество или сумму платежа.`,
    );
  return Array.from({ length: needed }, (_, i) => ({
    id: id(),
    date: monthDate(date, i),
    amount: Math.min(payment, Math.round((initial - i * payment) * 100) / 100),
  }));
}
export function upcomingLoan(s, l) {
  return l.schedule.find(
    (p) =>
      !s.transactions.some((t) => t.loanId === l.id && t.paymentId === p.id),
  );
}
export function rebalanceLoan(s, l) {
  let remaining = loanRemaining(s, l);
  l.schedule = l.schedule
    .filter(
      (p) =>
        s.transactions.some((t) => t.loanId === l.id && t.paymentId === p.id) ||
        remaining > 0,
    )
    .map((p) => {
      if (s.transactions.some((t) => t.loanId === l.id && t.paymentId === p.id))
        return p;
      const n = Math.min(p.amount, remaining);
      remaining = Math.round((remaining - n) * 100) / 100;
      return { ...p, amount: n };
    })
    .filter((p) => p.amount > 0);
  if (remaining > 0) {
    let last = l.schedule.at(-1)?.date || l.firstDate;
    while (remaining > 0) {
      last = monthDate(last, 1);
      const n = Math.min(l.payment, remaining);
      l.schedule.push({ id: id(), date: last, amount: n });
      remaining = Math.round((remaining - n) * 100) / 100;
    }
  }
}
export function transaction(s, t) {
  if (!s.accounts.some((a) => a.id === t.accountId))
    throw Error("Выберите счёт.");
  if (!validDate(t.date)) throw Error("Укажите дату.");
  if (t.type === "transfer") {
    if (t.accountId === t.toAccountId)
      throw Error("Выберите другой счёт для перевода.");
    if (!s.accounts.some((a) => a.id === t.toAccountId))
      throw Error("Выберите счёт получателя.");
  } else if (
    !s.categories.some((c) => c.id === t.categoryId && c.type === t.type)
  )
    throw Error("Выберите категорию.");
  const v = {
    ...t,
    amount: amount(t.amount),
    id: t.id || id(),
    createdAt: t.createdAt || new Date().toISOString(),
  };
  const index = s.transactions.findIndex((x) => x.id === v.id);
  if (index >= 0) s.transactions[index] = v;
  else s.transactions.push(v);
  return v;
}
export function togglePayment(s, loanId, paymentId, accountId, date) {
  const l = s.loans.find((l) => l.id === loanId),
    p = l?.schedule.find((p) => p.id === paymentId);
  if (!p) throw Error("Платёж не найден.");
  const found = s.transactions.find(
    (t) => t.loanId === loanId && t.paymentId === paymentId,
  );
  if (found) {
    s.transactions = s.transactions.filter((t) => t.id !== found.id);
    rebalanceLoan(s, l);
    return "cancelled";
  }
  transaction(s, {
    id: "loan-" + loanId + "-" + paymentId,
    type: "expense",
    amount: p.amount,
    accountId,
    date: date || p.date,
    categoryId: "credits",
    comment: l.name,
    loanId,
    paymentId,
  });
  return "paid";
}
export function earlyPayment(s, loanId, sum, accountId, date) {
  const l = s.loans.find((l) => l.id === loanId),
    n = amount(sum);
  if (n > loanRemaining(s, l)) throw Error("Сумма больше остатка кредита.");
  transaction(s, {
    type: "expense",
    amount: n,
    accountId,
    date,
    categoryId: "credits",
    comment: "Досрочное погашение: " + l.name,
    loanId,
    early: true,
  });
  rebalanceLoan(s, l);
}
export function removeTransaction(s, txId) {
  const t = s.transactions.find((t) => t.id === txId);
  s.transactions = s.transactions.filter((t) => t.id !== txId);
  if (t?.loanId)
    rebalanceLoan(
      s,
      s.loans.find((l) => l.id === t.loanId),
    );
}
export function payRecurring(s, r, accountId, date) {
  const key = r.nextDate;
  if (
    s.transactions.some((t) => t.recurringId === r.id && t.occurrence === key)
  )
    return;
  transaction(s, {
    id: "recurring-" + r.id + "-" + key,
    type: r.type || "expense",
    amount: r.amount,
    accountId,
    date: date || key,
    categoryId: r.categoryId,
    comment: r.name,
    recurringId: r.id,
    occurrence: key,
  });
  r.nextDate = monthDate(key, 1);
}
export const collections = [
  "accounts",
  "transactions",
  "loans",
  "recurring",
  "categories",
  "limits",
  "settings",
];
export function diff(before, after) {
  const ops = [];
  for (const c of collections) {
    const a = new Map(before[c].map((x) => [x.id, x])),
      b = new Map(after[c].map((x) => [x.id, x]));
    for (const key of new Set([...a.keys(), ...b.keys()]))
      if (JSON.stringify(a.get(key)) !== JSON.stringify(b.get(key)))
        ops.push({
          collection: c,
          id: key,
          before: a.get(key) || null,
          after: b.get(key) || null,
        });
  }
  return ops;
}
export function applyOps(state, ops, force = false) {
  const out = clone(state);
  for (const op of ops) {
    const found = out[op.collection].find((x) => x.id === op.id) || null;
    if (!force && JSON.stringify(found) !== JSON.stringify(op.before))
      throw Error("CONFLICT");
    out[op.collection] = out[op.collection].filter((x) => x.id !== op.id);
    if (op.after) out[op.collection].push(clone(op.after));
  }
  return out;
}
export function validate(s) {
  if (s && Object.keys(s).some((k) => !["version", ...collections].includes(k)))
    throw Error("Некорректные поля копии.");
  if (s?.version !== 1) throw Error("Неподдерживаемый формат резервной копии.");
  for (const c of collections) {
    if (!Array.isArray(s[c])) throw Error("В копии отсутствует " + c);
    const ids = s[c].map((x) => x.id);
    if (
      ids.some(
        (x) => typeof x !== "string" || !/^[A-Za-z0-9_-]{1,160}$/.test(x),
      ) ||
      new Set(ids).size !== ids.length
    )
      throw Error("Некорректные или повторяющиеся записи.");
  }
  if (
    s.settings.length !== 1 ||
    s.settings[0].id !== "main" ||
    !Number.isInteger(s.settings[0].startDay) ||
    s.settings[0].startDay < 1 ||
    s.settings[0].startDay > 28
  )
    throw Error("Некорректные настройки.");
  if (!s.categories.some((c) => c.id === "credits" && c.type === "expense"))
    throw Error("В копии нет категории Кредиты.");
  for (const a of s.accounts)
    if (!Number.isFinite(a.initial) || typeof a.name !== "string")
      throw Error("Некорректный счёт.");
  for (const t of s.transactions) {
    if (!["income", "expense", "transfer"].includes(t.type))
      throw Error("Некорректная операция.");
    amount(t.amount);
    if (!s.accounts.some((a) => a.id === t.accountId) || !validDate(t.date))
      throw Error("Некорректный счёт или дата операции.");
    if (
      t.type === "transfer" &&
      (!s.accounts.some((a) => a.id === t.toAccountId) ||
        t.accountId === t.toAccountId)
    )
      throw Error("Некорректный перевод.");
    if (
      t.type !== "transfer" &&
      !s.categories.some((c) => c.id === t.categoryId && c.type === t.type)
    )
      throw Error("Не найдена категория операции.");
    if (t.loanId && !s.loans.some((l) => l.id === t.loanId))
      throw Error("Не найден кредит операции.");
  }
  for (const l of s.loans) {
    amount(l.initial);
    amount(l.payment);
    if (!Array.isArray(l.schedule) || loanPaid(s, l) > l.initial + 0.001)
      throw Error("Некорректный график кредита.");
    const ps = l.schedule.map((p) => p.id);
    if (new Set(ps).size !== ps.length) throw Error("Повторяющиеся платежи.");
    for (const p of l.schedule) {
      amount(p.amount);
      if (!validDate(p.date)) throw Error("Некорректная дата платежа.");
    }
    const unpaid = l.schedule
      .filter(
        (p) =>
          !s.transactions.some(
            (t) => t.loanId === l.id && t.paymentId === p.id,
          ),
      )
      .reduce((n, p) => n + p.amount, 0);
    if (Math.abs(unpaid - loanRemaining(s, l)) > 0.01)
      throw Error("График не совпадает с остатком кредита.");
  }
  for (const t of s.transactions.filter((t) => t.paymentId)) {
    const p = s.loans
      .find((l) => l.id === t.loanId)
      ?.schedule.find((p) => p.id === t.paymentId);
    if (!p || Math.abs(p.amount - t.amount) > 0.001)
      throw Error("Оплата не соответствует графику.");
  }
  for (const r of s.recurring) {
    amount(r.amount);
    if (
      !validDate(r.nextDate) ||
      !Number.isInteger(r.remindDays) ||
      r.remindDays < 0 ||
      r.remindDays > 30 ||
      !s.categories.some(
        (c) => c.id === r.categoryId && c.type === (r.type || "expense"),
      )
    )
      throw Error("Некорректный регулярный платёж.");
  }
  for (const l of s.limits) {
    amount(l.amount);
    if (
      !s.categories.some((c) => c.id === l.categoryId && c.type === "expense")
    )
      throw Error("Некорректный лимит.");
  }
  const paymentKeys = s.transactions
    .filter((t) => t.paymentId)
    .map((t) => t.loanId + "/" + t.paymentId);
  if (new Set(paymentKeys).size !== paymentKeys.length)
    throw Error("Повторная оплата кредита.");
  return s;
}
export function backup(s) {
  return JSON.stringify(
    { format: "family-budget", exportedAt: new Date().toISOString(), data: s },
    null,
    2,
  );
}
export function restore(text) {
  const v = JSON.parse(text);
  if (v.format !== "family-budget")
    throw Error("Это не резервная копия Семейного бюджета.");
  return validate(v.data);
}
export function csv(s) {
  const cell = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
  return (
    "\uFEFF" +
    [
      [
        "Дата",
        "Тип",
        "Сумма ₸",
        "Категория",
        "Счёт",
        "Счёт получателя",
        "Комментарий",
      ],
      ...s.transactions.map((t) => [
        t.date,
        t.type === "expense"
          ? "Расход"
          : t.type === "income"
            ? "Доход"
            : "Перевод",
        t.amount,
        s.categories.find((c) => c.id === t.categoryId)?.name,
        s.accounts.find((a) => a.id === t.accountId)?.name,
        s.accounts.find((a) => a.id === t.toAccountId)?.name,
        (String(t.comment || "").match(/^[=+@-]/) ? "'" : "") +
          (t.comment || ""),
      ]),
    ]
      .map((r) => r.map(cell).join(";"))
      .join("\r\n")
  );
}
