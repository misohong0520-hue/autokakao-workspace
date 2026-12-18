"use client";

import {
  ArrowLeft,
  Check,
  CreditCard,
  LoaderCircle,
  Ticket,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const price = 1_000;
const quantity = 20;
const canceled = "테스트 결제를 취소했어요. 이용 횟수는 그대로예요.";
const isCancellation = (code: unknown) =>
  code === "USER_CANCEL" || code === "PAY_PROCESS_CANCELED";
const attemptKey = "workspace.toss.pending";

async function recordCancellation(id: string | null) {
  if (!id || !/^order_[a-f0-9]{32}$/.test(id)) return canceled;
  try {
    await request(`/orders/${id}/cancel`, {});
    return canceled;
  } catch {
    return "결제창을 닫았습니다. 결제 내역에서 주문 상태를 다시 확인해 주세요.";
  }
}

type Account = { name: string; credits: number; payReady: boolean };
type Order = {
  orderId: string;
  orderName: string;
  amount: number;
  credits: number;
  customerKey: string;
  clientKey: string;
};
type Receipt = { orderId: string; credits: number; added: number };
type Screen =
  | { phase: "loading" | "confirming" }
  | { phase: "ready" | "opening"; account: Account; message?: string }
  | { phase: "error"; message: string; retryId?: string }
  | { phase: "done"; receipt: Receipt };

class CheckoutError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/mission-api${path}`, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new CheckoutError(
      data.error || "요청을 처리하지 못했어요.",
      response.status,
    );
  }
  return data;
}

async function confirmOrder(
  orderId: string,
  paymentKey?: string,
): Promise<Screen> {
  try {
    const receipt = paymentKey
      ? await request<Receipt>("/confirm", {
          orderId,
          paymentKey,
          amount: price,
        })
      : await request<Receipt>(
          `/orders/${encodeURIComponent(orderId)}/retry`,
          {},
        );
    if (
      receipt.orderId !== orderId ||
      !Number.isInteger(receipt.credits) ||
      (receipt.added !== 0 && receipt.added !== quantity)
    ) {
      throw new CheckoutError("주문 결과를 다시 확인해 주세요.");
    }
    return { phase: "done", receipt };
  } catch (error) {
    const definite =
      error instanceof CheckoutError &&
      [400, 401, 403, 404].includes(error.status);
    return {
      phase: "error",
      message:
        error instanceof CheckoutError
          ? error.message
          : "결제 결과를 받지 못했어요. 같은 주문을 다시 확인해 주세요.",
      retryId: definite ? undefined : orderId,
    };
  }
}

export default function CheckoutPage() {
  const [screen, setScreen] = useState<Screen>({ phase: "loading" });
  const started = useRef(false);

  useEffect(() => {
    // 개발 모드에서 이펙트가 재실행되어도 승인 요청은 한 번만 보낸다.
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    if (window.location.search)
      window.history.replaceState(null, "", "/checkout");

    const result = query.get("result");
    const attempt = sessionStorage.getItem(attemptKey);
    if (result) sessionStorage.removeItem(attemptKey);
    if (result === "success") {
      const orderId = query.get("orderId");
      const paymentKey = query.get("paymentKey");
      if (
        !orderId ||
        !/^order_[a-f0-9]{32}$/.test(orderId) ||
        !paymentKey ||
        !/^[A-Za-z0-9_-]{1,200}$/.test(paymentKey) ||
        query.get("amount") !== String(price)
      ) {
        setScreen({
          phase: "error",
          message:
            "주문 정보나 결제 금액이 올바르지 않아 승인을 요청하지 않았어요.",
        });
        return;
      }
      setScreen({ phase: "confirming" });
      void confirmOrder(orderId, paymentKey).then(setScreen);
      return;
    }

    const notice =
      result !== "fail"
        ? undefined
        : isCancellation(query.get("code")) &&
            (!attempt || query.get("attempt") === attempt)
          ? recordCancellation(attempt)
          : "결제 인증에 실패했어요. 다시 시도해 주세요.";
    void Promise.all([request<Account>("/me"), notice]).then(
      ([account, message]) => setScreen({ phase: "ready", account, message }),
      (error) =>
        setScreen({
          phase: "error",
          message:
            error instanceof CheckoutError
              ? error.message
              : "이용 정보를 불러오지 못했어요.",
        }),
    );
  }, []);

  async function pay(account: Account, gift = false) {
    setScreen({ phase: "opening", account });
    let attempt: string | null = null;
    try {
      const order = await request<Order>("/orders", {});
      if (
        !/^test_ck_[a-zA-Z0-9_-]+$/.test(order.clientKey) ||
        order.amount !== price ||
        order.credits !== quantity
      ) {
        throw new CheckoutError(
          "테스트 결제 설정이나 상품 정보가 일치하지 않아요.",
        );
      }
      const { loadTossPayments } =
        await import("@tosspayments/tosspayments-sdk");
      const toss = await loadTossPayments(order.clientKey);
      const payment = toss.payment({ customerKey: order.customerKey });
      attempt = order.orderId;
      sessionStorage.setItem(attemptKey, attempt);
      const checkout = `${window.location.origin}/checkout`;
      const details = {
        amount: { currency: "KRW" as const, value: order.amount },
        orderId: order.orderId,
        orderName: order.orderName,
        successUrl: `${checkout}?result=success`,
        failUrl: `${checkout}?result=fail&attempt=${order.orderId}`,
      };
      if (gift) {
        await payment.requestPayment({
          ...details,
          method: "GAME_GIFT_CERTIFICATE",
        });
      } else {
        await payment.requestPayment({
          ...details,
          method: "CARD",
          card: { flowMode: "DEFAULT" },
        });
      }
    } catch (error) {
      sessionStorage.removeItem(attemptKey);
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      const message =
        error instanceof CheckoutError
          ? error.message
          : isCancellation(code)
            ? await recordCancellation(attempt)
            : "결제가 완료되지 않았어요. 잠시 후 다시 시도해 주세요." +
              (typeof code === "string" && /^[A-Z_]{3,50}$/.test(code)
                ? " (" + code + ")"
                : "");
      setScreen({ phase: "ready", account, message });
    }
  }

  const account = "account" in screen ? screen.account : undefined;
  const receipt = screen.phase === "done" ? screen.receipt : undefined;
  const retryId = screen.phase === "error" ? screen.retryId : undefined;
  const busy = ["loading", "confirming", "opening"].includes(screen.phase);
  const message =
    account && !account.payReady
      ? "테스트 결제 키가 설정되지 않았어요."
      : "message" in screen
        ? screen.message
        : undefined;
  const button =
    "flex w-full min-h-13 items-center justify-center gap-2 rounded-xl bg-[#fee500] px-4 py-3 font-bold transition hover:bg-[#f5da00] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-zinc-900 disabled:bg-zinc-100 disabled:text-zinc-500";

  return (
    <main className="grid min-h-dvh place-items-center bg-zinc-50 px-4 py-10 text-zinc-950">
      <section className="w-full max-w-[420px] rounded-3xl border border-zinc-200 bg-white p-6 shadow-[0_14px_50px_-24px_#18181b30] sm:p-8">
        <header className="mb-7 flex items-center justify-between">
          <span className="grid size-11 place-items-center rounded-2xl bg-[#fee500]">
            {receipt ? (
              <Check aria-hidden />
            ) : (
              <Ticket className="-rotate-12" aria-hidden />
            )}
          </span>
          <span className="rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-bold text-yellow-300">
            테스트 결제
          </span>
        </header>

        <div aria-live="polite">
          <h1 className="text-2xl font-bold tracking-tight">
            {receipt
              ? receipt.added
                ? `${receipt.added}회를 충전했어요`
                : "이미 충전된 주문이에요"
              : screen.phase === "confirming"
                ? "결제 확인 중"
                : screen.phase === "error"
                  ? "주문 확인이 필요해요"
                  : "AI 문장 도우미 충전"}
          </h1>
          <p className="mt-2 text-sm leading-6 text-zinc-600">
            토스페이먼츠 테스트 모드로 실제 청구되지 않아요.
          </p>
          <dl className="my-7 space-y-4 text-sm">
            {account && (
              <div className="flex justify-between gap-4">
                <dt className="shrink-0 text-zinc-500">충전 계정</dt>
                <dd className="break-all text-right font-semibold">
                  {account.name}
                </dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-zinc-500">상품</dt>
              <dd className="font-semibold">AI 문장 도우미 {quantity}회</dd>
            </div>
            {(account || receipt) && (
              <div className="flex justify-between">
                <dt className="text-zinc-500">
                  {receipt ? "남은 횟수" : "충전 전 → 충전 후"}
                </dt>
                <dd className="font-semibold">
                  {account
                    ? `${account.credits}회 → ${account.credits + quantity}회`
                    : `${receipt?.credits}회`}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-dashed border-zinc-300 pt-5">
              <dt className="font-semibold">테스트 결제 금액</dt>
              <dd className="text-2xl font-bold tracking-tight">
                {price.toLocaleString("ko-KR")}원
              </dd>
            </div>
          </dl>
          {message && (
            <p
              role="alert"
              className="mb-5 break-keep rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-950"
            >
              {message}
            </p>
          )}
        </div>

        {busy ? (
          <button type="button" className={button} disabled>
            <LoaderCircle aria-hidden className="size-5 animate-spin" />
            {screen.phase === "confirming"
              ? "주문 확인 중"
              : screen.phase === "opening"
                ? "결제창 여는 중"
                : "이용 정보 확인 중"}
          </button>
        ) : retryId ? (
          <button
            type="button"
            className={button}
            onClick={() => {
              setScreen({ phase: "confirming" });
              void confirmOrder(retryId).then(setScreen);
            }}
          >
            결제 결과 다시 확인하기
          </button>
        ) : account?.payReady ? (
          <div className="space-y-3">
            <button
              type="button"
              className={button}
              onClick={() => pay(account)}
            >
              <CreditCard aria-hidden className="size-5" />
              카드로 테스트 결제하기
            </button>
            <button
              type="button"
              className="flex w-full min-h-12 items-center justify-center gap-2 rounded-xl border border-zinc-300 text-sm font-semibold hover:bg-zinc-50"
              onClick={() => pay(account, true)}
            >
              <Ticket aria-hidden className="size-5" />
              가상 게임문화상품권으로 테스트
            </button>
            <p className="text-xs leading-5 text-zinc-600">
              카드 없이 체험하려면 가상 상품권을 선택하세요. 테스트용 숫자만
              입력하고 실제 상품권 번호는 입력하지 마세요.
            </p>
          </div>
        ) : (
          <button
            type="button"
            className={button}
            onClick={() => window.close()}
          >
            이 탭 닫기
          </button>
        )}
        <Link
          href="/"
          prefetch={false}
          className="mt-5 flex items-center justify-center gap-1 py-1 text-sm text-zinc-600 hover:text-zinc-950"
        >
          <ArrowLeft aria-hidden className="size-4" /> 워크스페이스로 돌아가기
        </Link>
      </section>
    </main>
  );
}
