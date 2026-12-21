import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import {
  ACTIVE_SAP_EMP_STATUS_CODES, getEmployeeOrgCodes, getPositionStatus, hasActiveSapEmpStatus, isActivePosition,
  isStudentEmployeePosition, isValidDate, positionExclusionOf
} from '../../src/data-mapper/DataMapperOrgEmployee';
import { createActivePosition, createMockCurrentTerms, createStudentSemester } from './DataMapperOrgFixtures';

describe('OrgMapper - employee', () => {
  const mockCurrentTerms = createMockCurrentTerms();

  describe('mainPernrIndicator - Primary Position Identification', () => {
    it('should prioritize position with mainPernrIndicator=Y (primary position first)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        personType: 'Employee',
      });
    });

    it('should default mainPernrIndicator to N when missing', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '20200101',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        personType: 'Employee',
      });
    });

    it('should handle position without BasicData (defaults to N)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                Department: {
                  organizationalUnit: '30003827'
                }
              }
            },
            createActivePosition('10003827', 'Y')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should maintain order for multiple secondary positions (mainPernrIndicator=N)', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('20003827', 'N'),
            createActivePosition('30003827', 'N'),
            createActivePosition('10003827', 'Y')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        additionalUnit: '30003827',
        personType: 'Employee',
      });
    });

    it('should handle all positions with mainPernrIndicator=Y (maintain order)', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('20003827', 'Y'),
            createActivePosition('10003827', 'Y')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '20003827',
        organization: '20003827',
        secondaryUnit: '10003827',
        personType: 'Employee',
      });
    });

    it('should handle all positions with mainPernrIndicator=N (maintain order)', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('20003827', 'N'),
            createActivePosition('10003827', 'N')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '20003827',
        organization: '20003827',
        secondaryUnit: '10003827',
        personType: 'Employee',
      });
    });

    it('should handle single position with mainPernrIndicator=Y', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827', 'Y')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should still deduplicate organizationalUnits across positions', () => {
      const person = {
        employeeInfo: {
          positions: [
            createActivePosition('10003827', 'Y'),
            createActivePosition('10003827', 'N')
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' }); // Deduplicated
    });
  });

  describe('Active Position Filtering - employmentDate and terminationDate', () => {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10).replace(/-/g, ''); // YYYYMMDD
    const pastDate = '20200101'; // January 1, 2020
    const futureDate = '20991231'; // December 31, 2099 (far future to avoid test failures)
    const yesterdayDate = new Date(today);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayStr = yesterdayDate.toISOString().slice(0, 10).replace(/-/g, '');
    const tomorrowDate = new Date(today);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowStr = tomorrowDate.toISOString().slice(0, 10).replace(/-/g, '');

    it('should include position with status "active" (employmentDate <= currentDate < terminationDate)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should include position with status "active+" (employmentDate <= currentDate, terminationDate empty)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should include position with status "active+" (employmentDate <= currentDate, terminationDate undefined)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate
                  // terminationDate is undefined
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should include position with status "active+" (employmentDate <= currentDate, terminationDate invalid format)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: 'invalid'
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '10003827', organization: '10003827', personType: 'Employee' });
    });

    it('should exclude position with status "inactive" (currentDate >= terminationDate)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: yesterdayStr
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position with status "inactive" (employmentDate empty)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '',
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position with status "inactive" (employmentDate undefined)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  // employmentDate is undefined
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position with status "inactive" (employmentDate invalid format)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: 'invalid',
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position with status "inactive" (both dates empty)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '',
                  terminationDate: ''
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position with status "inactive" (both dates undefined)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y'
                  // both dates undefined
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should exclude position when employment has not started yet (employmentDate > currentDate)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: tomorrowStr,
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' });
    });

    it('should filter to only active positions when mixed with inactive', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: yesterdayStr // Terminated
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate // Active
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ employer: '20003827', organization: '20003827', personType: 'Employee' }); // Only the active secondary position
    });

    it('should prioritize active over active+ when both mainPernrIndicator=Y', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: '' // active+
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate // active
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        personType: 'Employee',
      });
    });

    it('should prioritize active over active+ when both mainPernrIndicator=N', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: '' // active+
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate // active
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        personType: 'Employee',
      });
    });

    it('should apply full priority: Y+active, Y+active+, N+active, N+active+', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: '' // N + active+
                },
                Department: {
                  organizationalUnit: '40003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: '' // Y + active+
                },
                Department: {
                  organizationalUnit: '20003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'N',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate // N + active
                },
                Department: {
                  organizationalUnit: '30003827'
                }
              }
            },
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: pastDate,
                  terminationDate: futureDate // Y + active
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({
        employer: '10003827',
        organization: '10003827',
        secondaryUnit: '20003827',
        additionalUnit: '30003827',
        personType: 'Employee',
      });
      // 4th org ('40003827' - N + active+) is discarded per CSV spec
    });

    it('should handle position without BasicData (treated as inactive)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                // No BasicData
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' }); // Filtered out as inactive, no person type
    });

    it('should validate date format strictly (reject invalid dates)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
                  sapEmpStatus: { code: '3', description: 'Active' },
                  employmentDate: '20200230', // February 30 doesn't exist
                  terminationDate: futureDate
                },
                Department: {
                  organizationalUnit: '10003827'
                }
              }
            }
          ]
        }
      };
      const mapper = OrgMapper({ person, currentTerms: mockCurrentTerms });
      const result = mapper.getOrgs();
      expect(result).toEqual({ skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' }); // Invalid date treated as inactive, no person type
    });
  });

  describe('isValidDate', () => {
    it('should accept a real YYYYMMDD date', () => {
      expect(isValidDate('20240229')).toBe(true);
    });

    it('should reject impossible, malformed, out-of-range and non-string dates', () => {
      [ '20230229', '20241301', '20240132', '2024-01-01', '2024011', '18991231', '', undefined, 20240101 ]
        .forEach(date => expect(isValidDate(date)).toBe(false));
    });
  });

  describe('getPositionStatus (fixed current date)', () => {
    const currentDate = new Date(2026, 5, 15); // 15 June 2026, midnight
    const position = (employmentDate?: string, terminationDate?: string) => ({
      positionInfo: { BasicData: { employmentDate, terminationDate } }
    });

    it('should be active between employmentDate and terminationDate', () => {
      expect(getPositionStatus(position('20200101', '20261231'), currentDate)).toBe('active');
    });

    it('should be active+ when terminationDate is empty or invalid', () => {
      expect(getPositionStatus(position('20200101', ''), currentDate)).toBe('active+');
      expect(getPositionStatus(position('20200101', '2026-12-31'), currentDate)).toBe('active+');
    });

    it('should be active+ on the employmentDate itself', () => {
      expect(getPositionStatus(position('20260615', ''), currentDate)).toBe('active+');
    });

    it('should be inactive on the terminationDate itself', () => {
      expect(getPositionStatus(position('20200101', '20260615'), currentDate)).toBe('inactive');
    });

    it('should be inactive before employment starts', () => {
      expect(getPositionStatus(position('20260616', ''), currentDate)).toBe('inactive');
    });

    it('should be inactive without a valid employmentDate', () => {
      expect(getPositionStatus(position(undefined, '20261231'), currentDate)).toBe('inactive');
      expect(getPositionStatus({}, currentDate)).toBe('inactive');
    });
  });

  describe('getEmployeeOrgCodes', () => {
    const currentDate = new Date(2026, 5, 15);
    const position = (organizationalUnit: string, mainPernrIndicator: string, terminationDate: string = '') => ({
      positionInfo: {
        BasicData: { mainPernrIndicator, sapEmpStatus: { code: '3' }, employmentDate: '20200101', terminationDate },
        Department: { organizationalUnit }
      }
    });

    it('should put the main position first, then active before active+, and drop inactive positions', () => {
      const positions = [
        position('A', 'N'),             // active+
        position('B', 'N', '20261231'), // active
        position('C', 'Y'),             // main position
        position('D', 'N', '20250101'), // terminated
      ];
      expect(getEmployeeOrgCodes({ positions, personId: 'P1', currentDate })).toEqual([ 'C', 'B', 'A' ]);
    });

    it('should trim org units, skip empty ones and leave duplicates to the caller', () => {
      const positions = [ position(' X ', 'N'), position('', 'N'), position('X', 'N') ];
      expect(getEmployeeOrgCodes({ positions, personId: 'P1', currentDate })).toEqual([ 'X', 'X' ]);
    });

    it('should return no codes for no positions', () => {
      expect(getEmployeeOrgCodes({ positions: [], personId: 'P1', currentDate })).toEqual([]);
    });
  });

  describe('Staff conditions: sapEmpStatus code and student employee subgroup', () => {
    // An active-by-date position (code 3) with its BasicData overridden
    const positionWith = (orgUnit: string, basicData: any, mainPernrIndicator: string = 'N') => {
      const position: any = createActivePosition(orgUnit, mainPernrIndicator);
      position.positionInfo.BasicData = { ...position.positionInfo.BasicData, ...basicData };
      return position;
    };
    const withCode = (code: any, description?: string) => ({ sapEmpStatus: { code, description } });
    const withSubGroup = (description: any) => ({ employeeSubGroup: { code: '39', description } });
    const NO_TYPE = { skipReason: 'Non-student with no employee or affiliate info (personId: UNKNOWN)' };

    it('should accept only the codes 1 and 3', () => {
      expect(ACTIVE_SAP_EMP_STATUS_CODES).toEqual(['1', '3']);
    });

    it('should accept code 1 even when its description reads "Inactive"', () => {
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('1', 'Inactive')))).toBe(true);
      expect(isActivePosition(positionWith('A', withCode('1', 'Inactive')))).toBe(true);
    });

    it('should accept code 3, and a code with surrounding whitespace', () => {
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('3', 'Active')))).toBe(true);
      expect(hasActiveSapEmpStatus(positionWith('A', withCode(' 3 ')))).toBe(true);
    });

    it('should refuse codes 0, 2 and 4, whatever their description', () => {
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('0', 'Withdrawn')))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('2', 'Retiree')))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('4', 'Active')))).toBe(false);
    });

    it('should refuse a blank, null or missing code', () => {
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('')))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', withCode('  ')))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', withCode(null)))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', { sapEmpStatus: {} }))).toBe(false);
      expect(hasActiveSapEmpStatus(positionWith('A', { sapEmpStatus: undefined }))).toBe(false);
      expect(hasActiveSapEmpStatus({})).toBe(false);
    });

    it('should treat a subgroup starting with the word "Student" as a student employee\'s', () => {
      for (const description of ['Student Undergrad', 'Student Graduate', 'Student PhD', 'Student One-Time',
        'student undergrad', '  Student Graduate  ', 'Student']) {
        expect(isStudentEmployeePosition(positionWith('A', withSubGroup(description)))).toBe(true);
      }
    });

    it('should not treat other subgroups as a student employee\'s', () => {
      for (const description of ['SNSFS', 'Exempt', 'Non-Student', 'Students', 'StudentWorker', '', null, undefined]) {
        expect(isStudentEmployeePosition(positionWith('A', withSubGroup(description)))).toBe(false);
      }
      expect(isStudentEmployeePosition(positionWith('A', {}))).toBe(false);
      expect(isStudentEmployeePosition({})).toBe(false);
    });

    it('should give a reason for each condition a position fails, and none when it counts', () => {
      expect(positionExclusionOf(positionWith('A', withCode('3')))).toBeUndefined();
      expect(positionExclusionOf(positionWith('A', { employmentDate: '' }))).toMatch(/not active by its dates/);
      expect(positionExclusionOf(positionWith('A', withCode('4')))).toMatch(/sapEmpStatus code \(4\)/);
      expect(positionExclusionOf(positionWith('A', { sapEmpStatus: undefined }))).toMatch(/sapEmpStatus code \(none\)/);
      expect(positionExclusionOf(positionWith('A', withSubGroup('Student PhD')))).toMatch(/student employee/);
    });

    it('should still apply the date rules to a position with an accepted code', () => {
      expect(isActivePosition(positionWith('A', { ...withCode('3'), terminationDate: '20200102' }))).toBe(false);
    });

    it('should let the next position take over when the main one has a refused code', () => {
      const positions = [
        positionWith('MAIN', withCode('2', 'Withdrawn'), 'Y'),
        positionWith('NEXT', withCode('3'))
      ];
      expect(getEmployeeOrgCodes({ positions, personId: 'P1' })).toEqual(['NEXT']);
      const result = OrgMapper({ person: { employeeInfo: { positions } }, currentTerms: mockCurrentTerms }).getOrgs();
      expect(result).toEqual({ employer: 'NEXT', organization: 'NEXT', personType: 'Employee' });
    });

    it('should let the next position take over when the main one is a student employee\'s', () => {
      const positions = [
        positionWith('MAIN', withSubGroup('Student Undergrad'), 'Y'),
        positionWith('NEXT', withSubGroup('Exempt'))
      ];
      expect(getEmployeeOrgCodes({ positions, personId: 'P1' })).toEqual(['NEXT']);
    });

    it('should not keep a dropped position as a secondary unit', () => {
      const positions = [
        positionWith('MAIN', withCode('3'), 'Y'),
        positionWith('LOA', withCode('4', 'LOA'))
      ];
      expect(getEmployeeOrgCodes({ positions, personId: 'P1' })).toEqual(['MAIN']);
    });

    it('should leave a person whose only position is on leave (code 4) with no person type', () => {
      const person = { employeeInfo: { positions: [ positionWith('LOA', withCode('4', 'LOA'), 'Y') ] } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual(NO_TYPE);
    });

    it('should leave a student employee with no enrollment with no person type', () => {
      const person = { employeeInfo: { positions: [ positionWith('DEPT', withSubGroup('Student Undergrad'), 'Y') ] } };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs()).toEqual(NO_TYPE);
    });

    it('should make an enrolled student employee a student, with the org of their enrollment', () => {
      const person = {
        employeeInfo: { positions: [ positionWith('DEPT', withSubGroup('Student Graduate'), 'Y') ] },
        studentInfo: { studentSemester: [ createStudentSemester('2261', 'UGRD', 'CAS', 'Y') ] }
      };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs())
        .toEqual({ employer: 'CAS', organization: 'CAS', personType: 'Student' });
    });

    it('should word the reason for a student-only person with an inactive position as for a student-only person', () => {
      const person = {
        employeeInfo: { positions: [ positionWith('DEPT', withCode('0', 'Withdrawn'), 'Y') ] },
        studentInfo: { studentSemester: [ createStudentSemester('1999', 'UGRD', 'CAS', 'Y') ] }
      };
      expect(OrgMapper({ person, currentTerms: mockCurrentTerms }).getOrgs())
        .toEqual({ skipReason: 'Student-only with no current term enrollment (personId: UNKNOWN)' });
    });
  });
});
