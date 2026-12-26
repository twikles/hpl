// Ce qui doit survivre au démontage d'une note (Actualiser, autre onglet,
// bascule en sélection) : le brouillon et l'écriture en cours, par puuid.
import { rootOf, type Bridge } from "../../bridge";

export interface NoteMemory {
  drafts: Map<string, string>;
  writes: Map<string, Promise<unknown>>;
}

const memories = new WeakMap<Bridge, NoteMemory>();

export function noteMemory(bridge: Bridge): NoteMemory {
  let memory = memories.get(rootOf(bridge));
  if (!memory) {
    memory = { drafts: new Map(), writes: new Map() };
    memories.set(rootOf(bridge), memory);
  }
  return memory;
}
