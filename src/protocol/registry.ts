import type { ProtocolAdapter } from './adapter';
import { jbdAdapter } from './jbd';

/** Add new adapters here. An adapter stays 'unverified' until proven on real hardware. */
export const ADAPTERS: ProtocolAdapter[] = [jbdAdapter];

export function findAdapters(info: { name?: string; services: string[] }): ProtocolAdapter[] {
  return ADAPTERS.filter((a) => a.matches(info));
}

export function adapterById(id: string): ProtocolAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id);
}
