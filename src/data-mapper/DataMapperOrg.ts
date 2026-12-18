import { BuCdmPersonDataSource } from "../../bin";
import { Config } from "../config/Config";
import { ConfigManager } from "../config/ConfigManager";
import { BuCdmCurrentTermsDataSource, Term } from "../data-source/CurrentTermsDataSource";
import { HuronOrganization } from "../data-target/crud/Organization";
import { ReadOrganizations } from "../data-target/crud/ReadOrganizations";
import { getLocalConfig, isEmpty, isNotEmpty, removeEmptyValues, removeNullValues as removeNulls } from '../Utils';
import { TestEnvironment } from 'integration-core';
import { PERSON_TYPE } from "./DataMapperTitle";
import { getEmployeeOrgCodes, isActivePosition } from "./DataMapperOrgEmployee";
import { assignStudentOrgs, getQualifyingSemesters, getStudentOrgCodes } from "./DataMapperOrgStudent";
import { AFFILIATE_ORG_ID, qualifiesAsAffiliate } from "./DataMapperOrgAffiliate";

export type OrgType = { priority: number; type: string; source?: string; }

const OrgTypes = [
  { priority: 1, source: 'employeeInfo' },
  { priority: 2, source: 'studentInfo' },
  { priority: 3, source: 'affiliateInfo' },
] as OrgType[];

export type OrgAssignments = {
  personType?: PERSON_TYPE;
  employer?: string;
  organization?: string;
  secondaryUnit?: string;
  additionalUnit?: string;
  skipReason?: string; // Set when person should be skipped (e.g., student-only with no current term)
};

export type OrgMapperParams = {
  person: any,
  currentTerms: Term[];
  removeNullValues?: boolean;
  orgHrn?: (sourceOrgId: string) => string | undefined;
}

/**
 * Determines whether the person should be skipped (returns the reason) from what the employee,
 * student and affiliate concerns found. Logs the reason when there is one.
 */
const determineSkipReason = (params: {
  personId: string;
  hasEmployee: boolean;
  hasAffiliate: boolean;
  studentClue: boolean;
  semesterCount: number;
  qualifyingSemesterCount: number;
  admissionHistoryCount: number;
}): string | undefined => {
  const { personId, hasEmployee, hasAffiliate, studentClue, semesterCount, qualifyingSemesterCount, admissionHistoryCount } = params;
  let skipReason: string | undefined;

  if (semesterCount > 0 && qualifyingSemesterCount === 0) {
    // Check if this is truly student-only (no employee or affiliate)
    if (!hasEmployee && !hasAffiliate) {
      skipReason = `Student-only with no current term enrollment (personId: ${personId})`;
      console.warn(`⚠ Person ${personId}: ${skipReason} - will be skipped`);
    }
  }
  else if (!hasEmployee && !hasAffiliate && semesterCount === 0) {
    if(admissionHistoryCount > 0) {
      skipReason = `Non-enrolled student with admission history (personId: ${personId})`;
      console.warn(`⚠ Person ${personId}: ${skipReason} - will be skipped`);
    }
    else {
      if(studentClue) {
        skipReason = `Student-only with no current term enrollment or admission history (personId: ${personId})`;
      }
      else {
        skipReason = `Non-student with no employee or affiliate info (personId: ${personId})`;
      }
      console.warn(`⚠ Person ${personId}: ${skipReason} - will be skipped`);
    }
  }
  return skipReason;
};

/**
 * This mapper selects from the available organization IDs and assigns them to specific fields
 * based on priority and alphabetical ordering.
 *
 * Priority is determined by the OrgTypes array (employeeInfo > studentInfo > affiliateInfo).
 * Each source's rules live in its own module:
 * - employeeInfo: DataMapperOrgEmployee.ts (active positions: by date, sapEmpStatus code 1 or 3, not a student
 *   employee's subgroup; main position first)
 * - studentInfo: DataMapperOrgStudent.ts (current, enrolled semesters and current programs, academicGroup codes)
 * - affiliateInfo: DataMapperOrgAffiliate.ts (affiliateType set, guestUntil blank or not past)
 * A person who is none of the three gets no organization fields and no personType.
 * For students, both primary (employer/organization) and secondary (secondaryUnit/additionalUnit)
 * codes are derived from the same field: /studentInfo/studentSemester[x]/studentSemesterInfo/degreeProgram[y]/academicGroup/code
 *
 * Assignment rules for students:
 * - employer: Use first mapped primary code (via orgHrn); fallback to first primary code
 * - organization: Always equals employer
 * - secondaryUnit: Use first mapped secondary code
 * - additionalUnit: Use second mapped secondary code
 *
 * Assignment rules for employees/affiliates:
 * - employer: First org code
 * - organization: Always equals employer
 * - secondaryUnit: Second org code
 * - additionalUnit: Third org code
 *
 * @param person
 * @returns Object with organization field assignments
 */
export const OrgMapper = (params: OrgMapperParams): { getOrgs: () => OrgAssignments } => {
  let { person, currentTerms, removeNullValues = true, orgHrn } = params;

  if(removeNullValues) {
    person = removeNulls(person);
  }

  const orgIdList: { source: string; orgId: string }[] = [];

  const {
    employeeInfo: { positions: employeePositions = []} = { positions: [] },
    studentInfo = {}, studentInfo: { studentSemester = [], admissionHistory = [] } = {},
    affiliateInfo
  } = person;

  const studentClue = Object.keys(studentInfo).length > 0;
  const personId = person?.personid || 'UNKNOWN';
  const isAffiliate = qualifiesAsAffiliate(affiliateInfo);

  /* ---------------------------------
   *         EMPLOYEE INFO
   * --------------------------------- */

  // Load organization from employee positions into org list for priority sorting.
  // Each organizationalUnit is a separate entry, to preserve priority order.
  for (const orgId of getEmployeeOrgCodes({ positions: employeePositions, personId })) {
    orgIdList.push({ source: 'employeeInfo', orgId });
  }

  /* ---------------------------------
   *         STUDENT INFO
   * --------------------------------- */

  // Load organization from student positions into org list for priority sorting.
  // The semesters that make the person a student (getQualifyingSemesters)
  const qualifyingSemesters = getQualifyingSemesters(studentSemester, currentTerms, personId);

  // Check if student-only with no current term enrollment (for skip determination)
  const skipReason = determineSkipReason({
    personId,
    hasEmployee: employeePositions.some((pos: any) => isActivePosition(pos)),
    hasAffiliate: isAffiliate,
    studentClue,
    semesterCount: studentSemester.length,
    qualifyingSemesterCount: qualifyingSemesters.length,
    admissionHistoryCount: admissionHistory.length,
  });

  // Store student org data for use in getOrgs()
  const studentOrgData = getStudentOrgCodes(qualifyingSemesters, orgHrn);

  // Add primary codes to orgIdList (for priority sorting)
  for (const code of studentOrgData.primary) {
    orgIdList.push({ source: 'studentInfo', orgId: code });
  }

  /* ---------------------------------
   *         AFFILIATE INFO
   * --------------------------------- */

  // An affiliate has no org unit of their own: add the AFFILIATE org code for priority sorting.
  if (isAffiliate) {
    orgIdList.push({ source: 'affiliateInfo', orgId: AFFILIATE_ORG_ID });
  }

  return {
    getOrgs: (): OrgAssignments => {
      // Sort by source priority (employeeInfo > studentInfo > affiliateInfo)
      const sortedOrgs = orgIdList.sort((a, b) => {
        const orgTypeA = OrgTypes.find(ot => ot.source === a.source);
        const orgTypeB = OrgTypes.find(ot => ot.source === b.source);
        return (orgTypeA?.priority || 99) - (orgTypeB?.priority || 99);
      });

      if (sortedOrgs.length === 0) {
        // Even with no orgs, return skipReason if it was determined
        return skipReason ? { skipReason } : {};
      }

      // Get the highest priority source
      const highestPrioritySource = sortedOrgs[0].source;

      // Collect all orgIds from the highest priority source in order (preserves primary/secondary/tertiary)
      // Use a Set to deduplicate while preserving insertion order
      const orgSet = new Set<string>();
      for (const entry of sortedOrgs) {
        if (entry.source === highestPrioritySource && isNotEmpty(entry.orgId)) {
          orgSet.add(entry.orgId);
        }
      }

      // Convert to array for indexed access
      const orgArray = Array.from(orgSet);

      // Assign organizations according to CSV specification:
      // - employer: For students with orgHrn, use first mapped primary code; otherwise use first primary code
      // - organization: Always equals employer
      // - secondaryUnit/additionalUnit: Use mapped secondary codes
      const assignments: OrgAssignments = {};

      // Special handling for students: use primary codes for employer, secondary codes for units
      if (highestPrioritySource === 'studentInfo' && studentOrgData) {
        Object.assign(assignments, assignStudentOrgs(studentOrgData, orgHrn));
      } else if (highestPrioritySource === 'studentInfo' && orgArray.length > 0) {
        // Fallback if studentOrgData is not available (shouldn't happen in normal flow)
        let employerCode: string | undefined;

        // Try to find a mapped code for employer (if orgHrn provided)
        if (orgHrn) {
          for (const code of orgArray) {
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

        // Fallback to first code if no mapping found or orgHrn not provided
        if (!employerCode) {
          employerCode = orgArray[0];
        }

        // Set employer and organization (organization = employer)
        assignments.employer = employerCode;
        assignments.organization = employerCode;

        // For secondaryUnit and additionalUnit, use remaining codes (excluding employer)
        const remainingCodes = orgArray.filter(code => code !== employerCode);

        if (remainingCodes.length > 0) {
          assignments.secondaryUnit = remainingCodes[0];
        }

        if (remainingCodes.length > 1) {
          assignments.additionalUnit = remainingCodes[1];
        }
      } else {
        // For employees and affiliates: use positional assignment
        if (orgArray.length > 0) {
          assignments.employer = orgArray[0];
          assignments.organization = orgArray[0]; // organization = employer
        }

        if (orgArray.length > 1) {
          assignments.secondaryUnit = orgArray[1];
        }

        if (orgArray.length > 2) {
          assignments.additionalUnit = orgArray[2];
        }
      }

      // Add skipReason if determined earlier
      if (skipReason) {
        assignments.skipReason = skipReason;
      }

      // Add person type based on available employer info
      switch(highestPrioritySource) {
        case 'employeeInfo':
          assignments.personType = PERSON_TYPE.EMPLOYEE;
          break;
        case 'studentInfo':
          assignments.personType = PERSON_TYPE.STUDENT;
          break;
        case 'affiliateInfo':
          assignments.personType = PERSON_TYPE.AFFILIATE;
          break;
      }

      return assignments;
    }
  };
};

export type OrgMappings = { 
  forwardMap: Map<string, string>, 
  reverseMap: Map<string, string> 
};

export const loadOrgMap = async (config: Config): Promise<OrgMappings> => {
  const reader = new ReadOrganizations({ config });
  console.log('Reading all organizations...');
  const allOrganizations: HuronOrganization[] = await reader.readAllOrganizationsNonTokenized({
    pagination: { pageSize: 500 },
    includeFields: [ 'hrn', 'id', 'sourceIdentifier' ]
  });
  // Turn the array into a map of sourceIdentifier to HRN for easy lookup, and log any records that are missing sourceIdentifier or HRN
  const forwardMap = new Map<string, string>();
  const reverseMap = new Map<string, string>();
  for (const org of allOrganizations) {
    const { hrn, id } = org;
    const { sourceIdentifier = id } = org;
    if( ! isEmpty(hrn) && ! isEmpty(sourceIdentifier)) {
      forwardMap.set(sourceIdentifier, hrn!);
      reverseMap.set(hrn!, sourceIdentifier);
    } else if (isEmpty(sourceIdentifier)) {
      console.warn(`Organization missing sourceIdentifier: ${JSON.stringify(org)}`);
    }
  }
  console.log(`Found ${forwardMap.size} organizations`);
  return { forwardMap, reverseMap };
}



if(require.main === module) {
  const testEnvironment = TestEnvironment('DATA_MAPPER_ORG');

  [
    'SYNC_BUID'
  ].forEach(testEnvironment.getVarOrEmptyString);

  (async () => {
    const { HURON_PERSON_CONFIG_PATH, SYNC_BUID:buid } = process.env;
    const localConfigPath = HURON_PERSON_CONFIG_PATH || getLocalConfig();
    const config: Config = ConfigManager.getInstance().reset().fromEnvironment().fromFileSystem(localConfigPath).getConfig('person');
    const orgMap = await loadOrgMap(config);
    console.log(`Organization Map: ${JSON.stringify(Array.from(orgMap.forwardMap.entries()).slice(0, 10), null, 2)}...`); // Log first 10 entries for brevity

    if(!buid) {
      console.error('Missing required SYNC_BUID environment variable!');
      process.exit(1);
    }
    const termsDataSource = new BuCdmCurrentTermsDataSource({ config });
    const currentTerms = await termsDataSource.fetchRaw();
    const dataSource = new BuCdmPersonDataSource({ config, buid });
    const rawData = await dataSource.fetchRaw();
    const person = removeEmptyValues(rawData[0]) || {};

    // Create orgHrn function from the loaded orgMap
    const orgHrn = (sourceOrgId: string) => orgMap.forwardMap.get(sourceOrgId);

    const orgAssignments: OrgAssignments = OrgMapper({ 
      person, 
      currentTerms, 
      removeNullValues: false,
      orgHrn
    }).getOrgs();

    console.log(`Organization Assignments: ${JSON.stringify(orgAssignments, null, 2)}`);
  })()};