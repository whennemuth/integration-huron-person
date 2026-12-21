import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ListObjectsV2Command, S3Client, SelectObjectContentCommand } from '@aws-sdk/client-s3';
import { mockClient } from 'aws-sdk-client-mock';
import {
  ChunkGuestUntilSurvey, findLatestRunDirectory, GuestUntilTally, valueShape
} from '../../src/miscellaneous/chunk-processing/ChunkGuestUntilSurvey';

const currentDate = new Date(2026, 11, 8, 9, 0); // 8 December 2026

/** An S3 Select payload that delivers the given strings as separate Records events */
const payload = (...parts: string[]) => ({
  async *[Symbol.asyncIterator]() {
    for (const part of parts) {
      yield { Records: { Payload: new TextEncoder().encode(part) } };
    }
    yield { End: {} };
  }
});

/** Answers ListObjectsV2 calls from a map of 'Prefix|ContinuationToken' to response */
const listing = (pages: Record<string, any>) => (input: any) =>
  pages[`${input.Prefix}|${input.ContinuationToken ?? ''}`] ?? { IsTruncated: false };

describe('ChunkGuestUntilSurvey', () => {
  const s3Mock = mockClient(S3Client);
  afterEach(() => s3Mock.reset());

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'warn').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  describe('valueShape', () => {
    it('should show digits as 9 and keep everything else', () => {
      expect(valueShape('20261231')).toBe('99999999');
      expect(valueShape('2026-12-31T00:00:00Z')).toBe('9999-99-99T99:99:99Z');
      expect(valueShape('Dec 31, 2026')).toBe('Dec 99, 9999');
    });

    it('should show non-strings as their type', () => {
      expect(valueShape(20261231)).toBe('<number>');
      expect(valueShape(null)).toBe('<null>');
      expect(valueShape([ '20261231' ])).toBe('<array>');
    });
  });

  describe('GuestUntilTally', () => {
    it('should count affiliate types, guestUntil values by shape and date, and qualifying affiliates', () => {
      const tally = new GuestUntilTally(currentDate);
      [
        { personid: 'U1' },                                                                      // no affiliate data
        { personid: 'U2', affiliateType: [ 'Guest' ] },                                          // affiliate, no guestUntil
        { personid: 'U3', affiliateType: [ 'Guest' ], guestUntil: '20261208', assignmentEndDate: '20261208' }, // today
        { personid: 'U4', affiliateType: [ 'Guest', 'Vendor' ], guestUntil: '20261207' },        // past
        { personid: 'U5', affiliateType: [ 'Vendor' ], guestUntil: '12/31/2026' },               // not a date
        { personid: 'U6', guestUntil: '2027-01-31', assignmentEndDate: '20270131' },             // no affiliateType
        { personid: 'U7', affiliateType: [ '' ], guestUntil: '   ' },                            // blank type and guestUntil
      ].forEach(record => tally.add(record));

      const report = tally.report();
      expect(report.records).toBe(7);
      expect(report.affiliateType).toEqual({ withAffiliateType: 4, values: { Guest: 3, Vendor: 2 } });
      expect(report.guestUntil).toEqual(expect.objectContaining({
        blank: 3, nonBlank: 4, nonBlankWithoutAffiliateType: 1, parseable: 3, unparseable: 1, todayOrLater: 2, past: 1
      }));
      expect(report.guestUntil.shapes).toEqual([
        { shape: '99999999', count: 2, parseable: 2, examples: [
          { personid: 'U3', value: '20261208' }, { personid: 'U4', value: '20261207' } ] },
        { shape: '99/99/9999', count: 1, parseable: 0, examples: [ { personid: 'U5', value: '12/31/2026' } ] },
        { shape: '9999-99-99', count: 1, parseable: 1, examples: [ { personid: 'U6', value: '2027-01-31' } ] },
      ]);
      expect(report.assignmentEndDate).toEqual(expect.objectContaining({ nonBlank: 2, sameAsGuestUntil: 1 }));
      expect(report.affiliates).toEqual({ qualifying: 2, qualifyingWithGuestUntil: 1 }); // U2, U3
    });

    it('should keep at most five examples of a shape', () => {
      const tally = new GuestUntilTally(currentDate);
      for (let i = 1; i <= 7; i++) tally.add({ personid: `U${i}`, guestUntil: '20270101' });
      const [ shape ] = tally.report().guestUntil.shapes;
      expect(shape.count).toBe(7);
      expect(shape.examples).toHaveLength(5);
    });
  });

  describe('findLatestRunDirectory', () => {
    it('should return the latest timestamp directory across listing pages', async () => {
      s3Mock.on(ListObjectsV2Command).callsFake(listing({
        'chunks/person-full/|': {
          CommonPrefixes: [ { Prefix: 'chunks/person-full/2026-12-01T10:00:00.000Z/' } ],
          IsTruncated: true, NextContinuationToken: 'page2'
        },
        'chunks/person-full/|page2': {
          CommonPrefixes: [
            { Prefix: 'chunks/person-full/2026-12-07T10:00:00.000Z/' },
            { Prefix: 'chunks/person-full/2026-11-30T10:00:00.000Z/' }
          ],
          IsTruncated: false
        }
      }));
      const latest = await findLatestRunDirectory(new S3Client({ region: 'us-east-2' }), 'bucket', 'person-full');
      expect(latest).toBe('chunks/person-full/2026-12-07T10:00:00.000Z/');
      expect(s3Mock.commandCalls(ListObjectsV2Command)[0].args[0].input).toEqual(expect.objectContaining({ Delimiter: '/' }));
    });

    it('should return undefined when the sync type has no runs', async () => {
      s3Mock.on(ListObjectsV2Command).resolves({ IsTruncated: false });
      expect(await findLatestRunDirectory(new S3Client({ region: 'us-east-2' }), 'bucket', 'person-delta')).toBeUndefined();
    });
  });

  describe('survey', () => {
    const run = 'chunks/person-full/2026-12-07T10:00:00.000Z/';
    let outputFilePath: string;

    beforeEach(() => {
      outputFilePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guest-until-')), 'nested', 'report.json');
      s3Mock.on(ListObjectsV2Command).callsFake(listing({
        'chunks/person-full/|': {
          CommonPrefixes: [ { Prefix: 'chunks/person-full/2026-12-01T10:00:00.000Z/' }, { Prefix: run } ], IsTruncated: false
        },
        [`${run}|`]: {
          Contents: [ { Key: run }, { Key: `${run}chunk-0000.ndjson` }, { Key: `${run}chunk-0001.ndjson` }, { Key: `${run}notes.txt` } ],
          IsTruncated: false
        }
      }));
      const payloads: Record<string, string[]> = {
        // The first file's second record is split across two Records events
        [`${run}chunk-0000.ndjson`]: [
          '{"personid":"U1","affiliateType":["Guest"],"guestUntil":"20261231"}\n{"personid":"U2","affiliate',
          'Type":["Guest"]}\n'
        ],
        // The second file's last record has no trailing newline, and one line is not JSON
        [`${run}chunk-0001.ndjson`]: [ 'not json\n{"personid":"U3","guestUntil":"2026-01-01"}' ],
      };
      s3Mock.on(SelectObjectContentCommand).callsFake((input: any) => ({ Payload: payload(...payloads[input.Key]) }));
    });

    it('should survey the latest run when no key is given, and save the report', async () => {
      const survey = new ChunkGuestUntilSurvey({ bucketName: 'bucket', region: 'us-east-2', outputFilePath, currentDate });
      const report = await survey.survey();

      expect(report).toEqual(expect.objectContaining({ runDirectory: run, filesProcessed: 2, records: 3, unreadableLines: 1 }));
      expect(report!.guestUntil).toEqual(expect.objectContaining({ nonBlank: 2, blank: 1, parseable: 2, todayOrLater: 1, past: 1 }));
      expect(report!.affiliates).toEqual({ qualifying: 2, qualifyingWithGuestUntil: 1 });
      expect(JSON.parse(fs.readFileSync(outputFilePath, 'utf-8'))).toEqual(report);

      const selects = s3Mock.commandCalls(SelectObjectContentCommand).map(call => call.args[0].input.Key);
      expect(selects).toEqual([ `${run}chunk-0000.ndjson`, `${run}chunk-0001.ndjson` ]);
      expect(s3Mock.commandCalls(SelectObjectContentCommand)[0].args[0].input.Expression)
        .toContain('s.affiliateInfo.guestUntil AS guestUntil');
    });

    it('should survey the given key without looking for the latest run', async () => {
      const key = `${run}chunk-0001.ndjson`;
      const survey = new ChunkGuestUntilSurvey({ bucketName: 'bucket', region: 'us-east-2', key, outputFilePath, currentDate });
      const report = await survey.survey();

      expect(report).toEqual(expect.objectContaining({ runDirectory: key, filesProcessed: 1, records: 1 }));
      expect(s3Mock.commandCalls(ListObjectsV2Command)).toHaveLength(0);
    });

    it('should fail when the bucket has no runs of the sync type', async () => {
      const survey = new ChunkGuestUntilSurvey({
        bucketName: 'bucket', region: 'us-east-2', syncType: 'person-delta', outputFilePath, currentDate
      });
      await expect(survey.survey()).rejects.toThrow('No chunks/person-delta/ run directories found in bucket bucket');
    });
  });
});
