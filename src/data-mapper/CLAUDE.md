# integration-huron-person/src/data-mapper: Data Transformation Patterns

## Purpose
Converts raw BU CDM person records into the Huron target API's field format
(`integration-core` `Input`/`FieldSet` shape), applying field renaming, type
conversion, organization/state/country HRN resolution, and validation.

## Core Class: DataMapper.ts

`DataMapper` implements `CoreDataMapper` (`integration-core`), whose `map()`
method is **contractually synchronous** (`(rawData, crudOperation?) => Input`).
This constrains the whole file: no real async work can happen inside
`map()`/`getMappedData()` without breaking that interface for every consumer.

**Building one**: `getDataMapper({ config, staticMapUsage?, termsDataSource? })` loads the static maps the
usage asks for and the current terms (`OrgMapper` needs them): from `termsDataSource.fetchRaw()` when given, so a
caller running many mappers for one sync can fetch the terms once, else from the configured terms endpoint
(`BuCdmCurrentTermsDataSource`). `HuronPersonIntegration` takes the same `termsDataSource` and passes it on.

**Entry points**:
- `map(rawData, crudOperation?)` - implements the core interface, delegates to `getMappedData()`
- `getMappedData({ rawData, personHrn?, crudOperation? })` - the actual per-person
  mapping loop (`rawData.map(person => { try { ... } catch { ... } })`)

**Per-person collaborators** (called once per record inside `getMappedData()`'s loop):
- `NameMapper` - resolves first/middle/last name
- `UserIdMapper` - resolves userId (varies by CrudOperation)
- `EmailMapper` - resolves email: only a University email from VDS (`EmailTypes` priority 5, the only `active` one); a person with none gets no email, with no fallback to another
- `AddressMapper` - resolves address line/city/state/postal/country (uses `stateMappings`/`countryMappings`)
- `OrgMapper` - resolves organization/employer/secondaryUnit/additionalUnit assignments and `skipReason` (uses `currentTerms`)
- `TitleMapper` - resolves title (depends on `orgAssignments.personType`)

**Status/introspection getters** (read the state left behind by the most recent `getMappedData()` call):
- `criticalValidationErrorMessage` - first critical validation failure encountered in the batch (missing personid/name/organization, unresolvable organization HRN). Read externally by `SyncPerson.ts` to bail out of a single-person sync as a failed sync (an ineligible person is handled before this: see `DataMapperEligibility.ts` below).
- `infoValidationErrorMessage` - first non-critical (info-level) issue, e.g. unresolved secondaryUnit/additionalUnit HRN. Also read by `SyncPerson.ts`'s `getMappingError()`.
- `getMappingErrorCount()` - count of records that threw during mapping and were filtered out of the returned `Input` (marked with `__mappingError`, never sent to target)
- `mappedPersonRecords: PersonRecordPair[]` - `{raw, mapped?, error?}` entries for **every** record encountered (successfully mapped ones get `mapped`, failed ones get `error` instead), reset on every `getMappedData()`/`map()` call. Enables callers to run custom per-person async logic post-mapping regardless of per-record outcome (see `personRecordProcessor` in the root `CLAUDE.md`) without needing `map()` itself to be async.

**`_fieldDefinitions`**: the target field schema (`id`, `sourceIdentifier`,
`firstName`/`lastName`, `organization`, `contactInformation`, `roles`,
`__arrayFieldOperations`, etc.) - see root `CLAUDE.md`'s `__arrayFieldOperations`
Real Example for the append-vs-replace semantics of that special field.

## Other modules in this directory
- `DataMapperCountry.ts` / `DataMapperState.ts` - forward/reverse lookup maps (ISO country codes, US state abbreviations) loaded once via `getDataMapperMaps()` and shared across a whole sync
- `DataMapperOrg.ts` - `OrgMapper`: picks the highest-priority source (employee > student > affiliate), assigns employer/organization/secondaryUnit/additionalUnit, sets `personType` and `skipReason`; also `loadOrgMap`. Each source's own rules live in `DataMapperOrgEmployee.ts` (active positions: by date, `sapEmpStatus` code in `ACTIVE_SAP_EMP_STATUS_CODES` ('1', '3'; only the code is read, the descriptions are unreliable), and not a student employee's, whose `employeeSubGroup` description starts with "Student"; main position first. `OrgMapper`'s skip reason counts only such positions as employee), `DataMapperOrgStudent.ts` (current, enrolled semesters: formOfStudy ENRL and at least one class enrolled (E) and neither withdrawn (WDRW) nor wait-listed (EWAT), each in a named list; with none, and a career whose current term is a summer term, the enrolled semesters of that career's spring term of the same year count instead; current programs, academicGroup codes, student unit assignment. The class, semester and term-code rules live in `student/`: `Class.ts`, `Semester.ts`, `TermId.ts` (term codes are century digit, two-digit year, term digit 1 spring, 5 summer, 8 fall); `DataMapperOrgStudent.ts` keeps its exports over them) and `DataMapperOrgAffiliate.ts` (an affiliate has an `affiliateType` and a `guestUntil` that is blank or not past). Affiliate is not a fallthrough: a person who is none of the three gets no organization fields and no `personType`. Tests are split the same way (`test/data-mapper/DataMapperOrg*.test.ts`, shared fixtures in `DataMapperOrgFixtures.ts`)
- `DataMapperEligibility.ts` - whether a mapped person may be synced at all: a person type, and a single University email from VDS at exactly `bu.edu` that is not in `INELIGIBLE_EMAILS` (`met@bu.edu`). `DataMapper` records the reason on the mapped person as `__ineligible` (not a field definition, so neither validated nor hashed, and stripped from payloads). Bulk syncs drop ineligible people before the delta (`EligibilityDeltaStrategy`, root `CLAUDE.md`); `SinglePersonSync` deactivates them before any comparison. It replaced the `__skipReason`/`DEACTIVATE:` marker, which is gone: `MappingValidator` reports violations only, and `PersonDataTarget` validates only CREATEs (an invalid one is cancelled as a failure; nothing is skipped)
- `DataMapperAddressSorter.ts` / `DataMapperDateSorter.ts` - deterministic ordering helpers for arrays with multiple candidate entries (addresses, dated records)
- `DataMapperHeuristics.ts` - shared heuristic helpers used across multiple mappers
- `FieldFilter.ts` - post-mapping field inclusion/exclusion, applied via `EndToEnd`'s `fieldFilter` callback (see `SyncPeople.ts`)
- `MappingValidator.ts` - field-level validation
- `ReverseDataMapper.ts` - target → source direction mapping (used where the pipeline needs to go the other way)
- `csv/` - CSV-driven mapping configuration/data

## Architecture History: DataMapOne.ts (removed)
A short-lived `DataMapOne.ts` module attempted to extract the per-person body of
`getMappedData()`'s loop into a separately-callable, `Promise.all`-driven async
function (to support per-person async side effects). It was deleted after
review surfaced two bugs (see root `CLAUDE.md`'s Real Examples: discarded
`removeEmptyValues()` result, and an unawaited `Promise.all` that always
produced empty results) and a cleaner alternative was adopted instead: the
`mappedPersonRecords` getter above, combined with `personRecordProcessor`
dependency injection at the `HuronPersonIntegration` orchestration layer
(`SyncPeople.ts`), where async work is natural and the synchronous `map()`
interface never has to be violated.

## Testing
`test/data-mapper/DataMapper.test.ts` covers: basic field mapping, critical/info
validation messages, `mappedPersonRecords` population and reset-between-calls,
multi-person batches, secondary/additional unit HRN resolution, and
`StaticMapUsage`/dynamic-lookup fallback behavior.

```bash
npx jest test/data-mapper/DataMapper.test.ts
```


