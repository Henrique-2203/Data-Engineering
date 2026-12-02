package br.com.resenhabr.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.google.firebase.FirebaseApp;

/**
 * Estado LOCAL do FCM neste aparelho (N4.2), em preferências privadas do app:
 *  - bind: a associação atual (instalação x conta x sessão) que o servidor devolveu. Sem ela, nenhum aviso é mostrado;
 *  - epoch: muda a cada saída/troca de conta/revogação; uma resposta de registro que começou ANTES disso é recusada (não restaura nada);
 *  - seq: contador crescente enviado ao servidor em cada registro (o servidor ignora registros atrasados).
 * O token do FCM NÃO é guardado aqui (quem o guarda é o próprio Firebase) e nunca vai para log.
 */
final class FcmState {
    private FcmState() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences("resenha_fcm", Context.MODE_PRIVATE);
    }

    /** o Firebase está configurado neste APK (google-services.json no build) e inicializou? Sem isso o app segue sem FCM. */
    static boolean available(Context c) {
        if (!BuildConfig.FCM_CONFIGURED) return false;
        try {
            return !FirebaseApp.getApps(c.getApplicationContext()).isEmpty();
        } catch (Throwable t) {
            return false;
        }
    }

    static synchronized String binding(Context c) {
        return prefs(c).getString("bind", null);
    }

    static synchronized int epoch(Context c) {
        return prefs(c).getInt("epoch", 0);
    }

    static synchronized long nextSeq(Context c) {
        long s = prefs(c).getLong("seq", 0) + 1;
        prefs(c).edit().putLong("seq", s).commit();
        return s;
    }

    /** Guarda a associação SÓ se nada mudou desde que o registro começou (mesma época). */
    static synchronized boolean setBinding(Context c, String binding, int epoch) {
        if (epoch != epoch(c) || !PushLogic.validBinding(binding)) return false;
        prefs(c).edit().putString("bind", binding).commit();
        return true;
    }

    /** Saiu, trocou de conta, foi revogado ou a sessão expirou: esquece a associação, muda a época e limpa os avisos do Resenha. */
    static synchronized void clear(Context c) {
        prefs(c).edit().remove("bind").putInt("epoch", epoch(c) + 1).commit();
        Notifier.clearOurs(c);
    }
}
