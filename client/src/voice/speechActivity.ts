/**
 * A pessoa está falando DE VERDADE? Usa só o volume que o indicador de fala já calcula, dentro do aparelho: nenhum áudio é guardado nem
 * enviado. Microfone aberto não basta:
 *  - um estalo ou clique isolado (menos de 0,6 s) não conta;
 *  - barulho constante, sem pausa por 30 s (ventilador), também não. Já som sem pausa mas com o volume subindo e descendo pode ser alguém
 *    falando num lugar barulhento: na dúvida, conta (o engano aqui é deixar a pessoa na call).
 */
const STEADY_DB = 12;

export class SpeechActivity {
  private burstAt: number | null = null;
  private recent: { t: number; db: number }[] = [];

  /** Chamar a cada medição, com o volume em dB. Devolve true quando há fala. */
  feed(loud: boolean, now: number, db: number): boolean {
    if (!loud) {
      this.burstAt = null;
      return false;
    }
    this.burstAt ??= now;
    // dois momentos com voz a pelo menos 0,6 s um do outro, em 5 s (em segundo plano o navegador mede só ~1 vez por segundo)
    this.recent = this.recent.filter((r) => now - r.t <= 5000);
    const spoke = this.recent.length > 0 && now - this.recent[0].t >= 600;
    if (!this.recent.length || now - this.recent[this.recent.length - 1].t >= 100) this.recent.push({ t: now, db });
    if (!spoke || now - this.burstAt <= 30_000) return spoke;
    const levels = this.recent.map((r) => r.db);
    return Math.max(...levels) - Math.min(...levels) >= STEADY_DB;
  }
}
