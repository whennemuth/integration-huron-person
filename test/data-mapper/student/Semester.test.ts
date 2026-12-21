import { ENROLLED_FORMS_OF_STUDY, Semester } from '../../../src/data-mapper/student/Semester';
import { Term } from '../../../src/data-source/CurrentTermsDataSource';
import {
  createMockCurrentTerms, createMockSummerCurrentTerms, createStudentClass, createStudentSemester
} from '../DataMapperOrgFixtures';

describe('Semester', () => {
  const springTerms = createMockCurrentTerms();       // Spring 2026 (2261) current for UGRD and GRAD
  const summerTerms = createMockSummerCurrentTerms(); // Summer 2026 (2265) current for UGRD and GRAD, Fall for LAW
  const dropped = [ createStudentClass('D', 'DROP') ];

  it('should name the enrolled forms of study', () => {
    expect(ENROLLED_FORMS_OF_STUDY).toEqual([ 'ENRL' ]);
  });

  describe('isCurrent', () => {
    const isCurrent = (semester: any, terms: Term[]) => new Semester(semester).isCurrent(terms);

    it('should match a current term on both term and academic career', () => {
      expect(isCurrent(createStudentSemester('2261', 'UGRD', 'CAS'), springTerms)).toBe(true);
    });

    it('should not match a career that is not current in that term', () => {
      expect(isCurrent(createStudentSemester('2261', 'LAW', 'CAS'), springTerms)).toBe(false);
    });

    it('should not match a term whose currentInd is not Y', () => {
      const terms: Term[] = springTerms.map(term => ({ ...term, currentInd: 'N' }));
      expect(isCurrent(createStudentSemester('2261', 'UGRD', 'CAS'), terms)).toBe(false);
    });

    it('should not match a semester without term or career codes', () => {
      expect(isCurrent({}, springTerms)).toBe(false);
      expect(isCurrent(undefined, springTerms)).toBe(false);
      expect(isCurrent(createStudentSemester(undefined as any, 'UGRD', 'CAS'), springTerms)).toBe(false);
      expect(isCurrent(createStudentSemester('2261', undefined as any, 'CAS'), springTerms)).toBe(false);
    });

    it('should trim the codes it compares', () => {
      expect(isCurrent(createStudentSemester(' 2261 ', ' UGRD ', 'CAS'), springTerms)).toBe(true);
    });

    it('should not match when there are no current terms', () => {
      expect(isCurrent(createStudentSemester('2261', 'UGRD', 'CAS'), [])).toBe(false);
      expect(isCurrent(createStudentSemester('2261', 'UGRD', 'CAS'), undefined as any)).toBe(false);
    });
  });

  describe('isEnrolled', () => {
    const semester = (studentClass: any, formOfStudy: any = 'ENRL') =>
      createStudentSemester('2261', 'UGRD', 'CAS', 'Y', studentClass, formOfStudy);
    const isEnrolled = (s: any) => new Semester(s).isEnrolled();

    it('should need formOfStudy ENRL, trimmed', () => {
      expect(isEnrolled(semester([ createStudentClass() ], 'ENRL'))).toBe(true);
      expect(isEnrolled(semester([ createStudentClass() ], ' ENRL '))).toBe(true);
      expect(isEnrolled(semester([ createStudentClass() ], 'ABRD'))).toBe(false);
      expect(isEnrolled(semester([ createStudentClass() ], ''))).toBe(false);
      expect(isEnrolled(semester([ createStudentClass() ], null))).toBe(false);
      const noForm: any = semester([ createStudentClass() ]);
      delete noForm.studentSemesterInfo.formOfStudy;
      expect(isEnrolled(noForm)).toBe(false);
    });

    it('should need at least one enrolled class', () => {
      expect(isEnrolled(semester([ createStudentClass('D', 'DROP'), createStudentClass('E', 'ENRL') ]))).toBe(true);
      expect(isEnrolled(semester([ createStudentClass('D', 'DROP'), createStudentClass('E', 'WDRW') ]))).toBe(false);
      expect(isEnrolled(semester([]))).toBe(false);
      expect(isEnrolled(semester(null))).toBe(false);
    });

    it('should accept a single class object in place of a list', () => {
      expect(isEnrolled(semester(createStudentClass('E', 'ENRL')))).toBe(true);
      expect(isEnrolled(semester(createStudentClass('E', 'WDRW')))).toBe(false);
    });

    it('should not count a semester without studentSemesterInfo', () => {
      expect(isEnrolled({})).toBe(false);
      expect(isEnrolled(undefined)).toBe(false);
    });
  });

  describe('isSpring, isSummer, isFall', () => {
    it('should classify the semester by its term code', () => {
      const spring = new Semester(createStudentSemester('2261', 'UGRD', 'CAS'));
      const summer = new Semester(createStudentSemester('2265', 'UGRD', 'CAS'));
      const fall = new Semester(createStudentSemester('2268', 'UGRD', 'CAS'));
      expect([ spring.isSpring(), spring.isSummer(), spring.isFall() ]).toEqual([ true, false, false ]);
      expect([ summer.isSpring(), summer.isSummer(), summer.isFall() ]).toEqual([ false, true, false ]);
      expect([ fall.isSpring(), fall.isSummer(), fall.isFall() ]).toEqual([ false, false, true ]);
    });

    it('should be none of them, without throwing, for a semester with no term code', () => {
      for (const s of [ {}, undefined, createStudentSemester(undefined as any, 'UGRD', 'CAS') ]) {
        const semester = new Semester(s);
        expect([ semester.isSpring(), semester.isSummer(), semester.isFall() ]).toEqual([ false, false, false ]);
      }
    });
  });

  describe('getCurrentSemesters', () => {
    it('should keep the current, enrolled semesters', () => {
      const current = createStudentSemester('2261', 'UGRD', 'CAS');
      const past = createStudentSemester('2251', 'UGRD', 'ENG');
      const notEnrolled = createStudentSemester('2261', 'GRAD', 'SED', 'Y', dropped);
      expect(Semester.getCurrentSemesters([ past, current, notEnrolled ], springTerms)).toEqual([ current ]);
    });

    it('should return none for no semesters', () => {
      expect(Semester.getCurrentSemesters([], springTerms)).toEqual([]);
      expect(Semester.getCurrentSemesters(undefined as any, springTerms)).toEqual([]);
    });
  });

  describe('getPriorSpringTerms', () => {
    it('should give the spring term of each current summer term, by career', () => {
      expect(Semester.getPriorSpringTerms(summerTerms)).toEqual([
        { term: '2261', academicCareer: 'UGRD' },
        { term: '2261', academicCareer: 'GRAD' }
      ]);
    });

    it('should give none when no current term is a summer term', () => {
      expect(Semester.getPriorSpringTerms(springTerms)).toEqual([]);
      expect(Semester.getPriorSpringTerms([])).toEqual([]);
      expect(Semester.getPriorSpringTerms(undefined as any)).toEqual([]);
    });

    it('should ignore a summer term whose currentInd is not Y', () => {
      const terms: Term[] = summerTerms.map(term => ({ ...term, currentInd: 'N' }));
      expect(Semester.getPriorSpringTerms(terms)).toEqual([]);
    });

    it('should ignore a term with an invalid code', () => {
      const terms: Term[] = [ { ...summerTerms[0], term: '226' }, { ...summerTerms[1], term: undefined as any } ];
      expect(Semester.getPriorSpringTerms(terms)).toEqual([]);
    });
  });

  describe('getPriorSpringSemesters', () => {
    it('should keep an enrolled semester of the spring before a current summer term, for that career', () => {
      const spring = createStudentSemester('2261', 'UGRD', 'CAS');
      expect(Semester.getPriorSpringSemesters([ spring ], summerTerms)).toEqual([ spring ]);
    });

    it('should not keep a spring semester of an earlier year', () => {
      const oldSpring = createStudentSemester('2251', 'UGRD', 'CAS');
      expect(Semester.getPriorSpringSemesters([ oldSpring ], summerTerms)).toEqual([]);
    });

    it('should not keep a spring semester of a career whose current term is not a summer term', () => {
      // LAW's current term is Fall 2026: the fallback is for careers in their summer term only
      const lawSpring = createStudentSemester('2261', 'LAW', 'LAW');
      expect(Semester.getPriorSpringSemesters([ lawSpring ], summerTerms)).toEqual([]);
    });

    it('should not keep a spring semester of a career with no current term', () => {
      const dentSpring = createStudentSemester('2261', 'DENT', 'SDM');
      expect(Semester.getPriorSpringSemesters([ dentSpring ], summerTerms)).toEqual([]);
    });

    it('should not keep a prior spring semester that is not enrolled', () => {
      const droppedSpring = createStudentSemester('2261', 'UGRD', 'CAS', 'Y', dropped);
      const noClasses = createStudentSemester('2261', 'GRAD', 'ENG', 'Y', null);
      const abroad = createStudentSemester('2261', 'UGRD', 'CAS', 'Y', [ createStudentClass() ], 'ABRD');
      expect(Semester.getPriorSpringSemesters([ droppedSpring, noClasses, abroad ], summerTerms)).toEqual([]);
    });

    it('should not keep a fall or summer semester', () => {
      const fall = createStudentSemester('2258', 'UGRD', 'CAS');
      const summer = createStudentSemester('2265', 'UGRD', 'CAS');
      expect(Semester.getPriorSpringSemesters([ fall, summer ], summerTerms)).toEqual([]);
    });

    it('should keep nothing when no current term is a summer term', () => {
      // In spring or fall there is no fallback, whatever spring semesters the person has
      const spring = createStudentSemester('2261', 'UGRD', 'CAS');
      expect(Semester.getPriorSpringSemesters([ spring ], springTerms)).toEqual([]);
      const fallTerms: Term[] = springTerms.map(term => ({ ...term, term: '2268' }));
      expect(Semester.getPriorSpringSemesters([ spring ], fallTerms)).toEqual([]);
    });

    it('should keep the enrolled prior spring semesters of each career in summer', () => {
      const ugrd = createStudentSemester('2261', 'UGRD', 'CAS');
      const grad = createStudentSemester('2261', 'GRAD', 'MET');
      const old = createStudentSemester('2258', 'GRAD', 'ENG');
      expect(Semester.getPriorSpringSemesters([ old, ugrd, grad ], summerTerms)).toEqual([ ugrd, grad ]);
    });

    it('should not throw on a semester without a term code', () => {
      const noTerm = createStudentSemester(undefined as any, 'UGRD', 'CAS');
      expect(() => Semester.getPriorSpringSemesters([ noTerm, {}, undefined ], summerTerms)).not.toThrow();
      expect(Semester.getPriorSpringSemesters([ noTerm, {} ], summerTerms)).toEqual([]);
    });

    it('should return none for no semesters', () => {
      expect(Semester.getPriorSpringSemesters([], summerTerms)).toEqual([]);
      expect(Semester.getPriorSpringSemesters(undefined as any, summerTerms)).toEqual([]);
    });
  });
});
