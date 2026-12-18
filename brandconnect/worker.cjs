/** 인증은 이 프로세스 안에만 둔다. stdout은 비밀값이 없는 JSON 응답 전용이다. */
const path = require("node:path");
const fs = require("node:fs");
const axios = require("axios");
const { createHash } = require("node:crypto");
try {
  process.loadEnvFile(path.join(__dirname, ".env"));
} catch {}
const { readCookieSession } = require("./lib/cookie-session.cjs");
const { proofFromHtml } = require("./lib/purchase-proof.cjs");
console.log = console.warn = console.error = () => {};
const gateway = "https://gw-brandconnect.naver.com";
const fail = (code) => Object.assign(new Error(code), { code });
function client(data) {
  return axios.create({
    baseURL: gateway,
    timeout: 30000,
    maxRedirects: 0,
    headers: {
      Cookie: data.cookie,
      Origin: "https://brandconnect.naver.com",
      Referer: "https://brandconnect.naver.com/",
    },
  });
}
async function session(force = false) {
  const data = readCookieSession(),
    http = client(data);
  const cacheFile = path.join(__dirname, ".cache", "space.json");
  const digest = createHash("sha256").update(data.cookie).digest("hex");
  if (!force)
    try {
      const cache = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      if (
        cache.digest === digest &&
        cache.until > Date.now() &&
        (!data.spaceId || data.spaceId === cache.spaceId)
      ) {
        data.spaceId = cache.spaceId;
        http.defaults.headers.common["x-space-id"] = data.spaceId;
        return { data, http };
      }
    } catch {}
  const me = (await http.get("/brand-connect/query/me")).data;
  const spaces = me?.activeSpaceIds ?? [];
  const space = me?.space?.spaceId ?? (spaces.length === 1 ? spaces[0] : null);
  if (
    data.spaceId &&
    ![space, ...spaces].some((s) => s != null && String(s) === data.spaceId)
  )
    throw fail("space_mismatch");
  data.spaceId = data.spaceId ?? (space == null ? null : String(space));
  if (!data.spaceId) throw fail("space_required");
  http.defaults.headers.common["x-space-id"] = data.spaceId;
  http.defaults.headers.common.Referer = `https://brandconnect.naver.com/${data.spaceId}/affiliate/products/event`;
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(
    cacheFile,
    JSON.stringify({
      digest,
      spaceId: data.spaceId,
      until: Date.now() + 600000,
    }),
  );
  return { data, http };
}
async function main(input) {
  if (input.command === "login") throw fail("interactive_login_disabled");
  const { http } = await session(input.command === "status");
  if (input.command === "status") {
    const { data } = await session();
    return { connected: true, source: "manual-cookie", spaceId: data.spaceId };
  }
  if (input.command === "filters")
    return (await http.get("/affiliate/query/shopping-promotions/filters"))
      .data;
  if (input.command === "detail") {
    if (!/^[0-9a-zA-Z_-]{1,100}$/.test(String(input.productId)))
      throw fail("invalid_product");
    return (
      await http.get(`/affiliate/query/affiliate-products/${input.productId}`)
    ).data;
  }
  if (input.command === "verify") {
    if (!/^[0-9]{1,18}$/.test(String(input.productId)))
      throw fail("invalid_product");
    const raw = (
      await http.get(`/affiliate/query/affiliate-products/${input.productId}`)
    ).data;
    const backoff = path.join(
      __dirname,
      ".cache",
      "purchase-source-backoff.json",
    );
    try {
      if (JSON.parse(fs.readFileSync(backoff, "utf8")).until > Date.now())
        return { raw, proof: null, reason: "purchase_source_rate_limited" };
    } catch {}
    const u = new URL(raw.productDescriptionUrl || raw.productUrl);
    if (
      ![
        "smartstore.naver.com",
        "m.smartstore.naver.com",
        "brand.naver.com",
      ].includes(u.hostname)
    )
      return { raw, proof: null, reason: "purchase_source_unsupported" };
    try {
      // 공개 상품 페이지에는 인증 쿠키를 보내지 않고 브라우저도 실행하지 않는다.
      const res = await axios.get(u.href, {
        timeout: 20000,
        maxRedirects: 3,
        maxContentLength: 5000000,
        beforeRedirect: (opts) => {
          if (!String(opts.hostname).endsWith(".naver.com"))
            throw fail("invalid_product");
        },
      });
      const proof =
        typeof res.data === "string" ? proofFromHtml(res.data, raw) : null;
      return { raw, proof, reason: proof ? null : "purchase_details_missing" };
    } catch (e) {
      if ([403, 429].includes(e.response?.status)) {
        fs.mkdirSync(path.dirname(backoff), { recursive: true });
        fs.writeFileSync(
          backoff,
          JSON.stringify({ until: Date.now() + 3600000 }),
        );
      }
      return { raw, proof: null, reason: "purchase_source_unavailable" };
    }
  }
  if (input.command === "products") {
    const params = { limit: 100 };
    if (input.categoryId) params.category1Id = String(input.categoryId);
    if (input.cursor) params.cursor = String(input.cursor);
    return (
      await http.get("/affiliate/query/shopping-promotions/products", {
        params,
      })
    ).data;
  }
  if (input.command === "link") {
    if (!/^[0-9a-zA-Z_-]{1,100}$/.test(String(input.productId)))
      throw fail("invalid_product");
    const response = await http.post(
      "/affiliate/command/affiliate-urls",
      {},
      { params: { affiliateProductId: input.productId } },
    );
    const url = response.data?.shortenUrl ?? response.data?.url;
    if (typeof url !== "string" || !url.startsWith("https://"))
      throw fail("link_unavailable");
    const { data } = await session();
    return { url, spaceId: data.spaceId };
  }
  throw fail("invalid_command");
}
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (x) => {
  input += x;
  if (input.length > 65536) process.exit(1);
});
process.stdin.on("end", async () => {
  try {
    process.stdout.write(
      JSON.stringify({ ok: true, result: await main(JSON.parse(input)) }),
    );
  } catch (e) {
    const code = [401, 403].includes(e.response?.status)
      ? "auth_required"
      : [
            "cookie_required",
            "invalid_cookie",
            "auth_required",
            "space_required",
            "space_mismatch",
            "interactive_login_disabled",
            "link_unavailable",
            "invalid_product",
            "invalid_command",
          ].includes(e.code)
        ? e.code
        : "naver_request_failed";
    process.stdout.write(
      JSON.stringify({
        ok: false,
        code,
        httpStatus: e.response?.status ?? null,
      }),
    );
    process.exitCode = 1;
  }
});
