import * as fs from 'fs';
import * as path from 'path';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { TestEnvironment } from 'integration-core';
import { AbstractChunkProcessor, ChunkProcessorConfig } from './AbstractChunkProcessor';
import { loggableError } from '../../LoggableError';
import { isEmpty, isNotEmpty } from '../../Utils';
import { parseCdmDate, qualifiesAsAffiliate } from '../../data-mapper/DataMapperOrgAffiliate';

/**
 * ChunkGuestUntilSurvey scans the chunk files of a sync run (by default the most recent one) for
 * affiliateInfo.guestUntil values, to see what format CDM sends them in and how many people have one.
 *
 * It exists because the affiliate rule (DataMapperOrgAffiliate.qualifiesAsAffiliate: affiliateType
 * not null and guestUntil blank or >= today) reads guestUntil with parseCdmDate, which assumes
 * YYYYMMDD (as CDM sends its other dates) or YYYY-MM-DD; no sample record carried a value to confirm
 * it. The report groups the values by shape (digits shown as 9: '20261231' is '99999999'), says how
 * many of each shape parseCdmDate reads, and counts the people who qualify as affiliates.
 * assignmentEndDate is surveyed alongside, since CDM documents it with the same source field.
 *
 * Uses the Template Method pattern from AbstractChunkProcessor:
 * 1. Find the run directory: KEY if given, else the latest chunks/{syncType}/{timestamp}/ directory
 * 2. Select personid, affiliateType, guestUntil and assignmentEndDate from every record of every file
 * 3. Tally them (GuestUntilTally)
 * 4. Log a summary and write the full report to a local file
 *
 * Environment Variables:
 * - CHUNK_GUEST_UNTIL_SURVEY_BUCKET: The S3 bucket containing the chunk files
 * - CHUNK_GUEST_UNTIL_SURVEY_KEY: Optional. A run directory (ending with '/') or a single chunk file.
 *   Blank: the most recent run of SYNC_TYPE.
 * - CHUNK_GUEST_UNTIL_SURVEY_SYNC_TYPE: The sync type whose latest run is surveyed (default 'person-full')
 * - CHUNK_GUEST_UNTIL_SURVEY_REGION: The AWS region of the bucket (default 'us-east-2')
 * - CHUNK_GUEST_UNTIL_SURVEY_OUTPUT_FILE: Where the report is saved (default ./data/chunk-guest-until-survey.json)
 */

/** The fields selected from each chunk record */
export type GuestUntilRecord = {
  personid?: string;
  affiliateType?: any;
  guestUntil?: any;
  assignmentEndDate?: any;
};

export type ShapeTally = {
  shape: string;
  count: number;
  /** How many of these values parseCdmDate reads as a date */
  parseable: number;
  examples: { personid?: string; value: any }[];
};

export type GuestUntilReport = {
  surveyedAt: string;
  runDirectory?: string;
  filesProcessed: number;
  records: number;
  unreadableLines: number;
  affiliateType: {
    withAffiliateType: number;
    values: Record<string, number>;
  };
  guestUntil: {
    blank: number;
    nonBlank: number;
    nonBlankWithoutAffiliateType: number;
    parseable: number;
    unparseable: number;
    todayOrLater: number;
    past: number;
    shapes: ShapeTally[];
  };
  assignmentEndDate: {
    nonBlank: number;
    sameAsGuestUntil: number;
    shapes: ShapeTally[];
  };
  affiliates: {
    /** People qualifiesAsAffiliate accepts */
    qualifying: number;
    /** Of those, the ones with a guestUntil (today or later) */
    qualifyingWithGuestUntil: number;
  };
};

const MAX_EXAMPLES = 5;

/**
 * The shape of a value: every digit shown as 9, everything else as it is ('2026-12-31' -> '9999-99-99').
 * Non-strings are shown as their type, e.g. '<number>'.
 */
export const valueShape = (value: any): string => {
  if (typeof value === 'string') return value.replace(/\d/g, '9');
  return `<${value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value}>`;
};

/** Counts values by shape, with a few examples of each */
class ShapeCounter {
  private shapes = new Map<string, ShapeTally>();

  add(value: any, personid?: string): void {
    const shape = valueShape(value);
    let tally = this.shapes.get(shape);
    if ( ! tally) {
      tally = { shape, count: 0, parseable: 0, examples: [] };
      this.shapes.set(shape, tally);
    }
    tally.count++;
    if (parseCdmDate(value)) tally.parseable++;
    if (tally.examples.length < MAX_EXAMPLES) tally.examples.push({ personid, value });
  }

  /** Most common shape first */
  list(): ShapeTally[] {
    return Array.from(this.shapes.values()).sort((a, b) => b.count - a.count || a.shape.localeCompare(b.shape));
  }
}

/**
 * Tallies the affiliate fields of chunk records. Kept apart from the S3 processing so it can be
 * tested on its own.
 */
export class GuestUntilTally {
  private records = 0;
  private withAffiliateType = 0;
  private affiliateTypeValues = new Map<string, number>();
  private guestUntilBlank = 0;
  private guestUntilNonBlank = 0;
  private guestUntilWithoutType = 0;
  private parseable = 0;
  private todayOrLater = 0;
  private past = 0;
  private guestUntilShapes = new ShapeCounter();
  private assignmentEndDateNonBlank = 0;
  private assignmentEndDateSame = 0;
  private assignmentEndDateShapes = new ShapeCounter();
  private qualifying = 0;
  private qualifyingWithGuestUntil = 0;
  private today: Date;

  constructor(private currentDate: Date = new Date()) {
    this.today = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
  }

  add(record: GuestUntilRecord): void {
    const { personid, affiliateType, guestUntil, assignmentEndDate } = record;
    this.records++;

    const types = (Array.isArray(affiliateType) ? affiliateType : [ affiliateType ]).filter(type => isNotEmpty(type));
    const hasType = types.length > 0;
    if (hasType) {
      this.withAffiliateType++;
      for (const type of types) {
        const key = `${type}`.trim();
        this.affiliateTypeValues.set(key, (this.affiliateTypeValues.get(key) ?? 0) + 1);
      }
    }

    let guestUntilDate: Date | null = null;
    if (isEmpty(guestUntil)) {
      this.guestUntilBlank++;
    }
    else {
      this.guestUntilNonBlank++;
      if ( ! hasType) this.guestUntilWithoutType++;
      this.guestUntilShapes.add(guestUntil, personid);
      guestUntilDate = parseCdmDate(guestUntil);
      if (guestUntilDate) {
        this.parseable++;
        if (guestUntilDate >= this.today) this.todayOrLater++; else this.past++;
      }
    }

    if (isNotEmpty(assignmentEndDate)) {
      this.assignmentEndDateNonBlank++;
      if (assignmentEndDate === guestUntil) this.assignmentEndDateSame++;
      this.assignmentEndDateShapes.add(assignmentEndDate, personid);
    }

    // Only a blank or readable guestUntil is passed on: qualifiesAsAffiliate logs every unreadable one,
    // which this survey already counts, and rejects it.
    if (isEmpty(guestUntil) || guestUntilDate) {
      if (qualifiesAsAffiliate({ affiliateType, guestUntil }, this.currentDate)) {
        this.qualifying++;
        if (guestUntilDate) this.qualifyingWithGuestUntil++;
      }
    }
  }

  report(): Omit<GuestUntilReport, 'surveyedAt' | 'runDirectory' | 'filesProcessed' | 'unreadableLines'> {
    return {
      records: this.records,
      affiliateType: {
        withAffiliateType: this.withAffiliateType,
        values: Object.fromEntries(Array.from(this.affiliateTypeValues.entries()).sort((a, b) => b[1] - a[1])),
      },
      guestUntil: {
        blank: this.guestUntilBlank,
        nonBlank: this.guestUntilNonBlank,
        nonBlankWithoutAffiliateType: this.guestUntilWithoutType,
        parseable: this.parseable,
        unparseable: this.guestUntilNonBlank - this.parseable,
        todayOrLater: this.todayOrLater,
        past: this.past,
        shapes: this.guestUntilShapes.list(),
      },
      assignmentEndDate: {
        nonBlank: this.assignmentEndDateNonBlank,
        sameAsGuestUntil: this.assignmentEndDateSame,
        shapes: this.assignmentEndDateShapes.list(),
      },
      affiliates: {
        qualifying: this.qualifying,
        qualifyingWithGuestUntil: this.qualifyingWithGuestUntil,
      },
    };
  }
}

/**
 * The most recent run directory of a sync type: the last chunks/{syncType}/{timestamp}/ prefix in the
 * bucket (ISO timestamps sort in time order). Undefined if there is none.
 */
export const findLatestRunDirectory = async (
  s3Client: S3Client, bucketName: string, syncType: string
): Promise<string | undefined> => {
  const parent = `chunks/${syncType}/`;
  const runs: string[] = [];
  let continuationToken: string | undefined;
  do {
    const response = await s3Client.send(new ListObjectsV2Command({
      Bucket: bucketName, Prefix: parent, Delimiter: '/', ContinuationToken: continuationToken
    }));
    for (const { Prefix } of response.CommonPrefixes ?? []) {
      if (Prefix) runs.push(Prefix);
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return runs.sort().pop();
};

export type ChunkGuestUntilSurveyConfig = Omit<ChunkProcessorConfig, 'key'> & {
  /** A run directory (ending with '/') or a chunk file. Blank: the latest run of syncType. */
  key?: string;
  syncType?: string;
  outputFilePath: string;
  currentDate?: Date;
};

export class ChunkGuestUntilSurvey extends AbstractChunkProcessor {
  private tally: GuestUntilTally;
  private filesProcessed = 0;
  private unreadableLines = 0;
  // S3 Select may end one Records event in the middle of a record: the unfinished line waits here
  private pendingLine = '';
  private pendingFile: string | undefined;
  private surveyConfig: ChunkGuestUntilSurveyConfig;
  private _report: GuestUntilReport | undefined;

  constructor(config: ChunkGuestUntilSurveyConfig) {
    super({ bucketName: config.bucketName, region: config.region, key: config.key ?? '' });
    this.surveyConfig = config;
    this.tally = new GuestUntilTally(config.currentDate);
  }

  public get report(): GuestUntilReport | undefined {
    return this._report;
  }

  protected async initializeProcessing(): Promise<void> {
    this.tally = new GuestUntilTally(this.surveyConfig.currentDate);
    this.filesProcessed = 0;
    this.unreadableLines = 0;
    this.pendingLine = '';
    this.pendingFile = undefined;
  }

  protected getSqlExpression(): string {
    return 'SELECT s.personid AS personid, '
      + 's.affiliateInfo.affiliateType AS affiliateType, '
      + 's.affiliateInfo.guestUntil AS guestUntil, '
      + 's.affiliateInfo.assignmentEndDate AS assignmentEndDate '
      + 'FROM s3object s';
  }

  protected async processFile(fileKey: string): Promise<void> {
    this.filesProcessed++;
    await super.processFile(fileKey);
    this.flushPendingLine();
  }

  protected async processFileResult(fileKey: string, data: string): Promise<void> {
    if (this.pendingFile !== fileKey) {
      this.flushPendingLine();
      this.pendingFile = fileKey;
    }
    const lines = (this.pendingLine + data).split('\n');
    this.pendingLine = lines.pop() ?? '';
    for (const line of lines) {
      this.readLine(fileKey, line);
    }
  }

  private flushPendingLine(): void {
    if (this.pendingLine.trim()) {
      this.readLine(this.pendingFile ?? '', this.pendingLine);
    }
    this.pendingLine = '';
  }

  private readLine(fileKey: string, line: string): void {
    if ( ! line.trim()) return;
    try {
      this.tally.add(JSON.parse(line));
    } catch (error) {
      this.unreadableLines++;
      console.error(`Error parsing JSON line from ${fileKey}:`, loggableError(error));
    }
  }

  protected async finalizeResults(): Promise<void> {
    this.flushPendingLine();
    const report: GuestUntilReport = {
      surveyedAt: new Date().toISOString(),
      runDirectory: this.config.key,
      filesProcessed: this.filesProcessed,
      unreadableLines: this.unreadableLines,
      ...this.tally.report(),
    };
    this._report = report;

    const { guestUntil, affiliateType, assignmentEndDate, affiliates } = report;
    console.log(`\nguestUntil survey of ${report.runDirectory} (${report.filesProcessed} files, ${report.records} records):`);
    console.log(`- People with an affiliateType: ${affiliateType.withAffiliateType}`);
    console.log(`- guestUntil set: ${guestUntil.nonBlank} (${guestUntil.nonBlankWithoutAffiliateType} without an affiliateType); blank or missing: ${guestUntil.blank}`);
    console.log(`- guestUntil read as a date: ${guestUntil.parseable} (today or later: ${guestUntil.todayOrLater}, past: ${guestUntil.past}); not a date: ${guestUntil.unparseable}`);
    for (const { shape, count, parseable } of guestUntil.shapes) {
      console.log(`    ${JSON.stringify(shape)}: ${count} (${parseable} read as a date)`);
    }
    console.log(`- assignmentEndDate set: ${assignmentEndDate.nonBlank} (same value as guestUntil: ${assignmentEndDate.sameAsGuestUntil})`);
    console.log(`- Qualify as affiliates: ${affiliates.qualifying} (with a guestUntil: ${affiliates.qualifyingWithGuestUntil})`);

    const { outputFilePath } = this.surveyConfig;
    try {
      fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });
      fs.writeFileSync(outputFilePath, JSON.stringify(report, null, 2), 'utf-8');
      console.log(`Saved the full report to ${outputFilePath}`);
    } catch (error) {
      console.error(`Error writing output file ${outputFilePath}:`, loggableError(error));
      throw error;
    }
  }

  /**
   * Surveys the configured key, or the latest run of the sync type if there is none.
   */
  public async survey(): Promise<GuestUntilReport | undefined> {
    if (isEmpty(this.config.key)) {
      const { bucketName, syncType = 'person-full' } = this.surveyConfig;
      const latest = await findLatestRunDirectory(this.s3Client, bucketName, syncType);
      if ( ! latest) {
        throw new Error(`No chunks/${syncType}/ run directories found in bucket ${bucketName}`);
      }
      console.log(`Latest ${syncType} run: ${latest}`);
      this.config.key = latest;
    }
    await this.processChunks();
    return this._report;
  }
}

if (require.main === module) {
  const testEnvironment = TestEnvironment('CHUNK_GUEST_UNTIL_SURVEY');

  [
    'BUCKET',
    'KEY',
    'SYNC_TYPE',
    'REGION',
    'OUTPUT_FILE'
  ].forEach(testEnvironment.getVarOrEmptyString);

  (async () => {
    // A variable set but left blank in .env also gets the default
    const {
      CHUNK_GUEST_UNTIL_SURVEY_BUCKET: bucketName,
      CHUNK_GUEST_UNTIL_SURVEY_KEY: key,
    } = process.env;
    const syncType = process.env.CHUNK_GUEST_UNTIL_SURVEY_SYNC_TYPE || 'person-full';
    const region = process.env.CHUNK_GUEST_UNTIL_SURVEY_REGION || 'us-east-2';
    const outputFilePath = process.env.CHUNK_GUEST_UNTIL_SURVEY_OUTPUT_FILE || './data/chunk-guest-until-survey.json';

    if ( ! bucketName) {
      console.error('Error: CHUNK_GUEST_UNTIL_SURVEY_BUCKET environment variable is not set.');
      process.exit(1);
    }

    const survey = new ChunkGuestUntilSurvey({ bucketName, key: key?.trim(), syncType, region, outputFilePath });
    await survey.survey();
  })();
}
