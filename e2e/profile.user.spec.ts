import { test, expect } from "./fixtures/base-test";

test.describe("Profile page", () => {
  test("profile page loads with a heading", async ({ page }) => {
    await page.goto("/profile");
    // The heading is the user's display name rendered in the banner
    // The page title is always set
    await expect(page).toHaveTitle(/Profile — Adventure Spark/);
    // Banner h1 with display name should be visible
    const banner = page.locator(".profile-banner h1");
    await expect(banner).toBeVisible();
  });

  test("saving scout unit number shows success message", async ({ page }) => {
    await page.goto("/profile");

    // Fill in unit number and submit
    await page.fill("#unitNumber", "42");
    await page.click('button[type="submit"]:has-text("Save Unit Info")');

    // Should show success message
    await expect(page.locator("text=Unit info saved!")).toBeVisible();
  });

  test("unit info sharing can be turned on and off, and stays that way", async ({ page }) => {
    await page.goto("/profile");
    const box = page.locator('input[name="showUnitInfo"]');
    const toggle = page.locator('label:has(input[name="showUnitInfo"])');

    for (const wanted of [true, false]) {
      if ((await box.isChecked()) !== wanted) await toggle.click();
      await page.click('button[type="submit"]:has-text("Save Unit Info")');
      await expect(page.locator("text=Unit info saved!")).toBeVisible();

      await page.reload();
      await expect(box).toBeChecked({ checked: wanted });
    }
  });

  // Passwords are changed through an emailed reset link. The button is not clicked
  // because that would send a real email.
  test("security tab offers a password reset email", async ({ page }) => {
    await page.goto("/profile");
    await page.locator("#tab-security").dispatchEvent("click");

    await expect(page.getByText("we'll send a reset link to")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send Password Reset Email" })).toBeEnabled();
  });
});
