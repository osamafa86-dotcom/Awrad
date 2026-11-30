# Username + Password Sign-in — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everyone (students, supervisors, the sheikh) signs in with a username and password that staff create and reset from the dashboard. Email OTP is removed from both apps.

**Architecture:** GoTrue's own password grant. Each account's auth email becomes an internal address derived from its username (`<username>@users.awrad.local`). Clients normalize the typed username, derive the address, and call `signInWithPassword`.
- A new edge function `manage-user` (replacing `invite-user`) holds every privileged write: create, reset password, rename. It runs with the service role and checks the caller's rights in a pure, unit-tested handler.
- A GoTrue password-verification hook (Postgres function) locks an account for 15 minutes after 10 consecutive failures.

**Tech Stack:** Supabase (GoTrue v2.198.0 on staging, `supabase start` CLI 3.4.0 in CI), Postgres 16 + shim locally, Deno edge functions (pure handlers tested with vitest), Expo Router (web export), Next.js 16 + @supabase/ssr, Playwright, Jest, vitest.

**Spec:** `docs/superpowers/specs/2026-11-30-username-password-sign-in-design.md` (approved by the owner 2026-11-30). Read it before your task. It amends `docs/01-design-spec.md` D1/F-01/F-02.

## Global Constraints

- `AGENTS.md` §3 applies in full:
  - the service-role key never leaves the server;
  - RLS on every new table, with an isolation test;
  - RTL with logical properties;
  - Arabic copy lives in each app's `messages/ar.ts`;
  - no third-party SDK;
  - never edit a merged migration (the latest merged one is `0023`).
- **Passwords are never stored or logged in readable form.** No password in the DB (except GoTrue's bcrypt hash), `audit_log`, console output, function logs, error messages or test snapshots. Only `manage-user` returns one, in its 200 body.
- Username: `USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,29}$/`.
  - Unique.
  - Stored lowercase in `profiles.username`.
  - A student can never change it.
- Internal auth email: `` `${username}@${INTERNAL_EMAIL_DOMAIN}` ``, where `INTERNAL_EMAIL_DOMAIN = 'users.awrad.local'`. No mail is ever sent to it.
- Typed-username normalization, in this order:
  1. trim;
  2. NFKC;
  3. lowercase;
  4. Arabic-Indic digits `٠-٩` (U+0660–0669) and Extended `۰-۹` (U+06F0–06F9) → `0-9`.
- Generated passwords:
  - alphabet `PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'`;
  - groups of 4 joined by `-`, and the hyphens are part of the password;
  - student = 2 groups (9 chars, e.g. `rk47-mz29`);
  - staff (supervisor/admin) = 3 groups (14 chars);
  - cryptographic randomness (`globalThis.crypto.getRandomValues`), with no modulo bias.
- Self-chosen passwords:
  - minimum 8 characters (student), 10 characters (staff);
  - no leading or trailing whitespace.
  - GoTrue `minimum_password_length` / `GOTRUE_PASSWORD_MIN_LENGTH` = **8**.
- Typed passwords are trimmed of leading/trailing whitespace before sign-in (copy-paste from WhatsApp adds them).
- Lockout: `LOCK_AFTER_FAILURES = 10` consecutive failures → locked `LOCK_MINUTES = 15`.
  - A locked account is refused even with the right password.
  - The user sees the **same** message as a wrong password.
- Sign-in error copy (exact, both apps):
  - wrong username, wrong password, unknown user, locked or invalid format: `اسم المستخدم أو كلمة المرور غير صحيحة. إن تكرّر ذلك فتواصل مع مشرفك.`
  - HTTP 429: `محاولات كثيرة. انتظر قليلًا ثم حاول مجددًا.`
- Rights (spec §7.3):
  - admin: any create/reset/rename (reset not on self).
  - supervisor: only role `student`, only in groups they supervise (`group_supervisors`).
  - student: none.
- Real emails are no longer collected. No email field anywhere in the UI.

## Review Focus

1. A username typed as `  Anas.T ` or with Arabic-Indic digits (`طالب١٢` is invalid, but `anas١٢` → `anas12`) signs in. Pinned in Task 1 (normalize) and Task 5 (login screen test).
2. A password pasted from WhatsApp with a trailing space or newline signs in. Pinned in Task 5 and Task 7 (sign-in helpers trim).
3. Creating an account whose username is already taken leaves no orphan invitation or auth user, and shows a field error. Pinned in Task 4 (handler) and Task 8 (form).
4. A double tap on «إنشاء الحساب» on a phone creates one account. Pinned in Task 8 (button disabled while pending; second call → `USERNAME_TAKEN`).
5. Resetting a password while the student is signed in elsewhere ends that session at the next refresh, and clears any lock. Pinned in Task 3 (`revoke_user_sessions`) and Task 4 (handler calls revoke + clear).

---

### Task 1: Shared account helpers

**Files:**
- Create: `packages/domain/src/account.ts`, `packages/domain/src/__tests__/account.test.ts`
- Modify: `packages/domain/src/index.ts` (add `export * from './account'`)
- Create: `supabase/functions/_shared/account.ts`. It is a **byte-identical copy** of `packages/domain/src/account.ts`, because the edge runtime only mounts `supabase/functions`.
- Create: `supabase/functions/_shared/account.test.ts` (drift test)

**Interfaces — Produces:**
```ts
export const INTERNAL_EMAIL_DOMAIN = 'users.awrad.local';
export const USERNAME_PATTERN: RegExp;            // /^[a-z0-9][a-z0-9._-]{2,29}$/
export const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const MIN_PASSWORD_LENGTH: { student: 8; staff: 10 };
export type AccountKind = 'student' | 'staff';
export function normalizeUsername(input: string): string;
export function isValidUsername(username: string): boolean;          // on an already-normalized value
export function usernameToEmail(username: string): string;           // throws on an invalid username
export function generatePassword(kind: AccountKind): string;
export function suggestUsername(fullName: string): string;           // always valid; may be taken
export function accountKind(role: 'student' | 'supervisor' | 'admin'): AccountKind;
```
The module has **no imports**, so it stays portable to Deno.

- [ ] **Step 1: Write the failing tests** (`account.test.ts`, vitest):
  - `normalizeUsername('  Anas.T ')` → `'anas.t'`; `normalizeUsername('anas١٢')` → `'anas12'`; `normalizeUsername('ANAS۳')` → `'anas3'`.
  - `isValidUsername`:
    - true for `'abc'`, `'a.b-c_9'` and a 30-char name;
    - false for `'ab'`, `'.abc'`, `'-abc'`, `'anas t'`, `'أنس'`, `'Anas'` and a 31-char name.
  - `usernameToEmail('anas.t')` → `'anas.t@users.awrad.local'`. `usernameToEmail('a b')` throws.
  - `generatePassword('student')` matches `/^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/`. `generatePassword('staff')` matches the same group 3 times (length 14). 200 student passwords contain ≥190 distinct values.
  - `suggestUsername('أنس التجريبي')` → `'ans.altjryby'`.
  - `suggestUsername('عبد الرحمن بن عوف')` → `'abd.alrhmn'`: first two words only, joined by `.`, cut to 20 chars.
  - `suggestUsername('')` → `'student'`. Its result always satisfies `isValidUsername`.
  - `accountKind('student')` → `'student'`; supervisor and admin → `'staff'`.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter @awrad/domain test -- account`. Expect FAIL (module missing).
- [ ] **Step 3: Implement `account.ts`.**
  - `suggestUsername` transliterates letter by letter, removes diacritics and tatweel, and drops non-Arabic and non-Latin characters. Table:

    | Arabic | Latin |
    |---|---|
    | ا أ إ آ ع | a |
    | ب | b |
    | ت ط | t |
    | ث ذ | th |
    | ج | j |
    | ح ه | h |
    | خ | kh |
    | د ض | d |
    | ر | r |
    | ز ظ | z |
    | س ص | s |
    | ش | sh |
    | غ | gh |
    | ف | f |
    | ق | q |
    | ك | k |
    | ل | l |
    | م | m |
    | ن | n |
    | ة | a |
    | و | w |
    | ي ى | y |
    | ء ئ ؤ | (dropped) |

  - Latin letters and digits pass through lowercased.
  - If the result has fewer than 3 characters, return `'student'`.
  - Draw `generatePassword` characters with rejection sampling over `getRandomValues`.
- [ ] **Step 4: Write the drift test** (`supabase/functions/_shared/account.test.ts`). It reads both files with `node:fs` and asserts byte equality, with a message saying "copy packages/domain/src/account.ts". Copy the file.
- [ ] **Step 5: Run.**
  - `pnpm --filter @awrad/domain test` — PASS.
  - `pnpm --filter @awrad/db test` (runs the functions vitest too) — PASS.
  - `pnpm --filter @awrad/domain typecheck lint` — clean.
- [ ] **Step 6: Commit** `feat(domain): username normalization, internal sign-in address and generated passwords`.

### Task 2: Migration 0024 — usernames

**Files:**
- Create: `supabase/migrations/0024_usernames.sql`, `supabase/tests/0024_usernames.test.ts`
- Modify: `packages/supabase-client/src/database.types.ts` (regenerate with `pnpm db:reset && pnpm db:types`)

**Interfaces — Produces:**
- Column `profiles.username text not null unique`, with check `username ~ '^[a-z0-9][a-z0-9._-]{2,29}$'`.
- `derive_username(p_email text) returns text` (security definer, `set search_path = public`):
  - Takes the local part of the email.
  - Lowercases it and replaces each run of invalid characters with `.`.
  - Strips leading and trailing `.`, `_` and `-`, and cuts to 30 characters.
  - Pads to 3 characters with `0`.
  - If taken, appends `-2`, `-3`, … (cutting the base so the total stays ≤ 30).
- `handle_new_user()` redefined: identical to `0001_core.sql:139-165`, plus `username` in both inserts.
  - When `new.email` ends with `'@users.awrad.local'`, username = the local part **exactly**. No suffixing: a collision raises `unique_violation`, so the auth insert fails and the caller maps it to `USERNAME_TAKEN`.
  - Otherwise username = `derive_username(new.email)`.
- `protect_profile_fields()` redefined: same rules as `0001_core.sql:171-186`, plus `username` changes are allowed **only** in system context (`auth.uid() is null`), even for admins. So an admin cannot desync it from the auth email through PostgREST.
- Backfill: every existing profile gets `derive_username(<its auth.users.email>)`, in `created_at` order. Then `set not null`.

- [ ] **Step 1: Write the failing DB tests** (`0024_usernames.test.ts`, using `createTestUser`, `clientAs` and `adminDb` from `supabase/tests/helpers.ts`):
  - A user `Mixed.Case+tag@test.example` gets username `mixed.case.tag`.
  - A second `mixed.case.tag@other.example` gets `mixed.case.tag-2`.
  - `ab@x.example` gets `ab0`.
  - A user created with `anas.t@users.awrad.local` gets exactly `anas.t`.
  - When a profile already holds `sara`, because it was derived from `sara@test.example`, inserting the auth user `sara@users.awrad.local` fails with `23505`. No profile is half-created.
  - Updating `username` fails with `42501`, both as the student themself and as an admin through `clientAs(admin)`. It succeeds via `adminDb()` (system context).
  - The check constraint rejects `'Anas'` and `'a b'`.
  - Existing fixture profiles all have non-null, unique usernames after `db:reset`.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm db:reset && pnpm --filter @awrad/db test -- 0024`. Expect FAIL (no column).
- [ ] **Step 3: Write the migration** as specified above. It must not reference GoTrue-only tables: the local shim has only `auth.users(id, email, raw_user_meta_data, created_at)`.
- [ ] **Step 4: Run.**
  - `pnpm db:reset && pnpm --filter @awrad/db test` — all suites PASS, including the old ones (`createTestUser` still uses plain emails).
  - `pnpm db:types` — the diff shows `username` on `profiles` Row/Insert/Update.
  - `pnpm -r typecheck` — clean.
- [ ] **Step 5: Commit** `db: usernames on profiles — derived for existing accounts, exact for internal addresses, system-only changes`.

### Task 3: Migration 0025 — lockout hook, session revocation, GoTrue config

**Files:**
- Create: `supabase/migrations/0025_login_lockout.sql`, `supabase/tests/0025_login_lockout.test.ts`
- Modify:
  - `supabase/shim/0000_auth.sql`: add `auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade, created_at timestamptz default now())`. This is test-only and mirrors GoTrue's table.
  - `supabase/config.jsonc`:
    - `auth.minimum_password_length` → 8;
    - enable `auth.hook.password_verification_attempt` with `uri` `"pg-functions://postgres/public/password_verification_attempt"`.
  - `deploy/vps/docker-compose.yml` `auth` service:
    - `GOTRUE_PASSWORD_MIN_LENGTH: "8"`;
    - `GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_ENABLED: "true"`;
    - `GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_URI: pg-functions://postgres/public/password_verification_attempt`.
  - `deploy/vps/check-env.sh`: assert those three lines render.
- Regenerate types.

**Interfaces — Produces:**
- Table `login_failures(user_id uuid primary key references auth.users(id) on delete cascade, failures int not null default 0, locked_until timestamptz)`.
  - RLS on. Select allowed when `is_admin()` or `is_supervisor_of((select group_id from profiles where id = user_id))`.
  - No insert/update/delete policies.
- `password_verification_attempt(event jsonb) returns jsonb` (security definer, `set search_path = public`):
  - `event` carries `user_id` (uuid text) and `valid` (bool).
  - If `locked_until > now()`: return `{"decision":"reject","message":"Invalid login credentials","should_logout_user":false}` without counting.
  - If `valid`: delete the row and return `{"decision":"continue"}`.
  - Otherwise: `failures + 1`. At 10, set `locked_until = now() + interval '15 minutes'` and `failures = 0`. Return `{"decision":"continue"}`, so GoTrue reports a normal invalid password.
- `revoke_user_sessions(p_user_id uuid) returns void` (security definer, plpgsql): `delete from auth.sessions where user_id = p_user_id`. GoTrue's `refresh_tokens` cascade from `sessions`.
- `login_locked_until(p_user_id uuid) returns timestamptz` (security definer): returns `locked_until` if it is in the future, else null. Callable by the staff who can see that profile (same rule as the select policy, enforced inside).
- Grants:
  - `password_verification_attempt`: revoke from `public, anon, authenticated`. Grant execute to `supabase_auth_admin` **only if that role exists** (a `do $$ … if exists (select from pg_roles where rolname = 'supabase_auth_admin') …$$` block; the shim lacks it).
  - `revoke_user_sessions`: revoke from `public, anon, authenticated`; grant to `service_role`.
  - `login_locked_until`: grant to `authenticated`.

- [ ] **Step 1: Write the failing DB tests** (`0025_login_lockout.test.ts`):
  - 9 invalid attempts leave the account unlocked.
  - The 10th sets `locked_until` ≈ now()+15 min (±1 min).
  - While locked, a **valid** attempt returns `decision = 'reject'` and `failures` stays unchanged.
  - After moving `locked_until` into the past, a valid attempt returns `continue` and deletes the row.
  - A valid attempt after 3 failures resets the count.
  - `login_failures` isolation:
    - sup1 sees rows for g1 students only;
    - sup2 does not see g1 rows;
    - a student sees nothing, even their own;
    - admin sees all.
  - `login_locked_until` returns null to a supervisor of another group.
  - `revoke_user_sessions`: insert 2 sessions for p1 and 1 for p2 via `adminDb()`, call the function → p1 has 0, p2 has 1. Calling it as `authenticated` is denied (`42501`).
  - `password_verification_attempt` is not executable by `authenticated` (`42501`).
- [ ] **Step 2: Run, verify the tests fail.** `pnpm db:reset && pnpm --filter @awrad/db test -- 0025`. Expect FAIL.
- [ ] **Step 3: Write the migration and the shim change.** Edit the config and compose files; update `check-env.sh`.
- [ ] **Step 4: Run.**
  - `pnpm db:reset && pnpm --filter @awrad/db test` — PASS.
  - `bash deploy/vps/check-env.sh` — all checks pass.
  - `pnpm db:types && pnpm -r typecheck` — clean.
- [ ] **Step 5: Commit** `db: lock an account for 15 minutes after 10 failed sign-ins (GoTrue hook); revoke a user's sessions`.

### Task 4: `manage-user` edge function (replaces `invite-user`)

**Files:**
- Create:
  - `supabase/functions/manage-user/handler.ts` — pure; imports only `../_shared/account.ts`.
  - `supabase/functions/manage-user/index.ts`
  - `supabase/functions/manage-user/deno.json` — the same import map as invite-user's.
  - `supabase/functions/manage-user/handler.test.ts`
- Modify: `supabase/functions/_shared/auth.ts` — add `staffCallerOf(req): Promise<Caller | null>`.
- Delete: `supabase/functions/invite-user/` (all files). Remove it from `supabase/config.jsonc` `functions` if it is listed there.

**Interfaces — Produces:**

Request (POST, JSON, the caller's JWT in `Authorization`):

| `action` | Fields | 200 response |
|---|---|---|
| `'create'` | `full_name`, `username`, `role` (`'student' \| 'supervisor' \| 'admin'`), `group_id` (uuid\|null), `joined_at?` (`YYYY-MM-DD`), `is_tracked?` (bool) | `{ profile_id, username, password }` |
| `'reset_password'` | `user_id` | `{ username, password }` |
| `'set_username'` | `user_id`, `username` | `{ username }` |

Errors are `{ code }`:
- 400 `INVALID_INPUT`
- 403 `FORBIDDEN`
- 404 `NOT_FOUND`
- 409 `USERNAME_TAKEN`
- 500 `FAILED`

```ts
export type Role = 'student' | 'supervisor' | 'admin';
export interface Caller { id: string; role: Role; isActive: boolean; supervisedGroupIds: string[] }
export interface Target { id: string; role: Role; groupId: string | null; username: string }
export interface ManageDeps {
  caller(): Promise<Caller | null>;
  target(userId: string): Promise<Target | null>;
  usernameTaken(username: string, exceptUserId?: string): Promise<boolean>;
  insertInvitation(row: { email: string; full_name: string; role: Role; group_id: string | null; joined_at?: string; is_tracked?: boolean; invited_by: string }): Promise<string>;
  deleteInvitation(id: string): Promise<void>;
  createAuthUser(input: { email: string; password: string; full_name: string }): Promise<{ ok: true; id: string } | { ok: false; reason: 'TAKEN' | 'FAILED' }>;
  updateAuthUser(id: string, patch: { email?: string; password?: string }): Promise<boolean>; // sets email_confirm when email given
  setProfileUsername(id: string, username: string): Promise<boolean>;
  revokeSessions(id: string): Promise<void>;     // rpc revoke_user_sessions
  clearLoginFailures(id: string): Promise<void>; // delete from login_failures
  audit(entry: { actorId: string; action: 'user.create' | 'user.password_reset' | 'user.username_change'; targetId: string; diff?: Record<string, unknown> }): Promise<void>;
  generatePassword(kind: AccountKind): string;
}
export function parseManageRequest(body: unknown): ManageRequest | null;
export function handleManage(body: unknown, deps: ManageDeps): Promise<ManageResponse>;
```

Rules (in the handler, in this order):
1. No caller, or inactive caller, or a student caller → 403. This is checked before parsing.
2. Parse → 400. The username is normalized with `normalizeUsername` and then must satisfy `isValidUsername`.
3. Rights per the Global Constraints:
   - A supervisor may create only `role: 'student'` with `group_id` in `supervisedGroupIds`.
   - A supervisor may reset or rename only a target with `role === 'student' && supervisedGroupIds.includes(groupId)`.
   - An admin cannot reset themself.
   - `create` with `role: 'student'` requires `group_id`.
   - Unknown target → 404.
4. **create:**
   - `usernameTaken` → 409.
   - `insertInvitation` with `email = usernameToEmail(username)`.
   - `createAuthUser`: on `TAKEN`, delete the invitation and return 409; on `FAILED`, delete it and return 500.
   - `audit('user.create', diff: {username, role, group_id})`.
   - Return the password from `generatePassword(accountKind(role))`.
5. **reset_password:**
   - `updateAuthUser(id, { password, email: usernameToEmail(target.username) })`. This also heals legacy addresses.
   - Then `revokeSessions`, `clearLoginFailures`, `audit`.
6. **set_username:**
   - Taken (excluding the target) → 409.
   - `updateAuthUser(id, { email })`, then `setProfileUsername`.
   - If `setProfileUsername` fails, restore the old email and return 500.
   - `audit` with `diff: {from, to}`.
7. Passwords never enter `audit` diffs or any thrown error.

`index.ts` wires the deps with the service client (`serviceClient()` from `_shared/auth.ts`):
- `createAuthUser` → `auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } })`. Map `email_exists`, "already registered", and a DB unique error from the trigger to `TAKEN`.
- `updateAuthUser` → `auth.admin.updateUserById`.
- `audit` → insert into `audit_log`.
- `staffCallerOf` reads `profiles` and `group_supervisors` for the JWT's user.
- It never logs request or response bodies. OPTIONS → `preflight()`; non-POST → 405.

- [ ] **Step 1: Write the failing handler tests** (`handler.test.ts`, the vitest style of the old `invite-user/handler.test.ts`, with a `fakeDeps()` built from `vi.fn`):
  - The full rights matrix with `it.each`:
    - admin create student/supervisor/admin → 200;
    - supervisor create student in own group → 200;
    - supervisor create student in another group → 403;
    - supervisor create supervisor → 403;
    - student caller → 403;
    - inactive admin → 403;
    - supervisor reset own-group student → 200;
    - supervisor reset other-group student → 403;
    - supervisor reset a supervisor → 403;
    - admin reset self → 403;
    - admin reset anyone else → 200;
    - unknown target → 404.
  - Input:
    - username `'  Anas.T '` is accepted as `anas.t`;
    - `'أنس'` → 400;
    - student without `group_id` → 400;
    - unknown `action` → 400.
  - Create when `usernameTaken` → 409, and neither `insertInvitation` nor `createAuthUser` is called.
  - Create when `createAuthUser` → `TAKEN` → 409, and `deleteInvitation` is called with the inserted id.
  - Create success:
    - `createAuthUser` receives `email: 'anas.t@users.awrad.local'` and the generated password;
    - the response includes that password;
    - the `audit` arg contains no password value — `JSON.stringify(auditArg)` does not include it.
  - Generated password kind: a student → `generatePassword('student')`; a supervisor → `'staff'`.
  - reset_password:
    - `updateAuthUser` receives the password and `usernameToEmail(target.username)`;
    - then `revokeSessions` and `clearLoginFailures` are called once each, in that order after the update;
    - if the update fails → 500, and revoke/clear are not called.
  - set_username: taken → 409. If `setProfileUsername` fails → the second `updateAuthUser` call restores the old email, and the result is 500.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter @awrad/db test -- manage-user`. Expect FAIL.
- [ ] **Step 3: Implement** `handler.ts`, `index.ts` and `staffCallerOf`. Delete `invite-user/`.
- [ ] **Step 4: Run.**
  - `pnpm --filter @awrad/db test` — PASS.
  - `deno check supabase/functions/manage-user/index.ts`, if `deno` is available. Otherwise state that it was not run; CI admin-e2e exercises it.
- [ ] **Step 5: Commit** `feat(functions): manage-user — create, reset password, rename with server-side rights (replaces invite-user)`.

### Task 5: Student app sign-in (Expo)

**Files:**
- Create: `apps/mobile/src/lib/signIn.ts`, `apps/mobile/__tests__/signIn.test.ts`
- Modify:
  - `apps/mobile/app/(auth)/login.tsx`: username + password + show/hide + sign-in; footer line `ar.auth.forgot`.
  - `apps/mobile/src/messages/ar.ts` `auth` block: remove the OTP/email keys; add `usernameLabel`, `passwordLabel`, `showPassword`, `hidePassword`, `signIn`, `signingIn`, `forgot`, `errors.{INVALID,RATE_LIMITED,NETWORK,FAILED}`.
  - `apps/mobile/src/preview/fakeSupabase.ts`: add `auth.signInWithPassword` and `auth.updateUser`.
    - The fake accepts `PREVIEW_USERNAME`'s address with `PREVIEW_PASSWORD`.
    - It answers `{ error: { status: 400 } }` otherwise, and `{ error: { status: 429 } }` for the password `'rate-limit'`.
  - `apps/mobile/src/preview/fixtures.ts`: `PREVIEW_USERNAME = 'anas.t'`, `PREVIEW_PASSWORD = 'rk47-mz29'`; the session email = `usernameToEmail(PREVIEW_USERNAME)`; `previewProfile.username`.
  - `apps/mobile/e2e/web-smoke.spec.ts`: login checks for the new fields; drop the verify-screen entries.
  - `apps/mobile/__tests__/login.test.tsx`.
- Delete:
  - `apps/mobile/app/(auth)/verify.tsx`, `apps/mobile/app/__preview/verify.tsx`
  - `apps/mobile/src/components/OtpInput.tsx`
  - `apps/mobile/__tests__/verify.test.tsx`, `apps/mobile/__tests__/otpInput.test.tsx`
  - every `signInWithOtp` / `verifyOtp` use in `apps/mobile`.

**Interfaces:**
- Consumes `normalizeUsername`, `isValidUsername` and `usernameToEmail` from `@awrad/domain` (Task 1).
- Produces:
  ```ts
  export type SignInError = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED';
  export async function signIn(
    client: Pick<SupabaseClient['auth'], 'signInWithPassword'>,
    username: string,
    password: string,
  ): Promise<{ ok: true } | { ok: false; error: SignInError }>;
  ```
  - An invalid username after normalization → `INVALID` without a request.
  - The password is trimmed; an empty one → `INVALID` without a request.
  - Status 429 → `RATE_LIMITED`. Any other 4xx → `INVALID`: a hook rejection for a locked account must look like a wrong password, whatever status GoTrue gives it.
  - Status 0, a `name` of `AuthRetryableFetchError`, or a thrown `TypeError` → `NETWORK`.
  - Anything else → `FAILED`.

- [ ] **Step 1: Write the failing tests.**
  - `signIn.test.ts`:
    - `signIn(fake, '  Anas.T ', ' rk47-mz29\n')` calls `signInWithPassword({ email: 'anas.t@users.awrad.local', password: 'rk47-mz29' })`;
    - `'أنس'` → `INVALID` with 0 calls;
    - 400 → `INVALID`; 429 → `RATE_LIMITED`; the retryable fetch error → `NETWORK`; 500 → `FAILED`.
  - `login.test.tsx`:
    - The fields are labelled `اسم المستخدم` / `كلمة المرور`.
    - The username field has `autoCapitalize="none"`, `autoCorrect={false}`, `autoComplete="username"`, and LTR.
    - The password field has `secureTextEntry`, which the show/hide toggle flips (the toggle has an accessibility label).
    - A failed sign-in shows the exact INVALID copy; a 429 shows the exact RATE_LIMITED copy.
    - The button is disabled while pending.
    - Success leaves navigation to the existing `AuthRouteGuard`. No manual push.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter mobile test -- signIn login`. Expect FAIL.
- [ ] **Step 3: Implement.** Delete the OTP files and keys. Fix every import (`pnpm --filter mobile typecheck` must be clean).
- [ ] **Step 4: Update the web smoke.**
  - The `/__preview/login` visuals, phone-fit list and PWA checks use the new screen.
  - Add a test: typing `PREVIEW_USERNAME` and a wrong password shows the INVALID copy (the fake answers 400).
  - The password input font-size is ≥ 16px (the existing input check covers it).
- [ ] **Step 5: Run.**
  - `pnpm --filter mobile test` — PASS.
  - `pnpm --filter mobile typecheck lint` — clean.
  - The production export plus `pnpm --filter mobile e2e:web` (preview export) — PASS. The production export has no `fakeSupabase|__preview` (existing check).
- [ ] **Step 6: Commit** `feat(mobile): sign in with a username and password; remove the email code screens`.

### Task 6: Student app settings — username and password change

**Files:**
- Modify:
  - `apps/mobile/src/components/SettingsView.tsx`: `AccountHeader` shows `username` (testID `account-username`, label `ar.settings.account.username`, LTR-isolated) instead of the email. Add a new `Section` «كلمة المرور» between «حول» and the sign-out section.
  - `apps/mobile/src/messages/ar.ts`: `settings.account.username`; `settings.password.{title,current,next,confirm,save,saving,saved,errors.{WRONG_CURRENT,TOO_SHORT,MISMATCH,SPACES,FAILED}}`.
  - `apps/mobile/src/preview/fakeSupabase.ts`: `updateUser` succeeds.
  - `apps/mobile/__tests__/settings.test.tsx`, and the web smoke settings test (`account-email` → `account-username`).
- Create: `apps/mobile/src/lib/changePassword.ts`, `apps/mobile/__tests__/changePassword.test.ts`.

**Interfaces — Produces:**
```ts
export type ChangePasswordError = 'WRONG_CURRENT' | 'TOO_SHORT' | 'MISMATCH' | 'SPACES' | 'FAILED';
export async function changePassword(
  auth: Pick<SupabaseClient['auth'], 'signInWithPassword' | 'updateUser'>,
  email: string,
  input: { current: string; next: string; confirm: string },
  minLength: number,
): Promise<{ ok: true } | { ok: false; error: ChangePasswordError }>;
```
Local checks come first, in this order: `SPACES` (leading or trailing whitespace in `next`), `TOO_SHORT` (< `minLength`), `MISMATCH`. Then `signInWithPassword({ email, password: current })`: a 400 → `WRONG_CURRENT`. Then `updateUser({ password: next })`: an error → `FAILED`. The screen passes `MIN_PASSWORD_LENGTH.student`, because staff never use the student app.

- [ ] **Step 1: Write the failing tests.**
  - `changePassword.test.ts`: each error in order, with 0 network calls for the local ones; the success path calls `updateUser` once with the new password.
  - `settings.test.tsx`: the header shows `anas.t`, and no email text is rendered. The password section shows the exact error copy for `TOO_SHORT`, and shows `saved` after success and clears the fields.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter mobile test -- changePassword settings`. Expect FAIL.
- [ ] **Step 3: Implement.** The username comes from `profile.username` (`useAppSession`).
- [ ] **Step 4: Run.** `pnpm --filter mobile test`, typecheck, lint and the web smoke — PASS.
- [ ] **Step 5: Commit** `feat(mobile): settings show the username and let the student change their password`.

### Task 7: Dashboard sign-in, `/account`, and the e2e sign-in harness

**Files:**
- Modify:
  - `apps/admin/src/actions/auth.ts`: replace `sendCode` / `verifyCode` / `resendCode` with `signIn(prev, FormData)`. Keep `signOut`.
  - `apps/admin/src/lib/auth.ts`:
    - `AuthErrorCode = 'INVALID' | 'RATE_LIMITED' | 'NETWORK' | 'FAILED'`;
    - remove `EMAIL_PATTERN`, `OTP_PATTERN` and `RESEND_SECONDS`;
    - `authErrorText` stays a `Record` over `ar.auth.errors`.
  - `apps/admin/src/components/LoginForm.tsx`: username + password + show/hide.
  - `apps/admin/src/lib/access.ts`: `AUTH_PATHS = ['/login']`; `/account` is open to all active staff.
  - `apps/admin/src/messages/ar.ts`: `auth.*` mirrors the mobile copy; add `account.*`.
  - `apps/admin/src/components/Sidebar.tsx`: a link «حسابي» → `/account`.
  - `apps/admin/e2e/helpers.ts`: `signIn(page, username, password)` drives the new form; remove `oneTimeCode`.
  - `apps/admin/e2e/users.ts`: each `TEST_USERS[...]` gets `username`; add `E2E_PASSWORD = 'e2e-pass-2026'` (test-only). Emails become `usernameToEmail(username)`.
  - `apps/admin/e2e/seed.ts`:
    - users are created through `auth.admin.createUser({ email: usernameToEmail(u), password: E2E_PASSWORD, email_confirm: true, user_metadata })`, after their invitation;
    - `sessionFor` uses `signInWithPassword`.
  - `apps/admin/e2e/auth.setup.ts`, `auth.spec.ts` and `docs-screenshots.spec.ts`: no `/verify`.
- Create:
  - `apps/admin/app/(dash)/account/page.tsx` + `src/components/ChangePasswordForm.tsx` + `src/actions/account.ts`. The action is `changePassword(prev, FormData)`. It uses the same check order as Task 6, with `minLength = MIN_PASSWORD_LENGTH.staff`, `signInWithPassword` for the current password via the cookie client, then `updateUser`.
  - `apps/admin/src/__tests__/auth-actions.test.ts` (rewrite) and `apps/admin/src/__tests__/account-action.test.ts`.
- Delete:
  - `apps/admin/app/(auth)/verify/`
  - `apps/admin/src/components/VerifyForm.tsx`
  - `apps/admin/src/__tests__/verify-form.test.tsx`

**Interfaces:**
- Consumes the Task 1 helpers.
- `signIn(prev: AuthResult | null, form: FormData): Promise<AuthResult>`. The FormData has `username`, `password` and `next`.
  - Normalize, trim the password, then `signInWithPassword`.
  - Map errors as in Task 5.
  - On success, `fetchProfile` and `resolveAccess`, then redirect to `safeNext(next)`. Keep today's verifyCode logic, because a Server Action redirect bypasses `proxy.ts`.

- [ ] **Step 1: Write the failing unit tests.**
  - `auth-actions.test.ts`:
    - `'  Admin '` + `' pass…\n'` → `signInWithPassword({ email: 'admin@users.awrad.local', password: 'pass…' })`;
    - an invalid username → `INVALID` with no call;
    - 400 → `INVALID`; 429 → `RATE_LIMITED`;
    - success redirects to `safeNext(next)`, and a student profile goes to `/unauthorized`.
  - `account-action.test.ts`: a 9-char new password → `TOO_SHORT`; a wrong current password → `WRONG_CURRENT`; success → `updateUser` called once.
  - Access: `/account` is allowed for a supervisor, and `/verify` is now unknown.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter admin test -- auth-actions account-action access`. Expect FAIL.
- [ ] **Step 3: Implement the app changes and delete the OTP code.** Update `supabase/config.jsonc` only if Task 3 did not already set what the e2e stack needs.
- [ ] **Step 4: Update the e2e harness and specs.**
  - `auth.spec.ts` covers:
    - the signed-out form (labels, LTR username, button `دخول`);
    - a wrong password → the exact INVALID copy;
    - a supervisor signs in and lands on `/`;
    - the student role → `/unauthorized`;
    - `/account` changes a password, and the new one works on the next sign-in. Reset it back for the other specs, or use a dedicated user.
  - **Lockout e2e:** 10 wrong passwords for a dedicated user, then the right one → still the INVALID copy. After `update login_failures set locked_until = now() - interval '1 minute'` via the service client, the right one succeeds.
- [ ] **Step 5: Run.**
  - `pnpm --filter admin test`, `pnpm --filter admin typecheck lint` — PASS.
  - The signed-out e2e locally: `next build` + `E2E_SKIP_BUILD=1 playwright test --project=desktop --project=mobile` — PASS.
  - The signed-in tier runs in CI (admin-e2e). Push to `build/username-sign-in` and report the run.
- [ ] **Step 6: Commit** `feat(admin): sign in with a username and password; /account to change it; e2e signs in with passwords`.

### Task 8: Dashboard account management

**Files:**
- Modify:
  - `apps/admin/src/actions/students.ts`:
    - `inviteStudent` → `createAccount(prev, FormData)`. It invokes `manage-user` `create` and returns `{ ok: true, profileId, username, password }` (**no redirect**: the page shows the credentials first).
    - Add `resetPassword(userId)` and `renameUser(userId, username)`, which call `manage-user`.
    - Keep `updateStudent` and `deleteStudent`.
  - `apps/admin/src/lib/students.ts`:
    - `CreateAccountBody` (replaces `InviteBody`) and a zod `parseCreateAccountForm`: `full_name`, `username` (normalized and valid), `role` (admin only; a supervisor's is forced to `'student'`), `group_id`, `joined_at`, `is_tracked`.
    - Error codes `FORBIDDEN | INVALID_INPUT | USERNAME_TAKEN | NOT_FOUND | FAILED`, plus the existing student codes.
    - `StudentRow.username`.
    - `PROFILE_COLUMNS` adds `username`.
  - `apps/admin/src/components/students/InviteForm.tsx`: rename it to `NewAccountForm.tsx`.
    - Fields:
      - **الاسم**;
      - **اسم المستخدم** — LTR; filled from `suggestUsername(name)` on name blur while the field is untouched; a field error for `USERNAME_TAKEN`;
      - **الدور** — admin only;
      - **المجموعة** — supervisor: supervised groups only; hidden for staff roles;
      - **تاريخ الانضمام** and **يُتابَع** — students only.
    - The submit button is disabled while pending.
    - On success, show `CredentialsDialog`.
  - `apps/admin/app/(dash)/students/new/page.tsx`: allowed for admins and for supervisors with ≥1 supervised group; others → `/students`.
  - `apps/admin/app/(dash)/students/page.tsx`, `StudentsTable.tsx`: `canCreate` = admin or a supervisor with groups. A username column (LTR) after the name. The client-side search matches the name **or** the username.
  - `apps/admin/src/components/students/StudentDetail.tsx` / `StudentEditPanel.tsx`:
    - show the username;
    - a button «إعادة تعيين كلمة المرور» → a confirm dialog → `CredentialsDialog`;
    - «تغيير اسم المستخدم» → a small dialog;
    - a lock line (from `login_locked_until`):
      ```
      الدخول مقفل مؤقتًا حتى {time} بعد محاولات خاطئة كثيرة. إعادة تعيين كلمة المرور تفتحه.
      ```
      `{time}` is HH:MM in the viewer's timezone.
    - For supervisors, these appear only for their students; the server enforces it anyway.
  - `apps/admin/src/messages/ar.ts`: `students.newAccount.*`, `students.credentials.*`, `students.reset.*`, `students.rename.*`, `students.lockedUntil(time)`. Remove the invite/email strings.
  - `deploy/vps/docker-compose.yml` / `Dockerfile.admin` / `env.example`: the build-time `NEXT_PUBLIC_STUDENT_APP_URL` (`https://$APP_HOST`); `check-env.sh` asserts it.
- Create: `apps/admin/src/components/students/CredentialsDialog.tsx` and `apps/admin/src/lib/credentialsMessage.ts`.

**Interfaces — Produces:**
`credentialsMessage({ role, username, password, appUrl, dashboardUrl }): string`. The exact copy is below; the URL is `appUrl` for students and `dashboardUrl` for staff:
```
السلام عليكم ورحمة الله،
حسابك في «أوراد» جاهز:
الرابط: {url}
اسم المستخدم: {username}
كلمة المرور: {password}
احفظها، ويمكنك تغييرها من الإعدادات.
```
`CredentialsDialog` shows the username and the password large and LTR. It has two buttons:
- «نسخ كلمة المرور»;
- «نسخ رسالة للطالب» («نسخ رسالة» for staff).

It also says «لن تظهر كلمة المرور مرة أخرى بعد إغلاق هذه النافذة». Closing it on create navigates to `/students/{profileId}`. The password lives only in component state. It is never placed in a URL, `localStorage` or `console`.

- [ ] **Step 1: Write the failing unit tests.**
  - `credentials-message.test.ts`: the exact text for a student and for staff.
  - `students-schema.test.ts`:
    - `'  Anas.T '` → `anas.t`; `'أنس'` → a field error;
    - a supervisor's form with `role=admin` is parsed as `student`;
    - a student without a group → a field error.
  - `students-actions.test.ts`:
    - `createAccount` posts `{action:'create', …}` to `manage-user`;
    - 409 → the `USERNAME_TAKEN` field error;
    - success returns `username`/`password` and does not redirect;
    - `resetPassword` posts `{action:'reset_password', user_id}`.
  - `new-account-form.test.tsx`:
    - name blur fills `ans.altjryby` for «أنس التجريبي», and does not overwrite an edited username;
    - the role select is absent for a supervisor;
    - submit is disabled while pending.
  - `students-table.test.tsx`: the username column, and searching `anas` matches by username.
- [ ] **Step 2: Run, verify the tests fail.** `pnpm --filter admin test -- credentials students new-account`. Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Update the e2e** (`students.spec.ts`):
  - The admin creates a student: a dialog shows the password. Signing in as that student via the API (`signInWithPassword`) succeeds with it.
  - sup1 creates a student in g1. sup1's group select lacks g2.
  - sup1 resets a g1 student's password: the old one fails and the new one works. sup1 has no reset button on a g2 student, and a direct `manage-user` call → 403.
  - Renaming a student: sign-in with the new username works, and with the old one fails.
  - A duplicate username → the field error, and no extra row in `profiles`.
  - After 10 wrong sign-ins (via the API), the student page shows the lock line; a reset removes it.
- [ ] **Step 5: Run.**
  - `pnpm --filter admin test`, typecheck, lint — PASS.
  - `bash deploy/vps/check-env.sh` — PASS.
  - Push to `build/username-sign-in`; the CI admin-e2e (signed-in tier) — PASS.
- [ ] **Step 6: Commit** `feat(admin): supervisors and the sheikh create accounts, reset passwords and rename usernames; credentials shown once`.

### Task 9: Legacy import, demo seed, and documentation

**Files:**
- Modify:
  - `scripts/import-legacy/src/run.ts`, `src/report.ts` and their tests:
    - a created account reports `{ name, username }` (the username read back from `profiles`) instead of the email;
    - the `legacy-n@legacy.awrad.local` creation stays. Its username is derived (`legacy-n`), and `manage-user reset_password` later moves the address to the internal domain.
  - `deploy/vps/seed-demo.sh`: create the 4 demo users with internal addresses: `admin`, `supervisor`, `student1`, `student2` → `@users.awrad.local`. No passwords: the ops round sets bcrypt hashes. Keep it idempotent.
  - `deploy/vps/README.md` and `env.example`: sign-in, the hook, `NEXT_PUBLIC_STUDENT_APP_URL`, and how a first admin gets a password on a fresh environment (an ops round writes a bcrypt hash into `auth.users.encrypted_password` and sets the internal address).
  - `docs/01-design-spec.md`:
    - D1 → (d), for everyone, by owner decision 2026-11-30, linking the design doc;
    - rewrite F-01 and F-02;
    - F-04 is kept as V2;
    - §13 says SMTP is no longer needed for sign-in;
    - the risk row «بريد OTP لا يصل» is replaced by «نسيان كلمة المرور / قفل الحساب».
  - `docs/privacy-policy.md` (rendered by `/privacy`): no email is collected. A username and a password hash are kept. The audit log keeps the username.
  - `docs/student-guide.md`, `docs/admin-manual.md` (creating accounts, the credentials dialog, reset, rename, the lock, keep two admins), `docs/runbook.md` (the lock, the hook, the ops recovery of the last admin), `docs/dev-setup.md`, `AGENTS.md` (line 47: no OTP), `docs/backlog.md`.
  - The backlog gets the production follow-ups from spec §8أ: hosted min length, internal domain acceptance, hook availability by plan.
- [ ] **Step 1: Write the failing test.** The `run.test.ts` report lists a username and no `@`.
- [ ] **Step 2: Run, verify the test fails.** `pnpm --filter import-legacy test`. Expect FAIL.
- [ ] **Step 3: Implement and edit the docs.** Grep proof: `grep -rnE "signInWithOtp|verifyOtp|رمز الدخول|OTP" apps supabase/functions docs/student-guide.md docs/admin-manual.md` returns nothing, except deliberate historical notes in the spec's decision log.
- [ ] **Step 4: Run the full gate.**
  - `pnpm db:reset && pnpm -r typecheck && pnpm -r lint && pnpm test` — PASS.
  - `bash deploy/vps/check-env.sh` — PASS.
  - Mobile export + web smoke — PASS.
  - Admin unit + signed-out e2e — PASS.
  - CI on `build/username-sign-in` — green.
- [ ] **Step 5: Commit** `docs: username and password sign-in across the spec, privacy policy, guides and runbook; import reports usernames`.

---

## Deployment to staging (controller, after the final review — not an implementer task)

This is a `mahfazapay` `deploy/ops/task.sh` round, reviewed before the push.

1. **Census (read-only).** Count `auth.users` outside the 14 known accounts (`admin|supervisor|student1|student2@awrad.emdatra.org`, `qa-*@awrad.emdatra.org`). If the count is non-zero, stop and ask the owner.
2. Pull `main`, rebuild and migrate (0024–0025). This sets the GoTrue env (min length 8, hook) and recreates `auth`.
3. For the 14 accounts, set the username explicitly (`admin`, `supervisor`, `student1`, `student2`, `qa-sup1`…`qa-stu8`). Set the internal address (`auth.users.email` and `auth.identities.identity_data.email` where that table exists), and the `encrypted_password` bcrypt hashes.
   - The demo hashes are generated by the controller in the session.
   - The QA hashes are the existing ones.
   - The plaintexts stay in `.superpowers/qa-staging/accounts.json` (600). Nothing secret goes into the round or its log.
4. **Measure:**
   - a password grant for `qa-stu1` → 200; a wrong password → 400;
   - 10 wrong → locked (the right password → 400), then a `manage-user` reset as `qa-sup1` → the new password → 200;
   - `manage-user` as `qa-sup1` on a g2 student → 403;
   - the login pages show the username field;
   - `/otp` is no longer used by either app (grep in the served bundle);
   - the `X-Real-Client-IP` GoTrue sees for a network request (if it is a Cloudflare address, flag the pending trusted-proxies item).
5. Give the owner the usernames and passwords for `admin` and `supervisor` in the chat.
