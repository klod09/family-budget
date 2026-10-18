export class Api {
  constructor(config) {
    this.config = config;
    this.session = JSON.parse(localStorage.getItem("budget-session") || "null");
    this.refreshPromise = null;
  }
  get configured() {
    return !!(this.config.supabaseUrl && this.config.supabaseAnonKey);
  }
  async request(path, body, method = "POST", auth = true) {
    if (!this.configured)
      throw Error("Сначала подключите базу Supabase по инструкции.");
    if (
      auth &&
      this.session &&
      this.session.expires_at * 1000 < Date.now() + 60000
    )
      await this.refresh();
    let res;
    try {
      res = await fetch(this.config.supabaseUrl + path, {
        method,
        headers: {
          apikey: this.config.supabaseAnonKey,
          "Content-Type": "application/json",
          ...(auth && this.session
            ? { Authorization: "Bearer " + this.session.access_token }
            : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw Error(
        "Не удалось связаться с сервером. Проверьте интернет и повторите.",
      );
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        data.msg ||
        data.message ||
        data.error_description ||
        data.error ||
        "Ошибка сервера";
      if (String(msg).includes("CONFLICT")) throw Error("CONFLICT");
      const errors = {
        "Invalid login credentials": "Неверный e-mail или пароль.",
        "Email not confirmed": "Подтвердите электронную почту.",
        "Token has expired or is invalid": "Код недействителен или истёк.",
        "User already registered": "Этот e-mail уже зарегистрирован.",
      };
      throw Error(errors[msg] || msg);
    }
    return data;
  }
  save(data) {
    if (data.access_token) {
      this.session = {
        ...data,
        expires_at:
          data.expires_at || Math.floor(Date.now() / 1000) + data.expires_in,
      };
      localStorage.setItem("budget-session", JSON.stringify(this.session));
    }
    return data;
  }
  async refresh() {
    if (!this.refreshPromise)
      this.refreshPromise = this.request(
        "/auth/v1/token?grant_type=refresh_token",
        { refresh_token: this.session.refresh_token },
        "POST",
        false,
      )
        .then((x) => this.save(x))
        .finally(() => (this.refreshPromise = null));
    return this.refreshPromise;
  }
  async password(email, password) {
    return this.save(
      await this.request(
        "/auth/v1/token?grant_type=password",
        { email, password },
        "POST",
        false,
      ),
    );
  }
  async signup(email, password, name) {
    return this.save(
      await this.request(
        "/auth/v1/signup?redirect_to=" +
          encodeURIComponent(location.origin + location.pathname),
        { email, password, data: { name } },
        "POST",
        false,
      ),
    );
  }
  async otp(email) {
    return this.request(
      "/auth/v1/otp",
      { email, create_user: false },
      "POST",
      false,
    );
  }
  async resend(email, type = "email") {
    return type === "signup"
      ? this.request(
          "/auth/v1/resend",
          { type: "signup", email },
          "POST",
          false,
        )
      : this.otp(email);
  }
  async verify(email, token, type = "email") {
    return this.save(
      await this.request(
        "/auth/v1/verify",
        { email, token, type },
        "POST",
        false,
      ),
    );
  }
  async recover(email) {
    return this.request(
      "/auth/v1/recover?redirect_to=" +
        encodeURIComponent(location.origin + location.pathname + "?recovery=1"),
      { email },
      "POST",
      false,
    );
  }
  async setPassword(password) {
    return this.request("/auth/v1/user", { password }, "PUT");
  }
  rpc(name, args = {}) {
    return this.request("/rest/v1/rpc/" + name, args);
  }
  async logout() {
    try {
      if (navigator.onLine && this.session)
        await this.request("/auth/v1/logout", {});
    } finally {
      this.session = null;
      localStorage.removeItem("budget-session");
    }
  }
  async user() {
    return this.request("/auth/v1/user", undefined, "GET");
  }
  async sendInvite(email) {
    return this.request("/functions/v1/" + this.config.invitationFunction, {
      email,
      redirectUrl: location.origin + location.pathname,
    });
  }
}
