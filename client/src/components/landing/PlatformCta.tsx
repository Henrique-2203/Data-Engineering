import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Download, Globe, LayoutGrid, Smartphone } from 'lucide-react';
import { hasSession } from '../../lib/api';
import { AndroidSteps, useAndroidRelease } from '../AndroidDownload';
import { useInstall } from './Install';
import { goToSection } from './LandingNav';
import { usePlatform, windowsVersion, type Platform } from './platform';

/**
 * Botões principais da página (topo e fechamento), com UMA lógica para todo lugar:
 *  1º botão = usar no navegador (respeita a sessão e o estado do cadastro);
 *  2º botão = instalar na plataforma detectada (Windows: .exe; Android: APK só se houver versão
 *  publicada, com espaço reservado enquanto carrega; iPhone/iPad: app web; Mac/Linux/outros:
 *  ver todas as opções). Downloads pelos mesmos endereços de sempre (/api/download/*).
 */
export const SIGNUP_URL = '/app?cadastro=1';

/** Endereço do "usar no navegador" conforme a conta e o cadastro. */
export const webHref = (open: boolean) => (hasSession() ? '/app' : open ? SIGNUP_URL : '/app');

function Btn2({ icon, main, sub }: { icon?: ReactNode; main: string; sub?: string }) {
  return (
    <>
      <span className="lp2-btn-main">
        {icon}
        {main}
      </span>
      {sub && <span className="lp2-btn-sub">{sub}</span>}
    </>
  );
}

const toDownloads = (e: MouseEvent) => {
  if (goToSection('baixar')) e.preventDefault();
};

function AccountButton({ open }: { open: boolean }) {
  if (hasSession())
    return (
      <a className="lp2-btn primary lp2-btn-2l" href="/app">
        <Btn2 main="Abrir o Resenha" sub="Continuar no navegador" />
      </a>
    );
  if (open)
    return (
      <a className="lp2-btn primary lp2-btn-2l" href={SIGNUP_URL}>
        <Btn2 main="Criar conta grátis" sub="No navegador, sem instalar" />
      </a>
    );
  return (
    <a className="lp2-btn primary lp2-btn-2l" href={SIGNUP_URL}>
      <Btn2 main="Criar conta com convite" sub="Você vai precisar de um código" />
    </a>
  );
}

function WindowsDownload() {
  const [v, setV] = useState('');
  useEffect(() => {
    void windowsVersion().then(setV);
  }, []);
  return (
    <a className="lp2-btn secondary lp2-btn-2l" href="/api/download/windows" download>
      <Btn2 icon={<Download size={18} aria-hidden />} main="Baixar para Windows" sub={v ? `Windows 64 bits · v${v}` : 'Windows 64 bits'} />
    </a>
  );
}

function AndroidDownload() {
  const r = useAndroidRelease();
  const [help, setHelp] = useState(false);
  const install = useInstall();
  // carregando: espaço reservado do mesmo tamanho (a página não pula)
  if (r === undefined)
    return (
      <span className="lp2-btn secondary lp2-btn-2l lp2-btn-wait" aria-hidden="true">
        <Btn2 icon={<Download size={18} />} main="Baixar para Android" sub="Carregando versão" />
      </span>
    );
  // sem versão publicada (ou falha ao consultar): oferece instalar como app web
  if (r === null)
    return install.installed ? null : (
      <>
        <button type="button" className="lp2-btn secondary lp2-btn-2l" onClick={() => void install.start()}>
          <Btn2 icon={<Smartphone size={18} aria-hidden />} main="Instalar como app" sub="Pelo navegador, sem loja" />
        </button>
        {install.dialog}
      </>
    );
  return (
    <>
      <a className="lp2-btn secondary lp2-btn-2l" href="/api/download/android" onClick={() => setHelp(true)}>
        <Btn2 icon={<Download size={18} aria-hidden />} main="Baixar para Android" sub={`App para Android · v${r.versionName}`} />
      </a>
      {help && <AndroidSteps onClose={() => setHelp(false)} />}
    </>
  );
}

function IosInstall() {
  const install = useInstall();
  if (install.installed) return null;
  return (
    <>
      <button type="button" className="lp2-btn secondary lp2-btn-2l" onClick={() => void install.start()}>
        <Btn2 icon={<Smartphone size={18} aria-hidden />} main="Adicionar à Tela de Início" sub="App web pelo Safari" />
      </button>
      {install.dialog}
    </>
  );
}

function PlatformButton({ platform }: { platform: Platform }) {
  if (platform === 'windows') return <WindowsDownload />;
  if (platform === 'android') return <AndroidDownload />;
  if (platform === 'ios') return <IosInstall />;
  return (
    <a className="lp2-btn secondary lp2-btn-2l" href="#baixar" onClick={toDownloads}>
      <Btn2 icon={<LayoutGrid size={18} aria-hidden />} main="Ver opções de instalação" sub="Todas as plataformas" />
    </a>
  );
}

/** Linha de apoio: entrar com conta/convite pelo navegador e ver todas as plataformas. */
function Note({ open, platform, where }: { open: boolean; platform: Platform; where: 'hero' | 'final' }) {
  const all =
    platform === 'mac' || platform === 'linux' || platform === 'unknown' ? null : (
      <>
        {' · '}
        <a href="#baixar" onClick={toDownloads}>
          Ver todas as plataformas
        </a>
      </>
    );
  if (hasSession())
    return (
      <>
        <Globe size={14} aria-hidden /> Você já entrou neste navegador.{all}
      </>
    );
  if (open)
    return (
      <>
        <Globe size={14} aria-hidden /> Já tem conta? <a href="/app">Entrar no navegador</a>
        {all}
      </>
    );
  // cadastro fechado: quem tem convite entra pelo navegador (o texto do topo é o mesmo de antes)
  return where === 'hero' ? (
    <>
      <Globe size={14} aria-hidden /> Já tem convite? <a href="/app">Use no navegador</a>, sem instalar nada.{all}
    </>
  ) : (
    <>
      <Globe size={14} aria-hidden /> Com convite, <a href="/app">entre pelo navegador</a>.{all}
    </>
  );
}

export function PlatformCta({ open, where }: { open: boolean; where: 'hero' | 'final' }) {
  const platform = usePlatform();
  return (
    <div className="lp2-cta-block" data-platform={platform}>
      <div className={`lp-cta lp2-cta${where === 'final' ? ' center' : ''}`}>
        <AccountButton open={open} />
        <PlatformButton platform={platform} />
      </div>
      <p className={`lp2-cta-note${where === 'final' ? ' center' : ''}`}>
        <Note open={open} platform={platform} where={where} />
      </p>
    </div>
  );
}
