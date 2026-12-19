// 원본 스크립트에서 사용하던 Win32 함수 선언을 C#에서 재사용한다.
// 이 클래스는 Windows API의 함수 시그니처만 정의한다.
// 대상 창 검증, 호출 순서, 전송 여부는 Bridge.cs가 결정한다.
using System;
using System.Runtime.InteropServices;
public static class TtjKakaoNative {
  // 창을 전면으로 옮기거나 최소화 상태를 복원할 때 사용한다.
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  // 다른 UI 스레드의 창에 초점을 옮기는 구간에서만 입력 큐를 연결한다.
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, IntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct WRECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out WRECT r);
  public delegate bool EnumChildProc(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumChildProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder sb, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  // 자식 창 제목은 로그인 화면 판별 등에 사용한다.
  public static System.Collections.Generic.List<string> ChildTitles(IntPtr h) {
    var list = new System.Collections.Generic.List<string>();
    EnumChildWindows(h, (c, lp) => {
      var sb = new System.Text.StringBuilder(256);
      GetWindowText(c, sb, 256);
      list.Add(sb.ToString());
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static bool HasChildTitled(IntPtr h, string prefix) {
    // 하나라도 일치하면 열거를 중단해 불필요한 UI 조회를 줄인다.
    bool found = false;
    EnumChildWindows(h, (c, lp) => {
      var sb = new System.Text.StringBuilder(256);
      GetWindowText(c, sb, 256);
      if (sb.ToString().StartsWith(prefix, StringComparison.Ordinal)) { found = true; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
