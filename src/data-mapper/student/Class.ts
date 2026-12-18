
/**
 * The studentClass enrollmentReason codes that keep a class from counting, whatever its status: WDRW (withdrawn)
 * and EWAT (on a wait list: the requirements' author does not count wait-listed classes).
 */
export const EXCLUDED_CLASS_REASONS: readonly string[] = [ 'WDRW', 'EWAT' ];

/** The studentClass enrollmentStatus codes of a class the student is enrolled in. */
export const ENROLLED_CLASS_STATUSES: readonly string[] = [ 'E' ];

/** One entry of studentSemesterInfo.studentClass */
export class Class {
  constructor(private studentClass: any) { }

  /**
   * Determines if a class counts as enrollment: its enrollmentStatus code is one of
   * ENROLLED_CLASS_STATUSES ('E') and its enrollmentReason code is not one of EXCLUDED_CLASS_REASONS
   * ('WDRW', 'EWAT'). Codes are trimmed and compared exactly. A blank reason does not exclude the class.
   *
   * @returns true if the class counts as enrollment, false otherwise
   */
  public isEnrolledClass = (): boolean => {
    const status = this.trimmedCode(this.studentClass?.enrollmentStatus);
    const reason = this.trimmedCode(this.studentClass?.enrollmentReason);
    return ENROLLED_CLASS_STATUSES.includes(status) && !EXCLUDED_CLASS_REASONS.includes(reason);
  };

  /** The trimmed code of a coded value ({ code, description }), or a blank string */
  private trimmedCode = (value: any): string => {
    return `${value?.code ?? ''}`.trim();
  };
}