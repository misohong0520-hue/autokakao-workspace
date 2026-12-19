"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import {usePcStatus} from "@/hooks/use-pc";
import {execute,setWorkspaceDevice} from "@/lib/api";
import {useMembership} from "./membership";
import {Button} from "./ui/button";
import {useMutation} from "@tanstack/react-query";
import UnsupportedMac from "./unsupported-mac";
import {useWindowsSession} from "@/lib/windows-session";

function setupRequest(){
  const id=new URL(location.href).searchParams.get('pcSetup')||sessionStorage.getItem('autokakao-pc-setup');
  return id&&/^[a-zA-Z0-9_-]{32}$/.test(id)?id:null;
}
function clearSetup(){
  sessionStorage.removeItem('autokakao-pc-setup');
  const url=new URL(location.href);
  url.searchParams.delete('pcSetup');
  history.replaceState(history.state,'',url);
}

export function isMacBrowser(){
  return navigator.platform.startsWith("Mac")&&navigator.maxTouchPoints<2;
}

// The Mac owns the local URL. The hosted page only asks the registered
// TTJ desktop bridge to open it and never receives the URL or its token.
export function MacWorkspace({id,name,auto=true}:{id:string;name:string;auto?:boolean}){
  const {logout,loggingOut}=useMembership();
  const started=useRef(false);
  const [manage,setManage]=useState(false);
  const {mutate:open,isPending,isError,isSuccess}=useMutation({
    mutationFn:async()=>{
      const result=await execute<{localOnly?:boolean}>({command:'openMac'});
      if(result.localOnly!==true)throw Error('Mac 작업 화면을 확인할 수 없습니다.');
      sessionStorage.setItem('autokakao-mac-opened',id);
    },
    retry:false,
  });
  useEffect(()=>{
    if(!auto||started.current||!isMacBrowser()||sessionStorage.getItem('autokakao-mac-opened')===id)return;
    started.current=true;
    open();
  },[id,open,auto]);
  return <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-5 p-6">
    <div className="rounded-2xl border bg-white p-6 shadow-sm">
      <p className="flex items-center gap-2 text-sm font-medium text-emerald-800"><span className="size-2 rounded-full bg-emerald-600"/>{name} 연결됨</p>
      <h1 className="mt-3 text-2xl font-semibold">내 Mac에서 작업하기</h1>
      <p role="status" className="mt-2 break-keep text-sm leading-6 text-zinc-600">
        {isPending?'연결한 Mac의 기본 브라우저에서 작업 화면을 열고 있습니다…':
         isError?'화면을 열지 못했습니다. 연결한 Mac에서 카카오톡에 로그인했는지 확인한 뒤 다시 시도하세요.':
         isSuccess?'Mac에 열기 요청을 보냈습니다. 기본 브라우저에서 새로 열린 탭을 확인하세요.':
         '대화와 삭제 기록은 연결한 Mac에서만 볼 수 있습니다.'}
      </p>
      <Button className="mt-5 w-full" disabled={isPending} onClick={()=>open()}>{isSuccess?'작업 화면 다시 열기':'Mac 작업 화면 열기'}</Button>
    </div>
    <details onToggle={e=>setManage(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm text-zinc-600">기기 관리 및 설치 파일</summary>
      {manage&&<div className="mt-3"><PcConnection/></div>}
    </details>
    <Button variant="outline" disabled={loggingOut} onClick={logout}>로그아웃</Button>
  </main>;
}
async function update(path:string,body:unknown){
  const r=await fetch('/mission-api/pc/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();if(!r.ok)throw Error(data.error??'PC 연결을 확인하세요.');return data;
}
export function PcReady({children}:{children:ReactNode}){
  const pc=usePcStatus(),{logout,loggingOut}=useMembership();
  useWindowsSession(pc.data?.device??undefined,loggingOut);
  const [setup,setSetup]=useState(()=>typeof window!=='undefined'&&!!setupRequest());
  const [showedInstall,setShowedInstall]=useState(false);
  useEffect(()=>{if(!setup&&pc.data&&!pc.data.device)setShowedInstall(true);},[setup,pc.data]);
  const mac=pc.data?.device?.platform==='darwin'||(!pc.data?.device&&typeof navigator!=='undefined'&&isMacBrowser());
  setWorkspaceDevice(pc.data?.selected??null);
  if(mac)return <UnsupportedMac/>;
  if(!pc.data)return <div className="grid min-h-dvh place-content-center gap-4 p-6">
    <p role={pc.isError?'alert':'status'}>{pc.isError?'본인 PC 연결 상태를 확인하지 못했습니다.':'내 PC를 자동으로 연결하고 있습니다…'}</p>
    {pc.isError&&<Button onClick={()=>pc.refetch()}>다시 확인</Button>}
    <Button variant="outline" onClick={logout} disabled={loggingOut}>로그아웃</Button>
  </div>;
  if(setup||!pc.data.selected||!pc.data.device)return <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-4 p-6">
    <h1 className="text-2xl font-semibold">{setup?'연결할 기기 확인':mac?(pc.data.device?'내 Mac 연결 대기 중':'처음 한 번, 내 Mac 연결'):pc.data.device?'내 PC 자동 연결':'처음 한 번, 내 PC 연결'}</h1>
    {!setup&&<p className="break-keep">{mac?'Mac 카카오톡에 로그인해 두세요. 처음 연결하면 다음부터 이 사이트에서 카카오 로그인으로 작업 화면이 열립니다.':'처음 한 번만 설치하면 다음부터 카카오 로그인만으로 바로 사용할 수 있습니다.'}</p>}
    <PcConnection onConnected={()=>setSetup(false)}/>
    <Button variant="outline" onClick={logout} disabled={loggingOut}>로그아웃</Button>
  </main>;
  // The installer opens a separate approval tab. The original instructions
  // tab must not issue a second launch when its next poll sees the new Mac.
  if(showedInstall&&pc.data.device.platform==='darwin'){
    return <MacWorkspace id={pc.data.device.id} name={pc.data.device.name} auto={false}/>;
  }
  return <>{!pc.data.device.online&&<aside role="status" className="border-b bg-amber-50 px-6 py-3 text-sm text-amber-900">PC 연결 프로그램이 꺼져 있습니다. PC 데이터 조회와 전송은 연결된 동안 이용할 수 있습니다.</aside>}{children}</>;
}
export default function PcConnection({onConnected}:{onConnected?:()=>void}){
  const pc=usePcStatus();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [setup,setSetup]=useState<{id:string;name?:string;platform?:string;approved?:boolean;completed?:boolean}|undefined>(()=>{
    const id=typeof window==='undefined'?null:setupRequest();
    return id?{id}:undefined;
  });
  const [onMac]=useState(()=>typeof navigator!=='undefined'&&isMacBrowser());
  useEffect(()=>{
    const controller=new AbortController();
    const id=setupRequest();
    if(id){
      sessionStorage.setItem('autokakao-pc-setup',id);setSetup({id});
      fetch('/mission-api/pc/setup/'+id,{signal:controller.signal,cache:'no-store'}).then(async r=>{
        const data=await r.json();
        if(controller.signal.aborted)return;
        if(r.status===410){
          clearSetup();
          setSetup(undefined);
          onConnected?.();
          setError('이전 연결 요청이 만료됐습니다. 처음 연결하는 경우 Mac 또는 PC의 연결 프로그램에서 다시 시작하세요.');
          return;
        }
        if(!r.ok)throw Error(data.error);
        setSetup({id,...data});
      }).catch(e=>{if(e.name!=='AbortError')setError(e.message);});
    }
    return ()=>controller.abort();
  },[]);
  useEffect(()=>{
    if(!setup?.approved&&!setup?.completed)return;
    const timer=setInterval(async()=>{
      try{
        const r=await fetch('/mission-api/pc/setup/'+setup.id,{cache:'no-store'});
        if(!r.ok){if(r.status===410)setError('연결이 만료됐습니다. PC 연결 프로그램에서 다시 연결하세요.');return;}
        const result=await r.json();
        if(result.completed){
          const status=await pc.refetch();
          if(status.data?.selected===result.device&&status.data?.device?.online){
            clearSetup();
            setSetup(undefined);onConnected?.();
          }
        }
      }catch{setError('연결 상태를 확인하지 못했습니다. 잠시 후 다시 시도하세요.');}
    },1500);return ()=>clearInterval(timer);
  },[setup,pc,onConnected]);
  async function approve(){
    if(!setup)return;setBusy(true);setError('');
    try{await update('setup/approve',{id:setup.id,confirmed:true});setSetup({...setup,approved:true});}
    catch(e){setError(e instanceof Error?e.message:'PC 연결을 확인하세요.');}finally{setBusy(false);}
  }
  async function cancel(){
    if(setup&&!setup.completed){try{await update('setup/cancel',{id:setup.id});}catch(e){setError(e instanceof Error?e.message:'연결 취소에 실패했습니다.');return;}}
    clearSetup();setSetup(undefined);setError('');onConnected?.();}
  const d=pc.data?.device;
  return <section aria-label="내 카카오톡 PC 연결" className="space-y-4 rounded-xl border bg-white p-5 text-sm leading-6">
    {setup?<>
      <h2 className="text-lg font-semibold">{setup.name??'설치한 PC 확인 중…'}</h2>
      <p>방금 직접 설치한 기기의 이름이 맞고, 카카오톡에도 같은 계정으로 로그인했는지 확인하세요.</p>
      {d&&!setup.approved&&!setup.completed&&<p>연결하면 기존 기기({d.name}) 등록은 해제됩니다.</p>}
      {setup.approved||setup.completed?<p role="status">기기 연결을 마무리하고 있습니다. 완료되면 자동으로 시작합니다…</p>:<Button disabled={busy||!setup.name||!pc.data?.canPair} onClick={approve}>{setup.platform==='darwin'?'이 Mac 연결하기':'이 PC 연결하고 시작하기'}</Button>}
      <Button variant="outline" onClick={cancel}>취소</Button>
    </>:d?<>
      <p><strong>{d.name}</strong> · {d.online?'온라인':'자동 연결 대기 중'}</p>
      <p>{d.online?'연결 완료. 다음에도 카카오 로그인만 하면 바로 이용할 수 있습니다.':d.platform==='darwin'?'카카오톡과 Autokakao가 켜지면 자동으로 연결됩니다. 다시 설치하지 않아도 됩니다.':'등록된 PC와 카카오톡을 켜면 자동으로 연결됩니다.'}</p>
      {!d.online&&!onMac&&d.platform!=='darwin'&&<a className="inline-flex rounded-md border px-4 py-2 font-medium" href="autokakao://start">이 PC에서 연결 프로그램 열기</a>}
      {!d.online&&d.platform==='darwin'&&<p>Mac 응용 프로그램에서 Autokakao를 실행해 연결 상태를 확인하세요.</p>}
    </>:onMac?null:<>
      <ol className="list-decimal space-y-2 pl-5">
        <li>사용할 PC 또는 Mac에서 카카오톡에 로그인하세요.</li>
        <li>아래 설치 프로그램을 내려받아 실행하세요.</li>
        <li>자동으로 열리는 웹 화면에서 이 PC 연결을 확인하면 완료됩니다.</li>
      </ol>
    </>}
    {!setup&&(pc.data?.canPair
      ? d?.platform==='darwin'&&!d.online
        ? <details><summary className="cursor-pointer font-medium">설치 파일이 필요한 경우</summary><Installers onMac={onMac} registered={d.platform}/></details>
        : <Installers onMac={onMac} registered={d?.platform}/>
      : <p>PC를 연결하려면 카카오로 로그인하세요.</p>)}
    {error&&<p role="alert" className="text-red-700">{error}</p>}
  </section>;
}

type InstallerStatus = {available:boolean;macArm64Available:boolean;macArm64Version:string};

function Installers({onMac,registered}:{onMac:boolean;registered?:'win32'|'darwin'}){
  const [status,setStatus]=useState<InstallerStatus|null>();
  const [attempt,setAttempt]=useState(0);
  const macGuide=useRef<HTMLDetailsElement>(null);
  const [hasApp,setHasApp]=useState(()=>onMac&&!registered&&(
    new URL(location.href).searchParams.get('mac')==='installed'||
    sessionStorage.getItem('autokakao-mac-installed')==='1'
  ));
  function showConnection(){
    setHasApp(true);
    sessionStorage.setItem('autokakao-mac-installed','1');
  }
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/mission-api/pc-installer/status',{signal:controller.signal,cache:'no-store'})
      .then(r=>{if(!r.ok)throw Error();return r.json();})
      .then(setStatus)
      .catch(()=>{if(!controller.signal.aborted)setStatus(null);});
    return ()=>controller.abort();
  },[attempt]);

  if(onMac)return <UnsupportedMac/>;
  if(status===undefined)return <p role="status">설치 파일을 확인하고 있습니다…</p>;
  if(!status)return <p role="alert">설치 파일을 확인하지 못했습니다.{' '}
    <button className="underline" onClick={()=>{setStatus(undefined);setAttempt(n=>n+1);}}>다시 확인</button></p>;

  const style=(primary:boolean)=>'inline-flex min-h-10 items-center justify-center rounded-md px-4 py-2 font-medium '+
    (primary?'bg-zinc-950 text-white hover:bg-zinc-800':'border bg-white hover:bg-zinc-50');
  return <div className="space-y-3">
    {status.available?<a className={style(true)} href="/mission-api/pc-installer">Windows용 설치 프로그램 다운로드</a>:<p role="status">Windows용 설치 파일을 준비 중입니다.</p>}
    <p className="text-zinc-600">Windows 10/11 · 카카오톡 PC 버전이 필요합니다. Mac 버전은 지원하지 않습니다.</p>
  </div>;
}

function MacZipCheck(){
  const [result,setResult]=useState<'checking'|'match'|'mismatch'|'error'>();
  const digest=process.env.NEXT_PUBLIC_MAC_ZIP_SHA256;
  const size=Number(process.env.NEXT_PUBLIC_MAC_ZIP_BYTES);
  if(!digest||!size)return null;
  async function check(file:File){
    if(file.size!==size){setResult('mismatch');return;}
    setResult('checking');
    try{
      const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
      const hex=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
      setResult(hex===digest?'match':'mismatch');
    }catch{setResult('error');}
  }
  return <details className="border-t pt-2">
    <summary className="cursor-pointer font-medium">내려받은 ZIP 확인하기 (선택)</summary>
    <p className="mt-1">선택한 ZIP을 브라우저에서만 배포본과 비교합니다. 파일은 업로드하지 않습니다.</p>
    <input type="file" accept=".zip" aria-label="확인할 Mac 설치 ZIP" disabled={result==='checking'}
      className="my-2 block w-full text-sm file:mr-2 file:rounded-md file:border file:bg-white file:px-3 file:py-1.5"
      onChange={event=>{
        const file=event.currentTarget.files?.[0];
        if(file)void check(file);else setResult(undefined);
      }}/>
    <div role="status">
      {result==='checking'&&'파일을 확인하고 있습니다…'}
      {result==='match'&&<p className="text-emerald-800">배포본과 일치합니다. 이 검사는 파일이 같은지만 확인합니다.</p>}
      {result==='mismatch'&&<p className="text-red-700">배포본과 다릅니다. 실행하지 말고 이 페이지를 새로고침한 뒤 다시 받으세요.</p>}
      {result==='error'&&<p className="text-red-700">파일을 확인하지 못했습니다. 원본 ZIP을 다시 선택하세요.</p>}
    </div>
  </details>;
}
