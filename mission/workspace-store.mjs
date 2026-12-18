import { DatabaseSync } from "node:sqlite";
import { join, basename } from "node:path";
import { createRunner } from "../backend/src/kakao/commands.ts";

export const rooms = [
  { id: "101", title: "프로젝트 스터디", people: 4, status: "listed" },
  { id: "102", title: "나와의 채팅", people: 1, status: "listed" },
  {
    id: "103",
    title: "주말 독서 모임",
    people: 3,
    status: "metadata-available",
  },
  { id: "104", title: "지난 학기 공지", people: 8, status: "left" },
];
const names = [
  ["1", "나"],
  ["2", "지우"],
  ["3", "민준"],
  ["4", "서연"],
];
const starter = [
  [
    "101",
    2,
    "금요일 오후 3시에 프로젝트 시연을 시작해요. 맡은 기능을 공유해 주세요.",
  ],
  ["101", 3, "대화 조회와 본문 검색을 준비했어요."],
  ["101", 4, "발표실은 202호로 변경됐어요.", 1],
  ["101", 4, "정정합니다. 발표실은 302호예요. 공지에 반영할게요."],
  ["101", 1, "저는 AI로 공지문을 정리하고 테스트 결제도 확인할게요."],
  ["102", 1, "시연 순서 • 검색 → 메시지 작성 → 피드백"],
  ["103", 2, "이번 주 토요일 독서 모임은 10시입니다."],
  ["103", 1, "도서관 앞에서 만나요!"],
  ["104", 3, "지난 학기 활동을 마칩니다. 모두 수고하셨습니다."],
];
export function initWorkspace(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS sample_state(owner TEXT PRIMARY KEY, created TEXT NOT NULL, linked TEXT, scanned INTEGER DEFAULT 0);" +
      "CREATE TABLE IF NOT EXISTS sample_chat(id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL, room TEXT NOT NULL, author INTEGER, sent INTEGER NOT NULL, text TEXT, deleted INTEGER DEFAULT 0, mime TEXT, image BLOB);" +
      "CREATE INDEX IF NOT EXISTS sample_room ON sample_chat(owner,room,id);" +
      "CREATE TABLE IF NOT EXISTS sample_input(owner TEXT,room TEXT,text TEXT,PRIMARY KEY(owner,room));" +
      "CREATE TABLE IF NOT EXISTS sample_receipts(owner TEXT,request TEXT,fingerprint TEXT,receipt TEXT,PRIMARY KEY(owner,request));",
  );
  const add = db.prepare(
    "INSERT INTO sample_chat(owner,room,author,sent,text,deleted,mime,image) VALUES(?,?,?,?,?,?,?,?)",
  );
  const current = db.prepare("SELECT * FROM sample_state WHERE owner=?");
  function init(owner) {
    if (current.get(owner)) return;
    db.exec("SAVEPOINT start_workspace");
    try {
      const now = Date.now();
      db.prepare(
        "INSERT INTO sample_state(owner,created,linked) VALUES(?,?,?)",
      ).run(owner, new Date(now).toISOString(), new Date(now).toISOString());
      starter.forEach(([room, author, text, deleted = 0], i) =>
        add.run(
          owner,
          room,
          author,
          Math.floor(now / 1000) - (starter.length - i) * 60,
          text,
          deleted,
          null,
          null,
        ),
      );
      db.exec("RELEASE start_workspace");
    } catch (e) {
      db.exec("ROLLBACK TO start_workspace; RELEASE start_workspace");
      throw e;
    }
  }
  function deliver(owner, text, room = "101", image) {
    init(owner);
    const r = rooms.find((r) => r.id === room);
    if (!r || r.status === "left")
      throw Error("나간 방에는 보낼 수 없습니다. 다른 테스트 방을 선택하세요.");
    const used = db
      .prepare(
        "SELECT count(*) n, COALESCE(sum(length(image)),0) bytes FROM sample_chat WHERE owner=?",
      )
      .get(owner);
    if (used.n >= 500 || used.bytes + (image?.size || 0) > 12 * 1024 * 1024)
      throw Error("보관 한도에 도달했습니다. 테스트 대화를 초기화해 주세요.");
    const id = add.run(
      owner,
      room,
      1,
      Math.floor(Date.now() / 1000),
      text || null,
      0,
      image?.mime ?? null,
      image?.bytes ?? null,
    ).lastInsertRowid;
    db.prepare("DELETE FROM sample_input WHERE owner=? AND room=?").run(
      owner,
      room,
    );
    return id;
  }
  return { init, deliver };
}

// Only a small SELECT grammar reaches an in-memory copy of one room. The membership connection never prepares user SQL.
const column = "(?:logId|authorId|type|sendAt|message|deleted)";
const select = new RegExp(
  "^SELECT\\s+(?:\\*|count\\(\\*\\)|" +
    column +
    "(?:\\s*,\\s*" +
    column +
    "){0,5})\\s+FROM\\s+chatLogs(?:\\s+WHERE\\s+(?:(?:deleted|authorId|type|logId)\\s*(?:=|<>|>=?|<=?)\\s*\\d{1,18}|message\\s+LIKE\\s+'[^'\\x00]{1,80}'))?(?:\\s+ORDER\\s+BY\\s+" +
    column +
    "(?:\\s+(?:ASC|DESC))?)?(?:\\s+LIMIT\\s+\\d{1,3})?\\s*;?$",
  "i",
);
export function validSelect(sql) {
  return select.test(sql.trim());
}
const time = (ts, minute) =>
  new Date(Number(ts) * 1000 + 9 * 3600_000)
    .toISOString()
    .replace("T", " ")
    .slice(0, minute ? 16 : 19);
export async function runWorkspace(db, owner, request, deliver, image) {
  const state = db
    .prepare("SELECT * FROM sample_state WHERE owner=?")
    .get(owner);
  const account = { hash: "workspace", dir: "workspace" };
  const path = (name) => join(account.dir, "chat_data", name).toLowerCase();
  const selected = request.me
    ? rooms[1]
    : rooms.find((r) => r.title === request.room);
  const open = rooms.filter((r) => r.status !== "left");
  const logs = new DatabaseSync(":memory:");
  const keyMap = () =>
    new Map(
      [
        "chatListInfo.edb",
        ...rooms
          .slice(0, state.scanned || 3)
          .map((r) => "chatLogs_" + r.id + ".edb"),
      ].map((name) => [path(name), { path: path(name) }]),
    );
  const list = () =>
    rooms.map((r) => {
      const last = db
        .prepare(
          "SELECT text,sent,deleted FROM sample_chat WHERE owner=? AND room=? ORDER BY id DESC LIMIT 1",
        )
        .get(owner, r.id);
      return {
        chatId: r.id,
        chatRoomTitle: r.title,
        activeMembersCount: String(r.people),
        newMessageCount: "0",
        lastChatMessage: last.deleted ? "(deleted)" : last.text || "[사진]",
        lastUpdatedAt: String(last.sent),
      };
    });
  const photos = new Set();
  let loaded;
  // Switch the temporary SQLite contents when the shared search visits the next room.
  function query(room, sql, ...params) {
    if (room === "list") return [{ chatRoomTitle: "나와의 채팅" }];
    if (loaded !== room) {
      logs.exec("PRAGMA query_only=OFF; DELETE FROM chatLogs");
      const insert = logs.prepare("INSERT INTO chatLogs VALUES(?,?,?,?,?,?)");
      const rows = db
        .prepare(
          "SELECT id,author,sent,text,deleted,mime FROM sample_chat WHERE owner=? AND room=? ORDER BY id",
        )
        .all(owner, room);
      for (const m of rows) {
        insert.run(m.id, m.author, m.mime ? 2 : 1, m.sent, m.text, m.deleted);
        if (m.mime) photos.add(String(m.id));
      }
      loaded = room;
      logs.exec("PRAGMA query_only=ON");
    }
    const rows = logs.prepare(sql).all(...params);
    return rows
      .slice(0, 200)
      .map((row) =>
        Object.fromEntries(
          Object.entries(row).map(([k, v]) => [
            k,
            v == null ? null : String(v),
          ]),
        ),
      );
  }
  const adapter = {
    account: async () => account,
    accounts: async () => [account],
    keys: keyMap,
    appPath: () => "테스트 워크스페이스",
    dataRoot: "회원 전용 테스트 데이터",
    exists: () => true,
    ensure: () => {},
    localTime: time,
    names: () => new Map(names),
    roomList: list,
    mergeFeedNames: () => {},
    query,
    store: (_a, file) => {
      if (basename(file) === "chatListInfo.edb") return "list";
      const id = basename(file).match(/^chatLogs_(\d+)\.edb$/)?.[1];
      if (!rooms.some((r) => r.id === id))
        throw Error("테스트 방을 선택하세요.");
      return id;
    },
    state: () => ({
      running: true,
      loggedIn: true,
      version: "workspace",
      windows: open.map((r) => ({
        title: r.title,
        hwnd: Number(r.id),
        class: "EVA_Window_Dblclk",
      })),
    }),
    scan: (_a, _b, deep) => {
      const count = deep ? rooms.length : Math.max(3, state.scanned);
      db.prepare("UPDATE sample_state SET scanned=? WHERE owner=?").run(
        count,
        owner,
      );
      return { scope: "테스트 저장소", checked: count, deep, ready: count + 1 };
    },
  };
  const native = (action) => {
    const r = open.find((r) => r.id === String(action.hwnd));
    if (!r) throw Error("열린 테스트 창을 선택하세요.");
    if (action.op === "peek") {
      const lines = db
        .prepare(
          "SELECT author,text,deleted FROM sample_chat WHERE owner=? AND room=? ORDER BY id DESC LIMIT 15",
        )
        .all(owner, r.id)
        .reverse()
        .map(
          (row) =>
            new Map(names).get(String(row.author)) +
            " · " +
            (row.deleted ? "(삭제됨)" : row.text || "[사진]"),
        );
      const draft = db
        .prepare("SELECT text FROM sample_input WHERE owner=? AND room=?")
        .get(owner, r.id);
      if (draft) lines.push("입력 중 · " + draft.text);
      return { room: r.title, lines };
    }
    if (action.op !== "send") throw Error("지원하지 않는 테스트 작업입니다.");
    if (action.stage)
      db.prepare("INSERT OR REPLACE INTO sample_input VALUES(?,?,?)").run(
        owner,
        r.id,
        request.text || "[사진]",
      );
    else deliver(owner, request.text, r.id, image);
    return {
      ok: true,
      room: r.title,
      staged: !!action.stage,
      sent: !action.stage,
      scope: "테스트 방",
    };
  };
  const readProtocolInventory = () => ({
    statuses: new Map(rooms.map((r) => [r.id, r.status])),
    summary: {
      state: "ready",
      observedAt: state.created,
      completedAt: state.created,
      listComplete: true,
      probeComplete: true,
      localCount: 4,
      snapshotLocalCount: 4,
      serverCount: 2,
      listedLocalCount: 2,
      localOnlyCount: 2,
      serverOnlyCount: 0,
      counts: {
        listed: 2,
        "metadata-available": 1,
        left: 1,
        unavailable: 0,
        unchecked: 0,
      },
    },
  });
  try {
    logs.exec(
      "CREATE TABLE chatLogs(logId INTEGER PRIMARY KEY,authorId INTEGER,type INTEGER,sendAt INTEGER,message TEXT,deleted INTEGER)",
    );
    const run = createRunner({ db: adapter, native, readProtocolInventory });
    const args = ["--n", String(request.n || 50)];
    if (request.deep) args.push("--deep");
    if (
      selected &&
      ["read", "undo", "peek", "cols", "sql", "send"].includes(request.command)
    )
      args.push(selected.title);
    if (request.command === "sql" || request.command === "grep")
      args.push(request.query.trim());
    if (request.command === "cols" && request.table) args.push(request.table);
    if (request.command === "send") {
      // Never forward arbitrary message content as CLI options.
      args.push("테스트 메시지");
      if (request.stage) args.push("--stage");
      if (request.dryRun !== false) args.push("--dry-run");
      if (request.foreground) args.push("--fg");
    }
    const result = await run(request.command, args);
    if (request.command === "ping")
      return {
        ...result,
        engine: "workspace",
        os: "AWS",
        storeNote: "테스트 저장소를 사용합니다.",
        appInstalled: false,
      };
    if (request.command === "send" && request.dryRun !== false)
      return "열린 테스트 창과 내용을 확인했습니다. 메시지는 저장하지 않았습니다.";
    if (request.command === "read" && photos.size) {
      const ids = logs
        .prepare("SELECT logId FROM chatLogs ORDER BY logId DESC LIMIT ?")
        .all(request.n || 50)
        .reverse();
      result.messages.forEach((row, i) => {
        if (photos.has(String(ids[i].logId))) row.photoId = ids[i].logId;
      });
    }
    return result;
  } finally {
    logs.close();
  }
}
