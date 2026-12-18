"use client";
import {useState,type ReactNode} from "react";
import {usePcStatus} from "@/hooks/use-pc";
import {setWorkspaceDevice} from "@/lib/api";
import {useMembership} from "./membership";
import {Button} from "./ui/button";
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
  setWorkspaceDevice(pc.data.selected);return children;
}
export default function PcConnection(){
  const pc=usePcStatus();
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [pair,setPair]=useState<{code:string;expiresAt:string}>();
  const [confirm,setConfirm]=useState(false);
  async function action(path:string,body:unknown,reload=false){
    setBusy(true);setError("");
    try{const r=await update(path,body);if(r.code)setPair(r);if(reload)location.reload();else await pc.refetch();}
    catch(e){setError(e instanceof Error?e.message:"PC 연결을 확인하세요.");}finally{setBusy(false);}
  }
  const d=pc.data?.device;
  return <section aria-label="내 카카오톡 PC 연결" className="space-y-3 rounded-xl border bg-white p-4 text-sm leading-6">
    <p><strong>{pc.data?.selected?"내 카카오톡 PC":"현재 연결"}</strong> · {pc.data?.selected?(d?.name??"연결 확인")+" · "+(d?.online?"온라인":"오프라인"):"내 테스트 방"}</p>
    <details>
      <summary className="w-fit cursor-pointer font-semibold underline underline-offset-4">최초 PC 연결 및 관리</summary>
      <div className="mt-4 space-y-4">
        {pc.data?.canPair?<>
          <p>처음 한 번 본인 PC를 등록하면 같은 카카오 회원으로 다시 로그인할 때 자동으로 연결됩니다. 연결한 Windows 카카오톡의 방·대화·검색·전송 기능을 사용합니다.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)} className="mt-1"/>
            <span>웹에서 로그인한 본인의 카카오톡이 이 PC에 있는지 확인했습니다. 조회 결과가 이 웹앱으로 전달되고, 실제 전송 확인 시 수신자에게 발송됨을 이해했습니다.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy||!confirm} onClick={()=>action("pair-code",{})}>{d?"본인 PC 다시 등록":"본인 PC 연결 코드 발급"}</Button>
            {d&&<Button variant="outline" disabled={busy||pc.data.selected===d.id} onClick={()=>action("source",{device:d.id},true)}>내 PC로 전환</Button>}
            {pc.data.selected&&<Button variant="outline" disabled={busy} onClick={()=>action("source",{device:null},true)}>예시 방 둘러보기</Button>}
          </div>
          {pair&&<div role="status" className="space-y-2 rounded-lg bg-amber-50 p-3">
            <p>이 PC의 프로젝트 폴더에서 아래 명령을 한 번 실행하세요. 연결 후 이 화면을 새로고침하면 됩니다.</p>
            <code className="block select-all whitespace-pre-wrap break-all">{'node scripts/pc-agent.mjs --server '+location.origin+' --code '+pair.code+' --confirm-own-pc --install-startup'}</code>
            <p>코드 만료 {new Date(pair.expiresAt).toLocaleString("ko-KR")}</p>
            <p>Windows 로그인 시 연결 프로그램을 실행하도록 등록합니다. 실행 창에서 Ctrl+C로 중지할 수 있습니다.</p>
          </div>}
          {d&&<div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto break-all">등록된 내 PC · {d.name}</span>
            <Button variant="outline" disabled={busy} onClick={()=>{if(window.confirm("본인 PC 등록을 해제할까요? 다음 연결에는 새 코드가 필요합니다."))void action("disconnect",{device:d.id},true);}}>PC 등록 해제</Button>
          </div>}
          <p className="text-xs text-zinc-600">PC와 연결 프로그램이 켜져 있어야 합니다. 예시 방을 보다가 로그아웃해도 다음 카카오 로그인에서는 등록된 내 PC가 자동 선택됩니다. 다른 카카오 회원에게 이 PC가 공유되지 않습니다.</p>
        </>:<p>본인 PC 자동 연결은 카카오 로그인을 사용합니다. 로그아웃 후 카카오로 로그인해 최초 연결을 진행하세요. 현재 회원의 AI 이용권과 결제 내역은 해당 회원에 유지됩니다.</p>}
      </div>
    </details>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
