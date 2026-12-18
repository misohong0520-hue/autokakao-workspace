import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { socialCredentials } from "../auth-social.mjs";
import { createApp } from "../server.mjs";

const origin = "https://workspace.example";
const providers = {
  google: {
    clientId: "test.apps.googleusercontent.com",
    clientSecret: randomUUID(),
  },
  kakao: { clientId: "test-rest-key", clientSecret: randomUUID() },
};
const endpoints = {
  google: "https://accounts.google.com/o/oauth2/v2/auth",
  kakao: "https://kauth.kakao.com/oauth/authorize",
};
const googleEmail = "cloud@example.com";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

function token() {
  const iat = Math.floor(Date.now() / 1000);
  const payload = encode({
    iss: "https://accounts.google.com",
    aud: providers.google.clientId,
    iat,
    exp: iat + 600,
    sub: "101",
    name: "구름",
    email: googleEmail,
    email_verified: true,
  });
  const message = encode({ alg: "RS256", kid: "test" }) + "." + payload;
  return (
    message +
    "." +
    sign("sha256", Buffer.from(message), privateKey).toString("base64url")
  );
}

// HTTP requests may reach only the test fixture. Token and profile responses stay in memory.
const localFetch = globalThis.fetch;
async function providerFetch(input, init) {
  const request = new Request(input, init);
  switch (request.url) {
    case "https://oauth2.googleapis.com/token":
    case "https://kauth.kakao.com/oauth/token": {
      const key = request.url.includes("googleapis.com") ? "google" : "kakao";
      const params = new URLSearchParams(await request.text());
      assert.equal(request.method, "POST");
      assert.equal(params.get("client_id"), providers[key].clientId);
      assert.equal(params.get("client_secret"), providers[key].clientSecret);
      assert.equal(
        params.get("redirect_uri"),
        origin + "/api/auth/callback/" + key,
      );
      assert.equal(params.get("code"), key + "-code");
      assert.ok(params.get("code_verifier"));
      return Response.json({
        access_token: key + "-access",
        refresh_token: key + "-refresh",
        token_type: "Bearer",
        expires_in: 3600,
        ...(key === "google" ? { id_token: token() } : {}),
      });
    }
    case "https://www.googleapis.com/oauth2/v3/certs":
      return Response.json({
        keys: [
          { ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" },
        ],
      });
    case "https://kapi.kakao.com/v2/user/me":
      assert.equal(request.headers.get("authorization"), "Bearer kakao-access");
      return Response.json({
        id: 101,
        kakao_account: { profile: { nickname: "파도" } },
      });
    default:
      throw new Error("Unexpected external OAuth request");
  }
}

let now = Date.now();
async function fixture(t, socialProviders = providers) {
  now += 60000;
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(globalThis, "fetch", providerFetch);
  const app = await createApp({ origin, socialProviders });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const db = app.locals.db;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const get = (path, cookie = "") =>
    localFetch(base + path, { headers: { cookie }, redirect: "manual" });
  const post = (path, body, source = origin) =>
    localFetch(base + "/api/auth/" + path, {
      method: "POST",
      headers: { origin: source, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
    });
  async function begin(provider) {
    const response = await post("sign-in/social", { provider });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.redirect, false);
    assert.ok(!JSON.stringify(data).includes(providers[provider].clientSecret));
    const authorize = new URL(data.url);
    assert.equal(authorize.origin + authorize.pathname, endpoints[provider]);
    const params = authorize.searchParams;
    assert.equal(
      params.get("redirect_uri"),
      origin + "/api/auth/callback/" + provider,
    );
    assert.equal(params.get("client_id"), providers[provider].clientId);
    if (provider === "kakao")
      assert.equal(params.get("scope"), "profile_nickname");
    assert.equal(params.get("code_challenge_method"), "S256");
    assert.ok(params.get("code_challenge"));
    const state = params.get("state");
    assert.ok(state);
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.includes("kakao-workspace.state="));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    return (query = { code: provider + "-code" }, validCookie = true) =>
      get(
        "/api/auth/callback/" +
          provider +
          "?" +
          new URLSearchParams({ state, ...query }),
        validCookie ? cookie.split(";")[0] : "",
      );
  }
  async function login(provider) {
    const callback = await begin(provider);
    const result = await callback();
    assert.equal(result.status, 302);
    assert.equal(result.headers.get("location"), origin + "/");
    const cookie = result.headers
      .getSetCookie()
      .find((value) => value.includes("kakao-workspace.session_token="));
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /HttpOnly/i);
    const response = await get("/mission-api/me", cookie.split(";")[0]);
    assert.equal(response.status, 200);
    return response.json();
  }
  return { db, get, post, begin, login };
}

test("incomplete credentials disable a provider, and no secret is sent to the login screen", async (t) => {
  const config = socialCredentials({
    GOOGLE_CLIENT_ID: providers.google.clientId,
    GOOGLE_CLIENT_SECRET: "  ",
    KAKAO_CLIENT_ID: providers.kakao.clientId,
    KAKAO_CLIENT_SECRET: " " + providers.kakao.clientSecret + " ",
  });
  assert.deepEqual(config, { kakao: providers.kakao });
  const { get, post } = await fixture(t, config);
  assert.deepEqual(await (await get("/api/auth/providers")).json(), {
    google: false,
    kakao: true,
  });
  assert.equal(
    (await post("sign-in/social", { provider: "google" })).status,
    404,
  );
});

test("only same-origin sign in with fixed scopes, destination and provider is accepted", async (t) => {
  const { post } = await fixture(t);
  assert.equal(
    (
      await post(
        "sign-in/social",
        { provider: "google" },
        "https://other.example",
      )
    ).status,
    403,
  );
  for (const body of [
    { provider: "kakao", scopes: ["account_email"] },
    { provider: "google", callbackURL: "https://other.example/" },
    { provider: "google", idToken: { token: "x" } },
  ]) {
    const status = (await post("sign-in/social", body)).status;
    assert.ok([400, 403].includes(status), "invalid input returned " + status);
  }
});

test("cancellation and missing state cookie return to login without creating a member", async (t) => {
  const { db, begin } = await fixture(t);
  const cancel = await begin("kakao");
  const error = await cancel({ error: "access_denied" });
  const target = new URL(error.headers.get("location"));
  assert.equal(target.origin, origin);
  assert.equal(target.searchParams.get("social"), "error");
  assert.equal(target.searchParams.get("error"), "access_denied");
  const missing = await begin("google");
  const rejection = await missing({ code: "google-code" }, false);
  assert.match(rejection.headers.get("location"), /social=error/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM user").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM session").get().n, 0);
});

test("Google and Kakao issue isolated sessions and wallets without retaining tokens", async (t) => {
  const { db, login, post } = await fixture(t);
  const google = await login("google");
  const kakao = await login("kakao");
  assert.notEqual(google.id, kakao.id);
  assert.equal(google.name, "구름");
  assert.equal(kakao.name, "파도");
  assert.equal(google.credits, 3);
  assert.equal(kakao.credits, 3);
  db.prepare("UPDATE wallet SET credits=2 WHERE owner=?").run(kakao.id);
  const next = await login("kakao");
  assert.equal(next.id, kakao.id);
  assert.equal(next.credits, 2);
  const user = db
    .prepare("SELECT email,emailVerified FROM user WHERE id=?")
    .get(kakao.id);
  assert.match(user.email, /^[a-f0-9]{64}@kakao\.autokakao\.invalid$/);
  assert.equal(user.emailVerified, 0);
  assert.equal(
    (
      await post("sign-up/email", {
        email: user.email,
        name: "등록",
        password: randomUUID(),
      })
    ).status,
    400,
  );
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) n FROM account WHERE accessToken IS NOT NULL OR refreshToken IS NOT NULL OR idToken IS NOT NULL",
      )
      .get().n,
    0,
  );
});

test("Google never takes over a preexisting email and password account", async (t) => {
  const { db, post, begin } = await fixture(t);
  const signup = await post("sign-up/email", {
    email: googleEmail,
    name: "기존 회원",
    password: randomUUID(),
  });
  assert.ok(signup.ok);
  const callback = await begin("google");
  const result = await callback();
  assert.match(result.headers.get("location"), /error=account_not_linked/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM account").get().n, 1);
});
