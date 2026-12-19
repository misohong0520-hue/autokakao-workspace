"use client";
import {useQuery} from "@tanstack/react-query";
import {hosted} from "@/lib/api";
export type PcStatus={canPair:boolean;selected:string|null;device:{id:string;name:string;online:boolean;accountHint:string;platform?:'win32'|'darwin'}|null};
export function usePcStatus(){
  return useQuery<PcStatus>({queryKey:["pc-connection"],enabled:hosted,refetchInterval:5000,queryFn:async()=>{
    const r=await fetch("/mission-api/pc/",{cache:"no-store"});if(!r.ok)throw Error("본인 PC 연결 상태를 확인하지 못했습니다.");return r.json();
  }});
}
export function useSampleWorkspace(){const pc=usePcStatus();return hosted&&!pc.data?.selected;}
