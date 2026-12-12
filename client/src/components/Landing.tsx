import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Download, Globe, Lock, Monitor, Smartphone } from 'lucide-react';
import { api } from '../lib/api';
import { SOURCE_URL } from './LegalPage';
import { AndroidDownloadButton, AndroidSteps, isAndroidPhone, useAndroidRelease } from './AndroidDownload';
import { LandingNav } from './landing/LandingNav';
import { LandingHero } from './landing/LandingHero';
import { LandingBento } from './landing/LandingBento';
import { LandingMarquee } from './landing/LandingMarquee';
import { useLpTheme } from './landing/theme';
import { InstallButton } from './landing/Install';
import { PlatformCta, webHref } from './landing/PlatformCta';
import { usePlatform, windowsVersion, type Platform } from './landing/platform';
import './landing/landing-v2.css';

/**
 * Animação de entrada quando a seção aparece na tela. Sem IntersectionObserver ou com "reduzir
 * movimento", mostra tudo de uma vez (nenhum conteúdo fica invisível).
 */
function useReveal() {
  useEffect(() => {
    const els = document.querySelectorAll('.lp-reveal');
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add('in'), io.unobserve(e.target))),
      { threshold: 0.15 },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

function useSignupOpen() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    void api<{ registrationRequiresCode: boolean }>('/config').then(
      (c) => setOpen(!c.registrationRequiresCode),
      () => {},
    );
  }, []);
  return open;
}

const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** Página inicial pública: apresentação, download e cadastro. */
export function Landing() {
  useReveal();
  const open = useSignupOpen();
  const theme = useLpTheme();
  const platform = usePlatform();
  useEffect(() => {
    document.title = 'Resenha · Call, chat e tela em Full HD de graça';
    // conta a visita (só um total por dia e a origem; nada que identifique a pessoa)
    try {
      // aparelhos da equipe não contam (marcado ao entrar com uma conta da equipe)
      if (!sessionStorage.getItem('resenha.visit') && localStorage.getItem('resenha.noStats') !== '1') {
        sessionStorage.setItem('resenha.visit', '1');
        const params = new URLSearchParams(location.search);
        void api('/stats/view', { body: { src: params.get('src') ?? params.get('utm_source') ?? undefined, ref: document.referrer || undefined } }).catch(() => {});
      }
    } catch {
      /* navegador sem sessionStorage: não conta */
    }
  }, []);
  useEffect(() => {
    // Endereços antigos da lista levam às opções de acesso.
    const hash = location.hash.slice(1);
    const id = hash === 'lista' ? 'cadastro' : hash;
    if (!id) return;
    const t = setTimeout(() => scrollTo(id), 150);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="lp lp2">
      <LandingNav mode={theme.mode} onTheme={theme.setMode} />

      <main>
        <LandingHero open={open} />
        <LandingMarquee />
        <LandingBento />

        {/* Seções antigas, ainda no visual anterior: serão redesenhadas na fase L3 */}
        <div className="lp2-legacy">
          <section id="comparar" className="lp-compare lp-reveal">
            <h2>Grátis de verdade</h2>
            <p className="lp-sub">O que costuma exigir assinatura, no Resenha vem liberado para todo mundo.</p>
            <table>
              <thead>
                <tr>
                  <th />
                  <th className="us">Resenha</th>
                  <th>Outros apps</th>
                </tr>
              </thead>
              <tbody>
                {[
                  'Transmissão de tela em Full HD',
                  'Áudio da call em alta qualidade (até 510 kbps)',
                  'Usar emojis e figurinhas de outros servidores',
                  'Foto de perfil em GIF e banner',
                  'Foto e apelido diferentes por servidor',
                  'Soundboard sem limite de vagas',
                ].map((row) => (
                  <tr key={row}>
                    <td>{row}</td>
                    <td className="us">
                      <Check size={18} /> Grátis
                    </td>
                    <td className="paid">💲 Pago</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section id="baixar" className="lp-download">
            <h2 className="lp-reveal">Use onde quiser</h2>
            <div className="lp-cards">
              <DownloadCard
                icon={<Monitor size={28} />}
                title="Windows"
                badge="Disponível"
                text="Push-to-talk com o jogo em primeiro plano, transmissão sem travas do navegador e ícone na bandeja. Atualiza sozinho."
                action={<WindowsButton />}
                recommended={platform === 'windows'}
                note="O instalador (64 bits) vem das versões públicas do Resenha no GitHub e ainda não tem assinatura digital, então o Windows pode mostrar um aviso na primeira vez. Só continue se o arquivo veio deste site ou do GitHub do projeto (link Código público no rodapé)."
              />
              <DownloadCard
                icon={<Globe size={28} />}
                title="Navegador"
                badge="Disponível"
                text="Chrome, Edge ou Firefox, no PC ou no celular. Não precisa instalar nada."
                recommended={platform === 'mac' || platform === 'linux' || platform === 'unknown'}
                action={
                  <a className="lp-btn" href={webHref(open)}>
                    Abrir no navegador
                  </a>
                }
              />
              <AndroidCard platform={platform} />
              <DownloadCard
                icon={<Smartphone size={28} />}
                title="iPhone e iPad"
                badge="App web"
                text="Adicione à Tela de Início pelo Safari: fica com o ícone na tela inicial, abre em tela cheia e sempre está na versão mais nova."
                recommended={platform === 'ios'}
                action={<InstallButton primary />}
              />
            </div>
          </section>

          <section id="privacidade" className="lp-privacy">
            <h2 className="lp-reveal">Seus dados são seus</h2>
            <div className="lp-privacy-grid">
              {[
                ['🔐', 'Senha criptografada', 'Guardada com hash scrypt: nem a equipe consegue ver.'],
                ['📞', 'Chamadas criptografadas', 'Voz, vídeo e tela usam conexões criptografadas. O Resenha não grava o conteúdo das calls.'],
                ['🚫', 'Sem anúncios', 'Não vendemos dados, não usamos rastreadores nem cookies de propaganda.'],
                ['🛡️', 'Sua conta protegida', 'Verificação em duas etapas, aparelhos conectados e códigos de recuperação.'],
                ['📦', 'Você no controle', 'Baixe uma cópia dos dados da conta ou solicite sua exclusão nas configurações.'],
                ['👀', 'Código público', 'Qualquer pessoa pode conferir o que o Resenha faz.'],
              ].map(([icon, title, text]) => (
                <div key={title} className="lp-privacy-item lp-reveal">
                  <span>{icon}</span>
                  <strong>{title}</strong>
                  <p>{text}</p>
                </div>
              ))}
            </div>
            <p className="lp-small center">
              <Lock size={14} /> Veja <a href="/seguranca">como protegemos você</a>, a <a href="/privacidade">Política de Privacidade</a> e os <a href="/termos">Termos de uso</a>.
            </p>
          </section>

          <section className="lp-faq lp-reveal">
            <h2>Perguntas frequentes</h2>
            <Faq q="É grátis mesmo?">
              Sim. Tudo que existe hoje é grátis, sem anúncios. Se um dia surgir algum extra pago, será algo que custa caro para manter (como 4K), e
              o que você já usa continua grátis.
            </Faq>
            <Faq q="Está pronto?">
              Sim! O Resenha saiu do beta e foi <strong>lançado oficialmente</strong>: conversar, falar, transmitir a tela e tudo que está nesta
              página já funciona. Ele continua melhorando toda semana, e se achar algum problema é só usar o botão de denúncia ou falar com a gente.
            </Faq>
            <Faq q="Preciso de convite?">
              {open
                ? 'Não. O cadastro está aberto: é só criar a conta com um nome de usuário e senha e chamar a galera.'
                : 'Sim. No momento, você precisa de um código de convite. Se já tem um, use-o ao criar a conta.'}
            </Faq>
            <Faq q="Preciso instalar?">
              Não. Funciona no navegador do PC e do celular. O app de Windows é opcional e serve para o push-to-talk funcionar com o jogo em
              primeiro plano.
            </Faq>
            <Faq q="Funciona com quem joga no console?">
              Sim, pelo celular: a pessoa entra na call pelo navegador do celular e joga no console normalmente.
            </Faq>
          </section>

          <section id="cadastro" className="lp-final lp-reveal">
            <img src="/icon.svg" alt="" width={84} height={84} />
            <h2>Só falta você na call.</h2>
            <p className="lp2-signature">Sua galera. Seu espaço. Seu Resenha.</p>
            <PlatformCta open={open} where="final" />
          </section>
        </div>
      </main>

      <footer className="lp-footer">
        <span>
          <img src="/icon.svg" alt="" width={20} height={20} /> Resenha
        </span>
        <nav>
          <a href="/privacidade">Privacidade</a>
          <a href="/termos">Termos</a>
          <a href="/seguranca">Segurança</a>
          <a href="/suporte">Suporte</a>
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            Código público
          </a>
        </nav>
      </footer>
    </div>
  );
}

function DownloadCard({
  icon,
  title,
  badge,
  text,
  action,
  note,
  soon,
  recommended,
}: {
  icon: ReactNode;
  title: string;
  badge: string;
  text: string;
  action: ReactNode;
  note?: string;
  soon?: boolean;
  recommended?: boolean;
}) {
  return (
    <div className={`lp-card lp-reveal${recommended ? ' lp2-recommended' : ''}`}>
      {recommended && <p className="lp2-recommended-tag">Recomendado para este aparelho</p>}
      <div className="lp-card-head">
        {icon}
        <h3>{title}</h3>
        <span className={`lp-badge${soon ? ' soon' : ''}`}>{badge}</span>
      </div>
      <p>{text}</p>
      {action}
      {note && <p className="lp-small">{note}</p>}
    </div>
  );
}

/** Card do app Android: no celular Android baixa direto; no PC mostra o endereço para abrir no celular. */
function AndroidCard({ platform }: { platform: Platform }) {
  const r = useAndroidRelease();
  const [help, setHelp] = useState(() => location.pathname === '/android');
  useEffect(() => {
    if (location.pathname === '/android') {
      history.replaceState(null, '', '/');
      setTimeout(() => scrollTo('baixar'), 300);
    }
  }, []);
  // aparece já (a animação de entrada da página só vale para o que existe ao abrir); some se não houver versão
  if (r === null) return null;
  const v = r ? ` (v${r.versionName})` : '';
  return (
    <>
      <DownloadCard
        icon={<Smartphone size={28} />}
        title="Android"
        badge="Novo"
        recommended={platform === 'android'}
        text="O app do Resenha para Android: a call continua com a tela bloqueada ou jogando, com os botões de microfone na notificação. Atualiza sozinho."
        action={
          isAndroidPhone() ? (
            <AndroidDownloadButton label={`Baixar app${v}`} />
          ) : (
            <button className="lp-btn primary" onClick={() => setHelp(true)}>
              <Smartphone size={18} /> Como instalar
            </button>
          )
        }
        note={isAndroidPhone() ? undefined : 'No celular, abra resenhabr.com.br/android e toque em Baixar app.'}
      />
      {help && <AndroidSteps onClose={() => setHelp(false)} />}
    </>
  );
}

function WindowsButton() {
  const [version, setVersion] = useState('');
  useEffect(() => {
    void windowsVersion().then(setVersion);
  }, []);
  return (
    <a className="lp-btn primary" href="/api/download/windows" download>
      <Download size={18} /> Baixar {version ? `v${version}` : ''} (.exe)
    </a>
  );
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="lp-q">
      <summary>
        {q} <ChevronDown size={18} />
      </summary>
      <p>{children}</p>
    </details>
  );
}
