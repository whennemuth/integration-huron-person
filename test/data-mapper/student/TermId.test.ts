import { TermData, TermId } from '../../../src/data-mapper/student/TermId';

describe('TermId', () => {

  describe('parsing a valid term code', () => {
    it('should read the century digit, year and term of a string code', () => {
      const termId = new TermId('2268');
      expect(termId.isValidTerm()).toBe(true);
      expect(termId.getInvalidReason()).toBe('');
      expect(termId.getMillenium()).toBe(2);
      expect(termId.getYear()).toBe(26);
      expect(termId.getTermName()).toBe('FALL');
    });

    it('should accept a numeric code', () => {
      const termId = new TermId(2265);
      expect(termId.isValidTerm()).toBe(true);
      expect(termId.getTermName()).toBe('SUMMER');
      expect(termId.toString()).toBe('2265');
    });

    it('should trim the code', () => {
      const termId = new TermId(' 2261 ');
      expect(termId.isValidTerm()).toBe(true);
      expect(termId.toString()).toBe('2261');
    });

    it('should name each term by its last digit', () => {
      expect(new TermId('2261').getTermName()).toBe('SPRING');
      expect(new TermId('2265').getTermName()).toBe('SUMMER');
      expect(new TermId('2268').getTermName()).toBe('FALL');
      expect(TermData.SPRING).toBe(1);
      expect(TermData.SUMMER).toBe(5);
      expect(TermData.FALL).toBe(8);
    });
  });

  describe('isSpring, isSummer, isFall', () => {
    it.each([
      [ '2261', true, false, false ],
      [ '2265', false, true, false ],
      [ '2268', false, false, true ],
      [ '1998', false, false, true ],
    ])('should classify %s', (code, spring, summer, fall) => {
      const termId = new TermId(code);
      expect(termId.isSpring()).toBe(spring);
      expect(termId.isSummer()).toBe(summer);
      expect(termId.isFall()).toBe(fall);
    });
  });

  describe('an invalid term code', () => {
    it.each([
      [ 'undefined', undefined, 'Term ID must be 4 characters long' ],
      [ 'null', null, 'Term ID must be 4 characters long' ],
      [ 'blank', '   ', 'Term ID must be 4 characters long' ],
      [ 'too short', '226', 'Term ID must be 4 characters long' ],
      [ 'too long', '22681', 'Term ID must be 4 characters long' ],
      [ 'not all digits', '22A8', 'Term ID must be numeric' ],
      [ 'a number Number() accepts that is not four digits', '1e10', 'Term ID must be numeric' ],
      [ 'a sign', '-268', 'Term ID must be numeric' ],
      [ 'a decimal', '22.8', 'Term ID must be numeric' ],
      [ 'another term digit', '2264', 'Invalid term number' ],
    ])('should be invalid when %s', (_label, code, reason) => {
      const termId = new TermId(code as any);
      expect(termId.isValidTerm()).toBe(false);
      expect(termId.getInvalidReason()).toBe(reason);
    });

    it('should be none of spring, summer or fall, have no name and no prior spring', () => {
      for (const code of [ undefined, null, '', '2264', 'ABCD' ]) {
        const termId = new TermId(code as any);
        expect(termId.isSpring()).toBe(false);
        expect(termId.isSummer()).toBe(false);
        expect(termId.isFall()).toBe(false);
        expect(termId.getTermName()).toBeUndefined();
        expect(termId.getPriorSpring()).toBeUndefined();
      }
    });
  });

  describe('getPriorSpring', () => {
    it('should give the spring term of the same year', () => {
      expect(new TermId('2265').getPriorSpring()?.toString()).toBe('2261');
      expect(new TermId('2268').getPriorSpring()?.toString()).toBe('2261');
      expect(new TermId('1995').getPriorSpring()?.toString()).toBe('1991');
    });

    it('should give a spring term itself', () => {
      expect(new TermId('2261').getPriorSpring()?.toString()).toBe('2261');
    });

    it('should give a valid spring TermId', () => {
      const spring = new TermId('2265').getPriorSpring();
      expect(spring?.isValidTerm()).toBe(true);
      expect(spring?.isSpring()).toBe(true);
      expect(spring?.getYear()).toBe(26);
    });
  });
});
