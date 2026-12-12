/**
 * Deterministic Mulberry32 PRNG whose state is stored inside GameState.
 * Visual effects, camera sway, and dice trajectory variants must NEVER use this RNG.
 */
export function nextRng(state: number): { value: number; nextState: number } {
  let t = (state + 0x6d2b79f5) | 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

export function rollDie(state: number): { die: number; nextState: number } {
  const { value, nextState } = nextRng(state);
  return { die: Math.floor(value * 6) + 1, nextState };
}

export function shuffleDeterministic<T>(
  items: readonly T[],
  rngState: number,
): { shuffled: T[]; nextState: number } {
  const arr = [...items];
  let state = rngState;
  for (let i = arr.length - 1; i > 0; i--) {
    const res = nextRng(state);
    state = res.nextState;
    const j = Math.floor(res.value * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return { shuffled: arr, nextState: state };
}
