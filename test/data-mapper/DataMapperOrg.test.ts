import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import { createActivePosition, createMockCurrentTerms, createStudentSemester } from './DataMapperOrgFixtures';

// Source priority, skip reasons and end-to-end assignment. Each source's own rules are tested in
// DataMapperOrgEmployee.test.ts, DataMapperOrgStudent.test.ts and DataMapperOrgAffiliate.test.ts.

describe('OrgMapper', () => {
  const mockCurrentTerms = createMockCurrentTerms();
  
  describe('getOrgs', () => {
    it('should return empty object when no org data is available', () => {
      const person = {};
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ 
        employer: 'AFFILIATE', 
        organization: 'AFFILIATE', 
        skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)',
        personType: 'Affiliate',
      });
    });

    it('should return empty object when all sources are empty', () => {
      const person = {
        employeeInfo: { positions: [] },
        studentInfo: { studentSemester: [] },
        affiliateInfo: {}
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ 
        employer: 'AFFILIATE', 
        organization: 'AFFILIATE', 
        skipReason: 'Student-only with no current term enrollment or admission history (personId: UNKNOWN)',
        personType: 'Affiliate',
      });
    });

    it('should assign single org to employer and organization', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should assign two orgs to employer, organization, and secondaryUnit', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827'),
            createActivePosition('20003827')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ 
        employer: '10003827', 
        organization: '10003827',
        secondaryUnit: '20003827',
        personType: 'Employee',
      });
    });

    it('should deduplicate orgIds in employee positions', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827'),
            createActivePosition('10003827')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should assign student org to employer and organization', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' });
    });

    it('should assign multiple student orgs across employer, organization, and secondaryUnit', () => {
      // Create mock orgHrn that maps all codes
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: { term: { code: '2261' } },
                academicCareer: { code: 'UGRD' },
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'SED' },
                    academicPlan: []
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms, orgHrn: mockOrgHrn });
      const result = mapper.getOrgs();
      // Codes sorted (both primary and secondary, same source): ENG, SED -> employer = ENG (first)
      // secondaryUnit = SED (next mapped code that isn't the employer); no 3rd code for additionalUnit
      expect(result).toEqual({ 
        employer: 'ENG',
        organization: 'ENG',
        secondaryUnit: 'SED',
        personType: 'Student',
      });
    });

    it('should prioritize employee over student', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827')
          ]
        },
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                degreeProgram: [
                  {
                    college: {
                      code: 'CAS'
                    }
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should prioritize employee over affiliate', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827')
          ]
        },
        affiliateInfo: {
          organizationalUnit: 'AFF123'
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should prioritize student over affiliate', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y')
          ]
        },
        affiliateInfo: {
          organizationalUnit: 'AFF123'
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' });
    });

    it('should handle null values in person data', () => {
      const person = {
        employeeInfo: null,
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                degreeProgram: [
                  {
                    college: {
                      code: null
                    }
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      // Student-only with no current term (no term/career codes in semester) should return skipReason and AFFILIATE fallthrough
      expect(result).toEqual({ 
        employer: 'AFFILIATE', 
        organization: 'AFFILIATE', 
        skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)',
        personType: 'Affiliate',
      });
    });

    it('should handle undefined sources', () => {
      const person = {
        employeeInfo: undefined,
        studentInfo: undefined,
        affiliateInfo: undefined
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ 
        employer: 'AFFILIATE', 
        organization: 'AFFILIATE', 
        skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)',
        personType: 'Affiliate',
      });
    });

    it('should handle empty strings and trim whitespace', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '  10003827  '
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should skip invalid or empty orgIds', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: ''
                }
              }
            },
            createActivePosition('10003827')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should handle removeNullValues parameter', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                Department: {
                  organizationalUnit: null
                }
              }
            }
          ]
        }
      };
      const mapperWithConversion = OrgMapper({ person, currentTerms: mockCurrentTerms, removeNullValues: true });
      const resultWith = mapperWithConversion.getOrgs();
      expect(resultWith).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });

      const mapperWithout = OrgMapper({ person, currentTerms: mockCurrentTerms, removeNullValues: false });
      const resultWithout = mapperWithout.getOrgs();
      expect(resultWithout).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' }); // Fallthrough to affiliate
    });

    it('should handle complex nested data', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827')
          ]
        },
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                degreeProgram: [
                  {
                    college: {
                      code: 'CAS'
                    }
                  },
                  {
                    college: {
                      code: 'ENG',
                    }
                  }
                ]
              }
            }
          ]
        },
        affiliateInfo: {
          organizationalUnit: 'AFF123'
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' }); // Employee has highest priority
    });
  });
});
