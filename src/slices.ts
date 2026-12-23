// Conta longa em fatias: devolve o processo de tempos em tempos, pra janela e a IA não ficarem esperando.
const TURN = 40;

export const breathe = () => new Promise<void>((done) => setImmediate(done));

// De uma vez só.
export function atOnce<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

// Em fatias. "stop" abandona a conta no meio (devolve undefined).
export async function inSlices<T>(work: Generator<void, T>, stop: () => boolean = () => false): Promise<T | undefined> {
  let start = performance.now();
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
    if (performance.now() - start < TURN) continue;
    await breathe();
    if (stop()) return undefined;
    start = performance.now();
  }
}
