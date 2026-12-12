# Save a program's icon at high resolution (Windows shell thumbnail, up to 256 px) as PNG.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File exe-icon.ps1 <exePath> <outPng> [size]
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Out, [int]$Size = 256)
$ErrorActionPreference = 'Stop'

Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class ShellIcon {
    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory { void GetImage(SIZE size, int flags, out IntPtr phbm); }
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItemImageFactory item);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);

    // SIIGBF_ICONONLY (0x4) | SIIGBF_BIGGERSIZEOK (0x1)
    public static void Save(string exe, string outPng, int size) {
        IShellItemImageFactory f;
        SHCreateItemFromParsingName(exe, IntPtr.Zero, typeof(IShellItemImageFactory).GUID, out f);
        IntPtr hbm;
        f.GetImage(new SIZE { cx = size, cy = size }, 0x5, out hbm);
        try {
            using (var src = Image.FromHbitmap(hbm)) {
                // FromHbitmap drops alpha: copy the 32-bit pixels to keep the transparent background
                var data = src.LockBits(new Rectangle(0, 0, src.Width, src.Height), ImageLockMode.ReadOnly, src.PixelFormat);
                using (var dst = new Bitmap(src.Width, src.Height, data.Stride, PixelFormat.Format32bppArgb, data.Scan0)) {
                    dst.Save(outPng, ImageFormat.Png);
                }
                src.UnlockBits(data);
            }
        } finally { DeleteObject(hbm); }
    }
}
'@

[ShellIcon]::Save((Resolve-Path -LiteralPath $Exe).Path, $Out, $Size)
