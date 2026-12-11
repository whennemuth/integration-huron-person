import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import {
  assignStudentOrgs, getCurrentSemesters, getStudentOrgCodes, isCurrentAcademicProgram, isCurrentSemester,
  isEnrolledClass, isEnrolledSemester
} from '../../src/data-mapper/DataMapperOrgStudent';
import { Term } from '../../src/data-source/CurrentTermsDataSource';
import { createActivePosition, createMockCurrentTerms, createStudentClass, createStudentSemester } from './DataMapperOrgFixtures';

describe('OrgMapper - student', () => {
  const mockCurrentTerms = createMockCurrentTerms();

  describe('Current Semester Filtering', () => {
    it('should include student organizations from current semesters only', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y'), // Current semester (matches mockCurrentTerms)
            createStudentSemester('2251', 'UGRD', 'ENG', 'Y')  // Past semester (not in mockCurrentTerms)
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' }); // Only current semester org
    });

    it('should match both term and academicCareer for current semester', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y'),  // Matches current term
            createStudentSemester('2261', 'LAW', 'LAW', 'Y')   // Same term but different career (not in mockCurrentTerms)
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' }); // Only semester matching both term AND career
    });

    it('should handle multiple current semesters with different careers', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y'),  // Current UGRD
            createStudentSemester('2261', 'GRAD', 'MET', 'Y')   // Current GRAD
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms, orgHrn: mockOrgHrn });
      const result = mapper.getOrgs();
      // Primary: CAS, MET -> employer = CAS
      // Secondary: CAS, MET (both mapped) -> skip CAS (duplicate), secondaryUnit = MET
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', secondaryUnit: 'MET', personType: 'Student' });
    });

    it('should exclude semesters with missing term code', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: {
                    // code is missing
                  }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicPlan: [
                      {
                        academicOrganization: {
                          code: 'CAS'
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      // Student-only with no current term enrollment should return skipReason and no person type
      expect(result).toEqual({ 
        skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)',
      });
    });

    it('should exclude semesters with missing academicCareer code', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: {
                    code: '2261'
                  }
                },
                academicCareer: {
                  // code is missing
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicPlan: [
                      {
                        academicOrganization: {
                          code: 'CAS'
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      // Student-only with no current term enrollment should return skipReason and no person type
      expect(result).toEqual({ 
        skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)',
      });
    });

    it('should exclude all student orgs when currentTerms is empty', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: [] });
      const result = mapper.getOrgs();
      // Student-only with no current term enrollment should return skipReason and no person type
      expect(result).toEqual({ 
        skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)',
      });
    });

    it('should exclude student orgs when no terms have currentInd=Y', () => {
      const nonCurrentTerms: Term[] = [
        {
          term: '2261',
          termDescription: 'Spring 2026',
          academicCareer: 'UGRD',
          termBeginDate: '20260120',
          termEndDate: '20260508',
          currentInd: 'N' // Not current
        }
      ];
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: nonCurrentTerms });
      const result = mapper.getOrgs();
      // Student-only with no current term enrollment should return skipReason and no person type
      expect(result).toEqual({ 
        skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)',
      });
    });

    it('should handle student with multiple degree programs in current semester', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: {
                    code: '2261'
                  }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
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
      // Primary: CAS, ENG -> employer = CAS
      // Secondary: CAS, ENG (both mapped) -> skip CAS (duplicate), secondaryUnit = ENG
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', secondaryUnit: 'ENG', personType: 'Student' });
    });

    it('should prioritize employee over student even with current semester filtering', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827', 'Y')
          ]
        },
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' }); // Employee has priority
    });
  });

  describe('Current Academic Program Filtering - isCurrentAcademicProgram', () => {
    it('should only include degree programs where isCurrentAcademicProgram=Y', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'N',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' }); // Only current program (Y)
    });

    it('should exclude all degree programs when isCurrentAcademicProgram=N', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'N')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({}); // No current programs, no person type
    });

    it('should handle multiple current academic programs (dual degree)', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'QST' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'MET' },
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
      // Codes sorted (both primary and secondary, same source): MET, QST -> employer = MET (first)
      // secondaryUnit = QST (next mapped code that isn't the employer); no 3rd code for additionalUnit
      expect(result).toEqual({ employer: 'MET', organization: 'MET', secondaryUnit: 'QST', personType: 'Student' });
    });

    it('should extract organizations from degreeProgram level', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'MET' },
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
      // Codes sorted (both primary and secondary, same source): ENG, MET -> employer = ENG (first)
      // secondaryUnit = MET (next mapped code that isn't the employer); no 3rd code for additionalUnit
      expect(result).toEqual({ employer: 'ENG', organization: 'ENG', secondaryUnit: 'MET', personType: 'Student' });
    });

    it('should deduplicate organization codes from multiple degree programs', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' }, // Duplicate
                    academicPlan: []
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' }); // Deduplicated, no secondaryUnit
    });

    it('should sort organizations alphabetically', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'MET' }, // 2nd alphabetically
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' }, // 1st alphabetically
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'QST' }, // 3rd alphabetically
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
      // Codes sorted (both primary and secondary, same source): CAS, MET, QST -> employer = CAS
      // secondaryUnit = MET (next mapped code that isn't the employer), additionalUnit = QST
      expect(result).toEqual({
        employer: 'CAS',
        organization: 'CAS',
        secondaryUnit: 'MET',
        additionalUnit: 'QST',
        personType: 'Student',
      });
    });

    it('should skip secondary codes that duplicate employer/organization', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CDS' },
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
      // employer = CDS, secondaryUnit should be omitted (only code available duplicates employer)
      expect(result).toEqual({
        employer: 'CDS',
        organization: 'CDS',
        // No secondaryUnit because CDS would duplicate employer
        personType: 'Student',
      });
    });

    it('should skip secondary codes that duplicate and use next available', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CDS' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'MET' },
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
      // Codes sorted (both primary and secondary, same source): CDS, MET -> employer = CDS
      // secondaryUnit = MET (next mapped code that isn't the employer)
      expect(result).toEqual({
        employer: 'CDS',
        organization: 'CDS',
        secondaryUnit: 'MET',
        // No additionalUnit because only one non-duplicate code remains
        personType: 'Student',
      });
    });

    it('should handle empty academicPlan array', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicPlan: []
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({}); // Empty academicPlan, no person type
    });

    it('should handle missing academicGroup in degree program', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicPlan: [
                      {
                        // academicGroup missing
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({}); // Missing academicGroup, no person type
    });

    it('should handle missing academicGroup.code', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicPlan: [
                      {
                        academicGroup: {
                          // code missing
                        }
                      }
                    ]
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({}); // Missing org code, no person type
    });

    it('should combine orgs from multiple current programs', () => {
      const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  },
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'QST' },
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
      // Codes sorted (both primary and secondary, same source): CAS, ENG, QST -> employer = CAS
      // secondaryUnit = ENG (next mapped code that isn't the employer), additionalUnit = QST
      expect(result).toEqual({
        employer: 'CAS',
        organization: 'CAS',
        secondaryUnit: 'ENG',
        additionalUnit: 'QST',
        personType: 'Student',
      }); // Deduped and sorted
    });

    it('should apply both semester and program filtering together', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2261' }
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'CAS' },
                    academicPlan: []
                  }
                ]
              }
            },
            {
              studentSemesterInfo: {
                academicTerm: {
                  term: { code: '2251' } // Past semester
                },
                academicCareer: {
                  code: 'UGRD'
                },
                formOfStudy: 'ENRL',
                studentClass: [ createStudentClass() ],
                degreeProgram: [
                  {
                    isCurrentAcademicProgram: 'Y',
                    academicGroup: { code: 'ENG' },
                    academicPlan: []
                  }
                ]
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' }); // Only current semester with current program
    });
  });

  describe('isCurrentSemester', () => {
    it('should match a current term on both term and academic career', () => {
      expect(isCurrentSemester(createStudentSemester('2261', 'UGRD', 'CAS'), mockCurrentTerms)).toBe(true);
    });

    it('should not match a career that is not current in that term', () => {
      expect(isCurrentSemester(createStudentSemester('2261', 'LAW', 'CAS'), mockCurrentTerms)).toBe(false);
    });

    it('should not match a term whose currentInd is not Y', () => {
      const terms: Term[] = mockCurrentTerms.map(term => ({ ...term, currentInd: 'N' }));
      expect(isCurrentSemester(createStudentSemester('2261', 'UGRD', 'CAS'), terms)).toBe(false);
    });

    it('should not match a semester without term or career codes', () => {
      expect(isCurrentSemester({}, mockCurrentTerms)).toBe(false);
    });
  });

  describe('Class Enrollment Filtering - formOfStudy and studentClass', () => {
    const studentWith = (studentClass: any, formOfStudy: any = 'ENRL', extra: any = {}) => ({
      ...extra,
      studentInfo: {
        studentSemester: [ createStudentSemester('2261', 'UGRD', 'CAS', 'Y', studentClass, formOfStudy) ]
      }
    });
    const notStudent = { skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' };
    const student = { employer: 'CAS', organization: 'CAS', personType: 'Student' };
    const getOrgs = (person: any) => OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs();

    it('should make a student of a current semester with one enrolled class', () => {
      expect(getOrgs(studentWith([ createStudentClass('E', 'ENRL') ]))).toEqual(student);
    });

    it('should not make a student of a current semester with a null class list', () => {
      expect(getOrgs(studentWith(null))).toEqual(notStudent);
    });

    it('should not make a student of a current semester with no class list', () => {
      const person = studentWith(null);
      delete person.studentInfo.studentSemester[0].studentSemesterInfo.studentClass;
      expect(getOrgs(person)).toEqual(notStudent);
    });

    it('should not make a student of a current semester with an empty class list', () => {
      expect(getOrgs(studentWith([]))).toEqual(notStudent);
    });

    it('should not make a student of a current semester whose classes were all dropped', () => {
      expect(getOrgs(studentWith([
        createStudentClass('D', 'DROP'), createStudentClass('D', 'DRWL'), createStudentClass('D', 'CANC')
      ]))).toEqual(notStudent);
    });

    it('should not make a student of a current semester whose only class was withdrawn (E/WDRW)', () => {
      expect(getOrgs(studentWith([ createStudentClass('E', 'WDRW') ]))).toEqual(notStudent);
    });

    it('should make a student when one class is enrolled among dropped and withdrawn ones', () => {
      expect(getOrgs(studentWith([
        createStudentClass('D', 'DROP'), createStudentClass('E', 'WDRW'), createStudentClass('E', 'ENRL')
      ]))).toEqual(student);
    });

    it('should not make a student of a current semester whose only class is wait-listed (E/EWAT)', () => {
      expect(getOrgs(studentWith([ createStudentClass('E', 'EWAT') ]))).toEqual(notStudent);
    });

    it('should not make a student of a current semester whose classes are all wait-listed or withdrawn', () => {
      expect(getOrgs(studentWith([
        createStudentClass('E', 'EWAT'), createStudentClass('E', 'EWAT'), createStudentClass('E', 'WDRW'),
        createStudentClass('D', 'DRWL')
      ]))).toEqual(notStudent);
    });

    it('should make a student when one class is enrolled among wait-listed ones', () => {
      expect(getOrgs(studentWith([ createStudentClass('E', 'EWAT'), createStudentClass('E', 'ENRL') ]))).toEqual(student);
    });

    it('should not make a student of a formOfStudy other than ENRL, such as ABRD', () => {
      expect(getOrgs(studentWith([ createStudentClass() ], 'ABRD'))).toEqual(notStudent);
    });

    it('should not make a student of a missing formOfStudy', () => {
      const person = studentWith([ createStudentClass() ]);
      delete person.studentInfo.studentSemester[0].studentSemesterInfo.formOfStudy;
      expect(getOrgs(person)).toEqual(notStudent);
    });

    it('should take student orgs only from the enrolled one of two current semesters', () => {
      const person = {
        studentInfo: {
          studentSemester: [
            createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass('D', 'DROP') ]),
            createStudentSemester('2261', 'GRAD', 'ENG', 'Y', [ createStudentClass('E', 'ENRL') ])
          ]
        }
      };
      expect(getOrgs(person)).toEqual({ employer: 'ENG', organization: 'ENG', personType: 'Student' });
    });

    it('should leave a person with no enrolled class to their affiliate type', () => {
      const person = studentWith([ createStudentClass('D', 'DROP') ], 'ENRL', { affiliateInfo: { affiliateType: [ 'Guest' ] } });
      expect(getOrgs(person).personType).toEqual('Affiliate');
    });

    it('should leave a person with no enrolled class to their employee type', () => {
      const person = studentWith(null, 'ENRL', { employeeInfo: { positions: [ createActivePosition('10003827') ] } });
      expect(getOrgs(person)).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });
  });

  describe('isEnrolledClass', () => {
    it('should count status E for any reason but WDRW and EWAT', () => {
      expect(isEnrolledClass(createStudentClass('E', 'ENRL'))).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', 'EWAT'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('E', ' EWAT '))).toBe(false);
      expect(isEnrolledClass(createStudentClass('E', 'WDRW'))).toBe(false);
    });

    it('should not count a status other than E', () => {
      expect(isEnrolledClass(createStudentClass('D', 'DROP'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('D', 'ENRL'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('W', 'RCMP'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('', 'ENRL'))).toBe(false);
    });

    it('should trim codes and compare them exactly', () => {
      expect(isEnrolledClass(createStudentClass(' E ', 'ENRL '))).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', ' WDRW '))).toBe(false);
      expect(isEnrolledClass(createStudentClass('e', 'ENRL'))).toBe(false);
    });

    it('should count status E with a missing or blank reason', () => {
      expect(isEnrolledClass({ enrollmentStatus: { code: 'E' } })).toBe(true);
      expect(isEnrolledClass({ enrollmentStatus: { code: 'E' }, enrollmentReason: null })).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', ''))).toBe(true);
    });

    it('should not count a missing class or status', () => {
      expect(isEnrolledClass(undefined)).toBe(false);
      expect(isEnrolledClass(null)).toBe(false);
      expect(isEnrolledClass({})).toBe(false);
      expect(isEnrolledClass({ enrollmentStatus: null, enrollmentReason: { code: 'ENRL' } })).toBe(false);
    });
  });

  describe('isEnrolledSemester', () => {
    const semester = (studentClass: any, formOfStudy: any = 'ENRL') =>
      createStudentSemester('2261', 'UGRD', 'CAS', 'Y', studentClass, formOfStudy);

    it('should need formOfStudy ENRL, trimmed', () => {
      expect(isEnrolledSemester(semester([ createStudentClass() ], 'ENRL'))).toBe(true);
      expect(isEnrolledSemester(semester([ createStudentClass() ], ' ENRL '))).toBe(true);
      expect(isEnrolledSemester(semester([ createStudentClass() ], 'ABRD'))).toBe(false);
      expect(isEnrolledSemester(semester([ createStudentClass() ], ''))).toBe(false);
      expect(isEnrolledSemester(semester([ createStudentClass() ], null))).toBe(false);
      const noForm: any = semester([ createStudentClass() ]);
      delete noForm.studentSemesterInfo.formOfStudy;
      expect(isEnrolledSemester(noForm)).toBe(false);
    });

    it('should need at least one enrolled class', () => {
      expect(isEnrolledSemester(semester([ createStudentClass('D', 'DROP'), createStudentClass('E', 'ENRL') ]))).toBe(true);
      expect(isEnrolledSemester(semester([ createStudentClass('D', 'DROP'), createStudentClass('E', 'WDRW') ]))).toBe(false);
      expect(isEnrolledSemester(semester([]))).toBe(false);
      expect(isEnrolledSemester(semester(null))).toBe(false);
    });

    it('should accept a single class object in place of a list', () => {
      expect(isEnrolledSemester(semester(createStudentClass('E', 'ENRL')))).toBe(true);
      expect(isEnrolledSemester(semester(createStudentClass('E', 'WDRW')))).toBe(false);
    });

    it('should not count a semester without studentSemesterInfo', () => {
      expect(isEnrolledSemester({})).toBe(false);
      expect(isEnrolledSemester(undefined)).toBe(false);
    });
  });

  describe('isCurrentAcademicProgram', () => {
    it('should be true only for isCurrentAcademicProgram=Y', () => {
      expect(isCurrentAcademicProgram({ isCurrentAcademicProgram: 'Y' })).toBe(true);
      expect(isCurrentAcademicProgram({ isCurrentAcademicProgram: 'N' })).toBe(false);
      expect(isCurrentAcademicProgram({})).toBe(false);
      expect(isCurrentAcademicProgram(undefined)).toBe(false);
    });
  });

  describe('getCurrentSemesters', () => {
    it('should keep only the current semesters', () => {
      const current = createStudentSemester('2261', 'UGRD', 'CAS');
      const past = createStudentSemester('2251', 'UGRD', 'ENG');
      expect(getCurrentSemesters([ past, current ], mockCurrentTerms, 'P1')).toEqual([ current ]);
    });

    it('should leave out a current semester that is not enrolled', () => {
      const enrolled = createStudentSemester('2261', 'UGRD', 'CAS');
      const dropped = createStudentSemester('2261', 'GRAD', 'ENG', 'Y', [ createStudentClass('D', 'DROP') ]);
      const noClasses = createStudentSemester('2261', 'GRAD', 'SED', 'Y', null);
      expect(getCurrentSemesters([ dropped, enrolled, noClasses ], mockCurrentTerms, 'P1')).toEqual([ enrolled ]);
    });
  });

  describe('getStudentOrgCodes', () => {
    it('should collect the academicGroup codes of current programs, deduplicated and sorted', () => {
      const semesters = [
        createStudentSemester('2261', 'UGRD', 'ENG'),
        createStudentSemester('2261', 'GRAD', 'CAS'),
        createStudentSemester('2261', 'GRAD', 'ENG'),
        createStudentSemester('2261', 'UGRD', 'SED', 'N'), // not a current program
      ];
      expect(getStudentOrgCodes(semesters)).toEqual({ primary: [ 'CAS', 'ENG' ], secondary: [ 'CAS', 'ENG' ] });
    });

    it('should return empty lists for no semesters', () => {
      expect(getStudentOrgCodes([])).toEqual({ primary: [], secondary: [] });
    });
  });

  describe('assignStudentOrgs', () => {
    const codes = [ 'CAS', 'ENG', 'SED', 'SPH' ];
    const studentOrgData = { primary: codes, secondary: codes };

    it('should use the first code as employer and assign no units without orgHrn', () => {
      expect(assignStudentOrgs(studentOrgData)).toEqual({ employer: 'CAS', organization: 'CAS' });
    });

    it('should use the first mapped code as employer and the next two mapped codes as units', () => {
      const orgHrn = (code: string) => code === 'CAS' ? undefined : `hrn:hrs:orgs:${code}`;
      expect(assignStudentOrgs(studentOrgData, orgHrn)).toEqual({
        employer: 'ENG', organization: 'ENG', secondaryUnit: 'SED', additionalUnit: 'SPH'
      });
    });

    it('should fall back to the first code as employer when no code maps', () => {
      expect(assignStudentOrgs(studentOrgData, () => undefined)).toEqual({ employer: 'CAS', organization: 'CAS' });
    });

    it('should assign nothing for no codes', () => {
      expect(assignStudentOrgs({ primary: [], secondary: [] }, () => 'hrn')).toEqual({});
    });
  });
});
