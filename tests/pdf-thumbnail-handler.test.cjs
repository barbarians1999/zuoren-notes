const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PDFDocument, rgb } = require('pdf-lib');

const root = path.resolve(__dirname, '..');
const dllPath = path.join(root, 'electron', 'native', 'ZuorenPdfThumbnailHandler.dll');
const nshPath = path.join(root, 'electron', 'installer.nsh');
const packageJsonPath = path.join(root, 'package.json');
const handlerClsid = '{6E8C2D41-9B53-4E7A-A142-3C9F7B6D2E15}';

test('installer packages and wires ZuorenPdfThumbnailHandler cleanly', async () => {
  const [dllStat, pkgRaw, nsh] = await Promise.all([
    fs.stat(dllPath),
    fs.readFile(packageJsonPath, 'utf8'),
    fs.readFile(nshPath, 'utf8'),
  ]);
  assert.ok(dllStat.isFile() && dllStat.size > 4096, 'compiled thumbnail handler DLL must exist');

  const pkg = JSON.parse(pkgRaw);
  assert.ok(pkg.build.asarUnpack.includes('electron/native/ZuorenPdfThumbnailHandler.dll'));
  assert.equal(pkg.build.nsis.include, 'electron/installer.nsh');
  const pdfAssoc = pkg.build.fileAssociations.find(item => item.ext === 'pdf' || (Array.isArray(item.ext) && item.ext.includes('pdf')));
  assert.ok(pdfAssoc && pdfAssoc.name === 'ZuorenNotes.PDF', 'PDF file association must be declared');

  assert.match(nsh, new RegExp(handlerClsid.replace(/[{}]/g, '\\$&')));
  assert.match(nsh, /!macro customInstall/);
  assert.match(nsh, /!macro customUnInstall/);
  assert.match(nsh, /DisableProcessIsolation/);
  assert.match(nsh, /ZuorenNotes\.PdfThumbnailHandler/);
  assert.match(nsh, /\.pdf\\ShellEx\\\$\{PDF_THUMBNAIL_SHELLEX\}/);
  assert.match(nsh, /ZuorenNotes\.PDF\\ShellEx\\\$\{PDF_THUMBNAIL_SHELLEX\}/);
  assert.match(nsh, /Applications\\ZuorenNotes\.exe\\ShellEx\\\$\{PDF_THUMBNAIL_SHELLEX\}/);
  assert.match(nsh, /\$\{if\} \$0 == "\$\{PDF_THUMBNAIL_CLSID\}"/);
  assert.match(nsh, /SHChangeNotify/);
});

test('Windows Shell extracts rendered portrait PDF thumbnail through ZuorenPdfThumbnailHandler', { skip: process.platform !== 'win32' }, async () => {
  const cscPath = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zuoren-pdf-thumb-'));
  const chineseDir = path.join(tempDir, '左人笔记 缩略图测试');
  await fs.mkdir(chineseDir, { recursive: true });
  const stagedDll = path.join(chineseDir, 'ZuorenPdfThumbnailHandler.dll');
  await fs.copyFile(dllPath, stagedDll);

  const doc = await PDFDocument.create();
  const page = doc.addPage([360, 540]);
  page.drawRectangle({ x: 0, y: 0, width: 360, height: 540, color: rgb(1, 1, 1) });
  page.drawRectangle({ x: 40, y: 310, width: 280, height: 150, color: rgb(0.75, 0.12, 0.12) });
  page.drawRectangle({ x: 40, y: 240, width: 200, height: 22, color: rgb(0.16, 0.16, 0.16) });
  page.drawRectangle({ x: 40, y: 195, width: 260, height: 14, color: rgb(0.35, 0.35, 0.35) });
  const testPdf = path.join(chineseDir, 'sample.zuoren_pdft_test');
  await fs.writeFile(testPdf, Buffer.from(await doc.save()));

  const probeSource = path.join(tempDir, 'ShellThumbProbe.cs');
  const probeExe = path.join(tempDir, 'ShellThumbProbe.exe');
  const previewOut = process.env.ZUOREN_PDF_THUMBNAIL_PREVIEW || '';

  const probeCode = `
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

internal static class ShellThumbProbe
{
    [StructLayout(LayoutKind.Sequential)]
    internal struct SIZE { public int cx; public int cy; }

    [ComImport]
    [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IShellItemImageFactory
    {
        [PreserveSig]
        int GetImage(SIZE size, int flags, out IntPtr phbm);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
        string path,
        IntPtr pbc,
        ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory factory);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            string dllPath = args[0];
            string samplePath = args[1];
            string outPng = args.Length > 2 ? args[2] : "";

            Assembly asm = Assembly.LoadFrom(dllPath);
            Type handlerType = asm.GetType("ZuorenNotes.PdfThumbnailHandler", true);
            MethodInfo render = handlerType.GetMethod("RenderPdfBytesToPng", BindingFlags.Public | BindingFlags.Static);

            byte[] pdfBytes = File.ReadAllBytes(samplePath);
            byte[] pngBytes = (byte[])render.Invoke(null, new object[] { pdfBytes, (uint)240 });
            if (pngBytes == null || pngBytes.Length < 8 || pngBytes[0] != 0x89 || pngBytes[1] != 0x50)
            {
                throw new InvalidDataException("RenderPdfBytesToPng did not return PNG bytes.");
            }

            int directW, directH;
            using (var ms = new MemoryStream(pngBytes))
            using (var directBmp = new Bitmap(ms))
            {
                directW = directBmp.Width;
                directH = directBmp.Height;
            }
            if (directW <= 0 || directH < 240 || directH > 1024 || Math.Abs(directW * 3 - directH * 2) > 4)
            {
                throw new InvalidDataException("Unexpected direct size: " + directW + "x" + directH);
            }

            bool threw = false;
            try
            {
                render.Invoke(null, new object[] { new byte[] { 1, 2, 3, 4 }, (uint)240 });
            }
            catch (TargetInvocationException)
            {
                threw = true;
            }
            if (!threw)
            {
                throw new InvalidOperationException("Corrupt PDF bytes should throw.");
            }

            Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
            IShellItemImageFactory factory;
            int hr = SHCreateItemFromParsingName(samplePath, IntPtr.Zero, ref iid, out factory);
            if (hr != 0) throw new COMException("SHCreateItemFromParsingName failed", hr);

            IntPtr hbmp = IntPtr.Zero;
            try
            {
                var sz = new SIZE { cx = 256, cy = 256 };
                // SIIGBF_THUMBNAILONLY (0x08) | SIIGBF_BIGGERSIZEOK (0x01)
                hr = factory.GetImage(sz, 0x08 | 0x01, out hbmp);
                if (hr != 0 || hbmp == IntPtr.Zero) throw new COMException("GetImage(SIIGBF_THUMBNAILONLY) failed", hr);

                using (var bmp = Image.FromHbitmap(hbmp))
                {
                    int width = bmp.Width;
                    int height = bmp.Height;
                    int redPixels = 0;
                    int whitePixels = 0;
                    for (int y = 0; y < height; y++)
                    {
                        for (int x = 0; x < width; x++)
                        {
                            Color c = bmp.GetPixel(x, y);
                            if (c.R > 150 && c.G < 70 && c.B < 70) redPixels++;
                            if (c.R > 240 && c.G > 240 && c.B > 240) whitePixels++;
                        }
                    }
                    if (!string.IsNullOrEmpty(outPng))
                    {
                        bmp.Save(outPng, ImageFormat.Png);
                    }
                    Console.WriteLine(string.Format("{{\\"direct\\":[{0},{1}],\\"shell\\":[{2},{3},{4},{5}]}}",
                        directW, directH, width, height, redPixels, whitePixels));
                }
            }
            finally
            {
                if (hbmp != IntPtr.Zero) DeleteObject(hbmp);
            }
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.GetType().FullName + " hr=0x" + ex.HResult.ToString("X8") + ": " + ex.Message);
            if (ex.InnerException != null)
            {
                Console.Error.WriteLine("Inner: " + ex.InnerException.GetType().FullName + " hr=0x" + ex.InnerException.HResult.ToString("X8") + ": " + ex.InnerException.Message);
            }
            return 1;
        }
    }
}
`;

  const scriptPath = path.join(tempDir, 'run-probe.ps1');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$testClsid = '{6E8C2D41-9B53-4E7A-A142-3C9F7B6D2E16}'",
    "$clsidKey = 'HKCU:\\Software\\Classes\\CLSID\\' + $testClsid",
    "$inprocKey = $clsidKey + '\\InprocServer32'",
    "$extKey = 'HKCU:\\Software\\Classes\\.zuoren_pdft_test'",
    "$shellexKey = $extKey + '\\ShellEx\\{E357FCCD-A995-4576-B01F-234630154E96}'",
    "$codeBase = 'file:///' + $env:Z_DLL",
    "try {",
    "  New-Item -Path $inprocKey -Force | Out-Null",
    "  Set-ItemProperty -Path $clsidKey -Name '(default)' -Value 'Zuoren Notes PDF Thumbnail Test'",
    "  New-ItemProperty -Path $clsidKey -Name 'DisableProcessIsolation' -Value 1 -PropertyType DWord -Force | Out-Null",
    "  Set-ItemProperty -Path $inprocKey -Name '(default)' -Value 'mscoree.dll'",
    "  Set-ItemProperty -Path $inprocKey -Name 'ThreadingModel' -Value 'Both'",
    "  Set-ItemProperty -Path $inprocKey -Name 'Class' -Value 'ZuorenNotes.PdfThumbnailHandler'",
    "  Set-ItemProperty -Path $inprocKey -Name 'Assembly' -Value 'ZuorenPdfThumbnailHandler, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null'",
    "  Set-ItemProperty -Path $inprocKey -Name 'RuntimeVersion' -Value 'v4.0.30319'",
    "  Set-ItemProperty -Path $inprocKey -Name 'CodeBase' -Value $codeBase",
    "  New-Item -Path $shellexKey -Force | Out-Null",
    "  Set-ItemProperty -Path $shellexKey -Name '(default)' -Value $testClsid",
    "  & $env:Z_PROBE $env:Z_DLL $env:Z_SAMPLE $env:Z_PREVIEW",
    "  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }",
    "} finally {",
    "  Remove-Item -Path $extKey -Recurse -Force -ErrorAction SilentlyContinue",
    "  Remove-Item -Path $clsidKey -Recurse -Force -ErrorAction SilentlyContinue",
    "}",
  ].join('\r\n');

  try {
    await fs.writeFile(probeSource, probeCode, 'utf8');
    const compile = spawnSync(cscPath, ['/nologo', '/target:exe', '/platform:x64', '/optimize+', '/out:' + probeExe, '/reference:System.Drawing.dll', probeSource], {
      encoding: 'utf8',
    });
    assert.equal(compile.status, 0, `Probe compile failed:\n${compile.stdout}\n${compile.stderr}`);

    await fs.writeFile(scriptPath, script, 'utf8');
    const result = spawnSync('pwsh', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
      encoding: 'utf8',
      env: { ...process.env, Z_PROBE: probeExe, Z_DLL: stagedDll, Z_SAMPLE: testPdf, Z_PREVIEW: previewOut },
    });
    assert.equal(result.status, 0, `Windows Shell probe failed:\n${result.stdout}\n${result.stderr}`);
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).pop());
    const [shellW, shellH, redPixels, whitePixels] = parsed.shell;
    assert.ok(shellW > 140 && shellW <= 256, `expected scaled portrait width, got ${shellW}`);
    assert.ok(shellH > shellW && shellH <= 256, `expected portrait height > width, got ${shellW}x${shellH}`);
    assert.ok(redPixels > 500, `expected crimson banner pixels in Shell thumbnail, got ${redPixels}`);
    assert.ok(whitePixels > 1000, `expected opaque white page pixels in Shell thumbnail, got ${whitePixels}`);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
