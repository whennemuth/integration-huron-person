import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import {
  assignStudentOrgs, ENROLLED_CLASS_STATUSES, ENROLLED_FORMS_OF_STUDY, EXCLUDED_CLASS_REASONS, getQualifyingSemesters,
  getStudentOrgCodes, isCurrentAcademicProgram, isCurrentSemester, isEnrolledClass, isEnrolledSemester
} from '../../src/data-mapper/DataMapperOrgStudent';
import { Term } from '../../src/data-source/CurrentTermsDataSource';
import {
  createActivePosition, createMockCurrentTerms, createMockSummerCurrentTerms, createStudentClass, createStudentSemester
} from './DataMapperOrgFixtures';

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
    // The cases are in student/Semester.test.ts (Semester.isCurrent); this checks the function delegates to it
    it('should match a current term on both term and academic career', () => {
      expect(isCurrentSemester(createStudentSemester('2261', 'UGRD', 'CAS'), mockCurrentTerms)).toBe(true);
      expect(isCurrentSemester(createStudentSemester('2261', 'LAW', 'CAS'), mockCurrentTerms)).toBe(false);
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

  describe('Summer: the prior spring fallback', () => {
    const summerTerms = createMockSummerCurrentTerms(); // UGRD and GRAD in Summer 2026 (2265), LAW in Fall 2026
    const mockOrgHrn = (sourceOrgId: string) => `hrn:hrs:orgs:${sourceOrgId}`;
    const getOrgs = (person: any, currentTerms: Term[] = summerTerms) =>
      OrgMapper({ person, currentTerms, orgHrn: mockOrgHrn }).getOrgs();
    const studentOf = (...studentSemester: any[]) => ({ studentInfo: { studentSemester } });

    it('should make a student, with the spring org, of a person enrolled in the prior spring and not in summer', () => {
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS'), createStudentSemester('2258', 'UGRD', 'ENG'));
      expect(getOrgs(person)).toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' });
    });

    it('should take the orgs of the summer semester when the person is enrolled in summer', () => {
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS'), createStudentSemester('2265', 'UGRD', 'ENG'));
      expect(getOrgs(person)).toEqual({ employer: 'ENG', organization: 'ENG', personType: 'Student' });
    });

    it('should take only the current programs of the prior spring semester', () => {
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS', 'N'));
      expect(getOrgs(person)).toEqual({});
    });

    it('should take the orgs of the prior spring semesters of two careers', () => {
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS'), createStudentSemester('2261', 'GRAD', 'MET'));
      expect(getOrgs(person)).toEqual({ employer: 'CAS', organization: 'CAS', secondaryUnit: 'MET', personType: 'Student' });
    });

    it('should not make a student of a person whose prior spring semester is not enrolled', () => {
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass('D', 'DROP') ]));
      expect(getOrgs(person)).toEqual({ skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' });
    });

    it('should not make a student of a person enrolled only in an earlier spring', () => {
      const person = studentOf(createStudentSemester('2251', 'UGRD', 'CAS'));
      expect(getOrgs(person)).toEqual({ skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' });
    });

    it('should not make a student of a spring semester of a career that is not in its summer term', () => {
      const person = studentOf(createStudentSemester('2261', 'LAW', 'LAW'));
      expect(getOrgs(person)).toEqual({ skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' });
    });

    it('should not fall back to the spring semester outside summer', () => {
      const fallTerms: Term[] = summerTerms.map(term => ({ ...term, term: '2268' }));
      const person = studentOf(createStudentSemester('2261', 'UGRD', 'CAS'));
      expect(getOrgs(person, fallTerms)).toEqual({ skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' });
    });

    it('should still rank an employee above a student by the fallback', () => {
      const person = {
        ...studentOf(createStudentSemester('2261', 'UGRD', 'CAS')),
        employeeInfo: { positions: [ createActivePosition('10003827') ] }
      };
      expect(getOrgs(person)).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });
  });

  describe('isEnrolledClass', () => {
    // The cases are in student/Class.test.ts (Class.isEnrolledClass); this checks the function delegates to it
    it('should count status E for any reason but WDRW and EWAT', () => {
      expect(isEnrolledClass(createStudentClass('E', 'ENRL'))).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', 'EWAT'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('D', 'DROP'))).toBe(false);
      expect(isEnrolledClass(undefined)).toBe(false);
    });
  });

  describe('isEnrolledSemester', () => {
    // The cases are in student/Semester.test.ts (Semester.isEnrolled); this checks the function delegates to it
    it('should need formOfStudy ENRL and at least one enrolled class', () => {
      expect(isEnrolledSemester(createStudentSemester('2261', 'UGRD', 'CAS'))).toBe(true);
      expect(isEnrolledSemester(createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass('D', 'DROP') ]))).toBe(false);
      expect(isEnrolledSemester(createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass() ], 'ABRD'))).toBe(false);
      expect(isEnrolledSemester(undefined)).toBe(false);
    });
  });

  describe('constants re-exported from ./student', () => {
    it('should keep the enrollment constants at their old import path', () => {
      expect(ENROLLED_FORMS_OF_STUDY).toEqual([ 'ENRL' ]);
      expect(ENROLLED_CLASS_STATUSES).toEqual([ 'E' ]);
      expect(EXCLUDED_CLASS_REASONS).toEqual([ 'WDRW', 'EWAT' ]);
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

  describe('getQualifyingSemesters', () => {
    it('should keep only the current semesters', () => {
      const current = createStudentSemester('2261', 'UGRD', 'CAS');
      const past = createStudentSemester('2251', 'UGRD', 'ENG');
      expect(getQualifyingSemesters([ past, current ], mockCurrentTerms, 'P1')).toEqual([ current ]);
    });

    it('should leave out a current semester that is not enrolled', () => {
      const enrolled = createStudentSemester('2261', 'UGRD', 'CAS');
      const dropped = createStudentSemester('2261', 'GRAD', 'ENG', 'Y', [ createStudentClass('D', 'DROP') ]);
      const noClasses = createStudentSemester('2261', 'GRAD', 'SED', 'Y', null);
      expect(getQualifyingSemesters([ dropped, enrolled, noClasses ], mockCurrentTerms, 'P1')).toEqual([ enrolled ]);
    });

    describe('in summer: the prior spring fallback', () => {
      const summerTerms = createMockSummerCurrentTerms(); // UGRD and GRAD in Summer 2026 (2265), LAW in Fall 2026

      it('should take the enrolled prior spring semesters when there is no current, enrolled one', () => {
        const spring = createStudentSemester('2261', 'UGRD', 'CAS');
        const older = createStudentSemester('2258', 'UGRD', 'ENG');
        expect(getQualifyingSemesters([ older, spring ], summerTerms, 'P1')).toEqual([ spring ]);
      });

      it('should take the current, enrolled summer semester and not the prior spring', () => {
        const spring = createStudentSemester('2261', 'UGRD', 'CAS');
        const summer = createStudentSemester('2265', 'UGRD', 'ENG');
        expect(getQualifyingSemesters([ spring, summer ], summerTerms, 'P1')).toEqual([ summer ]);
      });

      it('should fall back when the summer semester is not enrolled', () => {
        const spring = createStudentSemester('2261', 'UGRD', 'CAS');
        const droppedSummer = createStudentSemester('2265', 'UGRD', 'ENG', 'Y', [ createStudentClass('D', 'DROP') ]);
        expect(getQualifyingSemesters([ spring, droppedSummer ], summerTerms, 'P1')).toEqual([ spring ]);
      });

      it('should find none when the prior spring semester is not enrolled', () => {
        const droppedSpring = createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass('D', 'DROP') ]);
        expect(getQualifyingSemesters([ droppedSpring ], summerTerms, 'P1')).toEqual([]);
      });

      it('should not fall back for a career whose current term is not a summer term', () => {
        const lawSpring = createStudentSemester('2261', 'LAW', 'LAW');
        expect(getQualifyingSemesters([ lawSpring ], summerTerms, 'P1')).toEqual([]);
      });

      it('should not fall back outside summer', () => {
        const pastSpring = createStudentSemester('2251', 'UGRD', 'CAS');
        expect(getQualifyingSemesters([ pastSpring ], mockCurrentTerms, 'P1')).toEqual([]);
      });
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
