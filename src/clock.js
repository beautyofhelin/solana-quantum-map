let frozen = null;

export function setClock(ms) {
  frozen = ms;
}

export function nowMs() {
  return frozen == null ? performance.now() : frozen;
}
