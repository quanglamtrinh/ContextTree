# Context Spec v1

## Overview
Defines format and rules for context pack fields: **decisions**, **facts**, and **tags**.

---

## Field Definitions

### Decisions
**What**: Key choices or directions made during conversation.

**Format**: Short sentence, past tense or imperative.

**Examples**:
- `"use JWT for authentication"`
- `"postgresql as primary database"`
- `"implement REST instead of GraphQL"`

### Facts
**What**: Established truths, constraints, or requirements.

**Format**: Statement of fact, present tense.

**Examples**:
- `"api must support rate limiting"`
- `"user data stored in users table"`
- `"frontend uses react 18"`

### Tags
**What**: Keywords for categorization and filtering.

**Format**: Single word or hyphenated, lowercase.

**Examples**:
- `"auth"`, `"database"`, `"api"`
- `"user-management"`, `"error-handling"`

---

## Normalize Rules

| Rule | Apply To | Example |
|------|----------|---------|
| Lowercase | tags | `"Auth"` → `"auth"` |
| Trim whitespace | all | `" use JWT "` → `"use JWT"` |
| Remove trailing punctuation | decisions/facts | `"use JWT."` → `"use JWT"` |

---

## Dedupe Rules

When aggregating context pack from parent nodes:
- **Exact match after normalize** = dedupe
- No semantic deduplication (e.g., "use JWT" ≠ "JWT authentication")
- Result is **unique set** of strings

---

## Examples

### Example 1: Simple Node
```json
{
  "decisions": ["use JWT for authentication"],
  "facts": ["api requires https"],
  "tags": ["auth", "security"]
}
```

### Example 2: Aggregated Pack (from 3 nodes)
```
Node 1: decisions=["use JWT"], facts=["needs auth"], tags=["auth"]
Node 2: decisions=["use postgres"], facts=["needs auth"], tags=["db"]
Node 3: decisions=["use JWT"], facts=["api rate limited"], tags=["auth", "api"]

Aggregated (dedupe applied):
{
  "decisions": ["use JWT", "use postgres"],
  "facts": ["needs auth", "api rate limited"],
  "tags": ["auth", "db", "api"]
}
```

### Example 3: Normalize Applied
```
Input: "  Use JWT.  " → Normalized: "use jwt"
Input: "AUTH" (tag) → Normalized: "auth"
```
