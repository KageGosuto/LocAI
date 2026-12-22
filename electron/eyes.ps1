# Reads what windows show, through the accessibility service that screen readers use. LocAI starts it and sends one request
# on each line. It only reads. It ends when LocAI does.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Web.Extensions, System.Core -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

public static class Eyes {
  delegate bool Each(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] struct Box { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Box b);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);

  class Top { public IntPtr h; public string title, name; public uint pid; public Box b; public bool small; }
  static List<Top> tops() {
    var list = new List<Top>();
    EnumWindows((h, p) => {
      int hidden = 0; Box b;
      if (!IsWindowVisible(h) || (DwmGetWindowAttribute(h, 14, out hidden, 4) == 0 && hidden != 0) || !GetWindowRect(h, out b)) return true;
      var t = new StringBuilder(400); GetWindowTextW(h, t, 400);
      var c = new StringBuilder(200); GetClassNameW(h, c, 200);
      uint pid; GetWindowThreadProcessId(h, out pid);
      list.Add(new Top { h = h, title = t.ToString(), name = c.ToString(), pid = pid, b = b, small = IsIconic(h) });
      return true;
    }, IntPtr.Zero);
    return list;
  }
  static readonly HashSet<string> shell = new HashSet<string> { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow" };
  static string json(object o) { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(o); }
  static string program(uint pid) { try { using (var p = Process.GetProcessById((int)pid)) return p.ProcessName; } catch { return ""; } }

  /** Open windows, the front one first. */
  public static string List(uint own) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var list = new List<object>();
    foreach (var t in tops()) {
      if (t.pid == own || t.title == "" || shell.Contains(t.name) || (GetWindowLongW(t.h, -20) & 0x80) != 0) continue;
      list.Add(new { id = t.h.ToInt64().ToString(), title = t.title, program = program(t.pid), pid = t.pid, small = t.small, x = t.b.L, y = t.b.T, w = t.b.R - t.b.L, h = t.b.B - t.b.T });
    }
    return json(list);
  }

  static readonly Dictionary<ControlType, string> kinds = new Dictionary<ControlType, string> {
    { ControlType.Button, "button" }, { ControlType.SplitButton, "button" }, { ControlType.Edit, "text box" }, { ControlType.CheckBox, "checkbox" }, { ControlType.ComboBox, "list" }, { ControlType.Hyperlink, "link" },
    { ControlType.ListItem, "item" }, { ControlType.DataItem, "row" }, { ControlType.MenuItem, "menu item" }, { ControlType.RadioButton, "option" }, { ControlType.Slider, "slider" }, { ControlType.Spinner, "number box" },
    { ControlType.TabItem, "tab" }, { ControlType.TreeItem, "tree item" }, { ControlType.Document, "page" }, { ControlType.Text, "text" }, { ControlType.Image, "picture" }, { ControlType.HeaderItem, "text" }, { ControlType.StatusBar, "text" }, { ControlType.ProgressBar, "text" } };
  static readonly AutomationProperty[] props = { AutomationElement.NameProperty, AutomationElement.AutomationIdProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty, AutomationElement.HasKeyboardFocusProperty,
    ValuePattern.ValueProperty, ValuePattern.IsReadOnlyProperty, TogglePattern.ToggleStateProperty, SelectionItemPattern.IsSelectedProperty };
  // The arrows of scroll bars only get in the way, because there is a tool for scrolling.
  static readonly HashSet<string> arrows = new HashSet<string> { "UpButton", "DownButton", "UpPageButton", "DownPageButton", "SmallDecrement", "SmallIncrement", "LargeDecrement", "LargeIncrement", "VerticalSmallDecrease", "VerticalSmallIncrease", "VerticalLargeDecrease", "VerticalLargeIncrease", "HorizontalSmallDecrease", "HorizontalSmallIncrease", "HorizontalLargeDecrease", "HorizontalLargeIncrease" };
  static object get(AutomationElement e, AutomationProperty p) { try { var v = e.GetCachedPropertyValue(p, true); return v == AutomationElement.NotSupported ? null : v; } catch { return null; } }

  /** What a window and the menus above it show, in reading order. */
  public static string Read(long id, int most) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    var h = new IntPtr(id); uint pid; GetWindowThreadProcessId(h, out pid);
    if (pid == 0) return json(new { gone = true });
    var list = new List<object>();
    foreach (var t in tops()) { if (t.h == h) break; if (t.pid == pid && t.title == "" && t.b.R > t.b.L && t.b.B > t.b.T) add(t.h, list, most); }
    add(h, list, most);
    return json(list);
  }
  static void add(IntPtr h, List<object> list, int most) {
    var c = new CacheRequest();
    foreach (var p in props) c.Add(p);
    c.TreeFilter = Automation.ControlViewCondition;
    AutomationElementCollection all;
    using (c.Activate()) {
      var root = AutomationElement.FromHandle(h);
      all = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    }
    foreach (AutomationElement e in all) {
      if (list.Count >= most) return;
      var type = get(e, AutomationElement.ControlTypeProperty) as ControlType; string kind;
      if (type == null || !kinds.TryGetValue(type, out kind)) continue;
      if (kind == "button" && arrows.Contains((get(e, AutomationElement.AutomationIdProperty) as string) ?? "")) continue;
      var r = get(e, AutomationElement.BoundingRectangleProperty); if (!(r is Rect)) continue;
      var b = (Rect)r; if (b.IsEmpty || b.Width < 1 || b.Height < 1) continue;
      var secret = (get(e, AutomationElement.IsPasswordProperty) as bool?) == true;
      var focus = (get(e, AutomationElement.HasKeyboardFocusProperty) as bool?) == true;
      var value = secret ? "" : get(e, ValuePattern.ValueProperty) as string;
      // Editors such as Notepad keep their text here.
      if (string.IsNullOrEmpty(value) && !secret && (kind == "page" || (kind == "text box" && focus))) {
        object p; try { if (e.TryGetCurrentPattern(TextPattern.Pattern, out p)) value = ((TextPattern)p).DocumentRange.GetText(4000); } catch { }
      }
      var toggle = get(e, TogglePattern.ToggleStateProperty) as ToggleState?; var chosen = get(e, SelectionItemPattern.IsSelectedProperty) as bool?;
      var item = new Dictionary<string, object> { { "kind", kind }, { "name", (get(e, AutomationElement.NameProperty) as string) ?? "" }, { "x", (int)b.X }, { "y", (int)b.Y }, { "w", (int)b.Width }, { "h", (int)b.Height } };
      if (!string.IsNullOrEmpty(value)) item["value"] = value.Length > 4000 ? value.Substring(0, 4000) : value;
      if ((get(e, AutomationElement.IsEnabledProperty) as bool?) == false) item["off"] = true;
      if (secret) item["secret"] = true;
      if (focus) item["focus"] = true;
      if (toggle != null) item["on"] = toggle != ToggleState.Off; else if (chosen == true) item["on"] = true;
      list.Add(item);
    }
  }
}
'@
function Find-Program([string]$name) {
  $apps = @(try { Get-StartApps } catch { @() })
  foreach ($like in @($name, "$name*", "*$name*")) { $hit = $apps | Where-Object { $_.Name -like [WildcardPattern]::Escape($like).Replace('`*', '*') } | Select-Object -First 1; if ($hit) { return "shell:AppsFolder\$($hit.AppID)" } }
  $file = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*.exe' } | Select-Object -First 1
  if ($file) { return $file.Path }
  return ''
}
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $ask = $line | ConvertFrom-Json
    $out = switch ($ask.do) {
      'list' { [Eyes]::List([uint32]$ask.own) }
      'read' { [Eyes]::Read([long]$ask.id, [int]$ask.most) }
      'open' { $at = Find-Program $ask.name; if (!$at) { '{"error":"missing"}' } else { Start-Process -FilePath $at; '{"ok":true}' } }
    }
  } catch { $out = (@{ error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress) }
  [Console]::Out.WriteLine($out)
}
