using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program
{
    [STAThread] private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--selftest") return WindowSelfTest();
        if (args.Length == 0 || !IsExtensionOrigin(args[0])) return 2;
        IntPtr opener = Win.CaptureBrowserForeground();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            using (var wire = new NativeWire(Console.OpenStandardInput(), Console.OpenStandardOutput()))
            using (var form = new ViewWindow(wire,opener)) Application.Run(form);
            return 0;
        } catch { return 1; }
    }

    private static bool IsExtensionOrigin(string value)
    {
        const string prefix = "chrome-extension://";
        if (!value.StartsWith(prefix, StringComparison.Ordinal)) return false;
        string id = value.Substring(prefix.Length).TrimEnd('/');
        if (id.Length != 32 || (value.Length != prefix.Length + 32 && value.Length != prefix.Length + 33)) return false;
        foreach (char c in id) if (c < 'a' || c > 'p') return false;
        return true;
    }

    private static int WindowSelfTest()
    {
        try {
            var a = new Win.Rect { Left=10, Top=20, Right=650, Bottom=410 };
            ViewWindow.Aspect(ref a, 8, 16.0 / 9.0, new Size(1800, 900));
            if (a.Width != 640 || a.Height != 360 || a.Left != 10 || a.Top != 20) return 3;
            var b = new Win.Rect { Left=10, Top=15, Right=300, Bottom=375 };
            ViewWindow.Aspect(ref b, 3, 16.0 / 9.0, new Size(1800, 900));
            if (b.Width != 640 || b.Height != 360 || b.Left != 10 || b.Bottom != 375) return 4;
            if (Protocol.Accept("browser", new Dictionary<string,object> {{"kind","openUrl"}})) return 5;
            if (Protocol.Accept("browser", new Dictionary<string,object> {{"kind","candidate"},{"candidate",new Dictionary<string,object>{{"candidate","candidate:1 1 udp 170 10.1.1.1 4500 typ relay"}}}})) return 8;
            using (var wire = new NativeWire(Stream.Null, new MemoryStream()))
            using (var form = new ViewWindow(wire)) {
                IntPtr hwnd = form.Handle;
                Win.Rect actual;
                if(!Win.GetClientRect(hwnd,out actual)||actual.Width!=520||actual.Height!=292)return 11;
                int style=Win.GetWindowLong(hwnd,-20);
                if((style&0x00040000)!=0 || (style&0x80)==0) return 13;
                if ((style & 8) != 0) return 6;
                if (!Win.RaiseOrdinary(hwnd) || form.Handle != hwnd || (Win.GetWindowLong(hwnd,-20) & 8) != 0) return 12;
                form.TopMost = true;
                if (form.Handle != hwnd || (Win.GetWindowLong(hwnd,-20) & 8) == 0) return 7;
                form.TopMost = false;
                if (form.Handle != hwnd || (Win.GetWindowLong(hwnd,-20) & 8) != 0) return 9;
            }
            using(var src=new Bitmap(4,3))
            using(var jpeg=new MemoryStream()) {
                src.Save(jpeg,ImageFormat.Jpeg);
                byte[] sample=jpeg.ToArray();
                using(var decoded=PreviewJpeg.Decode(Convert.ToBase64String(sample))) {
                    if(decoded==null || decoded.Width!=4 || decoded.Height!=3)return 14;
                }
                // Bogus dimensions and malformed headers must be rejected before GDI+ decoding.
                byte[] bomb={0xff,0xd8,0xff,0xc0,0x00,0x0b,0x08,0xff,0xff,0xff,0xff,0x01,0x01,0x11,0x00,0xff,0xda,0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00};
                if(PreviewJpeg.Decode(Convert.ToBase64String(bomb))!=null || PreviewJpeg.Decode("bad-base64")!=null)return 15;
            }
            return 0;
        } catch { return 10; }
    }
}

internal sealed class NativeWire : IDisposable
{
    internal const int Limit = 196608; // 192 KiB, well under Chromium's limits.
    private readonly Stream input, output;
    private readonly object sendLock = new object();
    private readonly UTF8Encoding utf8 = new UTF8Encoding(false, true);
    private volatile bool disposed;

    internal NativeWire(Stream input, Stream output) { this.input=input; this.output=output; }
    internal void Begin(Action<string> onMessage, Action onEnd)
    {
        new Thread(() => {
            try {
                byte[] prefix = new byte[4];
                while (!disposed && Fill(input,prefix)) {
                    // Native messaging uses native-endian uint32; Windows is little endian.
                    uint length = BitConverter.ToUInt32(prefix,0);
                    if (length == 0 || length > Limit) break;
                    byte[] body = new byte[length];
                    if (!Fill(input,body)) break;
                    onMessage(utf8.GetString(body));
                }
            } catch (IOException) {} catch (ObjectDisposedException) {} catch (DecoderFallbackException) {
            } finally { onEnd(); }
        }) { IsBackground=true, Name="View browser link" }.Start();
    }
    private static bool Fill(Stream stream, byte[] bytes)
    {
        for (int position=0; position < bytes.Length;) {
            int read=stream.Read(bytes,position,bytes.Length-position);
            if (read==0) return false;
            position+=read;
        }
        return true;
    }
    internal void Send(string json)
    {
        byte[] bytes = utf8.GetBytes(json);
        if (bytes.Length == 0 || bytes.Length > Limit || disposed) return;
        try {
            lock(sendLock) {
                byte[] size = BitConverter.GetBytes(bytes.Length);
                output.Write(size,0,size.Length);
                output.Write(bytes,0,bytes.Length);
                output.Flush();
            }
        } catch (IOException) {} catch (ObjectDisposedException) {}
    }
    public void Dispose() { disposed=true; output.Dispose(); /* Process exit releases stdin; do not block UI on a concurrent Read. */ }
}

internal static class Protocol
{
    internal static Dictionary<string,object> Parse(string json)
    {
        if (json == null || json.Length > NativeWire.Limit) return null;
        try {
            return new JavaScriptSerializer {MaxJsonLength=NativeWire.Limit,RecursionLimit=12}
                .DeserializeObject(json) as Dictionary<string,object>;
        } catch (ArgumentException) { return null; } catch (InvalidOperationException) { return null; }
    }
    internal static string Str(Dictionary<string,object> data, string key) {
        object item; return data != null && data.TryGetValue(key,out item) ? item as string : null;
    }
    internal static int Dim(Dictionary<string,object> data, string key) {
        object val;
        if (data==null || !data.TryGetValue(key,out val) || !(val is int)) return 0;
        int n=(int)val; return n>=1 && n<=8192 ? n:0;
    }
    private static bool Bounded(string value, int max) { return value!=null && value.Length<=max; }
    internal static bool Accept(string direction, Dictionary<string,object> data)
    {
        string kind=Str(data,"kind");
        if (kind=="close") return true;
        if (kind=="candidate") {
            object obj;
            if(!data.TryGetValue("candidate",out obj)) return false;
            if(obj==null) return true;
            var cand=obj as Dictionary<string,object>;
            string value=Str(cand,"candidate");
            if(!Bounded(value,2048)) return false;
            return value.Length==0 || (value.StartsWith("candidate:",StringComparison.Ordinal)
                && (value.IndexOf(" typ host ",StringComparison.OrdinalIgnoreCase)>=0 || value.EndsWith(" typ host",StringComparison.OrdinalIgnoreCase)));
        }
        if (direction=="browser") {
            if (kind=="offer") return Bounded(Str(data,"sdp"),131072) && Dim(data,"width")>0 && Dim(data,"height")>0;
            if (kind=="appearance") return data.Count==2 && (Str(data,"theme")=="light" || Str(data,"theme")=="dark");
            if (kind=="preview") return Bounded(Str(data,"jpeg"),120000) && Dim(data,"width")>0 && Dim(data,"height")>0;
            if (kind=="state") return true;
            if (kind=="captions") return Bounded(Str(data,"text"),4000);
            return false;
        }
        if (kind=="answer") return Bounded(Str(data,"sdp"),131072);
        if (kind=="control") {
            switch(Str(data,"action")) {
                case "toggle": case "back": case "forward": case "mute": case "captions":
                case "play": case "pause": case "seek": case "volume": case "jump":
                case "cc": case "toggle-play": case "toggle-mute": case "toggle-captions":
                    return true;
                default: return false;
            }
        }
        return kind=="ready" || kind=="return" || kind=="displaying" || kind=="pin" || kind=="drag" || kind=="fit" || kind=="resize";
    }
}

internal static class PreviewJpeg
{
    internal static Bitmap Decode(string payload)
    {
        if(String.IsNullOrEmpty(payload) || payload.Length>120000)return null;
        byte[] bytes;
        try { bytes=Convert.FromBase64String(payload); } catch(FormatException){return null;}
        int width,height;
        if(!Size(bytes,out width,out height))return null;
        try {
            using(var input=new MemoryStream(bytes,false))
            using(var image=Image.FromStream(input,false,true)) {
                if(image.Width!=width || image.Height!=height || image.RawFormat.Guid!=ImageFormat.Jpeg.Guid)return null;
                return new Bitmap(image);
            }
        } catch(ArgumentException){return null;} catch(OutOfMemoryException){return null;} catch(ExternalException){return null;}
    }
    private static bool Size(byte[] b,out int width,out int height)
    {
        width=height=0;
        if(b.Length<6 || b[0]!=255 || b[1]!=216 || b[b.Length-2]!=255 || b[b.Length-1]!=217)return false;
        int pos=2;
        while(pos<b.Length-1){
            if(b[pos++]!=255)return false;
            while(pos<b.Length && b[pos]==255)pos++;
            if(pos>=b.Length)return false;
            byte marker=b[pos++];
            if(marker==0 || marker==216 || marker==217 || marker==220 || (marker>=208&&marker<=215) || pos>b.Length-2)return false;
            int n=(b[pos]<<8)|b[pos+1];
            if(n<2 || n>b.Length-pos)return false;
            if(marker==218)return width>0 && height>0;
            if(marker>=192 && marker<=207 && marker!=196 && marker!=200 && marker!=204){
                if((marker!=192 && marker!=193 && marker!=194) || n<11 || width>0 || b[pos+2]!=8)return false;
                height=(b[pos+3]<<8)|b[pos+4]; width=(b[pos+5]<<8)|b[pos+6];
                byte components=b[pos+7];
                if((components!=1&&components!=3) || n!=8+3*components)return false;
                if(width<1 || height<1 || width>1280 || height>1280 || (long)width*height>1280*720)return false;
            }
            pos+=n;
        }
        return false;
    }
}

internal sealed class ViewWindow : Form
{
    private const string AssetUrl = "https://view.local/player.html";
    private readonly WebView2 web = new WebView2();
    private readonly PictureBox preview = new PictureBox { Dock=DockStyle.Fill, BackColor=Color.Black, SizeMode=PictureBoxSizeMode.Zoom, Visible=false };
    private Point? previewDragStart;
    private bool revealed,previewAcked,returnToTab;
    private readonly NativeWire wire;
    private readonly IntPtr opener;
    private readonly System.Windows.Forms.Timer startup = new System.Windows.Forms.Timer {Interval=22000};
    private readonly Queue<string> preReady = new Queue<string>();
    private bool ready, hasFrame, sentClosed; private readonly bool quietTest = Environment.GetEnvironmentVariable("VIEW_DESKTOP_QA_HIDDEN")=="1";
    private double ratio=16.0/9.0;
    private string appearance;

    internal ViewWindow(NativeWire wire,IntPtr opener=default(IntPtr))
    {
        this.wire=wire; this.opener=opener;
        Text="View"; FormBorderStyle=FormBorderStyle.None; StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.None; BackColor=Color.Black; ShowInTaskbar=false; TopMost=false; Opacity=0;
        Size=new Size(520,292); KeyPreview=true;
        web.Dock=DockStyle.Fill; web.DefaultBackgroundColor=Color.Black; Controls.Add(web);
        Controls.Add(preview);
        preview.MouseDown+=(s,e)=>{if(e.Button==MouseButtons.Left)previewDragStart=e.Location;};
        preview.MouseUp+=(s,e)=>{previewDragStart=null;};
        preview.MouseMove+=(s,e)=>{
            if(e.Button!=MouseButtons.Left || !previewDragStart.HasValue)return;
            Point from=previewDragStart.Value;
            if(Math.Abs(e.X-from.X)<6 && Math.Abs(e.Y-from.Y)<6)return;
            previewDragStart=null; BeginMove(2);
        };
        startup.Tick+=(s,e)=>Close();
        KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Escape){e.Handled=true;ReturnToTab();}};
    }
    protected override bool ShowWithoutActivation {get{return !revealed || quietTest;}}
    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            cp.Style |= 0x00040000; // WS_THICKFRAME for system resize.
            cp.ExStyle=(cp.ExStyle|0x80)&~0x00040000; // WS_EX_TOOLWINDOW, not WS_EX_APPWINDOW.
            return cp;
        }
    }
    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        startup.Start();
        wire.Begin(json => Dispatch(() => BrowserMessage(json)), () => Dispatch(Close));
        try {
            // Profile belongs only to View and not to Brave or Edge.
            string profile=quietTest
                ? Path.Combine(Path.GetTempPath(),"ViewDesktop-QA", Environment.GetEnvironmentVariable("VIEW_DESKTOP_QA_COLD_PROFILE")=="1"
                    ? Guid.NewGuid().ToString("N") : "warm")
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"View","WebView2");
            var env=await CoreWebView2Environment.CreateAsync(null,profile,null);
            if(IsDisposed) return;
            await web.EnsureCoreWebView2Async(env);
            if(IsDisposed) return;
            var core=web.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled=false;
            core.Settings.AreDefaultScriptDialogsEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.Settings.IsZoomControlEnabled=false;
            core.Settings.AreBrowserAcceleratorKeysEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.NavigationStarting+=(s,a)=>a.Cancel=!String.Equals(a.Uri,AssetUrl,StringComparison.Ordinal);
            core.FrameNavigationStarting+=(s,a)=>a.Cancel=true;
            core.NewWindowRequested+=(s,a)=>a.Handled=true;
            core.PermissionRequested+=(s,a)=>a.State=CoreWebView2PermissionState.Deny;
            core.DownloadStarting+=(s,a)=>{a.Handled=true;a.Cancel=true;};
            core.ProcessFailed+=(s,a)=>Dispatch(Close);
            core.SetVirtualHostNameToFolderMapping("view.local",Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"player"),CoreWebView2HostResourceAccessKind.Deny);
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,a)=>{
                var u=a.Request.Uri;
                if (u==AssetUrl || u=="https://view.local/player.css" || u=="https://view.local/player.js") return;
                a.Response=env.CreateWebResourceResponse(new MemoryStream(),403,"Forbidden","");
            };
            core.WebMessageReceived+=(s,a)=>{
                if(String.Equals(a.Source,AssetUrl,StringComparison.Ordinal)) LocalMessage(a.WebMessageAsJson);
            };
            core.Navigate(AssetUrl);
        } catch (Exception ex) {
            if (!IsDisposed) { if (wire!=null) wire.Send("{\"kind\":\"error\",\"reason\":\"webview-unavailable\"}"); Close(); }
            System.Diagnostics.Debug.WriteLine(ex.GetType().Name);
        }
    }
    private void Dispatch(Action action)
    {
        try { if(!IsDisposed && IsHandleCreated) BeginInvoke((MethodInvoker)(()=>{if(!IsDisposed)action();})); }
        catch (InvalidOperationException) {}
    }
    private void BrowserMessage(string json)
    {
        var data=Protocol.Parse(json);
        if(!Protocol.Accept("browser",data)) return;
        string kind=Protocol.Str(data,"kind");
        if(kind=="close"){Close();return;}
        if(kind=="appearance"){
            appearance=json;
            if(ready)web.CoreWebView2.PostWebMessageAsJson(appearance);
            return;
        }
        if(kind=="preview"){
            if(!hasFrame) ShowPreview(data);
            return;
        }
        if(kind=="offer") Fit(Protocol.Dim(data,"width"),Protocol.Dim(data,"height"));
        if(!ready){if(preReady.Count<24)preReady.Enqueue(json);return;}
        web.CoreWebView2.PostWebMessageAsJson(json);
    }
    private void ShowPreview(Dictionary<string,object> data)
    {
        Bitmap frame=PreviewJpeg.Decode(Protocol.Str(data,"jpeg"));
        if(frame==null)return;
        Fit(Protocol.Dim(data,"width"),Protocol.Dim(data,"height"));
        Image old=preview.Image;
        preview.Image=frame;
        if(old!=null)old.Dispose();
        preview.Visible=true;
        preview.BringToFront();
        if(!quietTest) preview.Update(); // Paint the bitmap before exposing the window.
        RevealOnce();
        AcknowledgePreview();
    }
    private void AcknowledgePreview()
    {
        if(previewAcked || preview.Image==null || hasFrame)return;
        previewAcked=true;
        wire.Send("{\"kind\":\"previewReady\"}");
    }
    private void ClearPreview()
    {
        preview.Visible=false;
        Image old=preview.Image;
        preview.Image=null;
        if(old!=null)old.Dispose();
    }
    private void LocalMessage(string json)
    {
        var data=Protocol.Parse(json);
        if(!Protocol.Accept("local",data))return;
        switch(Protocol.Str(data,"kind")){
            case "ready":
                if(ready)return;
                ready=true;
                if(appearance!=null)web.CoreWebView2.PostWebMessageAsJson(appearance);
                while(preReady.Count>0) web.CoreWebView2.PostWebMessageAsJson(preReady.Dequeue());
                wire.Send("{\"kind\":\"hostReady\"}");
                return;
            case "displaying":
                if(!hasFrame){
                    hasFrame=true; startup.Stop();
                    ClearPreview();
                    RevealOnce();
                }
                wire.Send(json); return;
            case "pin":
                if(!hasFrame)return;
                TopMost=!TopMost;
                web.CoreWebView2.PostWebMessageAsJson(TopMost?"{\"kind\":\"pinned\",\"value\":true}":"{\"kind\":\"pinned\",\"value\":false}");
                return;
            case "drag":
                if(hasFrame)BeginMove(2);return;
            case "resize":
                if(hasFrame){int hit=Edge(Protocol.Str(data,"edge"));if(hit!=0)BeginMove(hit);}
                return;
            case "fit":
                Fit(Protocol.Dim(data,"width"),Protocol.Dim(data,"height"));return;
            case "return":
                ReturnToTab();return;
            case "close":
                Close();return;
            default:
                wire.Send(json);return;
        }
    }
    private void ReturnToTab() { returnToTab=revealed; Close(); }
    private void RevealOnce()
    {
        if(revealed)return;
        revealed=true;
        if(quietTest)return;
        // Never take focus from an app the user switched to while WebView2 started.
        // HWND_TOP moves this ordinary window ahead of Brave, not into the topmost band.
        bool requested=opener!=IntPtr.Zero && Win.GetForegroundWindow()==opener;
        if(requested) Win.RaiseOrdinary(Handle);
        Opacity=1;
        if(requested && Win.GetForegroundWindow()==opener)
            Win.SetForegroundWindow(Handle);
    }
    private static int Edge(string edge){
        switch(edge){
            case "left": return 10; case "right": return 11; case "top": return 12;
            case "top-left": return 13; case "top-right": return 14; case "bottom": return 15;
            case "bottom-left": return 16; case "bottom-right": return 17; default: return 0;
        }
    }
    private void BeginMove(int hit){
        // Do not synthesize input. Check that the pointer is currently held by the user.
        if((Win.GetAsyncKeyState(1)&0x8000)==0)return;
        Win.Point point;
        if(!Win.GetCursorPos(out point))return;
        int packed=unchecked((point.Y<<16)|(point.X&0xffff));
        Win.ReleaseCapture();
        Win.SendMessage(Handle,0xA1,new IntPtr(hit),new IntPtr(packed));
    }
    private void Fit(int width,int height)
    {
        if(width<=0 || height<=0)return;
        double value=(double)width/height;
        if(value<0.1 || value>10 || (Math.Abs(ratio-value)<0.0001 && revealed))return;
        ratio=value;
        Rectangle area=Screen.FromControl(this).WorkingArea;
        int size=revealed?ClientSize.Width:Math.Min(620,Math.Max(280,width));
        int max=Math.Min(area.Width-16,(int)((area.Height-16)*ratio));
        size=Math.Max(1,Math.Min(max,size));
        Size=new Size(size,Math.Max(1,(int)Math.Round(size/ratio)));
        if(!revealed) Location=new Point(area.Left+(area.Width-Width)/2,area.Top+(area.Height-Height)/2);
    }
    protected override void WndProc(ref Message m)
    {
        if(m.Msg==0x112 && (m.WParam.ToInt64()&0xfff0)==0xf060) { ReturnToTab(); return; } // Alt+F4
        if(m.Msg==0x83){m.Result=IntPtr.Zero;return;} // the full window is client/video; no native title or strip.
        if(m.Msg==0x214 && m.LParam!=IntPtr.Zero) {
            var rc=(Win.Rect)Marshal.PtrToStructure(m.LParam,typeof(Win.Rect));
            Aspect(ref rc,m.WParam.ToInt32(),ratio,Screen.FromControl(this).WorkingArea.Size);
            Marshal.StructureToPtr(rc,m.LParam,false);m.Result=new IntPtr(1);return;
        }
        if(m.Msg==0x84){
            var p=PointToClient(new Point(unchecked((short)m.LParam.ToInt64()),unchecked((short)(m.LParam.ToInt64()>>16))));
            const int band=5;
            bool l=p.X<band,r=p.X>=ClientSize.Width-band,t=p.Y<band,b=p.Y>=ClientSize.Height-band;
            if(l||r||t||b){m.Result=new IntPtr(t?(l?13:r?14:12):b?(l?16:r?17:15):l?10:11);return;}
        }
        base.WndProc(ref m);
    }
    internal static void Aspect(ref Win.Rect box,int edge,double aspect,Size max) {
        if(aspect<=0 || edge<1 || edge>8)return;
        int desired=edge==3||edge==6?(int)Math.Round(box.Height*aspect):box.Width;
        if(edge==4||edge==5||edge==7||edge==8){
            int byHeight=(int)Math.Round(box.Height*aspect);
            desired=Math.Min(desired,byHeight);
        }
        int limit=Math.Max(1,Math.Min(max.Width,(int)(max.Height*aspect)));
        int width=Math.Min(limit,Math.Max(200,desired));
        int height=Math.Max(1,(int)Math.Round(width/aspect));
        if(edge==1||edge==4||edge==7)box.Left=box.Right-width;else box.Right=box.Left+width;
        if(edge==3||edge==4||edge==5)box.Top=box.Bottom-height;else box.Bottom=box.Top+height;
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        startup.Dispose();
        ClearPreview();
        if(!sentClosed){sentClosed=true;wire.Send(returnToTab?"{\"kind\":\"closed\",\"returnToTab\":true}":"{\"kind\":\"closed\"}");}
        base.OnFormClosed(e);
    }
}

internal static class Win {
    internal static IntPtr CaptureBrowserForeground() {
        IntPtr hwnd=GetForegroundWindow(); if(hwnd==IntPtr.Zero)return IntPtr.Zero;
        uint processID;
        GetWindowThreadProcessId(hwnd,out processID);
        if(processID==0 || processID>Int32.MaxValue)return IntPtr.Zero;
        try {
            using(var owner=Process.GetProcessById((int)processID)){
                string name=owner.ProcessName.ToLowerInvariant();
                return name=="brave" || name=="chrome" || name=="msedge" ? hwnd : IntPtr.Zero;
            }
        } catch(ArgumentException) { return IntPtr.Zero; } catch(InvalidOperationException) { return IntPtr.Zero; }
          catch(System.ComponentModel.Win32Exception) { return IntPtr.Zero; }
    }
    internal static bool RaiseOrdinary(IntPtr hwnd) {
        const uint noSize=0x1, noMove=0x2, noActivate=0x10, noOwnerZOrder=0x200;
        return SetWindowPos(hwnd,IntPtr.Zero,0,0,0,0,noSize|noMove|noActivate|noOwnerZOrder);
    }
    [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] internal static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd,IntPtr after,int x,int y,int w,int h,uint flags);
    [StructLayout(LayoutKind.Sequential)] internal struct Rect {
        public int Left,Top,Right,Bottom;
        public int Width {get{return Right-Left;}}
        public int Height {get{return Bottom-Top;}}
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] internal static extern int GetWindowLong(IntPtr h,int index);
    [DllImport("user32.dll")] internal static extern bool GetClientRect(IntPtr h,out Rect rect);
    [DllImport("user32.dll")] internal static extern short GetAsyncKeyState(int key);
    [StructLayout(LayoutKind.Sequential)] internal struct Point {public int X,Y;}
    [DllImport("user32.dll")] internal static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] internal static extern bool ReleaseCapture();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] internal static extern IntPtr SendMessage(IntPtr h,int message,IntPtr wp,IntPtr lp);
}