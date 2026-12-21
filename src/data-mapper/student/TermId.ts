export type TermName = 'SPRING' | 'SUMMER' | 'FALL';

export type TermNumber = 1 | 5 | 8;

export enum TermData {
  SPRING = 1,
  SUMMER = 5,
  FALL = 8
}

/**
 * A term code as CDM gives it (academicTerm.term.code on a semester, term on a current term): four digits, a century
 * digit (2 for the 2000s), a two-digit year and a term digit (1 spring, 5 summer, 8 fall). 2268 is Fall 2026, 2265
 * Summer 2026, 2261 Spring 2026.
 *
 * A code that is missing, blank, not four digits or has another term digit is invalid: it is none of spring, summer
 * or fall, and has no prior spring term.
 */
export class TermId {
  private millenium: number;
  private year: number;
  private termNumber: TermNumber;
  private invalidReason: string = '';
  private termIdStr: string;

  constructor(termId: string|number|undefined|null) {
    this.termIdStr = `${termId ?? ''}`.trim();
    if (this.termIdStr.length !== 4) {
      this.invalidReason = 'Term ID must be 4 characters long';
      return;
    }
    if ( ! /^\d{4}$/.test(this.termIdStr)) {
      this.invalidReason = 'Term ID must be numeric';
      return;
    }
    const termNumber = Number(this.termIdStr.slice(3,4));
    if (![1, 5, 8].includes(termNumber)) {
      this.invalidReason = 'Invalid term number';
      return;
    }
    this.millenium = Number(this.termIdStr.slice(0,1));
    this.year = Number(this.termIdStr.slice(1,3));
    this.termNumber = termNumber as TermNumber;
  }

  public getTermName(): TermName | undefined {
    return this.isValidTerm() ? TermData[this.termNumber] as TermName : undefined;
  }

  public isSpring(): boolean {
    return this.isValidTerm() && this.termNumber === TermData.SPRING;
  }

  public isSummer(): boolean {
    return this.isValidTerm() && this.termNumber === TermData.SUMMER;
  }

  public isFall(): boolean {
    return this.isValidTerm() && this.termNumber === TermData.FALL;
  }

  /**
   * The spring term of the same year (2265 -> 2261), or undefined for an invalid term code. For a spring term it is
   * the term itself.
   */
  public getPriorSpring(): TermId | undefined {
    if ( ! this.isValidTerm()) {
      return undefined;
    }
    return new TermId(`${this.termIdStr.slice(0,3)}${TermData.SPRING}`);
  }

  /** The century digit (2 for the 2000s) */
  public getMillenium(): number {
    return this.millenium;
  }

  public getYear(): number {
    return this.year;
  }

  public isValidTerm(): boolean {
    return this.invalidReason === '';
  }

  public getInvalidReason(): string {
    return this.invalidReason;
  }

  /** The term code, trimmed (a blank string for a missing one) */
  public toString(): string {
    return this.termIdStr;
  }
}
