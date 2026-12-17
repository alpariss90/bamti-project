import { expect, test } from '@playwright/test';

// Sans session : l'application ouvre l'écran de connexion de « BAMTI Usine »
test('sans session, la connexion s’affiche', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/connexion$/);
  await expect(page.locator('ion-content')).toContainText('BAMTI Usine');
});
