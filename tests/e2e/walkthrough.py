"""Clicks through CrewHub as an admin, a rep and a team lead, checking each page works
and each role only sees what it should. Screenshots go to ./shots."""
import os, re, sys, datetime
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('APP_BASE', 'http://localhost:4173')
SHOTS = os.path.join(os.path.dirname(__file__), 'shots')
os.makedirs(SHOTS, exist_ok=True)
DOCS = os.path.join(os.path.dirname(__file__), 'docs')
os.makedirs(DOCS, exist_ok=True)

def make_pdf(name, text):
    body = f"BT /F1 18 Tf 72 720 Td ({text}) Tj ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            f"<< /Length {len(body)} >>\nstream\n{body}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += f"{i} 0 obj\n{o}\nendobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offs)
    out += f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{x}\n%%EOF"
    p = os.path.join(DOCS, name); open(p, 'w').write(out); return p

stub_files = [make_pdf('Ray Rep.pdf', 'Paystub for Ray'), make_pdf('Zed.pdf', 'Paystub for Zed'), make_pdf('kim rep paystub.pdf', 'Paystub for Kim')]
beo = make_pdf('Joplin BEO.pdf', 'BEO for Joplin')
deals = make_pdf('Bo Team deals wk24.pdf', 'Deals paid Bo team')

results = []
def check(name, cond, detail=''):
    results.append((bool(cond), name, detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail and not cond else ''))

today = datetime.date.today()
def fmt_one(d): return d.strftime('%b ') + str(d.day) + d.strftime(', %Y')

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)

    def new_ctx(mobile=False):
        ctx = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1400, 'height': 900},
                                  device_scale_factor=1, accept_downloads=True)
        page = ctx.new_page()
        errs = []
        page.on('console', lambda m: m.type == 'error' and 'WebSocket' not in m.text and 'realtime' not in m.text and errs.append(m.text))
        page.on('pageerror', lambda e: errs.append('PAGEERROR ' + str(e)))
        return ctx, page, errs

    def login(page, email, pw='Test12345!'):
        page.goto(BASE + '/')
        page.get_by_label('Email').fill(email)
        page.get_by_label('Password').fill(pw)
        page.get_by_role('button', name='Sign in').click()
        page.wait_for_selector('.topbar', timeout=10000)

    def nav(page, label):
        page.locator('.nav a', has_text=re.compile('^' + label)).first.click()
        page.wait_for_timeout(700)

    # ================= ADMIN =================
    ctx, page, errs = new_ctx()
    page.goto(BASE + '/')
    page.get_by_label('Email').fill('admin@test.local'); page.get_by_label('Password').fill('wrong-pass')
    page.get_by_role('button', name='Sign in').click()
    check('wrong password shows message', page.get_by_text('don’t match').is_visible() or page.wait_for_selector('.form-error', timeout=4000))
    errs.clear()  # the deliberate wrong-password attempt above logs an expected 400
    login(page, 'admin@test.local')
    page.wait_for_timeout(800)
    check('admin dashboard loads', page.get_by_text('Staffing').first.is_visible())
    check('unassigned staff shown on dashboard', page.get_by_text('No team assigned').is_visible())
    page.screenshot(path=f'{SHOTS}/01-admin-dashboard.png', full_page=True)

    # People: add + invite
    nav(page, 'People')
    page.get_by_role('button', name='Add person').click()
    page.get_by_label('Full name').fill('Nia New')
    page.get_by_label('Email', exact=True).fill('nia@test.local')
    page.locator('.modal select').first.select_option('rep')
    page.get_by_role('button', name='Save').click()
    page.wait_for_timeout(1200)
    row = page.locator('tr', has_text='Nia New')
    check('person added and invited', row.count() == 1 and 'waiting for setup' in row.inner_text().lower(), row.inner_text() if row.count() else 'missing')
    page.screenshot(path=f'{SHOTS}/02-people.png', full_page=True)

    # Teams: put Cody on Will Team
    nav(page, 'Teams')
    card = page.locator('.card', has_text='Will Team').first
    card.get_by_role('button', name='Members').click()
    card.locator('label', has_text='Cody Rep').locator('input').check()
    page.wait_for_timeout(1000)
    check('team assignment saved', 'Cody Rep' in page.locator('.card', has_text='Will Team').first.inner_text())
    page.screenshot(path=f'{SHOTS}/03-teams.png', full_page=True)

    # Travel: create a one-day trip for Will Team with a hotel selected but not confirmed
    nav(page, 'Travel')
    page.get_by_role('button', name='New Trip').click()
    page.locator('.modal label:has-text("Team") select').select_option(label='Will Team')
    page.get_by_label('City').fill('Joplin'); page.get_by_label('State').fill('mo')
    page.get_by_label('Start date').fill(today.isoformat())
    page.get_by_label('Hotel name').fill('Holiday Inn Joplin')
    page.locator('.modal label:has-text("Hotel status") select').select_option('selected')
    page.get_by_role('button', name='Save trip').click()
    page.wait_for_url(re.compile(r'/travel/[0-9a-f-]+'), timeout=8000)
    page.wait_for_timeout(800)
    trip_url = page.url
    header = page.locator('.page-header').inner_text()
    check('one-day trip shows a single date', fmt_one(today) in header and '–' not in header.split('·')[1] if '·' in header else False, header)
    tiles = page.locator('.tile').all_inner_texts()
    missing = [t for t in tiles if 'Missing' in t or 'not confirmed' in t]
    issues_badge = re.search(r'(\d+) issues?', header)
    check('trip issue count matches its tiles', issues_badge and int(issues_badge.group(1)) == len(missing), f'{header} vs {tiles}')
    check('hotel shown one consistent way', any('Selected — not confirmed' in t for t in tiles), str(tiles))
    page.screenshot(path=f'{SHOTS}/04-trip.png', full_page=True)

    # upload + view + download a trip document
    page.locator('input[type=file]').set_input_files(beo)
    page.wait_for_timeout(1500)
    check('trip document uploaded', page.get_by_text('Joplin BEO.pdf').is_visible())
    with ctx.expect_page() as popup_info:
        page.locator('.doc-list li', has_text='Joplin BEO.pdf').get_by_role('button', name='View').click()
    popup = popup_info.value
    popup.wait_for_timeout(1500)
    check('document opens in new tab (blob, no permanent link)', popup.url.startswith('blob:'), popup.url)
    popup.close()
    with page.expect_download() as dl:
        page.locator('.doc-list li', has_text='Joplin BEO.pdf').get_by_role('button', name='Download').click()
    check('document downloads', dl.value.suggested_filename == 'Joplin BEO.pdf', dl.value.suggested_filename)

    # add a flight
    page.locator('#root').get_by_role('button', name='Edit trip').click()
    page.get_by_label('Flights required').check()
    page.get_by_role('button', name='Save trip').click(); page.wait_for_timeout(1000)
    page.get_by_role('button', name='Add flight').click()
    page.get_by_label('Airline').fill('Southwest'); page.get_by_label('Flight #').fill('1234')
    page.get_by_label('From (airport)').fill('sgf'); page.get_by_label('To (airport)').fill('dal')
    page.locator('#flight-form').evaluate('f => f.requestSubmit()'); page.wait_for_timeout(1000)
    check('flight added', page.get_by_text('SGF → DAL').is_visible())

    # refresh keeps you on the same page (real page addresses)
    page.reload(); page.wait_for_timeout(1500)
    check('refresh stays on the trip page', page.url == trip_url and page.get_by_text('Joplin, MO').first.is_visible())

    # a Bo Team trip too (for rep visibility checks)
    nav(page, 'Travel')
    page.get_by_role('button', name='New Trip').click()
    page.locator('.modal label:has-text("Team") select').select_option(label='Bo Team')
    page.get_by_label('City').fill('Omaha'); page.get_by_label('State').fill('NE')
    page.get_by_label('Start date').fill((today + datetime.timedelta(days=3)).isoformat())
    page.get_by_label('End date').fill((today + datetime.timedelta(days=4)).isoformat())
    page.get_by_role('button', name='Save trip').click()
    page.wait_for_url(re.compile(r'/travel/[0-9a-f-]+'), timeout=8000)

    # dashboard count agrees with the trip page
    nav(page, 'Dashboard'); page.wait_for_timeout(800)
    alert = page.locator('.alert', has_text='Joplin').inner_text()
    m2 = re.search(r'(\d+) issues?', alert)
    check('dashboard issue count matches trip page', m2 and int(m2.group(1)) == len(missing), alert)
    check('no "20262 issues" style run-together text', not re.search(r'20\d\d\d+ issue', page.content()))

    # Calendar event
    nav(page, 'Calendar')
    page.get_by_role('button', name='Add event').click()
    page.get_by_label('Title').fill('Directors Meeting')
    page.get_by_label('All day').check()
    page.get_by_label('Starts').fill((today + datetime.timedelta(days=1)).isoformat())
    page.get_by_role('button', name='Save').click(); page.wait_for_timeout(1200)
    check('calendar event shows', page.locator('.cal-item', has_text='Directors Meeting').count() >= 1)
    check('trip shows on calendar', page.locator('.cal-item', has_text='Joplin').count() >= 1)
    page.screenshot(path=f'{SHOTS}/05-calendar.png', full_page=True)

    # Pay: upload paystubs with auto-matching + deals paid
    nav(page, 'Pay')
    page.get_by_role('button', name='Upload paystubs').click()
    page.locator('.modal input[type=file]').set_input_files(stub_files)
    page.wait_for_timeout(500)
    sels = page.locator('.modal tbody select')
    matched = [sels.nth(i).evaluate('s => s.options[s.selectedIndex].text') for i in range(sels.count())]
    check('paystub files matched to people by name', matched == ['Ray Rep', 'Zed Rep', 'Kim Rep'], str(matched))
    page.screenshot(path=f'{SHOTS}/06-paystub-upload.png')
    page.locator('.modal-foot').get_by_role('button', name='Upload').click(); page.wait_for_timeout(2500)
    check('admin sees all 3 paystubs', page.locator('.card', has_text='All paystubs').locator('.doc-list li').count() == 3)
    page.get_by_role('button', name='Upload Deals Paid').click()
    page.locator('.modal select').select_option(label='Bo Team')
    page.locator('.modal input[type=file]').set_input_files(deals)
    page.locator('.modal-foot').get_by_role('button', name='Upload').click(); page.wait_for_timeout(1500)
    check('deals paid uploaded', page.get_by_text('Bo Team deals wk24.pdf').is_visible())
    page.screenshot(path=f'{SHOTS}/07-pay-admin.png', full_page=True)

    # Time off: admin files one for Kim (pending) and approves it
    nav(page, 'Time Off')
    page.locator('label:has-text("Person") select').select_option(label='Kim Rep')
    page.get_by_label('Start date').fill((today + datetime.timedelta(days=3)).isoformat())
    page.get_by_label('Reason').fill('Family trip')
    page.get_by_role('button', name='Submit request').click(); page.wait_for_timeout(1200)
    waiting = page.locator('.card', has_text='Waiting for a decision')
    check('request waiting for decision', 'Kim Rep' in waiting.inner_text())
    waiting.locator('li', has_text='Kim Rep').get_by_role('button', name='Approve').click(); page.wait_for_timeout(1200)
    check('approved', 'approved' in page.locator('li', has_text='Kim Rep').first.inner_text().lower())
    check('conflict with Omaha trip flagged', 'Overlaps trip' in page.locator('li', has_text='Kim Rep').first.inner_text())
    page.screenshot(path=f'{SHOTS}/08-timeoff.png', full_page=True)

    nav(page, 'Dashboard'); page.wait_for_timeout(800)
    check('dashboard shows time-off conflict', page.locator('.alert', has_text='Kim Rep').count() >= 1)

    # Activity & Errors
    nav(page, 'Activity'); page.wait_for_timeout(1000)
    acts = page.locator('tbody tr').count()
    check('activity log recorded changes', acts >= 8, f'{acts} rows')
    check('activity shows who did it', page.locator('tbody tr', has_text='Paula Admin').count() >= 5)
    page.screenshot(path=f'{SHOTS}/09-activity.png', full_page=True)
    nav(page, 'Errors'); page.wait_for_timeout(800)
    check('errors page loads', page.get_by_text('open').first.is_visible())
    check('admin console clean', len(errs) == 0, '; '.join(errs[:5]))
    ctx.close()

    # ================= REP (Ray, Bo Team) =================
    ctx, page, errs = new_ctx()
    login(page, 'ray@test.local'); page.wait_for_timeout(800)
    links = page.locator('.nav a').all_inner_texts()
    check('rep menu hides admin pages', not any(x.startswith(('People', 'Teams', 'Activity', 'Errors')) for x in links), str(links))
    page.goto(BASE + '/people'); page.wait_for_timeout(1000)
    check('rep sent away from /people', page.url.rstrip('/') == BASE)
    nav(page, 'Pay'); page.wait_for_timeout(1000)
    txt = page.locator('main').inner_text()
    check('rep sees own paystub only', 'Ray Rep.pdf' in txt and 'Zed.pdf' not in txt and 'kim rep' not in txt.lower() and 'All paystubs' not in txt, txt[:300])
    check('rep does not see Deals Paid', 'Bo Team deals' not in txt)
    with ctx.expect_page() as popup_info:
        page.get_by_role('button', name='View').first.click()
    pop = popup_info.value; pop.wait_for_timeout(1500)
    check('rep can open own paystub', pop.url.startswith('blob:'), pop.url)
    pop.close()
    nav(page, 'Travel'); page.wait_for_timeout(800)
    t = page.locator('main').inner_text()
    check('rep sees own team trip, not other teams', 'Omaha' in t and 'Joplin' not in t, t[:300])
    check('rep cannot create trips', page.get_by_role('button', name='New Trip').count() == 0)
    nav(page, 'Time Off')
    page.get_by_label('Start date').fill((today + datetime.timedelta(days=10)).isoformat())
    page.get_by_role('button', name='Submit request').click(); page.wait_for_timeout(1200)
    mine = page.locator('.card', has_text='My requests').inner_text()
    check('rep request goes in as pending', 'pending' in mine.lower(), mine)
    check('rep has no approve buttons', page.get_by_role('button', name='Approve').count() == 0)
    check('rep cannot see Kim\'s reason', 'Family trip' not in page.locator('main').inner_text())
    nav(page, 'Notifications'); page.wait_for_timeout(800)
    check('rep got notified (paystub + trip)', page.locator('.doc-list li').count() >= 2, page.locator('main').inner_text()[:200])
    check('rep console clean', len(errs) == 0, '; '.join(errs[:5]))
    ctx.close()

    # ================= TEAM LEAD (Bo) =================
    ctx, page, errs = new_ctx()
    login(page, 'bo@test.local'); page.wait_for_timeout(600)
    nav(page, 'Pay'); page.wait_for_timeout(800)
    txt = page.locator('main').inner_text()
    check('lead sees own team Deals Paid, no others\' paystubs', 'Bo Team deals' in txt and 'Ray Rep.pdf' not in txt, txt[:300])
    check('lead console clean', len(errs) == 0, '; '.join(errs[:5]))
    ctx.close()

    # ================= TRAVEL MANAGER =================
    ctx, page, errs = new_ctx()
    login(page, 'travel@test.local'); page.wait_for_timeout(600)
    nav(page, 'Travel'); page.wait_for_timeout(800)
    t = page.locator('main').inner_text()
    check('travel manager sees all trips', 'Omaha' in t and 'Joplin' in t)
    nav(page, 'Pay'); page.wait_for_timeout(800)
    check('travel manager sees no one else\'s pay', 'Ray Rep.pdf' not in page.locator('main').inner_text())
    ctx.close()

    # ================= MOBILE =================
    ctx, page, errs = new_ctx(mobile=True)
    login(page, 'admin@test.local'); page.wait_for_timeout(800)
    page.screenshot(path=f'{SHOTS}/10-mobile-dashboard.png', full_page=True)
    page.locator('.menu-btn').click(); page.wait_for_timeout(300)
    page.screenshot(path=f'{SHOTS}/11-mobile-menu.png')
    page.locator('.nav a', has_text='Calendar').click(); page.wait_for_timeout(800)
    page.screenshot(path=f'{SHOTS}/12-mobile-calendar.png', full_page=True)
    overflow = page.evaluate('document.documentElement.scrollWidth > window.innerWidth + 1')
    check('no sideways scrolling on phone', not overflow)
    ctx.close()
    browser.close()

passed = sum(1 for r in results if r[0])
print(f'\n{passed}/{len(results)} checks passed')
sys.exit(0 if passed == len(results) else 1)
