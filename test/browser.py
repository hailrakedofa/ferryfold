"""Offline Chromium QA. Requires Playwright and a Chromium installation."""
import csv
import io
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = Path(os.environ.get('FERRY_HTML', ROOT / 'dist/Ferryfold.html')).resolve()
AXE = os.environ.get('FERRY_AXE')
CHECKS = 0


def check(expr, description):
    global CHECKS
    assert expr, description
    CHECKS += 1


def text(page, selector):
    return page.locator(selector).inner_text()


def export(page, name):
    with page.expect_download() as out:
        page.locator('#' + name).click()
    download = out.value
    check(download.suggested_filename == 'ferryfold-reconciliation.' + name, name + ' filename')
    return Path(download.path()).read_text()


def scan(page, label):
    if AXE:
        page.evaluate(Path(AXE).read_text())
        result = page.evaluate("axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})")
        violations = [(v['id'], [n['target'] for n in v['nodes']]) for v in result['violations']]
        check(not violations, f'{label}: {violations}')


def run():
    with sync_playwright() as playwright:
        local = os.environ.get('FERRY_CHROMIUM')
        kwargs = {'executable_path': local} if local else {}
        browser = playwright.chromium.launch(args=['--no-sandbox'], **kwargs)
        context = browser.new_context(offline=True, viewport={'width': 1320, 'height': 920})
        page = context.new_page()
        errors, remote = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: remote.append(request.url) if request.url.startswith(('http:', 'https:')) else None)
        page.goto(HTML.as_uri())
        check(page.title() == 'Ferryfold — Cross-chain reconciliation', 'entry point')
        check(page.locator('#rows tr').count() == 15, 'default demo')
        for state, count in [('all', '15'), ('received', '7'), ('awaiting', '3'), ('review', '5')]:
            check(text(page, '#bank-count-' + state) == count, 'demo bank ' + state)
        check('2 after cutoff' in text(page, '#scope-line'), 'cutoff exclusions explicit')
        check('6 on time · 1 late' == text(page, '#received-split'), 'matched versus late')
        check('2 in window · 1 window passed' == text(page, '#awaiting-split'), 'awaiting versus late')
        scan(page, 'demo desktop')
        page.locator('[data-bank=review]').click()
        check(page.locator('#filter').input_value() == 'bank:review', 'click path filters ledger')
        check(page.locator('[data-bank=review]').get_attribute('aria-pressed') == 'true', 'path selection exposed')
        check(page.locator('#rows tr').count() == 5, 'review groups')
        check(page.get_by_role('button', name='Evidence for X-107 in eth-arb').is_visible(), 'duplicate remains visible')
        page.get_by_role('button', name='Evidence for X-104 in eth-arb').click()
        check(page.locator('#detail').is_visible(), 'evidence opens')
        check(text(page, '#detail-delta') == 'Receipt minus send: -2.25 USDC (exact decimal).', 'exact discrepancy')
        check('CSV line 5' in text(page, '#detail-rows') and 'CSV line 4' in text(page, '#detail-rows'), 'lines on both sides')
        scan(page, 'evidence dialog')
        page.keyboard.press('Escape')
        check(not page.locator('#detail').is_visible(), 'Esc closes dialog')
        check('Evidence for X-104' in page.evaluate("document.activeElement.getAttribute('aria-label')"), 'focus returns to row')
        for key, state, count in [('received', 'bank:received', 7), ('awaiting', 'bank:awaiting', 3)]:
            page.locator(f'[data-bank={key}]').click()
            check(page.locator('#filter').input_value() == state, key + ' filter')
            check(page.locator('#rows tr').count() == count, key + ' row count')
        page.locator('#filter').select_option('overdue')
        check('X-106' in text(page, '#rows'), 'overdue is distinct')
        page.locator('#clear').click()
        page.locator('#search').fill('eth-arb x-104')
        check(page.locator('#rows tr').count() == 1, 'combined search')
        data = json.loads(export(page, 'json'))
        check(data['groups'][0]['exactDelta'] == '-2.25' and data['reportGroups'] == 1, 'filtered JSON detail')
        rows = list(csv.DictReader(io.StringIO(export(page, 'csv'))))
        check(len(rows) == 1 and rows[0]['message_id'] == 'X-104', 'filtered CSV')
        check(rows[0]['receipt_amount'] == '118.25' and rows[0]['amount_delta'] == '-2.25', 'CSV exact amounts')
        page.locator('#search').fill('nothing at all matches')
        check(page.locator('#csv').is_disabled() and page.locator('#json').is_disabled(), 'empty export disabled')
        check('No IDs' in text(page, '#rows'), 'empty view')
        scan(page, 'empty result')
        page.locator('#open-input').click()
        check(page.locator('#inputs').is_visible(), 'two-input panel visible')
        check(page.evaluate("document.activeElement.id") == 'inputs-title', 'input panel keyboard focus')
        scan(page, 'inputs desktop')
        time = '2026-12-19T11:02:00Z'
        header = 'lane,id,asset,amount,at\n'
        page.locator('#sent').fill('bad,header')
        page.locator('#reconcile').click()
        check('Send ledger' in text(page, '#error'), 'invalid input identifies side')
        check(text(page, '#bank-count-all') == '15', 'invalid import does not clear current report')
        page.locator('#send-file').set_input_files({'name': 'sends.csv','mimeType': 'text/csv',
          'buffer': (header + f'route,=msg-01,USDC,1234567890123456789.00001,{time}\n').encode()})
        page.locator('#receipt-file').set_input_files({'name': 'receipts.csv','mimeType': 'text/csv',
          'buffer': (header + f'route,=msg-01,USDC,1234567890123456789.00002,{time}\n').encode()})
        page.get_by_text('receipts.csv loaded.', exact=False).wait_for()
        check('sends.csv loaded' in text(page, '#send-msg'), 'send file opened')
        page.locator('#asof').fill('2026-12-19T12:00')
        page.locator('#reconcile').click()
        check('Use an ISO UTC timestamp' in text(page, '#error'), 'local time rejected')
        page.locator('#asof').fill('2026-12-19T12:00:00Z')
        page.locator('#minutes').fill('0')
        page.locator('#reconcile').click()
        check('1 to 43,200' in text(page, '#error'), 'window bounds checked')
        page.locator('#minutes').fill('30')
        page.locator('#reconcile').click()
        check(not page.locator('#inputs').is_visible(), 'valid imports close input panel')
        check(page.evaluate("document.activeElement.id") == 'chart-title', 'focus reaches report')
        check(page.locator('#dataset').text_content() == 'Your exports' and text(page, '#bank-count-review') == '1', 'new dataset replaces demo')
        rows = list(csv.DictReader(io.StringIO(export(page, 'csv'))))
        check(rows[0]['message_id'] == "'=msg-01", 'spreadsheet formula neutralization')
        check(rows[0]['amount_delta'] == '+0.00001', 'sub-cent exact delta')
        data = json.loads(export(page, 'json'))
        check(data['groups'][0]['id'] == '=msg-01', 'JSON retains original ID')
        check(data['groups'][0]['sent'][0]['amount'] == '1234567890123456789.00001', 'JSON retains precision')
        page.locator('#open-input').click()
        page.locator('#sent').fill(header + ''.join(f'route,M-{i:03},USDC,0.1,{time}\n' for i in range(64)))
        page.locator('#received').fill(header)
        page.locator('#reconcile').click()
        page.locator('#filter').select_option('bank:awaiting')
        check(page.locator('#rows tr').count() == 25, '25 per page')
        page.locator('#next').click()
        check(text(page, '#page') == '2 / 3', 'pager advances')
        check('M-025' in text(page, '#rows'), 'second page boundary')
        page.locator('#next').click()
        check(page.locator('#rows tr').count() == 14 and page.locator('#next').is_disabled(), 'last page bound')
        check(len(list(csv.DictReader(io.StringIO(export(page, 'csv'))))) == 64, 'export includes future and prior pages')
        page.locator('#prev').click()
        check(text(page, '#page') == '2 / 3', 'previous page')
        page.locator('#demo').click()
        check(page.locator('#dataset').text_content() == 'Synthetic sample', 'reload demo')
        check(not remote, 'no network attempts')
        check(not errors, 'no uncaught browser errors')
        for width in [320, 340, 360, 375, 390, 414, 450, 575, 605, 606, 650, 768, 850, 851, 920, 1040, 1160, 1320, 1536, 1920]:
            page.set_viewport_size({'width': width, 'height': 850})
            check(page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'),
                  f'no body overflow at {width}')
            check(page.locator('#open-input').is_visible(), f'import button at {width}')
            check(page.locator('[data-bank=review]').is_visible(), f'review bank at {width}')
            check(page.locator('#csv').is_visible(), f'export button at {width}')
        page.set_viewport_size({'width': 360, 'height': 820})
        scan(page, 'mobile demo')
        page.locator('[data-bank=review]').click()
        page.get_by_role('button', name='Evidence for X-104 in eth-arb').click()
        check(page.locator('#detail').is_visible(), 'evidence opens on mobile')
        scan(page, 'mobile dialog')
        page.locator('#close-detail').click()
        page.locator('#open-input').click()
        scan(page, 'mobile import')
        check(page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'),
              'mobile import no overflow')
        print(f'{CHECKS} offline Chromium {browser.version} assertions; network requests: {len(remote)}.')
        browser.close()


if __name__ == '__main__':
    run()
