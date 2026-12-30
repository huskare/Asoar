#requires -version 5.1
<#
  install-launcher.ps1 — 安装/重建 Asoar 启动器并注册 .as 文件关联。

  背景：原型工具装在 %LOCALAPPDATA%\Asoar\current（每次更新只替换 current 目录），
  桌面快捷方式与 .as 文件关联都指向外层启动器 %LOCALAPPDATA%\Asoar\Asoar.exe。
  双击 .as 时 Windows 执行 `Asoar.exe "<文件路径>"`，启动器必须把参数原样转交给
  current\Asoar.exe，否则主程序只会打开空白工作台，进不去工程。

  用法：pwsh -NoProfile -File scripts/install-launcher.ps1
#>
$ErrorActionPreference = 'Stop'

$installRoot = Join-Path $env:LOCALAPPDATA 'Asoar'
$currentDir = Join-Path $installRoot 'current'
$targetExe = Join-Path $installRoot 'Asoar.exe'
New-Item -ItemType Directory -Force -Path $installRoot | Out-Null

$cs = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class Launcher {
    const int MB_ICONERROR = 0x10;
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBox(IntPtr hWnd, string text, string caption, uint type);

    static string InstallRoot {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Asoar"); }
    }
    static string CurrentDir { get { return Path.Combine(InstallRoot, "current"); } }

    static void Log(string msg) {
        try {
            Directory.CreateDirectory(InstallRoot);
            File.AppendAllText(Path.Combine(InstallRoot, "launcher.log"),
                DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + msg + Environment.NewLine);
        } catch { }
    }

    static string ResolveSource() {
        try {
            var baseDir = AppDomain.CurrentDomain.BaseDirectory;
            var marker = Path.Combine(baseDir, "install-source.txt");
            if (File.Exists(marker)) {
                var src = File.ReadAllText(marker).Trim();
                if (Directory.Exists(src)) return src;
            }
            var cand = Path.GetFullPath(Path.Combine(baseDir, "..", "release", "win-unpacked"));
            if (Directory.Exists(cand)) return cand;
        } catch { }
        return null;
    }

    static void CopyDirectory(string src, string dst) {
        Directory.CreateDirectory(dst);
        foreach (var f in Directory.GetFiles(src))
            File.Copy(f, Path.Combine(dst, Path.GetFileName(f)), true);
        foreach (var d in Directory.GetDirectories(src))
            CopyDirectory(d, Path.Combine(dst, Path.GetFileName(d)));
    }

    static string Quote(string a) {
        if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '\n', '"' }) < 0) return a;
        var sb = new StringBuilder("\"");
        int bs = 0;
        foreach (char c in a) {
            if (c == '\\') { bs++; continue; }
            if (c == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); bs = 0; }
            else { if (bs > 0) { sb.Append('\\', bs); bs = 0; } sb.Append(c); }
        }
        sb.Append('\\', bs * 2);
        sb.Append('"');
        return sb.ToString();
    }

    [STAThread]
    static void Main(string[] args) {
        Log("launcher start, args=" + string.Join(" ", args));
        try {
            var exe = Path.Combine(CurrentDir, "Asoar.exe");
            if (!File.Exists(exe)) {
                var src = ResolveSource();
                if (src != null) {
                    Log("copying runtime from " + src);
                    CopyDirectory(src, CurrentDir);
                }
            }
            if (!File.Exists(exe)) {
                Log("ERROR 缺少 Asoar.exe");
                MessageBox(IntPtr.Zero, "运行时复制不完整，缺少 Asoar.exe。\n请重新运行项目里的 scripts\\install-launcher.ps1。", "Asoar 无法启动", MB_ICONERROR);
                return;
            }
            var quoted = new List<string>();
            foreach (var a in args) quoted.Add(Quote(a));
            var psi = new ProcessStartInfo();
            psi.FileName = exe;
            psi.Arguments = string.Join(" ", quoted.ToArray());
            psi.WorkingDirectory = CurrentDir;
            psi.UseShellExecute = false;
            Log("starting " + exe + (psi.Arguments.Length > 0 ? " " + psi.Arguments : ""));
            Process.Start(psi);
            Log("started");
        } catch (Exception ex) {
            Log("ERROR " + ex.Message);
            MessageBox(IntPtr.Zero, "启动失败：" + ex.Message, "Asoar 无法启动", MB_ICONERROR);
        }
    }
}
'@

$tmpDir = Join-Path $env:TEMP 'asoar-launcher-build'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$csPath = Join-Path $tmpDir 'Launcher.cs'
Set-Content -LiteralPath $csPath -Value $cs -Encoding UTF8

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) { throw '未找到 .NET Framework 4 csc.exe，无法编译启动器。' }

$built = Join-Path $tmpDir 'Asoar.exe'
& $csc /nologo /target:winexe /optimize+ "/out:$built" $csPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $built)) { throw '启动器编译失败。' }

if (Test-Path -LiteralPath $targetExe) {
  Copy-Item -LiteralPath $targetExe -Destination "$targetExe.bak" -Force
}
Copy-Item -LiteralPath $built -Destination $targetExe -Force
Write-Host "启动器已安装：$targetExe"

# .as 文件关联：写入用户级 Classes，指向启动器并携带文件路径（%1）。
$progId = 'Asoar.Project'
$classes = 'HKCU:\Software\Classes'
New-Item -Path "$classes\$progId" -Force | Out-Null
Set-ItemProperty -Path "$classes\$progId" -Name '(default)' -Value 'Asoar 工程'
New-Item -Path "$classes\$progId\DefaultIcon" -Force | Out-Null
Set-ItemProperty -Path "$classes\$progId\DefaultIcon" -Name '(default)' -Value "`"$targetExe`",0"
New-Item -Path "$classes\$progId\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path "$classes\$progId\shell\open\command" -Name '(default)' -Value "`"$targetExe`" `"%1`""
New-Item -Path "$classes\.as" -Force | Out-Null
Set-ItemProperty -Path "$classes\.as" -Name '(default)' -Value $progId

# 通知资源管理器关联已变更。
try {
  Add-Type -Namespace AsorShell -Name Native -MemberDefinition @'
[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
'@
  [AsorShell.Native]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
} catch { }
Write-Host "已注册 .as → $progId（$targetExe `"%1`"）"