"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleUserRound, ExternalLink, Sparkles, X } from "lucide-react";
import { FeedbackForm, LoginForm } from "@/components/account-forms";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {endWindowsSession} from "@/lib/windows-session";

type Account = {
  id: string;
  name: string;
  credits: number;
  aiReady: boolean;
  payReady: boolean;
};

type Membership = {
  account: Account | null | undefined;
  openLogin: () => void;
  openAccount: () => void;
  openFeedback: () => void;
  logout: () => void;
  loggingOut: boolean;
  logoutFailed: boolean;
  refresh: () => void;
};

const MembershipContext = createContext<Membership | null>(null);
const accountKey = ["mission-me"] as const;

export function useMembership() {
  const value = useContext(MembershipContext);
  if (!value) throw new Error("MembershipProvider가 필요합니다.");
  return value;
}

function postEmpty(path: string) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export function MembershipProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("credits");
  const [socialFailure, setSocialFailure] = useState<string>();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("social") !== "error") return;
    const frame = window.requestAnimationFrame(() => {
      setSocialFailure(url.searchParams.get("error") || "unknown");
      for (const key of ["social", "error", "error_description"])
        url.searchParams.delete(key);
      window.history.replaceState(window.history.state, "", url);
      setOpen(true);
      dialog.current?.showModal();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);
  const me = useQuery({
    queryKey: accountKey,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Account | null> => {
      const response = await fetch("/mission-api/me", {
        signal,
        cache: "no-store",
      });
      if (response.status === 401) return null;
      if (!response.ok) throw new Error("계정을 확인하지 못했습니다.");
      return response.json();
    },
  });
  const account = me.isError ? undefined : me.data;
  const refresh = () => void me.refetch();
  const close = () => dialog.current?.close();
  function show() {
    setTab("credits");
    setOpen(true);
    dialog.current?.showModal();
    refresh();
  }

  const logout = useMutation({
    mutationFn: async () => {
      await endWindowsSession();
      const response = await postEmpty("/api/auth/sign-out");
      if (!response.ok && response.status !== 401) throw new Error();
    },
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: accountKey });
      client.setQueryData(accountKey, null);
      // PC 카카오톡의 방·대화 쿼리는 워크스페이스 계정과 별개다.
      client.removeQueries({ queryKey: ["mission-orders"] });
      client.removeQueries({ queryKey: ["mission-feedback"] });
      close();
    },
  });

  return (
    <MembershipContext.Provider
      value={{
        account,
        openLogin: show,
        openAccount: show,
        openFeedback: () => {
          show();
          setTab("feedback");
        },
        logout: () => logout.mutate(),
        loggingOut: logout.isPending,
        logoutFailed: logout.isError && !open,
        refresh,
      }}
    >
      {children}
      <dialog
        ref={dialog}
        aria-labelledby={title}
        onClose={() => {
          setOpen(false);
          setSocialFailure(undefined);
          if (!logout.isPending) logout.reset();
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[500px] max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white p-4 text-sm text-zinc-900 shadow-xl backdrop:bg-zinc-950/40 sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={title} className="text-lg font-semibold">
            {account ? "내 계정" : "워크스페이스 계정"}
          </h2>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="닫기"
            onClick={close}
          >
            <X aria-hidden />
          </Button>
        </div>
        {open &&
          (account === undefined ? (
            me.isError ? (
              <div role="alert">
                계정을 확인하지 못했습니다.{" "}
                <Button
                  variant="outline"
                  disabled={me.isFetching}
                  onClick={refresh}
                >
                  다시 시도
                </Button>
              </div>
            ) : (
              <p role="status">계정을 확인하고 있습니다…</p>
            )
          ) : account === null ? (
            <LoginForm
              socialFailure={socialFailure}
              onDone={() => {
                close();
                refresh();
              }}
            />
          ) : (
            <div key={account.id} className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 break-all font-medium">
                  {account.name}
                </span>
                <Button
                  variant="outline"
                  disabled={logout.isPending}
                  onClick={() => logout.mutate()}
                >
                  {logout.isPending ? "로그아웃 중…" : "로그아웃"}
                </Button>
              </div>
              {logout.isError && (
                <p role="alert" className="text-red-700">
                  로그아웃하지 못했습니다. 다시 시도해 주세요.
                </p>
              )}
              <Tabs defaultValue={tab} className="gap-4">
                <TabsList
                  aria-label="계정 메뉴"
                  className="w-full group-data-horizontal/tabs:h-10"
                >
                  <TabsTrigger value="credits">크레딧</TabsTrigger>
                  <TabsTrigger value="orders">결제 내역</TabsTrigger>
                  <TabsTrigger value="feedback">피드백</TabsTrigger>
                </TabsList>
                <TabsContent value="credits">
                  <Credits account={account} />
                </TabsContent>
                <TabsContent value="orders">
                  <Orders accountId={account.id} />
                </TabsContent>
                <TabsContent value="feedback">
                  <FeedbackForm />
                </TabsContent>
              </Tabs>
              <p className="border-t pt-3 text-xs leading-5 text-zinc-600">
                크레딧과 결제 내역은 워크스페이스 계정별로 관리됩니다. 계정을
                바꿔도 이 PC의 카카오톡 로그인과 대화는 그대로 유지됩니다.
              </p>
            </div>
          ))}
      </dialog>
    </MembershipContext.Provider>
  );
}

export function MembershipTools() {
  const { account, openAccount, openLogin } = useMembership();
  return (
    <Button
      type="button"
      variant="outline"
      aria-haspopup="dialog"
      aria-label={account ? "내 계정" : undefined}
      aria-description={
        account
          ? `${account.name}, AI 크레딧 ${account.credits}회 남음`
          : undefined
      }
      onClick={account ? openAccount : openLogin}
      className="gap-2 bg-white"
    >
      <CircleUserRound aria-hidden />
      {account ? (
        <>
          <span className="hidden max-w-24 truncate sm:inline">
            {account.name}
          </span>
          <span className="rounded-md bg-yellow-100 px-1.5 py-0.5 text-xs font-semibold text-zinc-900">
            AI {account.credits.toLocaleString("ko-KR")}회
          </span>
        </>
      ) : account === null ? (
        "로그인"
      ) : (
        "계정 확인"
      )}
    </Button>
  );
}

function Credits({ account }: { account: Account }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4">
        <span className="flex items-center gap-2 font-medium">
          <Sparkles aria-hidden className="size-4 text-amber-600" />
          남은 AI 크레딧
        </span>
        <strong className="text-xl tabular-nums">
          {account.credits.toLocaleString("ko-KR")}회
        </strong>
      </div>
      <p>AI 문장 도우미 20회 · 1,000원</p>
      <a
        href="/checkout"
        target="_blank"
        rel="noopener"
        className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-yellow-300 font-semibold hover:bg-yellow-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-800"
      >
        테스트 결제 <ExternalLink aria-hidden className="size-4" />
      </a>
      <p className="text-xs leading-5 text-zinc-600">
        새 탭에서 테스트 결제를 진행합니다. 실제 금액은 청구되지 않습니다.
        {!account.payReady && " 테스트 결제 키를 설정해야 결제할 수 있습니다."}
      </p>
    </div>
  );
}

const orderStatus = {
  PENDING: "결제 대기",
  CANCELED: "결제 취소",
  CONFIRMING: "결제 확인 중",
  PAID: "결제 완료",
  FAILED: "결제 실패",
};

type Order = {
  orderId: string;
  orderName: string;
  amount: number;
  status: keyof typeof orderStatus;
  createdAt: string;
  paidAt?: string;
};

function Orders({ accountId }: { accountId: string }) {
  const { refresh } = useMembership();
  const client = useQueryClient();
  const queryKey = ["mission-orders", accountId];
  const orders = useQuery({
    queryKey,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }): Promise<Order[]> => {
      const response = await fetch("/mission-api/orders", {
        signal,
        cache: "no-store",
      });
      if (response.status === 401) refresh();
      if (!response.ok) throw new Error();
      return (await response.json()).items;
    },
  });
  const retry = useMutation({
    gcTime: 0,
    mutationFn: async (id: string) => {
      const response = await postEmpty(
        `/mission-api/orders/${encodeURIComponent(id)}/retry`,
      );
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || "결제 결과를 확인하지 못했습니다.");
      }
    },
    onSettled: () => {
      refresh();
      return client.invalidateQueries({ queryKey });
    },
  });

  if (orders.isPending) return <p role="status">결제 내역을 불러오는 중…</p>;
  if (orders.isError) {
    return (
      <div role="alert">
        결제 내역을 불러오지 못했습니다.{" "}
        <Button variant="outline" onClick={() => void orders.refetch()}>
          다시 시도
        </Button>
      </div>
    );
  }
  if (!orders.data.length)
    return (
      <p className="py-4 text-center text-zinc-600">
        테스트 결제 내역이 없습니다.
      </p>
    );
  return (
    <>
      <p className="text-xs text-zinc-600">
        최근 테스트 주문 10건까지 표시됩니다.
      </p>
      {retry.isError && (
        <p className="mt-2 text-red-700" role="alert">
          {retry.error instanceof TypeError
            ? "서버 연결을 확인해 주세요."
            : retry.error.message}
        </p>
      )}
      <ul className="divide-y">
        {orders.data.map((order) => {
          const date = order.paidAt ?? order.createdAt;
          return (
            <li key={order.orderId} className="space-y-1 py-3">
              <div className="flex flex-wrap justify-between gap-1 font-medium">
                <span className="break-all">{order.orderName}</span>
                <span>{order.amount.toLocaleString("ko-KR")}원</span>
              </div>
              <div className="flex flex-wrap justify-between gap-1 text-xs text-zinc-600">
                <time dateTime={date}>
                  {new Date(date).toLocaleString("ko-KR")}
                </time>
                <span>{orderStatus[order.status]}</span>
              </div>
              {order.status === "CONFIRMING" && (
                <Button
                  variant="outline"
                  className="mt-2"
                  disabled={retry.isPending}
                  onClick={() => retry.mutate(order.orderId)}
                >
                  {retry.isPending && retry.variables === order.orderId
                    ? "확인 중…"
                    : "결제 결과 다시 확인"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
