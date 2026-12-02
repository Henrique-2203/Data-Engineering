package br.com.resenhabr.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

/** Regras das notificações nativas (sem aparelho): associação entre contas, validade, canais, deep links, permissão e deduplicação. */
public class PushLogicTest {
    private static final String BIND = "associacao-atual-0001";
    private static final long NOW = 1_800_000_000_000L;

    private static Map<String, String> msg(String kind) {
        Map<String, String> d = new HashMap<>();
        d.put("v", "1");
        d.put("kind", kind);
        d.put("title", "Novo chamado de suporte");
        d.put("body", "Um chamado aguarda a equipe.");
        d.put("prio", "2");
        d.put("bind", BIND);
        d.put("exp", String.valueOf(NOW + 60_000));
        if (kind.equals("engine")) {
            d.put("nid", "n-123");
            d.put("tag", "n:n-123");
        }
        if (kind.equals("support")) d.put("sid", "chamado-9");
        if (kind.equals("test")) {
            d.put("did", "dev-1");
            d.put("rid", "recibo-1");
        }
        return d;
    }

    @Test
    public void mostraSoComAAssociacaoAtual() {
        assertEquals(PushLogic.Decision.SHOW, PushLogic.decide(msg("engine"), BIND, NOW, false));
        // depois de sair / sessão expirada / revogação: não há associação guardada
        assertEquals(PushLogic.Decision.DROP_NO_BINDING, PushLogic.decide(msg("engine"), null, NOW, false));
        assertEquals(PushLogic.Decision.DROP_NO_BINDING, PushLogic.decide(msg("engine"), "", NOW, false));
        // troca de conta: mensagem ATRASADA da conta anterior (associação antiga) é descartada
        assertEquals(PushLogic.Decision.DROP_WRONG_BINDING, PushLogic.decide(msg("engine"), "associacao-da-bia-0002", NOW, false));
        Map<String, String> semBind = msg("engine");
        semBind.remove("bind");
        assertEquals(PushLogic.Decision.DROP_INVALID, PushLogic.decide(semBind, BIND, NOW, false));
    }

    @Test
    public void descartaVencidaEInvalida() {
        Map<String, String> d = msg("engine");
        d.put("exp", String.valueOf(NOW - 1));
        assertEquals(PushLogic.Decision.DROP_EXPIRED, PushLogic.decide(d, BIND, NOW, false));
        Map<String, String> url = msg("engine");
        url.put("nid", "https://site-malicioso.example/x");
        assertEquals(PushLogic.Decision.DROP_INVALID, PushLogic.decide(url, BIND, NOW, false));
        Map<String, String> v2 = msg("engine");
        v2.put("v", "2");
        assertEquals(PushLogic.Decision.DROP_INVALID, PushLogic.decide(v2, BIND, NOW, false));
        Map<String, String> estranho = msg("engine");
        estranho.put("kind", "url");
        assertEquals(PushLogic.Decision.DROP_INVALID, PushLogic.decide(estranho, BIND, NOW, false));
        assertEquals(PushLogic.Decision.DROP_INVALID, PushLogic.decide(null, BIND, NOW, false));
    }

    @Test
    public void primeiroPlanoSoPoupaP3P4() {
        Map<String, String> p3 = msg("engine");
        p3.put("prio", "3");
        assertEquals(PushLogic.Decision.DROP_FOREGROUND, PushLogic.decide(p3, BIND, NOW, true));
        assertEquals(PushLogic.Decision.SHOW, PushLogic.decide(p3, BIND, NOW, false));
        Map<String, String> p1 = msg("engine");
        p1.put("prio", "1");
        assertEquals(PushLogic.Decision.SHOW, PushLogic.decide(p1, BIND, NOW, true));
        assertEquals(PushLogic.Decision.SHOW, PushLogic.decide(msg("engine"), BIND, NOW, true));
    }

    @Test
    public void canaisPorPrioridade() {
        Map<String, String> d = msg("engine");
        d.put("prio", "0");
        assertEquals(PushLogic.CH_CRITICAL, PushLogic.channelFor(d));
        d.put("prio", "1");
        assertEquals(PushLogic.CH_CRITICAL, PushLogic.channelFor(d));
        d.put("prio", "2");
        assertEquals(PushLogic.CH_PENDING, PushLogic.channelFor(d));
        d.put("prio", "4");
        assertEquals(PushLogic.CH_INFO, PushLogic.channelFor(d));
        d.put("prio", "lixo");
        assertEquals(PushLogic.CH_PENDING, PushLogic.channelFor(d));
        assertEquals(PushLogic.CH_SUPPORT, PushLogic.channelFor(msg("support")));
        assertEquals(PushLogic.CH_PENDING, PushLogic.channelFor(msg("test")));
    }

    @Test
    public void deepLinkSoComIdValidado() {
        String app = "https://resenhabr.com.br/app";
        assertEquals(app + "?n=n-123", PushLogic.deepLink(app, msg("engine")));
        assertEquals(app + "?suporte=chamado-9", PushLogic.deepLink(app, msg("support")));
        assertEquals(app, PushLogic.deepLink(app, msg("test")));
        Map<String, String> mal = msg("engine");
        mal.put("nid", "../../x?y=1");
        assertEquals(app, PushLogic.deepLink(app, mal));
    }

    @Test
    public void tagsEstaveisEDeduplicacao() {
        assertEquals("n:n-123", PushLogic.tagFor(msg("engine")));
        assertEquals("support:chamado-9", PushLogic.tagFor(msg("support")));
        Map<String, String> estranha = msg("engine");
        estranha.put("tag", "call2");
        assertEquals("n:n-123", PushLogic.tagFor(estranha));
        assertTrue(PushLogic.isOurTag("n:x"));
        assertFalse(PushLogic.isOurTag(null));
        assertFalse(PushLogic.isOurTag("call2"));
        String csv = PushLogic.remember("", "n:a", 3);
        csv = PushLogic.remember(csv, "n:b", 3);
        assertTrue(PushLogic.seen(csv, "n:a"));
        csv = PushLogic.remember(csv, "n:c", 3);
        csv = PushLogic.remember(csv, "n:d", 3);
        assertFalse(PushLogic.seen(csv, "n:a"));
        assertTrue(PushLogic.seen(csv, "n:d"));
        assertEquals("n:n-123", PushLogic.dedupeKey(msg("engine")));
        assertEquals("t:recibo-1", PushLogic.dedupeKey(msg("test")));
    }

    @Test
    public void permissaoAndroid13() {
        assertEquals("default", PushLogic.permissionState(33, false, false, false));
        assertEquals("denied", PushLogic.permissionState(33, false, false, true));
        assertEquals("granted", PushLogic.permissionState(34, true, true, true));
        assertEquals("denied", PushLogic.permissionState(34, true, false, true));
        assertEquals("granted", PushLogic.permissionState(30, false, true, false));
        assertEquals("denied", PushLogic.permissionState(26, false, false, false));
    }
}
