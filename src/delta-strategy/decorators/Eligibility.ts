import { DeltaResult, DeltaStorage, DeltaStrategy, DeltaStrategyParams, DynamoDBConfig, DynamoDBDeltaStorage, FieldSet, isDeletedHash, toDeletedHash } from 'integration-core';
import { Config } from '../../config/Config';
import { isDynamoDbStorage } from '../../config/StorageOverrides';
import { ineligibilityReasonOf } from '../../data-mapper/DataMapperEligibility';
import { PersonTargetLookup, TargetExistence } from '../PersonTargetLookup';
import { PreviousStateSource } from '../PreviousStateSource';
import { PushedChanges } from '../PushedChanges';
import { loggableError } from '../../LoggableError';

/**
 * What became of the ineligible people of one run (EligibilityDeltaStrategy). Every one of them is either
 * left out or a deactivation; a deactivation succeeded, found nobody in the target, or failed.
 */
export type IneligibleOutcome = {
  /** People the data mapper found ineligible (DataMapperEligibility) */
  ineligible: number;
  /** Ineligible people deactivated in the target this run */
  deactivated: number;
  /**
   * Ineligible people whose deactivation found nobody in the target (deleted there by other means): nothing is
   * left to deactivate, so their baseline record is marked DELETED: as for a deactivation. The push still counts
   * them as failures.
   */
  notInTarget: number;
  /** Ineligible people whose deactivation failed: their baseline record is left as it is, for the next run */
  deactivationFailed: number;
  /** Ineligible people with nothing to deactivate: no API call, and no hash written */
  leftOut: number;
};

/** Looks a person up in the target (PersonTargetLookup) */
export type TargetExistenceLookup = { existenceOf(person: FieldSet): Promise<TargetExistence> };

export type EligibilityDeltaStrategyParams = {
  config: Config;
  previousStateSource: PreviousStateSource;
  /**
   * Told of each successful push (HuronPersonDataTarget's pushRecorder), deactivations included, and of each
   * deactivation that found nobody in the target
   */
  pushedChanges: PushedChanges;
  /** For a bulk reset's lookups of the ineligible people with no live baseline record */
  lookupPersonInTargetSystemCache?: (person: FieldSet | string) => Promise<any>;
  /** Replaces the PersonTargetLookup built from config and lookupPersonInTargetSystemCache (tests) */
  targetLookup?: TargetExistenceLookup;
  /**
   * Marks people deleted in DynamoDB storage. Defaults to DynamoDBDeltaStorage.markDeleted() on a storage built
   * from config.storage when it is DynamoDB storage, and DRY_RUN is not true.
   */
  markDeleted?: (personIds: string[]) => Promise<{ marked: string[] }>;
};

type IneligiblePerson = {
  key: string;
  reason: string;
  /** The person's baseline record, if they have one */
  stored?: FieldSet;
  /** Whether they are in this run's removed list, to be deactivated */
  deactivate: boolean;
};

/**
 * Keeps people the data mapper found ineligible for the sync (DataMapperEligibility: no person type, or no
 * single bu.edu University email from VDS, or an excluded one) out of the delta, as if they were not in the
 * source, and deactivates those the target has from the sync. Each ineligible person:
 * - with a baseline record that is not DELETED:-marked (the sync put them in the target): deactivated (a soft
 *   delete, passed to the data target in the delta's removed list). A successful deactivation marks the record
 *   DELETED:, so the person is not deactivated again, and is reactivated (UPDATED) if they become eligible. So
 *   does one that fails only because the target has no such person (deleted there by other means: nothing is
 *   left to deactivate, and retrying would fail every run). Any other failure leaves the record as it is, so the
 *   next run tries again.
 * - with no baseline record, or a DELETED: one: nothing (no API call, no hash written). In a bulk reset
 *   (previousStateSource `target`), they are looked up in the target first, and deactivated if they are there.
 *   No record is written for such a deactivation: a person with no record who becomes eligible is looked up and
 *   updated (reactivated), not created.
 *
 * Works in every run, chunked or not and whatever the previous state source: it needs no removals from the
 * delta (chunked runs have none), only the ineligible people's own baseline records. The decorators below it
 * (StorageThenTargetDeltaStrategy, UpsertDeltaStrategy, ...) never see the ineligible people, so they look none
 * of them up in the target.
 *
 * Its storage (EligibilityStorage) writes the baseline accordingly, whatever the run's own write would have
 * been for an ineligible person (EndToEnd writes a record for everyone it parsed):
 * - DELETED: marker for a successful deactivation: in DynamoDB storage by markDeleted() (with deletedAt and a
 *   DELETED history record, as deferred deletes leave it); elsewhere written into the record's hash.
 * - Any other ineligible person with a baseline record: the record as it is (DynamoDB storage: not written).
 * - An ineligible person with no record: none.
 *
 * Results: outcome() after the push.
 */
export class EligibilityDeltaStrategy implements DeltaStrategy {
  parms: DeltaStrategyParams;
  private readonly targetLookup: TargetExistenceLookup;
  private readonly eligibilityStorage: EligibilityStorage;
  private ineligiblePeople = new Map<string, IneligiblePerson>();
  private primaryKeyFields?: Set<string>;

  constructor(private readonly underlyingStrategy: DeltaStrategy, private readonly params: EligibilityDeltaStrategyParams) {
    const { config, lookupPersonInTargetSystemCache, targetLookup } = params;
    this.parms = underlyingStrategy.parms;
    this.targetLookup = targetLookup ?? new PersonTargetLookup(config, lookupPersonInTargetSystemCache);
    this.eligibilityStorage = new EligibilityStorage(() => this.underlyingStrategy.storage, this);
  }

  get storage(): DeltaStorage {
    return this.eligibilityStorage;
  }

  public async computeDelta(params: {
    storage: DeltaStorage;
    currentFieldSets: FieldSet[];
    inputUtils: any;
    clientId: string;
  }): Promise<DeltaResult> {
    const { storage, currentFieldSets, inputUtils, clientId } = params;
    const primaryKeyFields: Set<string> = inputUtils?.getPrimaryKeys?.() ?? new Set<string>();
    this.primaryKeyFields = primaryKeyFields;
    this.ineligiblePeople = new Map();

    const eligible: FieldSet[] = [];
    const ineligible: { fieldSet: FieldSet, key: string, reason: string }[] = [];
    for (const fieldSet of currentFieldSets) {
      const reason = ineligibilityReasonOf(fieldSet);
      const key = PushedChanges.primaryKeyOf(fieldSet, primaryKeyFields);
      if (reason && key) {
        ineligible.push({ fieldSet, key: key.value, reason });
      }
      else {
        if (reason) {
          console.warn(`EligibilityDeltaStrategy: an ineligible person has no primary key, so is left out (${reason})`);
          continue;
        }
        eligible.push(fieldSet);
      }
    }

    if (ineligible.length === 0) {
      return this.underlyingStrategy.computeDelta(params);
    }

    const result: DeltaResult = await this.underlyingStrategy.computeDelta({ ...params, currentFieldSets: eligible });

    // The ineligible people's own baseline records
    const keyField = PushedChanges.primaryKeyOf(ineligible[0].fieldSet, primaryKeyFields)!.field;
    const limitTo: FieldSet[] = ineligible.map(({ key }) => ({ fieldValues: [ { [keyField]: key } ] }));
    const storedByKey = new Map<string, FieldSet>();
    for (const stored of await storage.fetchPreviousData({ clientId, limitTo })) {
      const key = PushedChanges.primaryKeyOf(stored, primaryKeyFields);
      if (key && this.isIneligibleKey(key.value, ineligible)) {
        storedByKey.set(key.value, stored);
      }
    }

    const toDeactivate: FieldSet[] = [];
    const reasons = new Map<string, number>();
    for (const { fieldSet, key, reason } of ineligible) {
      const stored = storedByKey.get(key);
      const live = !!stored?.hash && !isDeletedHash(stored.hash);
      let deactivate = live;
      if (!live && this.params.previousStateSource === 'target') {
        // A bulk reset reaches the people in the target with no live baseline record
        deactivate = (await this.targetLookup.existenceOf(fieldSet)) !== 'absent';
      }
      if (deactivate) {
        toDeactivate.push(fieldSet);
      }
      this.ineligiblePeople.set(key, { key, reason, stored, deactivate });
      const tally = reason.split(':')[0];
      reasons.set(tally, (reasons.get(tally) ?? 0) + 1);
    }

    const isIneligible = (fieldSet: FieldSet) => {
      const key = PushedChanges.primaryKeyOf(fieldSet, primaryKeyFields);
      return !!key && this.ineligiblePeople.has(key.value);
    };

    console.log(`EligibilityDeltaStrategy: ${ineligible.length} ineligible person(s) left out of the delta ` +
      `(${[...reasons.entries()].map(([reason, count]) => `${reason}: ${count}`).join('; ')}); ` +
      `${toDeactivate.length} to deactivate in the target, ${ineligible.length - toDeactivate.length} with nothing to deactivate`);

    return {
      added: result.added.filter(fs => !isIneligible(fs)),
      updated: (result.updated ?? []).filter(fs => !isIneligible(fs)),
      removed: [ ...result.removed.filter(fs => !isIneligible(fs)), ...toDeactivate ]
    };
  }

  private isIneligibleKey(key: string, ineligible: { key: string }[]): boolean {
    return ineligible.some(person => person.key === key);
  }

  /** The ineligible people of the last computeDelta(), by primary key value */
  get ineligibleByKey(): ReadonlyMap<string, IneligiblePerson> {
    return this.ineligiblePeople;
  }

  get keyFields(): Set<string> | undefined {
    return this.primaryKeyFields;
  }

  /** The primary key values of the ineligible people whose deactivation succeeded */
  deactivatedKeys(): Set<string> {
    return this.attemptedAmong(this.params.pushedChanges.deactivatedKeys(this.primaryKeyFields));
  }

  /** The primary key values of the ineligible people whose deactivation found nobody in the target */
  notInTargetKeys(): Set<string> {
    const deactivated = this.deactivatedKeys();
    const notInTarget = this.attemptedAmong(this.params.pushedChanges.notInTargetKeys(this.primaryKeyFields));
    return new Set([...notInTarget].filter(key => !deactivated.has(key)));
  }

  /** The primary key values of the ineligible people whose baseline record is to be marked DELETED: */
  markedDeletedKeys(): Set<string> {
    return new Set([...this.deactivatedKeys(), ...this.notInTargetKeys()]);
  }

  private attemptedAmong(keys: Set<string>): Set<string> {
    return new Set([...this.ineligiblePeople.values()]
      .filter(person => person.deactivate && keys.has(person.key))
      .map(person => person.key));
  }

  /** What became of the ineligible people of the last computeDelta(), once the push is done */
  outcome(): IneligibleOutcome {
    const people = [...this.ineligiblePeople.values()];
    const attempted = people.filter(person => person.deactivate).length;
    const deactivated = this.deactivatedKeys().size;
    const notInTarget = this.notInTargetKeys().size;
    return {
      ineligible: people.length,
      deactivated,
      notInTarget,
      deactivationFailed: attempted - deactivated - notInTarget,
      leftOut: people.length - attempted
    };
  }

  /** Marks people deleted in DynamoDB storage, or undefined when the storage is not DynamoDB (or DRY_RUN) */
  get dynamoDbMarkDeleted(): ((personIds: string[]) => Promise<{ marked: string[] }>) | undefined {
    const { markDeleted, config } = this.params;
    if (markDeleted) {
      return markDeleted;
    }
    if (!isDynamoDbStorage(config)) {
      return undefined;
    }
    if (`${process.env.DRY_RUN ?? ''}`.toLowerCase().trim() === 'true') {
      return async (personIds: string[]) => {
        console.log(`[DRY RUN] Would mark ${personIds.length} ineligible person(s) as deleted in DynamoDB hash storage`);
        return { marked: [] };
      };
    }
    // Built from the storage config: the strategy's storage is wrapped, and the wrappers expose only DeltaStorage
    const storage = new DynamoDBDeltaStorage(config.storage.config as DynamoDBConfig);
    return (personIds: string[]) => storage.markDeleted({ personIds });
  }
}

/**
 * EligibilityDeltaStrategy's storage: writes the baseline of the run's ineligible people as the strategy
 * describes, and everyone else's as the underlying storage would.
 */
export class EligibilityStorage implements DeltaStorage {

  constructor(private readonly underlying: () => DeltaStorage, private readonly strategy: EligibilityDeltaStrategy) { }

  get name(): string {
    return this.underlying().name;
  }

  get description(): string {
    return this.underlying().description;
  }

  fetchPreviousData(params: { clientId: string, limitTo?: FieldSet[] }): Promise<FieldSet[]> {
    return this.underlying().fetchPreviousData(params);
  }

  wouldOverwritePreviousData(clientId: string): Promise<boolean> {
    return this.underlying().wouldOverwritePreviousData(clientId);
  }

  async updatePreviousData(params: {
    clientId: string,
    newPreviousData: FieldSet[],
    primaryKeyFields?: Set<string>,
    failureCount?: number,
    cleanup?: boolean
  }): Promise<any> {
    const { strategy } = this;
    const ineligibleByKey = strategy.ineligibleByKey;
    if (ineligibleByKey.size === 0) {
      return this.underlying().updatePreviousData(params);
    }

    const primaryKeyFields = params.primaryKeyFields ?? strategy.keyFields;
    const deactivated = strategy.markedDeletedKeys();
    const markDeleted = strategy.dynamoDbMarkDeleted;

    const newPreviousData = (params.newPreviousData ?? []).filter(fieldSet => {
      const key = PushedChanges.primaryKeyOf(fieldSet, primaryKeyFields);
      return !key || !ineligibleByKey.has(key.value);
    });

    const toMarkDeleted: string[] = [];
    for (const { key, stored, deactivate } of ineligibleByKey.values()) {
      if (!stored?.hash) {
        continue; // No baseline record: none is written
      }
      const markNow = deactivate && deactivated.has(key) && !isDeletedHash(stored.hash);
      if (markDeleted) {
        // DynamoDB storage writes only what changes: leave the record out, and mark it after the write
        if (markNow) {
          toMarkDeleted.push(key);
        }
        continue;
      }
      newPreviousData.push(markNow ? { ...stored, hash: toDeletedHash(stored.hash) } : stored);
    }

    const result = await this.underlying().updatePreviousData({ ...params, newPreviousData });

    if (markDeleted && toMarkDeleted.length > 0) {
      try {
        const { marked } = await markDeleted(toMarkDeleted);
        console.log(`EligibilityStorage: marked ${marked.length} of ${toMarkDeleted.length} deactivated (or not in the target) ineligible person(s) as deleted`);
      }
      catch (error) {
        console.error(`EligibilityStorage: failed to mark ${toMarkDeleted.length} deactivated ineligible person(s) as deleted ` +
          `(they will be deactivated again next run):`, loggableError(error));
      }
    }
    return result;
  }
}
