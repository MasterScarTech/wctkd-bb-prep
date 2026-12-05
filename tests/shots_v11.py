"""Screenshots for v1.1 (dense board, candidate items, prep partner, phone). Creates BP Test rows and deletes them."""
import os, sys, time
sys.path.insert(0, os.path.dirname(__file__)); os.chdir(os.path.dirname(__file__))
from playwright.sync_api import sync_playwright
from lib import launch, login, shutdown, SHOTS
from users import create, delete, cleanup_test_students, psql
from stage_v1 import wait_app, switch_school, dan_tab
create(); cleanup_test_students()
try:
    names = ['Ava','Ben','Cal','Dee','Eli','Fay','Gus','Hal','Ivy','Jon','Kai','Lia']
    for i, n in enumerate(names):
        stage = ['initial','initial','maintenance','candidate','candidate','candidate','prep','prep','prep','prep','tested','candidate'][i]
        psql(f"insert into public.bbprep_students (school,dan,student_name,stage,birthdate,fee_paid,cert_name,belt_size,uniform_size,form1) values ('Hoover',1,'BP Test {n} Sample','{stage}','2012-0{1+i%9}-15',{'true' if i%2 else 'false'},'{n} Sample',{i%9},{(i+2)%9},{'true' if i%3==0 else 'false'})")
    with sync_playwright() as p:
        for w,h_,name in ((1440,900,'board-v11.png'),(390,844,'phone-board-v11.png')):
            b, ctx, pg = launch(p, w, h_, **({'has_touch': True, 'device_scale_factor': 2} if w<500 else {}))
            login(pg, 'bp_owner'); wait_app(pg); switch_school(pg,'Hoover'); dan_tab(pg,1)
            time.sleep(0.8)
            if w > 500:
                pg.screenshot(path=f'../screenshots/{name}')
                def colshot(stage, path):
                    pg.evaluate("s => { const c = document.querySelector('#prep-board .col[data-stage=\"'+s+'\"]'); window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 140); }", stage)
                    time.sleep(0.4)
                    bb = pg.locator(f'#prep-board .col[data-stage="{stage}"]').bounding_box()
                    pg.screenshot(path=path, clip={'x': max(bb['x']-10,0), 'y': 130, 'width': bb['width']+20, 'height': 560})
                colshot('candidate', '../screenshots/candidate-cards.png')
                sel = pg.locator('#prep-board .col[data-stage="prep"] .card').first.locator('.partner select')
                sel.select_option('other'); time.sleep(0.8)
                colshot('prep', '../screenshots/prep-partner-other.png')
                pg.locator('#prep-board .col[data-stage="prep"] .card').nth(1).locator('.partner select').select_option(index=1); time.sleep(0.6)
                colshot('prep', '../screenshots/prep-partner.png')
            else:
                bw = pg.locator('.board-wrap'); bw.evaluate("e => e.scrollLeft = 0")
                pg.screenshot(path=f'../screenshots/{name}')
                bw.evaluate("e => e.scrollLeft = e.scrollWidth*0.40"); time.sleep(0.4)
                pg.screenshot(path='../screenshots/phone-candidate-v11.png')
            shutdown(b, ctx)
finally:
    cleanup_test_students(); delete()
