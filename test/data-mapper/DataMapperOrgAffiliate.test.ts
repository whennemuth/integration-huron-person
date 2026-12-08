import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import { parseCdmDate, qualifiesAsAffiliate } from '../../src/data-mapper/DataMapperOrgAffiliate';
import { createMockCurrentTerms, createStudentSemester } from './DataMapperOrgFixtures';

describe('OrgMapper - affiliate', () => {
  const mockCurrentTerms = createMockCurrentTerms();
  const affiliate = { employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' };

  describe('getOrgs', () => {
    it('should map a person with an affiliateType and no guestUntil as an affiliate', () => {
      const person = { affiliateInfo: { affiliateType: [ 'Guest' ] } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual(affiliate);
    });

    it('should map a person whose guestUntil is not past as an affiliate', () => {
      const person = { affiliateInfo: { affiliateType: [ 'Guest' ], guestUntil: '20991231' } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual(affiliate);
    });

    it('should not skip an affiliate that has no organizationalUnit or department', () => {
      const person = { affiliateInfo: { affiliateType: [ 'Guest' ] } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs().skipReason).toBeUndefined();
    });

    it('should map a student with no current term as an affiliate, not skipped, when they are one', () => {
      const person = {
        studentInfo: { studentSemester: [ createStudentSemester('2251', 'UGRD', 'CAS') ] },
        affiliateInfo: { affiliateType: [ 'Guest' ] }
      };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual(affiliate);
    });

    it('should give no person type to a guest whose guestUntil is past', () => {
      const person = { affiliateInfo: { affiliateType: [ 'Guest' ], guestUntil: '20200101' } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual({
        skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)'
      });
    });

    it('should give no person type to a person with affiliate units but no affiliateType', () => {
      const person = { affiliateInfo: { organizationalUnit: { code: 'AFF123' }, department: { code: 'DEPT456' } } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual({
        skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)'
      });
    });
  });

  describe('qualifiesAsAffiliate', () => {
    const currentDate = new Date(2026, 5, 15, 14, 30); // 15 June 2026, mid-afternoon

    it('should qualify an affiliateType with a blank or missing guestUntil', () => {
      [ undefined, null, '', '   ' ].forEach(guestUntil =>
        expect(qualifiesAsAffiliate({ affiliateType: [ 'Guest' ], guestUntil }, currentDate)).toBe(true));
    });

    it('should qualify a guestUntil of today or later', () => {
      [ '20260615', '20260616', '2026-06-15', '2026-06-15T00:00:00Z' ].forEach(guestUntil =>
        expect(qualifiesAsAffiliate({ affiliateType: [ 'Guest' ], guestUntil }, currentDate)).toBe(true));
    });

    it('should not qualify a guestUntil before today', () => {
      [ '20260614', '2026-06-14' ].forEach(guestUntil =>
        expect(qualifiesAsAffiliate({ affiliateType: [ 'Guest' ], guestUntil }, currentDate)).toBe(false));
    });

    it('should not qualify, and should log, a guestUntil that is not a date', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation();
      [ '20261340', 'next year', '06/15/2026' ].forEach(guestUntil =>
        expect(qualifiesAsAffiliate({ affiliateType: [ 'Guest' ], guestUntil }, currentDate)).toBe(false));
      expect(warn).toHaveBeenCalledTimes(3);
      warn.mockRestore();
    });

    it('should not qualify without an affiliateType', () => {
      [ undefined, {}, { affiliateType: null }, { affiliateType: [] }, { affiliateType: [ '', '  ' ] },
        { organizationalUnit: { code: 'AFF123' } } ]
        .forEach(affiliateInfo => expect(qualifiesAsAffiliate(affiliateInfo, currentDate)).toBe(false));
    });

    it('should accept an affiliateType sent as a single string', () => {
      expect(qualifiesAsAffiliate({ affiliateType: 'Guest' }, currentDate)).toBe(true);
    });
  });

  describe('parseCdmDate', () => {
    it('should parse YYYYMMDD and YYYY-MM-DD to local midnight', () => {
      expect(parseCdmDate('20260615')).toEqual(new Date(2026, 5, 15));
      expect(parseCdmDate('2026-06-15')).toEqual(new Date(2026, 5, 15));
      expect(parseCdmDate(' 2026-06-15T23:59:59Z ')).toEqual(new Date(2026, 5, 15));
    });

    it('should reject values that are not real dates', () => {
      [ '20260230', '2026-13-01', '2026615', '15/06/2026', '', undefined, 20260615 ]
        .forEach(value => expect(parseCdmDate(value)).toBeNull());
    });
  });
});
