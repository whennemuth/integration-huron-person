import { Term } from '../data-source/CurrentTermsDataSource';
import { isEmpty, isNotEmpty } from '../Utils';
import { Class } from './student/Class';
import { Semester } from './student/Semester';

/**
 * The student concern of OrgMapper (DataMapperOrg.ts): which of a person's studentInfo semesters make them a
 * student (current and enrolled, or in summer the prior spring's), which of their degree programs are current, the
 * academic group codes those programs contribute, and how those codes are assigned to
 * employer/organization/secondaryUnit/additionalUnit.
 *
 * The class, semester and term rules live in ./student (Class.ts, Semester.ts, TermId.ts); the functions below are
 * the module's existing interface over them.
 */

export { ENROLLED_FORMS_OF_STUDY } from './student/Semester';
export { ENROLLED_CLASS_STATUSES, EXCLUDED_CLASS_REASONS } from './student/Class';

/**
 * Determines if a semester is current based on the currentTerms data.
 * A semester is considered current if its term code and academic career code match
 * a term in currentTerms where currentInd === 'Y'.
 *
 * @param semester - Student semester object
 * @param currentTerms - Array of current term data from the system
 * @returns true if the semester is current, false otherwise
 */
export const isCurrentSemester = (semester: any, currentTerms: Term[]): boolean =>
  new Semester(semester).isCurrent(currentTerms);

/**
 * Determines if a class counts as enrollment: its enrollmentStatus code is one of
 * ENROLLED_CLASS_STATUSES ('E') and its enrollmentReason code is not one of EXCLUDED_CLASS_REASONS
 * ('WDRW', 'EWAT'). Codes are trimmed and compared exactly. A blank reason does not exclude the class.
 *
 * @param studentClass - One entry of studentSemesterInfo.studentClass
 * @returns true if the class counts as enrollment, false otherwise
 */
export const isEnrolledClass = (studentClass: any): boolean => new Class(studentClass).isEnrolledClass();

/**
 * Determines if a semester is enrolled: its formOfStudy (trimmed) is one of ENROLLED_FORMS_OF_STUDY,
 * and at least one of its classes counts as enrollment (isEnrolledClass). A semester with no class
 * list, or none that counts, is not enrolled, whatever its registrationStatus.
 *
 * @param semester - Student semester object
 * @returns true if the semester is enrolled, false otherwise
 */
export const isEnrolledSemester = (semester: any): boolean => new Semester(semester).isEnrolled();

/**
 * Determines if a degree program is current based on the isCurrentAcademicProgram field.
 * A degree program is considered current if isCurrentAcademicProgram === 'Y'.
 *
 * @param degreeProgram - Degree program object
 * @returns true if the degree program is current, false otherwise
 */
export const isCurrentAcademicProgram = (degreeProgram: any): boolean => {
  const currentIndicator = degreeProgram?.isCurrentAcademicProgram;
  return currentIndicator === 'Y';
};

/**
 * The semesters that make a person a student, warning when there is more than one. A person with none is not a
 * student.
 * - The current, enrolled ones (isCurrentSemester and isEnrolledSemester).
 * - With none of those ("scenario A"), and only then: when a career's current term is a summer term, the enrolled
 *   semesters of the spring term before it, for that career (Semester.getPriorSpringSemesters). A person who would
 *   have been a student while that spring term was current stays one through the summer.
 */
export const getQualifyingSemesters = (studentSemester: any[], currentTerms: Term[], personId: string): any[] => {
  let semesters = Semester.getCurrentSemesters(studentSemester, currentTerms);
  if (semesters.length === 0) {
    semesters = Semester.getPriorSpringSemesters(studentSemester, currentTerms);
  }

  if (semesters.length > 1) {
    console.warn(`⚠ Multiple qualifying semesters found for person ${personId}: ${JSON.stringify(semesters)}`);
  }
  return semesters;
};

/**
 * Student org codes, deduplicated and sorted alphabetically. Both lists are now sourced from the
 * same field, degreeProgram.academicGroup.code: primary feeds employer/organization, secondary feeds
 * secondaryUnit/additionalUnit.
 */
export type StudentOrgCodes = {
  primary: string[];
  secondary: string[];
};

/**
 * Collects the academicGroup codes of the current degree programs (isCurrentAcademicProgram === 'Y')
 * of the given qualifying semesters (getQualifyingSemesters).
 */
export const getStudentOrgCodes = (
  qualifyingSemesters: any[], orgHrn?: (sourceOrgId: string) => string | undefined
): StudentOrgCodes => {
  const primaryOrgCodes: string[] = [];
  const secondaryOrgCodes: string[] = [];

  for (const semester of qualifyingSemesters) {
    const { studentSemesterInfo: { degreeProgram = [] } = {}} = semester;

    // Filter to only current academic programs (isCurrentAcademicProgram === 'Y')
    const currentPrograms = degreeProgram.filter((program: any) => isCurrentAcademicProgram(program));

    for (const program of currentPrograms) {
      const {
        academicOrganization,
        academicGroup,
        academicGroup: { code: orgCode } = {},
        college
      } = program || {};

      if (isNotEmpty(orgCode)) {
        const trimmedOrgCode = `${orgCode}`.trim();
        primaryOrgCodes.push(trimmedOrgCode);
        secondaryOrgCodes.push(trimmedOrgCode);
      }

      // TEMPORARY: supplemental logging
      if(isEmpty(orgCode) || !orgHrn?.(orgCode)) {
        console.log(`Unmappable/missing academicGroup: ${JSON.stringify({
          academicOrganization, academicGroup, college
        })}`);
      }
    }
  }

  // Deduplicate and sort both arrays alphabetically
  return {
    primary: Array.from(new Set(primaryOrgCodes)).sort(),
    secondary: Array.from(new Set(secondaryOrgCodes)).sort()
  };
};

export type StudentOrgAssignments = {
  employer?: string;
  organization?: string;
  secondaryUnit?: string;
  additionalUnit?: string;
};

/**
 * Assigns student org codes:
 * - employer: first primary code that orgHrn maps; fallback to the first primary code
 * - organization: always equals employer
 * - secondaryUnit: first mapped secondary code other than employer (only when orgHrn is given)
 * - additionalUnit: second mapped secondary code other than employer (only when orgHrn is given)
 */
export const assignStudentOrgs = (
  studentOrgData: StudentOrgCodes, orgHrn?: (sourceOrgId: string) => string | undefined
): StudentOrgAssignments => {
  const assignments: StudentOrgAssignments = {};
  let employerCode: string | undefined;

  // Try to find a mapped primary code for employer (if orgHrn provided)
  if (orgHrn && studentOrgData.primary.length > 0) {
    for (const code of studentOrgData.primary) {
      const mapped = orgHrn(code);
      if (mapped) {
        employerCode = code;
        break; // Use first mapped code
      }
      else {
        console.warn(`No mapping found for org code: ${code}`);
      }
    }
  }

  // Fallback to first primary code if no mapping found or orgHrn not provided
  if (!employerCode && studentOrgData.primary.length > 0) {
    employerCode = studentOrgData.primary[0];
  }

  // Set employer and organization (organization = employer)
  if (employerCode) {
    assignments.employer = employerCode;
    assignments.organization = employerCode;
  }

  // For secondaryUnit and additionalUnit, use secondary codes that are mapped
  if (orgHrn && studentOrgData.secondary.length > 0) {
    const mappedSecondaryCodes: string[] = [];

    for (const code of studentOrgData.secondary) {
      const mapped = orgHrn(code);
      if (mapped) {
        mappedSecondaryCodes.push(code);
      }
      else {
        console.warn(`No mapping found for org code: ${code}`);
      }
    }

    // Filter out codes that duplicate employer/organization
    const uniqueSecondaryCodes = mappedSecondaryCodes.filter(code => code !== assignments.employer);

    if (uniqueSecondaryCodes.length > 0) {
      assignments.secondaryUnit = uniqueSecondaryCodes[0];
    }

    if (uniqueSecondaryCodes.length > 1) {
      assignments.additionalUnit = uniqueSecondaryCodes[1];
    }
  }
  return assignments;
};
