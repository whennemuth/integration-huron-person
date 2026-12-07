import { OrgMapper } from '../../src/data-mapper/DataMapperOrg';
import { getEmployeeOrgCodes, getPositionStatus, isValidDate } from '../../src/data-mapper/DataMapperOrgEmployee';
import { createActivePosition, createMockCurrentTerms } from './DataMapperOrgFixtures';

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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should exclude position with status "inactive" (employmentDate empty)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should exclude position with status "inactive" (employmentDate invalid format)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should exclude position with status "inactive" (both dates empty)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should exclude position when employment has not started yet (employmentDate > currentDate)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' });
    });

    it('should filter to only active positions when mixed with inactive', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' }); // Filtered out as inactive, fallthrough to affiliate
    });

    it('should validate date format strictly (reject invalid dates)', () => {
      const person = {
        employeeInfo: {
          positions: [
            {
              positionInfo: {
                BasicData: {
                  mainPernrIndicator: 'Y',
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
      expect(result).toEqual({ employer: 'AFFILIATE', organization: 'AFFILIATE', personType: 'Affiliate' }); // Invalid date treated as inactive, fallthrough to affiliate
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
        BasicData: { mainPernrIndicator, employmentDate: '20200101', terminationDate },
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
});
