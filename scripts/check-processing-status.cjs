const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const server = require('./browser-test-server.cjs').createServer();

(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
    const base = process.env.QA_ORIGIN || `http://127.0.0.1:${server.address().port}`;
    const screenshots = 'tmp/processing-status051';
    fs.mkdirSync(screenshots, { recursive: true });
    const widths = process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 768, 1024, 1440];
    for (const width of widths) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: width <= 600 ? 844 : 900 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      let modelRequests = 0;
      await page.route('**/api/analyze', route => { modelRequests++; return route.abort(); });
      await page.addInitScript(theme => {
        localStorage.setItem('ai_vocab_tool_offline_mode', '1');
        localStorage.setItem('ai_vocab_tool_theme', theme);
        localStorage.setItem('lexi-learning-help-v1:offline', JSON.stringify({ version: 1, welcome: 'never', tours: {} }));
      }, theme);
      await page.goto(base + '/processing');
      const saved = await page.evaluate(async () => {
        await appReady;
        await cloudInitPromise;
        await SceneAITasks.ready;
        const at = new Date().toISOString();
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 270;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#203531';
        ctx.fillRect(0, 0, 480, 270);
        ctx.fillStyle = 'white';
        ctx.font = '28px sans-serif';
        ctx.fillText('Follow the trail.', 90, 198);
        const photo = new File([await new Promise(resolve => canvas.toBlob(resolve))], 'first.png', { type: 'image/png' });
        const ref = await SceneData.putFile(photo);
        const scene = (id, quote, sourceTitle) => SceneData.normalizeScene({ id, groupId:id, title: quote, quote, translation: '合成译文。', sourceTitle, media: [ref], createdAt: at });
        const batch = scene('batch-first', 'Follow the trail.', '山中旅途');
        const another = scene('batch-second', 'Stay on the path.', '山中旅途');
        const unrelated = scene('other-scene', 'Wait by the lake.', '湖畔故事');
        SceneUI.collectScenes([batch, another, unrelated], 'local');
        const profile = { id: 'retired', model: 'fixture', apiUrl: 'https://retired.example/v1/chat/completions', apiKey: 'fixture' };
        const detached = await SceneAITasks.create(profile, unrelated, {});
        await SceneAITasks.update('local', detached.id, { state: 'reviewed', bound: { groupId: unrelated.groupId }, result: { title: '历史已保存' } });
        await SceneAITasks.create(profile, batch, {});
        const receipt = (id, state, name, value = batch) => ({ id, name, state, scene: value, createdAt: at, updatedAt: at, submitted: [], outputs: state === 'complete' ? [value.groupId] : [] });
        const rows = [
          receipt('p1', 'ready', '刚导入的截图.png'),
          {...receipt('p2', 'error', '分析失败的截图.png'), error: '读取字幕失败，可重新处理。'},
          receipt('p3', 'complete', '第一张已生成的场景.png'),
          receipt('p4', 'complete', '第二张已生成的场景：一段用于检查窄屏换行的长标题.png', another)
        ];
        await LearningStore.atomic('local', ['processing:inbox:v1'], () => ({
          writes: [['processing:inbox:v1', { version: 1, rows, runs: [{ id: 'test-batch', ids: ['p3', 'p4'] }] }]]
        }));
        return { imageId: ref.id, detachedId: detached.id };
      });
      const tab = key => page.locator(`[data-processing-tab="${key}"]`);
      const rows = page.locator('[data-processing-row]');
      for (const [key, count] of [['ready', 1], ['repair', 1], ['running', 1], ['review', 3]]) {
        await tab(key).click();
        await page.waitForFunction(({ key, count }) => document.querySelector(`[data-processing-tab="${key}"] small`).textContent === String(count)
          && document.querySelectorAll('[data-processing-row]').length === count, { key, count });
      }
      const filters = page.locator('[data-processing-filter]');
      const batchMenu = page.locator('[data-processing-batch-menu]');
      await filters.click();
      await page.getByRole('menuitem', {name:'只看本批', exact:true}).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-processing-row]').length === 2);
      await page.screenshot({ path: `${screenshots}/review-${width}-${theme}.png` });
      assert.equal(await page.locator('[data-processing-import]').evaluate(button => {
        const text = [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getClientRects().length;
      }), 1, 'import label does not split');
      const layout = await page.locator('[data-processing-tab]').evaluateAll(items => items.map(item => {
        const { top, left, right, width } = item.getBoundingClientRect();
        return { top, left, right, width };
      }));
      assert.equal(new Set(layout.map(item => item.top)).size, 1, 'status tabs remain aligned on one row');
      if (width >= 768) {
        assert.ok(layout.at(-1).right - layout[0].left < 390, 'desktop statuses stay together instead of being spread across the page');
        assert.ok(layout.every(item => item.width < 100), 'desktop active underline stays with its label');
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
      assert.ok((await rows.first().boundingBox()).y < (width <= 600 ? 340 : 395), 'first result has a short path from the heading');
      if (width === 390) {
        await batchMenu.click();
        await page.getByRole('menuitem', {name:'整理本批来源', exact:true}).click();
        const directory = page.locator('dialog.source-directory[open]');
        await directory.getByText('本批场景 · 2 个', {exact:true}).waitFor();
        assert.equal(await directory.getByText('湖畔故事', {exact:true}).count(), 0);
        assert.equal(await directory.getByText('补全缺失来源', {exact:true}).count(), 0);
        await page.keyboard.press('Escape');
        await directory.waitFor({ state: 'hidden' });
        await batchMenu.click();
        await page.getByRole('menuitem', {name:'学习本批', exact:true}).click();
        await page.locator('[data-study-scope-reset]').waitFor();
        assert.equal(await page.locator('[data-study-target]').count(), 2);
        assert.equal(await page.locator('[data-study-target]:checked').count(), 0);
        await page.locator('[data-study-scope-reset]').click();
        assert.equal(await page.locator('[data-study-target]').count(), 3);
        await page.locator('[data-study-processing]').click();
        await page.locator('[data-processing-review-selected]').waitFor({state:'hidden'});
      }
      await rows.first().locator('[data-processing-select]').check();
      await page.waitForFunction(() => document.querySelector('[data-processing-all]').indeterminate);
      await rows.last().locator('[data-processing-select]').check();
      await page.getByRole('button', {name:'核对完成 2 项', exact:true}).waitFor();
      assert.equal(await page.locator('[data-processing-all]').isChecked(), true);
      if (width === 320) await page.screenshot({ path: `${screenshots}/selected-${width}-${theme}.png` });
      await page.locator('[data-processing-review-selected]').click();
      await page.getByRole('button', {name:'清理已选', exact:true}).click();
      await page.getByRole('heading', {name:'没有待核对的结果'}).waitFor();
      if (width === 390) await page.screenshot({ path: `${screenshots}/empty-${width}-${theme}.png` });
      await filters.click();
      await page.getByRole('menuitem', {name:'取消只看本批', exact:true}).click();
      const legacy = page.locator(`[data-processing-row="record:${saved.detachedId}"]`);
      await legacy.getByRole('button', {name:'核对完成', exact:true}).click();
      await page.getByRole('heading', {name:'没有待核对的结果'}).waitFor();
      await page.reload();
      await tab('review').click();
      await page.getByRole('heading', {name:'没有待核对的结果'}).waitFor();
      await page.getByRole('button', {name:'处理记录更多操作'}).click();
      await page.getByText('查看已清理', {exact:true}).click();
      await legacy.getByRole('button', {name:'移回待办', exact:true}).click();
      await tab('review').click();
      await legacy.waitFor();
      const data = await page.evaluate(async id => ({
        scenes: SceneUI.sceneGroups().length,
        media: (await SceneData.getFile(id))?.blob.size,
        archived: (await ProcessingPage.read()).rows.filter(row => row.state === 'archived').length
      }), saved.imageId);
      assert.equal(data.scenes, 3);
      assert.ok(data.media > 0);
      assert.equal(data.archived, 2);
      assert.equal(modelRequests, 0);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}/${theme}: statuses, review and archive, reload, restore, retained media`);
      await context.close();
    }
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
