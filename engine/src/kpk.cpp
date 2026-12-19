#include "rooksac/kpk.hpp"

#include <bitset>
#include <cstdint>
#include <memory>
#include <vector>

#include "rooksac/attacks.hpp"
#include "rooksac/bitboard.hpp"

namespace rooksac {
namespace eval {

namespace {

enum class Outcome : std::uint8_t { Unknown, Invalid, Draw, Win };

// Pawns stand on ranks 2-7 (48 squares); kings anywhere; either side to move.
constexpr std::size_t kPawnSquares = 48;
constexpr std::size_t kPositionCount = 2 * 64 * 64 * kPawnSquares;

constexpr std::size_t indexOf(int strongKing, int pawn, int weakKing, bool strongToMove) noexcept {
    return (static_cast<std::size_t>(pawn - 8) * 64 * 64 + static_cast<std::size_t>(strongKing) * 64 +
            static_cast<std::size_t>(weakKing)) * 2 + (strongToMove ? 1U : 0U);
}

Bitboard kingMoves(int square) noexcept { return attacks::kingAttacks(static_cast<Square>(square)); }
Bitboard pawnHits(int square) noexcept { return attacks::pawnAttacks(static_cast<Square>(square), Color::White); }

/// Results known without looking ahead: illegal placements, safe promotions, stalemate and a
/// captured pawn.
Outcome immediateOutcome(int strongKing, int pawn, int weakKing, bool strongToMove) noexcept {
    const Bitboard weakBit = Bitboard{1} << weakKing;
    if (strongKing == weakKing || strongKing == pawn || weakKing == pawn ||
        (kingMoves(strongKing) & weakBit) != 0 || (strongToMove && (pawnHits(pawn) & weakBit) != 0)) {
        return Outcome::Invalid;
    }
    if (strongToMove) {
        const int queening = pawn + 8;
        const Bitboard queeningBit = Bitboard{1} << queening;
        const bool promotes = pawn >= 48 && strongKing != queening && weakKing != queening &&
                              ((kingMoves(weakKing) & queeningBit) == 0 || (kingMoves(strongKing) & queeningBit) != 0);
        return promotes ? Outcome::Win : Outcome::Unknown;
    }
    const Bitboard guarded = kingMoves(strongKing) | pawnHits(pawn);
    if ((kingMoves(weakKing) & ~guarded) == 0 && (pawnHits(pawn) & weakBit) == 0) {
        return Outcome::Draw;  // stalemate
    }
    if ((kingMoves(weakKing) & ~kingMoves(strongKing) & (Bitboard{1} << pawn)) != 0) {
        return Outcome::Draw;  // the pawn falls
    }
    return Outcome::Unknown;
}

/// One retrograde step: the side to move takes a reply that suits it, or is lost (or held) once
/// every reply is decided.
Outcome resolve(const std::vector<Outcome>& table, int strongKing, int pawn, int weakKing, bool strongToMove) {
    const Outcome good = strongToMove ? Outcome::Win : Outcome::Draw;
    const Outcome bad = strongToMove ? Outcome::Draw : Outcome::Win;
    bool undecided = false;
    bool found = false;
    const auto consider = [&](std::size_t index) {
        found = found || table[index] == good;
        undecided = undecided || table[index] == Outcome::Unknown;
    };

    for (const Square to : BitboardSquares(kingMoves(strongToMove ? strongKing : weakKing))) {
        const int target = static_cast<int>(squareIndex(to));
        consider(strongToMove ? indexOf(target, pawn, weakKing, false) : indexOf(strongKing, pawn, target, true));
    }
    if (strongToMove && pawn < 48) {
        const int one = pawn + 8;
        if (one != strongKing && one != weakKing) {
            consider(indexOf(strongKing, one, weakKing, false));
            const int two = pawn + 16;
            if (pawn < 16 && two != strongKing && two != weakKing) {
                consider(indexOf(strongKing, two, weakKing, false));
            }
        }
    }
    return found ? good : (undecided ? Outcome::Unknown : bad);
}

using WinTable = std::bitset<kPositionCount>;

std::unique_ptr<const WinTable> solve() {
    std::vector<Outcome> table(kPositionCount);
    const auto forEachPosition = [](auto&& visit) {
        for (int pawn = 8; pawn < 56; ++pawn) {
            for (int strongKing = 0; strongKing < 64; ++strongKing) {
                for (int weakKing = 0; weakKing < 64; ++weakKing) {
                    visit(strongKing, pawn, weakKing, false);
                    visit(strongKing, pawn, weakKing, true);
                }
            }
        }
    };
    forEachPosition([&](int sk, int p, int wk, bool stm) { table[indexOf(sk, p, wk, stm)] = immediateOutcome(sk, p, wk, stm); });
    for (bool changed = true; changed;) {
        changed = false;
        forEachPosition([&](int sk, int p, int wk, bool stm) {
            Outcome& entry = table[indexOf(sk, p, wk, stm)];
            if (entry == Outcome::Unknown) {
                entry = resolve(table, sk, p, wk, stm);
                changed = changed || entry != Outcome::Unknown;
            }
        });
    }
    // Whatever never resolves is a position the pawn's side cannot force: a draw.
    auto wins = std::make_unique<WinTable>();
    for (std::size_t i = 0; i < kPositionCount; ++i) {
        wins->set(i, table[i] == Outcome::Win);
    }
    return wins;
}

}  // namespace

bool kpkIsWin(Square strongKing, Square pawn, Square weakKing, bool strongToMove) noexcept {
    static const std::unique_ptr<const WinTable> wins = solve();
    return wins->test(indexOf(static_cast<int>(squareIndex(strongKing)), static_cast<int>(squareIndex(pawn)),
                              static_cast<int>(squareIndex(weakKing)), strongToMove));
}

}  // namespace eval
}  // namespace rooksac
