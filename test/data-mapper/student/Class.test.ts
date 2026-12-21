import { Class, ENROLLED_CLASS_STATUSES, EXCLUDED_CLASS_REASONS } from '../../../src/data-mapper/student/Class';
import { createStudentClass } from '../DataMapperOrgFixtures';

describe('Class', () => {
  const isEnrolledClass = (studentClass: any) => new Class(studentClass).isEnrolledClass();

  it('should name the enrolled statuses and the excluded reasons', () => {
    expect(ENROLLED_CLASS_STATUSES).toEqual([ 'E' ]);
    expect(EXCLUDED_CLASS_REASONS).toEqual([ 'WDRW', 'EWAT' ]);
  });

  describe('isEnrolledClass', () => {
    it('should count status E for any reason but WDRW and EWAT', () => {
      expect(isEnrolledClass(createStudentClass('E', 'ENRL'))).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', 'EWAT'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('E', ' EWAT '))).toBe(false);
      expect(isEnrolledClass(createStudentClass('E', 'WDRW'))).toBe(false);
    });

    it('should not count a status other than E', () => {
      expect(isEnrolledClass(createStudentClass('D', 'DROP'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('D', 'ENRL'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('W', 'RCMP'))).toBe(false);
      expect(isEnrolledClass(createStudentClass('', 'ENRL'))).toBe(false);
    });

    it('should trim codes and compare them exactly', () => {
      expect(isEnrolledClass(createStudentClass(' E ', 'ENRL '))).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', ' WDRW '))).toBe(false);
      expect(isEnrolledClass(createStudentClass('e', 'ENRL'))).toBe(false);
    });

    it('should count status E with a missing or blank reason', () => {
      expect(isEnrolledClass({ enrollmentStatus: { code: 'E' } })).toBe(true);
      expect(isEnrolledClass({ enrollmentStatus: { code: 'E' }, enrollmentReason: null })).toBe(true);
      expect(isEnrolledClass(createStudentClass('E', ''))).toBe(true);
    });

    it('should not count a missing class or status', () => {
      expect(isEnrolledClass(undefined)).toBe(false);
      expect(isEnrolledClass(null)).toBe(false);
      expect(isEnrolledClass({})).toBe(false);
      expect(isEnrolledClass({ enrollmentStatus: null, enrollmentReason: { code: 'ENRL' } })).toBe(false);
    });

    it('should read the code of a coded value, not the value itself', () => {
      // CDM codes come as { code, description }: reading the object as a string gives "[object Object]"
      expect(isEnrolledClass({
        enrollmentStatus: { code: 'E', description: 'Enrolled' },
        enrollmentReason: { code: 'ENRL', description: 'Enroll' }
      })).toBe(true);
      expect(isEnrolledClass({
        enrollmentStatus: { code: 'E', description: 'Enrolled' },
        enrollmentReason: { code: 'WDRW', description: 'Withdrawn' }
      })).toBe(false);
      // A bare string is not a coded value
      expect(isEnrolledClass({ enrollmentStatus: 'E', enrollmentReason: 'ENRL' })).toBe(false);
    });
  });
});
