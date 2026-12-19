#include <cassert>
#include <chrono>
#include <iostream>

#include "rooksac/evaluation.hpp"
#include "rooksac/material.hpp"
#include "rooksac/position.hpp"
#include "rooksac/search.hpp"

namespace {

using namespace rooksac;

void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "Assertion failed: " << message << '\n';
        std::abort();
    }
}

void testOpeningSymmetry() {
    auto pos = Position::startPosition();
    const std::int32_t whiteEval = eval::evaluate(pos);
    require(whiteEval == 0, "Starting position evaluation is 0 from White's perspective");
    const std::int32_t sideEval = eval::evaluateSideToMove(pos);
    require(sideEval == 0, "Starting position evaluation is 0 from side-to-move perspective");
}

void testColorSymmetry() {
    // Two symmetrically mirrored positions
    // Pos 1: White has advanced pawn on e5
    auto pos1 = Position::fromFen("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1");
    // Pos 2: Same after 1. e4 e5
    require(pos1.hasValue(), "FEN parsed");
    const std::int32_t eval1 = eval::evaluate(*pos1);
    require(eval1 == 0, "Symmetric e4 e5 pawn structure evaluates to 0");

    // Asymmetric position: White has extra knight
    auto posWhiteAhead = Position::fromFen("rnbqkb1r/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1");
    // Inverted: Black has extra knight
    auto posBlackAhead = Position::fromFen("rnbqkb1r/pppppppp/5n2/8/8/8/PPPPPPPP/RNBQKB1R b KQkq - 0 1");
    require(posWhiteAhead.hasValue() && posBlackAhead.hasValue(), "FENs parsed");

    const std::int32_t whiteScore = eval::evaluateSideToMove(*posWhiteAhead);
    const std::int32_t blackScore = eval::evaluateSideToMove(*posBlackAhead);
    require(whiteScore == blackScore, "Color-mirrored positions yield identical side-to-move evaluations");
}

// The tables are written from White's side of the board, so an upside-down table still passes
// every symmetry test. These checks pin the orientation itself.
void testPieceSquareOrientation() {
    const auto& params = eval::defaultParameters();
    const auto pawn = [&](Square sq) { return params.pstPawn[squareIndex(sq)]; };
    require(pawn(Square::E4).mg > pawn(Square::E2).mg, "A pawn gains by advancing to the centre");
    require(pawn(Square::A7).eg > pawn(Square::A2).eg, "A pawn about to promote outscores one at home");
    const auto& king = params.pstKing;
    require(king[squareIndex(Square::G1)].mg > king[squareIndex(Square::E3)].mg, "A castled king is safer than an exposed one");
    require(king[squareIndex(Square::E4)].eg > king[squareIndex(Square::E1)].eg, "The king centralises in the endgame");
    require(params.pstRook[squareIndex(Square::D7)].mg > params.pstRook[squareIndex(Square::D2)].mg, "Rooks belong on the seventh rank");

    const auto evalWhite = [](const char* fen) {
        auto pos = Position::fromFen(fen);
        require(pos.hasValue(), "Orientation FEN parsed");
        return eval::evaluate(*pos);
    };
    require(evalWhite("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1") > 0, "1.e4 improves White's position");
    require(evalWhite("rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") < 0, "...e5 improves Black's position");
}

void testPawnStructureTerms() {
    const auto& params = eval::defaultParameters();

    // 1. Doubled pawns
    auto posDoubled = Position::fromFen("k7/8/8/8/8/4P3/4P3/K7 w - - 0 1");
    require(posDoubled.hasValue(), "Doubled pawns FEN parsed");
    const eval::Score doubledScore = eval::evaluatePawns(*posDoubled, params);
    require(doubledScore.mg < 0 && doubledScore.eg < 0, "Doubled pawns receive penalty");

    // 2. Isolated pawn: Black has connected d7, e7, f7 pawns; White has isolated e3 pawn opposed by e7 (not passed)
    auto posPureIso = Position::fromFen("k7/3ppp2/8/8/8/4P3/8/K7 w - - 0 1");
    require(posPureIso.hasValue(), "Pure isolated pawn FEN parsed");
    const eval::Score pureIsoScore = eval::evaluatePawns(*posPureIso, params);
    require(pureIsoScore.mg < 0 && pureIsoScore.eg < 0, "Isolated pawn receives penalty");

    // 3. Passed pawn
    auto posPassed = Position::fromFen("k7/8/4P3/8/8/8/8/K7 w - - 0 1");
    require(posPassed.hasValue(), "Passed pawn FEN parsed");
    const eval::Score passedScore = eval::evaluatePawns(*posPassed, params);
    require(passedScore.mg > 0 && passedScore.eg > 0, "Passed pawn receives bonus");
    require(passedScore.eg > passedScore.mg, "Passed pawn bonus is higher in endgame");
}

void testKingSafetyTerms() {
    const auto& params = eval::defaultParameters();

    // Intact shield
    auto posShielded = Position::fromFen("rnbq1rk1/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1RK1 w - - 0 1");
    require(posShielded.hasValue(), "Shielded king FEN parsed");
    const eval::Score shieldedScore = eval::evaluateKingSafety(*posShielded, params);

    // Completely missing shield pawns for White (f, g, h pawns gone)
    auto posExposedFen = Position::fromFen("rnbq1rk1/pppppppp/8/8/8/8/PPPP4/RNBQ1RK1 w - - 0 1");
    require(posExposedFen.hasValue(), "Exposed king FEN parsed");
    const eval::Score exposedScore = eval::evaluateKingSafety(*posExposedFen, params);

    require(exposedScore.mg < shieldedScore.mg, "Exposed king receives significant middlegame penalty");
}

void testBishopPairAndRookActivity() {
    const auto& params = eval::defaultParameters();

    // White has bishop pair, Black has two knights
    auto posBishops = Position::fromFen("r1b1k2r/8/8/8/8/8/8/R1B1K2R w KQkq - 0 1");
    require(posBishops.hasValue(), "Bishop test FEN parsed");
    const eval::Score piecesScore = eval::evaluatePiecesAndMobility(*posBishops, params);
    // Both sides have 1 bishop and 2 rooks on semi-open files; symmetric
    require(piecesScore.mg == 0 && piecesScore.eg == 0, "Symmetric pieces yield zero score");

    // White with rook on fully open file vs rook on closed file
    auto posOpenRook = Position::fromFen("4k3/pppppppp/8/8/8/8/PPPP1PPP/R3K3 w Q - 0 1");
    require(posOpenRook.hasValue(), "Open rook FEN parsed");
    // e-file has black pawn on e7, white pawn missing -> semi-open file
    const eval::Score rookScore = eval::evaluatePiecesAndMobility(*posOpenRook, params);
    require(rookScore.mg > 0 || rookScore.eg > 0, "Rook on semi-open/open file receives bonus");
}

void testGamePhaseAndTaperedBlending() {
    // Opening position: phase == 24
    auto startPos = Position::startPosition();
    const std::int32_t startPhase = eval::calculateGamePhase(startPos);
    require(startPhase == eval::kTotalPhase, "Startpos has maximum game phase 24");

    // Bare kings: phase == 0
    auto bareKings = Position::fromFen("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    require(bareKings.hasValue(), "Bare kings FEN parsed");
    const std::int32_t barePhase = eval::calculateGamePhase(*bareKings);
    require(barePhase == 0, "Bare kings position has game phase 0");

    // Tapered blending test
    eval::Score score{100, 300};
    require(eval::blendScore(score, 24) == 100, "Phase 24 yields 100% middlegame score");
    require(eval::blendScore(score, 0) == 300, "Phase 0 yields 100% endgame score");
    require(eval::blendScore(score, 12) == 200, "Phase 12 yields 50/50 interpolated score");
}

void testMaterialBaselineRemainsAvailable() {
    auto pos = Position::startPosition();
    const std::int32_t matScore = eval::evaluateMaterial(pos);
    require(matScore == 0, "Baseline material evaluator remains available and yields 0 for startpos");
}

void testInsufficientMaterialDetection() {
    // 1. King vs King -> DRAW
    auto kvk = Position::fromFen("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    require(kvk.hasValue() && eval::hasInsufficientMaterial(*kvk), "K vs K is insufficient material");

    // 2. King + Bishop vs King -> DRAW (White)
    auto kbvk_w = Position::fromFen("4k3/8/8/8/8/8/8/4KB2 w - - 0 1");
    require(kbvk_w.hasValue() && eval::hasInsufficientMaterial(*kbvk_w), "K+B vs K (White) is insufficient material");

    // 3. King vs King + Bishop -> DRAW (Black)
    auto kbvk_b = Position::fromFen("4k3/8/8/8/8/8/8/4Kb2 w - - 0 1");
    require(kbvk_b.hasValue() && eval::hasInsufficientMaterial(*kbvk_b), "K vs K+B (Black) is insufficient material");

    // 4. King + Knight vs King -> DRAW (White)
    auto knvk_w = Position::fromFen("4k3/8/8/8/8/8/8/4KN2 w - - 0 1");
    require(knvk_w.hasValue() && eval::hasInsufficientMaterial(*knvk_w), "K+N vs K (White) is insufficient material");

    // 5. King vs King + Knight -> DRAW (Black)
    auto knvk_b = Position::fromFen("4k3/8/8/8/8/8/8/4Kn2 w - - 0 1");
    require(knvk_b.hasValue() && eval::hasInsufficientMaterial(*knvk_b), "K vs K+N (Black) is insufficient material");

    // 6. King + Bishop vs King + Bishop with same-colored bishops -> DRAW
    // c1 (rank 1, file c) is dark. d8 (rank 8, file d) is dark. Both bishops are on dark squares.
    auto kbvkb_same = Position::fromFen("3bk3/8/8/8/8/8/8/2B1K3 w - - 0 1");
    require(kbvkb_same.hasValue() && eval::hasInsufficientMaterial(*kbvkb_same), "K+B vs K+B same color bishops is insufficient material");

    // 7. King + Bishop vs King + Bishop with opposite-colored bishops -> NOT DRAW (checkmate theoretically possible)
    // c1 (dark) and c8 (light): opposite square colors.
    auto kbvkb_opp = Position::fromFen("2b1k3/8/8/8/8/8/8/2B1K3 w - - 0 1");
    require(kbvkb_opp.hasValue() && !eval::hasInsufficientMaterial(*kbvkb_opp), "K+B vs K+B opposite color bishops is sufficient material");

    // 8. King + Knight vs King + Knight -> NOT DRAW under basic FIDE dead-position rules (helpmate is possible)
    auto knvkn = Position::fromFen("4k3/8/8/8/8/8/8/4KNn1 w - - 0 1");
    require(knvkn.hasValue() && !eval::hasInsufficientMaterial(*knvkn), "K+N vs K+N is NOT dead position (helpmate possible)");

    // 9. King + Rook vs King -> NOT DRAW
    auto krvk = Position::fromFen("4k3/8/8/8/8/8/8/4KR2 w - - 0 1");
    require(krvk.hasValue() && !eval::hasInsufficientMaterial(*krvk), "K+R vs K is sufficient material");

    // 10. King + Queen vs King -> NOT DRAW
    auto kqvk = Position::fromFen("4k3/8/8/8/8/8/8/4KQ2 w - - 0 1");
    require(kqvk.hasValue() && !eval::hasInsufficientMaterial(*kqvk), "K+Q vs K is sufficient material");

    // 11. King + Pawn vs King -> NOT DRAW
    auto kpvk = Position::fromFen("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
    require(kpvk.hasValue() && !eval::hasInsufficientMaterial(*kpvk), "K+P vs K is sufficient material");

    // 12. Multiple minor pieces: K+B+B vs K -> NOT DRAW
    auto kbbvk = Position::fromFen("4k3/8/8/8/8/8/8/3BBK2 w - - 0 1");
    require(kbbvk.hasValue() && !eval::hasInsufficientMaterial(*kbbvk), "K+B+B vs K is sufficient material");

    // 13. Multiple minor pieces: K+N+N vs K -> NOT DRAW (mate theoretically possible)
    auto knnvk = Position::fromFen("4k3/8/8/8/8/8/8/3NNK2 w - - 0 1");
    require(knnvk.hasValue() && !eval::hasInsufficientMaterial(*knnvk), "K+N+N vs K is sufficient material");
}

void testEvaluationBreakdown() {
    auto pos = Position::startPosition();
    const auto b = eval::evaluateBreakdown(pos);
    require(b.blendedTotal == 0, "Startpos breakdown total is 0");
    require(b.sideToMoveScore == 0, "Startpos breakdown side-to-move is 0");
    require(b.phase == 24, "Startpos phase is 24 (opening)");
    require(b.materialAndPst.mg == 0 && b.materialAndPst.eg == 0, "Startpos material+PST is balanced");
    require(b.pawns.mg == 0 && b.pawns.eg == 0, "Startpos pawns are balanced");
    require(b.kingSafety.mg == 0 && b.kingSafety.eg == 0, "Startpos king safety is balanced");
    require(b.piecesAndMobility.mg == 0 && b.piecesAndMobility.eg == 0, "Startpos mobility is balanced");

    // Asymmetric breakdown test: White has an extra Rook
    auto posExtraRook = Position::fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1");
    // Black has 2 rooks, White has 1 rook -> Black is up a rook
    require(posExtraRook.hasValue(), "Extra Rook FEN parsed");
    const auto bExtra = eval::evaluateBreakdown(*posExtraRook);
    require(bExtra.materialAndPst.mg < -400, "Material+PST reflects missing rook");
    require(bExtra.blendedTotal < -400, "Blended total reflects deficit");
}

void testEvaluationBenchmarkAndThroughput() {
    auto pos = Position::startPosition();

    // Benchmark 100,000 evaluations
    constexpr int kIterations = 100'000;
    const auto t0 = std::chrono::steady_clock::now();
    std::int32_t sum = 0;
    for (int i = 0; i < kIterations; ++i) {
        sum += eval::evaluate(pos);
    }
    const auto t1 = std::chrono::steady_clock::now();
    const auto durationMs = std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count();

    const double durationSec = static_cast<double>(durationMs) / 1000.0;
    const double nps = static_cast<double>(kIterations) / std::max(0.001, durationSec);
    std::cout << "Evaluation benchmark: " << kIterations << " evaluations in "
              << durationMs << " ms (~" << static_cast<std::uint64_t>(nps) << " evals/sec, sum=" << sum << ").\n";
    require(nps > 50'000.0, "Evaluator throughput exceeds 50,000 evals/sec");
}

void testMopUpTerm() {
    auto eg = [](const char* fen) {
        auto pos = Position::fromFen(fen);
        require(pos.hasValue(), "Mop-up FEN parses");
        return eval::evaluateEndgame(*pos, eval::defaultParameters()).eg;
    };
    require(eg("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1") == 0,
            "Mop-up is inactive with pawns on both sides");
    require(eg("8/8/8/3k4/8/8/8/1R2K3 w - - 0 1") > 0, "Mop-up rewards the side with the rook");
    require(eg("1r2k3/8/8/8/3K4/8/8/8 w - - 0 1") == -eg("8/8/8/3k4/8/8/8/1R2K3 w - - 0 1"),
            "Mop-up is colour symmetric");
    require(eg("k7/8/8/8/8/8/8/1R2K3 w - - 0 1") > eg("8/8/8/3k4/8/8/8/1R2K3 w - - 0 1"),
            "Mop-up prefers the defending king in the corner");
    require(eg("k7/8/2K5/8/8/8/8/1R6 w - - 0 1") > eg("k7/8/8/8/8/8/8/1R2K3 w - - 0 1"),
            "Mop-up prefers the attacking king close by");
    require(eg("8/8/8/3k4/8/8/8/1B2K3 w - - 0 1") == 0, "Mop-up is inactive for a lone minor piece");
    require(eg("8/8/8/3k4/8/8/8/1R1bK3 w - - 0 1") == 0, "Mop-up is inactive for rook against minor");
}

void testPassedPawnEndgameTerms() {
    auto eg = [](const char* fen) {
        auto pos = Position::fromFen(fen);
        require(pos.hasValue(), "Passed pawn FEN parses");
        return eval::evaluateEndgame(*pos, eval::defaultParameters()).eg;
    };
    // Rule of the square: the black king on a4 cannot catch the h-pawn, on g4 it can.
    require(eg("8/8/8/8/k7/8/7P/7K w - - 0 1") - eg("8/8/8/8/6k1/8/7P/7K w - - 0 1") >= 300,
            "A pawn outside the defending king's square is scored as unstoppable");
    // The same race depends on who moves: on b4 the king is just inside the square when it moves first.
    require(eg("8/8/8/8/1k6/8/7P/7K w - - 0 1") > eg("8/8/8/8/1k6/8/7P/7K b - - 0 1"),
            "The rule of the square counts the defender's tempo");
    // Kings: the attacking king in front of an advanced passer beats the defending king there.
    require(eg("8/8/3K4/3P4/8/8/8/6k1 w - - 0 1") > eg("8/8/3k4/3P4/8/8/8/6K1 w - - 0 1"),
            "Own king near the passer and enemy king far is better");
    // Rook behind the passed pawn versus rook in front of it, other pieces identical.
    require(eg("8/k7/8/3P4/8/8/8/3RK3 w - - 0 1") > eg("3R4/k7/8/3P4/8/8/8/4K3 w - - 0 1"),
            "A rook behind its passed pawn is rewarded");
    // Colour symmetry of the whole endgame term.
    require(eg("8/8/8/8/k7/8/7P/7K w - - 0 1") == -eg("7k/7p/8/K7/8/8/8/8 b - - 0 1"),
            "Passed pawn endgame terms are colour symmetric");
}

}  // namespace

int main() {
    testOpeningSymmetry();
    testColorSymmetry();
    testPieceSquareOrientation();
    testPawnStructureTerms();
    testKingSafetyTerms();
    testBishopPairAndRookActivity();
    testGamePhaseAndTaperedBlending();
    testMaterialBaselineRemainsAvailable();
    testInsufficientMaterialDetection();
    testEvaluationBreakdown();
    testMopUpTerm();
    testPassedPawnEndgameTerms();
    testEvaluationBenchmarkAndThroughput();

    std::cout << "All classical tapered evaluation tests passed successfully.\n";
    return 0;
}
