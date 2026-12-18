import { createHash } from "node:crypto";
import express from "express";
import { z } from "zod";
import { capabilities } from "../backend/src/kakao/commands.ts";
import { enqueue, getJob } from "../backend/src/jobs.ts";
import {
  decodeProtocolImage,
  imageDescription,
} from "../backend/src/kakao/protocol-media.ts";
import {
  initWorkspace,
  rooms,
  runWorkspace,
  validSelect,
} from "./workspace-store.mjs";
import { mountCards } from "./workspace-cards.mjs";

const input = z.strictObject({
  command: z.enum(capabilities),
  user: z.literal("workspace").optional(),
  room: z.string().max(80).optional(),
  chatId: z.string().max(12).optional(),
  n: z.number().int().min(1).max(200).optional(),
  query: z.string().max(500).optional(),
  table: z.string().max(40).optional(),
  deep: z.boolean().optional(),
  transport: z.enum(["protocol", "window"]).optional(),
  requestId: z.uuid().optional(),
  text: z.string().max(10000).optional(),
  image: z.string().max(2_800_000).optional(),
  ...Object.fromEntries(
    ["me", "dryRun", "stage", "foreground", "keep"].map((k) => [
      k,
      z.boolean().optional(),
    ]),
  ),
});
function validate(m) {
  const target = rooms.find((r) => r.title === m.room);
  if (["read", "undo", "peek", "sql", "cols"].includes(m.command) && !target)
    return "대상 방을 선택해 주세요.";
  if (
    m.command === "grep" &&
    (!m.query?.trim() || m.query.trim().startsWith("--"))
  )
    return "검색어를 입력하세요.";
  if (m.command === "cols" && m.table && !/^[a-zA-Z_]\w*$/.test(m.table))
    return "표 이름을 확인해 주세요.";
  if (m.command === "sql" && (!m.query || !validSelect(m.query)))
    return "선택한 방의 chatLogs만 조회할 수 있습니다. SELECT, WHERE, ORDER BY, LIMIT를 사용하세요.";
  if (m.command === "send") {
    const dest = m.me
      ? rooms[1]
      : m.transport === "protocol"
        ? rooms.find((r) => r.id === m.chatId)
        : target;
    if (!dest || dest.status === "left")
      return "참여 중인 테스트 방을 선택하세요.";
    if (!m.text?.trim() && !m.image) return "메시지 또는 이미지를 입력하세요.";
    if (
      m.transport === "protocol" &&
      ((!m.dryRun && m.dryRun !== undefined && !m.requestId) ||
        m.stage ||
        (m.image && m.text?.trim()))
    )
      return "요청 ID와 전송 내용을 확인해 주세요. 텍스트와 이미지는 따로 보냅니다.";
  }
}
export function workspaceRouter(db) {
  const router = express.Router();
  const { init, deliver } = initWorkspace(db);
  const jobs = new Map();
  const receipt = db.prepare(
    "SELECT * FROM sample_receipts WHERE owner=? AND request=?",
  );
  const account = db.prepare("SELECT * FROM sample_state WHERE owner=?");
  router.use(express.json({ limit: "3mb", inflate: false }));
  router.use((req, res, next) => {
    init(req.owner);
    // Prune metadata independently from the shared in-process queue.
    for (const [id, entry] of jobs)
      if (Date.now() - entry.created > 1800000 || !getJob(id)) jobs.delete(id);
    next();
  });
  const missing = (res) =>
    res
      .status(404)
      .json({ error: "내 워크스페이스에서 결과를 찾을 수 없습니다." });
  function schedule(req, res, name, task) {
    const created = enqueue(name, task);
    jobs.set(created.id, { owner: req.owner, created: Date.now() });
    res.status(202).json(created);
  }
  router.get("/api/jobs", (req, res) => {
    const results = [];
    for (const [id, entry] of jobs)
      if (entry.owner === req.owner)
        results.push({ ...getJob(id), result: undefined });
    res.json(results.slice(-100).reverse());
  });
  router.get("/api/jobs/:id", (req, res) => {
    const { id } = req.params;
    return jobs.get(id)?.owner === req.owner
      ? res.json(getJob(id))
      : missing(res);
  });
  router.get("/api/protocol/session", (req, res) => {
    res.json({
      accountId: "workspace",
      platform: "workspace",
      encryptedSessionSaved: false,
      workspaceReady: !!account.get(req.owner).linked,
      savedAt: account.get(req.owner).linked,
      validity: "not-checked",
    });
  });
  router.post("/api/protocol/login", (req, res) => {
    if (req.body?.user !== "workspace") return missing(res);
    schedule(req, res, "protocol-login", async () => {
      db.prepare("UPDATE sample_state SET linked=? WHERE owner=?").run(
        new Date().toISOString(),
        req.owner,
      );
      return { connected: true, accountId: "workspace" };
    });
  });
  router.get("/api/protocol/receipts/:id", (req, res) => {
    const match = receipt.get(req.owner, req.params.id);
    return match ? res.json(JSON.parse(match.receipt)) : missing(res);
  });
  router.get("/api/photos/:id", (req, res) => {
    const row = db
      .prepare(
        "SELECT mime,image FROM sample_chat WHERE owner=? AND id=? AND image IS NOT NULL",
      )
      .get(req.owner, req.params.id);
    if (!row) return missing(res);
    res
      .set("Content-Security-Policy", "default-src 'none'; sandbox")
      .type(row.mime)
      .send(Buffer.from(row.image));
  });
  router.post("/api/reset", (req, res) => {
    if (req.body?.confirm !== "reset-conversations")
      return res.status(400).json({ error: "초기화 확인이 필요합니다." });
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const t of [
        "sample_chat",
        "sample_state",
        "sample_input",
        "sample_receipts",
        "workspace_deals",
      ])
        db.prepare("DELETE FROM " + t + " WHERE owner=?").run(req.owner);
      init(req.owner);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    for (const [id, entry] of jobs)
      if (entry.owner === req.owner) jobs.delete(id);
    res.json({ ok: true });
  });
  router.post("/api/jobs", (req, res) => {
    const parsed = input.safeParse(req.body);
    const error = parsed.success
      ? validate(parsed.data)
      : "입력값을 확인하세요. 조회는 최대 200건, 이미지는 2MB까지 가능합니다.";
    if (error) return res.status(400).json({ error });
    const owner = req.owner,
      m = parsed.data;
    let image;
    if (m.image) {
      try {
        image = decodeProtocolImage(m.image);
        if (
          m.command !== "send" ||
          image.size > 2097152 ||
          image.width * image.height > 24e6
        )
          throw Error();
      } catch {
        return res
          .status(400)
          .json({ error: "2MB 이하의 PNG 또는 JPEG 이미지를 선택하세요." });
      }
    }
    schedule(req, res, m.command, async () => {
      if (m.command !== "send" || m.transport !== "protocol")
        return runWorkspace(db, owner, m, deliver, image);
      const chatId = m.me ? "102" : m.chatId;
      const base = {
        transport: "protocol",
        accountId: "workspace",
        chatId,
        title: rooms.find((r) => r.id === chatId).title,
        characters: m.text?.length || 0,
        scope: "테스트 방",
        media: image ? imageDescription(image) : undefined,
      };
      if (m.dryRun !== false)
        return { ...base, status: "dry-run", messagesSent: 0 };
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([chatId, m.text, image?.sha256]))
        .digest("hex");
      const old = receipt.get(owner, m.requestId);
      if (old) {
        if (old.fingerprint !== fingerprint)
          throw Error("같은 요청 ID로 내용을 변경할 수 없습니다.");
        return { ...JSON.parse(old.receipt), replayed: true };
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        const id = deliver(owner, m.text, chatId, image);
        const saved = db
          .prepare(
            "SELECT text,image FROM sample_chat WHERE owner=? AND room=? AND author=1 AND id=?",
          )
          .get(owner, chatId, id);
        if (
          !saved ||
          (saved.text || "") !== (m.text || "") ||
          (image &&
            createHash("sha256").update(saved.image).digest("hex") !==
              image.sha256)
        )
          throw Error("메시지 저장을 확인하지 못했습니다.");
        const result = {
          ...base,
          status: "sent",
          logId: String(id),
          requestId: m.requestId,
          verifiedBy: "server-log",
          sentAt: Date.now(),
        };
        db.prepare("INSERT INTO sample_receipts VALUES(?,?,?,?)").run(
          owner,
          m.requestId,
          fingerprint,
          JSON.stringify(result),
        );
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    });
  });
  mountCards(router, { db, deliver });
  return router;
}
