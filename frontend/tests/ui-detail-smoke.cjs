/* Local-only UI checks. All API calls are intercepted; no customer data is used. */
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')

async function run(chromium) {
  const baseURL = process.env.UI_TEST_URL || 'http://127.0.0.1:3002'
  assert(['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname), 'UI tests must run against a local server')
  console.log('Starting isolated browser for local fixture tests')
  const browser = await chromium.launch({ headless: true, ...(process.env.UI_TEST_BROWSER ? { executablePath: process.env.UI_TEST_BROWSER } : {}) })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addInitScript(() => localStorage.setItem('access_token', 'local-ui-fixture-only'))
  const messages = Array.from({ length: 30 }, (_, index) => ({
    id: index + 1, contact_id: 1, message: `Fixture message ${index + 1}. Please send more details about the property in Lekki.`,
    sent_at: new Date(Date.UTC(2026, 11, 14, 10, index)).toISOString(),
    author_type: index % 2 ? 'bot' : 'human', image_url: null,
  }))
  messages[4].message = 'https://example.test/' + 'long-property-reference-'.repeat(15)
  const contact = { id: 1, name: 'Alex · Example customer with a long display name', phone: null,
    is_bot_activated: true, is_replies_activated: true, review_mode: 'SOFT_REVIEW', chat_state: 'QUALIFIED',
    last_message_received: messages[29].sent_at, crm_appointment_at: null, state_change_reason: 'Customer asked for property photos.' }
  const events = [{ id: 1, job_type: 'reply', status: 'failed', attempt: 2, max_attempts: 3, started_at: messages[29].sent_at, error_message: 'Fixture provider failure' }]
  const lead = { id: 1, name: contact.name, status: 'qualified', qual_score: 8.5, phone: null, email: 'example@example.test', location_state: 'Lagos', address: 'Lekki', source: 'Facebook', website: 'https://example.test', notes: 'Requested photos and an inspection.', is_bot_activated: true, contact_id: 1, contact_operation: { chat_state: 'QUALIFIED', needs_review: true, automation_events: events } }
  const accounts = [{ id: 1, platform: 'facebook', name: 'Example property agency with a long Page name', external_id: '12345678901234567890', page_id: '12345678901234567890', username: 'example-agency', is_active: true, subscribed_at: '2026-01-01', token_expires_at: '2020-01-01', created_at: '2026-01-01', last_error: 'Fixture expired access' }]
  let role = 'owner', failReads = false, failSend = false, sendCount = 0, deleteCount = 0, aiCount = 0, toggleCount = 0, reads = 0
  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const apiPath = url.pathname.replace(/^\/api\/v1/, '')
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) })
    if (apiPath === '/auth/me') return json({ id: 1, company_id: 1, role, full_name: 'Test owner', status: 'active', company: { id: 1, name: 'Fixture workspace', is_bot_activated: true } })
    if (apiPath.includes('/notifications')) return json({ items: [], unread: 0 })
    if (apiPath === '/companies/1/contacts/1/messages' || apiPath === '/companies/1/leads/1') {
      reads++
      if (failReads) return json({ message: 'Fixture service unavailable' }, 503)
      return json(apiPath.endsWith('/messages') ? { contact, messages } : { lead, messages })
    }
    if (apiPath.endsWith('/operations')) return json({ events, transitions: [] })
    if (apiPath.endsWith('/send') || apiPath.endsWith('/message')) {
      sendCount++
      if (failSend) return json({ message: 'Fixture send failed' }, 503)
      return json({ success: true })
    }
    if (apiPath.endsWith('/ai-message')) { aiCount++; return json({ success: true }) }
    if (apiPath.endsWith('/bot-toggle')) { toggleCount++; lead.is_bot_activated = !lead.is_bot_activated; return json({ success: true }) }
    if (apiPath === '/social/companies/1/accounts') return json(accounts)
    if (apiPath === '/social/companies/1/accounts/1' && request.method() === 'DELETE') { deleteCount++; accounts[0].is_active = false; return json({ success: true }) }
    if (url.origin === new URL(baseURL).origin && !url.pathname.startsWith('/api/')) return route.continue()
    return route.abort() // Fail closed: never contact a live API or external media service.
  })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120000)
  console.log('Browser ready; loading local detail screens')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const output = path.resolve(__dirname, '../../output/ui-detail-qa')
  await fs.mkdir(output, { recursive: true })
  const waitFor = async fn => {
    for (let i = 0; i < 80; i++) { if (await fn()) return; await page.waitForTimeout(100) }
    throw new Error('Condition did not become true')
  }
  try {
    for (const pathname of ['/contacts/1', '/buyer-finder/1', '/settings/social']) {
      await page.goto(baseURL + pathname)
      await page.getByRole('heading', { level: 1 }).waitFor()
      for (const width of [360, 390, 430, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        const overflow = await page.evaluate(() => {
          const main = document.querySelector('main')
          return { document: document.documentElement.scrollWidth > innerWidth + 1, main: main.scrollWidth > main.clientWidth + 1 }
        })
        assert.deepEqual(overflow, { document: false, main: false }, `${pathname} overflow at ${width}`)
        if (width === 390 || width === 1440) await page.screenshot({ path: path.join(output, `${pathname.replaceAll('/', '-')}-${width}.png`) })
      }
      console.log(`PASS six responsive widths: ${pathname}`)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(baseURL + '/contacts/1')
    const history = page.getByLabel('Message history')
    await history.waitFor()
    await history.evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')) })
    await page.getByLabel('Your reply').fill('Keep my draft')
    messages.push({ ...messages[0], id: 31, message: 'New fixture message', sent_at: '2026-12-14T12:00:00Z' })
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.getByRole('button', { name: /New messages/ }).waitFor()
    assert.equal(await history.evaluate(element => element.scrollTop), 0, 'Refresh moved the reading position')
    assert.equal(await page.getByLabel('Your reply').inputValue(), 'Keep my draft')
    await page.getByRole('button', { name: /New messages/ }).click()
    assert(await history.evaluate(element => element.scrollTop > 0))
    failSend = true
    await page.getByRole('button', { name: 'Send reply' }).click()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByLabel('Your reply').inputValue(), 'Keep my draft')
    assert.equal(sendCount, 1)
    failSend = false
    await page.getByRole('button', { name: 'Send reply' }).click()
    await waitFor(async () => await page.getByLabel('Your reply').inputValue() === '')
    assert.equal(sendCount, 2)
    failReads = true
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert(await history.isVisible(), 'A refresh failure removed the conversation')
    failReads = false
    console.log('PASS stable scroll, new-message cue, draft recovery, send feedback, refresh failure')

    await page.goto(baseURL + '/buyer-finder/1')
    await page.getByRole('button', { name: 'Request an AI message', exact: true }).click()
    assert.equal(aiCount, 0)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(aiCount, 0)
    await page.getByRole('button', { name: 'Pause lead AI' }).click()
    assert.equal(toggleCount, 0)
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByRole('button', { name: 'Enable lead AI' }).waitFor()
    assert.equal(toggleCount, 1)
    console.log('PASS AI action confirmation and saved preference')

    await page.goto(baseURL + '/settings/social')
    await page.getByText('Needs attention', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
    assert.equal(deleteCount, 0)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(deleteCount, 0)
    await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm disconnect' }).click()
    await page.getByText('Disconnected', { exact: true }).waitFor()
    assert.equal(deleteCount, 1)
    await page.getByRole('button', { name: /Advanced manual connection/ }).click()
    assert(await page.getByLabel('External account ID', { exact: true }).isVisible())
    role = 'agent'
    await page.reload()
    await page.getByText(/Ask your workspace owner/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Connect with Facebook' }).count(), 0)
    console.log('PASS connection health, disconnect confirmation, accessible manual fields, owner-only actions')
    assert.deepEqual(errors, [], 'Browser runtime errors')
    console.log(`PASS complete; ${reads} fixture detail reads; screenshots: ${output}`)
  } catch (error) {
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
    console.error('Failed at local URL:', page.url())
    throw error
  } finally { await browser.close() }
}

module.exports = { run }
if (require.main === module) {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
  run(chromium).catch(error => { console.error(error); process.exitCode = 1 })
}
