import { Term } from '../../src/data-source/CurrentTermsDataSource';

// Fixtures shared by the DataMapperOrg*.test.ts files

// Helper to create active position with valid employment dates
export const createActivePosition = (orgUnit: string, mainPernrIndicator: string = 'N') => ({
  positionInfo: {
    BasicData: {
      mainPernrIndicator,
      sapEmpStatus: { code: '3', description: 'Active' },
      employmentDate: '20200101', // Past date
      terminationDate: ''  // Empty = active+ status (ongoing, no end date)
    },
    Department: {
      organizationalUnit: orgUnit
    }
  }
});

// Helper to create mock current terms
export const createMockCurrentTerms = (): Term[] => [
  {
    term: '2261',
    termDescription: 'Spring 2026',
    academicCareer: 'UGRD',
    termBeginDate: '20260120',
    termEndDate: '20260508',
    currentInd: 'Y'
  },
  {
    term: '2261',
    termDescription: 'Spring 2026',
    academicCareer: 'GRAD',
    termBeginDate: '20260120',
    termEndDate: '20260508',
    currentInd: 'Y'
  }
];

// Helper to create current terms in summer: Summer 2026 (2265) is current for UGRD and GRAD, so their prior spring
// is Spring 2026 (2261); LAW has moved on to Fall 2026 (2268)
export const createMockSummerCurrentTerms = (): Term[] => [
  {
    term: '2265',
    termDescription: 'Summer 2026',
    academicCareer: 'UGRD',
    termBeginDate: '20260518',
    termEndDate: '20260814',
    currentInd: 'Y'
  },
  {
    term: '2265',
    termDescription: 'Summer 2026',
    academicCareer: 'GRAD',
    termBeginDate: '20260518',
    termEndDate: '20260814',
    currentInd: 'Y'
  },
  {
    term: '2268',
    termDescription: 'Fall 2026-2027',
    academicCareer: 'LAW',
    termBeginDate: '20260701',
    termEndDate: '20261218',
    currentInd: 'Y'
  }
];

// Helper to create a studentClass entry (enrolled, for ENRL, by default)
export const createStudentClass = (status: string = 'E', reason: string = 'ENRL') => ({
  enrollmentStatus: { code: status },
  enrollmentReason: { code: reason }
});

// Helper to create a student semester with degree program structure
// Both primary (employer/organization) and secondary (secondaryUnit/additionalUnit) codes are
// sourced from degreeProgram.academicGroup.code
// The semester is enrolled (formOfStudy ENRL, one enrolled class) unless studentClass says otherwise
export const createStudentSemester = (
  termCode: string, 
  careerCode: string, 
  orgCode: string,
  isCurrentProgram: 'Y' | 'N' = 'Y',
  studentClass: any = [ createStudentClass() ],
  formOfStudy: any = 'ENRL'
) => {
  return {
    studentSemesterInfo: {
      formOfStudy,
      studentClass,
      academicTerm: {
        term: {
          code: termCode
        }
      },
      academicCareer: {
        code: careerCode
      },
      degreeProgram: [
        {
          isCurrentAcademicProgram: isCurrentProgram,
          academicOrganization: {
            code: orgCode
          },
          academicGroup: {
            code: orgCode
          },
          academicPlan: []
        }
      ]
    }
  };
};
