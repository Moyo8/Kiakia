/** One line in the privacy receipt: every AI call, where it ran, and what it saw. */
export interface LedgerEntry {
  id: number;
  at: Date;
  step: 'Import' | 'Shield' | 'Explain' | 'Follow-up' | 'Voice' | 'Deadlines' | 'Scam check' | 'Reply';
  where: 'device' | 'cloud';
  detail: string;
  /** Characters sent off the device (0 when on-device). */
  sentChars: number;
  /** Estimated mobile data used by a cloud call. */
  dataBytes?: number;
  /** Estimated data an on-device answer saved (what the cloud call would have cost). */
  savedBytes?: number;
  /** Number of private details replaced by placeholders before this call. */
  withheld: number;
  /** Exactly what left the device, for inspection. */
  payload?: string;
}

let nextId = 1;
export const newEntry = (e: Omit<LedgerEntry, 'id' | 'at'>): LedgerEntry => ({
  ...e,
  id: nextId++,
  at: new Date(),
});
