import { expect, test, type Locator, type Page } from '@playwright/test';

const CONSUMER_URL = 'http://127.0.0.1:4301';

async function getPrimaryPlan(page: Page) {
  const raw = await page.getByTestId('consumer-plan-json').textContent();
  return JSON.parse(raw || '{}');
}

async function getSecondChartPlan(page: Page) {
  const raw = await page.getByTestId('consumer-chart2-json').textContent();
  return JSON.parse(raw || '{}');
}

async function dragElementByX(page: Page, locator: Locator, deltaX: number) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element hat keine Bounding-Box für Drag-Vorgang');
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY, { steps: 10 });
  await page.mouse.up();
}

test.describe('Unabhängige Angular-Consumer-Anwendung (ngx-jantt aus .tgz)', () => {
  test('1. Installation, gekapselte Styles, Balken sichtbar und zwei Diagramme unabhängig', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const chart2 = page.getByTestId('consumer-chart-2');

    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();
    const box = await barA.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(40);
    expect(box!.height).toBeGreaterThan(12);

    // Switch primary plan to 8-task Pilotplan (2027-02-19) -> Chart 2 remains unaffected
    await page.getByTestId('btn-plan-second').click();
    await expect(chart1.getByTestId('ngx-jantt-meta-end')).toContainText('2027-02-19');
    await expect(chart1.getByTestId('ngx-jantt-task-count')).toContainText('8 Aufgaben');
    await expect(chart1.locator('.jantt-task-bar')).toHaveCount(8);

    // Chart 2 still shows its own 3-task Montageplan untouched
    await expect(chart2.getByTestId('ngx-jantt-task-count')).toContainText('3 Aufgaben');
    const chart2Plan = await getSecondChartPlan(page);
    expect(chart2Plan.tasks.length).toBe(3);
  });

  test('2. Montage +2 Tage verschiebt Probelauf (16.-18.01.) und Endabnahme (19.-21.01.), Resize liefert 1 Entwurf', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();

    // Measure actual pixel width of 1 day from Montage (4 inclusive days = 2027-01-10..2027-01-13)
    const barBox = (await barA.boundingBox())!;
    const dayWidth = barBox.width / 4;

    // Drag Montage +2 days right
    await dragElementByX(page, barA, Math.round(dayWidth * 2));

    await expect.poll(async () => (await getPrimaryPlan(page)).tasks.find((t: any) => t.id === 'A').start).toBe('2027-01-12');
    const afterDrag = await getPrimaryPlan(page);
    expect(afterDrag.tasks.find((t: any) => t.id === 'A')).toMatchObject({ start: '2027-01-12', end: '2027-01-15' });
    expect(afterDrag.tasks.find((t: any) => t.id === 'B')).toMatchObject({ start: '2027-01-16', end: '2027-01-18' });
    expect(afterDrag.tasks.find((t: any) => t.id === 'C')).toMatchObject({ start: '2027-01-19', end: '2027-01-21' });

    const countBeforeResize = Number(await page.getByTestId('plan-change-count').textContent());

    // Resize Montage right handle +1 day -> exactly 1 planChange
    const resizeHandle = barA.locator('.jantt-resize-handle:not(.is-start)');
    await expect(resizeHandle).toBeAttached();
    await dragElementByX(page, resizeHandle, Math.round(dayWidth));

    await expect.poll(async () => Number(await page.getByTestId('plan-change-count').textContent())).toBe(countBeforeResize + 1);
    const afterResize = await getPrimaryPlan(page);
    expect(afterResize.tasks.find((t: any) => t.id === 'A').end).toBe('2027-01-16');
    expect(afterResize.tasks.find((t: any) => t.id === 'B')).toMatchObject({ start: '2027-01-17', end: '2027-01-19' });
    expect(afterResize.tasks.find((t: any) => t.id === 'C')).toMatchObject({ start: '2027-01-20', end: '2027-01-22' });

    // Chart 2 remained completely unaffected
    const chart2Plan = await getSecondChartPlan(page);
    expect(chart2Plan.tasks.find((t: any) => t.id === 'A').start).toBe('2027-01-10');
  });

  test('3. Farbe wechseln, Link hinzufügen/entfernen, neue Aufgabe abbrechen ohne Datenverlust', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();

    // Open dialog on A, change color to #E11D48, save
    await barA.click();
    const dialog = chart1.getByTestId('ngx-jantt-dialog');
    await expect(dialog).toBeVisible();
    await expect(chart1.locator('.jantt-sidebar-drawer')).toHaveCount(0);

    await dialog.getByTestId('ngx-jantt-swatch-E11D48').click();
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog).toBeHidden();

    const afterColor = await getPrimaryPlan(page);
    expect(afterColor.tasks.find((t: any) => t.id === 'A').color).toBe('#E11D48');
    expect(afterColor.tasks.find((t: any) => t.id === 'B').color).toBe('#365DC3');
    expect(afterColor.tasks.find((t: any) => t.id === 'C').color).toBe('#B45309');

    // Open C, add link A -> C, verify L1 and L2 keep their IDs
    await chart1.locator('.jantt-task-bar[data-task-id="C"]').click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('ngx-jantt-pred-A').check();
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog).toBeHidden();

    const afterAddLink = await getPrimaryPlan(page);
    expect(afterAddLink.links.find((l: any) => l.source === 'A' && l.target === 'B').id).toBe('L1');
    expect(afterAddLink.links.find((l: any) => l.source === 'B' && l.target === 'C').id).toBe('L2');
    expect(afterAddLink.links.find((l: any) => l.source === 'A' && l.target === 'C')).toBeTruthy();

    // Remove link A -> C again; L1 and L2 stay untouched
    await chart1.locator('.jantt-task-bar[data-task-id="C"]').click();
    await dialog.getByTestId('ngx-jantt-pred-A').uncheck();
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog).toBeHidden();

    const afterRemoveLink = await getPrimaryPlan(page);
    expect(afterRemoveLink.links.map((l: any) => l.id)).toEqual(['L1', 'L2']);

    // Create new task and cancel -> zero orphaned tasks
    const countBeforeCancel = Number(await page.getByTestId('plan-change-count').textContent());
    await chart1.getByTestId('ngx-jantt-add-task').click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('ngx-jantt-input-title').fill('Wird abgebrochen');
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();
    await expect(dialog).toBeHidden();

    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(countBeforeCancel);
    expect((await getPrimaryPlan(page)).tasks.length).toBe(3);
  });

  test('4. Ungültige Eingaben: Zyklus, Fristüberschreitung, gesperrter Nachfolger und ablehnende Host-Regel', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const dialog = chart1.getByTestId('ngx-jantt-dialog');
    await expect(chart1.locator('.jantt-task-bar[data-task-id="A"]')).toBeVisible();

    // 4a. Cycle: set Endabnahme (C) as predecessor of Montage (A)
    await chart1.locator('.jantt-task-bar[data-task-id="A"]').click();
    await dialog.getByTestId('ngx-jantt-pred-C').check();
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog.getByTestId('ngx-jantt-dialog-error')).toBeVisible();
    await expect(page.getByTestId('last-failure-code')).toHaveText('CYCLE_DETECTED');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();

    // 4b. Exceed project end (2027-01-29)
    await chart1.locator('.jantt-task-bar[data-task-id="C"]').click();
    await dialog.getByTestId('ngx-jantt-input-end').fill('2027-02-05');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('last-failure-code')).toHaveText('PROJECT_END_EXCEEDED');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();

    // 4c. Locked successor: load locked plan (B is locked), push A into B -> LOCKED_TASK_CONFLICT
    await page.getByTestId('btn-plan-locked').click();
    await expect(chart1.getByTestId('ngx-jantt-title')).toContainText('gesperrt');
    await chart1.locator('.jantt-task-bar[data-task-id="A"]').click();
    await dialog.getByTestId('ngx-jantt-input-start').fill('2027-01-12');
    await dialog.getByTestId('ngx-jantt-input-end').fill('2027-01-15');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('last-failure-code')).toHaveText('LOCKED_TASK_CONFLICT');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();

    // 4d. Custom rejecting host rule
    await page.getByTestId('btn-plan-montage').click();
    await page.getByTestId('chk-reject-rule').check();
    await chart1.locator('.jantt-task-bar[data-task-id="A"]').click();
    await dialog.getByTestId('ngx-jantt-input-title').fill('Montage geändert');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('last-failure-code')).toHaveText('CUSTOM_RULE_REJECTED');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
  });

  test('5. Lange Terminkette (6x30 Aufgaben) und Projektgrenzen im installierten Paket', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    await page.getByTestId('btn-run-chain-check').click();
    const raw = await page.getByTestId('chain-summary').textContent();
    const summary = JSON.parse(raw || '{}');
    expect(summary.chainResults).toHaveLength(6);
    for (const r of summary.chainResults) {
      expect(r.ok).toBe(true);
      expect(r.end).toBe('2027-01-29');
    }
    expect(summary.febOk).toBe(true);
    expect(summary.tightRejected).toBe(true);
  });

  test('6. Lebenszyklus (10 Ansichtswechsel), Tastatur, eigener Host-Dialog, readOnly und saving', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const toggleBtn = page.getByTestId('btn-toggle-view');

    // Toggle view 10 times (20 clicks = hide+show x10)
    for (let i = 0; i < 10; i += 1) {
      await toggleBtn.click();
      await toggleBtn.click();
    }

    const chart1 = page.getByTestId('consumer-chart-1');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();

    // Click opens exactly 1 dialog and fires 1 taskSelected
    await barA.click();
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toHaveCount(1);
    await expect(page.getByTestId('task-selected-count')).toHaveText('1');
    await chart1.getByTestId('ngx-jantt-dialog-cancel').click();
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toHaveCount(0);

    // Keyboard Enter on bar opens exactly 1 dialog
    await barA.focus();
    await page.keyboard.press('Enter');
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toHaveCount(1);
    await expect(page.getByTestId('task-selected-count')).toHaveText('2');
    await chart1.getByTestId('ngx-jantt-dialog-cancel').click();
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toHaveCount(0);

    // Host dialog mode: internal dialog stays closed, host dialog opens
    await page.getByTestId('chk-host-dialog').check();
    await barA.click();
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toHaveCount(0);
    await expect(page.getByTestId('consumer-host-dialog')).toBeVisible();
    await page.getByTestId('consumer-host-dialog-close').click();
    await page.getByTestId('chk-host-dialog').uncheck();

    // readOnly blocks writes while details stay readable
    await page.getByTestId('chk-readonly').check();
    await expect(chart1.getByTestId('ngx-jantt-add-task')).toBeDisabled();
    await barA.click();
    await expect(chart1.getByTestId('ngx-jantt-dialog')).toBeVisible();
    await expect(chart1.getByTestId('ngx-jantt-dialog-save')).toHaveCount(0);
    await chart1.getByTestId('ngx-jantt-dialog-cancel').click();
    await page.getByTestId('chk-readonly').uncheck();

    // saving blocks writes
    await page.getByTestId('chk-saving').check();
    await expect(chart1.getByTestId('ngx-jantt-saving-badge')).toBeVisible();
    await expect(chart1.getByTestId('ngx-jantt-add-task')).toBeDisabled();
  });

  test('7. Lastmessung: 500 Aufgaben und 750 gültige Verknüpfungen', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    await expect(chart1.locator('.jantt-task-bar[data-task-id="A"]')).toBeVisible();

    const startMs = Date.now();
    await page.getByTestId('btn-plan-large').click();
    await expect(chart1.getByTestId('ngx-jantt-task-count')).toContainText('500 Aufgaben');
    await expect(chart1.locator('.jantt-task-bar').first()).toBeVisible();
    const renderDurationMs = Date.now() - startMs;

    const largePlan = await getPrimaryPlan(page);
    expect(largePlan.tasks.length).toBe(500);
    expect(largePlan.links.length).toBe(750);
    console.log(`[BENCHMARK] 500 Aufgaben / 750 Links gerendert in ${renderDurationMs} ms (Chromium)`);
    expect(renderDurationMs).toBeLessThan(10_000);
  });

  test('8. Link per Maus ziehen (Port zu Port) und per Klick auf Verbindungslinie entfernen', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    const barC = chart1.locator('.jantt-task-bar[data-task-id="C"]');
    await expect(barA).toBeVisible();
    await expect(barC).toBeVisible();

    // Hover barA so right link port is active, then drag wire to barC
    await barA.hover();
    const outPortA = barA.locator('.jantt-link-port-right');
    await expect(outPortA).toBeAttached();
    const fromBox = (await outPortA.boundingBox())!;
    const toBox = (await barC.boundingBox())!;

    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(toBox.x + 10, toBox.y + toBox.height / 2, { steps: 12 });
    await page.mouse.up();

    // Verify A -> C link was created and L1/L2 preserved their IDs
    await expect.poll(async () => {
      const plan = await getPrimaryPlan(page);
      return Boolean(plan.links.find((l: any) => l.source === 'A' && l.target === 'C'));
    }).toBe(true);

    const afterLinkDrag = await getPrimaryPlan(page);
    expect(afterLinkDrag.links.find((l: any) => l.source === 'A' && l.target === 'B')?.id).toBe('L1');
    expect(afterLinkDrag.links.find((l: any) => l.source === 'B' && l.target === 'C')?.id).toBe('L2');

    // Remove the A -> C dependency: click the link, then confirm
    const point = await chart1
      .locator('path.jantt-dep-hit[data-from="A"][data-to="C"]')
      .evaluate((el: SVGPathElement) => {
        const { x, y } = el.getPointAtLength(el.getTotalLength() * 0.35).matrixTransform(el.getScreenCTM()!);
        return { x, y };
      });
    await page.mouse.click(point.x, point.y);
    await chart1.getByRole('button', { name: /^Abhängigkeit entfernen/ }).click();

    await expect.poll(async () => {
      const plan = await getPrimaryPlan(page);
      return plan.links.map((l: any) => l.id);
    }).toEqual(['L1', 'L2']);
  });

  test('9. Ablehnung direkt beim Ziehen im Diagramm (Projektende & gesperrter Nachfolger)', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const barC = chart1.locator('.jantt-task-bar[data-task-id="C"]');
    await expect(barC).toBeVisible();

    const boxC = (await barC.boundingBox())!;
    const dayWidth = boxC.width / 3; // Endabnahme is 3 inclusive days (17.-19.01.)

    // 9a. Drag Endabnahme +12 days right -> exceeds meta.end 2027-01-29 -> rejected, no planChange
    await dragElementByX(page, barC, Math.round(dayWidth * 12));
    await expect(page.getByTestId('last-failure-code')).toHaveText('PROJECT_END_EXCEEDED');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
    expect((await getPrimaryPlan(page)).tasks.find((t: any) => t.id === 'C').end).toBe('2027-01-19');

    // 9b. Locked successor plan: drag Montage +2 days into locked Probelauf -> LOCKED_TASK_CONFLICT
    await page.getByTestId('btn-plan-locked').click();
    await expect(chart1.getByTestId('ngx-jantt-title')).toContainText('gesperrt');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    const boxA = (await barA.boundingBox())!;
    await dragElementByX(page, barA, Math.round((boxA.width / 4) * 2));

    await expect(page.getByTestId('last-failure-code')).toHaveText('LOCKED_TASK_CONFLICT');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);
    expect((await getPrimaryPlan(page)).tasks.find((t: any) => t.id === 'A').start).toBe('2027-01-10');
  });

  test('10. Sperrschutz, Leer-Titel-Hinweis im Dialog und Fokus-Rückkehr beim Schließen', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart1 = page.getByTestId('consumer-chart-1');
    const barA = chart1.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();

    // Lock toggle button on task bar must be hidden when canEditLocks is false
    const lockBtnOnBar = barA.locator('.jantt-task-lock-btn');
    await expect(lockBtnOnBar).toHaveCount(1);
    await expect(lockBtnOnBar).toBeHidden();

    // Open dialog via keyboard from barA, verify lock checkbox disabled & empty title shows error
    await barA.focus();
    await page.keyboard.press('Enter');
    const dialog = chart1.getByTestId('ngx-jantt-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('ngx-jantt-input-locked')).toBeDisabled();

    await dialog.getByTestId('ngx-jantt-input-title').fill('   ');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog.getByTestId('ngx-jantt-dialog-error')).toContainText('Titel');
    expect(Number(await page.getByTestId('plan-change-count').textContent())).toBe(0);

    // Press Escape -> dialog closes and focus returns to barA
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(barA).toBeFocused();
  });

  test('11. Standalone [theme]="swiss-dark" färbt Header & Host dunkel und [(plan)] speichert lokal', async ({ page }) => {
    await page.goto(CONSUMER_URL);
    const chart2 = page.getByTestId('consumer-chart-2');
    const ngxHost2 = chart2.locator('ngx-jantt');
    const header2 = chart2.getByTestId('ngx-jantt-header');

    await page.getByTestId('chk-chart2-dark').check();
    await expect(ngxHost2).toHaveAttribute('data-ngx-jantt-theme', 'swiss-dark');
    await expect(ngxHost2).toHaveAttribute('data-ngx-jantt-mode', 'dark');

    const bgColor = await header2.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgColor).not.toBe('rgb(248, 250, 252)');

    // Edit Chart 2 via two-way [(plan)] binding
    await chart2.getByTestId('ngx-jantt-add-task').click();
    const dialog2 = chart2.getByTestId('ngx-jantt-dialog');
    await dialog2.getByTestId('ngx-jantt-input-title').fill('Two-Way Consumer Task');
    await dialog2.getByTestId('ngx-jantt-dialog-save').click();
    await expect(dialog2).toBeHidden();

    const chart2Plan = await getSecondChartPlan(page);
    expect(chart2Plan.tasks.length).toBe(4);
    expect(chart2Plan.tasks[3].title).toBe('Two-Way Consumer Task');
  });
});
