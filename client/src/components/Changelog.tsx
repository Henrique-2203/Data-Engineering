import { useEffect } from 'react';
import { Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { closeModal, useApp, type ChangelogEntry } from '../store/app';
import { useVoice } from '../store/voice';

/**
 * Novidades do Resenha, em linguagem simples, para quem usa. Regra: só o que muda no uso.
 * Melhorias de segurança aparecem só como "ficou mais seguro", sem detalhes técnicos (não ensinamos
 * a ninguém onde estavam os pontos fracos). A mais nova fica em cima; o id é a data (AAAA-MM-DD, com uma letra no fim se sair mais de uma no mesmo dia).
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    id: '2026-12-14',
    title: 'Presença e chamadas no Resenha',
    items: [
      ['🔊', 'Em Online agora, quem está online e em chamada de voz aparece com um único ícone verde. Você só vê a call se tiver acesso à sala em um servidor que vocês têm em comum.', 'Um só ícone de call.'],
      ['👤', 'Toque ou clique no seu avatar para escolher Online, Ocupado, Ausente ou Indisponível. O status é sincronizado entre seus dispositivos.', 'Seu status no avatar.'],
      ['📱', 'No layout Novo, a barra inferior tem cinco itens em uma linha. Para falar com a equipe, abra Você → Suporte.', 'Menu do celular.'],
    ],
  },
  {
    id: '2026-12-07',
    title: 'Novo layout da call',
    items: [
      ['🎙️', 'Microfone, áudio, câmera e sair ficam à mão. Abra Recursos da call para transmitir a tela, usar o Soundboard ou assistir junto.'],
      ['🖥️', 'A transmissão tem uma área própria. No computador, arraste a borda ou o canto do vídeo para ajustar o tamanho. O chat lateral também pode ser redimensionado.'],
      ['🔴', 'No Assistir juntos, as lives identificadas ganham o selo AO VIVO. Use Ir para o ao vivo para voltar ao ponto mais recente só no seu player.'],
      ['💬', 'O chat mostra o limite de caracteres e tem botões para baixar fotos e vídeos. Os novos banners usam a proporção 16:9.'],
    ],
  },
  {
    id: '2026-11-26',
    title: 'Bloquear pessoas',
    items: [
      ['🚫', 'Agora você pode bloquear alguém: no perfil da pessoa ou no menu dela na call. Ela não consegue te mandar mensagem privada, pedido de amizade nem te ligar, e não é avisada de que foi bloqueada. Quem você bloqueou fica em Configurações → Bloqueados.'],
      ['⚠️', 'Se uma pessoa bloqueada estiver numa call, você recebe um aviso com o @ dela antes de entrar (mesmo que ela troque de nome e de foto) e escolhe se quer entrar mesmo assim.'],
    ],
  },
  {
    id: '2026-11-25',
    title: 'Câmera do celular e layout novo',
    items: [
      ['📱', 'Câmera do celular: numa call, no computador, clique em Câmera → "Câmera do celular" e leia o QR Code com o celular. Ele vira a sua câmera, sem instalar nada. Dá para virar entre frontal e traseira.'],
      ['🗂️', 'Layout novo (opcional): abas no topo para fixar servidores, canais e conversas, ver duas conversas lado a lado e, no celular, uma barra de baixo com Início, Servidores, Mensagens, Avisos e Você. Para testar: Configurações → Aparência → Layout. O layout de sempre continua sendo o padrão.'],
      ['💬', 'Ficou com dúvida ou achou algum problema? Conta pra gente no #sugestões do servidor oficial.'],
    ],
  },
  {
    id: '2026-11-19',
    title: 'Mais sugestões de vocês',
    items: [
      ['🖱️', 'Botão direito numa pessoa da call (no quadro dela ou no nome, na lista do canal de voz): ver perfil, mandar mensagem, mudar o volume dela e silenciar só para você. Quem modera também move, silencia, ensurdece e tira da call por ali.'],
      ['⬇️', 'Rolou a conversa para cima? Aparece uma seta para voltar ao fim, mostrando quantas mensagens novas chegaram.'],
      ['#️⃣', 'Marque canais no chat: digite # e escolha o canal. Na mensagem ele vira um link que abre o canal.'],
      ['📞', 'Dá para ligar para quem está offline: o celular da pessoa recebe "fulano está te ligando" e, se ela abrir o Resenha a tempo, atende na hora.'],
      ['⛶', 'Botão de expandir a call (ao lado do chat da call): só os quadros, na tela toda. Esc volta.'],
      ['📐', 'Ao enviar foto e banners, aparece o tamanho ideal da imagem.'],
      ['💡', 'Todas vieram do #sugestões do servidor oficial. Valeu pelas ideias!'],
    ],
  },
  {
    id: '2026-11-18',
    title: 'Mensagens com formatação e chat melhor no celular',
    items: [
      ['✍️', 'Formate as mensagens: **negrito**, *itálico*, __sublinhado__, ~~riscado~~, # título, - lista, > citação, `código` e ||spoiler||. Não sabe os símbolos? Toque em "Formatar texto" (o T ao lado do emoji, ou no + pelo celular).'],
      ['➕', 'No celular, o + abre as opções: foto, vídeo ou arquivo, enquete, figurinha e formatar. O botão de enviar ficou maior.'],
      ['👆', 'No celular, segure a mensagem para responder, reagir, copiar, editar ou excluir. Editar ficou maior, com Cancelar e Salvar.'],
      ['🔊', 'O servidor da sua call ganha um ícone de som na coluna da esquerda.'],
      ['👉', 'No celular, arraste a tela para o lado: para a direita abre os servidores e canais, para a esquerda mostra quem está no canal.'],
      ['🏠', 'O Início mostra quem está online e um resumo do que está rolando: calls com gente, menções, mensagens novas, amigos jogando e pedidos de amizade.'],
    ],
  },
  {
    id: '2026-11-17b',
    title: 'App do Resenha para Android',
    items: [
      ['📱', 'Saiu o app para Android! Com ele, a call continua com a tela bloqueada, jogando ou em outro app, e a notificação da call tem os botões de silenciar, desativar o áudio e desligar.'],
      ['⬇️', 'Para baixar: no celular, abra resenhabr.com.br/android e toque em "Baixar app". As próximas versões chegam pelo próprio app, sem perder o login.'],
    ],
  },
  {
    id: '2026-11-17',
    title: 'Anéis de Fundador',
    items: [
      ['💍', 'Quem apoia o Resenha até 17/12 ganha, junto com o selo de Apoiador Fundador, 3 anéis para a foto: Raiz, Aurora e Selo. O anel aparece no chat, na lista de membros, no perfil e na call. Quem já apoiou escolhe o seu no botão de coração, na coluna da esquerda.'],
      ['🔒', 'Os anéis de Fundador nunca vão ser vendidos: depois de 17/12, ninguém mais consegue. E tudo que é grátis continua grátis.'],
    ],
  },
  {
    id: '2026-11-16',
    title: 'Mensagens não lidas e app no celular',
    items: [
      ['🔢', 'Cada canal mostra quantas mensagens novas chegaram desde a última vez que você abriu, e o número continua lá mesmo se você fechar o app.'],
      ['📱', 'Resenha no celular: na página inicial, toque em "Instalar no celular". Fica com ícone na tela inicial, abre em tela cheia e está sempre atualizado.'],
    ],
  },
  {
    id: '2026-11-14',
    title: 'Voz mais clara na call',
    items: [
      ['🎙️', 'A supressão de ruído Forte deixava a voz um pouco abafada. Agora os agudos da sua voz voltam (o "s", o "t" e o "f" ficam nítidos) e o teclado continua de fora.'],
    ],
  },
  {
    id: '2026-11-13',
    title: 'Explorar servidores e boas-vindas',
    items: [
      ['🧭', 'Explorar em tela cheia: servidores públicos da comunidade por categoria, com busca. É a bússola na coluna da esquerda.'],
      ['👋', 'Boas-vindas: o dono do servidor escreve uma explicação que aparece para quem chega e escolhe um canal para avisar "fulano chegou", com botão de dar oi. Configurações do servidor → Boas-vindas.'],
    ],
  },
  {
    id: '2026-11-11c',
    title: 'Ícone do app',
    items: [
      ['🧩', 'Escolha o ícone do Resenha entre 16 versões do nosso logo (Noite, Neon, Retrô, Dourado, Arco-íris, Natal, Halloween…): Configurações → Aparência → Ícone do app.'],
      ['🖥️', 'No app de Windows (versão 0.3.7), muda também o ícone da janela, da bandeja e dos atalhos (área de trabalho, Menu Iniciar e barra de tarefas). No navegador, muda o ícone da aba.'],
    ],
  },
  {
    id: '2026-11-11b',
    title: 'Deixe o Resenha com a sua cara',
    items: [
      ['🌗', 'Modo claro, escuro ou seguindo o sistema: Configurações → Aparência.'],
      ['🎨', '8 cores de destaque e 3 fundos para o modo escuro: Padrão, Meia-noite e Preto total (economiza bateria em telas OLED).'],
      ['🖼️', 'Papel de parede nos chats: 12 desenhos nossos, uma cor ou a sua foto, com ajuste para escurecer e desfocar. Vale para todos os chats ou só para uma conversa (botão de paleta no topo dela). Só você vê, e a foto fica só no seu aparelho.'],
    ],
  },
  {
    id: '2026-11-11a',
    title: 'Transmissão do seu jeito',
    items: [
      ['📶', 'Qualidade para cada um: na transmissão que você está assistindo, toque no botão de qualidade e escolha Automático, Original, 720p ou 480p. Muda só para você. No Automático, o Resenha baixa a qualidade sozinho se a sua internet não der conta e sobe de novo quando melhorar.'],
      ['💡', 'Se você escolheu "Original" e a sua internet está sofrendo, o Resenha sugere uma qualidade menor (você decide).'],
      ['🔒', 'Quem pode assistir: ao transmitir, escolha Todos da call, Só amigos, Só quem eu escolher ou Todos menos… Dá para mudar no meio da transmissão. Quem não pode assistir vê "transmitindo para outras pessoas".'],
      ['🧭', 'A janela de transmitir ficou mais simples: o essencial à vista, o resto em "Avançado", e um botão "i" explicando cada opção.'],
    ],
  },
  {
    id: '2026-11-10f',
    title: 'Assistir juntos melhorado',
    items: [
      ['🫥', 'O título e a barra de tempo somem sozinhos depois de 3 segundos sem mexer o mouse (e voltam quando você mexe).'],
      ['💬', 'Legendas: botão de legenda no player, só para você.'],
      ['⚙️', 'Qualidade do vídeo: no botão de engrenagem, liga os controles do próprio YouTube só no seu player (qualidade, legendas e idioma). Pausar e pular por eles vale para todos.'],
      ['👋', 'O X agora fecha o vídeo só para você: os outros continuam assistindo, e você volta quando quiser ("Voltar a assistir"). Para parar para todo mundo, use o botão ■.'],
      ['🔁', 'O vídeo não depende de quem colocou: se essa pessoa sair da call, continua para os outros.'],
    ],
  },
  {
    id: '2026-11-10e',
    title: 'Música e vídeos com a galera',
    items: [
      ['▶️', 'Links do YouTube e do Spotify viram player no chat: toque no card para assistir ou ouvir ali mesmo. O player só carrega quando você toca.'],
      ['📺', 'Assistir juntos: na call, toque no botão de TV e cole um link do YouTube. O vídeo toca sincronizado para todo mundo, com fila, pausa e "pular para" valendo para todos. O volume é só seu.'],
      ['🔒', 'Conversa "Só da call": no painel de mensagens da call, a aba "Só da call" é só para quem está na chamada. Nada fica salvo: some quando a call acaba. A aba "Canal" continua sendo o chat salvo do canal.'],
      ['🎵', 'Ouvindo agora (app de Windows): com o Spotify do PC tocando, a música aparece no seu perfil, como o "Jogando agora". Dá para desligar em Configurações → Atalhos e app.'],
      ['💬', 'O nome e o horário das mensagens agora ficam alinhados com a foto de perfil.'],
    ],
  },
  {
    id: '2026-11-10d',
    title: 'Calls mais confiáveis',
    items: [
      ['📈', 'Para achar problemas antes de você: durante a call, o Resenha soma por dia números anônimos de qualidade (atraso, perda da voz, FPS das transmissões) e erros do site. Não vai quem você é, com quem fala nem nada do que é dito ou mostrado. Dá para desligar em Configurações → Privacidade e dados.'],
    ],
  },
  {
    id: '2026-11-10c',
    title: 'Relatar problema da call',
    items: [
      ['🩺', 'Algo estranho na call (voz cortando, transmissão travando)? Toque em "Relatar problema" na barra da call: o Resenha mede a conexão por 5 segundos, mostra o que encontrou e manda os números para a equipe. Nunca vai áudio, vídeo, mensagens nem seu endereço IP, e você vê tudo antes de enviar.'],
    ],
  },
  {
    id: '2026-11-10b',
    title: 'Banner da call',
    items: [
      ['🎨', 'Banner da call: escolha um fundo para o seu quadro na chamada. São 13 temas (Cidade Neon, Tático, Blocos, Zona da Tempestade, Corrida, Espaço…), sua própria imagem ou o banner do perfil. Ele se ajusta ao tamanho do quadro de cada pessoa. Configurações → Perfil.'],
    ],
  },
  {
    id: '2026-11-10a',
    title: 'Transmissão turbo',
    items: [
      ['⚡', 'Transmissão turbo: o vídeo da sua tela é preparado uma vez só para todos os amigos. Fica bem mais fluida (no nosso teste com 3 amigos, de cerca de 25 para mais de 50 FPS) e pesa menos no seu PC.'],
      ['🎮', 'Quando o PC aperta, a transmissão diminui a resolução e mantém o FPS.'],
      ['🖥️', 'App de Windows: enquanto você transmite, a captura da tela ganha prioridade na placa de vídeo (o jogo quase não sente).'],
      ['📊', 'Enquetes: depois de votar, toque em "Ver quem votou" para ver o nome de quem escolheu cada opção.'],
    ],
  },
  {
    id: '2026-11-09b',
    title: 'Novidades para quem joga',
    items: [
      ['🎮', 'Transmissão mais leve: o novo "Modo desempenho" usa a placa de vídeo e, se o PC começar a sofrer, deixa a transmissão mais leve sozinho para não tirar FPS do jogo.'],
      ['🎙️', 'Supressão de ruído com IA: tira teclado, cliques e ventilador sem cortar sua voz. Já vem ligada (Configurações → Voz e vídeo).'],
      ['🔁', 'Atualizações não derrubam mais a call: a voz continua enquanto o Resenha se atualiza.'],
      ['🛟', 'Suporte: fale com a equipe pelo botão de boia, no pé da coluna de servidores (à esquerda).'],
      ['🌐', 'O site do Resenha abre mesmo com você logado. O app fica no endereço /app.'],
      ['🔒', 'Melhorias de segurança: sua conta e suas conversas ficaram ainda mais protegidas.'],
    ],
  },
  {
    id: '2026-11-09a',
    title: 'Novidades na call e nos servidores',
    items: [
      ['💬', 'Chat da call, volume separado para cada transmissão e botão para ligar ou desligar o som da sua transmissão.'],
      ['🔎', 'Busca de mensagens, mensagens fixadas, enquetes e eventos agendados.'],
      ['🛡️', 'Moderação automática e modo lento para quem cuida de servidores.'],
      ['📱', 'Notificações no celular de mensagens diretas, menções e eventos.'],
      ['🔒', 'Melhorias de segurança.'],
    ],
  },
];

export const LATEST_CHANGELOG = CHANGELOG[0].id;

/** Novidades que esta conta ainda não confirmou. Conta nova não vê histórico antigo. */
export function pendingChangelog(seen: string | null, accountCreatedAt: string | null) {
  if (!seen) {
    // conta criada depois da última novidade: nada para mostrar
    if (accountCreatedAt && accountCreatedAt.slice(0, 10) >= LATEST_CHANGELOG.slice(0, 10)) return [];
    return CHANGELOG.slice(0, 1);
  }
  return CHANGELOG.filter((c) => c.id > seen);
}

/** Pop-up de novidades: só fecha com "Entendi" (vale para todos os aparelhos da conta). */
export function ChangelogModal() {
  const entries = useApp((s) => s.pendingChangelog);
  if (!entries.length) return null;
  async function confirm() {
    useApp.setState({ pendingChangelog: [] });
    closeModal();
    await api('/me/changelog-seen', { body: { id: entries[0].id } }).catch(() => {});
  }
  return (
    <div className="modal-backdrop">
      <div className="modal changelog" role="dialog" aria-modal="true" aria-label="Novidades do Resenha">
        <div className="modal-head">
          <h2>
            <Sparkles size={20} /> O Resenha foi atualizado
          </h2>
        </div>
        <div className="modal-body">
          {entries.map((e) => (
            <section key={e.id}>
              <h3>{e.title}</h3>
              <ul className="changelog-list">
                {e.items.map(([icon, text, label]) => (
                  <li key={text}>
                    <span aria-hidden>{icon}</span>
                    <span>
                      {label && <><strong>{label}</strong>{' '}</>}
                      {text}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="modal-actions">
            <button className="btn primary" autoFocus onClick={() => void confirm()}>
              Entendi
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Mostra as novidades quando der: nunca no meio de uma call (espera ela acabar) nem por cima de outra janela. */
export function maybeShowChangelog() {
  const app = useApp.getState();
  if (!app.pendingChangelog.length || app.modal) return;
  if (useVoice.getState().status !== 'idle') return;
  useApp.setState({ modal: { kind: 'changelog' } });
}

/** Fica de olho: quando a call acabar ou a janela aberta fechar, mostra as novidades pendentes. */
export function ChangelogWatcher() {
  useEffect(() => {
    maybeShowChangelog();
    const offVoice = useVoice.subscribe((s, prev) => s.status === 'idle' && prev.status !== 'idle' && maybeShowChangelog());
    const offApp = useApp.subscribe((s, prev) => !s.modal && prev.modal && setTimeout(maybeShowChangelog, 400));
    return () => {
      offVoice();
      offApp();
    };
  }, []);
  return null;
}
