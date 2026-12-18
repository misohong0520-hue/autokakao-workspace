"use client";
import {useEffect,useState,type ReactNode} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {useWorkspace} from "@/hooks/use-workspace";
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
  const client=useQueryClient();
  const [active,setActive]=useState<string|null>();
  const selected=pc.data?.selected;
  useEffect(()=>{
    if(selected===undefined || selected===active)return;
    // 다른 탭에서 등록한 경우에도 이전 방과 작업 결과를 새 PC에 섞지 않는다.
    client.removeQueries({predicate:q=>q.queryKey[0]!=="pc-connection"});
    useWorkspace.setState({view:"rooms",room:null});
    setWorkspaceDevice(selected);
    setActive(selected);
  },[client,selected,active]);
  if(!pc.data||active!==selected)return <div className="grid min-h-dvh place-content-center gap-4 p-6">
    <p role={pc.isError?"alert":"status"}>{pc.isError?"본인 PC 연결 상태를 확인하지 못했습니다.":"내 워크스페이스를 확인하고 있습니다…"}</p>
    {pc.isError&&<Button onClick={()=>pc.refetch()}>다시 확인</Button>}
    <Button variant="outline" onClick={logout} disabled={loggingOut}>로그아웃</Button>
  </div>;
  return children;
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
          <p>처음 한 번 본인 PC를 등록하면 같은 카카오 회원으로 다시 로그인할 때 이 PC가 자동 선택됩니다. 웹과 PC의 카카오 계정이 같은지 직접 확인하세요.</p>
          <ol className="ml-5 list-decimal space-y-2">
            <li>본인 Windows PC에 Node.js 22.23 이상을 준비하고 카카오톡에 로그인하세요.</li>
            <li>
              <a className="font-semibold underline underline-offset-4" href="https://github.com/misohong0520-hue/autokakao-workspace/releases/latest/download/autokakao-windows.zip">Windows 연결 프로그램 다운로드</a>
              후 ZIP 압축을 모두 풀고 <code className="break-all">Start-Autokakao.cmd</code>를 실행하세요. npm 설치 명령은 필요 없습니다.
            </li>
            <li>아래에서 연결 코드를 발급하고 표시된 명령을 실행 창에 붙여 넣으세요. 압축을 푼 폴더의 PowerShell에서도 직접 실행할 수 있습니다.</li>
            <li>PC 카카오톡에서 채팅창을 열고 연결 프로그램에서 공유할 창 번호를 선택한 뒤 웹을 새로고침하세요. 실행할 때마다 공유할 창을 선택합니다.</li>
          </ol>
          <p>공개 연결 프로그램은 열린 채팅창의 화면 조회와 초안 입력을 지원합니다. PC에서 요청을 승인하고 전송은 카카오톡에서 직접 하세요. <a className="font-semibold underline underline-offset-4" href="https://github.com/misohong0520-hue/autokakao-workspace/blob/main/MENTOR_GUIDE.md" target="_blank" rel="noopener noreferrer">멘토 사용 안내</a></p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)} className="mt-1"/>
            <span>웹과 PC에서 본인 계정을 사용 중이며, 공유한 창 제목과 승인한 조회 결과가 웹앱으로 전달되는 것을 확인했습니다.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy||!confirm} onClick={()=>action("pair-code",{})}>{d?"본인 PC 다시 등록":"본인 PC 연결 코드 발급"}</Button>
            {d&&<Button variant="outline" disabled={busy||pc.data.selected===d.id} onClick={()=>action("source",{device:d.id},true)}>내 PC로 전환</Button>}
            {pc.data.selected&&<Button variant="outline" disabled={busy} onClick={()=>action("source",{device:null},true)}>예시 방 둘러보기</Button>}
          </div>
          {pair&&<div role="status" className="space-y-2 rounded-lg bg-amber-50 p-3">
            <p>아래 명령 한 줄을 복사해 본인 PC의 연결 프로그램에 붙여 넣으세요. 코드는 10분간 한 번만 사용할 수 있습니다. 다른 사람에게 공유하지 마세요.</p>
            <code className="block select-all whitespace-pre-wrap break-all">{'node scripts/pc-agent.mjs --server '+location.origin+' --code '+pair.code+' --confirm-own-pc --install-startup'}</code>
            <p>코드 만료 {new Date(pair.expiresAt).toLocaleString("ko-KR")}</p>
            <p>공개 연결 프로그램에서 Windows 로그인 시 자동 시작 여부를 선택할 수 있습니다. 실행 창에서 Ctrl+C로 중지할 수 있습니다.</p>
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
