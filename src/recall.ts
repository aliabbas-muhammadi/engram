import { MemoryStore } from './store.ts';
import { type Clock, systemClock } from './clock.ts';
import { assertIsoUtcTimestamp, assertRecallLimit } from './utils.ts';
import type { MemoryRecord } from './types.ts';

export interface RecallCandidate {
  memory: MemoryRecord;
  rank: number;
}

export class RecallService {
  private readonly store: MemoryStore;
  private readonly clock: Clock;

  public constructor(store: MemoryStore, clock?: Clock) {
    this.store = store;
    this.clock = clock ?? systemClock;
  }

  public recallAsOf(query: string, asOf: string, limit = 1): RecallCandidate[] {
    assertRecallLimit(limit);
    const canonicalAsOf = assertIsoUtcTimestamp(asOf).value;

    const rows = this.store.queryFacts(query, canonicalAsOf, ['active', 'contextual'], limit);
    // Older queryFacts overrides may ignore the optional fourth argument.
    const bounded = rows.length > limit ? rows.slice(0, limit) : rows;
    return bounded.map((memory, idx) => ({
      memory,
      rank: idx + 1
    }));
  }

  public recallNow(query: string, limit = 1): RecallCandidate[] {
    return this.recallAsOf(query, this.clock.nowUTC(), limit);
  }

  public detectContradictions(query: string): ReturnType<MemoryStore['detectContradictions']> {
    return this.store.detectContradictions(query, this.clock.nowUTC(), { mode: 'governed' });
  }

  public review(query: string): MemoryRecord[] {
    return this.store.queryFacts(query, this.clock.nowUTC(), ['flagged']);
  }
}
