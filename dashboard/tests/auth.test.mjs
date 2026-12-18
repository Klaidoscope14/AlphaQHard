// Sign-in and permissions, against the real production build with a fake
// Cognito and a fake backend. Run `npm run build` first, then `npm test`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const listen = (handler) =>
  new Promise((ok) => {
    const s = createServer(handler).listen(0, "127.0.0.1", () => ok({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
const read = async (req) => {
  let b = "";
  for await (const c of req) b += c;
  return b;
};

const real = await generateKeyPair("RS256");
const forged = await generateKeyPair("RS256");
const CLIENT = "client-1";
let idp, backend, app, child;
const seen = []; // what our services received
let nextToken = "";
let tokenRequest = null;

function token(claims = {}, { key = real.privateKey, aud = CLIENT, iss = idp.url, exp = "1h" } = {}) {
  return new SignJWT({ token_use: "id", email: "asha@acme.test", "custom:tenant": "acme", "cognito:groups": ["admin"], ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuedAt()
    .setIssuer(iss)
    .setAudience(aud)
    .setExpirationTime(exp)
    .sign(key);
}
const call = (path, { cookie, ...init } = {}) =>
  fetch(app + path, { redirect: "manual", ...init, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) } });
const as = async (claims, opts) => `aq_session=${await token(claims, opts)}`;

async function startApp(env) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const url = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [".next/standalone/server.js"], {
    env: { PATH: process.env.PATH, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", ...env(url) },
    stdio: "inherit",
  });
  for (let i = 0; ; i++) {
    if ((await fetch(url + "/healthz").catch(() => null))?.ok) return { proc, url };
    if (i > 100) throw new Error("dashboard did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
}

before(async () => {
  const jwk = { ...(await exportJWK(real.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  idp = await listen(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/.well-known/jwks.json") return res.end(JSON.stringify({ keys: [jwk] }));
    if (req.url === "/oauth2/token") {
      tokenRequest = new URLSearchParams(await read(req));
      return res.end(JSON.stringify({ id_token: nextToken }));
    }
    res.writeHead(404).end();
  });
  backend = await listen(async (req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: await read(req) });
    res.setHeader("content-type", "application/json");
    res.end('{"ok":true}');
  });
  const started = await startApp((url) => ({
    COGNITO_ISSUER: idp.url, COGNITO_CLIENT_ID: CLIENT, COGNITO_DOMAIN: idp.url, APP_URL: url, AQ_API_KEY: "internal",
    DEMO_TENANT: "demo",
    NOTIFY_API_URL: backend.url, AI_API_URL: backend.url, COST_API_URL: backend.url, LIMIT_API_URL: backend.url, CONTROL_API_URL: backend.url, ACCOUNT_API_URL: backend.url,
  }));
  app = started.url;
  child = started.proc;
});
after(() => {
  child?.kill();
  idp.s.close();
  backend.s.close();
});

test("without sign-in: pages go to sign-in, data is refused", async () => {
  const page = await call("/control?x=1");
  assert.equal(page.status, 307);
  assert.equal(new URL(page.headers.get("location"), app).searchParams.get("next"), "/control?x=1");
  assert.equal((await call("/api/costs")).status, 401);
  assert.equal((await call("/api/control/manage", { method: "POST", body: "{}" })).status, 401);
  assert.equal(seen.length, 0);
});

test("forged, expired and foreign tokens are refused", async () => {
  for (const cookie of [
    await as({}, { key: forged.privateKey }),
    await as({}, { exp: "-1m" }),
    await as({}, { aud: "another-app" }),
    await as({}, { iss: "https://evil.test" }),
    await as({ token_use: "access" }),
    await as({ "custom:tenant": undefined }),
    "aq_session=junk",
  ]) {
    assert.equal((await call("/api/costs", { cookie })).status, 401);
  }
  assert.equal(seen.length, 0);
});

test("the customer always comes from the sign-in", async () => {
  const cookie = await as();
  seen.length = 0;
  assert.equal((await call("/api/costs?tenant=victim", { cookie })).status, 200);
  assert.equal(new URL(seen[0].url, "http://x").searchParams.getAll("tenant").join(), "acme");
  assert.equal(seen[0].headers["x-api-key"], "internal");
  await call("/api/control/manage", { cookie, method: "POST", body: JSON.stringify({ tenant: "victim", app: "a", action: "stop" }) });
  assert.equal(JSON.parse(seen[1].body).tenant, "acme");
  assert.equal(seen[1].headers["x-aq-user"], "asha@acme.test");
  assert.equal(seen[1].headers["x-aq-roles"], "admin");
});

test("viewers can look but not change anything", async () => {
  const cookie = await as({ "cognito:groups": ["viewer"] });
  assert.equal((await call("/api/limits/state", { cookie })).status, 200);
  seen.length = 0;
  const changes = [
    ["POST", "/api/control/manage"], ["POST", "/api/control/resolve"], ["PUT", "/api/limits/budgets"], ["DELETE", "/api/limits/budgets?app=a"],
    ["PUT", "/api/ai/settings"], ["POST", "/api/connect/start"], ["POST", "/api/connect/apps"], ["PUT", "/api/connect/apps"],
    ["POST", "/api/connect/disconnect"], ["GET", "/api/connect/apps"],
    ["GET", "/api/channels"], ["PUT", "/api/channels"], ["DELETE", "/api/channels?kind=slack"], ["POST", "/api/channels/test"],
    ["GET", "/api/team"], ["PUT", "/api/team"], ["DELETE", "/api/team?email=a@b.test"], ["PUT", "/api/prices"], ["GET", "/api/connect/discover"],
    ["POST", "/api/alerts/dismiss"],
  ];
  for (const [method, path] of changes) {
    const r = await call(path, { cookie, method, body: ["POST", "PUT"].includes(method) ? "{}" : undefined });
    assert.equal(r.status, 403, `${method} ${path}`);
  }
  assert.equal(seen.length, 0);
});

test("public pages need no sign-in, and visitors can enter the demo", async () => {
  for (const path of ["/", "/product", "/how-it-works", "/security"]) assert.equal((await call(path)).status, 200, path);
  assert.equal((await call("/overview")).status, 307);
  assert.equal(new URL((await call("/welcome")).headers.get("location"), app).pathname, "/");
  const enter = await call("/demo");
  assert.equal(enter.headers.get("location"), "/overview");
  assert.match(enter.headers.get("set-cookie"), /aq_demo=1;.*HttpOnly/i);
  const leave = await call("/demo/exit", { cookie: "aq_demo=1" });
  assert.equal(leave.headers.get("location"), "/");
  assert.match(leave.headers.get("set-cookie"), /aq_demo=;/);
});

test("demo visitors see only the made-up data and change nothing", async () => {
  const cookie = "aq_demo=1";
  seen.length = 0;
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/costs?tenant=acme", { cookie })).status, 200);
  assert.equal(seen.length, 1, "one question to our services, however many visitors");
  assert.equal(new URL(seen[0].url, "http://x").searchParams.getAll("tenant").join(), "demo");
  seen.length = 0;
  for (const [method, path] of [
    ["POST", "/api/control/manage"], ["PUT", "/api/limits/budgets"], ["DELETE", "/api/limits/budgets?app=a"], ["POST", "/api/alerts/dismiss"],
    ["POST", "/api/loops/stop"], ["POST", "/api/tests"], ["POST", "/api/changes/undo"], ["PUT", "/api/prices"], ["POST", "/api/rollback"],
    ["GET", "/api/channels"], ["GET", "/api/team"], ["GET", "/api/connect/apps"],
  ]) {
    const r = await call(path, { cookie, method, body: ["POST", "PUT"].includes(method) ? "{}" : undefined });
    assert.equal(r.status, 403, `${method} ${path}`);
  }
  assert.equal(seen.length, 0);
  // "Why?" works, but never asks the AI, and never about another customer.
  const why = await call("/api/ai/explain", { cookie, method: "POST", body: JSON.stringify({ tenant: "acme", use_ai: true, current_minutes: 15 }) });
  assert.equal(why.status, 200);
  assert.deepEqual(JSON.parse(seen[0].body), { tenant: "demo", use_ai: false, current_minutes: 15, baseline_minutes: 60 });
});

test("full sign-in with Cognito", async () => {
  const start = await call("/auth/login?next=/control");
  const to = new URL(start.headers.get("location"));
  assert.equal(to.pathname, "/oauth2/authorize");
  const cookie = start.headers.get("set-cookie").split(";")[0];
  nextToken = await token();

  const wrong = await call("/auth/callback?code=c&state=someone-elses", { cookie });
  assert.equal(wrong.status, 400);
  assert.equal((await call(`/auth/callback?code=c&state=${to.searchParams.get("state")}`)).status, 400);

  const done = await call(`/auth/callback?code=c1&state=${to.searchParams.get("state")}`, { cookie });
  assert.equal(done.status, 307);
  assert.equal(new URL(done.headers.get("location")).pathname, "/control");
  assert.equal(tokenRequest.get("code"), "c1");
  assert.ok(tokenRequest.get("code_verifier").length >= 43);
  const session = done.headers.getSetCookie().find((c) => c.startsWith("aq_session="));
  assert.match(session, /HttpOnly/i);
  assert.match(session, /SameSite=lax/i);
  const me = await (await call("/api/me", { cookie: session.split(";")[0] })).json();
  // Someone who tried the demo first must not stay in it after signing in.
  assert.ok(done.headers.getSetCookie().some((c) => c.startsWith("aq_demo=;")));
  const again = await call("/auth/login", { cookie: session.split(";")[0] });
  assert.equal(new URL(again.headers.get("location")).pathname, "/overview");
  assert.deepEqual(me, { user: "asha@acme.test", admin: true, canSignOut: true, demo: false });
});

test("sign-in never returns to another site", async () => {
  for (const next of ["https://evil.test", "//evil.test", "/\\evil.test"]) {
    const start = await call(`/auth/login?next=${encodeURIComponent(next)}`);
    const cookie = start.headers.get("set-cookie").split(";")[0];
    const state = new URL(start.headers.get("location")).searchParams.get("state");
    const done = await call(`/auth/callback?code=c&state=${state}`, { cookie });
    assert.equal(done.headers.get("location").replace(app, ""), "/overview", next);
  }
});

test("without sign-in settings the production dashboard is locked", async () => {
  const bare = await startApp(() => ({}));
  try {
    assert.equal((await fetch(bare.url + "/")).status, 200);
    assert.equal((await fetch(bare.url + "/overview")).status, 503);
    assert.equal((await fetch(bare.url + "/api/costs")).status, 401);
  } finally {
    bare.proc.kill();
  }
});
