// 회원별 시험 게시판. 상품·가격은 예시이고 점수와 재게시 판정은 PC 앱과 공유한다.
import { randomUUID } from "node:crypto";
import {
  SLOTS,
  defaults,
  kstDay,
  normalize,
  rank,
  reasonLabels,
  repeatReason,
  scheduledAt,
  score,
} from "../backend/src/brandconnect/domain.ts";

const dayMs = 86400000;
const room = { title: "프로젝트 스터디", chatId: "101" };
const catalog = [
  // 이름, 분류, 지난 7일 기준가, 판매가, 배송비, 평점, 재고
  ["접이식 독서대", "문구", 32000, 21900, 0, 4.9, true],
  ["독서 기록 노트", "문구", 12000, 9000, 0, 4.7, true],
  ["유리 텀블러", "생활", 26000, 21000, 0, 4.5, true],
  ["패브릭 파우치", "생활", 21000, 18900, 2000, 4.5, true],
  ["수납 트레이", "생활", 18000, 12300, 0, 4.4, false],
  ["종이 책갈피 세트", "문구", 6900, 6400, 0, 4.6, true],
];
const briefing = [
  [
    "독서 모임 준비",
    "토요일 오전 10시",
    "함께 읽을 책과 마음에 남은",
    "한 문장을 준비해 주세요.",
  ],
  [
    "발표 순서",
    "한 사람당 5분",
    "책을 고른 이유와 핵심 내용을",
    "소개한 뒤 질문을 나눕니다.",
  ],
  [
    "다음 모임 제안",
    "후보 도서 모집",
    "추천하는 책의 제목과 이유를",
    "독서 모임 방에 올려 주세요.",
  ],
];
const won = (cost) => cost.toLocaleString("ko-KR") + "원";

function collect(now) {
  return {
    id: randomUUID(),
    createdAt: now.toISOString(),
    state: "complete",
    count: catalog.length,
    error: null,
    coverage: [...new Set(catalog.map(([, category]) => category))].map(
      (name) => ({
        name,
        pages: 1,
        complete: true,
        collected: catalog.filter(([, category]) => category === name).length,
      }),
    ),
  };
}

function initial(now) {
  return {
    config: { ...defaults },
    registeredAt: null,
    verified: true,
    runs: [collect(now)],
    batches: [],
    exposures: {},
    cards: {},
  };
}

function candidates(state, now, evaluate) {
  const rows = catalog.map(
    ([title, category, base, price, shipping, stars, available], i) => {
      const id = String(i + 1);
      const item = normalize(
        {
          id,
          productName: title,
          storeName: category + " 예시 상점",
          salePrice: base,
          discountedSalePrice: price,
          reviewInfo: { averageReviewScore: stars, totalReviewCount: 300 },
        },
        state.verified
          ? {
              canonicalKey: id,
              offerKey: id,
              price,
              shipping,
              available,
              affiliateEligible: true,
              optionVerified: true,
              publicDiscount: true,
              source: "sample",
              description: "시험용 상품",
            }
          : null,
      );
      const row = {
        id,
        title,
        store: item.store,
        observedAt: state.runs[0].createdAt,
        publicCost: item.publicCost,
        salePrice: price,
        score: null,
        eligible: false,
        reasons: item.verified
          ? ["unscored"]
          : state.verified
            ? item.reasons
            : ["purchase_unverified"],
      };
      if (!evaluate) return row;
      const history = Array.from({ length: 7 }, (_, day) => ({
        observedAt: new Date(+now - (day + 1) * dayMs),
        offerKey: id,
        publicCost: base,
        verified: true,
      }));
      const result = score(item, history, now, state.config);
      const previous = state.exposures[id];
      const repeat = repeatReason(
        now,
        previous && {
          ...previous,
          exposedAt: new Date(previous.exposedAt),
        },
        false,
        item.publicCost ?? 0,
        id,
        state.config,
      );
      const reasons = repeat ? [...result.reasons, repeat] : result.reasons;
      return {
        ...row,
        canonicalKey: id,
        commissionRate: null,
        score: result.total,
        eligible: reasons.length === 0,
        reasons,
        breakdown: result.breakdown,
      };
    },
  );
  return evaluate ? rank(rows) : rows;
}

// This view only contains server-defined Korean copy, catalogue data and formatted numbers.
function cards(state) {
  const entries = briefing.map((lines, i) => ({ id: i + 1, lines }));
  for (const [id, product] of Object.entries(state.cards)) {
    entries.push({
      id: Number(id),
      lines: [
        product.title,
        won(product.publicCost),
        "테스트 상품의 배송비 포함 가격",
        "구매나 외부 게시는 진행되지 않습니다.",
      ],
    });
  }
  return entries;
}

function cardMarkup({ id, lines: [title, summary, line1, line2] }) {
  const [base, accent] = [
    ["#10294a", "#78eabe"],
    ["#2a1c50", "#ffb989"],
    ["#103f41", "#e3ef80"],
  ][(id - 1) % 3];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 800" width="640" height="800" role="img" aria-label="${title}">
    <rect width="640" height="800" fill="${base}"/>
    <g font-family="Pretendard, Apple SD Gothic Neo, Malgun Gothic, sans-serif" fill="#fff">
      <text x="46" y="74" font-size="24" font-weight="700" fill="${accent}">프로젝트 스터디  /  ${id < 100 ? "모임 안내" : "핫딜 체험"}</text>
      <text x="46" y="189" font-size="54" font-weight="800">${title}</text>
      <text x="46" y="257" font-size="38" fill="${accent}">${summary}</text>
      <g transform="translate(320 433) rotate(-10)" fill="${accent}">
        <circle cx="0" cy="0" r="124" opacity=".15"/>
        <rect x="-109" y="-69" width="218" height="157" rx="15"/>
        <path d="M-95 -87H-36Q-13 -87 0 -71Q13 -87 36 -87H95V54H36Q13 54 0 70Q-13 54 -36 54H-95Z" fill="#fff"/>
        <path d="M0 -70V65M-77 -47H-25M-77 -20H-35M21 -47H74M21 -20H60" fill="none" stroke="${base}" stroke-width="7" stroke-linecap="round"/>
      </g>
      <text x="46" y="639" font-size="28">${line1}</text>
      <text x="46" y="682" font-size="28">${line2}</text>
      <path d="M46 722H594" stroke="#ffffff" opacity=".35"/>
      <text x="46" y="769" fill="${accent}" font-size="21">워크스페이스  ·  예시 카드</text>
    </g>
  </svg>`;
}

export function mountCards(router, { db, deliver }) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS workspace_deals(owner TEXT PRIMARY KEY, payload TEXT NOT NULL)",
  );
  const get = db.prepare("SELECT payload FROM workspace_deals WHERE owner=?");
  const save = db.prepare(
    "INSERT INTO workspace_deals VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET payload=excluded.payload",
  );
  const scope = "/api/brandconnect";
  function route(method, path, handle) {
    router[method](path, (req, res) => {
      if (!req.owner)
        return res.status(401).json({ error: "로그인이 필요합니다." });
      const now = new Date();
      const row = get.get(req.owner);
      const state = row ? JSON.parse(row.payload) : initial(now);
      res.set("Cache-Control", "private, no-store");
      let reply;
      db.exec("SAVEPOINT workspace_deals_request");
      try {
        reply = handle(state, req, now);
        if (reply.error) {
          db.exec("ROLLBACK TO workspace_deals_request");
        } else if (!row || method !== "get") {
          save.run(req.owner, JSON.stringify(state));
        }
        db.exec("RELEASE workspace_deals_request");
      } catch (error) {
        db.exec(
          "ROLLBACK TO workspace_deals_request; RELEASE workspace_deals_request",
        );
        throw error;
      }
      if (reply.error)
        return res.status(reply.status).json({ error: reply.error });
      if (typeof reply === "string") {
        return res
          .set("Content-Security-Policy", "default-src 'none'; sandbox")
          .type("image/svg+xml")
          .send(reply);
      }
      return res.json(reply);
    });
  }

  route("get", "/api/briefings", (state, req, now) => [
    {
      id: 1,
      day: kstDay(now),
      state: "preview",
      error: null,
      cards: cards(state).map(({ id, lines }, i) => ({
        id,
        position: i + 1,
        title: lines[0],
        state: "ready",
      })),
    },
  ]);
  route("get", "/api/cards/:id.png", (state, req) => {
    const item = cards(state).find((card) => String(card.id) === req.params.id);
    return item
      ? cardMarkup(item)
      : { status: 404, error: "카드를 찾을 수 없습니다." };
  });
  route("get", scope + "/status", (state, req, now) => ({
    scoring: { basis: "history", dailyPeriod: null },
    workerRunning: false,
    config: state.config,
    runs: state.runs,
    batches: state.batches.map(({ items, ...publicBatch }) => publicBatch),
    channel: { ...room, verifiedAt: state.registeredAt },
    counts: {
      products: catalog.length,
      snapshots: catalog.length * (7 + state.runs.length),
      verified: state.verified ? catalog.filter((row) => row[6]).length : 0,
      historyDays: 7,
    },
    nextAt:
      SLOTS.map((slot) => scheduledAt(kstDay(now), slot)).find(
        (time) => time > now,
      ) ?? scheduledAt(kstDay(new Date(+now + dayMs)), 7),
    reasonLabels: {
      ...reasonLabels,
      unscored: "구매 조건 확인 완료 · 평가 전",
    },
  }));
  route("post", scope + "/session-check", () => ({
    authenticated: true,
    sample: true,
  }));
  route("post", scope + "/register", (state, req, now) => {
    state.registeredAt = now.toISOString();
    return { ...room, verifiedAt: state.registeredAt };
  });
  route("patch", scope + "/config", (state, req) => {
    const changes = req.body;
    if (
      !changes ||
      !Object.keys(changes).length ||
      Object.entries(changes).some(([key, value]) =>
        key === "minScore"
          ? !Number.isFinite(value) || value < 70 || value > 100
          : !["includeImage", "enabled"].includes(key) ||
            typeof value !== "boolean",
      )
    ) {
      return {
        status: 400,
        error: "점수는 70점에서 100점 사이로 설정해 주세요.",
      };
    }
    if (changes.enabled && !state.registeredAt) {
      return { status: 409, error: "먼저 대상 방 연결 확인을 눌러 주세요." };
    }
    Object.assign(state.config, changes);
    return state.config;
  });
  route("post", scope + "/collect", (state, req, now) => {
    state.runs = [collect(now), ...state.runs.slice(0, 7)];
    state.verified = false;
    return state.runs[0];
  });
  route("post", scope + "/verify", (state) => {
    state.verified = true;
    return { verified: catalog.filter((row) => row[6]).length };
  });
  route("get", scope + "/candidates", (state, req, now) => {
    const { batchId, skip = "0", eligible } = req.query;
    if (typeof skip !== "string" || !/^\d{1,6}$/.test(skip))
      return { status: 400, error: "페이지 범위를 확인해 주세요." };
    const source = batchId
      ? state.batches.find((b) => b.id === batchId)?.items
      : candidates(state, now, false);
    if (!source)
      return {
        status: 404,
        error: "평가 내역을 찾을 수 없습니다. 다시 평가해 주세요.",
      };
    const items =
      eligible === "true" ? source.filter((i) => i.eligible) : source;
    return {
      total: items.length,
      items: items.slice(Number(skip), Number(skip) + 50),
    };
  });
  for (const mode of ["preview", "publish"]) {
    route("post", scope + "/" + mode, (state, req, now) => {
      const slot = req.body?.slot;
      if (!SLOTS.includes(slot))
        return { status: 400, error: "평가 회차를 선택하세요." };
      if (!state.verified)
        return {
          status: 409,
          error: "수집한 상품의 구매 조건 확인을 먼저 눌러 주세요.",
        };
      if (mode === "publish" && !state.config.enabled)
        return { status: 409, error: "테스트 게시를 먼저 켜 주세요." };
      const items = candidates(state, now, true);
      const selected = items
        .filter((row) => row.eligible)
        .slice(0, state.config.perBatch);
      const batch = {
        id: randomUUID(),
        day: kstDay(now),
        slot,
        mode,
        items,
        state:
          mode === "preview" ? "preview" : selected.length ? "done" : "empty",
        error: selected.length
          ? null
          : "조건에 맞는 상품이 없습니다. 점수와 중복 여부를 확인하세요.",
        publications: [],
      };
      if (mode === "publish") {
        for (const item of selected) {
          const { id, title, publicCost } = item;
          const parts = [
            { kind: "text", state: "sent", requestId: randomUUID() },
          ];
          if (state.config.includeImage) {
            state.cards[100 + Number(id)] = { title, publicCost };
            parts.push({
              kind: "image",
              state: "ready",
              requestId: randomUUID(),
            });
          }
          const suffix = state.config.includeImage
            ? "\n상품 카드는 카드뉴스에서 확인하세요."
            : "";
          deliver(
            req.owner,
            "[핫딜 체험] " + title + " · " + won(publicCost) + suffix,
          );
          state.exposures[id] = {
            state: "sent",
            offerKey: id,
            exposedAt: now.toISOString(),
            publicCost,
          };
          batch.publications.push({
            id: randomUUID(),
            title,
            publicCost,
            state: "sent",
            parts,
          });
        }
      }
      state.batches = [batch, ...state.batches.slice(0, 11)];
      return { batchId: batch.id, selected, count: selected.length };
    });
  }
}
