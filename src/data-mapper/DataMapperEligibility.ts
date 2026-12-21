import { FieldSet } from 'integration-core';

/**
 * Whether a mapped person may be synced to Huron at all. A person is ineligible when:
 * - they match no person type (OrgMapper: employee, student or affiliate), or
 * - their email (EmailMapper: the University email from PersonRegistryVDS) is missing, is not a single
 *   address at exactly bu.edu, or is one of INELIGIBLE_EMAILS.
 *
 * The rule lives here rather than in EmailMapper: EmailMapper answers "which email is this person's",
 * this module answers "is this person syncable", the same question as "has a person type".
 *
 * DataMapper records the reason on the mapped person as the INELIGIBLE_FIELD field. The bulk sync drops
 * an ineligible person before the delta (EligibilityDeltaStrategy) and a single-person sync treats them
 * as having nothing to push (SinglePersonSync): either deactivates them in Huron if they are there.
 */

/** Addresses that never make a person eligible, compared trimmed and case-insensitively */
export const INELIGIBLE_EMAILS: readonly string[] = [ 'met@bu.edu' ];

/** The only domain an eligible person's email may have: exactly this, no subdomain */
export const ELIGIBLE_EMAIL_DOMAIN = 'bu.edu';

/**
 * The mapped person's field carrying the reason they are ineligible. Internal: the leading __ keeps it
 * out of the payload sent to Huron (PersonDataTarget), and it is not a field definition, so it is
 * neither validated nor hashed.
 */
export const INELIGIBLE_FIELD = '__ineligible';

export const INELIGIBLE_REASONS = {
  NO_PERSON_TYPE: 'No person type',
  NO_EMAIL: 'No University email from PersonRegistryVDS',
  NOT_BU_EDU: `Email is not a single address at ${ELIGIBLE_EMAIL_DOMAIN}`,
  EXCLUDED_EMAIL: 'Email is an excluded address',
} as const;

const singleAddressAt = (domain: string) => new RegExp(`^[^\\s@,;]+@${domain.replace(/\./g, '\\.')}$`, 'i');

/**
 * Why a mapped person is ineligible, or undefined when they are eligible. The person type is tested first.
 *
 * @param params.personType - OrgMapper's personType (Employee, Student or Affiliate), undefined for none
 * @param params.email - EmailMapper's email, undefined for none
 * @param params.noPersonTypeDetail - OrgMapper's skip reason, if any, added to the no-person-type reason
 */
export const ineligibilityOf = (params: {
  personType?: string, email?: string, noPersonTypeDetail?: string
}): string | undefined => {
  const { personType, email, noPersonTypeDetail } = params;

  if (!`${personType ?? ''}`.trim()) {
    return noPersonTypeDetail
      ? `${INELIGIBLE_REASONS.NO_PERSON_TYPE}: ${noPersonTypeDetail}`
      : INELIGIBLE_REASONS.NO_PERSON_TYPE;
  }

  const address = `${email ?? ''}`.trim();
  if (!address) {
    return INELIGIBLE_REASONS.NO_EMAIL;
  }
  if (!singleAddressAt(ELIGIBLE_EMAIL_DOMAIN).test(address)) {
    return INELIGIBLE_REASONS.NOT_BU_EDU;
  }
  const lowerCase = address.toLowerCase();
  if (INELIGIBLE_EMAILS.some(excluded => excluded.trim().toLowerCase() === lowerCase)) {
    return `${INELIGIBLE_REASONS.EXCLUDED_EMAIL} (${lowerCase})`;
  }
  return undefined;
};

/**
 * The reason recorded on a mapped person (INELIGIBLE_FIELD), or undefined when they are eligible
 */
export const ineligibilityReasonOf = (fieldSet?: FieldSet): string | undefined => {
  const field = fieldSet?.fieldValues?.find(fv => INELIGIBLE_FIELD in fv);
  const reason = field?.[INELIGIBLE_FIELD];
  return reason === undefined || reason === null || `${reason}`.trim() === '' ? undefined : `${reason}`;
};
