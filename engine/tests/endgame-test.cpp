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
GameResult selfPlay(const char* fen, std::uint32_t depth, std::uint32_t maxPlies,
                    std::uint32_t& pliesPlayed) {
    Position position = parse(fen);
    tt::TranspositionTable table(16U * 1024U * 1024U);
    std::vector<std::uint64_t> history;
    pliesPlayed = 0;
    while (pliesPlayed < maxPlies) {
        const GameResult state = movegen::evaluateGameState(position);
        if (state != GameResult::Ongoing) {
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
        const GameResult result = selfPlay(fen, 6, 99, plies);
        require(result == GameResult::Checkmate,
                std::string("mate delivered within fifty moves: ") + fen + " (plies " +
                    std::to_string(plies) + ")");
        std::cout << "  mated in " << plies << " plies: " << fen << '\n';
    }
}

}  // namespace

int main() {
    testBasicMatesAreConverted();
    std::cout << "endgame tests passed\n";
    return 0;
}
