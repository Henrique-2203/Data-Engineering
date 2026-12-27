// Regressões focadas no controle de áudio. Executa os métodos reais com
// dependências simuladas para controlar a ordem das promessas e dos eventos.
// Não substitui o teste de mídia/WebRTC em dois aparelhos.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const engine = read('client/src/voice/engine.ts');
const audio = read('client/src/components/VoiceAudio.tsx');
const desktop = read('desktop/src/main.js');

const policy = audio.match(/const deafened = (.+);/)[1];
const silence = new Function('kind', 'selfDeaf', 'modMuted', 'meDeaf', 'return ' + policy);
for (const local of [false, true]) {
  for (const moderated of [false, true]) {
    assert.equal(silence('mic', local, false, moderated), local || moderated);
    assert.equal(silence('screen', local, false, moderated), moderated);
    assert.equal(silence('mic', local, true, moderated), true);
  }
}
console.log('✓ Fone pessoal separa voz e transmissão, sem enfraquecer moderação');

const methods = engine.slice(engine.indexOf('  setMuted(muted: boolean)'), engine.indexOf('  // ---------------- câmera ----------------'));
const make = new Function('getV', 'setV', 'getSocket', 'playSound', 'toast',
  'return class { ' + stripTypeScriptTypes('class VoiceTest {' + methods + '}').replace(/^class VoiceTest\s*\{/, '').replace(/\}\s*$/, '') + ' }');
const state = { muted: true, deafened: false, noMic: true, status: 'connected', channelId: 'a', settings: { inputMode: 'voice' } };
let release;
const events = [];
const Voice = make(() => state, (patch) => Object.assign(state, patch), () => ({ emit: (_, patch) => events.push(patch) }), () => {}, () => {});
const v = new Voice();
v.serverModerated = () => ({ muted: false });
v.vadOpen = true;
v.restartMic = async () => {
  state.noMic = false;
  await new Promise((r) => { release = r; });
  v.micTrack = { enabled: true, readyState: 'live' };
  v.updateGate();
};
v.setMuted(false);
const acceptedIntent = state.muted === false;
v.setMuted(true);
release();
await new Promise((r) => setImmediate(r));
assert.equal(state.muted, true, 'recuperação atrasada não pode desmutar');
assert.equal(v.micTrack.enabled, false, 'a faixa deve ficar fechada');
assert.equal(events.at(-1).muted, true);
assert.equal(acceptedIntent, true, 'a intenção de desmutar deve ficar representada durante a aquisição');
state.noMic = true;
v.setMuted(false);
v.setDeafened(true);
release();
await new Promise((r) => setImmediate(r));
assert.equal(state.deafened, true);
assert.equal(state.muted, true);
assert.equal(v.micTrack.enabled, false);
console.log('✓ Última ação de mute/fone vence recuperação assíncrona');
// O Windows pode encerrar a faixa sem alterar noMic. O botão deve tentar capturar novamente.
state.noMic = false;
v.micTrack = { enabled: false, readyState: 'ended' };
let retries = 0;
v.restartMic = async () => {
  retries++;
  await new Promise((r) => { release = r; });
  v.micTrack = { enabled: true, readyState: 'live' };
  v.updateGate();
};
v.setMuted(false);
assert.equal(retries, 1, 'a faixa encerrada exige uma nova aquisição');
v.setMuted(true);
v.setMuted(false);
assert.equal(retries, 1, 'não repetir aquisição em andamento pelo botão');
v.setMuted(true);
release();
await new Promise((r) => setImmediate(r));
assert.equal(v.micTrack.enabled, false);
console.log('✓ Botão recupera faixa encerrada sem duplicar aquisição nem reabrir mute');

// Relatório antigo ou novo não pode confundir conexão boa com captura disponível.
const diag = read('client/src/voice/diagnostics.ts');
const explain = new Function(stripTypeScriptTypes(diag.slice(diag.indexOf('export function explain('))).replace('export function explain', 'function explain') + '\nreturn explain;')();
const sample = { app: { gpu: null }, call: { muted: true, noise: null, people: 2 }, peers: [{name:'teste',state:'connected',relayed:false,rttMs:43,voiceIn:null}], stream:null, watching:[] };
assert.ok(explain(sample).some((f) => f.level === 'warn'));
assert.ok(explain({ ...sample, call: {...sample.call, micCapture:'missing',micCaptureError:'NotAllowedError'} }).some((f) => f.level === 'bad' && f.text.includes('permissão')));
assert.ok(explain({ ...sample, call: {...sample.call, micCapture:'live',noise:'browser'} }).every((f) => f.level === 'ok'));
console.log('✓ Diagnóstico separa captura ausente de conexão saudável');

// Reproduz a assinatura do chamado: entrada na call sem captura local, embora
// a conexão possa estar saudável. Usa o acquireMic e restartMic reais com mídia falsa.
const captureMethods = engine.slice(engine.indexOf('  private async acquireMic()'), engine.indexOf('  // ---------------- pares ----------------'));
const captureClass = stripTypeScriptTypes('class CaptureTest {' + captureMethods + methods + '}')
  .replace(/^class CaptureTest\s*\{/, '').replace(/\}\s*$/, '');
let captureState = { muted: false, deafened: false, noMic: false, noiseActive: null, status: 'connected', channelId: 'lab', settings: {inputMode:'voice', noiseMode:'browser'} };
let fail = true;
function testTrack() {
  return { enabled:true, readyState:'live', label:'microfone sintético', stop(){this.readyState='ended'}, clone:testTrack, getSettings(){return {sampleRate:48000}} };
}
const notices = [];
const Capture = new Function('getV','setV','getSocket','playSound','toast','navigator','aiNoiseSupported','MediaStream','isAndroid','console',
  'return class {' + captureClass + '}')(
    () => captureState, p => Object.assign(captureState,p), () => ({emit(){}}), () => {}, msg => notices.push(msg),
    {mediaDevices:{getUserMedia: async () => {
      if(fail) throw Object.assign(new Error('simulação'), {name:'NotReadableError'});
      return {getAudioTracks:()=>[testTrack()]};
    }}}, ()=>false, class {}, ()=>false, {warn(){}}
);
const mic = new Capture();
mic.effectiveNoise=()=> 'browser';
mic.monitor=()=>{};
mic.serverModerated=()=>({muted:false});
mic.vadOpen=true;
mic.peers=new Map();
mic.micInfo=null;
await mic.acquireMic();
assert.equal(captureState.noMic,true);
assert.equal(captureState.muted,true);
assert.equal(captureState.noiseActive,null);
assert.equal(mic.micInfo,null);
assert.equal(mic.micCaptureError,'NotReadableError');
assert.ok(notices.at(-1).includes('outro aplicativo'));
fail=false;
mic.setMuted(false);
await new Promise(r=>setImmediate(r));
assert.equal(captureState.noMic,false);
assert.equal(captureState.muted,false);
assert.equal(captureState.noiseActive,'browser');
assert.equal(mic.micInfo.sampleRate,48000);
assert.equal(mic.micCaptureError,null);
assert.equal(mic.micTrack.enabled,true);
fail=true;
await mic.restartMic();
assert.equal(captureState.muted,true);
assert.equal(captureState.noiseActive,null);
assert.equal(mic.micInfo,null,'metadados anteriores não devem aparecer depois da perda do microfone');
console.log('✓ Aquisição falha com assinatura do chamado, botão recupera quando o dispositivo volta, falha posterior limpa diagnóstico');

const start = desktop.indexOf('function setupGlobalHook()');
const end = desktop.indexOf('// ---------- bandeja', start);
const handlers = {};
const sent = [];
const hook = { on: (name, fn) => { handlers[name] = fn; }, start() {}, stop() {} };
new Function('require', 'buildKeymap', 'send', 'app', 'MOUSE',
  'let watchedPtt = null, pttDown = false; ' + desktop.slice(start, end) + 'setupGlobalHook();')(
    () => ({ uIOhook: hook, UiohookKey: {} }), () => new Map([[1, 'KeyM'], [2, 'KeyD']]),
    (_, event) => sent.push(event.type), { on() {} }, {}
  );
for (const keycode of [1, 2]) {
  const key = { keycode, ctrlKey: true, shiftKey: true, altKey: false };
  handlers.keydown(key);
  handlers.keydown(key);
  handlers.keydown(key);
  handlers.keyup(key);
  handlers.keydown(key);
  handlers.keyup(key);
}
assert.deepEqual(sent, ['toggle-mute', 'toggle-mute', 'toggle-deafen', 'toggle-deafen']);
console.log('✓ Tecla global segurada não alterna duas vezes');
