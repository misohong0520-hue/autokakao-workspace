/** 로컬 앱과 AWS에서 함께 사용하는 명령 처리부. 파일, DB, 창 연결은 호출자가 선택한다. */
import { join, resolve } from "node:path";
import type { NativeWindow } from "./native";
import type { Account, Row } from "./store";
type Adapter = {
  db: typeof import("./store");
  native: typeof import("./native").native;
  readProtocolInventory: typeof import("./protocol-inventory").readProtocolInventory;
  readText?: (file: string) => Promise<string>;
  windowsOnly?: boolean;
};

export const capabilities = [
  "ping",
  "rooms",
  "windows",
  "read",
  "grep",
  "undo",
  "sql",
  "cols",
  "names",
  "keys",
  "send",
  "peek",
] as const;
function options(input: string[]) {
  const flags = new Set<string>(),
    values: Record<string, string> = {},
    rest: string[] = [];
  for (let i = 0; i < input.length; i++) {
    const value = input[i];
    if (["--n", "--user", "--image", "--file"].includes(value)) {
      if (input[i + 1] == null) throw new Error(`${value} 값이 필요합니다.`);
      values[value.slice(2)] = input[++i];
    } else if (value.startsWith("--")) flags.add(value.slice(2));
    else rest.push(value);
  }
  return { flags, values, rest };
}

export function createRunner({
  db: driver,
  native,
  readProtocolInventory,
  readText,
  windowsOnly,
}: Adapter) {
  const {
    account,
    accounts,
    appPath,
    dataRoot,
    exists,
    ensure,
    keys,
    localTime,
    mergeFeedNames,
    names,
    query,
    roomList,
    scan,
    state,
    store,
  } = driver;
  const norm = (s: string) => s.replace(/[\s\p{P}·•]/gu, "");
  async function resolveRoom(a: Account, title: string) {
    const list = await roomList(a);
    const found =
      list.find((r) => r.chatRoomTitle === title) ??
      list.find((r) => r.chatRoomTitle?.includes(title)) ??
      list.find(
        (r) => norm(title) && norm(r.chatRoomTitle ?? "").includes(norm(title)),
      );
    if (!found) throw new Error(`No room matches '${title}'.`);
    return found;
  }
  async function context(user: string | undefined, title: string) {
    const a = await account(user),
      room = await resolveRoom(a, title),
      db = await store(a, join("chat_data", `chatLogs_${room.chatId}.edb`));
    return { a, room, db };
  }
  async function selfTitles(a: Account) {
    const out = ["나와의 채팅"];
    try {
      const db = await store(a, join("chat_data", "chatListInfo.edb"), false);
      for (const row of query(
        db,
        "SELECT chatRoomTitle FROM chatRoomList WHERE type='MemoChat'",
      ))
        if (row.chatRoomTitle && !out.includes(row.chatRoomTitle))
          out.push(row.chatRoomTitle);
    } catch {}
    return out;
  }
  function matchWindow(wins: NativeWindow[], title: string) {
    const exact = wins.find((w) => w.title === title);
    if (exact) return exact;
    const sub =
      wins.find(
        (w) =>
          w.title && w.class !== "EVA_Window_Dblclk" && w.title.includes(title),
      ) ?? wins.find((w) => w.title !== "카카오톡" && w.title.includes(title));
    if (sub) return sub;
    const n = title.replace(/[\s\u2026·.]/g, "");
    if (n.length < 4) return;
    return wins.find((w) => {
      const candidate = w.title.replace(/[\s\u2026·.]/g, "");
      return (
        w.title !== "카카오톡" &&
        candidate.length >= 4 &&
        (n.includes(candidate) || candidate.includes(n))
      );
    });
  }
  function messageText(row: Row) {
    if (Number(row.deleted) !== 0) return "(deleted)";
    if (row.message) {
      const feedType = row.message.match(/^\{"feedType":(\d+)/)?.[1];
      if (feedType === "4") {
        try {
          const name = JSON.parse(row.message).nickName;
          return name ? "[닉네임 변경] " + name : "[닉네임 변경]";
        } catch {
          return "[닉네임 변경]";
        }
      }
      if (feedType === "25")
        return "[수정·숨김 이력 — 원문은 ttj-kakao undo로 복구]";
      if (feedType === "14")
        return "[삭제(암호화) 이력 — 원문은 ttj-kakao undo로 복구]";
      return row.message;
    }
    const labels: Record<number, string | null> = {
      1: null,
      2: "[사진]",
      3: "[동영상]",
      5: "[voice]",
      12: "[이모티콘]",
      16: "[link]",
    };
    return Number(row.type) in labels
      ? labels[Number(row.type)]
      : `[type ${row.type}]`;
  }

  // Same command contract as SKILL.md. No PowerShell execution or fallback.
  /** 명령과 CLI 인자를 해석하고 JSON으로 전달할 결과를 만든다. 방·로그 ID는 문자열로 보존한다. */
  return async function run(
    command: string,
    args: string[] = [],
    stdin = "",
  ): Promise<unknown> {
    if (windowsOnly && process.platform !== "win32")
      throw new Error("This KakaoTalk engine requires Windows.");
    const { flags: f, values: v, rest } = options(args),
      user = v.user;
    const verb =
      (
        {
          tail: "read",
          key: "keys",
          tables: "cols",
          "open-windows": "windows",
        } as Record<string, string>
      )[command] ?? command;
    const count = Number(v.n ?? (verb === "read" ? 30 : 50));
    if (!Number.isSafeInteger(count) || count < 1)
      throw new Error("--n must be a positive integer.");
    if (verb === "help")
      return {
        engine: "node-native",
        capabilities,
        flags: [
          "--json",
          "--user",
          "--n",
          "--deep",
          "--dry-run",
          "--stage",
          "--bg",
          "--fg",
          "--foreground",
          "--keep",
          "--me",
          "--image",
          "--file",
          "--stdin",
          "--nl",
        ],
      };
    if (verb === "signin")
      return { note: "Sign in directly in the Windows KakaoTalk app." };
    if (verb === "tree") return { ok: false, verb, reason: "not-implemented" };
    if (verb === "ping") {
      const [current, list, map, path] = await Promise.all([
        state(),
        accounts(),
        keys(),
        appPath(),
      ]);
      const a = list[0];
      return {
        os: "Windows",
        engine: "node-native",
        appInstalled: await exists(path),
        appPath: path,
        version: current.version,
        dataRoot,
        running: current.running,
        loggedIn: current.loggedIn,
        accountCount: list.length,
        activeAccount: a?.hash ?? null,
        loginIds: a?.loginIds ?? [],
        lastLoginId: a?.lastLoginId ?? null,
        storeReadable: a
          ? map.has(join(a.dir, "chat_data", "chatListInfo.edb").toLowerCase())
          : false,
        cachedKeys: a
          ? [...map.values()].filter((k) =>
              k.path.toLowerCase().startsWith(a.dir.toLowerCase()),
            ).length
          : 0,
        storeNote:
          "Original-compatible local key recovery and SQLCipher/WAL decryption, implemented in Node.js with a Windows native bridge.",
        capabilities,
      };
    }
    if (verb === "windows") {
      const current = await state();
      let titles: string[] = [];
      try {
        titles = await selfTitles(await account(user));
      } catch {}
      const wins = current.windows
        .filter((w) => w.class === "EVA_Window_Dblclk" && w.title.trim())
        .map((w) => ({
          title: w.title,
          hwnd: w.hwnd,
          isMain: w.title === "카카오톡",
          kind:
            w.title === "카카오톡"
              ? "main"
              : titles.includes(w.title)
                ? "self"
                : "room",
        }));
      return {
        source: "open-windows",
        running: current.running,
        count: wins.filter((w) => !w.isMain).length,
        mainOpen: wins.some((w) => w.isMain),
        selfTitles: titles,
        windows: wins,
      };
    }
    if (verb === "rooms") {
      let a: Account | undefined;
      try {
        a = await account(user);
      } catch {}
      if (a) {
        const path = join(a.dir, "chat_data", "chatListInfo.edb");
        if (!(await keys()).has(path.toLowerCase()) && (await exists(path))) {
          try {
            await ensure(a, [path]);
          } catch {}
        }
        if ((await keys()).has(path.toLowerCase())) {
          const list = await roomList(a),
            map = await keys();
          const inventory = await readProtocolInventory(
            a.hash,
            list.flatMap((r) => (r.chatId ? [r.chatId] : [])),
          );
          const rooms = list.map((r) => ({
            accountId: a.hash,
            chatId: r.chatId,
            title: r.chatRoomTitle,
            members: r.activeMembersCount,
            unread: r.newMessageCount,
            keyCached: map.has(
              join(
                a.dir,
                "chat_data",
                `chatLogs_${r.chatId}.edb`,
              ).toLowerCase(),
            ),
            lastMessage: r.lastChatMessage,
            lastUpdated: localTime(r.lastUpdatedAt, true),
            serverStatus: inventory.statuses.get(r.chatId ?? "") ?? "unchecked",
          }));
          return {
            source: "decrypted-store",
            account: a.hash,
            count: rooms.length,
            readableNow: rooms.filter((r) => r.keyCached).length,
            serverInventory: inventory.summary,
            rooms,
          };
        }
      }
      const current = await state();
      return {
        source: "open-windows",
        rooms: [
          ...new Set(
            current.windows
              .filter((w) => w.title && w.class !== "EVA_Window_Dblclk")
              .map((w) => w.title),
          ),
        ].sort(),
        note: "Run 'npm run kakao -- keys' (app running & signed in) to list ALL rooms from the decrypted store.",
      };
    }
    if (verb === "keys")
      return {
        ok: true,
        ...(await scan(await account(user), undefined, f.has("deep"))),
      };
    if (verb === "names")
      return Object.fromEntries(await names(await account(user)));
    if (verb === "grep") {
      if (!rest[0]) throw new Error("Usage: grep <text>");
      const a = await account(user),
        list = await roomList(a),
        map = await keys(),
        people = await names(a);
      const hits: {
        chatId: string;
        room: string | null;
        authorId: string;
        time: string | null;
        text: string | null;
      }[] = [];
      for (const room of list) {
        const path = join(a.dir, "chat_data", `chatLogs_${room.chatId}.edb`);
        if (!map.has(path.toLowerCase()) || !(await exists(path))) continue;
        const db = await store(
          a,
          join("chat_data", `chatLogs_${room.chatId}.edb`),
          false,
        );
        for (const row of query(
          db,
          "SELECT authorId,sendAt,message FROM chatLogs WHERE type=1 AND message LIKE ? ORDER BY logId DESC LIMIT ?",
          `%${rest[0]}%`,
          count,
        ))
          hits.push({
            chatId: room.chatId!,
            room: room.chatRoomTitle,
            authorId: row.authorId!,
            time: localTime(row.sendAt, true),
            text: row.message,
          });
      }
      const sorted = hits
        .sort((a, b) => (b.time ?? "").localeCompare(a.time ?? ""))
        .slice(0, count);
      for (const id of new Set(sorted.map((h) => h.chatId)))
        mergeFeedNames(
          people,
          await store(a, join("chat_data", `chatLogs_${id}.edb`), false),
        );
      return {
        query: rest[0],
        count: sorted.length,
        hits: sorted.map((h) => ({
          room: h.room,
          time: h.time,
          author: people.get(h.authorId) ?? h.authorId,
          text: h.text,
        })),
      };
    }
    if (verb === "send" || verb === "peek") {
      let titles = [rest[0]],
        message = rest.slice(1).join(" ");
      if (f.has("me")) {
        titles = await selfTitles(await account(user));
        message = rest.join(" ");
      }
      if (!titles[0]) throw new Error(`Usage: ${verb} <room>`);
      if (verb === "send") {
        if (v.file) {
          if (!readText) throw Error("파일 경로를 사용할 수 없습니다.");
          message = await readText(resolve(v.file));
        } else if (f.has("stdin")) message = stdin;
        else if (f.has("nl")) message = message.replace(/\\r\\n|\\n/g, "\n");
        message = message.replace(/\r\n/g, "\n").replace(/\n+$/, "");
        if (!message && !v.image)
          throw new Error("Provide a message and/or --image.");
        const foreground =
          f.has("fg") || f.has("foreground") || (!!v.image && !f.has("bg"));
        if (f.has("dry-run"))
          return `DRY RUN: would send to '${titles[0]}': ${v.image ? "image " + v.image : "text '" + message + "'"}\nSteps: ${foreground ? "focus matching chat window -> paste" : "find matching chat window -> EM_REPLACESEL into RICHEDIT50W + PostMessage Enter (background, no focus)"} -> ${f.has("stage") ? "leave in input box (no Enter)" : "press Enter"}`;
        const current = await state();
        const window = titles
          .map((t) => matchWindow(current.windows, t))
          .find(Boolean);
        if (!window)
          throw new Error(
            `No open chat window matches '${titles[0]}'. Open it as a separate window first.`,
          );
        return native({
          op: "send",
          hwnd: window.hwnd,
          title: window.title,
          text: message,
          image: v.image ? resolve(v.image) : "",
          stage: f.has("stage"),
          foreground,
          keep: f.has("keep"),
        });
      }
      const current = await state(),
        window = matchWindow(current.windows, titles[0]);
      if (!window) throw new Error("No open chat window matches the room.");
      return native({ op: "peek", hwnd: window.hwnd, title: window.title });
    }
    if (!["read", "undo", "sql", "cols"].includes(verb))
      throw new Error(`Unknown verb '${command}'.`);
    if (!rest[0]) throw new Error(`Usage: ${verb} <room>`);
    const { a, room, db } = await context(user, rest[0]);
    if (verb === "sql") {
      const sql = rest.slice(1).join(" ");
      if (!/^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(sql))
        throw new Error(
          "Only read-only queries are allowed (SELECT / WITH / PRAGMA / EXPLAIN).",
        );
      return query(db, sql);
    }
    if (verb === "cols")
      return rest[1]
        ? query(db, "SELECT * FROM pragma_table_info(?)", rest[1])
        : query(
            db,
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
          );
    const people = await names(a);
    mergeFeedNames(people, db);
    if (verb === "read") {
      const rows = query(
        db,
        "SELECT logId,authorId,type,sendAt,message,deleted FROM chatLogs ORDER BY logId DESC LIMIT ?",
        count,
      ).reverse();
      return {
        room: room.chatRoomTitle,
        chatId: room.chatId,
        count: rows.length,
        messages: rows.map((r) => ({
          time: localTime(r.sendAt),
          author: people.get(r.authorId!) ?? r.authorId,
          text: messageText(r),
          type: Number(r.type),
        })),
      };
    }
    const rows = query(
      db,
      "SELECT logId,authorId,type,sendAt,message,deleted FROM chatLogs WHERE deleted<>0 ORDER BY logId DESC LIMIT ?",
      count,
    ).reverse();
    const ids = [
      ...new Set(
        rows.flatMap((r) =>
          [...(r.message ?? "").matchAll(/"logId":(\d{15,})/g)].map(
            (m) => m[1],
          ),
        ),
      ),
    ];
    const originals = new Map<string, Row>();
    if (ids.length)
      for (const r of query(
        db,
        `SELECT logId,authorId,message FROM chatLogs WHERE logId IN (${ids.join(",")})`,
      ))
        originals.set(r.logId!, r);
    return {
      room: room.chatRoomTitle,
      chatId: room.chatId,
      count: rows.length,
      deleted: rows.map((r) => {
        const id = r.message?.match(/"logId":(\d{15,})/)?.[1],
          original = id ? originals.get(id) : undefined;
        return {
          time: localTime(r.sendAt),
          author: people.get(r.authorId!) ?? r.authorId,
          recovered: r.message,
          type: Number(r.type),
          original: original
            ? {
                author: people.get(original.authorId!) ?? original.authorId,
                text: original.message,
              }
            : null,
        };
      }),
    };
  };
}
