import { expect, test } from '@playwright/test';

const DEMO_URL = 'http://127.0.0.1:4302';

test.describe('Demo-Anwendung mit lokalem Testadapter (simuliert)', () => {
  test('D1. Montage +2 Tage bleibt nach vollständigem Neuladen erhalten', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-reset').click();

    await expect(page.getByTestId('demo-sim-badge')).toBeVisible();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 1');

    // Open Montage dialog and shift +2 days -> Probelauf 16.-18., Endabnahme 19.-21.
    const barA = page.locator('.jantt-task-bar[data-task-id="A"]');
    await expect(barA).toBeVisible();
    await barA.click();
    const dialog = page.getByTestId('ngx-jantt-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('ngx-jantt-input-start').fill('2027-01-12');
    await dialog.getByTestId('ngx-jantt-input-end').fill('2027-01-15');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();

    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');

    // Reload page completely and verify persisted dates & revision
    await page.reload();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');
    await page.locator('.jantt-task-bar[data-task-id="B"]').click();
    await expect(dialog.getByTestId('ngx-jantt-input-start')).toHaveValue('2027-01-16');
    await expect(dialog.getByTestId('ngx-jantt-input-end')).toHaveValue('2027-01-18');
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();
  });

  test('D2. Zweiter Plan (8 AP, Frist 19.02.2027) und Sonderplan im automatischen Lesemodus', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-load-projektplan').click();
    await expect(page.getByTestId('demo-meta-end')).toContainText('19.02.2027');
    await expect(page.getByTestId('ngx-jantt-task-count')).toContainText('8 Aufgaben');
    await expect(page.getByTestId('demo-page-title')).toContainText('Pilotplan');

    // Load unsupported plan -> opens automatically in read-only mode with explanation
    await page.getByTestId('demo-load-unsupported').click();
    await expect(page.getByTestId('ngx-jantt-unsupported-banner')).toBeVisible();
    await expect(page.getByTestId('ngx-jantt-readonly-badge')).toBeVisible();
  });

  test('D3. Simulierte Ablehnung (403), Versionskonflikt (409) und Timeout-Prüfung', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-reset').click();

    // 403 Forbidden simulation
    await page.getByTestId('demo-fault-select').selectOption('forbidden');
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    const dialog = page.getByTestId('ngx-jantt-dialog');
    await dialog.getByTestId('ngx-jantt-input-title').fill('Verbotene Änderung');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('demo-error')).toContainText('403');
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 1');

    // 409 Version conflict simulation -> preserves local draft & loads server state
    await page.getByTestId('demo-fault-select').selectOption('version_conflict');
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    await dialog.getByTestId('ngx-jantt-input-title').fill('Mein Konfliktentwurf');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('demo-conflict-panel')).toBeVisible();
    await expect(page.getByTestId('demo-conflict-panel')).toContainText('Mein Konfliktentwurf');
    await page.getByTestId('demo-conflict-keep-server').click();
    await expect(page.getByTestId('demo-conflict-panel')).toBeHidden();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');

    // Timeout (already committed) -> verify adopts Revision 3 without double save
    await page.getByTestId('demo-fault-select').selectOption('connection_lost_committed');
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    await dialog.getByTestId('ngx-jantt-input-title').fill('Nach Timeout gespeichert');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('demo-timeout-panel')).toBeVisible();
    await page.getByTestId('demo-timeout-verify').click();
    await expect(page.getByTestId('demo-timeout-panel')).toBeHidden();
    await expect(page.getByTestId('demo-status')).toContainText('kein erneutes Senden');
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 3');
  });

  test('D4. Swiss-Light Workspace: Ansichten (Kanban, Aufgaben, Analytics, Notizen), JSON-Editor, Theme & Undo', async ({ page }) => {
    await page.goto(`${DEMO_URL}/?view=gantt&theme=swiss-light`);
    await page.getByTestId('demo-reset').click();

    // Load 9-task Roadmap & Budget template
    await page.getByTestId('demo-load-roadmap').click();
    await expect(page.getByTestId('demo-page-title')).toContainText('Roadmap & Budget');

    // Switch to Kanban and move task R7 to in-progress
    await page.getByTestId('ws-tab-kanban').click();
    await expect(page.getByTestId('ws-kanban-view')).toBeVisible();
    const statusSelect = page.locator('#kanban-status-R7');
    await statusSelect.selectOption('in-progress');
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');

    // Undo reverts revision cleanly
    await page.getByTestId('ws-undo').click();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 3');

    // Tasks view filter
    await page.getByTestId('ws-tab-tasks').click();
    await expect(page.getByTestId('ws-tasks-view')).toBeVisible();

    // Analytics & Monte Carlo simulation
    await page.getByTestId('ws-tab-analytics').click();
    await expect(page.getByTestId('ws-analytics-view')).toBeVisible();
    await page.getByTestId('ws-run-montecarlo').click();
    await expect(page.getByTestId('ws-montecarlo-result')).toBeVisible();

    // Notes view
    await page.getByTestId('ws-tab-notes').click();
    await expect(page.getByTestId('ws-notes-view')).toBeVisible();

    // Toggle JSON split pane & switch theme
    await page.getByTestId('ws-tab-gantt').click();
    await page.getByTestId('ws-toggle-json').click();
    await expect(page.getByTestId('ws-json-valid')).toBeVisible();
    await page.getByTestId('ws-theme-select').selectOption('swiss-dark');
    await expect.poll(() => page.url()).toContain('theme=swiss-dark');
  });

  test('D5. Großprojekt Lastenseilbahn Anden (1 Jahr, 36 Aufgaben, 57 Links) lädt in Timeline & Analytics', async ({ page }) => {
    await page.goto(`${DEMO_URL}/?plan=anden-seilbahn&view=gantt&theme=swiss-light`);
    await expect(page.getByTestId('demo-page-title')).toContainText('Lastenseilbahn Anden');
    await expect(page.getByTestId('demo-meta-end')).toContainText('31.12.2027');
    await expect(page.getByTestId('ngx-jantt-task-count')).toContainText('36 Aufgaben');
    await expect(page.locator('.jantt-task-bar')).toHaveCount(36);

    await page.getByTestId('ws-tab-analytics').click();
    await expect(page.getByTestId('ws-analytics-view')).toContainText('36 / 57');
  });

  test('D6. Regressionen: Dropdowns, Fortschritt, Zoom-Erhalt, Monte-Carlo-Reset, URL-Sync & JSON-Schutz', async ({ page }) => {
    await page.goto(`${DEMO_URL}/?plan=anden-seilbahn&view=gantt&theme=swiss-light`);
    await page.getByTestId('demo-reset').click();

    // 1. Theme select shows active swiss-light (not swiss-dark)
    await expect(page.getByTestId('ws-theme-select')).toHaveValue('swiss-light');

    // 2. Switch Timeline to month zoom, switch to Kanban and back -> zoom persists
    const monthBtn = page.locator('.jantt-scale-btn[data-scale="month"]');
    await monthBtn.click();
    await expect(monthBtn).toHaveClass(/is-active/);

    await page.getByTestId('ws-tab-kanban').click();
    await expect(page.getByTestId('ws-kanban-view')).toBeVisible();

    // 3. Kanban dropdowns reflect each card's real status & reset progress when moved back to not-started
    await expect(page.locator('#kanban-status-A01')).toHaveValue('completed');
    await expect(page.locator('#kanban-status-E02')).toHaveValue('in-progress');
    await expect(page.locator('#kanban-status-P04')).toHaveValue('blocked');
    await expect(page.locator('#kanban-status-P03')).toHaveValue('not-started');

    await page.locator('#kanban-status-E02').selectOption('not-started');
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');

    // Switch back to Timeline -> month zoom preserved
    await page.getByTestId('ws-tab-gantt').click();
    await expect(page.locator('.jantt-scale-btn[data-scale="month"]')).toHaveClass(/is-active/);

    // 4. Tasks table: E02 progress reset to 0%, category filter resets on project switch
    await page.getByTestId('ws-tab-tasks').click();
    await expect(
      page.locator('.ws-table tbody tr', { has: page.getByTestId('tasks-open-E02') })
    ).toContainText('0%');
    await page.locator('.ws-filter-pill', { hasText: 'montage' }).click();

    // 5. Analytics Monte Carlo: realistic probability (~50% on Anden) & resets on project switch
    await page.getByTestId('ws-tab-analytics').click();
    await page.getByTestId('ws-run-montecarlo').click();
    await expect(page.getByTestId('ws-montecarlo-result')).toBeVisible();
    const mcText = (await page.getByTestId('ws-montecarlo-result').textContent()) || '';
    expect(mcText).not.toContain('65%');

    // Switch to Montageplan -> URL updates ?plan=linie-04 & stale Monte Carlo clears
    await page.getByTestId('demo-load-montage').click();
    await expect.poll(() => page.url()).toContain('plan=linie-04');
    await expect(page.getByTestId('ws-montecarlo-result')).toHaveCount(0);

    // 6. Tasks category filter reset automatically on plan switch
    await page.getByTestId('ws-tab-tasks').click();
    await expect(page.locator('.ws-table tbody tr')).toHaveCount(3);

    // 7. JSON editor: no error in read-only mode on Sonderplan, and blocks changing plan.id
    await page.getByTestId('ws-toggle-json').click();
    const ta = page.getByTestId('ws-json-textarea');
    const validJson = JSON.parse(await ta.inputValue());
    validJson.id = 'anderer-plan';
    await ta.fill(JSON.stringify(validJson, null, 2));
    await expect(page.getByTestId('ws-json-invalid')).toBeVisible();
    await expect(page.getByTestId('ws-json-apply')).toBeDisabled();

    await page.getByTestId('demo-load-unsupported').click();
    await expect(page.getByTestId('ws-json-readonly')).toBeVisible();
    await expect(page.getByTestId('ws-json-error')).toHaveCount(0);
  });

  test('D7. Playground-Parität: Canvas + Radar, Kanban-11 & Sortierung, Cards & Leveling, Advanced PM, Notizen & Ctrl+K', async ({ page }) => {
    await page.goto(`${DEMO_URL}/?plan=anden-seilbahn&view=kanban&theme=swiss-light`);
    await page.getByTestId('demo-reset').click();

    // 1. Kanban: Multi-Sort bar, 11-column mode & right slide-over drawer without view switch
    await expect(page.getByTestId('kanban-sort-chip-0')).toBeVisible();
    await page.getByTestId('kanban-mode-all').click();
    await expect(page.getByTestId('kanban-col-waiting')).toBeVisible();
    await page.getByTestId('kanban-mode-core').click();

    await page.getByTestId('kanban-open-A04').click();
    const drawer = page.getByTestId('ngx-jantt-dialog');
    await expect(drawer).toBeVisible();
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(drawerBox!.x).toBeGreaterThan(500);
    expect(page.url()).toContain('view=kanban');
    await page.getByTestId('ngx-jantt-dialog-cancel').click();
    await expect(drawer).toBeHidden();

    // 2. Canvas view + Radar Minimap + Critical Path toggle
    await page.getByTestId('ws-tab-canvas').click();
    await expect(page.getByTestId('ws-canvas-view')).toBeVisible();
    await expect(page.locator('.ws-main-canvas')).toBeVisible();
    await expect(page.getByTestId('ws-canvas-radar')).toBeVisible();
    await page.getByTestId('canvas-toggle-radar').click();
    await expect(page.getByTestId('ws-canvas-radar')).toHaveCount(0);

    // 3. Tasks: Cards view + Resource Leveling preview panel
    await page.getByTestId('ws-tab-tasks').click();
    await page.getByTestId('tasks-layout-cards').click();
    await expect(page.getByTestId('task-grid-card-A01')).toBeVisible();
    await page.getByTestId('tasks-toggle-leveling').click();
    await expect(page.getByTestId('ws-leveling-panel')).toBeVisible();
    await page.getByTestId('leveling-preview-btn').click();
    await expect(page.getByTestId('ws-leveling-preview')).toBeVisible();

    // 4. Health & PM: Essential -> Advanced PM (EVM S-Curve & DCMA Audit)
    await page.getByTestId('ws-tab-analytics').click();
    await page.getByTestId('analytics-mode-advanced').click();
    await expect(page.getByTestId('analytics-advanced-panel')).toBeVisible();
    await expect(page.getByTestId('analytics-scurve')).toBeVisible();

    // 5. Notes: 2-pane sidebar, create note & Markdown preview with mentions
    await page.getByTestId('ws-tab-notes').click();
    await expect(page.getByTestId('note-item-anden-note-1')).toBeVisible();
    await page.getByTestId('notes-new-btn').click();
    await expect(page.getByTestId('notes-body-textarea')).toHaveValue('');
    await page.getByTestId('notes-body-textarea').fill('**Prüfung** mit /A01 und @Bauleitung');
    await page.getByTestId('notes-preview-toggle').click();
    await expect(page.getByTestId('notes-markdown-preview')).toContainText('/A01');

    // 6. Global Focus Filter (Dim vs Hide) & Command Palette (Ctrl+K)
    await page.getByTestId('ws-tab-kanban').click();
    await page.getByTestId('ws-global-search').fill('Windenantrieb');
    await expect(page.getByTestId('kanban-card-A01')).toHaveClass(/is-dimmed/);
    await page.getByTestId('ws-focus-mode-toggle').click();
    await expect(page.getByTestId('kanban-card-A01')).toHaveCount(0);
    await page.getByTestId('ws-clear-filters').click();
    await expect(page.getByTestId('kanban-card-A01')).toBeVisible();

    await page.getByTestId('ws-command-palette-btn').click();
    await expect(page.getByTestId('ws-command-palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ws-command-palette')).toHaveCount(0);
  });

  test('D8. Geteilter #data=-Link öffnet im Lesemodus mit Abhängigkeiten ohne lokalen Speicher zu überschreiben', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-reset').click();

    // Update Montageplan to Revision 2 so we can verify localStorage is not overwritten
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    const dialog = page.getByTestId('ngx-jantt-dialog');
    await dialog.getByTestId('ngx-jantt-input-title').fill('Lokal Gespeichert Rev 2');
    await dialog.getByTestId('ngx-jantt-dialog-save').click();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');

    // Open share modal for the 8-task Pilotplan (has dependencies) and capture #data= URL
    await page.getByTestId('demo-load-projektplan').click();
    await expect(page.getByTestId('ngx-jantt-task-count')).toContainText('8 Aufgaben');
    await page.getByTestId('ws-share-btn').click();
    const shareModal = page.getByTestId('ws-share-modal');
    await expect(shareModal).toBeVisible();
    const shareUrl = await shareModal.locator('input[readonly]').inputValue();
    expect(shareUrl).toContain('#data=');

    // Navigate to the #data= URL directly -> read-only, dependencies rendered, revision 0 snapshot
    await page.goto(shareUrl);
    await expect(page.getByTestId('ngx-jantt-readonly-badge')).toBeVisible();
    await expect(page.getByTestId('ngx-jantt-task-count')).toContainText('8 Aufgaben');
    await expect(page.locator('path.jantt-dep-path').first()).toBeAttached();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 0');

    // Return to normal Montageplan without #data= -> localStorage Revision 2 is completely intact
    await page.goto(DEMO_URL);
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    await expect(dialog.getByTestId('ngx-jantt-input-title')).toHaveValue('Lokal Gespeichert Rev 2');
    await dialog.getByTestId('ngx-jantt-dialog-cancel').click();
  });

  test('D10. Abhängigkeitslinie wird beim Überfahren hervorgehoben, Hover-Karte nutzt die Design-Tokens', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-reset').click();

    const path = page.locator('.jantt-dep-path').first();
    const restingWidth = await path.evaluate((el) => getComputedStyle(el).strokeWidth);
    await page.locator('.jantt-dep-hit').first().dispatchEvent('mouseenter');
    await expect(path).toHaveClass(/is-active/);
    await expect.poll(() => path.evaluate((el) => getComputedStyle(el).strokeWidth)).not.toBe(restingWidth);

    await page.getByTestId('ws-theme-select').selectOption('dark');
    await page.locator('.jantt-task-bar[data-task-id="A"]').hover();
    await expect(page.locator('.jantt-hover-card')).toHaveCSS('color', 'rgb(241, 245, 249)');
  });

  test('D11. Schmales Fenster: Projekttitel und Zoom-Knöpfe werden nicht verdeckt', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`${DEMO_URL}/?plan=linie-04`);
    const title = page.getByTestId('demo-page-title');
    await expect(title).toHaveText('Inbetriebnahme Linie 04');
    // A trial click fails when another element covers the target or it cannot be scrolled into view.
    await title.click({ trial: true });
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.setViewportSize({ width: 760, height: 768 });
    for (const button of await page.locator('.jantt-toolbar-center .jantt-scale-btn').all()) await button.click({ trial: true });
  });

  test('D12. Timeline-Filter liegt über dem Chart, blendet ab oder aus und verliert beim Speichern keine Aufgabe', async ({ page }) => {
    await page.setViewportSize({ width: 1211, height: 900 });
    await page.goto(`${DEMO_URL}?plan=anden-seilbahn`);
    await page.getByTestId('demo-reset').click();
    const bars = page.locator('.jantt-task-bar');
    await expect(bars).toHaveCount(36);

    await page.getByTestId('ws-filters-btn').click();
    const popover = page.getByTestId('ws-filters-popover');
    const covered = await popover.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const points = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => [box.left + box.width * f, box.top + 60 * f]);
      return points.filter(([x, y]) => !el.contains(document.elementFromPoint(x, y))).length;
    });
    expect(covered).toBe(0);
    await page.getByTestId('demo-page-title').click();
    await expect(popover).toBeHidden();

    // Dimmed by default, also after core rebuilt the bars on zoom
    await page.getByTestId('ws-global-search').fill('Seilstatik');
    await expect(page.locator('.jantt-task-bar[data-task-id="E01"]')).toHaveCSS('opacity', '0.35');
    await page.locator('.jantt-scale-btn[data-scale="week"]').first().click();
    await expect(page.locator('.jantt-task-bar[data-task-id="E01"]')).toHaveCSS('opacity', '0.35');
    await expect(page.locator('.jantt-task-bar[data-task-id="E02"]')).toHaveCSS('opacity', '1');

    // Hidden: a drag in the filtered chart still saves the complete plan
    await page.getByTestId('ws-global-search').fill('M08');
    await page.getByTestId('ws-focus-mode-toggle').click();
    await expect(bars).toHaveCount(1);
    await bars.scrollIntoViewIfNeeded();
    const box = (await bars.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId('demo-revision')).toContainText('Revision 2');
    await page.getByTestId('ws-clear-filters').click();
    await expect(bars).toHaveCount(36);
    await page.getByTestId('ws-toggle-json').click();
    await expect(page.getByTestId('ws-json-textarea')).not.toHaveValue(/__ngx/);
    expect((await page.getByTestId('ws-json-textarea').boundingBox())!.height).toBeGreaterThan(400);
  });

  test('D13. Kanban: seltene Status bleiben sichtbar, abgelehnte Änderungen springen zurück, Canvas bleibt beim Plan', async ({ page }) => {
    await page.goto(`${DEMO_URL}?plan=anden-seilbahn&view=kanban`);
    await page.getByTestId('demo-reset').click();
    const cards = page.locator('.kb-card');
    await expect(cards).toHaveCount(36);
    await page.locator('#kanban-status-M08').selectOption('waiting');
    await expect(page.getByTestId('kanban-col-waiting').getByTestId('kanban-card-M08')).toBeVisible();
    await expect(cards).toHaveCount(36);

    await page.getByTestId('demo-fault-select').selectOption('forbidden');
    await page.locator('#kanban-status-M08').selectOption('completed');
    await expect(page.getByTestId('demo-error')).toContainText('403');
    await expect(page.locator('#kanban-status-M08')).toHaveValue('waiting');

    // Digits must not switch the view behind an open dialog
    await page.getByTestId('demo-fault-select').selectOption('forbidden');
    await page.getByTestId('kanban-add-blocked').click();
    await expect(page.getByPlaceholder('z. B. Montageprüfung Phase 2')).toBeFocused();
    await page.keyboard.type('Neu');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ws-quick-task-error')).toContainText('403');
    await page.getByTestId('ws-quick-task-modal').getByRole('button', { name: 'Schließen' }).focus();
    await page.keyboard.press('2');
    await expect(page.getByTestId('ws-kanban-view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('ws-quick-task-modal')).toBeHidden();
    await page.keyboard.press('1');
    await page.setViewportSize({ width: 820, height: 900 });
    expect((await page.locator('.ngx-jantt-canvas-wrap').boundingBox())!.height).toBeLessThan(900);
    await page.setViewportSize({ width: 1366, height: 900 });

    // Scrolling far down stops at the last task, which stays clickable
    await page.keyboard.press('2');
    await page.getByTestId('canvas-toggle-radar').click(); // covers the last bars
    const canvas = page.locator('.ws-main-canvas');
    await canvas.hover();
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 5000);
    const size = (await canvas.boundingBox())!;
    await expect
      .poll(async () => {
        for (let x = 600; x < size.width; x += 8) {
          await page.mouse.move(size.x + x, size.y + size.height - 29);
          if (await page.locator('.ws-canvas-tooltip').isVisible()) return true;
        }
        return false;
      })
      .toBe(true);
  });

  test('D9. i18n (de-AT -> en -> de-AT) und Theme/Density umschalten', async ({ page }) => {
    await page.goto(DEMO_URL);
    await page.getByTestId('demo-reset').click();

    // Light tokens & German (AT) from the browser language by default
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-AT');
    await expect(page.getByTestId('ws-theme-select')).toHaveValue('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).toHaveAttribute('data-jantt-tokens', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await expect(page.getByTestId('ws-tab-gantt')).toHaveCSS('border-radius', '0px');
    await expect(page.getByTestId('ws-tab-gantt')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.getByTestId('ws-global-add-task')).toHaveCSS('border-radius', '0px');
    await expect(page.locator('.jantt-task-bar').first()).toHaveCSS('border-radius', '0px');
    await expect(page.getByTestId('ws-tab-tasks')).toContainText('Aufgaben');
    await expect(page.getByTestId('ngx-jantt-meta-end')).toContainText('Projektende');
    await expect(page.locator('.jantt-scale-btn').first()).toHaveText('Minute');

    // Switch live to English -> updates <html>, tabs, ngx-jantt header, and slide-over dialog
    await page.getByTestId('ws-lang-select').selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('ws-tab-tasks')).toContainText('Tasks');
    await expect(page.getByTestId('ngx-jantt-meta-end')).toContainText('Project end');
    await expect(page.locator('.jantt-scale-btn').first()).toHaveText('minute');
    await page.locator('.jantt-task-bar[data-task-id="A"]').click();
    await expect(page.getByTestId('ngx-jantt-dialog')).toContainText('Save');
    await page.getByTestId('ngx-jantt-dialog-cancel').click();

    // Switch to dark tokens & comfortable density
    await page.getByTestId('ws-theme-select').selectOption('dark');
    await page.getByTestId('ws-density-select').selectOption('comfortable');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'comfortable');
    await expect(page.locator('ngx-jantt')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('ngx-jantt')).toHaveAttribute('data-density', 'comfortable');
    await expect(page.locator('.ws-navbar')).toHaveCSS('background-color', 'rgb(15, 23, 42)');
    await expect(page.locator('.ws-cluster-btn').first()).toHaveCSS('color', 'rgb(241, 245, 249)');

    // Switch back to German (AT)
    await page.getByTestId('ws-lang-select').selectOption('de-AT');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de-AT');
    await expect(page.getByTestId('ws-tab-tasks')).toContainText('Aufgaben');
    await expect(page.getByTestId('ngx-jantt-meta-end')).toContainText('Projektende');
  });
});
