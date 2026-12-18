"use client";

import { useRef, useState } from "react";
import { ArrowUp, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMembership } from "@/components/membership";

type Props = {
  text: string;
  disabled: boolean;
  apply: (value: string) => void;
};
const modes = {
  polish: "문장 다듬기",
  notice: "공지로 정리",
  summary: "핵심 요약",
};
type Mode = keyof typeof modes;
type Suggestion = { source: string; result: string; mode: Mode };

export function DraftAssistant(props: Props) {
  const { account } = useMembership();
  // Do not retain a previous account's draft preview on logout.
  return <Editor key={account?.id ?? "guest"} {...props} />;
}

function Editor({ text, disabled, apply }: Props) {
  const { account, openLogin, openAccount, refresh } = useMembership();
  const [mode, setMode] = useState<Mode>("polish");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Suggestion>();
  const [applied, setApplied] = useState<Suggestion>();
  const [error, setError] = useState("");
  const running = useRef(false);
  const empty = !text.trim(),
    tooLong = text.length > 2000;
  const stale = preview && preview.source !== text;

  async function generate() {
    if (!account || disabled || empty || tooLong || running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/mission-api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, mode, requestId: crypto.randomUUID() }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.text !== "string") {
        setError(
          data.error ||
            "문장을 완성하지 못했습니다. 잠시 후 다시 시도해 주세요.",
        );
        return;
      }
      setPreview({ source: text, result: data.text, mode });
    } catch {
      setError(
        "응답을 받지 못했어요. 남은 횟수를 확인한 뒤 다시 시도해 주세요.",
      );
    } finally {
      refresh();
      setBusy(false);
      running.current = false;
    }
  }

  return (
    <section
      aria-label="AI 초안 편집"
      className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-amber-700" aria-hidden /> AI 문장
          도우미
        </h3>
        {account && (
          <button
            type="button"
            onClick={openAccount}
            className="text-xs font-medium underline underline-offset-4"
          >
            잔여 {account.credits}회 · 충전
          </button>
        )}
      </div>
      <p className="text-xs leading-5 text-zinc-600">
        위에 작성한 문장만 Google Vertex AI에 보냅니다. 개인정보는 제외해
        주세요. 결과를 검토하고 직접 적용할 수 있습니다.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="편집 방법"
          className="flex flex-wrap gap-1 rounded-lg border bg-white p-1"
        >
          {(Object.keys(modes) as Mode[]).map((key) => (
            <button
              type="button"
              key={key}
              disabled={busy}
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
              className="rounded-md px-2 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 aria-pressed:bg-zinc-900 aria-pressed:text-white"
            >
              {modes[key]}
            </button>
          ))}
        </div>
        {account ? (
          account.credits > 0 ? (
            <Button
              type="button"
              onClick={generate}
              disabled={
                busy || disabled || tooLong || empty || !account.aiReady
              }
              className="h-9 bg-yellow-300 font-semibold text-zinc-950 hover:bg-yellow-400"
            >
              {busy ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  다듬는 중
                </>
              ) : (
                "AI 제안 받기 · 1회"
              )}
            </Button>
          ) : (
            <Button type="button" onClick={openAccount}>
              이용권 충전
            </Button>
          )
        ) : (
          <Button type="button" onClick={openLogin} variant="outline">
            {account === undefined ? "계정 확인" : "로그인하고 이용하기"}
          </Button>
        )}
        <span className="ml-auto text-xs text-zinc-500">
          {text.length.toLocaleString("ko-KR")} / 2,000자
        </span>
      </div>
      <div
        role="status"
        className="text-xs leading-5 text-zinc-600 empty:hidden"
      >
        {error ? (
          <span className="text-red-700">{error}</span>
        ) : tooLong ? (
          "AI로 편집할 문장을 2,000자 이내로 줄여 주세요."
        ) : account && !account.aiReady ? (
          "AI 설정을 확인해 주세요. 기존 메시지 작성은 계속할 수 있습니다."
        ) : busy ? (
          "초안을 작성하고 있습니다. 잠시 기다려 주세요."
        ) : stale ? (
          "원문이 바뀌었습니다. 최신 내용으로 다시 제안을 받아 주세요."
        ) : applied && applied.result === text ? (
          <span>
            작성창에 적용했습니다. 전송 전 내용을 확인하세요.{" "}
            <button
              type="button"
              className="inline-flex items-center gap-1 font-semibold underline"
              disabled={disabled || busy}
              onClick={() => {
                apply(applied.source);
                setApplied(undefined);
                setPreview(undefined);
              }}
            >
              <RotateCcw className="size-3" />
              원문 복원
            </button>
          </span>
        ) : empty ? (
          "예시 문장 · 금요일 오후 2시 독서 모임은 도서관 3층에서 열립니다."
        ) : null}
      </div>
      {preview && (
        <div className="grid gap-2 rounded-xl border bg-white p-3">
          <label htmlFor="ai-suggestion" className="text-sm font-medium">
            {modes[preview.mode]} 결과
          </label>
          <Textarea
            id="ai-suggestion"
            value={preview.result}
            rows={5}
            disabled={busy}
            maxLength={6000}
            onChange={(e) => setPreview({ ...preview, result: e.target.value })}
          />
          <p className="text-xs text-zinc-600">
            날짜, 금액, 이름을 확인해 주세요. 적용해도 메시지는 발송되지
            않습니다.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              disabled={busy}
              variant="ghost"
              onClick={() => setPreview(undefined)}
            >
              결과 닫기
            </Button>
            <Button
              type="button"
              disabled={busy || disabled || !!stale || !preview.result.trim()}
              onClick={() => {
                setApplied(preview);
                apply(preview.result);
                setPreview(undefined);
              }}
            >
              <ArrowUp />
              작성창에 적용
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
