#!/usr/bin/env bash
# Checks that deploy/vps runs any environment from its variables alone (Task 5.1a) — no Docker needed.
#   bash deploy/vps/check-env.sh                          # all checks (CI `check` job)
#   bash deploy/vps/check-env.sh --render <compose> <env>  # print the interpolated file (for a before/after diff)
# The renderer follows Compose interpolation: ${VAR}, ${VAR:-default}, ${VAR-default}, ${VAR:?msg}, ${VAR?msg},
# ${VAR:+alt}, $VAR and $$, with defaults that nest (${A:-/x/${B:-y}}). Values come from the env file only
# (not from this shell), so a result never depends on who runs it. Comments are dropped, as YAML drops them.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
COMPOSE=$DIR/docker-compose.yml

render() {  # render <compose> <env file> → interpolated text on stdout; exit 1 + "VAR: message" on stderr
  python3 -I - "$1" "$2" <<'PY'
import re, sys

def load_env(path):
    env = {}
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]
        env[k.strip()] = v
    return env

NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")

class Missing(Exception):
    pass

def interpolate(s, env):
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c != "$":
            out.append(c); i += 1; continue
        if s.startswith("$$", i):
            out.append("$"); i += 2; continue
        if s.startswith("${", i):
            depth, j = 1, i + 2
            while j < len(s) and depth:
                if s.startswith("${", j):
                    depth += 1; j += 2; continue
                if s[j] == "}":
                    depth -= 1
                j += 1
            if depth:
                raise SystemExit("render: unclosed ${ in %r" % s)
            out.append(expand(s[i + 2:j - 1], env)); i = j; continue
        m = NAME.match(s, i + 1)
        if m:
            out.append(env.get(m.group(0), "")); i = m.end(); continue
        out.append(c); i += 1
    return "".join(out)

def expand(body, env):
    m = NAME.match(body)
    if not m:
        raise SystemExit("render: bad expression ${%s}" % body)
    name, rest = m.group(0), body[m.end():]
    val, is_set = env.get(name), name in env
    nonempty = is_set and val != ""
    if rest == "":
        return val or ""
    for op in (":-", ":?", ":+", "-", "?", "+"):
        if rest.startswith(op):
            arg = rest[len(op):]
            break
    else:
        raise SystemExit("render: bad expression ${%s}" % body)
    strict = op.startswith(":")
    present = nonempty if strict else is_set
    kind = op[-1]
    if kind == "-":
        return val if present else interpolate(arg, env)
    if kind == "+":
        return interpolate(arg, env) if present else ""
    if not present:  # "?"
        raise Missing("%s: %s" % (name, interpolate(arg, env) or "required variable is missing a value"))
    return val

env = load_env(sys.argv[2])
lines = []
for line in open(sys.argv[1], encoding="utf-8").read().splitlines():
    if line.lstrip().startswith("#"):
        continue
    line = re.sub(r"\s+#\s.*$", "", line)
    try:
        lines.append(interpolate(line, env))
    except Missing as e:
        sys.stderr.write("render: %s\n" % e)
        sys.exit(1)
print("\n".join(l for l in lines if l.strip()))
PY
}

if [ "${1:-}" = --render ]; then
  [ $# -eq 3 ] || { echo "usage: $0 --render <compose> <env file>" >&2; exit 2; }
  render "$2" "$3"; exit $?
fi

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
fails=0
ok() { echo "  ✔ $1"; }
ko() { echo "  ✗ $1"; fails=$((fails + 1)); }

# Dummy secrets only: the checks are about names, hosts and paths.
secrets='POSTGRES_PASSWORD=pw-dummy
JWT_SECRET=jwt-dummy
ANON_KEY=anon-dummy
SERVICE_ROLE_KEY=service-dummy
CRON_SECRET='
printf '%s\nSITE=awrad\nADMIN_HOST=awrad.emdatra.org\nAPP_HOST=awrad-app.emdatra.org\nAPI_HOST=awrad-api.emdatra.org\nMAIL_HOST=awrad-mail.emdatra.org\n' \
  "$secrets" > "$T/staging.env"
printf '%s\nSITE=awrad-prod\nADMIN_HOST=awrad.example.org\nAPP_HOST=app.awrad.example.org\nAPI_HOST=api.awrad.example.org\nMAIL_HOST=mail.awrad.example.org\n' \
  "$secrets" > "$T/prod.env"
{ cat "$T/prod.env"; printf 'AWRAD_SECRETS=/srv/custom/secrets\nWEB_ROOT=/srv/custom/web\n'; } > "$T/prod-paths.env"

# assert <label> <env file> <expected SITE> <ADMIN> <APP> <API> <MAIL> <secrets dir> <web root>   (APP "" = no old address)
assert_env() {
  local label=$1 envf=$2
  if ! render "$COMPOSE" "$envf" > "$T/out.yml" 2> "$T/err.txt"; then
    ko "$label: the file does not render ($(cat "$T/err.txt"))"; return
  fi
  local msg
  if msg=$(python3 -I - "$T/out.yml" "${@:3}" <<'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
site, admin, app, api, mail, secrets, web = sys.argv[2:9]
problems = []
def need(fragment, count=1):  # a whole "KEY: value" line, or a mid-line fragment when it starts with "@"
    n = text.count(fragment) if fragment.startswith("@") else len(re.findall(r"(?m)^\s*" + re.escape(fragment) + r"$", text))
    if n != count:
        problems.append("%r ×%d (expected %d)" % (fragment, n, count))
if re.search(r"^name:", text, re.M):
    problems.append("a top-level name: (the project name must come from -p)")
aliases = {}
for m in re.finditer(r"aliases:[ \t]*(\[[^\]]*\]|(?:\n[ \t]+- [^\n]*)+)", text):
    for a in re.split(r",|\n[ \t]+- ", m.group(1).strip("[]")):
        a = a.strip().strip("-").strip()
        if a:
            aliases[a] = aliases.get(a, 0) + 1
want = {site + "-db": 1, site + "-auth": 2, site + "-rest": 2, site + "-functions": 2, site + "-mail": 2, site + "-admin": 1}
if aliases != want:
    problems.append("aliases %s (expected %s)" % (aliases, want))
keys = re.findall(r"^  ([A-Za-z0-9_.-]+):\s*$", text.split("\nvolumes:\n")[0].split("services:\n", 1)[-1], re.M)
if any(k.startswith("awrad") for k in keys):
    problems.append("service names carry a site: %s" % keys)
# APP_HOST is the old student address (spec §7.7): optional; where set, GoTrue still allows it as a redirect target.
for f, n in (("API_EXTERNAL_URL: https://%s" % api, 1), ("GOTRUE_SITE_URL: https://%s" % admin, 1),
             ("GOTRUE_URI_ALLOW_LIST: https://%s%s" % (admin, ",https://" + app if app else ""), 1),
             ("GOTRUE_SMTP_HOST: %s-mail" % site, 1), ("GOTRUE_SMTP_ADMIN_EMAIL: noreply@%s" % admin, 1),
             ("GOTRUE_MAILER_TEMPLATES_MAGIC_LINK: https://%s/auth-templates/magic-link.html" % api, 1),
             ("@%s-db:5432/postgres" % site, 2), ("PGHOST: %s-db" % site, 2),
             ("GOTRUE_RATE_LIMIT_HEADER: X-Real-Client-IP", 1),
             # Username + password sign-in (migration 0025): password floor and the lockout hook.
             ('GOTRUE_PASSWORD_MIN_LENGTH: "8"', 1), ('GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_ENABLED: "true"', 1),
             ("GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_URI: pg-functions://postgres/public/password_verification_attempt", 1),
             ('GOTRUE_SMTP_PORT: "1025"', 1), ('GOTRUE_SMTP_USER: ""', 1), ('GOTRUE_SMTP_PASS: ""', 1),
             ('GOTRUE_RATE_LIMIT_EMAIL_SENT: "60"', 1),
             ("- /opt/sites/%s/import:/import" % site, 1),
             ("SUPABASE_URL: https://%s" % api, 2), ("NEXT_PUBLIC_SUPABASE_URL: https://%s" % api, 2),
             # Task 8: the credentials message links the student web; a build arg and the runtime env, like the above.
             # One site (spec §7.6): that link is the dashboard's host; the student web's admin URL is the same root.
             ("NEXT_PUBLIC_STUDENT_APP_URL: https://%s" % admin, 2),
             ("EXPO_PUBLIC_SUPABASE_URL: https://%s" % api, 1), ("EXPO_PUBLIC_ADMIN_URL: https://%s" % admin, 1),
             ("image: %s-admin:latest" % site, 1), ("image: %s-workspace:latest" % site, 2),
             ("- %s/mail-ui.htpasswd:/run/secrets/mail-ui.htpasswd:ro" % secrets, 1), ("- %s:/out" % web, 1),
             ("awrad.public-url: https://%s" % mail, 1), ("name: deploy_default", 1)):
    need(f, n)
# Ruling FIN-5: the import service is a one-shot on the project network only, in the tools profile, and its output
# carries counts only whatever arguments the ops round passes.
m = re.search(r"(?ms)^  import:\n(.*?)(?=^  [A-Za-z0-9_-]+:\n|^[a-z])", text)
block = m.group(1) if m else ""
for f in ("profiles: [tools]", "networks: [default]", "--counts-only", "PGHOST: %s-db" % site):
    if f not in block:
        problems.append("import service: %r missing" % f)
if "aliases" in block or "web" in block.split("networks:", 1)[-1].split("\n", 1)[0]:
    problems.append("import service joins deploy_default or has aliases")
https = set(re.findall(r"https://([A-Za-z0-9.-]+)", text))
if https != {admin, api, mail} | ({app} if app else set()):
    problems.append("public URLs %s (expected the hosts given)" % sorted(https))
if site != "awrad":
    for bad in (r"emdatra", r"/opt/sites/awrad/", r"/srv/sites/www/awrad-app", r"(?<![\w-])awrad-(auth|rest|functions|mail|admin|db|workspace|app|api)\b"):
        if re.search(bad, text):
            problems.append("staging leftover /%s/" % bad)
try:  # where PyYAML exists (CI runners, most hosts), the rendered file must also be valid YAML
    import yaml
    yaml.safe_load(text)
except ImportError:
    pass
except Exception as e:
    problems.append("not valid YAML: %s" % str(e).splitlines()[0])
print("; ".join(problems))
sys.exit(1 if problems else 0)
PY
  ); then ok "$label"; else ko "$label: $msg"; fi
}

# Easy password (owner, 2026-12-07): a student sets a new password from Settings with no current one, any 8 characters
# or digits. That needs GoTrue to ask for no reauthentication, no required character classes and no leaked-password
# (HIBP) check. password_policy <rendered compose> → the problems, one per line; nothing when the policy holds.
password_policy() {
  python3 -I - "$1" <<'PY'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read()
env = {}
for k, v in re.findall(r"(?m)^\s*-?\s*(GOTRUE_[A-Z0-9_]+)\s*[:=]\s*(.*?)\s*$", text):
    env[k] = v.strip("\"'")
truthy = lambda v: v.lower() in ("1", "t", "true", "yes", "on")
if truthy(env.get("GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION", "")):
    print("GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION is on (a student changes the password without the old one)")
if env.get("GOTRUE_PASSWORD_REQUIRED_CHARACTERS", ""):
    print("GOTRUE_PASSWORD_REQUIRED_CHARACTERS is set (a student may choose any 8 characters or digits)")
for k, v in sorted(env.items()):
    if k.startswith("GOTRUE_PASSWORD_HIBP") and k.endswith("ENABLED") and truthy(v):
        print("%s is on (no leaked-password check: it would refuse a password the student chose)" % k)
PY
}

echo "── deploy/vps: one file, any environment ──"
src=$(grep -v '^[[:space:]]*#' "$COMPOSE" | sed -E 's/[[:space:]]+#[[:space:]].*$//')
leftover=$(printf '%s\n' "$src" | grep -nE 'emdatra|/opt/sites/awrad/|/srv/sites/www/awrad-app|(^|[^A-Za-z0-9_-])awrad-(auth|rest|functions|mail|admin|db|workspace)\b|^name:' || true)
if [ -z "$leftover" ]; then ok "docker-compose.yml names no site, host or path of its own"
else ko "docker-compose.yml still hard-codes: $(printf '%s' "$leftover" | tr '\n' ' ' | cut -c1-300)"; fi
# Review Important #1: the deploy stamps the student web's service worker with the build and refuses an unstamped one.
if grep -q '^node apps/mobile/scripts/stamp-sw.mjs apps/mobile/dist ' "$DIR/web-build.sh" \
  && grep -q "var VERSION = 'unstamped'" "$DIR/web-build.sh"; then ok "web-build.sh stamps the service worker and refuses an unstamped one"
else ko "web-build.sh does not stamp the service worker (apps/mobile/scripts/stamp-sw.mjs) or does not check it"; fi
# Task 8: the build stage takes the student web's address and refuses to build without it (the credentials message).
build_stage=$(sed -n '/^FROM workspace AS build/,/^FROM /p' "$DIR/Dockerfile.admin")
if printf '%s\n' "$build_stage" | grep -qx 'ARG NEXT_PUBLIC_STUDENT_APP_URL' \
  && printf '%s\n' "$build_stage" | grep -q 'test -n "$NEXT_PUBLIC_STUDENT_APP_URL"'; then
  ok "Dockerfile.admin builds with NEXT_PUBLIC_STUDENT_APP_URL and refuses an empty one"
else ko "Dockerfile.admin: the build stage lacks ARG NEXT_PUBLIC_STUDENT_APP_URL or its test -n"; fi
# One site (spec §7.1, §7.7): the export is built for /app by apps/mobile/app.json (experiments.baseUrl) alone —
# web-build.sh overrides no base URL — and web-build.sh refuses an export whose index does not load /app/_expo/static.
base=$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["expo"].get("experiments", {}).get("baseUrl", ""))' \
  "$DIR/../../apps/mobile/app.json" 2>/dev/null || true)
wb=$(grep -v '^[[:space:]]*#' "$DIR/web-build.sh")
if [ "$base" = /app ] && ! printf '%s\n' "$wb" | grep -qiE '(^|[^[:alpha:]])base[-_]?(url|path)' \
  && printf '%s\n' "$wb" | grep -qF "grep -q 'src=\"/app/_expo/static/js/web/entry-'"; then
  ok "the student web is exported for /app (app.json baseUrl; web-build.sh overrides none and checks /app/_expo/static)"
else ko "base path: app.json experiments.baseUrl «$base» (expected /app), or web-build.sh overrides it or lacks the /app/_expo/static check"; fi
# Final fix wave B5: both halves of CI's guard (ci.yml, mobile-web), before the copy and the swap — the index loads
# /app/_expo/static, and no page or bundle names a root /_expo path (the dashboard's).
guards=$(printf '%s\n' "$wb" | grep -nE "grep -q 'src=\"/app/_expo/static/js/web/entry-'|grep -rlE '\"/_expo/static/'" | cut -d: -f1 | tr '\n' ' ')
copy=$(printf '%s\n' "$wb" | grep -n 'cp -a apps/mobile/dist' | cut -d: -f1)
g1='' g2='' g3=''
read -r g1 g2 g3 <<< "$guards" || true
if [ -n "$g2" ] && [ -z "$g3" ] && [ -n "$copy" ] && [ "$g1" -lt "$copy" ] && [ "$g2" -lt "$copy" ]; then
  ok "web-build.sh refuses an export not built for /app, as CI does (both checks), before the copy and the swap"
else ko "web-build.sh: CI's two /app export checks (index loads /app/_expo/static; no root /_expo path) are not both before the copy (lines: ${guards:-none}; copy ${copy:-none})"; fi
# Final fix wave B5: web-build.sh keeps the release it built and the one live before it (readlink current before the
# swap), not «the two newest by name»: after a round that rolled current back (README «الموقع الواحد» step 7, web_back),
# the newest but one is the release that round abandoned, and pruning by name deleted the one current points to — the
# next round's prev, gone before its own rollback could need it. Runs the block between the @release markers, as
# web-build.sh does (sh -eu), on a scratch $OUT: a first build, a second, current rolled back, a third, a fourth.
release=$(awk '/^# @release begin/ {f=1; next} /^# @release end/ {f=0} f' "$DIR/web-build.sh")
W=$T/web-build
mkdir -p "$W/apps/mobile/dist"
printf '<html lang="ar"></html>\n' > "$W/apps/mobile/dist/index.html"
wb_release() { (cd "$W" && OUT="$W/out" id="$1" sh -euc "$release") > "$T/wb.txt" 2>&1; }
wb_state() { printf '%s |%s' "$(readlink "$W/out/current")" "$(find "$W/out/releases" -mindepth 1 -maxdepth 1 -printf ' %f' | tr ' ' '\n' | sort | tr '\n' ' ')"; }
r1=20261201000001 r2=20261202000002 r3=20261203000003 r4=20261204000004
want1="releases/$r1 | $r1 " want3="releases/$r3 | $r1 $r3 " want4="releases/$r4 | $r3 $r4 "
if [ -z "$release" ]; then ko "web-build.sh has no @release begin/end block"
elif wb_release $r1 && got1=$(wb_state) && wb_release $r2 && ln -sfn "releases/$r1" "$W/out/current" \
  && mkdir "$W/out/releases/$r2.tmp" && wb_release $r3 && got3=$(wb_state) && wb_release $r4 && got4=$(wb_state) \
  && [ "$got1" = "$want1" ] && [ "$got3" = "$want3" ] && [ "$got4" = "$want4" ]; then
  ok "web-build.sh keeps the new release and the one live before it, after a rolled-back round too (never current)"
else ko "web-build.sh releases: first «${got1:-}» (want «$want1»); after a rollback to $r1 «${got3:-}» (want «$want3»); next «${got4:-}» (want «$want4») $(tail -1 "$T/wb.txt")"; fi
# Review r1 I1: this template and an /app export go live together or not at all. The README's port instructions for
# the ops task (mahfazapay) carry the two guards: no Caddy change unless current/ is an /app export, and a rollback of
# current/ to the release before the build when the task stops before Caddy reloads.
one=$(awk '/^### الموقع الواحد/ {f=1; next} f && /^##/ {exit} f' "$DIR/README.md")
if printf '%s\n' "$one" | grep -qF "grep -q 'src=\"/app/_expo/static/js/web/entry-' \"\$WWW_APP/current/index.html\"" \
  && printf '%s\n' "$one" | grep -qF 'prev=$(readlink "$WWW_APP/current")'; then
  ok "README «الموقع الواحد»: the ops task changes Caddy only over an /app export and rolls current/ back with it"
else ko "README «الموقع الواحد» lacks the /app export guard before render_caddy or the current/ rollback (prev=\$(readlink …))"; fi
for s in seed-demo.sh web-build.sh migrate.sh; do
  hit=$(grep -v '^[[:space:]]*#' "$DIR/$s" | grep -nE 'emdatra|-p awrad|awrad_default|awrad-(auth|db)\b' || true)
  if [ -z "$hit" ]; then ok "$s names no site or host of its own"
  else ko "$s still hard-codes: $(printf '%s' "$hit" | tr '\n' ' ' | cut -c1-200)"; fi
done

# awrad.caddy.tmpl: the ops task fills __SITE__ (renderer entry "__SITE__": (SITE, 7)); no site name of its own.
TMPL=$DIR/awrad.caddy.tmpl
SITE_TOKENS=7
tleft=$(grep -nv '^[[:space:]]*#' "$TMPL" | grep -i 'awrad' || true)
if [ -z "$tleft" ]; then ok "awrad.caddy.tmpl names no site outside comments"
else ko "awrad.caddy.tmpl still hard-codes: $(printf '%s' "$tleft" | tr '\n' ' ' | cut -c1-300)"; fi
tn=$( (grep -o '__SITE__' "$TMPL" || true) | wc -l | tr -d ' ')
tc=$(grep '^[[:space:]]*#' "$TMPL" | grep -c '__[A-Z_]*__' || true)
if [ "$tn" = "$SITE_TOKENS" ] && [ "$tc" = 0 ]; then ok "awrad.caddy.tmpl: __SITE__ ×$tn, none in a comment"
else ko "awrad.caddy.tmpl: __SITE__ ×$tn (expected $SITE_TOKENS), placeholders in comments: $tc"; fi

# Final review ops I1 / Ruling FIN-3: GoTrue keys its per-client limits (/token) on the header compose names, and
# the API block sets it from {client_ip} (header_up replaces any value a client sent). Ops M2: framing, sniffing and
# referrer headers on the dashboard's host, which serves the student web too (defaults with ?, so the dashboard's own
# headers win); none on the API or the mailbox, which serve JSON and Mailpit's own UI.
if msg=$(python3 -I - "$TMPL" "$COMPOSE" "$DIR/legacy-sw.js" <<'PY'
import re, sys
tmpl = open(sys.argv[1], encoding="utf-8").read()
compose = open(sys.argv[2], encoding="utf-8").read()
problems = []
header = re.search(r"GOTRUE_RATE_LIMIT_HEADER:\s*(\S+)", compose)
if not header:
    problems.append("compose sets no GOTRUE_RATE_LIMIT_HEADER")
else:
    want = "reverse_proxy __SITE__-auth:9999 {\n\t\t\theader_up %s {client_ip}\n\t\t}" % header.group(1)
    if want not in tmpl:
        problems.append("the API block does not send %s {client_ip} to __SITE__-auth" % header.group(1))
blocks = dict(re.findall(r"(?ms)^(__[A-Z]+__) \{\n(.*?)^\}", tmpl))
# Final review I2: GoTrue's email flows answer 404 at the edge (no client uses them; they would tell a known username
# from an unknown one, and /verify is a way in the per-account lock never sees). Inside handle_path the /auth/v1
# prefix is gone, so the matcher names GoTrue's own paths; the password grant and the session endpoints pass.
auth = re.search(r"(?ms)^\thandle_path /auth/v1/\* \{\n(.*?)^\t\}", blocks.get("__API__", ""))
closed = {"otp", "magiclink", "verify", "resend", "recover", "signup"}
kept = {"token", "user", "logout", "admin", "settings", "health"}
if not auth:
    problems.append("__API__ has no handle_path /auth/v1/* block")
else:
    body = auth.group(1)
    matcher = re.search(r"^\t\t@([A-Za-z0-9_]+) path (.+)$", body, re.M)
    if not matcher:
        problems.append("the /auth/v1 block has no path matcher for GoTrue's email flows")
    else:
        name, paths = matcher.group(1), matcher.group(2).split()
        listed = {p.strip("/").rstrip("*").rstrip("/") for p in paths}
        if not all(re.fullmatch(r"/[a-z]+\*?", p) for p in paths):
            problems.append("the email-flow matcher has a path that is not /<name> or /<name>*: %s" % paths)
        if listed - closed or closed - listed:
            problems.append("the email-flow matcher closes %s (expected %s)" % (sorted(listed), sorted(closed)))
        if listed & kept:
            problems.append("the email-flow matcher closes %s, which sign-in needs" % sorted(listed & kept))
        respond = body.find("\t\trespond @%s 404\n" % name)
        proxy = body.find("\t\treverse_proxy ")
        if respond < 0:
            problems.append("the /auth/v1 block does not answer @%s with 404" % name)
        elif proxy < 0 or respond > proxy:
            problems.append("the /auth/v1 block answers @%s after reverse_proxy" % name)
def sub(body, opener):  # the body of the first block one tab deep that opens with `<opener> {`, or None
    m = re.search(r"(?ms)^\t" + re.escape(opener) + r" \{\n(.*?)^\t\}$", body)
    return m.group(1) if m else None
def lines_of(body):
    return [l.strip() for l in (body or "").splitlines()]
def site_level(body):  # the directives of a site block outside its sub-blocks
    out, depth = [], 0
    for line in body.splitlines():
        if depth == 0:
            out.append(line.strip())
        depth += line.count("{") - line.count("}")
    return out
security = ['?X-Frame-Options "DENY"', '?X-Content-Type-Options "nosniff"', '?Referrer-Policy "strict-origin-when-cross-origin"']
html = "match header Content-Type text/html*"
# One site (spec §7.1, §7.7): the dashboard's host serves everyone. Its site-level headers (noindex, no Server, the
# security headers of ops M2: no framing, no sniffing, no full-URL referrers) cover the dashboard and the student web.
admin = blocks.get("__ADMIN__", "")
top = sub(admin, "header") or ""
for line in ['X-Robots-Tag "noindex, nofollow"', "-Server", "?Content-Security-Policy \"frame-ancestors 'none'\""] + security:
    if line not in lines_of(top):
        problems.append("__ADMIN__'s site-level header lacks %s" % line)
# /app is the student web (the Expo export, built with the /app base path; its files sit unprefixed in the web root),
# exactly as apps/mobile/e2e/student-web.mjs serves it in the tests: a bare /app is 308 to /app/ with the query kept
# (the worker's scope is /app/); /app/* is the export with the prefix stripped; a past day or week is its exported
# placeholder page (QA-15); then the file, the file + .html, the directory's index.html, and the SPA's /index.html.
# Matched case-sensitively (path_regexp, not Caddy's case-insensitive path/handle_path): /APP/… is not the student web
# for Next's proxy matcher either, so it goes to Next, which guards it like any dashboard path.
lv = site_level(admin)
for want in ("@app_bare path_regexp ^/app$", "redir @app_bare /app/{?query} 308", "@app path_regexp ^/app/"):
    if want not in lv:
        problems.append("__ADMIN__ lacks %r at the site level" % want)
for l in lv:
    if l.startswith("@") and "/app" in l and not re.match(r"@\w+ path_regexp \^/app", l):
        problems.append("__ADMIN__ matches /app other than case-sensitively: %r" % l)
if re.search(r"(?m)^\s*(handle_path|handle /app|route /app)", admin) or "(?i)" in admin:
    problems.append("__ADMIN__ routes /app with a case-insensitive matcher (handle_path, handle /app or (?i))")
app = sub(admin, "handle @app")
if app is None:
    problems.append("__ADMIN__ has no `handle @app` block for the student web")
else:
    # Caddy runs rewrite before uri, so the log rewrite matches and targets the prefixed path; the strip follows.
    for want in ("uri strip_prefix /app", "root * /srv/www/__SITE__-app/current",
                 "@log path_regexp ^/app/log/(daily|weekly)/[^/]+$", 'rewrite @log "/app/log/[period]/[date].html"',
                 "try_files {path} {path}.html {path}/index.html /index.html", "file_server",
                 # PWA brief §A.3/§A.6: the student web's HTML and its worker are revalidated on every load (a deploy is
                 # seen at the next load; the worker's network-first navigations never get a stale page). QA-01: HTML
                 # is no-transform (Cloudflare injects no analytics beacon); the static export sets no value of its own.
                 html, 'Cache-Control "no-cache, no-transform"', "@sw path /app/sw.js", 'header @sw Cache-Control "no-cache"'):
        if want not in lines_of(app):
            problems.append("__ADMIN__ handle @app lacks %r" % want)
dash = sub(admin, "handle")
if dash is None or "reverse_proxy __SITE__-admin:3000" not in lines_of(dash):
    problems.append("__ADMIN__ has no catch-all `handle` proxying to __SITE__-admin:3000")
elif html not in lines_of(dash) or 'Cache-Control "^(.+)$" "$1, no-transform"' not in lines_of(dash):
    problems.append("__ADMIN__'s dashboard HTML lacks an appended Cache-Control no-transform")
if admin.count("reverse_proxy ") != 1:
    problems.append("__ADMIN__ has %d reverse_proxy lines (expected the dashboard's one)" % admin.count("reverse_proxy "))
# The worker's scope is /app/ from its own path: no Service-Worker-Allowed. The one manifest and its icons are Next's
# (spec §7.5): Caddy routes neither to /app.
for bad in ("Service-Worker-Allowed", "manifest.webmanifest", "/icons"):
    if bad in admin:
        problems.append("__ADMIN__ names %s (the manifest and icons are Next's; the worker needs no header)" % bad)
for name in ("__API__", "__MAIL__", "__APP__"):
    if "X-Frame-Options" in blocks.get(name, "") or "Content-Security-Policy" in blocks.get(name, ""):
        problems.append("%s must not set framing headers" % name)
    if "no-transform" in blocks.get(name, ""):
        problems.append("%s must not touch Cache-Control no-transform" % name)
# The old student address (spec §7.5, §7.7), rendered only where APP_HOST is set: 301 to the one site's /app with the
# path and query, except /sw.js, which is the self-erasing worker of deploy/vps/legacy-sw.js, byte for byte (Task 6's
# e2e serves that file for the old host). It serves nothing else and carries no noindex (it has no page).
old = blocks.get("__APP__", "")
redirect = sub(old, "handle")
if redirect is None or lines_of(redirect) != ["redir https://__ADMIN_HOST__/app{uri} 301"]:
    problems.append("__APP__ (old address) lacks a catch-all handle with only `redir https://__ADMIN_HOST__/app{uri} 301`")
for want in ("__TLS__", "header -Server"):
    if want not in lines_of(old):
        problems.append("__APP__ (old address) lacks %r" % want)
for bad in ("root ", "file_server", "reverse_proxy", "try_files", "X-Robots-Tag"):
    if bad in old:
        problems.append("__APP__ (old address) has %r: it only redirects and retires its worker" % bad)
sw = sub(old, "handle /sw.js")
if sw is None:
    problems.append("__APP__ (old address) has no `handle /sw.js` block")
else:
    for want in ('header Content-Type "text/javascript"', 'header Cache-Control "no-cache"'):
        if want not in lines_of(sw):
            problems.append("__APP__ /sw.js lacks %r" % want)
    m = re.search(r"(?ms)^(\t+)respond <<JS\n(.*?)^(\t+)JS 200$", sw)
    if not m:
        problems.append("__APP__ /sw.js does not `respond <<JS … JS 200` (a heredoc)")
    else:
        pad, body = m.group(3), m.group(2).split("\n")[:-1]
        if any(l and not l.startswith(pad) for l in body):
            problems.append("__APP__ /sw.js: a heredoc line is indented less than its closing JS")
        # What Caddy serves (measured, v2.11.9): the lines without the closing JS's indentation, joined by newlines —
        # the newline before the closing JS is not part of it, so an empty last line gives the file's final newline.
        inline = "\n".join(l[len(pad):] for l in body)
        try:
            legacy_sw = open(sys.argv[3], encoding="utf-8").read()
        except OSError:
            legacy_sw = None
        if legacy_sw is None:
            problems.append("deploy/vps/legacy-sw.js is missing")
        elif inline != legacy_sw:
            problems.append("__APP__ /sw.js differs from deploy/vps/legacy-sw.js (copy the file into the heredoc, "
                            "each line indented by the closing JS's tabs, then one empty line)")
        else:
            # What the worker does (spec §7.5): every cache deleted, its windows claimed, itself unregistered, they reloaded.
            steps = ("caches.keys()", "caches.delete(key)", "self.clients.claim()", "self.registration.unregister()",
                     "self.clients.matchAll({ type: 'window' })", "client.navigate(client.url)")
            for want in ("self.skipWaiting()",) + steps:
                if want not in legacy_sw:
                    problems.append("legacy-sw.js lacks %s" % want)
            # In that order (review r1 M4): it claims the windows it does not control yet before it unregisters, so
            # matchAll finds them and navigate() (which rejects for a window the worker does not control) reloads them.
            at = [legacy_sw.find(w) for w in steps]
            if -1 not in at and at != sorted(at):
                problems.append("legacy-sw.js: the steps are not in the order %s" % " → ".join(steps))
            # Caddy expands {placeholders} (and {$ENV} at parse time) inside a respond body and drops the \ of \{ or \}:
            # every { of the script is followed by a space, a newline or }, and no brace is escaped. A line that is
            # just JS would end the heredoc early, and a body that starts with / @ or * is read as a matcher (measured:
            # caddy adapt v2.11.9 refuses `respond <<JS` whose first line is a // comment).
            if re.search(r"\{[^\s}]", legacy_sw) or re.search(r"\\[{}]", legacy_sw) or "JS" in legacy_sw.split("\n") \
                    or re.search(r"__[A-Z_]+__", legacy_sw) or not legacy_sw.isascii() or legacy_sw[:1] in "/@*":
                problems.append("legacy-sw.js has a {placeholder}-like token, an escaped brace, a bare JS line, a "
                                "__TOKEN__, a non-ASCII character or a first / @ * (Caddy would change what it serves)")
# The renderer (mahfazapay render_caddy) keeps the lines between the two markers when APP_HOST is set and drops them,
# markers and all, when it is empty (README «ما يغيّره المتحكّم»). legacy() is that rule; the counts below are the ones
# the renderer checks, in both cases.
BEGIN, END = "# @legacy-app-host begin", "# @legacy-app-host end"
def legacy(text, keep):
    lines = text.split("\n")
    b = [i for i, l in enumerate(lines) if l.startswith(BEGIN)]
    e = [i for i, l in enumerate(lines) if l.startswith(END)]
    if len(b) != 1 or len(e) != 1 or b[0] > e[0]:
        return None
    return "\n".join(lines[:b[0]] + (lines[b[0] + 1:e[0]] if keep else []) + lines[e[0] + 1:])
kept, dropped = legacy(tmpl, True), legacy(tmpl, False)
if kept is None:
    problems.append("the template lacks exactly one %r line before one %r line" % (BEGIN, END))
else:
    section = tmpl.split(BEGIN, 1)[1].split(END, 1)[0]
    if re.findall(r"(?m)^(\S[^\n]*) \{$", section) != ["__APP__"]:
        problems.append("the legacy section holds %s (expected the __APP__ block alone)" % re.findall(r"(?m)^(\S[^\n]*) \{$", section))
    for k in ("__APP__", "__ADMIN_HOST__"):
        if dropped.count(k):
            problems.append("%s appears outside the legacy section" % k)
    # The block's explanation goes with it (review r1 nit): a file rendered without APP_HOST says nothing of it.
    for k in ("APP_HOST", "legacy-sw.js"):
        if k in dropped:
            problems.append("APP_HOST empty: the rendered file still mentions %s (its comment belongs between the markers)" % k)
    for label, text, want in (("APP_HOST set", kept, {"blocks": ["__ADMIN__", "__API__", "__APP__", "__MAIL__"],
                                                      "__TLS__": 4, "__APP__": 1, "__ADMIN_HOST__": 1}),
                              ("APP_HOST empty", dropped, {"blocks": ["__ADMIN__", "__API__", "__MAIL__"],
                                                          "__TLS__": 3, "__APP__": 0, "__ADMIN_HOST__": 0})):
        got = {"blocks": sorted(re.findall(r"(?m)^(__[A-Z]+__) \{$", text))}
        for k in ("__TLS__", "__APP__", "__ADMIN_HOST__"):
            got[k] = text.count(k)
        common = {"__SITE__": 7, "__ADMIN__": 1, "__API__": 1, "__MAIL__": 1, "__MAIL_BASICAUTH__": 1,
                  'X-Robots-Tag "noindex': 3, "reverse_proxy __SITE__-": 5}
        for k in common:
            got[k] = text.count(k)
        want = dict(want, **common)
        if got != want:
            problems.append("%s: %s (expected %s)" % (label, {k: v for k, v in got.items() if want[k] != v},
                                                      {k: v for k, v in want.items() if got[k] != v}))
        depth = 0
        for line in text.splitlines():
            if not line.lstrip().startswith("#"):
                depth += line.count("{") - line.count("}")
                if depth < 0:
                    break
        if depth:
            problems.append("%s: braces do not balance" % label)
if sorted(blocks) != ["__ADMIN__", "__API__", "__APP__", "__MAIL__"]:
    problems.append("blocks %s (expected the four)" % sorted(blocks))
print("; ".join(problems))
sys.exit(1 if problems else 0)
PY
); then ok "awrad.caddy.tmpl: client IP to GoTrue's rate limit, email flows closed (404), one site (/app the student web, case-sensitive, its headers; the rest Next), the old address 301 + its self-erasing worker (= legacy-sw.js) only where APP_HOST is set"
else ko "awrad.caddy.tmpl: $msg"; fi

assert_env "staging (SITE=awrad, *.emdatra.org)" "$T/staging.env" \
  awrad awrad.emdatra.org awrad-app.emdatra.org awrad-api.emdatra.org awrad-mail.emdatra.org \
  /opt/sites/awrad/secrets /srv/sites/www/awrad-app
assert_env "production sample (SITE=awrad-prod, *.example.org)" "$T/prod.env" \
  awrad-prod awrad.example.org app.awrad.example.org api.awrad.example.org mail.awrad.example.org \
  /opt/sites/awrad-prod/secrets /srv/sites/www/awrad-prod-app
assert_env "explicit AWRAD_SECRETS and WEB_ROOT win over the defaults" "$T/prod-paths.env" \
  awrad-prod awrad.example.org app.awrad.example.org api.awrad.example.org mail.awrad.example.org \
  /srv/custom/secrets /srv/custom/web
# One site (spec §7.7): a new environment has no old student address; APP_HOST empty or absent renders all the same.
sed 's/^APP_HOST=.*/APP_HOST=/' "$T/prod.env" > "$T/no-app.env"
grep -v '^APP_HOST=' "$T/prod.env" > "$T/no-app-key.env"
for f in no-app no-app-key; do
  assert_env "production without the old student address ($f: APP_HOST $( [ $f = no-app ] && echo empty || echo absent))" \
    "$T/$f.env" awrad-prod awrad.example.org "" api.awrad.example.org mail.awrad.example.org \
    /opt/sites/awrad-prod/secrets /srv/sites/www/awrad-prod-app
done

# Easy password: the rendered auth env keeps GoTrue's password policy open (above); and the check itself trips on
# each setting it forbids, so a later edit cannot silence it.
if render "$COMPOSE" "$T/prod.env" > "$T/policy.yml" 2> "$T/err.txt"; then
  policy=$(password_policy "$T/policy.yml")
  if [ -z "$policy" ]; then ok "GoTrue: no reauthentication, no required characters, no leaked-password check (student password change)"
  else ko "GoTrue password policy: $(printf '%s' "$policy" | tr '\n' ';')"; fi
  for bad in 'GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_REAUTHENTICATION: "true"' \
             'GOTRUE_PASSWORD_REQUIRED_CHARACTERS: "abcdefghijklmnopqrstuvwxyz:0123456789"' \
             'GOTRUE_PASSWORD_HIBP_ENABLED: "true"'; do
    awk -v bad="$bad" '{ print } /^      GOTRUE_PASSWORD_MIN_LENGTH: "8"$/ { print "      " bad }' "$T/policy.yml" > "$T/policy-bad.yml"
    if [ -n "$(password_policy "$T/policy-bad.yml")" ]; then ok "the password-policy check refuses «${bad%%:*}»"
    else ko "the password-policy check lets «$bad» through"; fi
  done
else ko "the password-policy sample does not render ($(cat "$T/err.txt"))"; fi

# Ruling FIN-4: production mail comes from .env (an SMTP provider); without these keys staging keeps Mailpit.
{ cat "$T/prod.env"; printf 'SMTP_HOST=smtp.example.org\nSMTP_PORT=587\nSMTP_USER=apikey\nSMTP_PASS=smtp-dummy\nSMTP_SENDER=no-reply@example.org\nRATE_LIMIT_EMAIL_SENT=400\n'; } > "$T/smtp.env"
if render "$COMPOSE" "$T/smtp.env" > "$T/smtp.yml" 2> "$T/err.txt"; then
  miss=""
  for line in 'GOTRUE_SMTP_HOST: smtp.example.org' 'GOTRUE_SMTP_PORT: "587"' 'GOTRUE_SMTP_USER: "apikey"' \
              'GOTRUE_SMTP_PASS: "smtp-dummy"' 'GOTRUE_SMTP_ADMIN_EMAIL: no-reply@example.org' \
              'GOTRUE_RATE_LIMIT_EMAIL_SENT: "400"'; do
    grep -qxF "      $line" "$T/smtp.yml" || miss="$miss «$line»"
  done
  if [ -z "$miss" ] && ! grep -q 'GOTRUE_SMTP_HOST: awrad-prod-mail' "$T/smtp.yml"; then
    ok "SMTP_* and RATE_LIMIT_EMAIL_SENT from .env replace the Mailpit defaults"
  else ko "SMTP from .env:$miss"; fi
else ko "the SMTP sample does not render ($(cat "$T/err.txt"))"; fi

for v in SITE ADMIN_HOST API_HOST MAIL_HOST; do
  grep -v "^$v=" "$T/prod.env" > "$T/missing.env"
  if render "$COMPOSE" "$T/missing.env" > /dev/null 2> "$T/err.txt"; then
    ko "without $v the file still renders (it has no default)"
  elif grep -q "$v" "$T/err.txt"; then
    ok "without $v: fails and names it ($(head -1 "$T/err.txt"))"
  else
    ko "without $v: fails without naming it ($(head -1 "$T/err.txt"))"
  fi
done

# seed-demo.sh reads the same hosts (review r1 M1): the old student address is optional there too, and reaches compose
# only when it has a value. Run up to its first Docker call, with a stub docker on PATH that records the APP_HOST it
# was given (no Docker, nothing written) and the samples' dummy values.
mkdir -p "$T/bin"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "${APP_HOST-<unset>}" > "$SEED_PROBE"\n' > "$T/bin/docker"
chmod +x "$T/bin/docker"
seed() {  # seed <env file> → its output; $T/probe holds APP_HOST as docker saw it (absent: docker never ran)
  rm -f "$T/probe"
  env -u SITE -u ADMIN_HOST -u APP_HOST -u API_HOST -u MAIL_HOST PATH="$T/bin:$PATH" SEED_PROBE="$T/probe" \
    AWRAD_ENV_FILE="$1" bash "$DIR/seed-demo.sh" 2>&1 || true
}
probe() { cat "$T/probe" 2>/dev/null || echo '<docker not run>'; }
for c in "prod.env app.awrad.example.org" "no-app.env <unset>" "no-app-key.env <unset>"; do
  f=${c%% *} want=${c#* }
  out=$(seed "$T/$f")
  if printf '%s' "$out" | grep -q 'is not running' && [ "$(probe)" = "$want" ]; then
    ok "seed-demo.sh with $f: past the host checks, APP_HOST to compose $want"
  else ko "seed-demo.sh with $f: APP_HOST to compose «$(probe)» (expected $want): $(printf '%s' "$out" | tail -1)"; fi
done
grep -v '^MAIL_HOST=' "$T/no-app-key.env" > "$T/seed-nomail.env"
out=$(seed "$T/seed-nomail.env")
if printf '%s' "$out" | grep -q 'MAIL_HOST' && [ "$(probe)" = '<docker not run>' ]; then
  ok "seed-demo.sh without MAIL_HOST: stops before Docker and names it"
else ko "seed-demo.sh without MAIL_HOST: $(printf '%s' "$out" | tail -1) (docker: $(probe))"; fi

echo
if [ "$fails" -eq 0 ]; then echo "check-env: all checks passed"; else echo "check-env: $fails failed"; exit 1; fi
