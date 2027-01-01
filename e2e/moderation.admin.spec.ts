import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./fixtures/base-test";

// The preview database is shared and may hold real submissions, so each test creates
// its own labelled hike, acts on that one only and deletes it afterwards.

async function createSubmission(page: Page, action: string) {
  const name = `E2E moderation ${action} ${Date.now()} (safe to delete)`;
  const response = await page.request.post("/api/hikes", {
    data: { name, description: "Created by an automated test." },
  });
  expect(response.status()).toBe(201);
  const { id, slug } = await response.json();
  return { id: id as string, slug: slug as string, name };
}

/** The part of the moderation page that holds the buttons for the named submission */
async function openSubmission(page: Page, name: string): Promise<Locator> {
  const preview = page.getByRole("region", { name: "Preview" });
  if ((await preview.count()) === 0) {
    // One card per submission
    return page.locator("div.rounded-xl").filter({ has: page.getByText(name, { exact: true }) });
  }
  // A list of submissions beside a preview of the selected one
  await page.locator("li button").filter({ hasText: name }).click();
  await expect(preview.getByRole("heading", { level: 2, name })).toBeVisible();
  return preview;
}

async function moderate(page: Page, action: "approve" | "reject") {
  const status = action === "approve" ? "approved" : "rejected";
  const submission = await createSubmission(page, action);

  try {
    // Safety net: never let this test change any other queue item
    await page.route("**/api/moderation", (route) => {
      const request = route.request();
      if (request.method() !== "PUT" || request.postDataJSON().entityId === submission.id) {
        return route.continue();
      }
      return route.abort();
    });

    await page.goto("/admin/moderation");
    const item = await openSubmission(page, submission.name);

    page.on("dialog", (dialog) => dialog.accept());
    // Wait for the server's answer: ending the test at the click can cancel the request
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes("/api/moderation") && r.request().method() === "PUT"
    );
    await item.getByRole("button", { name: action === "approve" ? "Approve" : "Reject" }).click();
    expect((await responsePromise).ok()).toBeTruthy();
    await expect(page.getByText(submission.name)).toHaveCount(0);

    const saved = await page.request.get(`/api/hikes/${submission.slug}`);
    expect(saved.ok()).toBeTruthy();
    expect((await saved.json()).status).toBe(status);
  } finally {
    const deleted = await page.request.delete(`/api/hikes/${submission.slug}`);
    expect(deleted.ok()).toBeTruthy();
  }
}

test.describe("Moderation queue", () => {
  test("admin can view the moderation queue", async ({ page }) => {
    await page.goto("/admin/moderation");
    await expect(page.locator("h1")).toHaveText("Moderation Queue");
  });

  test("admin can approve a pending submission", async ({ page }) => {
    await moderate(page, "approve");
  });

  test("admin can reject a pending submission", async ({ page }) => {
    await moderate(page, "reject");
  });
});
