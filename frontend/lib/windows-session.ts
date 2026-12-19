"use client";
import {useEffect} from "react";

let activating:Promise<void>|undefined;
export function startWindowsApp(){
  if(!navigator.platform.startsWith("Win"))return;
  try{
    if(localStorage.getItem("autokakao-windows-installed")!=="1")return;
    const frame=document.createElement("iframe");
    frame.hidden=true;frame.src="autokakao://start";
    document.body.appendChild(frame);
    setTimeout(()=>frame.remove(),5000);
    sessionStorage.setItem("autokakao-windows-wake","1");
  }catch{}
}
export function useWindowsSession(device?:{id:string;platform?:string},stopping=false){
  useEffect(()=>{
    if(!device||device.platform==="darwin"||stopping||!navigator.platform.startsWith("Win"))return;
    try{localStorage.setItem("autokakao-windows-installed","1");}catch{}
    activating=fetch("/mission-api/pc/activate",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({device:device.id}),signal:AbortSignal.timeout(15000)})
      .then(r=>{if(!r.ok)throw Error("Windows 연결 세션을 시작하지 못했습니다.");})
      .catch(()=>{});
    if(sessionStorage.getItem("autokakao-windows-wake")!=="1")startWindowsApp();
  },[device?.id,device?.platform,stopping]);
}
export async function endWindowsSession(){
  await activating;
  const r=await fetch("/mission-api/pc/deactivate",{method:"POST",headers:{"Content-Type":"application/json"},
    body:"{}",signal:AbortSignal.timeout(15000)});
  if(!r.ok&&r.status!==401)throw Error("연결 프로그램 종료를 요청하지 못했습니다.");
  sessionStorage.removeItem("autokakao-windows-wake");
}
