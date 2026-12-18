// Ported unchanged from the original ttj-kakao-core.ps1 native interop.
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class TtjKakaoBg {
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
  // Depth-first search for the first descendant window of the given class.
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
    var sb = new StringBuilder(4096);
    SendMessageGetText(edit, WM_GETTEXT, (IntPtr)4096, sb);
    return sb.ToString();
  }
  // Replace the whole input with text (empty string clears it).
  public static void SetInput(IntPtr edit, string text) {
    SendMessage(edit, EM_SETSEL, IntPtr.Zero, (IntPtr)(-1));   // select all
    SendMessageW(edit, EM_REPLACESEL, (IntPtr)1, text);        // replace (allow undo)
  }
}
