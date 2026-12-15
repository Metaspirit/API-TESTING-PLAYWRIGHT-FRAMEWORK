# Defect drafts

Local drafts from the triage of `petstore/pet` on 2026-12-15. None of them has been filed in a tracker. The tests keep their expected results and stay failing until the defect is fixed (design decision D8).

Severity is rated as if this were a real product. The system tested is the public Petstore demo, so the practical impact there is low.

| ID | Summary | Severity | Priority | Failing tests |
|---|---|---|---|---|
| [DEF-PET-001](DEF-PET-001-draft.md) | All pet operations work without valid credentials | Critical | P1 | TC-PET-019, 020, 029, 038, 043, 053, 054, 059, 062, 069 |
| [DEF-PET-002](DEF-PET-002-draft.md) | Pets without the required `name` or `photoUrls` are accepted | High | P1 | TC-PET-007, 008, 010, 026, 037 |
| [DEF-PET-003](DEF-PET-003-draft.md) | Pets with a status outside the documented values are accepted | Medium | P2 | TC-PET-009, 027 |
| [DEF-PET-004](DEF-PET-004-draft.md) | A numeric pet name is converted to text instead of rejected | Low | P3 | TC-PET-011 |
| [DEF-PET-005](DEF-PET-005-draft.md) | A pet's status cannot be updated without also sending a name | Medium | P2 | TC-PET-057 |
| [DEF-PET-006](DEF-PET-006-draft.md) | Image upload returns a pet instead of the documented `ApiResponse` | Medium | P3 | TC-PET-064, 065 |
| [DEF-PET-007](DEF-PET-007-draft.md) | Updating only a pet's name removes its status | Medium | P2 | None: expected result not specified (Q8) |
| [DEF-PET-008](DEF-PET-008-draft.md) | Image upload exposes a temporary server file path | Low | P3 | None: expected result not specified (Q14) |

## Risk acceptance

| | |
|---|---|
| Accepted by | The project owner (user of this framework) |
| Date | 2026-12-15 |
| Applies to | DEF-PET-001 to DEF-PET-006, for the `petstore/pet` pilot only |
| Reason | Petstore is a public demo outside our control. It holds no real data and was used to prove the framework |
| Effect | The exit criterion "no open critical or high defects, or written risk acceptance" is met for the pilot |

DEF-PET-007 and 008 were logged later and are open, not accepted.

The accepted defects also stay open, and their tests stay failing. This acceptance must not be reused for a real API.
