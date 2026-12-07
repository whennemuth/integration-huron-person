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

const logTerminated = (pos: any, personId: string) => {
  const { BasicData: { position } = {}, Department = {} } = pos?.positionInfo || {};
  const json = JSON.stringify({ position, Department });
  console.log(`⚠ Person ${personId}: Position is terminated: ${json}`);
}

export type EmployeeOrgParams = {
  positions: any[];
  personId: string;
  currentDate?: Date;
};

/**
 * Returns the organizationalUnit of each active (or active+) position, trimmed, in priority order:
 * the main position (mainPernrIndicator=Y) first, then active before active+, otherwise source order.
 * Inactive positions are logged and left out. Duplicates are kept: the caller dedupes.
 */
export const getEmployeeOrgCodes = (params: EmployeeOrgParams): string[] => {
  const { positions, personId, currentDate = new Date() } = params;

  // First, filter to only include active positions (active or active+)
  const activePositions = positions.filter((pos: any) => {
    const status = getPositionStatus(pos, currentDate);
    const active = status === 'active' || status === 'active+';
    if (!active) {
      logTerminated(pos, personId);
    }
    return active;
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
