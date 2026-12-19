#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

#include "rooksac/legal_movegen.hpp"
#include "rooksac/position.hpp"
#include "rooksac/search.hpp"
#include "rooksac/transposition_table.hpp"

namespace {

using namespace rooksac;

void require(bool condition, const std::string& message) {
    if (!condition) {
        std::cerr << "FAIL: " << message << '\n';
        std::exit(1);
    }
}

Position parse(const char* fen) {
    auto parsed = Position::fromFen(fen);
    require(parsed.hasValue(), std::string("FEN parses: ") + fen);
    return *parsed;
}

/// Plays the engine against itself at a fixed depth and returns the final game state.
/// Fixed depth keeps the game deterministic and independent of machine speed.
/// Stops early, returning Ongoing, as soon as \p goalReached holds for the current position.
template <typename Goal>
GameResult selfPlay(const char* fen, std::uint32_t depth, std::uint32_t maxPlies,
                    std::uint32_t& pliesPlayed, Goal goalReached) {
    Position position = parse(fen);
    tt::TranspositionTable table(16U * 1024U * 1024U);
    std::vector<std::uint64_t> history;
    pliesPlayed = 0;
    while (pliesPlayed < maxPlies) {
        const GameResult state = movegen::evaluateGameState(position);
        if (state != GameResult::Ongoing || goalReached(position)) {
            return state;
        }
        search::SearchLimits limits(depth);
        limits.gameHistory = history;
        const auto result = search::search(position, limits, [](const Position& p) {
            return eval::evaluateSideToMove(p);
        }, nullptr, &table);
        require(result.bestMove.has_value(), std::string("search returns a move: ") + fen);
        history.push_back(position.zobristHash());
        UndoState undo;
        require(position.makeMove(*result.bestMove, undo), "best move is legal");
        ++pliesPlayed;
    }
    return movegen::evaluateGameState(position);
}

/// Basic mates must be delivered before the fifty-move rule, from awkward starting squares.
void testBasicMatesAreConverted() {
    const char* positions[] = {
        "8/8/8/4k3/8/8/8/1Q2K3 w - - 0 1",   // KQK, defending king in the centre
        "8/8/3k4/8/8/8/8/6KQ w - - 0 1",     // KQK, attacking king in the corner
        "8/8/8/4k3/8/8/8/R3K3 w - - 0 1",    // KRK, defending king in the centre
        "8/8/3k4/8/8/8/8/6KR w - - 0 1",     // KRK, attacking king in the corner
    };
    for (const char* fen : positions) {
        std::uint32_t plies = 0;
        const GameResult result = selfPlay(fen, 6, 99, plies, [](const Position&) { return false; });
        require(result == GameResult::Checkmate,
                std::string("mate delivered within fifty moves: ") + fen + " (plies " +
                    std::to_string(plies) + ")");
        std::cout << "  mated in " << plies << " plies: " << fen << '\n';
    }
}

/// Bishop and knight can only mate in a corner of the bishop's colour, so the defending king must
/// be driven there. This takes longer and needs a deeper search than KQK or KRK.
void testBishopKnightMate() {
    const char* positions[] = {
        "8/8/8/4k3/8/8/8/2B1KN2 w - - 0 1",  // dark-squared bishop
        "8/8/8/3k4/8/8/8/1N2KB2 w - - 0 1",  // light-squared bishop
    };
    for (const char* fen : positions) {
        std::uint32_t plies = 0;
        const GameResult result = selfPlay(fen, 8, 99, plies, [](const Position&) { return false; });
        require(result == GameResult::Checkmate,
                std::string("bishop and knight mate within fifty moves: ") + fen + " (plies " +
                    std::to_string(plies) + ")");
        std::cout << "  mated in " << plies << " plies: " << fen << '\n';
    }
}

/// Winning pawn endings must reach a queen: king in front of the pawn (key squares), and a pawn
/// outside the defending king's square (pawn race against a bare king).
void testWinningPawnEndingsPromote() {
    const char* positions[] = {
        "4k3/8/4K3/4P3/8/8/8/8 w - - 0 1",   // K+P vs K, white king on a key square
        "8/8/8/8/k7/8/7P/7K w - - 0 1",      // pawn outside the square of the black king
        "8/8/8/2k5/8/4K3/4P3/8 w - - 0 1",   // K+P vs K, king ahead of the pawn, takes the opposition
    };
    for (const char* fen : positions) {
        std::uint32_t plies = 0;
        const auto whiteQueened = [](const Position& p) {
            return p.pieces(Color::White, PieceType::Queen) != 0;
        };
        const GameResult result = selfPlay(fen, 8, 60, plies, whiteQueened);
        require(result == GameResult::Ongoing && plies < 60,
                std::string("winning pawn ending promotes: ") + fen);
        std::cout << "  promoted after " << plies << " plies: " << fen << '\n';
    }
}

/// Textbook king and pawn positions with a known result, and their mirror image for Black.
void testKingAndPawnTable() {
    struct Case { const char* fen; bool win; };
    const Case cases[] = {
        {"8/8/8/2k5/8/4K3/4P3/8 w - - 0 1", true},    // Ke4 takes a key square
        {"8/8/8/4k3/8/4K3/4P3/8 w - - 0 1", false},   // Black has the opposition
        {"8/8/8/4k3/8/4K3/4P3/8 b - - 0 1", true},    // White has the opposition
        {"4k3/8/4K3/4P3/8/8/8/8 b - - 0 1", true},    // king on the sixth rank always wins
        {"4k3/4P3/4K3/8/8/8/8/8 b - - 0 1", false},   // stalemate
        {"k7/8/1K6/P7/8/8/8/8 w - - 0 1", false},     // rook pawn, king in the corner
        {"8/8/8/8/5k2/8/7P/K7 w - - 0 1", false},     // the king catches the pawn
        {"8/4p3/4k3/8/2K5/8/8/8 b - - 0 1", true},    // the first case with colours reversed
    };
    for (const Case& c : cases) {
        const Position position = parse(c.fen);
        const bool strongIsWhite = position.pieces(Color::White, PieceType::Pawn) != 0;
        const std::int32_t score = eval::evaluate(position) * (strongIsWhite ? 1 : -1);
        require(c.win ? score > 400 : score == 0, std::string("K+P vs K result: ") + c.fen);
    }
}

}  // namespace

int main() {
    testKingAndPawnTable();
    testBasicMatesAreConverted();
    testWinningPawnEndingsPromote();
    testBishopKnightMate();
    std::cout << "endgame tests passed\n";
    return 0;
}
