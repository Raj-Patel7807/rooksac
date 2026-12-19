#pragma once

#include "rooksac/types.hpp"

namespace rooksac {
namespace eval {

/// \brief Exact result of king and pawn against king, solved by retrograde analysis.
///
/// The table covers every placement of the three pieces (about 24 KB) and is computed once, on
/// first use. Squares are given from the pawn's side of the board: for a black pawn, mirror all
/// squares vertically first.
/// \return true if the side with the pawn wins, false if the position is a draw.
[[nodiscard]] bool kpkIsWin(Square strongKing, Square pawn, Square weakKing, bool strongToMove) noexcept;

}  // namespace eval
}  // namespace rooksac
