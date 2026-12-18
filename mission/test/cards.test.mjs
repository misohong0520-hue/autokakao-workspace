import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import express from "express";
import { mountCards } from "../workspace-cards.mjs";

async function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE inbox(owner TEXT, body TEXT)");
  const app = express();
  app.use(express.json());
  // A local fixture substitutes authentication, never used in the application.
  app.use((req, res, next) => {
    req.owner = req.get("x-test-id");
    next();
  });
  let failDelivery = false;
  mountCards(app, {
    db,
    deliver(owner, text) {
      db.prepare("INSERT INTO inbox VALUES(?,?)").run(owner, text);
      if (failDelivery) throw Error("delivery");
    },
  });
  app.use((_error, _req, res, _next) =>
    res.status(500).json({ error: "test failure" }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const call =
    (user) =>
    async (path, data, status = 200) => {
      const route = path.startsWith("/") ? path : "/brandconnect/" + path;
      const result = await fetch(
        "http://127.0.0.1:" + server.address().port + "/api" + route,
        {
          headers: { "x-test-id": user, "content-type": "application/json" },
          method:
            data === undefined ? "GET" : path === "config" ? "PATCH" : "POST",
          body: JSON.stringify(data),
        },
      );
      assert.equal(result.status, status, path);
      if (result.headers.get("content-type").startsWith("image/")) {
        assert.match(result.headers.get("content-security-policy"), /sandbox/);
        return result.text();
      }
      return result.json();
    };
  return {
    call,
    inbox: () => db.prepare("SELECT * FROM inbox").all(),
    setFailure: (value) => {
      failDelivery = value;
    },
  };
}

test("briefings and product cards stay within the publishing account", async (t) => {
  const { call, inbox } = await fixture(t);
  const first = call("a"),
    second = call("b");
  await call("")("/briefings", undefined, 401);
  const [briefing] = await first("/briefings");
  assert.equal(briefing.cards.length, 3);
  assert.match(await first("/cards/1.png"), /독서 모임/);
  await first("/cards/0.png", undefined, 404);
  await first("session-check", {});
  await first("register", {});
  await first("config", { enabled: true });
  const preview = await first("preview", { slot: 18 });
  assert.ok(preview.count > 0 && preview.count < 6);
  assert.equal(inbox().length, 0);
  const path = "candidates?eligible=true&skip=0&batchId=" + preview.batchId;
  const eligible = await first(path);
  assert.equal(eligible.total, preview.count);
  assert.ok(eligible.items.every((item) => item.eligible && item.score >= 70));
  assert.ok(eligible.items[0].score >= eligible.items.at(-1).score);
  await second(path, undefined, 404);

  const result = await first("publish", { slot: 18 });
  assert.equal(result.count, preview.count);
  assert.equal(inbox().length, result.count);
  assert.ok(inbox().every((row) => row.owner === "a"));
  const [gallery] = await first("/briefings");
  assert.equal(gallery.cards.length, briefing.cards.length + result.count);
  const card = "/cards/" + gallery.cards.at(-1).id + ".png";
  assert.match(await first(card), /배송비 포함/);
  await second(card, undefined, 404);
  assert.equal((await second("status")).batches.length, 0);
  assert.equal((await first("publish", { slot: 22 })).count, 0);
  assert.equal(inbox().length, result.count);
  await first("config", { enabled: false });
  await first("publish", { slot: 7 }, 409);
});

test("collection, verification, configuration and reason filters follow the original score rules", async (t) => {
  const { call, inbox } = await fixture(t);
  const send = call("a");
  await send("config", { enabled: true }, 409);
  await send("config", { minScore: 68 }, 400);
  await send("config", { chatId: "alternate" }, 400);
  await send("preview", { slot: 11 }, 400);
  await send("candidates?skip=-1", undefined, 400);
  await send("collect", {});
  assert.equal((await send("status")).counts.verified, 0);
  await send("preview", { slot: 12 }, 409);
  await send("verify", {});
  assert.ok((await send("status")).counts.verified > 0);
  await send("config", { minScore: 100 });
  assert.equal((await send("preview", { slot: 12 })).count, 0);
  await send("register", {});
  await send("config", { enabled: true, minScore: 70, includeImage: false });
  const result = await send("publish", { slot: 12 });
  assert.ok(result.count > 0);
  assert.equal((await send("/briefings"))[0].cards.length, 3);
  assert.ok(inbox().every((row) => !row.body.includes("카드뉴스")));
});

test("posting failure rolls back the test room, gallery, duplicate check and batch together", async (t) => {
  const { call, inbox, setFailure } = await fixture(t);
  const send = call("a");
  await send("register", {});
  await send("config", { enabled: true });
  setFailure(true);
  await send("publish", { slot: 7 }, 500);
  assert.equal(inbox().length, 0);
  assert.equal((await send("/briefings"))[0].cards.length, 3);
  assert.equal((await send("status")).batches.length, 0);
  setFailure(false);
  assert.ok((await send("publish", { slot: 7 })).count > 0);
});
