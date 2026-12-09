import { EmailMapper } from '../../src/data-mapper/DataMapperEmail';

/**
 * Only a University email from VDS (EmailTypes priority 5) is ever selected. A person with no such email gets no email,
 * whatever other emails they have: there is no fallback.
 */
const VDS_UNIVERSITY = { type: 'university', source: 'PersonRegistryVDS', address: 'john.doe@bu.edu' };

const emailOf = (person: any) => EmailMapper(person).getEmail();

describe('EmailMapper', () => {
  describe('getEmail', () => {

    describe('no emails', () => {
      it('should return undefined when there are no emails', () => {
        expect(emailOf({ email: [] })).toEqual(undefined);
      });

      it('should return undefined when the email property is missing', () => {
        expect(emailOf({})).toEqual(undefined);
      });

      it('should return undefined when the email property is null', () => {
        expect(emailOf({ email: null })).toEqual(undefined);
      });
    });

    describe('a University email from VDS', () => {
      it('should return it when it is the only email', () => {
        expect(emailOf({ email: [ VDS_UNIVERSITY ] })).toEqual('john.doe@bu.edu');
      });

      it('should select it over every other kind of email, wherever it is in the list', () => {
        const others = [
          { type: 'university', source: 'SAP', address: 'sap.university@bu.edu' },
          { type: 'BUEM', source: 'SAP', address: 'sap.buem@bu.edu' },
          { type: 'university', source: 'Campus Solutions', address: 'cs.university@bu.edu' },
          { type: 'BUEM', source: 'Campus Solutions', address: 'cs.buem@bu.edu' },
          { type: 'BUEM', source: 'PersonRegistryVDS', address: 'vds.buem@bu.edu' },
          { type: 'personal', source: 'PersonRegistryVDS', address: 'john.doe@gmail.com' },
          { type: 'PERS', source: 'Campus Solutions', address: 'john.doe@yahoo.com' }
        ];
        expect(emailOf({ email: [ ...others, VDS_UNIVERSITY ] })).toEqual('john.doe@bu.edu');
        expect(emailOf({ email: [ VDS_UNIVERSITY, ...others ] })).toEqual('john.doe@bu.edu');
      });

      it('should select the first of two', () => {
        const second = { ...VDS_UNIVERSITY, address: 'jdoe2@bu.edu' };
        expect(emailOf({ email: [ VDS_UNIVERSITY, second ] })).toEqual('john.doe@bu.edu');
      });

      it('should match the type and the source whatever their case', () => {
        expect(emailOf({ email: [ { type: 'UNIVERSITY', source: 'personregistryvds', address: 'john.doe@bu.edu' } ] }))
          .toEqual('john.doe@bu.edu');
      });

      it('should accept any source the heuristics read as VDS (one containing "vds")', () => {
        expect(emailOf({ email: [ { type: 'university', source: 'VDS', address: 'john.doe@bu.edu' } ] }))
          .toEqual('john.doe@bu.edu');
      });

      it('should skip null entries in the email list', () => {
        expect(emailOf({ email: [ null, VDS_UNIVERSITY ] })).toEqual('john.doe@bu.edu');
      });

      it('should return the address as it is: whether it is eligible (bu.edu, not met@bu.edu) is decided elsewhere', () => {
        expect(emailOf({ email: [ { ...VDS_UNIVERSITY, address: 'met@bu.edu' } ] })).toEqual('met@bu.edu');
        expect(emailOf({ email: [ { ...VDS_UNIVERSITY, address: 'john.doe@gmail.com' } ] })).toEqual('john.doe@gmail.com');
      });

      it('should return undefined when it has no address', () => {
        expect(emailOf({ email: [ { type: 'university', source: 'PersonRegistryVDS' } ] })).toEqual(undefined);
      });

      it('should return undefined when its address is null', () => {
        expect(emailOf({ email: [ { ...VDS_UNIVERSITY, address: null } ] })).toEqual(undefined);
      });

      it('should return an empty address as it is', () => {
        expect(emailOf({ email: [ { ...VDS_UNIVERSITY, address: '' } ] })).toEqual('');
      });
    });

    describe('no University email from VDS: no email, and no fallback to another', () => {
      it.each([
        [ 'University from SAP (priority 1)', { type: 'university', source: 'SAP' } ],
        [ 'BUEM from SAP (priority 2)', { type: 'BUEM', source: 'SAP' } ],
        [ 'University from Campus Solutions (priority 3)', { type: 'university', source: 'Campus Solutions' } ],
        [ 'BUEM from Campus Solutions (priority 4)', { type: 'BUEM', source: 'Campus Solutions' } ],
        [ 'BUEM from VDS (priority 6)', { type: 'BUEM', source: 'PersonRegistryVDS' } ],
        [ 'University from another source (priority 7)', { type: 'university', source: 'Some Other Source' } ],
        [ 'University with no source (priority 7)', { type: 'university' } ],
        [ 'BUEM from another source (priority 8)', { type: 'BUEM', source: 'Some Other Source' } ],
        [ 'Personal from VDS (priority 9)', { type: 'personal', source: 'PersonRegistryVDS' } ],
        [ 'PERS from Campus Solutions (priority 9)', { type: 'PERS', source: 'Campus Solutions' } ],
        [ 'an unknown type', { type: 'UNKNOWN', source: 'Unknown Source' } ]
      ])('should return undefined for a person whose only email is %s', (_label, email) => {
        expect(emailOf({ email: [ { ...email, address: 'john.doe@bu.edu' } ] })).toEqual(undefined);
      });

      it('should return undefined for a person with several emails, none of them a University email from VDS', () => {
        const person = {
          email: [
            { type: 'university', source: 'SAP', address: 'john.doe@bu.edu' },
            { type: 'BUEM', source: 'Campus Solutions', address: 'jdoe@bu.edu' },
            { type: 'personal', source: 'PersonRegistryVDS', address: 'john.doe@gmail.com' },
            { type: 'UNKNOWN', source: 'Unknown', address: 'john.doe@unknown.com' }
          ]
        };
        expect(emailOf(person)).toEqual(undefined);
      });
    });
  });
});
