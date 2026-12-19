import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PromotionDialog } from "../components/board/PromotionDialog";
import { EvalBar } from "../components/analysis/EvalBar";
import { MoveList } from "../components/play/MoveList";
import { PlayerHeader } from "../components/play/PlayerHeader";
import { GameOverModal } from "../components/play/GameOverModal";
import { squareStyles } from "../components/board/squareStyles";

describe("UI components", () => {
    it("PromotionDialog focuses the queen and reports the choice", () => {
        const onSelect = vi.fn();
        const onCancel = vi.fn();
        render(<PromotionDialog isOpen color="w" onSelect={onSelect} onCancel={onCancel} />);
        const queen = screen.getByLabelText("Promote to Queen");
        expect(queen).toHaveFocus();
        fireEvent.click(screen.getByLabelText("Promote to Knight"));
        expect(onSelect).toHaveBeenCalledWith("n");
        fireEvent.keyDown(queen, { key: "Escape" });
        expect(onCancel).toHaveBeenCalled();
    });

    it("EvalBar shows centipawn and mate scores from White's view", () => {
        const { rerender } = render(<EvalBar score={{ cp: 150, mate: null }} />);
        expect(screen.getByRole("meter", { name: "Evaluation: +1.50" })).toBeInTheDocument();
        rerender(<EvalBar score={{ cp: null, mate: -3 }} />);
        expect(screen.getByRole("meter", { name: "Evaluation: -M3" })).toHaveAttribute("aria-valuenow", "0");
        rerender(<EvalBar score={null} />);
        expect(screen.getByRole("meter", { name: "Evaluation: —" })).toBeInTheDocument();
    });

    it("MoveList navigates with buttons and arrow keys", () => {
        const onViewPly = vi.fn();
        render(<MoveList moves={["e4", "e5", "Nf3"]} viewPly={3} onViewPly={onViewPly} />);
        expect(screen.getByText("Nf3")).toHaveAttribute("aria-current", "step");
        fireEvent.click(screen.getByText("e5"));
        expect(onViewPly).toHaveBeenLastCalledWith(2);
        fireEvent.click(screen.getByLabelText("First position"));
        expect(onViewPly).toHaveBeenLastCalledWith(0);
        fireEvent.keyDown(screen.getByLabelText(/Move list/), { key: "ArrowLeft" });
        expect(onViewPly).toHaveBeenLastCalledWith(2);
        expect(screen.getByLabelText("Next move")).toBeDisabled();
    });

    it("PlayerHeader shows the clock only in timed games and no rating", () => {
        const { rerender } = render(<PlayerHeader name="You" timeMs={65_000} isActive captured={["p", "n"]} capturedColor="b" advantage={4} />);
        expect(screen.getByRole("timer", { name: "You clock" })).toHaveTextContent("1:05");
        expect(screen.getByText("♟♞", { exact: false })).toBeInTheDocument();
        expect(screen.getByText("+4")).toBeInTheDocument();
        rerender(<PlayerHeader name="You" timeMs={null} isActive={false} />);
        expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    });

    it("GameOverModal focuses New game and closes on Escape", () => {
        const onNewGame = vi.fn();
        const onClose = vi.fn();
        render(<GameOverModal isOpen title="You won" reason="Checkmate" score="1-0" onNewGame={onNewGame} onClose={onClose} />);
        expect(screen.getByRole("dialog", { name: "You won" })).toBeInTheDocument();
        expect(screen.getByText("New game")).toHaveFocus();
        fireEvent.keyDown(screen.getByText("New game"), { key: "Escape" });
        expect(onClose).toHaveBeenCalled();
    });

    it("board highlights mark last move, check, and capture targets", () => {
        const styles = squareStyles({
            lastMove: { from: "e2", to: "e4" },
            checkSquare: "e8",
            targets: [
                { square: "d5", capture: true },
                { square: "e5", capture: false },
            ],
        });
        expect(styles.e2.backgroundColor).toBeDefined();
        expect(String(styles.e8.backgroundImage)).toContain("230, 50, 50");
        expect(String(styles.d5.backgroundImage)).toContain("transparent 62%");
        expect(String(styles.e5.backgroundImage)).toContain("22%");
    });
});
