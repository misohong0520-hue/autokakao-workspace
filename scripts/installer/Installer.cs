using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
class Installer : Form {
  Label status;Button install;CheckBox startup;string installRoot;
  [STAThread] static void Main(string[] args){
    AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
    AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
    Application.EnableVisualStyles();
    // Extraction-only mode is used by the packaging smoke test; it changes no Windows settings.
    if(args.Length==2&&args[0]=="--extract-only"){Extract(Path.GetFullPath(args[1]));return;}
    Application.Run(new Installer());
  }
  Installer(){
    Text="카카오톡 PC 연결 설치";ClientSize=new Size(500,260);FormBorderStyle=FormBorderStyle.FixedDialog;MaximizeBox=false;StartPosition=FormStartPosition.CenterScreen;
    var title=new Label{Text="처음 한 번 설치하면, 다음부터 자동 연결",Left=24,Top=24,Width=450,Height=35,Font=new Font("맑은 고딕",13,FontStyle.Bold)};
    status=new Label{Text="Windows 카카오톡에 본인 계정으로 로그인하세요.\n설치 후 열리는 웹 화면에서 카카오 로그인과 PC 연결을 확인하면 완료됩니다.\nNode.js 설치나 명령어 입력은 필요하지 않습니다.",Left=24,Top=72,Width=450,Height=85};
    startup=new CheckBox{Text="Windows 로그인 시 PC 연결 프로그램 자동 실행",Checked=false,Left=24,Top=163,Width=450};
    install=new Button{Text="설치하고 연결하기",Left=285,Top=205,Width=185,Height=34};install.Click+=async(s,e)=>await Install();
    Controls.AddRange(new Control[]{title,status,startup,install});
  }
  static void Extract(string destination){
    Directory.CreateDirectory(destination);
    using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
    using(var zip=new ZipArchive(stream,ZipArchiveMode.Read))foreach(var entry in zip.Entries){
      var target=Path.GetFullPath(Path.Combine(destination,entry.FullName));
      if(!target.StartsWith(destination.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("잘못된 설치 파일입니다.");
      if(String.IsNullOrEmpty(entry.Name)){Directory.CreateDirectory(target);continue;}
      Directory.CreateDirectory(Path.GetDirectoryName(target));entry.ExtractToFile(target,true);
    }
  }
  async Task Install(){
    if(install.Text=="닫기"){Close();return;}
    install.Enabled=false;startup.Enabled=false;status.Text="연결 프로그램을 설치하고 있습니다…";
    try{
      var baseDir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Autokakao");
      installRoot=Path.Combine(baseDir,"app-"+Guid.NewGuid().ToString("N"));
      // Credentials and decrypted local state stay accessible only to this Windows user and SYSTEM.
      var data=Directory.CreateDirectory(Path.Combine(baseDir,"data"));
      var acl=new DirectorySecurity();acl.SetAccessRuleProtection(true,false);
      foreach(var sid in new[]{WindowsIdentity.GetCurrent().User,new SecurityIdentifier(WellKnownSidType.LocalSystemSid,null)})
        acl.AddAccessRule(new FileSystemAccessRule(sid,FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
      data.SetAccessControl(acl);
      await Task.Run(()=>Extract(installRoot));
      var launcher=Path.Combine(installRoot,"AutokakaoPC.exe");
      using(var run=Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")){
        if(startup.Checked)run.SetValue("AutokakaoPersonalPC","\""+launcher+"\"");else run.DeleteValue("AutokakaoPersonalPC",false);
      }
      using(var protocol=Registry.CurrentUser.CreateSubKey(@"Software\Classes\autokakao")){
        protocol.SetValue("","URL:Autokakao PC");protocol.SetValue("URL Protocol","");
        using(var command=protocol.CreateSubKey(@"shell\open\command"))command.SetValue("","\""+launcher+"\" \"%1\"");
      }
      var shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
      var shortcut=shell.GetType().InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"카카오톡 PC 연결.lnk")});
      shortcut.GetType().InvokeMember("TargetPath",BindingFlags.SetProperty,null,shortcut,new object[]{launcher});
      shortcut.GetType().InvokeMember("Save",BindingFlags.InvokeMethod,null,shortcut,null);
      Process.Start(new ProcessStartInfo(launcher){UseShellExecute=true,WindowStyle=ProcessWindowStyle.Hidden});
      status.Text="설치가 완료됐습니다.\n자동으로 열리는 브라우저에서 이 PC 연결을 확인하세요.\n연결 프로그램은 작업 표시줄 알림 영역에서 확인할 수 있습니다.";
      install.Text="닫기";install.Enabled=true;install.Click+=(s,e)=>Close();
    }catch(Exception e){status.Text="설치를 완료하지 못했습니다.\n"+e.Message;install.Text="다시 시도";install.Enabled=true;startup.Enabled=true;}
  }
}
