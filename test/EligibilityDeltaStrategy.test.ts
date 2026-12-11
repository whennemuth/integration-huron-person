/**
 * EligibilityDeltaStrategy (src/delta-strategy/decorators/Eligibility.ts): people the data mapper found ineligible
 * (an __ineligible field) never reach the underlying delta. Those with a live baseline record are deactivated (the
 * delta's removed list) and, once that succeeds, marked DELETED: in the baseline; the rest are left out, with no
 * API call and no hash written. A bulk reset (`target`) looks up those with no live record and deactivates any the
 * target has.
 */
import { CrudOperation, DeltaStorage, DeltaStrategy, FieldSet } from 'integration-core';
import { Config } from '../src/config/Config';
import { EligibilityDeltaStrategy } from '../src/delta-strategy/decorators/Eligibility';
import { PushedChanges } from '../src/delta-strategy/PushedChanges';
import { TargetExistence } from '../src/delta-strategy/PersonTargetLookup';
import { PreviousStateSource } from '../src/delta-strategy/PreviousStateSource';

const eligible = (id: string, hash = `h-${id}`): FieldSet =>
  ({ fieldValues: [ { sourceIdentifier: id }, { firstName: 'Pat' } ], hash });
const ineligible = (id: string, reason = 'No person type', hash = `h-${id}`): FieldSet =>
  ({ fieldValues: [ { sourceIdentifier: id }, { firstName: 'Pat' }, { __ineligible: reason } ], hash });
const stored = (id: string, hash: string): FieldSet => ({ fieldValues: [ { sourceIdentifier: id } ], hash });
const ids = (fieldSets: FieldSet[] = []) => fieldSets.map(fs => fs.fieldValues[0].sourceIdentifier);

const s3Config = { integration: { clientId: 'c' }, storage: { type: 's3', config: {} } } as unknown as Config;
const inputUtils = { getPrimaryKeys: () => new Set([ 'sourceIdentifier' ]) };

describe('EligibilityDeltaStrategy', () => {
  let base: jest.Mocked<DeltaStrategy>;
  let baseStorage: jest.Mocked<DeltaStorage>;
  let pushedChanges: PushedChanges;
  let existenceOf: jest.Mock<Promise<TargetExistence>, [FieldSet]>;
  let markDeleted: jest.Mock;
  /** The baseline records, by person */
  let baseline: Map<string, string>;

  const build = (options: { previousStateSource?: PreviousStateSource, dynamoDb?: boolean } = {}) => {
    const { previousStateSource = 'storage-then-target', dynamoDb = false } = options;
    return new EligibilityDeltaStrategy(base, {
      config: s3Config, previousStateSource, pushedChanges,
      targetLookup: { existenceOf },
      ...(dynamoDb ? { markDeleted } : {})
    });
  };

  const computeDelta = (strategy: EligibilityDeltaStrategy, currentFieldSets: FieldSet[]) =>
    strategy.computeDelta({ storage: baseStorage, currentFieldSets, inputUtils, clientId: 'c' });

  /** What the baseline write receives, given what EndToEnd would write for everyone */
  const writeBaseline = async (strategy: EligibilityDeltaStrategy, everyone: FieldSet[]) => {
    await strategy.storage.updatePreviousData({
      clientId: 'c', newPreviousData: everyone.map(fs => stored(fs.fieldValues[0].sourceIdentifier as string, fs.hash!)),
      primaryKeyFields: new Set([ 'sourceIdentifier' ])
    });
    const [[ { newPreviousData } ]] = baseStorage.updatePreviousData.mock.calls as any;
    return new Map<string, string>((newPreviousData as FieldSet[]).map(fs => [ fs.fieldValues[0].sourceIdentifier as string, fs.hash! ]));
  };

  const deactivationSucceeded = (fieldSet: FieldSet) => pushedChanges.recordSuccess(fieldSet, CrudOperation.DELETE);
  const deactivationFoundNobody = (fieldSet: FieldSet) => pushedChanges.recordNotInTarget(fieldSet);

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    baseline = new Map();
    baseStorage = {
      name: 'base', description: 'base',
      fetchPreviousData: jest.fn(async ({ limitTo = [] }) => limitTo
        .map((fs: FieldSet) => fs.fieldValues[0].sourceIdentifier as string)
        .filter((id: string) => baseline.has(id))
        .map((id: string) => stored(id, baseline.get(id)!))),
      wouldOverwritePreviousData: jest.fn(async () => true),
      updatePreviousData: jest.fn(async () => undefined)
    } as any;
    base = {
      parms: { clientId: 'c', config: {} }, storage: baseStorage,
      computeDelta: jest.fn(async ({ currentFieldSets }) => ({ added: currentFieldSets, updated: [], removed: [] }))
    } as any;
    pushedChanges = new PushedChanges();
    existenceOf = jest.fn(async (_person: FieldSet) => 'absent' as TargetExistence);
    markDeleted = jest.fn(async (personIds: string[]) => ({ marked: personIds }));
  });
  afterEach(() => jest.restoreAllMocks());

  it('passes a run with no ineligible people straight through, reading no baseline records', async () => {
    const strategy = build();
    const delta = await computeDelta(strategy, [ eligible('U1'), eligible('U2') ]);

    expect(ids(delta.added)).toEqual([ 'U1', 'U2' ]);
    expect(baseStorage.fetchPreviousData).not.toHaveBeenCalled();
    expect(strategy.outcome()).toEqual({ ineligible: 0, deactivated: 0, notInTarget: 0, deactivationFailed: 0, leftOut: 0 });
  });

  it('gives the underlying strategy only the eligible people', async () => {
    await computeDelta(build(), [ eligible('U1'), ineligible('U2'), eligible('U3') ]);

    expect(ids(base.computeDelta.mock.calls[0][0].currentFieldSets)).toEqual([ 'U1', 'U3' ]);
  });

  describe('an ineligible person with a live baseline record', () => {
    beforeEach(() => baseline.set('U2', 'h-old'));

    it('is deactivated: passed to the target as a removal', async () => {
      const delta = await computeDelta(build(), [ eligible('U1'), ineligible('U2') ]);

      expect(ids(delta.added)).toEqual([ 'U1' ]);
      expect(ids(delta.removed)).toEqual([ 'U2' ]);
      expect(existenceOf).not.toHaveBeenCalled();
    });

    it('is marked DELETED: in the baseline once the deactivation succeeds', async () => {
      const strategy = build();
      const person = ineligible('U2', 'No person type', 'h-new');
      const delta = await computeDelta(strategy, [ eligible('U1'), person ]);
      deactivationSucceeded(delta.removed[0]);

      const written = await writeBaseline(strategy, [ eligible('U1'), person ]);

      expect(written.get('U1')).toBe('h-U1');
      expect(written.get('U2')).toBe('DELETED:h-old');
      expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 1, notInTarget: 0, deactivationFailed: 0, leftOut: 0 });
    });

    it('keeps their baseline record as it is when the deactivation fails, so the next run tries again', async () => {
      const strategy = build();
      const person = ineligible('U2', 'No person type', 'h-new');
      await computeDelta(strategy, [ person ]);

      const written = await writeBaseline(strategy, [ person ]);

      expect(written.get('U2')).toBe('h-old');
      expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 0, deactivationFailed: 1, leftOut: 0 });
    });

    it('replaces their record in a removal list the underlying strategy computed (an unchunked run)', async () => {
      base.computeDelta.mockResolvedValue({ added: [], updated: [], removed: [ stored('U2', 'h-old'), stored('U9', 'h-U9') ] });

      const delta = await computeDelta(build(), [ ineligible('U2') ]);

      expect(ids(delta.removed)).toEqual([ 'U9', 'U2' ]);
      expect(delta.removed[1].fieldValues).toContainEqual({ __ineligible: 'No person type' });
    });

    it('is deactivated in DynamoDB storage by markDeleted(), and left out of the baseline write', async () => {
      const strategy = build({ dynamoDb: true });
      const person = ineligible('U2');
      const delta = await computeDelta(strategy, [ eligible('U1'), person ]);
      deactivationSucceeded(delta.removed[0]);

      const written = await writeBaseline(strategy, [ eligible('U1'), person ]);

      expect([ ...written.keys() ]).toEqual([ 'U1' ]);
      expect(markDeleted).toHaveBeenCalledWith([ 'U2' ]);
    });

    it('is marked DELETED: when the target has no such person, so is not deactivated again', async () => {
      const strategy = build();
      const person = ineligible('U2', 'No person type', 'h-new');
      const delta = await computeDelta(strategy, [ person ]);
      deactivationFoundNobody(delta.removed[0]);

      const written = await writeBaseline(strategy, [ person ]);

      expect(written.get('U2')).toBe('DELETED:h-old');
      expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 1, deactivationFailed: 0, leftOut: 0 });
    });

    it('is marked in DynamoDB storage by markDeleted() when the target has no such person', async () => {
      const strategy = build({ dynamoDb: true });
      const delta = await computeDelta(strategy, [ ineligible('U2') ]);
      deactivationFoundNobody(delta.removed[0]);

      const written = await writeBaseline(strategy, [ ineligible('U2') ]);

      expect(written.size).toBe(0);
      expect(markDeleted).toHaveBeenCalledWith([ 'U2' ]);
    });

    it('is not marked in DynamoDB storage when the deactivation fails', async () => {
      const strategy = build({ dynamoDb: true });
      await computeDelta(strategy, [ ineligible('U2') ]);

      const written = await writeBaseline(strategy, [ ineligible('U2') ]);

      expect(written.size).toBe(0);
      expect(markDeleted).not.toHaveBeenCalled();
    });
  });

  describe('an ineligible person with no live baseline record', () => {
    it('is left out when they have no record: no removal, no lookup, no hash written', async () => {
      const strategy = build();
      const delta = await computeDelta(strategy, [ eligible('U1'), ineligible('U2') ]);

      expect(ids(delta.removed)).toEqual([]);
      expect(existenceOf).not.toHaveBeenCalled();
      const written = await writeBaseline(strategy, [ eligible('U1'), ineligible('U2') ]);
      expect([ ...written.keys() ]).toEqual([ 'U1' ]);
      expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 0, deactivationFailed: 0, leftOut: 1 });
    });

    it('is left out when their record is DELETED:, which stays as it is', async () => {
      baseline.set('U2', 'DELETED:h-old');
      const strategy = build();
      const delta = await computeDelta(strategy, [ ineligible('U2') ]);

      expect(ids(delta.removed)).toEqual([]);
      const written = await writeBaseline(strategy, [ ineligible('U2') ]);
      expect(written.get('U2')).toBe('DELETED:h-old');
    });

    it.each([ 'storage', 'storage-then-target' ] as PreviousStateSource[])(
      'is not looked up in the target (%s)', async previousStateSource => {
        await computeDelta(build({ previousStateSource }), [ ineligible('U2') ]);
        expect(existenceOf).not.toHaveBeenCalled();
      });
  });

  describe('a bulk reset (previousStateSource target)', () => {
    it.each([ [ 'exists', [ 'U2' ] ], [ 'unknown', [ 'U2' ] ], [ 'absent', [] ] ] as [TargetExistence, string[]][])(
      'deactivates an ineligible person with no record whom the target has (%s)', async (existence, removed) => {
        existenceOf.mockResolvedValue(existence);

        const delta = await computeDelta(build({ previousStateSource: 'target' }), [ ineligible('U2') ]);

        expect(existenceOf).toHaveBeenCalledTimes(1);
        expect(ids(delta.removed)).toEqual(removed);
      });

    it('writes no record for such a deactivation', async () => {
      existenceOf.mockResolvedValue('exists');
      const strategy = build({ previousStateSource: 'target' });
      const delta = await computeDelta(strategy, [ ineligible('U2') ]);
      deactivationSucceeded(delta.removed[0]);

      const written = await writeBaseline(strategy, [ ineligible('U2') ]);

      expect(written.size).toBe(0);
      expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 1, notInTarget: 0, deactivationFailed: 0, leftOut: 0 });
    });

    it('looks up a person whose record is DELETED:, and leaves the marker as it is', async () => {
      baseline.set('U2', 'DELETED:h-old');
      existenceOf.mockResolvedValue('exists');
      const strategy = build({ previousStateSource: 'target' });
      const delta = await computeDelta(strategy, [ ineligible('U2') ]);
      deactivationSucceeded(delta.removed[0]);

      const written = await writeBaseline(strategy, [ ineligible('U2') ]);

      expect(ids(delta.removed)).toEqual([ 'U2' ]);
      expect(written.get('U2')).toBe('DELETED:h-old');
    });

    it('deactivates a person with a live record without looking them up', async () => {
      baseline.set('U2', 'h-old');
      const delta = await computeDelta(build({ previousStateSource: 'target' }), [ ineligible('U2') ]);

      expect(existenceOf).not.toHaveBeenCalled();
      expect(ids(delta.removed)).toEqual([ 'U2' ]);
    });
  });

  it('reads the ineligible people\'s baseline records through the storage it is given, by primary key alone', async () => {
    await computeDelta(build(), [ ineligible('U2'), ineligible('U3') ]);

    expect(baseStorage.fetchPreviousData).toHaveBeenCalledWith({
      clientId: 'c', limitTo: [ { fieldValues: [ { sourceIdentifier: 'U2' } ] }, { fieldValues: [ { sourceIdentifier: 'U3' } ] } ]
    });
  });

  it('counts a run with every kind of ineligible person', async () => {
    baseline.set('U2', 'h-2');
    baseline.set('U3', 'h-3');
    baseline.set('U4', 'DELETED:h-4');
    const strategy = build();
    const delta = await computeDelta(strategy, [ eligible('U1'), ineligible('U2'), ineligible('U3'), ineligible('U4'), ineligible('U5') ]);
    deactivationSucceeded(delta.removed.find(fs => fs.fieldValues[0].sourceIdentifier === 'U2')!);

    expect(strategy.outcome()).toEqual({ ineligible: 4, deactivated: 1, notInTarget: 0, deactivationFailed: 1, leftOut: 2 });
  });

  it('counts nobody found in the target apart from the deactivated and the failed', async () => {
    baseline.set('U2', 'h-2');
    baseline.set('U3', 'h-3');
    baseline.set('U4', 'h-4');
    const strategy = build();
    const delta = await computeDelta(strategy, [ ineligible('U2'), ineligible('U3'), ineligible('U4') ]);
    const removed = (id: string) => delta.removed.find(fs => fs.fieldValues[0].sourceIdentifier === id)!;
    deactivationSucceeded(removed('U2'));
    deactivationFoundNobody(removed('U3'));

    expect(strategy.outcome()).toEqual({ ineligible: 3, deactivated: 1, notInTarget: 1, deactivationFailed: 1, leftOut: 0 });
    const written = await writeBaseline(strategy, [ ineligible('U2'), ineligible('U3'), ineligible('U4') ]);
    expect(written.get('U2')).toBe('DELETED:h-2');
    expect(written.get('U3')).toBe('DELETED:h-3');
    expect(written.get('U4')).toBe('h-4');
  });

  it('ignores a not-found deactivation of someone it did not deactivate', async () => {
    const strategy = build();
    await computeDelta(strategy, [ ineligible('U2') ]);
    deactivationFoundNobody(stored('U2', 'h'));

    expect(strategy.outcome()).toEqual({ ineligible: 1, deactivated: 0, notInTarget: 0, deactivationFailed: 0, leftOut: 1 });
  });

  it('passes every write through when the last delta had no ineligible people', async () => {
    const strategy = build();
    await computeDelta(strategy, [ eligible('U1') ]);

    const written = await writeBaseline(strategy, [ eligible('U1') ]);

    expect(written.get('U1')).toBe('h-U1');
  });
});
