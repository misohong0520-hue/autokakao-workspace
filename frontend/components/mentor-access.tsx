"use client";
import { useEffect, useState, type ReactNode } from "react";
import {
  MessageSquare,
  MessagesSquare,
  Sparkles,
  WalletCards,
  MessageSquareText,
  RotateCcw,
} from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { LoginForm } from "./account-forms";
import { useMembership } from "./membership";
import { Providers } from "@/app/providers";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/hooks/use-workspace";
import { api, errorText } from "@/lib/api";
import { PcReady } from "./pc-connection";
import { useSampleWorkspace } from "@/hooks/use-pc";

export function MemberAccess({ children }: { children: ReactNode }) {
  const { account, refresh, openLogin } = useMembership();
  const [active, setActive] = useState<string>();
  useEffect(() => {
    useWorkspace.setState({ view: "rooms", room: null });
    setActive(account?.id);
  }, [account?.id]);
  if (account && active === account.id)
    return <Providers key={active}><PcReady>{children}</PcReady></Providers>;
  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-[1fr_1fr]">
      <section className="flex flex-col justify-center bg-[#fff3ac] p-6 sm:p-10 lg:px-[12%]">
        <div className="mx-auto w-full max-w-[490px]">
          <div className="mb-5 flex items-center gap-2 text-sm font-bold lg:mb-14">
            <span className="rounded-xl bg-zinc-950 p-2 text-yellow-300">
              <MessageSquare className="size-5" fill="currentColor" />
            </span>
            카카오톡 워크스페이스
          </div>
          <h1 className="text-2xl leading-tight font-bold tracking-tight break-keep sm:text-4xl lg:text-5xl">
            대화를 찾고,
            <br className="hidden sm:block" /> 공지를 보내 보세요.
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed break-keep text-zinc-700 sm:text-base">
            내 테스트 방에서 검색과 전송을 체험하세요. 카카오로 로그인하면
            본인 Windows PC에서 직접 선택한 채팅창도 공유할 수 있어요.
          </p>
          <ol className="mt-10 hidden space-y-5 text-sm font-medium lg:block">
            <li className="flex items-center gap-3">
              <MessagesSquare className="size-5" />
              프로젝트 스터디 방에서 ‘금요일’ 검색
            </li>
            <li className="flex items-center gap-3">
              <Sparkles className="size-5" />
              AI로 공지를 정리하고 테스트 방에 전송
            </li>
            <li className="flex items-center gap-3">
              <WalletCards className="size-5" />
              토스 테스트 결제로 이용권 20회 충전
            </li>
            <li className="flex items-center gap-3">
              <MessageSquareText className="size-5" />
              화면 위 피드백 버튼으로 의견 남기기
            </li>
          </ol>
        </div>
      </section>
      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[395px] space-y-5 text-sm">
          <div>
            <h2 className="mb-2 text-2xl font-bold">워크스페이스 시작하기</h2>
            <p className="text-zinc-600">
              가입하면 AI 문장 도우미를 3회 사용할 수 있어요.
            </p>
            <p className="mt-1 text-xs leading-5 text-zinc-600">
              카카오 동의 화면에는 HongThreads가 표시될 수 있어요. 이용권과
              기록을 유지하려면 가입한 방법으로 로그인하세요.
            </p>
          </div>
          {account === null ? (
            <LoginForm onDone={refresh} />
          ) : (
            <div className="flex items-center gap-3" role="status">
              계정 확인 중…
              <Button variant="outline" onClick={openLogin}>
                계정 확인
              </Button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export function MentorBar({ openWindows = false }: { openWindows?: boolean }) {
  const sample = useSampleWorkspace();
  const [confirm, setConfirm] = useState(false);
  const reset = useMutation({
    mutationFn: () =>
      api.post("/api/reset", { confirm: "reset-conversations" }),
    onSuccess: () => location.reload(),
  });
  if (openWindows) return <aside className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6">
    <strong>본인 PC · 열린 창 공유</strong> · 화면 조회와 초안 입력은 PC에서 승인합니다.
    메시지는 카카오톡에서 직접 보내세요. 검색과 테스트 전송은 ‘예시 방 둘러보기’에서 체험하세요.
  </aside>;
  if (!sample) return <aside className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6">
    <strong>본인 카카오톡 PC에 연결됨</strong> · 등록된 PC의 데이터를 조회합니다. 전송 확인을 완료하면 실제 수신자에게 발송됩니다.
  </aside>;
  return (
    <aside className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p>
          <strong className="mr-2">내 테스트 방</strong> 대화와 이미지는 내
          계정에 저장됩니다. PC 창과 키는 예시이며 실제 카카오톡으로 전송되지
          않습니다.
        </p>
        {!confirm && (
          <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
            <RotateCcw />
            테스트 초기화
          </Button>
        )}
      </div>
      {confirm && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>
            내 대화와 이미지, 전송 결과, 실행 기록, 카드와 핫딜 설정을
            초기화할까요? 크레딧, 결제와 피드백은 유지됩니다.
          </span>
          <Button
            size="sm"
            onClick={() => reset.mutate()}
            disabled={reset.isPending}
          >
            초기화하기
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConfirm(false)}
            disabled={reset.isPending}
          >
            취소
          </Button>
          {reset.error && <span role="alert">{errorText(reset.error)}</span>}
        </div>
      )}
    </aside>
  );
}
