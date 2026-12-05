"""Create and delete temporary Black Belt Prep test logins (example.com, nothing emailed).
Credentials are written only to /path/to/secrets/bbprep-temp-users.json. Never printed.
Demotes a temp owner before delete: the staff guard refuses to delete owners.
"""
import json, os, secrets, string, subprocess, sys, urllib.request

CRED = '/path/to/secrets/bbprep-temp-users.json'
PASS_FILE = '/path/to/secrets/supabase-db.txt'
WHO = {
    'bp_owner': dict(email='bp-temp-owner@example.com', role='owner', school=None, display='Temp BP Owner'),
    'bp_head_inv': dict(email='bp-temp-head-inv@example.com', role='head_instructor', school='Inverness', display='Temp BP Inverness Head'),
    'bp_head_hoo': dict(email='bp-temp-head-hoo@example.com', role='head_instructor', school='Hoover', display='Temp BP Hoover Head'),
    'bp_admin': dict(email='bp-temp-admin@example.com', role='administrator', school=None, display='Temp BP Admin'),
    'bp_head_none': dict(email='bp-temp-head-none@example.com', role='head_instructor', school=None, display='Temp BP Unassigned Head'),
}
TEST_PREFIX = 'BP Test '

_IP = []

def _pooler_ip():
    if _IP:
        return _IP[0]
    import time
    for attempt in range(5):
        try:
            ip = _pooler_ip_once()
            _IP.append(ip)
            return ip
        except Exception:
            if attempt == 4:
                raise
            time.sleep(2 + attempt * 2)

def _pooler_ip_once():
    url = 'https://cloudflare-dns.com/dns-query?name=aws-0-us-east-1.pooler.supabase.com&type=A'
    req = urllib.request.Request(url, headers={'accept': 'application/dns-json'})
    data = json.loads(urllib.request.urlopen(req, timeout=15).read())
    ips = [a['data'] for a in data.get('Answer', []) if a.get('type') == 1]
    if not ips:
        raise RuntimeError('could not resolve pooler over DoH')
    return ips[0]

def _psql_env():
    pw = open(PASS_FILE).read().strip()
    env = os.environ.copy()
    env.update({
        'PGPASSWORD': pw,
        'PGCONNECT_TIMEOUT': '30',
        'PGSSLMODE': 'require',
        'PGAPPNAME': 'wcd-bbprep-tests',
    })
    return env

def _conninfo():
    return (
        'host=aws-0-us-east-1.pooler.supabase.com hostaddr=%s port=5432 '
        'user=postgres.YOUR_PROJECT_REF dbname=postgres sslmode=require' % _pooler_ip()
    )

def psql(sql, *args):
    p = subprocess.run(
        ['psql', _conninfo(), '-X', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', sql, *args],
        capture_output=True, text=True, env=_psql_env())
    if p.returncode:
        err = p.stderr or p.stdout or 'psql failed'
        err = err.replace(open(PASS_FILE).read().strip(), '***')
        raise RuntimeError(err[-800:])
    return p.stdout.strip()

def psql_file(path):
    p = subprocess.run(
        ['psql', _conninfo(), '-X', '-v', 'ON_ERROR_STOP=1', '-f', path],
        capture_output=True, text=True, env=_psql_env())
    if p.returncode:
        err = p.stderr or p.stdout or 'psql failed'
        err = err.replace(open(PASS_FILE).read().strip(), '***')
        raise RuntimeError(err[-2000:])
    return p.stdout

def _password():
    alphabet = string.ascii_letters + string.digits
    return 'Th1!' + ''.join(secrets.choice(alphabet) for _ in range(21))

def _save(entries):
    existing = {}
    if os.path.exists(CRED):
        existing = json.load(open(CRED))
    existing.update(entries)
    fd = os.open(CRED, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.write(fd, json.dumps(existing).encode())
    os.close(fd)

def creds(who):
    return json.load(open(CRED))[who]

def _create_one(email, password, role, school, display):
    psql("""
    update public.profiles set role = 'disabled' where lower(email) = lower($e$%s$e$) and role = 'owner';
    delete from public.user_invites where email = lower($e$%s$e$);
    delete from auth.identities where user_id in (select id from auth.users where lower(email) = lower($e$%s$e$));
    delete from auth.users where lower(email) = lower($e$%s$e$);
    """ % (email, email, email, email))
    psql("""
    insert into public.user_invites (email, role, display_name)
    values (lower($e$%s$e$), $r$%s$r$, $d$%s$d$);
    """ % (email, role, display))
    uid = psql("""
    with u as (
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) values (
        '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
        lower($e$%s$e$), crypt($p$%s$p$, gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
        '', '', '', ''
      ) returning id, email
    ), ident as (
      insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
      select gen_random_uuid(), u.id,
             jsonb_build_object('sub', u.id::text, 'email', u.email),
             'email', u.id::text, now(), now(), now()
      from u
    )
    select id from u;
    """ % (email, password))
    if not uid:
        raise RuntimeError('failed to create auth user')
    if role == 'head_instructor' and school:
        psql("update public.profiles set schools = array[$s$%s$s$]::text[] where id = $u$%s$u$::uuid;" % (school, uid))
    got = psql("select role || ':' || coalesce(array_to_string(schools, ','), '') from public.profiles where id = $u$%s$u$::uuid;" % uid)
    if not got.startswith(role):
        raise RuntimeError('profile role mismatch')
    if role == 'head_instructor' and school and school not in got:
        raise RuntimeError('head school not assigned')
    return uid

def create(only=None):
    cols = psql("select string_agg(column_name, ',' order by ordinal_position) from information_schema.columns where table_schema='auth' and table_name='identities'")
    if 'provider_id' not in cols or 'identity_data' not in cols:
        raise RuntimeError('unexpected auth.identities columns')
    created = {}
    for who, spec in WHO.items():
        if only and who not in only:
            continue
        pw = _password()
        rec = _create_one(spec['email'], pw, spec['role'], spec['school'], spec['display'])
        created[who] = dict(email=spec['email'], password=pw, role=spec['role'], school=spec['school'], display=spec['display'], id=rec)
    _save(created)
    print('created', len(created), 'temp bbprep users (credentials not printed)')
    return created

def cleanup_test_students():
    n = psql("""
    with d as (delete from public.bbprep_students where student_name like $p$BP Test %$p$ returning id)
    select count(*) from d;
    """)
    psql("delete from public.bbprep_ingest_pending where payload->>'studentName' like $p$BP Test %$p$ or payload->>'firstname' = 'BP Test';")
    print('deleted', n or '0', 'temp test students')

def delete():
    cleanup_test_students()
    emails = [s['email'] for s in WHO.values()]
    in_list = ','.join("$e$%s$e$" % e for e in emails)
    n = psql("""
    update public.profiles set role = 'disabled' where lower(email) in (%s) and role = 'owner';
    delete from public.user_invites where email in (%s);
    delete from auth.identities where user_id in (select id from auth.users where lower(email) in (%s));
    delete from auth.users where lower(email) in (%s);
    select count(*) from auth.users where lower(email) in (%s);
    """ % (in_list, in_list, in_list, in_list, in_list))
    leftover = n.splitlines()[-1].strip() if n else '?'
    if leftover not in ('0',):
        raise RuntimeError('temp users still present after delete')
    if os.path.exists(CRED):
        os.remove(CRED)
    print('deleted temp bbprep users; remaining count 0')

if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'create'
    if cmd == 'create':
        create()
    elif cmd == 'delete':
        delete()
    else:
        raise SystemExit('usage: users.py create|delete')
