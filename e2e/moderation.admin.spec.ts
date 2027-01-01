import { test, expect } from "./fixtures/base-test";

test.describe("Moderation queue", () => {
  // These tests act on whatever is first in the shared queue, so a retry would act
  // on the next item as well
  test.describe.configure({ retries: 0 });

  test("admin can view the moderation queue", async ({ page }) => {
    await page.goto("/admin/moderation");
    await expect(page.locator("h1")).toHaveText("Moderation Queue");
  });

  test("admin can approve a pending submission if one exists", async ({ page }) => {
    await page.goto("/admin/moderation");

    const approveButton = page.locator('button:has-text("Approve")').first();

    if (!(await approveButton.isVisible())) {
      // Queue is empty — nothing to approve
      await expect(page.locator("text=Queue is empty")).toBeVisible();
      return;
    }

    // Accept the confirm dialog
    page.on("dialog", (dialog) => dialog.accept());

    // Wait for the server's answer: ending the test at the click can cancel the request
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes("/api/moderation") && r.request().method() === "PUT"
    );
    await approveButton.click();
    const response = await responsePromise;
    // Record in the CI log which queue item was acted on
    console.log("approve", response.request().postData(), response.status());
    expect(response.ok()).toBeTruthy();

    // After approval the item is removed; either the queue shrinks or shows empty
    // Just verify no unhandled error appears — the page should still be functional
    await expect(page.locator("h1")).toHaveText("Moderation Queue");
  });

  test("admin can reject a pending submission if one exists", async ({ page }) => {
    await page.goto("/admin/moderation");

    const rejectButton = page.locator('button:has-text("Reject")').first();

    if (!(await rejectButton.isVisible())) {
      await expect(page.locator("text=Queue is empty")).toBeVisible();
      return;
    }

    page.on("dialog", (dialog) => dialog.accept());

    // Wait for the server's answer: ending the test at the click can cancel the request
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes("/api/moderation") && r.request().method() === "PUT"
    );
    await rejectButton.click();
    const response = await responsePromise;
    // Record in the CI log which queue item was acted on
    console.log("reject", response.request().postData(), response.status());
    expect(response.ok()).toBeTruthy();

    await expect(page.locator("h1")).toHaveText("Moderation Queue");
  });
});
