"use client";
import {useState,type ReactNode} from "react";
import {usePcStatus} from "@/hooks/use-pc";
import {setWorkspaceDevice} from "@/lib/api";
import {useMembership} from "./membership";
import {Button} from "./ui/button";
import UnsupportedMac from "./unsupported-mac";
async function update(path:string,body:unknown){
  const r=await fetch("/mission-api/pc/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await r.json();if(!r.ok)throw Error(data.error??"PC 연결을 확인하세요.");return data;
}
export function PcReady({children}:{children:ReactNode}){
  const pc=usePcStatus(),{logout,loggingOut}=useMembership();
  if(!pc.data)return <div className="grid min-h-dvh place-content-center gap-4 p-6">
    <p role={pc.isError?"alert":"status"}>{pc.isError?"본인 PC 연결 상태를 확인하지 못했습니다.":"내 워크스페이스를 확인하고 있습니다…"}</p>
    {pc.isError&&<Button onClick={()=>pc.refetch()}>다시 확인</Button>}
    <Button variant="outline" onClick={logout} disabled={loggingOut}>로그아웃</Button>
  </div>;
  setWorkspaceDevice(pc.data.selected);
  if(pc.data.device?.platform==='darwin')return <UnsupportedMac/>;
  if(!pc.data.selected || !pc.data.device)return <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-4 p-6">
    <h1 className="text-2xl font-semibold">본인 카카오톡 PC 연결</h1>
    <p>{pc.data.selected?"등록한 PC에서 카카오톡과 연결 프로그램을 실행하세요.":"처음 한 번만 연결하면 다음 카카오 로그인부터 자동으로 연결됩니다."}</p>
    <PcConnection/>
    <Button variant="outline" onClick={logout} disabled={loggingOut}>로그아웃</Button>
  </main>;
  return <>{!pc.data.device.online&&<aside role="status" className="border-b bg-amber-50 px-6 py-3 text-sm text-amber-900">PC 연결 프로그램이 꺼져 있습니다. PC 데이터 조회와 전송은 연결된 동안 이용할 수 있습니다.</aside>}{children}</>;
}
export default function PcConnection(){
  const pc=usePcStatus();
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [pair,setPair]=useState<{code:string;expiresAt:string}>();
  async function action(path:string,body:unknown,reload=false){
    setBusy(true);setError("");
    try{const r=await update(path,body);if(r.code)setPair(r);if(reload)location.reload();else await pc.refetch();}
    catch(e){setError(e instanceof Error?e.message:"PC 연결을 확인하세요.");}finally{setBusy(false);}
  }
  const d=pc.data?.device;
  return <section aria-label="내 카카오톡 PC 연결" className="space-y-3 rounded-xl border bg-white p-4 text-sm leading-6">
    <p><strong>{pc.data?.selected?"내 카카오톡 PC":"PC 연결 전"}</strong> · {pc.data?.selected?(d?.name??"연결 확인")+" · "+(d?.online?"온라인":"오프라인"):"연결 코드를 발급해 본인 PC에서 실행하세요."}</p>
    <div className="space-y-3">
        {pc.data?.canPair?<>
          {!d&&<ol className="list-decimal space-y-1 pl-5">
            <li>본인 Windows PC에서 카카오톡을 실행하고 내 계정으로 로그인하세요.</li>
            <li><a className="underline" href="https://github.com/misohong0520-hue/autokakao-workspace" target="_blank" rel="noreferrer">PC용 프로젝트</a>를 내려받아 프로젝트 폴더에서 <code>npm ci</code>와 <code>npm run db:generate</code>를 한 번씩 실행하세요. Node.js 22 이상이 필요합니다.</li>
            <li>아래에서 연결 코드를 발급하고 표시된 명령을 같은 폴더의 PowerShell에서 실행하세요. 연결되면 이 화면에서 PC 이름과 온라인 상태를 확인할 수 있습니다.</li>
          </ol>}
          <div className="flex flex-wrap gap-2">
            {!d&&<Button disabled={busy} onClick={()=>action("pair-code",{})}>PC 연결 코드 발급</Button>}
          </div>
          {pair&&<div role="status" className="space-y-2 rounded-lg bg-amber-50 p-3">
            <p>본인 PC의 프로젝트 폴더에서 이 명령을 실행하세요.</p>
            <code className="block select-all whitespace-pre-wrap break-all">{'node scripts/pc-agent.mjs --server '+location.origin+' --code '+pair.code+' --confirm-own-pc --install-startup'}</code>
            <p>코드 만료 {new Date(pair.expiresAt).toLocaleString("ko-KR")}</p>
          </div>}
          {d&&d.online&&<p role="status">연결 완료. 방 목록과 대화 조회 등 기능을 사용할 수 있습니다.</p>}
          {d&&!d.online&&<p role="status">PC의 카카오톡과 연결 프로그램을 실행하세요.</p>}
        </>:<p>본인 PC를 연결하려면 카카오로 로그인하세요.</p>}
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
