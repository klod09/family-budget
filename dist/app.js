import * as D from "./domain.js";
import { Api } from "./api.js";
import { SyncStore } from "./storage.js";
const app = document.querySelector("#app"),
  modal = document.querySelector("#modal"),
  api = new Api(window.BUDGET_CONFIG);
let invitations = [],
  scheduleDraft = null;
let store,
  s,
  page = "home",
  month = D.isoDate().slice(0, 7),
  user = null,
  members = [],
  household = null,
  archive = false,
  search = "",
  filterAccount = "",
  authMode = "password",
  otpEmail = "",
  otpType = "email",
  timer,
  ws,
  heartbeat,
  refreshTimer,
  toastTimer,
  formBusy = false;
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const reminderDate = (v, n) => {
  const d = new Date(v + "T12:00:00");
  d.setDate(d.getDate() - Number(n));
  return D.isoDate(d);
};
const date = (v) =>
  new Date(v + "T12:00:00").toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const cat = (id) => s.categories.find((c) => c.id === id),
  account = (id) => s.accounts.find((a) => a.id === id);
const b = (action, text, cls = "secondary", extra = "") =>
  `<button type="button" class="${cls}" data-action="${action}" ${extra}>${text}</button>`;
const field = (label, name, value = "", type = "text", extra = "") =>
  `<label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${extra}>`;
const select = (label, name, options, value) =>
  `<label for="f-${name}">${label}</label><select id="f-${name}" name="${name}">${options.map(([id, text]) => `<option value="${esc(id)}" ${id === value ? "selected" : ""}>${esc(text)}</option>`).join("")}</select>`;
const accountOptions = () => s.accounts.map((a) => [a.id, a.name]);
const empty = (text, action, label) =>
  `<div class="empty"><div class="icon">＋</div><p>${text}</p>${action ? b(action, label, "text-button") : ""}</div>`;
const ownerName = (l) =>
  members.find((m) => m.user_id === l.ownerId)?.name ||
  (l.ownerId === "common" ? "Общий" : "Участник");
const status = () =>
  !api.configured
    ? "Локальный режим"
    : store?.conflict
      ? "Нужен выбор версии"
      : !navigator.onLine
        ? "Без сети"
        : store?.busy
          ? "Синхронизация…"
          : store?.error
            ? "Ошибка синхронизации"
            : store?.record.queue.length
              ? "Ожидают отправки: " + store.record.queue.length
              : "Синхронизировано";
function toast(text) {
  document.querySelector("#toast").textContent = text;
  document.querySelector("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => document.querySelector("#toast").classList.remove("visible"),
    4500,
  );
}
function dialog(title, html) {
  modal.innerHTML = `<section class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="dialog-head"><h2>${title}</h2>${b("close", "×", "", 'aria-label="Закрыть"')}</div>${html}</section>`;
  setTimeout(() => modal.querySelector("input,button")?.focus(), 0);
}
function form(title, html, submit, values = {}) {
  dialog(
    title,
    `<form id="editor">${html}<div id="form-error" role="alert"></div><button class="primary" type="submit">${submit}</button></form>`,
  );
  modal.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    if (formBusy) return;
    formBusy = true;
    const button = e.currentTarget.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await values.save(Object.fromEntries(new FormData(e.currentTarget)));
      modal.innerHTML = "";
      render();
    } catch (err) {
      modal.querySelector("#form-error").innerHTML =
        `<div class="notice error">${esc(err.message)}</div>`;
    } finally {
      formBusy = false;
      button.disabled = false;
    }
  };
}
async function commit(fn) {
  if (store.conflict)
    throw Error("Сначала разрешите конфликт в настройках синхронизации.");
  const next = D.clone(s);
  fn(next);
  D.validate(next);
  await store.enqueue(D.diff(s, next));
  s = store.state;
  render();
}
function txRow(t) {
  return `<button class="row" data-action="tx-detail" data-id="${esc(t.id)}"><div class="row-main"><div class="icon">${t.type === "transfer" ? "⇄" : esc(cat(t.categoryId)?.icon || "•")}</div><div><strong>${esc(t.type === "transfer" ? "Перевод" : cat(t.categoryId)?.name || "Операция")}</strong><div class="muted">${esc(account(t.accountId)?.name || "")} ${t.type === "transfer" ? "→ " + esc(account(t.toAccountId)?.name || "") : ""}<br>${date(t.date)}</div></div></div><strong class="right ${t.type === "income" ? "positive" : t.type === "expense" ? "negative" : ""}">${t.type === "income" ? "+" : t.type === "expense" ? "−" : ""}${D.money(t.amount)}</strong></button>`;
}
function heading(title, extra = "") {
  return `<div class="header"><div><h1>${title}</h1><div class="status ${!navigator.onLine ? "offline" : ""}">${esc(status())}</div></div><div class="top-actions">${extra}</div></div>`;
}
function monthPicker() {
  return `<input aria-label="Месяц" id="month" type="month" value="${month}" style="max-width:175px">`;
}
function nav() {
  return `<nav class="nav" aria-label="Основная навигация">${[
    ["home", "⌂", "Главная"],
    ["journal", "▤", "Журнал"],
    ["add", "+", ""],
    ["analysis", "▥", "Анализ"],
    ["settings", "•••", "Ещё"],
  ]
    .map(
      ([p, i, label]) =>
        `<button data-action="${p === "add" ? "new-tx" : "page"}" data-page="${p}" class="${p === "add" ? "add" : page === p ? "active" : ""}" aria-label="${label || "Добавить операцию"}">${p === "add" ? "+" : `<span>${i}</span>${label}`}</button>`,
    )
    .join("")}</nav>`;
}
function duePayments() {
  const list = s.recurring.map((r) => ({
    id: r.id,
    kind: "recurring",
    name: r.name,
    date: r.nextDate,
    amount: r.amount,
    remindDays: r.remindDays,
  }));
  for (const l of s.loans) {
    const p = D.upcomingLoan(s, l);
    if (p)
      list.push({
        id: l.id,
        kind: "loan",
        name: l.name,
        date: p.date,
        amount: p.amount,
        owner: ownerName(l),
        remindDays: l.remindDays,
      });
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}
function home() {
  const t = D.totals(s, month),
    all = s.accounts.reduce((n, a) => n + D.balance(s, a), 0),
    recent = [...s.transactions]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5);
  return (
    heading("Главная", monthPicker()) +
    `<div class="card hero"><div class="muted">Всего на счетах</div><div class="big">${D.money(all)}</div></div><div class="grid"><div class="card"><div class="muted">Доходы за месяц</div><div class="value positive">${D.money(t.income)}</div></div><div class="card"><div class="muted">Расходы за месяц</div><div class="value negative">${D.money(t.expense)}</div></div></div><div class="card difference" style="margin-top:14px"><span>Разница за месяц</span><strong class="${t.difference >= 0 ? "positive" : "negative"}">${t.difference > 0 ? "+" : ""}${D.money(t.difference)}</strong></div><div class="split"><div><div class="section-head"><h2>Последние записи</h2>${b("page", "Все", "text-button", 'data-page="journal"')}</div><div class="card">${recent.map(txRow).join("") || empty("Пока нет операций.", "new-tx", "Добавить первую запись")}</div>${b("new-tx", "＋ Новая операция", "primary")}</div><div><div class="section-head"><h2>Ближайшие платежи</h2>${b("page", "Все", "text-button", 'data-page="recurring"')}</div><div class="card">${
      duePayments()
        .slice(0, 4)
        .map(
          (p) =>
            `<button class="row" data-action="${p.kind === "loan" ? "loan-detail" : "recurring-edit"}" data-id="${p.id}"><div class="row-main"><div class="icon">${p.kind === "loan" ? "▤" : "◷"}</div><div><strong>${esc(p.name)}</strong><div class="muted">${date(p.date)}</div>${p.owner ? `<span class="pill">${esc(p.owner)}</span>` : ""}</div></div><strong class="right">${D.money(p.amount)}</strong></button>`,
        )
        .join("") ||
      empty("Предстоящих платежей нет.", "new-recurring", "Добавить платёж")
    }</div></div></div>`
  );
}

function journal() {
  let tx = D.monthTx(s, month)
    .filter(
      (t) =>
        (!filterAccount ||
          t.accountId === filterAccount ||
          t.toAccountId === filterAccount) &&
        (!search ||
          [
            cat(t.categoryId)?.name,
            t.comment,
            account(t.accountId)?.name,
            String(t.amount),
          ]
            .join(" ")
            .toLowerCase()
            .includes(search.toLowerCase())),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    );
  const groups = Object.groupBy(tx, (t) => t.date);
  return (
    heading("Журнал", monthPicker()) +
    `<input id="search" placeholder="Поиск операций" aria-label="Поиск" value="${esc(search)}"><div class="filters"><select id="filter-account" aria-label="Фильтр по счёту"><option value="">Все счета</option>${s.accounts.map((a) => `<option value="${a.id}" ${filterAccount === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>${b("new-tx", "＋ Добавить", "text-button")}</div>${
      Object.entries(groups)
        .map(([day, ts]) => {
          const expense = ts
              .filter((t) => t.type === "expense")
              .reduce((n, t) => n + t.amount, 0),
            income = ts
              .filter((t) => t.type === "income")
              .reduce((n, t) => n + t.amount, 0);
          return `<div class="section-head"><h2>${date(day)}</h2><span class="small"><span class="negative">−${D.money(expense)}</span> / <span class="positive">+${D.money(income)}</span></span></div><div class="card">${ts.map(txRow).join("")}</div>`;
        })
        .join("") ||
      empty("Нет операций за этот период.", "new-tx", "Добавить запись")
    }`
  );
}
function analysis() {
  const ts = D.monthTx(s, month),
    t = D.totals(s, month),
    p = D.period(month, s.settings[0].startDay),
    prevMonth = D.monthDate(month + "-01", -1).slice(0, 7),
    prev = D.totals(s, prevMonth),
    dayCount = Math.round(
      (new Date(p.end + "T12:00:00") - new Date(p.start + "T12:00:00")) /
        86400000,
    ),
    daily = Array.from({ length: dayCount }, (_, i) => {
      const dt = new Date(p.start + "T12:00:00");
      dt.setDate(dt.getDate() + i);
      return {
        date: D.isoDate(dt),
        sum: ts
          .filter((t) => t.type === "expense" && t.date === D.isoDate(dt))
          .reduce((n, t) => n + t.amount, 0),
      };
    }),
    max = Math.max(1, ...daily.map((d) => d.sum)),
    categories = s.categories
      .filter((c) => c.type === "expense")
      .map((c) => ({
        ...c,
        sum: ts
          .filter((t) => t.type === "expense" && t.categoryId === c.id)
          .reduce((n, t) => n + t.amount, 0),
      }))
      .filter((c) => c.sum > 0)
      .sort((a, b) => b.sum - a.sum);
  return (
    heading("Анализ", monthPicker()) +
    `<div class="grid"><div class="card"><div class="muted">Поступило</div><div class="value positive">${D.money(t.income)}</div></div><div class="card"><div class="muted">Потрачено</div><div class="value negative">${D.money(t.expense)}</div></div></div><div class="card difference" style="margin-top:14px"><span>Разница за месяц</span><strong>${D.money(t.difference)}</strong></div><div class="split"><div><div class="card"><h3>Расходы по дням</h3><div class="muted">${date(p.start)} — ${date(D.isoDate(new Date(new Date(p.end + "T12:00:00").getTime() - 86400000)))}</div><div class="chart" role="img" aria-label="График расходов по дням">${daily.map((d) => `<div class="day" title="${date(d.date)}: ${D.money(d.sum)}" style="height:${Math.max(d.sum ? 3 : 0, (d.sum / max) * 100)}%"></div>`).join("")}</div><div class="chart-labels"><span>${Number(p.start.slice(-2))}</span><span>Максимум ${D.money(max === 1 ? 0 : max)}</span><span>${Number(daily.at(-1).date.slice(-2))}</span></div>${!t.expense ? '<div class="muted" style="margin-top:14px">Пока нет расходов для графика.</div>' : ""}<details style="margin-top:14px"><summary>Расходы по датам</summary>${daily
      .filter((d) => d.sum)
      .map(
        (d) =>
          `<div class="row"><span>${date(d.date)}</span><strong>${D.money(d.sum)}</strong></div>`,
      )
      .join(
        "",
      )}</details></div><div class="card"><h3>Сравнение с прошлым месяцем</h3><div class="comparison"><div><div class="muted">Предыдущий</div><p class="positive">+${D.money(prev.income)}</p><p class="negative">−${D.money(prev.expense)}</p></div><div><div class="muted">Выбранный</div><p class="positive">+${D.money(t.income)}</p><p class="negative">−${D.money(t.expense)}</p></div></div><div class="notice">Изменение расходов: ${D.money(t.expense - prev.expense)}</div></div></div><div><div class="card"><h3>Расходы по категориям</h3>${categories.map((c) => `<div style="margin:18px 0"><div class="section-head"><span>${esc(c.icon)} ${esc(c.name)}</span><strong>${D.money(c.sum)}</strong></div><div class="bar"><i style="width:${(c.sum / t.expense) * 100}%"></i></div><div class="muted">${Math.round((c.sum / t.expense) * 100)}% расходов</div></div>`).join("") || empty("Расходов пока нет.")}</div><div class="card"><div class="section-head"><h3>Лимиты</h3>${b("new-limit", "＋", "text-button", 'aria-label="Добавить лимит"')}</div>${
      s.limits
        .map((l) => {
          const n = ts
            .filter(
              (t) => t.type === "expense" && t.categoryId === l.categoryId,
            )
            .reduce((n, t) => n + t.amount, 0);
          return `<button class="row" data-action="limit-edit" data-id="${l.id}" style="display:block"><div class="section-head"><strong>${esc(cat(l.categoryId)?.name)}</strong><span class="small">${D.money(n)} / ${D.money(l.amount)}</span></div><div class="bar ${n > l.amount ? "over" : "good"}"><i style="width:${Math.min(100, (n / l.amount) * 100)}%"></i></div><div class="bar-caption"><span class="${n > l.amount ? "negative" : ""}">${n > l.amount ? "Превышение " + D.money(n - l.amount) : "Осталось " + D.money(l.amount - n)}</span><span>${Math.round((n / l.amount) * 100)}%</span></div></button>`;
        })
        .join("") ||
      empty("Лимиты не установлены.", "new-limit", "Установить лимит")
    }</div></div></div>`
  );
}
function accountsPage() {
  return (
    heading("Счета") +
    `<div class="card hero"><div class="muted">Общий остаток</div><div class="big">${D.money(s.accounts.reduce((n, a) => n + D.balance(s, a), 0))}</div></div><div class="card">${s.accounts.map((a) => `<button class="row" data-action="account-edit" data-id="${a.id}"><div class="row-main"><span class="icon">${a.type === "cash" ? "▣" : "▱"}</span><div><strong>${esc(a.name)}</strong><div class="muted">${a.type === "cash" ? "Наличные" : "Карта"}</div></div></div><strong>${D.money(D.balance(s, a))}</strong></button>`).join("") || empty("Добавьте первый счёт.", "new-account", "Добавить счёт")}</div><div class="inline">${b("new-account", "＋ Добавить счёт")}${b("transfer", "⇄ Перевести")}</div>`
  );
}
function loanCard(l) {
  const remaining = D.loanRemaining(s, l),
    paid = D.loanPaid(s, l),
    unpaid = l.schedule.filter(
      (p) =>
        !s.transactions.some((t) => t.loanId === l.id && t.paymentId === p.id),
    );
  return `<button class="card" style="width:100%;text-align:left" data-action="loan-detail" data-id="${l.id}"><div class="section-head"><strong>${esc(l.name)}</strong><span class="pill ${!remaining ? "green" : ""}">${!remaining ? "Погашен" : l.type === "installment" ? "Рассрочка" : "Кредит"}</span></div><div class="value" style="margin-top:12px">${D.money(remaining)}</div><div class="bar good"><i style="width:${Math.round((paid / l.initial) * 100)}%"></i></div><div class="bar-caption"><span>Выплачено ${Math.round((paid / l.initial) * 100)}%</span><span>Осталось ${unpaid.length} платежей</span></div><div class="row small"><span class="muted">${remaining ? "Последний платёж по графику" : "Дата погашения"}</span><span>${date(
    remaining
      ? l.schedule.at(-1)?.date || l.firstDate
      : s.transactions
          .filter((t) => t.loanId === l.id)
          .map((t) => t.date)
          .sort()
          .at(-1) || l.firstDate,
  )}</span></div></button>`;
}
function loansPage() {
  const active = s.loans.filter((l) => D.loanRemaining(s, l) > 0),
    shown = archive ? s.loans.filter((l) => !D.loanRemaining(s, l)) : active,
    groups = Object.groupBy(shown, (l) => l.ownerId || "common");
  return (
    heading(
      archive ? "Архив кредитов" : "Кредиты и рассрочки",
      b("toggle-archive", archive ? "Активные" : "Архив", "text-button"),
    ) +
    (!archive
      ? `<div class="card hero"><div class="grid"><div><div class="muted">Осталось выплатить</div><div class="value">${D.money(active.reduce((n, l) => n + D.loanRemaining(s, l), 0))}</div></div><div><div class="muted">Платежи в месяц</div><div class="value">${D.money(active.reduce((n, l) => n + (D.upcomingLoan(s, l)?.amount || 0), 0))}</div></div></div></div>`
      : "") +
    Object.entries(groups)
      .map(
        ([owner, list]) =>
          `<div class="row" style="margin-bottom:10px"><div class="row-main"><span class="icon avatar">${esc(ownerName(list[0]).slice(0, 1))}</span><strong>${esc(ownerName(list[0]))}</strong></div><div class="right"><div class="muted">Осталось</div><strong>${D.money(list.reduce((n, l) => n + D.loanRemaining(s, l), 0))}</strong></div></div>${list.map(loanCard).join("")}`,
      )
      .join("") +
    (shown.length
      ? ""
      : empty(
          archive
            ? "Погашенных кредитов пока нет."
            : "Кредитов и рассрочек пока нет.",
          "new-loan",
          "Добавить",
        )) +
    (!archive
      ? b("new-loan", "＋ Добавить кредит или рассрочку", "primary")
      : "")
  );
}
function recurringPage() {
  return (
    heading("Регулярные платежи") +
    `<div class="notice">Напоминания приходят за выбранное количество дней. Расход учитывается после подтверждения оплаты.</div>${s.recurring.map((r) => `<div class="card"><button class="row" data-action="recurring-edit" data-id="${r.id}"><div><strong>${esc(r.name)}</strong><div class="muted">${date(r.nextDate)} · ежемесячно</div><div class="muted">Напоминание за ${r.remindDays} дн.</div></div><strong>${D.money(r.amount)}</strong></button>${b("recurring-pay", "Отметить оплаченным", "secondary", `data-id="${r.id}"`)}</div>`).join("") || empty("Регулярных платежей нет.", "new-recurring", "Добавить платёж")}${b("new-recurring", "＋ Добавить платёж", "primary")}`
  );
}
function settings() {
  const set = s.settings[0];
  return (
    heading("Ещё") +
    `<div class="split"><div><div class="card">${[
      ["members", "Участники · " + members.length],
      ["loans", "Кредиты и рассрочки"],
      ["accounts", "Счета"],
      ["categories", "Категории"],
      ["recurring", "Регулярные платежи"],
    ]
      .map(([p, label]) =>
        b("page", label + " <span>›</span>", "row", `data-page="${p}"`),
      )
      .join(
        "",
      )}</div><div class="card"><div class="settings-row"><span>Валюта</span><strong>Тенге (₸)</strong></div><div class="settings-row"><label style="margin:0" for="start-day">Первый день месяца</label><select id="start-day">${Array.from({ length: 28 }, (_, i) => `<option ${set.startDay === i + 1 ? "selected" : ""}>${i + 1}</option>`).join("")}</select></div><div class="settings-row"><label style="margin:0" for="theme">Тема</label><select id="theme"><option value="light" ${set.theme === "light" ? "selected" : ""}>Светлая</option><option value="dark" ${set.theme === "dark" ? "selected" : ""}>Тёмная</option></select></div><div class="muted" style="margin-top:12px">Начало месяца задаёт период отчётов и лимитов.</div></div></div><div><div class="card">${b("export-csv", "Экспорт CSV", "row")}${b("export-json", "Резервная копия JSON", "row")}${b("import-json", "Восстановить из копии", "row")}${b("push-enable", "Включить напоминания", "row")}</div><div class="card"><h3>${esc(status())}</h3><p class="muted">Ожидают отправки: ${store.record.queue.length}</p><p class="muted">${store.record.syncedAt ? "Последнее обновление: " + new Date(store.record.syncedAt).toLocaleString("ru-RU") : "Данные сохранены на этом устройстве."}</p>${store.error ? `<div class="notice error">${esc(store.error)}</div>` : ""}${b("sync", "Повторить синхронизацию")}${store.conflict ? '<div class="notice error">Одна из записей изменена на другом устройстве. Выберите, какие изменения сохранить.</div>' + b("conflict-remote", "Принять данные сервера") + b("conflict-local", "Сохранить мои изменения") : ""}</div><div class="card">${b("logout", "Выйти из аккаунта", "row")}${b("delete-account", "Удалить аккаунт", "row negative")}</div><p class="install">На iPhone: Safari → Поделиться → На экран «Домой».</p></div></div>`
  );
}
function categoriesPage() {
  return (
    heading("Категории") +
    ["expense", "income"]
      .map(
        (type) =>
          `<h2>${type === "expense" ? "Расходы" : "Доходы"}</h2><div class="card">${s.categories
            .filter((c) => c.type === type)
            .map(
              (c) =>
                `<button class="row" data-action="category-edit" data-id="${c.id}"><div class="row-main"><span class="icon">${esc(c.icon)}</span><strong>${esc(c.name)}</strong></div><span>›</span></button>`,
            )
            .join("")}</div>`,
      )
      .join("") +
    b("new-category", "＋ Добавить категорию", "primary")
  );
}
function membersPage() {
  return (
    heading("Участники") +
    `<div class="card">${members.map((m) => `<div class="row"><div class="row-main"><span class="icon avatar">${esc(m.name.slice(0, 1))}</span><div><strong>${esc(m.name)}</strong><div class="muted">${esc(m.email)}</div></div></div><span class="pill">${m.role === "owner" ? "Владелец" : "Участник"}</span></div>`).join("")}</div>${api.configured && members.length < 2 && household?.owner_id === user.id ? b("invite", "Пригласить по e-mail", "primary") : ""}<div class="notice">Один общий бюджет, максимум два участника. Оба могут добавлять и редактировать операции.</div>${!api.configured ? '<p class="muted">Приглашения доступны после подключения базы и почты.</p>' : ""}${invitations.map((i) => `<div class="card"><strong>${esc(i.email)}</strong><p class="muted">Ожидает принятия · до ${new Date(i.expires_at).toLocaleDateString("ru-RU")}</p>${b("invite-cancel", "Отменить приглашение", "text-button", `data-id="${i.id}"`)}</div>`).join("")}${b("refresh-members", "Обновить участников")}`
  );
}
function render() {
  if (!s) return renderAuth();
  document.body.classList.toggle("dark", s.settings[0].theme === "dark");
  const views = {
    home,
    journal,
    analysis,
    accounts: accountsPage,
    loans: loansPage,
    recurring: recurringPage,
    settings,
    categories: categoriesPage,
    members: membersPage,
  };
  app.innerHTML = `${!api.configured ? '<div class="sync-banner">Локальная версия · совместный доступ ещё не подключён</div>' : ""}${store.conflict ? '<div class="notice error">Есть конфликт изменений. Откройте «Ещё» → синхронизация.</div>' : ""}<main class="page-body">${(views[page] || home)()}</main>${nav()}`;
  bindCommon();
}
function bindCommon() {
  app.querySelector("#month")?.addEventListener("change", (e) => {
    month = e.target.value || month;
    render();
  });
  app.querySelector("#search")?.addEventListener("input", (e) => {
    search = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const f = app.querySelector("#search");
    f.focus();
    f.setSelectionRange(pos, pos);
  });
  app.querySelector("#filter-account")?.addEventListener("change", (e) => {
    filterAccount = e.target.value;
    render();
  });
  app
    .querySelector("#start-day")
    ?.addEventListener("change", (e) =>
      commit((n) => (n.settings[0].startDay = Number(e.target.value))).catch(
        (e) => toast(e.message),
      ),
    );
  app
    .querySelector("#theme")
    ?.addEventListener("change", (e) =>
      commit((n) => (n.settings[0].theme = e.target.value)).catch((e) =>
        toast(e.message),
      ),
    );
}
function transactionForm(t = {}, type = t.type || "expense") {
  if (!s.accounts.length) return accountForm();
  if (t.loanId) {
    toast("Кредитный расход изменяется через платёж кредита.");
    return loanDetail(t.loanId);
  }
  const cs = s.categories.filter((c) => c.type === type);
  form(
    t.id ? "Изменить операцию" : "Новая операция",
    `<div class="tabs">${[
      ["expense", "Расход"],
      ["income", "Доход"],
      ["transfer", "Перевод"],
    ]
      .map(([key, label]) =>
        b(
          "tx-type",
          label,
          key === type ? "selected" : "",
          `data-type="${key}" data-id="${t.id || ""}"`,
        ),
      )
      .join(
        "",
      )}</div><input name="type" type="hidden" value="${type}">${field("Сумма, ₸", "amount", t.amount || "", "text", 'inputmode="decimal" required class="amount-field"')}${
      type !== "transfer"
        ? select(
            "Категория",
            "categoryId",
            cs.map((c) => [c.id, c.name]),
            t.categoryId || cs[0]?.id,
          )
        : ""
    }${select(type === "transfer" ? "Со счёта" : "Счёт", "accountId", accountOptions(), t.accountId || s.accounts[0].id)}${type === "transfer" ? select("На счёт", "toAccountId", accountOptions(), t.toAccountId || s.accounts[1]?.id) : ""}${field("Дата", "date", t.date || D.isoDate(), "date", "required")}${field("Комментарий (необязательно)", "comment", t.comment || "")}${!t.id && type !== "transfer" ? '<label class="check"><input name="regular" type="checkbox">Регулярный платёж</label><div class="muted">Напоминать ежемесячно; оплату подтверждаете вы.</div>' : ""}`,
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          const tx = D.transaction(n, { ...t, ...v });
          if (v.regular) {
            n.recurring.push({
              id: D.id(),
              name:
                v.comment ||
                n.categories.find((c) => c.id === v.categoryId).name,
              amount: tx.amount,
              type,
              categoryId: v.categoryId,
              nextDate: D.monthDate(v.date, 1),
              remindDays: 3,
            });
          }
        }),
    },
  );
}
function accountForm(a = {}) {
  form(
    a.id ? "Изменить счёт" : "Новый счёт",
    field("Название", "name", a.name || "", "text", 'required maxlength="80"') +
      select(
        "Тип",
        "type",
        [
          ["card", "Карта"],
          ["cash", "Наличные"],
        ],
        a.type || "card",
      ) +
      field(
        "Начальный остаток, ₸",
        "initial",
        a.initial || 0,
        "text",
        'inputmode="decimal" required',
      ) +
      (a.id
        ? b("account-delete", "Удалить счёт", "danger", `data-id="${a.id}"`)
        : ""),
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          const initial = Number(v.initial.replace(",", "."));
          if (!Number.isFinite(initial) || Math.abs(initial) > 1e12)
            throw Error("Некорректный остаток.");
          const next = {
            ...a,
            ...v,
            name: v.name.trim(),
            initial,
            id: a.id || D.id(),
          };
          if (!next.name) throw Error("Введите название.");
          n.accounts = n.accounts.filter((x) => x.id !== next.id);
          n.accounts.push(next);
        }),
    },
  );
}
function loanForm(l = {}) {
  form(
    l.id ? "Изменить кредит" : "Новый кредит или рассрочка",
    select(
      "Тип",
      "type",
      [
        ["credit", "Кредит"],
        ["installment", "Рассрочка"],
      ],
      l.type || "credit",
    ) +
      field(
        "Название",
        "name",
        l.name || "",
        "text",
        'required maxlength="100"',
      ) +
      select(
        "Чей",
        "ownerId",
        [["common", "Общий"], ...members.map((m) => [m.user_id, m.name])],
        l.ownerId || "common",
      ) +
      field(
        "Начальная сумма, ₸",
        "initial",
        l.initial || "",
        "text",
        'required inputmode="decimal"',
      ) +
      field(
        "Ежемесячный платёж, ₸",
        "payment",
        l.payment || "",
        "text",
        'required inputmode="decimal"',
      ) +
      field(
        "Дата первого платежа",
        "firstDate",
        l.firstDate || D.isoDate(),
        "date",
        "required",
      ) +
      field(
        "Количество платежей",
        "count",
        l.schedule?.length || "",
        "number",
        'min="1" max="600" required',
      ) +
      field(
        "Напоминать за N дней",
        "remindDays",
        l.remindDays ?? 3,
        "number",
        'min="0" max="30" required',
      ) +
      `<div class="notice" id="loan-reminder-preview">Дата напоминания: ${date(reminderDate(l.firstDate || D.isoDate(), l.remindDays ?? 3))}</div>` +
      (l.id
        ? '<div class="notice">После начала оплат финансовые условия меняются через график платежей. Здесь можно изменить название, владельца и напоминания.</div>'
        : ""),
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          let schedule = l.schedule;
          if (l.id && n.transactions.some((t) => t.loanId === l.id)) {
            if (
              Number(v.initial) !== l.initial ||
              Number(v.payment) !== l.payment ||
              v.firstDate !== l.firstDate ||
              Number(v.count) !== l.schedule.length
            )
              throw Error(
                "Используйте изменение графика для кредита с оплатами.",
              );
          } else
            schedule = D.makeSchedule(
              v.initial,
              v.payment,
              v.firstDate,
              v.count,
            );
          const next = {
            id: l.id || D.id(),
            name: v.name.trim(),
            type: v.type,
            ownerId: v.ownerId,
            initial: D.amount(v.initial),
            payment: D.amount(v.payment),
            firstDate: v.firstDate,
            remindDays: Number(v.remindDays),
            schedule,
          };
          n.loans = n.loans.filter((x) => x.id !== next.id);
          n.loans.push(next);
        }),
    },
  );
  for (const name of ["firstDate", "remindDays"])
    modal.querySelector(`[name=${name}]`).addEventListener("input", () => {
      const dt = modal.querySelector("[name=firstDate]").value,
        days = modal.querySelector("[name=remindDays]").value;
      if (D.validDate(dt))
        modal.querySelector("#loan-reminder-preview").textContent =
          "Дата напоминания: " + date(reminderDate(dt, days));
    });
}
function loanDetail(id) {
  const l = s.loans.find((l) => l.id === id);
  if (!l) return;
  const remaining = D.loanRemaining(s, l),
    paid = D.loanPaid(s, l),
    next = D.upcomingLoan(s, l);
  dialog(
    esc(l.name),
    `<div class="muted">${esc(ownerName(l))}</div><div class="card hero"><div class="muted">Осталось выплатить</div><div class="big">${D.money(remaining)}</div><div class="bar good"><i style="width:${(paid / l.initial) * 100}%"></i></div><div>Выплачено ${Math.round((paid / l.initial) * 100)}% · ${D.money(paid)}</div></div>${next ? `<div class="notice">Ближайший: ${date(next.date)} · ${D.money(next.amount)}<br>Напоминание: ${date(reminderDate(next.date, l.remindDays))}</div>` : '<span class="pill green">Погашен</span>'}<h3>График платежей</h3>${l.schedule
      .map((p) => {
        const tx = s.transactions.find(
          (t) => t.loanId === id && t.paymentId === p.id,
        );
        return `<div class="row"><div><strong>${date(p.date)}</strong><div>${D.money(p.amount)}</div></div>${b("loan-pay", tx ? "✓ Оплачен · отменить" : "Отметить платёж", tx ? "text-button positive" : "text-button", `data-id="${id}" data-payment="${p.id}"`)}</div>`;
      })
      .join(
        "",
      )}<div class="inline">${b("schedule-edit", "Изменить график", "secondary", `data-id="${id}"`)}${remaining ? b("loan-early", "Досрочное погашение", "secondary", `data-id="${id}"`) : ""}</div>${b("loan-edit", "Изменить кредит", "text-button", `data-id="${id}"`)}${b("loan-delete", "Удалить кредит", "danger", `data-id="${id}"`)}<h3>История оплат</h3>${
      s.transactions
        .filter((t) => t.loanId === id)
        .map(
          (t) =>
            `<div class="row"><div>${date(t.date)}${t.early ? " · досрочно" : ""}<div class="muted">${esc(account(t.accountId)?.name)}</div></div><strong>${D.money(t.amount)}</strong>${t.early ? b("early-cancel", "Отменить", "text-button", `data-id="${t.id}"`) : ""}</div>`,
        )
        .join("") || '<p class="muted">Платежей пока нет.</p>'
    }`,
  );
}
function loanPayment(lid, pid) {
  const l = s.loans.find((l) => l.id === lid),
    p = l.schedule.find((p) => p.id === pid),
    found = s.transactions.find((t) => t.loanId === lid && t.paymentId === pid);
  if (found)
    return confirm(
      "Отменить оплату?",
      `Остаток кредита увеличится на ${D.money(found.amount)}, связанный расход будет удалён.`,
      async () => {
        await commit((n) => D.togglePayment(n, lid, pid));
        loanDetail(lid);
      },
    );
  if (!s.accounts.length) return accountForm();
  form(
    "Отметить платёж",
    `<div class="big">${D.money(p.amount)}</div><div class="notice">Одна оплата — одна запись в категории «Кредиты».</div>${select("Счёт", "accountId", accountOptions(), s.accounts[0].id)}${field("Дата оплаты", "date", p.date, "date", "required")}`,
    "Оплатить",
    {
      save: async (v) =>
        commit((n) => D.togglePayment(n, lid, pid, v.accountId, v.date)),
    },
  );
}
function earlyForm(id) {
  const l = s.loans.find((l) => l.id === id);
  if (!s.accounts.length) return accountForm();
  form(
    "Досрочное погашение",
    `<div class="notice">Остаток: ${D.money(D.loanRemaining(s, l))}. Будущие платежи пересчитаются; при остатке 0 кредит перейдёт в архив.</div>${field("Сумма погашения, ₸", "amount", D.loanRemaining(s, l), "text", 'required inputmode="decimal"')}${select("Счёт", "accountId", accountOptions(), s.accounts[0].id)}${field("Дата", "date", D.isoDate(), "date", "required")}`,
    "Подтвердить погашение",
    {
      save: async (v) =>
        commit((n) => D.earlyPayment(n, id, v.amount, v.accountId, v.date)),
    },
  );
}
function captureSchedule() {
  if (!scheduleDraft) return;
  const f = modal.querySelector("form");
  if (!f) return;
  const v = Object.fromEntries(new FormData(f));
  scheduleDraft.rows = scheduleDraft.rows.map((p) => ({
    ...p,
    date: v["date-" + p.id] || p.date,
    amount: v["sum-" + p.id] || p.amount,
  }));
}
function scheduleForm(id, keep = false) {
  const l = s.loans.find((l) => l.id === id),
    paid = l.schedule.filter((p) =>
      s.transactions.some((t) => t.loanId === id && t.paymentId === p.id),
    );
  if (!keep)
    scheduleDraft = {
      id,
      rows: D.clone(l.schedule.filter((p) => !paid.some((t) => t.id === p.id))),
    };
  const unpaid = scheduleDraft.rows;
  form(
    "Изменить график",
    `<div class="notice">Сумма будущих платежей должна составлять ${D.money(D.loanRemaining(s, l))}. Оплаченные платежи сохраняются.</div>${unpaid.map((p) => `<div class="schedule-row"><input aria-label="Дата" name="date-${p.id}" type="date" value="${p.date}" required><input aria-label="Сумма" name="sum-${p.id}" value="${esc(p.amount)}" inputmode="decimal" required>${b("schedule-remove", "×", "text-button", `data-id="${p.id}" aria-label="Удалить будущий платёж"`)}</div>`).join("")}${b("schedule-add", "＋ Добавить строку")}`,
    "Сохранить график",
    {
      save: async (v) =>
        commit((n) => {
          const next = n.loans.find((x) => x.id === id);
          next.schedule = [
            ...paid,
            ...unpaid.map((p) => ({
              ...p,
              date: v["date-" + p.id],
              amount: D.amount(v["sum-" + p.id]),
            })),
          ].sort((a, b) => a.date.localeCompare(b.date));
          const sum = next.schedule
            .filter((p) => !paid.some((t) => t.id === p.id))
            .reduce((n, p) => n + p.amount, 0);
          if (Math.abs(sum - D.loanRemaining(n, next)) > 0.01)
            throw Error("Сумма графика не совпадает с остатком кредита.");
        }),
    },
  );
}

function recurringForm(r = {}) {
  form(
    r.id ? "Регулярный платёж" : "Новый регулярный платёж",
    field("Название", "name", r.name || "", "text", "required") +
      field(
        "Сумма, ₸",
        "amount",
        r.amount || "",
        "text",
        'required inputmode="decimal"',
      ) +
      select(
        "Категория",
        "categoryId",
        s.categories
          .filter((c) => c.type === "expense")
          .map((c) => [c.id, c.name]),
        r.categoryId || "home",
      ) +
      field(
        "Ближайшая дата",
        "nextDate",
        r.nextDate || D.isoDate(),
        "date",
        "required",
      ) +
      field(
        "Напоминать за N дней",
        "remindDays",
        r.remindDays ?? 3,
        "number",
        'required min="0" max="30"',
      ) +
      (r.id
        ? b(
            "recurring-delete",
            "Удалить регулярный платёж",
            "danger",
            `data-id="${r.id}"`,
          )
        : ""),
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          const next = {
            ...r,
            ...v,
            type: "expense",
            id: r.id || D.id(),
            amount: D.amount(v.amount),
            remindDays: Number(v.remindDays),
          };
          n.recurring = n.recurring.filter((x) => x.id !== next.id);
          n.recurring.push(next);
        }),
    },
  );
}
function categoryForm(c = {}) {
  form(
    c.id ? "Изменить категорию" : "Новая категория",
    field("Название", "name", c.name || "", "text", "required") +
      field("Значок", "icon", c.icon || "•", "text", 'maxlength="4"') +
      select(
        "Тип",
        "type",
        [
          ["expense", "Расход"],
          ["income", "Доход"],
        ],
        c.type || "expense",
      ) +
      (c.id && c.id !== "credits"
        ? b(
            "category-delete",
            "Удалить категорию",
            "danger",
            `data-id="${c.id}"`,
          )
        : ""),
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          if (
            c.id &&
            v.type !== c.type &&
            n.transactions.some((t) => t.categoryId === c.id)
          )
            throw Error("Тип используемой категории изменить нельзя.");
          if (
            c.id === "credits" &&
            (v.type !== "expense" || v.name !== "Кредиты")
          )
            throw Error("Категория «Кредиты» используется платежами.");
          const next = { ...c, ...v, id: c.id || D.id() };
          n.categories = n.categories.filter((x) => x.id !== next.id);
          n.categories.push(next);
        }),
    },
  );
}
function limitForm(l = {}) {
  form(
    "Лимит категории",
    select(
      "Категория",
      "categoryId",
      s.categories
        .filter((c) => c.type === "expense")
        .map((c) => [c.id, c.name]),
      l.categoryId || "food",
    ) +
      field(
        "Лимит на расчётный месяц, ₸",
        "amount",
        l.amount || "",
        "text",
        'required inputmode="decimal"',
      ) +
      (l.id
        ? b("limit-delete", "Удалить лимит", "danger", `data-id="${l.id}"`)
        : ""),
    "Сохранить",
    {
      save: async (v) =>
        commit((n) => {
          if (
            n.limits.some((x) => x.categoryId === v.categoryId && x.id !== l.id)
          )
            throw Error("Для категории уже установлен лимит.");
          n.limits = n.limits.filter((x) => x.id !== l.id);
          n.limits.push({
            ...v,
            id: l.id || D.id(),
            amount: D.amount(v.amount),
          });
        }),
    },
  );
}
function confirm(title, text, run) {
  dialog(
    title,
    `<p>${esc(text)}</p><div class="inline">${b("close", "Отмена")}${b("confirm", "Подтвердить", "danger")}</div><div id="confirm-error"></div>`,
  );
  modal.querySelector("[data-action=confirm]").onclick = async (e) => {
    e.stopPropagation();
    e.currentTarget.disabled = true;
    try {
      await run();
      if (modal.querySelector("#confirm-error")) modal.innerHTML = "";
    } catch (err) {
      modal.querySelector("#confirm-error").innerHTML =
        `<div class="notice error">${esc(err.message)}</div>`;
      e.currentTarget.disabled = false;
    }
  };
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function importFile() {
  if (api.configured && household.owner_id !== user.id)
    throw Error("Восстановление выполняет владелец бюджета.");
  if (store.record.queue.length && api.configured)
    throw Error("Дождитесь отправки всех изменений перед восстановлением.");
  const f = document.createElement("input");
  f.type = "file";
  f.accept = ".json,application/json";
  f.onchange = async () => {
    try {
      if (f.files[0].size > 15e6) throw Error("Файл слишком большой.");
      const data = D.restore(await f.files[0].text());
      confirm(
        "Восстановить из копии?",
        `Счета: ${data.accounts.length}, операции: ${data.transactions.length}, кредиты: ${data.loans.length}. Текущие данные общего бюджета будут заменены.`,
        () => commit((n) => Object.assign(n, D.clone(data))),
      );
    } catch (e) {
      toast(e.message);
    }
  };
  f.click();
}
async function action(e) {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action,
    id = el.dataset.id;
  try {
    switch (a) {
      case "page":
        page = el.dataset.page;
        render();
        window.scrollTo(0, 0);
        break;
      case "close":
        modal.innerHTML = "";
        break;
      case "new-tx":
        transactionForm();
        break;
      case "transfer":
        transactionForm({}, "transfer");
        break;
      case "tx-type":
        transactionForm(
          s.transactions.find((t) => t.id === id) || {},
          el.dataset.type,
        );
        break;
      case "tx-detail": {
        const t = s.transactions.find((t) => t.id === id);
        dialog(
          "Операция",
          txRow(t) +
            `<p>${esc(t.comment)}</p>` +
            b("tx-edit", "Изменить", "primary", `data-id="${id}"`) +
            b("tx-delete", "Удалить", "danger", `data-id="${id}"`),
        );
        break;
      }
      case "tx-edit":
        transactionForm(s.transactions.find((t) => t.id === id));
        break;
      case "tx-delete": {
        const t = s.transactions.find((t) => t.id === id);
        confirm(
          "Удалить операцию?",
          t.loanId
            ? "Будет также отменена оплата кредита и пересчитан его остаток."
            : "Остатки счетов и отчёты будут пересчитаны.",
          () => commit((n) => D.removeTransaction(n, id)),
        );
        break;
      }
      case "new-account":
        accountForm();
        break;
      case "account-edit":
        accountForm(account(id));
        break;
      case "account-delete":
        confirm("Удалить счёт?", "Счёт с операциями удалить нельзя.", () =>
          commit((n) => {
            if (
              n.transactions.some(
                (t) => t.accountId === id || t.toAccountId === id,
              )
            )
              throw Error("На счёте есть операции.");
            n.accounts = n.accounts.filter((a) => a.id !== id);
          }),
        );
        break;
      case "new-loan":
        loanForm();
        break;
      case "loan-edit":
        loanForm(s.loans.find((l) => l.id === id));
        break;
      case "loan-detail":
        loanDetail(id);
        break;
      case "loan-pay":
        loanPayment(id, el.dataset.payment);
        break;
      case "loan-early":
        earlyForm(id);
        break;
      case "early-cancel":
        confirm(
          "Отменить досрочное погашение?",
          "Остаток и график кредита будут восстановлены, расход удалён.",
          () => commit((n) => D.removeTransaction(n, id)),
        );
        break;
      case "schedule-add":
        captureSchedule();
        scheduleDraft.rows.push({
          id: D.id(),
          date: D.monthDate(
            scheduleDraft.rows.at(-1)?.date ||
              s.loans.find((l) => l.id === scheduleDraft.id).firstDate,
            1,
          ),
          amount: s.loans.find((l) => l.id === scheduleDraft.id).payment,
        });
        scheduleForm(scheduleDraft.id, true);
        break;
      case "schedule-remove":
        captureSchedule();
        scheduleDraft.rows = scheduleDraft.rows.filter((p) => p.id !== id);
        scheduleForm(scheduleDraft.id, true);
        break;
      case "schedule-edit":
        scheduleForm(id);
        break;
      case "loan-delete":
        confirm(
          "Удалить кредит?",
          "Кредит с оплатами удалить нельзя. Сначала отмените его платежи.",
          () =>
            commit((n) => {
              if (n.transactions.some((t) => t.loanId === id))
                throw Error("Сначала отмените оплаты кредита.");
              n.loans = n.loans.filter((l) => l.id !== id);
            }),
        );
        break;
      case "toggle-archive":
        archive = !archive;
        render();
        break;
      case "new-recurring":
        recurringForm();
        break;
      case "recurring-edit":
        recurringForm(s.recurring.find((r) => r.id === id));
        break;
      case "recurring-delete":
        confirm(
          "Удалить регулярный платёж?",
          "Прошлые расходы сохранятся.",
          () =>
            commit(
              (n) => (n.recurring = n.recurring.filter((r) => r.id !== id)),
            ),
        );
        break;
      case "recurring-pay": {
        if (!s.accounts.length) return accountForm();
        const r = s.recurring.find((r) => r.id === id);
        form(
          "Подтвердить оплату",
          `<div class="big">${D.money(r.amount)}</div>${select("Счёт", "accountId", accountOptions(), s.accounts[0].id)}${field("Дата оплаты", "date", r.nextDate, "date", "required")}`,
          "Отметить оплаченным",
          {
            save: async (v) =>
              commit((n) =>
                D.payRecurring(
                  n,
                  n.recurring.find((r) => r.id === id),
                  v.accountId,
                  v.date,
                ),
              ),
          },
        );
        break;
      }
      case "new-category":
        categoryForm();
        break;
      case "category-edit":
        categoryForm(cat(id));
        break;
      case "category-delete":
        confirm(
          "Удалить категорию?",
          "Используемую категорию удалить нельзя.",
          () =>
            commit((n) => {
              if (
                n.transactions.some((t) => t.categoryId === id) ||
                n.recurring.some((r) => r.categoryId === id) ||
                n.limits.some((l) => l.categoryId === id)
              )
                throw Error("Категория используется.");
              n.categories = n.categories.filter((c) => c.id !== id);
            }),
        );
        break;
      case "new-limit":
        limitForm();
        break;
      case "limit-edit":
        limitForm(s.limits.find((l) => l.id === id));
        break;
      case "limit-delete":
        await commit((n) => (n.limits = n.limits.filter((l) => l.id !== id)));
        modal.innerHTML = "";
        break;
      case "export-json":
        download(
          "Семейный-бюджет-" + D.isoDate() + ".json",
          D.backup(s),
          "application/json",
        );
        break;
      case "export-csv":
        download(
          "Расходы-" + D.isoDate() + ".csv",
          D.csv(s),
          "text/csv;charset=utf-8",
        );
        break;
      case "import-json":
        await importFile();
        break;
      case "sync":
        await store.sync();
        render();
        break;
      case "conflict-remote":
        confirm(
          "Принять данные сервера?",
          "Все ещё не отправленные локальные изменения будут отменены.",
          () => store.resolve(false),
        );
        break;
      case "conflict-local":
        confirm(
          "Сохранить мои изменения?",
          "Ваши изменения заменят пересекающиеся изменения второго участника. Остальные записи сохранятся.",
          () => store.resolve(true),
        );
        break;
      case "invite":
        form(
          "Пригласить участника",
          field("E-mail второго участника", "email", "", "email", "required"),
          "Отправить приглашение",
          {
            save: async (v) => {
              await api.sendInvite(v.email);
              toast("Приглашение отправлено.");
            },
          },
        );
        break;
      case "invite-cancel":
        await api.rpc("cancel_invitation", { p_id: id });
        await loadMembers();
        render();
        break;
      case "refresh-members":
        await loadMembers();
        render();
        break;
      case "logout":
        confirm(
          "Выйти?",
          "Локальные данные этого бюджета останутся на устройстве для следующего входа.",
          async () => {
            stopRealtime();
            store.stop();
            await api.logout();
            s = null;
            localStorage.removeItem("budget-local-mode");
            renderAuth();
          },
        );
        break;
      case "delete-account":
        confirm(
          "Удалить аккаунт?",
          household?.owner_id === user?.id
            ? "Будут удалены аккаунт владельца и весь общий бюджет. Второй участник потеряет доступ. Сначала сохраните резервную копию."
            : "Будет удалён ваш аккаунт. Общий бюджет останется у владельца.",
          async () => {
            if (!api.configured) {
              await commit((n) => Object.assign(n, D.empty()));
              return;
            }
            await api.rpc("delete_my_account");
            stopRealtime();
            store.stop();
            api.session = null;
            localStorage.removeItem("budget-session");
            s = null;
            renderAuth();
          },
        );
        break;
      case "push-enable":
        await enablePush();
        break;
      case "local-start":
        await startLocal();
        break;
      case "auth-resend":
        await api.resend(otpEmail, otpType);
        toast("Новый код отправлен.");
        break;
      case "auth-mode":
        authMode = el.dataset.mode;
        otpEmail = "";
        renderAuth();
        break;
      case "auth-signup":
        authMode = "signup";
        renderAuth();
        break;
      case "auth-recover":
        authMode = "recover";
        renderAuth();
        break;
      case "auth-login":
        authMode = "password";
        renderAuth();
        break;
      case "accept-invite":
        await api.rpc("accept_invitation", { p_id: id });
        await loadRemote();
        break;
      case "decline-invite":
        await api.rpc("decline_invitation", { p_id: id });
        await bootLoggedIn();
        break;
      case "create-budget":
        await api.rpc("create_budget", {
          p_name: "Семейный бюджет",
          p_initial: D.empty(),
        });
        await loadRemote();
        break;
    }
  } catch (err) {
    toast(err.message);
  }
}
document.addEventListener("click", action);
function renderAuth() {
  document.body.classList.remove("dark");
  const isCode = authMode === "code",
    signup = authMode === "signup",
    recover = authMode === "recover",
    newpass = authMode === "newpass";
  app.innerHTML = `<main class="auth"><div class="logo">▱</div><h1>Семейный бюджет</h1><p class="intro">Общий бюджет на двоих</p><div class="card">${!signup && !recover && !newpass ? `<div class="tabs">${b("auth-mode", "Пароль", authMode === "password" ? "selected" : "", 'data-mode="password"')}${b("auth-mode", "Код из письма", isCode ? "selected" : "", 'data-mode="code"')}</div>` : `<h2>${signup ? "Создать аккаунт" : recover ? "Восстановить пароль" : "Новый пароль"}</h2>`}<form id="auth-form">${signup ? field("Имя", "name", "", "text", "required") : ""}${!newpass ? field("Электронная почта", "email", otpEmail, "email", 'required autocomplete="email"') : ""}${signup || authMode === "password" || newpass ? field("Пароль", "password", "", "password", `required minlength="8" autocomplete="${signup || newpass ? "new-password" : "current-password"}"`) : ""}${otpEmail ? field("Код из письма", "token", "", "text", 'required inputmode="numeric" autocomplete="one-time-code"') : ""}<div id="auth-error"></div><button class="primary" type="submit">${otpEmail ? "Подтвердить код" : signup ? "Создать аккаунт" : recover ? "Отправить письмо" : newpass ? "Сохранить пароль" : isCode ? "Получить код" : "Войти"}</button></form>${otpEmail ? b("auth-resend", "Отправить код повторно", "text-button") : ""}${!signup && !recover && !newpass ? b("auth-recover", "Забыли пароль?", "text-button") + b("auth-signup", "Создать аккаунт") : b("auth-login", "Вернуться ко входу", "text-button")}${!api.configured ? '<div class="notice">Совместный доступ пока не настроен. Можно начать локальный учёт на этом устройстве.</div>' + b("local-start", "Открыть локальный бюджет") : ""}</div></main>`;
  app.querySelector("#auth-form").onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget)),
      btn = e.currentTarget.querySelector("[type=submit]");
    btn.disabled = true;
    try {
      if (otpEmail) {
        await api.verify(v.email, v.token, otpType);
        await bootLoggedIn();
      } else if (signup) {
        const r = await api.signup(v.email, v.password, v.name);
        if (r.access_token) await bootLoggedIn();
        else {
          otpEmail = v.email;
          otpType = "signup";
          authMode = "code";
          renderAuth();
          toast("Подтвердите e-mail кодом или ссылкой из письма.");
        }
      } else if (recover) {
        await api.recover(v.email);
        toast("Если аккаунт существует, письмо отправлено.");
        authMode = "password";
        renderAuth();
      } else if (newpass) {
        await api.setPassword(v.password);
        authMode = "password";
        await bootLoggedIn();
        toast("Пароль изменён.");
      } else if (isCode) {
        await api.otp(v.email);
        otpEmail = v.email;
        otpType = "email";
        renderAuth();
        toast("Введите код из письма.");
      } else {
        await api.password(v.email, v.password);
        await bootLoggedIn();
      }
    } catch (err) {
      app.querySelector("#auth-error").innerHTML =
        `<div class="notice error">${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
    }
  };
}
async function startLocal() {
  user = { id: "local", email: "", user_metadata: { name: "Я" } };
  members = [{ user_id: "local", name: "Я", role: "owner", email: "" }];
  household = { owner_id: "local" };
  store = new SyncStore(null, "local-budget", () => {
    if (store?.state) {
      s = store.state;
      render();
    }
  });
  await store.load(D.empty());
  s = store.state;
  localStorage.setItem("budget-local-mode", "1");
  render();
}
async function loadMembers() {
  const info = await api.rpc("budget_members");
  members = info.members;
  household = info.household;
  invitations =
    household?.owner_id === user.id ? await api.rpc("pending_invitations") : [];
}
async function loadRemote() {
  await loadMembers();
  if (store) store.stop();
  store = new SyncStore(api, "budget-" + user.id + "-" + household.id, () => {
    if (store?.state) {
      s = store.state;
      render();
    }
  });
  await store.load(D.empty());
  s = store.state;
  render();
  await store.sync();
  localStorage.setItem(
    "budget-last-" + user.id,
    JSON.stringify({ household, members }),
  );
  startRealtime();
}
async function bootLoggedIn() {
  try {
    user = await api.user();
    api.session.user = user;
    localStorage.setItem("budget-session", JSON.stringify(api.session));
    const info = await api.rpc("my_budget");
    if (info) {
      await loadRemote();
      return;
    }
    const invites = await api.rpc("my_invitations");
    app.innerHTML = `<main class="auth"><h1>Общий бюджет</h1>${invites.map((i) => `<div class="card"><h3>Приглашение</h3><p>${esc(i.owner_name)} приглашает вас в бюджет «${esc(i.name)}».</p>${b("accept-invite", "Принять приглашение", "primary", `data-id="${i.id}"`)}${b("decline-invite", "Отклонить", "secondary", `data-id="${i.id}"`)}</div>`).join("")}${!invites.length ? '<p class="muted">Создайте бюджет или дождитесь приглашения. Приглашённому участнику не нужно создавать отдельный бюджет.</p>' + b("create-budget", "Создать общий бюджет", "primary") + b("check-invites", "Проверить приглашения") : ""}${b("logout", "Выйти")}</main>`;
    app
      .querySelector("[data-action=check-invites]")
      ?.addEventListener("click", bootLoggedIn);
  } catch (err) {
    toast(err.message);
    renderAuth();
  }
}
function stopRealtime() {
  clearInterval(timer);
  clearInterval(heartbeat);
  clearTimeout(refreshTimer);
  ws?.close();
  ws = null;
}
function startRealtime() {
  stopRealtime();
  timer = setInterval(() => {
    if (!document.hidden) store?.sync();
  }, 15000);
  connectRealtime();
}
async function connectRealtime() {
  if (!api.configured || !household?.id) return;
  try {
    await api.refresh();
    const url =
      api.config.supabaseUrl.replace(/^http/, "ws") +
      "/realtime/v1/websocket?apikey=" +
      encodeURIComponent(api.config.supabaseAnonKey) +
      "&vsn=1.0.0";
    ws = new WebSocket(url);
    let ref = 1;
    const topic = "realtime:budget-" + household.id;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          topic,
          event: "phx_join",
          payload: {
            config: {
              postgres_changes: [
                {
                  event: "UPDATE",
                  schema: "public",
                  table: "budgets",
                  filter: "id=eq." + household.id,
                },
              ],
            },
            access_token: api.session.access_token,
          },
          ref: String(ref++),
        }),
      );
      heartbeat = setInterval(() => {
        if (ws?.readyState === 1)
          ws.send(
            JSON.stringify({
              topic: "phoenix",
              event: "heartbeat",
              payload: {},
              ref: String(ref++),
            }),
          );
      }, 25000);
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.event === "postgres_changes") store?.sync();
    };
    ws.onclose = () => {
      clearInterval(heartbeat);
      if (store?.api && navigator.onLine)
        refreshTimer = setTimeout(connectRealtime, 5000);
    };
    refreshTimer = setTimeout(
      () => {
        ws?.close();
      },
      Math.max(60000, api.session.expires_at * 1000 - Date.now() - 120000),
    );
  } catch {
    refreshTimer = setTimeout(connectRealtime, 15000);
  }
}
async function enablePush() {
  if (!api.configured || !api.config.pushPublicKey)
    throw Error(
      "Отправка уведомлений ещё не настроена. Следуйте разделу «Напоминания» инструкции.",
    );
  if (!("serviceWorker" in navigator) || !("PushManager" in window))
    throw Error(
      "На iPhone добавьте приложение на экран «Домой» и откройте его оттуда.",
    );
  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    throw Error("Разрешите уведомления в настройках устройства.");
  const reg = await navigator.serviceWorker.ready,
    key = api.config.pushPublicKey.replace(/-/g, "+").replace(/_/g, "/"),
    bytes = Uint8Array.from(
      atob(key + "=".repeat((4 - (key.length % 4)) % 4)),
      (c) => c.charCodeAt(0),
    );
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytes,
    }));
  await api.rpc("save_push_subscription", { p_subscription: sub.toJSON() });
  toast("Напоминания включены.");
}
window.addEventListener("online", () => {
  store?.sync();
  if (api.session) connectRealtime();
  render();
});
window.addEventListener("offline", () => render());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) store?.sync();
});
if ("serviceWorker" in navigator)
  navigator.serviceWorker
    .register("./sw.js")
    .catch(() =>
      toast(
        "Не удалось включить офлайн-режим. Откройте приложение через HTTPS или localhost.",
      ),
    );
async function init() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.has("access_token")) {
    api.save({
      access_token: params.get("access_token"),
      refresh_token: params.get("refresh_token"),
      expires_in: Number(params.get("expires_in") || 3600),
    });
    const recovery =
      params.get("type") === "recovery" ||
      new URLSearchParams(location.search).has("recovery");
    history.replaceState(null, "", location.pathname);
    if (recovery) {
      authMode = "newpass";
      renderAuth();
      return;
    }
  }
  if (api.session) {
    if (!navigator.onLine) {
      user = api.session.user;
      const key = localStorage.getItem("budget-last-" + user?.id);
      if (key) {
        household = JSON.parse(key).household;
        members = JSON.parse(key).members;
        store = new SyncStore(
          api,
          "budget-" + user.id + "-" + household.id,
          () => {
            if (store?.state) {
              s = store.state;
              render();
            }
          },
        );
        await store.load(D.empty());
        s = store.state;
        render();
        startRealtime();
        return;
      }
    }
    await bootLoggedIn();
    if (household?.id)
      localStorage.setItem(
        "budget-last-" + user.id,
        JSON.stringify({ household, members }),
      );
  } else if (localStorage.getItem("budget-local-mode") && !api.configured)
    await startLocal();
  else renderAuth();
}
init().catch((err) => {
  toast(err.message);
  renderAuth();
});
