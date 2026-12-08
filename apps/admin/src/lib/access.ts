// GUARD-1: who may open which route of the dashboard. Pure so it is unit-tested and shared by proxy.ts.
// RLS remains the security boundary; this only keeps people out of screens that would be empty for them.
// One site (spec §7.3): the role decides where each person lands — staff on the dashboard, students in the student
// app under /app (Caddy serves it; the proxy never sees it, but the sign-in action asks about a `next` there).

export type Role = 'student' | 'supervisor' | 'admin';

export interface AccessProfile {
  role: Role;
  isActive: boolean;
  /** Records their own awrad (`profiles.is_tracked`): staff may then use the student app too. */
  isTracked: boolean;
}

export type Access = { kind: 'allow' } | { kind: 'redirect'; to: string };

export interface AccessInput {
  pathname: string;
  /** The query string including its leading `?` (or empty); kept in `next` when sending to login. */
  search?: string;
  signedIn: boolean;
  /** The signed-in user's profile row; null when signed out or when the row is missing. */
  profile: AccessProfile | null;
}

export const LOGIN_PATH = '/login';
export const UNAUTHORIZED_PATH = '/unauthorized';
/** The student app's base path on the one site (apps/mobile app.json `experiments.baseUrl`). */
export const STUDENT_APP_PATH = '/app';
/** Where a student lands: the student app's «اليوم». */
export const STUDENT_HOME = '/app/today';
/** The sign-in page (username + password); signed-in staff never see it. */
const AUTH_PATHS = [LOGIN_PATH];
/** Public pages anyone may open, signed in or not, whatever the role: the privacy policy (F-80) the mobile app links to. */
const PUBLIC_PATHS = ['/privacy'];
/** Route handlers that check the caller themselves (401/403 JSON); any other /api path is guarded like a page. */
const SELF_GUARDED_ROUTES = ['/api/export'];
/** Sections a supervisor may not manage (spec §5): habits and system settings. Everything else, «حسابي» (/account)
 * included, is open to every active staff member. */
const ADMIN_ONLY_SECTIONS = ['/habits', '/settings'];

/** `/habits` matches `/habits` and `/habits/…`, not `/habitsx`. */
function inSection(pathname: string, section: string): boolean {
  return pathname === section || pathname.startsWith(`${section}/`);
}

/** A page of the student app (`/app`, `/app/…`; not `/apps`): another app on this site, which Next never serves. */
export function inStudentApp(pathname: string): boolean {
  return inSection(pathname, STUDENT_APP_PATH);
}

const allow: Access = { kind: 'allow' };
const redirect = (to: string): Access => ({ kind: 'redirect', to });

export function isStaff(profile: AccessProfile | null): profile is AccessProfile {
  return profile !== null && profile.isActive && profile.role !== 'student';
}

export function resolveAccess({ pathname, search = '', signedIn, profile }: AccessInput): Access {
  // These route handlers check the caller themselves and answer with a JSON status (EXP-1: 401/403), which
  // a download or a fetch can read; a redirect to an HTML page would arrive as a file of HTML instead.
  if (SELF_GUARDED_ROUTES.includes(pathname)) return allow;
  if (PUBLIC_PATHS.includes(pathname)) return allow;

  const onAuthPage = AUTH_PATHS.some((path) => inSection(pathname, path));
  const toStudentApp = inStudentApp(pathname);

  if (!signedIn) {
    return onAuthPage ? allow : redirect(`${LOGIN_PATH}?next=${encodeURIComponent(pathname + search)}`);
  }

  // No cross redirect unless the role is known (spec §7.3, the no-loop rule): a missing or unreadable profile, or an
  // inactive account, is shown in place on /unauthorized, whichever side it was headed for.
  if (profile === null || !profile.isActive) {
    return pathname === UNAUTHORIZED_PATH ? allow : redirect(UNAUTHORIZED_PATH);
  }

  // A student's place is the student app: any dashboard page (the login and refusal pages too) sends them there.
  if (profile.role === 'student') return toStudentApp ? allow : redirect(STUDENT_HOME);

  // Staff use the student app only when they record their own awrad; otherwise its pages send them to the overview.
  if (toStudentApp) return profile.isTracked ? allow : redirect('/');

  if (onAuthPage || pathname === UNAUTHORIZED_PATH) return redirect('/');

  if (profile.role === 'supervisor' && ADMIN_ONLY_SECTIONS.some((section) => inSection(pathname, section))) {
    return redirect('/');
  }

  return allow;
}

const PROBE_ORIGIN = 'http://awrad.invalid';

/**
 * Where to go after signing in: a same-origin path from `?next=` — a dashboard page or one of the student app under
 * /app (resolveAccess then decides whether the role may land there) — else the overview.
 * The value is resolved the way the browser will resolve it (the URL parser drops tabs and newlines
 * and treats `\` as `/`), and only a result on our own origin is kept, so `//evil`, `/\evil` and
 * `/<tab>/evil` cannot become open redirects. The sign-in pages themselves are not a destination.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/')) return '/';
  let url: URL;
  try {
    url = new URL(next, PROBE_ORIGIN);
  } catch {
    return '/';
  }
  // A path that normalises to `//host` (e.g. `/a\..\..\/host`) would be protocol-relative once redirected.
  if (url.origin !== PROBE_ORIGIN || url.pathname.startsWith('//')) return '/';
  if (AUTH_PATHS.some((path) => inSection(url.pathname, path))) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}
