# Ask My Notes - Personal RAG Knowledge Assistant

An AI-powered search & chat engine for your private docs, built with Next.js, Supabase (pgvector), and Gemini API.

## Live Demo

### Home

![Demo-home](/public/demo/demo-home.png)

### Upload documents

![Demo-upload](/public/demo/demo-upload.png)

### Documents list

![Demo-documents](/public/demo/demo-documents.png)

### Chatbot

![Demo-chat](/public/demo/demo-chat.png)

## Key Feature

Two core features build the Ask My Notes experience:

- **AI Chatbot with Source Citations.** Users upload documents and then ask questions in plain English. The app converts the query into a vector embedding, retrieves the top matching chunks from the `document_chunks` table via the `match_documents` RPC function, injects the retrieved chunks into a RAG system prompt, and streams a Gemini response. Every AI result carries `[Source X]` badges linked to the original uploaded file.
- **Document Management & Ingestion.** Users upload `.txt`, `.pdf`, or `.md` files (max 3 MB). Uploads are fast and synchronous: the file is stored in Supabase Storage and a `pending` document record is created immediately. Indexing (chunking + Gemini embedding) is manual, triggered by a "Feed the chatbot" button, and reports per-document status (`pending` → `completed` / `failed`).

## System Architecture Diagram

### 1. High-Level System Architecture

```mermaid
graph TD
    %% === CLIENT ===
    subgraph Client["🌐 Client (Browser)"]
        UI[Next.js App Router Pages & React Components]
        UI --> UI1["Landing / Login / Register"]
        UI --> UI2["Chat UI with Source Citations"]
        UI --> UI3["Document Library & Upload"]
    end

    %% === NEXT.JS SERVER LAYER ===
    subgraph NextJS["⚡ Next.js Server Layer"]
        subgraph API["API Routes"]
            ChatAPI[app/api/chat/route.ts]
        end
        subgraph Actions["Server Actions ('use server')"]
            UploadAction[app/actions/upload.ts]
            AuthAction[app/actions/auth.ts]
            DeleteAction[deleteDocuments]
        end
        subgraph Middleware["Middleware"]
            AuthGuard[middleware.ts - Route Protection]
        end
    end

    %% === LIB LAYER ===
    subgraph Lib["📦 Lib Layer (Pure TypeScript)"]
        Chunking[lib/chunking.ts]
        Retrieval[lib/retrieval.ts]
        ExtractText[lib/extract-text.ts]
        GeminiClient[lib/gemini.ts]
        SupabaseClients[lib/supabase/]
        Utils[lib/utils.ts]
    end

    %% === EXTERNAL AI ===
    subgraph Gemini["🤖 Google Gemini API"]
        Embedding["Embeddings: gemini-embedding-001"]
        Chat["Chat: gemini-3.1-flash-lite"]
    end

    %% === SUPABASE ===
    subgraph Supabase["☁️ Supabase Platform"]
        subgraph AuthSub["Supabase Auth"]
            Auth["Auth: Email + Google OAuth"]
        end
        subgraph DB["PostgreSQL + pgvector"]
            Documents[(documents table)]
            Chunks[(document_chunks table)]
            RPC["match_documents() RPC"]
            HNSW[HNSW Vector Index]
            RLS[Row Level Security Policies]
        end
        subgraph Storage["Supabase Storage"]
            Bucket[(documents bucket)]
        end
    end

    %% === CONNECTIONS ===
    UI -->|HTTP Request| ChatAPI
    UI -->|Server Action| UploadAction
    UI -->|Server Action| AuthAction

    ChatAPI -->|verify session| Auth
    ChatAPI -->|validate body| Zod[(Zod Validation)]
    ChatAPI -->|retrieve context| Retrieval
    Retrieval -->|embed query| Embedding
    Retrieval -->|vector search| RPC

    UploadAction -->|validate file| UploadAction
    UploadAction -->|extract text| ExtractText
    UploadAction -->|store file| Bucket
    UploadAction -->|insert record| Documents

    BuildIndex["buildIndex()"] -->|chunk text| Chunking
    BuildIndex -->|generate embeddings| Embedding
    BuildIndex -->|insert chunks| Chunks
    BuildIndex -->|update status| Documents

    RPC -->|cosine similarity| HNSW
    RPC -->|filter user_id| RLS

    ChatAPI -->|stream NDJSON| UI

    %% === STYLING ===
    classDef client fill:#e1f5fe,stroke:#01579b,stroke-width:2px
    classDef nextjs fill:#fff3e0,stroke:#e65100,stroke-width:2px
    classDef lib fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
    classDef ai fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    classDef supabase fill:#fce4ec,stroke:#880e4f,stroke-width:2px

    class UI,UI1,UI2,UI3 client
    class ChatAPI,UploadAction,AuthAction,DeleteAction,AuthGuard nextjs
    class Chunking,Retrieval,ExtractText,GeminiClient,SupabaseClients,Utils lib
    class Embedding,Chat ai
    class Auth,Documents,Chunks,RPC,HNSW,RLS,Bucket supabase
```

### 2. Document Ingestion Flow (Upload → Index)

```mermaid
flowchart TD
    A["User uploads .txt / .pdf / .md"] --> B["UploadDocument Server Action"]
    B --> C{"Auth Check via Supabase"}
    C -->|Unauthorized| D["Return Error: Unauthorized"]
    C -->|Authorized| E["Validate File"]
    E -->|"Invalid ext / magic bytes / >3MB"| F["Return Validation Error"]
    E -->|Valid| G["Extract Text: unpdf / UTF-8"]
    G --> H["Upload to Supabase Storage at ${user.id}/..."]
    H --> I["Insert documents record: status = pending"]
    I --> J["User clicks 'Feed the chatbot'"]
    J --> K["buildIndex Server Action"]
    K --> L["chunkText: 500 chars, 50 overlap"]
    L --> M["Gemini: generate 768-dim embedding per chunk"]
    M --> N["Insert into document_chunks with vector(768)"]
    N --> O["Update documents.status: completed / failed"]
    O --> P["Document ready for chat"]
```

### 3. RAG Chat Flow (Question → Cited Answer)

```mermaid
flowchart TD
    A["User uploads .txt / .pdf / .md"] --> B["UploadDocument Server Action"]
    B --> C{"Auth Check via Supabase"}
    C -->|Unauthorized| D["Return Error: Unauthorized"]
    C -->|Authorized| E["Validate File"]
    E -->|"Invalid ext / magic bytes / >3MB"| F["Return Validation Error"]
    E -->|Valid| G["Extract Text: unpdf / UTF-8"]
    G --> H["Upload to Supabase Storage at ${user.id}/..."]
    H --> I["Insert documents record: status = pending"]
    I --> J["User clicks 'Feed the chatbot'"]
    J --> K["buildIndex Server Action"]
    K --> L["chunkText: 500 chars, 50 overlap"]
    L --> M["Gemini: generate 768-dim embedding per chunk"]
    M --> N["Insert into document_chunks with vector(768)"]
    N --> O["Update documents.status: completed / failed"]
    O --> P["Document ready for chat"]
```

## Tech Stack & Architectural Decisions

| Area                | Choice                                                           | Architectural/Engineering Decision                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend / App**  | Next.js (App Router) + React 19 + TypeScript (strict)            | App Router pages, Server Actions, and route handlers; Server Components by default, `'use client'` only where state/effects/browser events are required.                                                                                                                                                                                           |
| **Styling / UI**    | Tailwind CSS v4 + `tw-animate-css` + `shadcn/ui` (base-nova)     | `shadcn/ui` components (`button`, `input`, `card`, `dialog`, `sheet`, `badge`, `scroll-area`, etc.) built on `@base-ui/react` with `class-variance-authority` and a shared `cn()` utility. `app/globals.css` imports `tailwindcss`, `tw-animate-css`, `shadcn/tailwind.css`, and defines inline theme tokens with CSS variables.                   |
| **Database**        | Supabase (PostgreSQL + pgvector)                                 | `documents` and `document_chunks` tables, HNSW vector index for cosine similarity, and a `match_documents` RPC function. Schemas are maintained as versioned SQL migrations in `supabase/migrations`.                                                                                                                                              |
| **Vector Search**   | Supabase `match_documents()` RPC                                 | Cosine similarity search (`<=>`) with `match_threshold`, `match_count`, and `filter_user_id` so retrieval is always tenant-scoped; RLS enforces `auth.uid() = user_id`.                                                                                                                                                                            |
| **Embedding / LLM** | Google Gemini (`@google/genai`)                                  | `gemini-embedding-001` (768-dim, `RETRIEVAL_QUERY` for search / `RETRIEVAL_DOCUMENT` for index) and `gemini-3.1-flash-lite` for chat. Embeddings for a document are generated in batches with a 3 s delay between chunks to stay within the Gemini Free Tier rate limits.                                                                          |
| **Authentication**  | Supabase Auth (Email + Google OAuth)                             | `signInWithOAuth('/auth/callback')` + `signInWithPassword`/`signUp` server actions; Next.js Middleware redirects unauthenticated users from `/documents`, `/chat`, and `/upload`, and `supabase.auth.getUser()` is re-checked in every protected Server Action and route handler.                                                                  |
| **File Storage**    | Supabase Storage (`documents` bucket)                            | Bucket scoped to `${user.id}/…` paths, 3 MB size limit, allowed MIME types (`application/pdf`, `text/plain`, `text/markdown`, `text/x-markdown`). `getDownloadUrl` generates 60-second signed URLs for downloads.                                                                                                                                  |
| **Text Processing** | `pdf-parse` + custom chunking                                    | `.txt`/`.md` parsed as UTF-8 strings; PDFs parsed with `pdf-parse`. `chunkText(text, chunkSize, overlap)` is configurable (document indexing uses 1500-char chunks with 150-char overlap).                                                                                                                                                         |
| **Error Handling**  | Unified error mapping                                            | `getFriendlyErrorMessage` maps Gemini quota/API/network errors to user-friendly messages; raw stack traces and internal error details are never returned to the client.                                                                                                                                                                            |
| **Testing**         | Vitest (unit/integration) + Playwright (E2E) + GitHub Actions CI | Unit/integration tests are hermetic and mock Supabase, Gemini, and the PDF parser. E2E suite covers login, upload, chat UI, data isolation, and a real-Gemini smoke test on `main`. CI runs `typecheck`, `lint`, unit + integration tests on PRs; Playwright runs UI, E2E, data-isolation, and smoke tests with a dedicated test Supabase project. |

## Getting Started / Local Installation

### 🗄️️ Database Setup & Type Generation (Supabase)

This project utilizes **Supabase** integrated with the `pgvector` extension for vector similarity searches and automatic TypeScript type generation.

#### 1. Database Migrations via Supabase CLI

All database schemas, `pgvector` extensions, HNSW indexes, and RPC search functions are version-controlled using Supabase migrations under [`/supabase/migrations`](./supabase/migrations).

To apply these migrations to your Supabase project:

```bash
# 1. Link your local project to your Supabase project
npx supabase link --project-ref <your-project-ref-id>

# 2. Push database migrations to remote
npx supabase db push
```

#### 2. Generate TypeScript Definitions

To ensure full type safety with Supabase Client queries, generate TypeScript types directly from your database schema:

```bash
npx supabase gen types typescript --project-id <your-project-ref-id> > types/database.ts
```

## Testing & Continuous Integration

[![CI](https://github.com/yy933/Ask-my-notes/actions/workflows/ci.yml/badge.svg)](https://github.com/yy933/Ask-my-notes/actions/workflows/ci.yml)
[![Playwright Tests](https://github.com/yy933/Ask-my-notes/actions/workflows/playwright.yml/badge.svg)](https://github.com/yy933/Ask-my-notes/actions/workflows/playwright.yml)

Tests are layered so that each risk is caught by the smallest and fastest test that can catch it.
The full test strategy, risk analysis, and test cases are documented in [`docs/testing/`](./docs/testing):

- [Test plan](./docs/testing/test-plan.md): scope, strategy, environments, entry/exit criteria, known limitations
- [Test cases](./docs/testing/test-cases.md): automated and manual/exploratory cases, mapped to the tests that cover them
- [Bug report example](./docs/testing/bug-report-example.md): a real bug found while writing the tests

### Test layers

| Layer                      | Tooling                 | Needs secrets?        | What it covers                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Unit tests**             | Vitest                  | No                    | Chat route (401, input validation, NDJSON streaming, source merging, error sanitization), vector retrieval, and the upload / index / delete Server Actions (file validation, ownership checks, cleanup). Supabase and Gemini are mocked, and text extraction (txt, md, PDF) has its own tests that run the real parser on in-memory files. |
| **Database contract test** | Playwright (no browser) | Test project          | The `match_documents` SQL function: similarity threshold, result limit, ordering, and per-user filtering. Uses hand-made vectors, so it is deterministic and does not call Gemini.                                                                                                                                                         |
| **E2E tests (mocked AI)**  | Playwright              | Test project          | Login, upload, the chat UI against a mocked stream, and multi-tenant data isolation with two users on three browsers (Chromium, Firefox, WebKit).                                                                                                                                                                                          |
| **Real-AI smoke test**     | Playwright (Chromium)   | Test project + Gemini | One run through embedding, retrieval, streaming answer, and source badges. Runs on `main` only.                                                                                                                                                                                                                                            |
| **Manual / exploratory**   | Human                   | Test project          | Layout on small screens, unusual operation orders, session handling. Charters are listed in the test cases document.                                                                                                                                                                                                                       |

### What is verified

| Scenario                                                                                                                                      | Where it is tested                       |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Unauthenticated requests are rejected                                                                                                         | Unit (chat route)                        |
| Upload validation: size limit, file extension vs. content, UTF-8 validity, cleanup when a step fails                                          | Unit (Server Actions)                    |
| Text extraction from .txt, .md, and PDF; unreadable files are rejected before anything is stored                                              | Unit (extraction module, Server Actions) |
| Users can only index or delete their own documents (batch delete is all-or-nothing)                                                           | Unit (Server Actions)                    |
| Vector search: threshold, limit, ordering, per-user filtering                                                                                 | Database contract test                   |
| Chat streaming, source badges, error sanitization                                                                                             | Unit (chat route), E2E                   |
| Upload of a small text file shows a success message                                                                                           | E2E                                      |
| Chat UI against a mocked stream: thinking indicator, streamed text, source badges, error messages                                             | E2E                                      |
| One user cannot see another user's documents in the list                                                                                      | E2E (two users)                          |
| One user's search never returns another user's chunks                                                                                         | Database contract test                   |
| Row Level Security: a signed-in user or a signed-out visitor cannot read, change, or create another user's rows, or read or plant their files | Database security test                   |
| Sign-in succeeds with valid credentials and shows an error for invalid ones                                                                   | E2E                                      |
| Real embedding and generation still work end to end                                                                                           | Real-AI smoke test                       |

### Workflows

Both workflows run on every push and pull request to `main`.

| Workflow                                | What it runs                                                                                  | Notes                                                                     |
| --------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **CI** (`ci.yml`)                       | `npm run typecheck`, `npm run lint`, `npm run test`                                           | No secrets needed. Fast feedback. A newer push cancels the older run.     |
| **Playwright Tests** (`playwright.yml`) | Production build, every E2E spec except the real-AI smoke test, then the smoke test on `main` | Runs against a dedicated Supabase test project; never against production. |

### Design decisions

- **Fast checks first, slow checks separate.** Type, lint, and unit failures are reported in minutes without waiting for a browser run.
- **Hermetic unit tests.** They mock every external service and the Vitest config does not load any `.env` file, so a unit test that quietly depends on the environment fails locally instead of only in CI.
- **Route types are generated before type-checking.** `LayoutProps` and `PageProps` are generated by Next.js, so `npm run typecheck` runs `next typegen` first. Without it, a clean checkout fails to type-check.
- **Mocked vs. real AI calls.** UI tests mock the model for speed and determinism. A single real Gemini smoke test on `main` confirms the integration still works end to end.
- **One pass for all E2E specs.** Specs run together, so a failure in one never hides the others, including the data-isolation suite.
- **E2E runs are serialized.** The suite shares one Supabase test project and fixed test accounts, so the workflow uses a single concurrency group and does not cancel in-progress runs.
- **Separate test environment.** E2E tests use a service-role key and create/delete data, so they run against their own Supabase project. Its schema is built from `supabase/migrations`, which keeps it reproducible. Test accounts differ from any other environment, so a mis-pointed run fails at login instead of silently touching real data.
- **Guard against a stale build.** `NEXT_PUBLIC_*` values are inlined at build time. The Playwright setup fails if the app's auth cookie belongs to a different Supabase project than the one in the environment, and `reuseExistingServer` is off so a leftover server is never reused.
- **Secrets stay in GitHub Secrets.** No keys are committed, and each job has a timeout. The Playwright report is uploaded as an artifact (30-day retention) for debugging.

<!-- Add this bullet to "Design decisions" once branch protection is enabled:
- **Merge gate.** `main` is protected: the CI and Playwright checks must pass before merging.
-->

### Running the tests locally

```bash
npm run typecheck       # generate Next.js route types, then tsc --noEmit
npm run lint            # ESLint
npm run test            # unit tests (no network or keys needed)
npx playwright test     # database contract + E2E tests (needs the test environment below)
npx playwright test --ui          # interactive UI mode, useful for debugging
npx playwright show-report        # open the HTML report of the last run
```

Playwright's auto-waiting absorbs the latency of non-blocking embedding calls (up to 15 s per transaction in the real-AI test).

**E2E test environment (one-time setup)**

1. Create a separate Supabase project for tests. Do not reuse your production project.
2. Apply the schema: `npx supabase link --project-ref <test-project-ref>`, then `npx supabase db push`.
3. In the test project's Auth settings, enable email sign-in and turn off email confirmation. Add `http://localhost:3000` to the redirect URLs.
4. Create two test users (User A and User B) with auto-confirm, using credentials different from any other environment.
5. Create `.env.test.local` (git-ignored) with these variables. They must be the **test** project's values; never put production keys in this file.

   ```
   NEXT_PUBLIC_SUPABASE_URL=
   NEXT_PUBLIC_SUPABASE_ANON_KEY=
   SUPABASE_SERVICE_ROLE_KEY=
   GEMINI_API_KEY=
   TEST_USER_EMAIL=
   TEST_USER_PASSWORD=
   TEST_USER_B_EMAIL=
   TEST_USER_B_PASSWORD=
   ```

The first local E2E run builds the app with these variables, so it takes a little longer.

### Adding a test

1. Pick the lowest layer that can catch the failure (see the table above). Pure logic and authorization checks belong in unit tests; SQL behavior in the contract test; browser behavior in E2E.
2. Create the data the test needs inside the test and remove it afterwards.
3. Add or update the matching row in [`docs/testing/test-cases.md`](./docs/testing/test-cases.md).
4. Run `npm run typecheck`, `npm run lint`, and `npm run test`. Run `npx playwright test` when authentication, upload, ingestion, or chat changes.

### Known limitations

- Mobile layouts are checked by resizing the browser, not on physical devices.
- The real-AI smoke test runs on Chromium only.
- Answer quality is not evaluated; tests verify streaming, sources, and error handling, not wording.

## Engineering & AI-Assisted Workflow

### Security & Multi-Tenant Data Isolation

To protect user documents and vector embeddings in a multi-tenant environment, this project implements a defense-in-depth security model, reviewed with AI assistance ([Cline](https://cline.bot/)) and verified by automated unit and E2E tests. Every AI-suggested change was reviewed and verified by the author.

- **Strict Row Level Security (RLS):** Audited database migrations to revoke legacy permissive policies (`USING (true)`) and enforce strict user-scoped RLS (`auth.uid() = user_id`) across PostgreSQL tables (`documents`, `document_chunks`) and Supabase Storage buckets.
- **Server-Side Ownership Enforcement (IDOR Prevention):** Centralized document indexing (`buildDocumentIndex`) and single/batch deletion into authenticated Server Actions that explicitly verify `doc.user_id === user.id` before mutating records or storage objects.
- **API Boundary & Input Hardening:** Enforced explicit `supabase.auth.getUser()` checks and Zod schema validation at the `/api/chat` route handler, validated server-side file signatures, sizes, and text encoding on upload, and sanitized error responses to prevent internal stack trace leaks.

## Development Roadmap (Completed Checklist)

### Step 1: Environment Setup & Database Schema

- [x] Initialize a new Next.js (App Router) + TypeScript + Tailwind CSS project
- [x] Install and configure `shadcn/ui` (Button, Input, Card, Dialog, Toast, etc.)
- [x] Set up a Supabase project and enable the `pgvector` extension (not enable RLS at this phase for faster development)
- [x] Design and execute Supabase SQL Schema:
  - `documents` table (`id`, `user_id`, `title`, `file_path`, `created_at`)
  - `document_chunks` table (`id`, `document_id`, `content`, `embedding vector(768)`, `metadata`)
- [x] Configure Supabase Client and environment variables (`.env.local`)

### Step 2: File Upload & Chunking Pipeline (Ingestion Engine)

- [x] Build the front-end file upload interface (supporting `.txt` and `.pdf`)
- [x] Implement synchronous fast-upload Server Action:
  - [x] Instant file ingestion into Supabase Storage & documents table (status marked as pending / unindexed)
  - [x] Bypass heavy blocking tasks on initial upload for instant user response
- [x] Integrate PDF/TXT parsing libraries (e.g., `pdf-parse`) to extract plain text
- [x] Decoupled Embedding & Chunking Workflow:
  - [x] Implement configurable larger text chunking logic (e.g., 2,000 characters / chunk with 200-character overlap to optimize Gemini Free Tier TPM limits)
  - [x] Connect Google Gemini Embedding API (gemini-embedding-001) with manual/explicit trigger mechanism rather than blocking auto-upload
  - [x] Add manual "Build AI Index" trigger button in the Document Management view to process embeddings safely on demand

### Step 3: Vector Storage & Hybrid Retrieval

- [x] Store generated text chunks and vector embeddings into Supabase `document_chunks`
- [x] Write Supabase RPC SQL Function (Cosine Similarity Vector Search: `match_documents`)
- [x] Test vector search API to ensure accurate retrieval of top 3–5 relevant chunks for a given query

### Step 4: RAG Chat Interface & Streaming Response

- [x] Develop Chat API Route:
  - Convert user query into embeddings -> Query Supabase for top matching chunks
  - Assemble RAG System Prompt (inject relevant chunks into context for Gemini LLM)
- [x] Implement response streaming (typewriter effect) using `ai` SDK or Gemini API
- [x] Build Chatbot UI (Message list, user input box, loading skeleton/animations)
  - [x] _Subtask 1: State management & layout setup (Message history, input state, shadcn components integration)_
  - [x] _Subtask 2: Frontend streaming receiver (Handle `ReadableStream` and decode typewriter response)_
  - [x] _Subtask 3: UI polish & UX interactions (Auto-scroll to bottom, source citations rendering, loading states)_

### Step 5: Citations, Document Management & UI Polish

- [x] Document Management & List View:
  - [x] Build Document List UI (display file name, uploaded time, processing status, etc.).
  - [x] Implement file deletion feature with sync-deletion support (deleting a document automatically removes its corresponding vector records/chunks and database entries simultaneously).
  - [x] Add interactive "Feed the Chatbot" action for unindexed documents.
  - [x] Implement Document List enhancements: Pagination, sorting options, and batch deletion.
- [x] Source Citations & Preview Modal/Drawer:
  - [x] Add "Source Citations" beneath Chatbot responses (referencing document titles and chunk/page indices).
  - [x] Implement interactive citations allowing users to click a source badge to open a Modal/Drawer and view the original chunk text.
- [] Global UI Polish & Notifications:
  - [] Implement Toast notifications (for upload success, file deletion, and error handling).
  - [] Add global loading states, error boundaries, and empty states for the document management view.

### Step 6: User Authentication & Multi-Tenant Isolation (Upcoming)

- [x] Integrate Supabase Auth (Sign up, Login, Logout, Session management).
- [x] Link `user_id` to `documents` and `document_chunks` tables.
- [x] Implement Next.js Middleware to protect private routes (`/upload`, `/documents`).
- [x] Enable Row Level Security (RLS) for multi-tenant data isolation.

#### 🌐 Google OAuth Login Implementation (Current Task)

- [x] Configure Google Provider in Supabase Dashboard (`Auth` -> `Providers` -> `Google`)
- [x] Set Authorized Redirect URI in Google Cloud Console (`https://<project-ref>.supabase.co/auth/v1/callback`)
- [x] Implement `signInWithOAuth` server action or client handler
- [x] Add "Continue with Google" button component to Login/Signup page
- [x] Handle OAuth callback redirect and auth state persistence
- [ ] Test Google Login flow locally and in E2E tests

#### 🔐 Multi-Tenant Implementation Blueprint

```mermaid
graph TD
    subgraph Phase 1: Auth Foundations
        A1[Set up Supabase SSR Client] --> A2[Implement Auth Middleware & Route Protection]
        A2 --> A3[Build Login / Register Pages]
    end

    subgraph Phase 2: Database & Storage RLS
        A3 --> B1[Add user_id foreign key to documents & chunks]
        B1 --> B2[Enable Row Level Security: auth.uid = user_id]
        B2 --> B3[Configure Private Supabase Storage Bucket Policies]
    end

    subgraph Phase 3: Business Logic & API Integration
        B3 --> C1[Inject user_id into Upload & Index Building Actions]
        C1 --> C2[Pass user_id filter into Vector Similarity Search RPC]
    end
```

#### 1. Auth Foundations

- [x] Configure Supabase SSR Client (`@supabase/ssr`) for cookies handling.
- [x] Implement Auth Middleware to protect private routes (`/documents`, `/chat`, `/upload`).
- [x] Create Login and Register pages.

#### 2. Row Level Security (RLS) & Data Isolation

- [x] Add `user_id` foreign key columns to `documents` and `document_chunks` tables.
- [x] Enable RLS policies (`auth.uid() = user_id`) on Postgres tables.
- [x] Secure Supabase Storage Bucket access rules.

#### 3. Business Logic & API Integration

- [x] Bind `user_id` during document uploads and AI index building.
- [x] Pass user context into vector retrieval pipelines for secure multi-tenant filtering.

### Step 7: Deployment, Testing & Security Guardrails

- [ ] Implement basic guardrails (e.g., file size/type validation, API rate limiting)
- [ ] Deploy production build to Vercel with environment variables
- [ ] Perform End-to-End (E2E) integration testing:
  - [x] Validate file upload & embedding pipeline latency
  - [] Verify semantic search accuracy and response streaming smoothness

### Step 8: Portfolio Packaging & Documentation

- [x] Draw a concise **System Architecture Diagram** (Mermaid.js / Excalidraw)
- [] Record a 30–45s product demo GIF / video walkthrough
- [] Write a comprehensive, production-grade GitHub `README.md`
