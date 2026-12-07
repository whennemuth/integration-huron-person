import { isEmpty, isNotEmpty } from '../Utils';

/**
 * The affiliate concern of OrgMapper (DataMapperOrg.ts): whether a person counts as an affiliate,
 * and the org code an affiliate contributes.
 */

/** Affiliates have no org unit of their own: they all get this org code. */
export const AFFILIATE_ORG_ID = 'AFFILIATE';

/**
 * The a person is not an employee or a student, then they automatically quallify as an
 * affiliate, EVEN IF THEIR INFO IS EMPTY! This make affiliate the default "fallthrough"
 * category for a person who is not an employee or a student.
 * The reason for this is that the we would NOT receive that persons record to be performing
 * this analysis on it if upstream logic (at the source system) had not determined that they
 * neither of the 3. Therefore, if they are not an employee or a student, they MUST be an
 * affiliate, regardless of whether their affiliateInfo is empty or not. This is a business
 * rule that we must follow.
 * @param affiliateInfo
 * @returns
 */
export const qualifiesAsAffiliate = (affiliateInfo: any): boolean => {
  // Always a potential affiliate.
  return true;

  if( isNotEmpty(affiliateInfo) ) {
    // If either organizationalUnit or department is present, we consider AFFILIATE as orgId.
    const { organizationalUnit, department } = affiliateInfo;
    if( ! isEmpty(organizationalUnit) || ! isEmpty(department) ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether affiliateInfo carries an organizationalUnit or department code. Unlike qualifiesAsAffiliate,
 * this is what OrgMapper's skip determination uses to tell whether the person has affiliate info.
 */
export const hasAffiliateUnit = (affiliateInfo: any): boolean => {
  return Boolean(affiliateInfo && (
    isNotEmpty(affiliateInfo.organizationalUnit?.code) ||
    isNotEmpty(affiliateInfo.department?.code)
  ));
};

/**
 * The org codes an affiliate contributes: AFFILIATE_ORG_ID if the person qualifies, else none.
 */
export const getAffiliateOrgCodes = (affiliateInfo: any): string[] => {
  return qualifiesAsAffiliate(affiliateInfo) ? [ AFFILIATE_ORG_ID ] : [];
};
