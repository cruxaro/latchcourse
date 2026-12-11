import {test as base, expect} from '@playwright/test';
import {once} from 'node:events';
import {startServer} from '../server.js';

const test = base.extend({
  address: async ({}, use) => {
    const server = startServer(0);
    try {
      await once(server, 'listening');
      await use(`http://127.0.0.1:${server.address().port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  },
});

test('desktop compares two real schedules and executes edited assembly', async ({page, address}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({width: 1430, height: 1040});
  await page.goto(address);
  await expect(page.getByText('Oracle match')).toBeVisible();
  await expect(page.locator('#metrics-a')).toContainText('35Cycles');
  await expect(page.locator('#metrics-b')).toContainText('58Cycles');
  await expect(page.getByRole('list', {name: 'Pipeline A events'})).toContainText('Flush 2');
  await page.screenshot({path: info.outputPath('desktop-lab.png')});

  await page.getByRole('button', {name: /Pipeline A EX bne/}).click();
  await expect(page.locator('#stage-detail')).toContainText('rs1=x1');
  await expect(page.locator('#stage-detail')).toContainText('predicted');
  await page.getByRole('button', {name: 'First cycle'}).click();
  await expect(page.locator('#cycle-label')).toHaveText('Cycle 0 / 58');
  await page.getByRole('button', {name: 'Next cycle'}).click();
  await expect(page.getByRole('button', {name: /Pipeline A IF addi x1/})).toBeVisible();
  await page.getByRole('button', {name: 'Next hazard', exact: true}).click();
  await expect(page.getByRole('list', {name: 'Pipeline B events'})).toContainText('RAW stall');

  const laneB = page.getByRole('group', {name: 'Pipeline B', exact: true});
  await laneB.getByLabel('Data forwarding').selectOption('true');
  await laneB.getByLabel('Branch predictor').selectOption('twoBit');
  await expect(page.locator('#metrics-b')).toContainText('35Cycles');
  await expect(page.locator('#summary-result')).toContainText('same number of cycles');

  const source = page.getByRole('textbox', {name: 'Assembly source'});
  await source.fill('addi x10, x0, 14\nsw x10, 0(x0)\nlw x3, 0(x0)\naddi x3, x3, -2\nebreak');
  await expect(page.getByRole('status')).toContainText('Source edited');
  await page.getByRole('button', {name: 'Run comparison'}).click();
  await expect(page.locator('#instruction-count')).toHaveText('5 words');
  await page.getByRole('button', {name: 'Last cycle'}).click();
  await expect(page.getByRole('row', {name: 'x3 12 12 12'})).toBeVisible();
  await expect(page.getByRole('row', {name: '0x0000 14 14 14'})).toBeVisible();
  await page.getByText('Decoded instructions', {exact: true}).click();
  await expect(page.getByRole('row', {name: /0x0000 0x00e00513 .*rd=x10/})).toBeVisible();

  await source.fill('nop\nbeq x0, x0, unknown');
  await page.getByRole('button', {name: 'Run comparison'}).click();
  await expect(page.getByRole('alert')).toHaveText('Line 2: Unknown label "unknown".');
  expect(errors).toEqual([]);
});

test('narrow view stays within its viewport and reveals the chosen fault', async ({page, address}, info) => {
  await page.setViewportSize({width: 390, height: 940});
  await page.goto(address);
  await expect(page.getByText('Oracle match')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByLabel('Program', {exact: true}).selectOption('fault');
  await expect(page.locator('#summary-stop')).toContainText('Misaligned data address');
  await expect(page.getByRole('list', {name: 'Pipeline A events'})).toContainText('data misaligned');
  await page.getByRole('heading', {name: 'Cycle inspection'}).scrollIntoViewIfNeeded();
  await page.screenshot({path: info.outputPath('narrow-lab.png')});
  await page.getByRole('button', {name: 'Last cycle'}).click();
  await expect(page.getByRole('row', {name: '0x0000 23 23 23'})).toBeVisible();
  await page.getByLabel('All 32').check();
  await expect(page.getByRole('row', {name: 'x31 0 0 0'})).toBeVisible();
});
