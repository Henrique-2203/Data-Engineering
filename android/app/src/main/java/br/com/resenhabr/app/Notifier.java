package br.com.resenhabr.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;

import java.util.Map;

/**
 * Canais e exibição das notificações nativas (N4.2). Os canais são separados por prioridade, para a pessoa controlar cada um nas
 * configurações do Android; o canal "Call em andamento" (CallService) continua sendo só dele.
 */
final class Notifier {
    private Notifier() {}

    /** id fixo + tag estável (n:<id>, support:<id>, test:<id>): o mesmo aviso substitui o anterior em vez de duplicar */
    static final int NOTIF_ID = 7001;

    private static NotificationManager nm(Context c) {
        return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    /** Cria os canais (Android 8+). Idempotente: o Android não desfaz o que a pessoa já mudou em um canal existente. */
    static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager m = nm(c);
        if (m == null) return;
        create(m, PushLogic.CH_CRITICAL, "Alertas urgentes", "Problemas críticos e urgentes para a equipe.", NotificationManager.IMPORTANCE_HIGH);
        create(m, PushLogic.CH_PENDING, "Pendências", "Chamados, denúncias, apoios e testes de notificação.", NotificationManager.IMPORTANCE_DEFAULT);
        create(m, PushLogic.CH_INFO, "Informativos", "Novas contas, lista de espera e outras novidades.", NotificationManager.IMPORTANCE_LOW);
        create(m, PushLogic.CH_SUPPORT, "Respostas do suporte", "Quando a equipe responder o seu chamado.", NotificationManager.IMPORTANCE_DEFAULT);
    }

    private static void create(NotificationManager m, String id, String name, String desc, int importance) {
        NotificationChannel ch = new NotificationChannel(id, name, importance);
        ch.setDescription(desc);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        m.createNotificationChannel(ch);
    }

    /** O app pode mostrar notificações agora? (Android 13+: permissão em tempo de execução; todos: interruptor do sistema) */
    static boolean canPost(Context c) {
        NotificationManager m = nm(c);
        if (m == null || !m.areNotificationsEnabled()) return false;
        return Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /** Mostra o aviso (já validado por PushLogic.decide). Devolve se mostrou. */
    static boolean show(Context c, Map<String, String> d) {
        if (!canPost(c)) return false;
        ensureChannels(c);
        String key = PushLogic.dedupeKey(d);
        SharedPreferences p = c.getApplicationContext().getSharedPreferences("resenha_fcm", Context.MODE_PRIVATE);
        synchronized (Notifier.class) {
            // o provedor pode reentregar a MESMA mensagem: não mostra de novo
            String csv = p.getString("seen", "");
            if (PushLogic.seen(csv, key)) return false;
            p.edit().putString("seen", PushLogic.remember(csv, key, 50)).commit();
        }
        String tag = PushLogic.tagFor(d);
        String channel = PushLogic.channelFor(d);
        int prio = PushLogic.priority(d);
        // toque: abre o app no destino montado SÓ com o id validado (o app web espera o login e confere a permissão no servidor)
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(PushLogic.deepLink(BuildConfig.APP_URL, d)), c, MainActivity.class)
            .putExtra(MainActivity.EXTRA_FROM_PUSH, true)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, tag.hashCode(), open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        // na tela bloqueada aparece só um texto neutro (o genérico do catálogo aparece depois de desbloquear)
        Notification pub = builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_resenha)
            .setColor(c.getColor(R.color.verde))
            .setContentTitle(c.getString(R.string.app_name))
            .setContentText("Você tem uma nova notificação.")
            .build();
        Notification.Builder b = builder(c, channel)
            .setSmallIcon(R.drawable.ic_stat_resenha)
            .setColor(c.getColor(R.color.verde))
            .setContentTitle(d.get("title"))
            .setContentText(d.get("body"))
            .setStyle(new Notification.BigTextStyle().bigText(d.get("body")))
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(pub)
            .setContentIntent(pi);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(prio <= 1 ? Notification.PRIORITY_HIGH : prio >= 3 ? Notification.PRIORITY_LOW : Notification.PRIORITY_DEFAULT);
        try {
            // o aviso some sozinho quando o prazo vence (não fica um alerta velho na bandeja)
            long ttl = Long.parseLong(d.get("exp")) - System.currentTimeMillis();
            if (Build.VERSION.SDK_INT >= 26 && ttl > 0) b.setTimeoutAfter(ttl);
        } catch (Exception ignored) {
            // prazo inválido já teria sido descartado por PushLogic.decide
        }
        try {
            nm(c).notify(tag, NOTIF_ID, b.build());
            return true;
        } catch (SecurityException e) {
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private static Notification.Builder builder(Context c, String channel) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel) : new Notification.Builder(c);
    }

    /** Limpa SÓ os avisos do Resenha (nunca a notificação da call em andamento) e a lista de deduplicação. */
    static void clearOurs(Context c) {
        NotificationManager m = nm(c);
        if (m != null) {
            try {
                for (StatusBarNotification s : m.getActiveNotifications()) {
                    if (PushLogic.isOurTag(s.getTag())) m.cancel(s.getTag(), s.getId());
                }
            } catch (Exception ignored) {
                // sem acesso à lista: nada a limpar
            }
        }
        c.getApplicationContext().getSharedPreferences("resenha_fcm", Context.MODE_PRIVATE).edit().remove("seen").commit();
    }
}
