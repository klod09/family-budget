import nodemailer from "npm:nodemailer@6.10.1";
// Бесплатный тариф выбранного почтового сервиса настраивается отдельно.
const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("APP_ORIGIN") || "",
  "Access-Control-Allow-Headers": "authorization,apikey,content-type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method !== "POST")
      return respond({ error: "Method not allowed" }, 405);
    const origin = Deno.env.get("APP_ORIGIN");
    if (!origin || req.headers.get("origin") !== origin)
      return respond({ error: "Origin rejected" }, 403);
    const key = Deno.env.get("RESEND_API_KEY"),
      from = Deno.env.get("MAIL_FROM"),
      smtp = Deno.env.get("SMTP_HOST");
    if ((!key && !smtp) || !from)
      return respond(
        {
          error:
            "Почта приглашений не настроена. Настройте SMTP_HOST и MAIL_FROM по инструкции.",
        },
        503,
      );
    const { email } = await req.json();
    if (typeof email !== "string" || email.length > 254)
      return respond({ error: "Некорректный e-mail" }, 400);
    const url = Deno.env.get("SUPABASE_URL")!,
      anon = Deno.env.get("SUPABASE_ANON_KEY")!,
      authorization = req.headers.get("authorization") || "";
    const headers = {
      apikey: anon,
      authorization,
      "Content-Type": "application/json",
    };
    const made = await fetch(url + "/rest/v1/rpc/create_invitation", {
      method: "POST",
      headers,
      body: JSON.stringify({ p_email: email }),
    });
    const result = await made.json();
    if (!made.ok)
      return respond(
        { error: result.message || "Не удалось создать приглашение" },
        made.status,
      );
    const text = `Вас пригласили вести общий семейный бюджет.\nОткройте ${origin}, создайте аккаунт с адресом ${email}, подтвердите почту и нажмите «Принять приглашение».\nПриглашение действительно 7 дней.`;
    if (smtp) {
      const transport = nodemailer.createTransport({
        host: smtp,
        port: Number(Deno.env.get("SMTP_PORT") || 465),
        secure: true,
        auth: {
          user: Deno.env.get("SMTP_USER"),
          pass: Deno.env.get("SMTP_PASSWORD"),
        },
      });
      await transport.sendMail({
        from,
        to: email,
        subject: "Приглашение в «Семейный бюджет»",
        text,
      });
      return respond({ ok: true });
    }
    const mail = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "Idempotency-Key": "invite-" + result,
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Приглашение в «Семейный бюджет»",
        text: `Вас пригласили вести общий семейный бюджет.\nОткройте ${origin}, создайте аккаунт с адресом ${email}, подтвердите почту и нажмите «Принять приглашение».\nПриглашение действительно 7 дней. Если вы не ожидали письмо, проигнорируйте его.`,
      }),
    });
    if (!mail.ok)
      return respond(
        {
          error:
            "Приглашение создано, но письмо не отправлено. Проверьте почтовые настройки; приглашение можно принять после входа.",
        },
        502,
      );
    return respond({ ok: true });
  } catch {
    return respond(
      { error: "Не удалось отправить приглашение. Повторите позже." },
      500,
    );
  }
});
