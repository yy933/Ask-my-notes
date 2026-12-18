# Bug Reports

Bugs found while writing and running the tests for Ask-my-notes. They also illustrate the report format described in [test-plan.md](./test-plan.md), section 8: severity (impact) and priority (when to fix) are recorded separately, and every fixed bug has a regression test listed in [test-cases.md](./test-cases.md).

## Index

| ID                                                                               | Title                                                            | Severity | Priority | Status | Found by                                 | Regression test |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------- | -------- | ------ | ---------------------------------------- | --------------- |
| [BUG-001](#bug-001-text-files-containing-invalid-utf-8-bytes-are-accepted)       | Text files containing invalid UTF-8 bytes are accepted           | Medium   | High     | Fixed  | Writing a unit test (UP-03)              | UP-03           |
| [BUG-002](#bug-002-invalid-chat-request-returns-the-error-message-object-object) | Invalid chat request returns the error message `[object Object]` | Low      | Low      | Fixed  | Writing a unit test for input validation | CHAT-06         |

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

Run these steps on the version before the fix, against the test environment (never production).

1. Start the app and sign in with a test account.
2. Open the browser's DevTools console and run:

   ```js
   fetch('/api/chat', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({}), // a body that fails schema validation
   }).then((r) => r.json().then((body) => console.log(r.status, body)));
   ```

   The browser sends the session cookie automatically, so no credentials need to be copied. Any body from the `invalidBodies` table in `chat-route.test.ts` can be used instead of `{}`.

### Expected result

Status 400 with a readable, stable error message that does not reveal validation details.

### Actual result

Status 400, but the error message contained `[object Object]` instead of readable text. (Record the exact line you see in the console here.)

### Root cause

A Zod `fieldErrors` object was joined into a string without being serialized. Converting an object to a string in JavaScript produces `[object Object]`, for example:

```js
const fieldErrors = { messages: ['Required'] };
console.log(`Invalid request: ${fieldErrors}`); // Invalid request: [object Object]
```

### Fix and verification

- Fix: return a fixed message, `Invalid request body`. This is readable and avoids leaking the schema to callers.
- Verification: the input-validation tests in `chat-route.test.ts` check that every invalid body returns 400 with `{ error: 'Invalid request body' }` (case CHAT-06). Running the console snippet above on the fixed version prints `400 { error: 'Invalid request body' }`.

### Note

This is a low-severity, low-priority bug on purpose: it shows that severity and priority are different questions. A bug can be easy to fix and still not urgent.
