// uuidv4 do cliente: formato UUID v4, com crypto.randomUUID (contexto seguro) e SEM ele (HTTP não seguro, Android LAB), sem Math.random.
import { uuidv4 } from '../client/src/lib/uuid.ts';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const assert = (c: boolean, m: string) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const proto = Object.getPrototypeOf(globalThis.crypto);
const original = Object.getOwnPropertyDescriptor(proto, 'randomUUID');

assert(typeof globalThis.crypto.randomUUID === 'function', 'ambiente de teste tem randomUUID (contexto seguro)');
assert(V4.test(uuidv4()), 'contexto seguro: UUID v4 válido');
console.log('✓ contexto seguro: usa crypto.randomUUID e devolve UUID v4');

Object.defineProperty(proto, 'randomUUID', { value: undefined, configurable: true });
const realMath = Math.random;
Math.random = () => {
  throw new Error('Math.random não pode ser usado para ids');
};
try {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const id = uuidv4();
    assert(V4.test(id), `contexto inseguro: UUID v4 válido (${id})`);
    seen.add(id);
  }
  assert(seen.size === 2000, 'contexto inseguro: sem repetição em 2000 ids');
} finally {
  Math.random = realMath;
  if (original) Object.defineProperty(proto, 'randomUUID', original);
}
console.log('✓ contexto HTTP não seguro (sem randomUUID): UUID v4 por getRandomValues, sem Math.random, sem repetição');
console.log('\nTUDO CERTO (uuid)');
