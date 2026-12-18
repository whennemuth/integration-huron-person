import { Term } from '../../data-source/CurrentTermsDataSource';
import { Class } from "./Class";
import { TermId } from "./TermId";

/**
 * The formOfStudy values of an enrolled semester. 'ABRD' (Study Abroad) does not count: the requirements' author
 * rejected it.
 */
export const ENROLLED_FORMS_OF_STUDY: readonly string[] = [ 'ENRL' ];

/** A term, for one academic career, that a semester can be matched against */
type CareerTerm = { term: string, academicCareer: string };

/**
 * One entry of studentInfo.studentSemester: whether it is current, enrolled, and which term it is for.
 */
export class Semester {
  private semesterTermCode: string;
  private semesterCareerCode: string;

  constructor(private semester: any) {
    this.semesterTermCode = `${semester?.studentSemesterInfo?.academicTerm?.term?.code ?? ''}`.trim();
    this.semesterCareerCode = `${semester?.studentSemesterInfo?.academicCareer?.code ?? ''}`.trim();
  }

  /**
   * The semesters that are current (isCurrent) and enrolled (isEnrolled). A person with none is not a student by
   * the current-term rule ("scenario A").
   */
  public static getCurrentSemesters = (studentSemester: any[], currentTerms: Term[]): any[] => {
    return (studentSemester ?? []).filter((semester: any) => {
      const semesterObj = new Semester(semester);
      return semesterObj.isCurrent(currentTerms) && semesterObj.isEnrolled();
    });
  };

  /**
   * The prior spring terms of the current summer terms: for each current term (currentInd 'Y') that is a summer term,
   * the spring term of the same year, for the same academic career (summer 2265 -> spring 2261). Empty when no
   * current term is a summer term.
   */
  public static getPriorSpringTerms = (currentTerms: Term[]): CareerTerm[] => {
    const springTerms: CareerTerm[] = [];
    for (const term of currentTerms ?? []) {
      if (term?.currentInd !== 'Y') {
        continue;
      }
      const termId = new TermId(term.term);
      if ( ! termId.isSummer()) {
        continue;
      }
      const spring = termId.getPriorSpring();
      if (spring) {
        springTerms.push({ term: spring.toString(), academicCareer: `${term.academicCareer ?? ''}`.trim() });
      }
    }
    return springTerms;
  };

  /**
   * The summer exception to the current-term rule: when a career's current term is a summer term, the semesters of
   * the spring term before it, for that career, that are enrolled (isEnrolled). Empty when no current term is a
   * summer term. The caller applies it only to a person with no current, enrolled semester (getQualifyingSemesters).
   */
  public static getPriorSpringSemesters = (studentSemester: any[], currentTerms: Term[]): any[] => {
    const springTerms = Semester.getPriorSpringTerms(currentTerms);
    if (springTerms.length === 0) {
      return [];
    }
    return (studentSemester ?? []).filter((semester: any) => {
      const semesterObj = new Semester(semester);
      return semesterObj.isIn(springTerms) && semesterObj.isEnrolled();
    });
  };

  /**
   * Determines if a semester is current based on the currentTerms data.
   * A semester is considered current if its term code and academic career code match
   * a term in currentTerms where currentInd === 'Y'.
   *
   * @param currentTerms - Array of current term data from the system
   * @returns true if the semester is current, false otherwise
   */
  public isCurrent = (currentTerms: Term[]): boolean => {
    return this.isIn((currentTerms ?? []).filter(term => term?.currentInd === 'Y'));
  };

  /**
   * Whether the semester's term code and academic career code match one of the given terms. A semester missing
   * either matches none.
   */
  private isIn = (terms: CareerTerm[]): boolean => {
    if (!this.semesterTermCode || !this.semesterCareerCode) {
      return false;
    }
    return terms.some(term =>
      `${term.term ?? ''}`.trim() === this.semesterTermCode &&
      `${term.academicCareer ?? ''}`.trim() === this.semesterCareerCode
    );
  };

  public isSummer = (): boolean => new TermId(this.semesterTermCode).isSummer();

  public isSpring = (): boolean => new TermId(this.semesterTermCode).isSpring();

  public isFall = (): boolean => new TermId(this.semesterTermCode).isFall();

  /**
   * Determines if a semester is enrolled: its formOfStudy (trimmed) is one of ENROLLED_FORMS_OF_STUDY,
   * and at least one of its classes counts as enrollment (isEnrolledClass). A semester with no class
   * list, or none that counts, is not enrolled, whatever its registrationStatus.
   *
   * @returns true if the semester is enrolled, false otherwise
   */
  public isEnrolled = (): boolean => {
    const info = this.semester?.studentSemesterInfo;
    const formOfStudy = `${info?.formOfStudy ?? ''}`.trim();
    if (!ENROLLED_FORMS_OF_STUDY.includes(formOfStudy)) {
      return false;
    }
    const classes = info?.studentClass;
    // An array in CDM; a single class object is accepted too
    const classList: any[] = Array.isArray(classes) ? classes : (classes ? [ classes ] : []);
    return classList.some(studentClass => (new Class(studentClass)).isEnrolledClass());
  };

}
