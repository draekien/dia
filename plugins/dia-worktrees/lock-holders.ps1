param([string]$b64)
$ErrorActionPreference = 'Stop'
$started = [Diagnostics.Stopwatch]::StartNew()
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

function Write-Result($value) {
  [Console]::Out.Write((ConvertTo-Json -InputObject $value -Compress -Depth 5))
}

try {
  $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64)) | ConvertFrom-Json
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;

public class DiaLockHolder {
  public int pid { get; set; }
  public string name { get; set; }
  public long startedAt { get; set; }
  public string[] holds { get; set; }
  public bool partOfDia { get; set; }
}

public class DiaLockScan {
  public DiaLockHolder[] holders { get; set; }
  public bool complete { get; set; }
}

public static class DiaLockHolders {
  const uint ProcessTerminate = 0x0001;
  const uint ProcessVmRead = 0x0010;
  const uint ProcessQueryLimited = 0x1000;
  const uint Synchronize = 0x00100000;
  const int ErrorMoreData = 234;
  const int ErrorInvalidParameter = 87;
  const uint StillActive = 259;
  const int BatchSize = 256;

  [StructLayout(LayoutKind.Sequential)]
  struct RM_UNIQUE_PROCESS { public int dwProcessId; public FILETIME ProcessStartTime; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PROCESSENTRY32 {
    public uint dwSize;
    public uint cntUsage;
    public uint th32ProcessID;
    public IntPtr th32DefaultHeapID;
    public uint th32ModuleID;
    public uint cntThreads;
    public uint th32ParentProcessID;
    public int pcPriClassBase;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_BASIC_INFORMATION {
    public IntPtr ExitStatus;
    public IntPtr PebBaseAddress;
    public IntPtr AffinityMask;
    public IntPtr BasePriority;
    public IntPtr UniqueProcessId;
    public IntPtr InheritedFromUniqueProcessId;
  }

  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmStartSession(out uint session, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")]
  static extern int RmEndSession(uint session);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint session, uint fileCount, string[] files, uint appCount, IntPtr apps, uint serviceCount, string[] services);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);

  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern uint GetLongPathNameW(string shortPath, StringBuilder longPath, uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32 entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32 entry);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")]
  static extern bool ReadProcessMemory(IntPtr handle, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")]
  static extern bool IsWow64Process(IntPtr handle, out bool wow64);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool GetProcessTimes(IntPtr handle, out FILETIME creation, out FILETIME exit, out FILETIME kernel, out FILETIME user);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern bool QueryFullProcessImageNameW(IntPtr handle, int flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool TerminateProcess(IntPtr handle, uint exitCode);
  [DllImport("kernel32.dll")]
  static extern bool GetExitCodeProcess(IntPtr handle, out uint exitCode);
  [DllImport("kernel32.dll")]
  static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
  [DllImport("ntdll.dll")]
  static extern int NtQueryInformationProcess(IntPtr handle, int infoClass, ref PROCESS_BASIC_INFORMATION info, int length, out int returned);

  class Found {
    public int Pid;
    public long StartedAt;
    public bool OpenFile;
    public bool CurrentFolder;
  }

  class Entry {
    public int Parent;
    public string Name;
  }

  static long EpochMs(FILETIME time) {
    long ticks = ((long)(uint)time.dwHighDateTime << 32) | (uint)time.dwLowDateTime;
    return (ticks - 116444736000000000L) / 10000;
  }

  static Found Mark(Dictionary<int, Found> found, int pid, long startedAt) {
    Found holder;
    if (!found.TryGetValue(pid, out holder)) {
      holder = new Found { Pid = pid, StartedAt = startedAt };
      found[pid] = holder;
    }
    return holder;
  }

  static bool Walk(string root, List<string> files, Stopwatch clock, long budgetMs) {
    bool complete = true;
    var pending = new Stack<DirectoryInfo>();
    pending.Push(new DirectoryInfo(@"\\?\" + root));
    while (pending.Count > 0) {
      if (clock.ElapsedMilliseconds > budgetMs) return false;
      var directory = pending.Pop();
      try {
        foreach (var entry in directory.EnumerateFileSystemInfos()) {
          if ((entry.Attributes & FileAttributes.Directory) == 0) files.Add(entry.FullName);
          else if ((entry.Attributes & FileAttributes.ReparsePoint) == 0) pending.Push((DirectoryInfo)entry);
        }
      } catch (IOException) {
        complete = false;
      } catch (UnauthorizedAccessException) {
        complete = false;
      }
    }
    return complete;
  }

  static bool RegisterBatch(string[] batch, Dictionary<int, Found> found) {
    uint session;
    if (RmStartSession(out session, 0, new StringBuilder(64)) != 0) return false;
    try {
      if (RmRegisterResources(session, (uint)batch.Length, batch, 0, IntPtr.Zero, 0, null) != 0) return false;
      uint needed = 0, count = 0, reasons = 0;
      RM_PROCESS_INFO[] info = null;
      int result;
      while ((result = RmGetList(session, out needed, ref count, info, ref reasons)) == ErrorMoreData) {
        info = new RM_PROCESS_INFO[needed];
        count = needed;
      }
      if (result != 0) return false;
      for (int i = 0; i < count; i++) {
        Mark(found, info[i].Process.dwProcessId, EpochMs(info[i].Process.ProcessStartTime)).OpenFile = true;
      }
      return true;
    } finally {
      RmEndSession(session);
    }
  }

  static Dictionary<int, Entry> Snapshot() {
    var entries = new Dictionary<int, Entry>();
    IntPtr snapshot = CreateToolhelp32Snapshot(0x2, 0);
    if (snapshot == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
    try {
      var entry = new PROCESSENTRY32 { dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32)) };
      for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) {
        entries[(int)entry.th32ProcessID] = new Entry { Parent = (int)entry.th32ParentProcessID, Name = entry.szExeFile };
      }
    } finally {
      CloseHandle(snapshot);
    }
    return entries;
  }

  static byte[] ReadMemory(IntPtr handle, IntPtr address, int length) {
    var buffer = new byte[length];
    IntPtr read;
    return ReadProcessMemory(handle, address, buffer, (IntPtr)length, out read) && (int)read == length ? buffer : null;
  }

  static string CurrentDirectory(int pid) {
    IntPtr handle = OpenProcess(ProcessQueryLimited | ProcessVmRead, false, pid);
    if (handle == IntPtr.Zero) return null;
    try {
      bool wow64;
      if (IsWow64Process(handle, out wow64) && wow64) return null;
      var basic = new PROCESS_BASIC_INFORMATION();
      int returned;
      if (NtQueryInformationProcess(handle, 0, ref basic, Marshal.SizeOf(basic), out returned) != 0) return null;
      var parameters = ReadMemory(handle, basic.PebBaseAddress + 0x20, 8);
      if (parameters == null) return null;
      var text = ReadMemory(handle, (IntPtr)BitConverter.ToInt64(parameters, 0) + 0x38, 16);
      if (text == null) return null;
      var value = ReadMemory(handle, (IntPtr)BitConverter.ToInt64(text, 8), BitConverter.ToUInt16(text, 0));
      return value == null ? null : Encoding.Unicode.GetString(value);
    } finally {
      CloseHandle(handle);
    }
  }

  static string LongPath(string path) {
    if (path.IndexOf('~') < 0) return path;
    var buffer = new StringBuilder(1024);
    uint length = GetLongPathNameW(path, buffer, (uint)buffer.Capacity);
    if (length >= buffer.Capacity) {
      buffer = new StringBuilder((int)length);
      length = GetLongPathNameW(path, buffer, (uint)buffer.Capacity);
    }
    return length == 0 || length >= buffer.Capacity ? path : buffer.ToString(0, (int)length);
  }

  static bool IsUnder(string path, string root) {
    return (path.TrimEnd('\\') + "\\").StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase);
  }

  static string ImagePath(IntPtr handle) {
    var name = new StringBuilder(32768);
    int size = name.Capacity;
    return QueryFullProcessImageNameW(handle, 0, name, ref size) ? name.ToString(0, size) : null;
  }

  static string ImagePathOf(int pid) {
    IntPtr handle = OpenProcess(ProcessQueryLimited, false, pid);
    if (handle == IntPtr.Zero) return null;
    try {
      return ImagePath(handle);
    } finally {
      CloseHandle(handle);
    }
  }

  static DiaLockHolder Describe(Found found, Entry entry, int mainPid, string diaImage) {
    long startedAt = found.StartedAt;
    string image = null;
    IntPtr handle = OpenProcess(ProcessQueryLimited, false, found.Pid);
    if (handle != IntPtr.Zero) {
      try {
        FILETIME creation, exit, kernel, user;
        if (GetProcessTimes(handle, out creation, out exit, out kernel, out user)) startedAt = EpochMs(creation);
        image = ImagePath(handle);
      } finally {
        CloseHandle(handle);
      }
    }
    var holds = new List<string>();
    if (found.OpenFile) holds.Add("OpenFile");
    if (found.CurrentFolder) holds.Add("CurrentFolder");
    bool childOfDia = entry.Parent == mainPid && image != null && diaImage != null &&
      string.Equals(image, diaImage, StringComparison.OrdinalIgnoreCase);
    return new DiaLockHolder {
      pid = found.Pid,
      name = entry.Name,
      startedAt = startedAt,
      holds = holds.ToArray(),
      partOfDia = found.Pid == mainPid || childOfDia
    };
  }

  public static DiaLockScan Find(string directory, int mainPid, long budgetMs) {
    var clock = Stopwatch.StartNew();
    string root = LongPath(Path.GetFullPath(directory)).TrimEnd('\\');
    var found = new Dictionary<int, Found>();
    var files = new List<string>();
    bool complete = Walk(root, files, clock, budgetMs);
    for (int start = 0; start < files.Count; start += BatchSize) {
      if (clock.ElapsedMilliseconds > budgetMs) {
        complete = false;
        break;
      }
      var batch = files.GetRange(start, Math.Min(BatchSize, files.Count - start)).ToArray();
      if (!RegisterBatch(batch, found)) complete = false;
    }
    var processes = Snapshot();
    foreach (int pid in processes.Keys) {
      if (pid == 0 || pid == 4) continue;
      string current = CurrentDirectory(pid);
      if (current != null && IsUnder(LongPath(current), root)) Mark(found, pid, 0).CurrentFolder = true;
    }
    string diaImage = ImagePathOf(mainPid);
    var holders = new List<DiaLockHolder>();
    foreach (var holder in found.Values) {
      Entry entry;
      if (processes.TryGetValue(holder.Pid, out entry)) holders.Add(Describe(holder, entry, mainPid, diaImage));
    }
    return new DiaLockScan {
      holders = holders.OrderBy(h => h.name, StringComparer.OrdinalIgnoreCase).ThenBy(h => h.pid).ToArray(),
      complete = complete
    };
  }

  public static string End(int pid, long startedAt) {
    IntPtr handle = OpenProcess(ProcessTerminate | ProcessQueryLimited | Synchronize, false, pid);
    if (handle == IntPtr.Zero) {
      int code = Marshal.GetLastWin32Error();
      return code == ErrorInvalidParameter ? "gone" : "refused:" + new Win32Exception(code).Message;
    }
    try {
      FILETIME creation, exit, kernel, user;
      if (!GetProcessTimes(handle, out creation, out exit, out kernel, out user)) {
        return "refused:" + new Win32Exception(Marshal.GetLastWin32Error()).Message;
      }
      if (EpochMs(creation) != startedAt) return "gone";
      if (!TerminateProcess(handle, 1)) {
        int code = Marshal.GetLastWin32Error();
        uint exitCode;
        if (GetExitCodeProcess(handle, out exitCode) && exitCode != StillActive) return "gone";
        return "refused:" + new Win32Exception(code).Message;
      }
      return WaitForSingleObject(handle, 5000) == 0 ? "ended" : "refused:The process did not exit";
    } finally {
      CloseHandle(handle);
    }
  }
}
'@
  if ($request.command -eq 'find') {
    $budget = 25000 - $started.ElapsedMilliseconds
    $scan = [DiaLockHolders]::Find([string]$request.directory, [int]$request.mainPid, $budget)
    Write-Result @{ holders = [object[]]$scan.holders; complete = $scan.complete }
  } elseif ($request.command -eq 'end') {
    $outcome = [DiaLockHolders]::End([int]$request.pid, [long]$request.startedAt)
    if ($outcome -eq 'ended') { Write-Result @{ ended = $true } }
    elseif ($outcome -eq 'gone') { Write-Result @{ ended = $false } }
    else { Write-Result @{ refused = $outcome.Substring('refused:'.Length) } }
  } else {
    throw "Unknown command: $($request.command)"
  }
} catch {
  Write-Result @{ error = $_.Exception.Message }
}
