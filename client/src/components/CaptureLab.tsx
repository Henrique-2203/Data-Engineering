import { useEffect, useState } from 'react';
import { toast } from '../store/app';
import { voice } from '../voice/engine';
import { type LabPriority, applyLab, refreshDesktopInfo, restoreLab, selectLab, useCaptureLab } from '../voice/captureLab';
import { BENCH_DURATIONS, BENCH_NAMES, cancelBench, dismissBench, exportBench, setManual, startBench, useBench } from '../voice/benchmark';
import type { Series } from '../voice/benchSummary';

const PRIORITY_LABEL: Record<LabPriority, string> = { elevated: 'Elevada (comportamento atual)', normal: 'Normal' };
const f = (v: number | null | undefined, unit = '', d = 1) => (v === null || v === undefined ? '—' : `${v.toFixed(d)}${unit}`);
const seriesText = (s: Series | null) => (s ? `média ${f(s.avg)} · mín ${f(s.min)} · ≥58 FPS em ${f(s.pctAtLeast58, '%', 0)} dos segundos · <30 FPS em ${f(s.pctBelow30, '%', 0)}` : 'sem medida');

/**
 * Capture Lab (equipe): experimentos A/B da transmissão e gravador de desempenho. Tudo local, só neste aparelho,
 * desligado por padrão; "Restaurar padrão" (ou terminar/cancelar a coleta) volta ao comportamento de sempre.
 */
export function CaptureLab() {
  const lab = useCaptureLab();
  const bench = useBench();
  const [name, setName] = useState<string>('BASELINE');
  const [duration, setDuration] = useState<number>(60);
  const [gameFps, setGameFps] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    void refreshDesktopInfo();
  }, []);
  const running = bench.phase === 'countdown' || bench.phase === 'recording';
  const d = lab.desktopInfo;
  const desktopText = d === null ? 'Fora do app de desktop: as prioridades de CPU e GPU não se aplicam (prévia, captura isolada e coleta funcionam).' : !d.enabled ? 'App aberto sem o modo laboratório: abra com RESENHA_LAB=1 para liberar as prioridades.' : `Modo laboratório do app ativo (Electron ${d.versions?.electron ?? '?'} · Chromium ${d.versions?.chrome ?? '?'}).`;
  const prioDisabled = running || !d?.enabled;
  const rep = bench.report;
  const s = rep?.summary;

  return (
    <div className="health-lab capture-lab">
      <strong>🔬 Capture Lab (só neste aparelho)</strong>
      <span className="muted small">
        Experimentos para descobrir o que pesa no FPS do jogo enquanto você transmite. Nada vai para outros usuários nem para fora do aparelho; ao terminar, cancelar ou recarregar tudo volta ao normal.
      </span>
      <span className="muted small">{desktopText}</span>

      <div className="beta-row">
        <label>
          <span>Prioridade de CPU</span>
          <select aria-label="Prioridade de CPU" value={lab.selected.cpuPriority} disabled={prioDisabled} onChange={(e) => selectLab({ cpuPriority: e.target.value as LabPriority })}>
            {(['elevated', 'normal'] as const).map((v) => (
              <option key={v} value={v}>
                {PRIORITY_LABEL[v]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Prioridade de GPU</span>
          <select aria-label="Prioridade de GPU" value={lab.selected.gpuPriority} disabled={prioDisabled} onChange={(e) => selectLab({ gpuPriority: e.target.value as LabPriority })}>
            {(['elevated', 'normal'] as const).map((v) => (
              <option key={v} value={v}>
                {PRIORITY_LABEL[v]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={lab.selected.preview} disabled={running} onChange={(e) => selectLab({ preview: e.target.checked })} /> Mostrar a prévia local da minha transmissão
      </label>
      <div className="beta-row">
        <span className="muted small">
          {lab.applied ? '🧪 Experimento APLICADO agora.' : 'Nenhum experimento aplicado: o Resenha está como sempre.'}
          {lab.applied && lab.desktopResult && lab.desktopResult !== 'applied' ? ` (prioridades: ${lab.desktopResult})` : ''}
        </span>
        <button className="btn small" type="button" disabled={running} onClick={() => void applyLab().then((r) => toast(r === 'applied' || r === 'not-desktop' ? 'Experimento aplicado.' : `Experimento aplicado (prioridades: ${r}).`))}>
          Aplicar experimento
        </button>
        <button className="btn small" type="button" disabled={running || !lab.applied} onClick={() => void restoreLab().then(() => toast('Padrão restaurado.'))}>
          Restaurar padrão
        </button>
      </div>

      <div className="beta-row">
        <span className="muted small">
          Captura isolada: lê e descarta os quadros da tela. Não codifica, não envia, não mostra prévia e não avisa ninguém. Use a mesma prioridade da transmissão.
        </span>
        {lab.probeActive ? (
          <button className="btn small" type="button" onClick={() => voice.stopCaptureOnly()}>
            Parar captura isolada
          </button>
        ) : (
          <button className="btn small" type="button" disabled={running} onClick={() => void voice.startCaptureOnly()}>
            Iniciar captura isolada
          </button>
        )}
      </div>

      <div className="beta-row">
        <label>
          <span>Nome da coleta</span>
          <select aria-label="Nome da coleta" value={name} disabled={running} onChange={(e) => setName(e.target.value)}>
            {BENCH_NAMES.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Duração</span>
          <select aria-label="Duração da coleta" value={duration} disabled={running} onChange={(e) => setDuration(Number(e.target.value))}>
            {BENCH_DURATIONS.map((n) => (
              <option key={n} value={n}>
                {n} s
              </option>
            ))}
          </select>
        </label>
        {running ? (
          <button className="btn small danger" type="button" onClick={() => void cancelBench()}>
            Cancelar coleta
          </button>
        ) : (
          <button className="btn small primary" type="button" onClick={() => void startBench({ name, durationSec: duration })}>
            Iniciar coleta (5 s para voltar ao jogo)
          </button>
        )}
      </div>
      <span className="muted small" role="status" aria-live="polite">
        {bench.phase === 'countdown' && `Começa em ${bench.remainingSec} s: volte ao jogo. A coleta continua com o Resenha minimizado.`}
        {bench.phase === 'recording' && `Gravando… ${bench.samples} amostras, faltam ${bench.remainingSec} s. O experimento escolhido vale só até o fim.`}
        {bench.phase === 'error' && `⚠️ ${bench.error}`}
        {bench.phase === 'done' && '✅ Coleta concluída; o padrão foi restaurado.'}
      </span>

      {rep && s && bench.phase === 'done' && (
        <div className="capture-result">
          <strong>
            {rep.name} · {s.samples} amostras · {Math.round(s.durationMs / 1000)} s
          </strong>
          <span className="small">Captura (lida pelo pipeline): {seriesText(s.fps.captureRead)}</span>
          <span className="small">Codificado: {seriesText(s.fps.encoded)}</span>
          <span className="small">Enviado: {seriesText(s.fps.sent)}</span>
          <span className="small">Mostrado por quem assiste: {seriesText(s.fps.viewerShown)}</span>
          <span className="small">
            Intervalo entre quadros (resolução 1 ms, {s.frameInterval.frames} quadros): p50 {f(s.frameInterval.p50Ms, ' ms', 0)} · p95 {f(s.frameInterval.p95Ms, ' ms', 0)} · p99 {f(s.frameInterval.p99Ms, ' ms', 0)} · pior {s.frameInterval.maxMs ?? '—'} ms · 1% low {f(s.frameInterval.onePercentLowFps, ' FPS')}
          </span>
          <span className="small">
            CPU total: média {f(s.cpu.total?.avg, '%')} · máx {f(s.cpu.total?.max, '%')} · CPU do Resenha (de 1 núcleo): média {f(s.cpu.resenha?.avg, '%')} · máx {f(s.cpu.resenha?.max, '%')} · memória do Resenha: média {f(s.memoryMb?.avg, ' MB', 0)} · máx {f(s.memoryMb?.max, ' MB', 0)}
          </span>
          <span className="small">
            Latência do codificador: média {f(s.encoderLatencyMs?.avg, ' ms')} · máx {f(s.encoderLatencyMs?.max, ' ms')} · descartes (codificador {s.dropped.encoderBusy ?? '—'}, envio {s.dropped.netDrops ?? '—'}) · fila máx. {s.queueMax ?? '—'}
          </span>
          <div className="beta-row">
            <label>
              <span>FPS do jogo que você observou (opcional; o Resenha não mede o jogo)</span>
              <input aria-label="FPS do jogo observado" type="number" min={0} max={1000} value={gameFps} onChange={(e) => setGameFps(e.target.value)} onBlur={() => setManual(gameFps === '' ? null : Number(gameFps), note)} />
            </label>
            <label>
              <span>Observação (opcional)</span>
              <input aria-label="Observação da coleta" type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => setManual(gameFps === '' ? null : Number(gameFps), note)} />
            </label>
          </div>
          <div className="beta-row">
            <button
              className="btn small primary"
              type="button"
              onClick={() => {
                setManual(gameFps === '' ? null : Number(gameFps), note);
                toast(exportBench() ? 'Arquivo salvo na pasta de downloads (só no seu aparelho).' : 'Nada para exportar.');
              }}
            >
              Exportar JSON
            </button>
            <button className="btn small" type="button" onClick={() => dismissBench()}>
              Descartar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
