// Ported unchanged from the original ttj-kakao-core.ps1 native interop.
using System;using System.Text;using System.Threading;using System.Collections.Generic;
using System.Runtime.InteropServices;using System.Security.Cryptography;
public class TtjKakaoFastScan {
  const int PQI=0x0400, PVR=0x0010, MEM_COMMIT=0x1000;
  [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(int a,bool i,int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool ReadProcessMemory(IntPtr h,IntPtr addr,byte[] buf,IntPtr size,out IntPtr read);
  [DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr h,IntPtr addr,out MBI mbi,IntPtr len);
  [StructLayout(LayoutKind.Sequential)] struct MBI { public IntPtr BaseAddress, AllocationBase; public int AllocationProtect; public IntPtr RegionSize; public int State, Protect, Type; }
  class Reg { public long Base; public long Size; public long Alloc; }
  static bool Readable(int p){ if((p&0x100)!=0) return false; int m=p&0xFF; return m==0x02||m==0x04||m==0x08||m==0x20||m==0x40||m==0x80; }
  static bool KeyLike(byte[] b,int off){
    int zeros=0,print=0; var seen=new bool[256]; int distinct=0;
    for(int k=0;k<32;k++){ byte v=b[off+k]; if(v==0)zeros++; if(v>=0x20&&v<=0x7e)print++; if(!seen[v]){seen[v]=true;distinct++;} }
    if(zeros>8) return false; if(print>26) return false; if(distinct<16) return false; return true;
  }
  static bool Hdr(byte[] d, byte[] ivs, int fi){ int o=fi*16;
    return (byte)(d[0]^ivs[o])==0x10 && (byte)(d[1]^ivs[o+1])==0x00 &&
           (byte)(d[5]^ivs[o+5])==0x40 && (byte)(d[6]^ivs[o+6])==0x20 && (byte)(d[7]^ivs[o+7])==0x20; }
  // shared scan state
  static IntPtr _h; static byte[] _ct,_iv80,_iv48; static int _n,_step;
  static byte[][] _key; static int[] _res; static long[] _at; static int _remaining;
  static Reg[] _regs; static int _cursor; static volatile bool _stop; static object _gate=new object();
  static void Worker(){
    var aes=Aes.Create(); aes.Mode=CipherMode.ECB; aes.Padding=PaddingMode.None; aes.KeySize=256;
    byte[] cand=new byte[32], ctb=new byte[16];
    try {
      while(!_stop){
        int ri=Interlocked.Increment(ref _cursor)-1; if(ri>=_regs.Length) break;
        Reg rg=_regs[ri]; long rem=rg.Size, cur=rg.Base;
        while(rem>0 && !_stop){
          int chunk=(int)Math.Min(rem,8*1024*1024); byte[] buf=new byte[chunk]; IntPtr rd;
          if(ReadProcessMemory(_h,(IntPtr)cur,buf,(IntPtr)chunk,out rd) && (long)rd>0){
            int got=(int)rd;
            for(int off=0; off+32<=got; off+=_step){
              if(!KeyLike(buf,off)) continue;
              Array.Copy(buf,off,cand,0,32); aes.Key=cand;
              using(var dec=aes.CreateDecryptor()){
                for(int fi=0; fi<_n; fi++){
                  if(_key[fi]!=null) continue;
                  Array.Copy(_ct,fi*16,ctb,0,16);
                  byte[] d=dec.TransformFinalBlock(ctb,0,16);
                  int res=0; if(Hdr(d,_iv80,fi)) res=80; else if(Hdr(d,_iv48,fi)) res=48;
                  if(res!=0){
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
    if(step<1) step=1; if(threads<1) threads=1;
    _h=OpenProcess(PQI|PVR,false,pid);
    if(_h==IntPtr.Zero) return "ERR "+Marshal.GetLastWin32Error();
    _ct=ct; _iv80=iv80; _iv48=iv48; _n=n; _step=step;
    _key=new byte[n][]; _res=new int[n]; _at=new long[n]; _remaining=n; _cursor=0; _stop=false;
    var hotSet=new HashSet<long>(); if(hot!=null) foreach(long v in hot) hotSet.Add(v);
    // enumerate committed readable regions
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
      var ts=new List<Thread>();
      for(int i=0;i<threads;i++){ var t=new Thread(Worker); t.IsBackground=true; ts.Add(t); t.Start(); }
      foreach(var t in ts) t.Join();
    } finally { CloseHandle(_h); }
    var sb=new StringBuilder();
    for(int i=0;i<n;i++){ sb.Append(i); sb.Append('\t');
      if(_key[i]!=null){ sb.Append(_res[i]); sb.Append('\t'); sb.Append(BitConverter.ToString(_key[i]).Replace("-","").ToLower()); sb.Append('\t'); sb.Append(_at[i]); }
      else sb.Append("0\t-\t0");
      sb.Append('\n'); }
    return sb.ToString();
  }
}
