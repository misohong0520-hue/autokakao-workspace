// 카카오톡 채팅창의 텍스트 입력 컨트롤을 찾고 입력값을 확인하는 Win32 경계다.
// Bridge.cs의 백그라운드 전송 경로가 이 메서드를 호출한다.
// 이 클래스 자체는 수신자 선택이나 전송 승인 여부를 결정하지 않는다.
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class TtjKakaoBg {
  // 입력창 변경과 Enter 키 전달에 사용하는 Windows 메시지 상수다.
  public const uint WM_KEYDOWN     = 0x0100;
  public const uint WM_KEYUP       = 0x0101;
  public const uint WM_GETTEXT     = 0x000D;
  public const uint EM_SETSEL      = 0x00B1;
  public const uint EM_REPLACESEL  = 0x00C2;
  public const int  VK_RETURN      = 0x0D;
  public delegate bool EnumChildProc(IntPtr h, IntPtr lp);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumChildProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr h, uint msg, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr SendMessageGetText(IntPtr h, uint msg, IntPtr w, StringBuilder l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  // 대상 채팅창 아래에서 지정한 클래스의 첫 자식 입력 컨트롤을 찾는다.
  public static IntPtr FindChildByClass(IntPtr parent, string cls) {
    IntPtr hit = IntPtr.Zero;
    EnumChildWindows(parent, (c, lp) => {
      var sb = new StringBuilder(256); GetClassName(c, sb, 256);
      if (sb.ToString() == cls) { hit = c; return false; }
      return true;
    }, IntPtr.Zero);
    return hit;
  }
  public static string GetText(IntPtr edit) {
    // 입력 후 재조회로 실제 입력된 문장이 요청 내용과 같은지 검증한다.
    var sb = new StringBuilder(4096);
    SendMessageGetText(edit, WM_GETTEXT, (IntPtr)4096, sb);
    return sb.ToString();
  }
  // 현재 입력칸의 내용을 교체한다. 빈 문자열을 주면 입력칸을 지운다.
  public static void SetInput(IntPtr edit, string text) {
    SendMessage(edit, EM_SETSEL, IntPtr.Zero, (IntPtr)(-1));   // select all
    SendMessageW(edit, EM_REPLACESEL, (IntPtr)1, text);        // replace (allow undo)
  }
}
