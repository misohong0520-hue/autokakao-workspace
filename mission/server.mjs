import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { betterAuth } from "better-auth";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { getMigrations } from "better-auth/db/migration";
import { z } from "zod";
import { mountPayments } from "./payments.mjs";
import { vertexGenerator } from "./vertex.mjs";
import { socialCredentials, socialOptions } from "./auth-social.mjs";
import { macVersion, macFilename } from "./mac-installer.mjs";
import { createPcRelay } from "./pc-relay.mjs";

const defaultOrigin = "http://127.0.0.1:3000";
const feedback = z.strictObject({
  area: z.enum(["전체", "대화 조회·검색", "메시지 전송", "카드뉴스·핫딜", "인증", "결제", "AI", "기타"]),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(1000),
});
const draft = z.strictObject({
  text: z.string().max(2000).trim().min(1),
  mode: z.enum(["notice", "polish", "summary"]),
  requestId: z.uuid(),
});
const fail = (res, status, error) => res.status(status).json({ error });
const randomSecret = () => randomBytes(48).toString("hex");

export async function createApp({
  origin = defaultOrigin,
  workspace = false,
  sampleWorkspace = false,
  dbPath = ":memory:",
  secret = randomSecret(),
  socialProviders = {},
  generate,
  clientKey,
  secretKey,
  fetchImpl,
} = {}) {
  const app = express();
  const db = new DatabaseSync(dbPath);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON;",
  );
  const auth = betterAuth({
    appName: "카카오톡 워크스페이스",
    database: db,
    secret,
    baseURL: origin,
    trustedOrigins: [origin],
    ...socialOptions(origin, secret, socialProviders),
    advanced: { cookiePrefix: "kakao-workspace" },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    session: { expiresIn: 7 * 86400 },
    rateLimit: { enabled: true, window: 60, max: 120 },
    telemetry: { enabled: false },
    logger: {
      level: "error",
      log: () => console.error("Account request failed"),
    },
  });
  await (await getMigrations(auth.options)).runMigrations();
  db.exec(`
    CREATE TABLE IF NOT EXISTS wallet(owner TEXT PRIMARY KEY,credits INTEGER NOT NULL CHECK(credits>=0));
    CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,owner TEXT NOT NULL,area TEXT NOT NULL,
      rating INTEGER NOT NULL,comment TEXT NOT NULL,createdAt TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS feedback_user ON feedback(owner,createdAt);
    CREATE TABLE IF NOT EXISTS usage(owner TEXT NOT NULL, requestId TEXT NOT NULL, createdAt INTEGER NOT NULL,
      done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,requestId));
    CREATE INDEX IF NOT EXISTS reserved ON usage(owner,done,createdAt);
  `);
  app.locals.db = db;
  const installerPath=resolve(process.env.MISSION_PC_INSTALLER??fileURLToPath(new URL('./downloads/AutokakaoSetup.exe',import.meta.url)));
  const macInstallerPath=resolve(process.env.MISSION_MAC_INSTALLER??fileURLToPath(new URL('./downloads/'+macFilename,import.meta.url)));
  const pc = workspace ? createPcRelay(db) : null;
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (
      req.get("Origin") !== origin &&
      (req.get("Origin") || !["GET", "HEAD"].includes(req.method))
    )
      return fail(res, 403, "워크스페이스 주소를 확인하세요.");
    if (req.method === "POST" && !req.is("application/json"))
      return fail(res, 400, "JSON 본문이 필요합니다.");
    next();
  });

  const handler = toNodeHandler(auth);
  app.get("/api/auth/providers", (_req, res) =>
    res.json({ google: !!socialProviders.google, kakao: !!socialProviders.kakao }),
  );
  app.post(
    [
      "/api/auth/sign-up/email",
      "/api/auth/sign-in/email",
      "/api/auth/sign-in/social",
      "/api/auth/sign-out",
    ],
    handler,
  );
  app.get("/api/auth/get-session", handler);
  app.get(["/api/auth/callback/google", "/api/auth/callback/kakao"], handler);
  const api = express.Router();
  app.use("/mission-api", api);
  api.get("/health", (_req, res) =>
    res.json({ ok: db.prepare("SELECT 1 as ok").get().ok === 1 }),
  );
  api.get('/pc-installer',(_req,res)=>{
    if(!workspace||!existsSync(installerPath))return fail(res,503,'설치 프로그램을 준비 중입니다. 잠시 후 다시 시도하세요.');
    res.download(installerPath,'AutokakaoSetup.exe');
  });
  api.get('/pc-installer/status',(_req,res)=>res.json({
    available:workspace&&existsSync(installerPath),
    macArm64Available:false,
    macArm64Version:macVersion,
  }));
  const balance = db.prepare("SELECT credits FROM wallet WHERE owner=?");
  if (pc) api.use("/pc-agent", pc.agent);
  const payReady =
    /^test_ck_[a-zA-Z0-9_-]+$/.test(clientKey) &&
    /^test_sk_[a-zA-Z0-9_-]+$/.test(secretKey);
  api.use(async (req, res, next) => {
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
    if (!session) return fail(res, 401, "워크스페이스 로그인이 필요합니다.");
    req.owner = session.user.id;
    req.memberName = session.user.name;
    req.memberSession = session.session.id;
    db.prepare("INSERT OR IGNORE INTO wallet VALUES(?,3)").run(req.owner);
    next();
  });
  // Require the same Kakao membership as pairing, even for HEAD and Range.
  // This also works before the member has registered a computer.
  api.get('/pc-installer/mac-arm64',(req,res)=>{
    if(!pc?.canPair(req.owner))return fail(res,403,'설치 프로그램을 받으려면 카카오로 로그인하세요.');
    return fail(res,410,'Mac 버전은 지원하지 않습니다. Windows 버전을 이용하세요.');
  });

  if (workspace) {
    api.use("/pc", pc.member);
    if (sampleWorkspace) {
      const { workspaceRouter } = await import("./workspace.mjs");
      api.use("/workspace", workspaceRouter(db));
    } else {
      api.use("/workspace", express.json({ limit: "24mb", inflate: false }), pc.forward);
    }
  }
  api.use(express.json({ limit: "16kb" }));
  api.get("/me", (req, res) =>
    res.json({
      id: req.owner,
      name: req.memberName,
      credits: balance.get(req.owner).credits,
      aiReady: !!generate,
      payReady,
    }),
  );
  api.get("/feedback", (req, res) => {
    const items = db
      .prepare(
        "SELECT id,area,rating,comment,createdAt FROM feedback WHERE owner=? ORDER BY createdAt DESC LIMIT 10",
      )
      .all(req.owner);
    res.json({ items });
  });
  api.post("/feedback", (req, res) => {
    const input = feedback.safeParse(req.body);
    if (!input.success)
      return fail(res, 400, "항목, 별점, 의견을 확인해 주세요.");
    const recent = db
      .prepare(
        "SELECT COUNT(*) AS n FROM feedback WHERE owner=? AND createdAt>?",
      )
      .get(req.owner, new Date(Date.now() - 60000).toISOString());
    if (recent.n >= 8)
      return fail(res, 429, "피드백이 많습니다. 잠시 후 다시 시도해 주세요.");
    const id = randomUUID(),
      createdAt = new Date().toISOString();
    const { area, rating, comment } = input.data;
    db.prepare("INSERT INTO feedback VALUES(?,?,?,?,?,?)").run(
      id,
      req.owner,
      area,
      rating,
      comment,
      createdAt,
    );
    res.status(201).json({ id, area, rating, comment, createdAt });
  });
  // Reserve without charging so a provider failure or process restart cannot lose a credit.
  const pending = db.prepare(
    "SELECT COUNT(*) AS n FROM usage WHERE owner=? AND done=0",
  );
  const release = db.prepare(
    "DELETE FROM usage WHERE owner=? AND requestId=? AND done=0",
  );
  api.post("/draft", async (req, res) => {
    const input = draft.safeParse(req.body);
    if (!input.success)
      return fail(res, 400, "작업 유형과 원문 1~2,000자를 확인해 주세요.");
    if (!generate) return fail(res, 503, "AI 연결 설정을 확인해 주세요.");
    const { requestId, text, mode } = input.data,
      owner = req.owner;
    const now = Date.now();
    db.prepare(
      "DELETE FROM usage WHERE owner=? AND done=0 AND createdAt<?",
    ).run(owner, now - 120000);
    if (
      db
        .prepare("SELECT 1 FROM usage WHERE owner=? AND requestId=?")
        .get(owner, requestId)
    )
      return fail(res, 409, "이미 처리 중이거나 완료된 요청입니다.");
    if (balance.get(owner).credits <= pending.get(owner).n)
      return fail(
        res,
        402,
        "사용 가능한 횟수가 없습니다. 처리 중인 요청 또는 잔여 횟수를 확인해 주세요.",
      );
    db.prepare(
      "INSERT INTO usage(owner,requestId,createdAt) VALUES(?,?,?)",
    ).run(owner, requestId, now);
    let result;
    try {
      result = z
        .string()
        .trim()
        .min(1)
        .max(6000)
        .parse(await generate({ text, mode }));
    } catch (error) {
      release.run(owner, requestId);
      console.warn(
        "Draft unavailable",
        Number(error?.status) || error?.name || "provider",
      );
      return fail(
        res,
        502,
        "AI가 문장을 완성하지 못했습니다. 이용 횟수는 차감되지 않았습니다.",
      );
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const mark = db
        .prepare(
          "UPDATE usage SET done=1 WHERE owner=? AND requestId=? AND done=0",
        )
        .run(owner, requestId);
      if (!mark.changes) throw Error("Draft expired");
      db.prepare("UPDATE wallet SET credits=credits-1 WHERE owner=?").run(
        owner,
      );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      release.run(owner, requestId);
      throw e;
    }
    res.json({ text: result, credits: balance.get(owner).credits });
  });
  mountPayments(api, { db, clientKey, secretKey, fetchImpl });
  app.use((_req, res) => fail(res, 404, "경로를 찾을 수 없습니다."));
  app.use((err, _req, res, _next) => {
    if (err.status === 413) return fail(res, 413, "입력 내용이 너무 깁니다.");
    if (err.status === 400) return fail(res, 400, "입력 형식을 확인해 주세요.");
    console.error("Mission API failed", err.name);
    fail(res, 500, "요청 처리에 실패했습니다. 잠시 후 다시 시도해 주세요.");
  });
  return app;
}

const file = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === file) {
  const here = dirname(file),
    env = join(here, ".env");
  if (existsSync(env)) process.loadEnvFile(env);
  const dir = resolve(process.env.MISSION_DATA_DIR || join(here, ".data"));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const key = join(dir, "auth.key");
  if (!existsSync(key))
    writeFileSync(key, randomSecret(), { mode: 0o600, flag: "wx" });
  const app = await createApp({
    origin: process.env.MISSION_ORIGIN || defaultOrigin,
    workspace: process.env.MISSION_WORKSPACE === "hosted",
    dbPath: join(dir, "mission.sqlite"),
    secret: readFileSync(key, "utf8").trim(),
    socialProviders: socialCredentials(process.env),
    clientKey: process.env.TOSS_CLIENT_KEY,
    secretKey: process.env.TOSS_SECRET_KEY,
    generate: vertexGenerator(process.env),
  });
  const server = app.listen(3173, "127.0.0.1", () =>
    console.log("Workspace account API ready on 127.0.0.1:3173"),
  );
  const shutdown = () =>
    server.close(() => {
      app.locals.db.close();
      process.exit(0);
    });
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
