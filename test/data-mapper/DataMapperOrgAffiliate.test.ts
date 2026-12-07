import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import { getAffiliateOrgCodes, hasAffiliateUnit, qualifiesAsAffiliate } from '../../src/data-mapper/DataMapperOrgAffiliate';
import { createMockCurrentTerms } from './DataMapperOrgFixtures';

describe('OrgMapper - affiliate', () => {
  const mockCurrentTerms = createMockCurrentTerms();

  describe('getOrgs', () => {
    it('should handle affiliate info with organizationalUnit', () => {
      const person = {
        affiliateInfo: {
          organizationalUnit: { code: 'AFF123' }
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should handle affiliate info with department', () => {
      const person = {
        affiliateInfo: {
          department: { code: 'DEPT456' }
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });
  });

  describe('qualifiesAsAffiliate', () => {
    it('should qualify any person, even without affiliateInfo (affiliate is the fallthrough)', () => {
      [ undefined, {}, { organizationalUnit: { code: 'AFF123' } } ]
        .forEach(affiliateInfo => expect(qualifiesAsAffiliate(affiliateInfo)).toBe(true));
    });
  });

  describe('hasAffiliateUnit', () => {
    it('should be true when affiliateInfo has an organizationalUnit or department code', () => {
      expect(hasAffiliateUnit({ organizationalUnit: { code: 'AFF123' } })).toBe(true);
      expect(hasAffiliateUnit({ department: { code: 'DEPT456' } })).toBe(true);
    });

    it('should be false without affiliateInfo or without a code', () => {
      expect(hasAffiliateUnit(undefined)).toBe(false);
      expect(hasAffiliateUnit({})).toBe(false);
      expect(hasAffiliateUnit({ organizationalUnit: 'AFF123' })).toBe(false);
      expect(hasAffiliateUnit({ department: { code: '  ' } })).toBe(false);
    });
  });

  describe('getAffiliateOrgCodes', () => {
    it('should contribute the AFFILIATE org code', () => {
      expect(getAffiliateOrgCodes(undefined)).toEqual([ 'AFFILIATE' ]);
    });
  });
});
