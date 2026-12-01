using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Threading;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Storage.Streams;
using Windows.UI;

[assembly: AssemblyTitle("ZuorenPdfThumbnailHandler")]
[assembly: AssemblyDescription("Windows Shell PDF thumbnail handler for Zuoren Notes")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: ComVisible(false)]

namespace ZuorenNotes
{
    public enum WTS_ALPHATYPE : uint
    {
        WTSAT_UNKNOWN = 0,
        WTSAT_RGB = 1,
        WTSAT_ARGB = 2
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("b824b49d-22ac-4161-ac8a-9916e8fa3f7f")]
    public interface IInitializeWithStream
    {
        void Initialize(IStream pstream, uint grfMode);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("e357fccd-a995-4576-b01f-234630154e96")]
    public interface IThumbnailProvider
    {
        void GetThumbnail(uint cx, out IntPtr phbmp, out WTS_ALPHATYPE pdwAlpha);
    }

    [ComVisible(true)]
    [Guid("6E8C2D41-9B53-4E7A-A142-3C9F7B6D2E15")]
    [ClassInterface(ClassInterfaceType.None)]
    public sealed class PdfThumbnailHandler : IInitializeWithStream, IThumbnailProvider
    {
        private const int MaxPdfBytes = 64 * 1024 * 1024;
        private const int AsyncTimeoutMs = 15000;
        private const int HResultFail = unchecked((int)0x80004005);
        private const int HResultUnexpected = unchecked((int)0x8000FFFF);

        private byte[] _pdfBytes;

        public void Initialize(IStream pstream, uint grfMode)
        {
            if (pstream == null || _pdfBytes != null)
            {
                throw new COMException("Invalid or duplicate stream initialization.", HResultUnexpected);
            }

            try
            {
                try
                {
                    pstream.Seek(0, 0, IntPtr.Zero);
                }
                catch
                {
                    // Sequential streams may not support Seek; continue reading from current position.
                }

                using (var buffer = new MemoryStream())
                {
                    var chunk = new byte[65536];
                    var pcbRead = Marshal.AllocCoTaskMem(sizeof(int));
                    try
                    {
                        while (true)
                        {
                            Marshal.WriteInt32(pcbRead, 0);
                            pstream.Read(chunk, chunk.Length, pcbRead);
                            int read = Marshal.ReadInt32(pcbRead);
                            if (read <= 0)
                            {
                                break;
                            }
                            if (buffer.Length + read > MaxPdfBytes)
                            {
                                throw new InvalidDataException("PDF exceeds thumbnail size limit.");
                            }
                            buffer.Write(chunk, 0, read);
                        }
                    }
                    finally
                    {
                        Marshal.FreeCoTaskMem(pcbRead);
                    }

                    if (buffer.Length == 0)
                    {
                        throw new InvalidDataException("PDF stream is empty.");
                    }

                    _pdfBytes = buffer.ToArray();
                }
            }
            catch (COMException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw new COMException(ex.Message, HResultFail);
            }
        }

        public void GetThumbnail(uint cx, out IntPtr phbmp, out WTS_ALPHATYPE pdwAlpha)
        {
            phbmp = IntPtr.Zero;
            pdwAlpha = WTS_ALPHATYPE.WTSAT_UNKNOWN;

            if (_pdfBytes == null || _pdfBytes.Length == 0)
            {
                throw new COMException("Thumbnail handler not initialized.", HResultUnexpected);
            }

            try
            {
                byte[] pngBytes = RenderPdfBytesToPng(_pdfBytes, cx);
                phbmp = PngBytesToOpaqueDib(pngBytes);
                pdwAlpha = WTS_ALPHATYPE.WTSAT_RGB;
            }
            catch (COMException)
            {
                if (phbmp != IntPtr.Zero)
                {
                    NativeGdi.DeleteObject(phbmp);
                    phbmp = IntPtr.Zero;
                }
                throw;
            }
            catch (Exception ex)
            {
                if (phbmp != IntPtr.Zero)
                {
                    NativeGdi.DeleteObject(phbmp);
                    phbmp = IntPtr.Zero;
                }
                throw new COMException(ex.Message, HResultFail);
            }
        }

        public static byte[] RenderPdfBytesToPng(byte[] pdfBytes, uint cx)
        {
            if (pdfBytes == null || pdfBytes.Length == 0)
            {
                throw new ArgumentException("PDF bytes are empty.", "pdfBytes");
            }
            if (pdfBytes.Length > MaxPdfBytes)
            {
                throw new ArgumentException("PDF exceeds thumbnail size limit.", "pdfBytes");
            }

            uint targetMax = cx < 16 ? 16u : (cx > 1024 ? 1024u : cx);

            using (var inStream = new InMemoryRandomAccessStream())
            {
                using (var writer = new DataWriter(inStream.GetOutputStreamAt(0)))
                {
                    writer.WriteBytes(pdfBytes);
                    WaitOperation(writer.StoreAsync());
                    WaitOperation(writer.FlushAsync());
                    writer.DetachStream();
                }

                inStream.Seek(0);
                PdfDocument doc = WaitOperation(PdfDocument.LoadFromStreamAsync(inStream));
                if (doc == null || doc.PageCount == 0)
                {
                    throw new InvalidDataException("PDF has no pages.");
                }

                using (PdfPage page = doc.GetPage(0))
                {
                    double pageW = page.Size.Width > 0 ? page.Size.Width : 1.0;
                    double pageH = page.Size.Height > 0 ? page.Size.Height : 1.0;
                    uint destW;
                    uint destH;
                    if (pageW >= pageH)
                    {
                        destW = targetMax;
                        destH = (uint)Math.Max(1, (int)Math.Round(targetMax * (pageH / pageW)));
                    }
                    else
                    {
                        destH = targetMax;
                        destW = (uint)Math.Max(1, (int)Math.Round(targetMax * (pageW / pageH)));
                    }

                    var options = new PdfPageRenderOptions();
                    options.DestinationWidth = destW;
                    options.DestinationHeight = destH;
                    options.BackgroundColor = global::Windows.UI.Color.FromArgb(255, 255, 255, 255);

                    using (var outStream = new InMemoryRandomAccessStream())
                    {
                        WaitAction(page.RenderToStreamAsync(outStream, options));
                        ulong size = outStream.Size;
                        if (size == 0 || size > int.MaxValue)
                        {
                            throw new InvalidDataException("Rendered PNG stream is empty.");
                        }

                        outStream.Seek(0);
                        using (var reader = new DataReader(outStream.GetInputStreamAt(0)))
                        {
                            uint length = (uint)size;
                            uint loaded = WaitOperation(reader.LoadAsync(length));
                            var result = new byte[loaded];
                            reader.ReadBytes(result);
                            reader.DetachStream();
                            return result;
                        }
                    }
                }
            }
        }

        private static T WaitOperation<T>(IAsyncOperation<T> operation)
        {
            using (var done = new ManualResetEventSlim(false))
            {
                operation.Completed = delegate(IAsyncOperation<T> info, AsyncStatus status)
                {
                    done.Set();
                };
                if (!done.Wait(AsyncTimeoutMs))
                {
                    try { operation.Cancel(); } catch { }
                    throw new TimeoutException("Timed out waiting for Windows PDF operation.");
                }
                if (operation.Status == AsyncStatus.Error)
                {
                    if (operation.ErrorCode != null) throw operation.ErrorCode;
                    throw new COMException("Windows PDF operation failed.", HResultFail);
                }
                if (operation.Status == AsyncStatus.Canceled)
                {
                    throw new OperationCanceledException("Windows PDF operation was canceled.");
                }
                return operation.GetResults();
            }
        }

        private static void WaitAction(IAsyncAction action)
        {
            using (var done = new ManualResetEventSlim(false))
            {
                action.Completed = delegate(IAsyncAction info, AsyncStatus status)
                {
                    done.Set();
                };
                if (!done.Wait(AsyncTimeoutMs))
                {
                    try { action.Cancel(); } catch { }
                    throw new TimeoutException("Timed out waiting for Windows PDF render.");
                }
                if (action.Status == AsyncStatus.Error)
                {
                    if (action.ErrorCode != null) throw action.ErrorCode;
                    throw new COMException("Windows PDF render failed.", HResultFail);
                }
                if (action.Status == AsyncStatus.Canceled)
                {
                    throw new OperationCanceledException("Windows PDF render was canceled.");
                }
                action.GetResults();
            }
        }

        private static IntPtr PngBytesToOpaqueDib(byte[] pngBytes)
        {
            using (var pngStream = new MemoryStream(pngBytes))
            using (var decoded = new Bitmap(pngStream))
            {
                int width = decoded.Width;
                int height = decoded.Height;
                if (width <= 0 || height <= 0)
                {
                    throw new InvalidDataException("Rendered thumbnail has invalid dimensions.");
                }

                using (var composited = new Bitmap(width, height, PixelFormat.Format32bppArgb))
                {
                    using (var graphics = Graphics.FromImage(composited))
                    {
                        graphics.Clear(global::System.Drawing.Color.White);
                        graphics.DrawImage(decoded, 0, 0, width, height);
                    }

                    var bmi = new NativeGdi.BITMAPINFO();
                    bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(NativeGdi.BITMAPINFOHEADER));
                    bmi.bmiHeader.biWidth = width;
                    bmi.bmiHeader.biHeight = -height;
                    bmi.bmiHeader.biPlanes = 1;
                    bmi.bmiHeader.biBitCount = 32;
                    bmi.bmiHeader.biCompression = 0;

                    IntPtr bits;
                    IntPtr hbmp = NativeGdi.CreateDIBSection(IntPtr.Zero, ref bmi, 0, out bits, IntPtr.Zero, 0);
                    if (hbmp == IntPtr.Zero || bits == IntPtr.Zero)
                    {
                        throw new COMException("CreateDIBSection failed.", HResultFail);
                    }

                    try
                    {
                        var rect = new Rectangle(0, 0, width, height);
                        BitmapData locked = composited.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                        try
                        {
                            int rowBytes = width * 4;
                            var row = new byte[rowBytes];
                            for (int y = 0; y < height; y++)
                            {
                                IntPtr srcRow = IntPtr.Add(locked.Scan0, y * locked.Stride);
                                IntPtr dstRow = IntPtr.Add(bits, y * rowBytes);
                                Marshal.Copy(srcRow, row, 0, rowBytes);
                                Marshal.Copy(row, 0, dstRow, rowBytes);
                            }
                        }
                        finally
                        {
                            composited.UnlockBits(locked);
                        }
                        return hbmp;
                    }
                    catch
                    {
                        NativeGdi.DeleteObject(hbmp);
                        throw;
                    }
                }
            }
        }

        private static class NativeGdi
        {
            [StructLayout(LayoutKind.Sequential)]
            internal struct BITMAPINFOHEADER
            {
                public uint biSize;
                public int biWidth;
                public int biHeight;
                public ushort biPlanes;
                public ushort biBitCount;
                public uint biCompression;
                public uint biSizeImage;
                public int biXPelsPerMeter;
                public int biYPelsPerMeter;
                public uint biClrUsed;
                public uint biClrImportant;
            }

            [StructLayout(LayoutKind.Sequential)]
            internal struct BITMAPINFO
            {
                public BITMAPINFOHEADER bmiHeader;
                public uint bmiColors;
            }

            [DllImport("gdi32.dll", SetLastError = true)]
            internal static extern IntPtr CreateDIBSection(
                IntPtr hdc,
                ref BITMAPINFO pbmi,
                uint usage,
                out IntPtr ppvBits,
                IntPtr hSection,
                uint offset);

            [DllImport("gdi32.dll", SetLastError = true)]
            [return: MarshalAs(UnmanagedType.Bool)]
            internal static extern bool DeleteObject(IntPtr ho);
        }
    }
}
