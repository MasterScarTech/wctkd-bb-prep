"""v1 success criteria for the Black Belt Prep app. Headed Chrome on DISPLAY=:8.
Creates temporary example.com logins and test students named 'BP Test …', and deletes all of them at the end.
The webhook token is read from /path/to/secrets/bbprep-webhook-token.txt and never printed.
"""
import os, sys, time, json, urllib.request, urllib.parse
sys.path.insert(0, os.path.dirname(__file__))
os.chdir(os.path.dirname(__file__))

from playwright.sync_api import sync_playwright
from lib import check, session, launch, shot, summary, URL, shutdown
from users import create, delete, cleanup_test_students, psql

HOOK = 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/bbprep-spark-webhook?token='
TOKEN_FILE = '/path/to/secrets/bbprep-webhook-token.txt'

def hook(data, js=False, token=None):
    tok = token if token is not None else open(TOKEN_FILE).read().strip()
    body = json.dumps(data).encode() if js else urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(HOOK + urllib.parse.quote(tok), data=body,
                                 headers={'content-type': 'application/json' if js else 'application/x-www-form-urlencoded'})
    try:
        r = urllib.request.urlopen(req, timeout=40)
        return r.status, json.loads(r.read().decode() or '{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or '{}')

def q(sql):
    return psql(sql)

def wait_app(pg):
    pg.wait_for_selector('#prep-board, #bbprep-denied', timeout=30000)
    pg.wait_for_function("() => window.BP_STORE && window.BP_STORE.state.loaded", timeout=30000)

def switch_school(pg, name):
    if pg.locator('#school-switch button.on').inner_text() == name:
        return
    pg.locator(f'#school-switch button[data-school="{name}"]').click()
    pg.wait_for_function(f"() => window.BP_STORE.state.school === '{name}' && window.BP_STORE.state.loaded", timeout=15000)
    time.sleep(0.3)

def dan_tab(pg, d):
    pg.click(f'nav.tabs [data-view="dan{d}"]')
    pg.wait_for_selector(f'#prep-board[data-dan="{d}"]')

def card(pg, name):
    return pg.locator(f'#prep-board .card:has(h3:text-is("{name}"))')

def drag(pg, name, stage):
    c = card(pg, name)
    c.scroll_into_view_if_needed()
    bb = c.locator('h3').bounding_box()
    col = pg.locator(f'#prep-board .col[data-stage="{stage}"]')
    tb = col.bounding_box()
    pg.mouse.move(bb['x'] + 20, bb['y'] + 8)
    pg.mouse.down()
    tx, ty = tb['x'] + tb['width'] / 2, tb['y'] + 60
    for i in range(1, 16):
        pg.mouse.move(bb['x'] + 20 + (tx - bb['x'] - 20) * i / 15, bb['y'] + 8 + (ty - bb['y'] - 8) * i / 15)
        time.sleep(0.02)
    pg.mouse.up()

def wait_saved(pg):
    pg.wait_for_function("() => !document.querySelector('.card.pending')", timeout=15000)
    time.sleep(0.4)

def sid(name):
    return q(f"select id from public.bbprep_students where student_name = $n${name}$n$ order by created_at desc limit 1")

def col(name, c):
    return q(f"select {c} from public.bbprep_students where student_name = $n${name}$n$ order by created_at desc limit 1")

def main():
    create()
    cleanup_test_students()
    try:
        # ----- Spark webhook -----
        st, _ = hook({'firstname': 'BP Test', 'lastname': 'Nope', 'rank': 'Double Black Stripe', 'school': 'Hoover'}, token='wrong-token')
        check(st == 401, 'Webhook refuses a wrong token (401)')
        st, r = hook({'firstname': 'BP Test', 'lastname': 'Spark Hoover', 'birthdate': '05/14/2014', 'rank': 'Double Black Stripe',
                      'testdate': '11/14/2026', 'locationID': '1002', 'contactID': '999001'})
        check(st == 200 and r.get('dan') == 1 and r.get('school') == 'Hoover', 'Webhook: Double Black Stripe at Spark location 1002 -> Hoover 1st Dan')
        st, r = hook({'firstname': 'BP Test', 'lastname': 'Spark Hoover', 'birthdate': '2014-05-14', 'rank': 'Double Black Stripe', 'locationID': '1002'})
        check(st == 200 and r.get('created'), 'Webhook: re-entry for the same student creates a fresh card')
        check(q("select count(*) from public.bbprep_students where student_name = 'BP Test Spark Hoover'") == '2', 'Two separate cards exist for the re-entered student')
        st, r = hook({'name': 'BP Test Spark Inverness', 'birthdate': '2011-02-03', 'rank': '2nd Dan Level 9', 'test_date': '2026-11-15', 'school': 'Inverness'}, js=True)
        check(st == 200 and r.get('dan') == 3 and r.get('school') == 'Inverness', 'Webhook (JSON): 2nd Dan Level 9 at Inverness -> 3rd Dan tab')
        st, r = hook({'firstname': 'BP Test', 'lastname': 'Spark Level6', 'rank': '1st Dan Level 6', 'locationID': '1001'})
        check(st == 200 and r.get('dan') == 2 and r.get('school') == 'Inverness', 'Webhook: 1st Dan Level 6 at location 1001 -> Inverness 2nd Dan')
        st, r = hook({'firstname': 'BP Test', 'lastname': 'Spark Level12', 'rank': '3rd Dan Level 12', 'school': 'Hoover'})
        check(st == 200 and r.get('dan') == 4, 'Webhook: 3rd Dan Level 12 -> 4th Dan tab')
        st, r = hook({'firstname': 'BP Test', 'lastname': 'Spark Red', 'rank': 'Red Belt', 'school': 'Hoover'})
        check(st == 422 and r.get('error') == 'unknown_rank', 'Webhook: a rank outside the four triggers is held, not added')
        row = q("select school||'|'||dan||'|'||coalesce(birthdate::text,'')||'|'||entered_on||'|'||stage||'|'||source from public.bbprep_students where spark_contact_id = '999001'")
        check(row == 'Hoover|1|2014-05-14|2026-11-14|initial|spark', 'Webhook card has birthdate, test date, Initial stage, source Spark')

        with sync_playwright() as p:
            # ----- signed out -----
            b, ctx, pg = launch(p)
            pg.goto(URL)
            pg.wait_for_selector('#login-email')
            check(pg.locator('#prep-board').count() == 0, 'Signed-out users see only the login form')
            shot(pg, 'login.png')
            shutdown(b, ctx)

            # ----- refused roles -----
            for who, label in (('bp_admin', 'Administrator'), ('bp_head_none', 'Head instructor with no school')):
                b, ctx, pg = session(p, who=who, expect='denied')
                check(pg.locator('#bbprep-denied').count() == 1 and pg.locator('#prep-board').count() == 0, f'{label} is refused')
                n = pg.evaluate("async () => (await window.BP_STORE.sb.from('bbprep_students').select('id')).data?.length ?? -1")
                check(n == 0, f'{label} reads 0 rows through the API')
                shutdown(b, ctx)

            # ----- head instructor scoping -----
            for who, mine, other, name in (('bp_head_inv', 'Inverness', 'Hoover', 'BP Test Spark Inverness'),
                                            ('bp_head_hoo', 'Hoover', 'Inverness', 'BP Test Spark Hoover')):
                b, ctx, pg = session(p, who=who)
                wait_app(pg)
                btns = pg.locator('#school-switch button').all_inner_texts()
                check(btns == [mine], f'{mine} head sees only the {mine} switcher')
                rows = pg.evaluate("async () => (await window.BP_STORE.sb.from('bbprep_students').select('school')).data.map(r => r.school)")
                check(rows and all(r == mine for r in rows), f'{mine} head reads only {mine} rows through the API')
                err = pg.evaluate(f"async () => (await window.BP_STORE.sb.from('bbprep_students').insert({{school:'{other}', dan:1, student_name:'BP Test Sneak'}})).error?.message || ''")
                check(bool(err), f'{mine} head cannot add a student at {other}')
                upd = pg.evaluate(f"async () => (await window.BP_STORE.sb.from('bbprep_students').update({{stage:'tested'}}).eq('school','{other}').select('id')).data?.length ?? -1")
                check(upd == 0, f'{mine} head cannot change {other} cards')
                dan_tab(pg, 3 if mine == 'Inverness' else 1)
                check(card(pg, name).count() >= 1, f'{mine} head sees the Spark card on the right Dan tab')
                shutdown(b, ctx)

            # ----- owner, desktop -----
            b, ctx, pg = session(p, who='bp_owner')
            wait_app(pg)
            check(sorted(pg.locator('#school-switch button').all_inner_texts()) == ['Hoover', 'Inverness'], 'Owner sees both schools')
            switch_school(pg, 'Inverness')
            dan_tab(pg, 3)
            check(card(pg, 'BP Test Spark Inverness').count() == 1, 'Owner sees the Inverness Spark card')
            switch_school(pg, 'Hoover')
            dan_tab(pg, 1)
            check(card(pg, 'BP Test Spark Hoover').count() == 2, 'Owner sees both Hoover re-entry cards in 1st Dan')
            heads = pg.locator('#prep-board .col-head h2').all_inner_texts()
            check([x.lower() for x in heads] == ['double black stripe', 'eligible for maintenance testing', 'candidate', 'prep class', 'tested'],
                  'Stages: Double Black Stripe, Eligible for Maintenance Testing, Candidate, Prep Class, Tested')
            labels = card(pg, 'BP Test Spark Hoover').first.locator('.check span').all_inner_texts()
            check(labels == ['Pal Jang', 'Chil Jang', 'Yuk Jang', 'Board Breaking', 'Self-Defense'], '1st Dan card checkboxes: 3 forms + breaking + self-defense')
            for d, first, f in ((2, '1st Dan Level 6', 'Koryo'), (3, '2nd Dan Level 9', 'Keumgang'), (4, '3rd Dan Level 12', 'Taebaek')):
                dan_tab(pg, d)
                h0 = pg.locator('#prep-board .col-head h2').first.inner_text().lower()
                check(h0 == first.lower() and f in pg.locator('.toolbar .stats').inner_text(), f'Tab {d}: Initial = {first}, forms start with {f}')
            dan_tab(pg, 4)
            check('Taebaek · Moo-il Sah Jang · Taeguk Pal Jang' in pg.locator('.toolbar .stats').inner_text(), '4th Dan forms are Taebaek, Moo-il Sah Jang, Taeguk Pal Jang')

            # add student
            dan_tab(pg, 1)
            pg.click('#add-student-btn')
            pg.wait_for_selector('#add-modal')
            pg.fill('#add-name', 'BP Test Ava Stone')
            pg.fill('#add-birth', '2013-05-20')
            pg.fill('#add-entered', '2026-11-01')
            pg.select_option('#add-school', 'Hoover')
            pg.select_option('#add-dan', '1')
            pg.fill('#add-note', 'Added by hand for the test.')
            shot(pg, 'add-student.png')
            pg.click('#add-save')
            pg.wait_for_selector('#add-modal', state='detached')
            c = card(pg, 'BP Test Ava Stone')
            check(c.count() == 1 and c.get_attribute('data-stage') == 'initial', 'Add student puts the card in Double Black Stripe')
            check('Age 13' in c.inner_text() and 'Nov 1, 2026' in c.inner_text(), 'Card shows live age and the tested date')
            check(col('BP Test Ava Stone', "school||'|'||dan||'|'||birthdate") == 'Hoover|1|2013-05-20', 'Added student saved with school, Dan tab, birthdate')

            # checkbox on the card
            c.locator('.check[data-key="form1"] input').check()
            wait_saved(pg)
            c.locator('.check[data-key="board_breaking"] input').check()
            wait_saved(pg)
            check(col('BP Test Ava Stone', "form1::text||board_breaking::text||form2::text") == 'truetruefalse', 'Card checkboxes save (Pal Jang + Board Breaking)')

            # drag, skipping a stage
            drag(pg, 'BP Test Ava Stone', 'candidate')
            wait_saved(pg)
            check(col('BP Test Ava Stone', 'stage') == 'candidate', 'Drag from Double Black Stripe straight to Candidate saves')
            # v1.1: candidate cards show the items instead of the 5 requirement checkboxes
            time.sleep(0.8)
            c = card(pg, 'BP Test Ava Stone')
            check(c.locator('.checks').count() == 0, 'Candidate card has no requirement checkboxes')
            check(c.locator('.items [data-key]').evaluate_all("els => els.map(e => e.dataset.key)") ==
                  ['fee_paid', 'photo_taken', 'cert_name', 'belt_name', 'extras_ordered', 'uniform_size', 'belt_size'],
                  'Candidate card shows Fee, Photo, Certificate, Belt name, Extras, Uniform size, Belt size')
            c.locator('[data-key="fee_paid"] input').check(); wait_saved(pg)
            c = card(pg, 'BP Test Ava Stone')
            c.locator('[data-key="cert_name"] input').fill('Ava M. Stone'); c.locator('[data-key="cert_name"] input').blur(); wait_saved(pg)
            c = card(pg, 'BP Test Ava Stone')
            c.locator('[data-key="belt_size"] select').select_option('5'); wait_saved(pg)
            c = card(pg, 'BP Test Ava Stone')
            c.locator('[data-key="uniform_size"] select').select_option('3'); wait_saved(pg)
            check(col('BP Test Ava Stone', "fee_paid::text||'|'||cert_name||'|'||belt_size||'|'||uniform_size") == 'true|Ava M. Stone|5|3', 'Candidate card edits save (fee, certificate name, belt size, uniform size)')
            shot(pg, 'candidate-cards.png')
            drag(pg, 'BP Test Ava Stone', 'maintenance')
            wait_saved(pg)
            check(col('BP Test Ava Stone', 'stage') == 'maintenance', 'Drag back to Eligible for Maintenance Testing saves')
            drag(pg, 'BP Test Ava Stone', 'prep')
            wait_saved(pg)
            check(card(pg, 'BP Test Ava Stone').get_attribute('data-stage') == 'prep', 'Card shows in Prep Class after drag')
            # v1.1: prep partner dropdown
            q("insert into public.bbprep_students (school, dan, student_name, stage) values ('Hoover',1,'BP Test Pal One','prep')")
            q("insert into public.bbprep_students (school, dan, student_name, stage, archived) values ('Hoover',1,'BP Test Pal Archived','prep',true)")
            q("insert into public.bbprep_students (school, dan, student_name, stage) values ('Hoover',2,'BP Test Pal OtherDan','prep')")
            pg.reload(); wait_app(pg); switch_school(pg, 'Hoover'); dan_tab(pg, 1)
            c = card(pg, 'BP Test Ava Stone')
            opts = c.locator('.partner [data-key="partner"] select option').all_inner_texts()
            check(opts == ['Pick a partner…', 'BP Test Pal One', 'Other…'], 'Prep partner dropdown lists other Prep students (not self, not archived) plus Other')
            check(c.locator('.items').count() == 1, 'Prep card also shows the candidate items')
            c.locator('.partner [data-key="partner"] select').select_option(label='BP Test Pal One'); wait_saved(pg)
            check(q("select partner_name||'|'||(partner_student_id is not null)::text from public.bbprep_students where student_name='BP Test Ava Stone'") == 'BP Test Pal One|true', 'Choosing a Prep student saves the partner')
            c = card(pg, 'BP Test Ava Stone')
            c.locator('.partner [data-key="partner"] select').select_option('other'); wait_saved(pg)
            c = card(pg, 'BP Test Ava Stone')
            check(c.locator('[data-key="partner_name"] input').count() == 1, 'Choosing Other shows a text box')
            c.locator('[data-key="partner_name"] input').fill('Visiting Friend'); c.locator('[data-key="partner_name"] input').blur(); wait_saved(pg)
            check(q("select partner_name||'|'||(partner_student_id is null)::text from public.bbprep_students where student_name='BP Test Ava Stone'") == 'Visiting Friend|true', 'Typed Other partner name saves')
            shot(pg, 'prep-partner.png')
            # partner leaves Prep -> saved name still shown
            c.locator('.partner [data-key="partner"] select').select_option(label='BP Test Pal One'); wait_saved(pg)
            q("update public.bbprep_students set stage='candidate' where student_name='BP Test Pal One'")
            pg.reload(); wait_app(pg); switch_school(pg, 'Hoover'); dan_tab(pg, 1)
            check('BP Test Pal One (not in Prep)' in card(pg, 'BP Test Ava Stone').locator('.partner select option').all_inner_texts(), 'Partner who left Prep still shows by saved name')
            shot(pg, 'board.png')

            # detail panel
            card(pg, 'BP Test Ava Stone').locator('h3').click()
            pg.wait_for_selector('#student-drawer')
            pg.wait_for_selector('#note-history .entry')
            pg.fill('#note-text', 'Working on Chil Jang transitions.')
            pg.click('#add-note-btn')
            pg.wait_for_selector('#note-history .entry:has-text("Chil Jang transitions")')
            time.sleep(0.5)
            pg.fill('#note-text', 'Second note: strong breaking.')
            pg.click('#add-note-btn')
            pg.wait_for_selector('#note-history .entry:has-text("strong breaking")')
            first = pg.locator('#note-history .entry').first.inner_text()
            check('strong breaking' in first and 'Temp BP Owner' in first, 'Notes: newest first, with author and time')
            hist = pg.locator('#note-history').inner_text()
            check('Moved from Double Black Stripe to Candidate' in hist and 'Added by hand' in hist, 'History keeps stage moves and the add-student note')
            pg.fill('#d-eligible', '2026-12-12'); pg.locator('#d-eligible').dispatch_event('change'); time.sleep(1.2)
            pg.check('#d-fee'); time.sleep(1.0)
            pg.select_option('#d-size', '3'); time.sleep(1.0)
            pg.fill('#d-cert', 'Ava M. Stone'); pg.locator('#d-cert').dispatch_event('change'); time.sleep(1.0)
            pg.fill('#d-belt', 'AVA STONE'); pg.locator('#d-belt').dispatch_event('change'); time.sleep(1.0)
            pg.check('#d-photo'); time.sleep(1.0)
            pg.fill('#d-extras', 'Extra patch'); pg.locator('#d-extras').dispatch_event('change'); time.sleep(1.0)
            pg.check('#d-self_defense'); time.sleep(1.0)
            wait_saved(pg)
            got = col('BP Test Ava Stone', "eligible_test_date||'|'||fee_paid||'|'||uniform_size||'|'||cert_name||'|'||belt_name||'|'||photo_taken||'|'||extras_ordered||'|'||self_defense")
            check(got == '2026-12-12|true|3|Ava M. Stone|AVA STONE|true|Extra patch|true', 'Eligible date, fee, uniform size, names, photo, extras, self-defense all save')
            shot(pg, 'detail.png')
            pg.locator('.drawer-body').evaluate('e => e.scrollTop = e.scrollHeight')
            shot(pg, 'detail-bottom.png')
            # basic info edit
            pg.fill('#d-birth', '2013-11-30'); pg.locator('#d-birth').dispatch_event('change'); time.sleep(1.2)
            check(col('BP Test Ava Stone', 'birthdate') == '2013-11-30', 'Basic info edit (birthdate) saves')
            check('Age 12' in pg.locator('.drawer-head .sub').inner_text(), 'Age recalculates from the exact birthday')

            # persist across reload
            pg.reload()
            wait_app(pg)
            dan_tab(pg, 1)
            card(pg, 'BP Test Ava Stone').locator('h3').click()
            pg.wait_for_selector('#note-history .entry:has-text("strong breaking")')
            check(pg.locator('#d-cert').input_value() == 'Ava M. Stone' and pg.locator('#d-size').input_value() == '3'
                  and pg.locator('#d-fee').is_checked() and pg.locator('#d-eligible').input_value() == '2026-12-12', 'Detail values persist after reload')
            pg.keyboard.press('Escape')

            # summary
            pg.click('nav.tabs [data-view="summary"]')
            pg.wait_for_selector('#summary-table')
            check(pg.locator('#summary-dan').input_value() == 'all', 'Summary defaults to all Dan tabs')
            r = pg.locator('#summary-table tr:has-text("BP Test Ava Stone")').inner_text()
            check(all(x in r for x in ['Dec 12, 2026', '1/3', 'Ava M. Stone', 'AVA STONE', 'Extra patch']), 'Summary row shows eligible date, forms, items')
            check(pg.locator('#summary-table tr:has-text("BP Test Spark Level12")').count() == 0, 'Summary shows only Prep Class students')
            pg.select_option('#summary-dan', '1')
            shot(pg, 'summary.png')

            # archive one + restore
            dan_tab(pg, 1)
            card(pg, 'BP Test Ava Stone').locator('h3').click()
            pg.wait_for_selector('#archive-btn')
            pg.click('#archive-btn')
            pg.wait_for_selector('#student-drawer', state='detached')
            check(col('BP Test Ava Stone', 'archived::text') == 'true' and card(pg, 'BP Test Ava Stone').count() == 0, 'Archive removes the card from the board')
            pg.click('nav.tabs [data-view="archive"]')
            pg.wait_for_selector('#archive-table tr:has-text("BP Test Ava Stone")')
            shot(pg, 'archive.png')
            pg.locator('#archive-table tr:has-text("BP Test Ava Stone") .restore-btn').click()
            time.sleep(1.5)
            dan_tab(pg, 1)
            check(col('BP Test Ava Stone', 'archived::text') == 'false' and card(pg, 'BP Test Ava Stone').get_attribute('data-stage') == 'prep', 'Restore puts the card back in Prep Class')

            # archive all in Tested
            drag(pg, 'BP Test Ava Stone', 'tested'); wait_saved(pg)
            spark_ids = q("select id from public.bbprep_students where student_name='BP Test Spark Hoover' order by created_at").splitlines()
            card(pg, 'BP Test Spark Hoover').first.locator('h3').click()
            pg.wait_for_selector('#d-stage')
            pg.select_option('#d-stage', 'tested'); time.sleep(1.2)
            pg.keyboard.press('Escape')
            check(pg.locator('#prep-board .col[data-stage="tested"] .card').count() == 2, 'Two cards in Tested (one dragged, one moved with the Stage menu)')
            pg.click('#archive-all-tested')
            pg.wait_for_selector('#archive-all-modal')
            pg.click('#archive-all-confirm')
            pg.wait_for_selector('#archive-all-modal', state='detached')
            time.sleep(0.8)
            check(pg.locator('#prep-board .col[data-stage="tested"] .card').count() == 0, 'Archive all in Tested clears the Tested stage')
            check(q("select count(*) from public.bbprep_students where student_name like 'BP Test %' and school='Hoover' and dan=1 and archived and stage='tested'") == '2', 'Both Tested cards are archived in the database')
            check(card(pg, 'BP Test Spark Hoover').count() == 1, 'The other Spark card stays on the board')

            # rename forms (owner) and put them back
            dan_tab(pg, 4)
            pg.click('#edit-forms-btn')
            pg.wait_for_selector('#forms-modal')
            pg.fill('#form-name-1', 'Taebaek X')
            pg.click('#forms-save'); time.sleep(1.2)
            check(q('select form1 from public.bbprep_tabs where dan=4') == 'Taebaek X', 'Owner can rename a form')
            pg.click('#edit-forms-btn'); pg.wait_for_selector('#forms-modal')
            pg.fill('#form-name-1', 'Taebaek'); pg.click('#forms-save'); time.sleep(1.2)
            check(q('select form1 from public.bbprep_tabs where dan=4') == 'Taebaek', 'Form name restored')
            shutdown(b, ctx)

            # head cannot rename forms
            b, ctx, pg = session(p, who='bp_head_hoo')
            wait_app(pg)
            check(pg.locator('#edit-forms-btn').count() == 0, 'Head instructors do not get Rename forms')
            n = pg.evaluate("async () => (await window.BP_STORE.sb.from('bbprep_tabs').update({form1:'Hack'}).eq('dan',1).select('dan')).data?.length ?? -1")
            check(n == 0 and q('select form1 from public.bbprep_tabs where dan=1') == 'Pal Jang', 'Head instructor cannot change form names through the API')
            shutdown(b, ctx)

            # ----- phone -----
            b, ctx, pg = launch(p, 390, 844, has_touch=True, device_scale_factor=2)
            from lib import login
            login(pg, 'bp_owner')
            wait_app(pg)
            switch_school(pg, 'Hoover')
            dan_tab(pg, 1)
            check(pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'Phone: page does not scroll sideways (board scrolls inside its frame)')
            pg.screenshot(path='../screenshots/phone-board.png')
            card(pg, 'BP Test Spark Hoover').first.locator('h3').click()
            pg.wait_for_selector('#student-drawer')
            time.sleep(0.6)
            pg.screenshot(path='../screenshots/phone-detail.png')
            pg.keyboard.press('Escape')
            pg.click('nav.tabs [data-view="summary"]')
            pg.wait_for_selector('#summary-table, .empty-state')
            pg.screenshot(path='../screenshots/phone-summary.png')
            print('  SHOT phone-board.png phone-detail.png phone-summary.png')
            shutdown(b, ctx)
    finally:
        cleanup_test_students()
        delete()
        left = q("select (select count(*) from public.bbprep_students where student_name like 'BP Test %') + (select count(*) from public.bbprep_ingest_pending)")
        check(left == '0', 'Cleanup: no test students or held webhook rows left')
    summary()

if __name__ == '__main__':
    main()
