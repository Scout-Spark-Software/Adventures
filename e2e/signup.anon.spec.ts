import { test, expect } from "./fixtures/base-test";

test.describe("Sign up", () => {
  test("asks for an adult confirmation before leaving for sign-up", async ({ page }) => {
    await page.goto("/signup");

    await expect(page.getByRole("heading", { name: "Create an account" })).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();

    // The required checkbox keeps the browser on this page.
    await expect(page).toHaveURL(/\/signup$/);
  });

  test("sends a confirmed adult to WorkOS", async ({ request }) => {
    // Not followed, so CI does not depend on reaching WorkOS
    const response = await request.get("/signup?adult=yes", { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers()["location"] ?? "").toMatch(/workos\.com|authkit\.app/);
  });
});
