"use client";

import { useState } from "react";
import { useSampleWorkspace } from "@/hooks/use-pc";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Pause, Play, RefreshCw } from "lucide-react";
import { api, errorText } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface Run {
  id: string;
  state: string;
  count: number;
  error: string | null;
  createdAt: string;
  coverage:
    | {
        name: string;
        collected: number;
        pages: number;
        complete: boolean;
        countMismatch?: boolean;
      }[]
    | null;
}
interface Batch {
  id: string;
  slot: number;
  mode: string;
  state: string;
  error: string | null;
  day: string;
  publications: {
    id: string;
    title: string;
    state: string;
    publicCost: number;
    parts: { kind: string; state: string; requestId: string }[];
  }[];
}
interface Status {
  scoring: {
    basis: "today" | "history";
    dailyPeriod: { start: string; endExclusive: string } | null;
  };
  workerRunning: boolean;
  channel: { title: string; chatId: string | null; verifiedAt: string | null };
  config: {
    enabled: boolean;
    minScore: number;
    perBatch: number;
    includeImage: boolean;
    cooldownHours: number;
    earlyHours: number;
    priceDropBps: number;
    historyDays: number;
  };
  runs: Run[];
  batches: Batch[];
  counts: {
    products: number;
    snapshots: number;
    verified: number;
    historyDays: number;
  };
  nextAt: string;
  reasonLabels: Record<string, string>;
}
interface Candidate {
  id: string;
  title: string;
  store: string;
  score: number | null;
  eligible: boolean;
  reasons: string[];
  publicCost: number | null;
  salePrice: number | null;
  observedAt: string;
  breakdown?: Record<string, unknown>;
}
const mentor = process.env.NEXT_PUBLIC_WORKSPACE === "mentor";
const labels: Record<string, string> = {
  queued: "대기",
  running: "수집 중",
  collecting: "수집 준비",
  prefetching: "사전 수집 중",
  prefetched: "사전 수집 완료",
  complete: "수집 완료",
  failed: "실패",
  preview: "미리보기",
  ready: "카드뉴스 생성 완료",
  publishing: "게시 중",
  done: "처리 완료",
  empty: "선정 상품 없음",
  held: "보류",
  skipped: "회차 건너뜀",
  sent: "게시 완료",
  confirmed: "직접 게시 확인",
  submitted: "서버 접수·확인 필요",
  uncertain: "결과 확인 필요",
  prepared: "준비됨",
  cancelled: "취소",
};
const date = (s: string) =>
  new Date(s).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
const won = (n: number | null) =>
  n === null ? "미확인" : `${n.toLocaleString("ko-KR")}원`;

export default function HotdealPanel() {
  const mentor = useSampleWorkspace();
  const client = useQueryClient();
  const [slot, setSlot] = useState(18),
    [batchId, setBatchId] = useState<string>(),
    [skip, setSkip] = useState(0),
    [onlyEligible, setOnlyEligible] = useState(false);
  const [editScore, setEditScore] = useState<number>(),
    [notice, setNotice] = useState("");
  const status = useQuery({
    queryKey: ["bc", "status"],
    queryFn: async () =>
      (await api.get<Status>("/api/brandconnect/status")).data,
    refetchInterval: 5000,
  });
  const candidates = useQuery({
    queryKey: ["bc", "candidates", batchId, skip, onlyEligible],
    queryFn: async () =>
      (
        await api.get<{ items: Candidate[]; total: number }>(
          "/api/brandconnect/candidates",
          { params: { batchId, skip, eligible: onlyEligible } },
        )
      ).data,
    refetchInterval: 10000,
  });
  const action = useMutation({
    mutationFn: async ({ path, body }: { path: string; body?: unknown }) =>
      (
        await api.post<Record<string, unknown>>(
          `/api/brandconnect/${path}`,
          body ?? {},
        )
      ).data,
    onSuccess: (data, input) => {
      if (input.path === "preview" && typeof data.batchId === "string") {
        setBatchId(data.batchId);
        setSkip(0);
      }
      if (mentor) {
        config.reset();
        if (input.path === "collect" || input.path === "verify") {
          setBatchId(undefined);
          setOnlyEligible(false);
          setSkip(0);
        }
        if (input.path === "publish") {
          if (typeof data.batchId === "string") setBatchId(data.batchId);
          void client.invalidateQueries({ queryKey: ["briefings"] });
          void client.invalidateQueries({ queryKey: ["rooms"] });
          void client.invalidateQueries({ queryKey: ["read"] });
        }
        const messages: Record<string, string> = {
          "session-check": "현재 워크스페이스에 로그인되어 있습니다.",
          register:
            "이 계정의 프로젝트 스터디 방을 게시 대상으로 설정했습니다.",
          collect: "예시 상품을 수집했습니다. 이제 구매 조건을 확인해 주세요.",
          verify: `${data.verified}개 상품의 구매 조건을 확인했습니다. 아래에서 점수를 평가해 보세요.`,
          preview: `${data.count}개 상품을 선정했습니다. 시험하려면 테스트 게시를 켜고 아래에서 게시해 보세요.`,
          publish: `${data.count}개 상품을 프로젝트 스터디 방에 올렸습니다. 방 목록에서 확인하세요.`,
        };
        setNotice(
          data.count === 0 && ["preview", "publish"].includes(input.path)
            ? "선정 상품이 없습니다. 아래 표에서 제외 이유를 확인하세요."
            : messages[input.path],
        );
        void client.invalidateQueries({ queryKey: ["bc"] });
        return;
      }
      setNotice(
        input.path === "collect"
          ? "수집을 접수했습니다. 창을 닫아도 실행 기록이 보존됩니다."
          : input.path === "session-check"
            ? "일반 브라우저 쿠키 인증을 확인했습니다."
            : "처리 결과를 갱신했습니다.",
      );
      void client.invalidateQueries({ queryKey: ["bc"] });
    },
  });
  const config = useMutation({
    mutationFn: async (body: Record<string, unknown>) =>
      (await api.patch("/api/brandconnect/config", body)).data,
    onSuccess: (_, update) => {
      setEditScore(undefined);
      if (mentor) {
        action.reset();
        setNotice(
          update.minScore !== undefined
            ? "최소 점수를 저장했습니다. 다시 평가하면 새 기준이 적용됩니다."
            : "테스트 게시 설정을 저장했습니다.",
        );
      }
      void client.invalidateQueries({ queryKey: ["bc"] });
    },
  });
  const data = status.data,
    busy = action.isPending || config.isPending;
  const error =
    status.error ?? action.error ?? config.error ?? candidates.error;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>네이버 브랜드커넥트 핫딜</CardTitle>
            <p className="mt-2 text-sm text-muted-foreground">
              {mentor
                ? "예시 상품을 수집하고 구매 조건을 확인한 뒤 점수를 평가해 보세요. 게시할 때는 대상 방을 연결하고 테스트 게시를 켜 주세요."
                : "전체 카테고리 후보에서 구매 조건을 확인하고 점수순으로 선정합니다."}
            </p>
          </div>
          <Badge variant={data?.config.enabled ? "default" : "secondary"}>
            {mentor
              ? data?.config.enabled
                ? "테스트 게시 허용"
                : "테스트 게시 중지"
              : data?.config.enabled
                ? data.workerRunning
                  ? "자동 운영 중"
                  : "예약 프로세스 연결 필요"
                : "자동 운영 중지"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["수집 상품", data?.counts.products],
              ["가격 기록", data?.counts.snapshots],
              ["구매 조건 확인 기록", data?.counts.verified],
              [
                "확인된 과거 관측일",
                data
                  ? `${data.counts.historyDays}일 / 최소 ${data.config.historyDays}일`
                  : undefined,
              ],
            ].map(([name, value]) => (
              <div key={String(name)} className="rounded-lg border p-4">
                <p className="text-xs text-muted-foreground">{name}</p>
                <p className="mt-2 text-2xl font-semibold tabular-nums">
                  {typeof value === "number"
                    ? value.toLocaleString("ko-KR")
                    : (value ?? "—")}
                </p>
              </div>
            ))}
          </div>
          <div className="rounded-lg bg-muted/50 p-4 text-sm leading-7">
            <p>
              목적지:{" "}
              <strong>{data?.channel.title ?? "네이버브랜드커넥트핫딜"}</strong>{" "}
              ·{" "}
              {data?.channel.verifiedAt
                ? "방 ID 미발송 확인 완료"
                : "대상 방 연결 필요"}
            </p>
            {mentor ? (
              <p>
                수동으로 게시한 내용은 내 테스트 방에만 저장됩니다. 외부 수집과
                예약 전송은 실행되지 않습니다.
              </p>
            ) : (
              <>
                <p>매일 07:00 · 12:00 · 18:00 · 22:00 KST, 회차당 최대 5개</p>
                <p>다음 예정 시각: {data ? date(data.nextAt) : "—"}</p>
              </>
            )}
            <p>
              당일 중복 금지 · 기본 72시간 제외 · 최소 24시간 경과와 구매 비용
              5% 하락 시 재평가
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            {data?.scoring.basis === "today" && data.scoring.dailyPeriod
              ? `당일 평가: ${data.scoring.dailyPeriod.start}부터 7일간 적용합니다. 당일 할인 40점, 리뷰 평점·수량 40점, 구매 조건·배송 20점으로 평가하며 ${data.scoring.dailyPeriod.endExclusive}부터 가격 이력 기준으로 전환합니다.`
              : "상품별로 최근 14일 중 7개 과거 관측 날짜와 전일 가격이 필요합니다."}{" "}
            배송비·옵션 등 구매 조건이 미확인이면 자동 게시를 보류합니다.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => action.mutate({ path: "session-check" })}
            >
              {mentor ? "워크스페이스 로그인 확인" : "쿠키 인증 확인"}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => action.mutate({ path: "register" })}
            >
              대상 방 연결 확인
            </Button>
            <Button
              disabled={
                busy ||
                data?.runs.some(
                  (r) => r.state === "running" || r.state === "queued",
                )
              }
              onClick={() => action.mutate({ path: "collect" })}
            >
              <RefreshCw className="size-4" />
              {mentor ? "예시 상품 수집" : "전체 카테고리 수집"}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => action.mutate({ path: "verify" })}
            >
              구매 조건 확인
            </Button>
            <Button
              variant="outline"
              disabled={busy || !data}
              onClick={() => config.mutate({ enabled: !data?.config.enabled })}
            >
              {data?.config.enabled ? (
                <Pause className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
              {mentor
                ? data?.config.enabled
                  ? "테스트 게시 중지"
                  : "테스트 게시 켜기"
                : data?.config.enabled
                  ? "자동 운영 중지"
                  : "자동 운영 켜기"}
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              최소 점수
              <Input
                type="number"
                min={70}
                max={100}
                value={editScore ?? data?.config.minScore ?? 70}
                onChange={(e) => setEditScore(Number(e.target.value))}
                className="w-28"
              />
            </label>
            <Button
              variant="outline"
              disabled={busy || editScore === undefined}
              onClick={() => config.mutate({ minScore: editScore })}
            >
              점수 저장
            </Button>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={data?.config.includeImage ?? true}
                disabled={busy || !data}
                onChange={(e) =>
                  config.mutate({ includeImage: e.target.checked })
                }
              />
              {mentor ? "상품 카드뉴스도 만들기" : "상품 이미지 함께 게시"}
            </label>
          </div>
        </CardContent>
      </Card>
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {errorText(error)}
        </div>
      )}
      {notice && (!mentor || !error) && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {(busy || status.isLoading) && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <LoaderCircle className="size-4 animate-spin" />
          처리 중입니다.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>수집과 검증 기록</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {!data?.runs.length && (
            <p className="text-sm text-muted-foreground">
              아직 수집 기록이 없습니다.
            </p>
          )}
          {data?.runs.slice(0, 3).map((run) => (
            <div key={run.id} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span>{date(run.createdAt)}</span>
                <span>
                  {labels[run.state] ?? run.state} ·{" "}
                  {run.count.toLocaleString("ko-KR")}개
                </span>
              </div>
              {run.error && <p className="mt-2 text-amber-800">{run.error}</p>}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {Array.isArray(run.coverage) &&
                  run.coverage.map((c) => (
                    <span key={c.name}>
                      {c.name} {c.collected.toLocaleString("ko-KR")}개 ·{" "}
                      {c.pages}페이지{c.complete ? " 확인" : " 진행"}
                    </span>
                  ))}
              </div>
            </div>
          ))}
          {data?.runs[0]?.coverage?.some((c) => c.countMismatch) && (
            <p className="text-xs text-muted-foreground">
              서버의 참고 총건수와 실제 수신 건수에 차이가 있습니다. 각 분류의
              마지막 커서까지 조회한 결과와 상품 중복 수를 별도로 기록했습니다.
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="gap-3">
          <CardTitle>상품 후보와 선정 근거</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm">
              평가 회차{" "}
              <select
                className="ml-2 rounded-md border p-2"
                value={slot}
                onChange={(e) => setSlot(Number(e.target.value))}
              >
                {[7, 12, 18, 22].map((s) => (
                  <option key={s} value={s}>
                    {s}시
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => action.mutate({ path: "preview", body: { slot } })}
            >
              점수 평가 · 미발송
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setBatchId(undefined);
                setSkip(0);
                if (mentor) setOnlyEligible(false);
              }}
            >
              수집 목록 보기
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={onlyEligible}
                onChange={(e) => {
                  setOnlyEligible(e.target.checked);
                  setSkip(0);
                }}
              />
              통과 상품만
            </label>
          </div>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>상품</TableHead>
                  <TableHead>가격</TableHead>
                  <TableHead>점수</TableHead>
                  <TableHead>검증 결과</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {candidates.data?.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="min-w-56 max-w-md whitespace-normal">
                      <p>{item.title}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {item.store} · {date(item.observedAt)}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {won(item.publicCost)}
                      {item.publicCost === null && (
                        <p className="text-xs text-muted-foreground">
                          목록 할인가 {won(item.salePrice)}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      {item.score === null ? "평가 전" : item.score.toFixed(2)}
                    </TableCell>
                    <TableCell className="min-w-48 whitespace-normal text-xs leading-6">
                      {item.eligible ? (
                        <Badge>선정 가능</Badge>
                      ) : (
                        item.reasons
                          .map((r) => data?.reasonLabels[r] ?? r)
                          .join(" · ")
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {!candidates.data?.items.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              표시할 후보가 없습니다.
            </p>
          )}
          <div className="mt-3 flex items-center justify-between gap-3 text-sm">
            <span>
              총 {candidates.data?.total.toLocaleString("ko-KR") ?? 0}건
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={!skip}
                onClick={() => setSkip(Math.max(0, skip - 50))}
              >
                이전
              </Button>
              <Button
                variant="outline"
                disabled={skip + 50 >= (candidates.data?.total ?? 0)}
                onClick={() => setSkip(skip + 50)}
              >
                다음
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>게시 회차</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              disabled={busy || !data?.config.enabled}
              onClick={() => action.mutate({ path: "publish", body: { slot } })}
            >
              {mentor
                ? "선정 상품을 테스트 방에 게시"
                : "선택 회차의 선정 상품 지금 게시"}
            </Button>
            <p className="text-xs text-muted-foreground">
              {mentor
                ? "점수와 중복 기준을 통과한 상품을 내 프로젝트 스터디 방에 올립니다. 생성한 카드는 카드뉴스 메뉴에서 확인하세요."
                : "검증·점수·중복 기준을 통과한 상품만 게시합니다. 이미지 사용 시 상품당 메시지 2건입니다."}
            </p>
          </div>
          {data?.batches.map((b) => (
            <div key={b.id} className="rounded-lg border p-3 text-sm">
              <p>
                {b.day.slice(0, 10)} {b.slot}시 ·{" "}
                {b.mode === "preview"
                  ? "미발송 평가"
                  : mentor
                    ? "테스트 게시"
                    : "실제 게시"}{" "}
                · {labels[b.state] ?? b.state}
              </p>
              {b.error && (
                <p className="mt-1 text-muted-foreground">{b.error}</p>
              )}
              {b.publications.map((p) => (
                <div key={p.id} className="mt-3 border-t pt-3">
                  <p>
                    {p.title} · {won(p.publicCost)} ·{" "}
                    {labels[p.state] ?? p.state}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {p.parts
                      .map(
                        (part) =>
                          `${part.kind === "text" ? "텍스트" : "이미지"}: ${labels[part.state] ?? part.state}`,
                      )
                      .join(" · ")}
                  </p>
                  {!["sent", "confirmed", "cancelled"].includes(p.state) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          action.mutate({
                            path: `publications/${p.id}/reconcile`,
                          })
                        }
                      >
                        저장된 결과 재조회
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          action.mutate({
                            path: `publications/${p.id}/resolve`,
                            body: { outcome: "sent" },
                          })
                        }
                      >
                        직접 확인: 게시됨
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          action.mutate({
                            path: `publications/${p.id}/resolve`,
                            body: { outcome: "not-sent" },
                          })
                        }
                      >
                        직접 확인: 전부 미게시
                      </Button>
                      <p className="w-full text-xs text-muted-foreground">
                        직접 확인 처리는 실제 방의 텍스트·이미지 전체를 확인한
                        뒤 사용하세요. 원래 요청 기록은 보존합니다.
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
