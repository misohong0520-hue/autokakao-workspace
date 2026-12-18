/** 웹 요청 진입점: 입력 검증 → 순차 작업 큐 → 로컬 엔진 또는 창 없는 전송 worker.
 * 오래 걸리는 명령은 HTTP 202와 작업 ID를 먼저 반환하고, 최종 결과는 별도 조회한다. */
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server } from "socket.io";
import { brandconnectRouter } from "./brandconnect/routes";
import { z } from "zod";
import { run, capabilities } from "./kakao/engine";
import { enqueue, events, getJob, listJobs } from "./jobs";
import { decodeProtocolImage } from "./kakao/protocol-media";
import {
  accountIdSchema,
  chatIdSchema,
  connectProtocol,
  protocolSessionStatus,
  protocolRequestFingerprint,
  readProtocolReceipt,
  sendProtocol,
} from "./kakao/protocol";

const app = express(),
  port = Number(process.env.KAKAO_API_PORT ?? 3001);
// 본인 PC의 관리 화면을 위한 호스트·출처 제한이다. 원격 서비스용 사용자 인증은 별도로 없다.
const origins = new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);
app.use((req, res, next) => {
  if (
    ![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host ?? "")
  )
    return void res.status(403).json({ error: "허용되지 않은 호스트입니다." });
  if (req.headers.origin && !origins.has(req.headers.origin))
    return void res.status(403).json({ error: "허용되지 않은 출처입니다." });
  next();
});
app.use(cors({ origin: [...origins] }));
app.use(express.json({ limit: "24mb" }));
app.use("/api/brandconnect", brandconnectRouter);
app.get("/api/health", (_req, res) =>
  res.json({
    ok: true,
    engine: "node-native",
    platform: process.platform,
    capabilities,
    sendTransports: ["window", "protocol"],
  }),
);
app.get("/api/jobs", (_req, res) => res.json(listJobs()));
app.get("/api/jobs/:id", (req, res) => {
  const job = getJob(req.params.id);
  if (!job)
    return void res.status(404).json({ error: "작업을 찾을 수 없습니다." });
  res.json(job);
});
const schema = z
  .object({
    command: z.enum(capabilities),
    user: accountIdSchema.optional(),
    room: z.string().min(1).optional(),
    chatId: chatIdSchema.optional(),
    transport: z.enum(["window", "protocol"]).optional(),
    requestId: z.uuid().optional(),
    n: z.number().int().positive().optional(),
    query: z.string().optional(),
    table: z.string().optional(),
    deep: z.boolean().optional(),
    me: z.boolean().optional(),
    text: z.string().optional(),
    image: z
      .string()
      .max(22 * 1024 * 1024)
      .optional(),
    stage: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    foreground: z.boolean().optional(),
    keep: z.boolean().optional(),
  })
  .strict();
// send 요청은 기본 미발송이다. 실제 발송은 dryRun:false를 명시한 경우에만 접수한다.
app.post("/api/jobs", (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success)
    return void res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  if (
    ["read", "undo", "sql", "cols", "peek"].includes(data.command) &&
    !data.room
  )
    return void res.status(400).json({ error: "대상 방을 선택하세요." });
  if (data.command === "grep" && !data.query)
    return void res.status(400).json({ error: "검색어를 입력하세요." });
  if (data.command === "sql" && !data.query)
    return void res.status(400).json({ error: "조회 SQL을 입력하세요." });
  if (
    data.command === "send" &&
    ((!data.room &&
      !data.me &&
      !(data.transport === "protocol" && data.chatId)) ||
      (!data.text && !data.image))
  )
    return void res
      .status(400)
      .json({ error: "전송할 방과 내용을 입력하세요." });
  // 창 없는 전송은 계정 + 방 ID에 묶고, 실제 요청 UUID와 내용 해시로 중복을 차단한다.
  // 텍스트와 이미지를 각각 전송해 한 요청에서 몇 건이 발송됐는지 모호해지지 않게 한다.
  if (data.command === "send" && data.transport === "protocol") {
    if (!data.user || (!data.me && !data.chatId))
      return void res.status(400).json({
        error: "전송할 계정과 정확한 방 ID가 필요합니다. 방을 다시 선택하세요.",
      });
    if (
      Boolean(data.text?.trim()) === Boolean(data.image) ||
      (data.text?.length ?? 0) > 10000
    )
      return void res.status(400).json({
        error:
          "텍스트(10,000자 이하) 또는 이미지 1장 중 하나를 선택해 각각 전송하세요.",
      });
    if (data.stage || data.foreground)
      return void res.status(400).json({
        error:
          "입력만 하기와 창 앞으로 가져오기는 열린 채팅창 방식을 선택하세요.",
      });
    if (data.image) {
      try {
        decodeProtocolImage(data.image);
      } catch (error) {
        return void res
          .status(400)
          .json({
            error:
              (error as { code?: string }).code === "image_too_large"
                ? "이미지는 16MB 이하여야 합니다."
                : "올바른 PNG 또는 JPEG 이미지를 선택하세요.",
          });
      }
    }
    if (data.dryRun === false && !data.requestId)
      return void res
        .status(400)
        .json({ error: "실제 전송에는 중복 방지 요청 ID가 필요합니다." });
    const request = {
      user: data.user,
      chatId: data.chatId,
      me: data.me,
      text: data.text ?? "",
      image: data.image,
      dryRun: data.dryRun !== false,
      requestId: data.requestId,
    };
    const options =
      data.dryRun === false
        ? {
            key: `protocol:${data.user}:${data.requestId}`,
            fingerprint: protocolRequestFingerprint(request),
          }
        : undefined;
    return void res
      .status(202)
      .json(enqueue("send", () => sendProtocol(request), options));
  }
  // 나머지 명령은 CLI 인자로 바꿔 기존 Node 엔진을 재사용한다.
  // 열린 창 전송의 이미지 임시 파일은 성공·실패 모두 finally에서 정리한다.
  const job = enqueue(data.command, async () => {
    const args: string[] = [];
    let temporary: string | undefined;
    try {
      if (data.user) args.push("--user", data.user);
      if (data.n) args.push("--n", String(data.n));
      if (data.deep) args.push("--deep");
      if (["read", "undo", "sql", "cols", "peek"].includes(data.command))
        args.push(data.room!);
      if (data.command === "sql" || data.command === "grep")
        args.push(data.query!);
      if (data.command === "cols" && data.table) args.push(data.table);
      if (data.command === "send") {
        if (data.me) args.push("--me");
        else args.push(data.room!);
        if (data.text) args.push(data.text);
        if (data.stage) args.push("--stage");
        if (data.dryRun !== false) args.push("--dry-run");
        if (data.foreground) args.push("--fg");
        if (data.keep !== false) args.push("--keep");
        if (data.image) {
          const match = data.image.match(
            /^data:image\/(png|jpeg);base64,([a-zA-Z0-9+/=\r\n]+)$/,
          );
          if (!match) throw new Error("PNG 또는 JPEG 이미지를 선택하세요.");
          const bytes = Buffer.from(match[2], "base64");
          if (bytes.length > 16 * 1024 * 1024)
            throw new Error("이미지는 16MB 이하여야 합니다.");
          if (!(
            bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" ||
            bytes.subarray(0, 3).toString("hex") === "ffd8ff"
          ))
            throw new Error("이미지 형식이 올바르지 않습니다.");
          temporary = await mkdtemp(join(tmpdir(), "kakao-web-send-"));
          const file = join(
            temporary,
            `image.${match[1] === "jpeg" ? "jpg" : "png"}`,
          );
          await writeFile(file, bytes);
          args.push("--image", file);
        }
      }
      return await run(data.command, args);
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  });
  res.status(202).json(job);
});
// 암호화 인증 파일의 존재만 확인한다. 실제 서버 접속 유효성은 미발송 테스트에서 확인한다.
app.get("/api/protocol/session", async (req, res) => {
  const parsed = z
    .object({ user: accountIdSchema.optional() })
    .strict()
    .safeParse(req.query);
  if (!parsed.success)
    return void res
      .status(400)
      .json({ error: "계정 식별자가 올바르지 않습니다." });
  res
    .set("Cache-Control", "no-store")
    .json(await protocolSessionStatus(parsed.data.user));
});
app.post("/api/protocol/login", (req, res) => {
  const parsed = z
    .object({ user: accountIdSchema })
    .strict()
    .safeParse(req.body);
  if (!parsed.success)
    return void res
      .status(400)
      .json({ error: "연결할 계정 식별자가 필요합니다." });
  const user = parsed.data.user;
  res.status(202).json(
    enqueue("protocol-login", () => connectProtocol(user), {
      key: `login:${user}`,
      fingerprint: user,
      reuseCompleted: false,
    }),
  );
});
app.get("/api/protocol/receipts/:id", async (req, res) => {
  const parsed = z
    .object({ user: accountIdSchema, id: z.uuid() })
    .safeParse({ user: req.query.user, id: req.params.id });
  if (!parsed.success)
    return void res.status(400).json({ error: "계정과 요청 ID를 확인하세요." });
  const receipt = await readProtocolReceipt(parsed.data.user, parsed.data.id);
  if (!receipt)
    return void res
      .status(404)
      .json({ error: "아직 저장된 전송 결과가 없습니다." });
  res.set("Cache-Control", "no-store").json(receipt);
});
app.get("/api/briefings", async (_req, res) => {
  const { db } = await import("../../scripts/briefing/store");
  const jobs = await db.briefingJob.findMany({
    orderBy: { day: "desc" },
    take: 14,
    select: {
      id: true,
      day: true,
      state: true,
      error: true,
      summary: true,
      cards: {
        select: { id: true, position: true, title: true, state: true },
        orderBy: { position: "asc" },
      },
    },
  });
  res.json(jobs);
});
app.get("/api/cards/:id.png", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return void res.sendStatus(400);
  const { db } = await import("../../scripts/briefing/store");
  const card = await db.briefingCard.findUnique({
    where: { id },
    select: { png: true },
  });
  if (!card) return void res.sendStatus(404);
  res.type("png").set("Cache-Control", "no-store").send(Buffer.from(card.png));
});
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) =>
    res
      .status(
        Number.isInteger((err as Error & { status?: number }).status) &&
          (err as Error & { status: number }).status >= 400 &&
          (err as Error & { status: number }).status <= 599
          ? (err as Error & { status: number }).status
          : 500,
      )
      .json({
        error: err.message
          .replace(/postgres(?:ql)?:\/\/\S+/gi, "[DB]")
          .slice(0, 1000),
      }),
);
const server = createServer(app);
const io = new Server(server, {
  cors: { origin: [...origins] },
  allowRequest: (req, callback) =>
    callback(null, !req.headers.origin || origins.has(req.headers.origin)),
});
// 실시간 이벤트에는 진행 상태만 담는다. 큰 조회 결과는 GET /api/jobs/:id로 가져온다.
events.on("job", (job) => io.emit("job", job));
server.listen(port, "127.0.0.1", () =>
  console.log(`Kakao Node API: http://127.0.0.1:${port}`),
);
