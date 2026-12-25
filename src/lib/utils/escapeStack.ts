interface EscapeEntry {
  id: string;
  dismiss: () => void;
}

const stack: EscapeEntry[] = [];

export function registerEscapeHandler(id: string, dismiss: () => void): () => void {
  const existingIdx = stack.findIndex((entry) => entry.id === id);
  if (existingIdx !== -1) {
    stack.splice(existingIdx, 1);
  }
  stack.push({ id, dismiss });
  return () => {
    const idx = stack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      stack.splice(idx, 1);
    }
  };
}

export function dismissTopEscapeHandler(): boolean {
  const top = stack.pop();
  if (!top) return false;
  top.dismiss();
  return true;
}

export function getEscapeStackSize(): number {
  return stack.length;
}

export function clearEscapeStack(): void {
  stack.length = 0;
}
