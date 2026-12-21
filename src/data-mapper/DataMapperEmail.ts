import { removeNullValues as removeNulls } from "../Utils";
import { DataMapperHeuristics, EMAIL_TYPE, SOURCE } from "./DataMapperHeuristics";

export type EmailType = { priority: number; type: string; source?: string; active: boolean; }

/**
 * The email types in priority order. Only the active ones count: an email of an inactive type is never selected.
 * The inactive ones are kept in case they become relevant again.
 *
 * Only priority 5 is active: a University email from VDS. SOURCE.VDS is DataMapperHeuristics' reading of any source
 * containing "vds" (case-insensitive); in practice the source it matches is "PersonRegistryVDS".
 */
const EmailTypes = [
  { priority: 1, source: SOURCE.SAP, type: EMAIL_TYPE.UNIVERSITY, active: false },
  { priority: 2, source: SOURCE.SAP, type: EMAIL_TYPE.BUEMAIL, active: false },
  { priority: 3, source: SOURCE.CS, type: EMAIL_TYPE.UNIVERSITY, active: false },
  { priority: 4, source: SOURCE.CS, type: EMAIL_TYPE.BUEMAIL, active: false },
  { priority: 5, source: SOURCE.VDS, type: EMAIL_TYPE.UNIVERSITY, active: true },
  { priority: 6, source: SOURCE.VDS, type: EMAIL_TYPE.BUEMAIL, active: false },
  { priority: 7, type: EMAIL_TYPE.UNIVERSITY, active: false },
  { priority: 8, type: EMAIL_TYPE.BUEMAIL, active: false },
  { priority: 9, type: EMAIL_TYPE.PERSONAL, active: false }
] as EmailType[];


/**
 * This mapper selects from the available emails the one of the highest-priority active type (EmailTypes above).
 * Among emails of the same type, the first in the list wins.
 * If no email is of an active type, the person gets no email (undefined): there is no fallback to another email.
 *
 * @param person 
 * @returns 
 */
export const EmailMapper = (person: any, removeNullValues:boolean = true): { getEmail: () => any } => {

  if(removeNullValues) {
    person = removeNulls(person);
  }

  const { email:basicEmails = [] } = person;

  const heuristicEmails = basicEmails.map((e: any) => ({
    ...e,
    getSource: () => new DataMapperHeuristics(e?.source).getSource(),
    getEmailType: () => new DataMapperHeuristics(e?.type).getEmailType()
  }));

  let emailAddr;

  return {
    getEmail: () => {
      if(heuristicEmails.length === 0) {
        return emailAddr;      
      } else {
        // Keep only emails of an active type, then sort them by priority
        const activeTypes = EmailTypes.filter(et => et.active);
        const activeTypeOf = (e: any) => activeTypes.find(et => et.type === e.getEmailType() && (et.source ? et.source === e.getSource() : true));
        const sortedEmails = heuristicEmails
          .filter((e: any) => activeTypeOf(e))
          .sort((a: any, b: any) => activeTypeOf(a)!.priority - activeTypeOf(b)!.priority);
        // No email of an active type: the person gets no email
        return sortedEmails[0]?.address;
      }
    }
  }
}