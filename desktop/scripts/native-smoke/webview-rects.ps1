param([int]$AppPid)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SmokeWindows {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, IntPtr name);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref Point point);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
}
'@
$main = (Get-Process -Id $AppPid).MainWindowHandle
if ($main -eq [IntPtr]::Zero) { throw 'No main window' }
$previous = [SmokeWindows]::SetThreadDpiAwarenessContext([IntPtr](-4))
if ($previous -eq [IntPtr]::Zero) { throw 'Per-monitor DPI unavailable' }
try {
  $origin = New-Object SmokeWindows+Point
  if (![SmokeWindows]::ClientToScreen($main, [ref]$origin)) { throw 'ClientToScreen failed' }
  $child = [IntPtr]::Zero
  $views = while ($true) {
    $child = [SmokeWindows]::FindWindowEx($main, $child, 'WRY_WEBVIEW', [IntPtr]::Zero)
    if ($child -eq [IntPtr]::Zero) { break }
    $rect = New-Object SmokeWindows+Rect
    if (![SmokeWindows]::GetWindowRect($child, [ref]$rect)) { throw 'GetWindowRect failed' }
    @{
      hwnd = $child.ToInt64()
      visible = [SmokeWindows]::IsWindowVisible($child)
      edges = @(($rect.left - $origin.x), ($rect.top - $origin.y), ($rect.right - $origin.x), ($rect.bottom - $origin.y))
    }
  }
  ConvertTo-Json -InputObject @($views) -Compress
} finally {
  [SmokeWindows]::SetThreadDpiAwarenessContext($previous) | Out-Null
}
