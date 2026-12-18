// npm run build 후 node mission/test/windows-ui.mjs 실행. Chrome과 비어 있는 3187 포트가 필요합니다.
// 빌드한 화면만 로드하며 실제 계정, 카카오톡, 결제, AI, 피드백 서버에는 접근하지 않습니다.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = "http://127.0.0.1:3187";
const api = "/mission-api/workspace/api/jobs";
const message = "회의는 금요일입니다.";
const suggestion = "금요일 회의 안내입니다.";
const line = "창에서 공유를 승인한 예시 문장입니다.";
const synthetic = {
  title: "예시 창", chatId: "abc", accountId: "aaaaaaaaaaaaaaaa",
  members: "", unread: "", keyCached: false, lastMessage: null, lastUpdated: null,
};

async function exercise(browser, mode, width) {
  const sample = mode === "sample", windows = mode === "windows";
  const device = sample ? null : { id: "pc-qa", name: "QA-PC", online: true, accountHint: "aaaaaaaa" };
  const room = { ...synthetic, title: sample ? "프로젝트 스터디" : windows ? synthetic.title : "기존 방" };
  const context = await browser.newContext({
    viewport: { width, height: 860 }, locale: "ko-KR", serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8500);
  const jobs = new Map(), requests = [], issues = [], feedback = [];
  let shared = !windows || width > 500;

  function execute(body) {
    requests.push(body);
    const { command } = body;
    if (command === "ping") return {
      engine: "node-native", ...(windows && { source: "open-windows" }),
      running: true, loggedIn: true, activeAccount: room.accountId,
      appInstalled: true, cachedKeys: 0, storeReadable: !windows, accountCount: 1,
    };
    if (command === "rooms") return {
      source: windows ? "open-windows" : "decrypted-store",
      rooms: shared ? [room] : [], count: shared ? 1 : 0,
    };
    if (command === "windows") return {
      windows: shared ? [{ title: room.title, hwnd: 1, isMain: false }] : [],
    };
    assert.equal(body.room, room.title);
    if (command === "read" && !windows)
      return { messages: [{ text: line, author: "예시", time: "10:00", type: 1 }] };
    assert.ok(windows && shared);
    if (command === "peek") return { room: room.title, lines: [line] };
    assert.equal(command, "send");
    assert.equal(body.transport, "window");
    assert.equal(body.chatId, room.chatId);
    assert.ok(!body.me && !body.image);
    assert.equal(body.text, suggestion);
    assert.ok((body.dryRun === true && !body.stage) || (body.stage === true && !body.dryRun),
      "실제 전송 요청을 허용하지 않습니다.");
    return body.dryRun
      ? { ok: true, sent: false, status: "dry-run" }
      : { ok: true, staged: true, sent: false };
  }

  page.on("pageerror", e => issues.push(e.message));
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    const path = url.pathname, method = req.method();
    const json = (value, status = 200) => route.fulfill({ json: value, status });
    if (url.origin !== origin) return route.abort();
    if (method === "GET" && (path === "/" || path.startsWith("/_next/") || path === "/favicon.ico"))
      return route.continue();
    try {
      if (path === "/api/auth/providers") return json({ google: false, kakao: true });
      if (path === "/mission-api/me")
        return json({ id: "member-qa", name: "테스트 회원", aiReady: true, payReady: false, credits: 3 });
      if (path === "/mission-api/pc/") return json({ canPair: true, selected: device?.id ?? null, device });
      if (path === "/mission-api/pc/pair-code" && method === "POST" && sample)
        return json({ code: "mock-code", expiresAt: new Date(Date.now() + 600000).toISOString() });
      if (path === "/mission-api/draft" && method === "POST") {
        assert.equal(req.postDataJSON().text, message);
        return json({ text: suggestion, credits: 2 });
      }
      if (path === "/mission-api/feedback") {
        if (method === "GET") return json({ items: feedback });
        assert.equal(method, "POST");
        const entry = { ...req.postDataJSON(), id: "example", createdAt: new Date().toISOString() };
        feedback.push(entry);
        return json(entry, 201);
      }
      assert.equal(req.headers()["x-workspace-device"], device?.id ?? "sample");
      if (path === api && method === "POST") {
        const body = req.postDataJSON(), id = String(jobs.size + 1);
        const job = { id, command: body.command, createdAt: new Date().toISOString() };
        const result = execute(body);
        const declined = body.command === "peek" && width < 500 &&
          requests.filter(r => r.command === "peek").length === 1;
        jobs.set(id, declined
          ? { ...job, state: "failed", error: "PC에서 조회를 취소했습니다." }
          : { ...job, state: "done", result });
        return json({ ...job, state: "queued" }, 202);
      }
      if (method === "GET" && path.startsWith(api + "/")) {
        const job = jobs.get(path.slice(api.length + 1));
        assert.ok(job);
        return json(job);
      }
      throw Error("예상하지 못한 요청");
    } catch (error) {
      issues.push(method + " " + path + " " + error.message);
      await json({ error: "테스트에서 허용하지 않은 요청입니다." }, 400);
    }
  });

  const main = page.getByRole("main");
  const button = (name, owner = main) => owner.getByRole("button", { name, exact: true });
  const menu = page.getByRole("navigation", { name: "주요 메뉴" });
  const shows = (text) => main.getByText(text, { exact: true }).first().waitFor();
  const hasOverflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  try {
    await page.goto(origin);
    await menu.waitFor();
    if (windows) {
      await shows("열린 창 연결됨");
      if (!shared) {
        await main.getByText(/^공유한 채팅창이 없습니다/).waitFor();
        shared = true;
        await button("새로고침").click();
      }
      await shows(room.title);
      assert.equal(await hasOverflow(), false, "창 목록 가로 넘침");
      for (const name of ["키 관리", "DB 조회", "삭제 기록", "메시지 전송"])
        assert.equal(await button(name, menu).count(), 0, name);
      await button("열린 채팅창", menu).click();
      await main.getByRole("button", { name: /화면 텍스트 보기/ }).first().waitFor();
      await button("방 목록", menu).click();
      await button("대화 조회").click();
      const peek = main.getByRole("button", { name: /화면 텍스트 보기/ }).first();
      await peek.waitFor();
      assert.equal(requests.some(r => r.command === "peek"), false, "명시적 클릭 전 조회");
      await peek.click();
      if (width < 500) {
        await shows("PC에서 조회를 취소했습니다.");
        assert.equal(await main.getByText(line).count(), 0);
        await peek.click();
      }
      await shows(line);
      await button("방 목록", menu).click();
      await button("초안 작성").click();
      const input = page.locator("#workspace-draft");
      await input.fill(message);
      await main.getByRole("button", { name: /AI 제안 받기/ }).click();
      await button("작성창에 적용").click();
      await page.waitForFunction(text => document.querySelector("#workspace-draft")?.value === text, suggestion);
      assert.equal(requests.some(r => r.command === "send"), false);
      assert.equal(await button("전송 내용 확인").count(), 0);
      assert.equal(await button("확인하고 실제 전송").count(), 0);
      await button("미발송 테스트").click();
      await main.getByText(/입력할 창과 문장을 확인했습니다/).first().waitFor();
      await button("입력만 하기").click();
      await main.getByText(/카카오톡 입력창에 초안을 넣었습니다/).first().waitFor();
      const calls = requests.filter(r => r.command === "send");
      assert.deepEqual(calls.map(r => [!!r.dryRun, !!r.stage]), [[true, false], [false, true]]);
      assert.equal(await hasOverflow(), false, "초안 작성 가로 넘침");
      await button("피드백").click();
      const dialog = page.getByRole("dialog");
      await dialog.getByPlaceholder("어떤 점이 좋았거나 불편했나요?").fill("화면 체험 확인");
      await dialog.locator("label").filter({ has: page.getByRole("radio", { name: "4점" }) }).click();
      await button("피드백 보내기", dialog).click();
      await dialog.getByRole("listitem").getByText("화면 체험 확인", { exact: true }).waitFor();
      assert.equal(feedback[0].rating, 4);
    } else {
      if (sample) {
        await main.getByText("최초 PC 연결 및 관리", { exact: true }).click();
        const download = main.getByRole("link", { name: "Windows 연결 프로그램 다운로드" });
        assert.equal(await download.getAttribute("href"),
          "https://github.com/misohong0520-hue/autokakao-workspace/releases/latest/download/autokakao-windows.zip");
        const pair = button("본인 PC 연결 코드 발급");
        assert.ok(await pair.isDisabled());
        await main.getByRole("checkbox").check();
        await pair.click();
        await main.getByText(/node scripts\/pc-agent\.mjs .*--code mock-code --confirm-own-pc/).waitFor();
      }
      const row = main.getByRole("row").filter({ hasText: room.title });
      await button("대화 조회", row).click();
      await shows(line);
      assert.ok(await button("메시지 전송", menu).isVisible());
    }
    assert.deepEqual(issues, []);
    console.log("PASS", mode, width, requests.map(r => r.command).join(" → "));
  } catch (error) {
    console.error("FAIL", mode, width, issues, requests.map(r => r.command));
    throw error;
  } finally {
    await context.close();
  }
}

await import("../preview.mjs");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of [1366, 390]) await exercise(browser, "windows", width);
  await exercise(browser, "sample", 1366);
  await exercise(browser, "legacy", 1366);
} finally {
  await browser?.close();
  process.emit("SIGTERM");
}
