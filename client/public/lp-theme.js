/*
 * Tema da página inicial ANTES da primeira pintura (sem piscar o escuro para quem usa o claro).
 * É um arquivo próprio porque a Content-Security-Policy do site não permite script inline.
 * Só age nas páginas públicas, fora do app de desktop e do app instalado.
 * O app em /app tem o próprio tema (resenha.appearance); esta escolha fica separada em resenha.lpTheme.
 */
(function () {
  try {
    var p = location.pathname;
    if (!['/', '/android', '/privacidade', '/seguranca', '/termos', '/suporte'].includes(p)) return;
    if (window.resenhaDesktop) return;
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return;
    var m = localStorage.getItem('resenha.lpTheme');
    var dark = m === 'dark' || (m !== 'light' && (!window.matchMedia || window.matchMedia('(prefers-color-scheme: dark)').matches));
    document.documentElement.setAttribute('data-lp-theme', dark ? 'dark' : 'light');
  } catch (e) {
    /* sem localStorage ou matchMedia: a página escolhe o tema quando o React montar */
  }
})();
