import Dexie, { type EntityTable } from 'dexie';
export type SessionKind = 'night' | 'nap';
export interface SleepSession {
  id?: number;
  date: string;
  kind: SessionKind;
  startTime: string;
  endTime: string;
  /** Absolute instants for imported records; absent on legacy and manually entered sessions. */
  startAt?: string;
  endAt?: string;
  latencyMin: number;
  awakeMin: number;
  durationMin: number;
  quality: number | null;
  rested: number | null;
  note: string;
  createdAt: string;
  updatedAt: string;
}
class SleepDatabase extends Dexie {
  sessions!: EntityTable<SleepSession, 'id'>;
  constructor() {
    super('sleep-os');
    this.version(1).stores({ sessions: '++id, date, kind, [date+kind], createdAt' });
  }
}
export const db = new SleepDatabase();
