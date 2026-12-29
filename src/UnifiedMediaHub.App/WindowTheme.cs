using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Win32;

namespace UnifiedMediaHub.App;

internal static class WindowTheme
{
    const int SettingChanged = 0x001A, ImmersiveDarkMode = 20, CaptionColor = 35;
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    public static void Apply(Window window)
    {
        SetPalette(window, PrefersDark());
        // This hook belongs to the window's HWND. Never change machine or user settings.
        var source = (HwndSource)PresentationSource.FromVisual(window);
        source.AddHook(OnMessage);

        IntPtr OnMessage(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
        {
            if (msg == SettingChanged) SetPalette(window, PrefersDark());
            return IntPtr.Zero;
        }
    }

    static bool PrefersDark()
    {
        try
        {
            return Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 1) is 0;
        }
        catch (Exception ex) when (ex is System.Security.SecurityException or UnauthorizedAccessException or System.IO.IOException)
        {
            return false;
        }
    }

    internal static void SetPalette(Window window, bool dark)
    {
        var themes = window.Resources.MergedDictionaries;
        var name = dark ? "Dark.xaml" : "Light.xaml";
        if (!themes[0].Source.OriginalString.EndsWith(name, StringComparison.Ordinal))
            themes[0] = new ResourceDictionary { Source = new Uri("/UnifiedMediaHub;component/Themes/" + name, UriKind.Relative) };

        var handle = new WindowInteropHelper(window).Handle;
        if (handle == IntPtr.Zero) return;
        var surface = ((SolidColorBrush)window.FindResource("Surface")).Color;
        int color = surface.R | surface.G << 8 | surface.B << 16;
        int mode = dark ? 1 : 0;
        try
        {
            _ = DwmSetWindowAttribute(handle, ImmersiveDarkMode, ref mode, sizeof(int));
            _ = DwmSetWindowAttribute(handle, CaptionColor, ref color, sizeof(int));
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException) { }
    }
}
