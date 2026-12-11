/**
 * EligibilityDeltaStrategy inside integration-core's EndToEnd, as HuronPersonIntegration.run() composes them: the
 * mapped people go through the parser, the delta and the push, and EndToEnd writes a baseline record for everyone
 * it parsed (restoring the previous hash of a failed push) before the eligibility storage has its say.
 */
import {
  BatchPushResult, BatchStatus, CrudOperation, DataTarget, DeltaResult, DeltaStorage, DeltaStrategy, EndToEnd, FieldSet,
  Input, PushAllParms, Status
} from 'integration-core';
import { Config } from '../src/config/Config';
import { EligibilityDeltaStrategy } from '../src/delta-strategy/decorators/Eligibility';
import { PushedChanges } from '../src/delta-strategy/PushedChanges';
import { isSoftDeleteNotInTarget, SOFT_DELETE_NOT_IN_TARGET } from '../src/data-target/PersonDataTargetDelete';

const fieldDefinitions = [
  { name: 'sourceIdentifier', type: 'string' as const, required: true, isPrimaryKey: true },
  { name: 'firstName', type: 'string' as const, required: true }
];

const person = (id: string, firstName: string, ineligible?: string): FieldSet => ({
  fieldValues: [ { sourceIdentifier: id }, { firstName }, ...(ineligible ? [ { __ineligible: ineligible } ] : []) ]
});

/** A baseline in memory, read by primary key and replaced by each write (as an unchunked file baseline is) */
class MemoryStorage implements DeltaStorage {
  name = 'memory';
  description = 'memory';
  constructor(public records: Map<string, string>) { }
  async fetchPreviousData(params: { clientId: string, limitTo?: FieldSet[] }): Promise<FieldSet[]> {
    const ids = params.limitTo
      ? params.limitTo.map(fs => `${fs.fieldValues.find(fv => 'sourceIdentifier' in fv)?.sourceIdentifier}`)
      : [ ...this.records.keys() ];
    return ids.filter(id => this.records.has(id)).map(id => ({ fieldValues: [ { sourceIdentifier: id } ], hash: this.records.get(id) }));
  }
  async wouldOverwritePreviousData(): Promise<boolean> {
    return true;
  }
  async updatePreviousData(params: { newPreviousData: FieldSet[] }): Promise<any> {
    this.records = new Map(params.newPreviousData
      .filter(fs => fs.hash)
      .map(fs => [ `${fs.fieldValues.find(fv => 'sourceIdentifier' in fv)?.sourceIdentifier}`, fs.hash! ]));
  }
}

/** A delta by stored hash, with no removals (as a chunked run's) */
const hashDelta = (storage: MemoryStorage): DeltaStrategy => ({
  parms: { clientId: 'c', config: {} as any },
  get storage() { return storage; },
  computeDelta: async ({ currentFieldSets }: { currentFieldSets: FieldSet[] }): Promise<DeltaResult> => {
    const added: FieldSet[] = [];
    const updated: FieldSet[] = [];
    for (const fs of currentFieldSets.filter(fs => fs.hash)) {
      // The parser sorts a person's fields, so the key is found by name
      const stored = storage.records.get(`${fs.fieldValues.find(fv => 'sourceIdentifier' in fv)?.sourceIdentifier}`);
      if (stored === undefined) added.push(fs);
      else if (stored !== fs.hash) updated.push(fs);
    }
    return { added, updated, removed: [] };
  }
} as any);

describe('EligibilityDeltaStrategy in EndToEnd', () => {
  let pushes: { id: string, crud: CrudOperation }[];
  let failing: Set<string>;
  /** People the target does not have: their soft delete fails as HuronPersonDataTargetDelete's does */
  let notInTarget: Set<string>;

  const run = async (people: FieldSet[], storage: MemoryStorage) => {
    const pushedChanges = new PushedChanges();
    const dataTarget = {
      pushAll: async ({ added = [], updated = [], removed = [] }: PushAllParms): Promise<BatchPushResult> => {
        const successes: any[] = [];
        const failures: any[] = [];
        const push = (records: FieldSet[], crud: CrudOperation) => {
          for (const record of records) {
            const id = `${record.fieldValues.find(fv => 'sourceIdentifier' in fv)?.sourceIdentifier}`;
            pushes.push({ id, crud });
            const absent = crud === CrudOperation.DELETE && notInTarget.has(id);
            const failed = failing.has(id) || absent;
            const result = { status: failed ? Status.FAILURE : Status.SUCCESS, message: absent ? SOFT_DELETE_NOT_IN_TARGET : '',
              timestamp: new Date(), primaryKey: [ { sourceIdentifier: id } ], crud };
            if (failed) {
              failures.push(result);
              // As HuronPersonDataTarget.pushAll() does
              if (isSoftDeleteNotInTarget(result)) {
                pushedChanges.recordNotInTarget(record);
              }
            } else {
              successes.push(result);
              pushedChanges.recordSuccess(record, crud);
            }
          }
        };
        push(added, CrudOperation.CREATE);
        push(updated, CrudOperation.UPDATE);
        push(removed, CrudOperation.DELETE);
        return { status: BatchStatus.SUCCESS, successes, failures, skipped: [], timestamp: new Date(), message: '' };
      }
    } as unknown as DataTarget;

    const eligibility = new EligibilityDeltaStrategy(hashDelta(storage), {
      config: { storage: { type: 'file' } } as unknown as Config, previousStateSource: 'storage-then-target', pushedChanges,
      targetLookup: { existenceOf: async () => 'absent' }
    });
    const input: Input = { fieldDefinitions, fieldSets: people };
    const result = await new EndToEnd({
      dataSource: { fetchRaw: async () => people } as any,
      dataMapper: { map: () => input } as any,
      dataTarget,
      deltaStrategy: eligibility
    }).execute();
    return { result, outcome: eligibility.outcome() };
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    pushes = [];
    failing = new Set();
    notInTarget = new Set();
  });
  afterEach(() => jest.restoreAllMocks());

  it('deactivates a synced person who became ineligible, marks them, and leaves out one never synced', async () => {
    const storage = new MemoryStorage(new Map());
    const first = await run([ person('U1', 'Ann'), person('U2', 'Bo') ], storage);
    expect(first.result.addedCount).toBe(2);
    const syncedHashOfU2 = storage.records.get('U2')!;
    pushes = [];

    const { result, outcome } = await run([ person('U1', 'Ann'), person('U2', 'Bo', 'No person type'), person('U3', 'Cy', 'No person type') ], storage);

    expect(pushes).toEqual([ { id: 'U2', crud: CrudOperation.DELETE } ]);
    expect(result.removedCount).toBe(1);
    expect(outcome).toEqual({ ineligible: 2, deactivated: 1, notInTarget: 0, deactivationFailed: 0, leftOut: 1 });
    expect(storage.records.get('U2')).toBe(`DELETED:${syncedHashOfU2}`);
    expect(storage.records.has('U3')).toBe(false);
    expect(storage.records.has('U1')).toBe(true);
  });

  it('does not deactivate them again, and reactivates them (UPDATE) once they are eligible again', async () => {
    const storage = new MemoryStorage(new Map());
    await run([ person('U2', 'Bo') ], storage);
    await run([ person('U2', 'Bo', 'No person type') ], storage);
    pushes = [];

    await run([ person('U2', 'Bo', 'No person type') ], storage);
    expect(pushes).toEqual([]);

    await run([ person('U2', 'Bo') ], storage);
    expect(pushes).toEqual([ { id: 'U2', crud: CrudOperation.UPDATE } ]);
    expect(storage.records.get('U2')!.startsWith('DELETED:')).toBe(false);
  });

  it('marks the record of a person the target no longer has, and does not try again next run', async () => {
    const storage = new MemoryStorage(new Map());
    await run([ person('U2', 'Bo') ], storage);
    const syncedHash = storage.records.get('U2');
    notInTarget.add('U2');

    const { result, outcome } = await run([ person('U2', 'Bo', 'No person type') ], storage);

    expect(outcome).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 1, deactivationFailed: 0, leftOut: 0 });
    expect(result.failureCount).toBe(1); // The push still counts it as a failure
    expect(storage.records.get('U2')).toBe(`DELETED:${syncedHash}`);
    pushes = [];
    await run([ person('U2', 'Bo', 'No person type') ], storage);
    expect(pushes).toEqual([]);
  });

  it('keeps the record unmarked when the deactivation fails, and tries again next run', async () => {
    const storage = new MemoryStorage(new Map());
    await run([ person('U2', 'Bo') ], storage);
    const syncedHash = storage.records.get('U2');
    failing.add('U2');

    const { outcome } = await run([ person('U2', 'Bo', 'No person type') ], storage);

    expect(outcome).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 0, deactivationFailed: 1, leftOut: 0 });
    expect(storage.records.get('U2')).toBe(syncedHash);
    failing.clear();
    pushes = [];
    await run([ person('U2', 'Bo', 'No person type') ], storage);
    expect(pushes).toEqual([ { id: 'U2', crud: CrudOperation.DELETE } ]);
  });

  it('deactivates a person whose record hash would not change: eligibility does not depend on a hashed field', async () => {
    const storage = new MemoryStorage(new Map());
    await run([ person('U2', 'Bo') ], storage);
    pushes = [];

    // Same hashed fields (the reason is not hashed): a delta by hash alone would see no change
    await run([ person('U2', 'Bo', 'Email is an excluded address (met@bu.edu)') ], storage);

    expect(pushes).toEqual([ { id: 'U2', crud: CrudOperation.DELETE } ]);
  });
});
