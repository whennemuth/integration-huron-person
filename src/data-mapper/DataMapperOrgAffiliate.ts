import { isEmpty, isNotEmpty } from '../Utils';

/**
 * The affiliate concern of OrgMapper (DataMapperOrg.ts): whether a person counts as an affiliate,
 * and the org code an affiliate contributes.
 */

/** Affiliates have no org unit of their own: they all get this org code. */
export const AFFILIATE_ORG_ID = 'AFFILIATE';

/**
 * Parses a CDM date: YYYYMMDD, as CDM sends its other dates, or YYYY-MM-DD (with or without a time
 * after it). Returns the date at local midnight, or null if the value is not a real date.
 */
export const parseCdmDate = (value: any): Date | null => {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:$|T)/.exec(value.trim());
  if (!match) return null;
  const [ year, month, day ] = match.slice(1).map(part => parseInt(part, 10));
  const date = new Date(year, month - 1, day);
  const real = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  return real ? date : null;
};

/**
 * A person is an affiliate if:
 * - affiliateType is not null (CDM sends it as an array of strings: at least one must be non-blank)
 * and
 * - guestUntil is blank or >= today
 *
 * A guestUntil that is neither blank nor a date (see parseCdmDate) does not qualify, and is logged.
 * Affiliate is not a fallthrough: a person who is not an employee, a student or an affiliate has no
 * person type.
 * @param affiliateInfo The person's affiliateInfo
 * @param currentDate Defaults to now. Only its calendar day counts.
 */
export const qualifiesAsAffiliate = (affiliateInfo: any, currentDate: Date = new Date()): boolean => {
  const { affiliateType, guestUntil } = affiliateInfo || {};

  const types: any[] = Array.isArray(affiliateType) ? affiliateType : [ affiliateType ];
  if ( ! types.some(type => isNotEmpty(type))) {
    return false;
  }

  if (isEmpty(guestUntil)) {
    return true;
  }

  const guestUntilDate = parseCdmDate(guestUntil);
  if ( ! guestUntilDate) {
    console.warn(`⚠ affiliateInfo.guestUntil is not a date, so the person is not an affiliate: ${JSON.stringify(guestUntil)}`);
    return false;
  }

  const today = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
  return guestUntilDate >= today;
};
