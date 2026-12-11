/**
 * DataMapperEligibility: a person is ineligible for the sync with no person type, or without a single University
 * email from VDS at exactly bu.edu, or with an excluded one (met@bu.edu). DataMapper records the reason on the
 * mapped person as __ineligible.
 */
import { DataMapper } from '../../src/data-mapper/DataMapper';
import {
  ineligibilityOf, ineligibilityReasonOf, INELIGIBLE_EMAILS, INELIGIBLE_FIELD, INELIGIBLE_REASONS
} from '../../src/data-mapper/DataMapperEligibility';
import { CountryRow } from '../../src/data-mapper/DataMapperCountry';
import { StateRow } from '../../src/data-mapper/DataMapperState';
import { createMockCurrentTerms } from './DataMapperOrgFixtures';

describe('DataMapperEligibility', () => {

  describe('ineligibilityOf', () => {
    const eligible = { personType: 'Employee', email: 'pat@bu.edu' };

    it('finds an employee, student or affiliate with a bu.edu email eligible', () => {
      for (const personType of [ 'Employee', 'Student', 'Affiliate' ]) {
        expect(ineligibilityOf({ personType, email: 'pat@bu.edu' })).toBeUndefined();
      }
    });

    it('finds a person with no person type ineligible, whatever their email, with any detail given', () => {
      expect(ineligibilityOf({ email: 'pat@bu.edu' })).toBe(INELIGIBLE_REASONS.NO_PERSON_TYPE);
      expect(ineligibilityOf({ personType: '  ', email: 'pat@bu.edu' })).toBe(INELIGIBLE_REASONS.NO_PERSON_TYPE);
      expect(ineligibilityOf({ email: 'met@bu.edu', noPersonTypeDetail: 'Student-only with no current term enrollment' }))
        .toBe(`${INELIGIBLE_REASONS.NO_PERSON_TYPE}: Student-only with no current term enrollment`);
    });

    it('finds a person with no email ineligible', () => {
      expect(ineligibilityOf({ ...eligible, email: undefined })).toBe(INELIGIBLE_REASONS.NO_EMAIL);
      expect(ineligibilityOf({ ...eligible, email: '   ' })).toBe(INELIGIBLE_REASONS.NO_EMAIL);
    });

    it.each([
      [ 'another domain', 'pat@gmail.com' ],
      [ 'a bu.edu subdomain', 'pat@med.bu.edu' ],
      [ 'a domain ending in bu.edu', 'pat@notbu.edu' ],
      [ 'two addresses joined by a comma', 'pat@bu.edu,pat2@bu.edu' ],
      [ 'two addresses joined by a semicolon', 'pat@bu.edu;pat2@bu.edu' ],
      [ 'an address with a space', 'pat smith@bu.edu' ],
      [ 'no local part', '@bu.edu' ],
      [ 'no @', 'bu.edu' ]
    ])('finds an email that is not a single address at exactly bu.edu ineligible (%s)', (_label, email) => {
      expect(ineligibilityOf({ ...eligible, email })).toBe(INELIGIBLE_REASONS.NOT_BU_EDU);
    });

    it('accepts bu.edu whatever its case, and surrounding spaces', () => {
      expect(ineligibilityOf({ ...eligible, email: ' Pat.Smith@BU.EDU ' })).toBeUndefined();
    });

    it('finds met@bu.edu ineligible, whatever its case', () => {
      expect(INELIGIBLE_EMAILS).toEqual([ 'met@bu.edu' ]);
      expect(ineligibilityOf({ ...eligible, email: 'met@bu.edu' })).toBe(`${INELIGIBLE_REASONS.EXCLUDED_EMAIL} (met@bu.edu)`);
      expect(ineligibilityOf({ ...eligible, email: ' MET@BU.EDU ' })).toBe(`${INELIGIBLE_REASONS.EXCLUDED_EMAIL} (met@bu.edu)`);
    });

    it('does not exclude an address that only contains met@bu.edu', () => {
      expect(ineligibilityOf({ ...eligible, email: 'emmet@bu.edu' })).toBeUndefined();
    });
  });

  describe('ineligibilityReasonOf', () => {
    it('reads the reason a mapped person carries', () => {
      expect(ineligibilityReasonOf({ fieldValues: [ { id: 'U1' }, { [INELIGIBLE_FIELD]: 'No person type' } ] })).toBe('No person type');
    });

    it('finds no reason on an eligible person, or none at all', () => {
      expect(ineligibilityReasonOf({ fieldValues: [ { id: 'U1' } ] })).toBeUndefined();
      expect(ineligibilityReasonOf({ fieldValues: [ { id: 'U1' }, { [INELIGIBLE_FIELD]: '' } ] })).toBeUndefined();
      expect(ineligibilityReasonOf(undefined)).toBeUndefined();
      expect(ineligibilityReasonOf({} as any)).toBeUndefined();
    });
  });

  describe('DataMapper', () => {
    const mapper = () => new DataMapper({
      currentTerms: createMockCurrentTerms(),
      stateMappings: { forwardMap: new Map<string, StateRow>(), reverseMap: new Map<string, string>() },
      countryMappings: { forwardMap: new Map<string, CountryRow>(), reverseMap: new Map<string, string>() },
      idpName: 'test-idp'
    });

    /** An affiliate (affiliateType, no guestUntil) with the given emails */
    const affiliate = (email: any[]) => ({
      personid: 'U1',
      personBasic: { names: [ { firstName: 'Pat', lastName: 'Smith', nameType: 'PRF' } ] },
      affiliateInfo: { affiliateType: [ 'Guest' ] },
      email
    });
    const vdsUniversity = (address: string) => ({ type: 'university', source: 'PersonRegistryVDS', address });

    const ineligibilityOfMapped = (person: any) => {
      jest.spyOn(console, 'warn').mockImplementation();
      jest.spyOn(console, 'log').mockImplementation();
      const { fieldSets } = mapper().map([ person ]);
      return ineligibilityReasonOf(fieldSets[0]);
    };

    afterEach(() => jest.restoreAllMocks());

    it('marks no reason on an eligible person', () => {
      expect(ineligibilityOfMapped(affiliate([ vdsUniversity('pat@bu.edu') ]))).toBeUndefined();
    });

    it('marks a person with no University email from VDS, even with another bu.edu email', () => {
      expect(ineligibilityOfMapped(affiliate([ { type: 'university', source: 'SAP', address: 'pat@bu.edu' } ])))
        .toBe(INELIGIBLE_REASONS.NO_EMAIL);
    });

    it('marks a person whose University email from VDS is met@bu.edu', () => {
      expect(ineligibilityOfMapped(affiliate([ vdsUniversity('met@bu.edu') ])))
        .toBe(`${INELIGIBLE_REASONS.EXCLUDED_EMAIL} (met@bu.edu)`);
    });

    it('marks a person whose University email from VDS is not at bu.edu', () => {
      expect(ineligibilityOfMapped(affiliate([ vdsUniversity('pat@med.bu.edu') ]))).toBe(INELIGIBLE_REASONS.NOT_BU_EDU);
    });

    it('marks a person with no person type, with OrgMapper\'s skip reason', () => {
      const person = { ...affiliate([ vdsUniversity('pat@bu.edu') ]), affiliateInfo: {} };
      expect(ineligibilityOfMapped(person))
        .toBe(`${INELIGIBLE_REASONS.NO_PERSON_TYPE}: Non-student with no employee or affiliate info (personId: U1)`);
    });

    it('does not make the reason a field definition, so it is neither validated nor hashed (FieldFilter keeps only definitions)', () => {
      jest.spyOn(console, 'warn').mockImplementation();
      const fieldNames = mapper().map([ affiliate([ vdsUniversity('met@bu.edu') ]) ]).fieldDefinitions.map(fd => fd.name);
      expect(fieldNames).not.toContain(INELIGIBLE_FIELD);
    });
  });
});
