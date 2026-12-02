package br.com.resenhabr.app;

import android.net.Uri;
import android.webkit.CookieManager;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Recebe as mensagens do FCM (N4.2). O sistema acorda este serviço só quando chega uma mensagem (não é um serviço permanente).
 * As mensagens são SÓ de dados: aqui se decide, antes de mostrar, se o aviso é da associação ATUAL deste aparelho (conta e sessão).
 * Nunca registra token, associação ou conteúdo em log.
 */
public class FcmService extends FirebaseMessagingService {

    /** O Firebase trocou o token (rotação): o app, se estiver aberto, registra o novo; senão registra na próxima abertura. */
    @Override
    public void onNewToken(String token) {
        MainActivity a = MainActivity.instance;
        if (a != null) a.onFcmTokenRotated();
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> d = message.getData();
        PushLogic.Decision decision = PushLogic.decide(d, FcmState.binding(this), System.currentTimeMillis(), MainActivity.foreground);
        if (decision != PushLogic.Decision.SHOW) return; // conta anterior, sessão encerrada, vencida, inválida ou já mostrada pelo app aberto
        if (!Notifier.show(this, d)) return;
        sendReceipt(d);
    }

    /**
     * Recibo "o aparelho mostrou" (estado "Confirmado pelo aparelho"), só para o próprio servidor do app e com a sessão do próprio app.
     * Melhor esforço: sem internet ou sem sessão, o estado continua "provedor aceitou". Mostrar não é o mesmo que a pessoa ler.
     */
    private void sendReceipt(Map<String, String> d) {
        try {
            Uri app = Uri.parse(BuildConfig.APP_URL);
            String origin = app.getScheme() + "://" + app.getEncodedAuthority();
            String path;
            String body;
            if ("test".equals(d.get("kind"))) {
                path = "/api/devices/" + d.get("did") + "/received";
                body = "{\"rid\":\"" + d.get("rid") + "\"}";
            } else if ("engine".equals(d.get("kind"))) {
                path = "/api/notifications/" + d.get("nid") + "/received";
                body = "{\"channel\":\"webpush\"}";
            } else {
                return;
            }
            String cookie = CookieManager.getInstance().getCookie(origin);
            if (cookie == null || cookie.isEmpty()) return;
            HttpURLConnection c = (HttpURLConnection) new URL(origin + path).openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(5000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Cookie", cookie);
            try (OutputStream o = c.getOutputStream()) {
                o.write(body.getBytes(StandardCharsets.UTF_8));
            }
            c.getResponseCode();
            c.disconnect();
        } catch (Throwable ignored) {
            // recibo é só diagnóstico: falhar aqui não muda nada para a pessoa
        }
    }
}
