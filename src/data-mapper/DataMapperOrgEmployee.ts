import { isNotEmpty } from '../Utils';

/**
 * The employee concern of OrgMapper (DataMapperOrg.ts): which of a person's employeeInfo positions
 * count, and the organizational units they contribute, in priority order.
 */

export type PositionStatus = 'active' | 'active+' | 'inactive';

/**
 * Validates if a date string is in YYYYMMDD format and represents a valid date.
 * @param dateStr - Date string to validate (e.g., "20240101")
 * @returns true if valid date, false otherwise
 */
export const isValidDate = (dateStr: any): boolean => {
  if (!dateStr || typeof dateStr !== 'string') return false;

  // Check format: exactly 8 digits
  if (!/^\d{8}$/.test(dateStr)) return false;

  const year = parseInt(dateStr.substring(0, 4), 10);
  const month = parseInt(dateStr.substring(4, 6), 10);
  const day = parseInt(dateStr.substring(6, 8), 10);

  // Basic validation
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  // Check if date is valid using Date object
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
};

/**
 * Converts YYYYMMDD string to Date object.
 * @param dateStr - Date string in YYYYMMDD format
 * @returns Date object or null if invalid
 */
const parseDate = (dateStr: string): Date | null => {
  if (!isValidDate(dateStr)) return null;

  const year = parseInt(dateStr.substring(0, 4), 10);
  const month = parseInt(dateStr.substring(4, 6), 10) - 1; // Month is 0-indexed
  const day = parseInt(dateStr.substring(6, 8), 10);

  return new Date(year, month, day);
};

/**
 * Determines the status of a position based on employmentDate and terminationDate.
 *
 * Status definitions:
 * - "active": employmentDate <= currentDate < terminationDate
 * - "active+": employmentDate <= currentDate && (terminationDate is empty or not a valid date)
 * - "inactive": Any of the following:
 *   - currentDate >= terminationDate
 *   - Both dates are empty or invalid
 *   - employmentDate is empty or invalid
 *
 * @param position - Position object containing BasicData with employmentDate and terminationDate
 * @param currentDate - Current date for comparison (defaults to today)
 * @returns 'active', 'active+', or 'inactive'
 */
export const getPositionStatus = (position: any, currentDate: Date = new Date()): PositionStatus => {
  const basicData = position?.positionInfo?.BasicData || {};
  const employmentDateStr = basicData.employmentDate;
  const terminationDateStr = basicData.terminationDate;

  // Check if employmentDate is valid
  const hasValidEmploymentDate = isValidDate(employmentDateStr);
  const hasValidTerminationDate = isValidDate(terminationDateStr);

  // Inactive case 4 & 5: employmentDate is empty/invalid
  if (!hasValidEmploymentDate) {
    return 'inactive';
  }

  const employmentDate = parseDate(employmentDateStr)!;

  // Check if employment has started
  if (employmentDate > currentDate) {
    return 'inactive'; // Employment hasn't started yet
  }

  // Active+ case 2: employmentDate <= currentDate && terminationDate is empty/invalid
  if (!hasValidTerminationDate) {
    return 'active+';
  }

  const terminationDate = parseDate(terminationDateStr)!;

  // Inactive case 3: currentDate >= terminationDate
  if (currentDate >= terminationDate) {
    return 'inactive';
  }

  // Active case 1: employmentDate <= currentDate < terminationDate
  return 'active';
};

/**
 * The sapEmpStatus codes of a position that counts towards Staff. Only the code is read: the descriptions were
 * entered freeform and are unreliable (code '1' often reads "Inactive" but counts). Any other code ('0', '2',
 * '4' LOA, ...), or a blank or missing one, does not count, whatever the position's dates.
 */
export const ACTIVE_SAP_EMP_STATUS_CODES: readonly string[] = ['1', '3'];

/**
 * True if the position belongs to a student employee: its employeeSubGroup description starts with the word
 * "Student" (Student Undergrad, Student Graduate, Student PhD, Student One-Time), ignoring case and surrounding
 * whitespace. Such a person is a student, not staff: their org comes from their enrollment.
 */
export const isStudentEmployeePosition = (position: any): boolean => {
  const description = position?.positionInfo?.BasicData?.employeeSubGroup?.description;
  return typeof description === 'string' && /^student\b/i.test(description.trim());
};

/**
 * True if the position's sapEmpStatus code, trimmed, is in ACTIVE_SAP_EMP_STATUS_CODES.
 */
export const hasActiveSapEmpStatus = (position: any): boolean => {
  const code = position?.positionInfo?.BasicData?.sapEmpStatus?.code;
  return code !== undefined && code !== null && ACTIVE_SAP_EMP_STATUS_CODES.includes(`${code}`.trim());
};

/**
 * Why the position does not count towards Staff, or undefined if it does. A position counts when its dates make it
 * active (getPositionStatus: active or active+), its sapEmpStatus code is accepted, and it is not a student
 * employee's.
 */
export const positionExclusionOf = (position: any, currentDate: Date = new Date()): string | undefined => {
  const status = getPositionStatus(position, currentDate);
  if (status === 'inactive') {
    return 'Position is not active by its dates';
  }
  if (!hasActiveSapEmpStatus(position)) {
    const code = position?.positionInfo?.BasicData?.sapEmpStatus?.code;
    return `Position's sapEmpStatus code (${code ?? 'none'}) is not one of ${ACTIVE_SAP_EMP_STATUS_CODES.join(', ')}`;
  }
  if (isStudentEmployeePosition(position)) {
    return 'Position is a student employee\'s';
  }
  return undefined;
};

/**
 * True if the position counts towards Staff (see positionExclusionOf).
 */
export const isActivePosition = (position: any, currentDate: Date = new Date()): boolean =>
  positionExclusionOf(position, currentDate) === undefined;

const logDropped = (pos: any, personId: string, reason: string) => {
  const { BasicData: { position } = {}, Department = {} } = pos?.positionInfo || {};
  const json = JSON.stringify({ position, Department });
  console.log(`⚠ Person ${personId}: ${reason}: ${json}`);
}

export type EmployeeOrgParams = {
  positions: any[];
  personId: string;
  currentDate?: Date;
};

/**
 * Returns the organizationalUnit of each position that counts towards Staff (positionExclusionOf), trimmed, in
 * priority order: the main position (mainPernrIndicator=Y) first, then active before active+, otherwise source
 * order. Other positions are logged with the reason and left out. Duplicates are kept: the caller dedupes.
 */
export const getEmployeeOrgCodes = (params: EmployeeOrgParams): string[] => {
  const { positions, personId, currentDate = new Date() } = params;

  // First, filter to only include positions that count towards Staff
  const activePositions = positions.filter((pos: any) => {
    const exclusion = positionExclusionOf(pos, currentDate);
    if (exclusion) {
      logDropped(pos, personId, exclusion);
    }
    return !exclusion;
  });

  // Sort active positions by:
  // 1. mainPernrIndicator (Y first = primary)
  // 2. status (active before active+)
  const sortedPositions = [...activePositions].sort((a: any, b: any) => {
    const mainPernrA = a?.positionInfo?.BasicData?.mainPernrIndicator || 'N';
    const mainPernrB = b?.positionInfo?.BasicData?.mainPernrIndicator || 'N';
    const statusA = getPositionStatus(a, currentDate);
    const statusB = getPositionStatus(b, currentDate);

    // First priority: mainPernrIndicator (Y before N)
    if (mainPernrA === 'Y' && mainPernrB !== 'Y') return -1;
    if (mainPernrA !== 'Y' && mainPernrB === 'Y') return 1;

    // Second priority: status (active before active+)
    if (mainPernrA === mainPernrB) {
      if (statusA === 'active' && statusB === 'active+') return -1;
      if (statusA === 'active+' && statusB === 'active') return 1;
    }

    return 0; // Maintain relative order
  });

  // Extract organizationalUnits in priority order (primary, secondary, tertiary)
  const orgCodes: string[] = [];
  for (const pos of sortedPositions) {
    const { positionInfo: { Department: { organizationalUnit } = {}} = {}} = pos;
    if (isNotEmpty(organizationalUnit)) {
      orgCodes.push(`${organizationalUnit}`.trim());
    }
  }
  return orgCodes;
};
