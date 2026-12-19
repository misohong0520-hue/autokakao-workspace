"use client";
import { useEffect, useState, type ReactNode } from "react";
import {
  MessageSquare,
} from "lucide-react";
import { LoginForm } from "./account-forms";
import { useMembership } from "./membership";
import { Providers } from "@/app/providers";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/hooks/use-workspace";
import { PcReady } from "./pc-connection";
import UnsupportedMac from "./unsupported-mac";

export function MemberAccess({ children }: { children: ReactNode }) {
  const { account, refresh, openLogin } = useMembership();
  const [active, setActive] = useState<string>();
  const [onMac,setOnMac]=useState(false);
  useEffect(()=>setOnMac(navigator.platform.startsWith("Mac")&&navigator.maxTouchPoints<2),[]);
  useEffect(() => {
    useWorkspace.setState({ view: "rooms", room: null });
    setActive(account?.id);
  }, [account?.id]);
  if(onMac)return <UnsupportedMac/>;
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
            카카오로 로그인한 뒤 본인 PC를 한 번 연결하면 내 카카오톡의 방과 대화를 사용할 수 있어요.
          </p>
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

export function ConnectionBar(_props: { openWindows?: boolean }) {
  return <aside className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6">
    <strong>본인 카카오톡 PC에 연결됨</strong> · 등록된 PC의 데이터를 조회합니다. 전송 확인을 완료하면 실제 수신자에게 발송됩니다.
  </aside>;
}
