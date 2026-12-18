# Bug Reports

Bugs found while writing and running the tests for Ask-my-notes. They also illustrate the report format described in [test-plan.md](./test-plan.md), section 8: severity (impact) and priority (when to fix) are recorded separately, and every fixed bug has a regression test listed in [test-cases.md](./test-cases.md).

## Index

| ID                                                                               | Title                                                            | Severity | Priority      | Status | Found by                                 | Regression test |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------- | ------------- | ------ | ---------------------------------------- | --------------- |
| [BUG-001](#bug-001-text-files-containing-invalid-utf-8-bytes-are-accepted)       | Text files containing invalid UTF-8 bytes are accepted           | Medium   | High          | Fixed  | Writing a unit test (UP-03)              | UP-03           |
| [BUG-002](#bug-002-invalid-chat-request-returns-the-error-message-object-object) | Invalid chat request returns the error message `[object Object]` | Low      | Low           | Fixed  | Writing a unit test for input validation | CHAT-06         |
| [BUG-003](#bug-003-unreadable-pdfs-are-reported-as-unsupported-format)           | Unreadable PDFs are reported as "Unsupported format"             | Low      | To be decided | Open   | Failing unit test during a refactor      | UP-07 (partly)  |

---

## BUG-001: Text files containing invalid UTF-8 bytes are accepted

| Field                  | Details                                                                                                               |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Status                 | Fixed                                                                                                                 |
| Severity (impact)      | Medium: data quality. Invalid bytes are replaced with `�` and stored, which affects later retrieval and answers       |
| Priority (when to fix) | High: the fix is one line, and the risk applies to every text upload                                                  |
| How it was found       | A unit test written for case UP-03 failed                                                                             |
| Environment            | Unit test (Vitest): `__tests__/unit/document-actions.test.ts`; code: `validateFileContent` in `app/actions/upload.ts` |

### Steps to reproduce

1. Prepare a .txt file whose content is the bytes `0xFF 0xFE 0xFD` (not valid UTF-8).
2. As a signed-in user, call `uploadDocument` with this file.

### Expected result

The upload is rejected with an error message; nothing is written to storage or the database.

### Actual result

The upload succeeds. The content is decoded into replacement characters and stored in the database.

### Root cause

The code validated the encoding with `new TextDecoder().decode(bytes)`. By default, when it meets invalid bytes it substitutes replacement characters instead of throwing an error, so this check could never reject any file.

### Fix and verification

- Fix: use `new TextDecoder('utf-8', { fatal: true }).decode(bytes)`. Invalid bytes now throw an error, which the existing error handling turns into a rejection message.
- Verification: the unit test for case UP-03 now passes, and the same test confirms that a rejected file never reaches text extraction, storage, or the database.

### Note

Writing the expected result requires deciding whether the behavior is a requirement (reject) or an implementation detail. Here the decision rests on the existing intent of the code: a UTF-8 check already existed, so rejection was the intended behavior. When the specification is unclear, ask the product owner to confirm and record the decision in the ticket.

---

## BUG-002: Invalid chat request returns the error message `[object Object]`

| Field                  | Details                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------- |
| Status                 | Fixed                                                                                  |
| Severity (impact)      | Low: cosmetic. Only malformed requests are affected, and no data is lost or exposed    |
| Priority (when to fix) | Low: no user-facing flow sends such a request; fixed together with the related tests   |
| How it was found       | Writing the unit tests for input validation of `POST /api/chat`                        |
| Environment            | Unit test (Vitest): `__tests__/unit/chat-route.test.ts`; code: `app/api/chat/route.ts` |

### Steps to reproduce

1. Sign in (or mock a signed-in user in the unit test).
2. Send `POST /api/chat` with a body that fails schema validation (for example, a missing or malformed field).

### Expected result

Status 400 with a readable, stable error message that does not reveal validation details.

### Actual result

Status 400, but the error message was built by concatenating the schema's `fieldErrors` object into a string, so it read `[object Object]`.

### Root cause

A Zod `fieldErrors` object was joined into a string without being serialized. Converting an object to a string in JavaScript produces `[object Object]`.

### Fix and verification

- Fix: return a fixed message, `Invalid request body`. This is readable and avoids leaking the schema to callers.
- Verification: the input-validation tests in `chat-route.test.ts` check that every invalid body returns 400 with `{ error: 'Invalid request body' }` (case CHAT-06).

### Note

This is a low-severity, low-priority bug on purpose: it shows that severity and priority are different questions. A bug can be easy to fix and still not urgent.

---

## BUG-003: Unreadable PDFs are reported as "Unsupported format"

| Field                  | Details                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                 | Open (needs a decision on the expected message)                                                                                             |
| Severity (impact)      | Low: the upload is correctly rejected, but the user is told the wrong reason                                                                |
| Priority (when to fix) | To be decided by the product owner                                                                                                          |
| How it was found       | A unit test failed after the PDF parser was replaced. The failure message showed that a parsing error was displayed as "Unsupported format" |
| Environment            | Code: `getFriendlyErrorMessage` in `lib/errorHandler.ts`, used by `uploadDocument` in `app/actions/upload.ts`                               |

### Steps to reproduce

1. Sign in.
2. Upload a file named `broken.pdf` that starts with `%PDF-` (so it passes the header check) but has a damaged body.

### Expected result

A message that says the file could not be read (for example, "This PDF could not be read. Please check that the file is not damaged.").

### Actual result

The message is "Unsupported format. Currently only .pdf, .txt, and .md files are supported.", although the file is a PDF.

### Root cause (suspected)

`getFriendlyErrorMessage` maps any error message containing `Invalid PDF` to the "Unsupported format" text. A parser error about a damaged PDF contains those words, so it is shown as if the format were unsupported.

### Decision needed

The product owner needs to confirm the expected wording. Options: keep one generic message, or separate "unsupported format" from "file could not be read". Once decided, change the mapping and add a case to [test-cases.md](./test-cases.md). Until then, the current behavior (rejecting the file) is safe; only the message is misleading.

### Related tests

UP-07 covers that an unreadable file is rejected and nothing is stored. It does not check the wording of the message.
