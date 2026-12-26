import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MemoryStore, RecallService, recordOutcome } from '../src/index.ts';

test('recall rejects invalid limits and respects zero and positive limits', () => {
  const store = new MemoryStore({ dbPath: ':memory:' });
  store.init();
  try {
    const at = '2026-01-01T00:00:00.000Z';
    store.insertFact({ kind: 'fact', subjectKey: 'runtime', text: 'runtime ready', validFrom: at, writtenAt: at, confidence: 1 });
    recordOutcome(store, 'deploy', true, {}, at);
    const recall = new RecallService(store);
    for (const limit of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => recall.recallAsOf('runtime', at, limit), /limit/);
      assert.throws(() => store.queryFacts('runtime', at, undefined, limit), /limit/);
      assert.throws(() => store.queryExperiences('deploy', at, limit), /limit/);
    }
    assert.equal(recall.recallAsOf('runtime', at, 0).length, 0);
    assert.equal(store.queryExperiences('deploy', at, 0).length, 0);
    assert.equal(recall.recallAsOf('runtime', at, 1).length, 1);
    assert.equal(store.queryExperiences('deploy', at, 1).length, 1);
  } finally {
    store.close();
  }
});

test('recall enforces its contract with a three-argument queryFacts override', () => {
  class LegacyStore extends MemoryStore {
    public readonly timestamps: string[] = [];

    public override queryFacts(query: string, asOf: string, statuses?: Parameters<MemoryStore['queryFacts']>[2]) {
      this.timestamps.push(asOf);
      return super.queryFacts(query, asOf, statuses);
    }
  }

  const store = new LegacyStore({ dbPath: ':memory:' });
  store.init();
  try {
    const at = '2026-01-01T00:00:00.000Z';
    for (const subjectKey of ['alpha', 'beta']) {
      store.insertFact({ kind: 'fact', subjectKey, text: 'shared value', validFrom: at, writtenAt: at, confidence: 1 });
    }
    const recall = new RecallService(store, { nowUTC: () => '2026-01-01T00:00:00Z' });
    assert.equal(recall.recallNow('shared', 1).length, 1);
    assert.deepEqual(store.timestamps, [at]);
    assert.deepEqual(recall.recallAsOf('shared', at, 0), []);
    assert.throws(() => recall.recallNow('shared', -1), /limit/);
    assert.throws(() => recall.recallAsOf('shared', 'invalid', 0), /timestamp/);
    assert.deepEqual(store.timestamps, [at, at]);
  } finally {
    store.close();
  }
});

test('fact recall bounds store results after visibility and tie breaking', (t) => {
  const store = new MemoryStore({ dbPath: ':memory:' });
  store.init();
  try {
    const at = '2026-01-01T00:00:00.000Z';
    const later = '2026-02-01T00:00:00.000Z';
    const fact = { kind: 'fact' as const, validFrom: at, writtenAt: at, confidence: 1 };
    for (const subjectKey of ['alpha', 'beta', 'gamma', 'delta']) {
      store.insertFact({ ...fact, subjectKey, text: 'shared value' });
    }
    store.insertFact({ ...fact, subjectKey: 'alpha', text: 'shared shared' }); // flagged
    store.insertFact({ ...fact, subjectKey: 'beta', text: 'new value', validFrom: later });

    const recall = new RecallService(store, { nowUTC: () => later });
    const reads = t.mock.method(store, 'queryFacts');
    for (const time of [at, later]) {
      const all = store.queryFacts('shared', time);
      assert.equal(all.length, time === at ? 4 : 3);
      assert.deepEqual(all.map(row => row.id), all.map(row => row.id).sort());
      for (const limit of [0, 1, 2, Number.MAX_SAFE_INTEGER]) {
        const expected = all.slice(0, limit);
        const results = recall.recallAsOf('shared', time, limit);
        assert.deepEqual(results, expected.map((memory, i) => ({ memory, rank: i + 1 })));
        assert.deepEqual(reads.mock.calls.at(-1)?.result, expected);
      }
    }
    assert.equal(recall.review('shared').length, 1);
  } finally {
    store.close();
  }
});
