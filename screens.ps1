# Lista las pantallas con su NOMBRE real de monitor y el tipo de conexion (HDMI, etc.)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms | Out-Null

$cs = @"
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public static class DisplayInfo {
    [StructLayout(LayoutKind.Sequential)] public struct LUID { public uint LowPart; public int HighPart; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_RATIONAL { public uint Numerator; public uint Denominator; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_PATH_SOURCE_INFO { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint statusFlags; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_PATH_TARGET_INFO {
        public LUID adapterId; public uint id; public uint modeInfoIdx;
        public uint outputTechnology; public uint rotation; public uint scaling;
        public DISPLAYCONFIG_RATIONAL refreshRate; public uint scanLineOrdering; public int targetAvailable; public uint statusFlags;
    }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_PATH_INFO { public DISPLAYCONFIG_PATH_SOURCE_INFO sourceInfo; public DISPLAYCONFIG_PATH_TARGET_INFO targetInfo; public uint flags; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_2DREGION { public uint cx; public uint cy; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_VIDEO_SIGNAL_INFO {
        public ulong pixelRate; public DISPLAYCONFIG_RATIONAL hSyncFreq; public DISPLAYCONFIG_RATIONAL vSyncFreq;
        public DISPLAYCONFIG_2DREGION activeSize; public DISPLAYCONFIG_2DREGION totalSize; public uint videoStandard; public uint scanLineOrdering;
    }
    [StructLayout(LayoutKind.Sequential)] public struct POINTL { public int x; public int y; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_TARGET_MODE { public DISPLAYCONFIG_VIDEO_SIGNAL_INFO targetVideoSignalInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_SOURCE_MODE { public uint width; public uint height; public uint pixelFormat; public POINTL position; }
    [StructLayout(LayoutKind.Explicit)] public struct MODE_UNION {
        [FieldOffset(0)] public DISPLAYCONFIG_TARGET_MODE targetMode;
        [FieldOffset(0)] public DISPLAYCONFIG_SOURCE_MODE sourceMode;
    }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_MODE_INFO { public uint infoType; public uint id; public LUID adapterId; public MODE_UNION modeInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct DISPLAYCONFIG_DEVICE_INFO_HEADER { public uint type; public uint size; public LUID adapterId; public uint id; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct TARGET_DEVICE_NAME {
        public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
        public uint flags; public uint outputTechnology; public ushort edidManufactureId; public ushort edidProductCodeId; public uint connectorInstance;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string monitorFriendlyDeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string monitorDevicePath;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct SOURCE_DEVICE_NAME {
        public DISPLAYCONFIG_DEVICE_INFO_HEADER header;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string viewGdiDeviceName;
    }
    [DllImport("user32.dll")] public static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPath, out uint numMode);
    [DllImport("user32.dll")] public static extern int QueryDisplayConfig(uint flags, ref uint numPath, [Out] DISPLAYCONFIG_PATH_INFO[] pathArray, ref uint numMode, [Out] DISPLAYCONFIG_MODE_INFO[] modeArray, IntPtr currentTopologyId);
    [DllImport("user32.dll")] public static extern int DisplayConfigGetDeviceInfo(ref TARGET_DEVICE_NAME deviceName);
    [DllImport("user32.dll")] public static extern int DisplayConfigGetDeviceInfo(ref SOURCE_DEVICE_NAME deviceName);

    public static string TechName(uint t) {
        if (t == 0) return "VGA";
        if (t == 4) return "DVI";
        if (t == 5) return "HDMI";
        if (t == 10 || t == 11) return "DisplayPort";
        if (t == 0x80000000U) return "Interna";
        return "";
    }
    public static Dictionary<string,string[]> GetMap() {
        var map = new Dictionary<string,string[]>();
        uint QDC = 2; uint np, nm;
        if (GetDisplayConfigBufferSizes(QDC, out np, out nm) != 0) return map;
        var paths = new DISPLAYCONFIG_PATH_INFO[np];
        var modes = new DISPLAYCONFIG_MODE_INFO[nm];
        if (QueryDisplayConfig(QDC, ref np, paths, ref nm, modes, IntPtr.Zero) != 0) return map;
        for (int i=0;i<np;i++) {
            var t = new TARGET_DEVICE_NAME();
            t.header.type = 2; t.header.size = (uint)Marshal.SizeOf(typeof(TARGET_DEVICE_NAME));
            t.header.adapterId = paths[i].targetInfo.adapterId; t.header.id = paths[i].targetInfo.id;
            string friendly = ""; string conn = "";
            if (DisplayConfigGetDeviceInfo(ref t) == 0) { friendly = t.monitorFriendlyDeviceName; conn = TechName(t.outputTechnology); }
            var s = new SOURCE_DEVICE_NAME();
            s.header.type = 1; s.header.size = (uint)Marshal.SizeOf(typeof(SOURCE_DEVICE_NAME));
            s.header.adapterId = paths[i].sourceInfo.adapterId; s.header.id = paths[i].sourceInfo.id;
            string gdi = "";
            if (DisplayConfigGetDeviceInfo(ref s) == 0) gdi = s.viewGdiDeviceName;
            if (gdi.Length > 0 && !map.ContainsKey(gdi)) map[gdi] = new string[]{friendly, conn};
        }
        return map;
    }
}
"@

$map = @{}
try { Add-Type -TypeDefinition $cs | Out-Null; $map = [DisplayInfo]::GetMap() } catch { $map = @{} }

$screens = [System.Windows.Forms.Screen]::AllScreens
$out = for ($i = 0; $i -lt $screens.Count; $i++) {
    $b = $screens[$i].Bounds
    $dev = $screens[$i].DeviceName
    $friendly = ''; $conn = ''
    if ($map.ContainsKey($dev)) { $friendly = $map[$dev][0]; $conn = $map[$dev][1] }
    [pscustomobject]@{ index = $i; primary = $screens[$i].Primary; device = $dev; friendly = $friendly; connection = $conn; left = $b.Left; top = $b.Top; width = $b.Width; height = $b.Height }
}
ConvertTo-Json -Compress -InputObject @($out)
