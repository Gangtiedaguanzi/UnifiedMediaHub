using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace UnifiedMediaHub.App;

// Presentation only: tints the system title bar to match the window's colour wash (Windows 11).
// Older Windows versions ignore the request and keep their normal title bar.
internal static class WindowTheme
{
    const int CaptionColor=35;
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window,int attribute,ref int value,int size);
    public static void Apply(Window window)
    {
        try
        {
            var handle=new WindowInteropHelper(window).Handle;if(handle==IntPtr.Zero)return;
            var color=0x00FBF0EE; // COLORREF is 0x00BBGGRR: #EEF0FB, the colour the window background fades to at its top edge
            _=DwmSetWindowAttribute(handle,CaptionColor,ref color,sizeof(int));
        }
        catch(Exception error)when(error is DllNotFoundException or EntryPointNotFoundException){}
    }
}
