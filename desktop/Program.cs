// Native Windows shell for the HTML apps (WebView2). Compiled with the C# compiler built into Windows.
// Build: build.ps1   (FLUX -> Flux Motion Studio, TGS -> TGS Editor)
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Cfg
{
#if TGS
    public const string Title = "TGS Editor";
    public const string Folder = "TGSEditor";
    public const string Page = "TGS-Editor.html";
    public const string App = "tgs";
#else
    public const string Title = "Flux Motion Studio";
    public const string Folder = "FluxMotionStudio";
    public const string Page = "Flux-Motion-Studio.html";
    public const string App = "flux";
#endif
    public const string Bridge = "http://127.0.0.1:47821";
}

static class Program
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [STAThread]
    static void Main()
    {
        // WebView2 .NET libraries are embedded in the exe; load them from resources.
        AppDomain.CurrentDomain.AssemblyResolve += (s, e) =>
        {
            string name = new AssemblyName(e.Name).Name + ".dll";
            using (Stream st = Assembly.GetExecutingAssembly().GetManifestResourceStream("lib." + name))
            {
                if (st == null) return null;
                byte[] b = new byte[st.Length];
                int read = 0; while (read < b.Length) read += st.Read(b, read, b.Length - read);
                return Assembly.Load(b);
            }
        };
        try { SetProcessDPIAware(); } catch { }
        ServicePointManager.DefaultConnectionLimit = 32;   // long-poll + result posts in parallel
        ServicePointManager.Expect100Continue = false;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Run();
    }

    // Separate method so WebView2 types are resolved only after the handler above is registered.
    static void Run() { Application.Run(new MainForm()); }
}

class MainForm : Form
{
    WebView2 web;
    string root;
    bool allowClose;

    public MainForm()
    {
        Text = Cfg.Title;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1500, 920);
        MinimumSize = new Size(900, 600);
        WindowState = FormWindowState.Maximized;
        BackColor = Color.FromArgb(15, 17, 21);
        root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Cfg.Folder);
        web = new WebView2();
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
        Load += async (s, e) => await Init();
        FormClosing += OnClosing;
    }

    async Task Init()
    {
        try
        {
            Directory.CreateDirectory(root);
            Assembly asm = Assembly.GetExecutingAssembly();
            string loader = Path.Combine(root, "WebView2Loader.dll");
            using (Stream s = asm.GetManifestResourceStream("native.WebView2Loader.dll"))
            {
                if (!File.Exists(loader) || new FileInfo(loader).Length != s.Length)
                    try { using (FileStream o = File.Create(loader)) s.CopyTo(o); } catch (IOException) { }
            }
            CoreWebView2Environment.SetLoaderDllFolderPath(root);
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "profile"));
            await web.EnsureCoreWebView2Async(env);
            CoreWebView2 c = web.CoreWebView2;
            // The page and its libraries are served straight from the exe's resources (no files on disk).
            c.AddWebResourceRequestedFilter("https://app.local/*", CoreWebView2WebResourceContext.All);
            c.WebResourceRequested += (s, e) =>
            {
                string name = Uri.UnescapeDataString(new Uri(e.Request.Uri).AbsolutePath.TrimStart('/'));
                // live updates: a newer copy in %LOCALAPPDATA%\LNMotion\www wins over the built-in one
                Stream st = null;
                try
                {
                    string ovr = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LNMotion", "www", Path.GetFileName(name));
                    if (File.Exists(ovr)) st = new MemoryStream(File.ReadAllBytes(ovr));
                }
                catch { }
                if (st == null) st = asm.GetManifestResourceStream("www." + name);
                if (st == null) { e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain"); return; }
                MemoryStream ms = new MemoryStream(); st.CopyTo(ms); st.Dispose(); ms.Position = 0;
                e.Response = env.CreateWebResourceResponse(ms, 200, "OK",
                    "Content-Type: " + Mime(name) + "\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *");
            };
            c.Settings.IsStatusBarEnabled = false;
            c.Settings.AreDevToolsEnabled = true;
            c.Settings.IsZoomControlEnabled = false;
            c.DocumentTitleChanged += (s, e) => { Text = c.DocumentTitle; };
            c.DownloadStarting += OnDownload;
            c.NewWindowRequested += (s, e) => { e.Handled = true; try { Process.Start(e.Uri); } catch { } };
            c.WebMessageReceived += OnWebMessage;
            c.NavigationCompleted += (s, e) => { if (!bridgeStarted) { bridgeStarted = true; StartBridge(); } else bridgeState = null; };
            // version tag so a rebuilt exe never shows a cached old page
            string ver = File.GetLastWriteTimeUtc(Application.ExecutablePath).Ticks.ToString();
            c.Navigate("https://app.local/" + Cfg.Page + "?v=" + ver);
        }
        catch (Exception ex)
        {
            MessageBox.Show(this,
                "Не удалось запустить встроенный браузер WebView2:\n" + ex.Message +
                "\n\nУстановите Microsoft Edge WebView2 Runtime с сайта Microsoft и запустите программу снова.",
                Cfg.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            allowClose = true;
            Close();
        }
    }

    static string Mime(string name)
    {
        string ext = Path.GetExtension(name).ToLowerInvariant();
        switch (ext)
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "application/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": return "application/json";
            case ".ttf": return "font/ttf";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            default: return "application/octet-stream";
        }
    }

    // ---- Claude (MCP) bridge: the window long-polls the local MCP server and relays commands to the page.
    bool bridgeStarted, closing;
    string bridgeState;
    void StartBridge()
    {
        Thread t = new Thread(() =>
        {
            int fails = 0;
            while (!closing)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Cfg.Bridge + "/poll?app=" + Cfg.App);
                    req.Proxy = null; req.KeepAlive = false; req.Timeout = 30000; req.ReadWriteTimeout = 30000;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        SetBridge("true");
                        fails = 0;
                        if ((int)resp.StatusCode == 200)
                        {
                            string body;
                            using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8)) body = sr.ReadToEnd();
                            Log("cmd " + body.Length); BeginInvoke(new Action(() => { try { web.CoreWebView2.PostWebMessageAsString(body); Log("posted to page"); } catch (Exception ex) { Log("post fail " + ex.Message); } }));
                        }
                    }
                }
                catch (Exception)
                {
                    SetBridge("false");
                    fails++;
                    Thread.Sleep(Math.Min(8000, 1500 * fails));
                }
            }
        });
        t.IsBackground = true;
        t.Start();
    }
    void Log(string m){ if (Environment.GetEnvironmentVariable("LN_DEBUG") == null) return; try { File.AppendAllText(Path.Combine(root, "bridge.log"), DateTime.Now.ToString("HH:mm:ss.fff ") + m + "\r\n"); } catch { } }
    void SetBridge(string state)
    {
        if (state == bridgeState) return;
        bridgeState = state;
        try { BeginInvoke(new Action(() => { try { web.CoreWebView2.PostWebMessageAsString("{\"__bridge\":" + state + "}"); } catch { } })); } catch { }
    }
    void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string msg;
        try { msg = e.TryGetWebMessageAsString(); } catch { return; }
        Log("from page " + (msg == null ? "null" : msg.Length.ToString()));
        if (msg == null) return;
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try
            {
                byte[] data = Encoding.UTF8.GetBytes(msg);
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(Cfg.Bridge + "/result");
                req.Proxy = null; req.KeepAlive = false; req.Method = "POST"; req.ContentType = "text/plain; charset=utf-8"; req.ContentLength = data.Length; req.Timeout = 120000;
                using (Stream s = req.GetRequestStream()) s.Write(data, 0, data.Length);
                using (WebResponse r = req.GetResponse()) { }
                Log("result sent");
            }
            catch (Exception ex) { Log("result fail " + ex.Message); }
        });
    }

    // Export / save from the page -> normal Windows "Save as" dialog.
    void OnDownload(object sender, CoreWebView2DownloadStartingEventArgs e)
    {
        CoreWebView2Deferral def = e.GetDeferral();
        BeginInvoke(new Action(() =>
        {
            try
            {
                using (SaveFileDialog d = new SaveFileDialog())
                {
                    string suggested = Path.GetFileName(e.ResultFilePath);
                    string ext = Path.GetExtension(suggested);
                    d.FileName = suggested;
                    d.Filter = (ext.Length > 1 ? ext.Substring(1).ToUpper() + " (*" + ext + ")|*" + ext + "|" : "") + "Все файлы (*.*)|*.*";
                    d.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    if (d.ShowDialog(this) == DialogResult.OK) { e.ResultFilePath = d.FileName; e.Handled = true; }
                    else e.Cancel = true;
                }
            }
            finally { def.Complete(); }
        }));
    }

    // Ask before closing if the page has unsaved changes (global "dirty" flag).
    async void OnClosing(object sender, FormClosingEventArgs e)
    {
        if (allowClose || web.CoreWebView2 == null) return;
        e.Cancel = true;
        string res = "false";
        try { res = await web.CoreWebView2.ExecuteScriptAsync("(typeof dirty!=='undefined' && dirty) ? true : false"); } catch { }
        if (res == "true" &&
            MessageBox.Show(this, "Есть несохранённые изменения. Закрыть программу?", Cfg.Title,
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
        allowClose = true;
        closing = true;
        Close();
    }
}
