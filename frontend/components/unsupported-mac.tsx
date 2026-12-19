"use client";
import {useMembership} from "./membership";
import {Button} from "./ui/button";

export default function UnsupportedMac(){
  const {account,logout,loggingOut}=useMembership();
  return <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-5 p-6">
    <p className="text-sm font-medium text-zinc-500">카카오톡 워크스페이스</p>
    <h1 className="text-2xl font-semibold">현재 Windows 버전만 지원합니다</h1>
    <p className="text-sm leading-7 text-zinc-600">Mac에서는 DB 조회, 삭제 기록 복구, 메시지 전송, 카드뉴스 자동화가 작동하지 않습니다. Windows PC에서 이용해 주세요.</p>
    <p className="text-sm leading-7 text-zinc-600">Mac용 연결과 설치 파일 제공은 중단했습니다.</p>
    <a className="text-sm underline underline-offset-4" href="https://github.com/misohong0520-hue/autokakao-workspace#지원-환경">지원 환경과 사용 안내</a>
    {account&&<Button variant="outline" disabled={loggingOut} onClick={logout}>로그아웃</Button>}
  </main>;
}
