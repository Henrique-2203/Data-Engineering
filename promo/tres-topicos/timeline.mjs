// Vídeo "3 coisas que o Resenha faz" (9:16, ~58 s, 120 BPM): mesma montagem do Reels 2 narrado,
// agora com 3 tópicos na barra de progresso: 1 Grátis · 2 Assistir juntos · 3 Sua senha.
// A narração (ElevenLabs, um arquivo só) foi alinhada palavra por palavra (promo/narracao-json.py).
// As telas são capturas reais do app (promo/tres-topicos/capture.mjs), com dados de mentira.
import NARRACAO from './narracao.json' with { type: 'json' };

export const BPM = 120;
export const BEAT = 60 / BPM;
export const DURATION = 58.4;
/** o logo final entra aqui ("Grátis, sem anúncio! O link tá na bio." por cima) */
export const END = 54.2;
export const NARR_LEN = 57.6;

const ALL = [0, 0, 1, 1];
const sh = (t0, t1, img, from, to, ph = 760, extra = {}) => ({ t0, t1, img, from, to, ph, ...extra });

export const SHOTS = [
  // gancho: "Três coisas que o Resenha faz... e você talvez não saiba."
  sh(0, 2.2, 'call', ALL, [0.1, 0.05, 0.8, 0.9], 900),
  sh(2.2, 4.24, 'chat', ALL, [0.15, 0.1, 0.75, 0.85], 900),
  // 1 · Grátis
  sh(4.24, 6.96, 'site', [0.05, 0.1, 0.9, 0.8], [0.08, 0.2, 0.84, 0.7], 760),
  sh(6.96, 8.4, 'chat', ALL, [0.2, 0.1, 0.7, 0.8], 760),
  sh(8.4, 9.3, 'call', ALL, [0.1, 0.05, 0.8, 0.9], 760),
  sh(9.3, 10.2, 'transmissao', ALL, [0.1, 0.05, 0.8, 0.9], 760),
  sh(10.2, 11.28, 'explorar', ALL, [0.1, 0.05, 0.8, 0.9], 760),
  sh(11.28, 14.48, 'site', [0.08, 0.2, 0.84, 0.7], [0.05, 0.1, 0.9, 0.8], 760),
  sh(14.48, 17.68, 'apoio', ALL, [0.2, 0.1, 0.6, 0.85], 900),
  // 2 · Assistir juntos
  sh(17.68, 19.76, 'call', ALL, [0.1, 0.05, 0.8, 0.9], 800),
  sh(19.76, 23.76, 'juntos-link', ALL, [0.2, 0.1, 0.6, 0.8], 800),
  sh(23.76, 26.8, 'juntos-tela', ALL, [0.08, 0.05, 0.84, 0.9], 800),
  sh(26.8, 32.24, 'juntos-outro', ALL, [0.08, 0.05, 0.84, 0.9], 800),
  sh(32.24, 34.96, 'juntos-fila', ALL, [0.1, 0.05, 0.8, 0.9], 800),
  // 3 · Sua senha
  sh(34.96, 36.96, 'senha-0', ALL, [0.25, 0.1, 0.5, 0.85], 900),
  sh(36.96, 40.4, 'senha-0', [0.25, 0.1, 0.5, 0.85], [0.28, 0.3, 0.44, 0.55], 900),
  sh(40.4, 43.76, 'senha-vazada', [0.25, 0.1, 0.5, 0.85], [0.28, 0.35, 0.44, 0.5], 900),
  sh(43.76, 49.04, 'diagrama', ALL, ALL, 1000),
  sh(49.04, 51.9, 'senha-vazada', [0.28, 0.35, 0.44, 0.5], [0.25, 0.1, 0.5, 0.85], 900),
  sh(51.9, END, 'diagrama', ALL, ALL, 1000),
];

export const NARRATION = [{ at: 0, from: 0, to: NARR_LEN }];

const CHUNKS = [
  [[3, '*Três coisas*'], [3, 'que o Resenha faz…'], [5, 'e você talvez *não saiba* 🤔']],
  [[2, '*Primeiro:*'], [4, 'usar o Resenha é *grátis* 🎁']],
  [[3, '*Chat*, voz,'], [3, '*vídeo*, transmissão'], [3, 'de tela e *servidores públicos*']],
  [[3, 'Sem *anúncio* 🚫'], [4, 'e sem plano *pago*'], [3, 'pra liberar as *funções*']],
  [[4, 'Quem quiser *apoiar*'], [5, 'pode fazer por *Pix*, sem *obrigação* 💚']],
  [[3, '*Segundo:* assistir *juntos!* 🍿']],
  [[3, 'Você cola o *link*…'], [4, 'e todo mundo começa'], [4, 'no *mesmo momento* ▶️']],
  [[3, '*Ninguém* precisa'], [4, 'ficar dando *play* de novo']],
  [[5, 'Quem já passou *dez minutos*'], [4, 'tentando sincronizar um *vídeo*'], [4, 'com os amigos sabe'], [4, 'como isso *faz falta* 😅']],
  [[4, 'Dá pra montar uma *fila*'], [5, 'e ouvir *música* também 🎶']],
  [[4, '*Terceiro:* a sua *senha* 🔐']],
  [[6, 'Quando você cria ou *entra na conta*'], [4, 'o Resenha *confere*'], [4, 'se a senha já apareceu'], [3, 'em *vazamentos* 🚨'], [4, 'conhecidos de outros sites']],
  [[3, 'Sua senha'], [3, 'não sai do *servidor* 🔒']],
  [[4, 'ele consulta só um *pedaço*'], [3, 'de um *código*'], [4, 'numa lista *pública* 📋']],
  [[4, 'Se ela já *vazou*'], [3, 'a gente *avisa* ⚠️'], [3, 'e pede *outra*']],
  [[3, 'E troca *também*'], [4, 'onde você já *usou* 🔁']],
  [[3, '*Grátis*, sem *anúncio!* 🎉']],
  [[2, 'O *link*'], [3, 'tá na *bio* 👆']],
];
// os blocos têm que somar as palavras da fala (a conta abaixo confere)
export const CAPTIONS = [];
CHUNKS.forEach((chunks, li) => {
  const words = NARRACAO[li].words;
  let k = 0;
  chunks.forEach(([n, text], ci) => {
    const ws = words.slice(k, k + n);
    if (ws.length !== n) throw new Error(`legenda fora do roteiro (fala ${li + 1}): ${text}`);
    k += n;
    const nextStart = ci + 1 < chunks.length ? words[k][1] : null;
    CAPTIONS.push({ t: ws[0][1] - 0.04, end: nextStart ?? ws[n - 1][2] + 0.35, text, times: ws.map((w) => w[1] - 0.04) });
  });
  if (k !== words.length) throw new Error(`faltam palavras na legenda da fala ${li + 1} (${k}/${words.length})`);
});
CAPTIONS.sort((a, b) => a.t - b.t);
CAPTIONS.forEach((c, i) => {
  c.t = Math.max(0.05, c.t);
  c.times = c.times.map((x) => Math.max(c.t, x));
  if (CAPTIONS[i + 1]) c.end = Math.min(c.end, CAPTIONS[i + 1].t);
});
/** quadro de capa: o aviso da senha vazada */
export const COVER = 42.5;

export const PARTS = [
  { t0: 4.24, t1: 17.68, label: 'Grátis' },
  { t0: 17.68, t1: 34.96, label: 'Assistir juntos' },
  { t0: 34.96, t1: 53.98, label: 'Sua senha' },
];
export const PARTS_SHOW = [4.1, 54.0];
/** momentos do diagrama da senha */
export const DIAG = { a: 43.76, b: 45.76, c: 47.2, d: 51.9 };
export const DUCK = [{ t0: 0, t1: NARR_LEN, level: 0.3 }];
/** arranjo da trilha: o "drop" abre cada tópico */
export const MUSIC = { build: [16.7, 17.68], drop: [17.68, 25], impacts: [[4.24, 0.6], [17.68, 1.0], [34.96, 1.0]] };

export const CUTS = [...new Set(SHOTS.map((s) => s.t0).filter((t) => t > 0)), END];
export const TICKS = [];
export const CLICKS = [19.9, 21.5]; // cliques no "assistir juntos"
