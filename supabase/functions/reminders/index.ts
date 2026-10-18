import webpush from "npm:web-push@3.6.7";
// Вызывается один раз в день серверным расписанием, не браузером пользователя.
Deno.serve(async (req) => {
  if (
    req.headers.get("x-cron-secret") !== Deno.env.get("CRON_SECRET") ||
    !Deno.env.get("CRON_SECRET")
  )
    return new Response("Forbidden", { status: 403 });
  const url = Deno.env.get("SUPABASE_URL")!,
    service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    headers = {
      apikey: service,
      Authorization: "Bearer " + service,
      "Content-Type": "application/json",
    };
  const get = async (path: string) => {
    const r = await fetch(url + "/rest/v1/" + path, { headers });
    if (!r.ok) throw Error("database");
    return r.json();
  };
  try {
    webpush.setVapidDetails(
      Deno.env.get("VAPID_SUBJECT")!,
      Deno.env.get("VAPID_PUBLIC_KEY")!,
      Deno.env.get("VAPID_PRIVATE_KEY")!,
    );
    const now = new Date(),
      today = new Intl.DateTimeFormat("en-CA", {
        timeZone: Deno.env.get("BUDGET_TIMEZONE") || "Asia/Almaty",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(now),
      budgets = await get("budgets?select=id,data"),
      members = await get("budget_memberships?select=user_id,budget_id"),
      subs = await get("push_subscriptions?select=id,user_id,subscription");
    let sent = 0;
    for (const budget of budgets) {
      const data = budget.data,
        dues = [
          ...data.recurring.map((r: any) => ({
            id: r.id,
            name: r.name,
            date: r.nextDate,
            amount: r.amount,
            days: r.remindDays,
          })),
          ...data.loans.flatMap((l: any) => {
            const p = l.schedule.find(
              (p: any) =>
                !data.transactions.some(
                  (t: any) => t.loanId === l.id && t.paymentId === p.id,
                ),
            );
            return p
              ? [
                  {
                    id: l.id,
                    name: l.name,
                    date: p.date,
                    amount: p.amount,
                    days: l.remindDays,
                  },
                ]
              : [];
          }),
        ];
      for (const due of dues) {
        const when = new Date(due.date + "T12:00:00Z");
        when.setUTCDate(when.getUTCDate() - due.days);
        if (when.toISOString().slice(0, 10) > today || due.date < today)
          continue;
        for (const sub of subs.filter((sub: any) =>
          members.some(
            (m: any) => m.user_id === sub.user_id && m.budget_id === budget.id,
          ),
        )) {
          const tag = `${budget.id}:${due.id}:${due.date}:${sub.id}`;
          const existing = await get(
            "push_deliveries?tag=eq." + encodeURIComponent(tag) + "&select=tag",
          );
          if (existing.length) continue;
          try {
            await webpush.sendNotification(
              sub.subscription,
              JSON.stringify({
                title: "Предстоящий платёж",
                body: `${due.name}: ${due.amount.toLocaleString("ru-RU")} ₸ · ${due.date}`,
                tag,
              }),
            );
            const r = await fetch(url + "/rest/v1/push_deliveries", {
              method: "POST",
              headers,
              body: JSON.stringify({ tag }),
            });
            if (!r.ok) throw Error("delivery log");
            sent++;
          } catch (e: any) {
            if (e.statusCode === 404 || e.statusCode === 410)
              await fetch(url + "/rest/v1/push_subscriptions?id=eq." + sub.id, {
                method: "DELETE",
                headers,
              });
          }
        }
      }
    }
    return Response.json({ ok: true, sent });
  } catch {
    return Response.json(
      { error: "Reminder execution failed" },
      { status: 500 },
    );
  }
});
