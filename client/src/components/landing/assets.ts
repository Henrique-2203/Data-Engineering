/**
 * Contrato de mídias da Landing 2.0 (slots). Cada slot tem as dimensões finais esperadas da produção
 * audiovisual e um fallback com os arquivos que já existem em /landing/. Enquanto `ready` for false,
 * a página usa SÓ o fallback: nunca pede um arquivo que ainda não existe (nada de imagem quebrada).
 * Nenhum slot é ativado sem as etapas de aprovação do documento abaixo; `ready: true` é o último
 * passo, em commit próprio, só para os slots aprovados.
 * Especificação completa (formatos, pesos, poster): docs/LANDING-V2-ASSETS.md.
 */
export type Frame = 'desktop' | 'phone';

// As capturas enviadas para revisão ficam no servidor privado, fora dos arquivos públicos da build.
export const PREVIEW_CAPTURES = import.meta.env.VITE_LANDING_PREVIEW_CAPTURES === '1' ? {
  home: {
    src: '/capturas-preview/resenha-inicio.webp',
    alt: 'Tela inicial do Resenha no Windows, com lista de conversas, chamada ativa e canais recentes',
    width: 1919,
    height: 1032,
  },
  watchTogether: {
    src: '/capturas-preview/resenha-assistir-juntos.webp',
    alt: 'Recurso Assistir juntos em uma chamada do Resenha, com um vídeo de gameplay e os controles da chamada',
    width: 1919,
    height: 1031,
  },
  mobile: {
    src: '/capturas-preview/resenha-servidores-mobile.webp',
    alt: 'Tela de servidores do Resenha no Android, com cartões de comunidades e navegação inferior',
    width: 738,
    height: 1600,
  },
  callDesktop: {
    src: '/capturas-preview/resenha-call-desktop.webp',
    alt: 'Chamada do Resenha no desktop, com três participantes lado a lado e controles na parte inferior',
    width: 1919,
    height: 1033,
  },
  callMobile: {
    src: '/capturas-preview/resenha-call-mobile.webp',
    alt: 'A mesma chamada no celular, com três participantes empilhados e controles de microfone e áudio na parte inferior',
    width: 738,
    height: 1600,
  },
} : null;

export interface ImageSlot {
  id: string;
  frame: Frame;
  /** dimensões finais (px) da arte nova; o quadro reserva essa proporção (sem pular a tela) */
  width: number;
  height: number;
  alt: string;
  ready: boolean;
  v2: { webp: string; avif?: string };
  fallback: { src: string; width: number; height: number };
}

export interface VideoSlot {
  id: string;
  width: number;
  height: number;
  label: string;
  ready: boolean;
  v2: { webm: string; mp4: string; poster: string };
  /** o vídeo atual tem áudio; o loop novo será mudo */
  fallback: { mp4: string; poster: string; hasAudio: boolean };
}

const PHONE = { width: 1080, height: 2254 }; // mesma proporção dos prints atuais (540x1127)
const DESK = { width: 1600, height: 1000 }; // 16:10, como os prints atuais

export const HERO_LOOP: VideoSlot = {
  id: 'hero-loop',
  width: 1920,
  height: 1080,
  label: 'Vídeo: amigos numa call do Resenha assistindo uma transmissão de gameplay',
  ready: false,
  v2: { webm: '/landing/v2/hero-loop.webm', mp4: '/landing/v2/hero-loop.mp4', poster: '/landing/v2/hero-poster.webp' },
  fallback: { mp4: '/landing/trailer.mp4', poster: '/landing/trailer-poster.jpg', hasAudio: true },
};

export const SLOTS = {
  heroPhone: {
    id: 'hero-phone',
    frame: 'phone',
    ...PHONE,
    alt: 'Conversa no Resenha pelo celular, com figurinhas e emojis personalizados',
    ready: false,
    v2: { webp: '/landing/v2/hero-phone.webp' },
    fallback: { src: '/landing/phone-chat.webp', width: 540, height: 1127 },
  },
  voiceVideo: {
    id: 'voice-video',
    frame: 'desktop',
    ...DESK,
    alt: 'Call de voz e vídeo no Resenha com vários amigos',
    ready: false,
    v2: { webp: '/landing/v2/voice-video.webp' },
    fallback: { src: '/landing/desk-call.webp', width: 1600, height: 1000 },
  },
  screenShare: {
    id: 'screen-share',
    frame: 'desktop',
    width: 1600,
    height: 900,
    alt: 'Transmissão de tela de uma gameplay numa call do Resenha',
    ready: false,
    v2: { webp: '/landing/v2/screen-share.webp' },
    fallback: { src: '/landing/trailer-poster.jpg', width: 1280, height: 720 },
  },
  soundboard: {
    id: 'soundboard',
    frame: 'phone',
    ...PHONE,
    alt: 'Soundboard do Resenha no celular',
    ready: false,
    v2: { webp: '/landing/v2/soundboard.webp' },
    fallback: { src: '/landing/phone-soundboard.webp', width: 540, height: 1127 },
  },
  personalization: {
    id: 'personalization',
    frame: 'phone',
    ...PHONE,
    alt: 'Perfil do Resenha com foto, banner e o jogo que a pessoa está jogando',
    ready: false,
    v2: { webp: '/landing/v2/personalization.webp' },
    fallback: { src: '/landing/phone-profile.webp', width: 540, height: 1127 },
  },
  community: {
    id: 'community',
    frame: 'desktop',
    ...DESK,
    alt: 'Servidor do Resenha com categorias, canais de texto e voz e lista de membros',
    ready: false,
    v2: { webp: '/landing/v2/community.webp' },
    fallback: { src: '/landing/desk-chat.webp', width: 1600, height: 1000 },
  },
} satisfies Record<string, ImageSlot>;
