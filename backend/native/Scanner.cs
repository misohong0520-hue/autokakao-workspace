// store.ts가 암호화된 DB의 첫 페이지에서 검사용 블록과 IV 후보를 읽고,
// Bridge.cs가 현재 Windows 세션의 KakaoTalk 프로세스인지 확인한 뒤 Scan을 호출한다.
// 이 클래스는 메모리에서 후보 키를 찾고 검증 결과를 돌려준다.
// DB 페이지 복호화, WAL 적용, 읽기 전용 SQL은 store.ts가 담당한다.
// 반환값에는 실제 키가 포함되므로 서버 로그나 브라우저 응답에 그대로 기록하면 안 된다.
using System;using System.Text;using System.Threading;using System.Collections.Generic;
using System.Runtime.InteropServices;using System.Security.Cryptography;
public class TtjKakaoFastScan {
  // 대상 프로세스에는 정보 조회와 읽기 권한만 요청한다. 메모리를 수정하지 않는다.
  const int PQI=0x0400, PVR=0x0010, MEM_COMMIT=0x1000;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(int a,bool i,int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool ReadProcessMemory(IntPtr h,IntPtr addr,byte[] buf,IntPtr size,out IntPtr read);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr h,IntPtr addr,out MBI mbi,IntPtr len);
  [StructLayout(LayoutKind.Sequential)] struct MBI { public IntPtr BaseAddress, AllocationBase; public int AllocationProtect; public IntPtr RegionSize; public int State, Protect, Type; }
  class Reg { public long Base; public long Size; public long Alloc; }
  // 가드 페이지나 읽기 불가능한 영역을 제외해 ReadProcessMemory 실패를 줄인다.
  static bool Readable(int p){ if((p&0x100)!=0) return false; int m=p&0xFF; return m==0x02||m==0x04||m==0x08||m==0x20||m==0x40||m==0x80; }
  // 32바이트 후보의 단순 분포 검사다. 여기서 통과해도 키로 확정하지 않는다.
  // 실제 검증은 아래 Hdr에서 DB 첫 페이지 복호화 결과와 비교한다.
  static bool KeyLike(byte[] b,int off){
    int zeros=0,print=0; var seen=new bool[256]; int distinct=0;
    for(int k=0;k<32;k++){ byte v=b[off+k]; if(v==0)zeros++; if(v>=0x20&&v<=0x7e)print++; if(!seen[v]){seen[v]=true;distinct++;} }
    if(zeros>8) return false; if(print>26) return false; if(distinct<16) return false; return true;
  }
  // AES 결과와 암호화 DB 첫 페이지의 헤더 패턴을 비교한다.
  // fi는 여러 DB 중 하나의 인덱스이며 ivs에는 파일마다 16바이트씩 이어진 IV가 있다.
  static bool Hdr(byte[] d, byte[] ivs, int fi){ int o=fi*16;
    return (byte)(d[0]^ivs[o])==0x10 && (byte)(d[1]^ivs[o+1])==0x00 &&
           (byte)(d[5]^ivs[o+5])==0x40 && (byte)(d[6]^ivs[o+6])==0x20 && (byte)(d[7]^ivs[o+7])==0x20; }
  // 병렬 워커가 공유하는 한 번의 Scan 호출 상태다. 결과 배열은 파일 인덱스로 구분한다.
  // _remaining이 0이 되면 모든 파일에서 키를 찾았으므로 추가 스캔을 멈춘다.
  static IntPtr _h; static byte[] _ct,_iv80,_iv48; static int _n,_step;
  static byte[][] _key; static int[] _res; static long[] _at; static int _remaining;
  static Reg[] _regs; static int _cursor; static volatile bool _stop; static object _gate=new object();
  static void Worker(){
    // 후보는 AES-256-ECB로 첫 암호문 블록을 시험한다.
    // 실제 DB 전체의 페이지 복호화 방식은 store.ts의 AES-256-CBC와 별개다.
    var aes=Aes.Create(); aes.Mode=CipherMode.ECB; aes.Padding=PaddingMode.None; aes.KeySize=256;
    byte[] cand=new byte[32], ctb=new byte[16];
    try {
      while(!_stop){
        int ri=Interlocked.Increment(ref _cursor)-1; if(ri>=_regs.Length) break;
        // Interlocked가 각 워커에 서로 다른 메모리 영역을 배정한다.
        Reg rg=_regs[ri]; long rem=rg.Size, cur=rg.Base;
        while(rem>0 && !_stop){
          // 큰 영역도 8MiB씩 나누어 읽어 단일 버퍼의 크기를 제한한다.
          int chunk=(int)Math.Min(rem,8*1024*1024); byte[] buf=new byte[chunk]; IntPtr rd;
          if(ReadProcessMemory(_h,(IntPtr)cur,buf,(IntPtr)chunk,out rd) && (long)rd>0){
            int got=(int)rd;
            // 일반 탐색은 step=8, 정밀 탐색은 step=1이다.
            for(int off=0; off+32<=got; off+=_step){
              if(!KeyLike(buf,off)) continue;
              Array.Copy(buf,off,cand,0,32); aes.Key=cand;
              using(var dec=aes.CreateDecryptor()){
                for(int fi=0; fi<_n; fi++){
                  if(_key[fi]!=null) continue;
                  Array.Copy(_ct,fi*16,ctb,0,16);
                  byte[] d=dec.TransformFinalBlock(ctb,0,16);
                  // DB마다 reserve 영역 크기가 다를 수 있어 80과 48을 각각 검사한다.
                  int res=0; if(Hdr(d,_iv80,fi)) res=80; else if(Hdr(d,_iv48,fi)) res=48;
                  if(res!=0){
                    // 둘 이상의 워커가 같은 DB를 찾더라도 첫 성공 결과만 보관한다.
                    lock(_gate){
                      if(_key[fi]==null){
                        _key[fi]=(byte[])cand.Clone(); _res[fi]=res; _at[fi]=rg.Alloc;
                        if(--_remaining<=0) _stop=true;
                      }
                    }
                  }
                }
              }
              if(_stop) break;
            }
          }
          rem-=chunk; cur+=chunk;
        }
      }
    } finally { aes.Dispose(); }
  }
  public static string Scan(int pid, byte[] ct, byte[] iv80, byte[] iv48, int n, int step, long[] hot, int threads){
    // ct, iv80, iv48은 파일 순서대로 이어 붙인 16바이트 단위 배열이다.
    // hot은 이전 탐색에서 성공한 할당 영역이다. 먼저 재검사해 반복 실행을 줄인다.
    if(step<1) step=1; if(threads<1) threads=1;
    _h=OpenProcess(PQI|PVR,false,pid);
    if(_h==IntPtr.Zero) return "ERR "+Marshal.GetLastWin32Error();
    _ct=ct; _iv80=iv80; _iv48=iv48; _n=n; _step=step;
    _key=new byte[n][]; _res=new int[n]; _at=new long[n]; _remaining=n; _cursor=0; _stop=false;
    var hotSet=new HashSet<long>(); if(hot!=null) foreach(long v in hot) hotSet.Add(v);
    // 커밋되고 읽을 수 있는 영역을 수집한다. 이전 성공 영역을 앞에 둔다.
    var hotRegs=new List<Reg>(); var coldRegs=new List<Reg>();
    int ms=Marshal.SizeOf(typeof(MBI)); long addr=0, max=0x7FFFFFFF;
    while(addr<max){
      MBI mbi; if(VirtualQueryEx(_h,(IntPtr)addr,out mbi,(IntPtr)ms)==IntPtr.Zero) break;
      long rs=(long)mbi.RegionSize; if(rs<=0){ addr+=0x1000; continue; }
      if(mbi.State==MEM_COMMIT && Readable(mbi.Protect)){
        var r=new Reg(); r.Base=(long)mbi.BaseAddress; r.Size=rs; r.Alloc=(long)mbi.AllocationBase;
        if(hotSet.Contains(r.Alloc)) hotRegs.Add(r); else coldRegs.Add(r);
      }
      addr=(long)mbi.BaseAddress+rs;
    }
    var all=new List<Reg>(hotRegs); all.AddRange(coldRegs); _regs=all.ToArray();
    try {
      // 백그라운드 스레드가 영역을 나누어 검사하고 종료할 때까지 기다린다.
      var ts=new List<Thread>();
      for(int i=0;i<threads;i++){ var t=new Thread(Worker); t.IsBackground=true; ts.Add(t); t.Start(); }
      foreach(var t in ts) t.Join();
    } finally { CloseHandle(_h); }
    var sb=new StringBuilder();
    // 파일마다 index, reserve, 64자리 16진수 키, 할당 영역을 탭으로 구분한다.
    // 미발견 파일은 reserve=0, key=-, 영역=0으로 표시한다.
    for(int i=0;i<n;i++){ sb.Append(i); sb.Append('\t');
      if(_key[i]!=null){ sb.Append(_res[i]); sb.Append('\t'); sb.Append(BitConverter.ToString(_key[i]).Replace("-","").ToLower()); sb.Append('\t'); sb.Append(_at[i]); }
      else sb.Append("0\t-\t0");
      sb.Append('\n'); }
    return sb.ToString();
  }
}
