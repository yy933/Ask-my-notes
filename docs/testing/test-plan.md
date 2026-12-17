# Test Plan: Ask-my-notes

| Item               | Details                                                           |
| ------------------ | ----------------------------------------------------------------- |
| Product            | Ask-my-notes: upload notes and ask questions about them using RAG |
| Document version   | 1.0                                                               |
| Last updated       | 2026 / 12 / 17                                                    |
| Related test cases | [test-cases.md](./test-cases.md)                                  |

## 1. Purpose

Verify that a user can complete the main flow (sign in → upload a document → build the index → ask a question → see an answer with sources), and that **one user can never see another user's data**. This document explains what is tested, how, and what is not tested, and how to decide whether testing has passed.

## 2. Scope

### 2.1 In scope

| Area                        | Focus                                                                                                                  |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Sign-in and authorization   | Unauthenticated users cannot use the chat API or document operations                                                   |
| File upload                 | File size, extension vs. content, text encoding, cleanup on failure                                                    |
| Document indexing           | Chunking, embedding generation, status updates, users can only index their own documents                               |
| Document deletion           | Single and batch deletion; users can only delete their own documents                                                   |
| Vector retrieval            | `match_documents`: similarity threshold, result limit, ordering, per-user filtering                                    |
| Chat                        | Streaming responses, source badges, behavior when nothing relevant is found, error messages that do not leak internals |
| Multi-tenant data isolation | Two users' documents, retrieval results, and storage are invisible to each other                                       |
| Compatibility               | Chromium, Firefox, WebKit; small-screen layout                                                                         |

### 2.2 Out of scope

- Quality and correctness of Gemini's answers (model output is not deterministic; only streaming, sources, and error handling are verified)
- Performance and load testing
- Retrieval quality with large numbers of documents
- Stability of the Supabase and Gemini services themselves
- A full accessibility audit

## 3. Test strategy

Principle: **use the smallest and fastest layer that can catch the risk.** Lower layers are faster, more stable, and easier to debug.

| Layer                        | Tooling                 | Used for                                                                 | Why                                                                                                                         |
| ---------------------------- | ----------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                   | Vitest                  | Chat route, retrieval function, upload / index / delete Server Actions   | Pure logic and authorization checks. Supabase, Gemini, and PDF parsing are mocked, so tests run in seconds and need no keys |
| Database contract test       | Playwright (no browser) | The `match_documents` SQL function                                       | Mocks cannot verify SQL. Hand-made vectors make results deterministic and avoid calling Gemini                              |
| E2E tests (AI mocked)        | Playwright              | Sign-in, upload, chat UI, data isolation between two users               | Needs a real browser and database; a mocked stream keeps results stable                                                     |
| Real-AI smoke test           | Playwright (Chromium)   | One full pass of embedding → retrieval → streamed answer → source badges | Slow and costs money, so only one test runs, and only on `main`                                                             |
| Manual / exploratory testing | Human                   | Layout, unusual operation orders, multiple devices, UI details           | Not every operation order can be scripted in advance; used to find problems nobody thought of                               |

## 4. Test environment

| Item                 | Setting                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Database and storage | A dedicated Supabase test project, schema built from `supabase/migrations`. **The production project is never used** |
| Test accounts        | Two (User A and User B), with credentials different from any other environment                                       |
| Configuration file   | `.env.test.local` (not committed)                                                                                    |
| Application          | Rebuilt with the test environment variables, then started; an existing server is never reused                        |
| Browsers             | Chromium, Firefox, WebKit (the real-AI test and the contract test run on Chromium only)                              |
| CI                   | GitHub Actions: `ci.yml` (types, lint, unit tests) and `playwright.yml` (E2E)                                        |

**Environment guard.** `NEXT_PUBLIC_*` values are inlined into the code at build time. The Playwright setup checks that the project reference in the auth cookie after sign-in matches `NEXT_PUBLIC_SUPABASE_URL`, and fails immediately if it does not, so tests cannot silently touch production data.

## 5. Test data

- Tests create the data they need and do not depend on pre-existing data.
- The contract test uses 768-dimension unit vectors that only use the first two dimensions, so cosine similarity is easy to reason about.
- Data is named with a per-run timestamp and deleted afterwards so tests do not affect each other.
- E2E tests share one test project and fixed accounts, so they run serially and in-progress runs are not cancelled.

## 6. Risks and priorities

| Priority | Risk                                                   | Impact                            | Covered by                     |
| -------- | ------------------------------------------------------ | --------------------------------- | ------------------------------ |
| High     | A user sees another user's documents or search results | Data leak                         | RET-02, OWN-01, E2E-02, MAN-05 |
| High     | Unauthenticated calls to the API                       | Unauthorized access               | AUTH-01                        |
| High     | Tests connect to the production database               | Damage to real data               | Environment guard (section 4)  |
| Medium   | Upload validation fails (size, encoding, fake files)   | Bad data, parsing errors          | UP-02, UP-03, UP-04            |
| Medium   | Wrong retrieval results (threshold, ordering, limit)   | Irrelevant answers                | RET-01                         |
| Medium   | Main flow breaks in a specific browser or device       | Some users cannot use the product | E2E-01, MAN-01                 |
| Low      | Layout and detail issues                               | User experience                   | MAN-02 to MAN-04               |

## 7. Entry and exit criteria

**Entry:** the test environment exists and passes the environment guard; the code builds.

**Exit (ready to merge / release):**

1. `npm run typecheck`, `npm run lint`, and `npm run test` all pass.
2. The Playwright workflow passes (all specs except the real-AI test).
3. When sign-in, upload, indexing, or chat changed, the real-AI smoke test passes on `main`.
4. There are no unresolved high-severity bugs.
5. The manual cases have been run at least once before release, with results recorded in test-cases.md.

## 8. Defect management

- Report format: title, environment, steps to reproduce, expected result, actual result, evidence (screenshot, log, trace), severity and priority. See [bug-report-example.md](./bug-report-example.md).
- Severity (impact) and priority (when to fix) are recorded separately. When the specification is unclear, the product owner decides the expected result and the decision is recorded in the ticket.
- After a fix, add or update the matching test case so the bug cannot return unnoticed.

## 9. Reporting

- The Playwright HTML report and traces are uploaded as a CI artifact and kept for 30 days.
- Unit test results are in the CI log.
- Manual test results are recorded in the "Last run" column of [test-cases.md](./test-cases.md).

## 10. Known limitations

- There is no testing on physical mobile devices; mobile layout is only simulated by resizing the browser.
- The real-AI test runs on Chromium only; real streaming on Firefox and WebKit is not verified.
- E2E tests share one test project, so they must run serially, which makes runs longer.
- There is no automated visual regression testing.
- There is no mechanism for evaluating answer quality.
