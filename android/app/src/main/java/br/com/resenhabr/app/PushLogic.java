package br.com.resenhabr.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Regras das notificações nativas (FCM, N4.2) em Java PURO (sem Android), para serem testadas fora do aparelho.
 * Segurança entre contas: um aviso só aparece se trouxer a ASSOCIAÇÃO atual desta instalação (bind). Depois de sair, trocar de conta,
 * revogar ou a sessão expirar, a associação guardada some (ou muda) e qualquer aviso atrasado da conta anterior é descartado.
 * Nada aqui aceita URL vinda da mensagem: o destino é montado só com ids no formato fechado.
 */
final class PushLogic {
    private PushLogic() {}

    static final String CH_CRITICAL = "alertas";
    static final String CH_PENDING = "pendencias";
    static final String CH_INFO = "informativos";
    static final String CH_SUPPORT = "suporte";

    private static final Pattern ID = Pattern.compile("^[\\w-]{1,64}$");
    private static final Pattern BIND = Pattern.compile("^[\\w-]{16,64}$");
    private static final Pattern TAG = Pattern.compile("^[\\w:.-]{1,80}$");

    enum Decision { SHOW, DROP_INVALID, DROP_NO_BINDING, DROP_WRONG_BINDING, DROP_EXPIRED, DROP_FOREGROUND }

    static boolean validId(String s) {
        return s != null && ID.matcher(s).matches();
    }

    static boolean validBinding(String s) {
        return s != null && BIND.matcher(s).matches();
    }

    static int priority(Map<String, String> d) {
        try {
            int p = Integer.parseInt(d.get("prio"));
            return p < 0 || p > 4 ? 2 : p;
        } catch (Exception e) {
            return 2;
        }
    }

    /**
     * Mostrar ou descartar? Na ordem: formato, associação (ausente = não há conta ligada aqui; diferente = outra conta/sessão),
     * prazo vencido e, por fim, app em primeiro plano só poupa P3/P4 (o próprio app já mostrou); P0–P2 nunca são suprimidos.
     */
    static Decision decide(Map<String, String> d, String currentBinding, long nowMs, boolean foreground) {
        if (d == null || !"1".equals(d.get("v"))) return Decision.DROP_INVALID;
        String kind = d.get("kind");
        if (!"engine".equals(kind) && !"test".equals(kind) && !"support".equals(kind)) return Decision.DROP_INVALID;
        if ("engine".equals(kind) && !validId(d.get("nid"))) return Decision.DROP_INVALID;
        if ("support".equals(kind) && !validId(d.get("sid"))) return Decision.DROP_INVALID;
        if ("test".equals(kind) && (!validId(d.get("did")) || !validId(d.get("rid")))) return Decision.DROP_INVALID;
        String title = d.get("title");
        String body = d.get("body");
        if (title == null || title.isEmpty() || body == null) return Decision.DROP_INVALID;
        if (!validBinding(d.get("bind"))) return Decision.DROP_INVALID;
        if (currentBinding == null || currentBinding.isEmpty()) return Decision.DROP_NO_BINDING;
        if (!constantTimeEquals(currentBinding, d.get("bind"))) return Decision.DROP_WRONG_BINDING;
        try {
            long exp = Long.parseLong(d.get("exp"));
            if (exp <= nowMs) return Decision.DROP_EXPIRED;
        } catch (Exception e) {
            return Decision.DROP_INVALID;
        }
        if (foreground && "engine".equals(kind) && priority(d) >= 3) return Decision.DROP_FOREGROUND;
        return Decision.SHOW;
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a.length() != b.length()) return false;
        int r = 0;
        for (int i = 0; i < a.length(); i++) r |= a.charAt(i) ^ b.charAt(i);
        return r == 0;
    }

    /** Canal Android por prioridade/tipo (o "Call em andamento" é outro canal e nunca é usado aqui). */
    static String channelFor(Map<String, String> d) {
        if ("support".equals(d.get("kind"))) return CH_SUPPORT;
        if ("test".equals(d.get("kind"))) return CH_PENDING;
        int p = priority(d);
        if (p <= 1) return CH_CRITICAL;
        if (p == 2) return CH_PENDING;
        return CH_INFO;
    }

    /** Tag estável (n:<id>, support:<id>, test:<id>): o mesmo aviso que chega duas vezes SUBSTITUI o anterior em vez de duplicar. */
    static String tagFor(Map<String, String> d) {
        String t = d.get("tag");
        if (t != null && TAG.matcher(t).matches() && (t.startsWith("n:") || t.startsWith("support:") || t.startsWith("test:"))) return t;
        if (validId(d.get("nid"))) return "n:" + d.get("nid");
        if (validId(d.get("sid"))) return "support:" + d.get("sid");
        return "test:" + d.get("did");
    }

    /** Chave de deduplicação de UMA entrega (o provedor pode reentregar a mesma): id da notificação, recibo do teste ou chamado + prazo. */
    static String dedupeKey(Map<String, String> d) {
        String k = d.get("kind");
        if ("engine".equals(k)) return "n:" + d.get("nid");
        if ("test".equals(k)) return "t:" + d.get("rid");
        return "s:" + d.get("sid") + ":" + d.get("exp");
    }

    static boolean isOurTag(String tag) {
        return tag != null && (tag.startsWith("n:") || tag.startsWith("support:") || tag.startsWith("test:"));
    }

    /**
     * Destino do toque: o endereço do app com SÓ o id validado (?n= ou ?suporte=). O app web espera o login, valida o id, confere a
     * permissão no servidor e só então busca os detalhes. Nunca usa URL vinda da mensagem.
     */
    static String deepLink(String appUrl, Map<String, String> d) {
        String base = appUrl == null ? "" : appUrl;
        if ("engine".equals(d.get("kind")) && validId(d.get("nid"))) return base + "?n=" + d.get("nid");
        if ("support".equals(d.get("kind")) && validId(d.get("sid"))) return base + "?suporte=" + d.get("sid");
        return base;
    }

    /**
     * Estado da permissão para "Seus dispositivos". Android 13+ (API 33): permissão em tempo de execução; antes disso o que vale é o
     * interruptor do sistema. "default" = ainda não perguntado.
     */
    static String permissionState(int sdk, boolean runtimeGranted, boolean systemEnabled, boolean askedBefore) {
        if (sdk >= 33) {
            if (runtimeGranted && systemEnabled) return "granted";
            if (runtimeGranted) return "denied"; // concedida mas desligada nas configurações
            return askedBefore ? "denied" : "default";
        }
        return systemEnabled ? "granted" : "denied";
    }

    /** Lista curta dos últimos avisos mostrados (deduplicação entre reentregas do provedor). Formato: ids separados por vírgula. */
    static boolean seen(String csv, String tag) {
        if (csv == null || csv.isEmpty()) return false;
        return Arrays.asList(csv.split(",")).contains(tag);
    }

    static String remember(String csv, String tag, int max) {
        List<String> l = new ArrayList<>();
        if (csv != null && !csv.isEmpty()) l.addAll(Arrays.asList(csv.split(",")));
        l.remove(tag);
        l.add(tag);
        while (l.size() > max) l.remove(0);
        return String.join(",", l);
    }
}
