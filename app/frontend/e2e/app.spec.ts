import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const square = (page: Page, sq: string) => page.locator(`[data-square="${sq}"]`);

async function clickMove(page: Page, from: string, to: string) {
    await square(page, from).click();
    await square(page, to).click();
}

async function startGame(page: Page, opponent: "RookSac engine" | "Two players") {
    await page.getByRole("radio", { name: opponent }).click();
    await page.getByRole("radio", { name: /^None/ }).click();
    await page.getByRole("button", { name: "Start game" }).click();
}

test.beforeEach(async ({ page }) => {
    await page.goto("/play");
    await expect(page.getByRole("status").filter({ hasText: "Engine ready" })).toBeVisible({ timeout: 20_000 });
});

test("play against the engine with the board, then resign", async ({ page }) => {
    await startGame(page, "RookSac engine");
    await clickMove(page, "e2", "e4");
    const moves = page.getByRole("region", { name: "Moves" });
    await expect(moves.getByRole("button")).toHaveCount(2 + 4, { timeout: 30_000 }); // 2 moves + 4 nav buttons
    await expect(page.getByRole("status").filter({ hasText: "White to move" })).toBeVisible();
    await page.getByRole("button", { name: /Resign/ }).click();
    await expect(page.getByRole("dialog", { name: "RookSac won" })).toContainText("White resigned");
    await page.getByRole("button", { name: "Review game" }).click();
    await page.getByRole("button", { name: "Save game" }).click();
    await page.getByRole("link", { name: "Games", exact: true }).click();
    await expect(page.getByText("Player vs RookSac level")).toBeVisible();
});

test("two-player game ends in checkmate with keyboard and board input", async ({ page }) => {
    await startGame(page, "Two players");
    await clickMove(page, "f2", "f3");
    await clickMove(page, "e7", "e5");
    const input = page.getByLabel(/Type a move/);
    await input.fill("g4");
    await input.press("Enter");
    await input.fill("Qh4#");
    await input.press("Enter");
    await expect(page.getByRole("dialog", { name: "Black won" })).toContainText("Checkmate");
});

test("promotion asks for the piece", async ({ page }) => {
    await startGame(page, "Two players");
    const input = page.getByLabel(/Type a move/);
    for (const m of ["a4", "b5", "axb5", "a6", "bxa6", "Nc6", "a7", "Rb8"]) {
        await input.fill(m);
        await input.press("Enter");
    }
    await clickMove(page, "a7", "a8");
    await expect(page.getByRole("dialog", { name: "Pawn promotion" })).toBeVisible();
    await page.getByRole("button", { name: "Promote to Knight" }).click();
    await expect(page.getByRole("region", { name: "Moves" })).toContainText("a8=N");
});

test("live analysis shows evaluation, depth and best line", async ({ page }) => {
    await page.getByRole("link", { name: "Analysis", exact: true }).click();
    await expect(page).toHaveURL(/\/analysis$/);
    await expect(page.getByText("Engine connected")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("textbox", { name: "FEN or PGN" }).fill("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    await page.getByRole("button", { name: "Load", exact: true }).click();
    await expect(page.getByRole("meter", { name: "Evaluation: M1" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Principal variation")).toContainText("Ra8#");
});

test("pages are reachable by address and unknown ones show a 404", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("give up a rook");
    await page.getByRole("link", { name: "Learn", exact: true }).click();
    await page.getByRole("navigation", { name: "Patterns" }).getByRole("button", { name: /fork/i }).click();
    const fork = page.getByRole("group", { name: "The fork lesson board" });
    await fork.locator('[data-square="d5"]').click();
    await fork.locator('[data-square="c7"]').click();
    await expect(page.getByText(/Correct\. Nc7\+/)).toBeVisible();
    await page.goto("/about");
    await expect(page.getByText("This server")).toBeVisible();
    await page.goto("/no-such-page");
    await expect(page.getByRole("heading", { name: "No such page" })).toBeVisible();
});

test("settings persist across reloads and the theme can be switched", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("radio", { name: "Light" }).check({ force: true });
    await page.getByRole("radio", { name: "Blue" }).check({ force: true });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByRole("radio", { name: "Blue" })).toBeChecked();
    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("neural modes are unavailable when the server has no model", async ({ page }) => {
    const evaluation = page.getByRole("radiogroup", { name: "Evaluation" }).first();
    await expect(evaluation.getByRole("radio", { name: /Classical/ })).toBeEnabled();
    await expect(evaluation.getByRole("radio", { name: /Neural/ })).toBeDisabled();
    await expect(evaluation.getByRole("radio", { name: /Hybrid/ })).toBeDisabled();
});

test("offline server is reported @mobile", async ({ page }) => {
    await page.route("**/api/v1/health", (route) => route.abort());
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "cannot be reached" })).toBeVisible();
});

test("board fits a phone screen without horizontal scrolling @mobile", async ({ page }) => {
    const board = page.getByRole("group", { name: /Game board/ });
    const box = await board.boundingBox();
    const viewport = page.viewportSize()!;
    expect(box!.width).toBeGreaterThan(viewport.width * 0.85);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
});

test("the board stays in place while moves are played @mobile", async ({ page }) => {
    await startGame(page, "Two players");
    await page.evaluate(() => window.scrollTo(0, 0));
    await clickMove(page, "e2", "e4");
    await clickMove(page, "e7", "e5");
    await clickMove(page, "g1", "f3");
    await expect(page.getByRole("region", { name: "Moves" })).toContainText("Nf3");
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
