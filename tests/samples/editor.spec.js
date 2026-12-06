import { expect, test } from "@playwright/test";

test("GPX Editor sample loads the editor control", async ({ page }) => {
  await page.goto("/samples/editor/localhost.html");
  await expect(page.getByRole("button", { name: "GPX Editor" })).toBeVisible();
});
