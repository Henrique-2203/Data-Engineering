// Chamadas abandonadas: a regra inteira com relógio simulado (sem servidor, sem banco).
// Uso: node --import tsx e2e/idle-call-unit.ts
import assert from 'node:assert/strict';
import { IdleCallGuard } from '../server/src/idleCall.ts';
import { SpeechActivity } from '../client/src/voice/speechActivity.ts';

const step = (m: string) => console.log(`✓ ${m}`);
const MIN = 60_000;
const LIMITS = { aloneMs: 30 * MIN, inactiveMs: 20 * MIN, warnMs: 2 * MIN, hiddenWarnMs: 10 * MIN, ackMs: 15_000, retryMs: 10 * MIN };

type S = { socketId: string; userId: string; channelId: string; muted: boolean; camera: boolean; screen: boolean };
/** uma sala simulada; `answer`: como o aparelho responde ao aviso (null = não responde) */
function room(mode: 'off' | 'observe' | 'on', answer: 'visible' | 'alerted' | 'none' | null = 'visible') {
  let now = 0;
  const states = new Map<string, S>();
  const log: { at: number; what: string; sid: string; id?: number }[] = [];
  const counts: Record<string, number> = {};
  const w = { busy: false, visible: true, answer };
  const guard: IdleCallGuard = new IdleCallGuard(
    {
      states: () => states.values() as never,
      busy: (s) => w.busy || s.camera || s.screen,
      visible: () => w.visible,
      warn: (sid, x) => {
        log.push({ at: now, what: 'aviso', sid, id: x.id });
        if (w.answer) guard.seen(sid, x.id, w.answer);
      },
      cancel: (sid, id) => log.push({ at: now, what: 'cancelado', sid, id }),
      remove: (sid) => {
        log.push({ at: now, what: 'saiu', sid });
        states.delete(sid);
        guard.sync();
      },
      count: (c) => (counts[c] = (counts[c] ?? 0) + 1),
    },
    LIMITS,
    () => now,
  );
  guard.setMode(mode);
  return {
    guard, log, counts, w, states,
    join(sid: string, userId = sid, channelId = 'v1', extra: Partial<S> = {}) {
      states.set(sid, { socketId: sid, userId, channelId, muted: true, camera: false, screen: false, ...extra });
      guard.sync();
    },
    leave(sid: string) {
      states.delete(sid);
      guard.sync();
    },
    run(ms: number, each?: (now: number) => void) {
      for (const end = now + ms; now < end; ) {
        now += 1000;
        each?.(now);
        if (now % 2000 === 0) guard.tick();
      }
    },
    minutes: (what: string) => log.filter((l) => l.what === what).map((l) => Math.round(l.at / 6000) / 10),
    last: () => log.at(-1)!,
  };
}

{
  const r = room('on');
  r.join('ana');
  r.run(29.9 * MIN);
  assert.equal(r.log.length, 0, 'antes de 30 min nada acontece');
  r.run(8 * 60 * MIN);
  assert.deepEqual(r.minutes('aviso'), [30]);
  assert.deepEqual(r.minutes('saiu'), [32.1]);
  assert.equal(r.states.size, 0);
  assert.deepEqual(r.counts, { warned: 1, removed: 1 });
  step('8 h sozinha, muda e parada: aviso aos 30 min e saída aos 32 min (antes ficaria as 8 h)');
}
{
  const r = room('off');
  r.join('ana');
  r.run(8 * 60 * MIN);
  assert.equal(r.log.length + Object.keys(r.counts).length, 0);
  step('desligada: 8 h sem aviso, sem saída e sem contar nada');
}
{
  const r = room('observe');
  r.join('ana');
  r.run(8 * 60 * MIN);
  assert.equal(r.log.length, 0, 'observando não manda nada para a pessoa');
  assert.equal(r.states.size, 1);
  assert.deepEqual(r.counts, { would_warn: 1, would_remove: 1 });
  r.guard.activity('ana');
  assert.equal(r.counts.would_remove_back, 1, 'conta que a saída teria sido um engano');
  r.w.visible = false;
  r.run(60 * MIN);
  assert.equal(r.counts.would_remove_hidden, 1);
  step('observação: conta 1 saída hipotética, não avisa nem tira ninguém');
}
{
  const r = room('on');
  r.join('ana');
  r.run(8 * 60 * MIN, (t) => t % (19 * MIN) === 0 && r.guard.activity('ana'));
  assert.equal(r.log.length, 0);
  step('sozinha, mas falando/mexendo a cada 19 min: 8 h sem aviso');
}
{
  const r = room('on');
  r.join('ana');
  r.run(25 * MIN);
  r.guard.activity('ana');
  r.run(19 * MIN);
  assert.equal(r.log.length, 0, 'sozinha há 44 min, mas parada há 19: ainda não');
  r.run(2 * MIN);
  assert.deepEqual(r.minutes('aviso'), [45]);
  step('precisa das duas coisas: 30 min sozinha E 20 min parada');
}
{
  const r = room('on');
  r.join('ana');
  r.join('bia');
  r.run(8 * 60 * MIN);
  assert.equal(r.log.length, 0);
  r.leave('bia');
  r.run(29 * MIN);
  assert.equal(r.log.length, 0, 'os 30 min só começam quando a outra pessoa sai');
  r.run(2 * MIN);
  assert.equal(r.last().what, 'aviso');
  step('duas pessoas mudas ficam 8 h sem aviso; ao ficar sozinha, a contagem começa do zero');
}
{
  const r = room('on');
  r.join('ana');
  r.run(31 * MIN);
  r.join('bia');
  assert.equal(r.last().what, 'cancelado');
  r.leave('bia');
  r.run(29 * MIN);
  assert.equal(r.log.length, 2, 'entrar e sair durante o aviso reinicia os 30 min');
  r.run(4 * MIN);
  assert.equal(r.last().what, 'saiu');
  // a chegada no exato segundo da retirada também vale: o servidor confere na hora
  const q = room('on');
  q.join('ana');
  q.run(32 * MIN);
  q.states.set('bia', { socketId: 'bia', userId: 'bia', channelId: 'v1', muted: true, camera: false, screen: false }); // sem avisar o relógio
  q.run(1 * MIN);
  assert.ok(!q.log.some((l) => l.what === 'saiu'));
  // outra call não faz companhia; o mesmo usuário em dois aparelhos continua sozinho
  const z = room('on');
  z.join('ana', 'ana');
  z.join('ana2', 'ana');
  z.join('caio', 'caio', 'v2');
  z.run(33 * MIN);
  assert.equal(z.states.size, 0);
  step('alguém entra durante o aviso: cancela; canais são isolados; dois aparelhos da mesma conta não contam como companhia');
}
{
  const r = room('on');
  r.join('ana');
  r.run(31 * MIN);
  const id = r.last().id!;
  assert.equal(r.guard.keep('ana', id + 5), false, 'aviso inventado não vale');
  assert.equal(r.guard.keep('bia', id), false, 'outra pessoa não responde pela ana');
  assert.equal(r.guard.keep('ana', id), true);
  r.run(10 * MIN);
  assert.equal(r.guard.keep('ana', id), true, 'confirmação perdida: repetir recebe o mesmo sim');
  assert.equal(r.counts.continued, 1, 'mas não conta de novo');
  r.run(19 * MIN);
  assert.equal(r.minutes('aviso').length, 1);
  r.run(2 * MIN);
  assert.equal(r.minutes('aviso').length, 2, 'depois do período inteiro, pergunta de novo');
  r.guard.activity('ana');
  assert.equal(r.last().what, 'cancelado');
  assert.equal(r.counts.continued, 1);
  assert.equal(r.counts.active, 1);
  assert.equal(r.guard.keep('ana', r.log.findLast((l) => l.what === 'aviso')!.id!), false, 'aviso já cancelado');
  // no fim do prazo: o clique que ainda está a caminho tem 5 s de folga; confirmado, a pessoa fica
  const f = room('on');
  f.join('ana');
  f.run(32 * MIN + 4000);
  assert.equal(f.guard.keep('ana', f.log[0].id!), true);
  f.run(29 * MIN);
  assert.equal(f.states.size, 1, 'quem foi confirmado não sai');
  // chegou depois da retirada: o servidor não diz que sim
  const l = room('on');
  l.join('ana');
  l.run(33 * MIN);
  assert.equal(l.guard.keep('ana', l.log[0].id!), false);
  step('confirmação repetida não reinicia nem conta duas vezes; clique no fim do prazo vale; atrasado demais não recebe "sim"');
  step('"Continuar" reinicia o período; falar ou mexer durante o aviso cancela');
}
{
  for (const extra of [{ camera: true }, { screen: true }]) {
    const r = room('on');
    r.join('ana', 'ana', 'v1', extra);
    r.run(8 * 60 * MIN);
    assert.equal(r.log.length, 0);
    Object.assign(r.states.get('ana')!, { camera: false, screen: false });
    r.run(19 * MIN);
    assert.equal(r.log.length, 0, 'ao desligar ainda há 20 min');
    r.run(4 * MIN);
    assert.equal(r.last().what, 'saiu');
  }
  const r = room('on');
  r.join('ana');
  r.run(31 * MIN);
  r.w.busy = true; // ligou a câmera, começou um jogo ou uma música em grupo durante o aviso
  r.run(3 * MIN);
  assert.equal(r.last().what, 'cancelado');
  step('câmera, transmissão, jogo ou "assistir juntos" suspendem a contagem e cancelam o aviso');
}
{
  const r = room('on', 'alerted');
  r.join('ana');
  r.run(39 * MIN);
  assert.equal(r.states.size, 1, 'em segundo plano o prazo é de 10 min');
  assert.equal(r.guard.seen('ana', r.log[0].id!, 'visible'), 2 * MIN, 'voltou para a janela: 2 min inteiros na tela');
  r.guard.seen('ana', r.log[0].id!, 'visible');
  r.run(90_000);
  assert.ok(r.guard.seen('ana', r.log[0].id!, 'visible')! <= 31_000, 'mas o prazo não estica de novo');
  r.run(1 * MIN);
  assert.equal(r.states.size, 0);
  step('em segundo plano (som ou notificação): 10 min, e 2 min inteiros ao voltar');
}
{
  for (const answer of [null, 'none'] as const) {
    const r = room('on', answer);
    r.join('ana');
    r.run(8 * 60 * MIN);
    assert.equal(r.states.size, 1);
    assert.equal(r.counts.removed, undefined);
    assert.ok(r.counts.unseen > 10);
  }
  step('aparelho congelado, app antigo ou aviso que ninguém perceberia: nunca tira');
}
{
  const r = room('on');
  r.join('ana');
  r.run(31 * MIN);
  r.leave('ana'); // conexão caiu com o aviso aberto
  r.join('ana-nova', 'ana'); // e voltou
  r.run(29 * MIN);
  assert.equal(r.minutes('aviso').length, 1);
  assert.equal(r.states.size, 1);
  step('reconexão, troca de aparelho ou reinício do servidor: começa do zero, sem punição');
}
{
  const r = room('on');
  r.join('ana');
  r.run(31 * MIN);
  r.guard.setMode('off');
  assert.equal(r.last().what, 'cancelado');
  r.run(60 * MIN);
  assert.equal(r.states.size, 1);
  r.guard.setMode('on');
  r.run(29 * MIN);
  assert.equal(r.minutes('aviso').length, 1, 'ligar de novo não usa tempo antigo');
  step('desligar cancela na hora; ligar começa a contar do zero');
}
{
  // detector de fala: medições a cada 50 ms (e a cada 1 s em segundo plano)
  const feed = (pattern: (t: number) => boolean, ms: number, every = 50) => {
    const d = new SpeechActivity();
    let n = 0;
    for (let t = 0; t < ms; t += every) if (d.feed(pattern(t), t, -30)) n++;
    return n;
  };
  assert.equal(feed(() => false, 60_000), 0, 'silêncio');
  assert.equal(feed((t) => t % 20_000 < 450, 120_000), 0, 'estalo ou clique isolado');
  assert.ok(feed((t) => t % 2500 < 1500, 10_000) > 0, 'frases');
  assert.ok(feed((t) => t % 6000 < 3000, 20_000, 1000) > 0, 'frases, com a janela em segundo plano');
  // som sem nenhuma pausa, contado depois dos primeiros 30 s
  const late = (db: (t: number) => number) => {
    const d = new SpeechActivity();
    let k = 0;
    for (let t = 0; t < 600_000; t += 50) if (d.feed(true, t, db(t)) && t > 31_000) k++;
    return k;
  };
  assert.equal(late((t) => -42 + 3 * Math.sin(t / 90)), 0, 'ventilador ligado');
  assert.ok(late((t) => (t % 1500 < 900 ? -22 : -42)) > 0, 'fala por cima do ventilador');
  step('fala conta; silêncio, estalos e barulho constante não; fala por cima do barulho conta');
}
console.log('\nCHAMADAS ABANDONADAS (REGRA): TUDO CERTO');
