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
    await page.goto("/");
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
    await page.getByRole("tab", { name: "Games" }).click();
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
    await expect(page.getByRole("dialog", { name: "Pawn Promotion" })).toBeVisible();
    await page.getByRole("button", { name: "Promote to Knight" }).click();
    await expect(page.getByRole("region", { name: "Moves" })).toContainText("a8=N");
});

test("live analysis shows evaluation, depth and best line", async ({ page }) => {
    await page.getByRole("tab", { name: "Analysis" }).click();
    await expect(page.getByText("Engine connected")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("FEN or PGN").fill("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    await page.getByRole("button", { name: "Load" }).click();
    await expect(page.getByRole("meter", { name: "Evaluation: M1" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Principal variation")).toContainText("Ra8#");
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
