import { expect, test } from '@playwright/test';

test.describe('TrustMesh end-to-end judge walkthrough', () => {
  test('completes all 4 scenarios, editable input, freeze substitution, step-through stop, and reload persistence', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. First screen opens directly into populated workspace with required headline & buttons
    await expect(
      page.getByRole('heading', { name: 'Can three agents produce a report you can trust?' })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Run verified report', exact: true })
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Impersonation' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fake reviews' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bad work' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Stop run' })).toBeVisible();

    // 2. Run verified report (default qty 2 -> $105.00, top region North)
    await page.getByRole('button', { name: 'Run verified report', exact: true }).click();
    await expect(page.getByTestId('verified-net-revenue')).toHaveText('$105.00');
    await expect(page.getByTestId('verified-top-region')).toHaveText('North');
    await expect(page.getByTestId('scenario-result-card')).toContainText('Verified');

    // 3. Edit synthetic quantity ORD-101 from 2 to 4 and rerun -> $135.00, top region East
    const qtyInput = page.getByLabel('Editable ORD-101 quantity');
    await qtyInput.fill('4');
    await page.getByRole('button', { name: 'Apply & run verified report' }).click();
    await expect(page.getByTestId('verified-net-revenue')).toHaveText('$135.00');
    await expect(page.getByTestId('verified-top-region')).toHaveText('East');

    // 3b. P1.2: Typing a refund question switches to refund_impact_by_region; unsupported question stops safely
    await page.getByLabel('Short synthetic question').fill('Which region has the highest refund impact?');
    await page.getByRole('button', { name: 'Apply & run verified report' }).click();
    await expect(page.getByTestId('steward-plan-summary')).toContainText('refund_impact_by_region');
    await expect(page.getByTestId('verified-financial-summary')).toContainText(
      'Verified · deterministic from SQL numbers'
    );

    await page.getByLabel('Short synthetic question').fill('Predict Q4 stock prices for tech companies');
    await page.getByRole('button', { name: 'Apply & run verified report' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText(
      'unsupported business question'
    );

    // Restore a supported question for subsequent runs
    await page.getByLabel('Business goal plan').selectOption('regional_net_revenue');

    // 4. Freeze preferred analyst (Analyst Nova) and prove Analyst Vega wins discovery
    await page.getByRole('button', { name: 'Freeze Analyst Nova' }).click();
    await expect(page.getByRole('button', { name: 'Unfreeze Analyst Nova' })).toBeVisible();
    await page.getByRole('button', { name: 'Run verified report', exact: true }).click();
    await expect(page.getByText('Why selected? · analyst → analyst-vega')).toBeVisible();

    // Unfreeze Nova for clean attack runs
    await page.getByRole('button', { name: 'Unfreeze Analyst Nova' }).click();

    // 5. Impersonation attack
    await page.getByRole('button', { name: 'Impersonation' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText(
      'Impersonation blocked'
    );
    await expect(page.getByTestId('victim-score-delta')).toContainText('(+0)');

    // 6. Fake reviews attack
    await page.getByRole('button', { name: 'Fake reviews' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText(
      '5 rejected, 1 valid control accepted (+0 trust gain)'
    );

    // 7. Reset sandbox so Mirage starts fresh at 52, then run Bad work + Counterfactual Replay
    await page.getByRole('button', { name: 'Reset my sandbox' }).first().click();
    await page.getByRole('button', { name: 'Bad work' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Signed bad work caught');
    await expect(page.getByTestId('attacker-score-delta')).toContainText('52 → 37 (-15)');
    await expect(page.getByTestId('next-hire-replay')).toBeVisible();
    await expect(page.getByTestId('next-hire-replay')).toContainText('Counterfactual replay');
    await expect(page.getByTestId('next-hire-replay')).toContainText('analyst-vega');

    // 8. Step through handoffs -> pause at real backend checkpoint -> Stop run -> reload persistence
    await page.getByLabel('Step through handoffs').check();
    await page.getByRole('button', { name: 'Run verified report', exact: true }).click();
    await expect(page.getByTestId('checkpoint-banner')).toBeVisible();
    await page.getByTestId('checkpoint-banner').getByRole('button', { name: 'Stop run' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');

    // Refresh restores persisted stopped result card
    await page.reload();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');

    // 9. P0.3: Human freeze on Mirage Analytics survives Bad work and survives page reload
    await page.getByLabel('Step through handoffs').uncheck();
    await page.getByRole('button', { name: 'Freeze Mirage Analytics' }).click();
    await expect(page.getByRole('button', { name: 'Unfreeze Mirage Analytics' })).toBeVisible();
    await page.getByRole('button', { name: 'Bad work' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('prerequisite not met');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Unfreeze Mirage Analytics' })).toBeVisible();
  });

  test('stacks cleanly on mobile viewport without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Can three agents produce a report you can trust?' })
    ).toBeVisible();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth + 2;
    });
    expect(overflow).toBe(false);
  });

  test('isolates two simultaneous judge browser sessions completely', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    await pageA.goto('/');
    await pageB.goto('/');

    // Judge A runs Bad work & freezes Analyst Nova
    await pageA.getByRole('button', { name: 'Bad work' }).click();
    await expect(pageA.getByTestId('scenario-result-card')).toContainText('Signed bad work caught');
    await pageA.getByRole('button', { name: 'Freeze Analyst Nova' }).click();
    await expect(pageA.getByRole('button', { name: 'Unfreeze Analyst Nova' })).toBeVisible();

    // Judge B reloads and still sees a pristine workspace with Nova unfrozen and Mirage at Rep 52
    await pageB.reload();
    await expect(pageB.getByTestId('scenario-result-card')).toHaveCount(0);
    await expect(pageB.getByRole('button', { name: 'Freeze Analyst Nova' })).toBeVisible();
    await expect(pageB.getByTestId('agent-card-analyst-mirage')).toContainText('Rep 52');

    await ctxA.close();
    await ctxB.close();
  });

  test('renders Live Trust Topology above the fold at 1280x720, opens inspector with Escape close, and filters audit feed', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');

    // Topology & key controls visible without scrolling
    const topology = page.getByTestId('network-topology');
    await expect(topology).toBeVisible();
    await expect(page.getByTestId('agent-card-steward-prime')).toBeVisible();
    await expect(page.getByTestId('agent-card-analyst-nova')).toBeVisible();
    await expect(page.getByTestId('agent-card-analyst-vega')).toBeVisible();
    await expect(page.getByTestId('agent-card-auditor-veritas')).toBeVisible();
    await expect(page.getByTestId('agent-card-analyst-mirage')).toBeVisible();

    const controlsInFold = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run verified report')
      );
      const topo = document.querySelector('[data-testid="network-topology"]');
      const feed = document.querySelector('[data-testid="evidence-timeline"]');
      if (!btn || !topo || !feed) return false;
      const bRect = btn.getBoundingClientRect();
      const tRect = topo.getBoundingClientRect();
      const fRect = feed.getBoundingClientRect();
      return bRect.bottom <= window.innerHeight && tRect.top < window.innerHeight && fRect.top < window.innerHeight;
    });
    expect(controlsInFold).toBe(true);

    // Clicking an agent opens contextual Agent Inspector; Escape closes it
    await page.getByRole('button', { name: 'Inspect Analyst Nova' }).click();
    await expect(page.getByTestId('agent-inspector')).toBeVisible();
    await expect(page.getByTestId('agent-inspector')).toContainText('analyst-nova');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('agent-inspector')).toHaveCount(0);

    // Run Bad work and verify distinct BAD WORK BLOCKED + Recovered badges and Jump to event
    await page.getByRole('button', { name: 'Bad work' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('BAD WORK BLOCKED');
    await expect(page.getByTestId('scenario-result-card')).toContainText('Recovered');

    // Audit feed filters work & Jump to event expands targeted row
    await page.getByRole('button', { name: 'Trust', exact: true }).click();
    await expect(page.getByTestId('evidence-timeline')).toContainText('Reputation reduced');
    const jumpBtn = page.getByTestId('scenario-result-card').getByRole('button', { name: /Jump to event #/ });
    await jumpBtn.click();
    await expect(page.locator('.audit-row.is-targeted')).toBeVisible();

    // Workbench tabs switch cleanly without losing form state
    await page.getByRole('tab', { name: /Signed handoffs/ }).click();
    await expect(page.getByTestId('handoffs-list')).toBeVisible();
    await page.getByRole('tab', { name: /Agent directory/ }).click();
    await expect(page.getByText('Core network agents')).toBeVisible();
  });

  test('remains overflow-free across narrow mobile viewports (375px and 320px) and respects reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const width of [375, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.goto('/');
      await expect(page.getByTestId('network-topology')).toBeVisible();
      const overflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth + 2;
      });
      expect(overflow).toBe(false);
    }
  });
});
