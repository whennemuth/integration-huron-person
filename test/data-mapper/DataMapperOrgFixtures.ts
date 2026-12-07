import { Term } from '../../src/data-source/CurrentTermsDataSource';

// Fixtures shared by the DataMapperOrg*.test.ts files

// Helper to create active position with valid employment dates
export const createActivePosition = (orgUnit: string, mainPernrIndicator: string = 'N') => ({
  positionInfo: {
    BasicData: {
      mainPernrIndicator,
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

// Helper to create a student semester with degree program structure
// Both primary (employer/organization) and secondary (secondaryUnit/additionalUnit) codes are
// sourced from degreeProgram.academicGroup.code
export const createStudentSemester = (
  termCode: string, 
  careerCode: string, 
  orgCode: string,
  isCurrentProgram: 'Y' | 'N' = 'Y'
) => {
  return {
    studentSemesterInfo: {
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
