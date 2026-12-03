// Laboratório LOCAL do app Android com FCM (N4.2). Sobe o servidor com banco TEMPORÁRIO embutido (PGlite), nunca Neon nem Render: a variável
// DATABASE_URL é ignorada aqui. Escuta em todas as interfaces para o celular da MESMA rede Wi-Fi abrir http://<IP do PC>:<porta>/app
// (só para teste; não exponha à internet).
//
// Modos (variável LAB_FCM):
//   simulado (padrão): canal FCM SIMULADO, nada sai para o Google. Serve para testar a tela, o registro e a troca de conta.
//   real:              envio REAL pelo Firebase, só para o TESTE AUTORIZADO pelo dono. Exige FCM_PROJECT_ID e GOOGLE_APPLICATION_CREDENTIALS
//                      (caminho do JSON da conta de serviço, fora da pasta do projeto). O conteúdo da chave nunca é lido nem impresso aqui.
//
// Windows (PowerShell, na pasta do projeto):  npm ci ; npm run build ; npm run lab:fcm
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { LAB_DATA_ROOT, LAB_PASSWORD, startLab } from './notifications-lab.mjs';

const mode = (process.env.LAB_FCM || 'simulado').toLowerCase();
const port = Number(process.env.LAB_PORT) || 3300;
if (!['simulado', 'real'].includes(mode)) {
  console.error('LAB_FCM deve ser "simulado" ou "real".');
  process.exit(1);
}
// RESENHA_LAB=1: limites de teste do laboratório (só fora de produção); DATABASE_URL vazia: nunca Neon
const env = { DATABASE_URL: '', NODE_ENV: 'development', RESENHA_LAB: '1' };
if (mode === 'simulado') Object.assign(env, { FCM_SIMULATED: '1', FCM_ENABLED: '' });
else {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!process.env.FCM_PROJECT_ID || !file || !existsSync(file)) {
    console.error('Modo real: defina FCM_PROJECT_ID e GOOGLE_APPLICATION_CREDENTIALS (caminho de um arquivo que exista). Nada foi iniciado.');
    process.exit(1);
  }
  Object.assign(env, { FCM_ENABLED: '1', FCM_SIMULATED: '' });
}

let lab;
try {
  lab = await startLab({ port, seed: process.env.LAB_SEED === 'none' ? 'empty' : 'full', env, dataRoot: LAB_DATA_ROOT });
} catch (e) {
  console.error(`\n${e.message}`);
  process.exit(1);
}
const ips = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);
console.log(`\nLaboratório do app Android pronto — FCM ${mode === 'real' ? 'REAL (teste autorizado: envia pelo Firebase)' : 'SIMULADO (nada sai para o Google)'}; banco descartável do laboratório.`);
console.log(`  No computador: ${lab.base}/app`);
for (const ip of ips) console.log(`  No celular (mesma Wi-Fi): http://${ip}:${port}/app   → gere o APK LAB com -PlabUrl=http://${ip}:${port}/app`);
console.log(`  Equipe: "equipe" ou "fundador"; comuns: ana, bia, caio, dani — senha "${LAB_PASSWORD}" (só vale neste laboratório)`);
console.log(`  Banco descartável (fora do %TEMP%): ${lab.dataDir}`);
console.log('  Para parar: Ctrl+C\n');
const stop = () => {
  lab.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
lab.server.on('exit', () => process.exit(1));
