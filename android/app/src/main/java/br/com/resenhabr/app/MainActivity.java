package br.com.resenhabr.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * App Android do Resenha: abre o Resenha (resenhabr.com.br/app) dentro do app, então toda novidade do
 * site chega aqui na hora. O que só o app faz:
 *  - mantém a call viva com o celular bloqueado ou em outro app (CallService, com a notificação da call);
 *  - pede microfone e câmera do jeito do Android;
 *  - baixa e instala as atualizações do próprio app (Updater);
 *  - recebe as notificações nativas pelo FCM (FcmService), ligadas à conta e à sessão atuais (N4.2).
 */
public class MainActivity extends Activity {
    static MainActivity instance;
    /** resenhabr.com.br no app oficial; o IP do computador no APK de laboratório (build type lab) */
    private static final String HOST = BuildConfig.APP_HOST;
    /** o toque veio de uma notificação nativa do Resenha (abre no app aberto, sem recarregar: não derruba uma call em andamento) */
    static final String EXTRA_FROM_PUSH = "br.com.resenhabr.app.FROM_PUSH";
    /** o app está na tela agora (P3/P4 não viram notificação do sistema: o próprio app já mostrou) */
    static volatile boolean foreground;
    /** a página principal carregada é do próprio Resenha (a ponte FCM só responde a ela) */
    private volatile boolean ourPage;
    private boolean pageReady;
    private static final int REQ_MEDIA = 1;
    private static final int REQ_FILE = 2;
    private static final int REQ_NOTIF = 3;

    WebView web;
    private FrameLayout root;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCb;
    private ValueCallback<Uri[]> fileCb;
    private PermissionRequest pendingMedia;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        instance = this;
        root = new FrameLayout(this);
        root.setFitsSystemWindows(true);
        root.setBackgroundColor(Color.parseColor("#0b0d11"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b0d11"));
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        // o site sabe que está no app (esconde "instalar no celular", liga a notificação da call etc.)
        s.setUserAgentString(s.getUserAgentString() + " ResenhaAndroid/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), "ResenhaAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                // guarda o endereço que a pessoa quer abrir (a tela de "sem conexão" não conta)
                if (url != null && url.startsWith("http")) retryUrl = url;
                pageReady = false;
                Uri u = url != null ? Uri.parse(url) : null;
                ourPage = u != null && HOST.equals(u.getHost());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = ourPage && url != null && url.startsWith(BuildConfig.APP_URL);
            }

            // Site fora do ar (ex.: o servidor está atualizando) ou sem internet: antes o WebView mostrava a página de erro
            // dele, com letra PRETA sobre o fundo escuro do app, e ficava preso nela. Agora mostra um aviso legível e tenta de novo sozinho.
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse res) {
                if (req.isForMainFrame() && res.getStatusCode() >= 500) showOffline();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                String host = u.getHost();
                if (host != null && (host.equals(HOST) || host.equals("www." + HOST))) return false;
                // links de fora (YouTube, Spotify, sites) abrem no app/navegador do celular
                openExternal(u);
                return true;
            }
        });
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, userAgent, contentDisposition, mime, length) -> download(url, userAgent, contentDisposition, mime));

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(startUrl(getIntent()));

        Updater.check(this, false);
        Notifier.ensureChannels(this);
        askNotificationsOnce();
    }

    /** primeira vez que abre: pede a permissão de notificações (é ela que mostra "Você está numa call") */
    private void askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS)) return;
        android.content.SharedPreferences p = getSharedPreferences("resenha", MODE_PRIVATE);
        if (p.getBoolean("askedNotif", false)) return;
        p.edit().putBoolean("askedNotif", true).apply();
        requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
    }

    /** granted / denied / default (Android 13+ conta a permissão em tempo de execução; antes, o interruptor do sistema) */
    String notificationPermission() {
        boolean asked = getSharedPreferences("resenha", MODE_PRIVATE).getBoolean("askedNotif", false);
        boolean runtime = Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS);
        return PushLogic.permissionState(Build.VERSION.SDK_INT, runtime, notificationsOn(), asked);
    }

    private boolean notificationsOn() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    private boolean warnedNotif;

    /** entrou na call com as notificações do Resenha desligadas: explica e leva para ligar (uma vez por vez que abre o app) */
    private void warnIfNotificationsOff() {
        if (warnedNotif || notificationsOn()) return;
        warnedNotif = true;
        new AlertDialog.Builder(this, R.style.Dialogo)
            .setTitle("Ative as notificações do Resenha")
            .setMessage("É a notificação \"Você está numa call\" que mantém a call viva com a tela bloqueada ou em outro app, e é nela que ficam os botões de microfone, áudio e sair.")
            .setPositiveButton("Ativar", (d, w) -> {
                if (Build.VERSION.SDK_INT >= 33 && shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
                } else {
                    Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    try {
                        startActivity(i);
                    } catch (Exception e) {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                    }
                }
            })
            .setNegativeButton("Agora não", null)
            .show();
    }

    // ---------------- sem conexão / servidor atualizando ----------------

    private static final String OFFLINE_HTML = "<!doctype html><html lang='pt-BR'><head><meta charset='utf-8'>"
        + "<meta name='viewport' content='width=device-width,initial-scale=1'><style>"
        + "body{margin:0;background:#0b0d11;color:#e8eaf0;font:16px system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}"
        + "main{max-width:320px;padding:24px}h1{font-size:20px;margin:0 0 12px}p{color:#aab0bd;line-height:1.5;margin:0 0 20px}"
        + "button{background:#3ddc97;color:#06210f;border:0;border-radius:12px;padding:12px 22px;font-size:16px;font-weight:700}"
        + "</style></head><body><main><h1>O Resenha n\u00e3o abriu agora</h1>"
        + "<p>Ele pode estar atualizando ou o seu celular est\u00e1 sem internet. Vamos tentar de novo sozinhos em instantes.</p>"
        + "<button onclick='ResenhaAndroid.retry()'>Tentar agora</button></main></body></html>";

    private String retryUrl;
    private boolean offlineShown;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable retryTask = this::retryLoad;

    private void showOffline() {
        if (offlineShown) return;
        offlineShown = true;
        web.stopLoading();
        web.loadDataWithBaseURL(null, OFFLINE_HTML, "text/html", "utf-8", null);
        handler.removeCallbacks(retryTask);
        handler.postDelayed(retryTask, 4000);
    }

    private void retryLoad() {
        handler.removeCallbacks(retryTask);
        offlineShown = false;
        web.loadUrl(retryUrl != null ? retryUrl : BuildConfig.APP_URL);
    }

    private String startUrl(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data != null && HOST.equals(data.getHost())) return data.toString();
        return BuildConfig.APP_URL;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri data = intent.getData();
        if (data == null || !HOST.equals(data.getHost())) return;
        // toque numa notificação com o app já aberto: avisa a página (que abre o destino sem recarregar e sem derrubar a call)
        if (intent.getBooleanExtra(EXTRA_FROM_PUSH, false) && pageReady) {
            String n = data.getQueryParameter("n");
            String s = data.getQueryParameter("suporte");
            JSONObject o = new JSONObject();
            try {
                if (PushLogic.validId(n)) o.put("n", n);
                if (PushLogic.validId(s)) o.put("suporte", s);
            } catch (Exception ignored) {
                // sem destino: só abre o app
            }
            js("window.dispatchEvent(new CustomEvent('resenha:native-open',{detail:" + o + "}))");
            return;
        }
        web.loadUrl(data.toString());
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        Updater.onResume(this);
        // voltou para o app: a página confere se a associação de notificações ainda vale (revogação feita em outro aparelho)
        js("window.dispatchEvent(new Event('resenha:native-resume'))");
    }

    @Override
    protected void onPause() {
        // de propósito NÃO chama web.onPause() (a call continua em segundo plano); só marca que o app saiu da tela
        foreground = false;
        super.onPause();
    }

    /** roda um trecho na página principal (só quando ela é do próprio Resenha) */
    private void js(String code) {
        runOnUiThread(() -> {
            if (ourPage && web != null) web.evaluateJavascript(code, null);
        });
    }

    /** o Firebase trocou o token (FcmService.onNewToken): a página registra o novo */
    void onFcmTokenRotated() {
        js("window.dispatchEvent(new Event('resenha:fcm-rotated'))");
    }

    private void deliver(String event, int id, String key, String value, String error) {
        JSONObject o = new JSONObject();
        try {
            o.put("id", id);
            if (value != null) o.put(key, value);
            if (error != null) o.put("error", error);
        } catch (Exception ignored) {
            return;
        }
        js("window.dispatchEvent(new CustomEvent('" + event + "',{detail:" + o + "}))");
    }

    @Override
    public void onBackPressed() {
        if (fullscreen != null) {
            exitFullscreen();
        } else if (web.canGoBack()) {
            web.goBack();
        } else {
            // não fecha o app (fecharia a call): só manda para trás, como o botão de início
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(retryTask);
        if (instance == this) instance = null;
        CallService.stop(this);
        Updater.release(this);
        web.destroy();
        super.onDestroy();
    }

    void openExternal(Uri u) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "Nenhum app para abrir este link.", Toast.LENGTH_SHORT).show();
        }
    }

    /** anexos baixados vão para a pasta Downloads, com a notificação do Android */
    private void download(String url, String userAgent, String contentDisposition, String mime) {
        try {
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            String name = URLUtil.guessFileName(url, contentDisposition, mime);
            String cookies = CookieManager.getInstance().getCookie(url);
            if (cookies != null) r.addRequestHeader("Cookie", cookies);
            r.addRequestHeader("User-Agent", userAgent);
            r.setMimeType(mime);
            r.setTitle(name);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, "Baixando " + name + "…", Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            openExternal(Uri.parse(url));
        }
    }

    // ---------------- microfone, câmera, arquivos e tela cheia ----------------

    private class Chrome extends WebChromeClient {
        // confirm() e alert() do JavaScript: sem estas duas funções o WebView não mostra a janela e o confirm() devolve "não"
        // em silêncio (a ação nunca acontecia). O app já usa janelas próprias na tela (askConfirm); isto é a rede de segurança.
        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this, R.style.Dialogo)
                .setMessage(message)
                .setPositiveButton("Confirmar", (d, w) -> result.confirm())
                .setNegativeButton("Cancelar", (d, w) -> result.cancel())
                .setOnCancelListener(d -> result.cancel())
                .show());
            return true;
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            runOnUiThread(() -> new AlertDialog.Builder(MainActivity.this, R.style.Dialogo)
                .setMessage(message)
                .setPositiveButton("OK", (d, w) -> result.confirm())
                .setOnCancelListener(d -> result.cancel())
                .show());
            return true;
        }

        @Override
        public void onPermissionRequest(final PermissionRequest req) {
            runOnUiThread(() -> {
                List<String> need = new ArrayList<>();
                for (String r : req.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && !granted(Manifest.permission.RECORD_AUDIO)) need.add(Manifest.permission.RECORD_AUDIO);
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && !granted(Manifest.permission.CAMERA)) need.add(Manifest.permission.CAMERA);
                }
                if (need.isEmpty()) {
                    req.grant(req.getResources());
                } else {
                    if (pendingMedia != null) pendingMedia.deny();
                    pendingMedia = req;
                    requestPermissions(need.toArray(new String[0]), REQ_MEDIA);
                }
            });
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCb != null) fileCb.onReceiveValue(null);
            fileCb = cb;
            Intent i = params.createIntent();
            i.addCategory(Intent.CATEGORY_OPENABLE);
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(Intent.createChooser(i, "Escolher arquivo"), REQ_FILE);
            } catch (ActivityNotFoundException e) {
                fileCb = null;
                return false;
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback cb) {
            if (fullscreen != null) {
                cb.onCustomViewHidden();
                return;
            }
            fullscreen = view;
            fullscreenCb = cb;
            root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            web.setVisibility(View.GONE);
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        }

        @Override
        public void onHideCustomView() {
            exitFullscreen();
        }
    }

    private void exitFullscreen() {
        if (fullscreen == null) return;
        root.removeView(fullscreen);
        fullscreen = null;
        web.setVisibility(View.VISIBLE);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (fullscreenCb != null) fullscreenCb.onCustomViewHidden();
        fullscreenCb = null;
    }

    boolean granted(String p) {
        return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_NOTIF && CallService.running) CallService.refresh(this);
        if (code == REQ_NOTIF) js("window.dispatchEvent(new Event('resenha:native-permission'))");
        if (code != REQ_MEDIA || pendingMedia == null) return;
        List<String> ok = new ArrayList<>();
        for (String r : pendingMedia.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) && granted(Manifest.permission.RECORD_AUDIO)) ok.add(r);
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && granted(Manifest.permission.CAMERA)) ok.add(r);
        }
        if (ok.isEmpty()) {
            pendingMedia.deny();
            Toast.makeText(this, "Sem a permissão, o Resenha não consegue usar o microfone/câmera.", Toast.LENGTH_LONG).show();
        } else {
            pendingMedia.grant(ok.toArray(new String[0]));
        }
        pendingMedia = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != REQ_FILE || fileCb == null) return;
        Uri[] uris = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                uris = new Uri[n];
                for (int k = 0; k < n; k++) uris[k] = data.getClipData().getItemAt(k).getUri();
            } else if (data.getData() != null) {
                uris = new Uri[] { data.getData() };
            }
        }
        fileCb.onReceiveValue(uris);
        fileCb = null;
    }

    /** botões da notificação da call: 'leave', 'mute' ou 'deafen' */
    void fromNotification(String what) {
        runOnUiThread(() -> web.evaluateJavascript("window.dispatchEvent(new Event('resenha:native-" + what + "'))", null));
    }

    /** a notificação da call não conseguiu abrir (aparece para a pessoa e vai no "Relatar problema") */
    void callServiceFailed(String why) {
        runOnUiThread(() -> {
            Toast.makeText(this, "Não deu para manter a call em segundo plano: " + why, Toast.LENGTH_LONG).show();
            web.evaluateJavascript("window.__resenhaNativeError=" + org.json.JSONObject.quote(why), null);
        });
    }

    // ---------------- ponte com o site (window.ResenhaAndroid) ----------------

    private class Bridge {
        /** botão "Tentar agora" da tela de sem conexão */
        @JavascriptInterface
        public void retry() {
            runOnUiThread(MainActivity.this::retryLoad);
        }

        /** entrou numa call: liga a notificação que mantém o microfone e o som vivos em segundo plano */
        @JavascriptInterface
        public void callStarted(String title) {
            runOnUiThread(() -> {
                CallService.start(MainActivity.this, title, false, false);
                warnIfNotificationsOff();
            });
        }

        /** microfone/áudio mudaram: atualiza os botões da notificação */
        @JavascriptInterface
        public void callState(String title, boolean muted, boolean deafened) {
            runOnUiThread(() -> {
                if (CallService.running) CallService.start(MainActivity.this, title, muted, deafened);
            });
        }

        @JavascriptInterface
        public boolean notificationsEnabled() {
            return notificationsOn();
        }

        @JavascriptInterface
        public void callEnded() {
            runOnUiThread(() -> CallService.stop(MainActivity.this));
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }

        @JavascriptInterface
        public int versionCode() {
            return BuildConfig.VERSION_CODE;
        }

        /** "Procurar atualização" (Configurações do site, dentro do app) */
        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> Updater.check(MainActivity.this, true));
        }

        // ---------- notificações nativas (FCM, N4.2). Só a página principal do Resenha recebe as respostas. ----------

        /** este APK tem o Firebase configurado e ele inicializou? (sem google-services.json no build: false, e o app segue sem FCM) */
        @JavascriptInterface
        public boolean fcmAvailable() {
            return ourPage && FcmState.available(MainActivity.this);
        }

        /** permissão de notificação: granted / denied / default */
        @JavascriptInterface
        public String notificationPermission() {
            return MainActivity.this.notificationPermission();
        }

        /** pedido explícito da pessoa ("Ativar notificações neste aparelho"); a resposta chega como 'resenha:native-permission' */
        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) {
                    getSharedPreferences("resenha", MODE_PRIVATE).edit().putBoolean("askedNotif", true).apply();
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
                } else if (!notificationsOn()) {
                    try {
                        startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                    } catch (Exception e) {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                    }
                } else {
                    js("window.dispatchEvent(new Event('resenha:native-permission'))");
                }
            });
        }

        /** época atual: muda a cada saída/troca de conta; a associação só é aceita se a época não mudou no meio do registro */
        @JavascriptInterface
        public int fcmEpoch() {
            return FcmState.epoch(MainActivity.this);
        }

        /** próximo número da ordem dos registros (o servidor ignora um registro atrasado com número menor) */
        @JavascriptInterface
        public double fcmNextSeq() {
            return ourPage ? FcmState.nextSeq(MainActivity.this) : -1;
        }

        /** pede o token do FCM; chega SÓ na página principal como 'resenha:fcm-token' {id, token} (nunca vai para log) */
        @JavascriptInterface
        public void fcmRequestToken(final int id) {
            if (!ourPage || !FcmState.available(MainActivity.this)) {
                deliver("resenha:fcm-token", id, "token", null, "unavailable");
                return;
            }
            try {
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(t ->
                    deliver("resenha:fcm-token", id, "token", t.isSuccessful() ? t.getResult() : null, t.isSuccessful() ? null : "failed"));
            } catch (Exception e) {
                deliver("resenha:fcm-token", id, "token", null, "failed");
            }
        }

        /** a associação atual (para a página conferir no servidor); chega como 'resenha:fcm-binding' {id, binding} */
        @JavascriptInterface
        public void fcmGetBinding(final int id) {
            deliver("resenha:fcm-binding", id, "binding", ourPage ? FcmState.binding(MainActivity.this) : null, null);
        }

        /** guarda a associação devolvida pelo servidor (recusada se a pessoa saiu/trocou de conta desde que o registro começou) */
        @JavascriptInterface
        public boolean fcmSetBinding(String binding, int epoch) {
            return ourPage && FcmState.setBinding(MainActivity.this, binding, epoch);
        }

        /**
         * Saiu, trocou de conta, foi revogado ou a sessão expirou: esquece a associação (avisos atrasados passam a ser descartados), limpa
         * os avisos do Resenha da bandeja e apaga o token no Firebase (o próximo login gera outro).
         */
        @JavascriptInterface
        public void fcmClear() {
            if (!ourPage) return;
            FcmState.clear(MainActivity.this);
            if (FcmState.available(MainActivity.this)) {
                try {
                    FirebaseMessaging.getInstance().deleteToken();
                } catch (Exception ignored) {
                    // sem Firebase: nada a apagar
                }
            }
        }
    }
}
