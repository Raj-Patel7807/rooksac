#include "rooksac/search.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <vector>

#include "rooksac/legal_movegen.hpp"
#include "rooksac/move_order.hpp"
#include "rooksac/neural_evaluator.hpp"
#include "rooksac/see.hpp"

namespace rooksac {
namespace search {

namespace {

// ─── Internal search context ─────────────────────────────────────────────────

struct SearchContext {
    SearchStopToken* stopToken = nullptr;
    tt::TranspositionTable* ttable = nullptr;
    std::optional<std::chrono::steady_clock::time_point> deadline;
    std::optional<std::uint64_t> maxNodes;
    std::chrono::steady_clock::time_point startTime = std::chrono::steady_clock::now();
    bool aborted = false;

    // Killer move table, allocated per search invocation on the stack inside `search()`.
    // Pointer may be null if killer heuristic is disabled.
    KillerTable* killers = nullptr;

    // History heuristic table, allocated per search invocation on the stack inside `search()`.
    // Pointer may be null if history heuristic is disabled.
    HistoryTable* history = nullptr;

    // Active search options for this invocation.
    SearchOptions options;

    // Zobrist keys of earlier game positions followed by the current search branch.
    // Invariant: while a node is searched, the last stored key is that node's own key.
    static constexpr std::size_t kMaxPathPlies = 512;
    std::array<std::uint64_t, kMaxPathPlies> historyPath{};
    std::size_t historyLen = 0;
    std::size_t droppedKeys = 0;      // pushes beyond capacity, so pops stay balanced
    std::size_t repetitionFloor = 0;  // oldest index a repetition may match (reset by null moves)

    void pushKey(std::uint64_t key) noexcept {
        if (historyLen < kMaxPathPlies) {
            historyPath[historyLen++] = key;
        } else {
            ++droppedKeys;
        }
    }

    void popKey() noexcept {
        if (droppedKeys > 0) {
            --droppedKeys;
        } else if (historyLen > 0) {
            --historyLen;
        }
    }

    /// True if the current node's position occurred earlier with the same side to move,
    /// no further back than the last irreversible move (halfmove clock) or null move.
    [[nodiscard]] bool isRepetition(std::uint32_t halfmoveClock) const noexcept {
        if (droppedKeys > 0 || historyLen < 3) {
            return false;
        }
        const std::size_t current = historyLen - 1;
        const std::size_t maxLookback =
            std::min(current - repetitionFloor, static_cast<std::size_t>(halfmoveClock));
        for (std::size_t back = 2; back <= maxLookback; back += 2) {
            if (historyPath[current - back] == historyPath[current]) {
                return true;
            }
        }
        return false;
    }

    [[nodiscard]] bool checkStop(std::uint64_t currentNodes) noexcept {
        if (aborted) {
            return true;
        }
        if ((currentNodes & (kStopCheckInterval - 1U)) == 0) {
            if (stopToken && stopToken->isStopped()) {
                aborted = true;
                return true;
            }
            if (maxNodes.has_value() && currentNodes >= *maxNodes) {
                aborted = true;
                return true;
            }
            if (deadline.has_value() && std::chrono::steady_clock::now() >= *deadline) {
                aborted = true;
                return true;
            }
        }
        return false;
    }
};

// ─── Quiescence search ───────────────────────────────────────────────────────

std::int32_t quiescenceInternal(
    Position& position,
    std::int32_t alpha,
    std::int32_t beta,
    std::uint32_t ply,
    SearchStats& stats,
    const LeafEvaluator& evaluator,
    SearchContext* context) {
    ++stats.nodes;
    ++stats.qnodes;
    if (ply > stats.maxDepth) {
        stats.maxDepth = ply;
    }

    if (context && context->checkStop(stats.nodes)) {
        return alpha;
    }

    const bool inCheck = movegen::isInCheck(position);

    // 1. Quiescence depth limit: enforce unconditionally before any recursive search.
    // If at the limit:
    // - If in check, verify whether legal evasions exist to detect checkmate.
    //   If evasions exist, search depth-1 evasions to evaluate legitimate post-evasion
    //   leaves, penalizing the checking pressure rather than taking an unevaded stand-pat.
    // - If not in check, return stand-pat evaluation.
    if (ply >= kMaxQsearchDepth) {
        if (inCheck) {
            MoveList evasions;
            movegen::generateLegalMoves(position, evasions);
            if (evasions.empty()) {
                return -kMateScore + static_cast<std::int32_t>(ply);
            }
            orderMoves(position, evasions);
            std::int32_t bestEvasionScore = -kInfinity;
            for (std::size_t i = 0; i < evasions.size(); ++i) {
                const Move m = evasions[i];
                UndoState undo;
                (void)position.makeMove(m, undo);
                // Directly evaluate the leaf reached after the forced evasion
                const std::int32_t evasionScore = -evaluator(position);
                position.unmakeMove(m, undo);
                if (evasionScore > bestEvasionScore) {
                    bestEvasionScore = evasionScore;
                }
                if (bestEvasionScore > alpha) {
                    alpha = bestEvasionScore;
                }
                if (alpha >= beta) {
                    break;
                }
            }
            return bestEvasionScore;
        }
        return evaluator(position);
    }

    // 2. Terminal draw: 50-move rule and insufficient material (checkmate takes precedence)
    if (position.halfmoveClock() >= 100 || eval::hasInsufficientMaterial(position)) {
        if (inCheck) {
            MoveList evasions;
            movegen::generateLegalMoves(position, evasions);
            if (evasions.empty()) {
                return -kMateScore + static_cast<std::int32_t>(ply);
            }
        }
        return kDrawScore;
    }

    // 3. Check handling in quiescence:
    // If king is in check, stand-pat is NOT permitted. All legal evasions must be searched.
    if (inCheck) {
        MoveList evasions;
        movegen::generateLegalMoves(position, evasions);

        if (evasions.empty()) {
            return -kMateScore + static_cast<std::int32_t>(ply);
        }

        orderMoves(position, evasions);

        std::int32_t bestScore = -kInfinity;
        for (std::size_t i = 0; i < evasions.size(); ++i) {
            const Move m = evasions[i];
            UndoState undo;
            (void)position.makeMove(m, undo);
            const std::int32_t score = -quiescenceInternal(
                position, -beta, -alpha, ply + 1, stats, evaluator, context);
            position.unmakeMove(m, undo);

            if (context && context->aborted) {
                return alpha;
            }

            if (score > bestScore) {
                bestScore = score;
            }
            if (score > alpha) {
                alpha = score;
            }
            if (alpha >= beta) {
                ++stats.cutoffs;
                break;
            }
        }
        return bestScore;
    }

    // 4. Not in check: Stand-pat (the side to move can choose not to capture)
    const std::int32_t standPat = evaluator(position);
    if (standPat >= beta) {
        return standPat;
    }
    if (standPat > alpha) {
        alpha = standPat;
    }

    // 5. Generate and search only captures and promotions
    MoveList captures;
    movegen::generateLegalCaptures(position, captures);
    if (captures.empty()) {
        return standPat;
    }

    // Order captures by MVV-LVA priority
    orderMoves(position, captures);

    std::int32_t bestScore = standPat;
    for (std::size_t i = 0; i < captures.size(); ++i) {
        const Move m = captures[i];

        // Delta pruning: if standPat + captured_piece_value + safety_margin < alpha,
        // and it is not a promotion, this capture cannot possibly raise alpha.
        const Piece targetPiece = position.pieceAt(m.to());
        const std::int32_t victimVal = (targetPiece != Piece::None) ? eval::pieceTypeValue(typeOf(targetPiece)) : 100;
        constexpr std::int32_t kDeltaMargin = 200; // 2 pawns margin for positional swings
        if (m.promotion() == PieceType::None && (standPat + victimVal + kDeltaMargin < alpha)) {
            continue;
        }

        // SEE pruning in quiescence: skip captures with negative SEE (hanging attacks)
        if (!seeGe(position, m, 0)) {
            continue;
        }

        UndoState undo;
        (void)position.makeMove(m, undo);
        const std::int32_t score = -quiescenceInternal(
            position, -beta, -alpha, ply + 1, stats, evaluator, context);
        position.unmakeMove(m, undo);

        if (context && context->aborted) {
            return alpha;
        }

        if (score > bestScore) {
            bestScore = score;
        }
        if (score > alpha) {
            alpha = score;
        }
        if (alpha >= beta) {
            ++stats.cutoffs;
            break;
        }
    }

    return bestScore;
}

/// Late-move reduction in plies: grows with the logarithm of both depth and move number.
std::uint32_t lmrReduction(std::uint32_t depth, std::size_t moveIndex) noexcept {
    static const auto table = [] {
        std::array<std::array<std::uint8_t, 64>, 64> t{};
        for (std::size_t d = 1; d < 64; ++d) {
            for (std::size_t i = 1; i < 64; ++i) {
                t[d][i] = static_cast<std::uint8_t>(0.75 + std::log(d) * std::log(i) / 2.25);
            }
        }
        return t;
    }();
    return table[std::min(depth, 63U)][std::min<std::size_t>(moveIndex, 63)];
}

std::int32_t historyBonus(std::uint32_t depth) noexcept {
    return static_cast<std::int32_t>(std::min(depth * depth, 400U));
}

// ─── Enhanced Alpha-Beta (PVS, NMP, LMR, killers, history) ──────────────────

std::int32_t alphaBetaInternal(
    Position& position,
    std::int32_t alpha,
    std::int32_t beta,
    std::uint32_t depth,
    std::uint32_t ply,
    SearchStats& stats,
    const LeafEvaluator& evaluator,
    SearchContext* context) {
    ++stats.nodes;
    if (ply > stats.maxDepth) {
        stats.maxDepth = ply;
    }

    if (context && context->checkStop(stats.nodes)) {
        return alpha;
    }

    const std::uint64_t hash = position.zobristHash();

    // 1. Search-path repetition check (non-root nodes)
    if (ply > 0 && context && context->isRepetition(position.halfmoveClock())) {
        return kDrawScore;
    }

    // 2. Transposition table probe
    std::optional<Move> ttMove = std::nullopt;
    if (context && context->ttable) {
        ++stats.ttProbes;
        const auto ttProbe = context->ttable->probe(hash, ply);
        if (ttProbe.hit) {
            ++stats.ttHits;
            ttMove = ttProbe.move;
            // Can we use TT score for cutoff?
            // Only if depth of searched entry is >= current search depth
            // PV nodes are always searched so the reported line stays complete.
            if (ttProbe.depth >= depth && (beta - alpha == 1 || !context->options.staticPruning)) {
                if (ttProbe.bound == tt::Bound::Exact) {
                    ++stats.ttCutoffs;
                    return ttProbe.score;
                }
                if (ttProbe.bound == tt::Bound::Lower && ttProbe.score >= beta) {
                    ++stats.ttCutoffs;
                    return ttProbe.score;
                }
                if (ttProbe.bound == tt::Bound::Upper && ttProbe.score <= alpha) {
                    ++stats.ttCutoffs;
                    return ttProbe.score;
                }
            }
        }
    }

    // 2. Generate legal moves to detect terminal conditions
    MoveList legalMoves;
    movegen::generateLegalMoves(position, legalMoves);

    if (legalMoves.empty()) {
        if (movegen::isInCheck(position)) {
            return -kMateScore + static_cast<std::int32_t>(ply);
        }
        return kDrawScore;
    }

    // 3. Terminal draw: 50-move rule and insufficient material check (mate takes precedence)
    if (position.halfmoveClock() >= 100 || eval::hasInsufficientMaterial(position)) {
        return kDrawScore;
    }

    const bool inCheck = movegen::isInCheck(position);

    // Check extension: a side in check has few legal replies, so searching them one ply deeper is
    // cheap and keeps forced sequences of checks from being cut off at the horizon. Capped by ply so
    // long checking sequences cannot grow the path without bound.
    if (inCheck && context && context->options.checkExtension &&
        ply < SearchOptions::kMaxExtensionPly) {
        ++depth;
    }

    // 4. Leaf node: transition to Quiescence search
    if (depth == 0) {
        return quiescenceInternal(position, alpha, beta, ply, stats, evaluator, context);
    }

    const bool isPvNode = (beta - alpha > 1);  // True when window is wider than null-window

    // ── Static pruning ─────────────────────────────────────────────────────
    // Near the leaves the static score is a good guess of the outcome. If it beats beta by more than
    // a few plies could change, trust it. `futile` marks nodes so far below alpha that quiet moves
    // are skipped in the move loop. Mate scores are never pruned against.
    const bool staticPruning = context && context->options.staticPruning && !inCheck && !isPvNode &&
                               !isMateScore(alpha) && !isMateScore(beta);
    const std::int32_t staticEval = staticPruning ? evaluator(position) : 0;
    const std::int32_t depthMargin = 80 * static_cast<std::int32_t>(depth);
    if (staticPruning && depth <= 6 && staticEval - depthMargin >= beta) {
        return staticEval;
    }
    const bool futile = staticPruning && depth <= 4 && staticEval + 100 + depthMargin <= alpha;

    // ── Null-move pruning ─────────────────────────────────────────────────
    // Conditions: not in check, not a PV node, sufficient depth, sufficient material.
    // The zugzwang safeguard: require at least one non-pawn piece so that passing a turn
    // is not catastrophically incorrect (e.g., king+pawns endgames are risky).
    if (context && context->options.nullMovePruning && !inCheck && !isPvNode && depth >= 2 &&
        (!staticPruning || staticEval >= beta)) {
        const std::uint32_t nmpR    = context->options.nullMoveReduction + depth / 6U;
        const std::int32_t minPieces = context->options.nullMoveMinPieces;

        // Count non-pawn/king pieces for the side to move
        const Color stm         = position.sideToMove();
        const Bitboard ownKnights = position.pieces(stm, PieceType::Knight);
        const Bitboard ownBishops = position.pieces(stm, PieceType::Bishop);
        const Bitboard ownRooks   = position.pieces(stm, PieceType::Rook);
        const Bitboard ownQueens  = position.pieces(stm, PieceType::Queen);
        const std::int32_t nonPawnCount = static_cast<std::int32_t>(
            rooksac::popCount(ownKnights) + rooksac::popCount(ownBishops) +
            rooksac::popCount(ownRooks)   + rooksac::popCount(ownQueens));

        if (nonPawnCount >= minPieces && depth >= context->options.nullMoveReduction) {
            UndoState undo;
            position.makeNullMove(undo);
            // A null move is not a real move: no repetition may span it.
            const std::size_t savedFloor = context ? context->repetitionFloor : 0;
            if (context) {
                context->pushKey(position.zobristHash());
                context->repetitionFloor = context->historyLen - 1;
            }

            const std::uint32_t reducedDepth = depth > nmpR + 1 ? depth - 1 - nmpR : 0;
            const std::int32_t nullScore = -alphaBetaInternal(
                position, -beta, -(beta - 1), reducedDepth, ply + 1, stats, evaluator, context);

            if (context) {
                context->popKey();
                context->repetitionFloor = savedFloor;
            }
            position.unmakeNullMove(undo);

            if (context && context->aborted) {
                return alpha;
            }

            if (nullScore >= beta) {
                ++stats.cutoffs;
                ++stats.nmpCutoffs;
                // Avoid returning mate scores that are unreliable from null-move search
                return (nullScore >= kMateScore - kMaxMatePly) ? beta : nullScore;
            }
        }
    }

    // 5. Staged move ordering (with TT best move, killers, and history prioritised)
    KillerTable*  killers = (context && context->options.killerMoves)  ? context->killers  : nullptr;
    HistoryTable* history = (context && context->options.historyHeuristic) ? context->history : nullptr;

    std::vector<float> movePolicy;
    if (context && context->options.usePolicy && depth >= SearchOptions::kMinPolicyDepth) {
        movePolicy = neural::getGlobalNeuralEvaluator().movePolicy(position, legalMoves);
    }
    orderMoves(position, legalMoves, ttMove, killers, ply, history, movePolicy);

    // 6. Fail-soft Alpha-Beta with PVS and LMR
    const std::int32_t originalAlpha = alpha;
    std::int32_t bestScore           = -kInfinity;
    std::optional<Move> bestMove     = std::nullopt;
    const bool usePvs = context && context->options.pvSearch;
    const bool useLmr = context && context->options.lmr;

    for (std::size_t i = 0; i < legalMoves.size(); ++i) {
        const Move m = legalMoves[i];
        UndoState undo;
        (void)position.makeMove(m, undo);
        if (context) {
            context->pushKey(position.zobristHash());
        }

        const bool isCapture = m.promotion() != PieceType::None || undo.capturedPiece != Piece::None;
        const bool givesCheck = movegen::isInCheck(position);

        // Once one move has a real score, skip quiet moves that the static score says cannot help,
        // and the tail of a well-ordered move list at shallow depth.
        if (staticPruning && bestScore > -kMateScore + kMaxMatePly && !isCapture && !givesCheck &&
            (futile || (depth <= 4 && i >= 4U + 2U * depth * depth))) {
            if (context) {
                context->popKey();
            }
            position.unmakeMove(m, undo);
            bestScore = std::max(bestScore, std::min(alpha, staticEval));
            continue;
        }

        std::int32_t score = 0;

        if (i == 0 || !usePvs) {
            // First move (or PVS disabled): search with full window
            score = -alphaBetaInternal(
                position, -beta, -alpha, depth - 1, ply + 1, stats, evaluator, context);
        } else {
            // LMR: late quiet moves at sufficient depth get a depth-scaled reduction first.
            // Safety constraints:
            // - Do not reduce captures or promotions
            // - Do not reduce when in check
            // - Do not reduce moves that give check
            // - Do not reduce killer moves
            const bool isKiller = (killers != nullptr && ply < SearchOptions::kMaxKillerPly) &&
                                  ((*killers)[ply][0].encoded() == m.encoded() ||
                                   (*killers)[ply][1].encoded() == m.encoded());

            bool doLmr = useLmr &&
                         !isCapture &&
                         !inCheck &&
                         !givesCheck &&
                         !isKiller &&
                         depth >= context->options.lmrMinDepth &&
                         i    >= context->options.lmrMoveThreshold;

            std::uint32_t reduction   = 0U;
            if (doLmr) {
                reduction = lmrReduction(depth, i);
                if (isPvNode && reduction > 1U) {
                    --reduction;
                }
                ++stats.lmrReductions;
            }
            std::uint32_t searchDepth = (depth > 0) ? (depth - 1) : 0;
            // Clamp reduction so we never search at negative depth
            if (reduction > searchDepth) {
                reduction = searchDepth;
            }

            // PVS: null-window search first
            score = -alphaBetaInternal(
                position, -(alpha + 1), -alpha, searchDepth - reduction, ply + 1, stats, evaluator, context);

            // A reduced move that beats alpha is confirmed at full depth, and only a move that
            // still beats alpha inside an open window needs the full window.
            if (score > alpha && reduction > 0) {
                ++stats.lmrResearches;
                score = -alphaBetaInternal(
                    position, -(alpha + 1), -alpha, depth - 1, ply + 1, stats, evaluator, context);
            }
            if (score > alpha && score < beta) {
                score = -alphaBetaInternal(
                    position, -beta, -alpha, depth - 1, ply + 1, stats, evaluator, context);
            }
        }

        if (context) {
            context->popKey();
        }
        position.unmakeMove(m, undo);

        if (context && context->aborted) {
            return alpha;
        }

        if (score > bestScore) {
            bestScore = score;
            bestMove  = m;
        }
        if (score > alpha) {
            alpha = score;
        }
        if (alpha >= beta) {
            ++stats.cutoffs;

            // Killer move and history update: record quiet moves that caused a beta cutoff
            if (undo.capturedPiece == Piece::None && m.promotion() == PieceType::None) {
                if (killers != nullptr) {
                    storeKillerMove(*killers, ply, m);
                }
                if (history != nullptr) {
                    updateHistory(*history, position, m, historyBonus(depth));
                    // The quiet moves tried before this one were ordered too high.
                    for (std::size_t j = 0; j < i; ++j) {
                        const Move earlier = legalMoves[j];
                        if (position.pieceAt(earlier.to()) == Piece::None && earlier.promotion() == PieceType::None) {
                            updateHistory(*history, position, earlier, -historyBonus(depth));
                        }
                    }
                }
            }

            break;  // Beta cutoff (fail-high)
        }
    }

    // 7. Store result in Transposition Table if not aborted
    if (context && context->ttable && (!context->aborted)) {
        tt::Bound bound = tt::Bound::Exact;
        if (bestScore <= originalAlpha) {
            bound = tt::Bound::Upper;
        } else if (bestScore >= beta) {
            bound = tt::Bound::Lower;
        }
        context->ttable->store(hash, ply, depth, bestScore, bound, bestMove);
    }

    return bestScore;
}

}  // namespace

/// Follows best moves stored in the transposition table from the root, keeping only legal
/// moves and stopping at a repeated position, so the line is always playable.
std::vector<Move> extractPv(Position& position, const tt::TranspositionTable* ttable, Move firstMove) {
    constexpr std::size_t kMaxPvLength = 32;
    std::vector<Move> pv{firstMove};
    std::vector<UndoState> undos(1);
    std::vector<std::uint64_t> seen{position.zobristHash()};

    (void)position.makeMove(firstMove, undos.back());
    while (ttable != nullptr && pv.size() < kMaxPvLength) {
        if (std::find(seen.begin(), seen.end(), position.zobristHash()) != seen.end()) {
            break;
        }
        seen.push_back(position.zobristHash());
        const auto probe = ttable->probe(position.zobristHash(), 0);
        if (!probe.hit || !probe.move.has_value()) {
            break;
        }
        MoveList legal;
        movegen::generateLegalMoves(position, legal);
        if (!legal.contains(*probe.move)) {
            break;
        }
        pv.push_back(*probe.move);
        undos.emplace_back();
        (void)position.makeMove(pv.back(), undos.back());
    }
    for (std::size_t i = pv.size(); i-- > 0;) {
        position.unmakeMove(pv[i], undos[i]);
    }
    return pv;
}

// ─── Public API ───────────────────────────────────────────────────────────────

std::int32_t quiescence(
    Position& position,
    std::int32_t alpha,
    std::int32_t beta,
    std::uint32_t ply,
    SearchStats& stats,
    const LeafEvaluator& evaluator) {
    return quiescenceInternal(position, alpha, beta, ply, stats, evaluator, nullptr);
}

std::int32_t negamax(
    Position& position,
    std::uint32_t depth,
    std::uint32_t ply,
    SearchStats& stats,
    const LeafEvaluator& evaluator) {
    ++stats.nodes;
    if (ply > stats.maxDepth) {
        stats.maxDepth = ply;
    }

    MoveList legalMoves;
    movegen::generateLegalMoves(position, legalMoves);

    if (legalMoves.empty()) {
        if (movegen::isInCheck(position)) {
            return -kMateScore + static_cast<std::int32_t>(ply);
        }
        return kDrawScore;
    }

    if (position.halfmoveClock() >= 100 || eval::hasInsufficientMaterial(position)) {
        return kDrawScore;
    }

    if (depth == 0) {
        return evaluator(position);
    }

    std::int32_t bestScore = -kInfinity;

    for (std::size_t i = 0; i < legalMoves.size(); ++i) {
        const Move m = legalMoves[i];
        UndoState undo;
        (void)position.makeMove(m, undo);
        const std::int32_t score = -negamax(position, depth - 1, ply + 1, stats, evaluator);
        position.unmakeMove(m, undo);

        if (score > bestScore) {
            bestScore = score;
        }
    }

    return bestScore;
}

std::int32_t alphaBeta(
    Position& position,
    std::int32_t alpha,
    std::int32_t beta,
    std::uint32_t depth,
    std::uint32_t ply,
    SearchStats& stats,
    const LeafEvaluator& evaluator) {
    return alphaBetaInternal(position, alpha, beta, depth, ply, stats, evaluator, nullptr);
}

SearchResult searchMinimax(
    Position& position,
    const SearchLimits& limits,
    const LeafEvaluator& evaluator) {
    SearchResult result;
    result.stats.nodes    = 1;  // Root node visited
    result.stats.maxDepth = 0;
    result.stats.cutoffs  = 0;

    if (limits.depth == 0) {
        result.score    = evaluator(position);
        result.bestMove = std::nullopt;
        return result;
    }

    MoveList legalMoves;
    movegen::generateLegalMoves(position, legalMoves);

    if (legalMoves.empty()) {
        if (movegen::isInCheck(position)) {
            result.score = -kMateScore;
        } else {
            result.score = kDrawScore;
        }
        result.bestMove = std::nullopt;
        return result;
    }

    if (position.halfmoveClock() >= 100 || eval::hasInsufficientMaterial(position)) {
        result.score    = kDrawScore;
        result.bestMove = std::nullopt;
        return result;
    }

    std::int32_t bestScore       = -kInfinity;
    std::optional<Move> bestMove = legalMoves[0];

    for (std::size_t i = 0; i < legalMoves.size(); ++i) {
        const Move m = legalMoves[i];
        UndoState undo;
        (void)position.makeMove(m, undo);
        const std::int32_t score = -negamax(position, limits.depth - 1, 1, result.stats, evaluator);
        position.unmakeMove(m, undo);

        if (score > bestScore) {
            bestScore = score;
            bestMove  = m;
        }
    }

    result.bestMove       = bestMove;
    result.score          = bestScore;
    result.completedDepth = limits.depth;
    return result;
}

SearchResult search(
    Position& position,
    const SearchLimits& limits,
    const LeafEvaluator& evaluator,
    SearchStopToken* stopToken,
    tt::TranspositionTable* ttable,
    const SearchOptions& options,
    const DepthCallback* depthCallback) {
    SearchContext context;
    context.stopToken = stopToken;
    context.ttable    = ttable;
    context.maxNodes  = limits.maxNodes;
    context.options   = options;

    // Killer table: zero-initialized (default Move is a null/invalid move)
    KillerTable killerTable{};
    if (options.killerMoves) {
        context.killers = &killerTable;
    }

    // History table: zero-initialized on each new search invocation
    HistoryTable historyTable{};
    clearHistory(historyTable);
    if (options.historyHeuristic) {
        context.history = &historyTable;
    }

    // Time allocation setup
    std::optional<std::uint32_t> optimalTimeMs;
    if (limits.timeAllocation.has_value()) {
        optimalTimeMs   = limits.timeAllocation->optimalTimeMs;
        context.deadline = context.startTime + std::chrono::milliseconds(limits.timeAllocation->maximumTimeMs);
    } else if (limits.moveTimeMs.has_value() || limits.remainingTimeMs.has_value()) {
        TimeControl tc;
        tc.moveTimeMs      = limits.moveTimeMs;
        tc.remainingTimeMs = limits.remainingTimeMs;
        tc.incrementMs     = limits.incrementMs;
        tc.movesToGo       = limits.movesToGo;
        const TimeAllocation alloc = TimeManager::allocate(tc);
        optimalTimeMs    = alloc.optimalTimeMs;
        context.deadline = context.startTime + std::chrono::milliseconds(alloc.maximumTimeMs);
    }

    // Seed earlier game positions (only those since the last irreversible move can
    // repeat), then the root position.
    const std::size_t relevantHistory =
        std::min({limits.gameHistory.size(), static_cast<std::size_t>(position.halfmoveClock()),
                  SearchContext::kMaxPathPlies / 2});
    for (std::size_t i = limits.gameHistory.size() - relevantHistory; i < limits.gameHistory.size(); ++i) {
        context.pushKey(limits.gameHistory[i]);
    }
    context.pushKey(position.zobristHash());

    SearchResult lastCompletedResult;
    lastCompletedResult.stats.nodes    = 1;  // Root node visited
    lastCompletedResult.stats.maxDepth = 0;
    lastCompletedResult.stats.cutoffs  = 0;

    MoveList legalMoves;
    movegen::generateLegalMoves(position, legalMoves);

    if (legalMoves.empty()) {
        if (movegen::isInCheck(position)) {
            lastCompletedResult.score = -kMateScore;
        } else {
            lastCompletedResult.score = kDrawScore;
        }
        lastCompletedResult.bestMove = std::nullopt;
        return lastCompletedResult;
    }

    if (position.halfmoveClock() >= 100) {
        lastCompletedResult.score    = kDrawScore;
        lastCompletedResult.bestMove = std::nullopt;
        return lastCompletedResult;
    }

    if (eval::hasInsufficientMaterial(position)) {
        lastCompletedResult.score    = kDrawScore;
        lastCompletedResult.bestMove = legalMoves[0];
        lastCompletedResult.completedDepth = 1;
        return lastCompletedResult;
    }

    // Legal fallback move guaranteed before starting deep search
    lastCompletedResult.bestMove     = legalMoves[0];
    lastCompletedResult.score        = evaluator(position);
    lastCompletedResult.completedDepth = 0;

    // Single legal move optimization:
    // If there is only one legal move and we are in clock-managed play (optimalTimeMs set),
    // return immediately without wasting clock on an inevitable move.
    if (legalMoves.size() == 1U && optimalTimeMs.has_value()) {
        lastCompletedResult.completedDepth = 1;
        return lastCompletedResult;
    }

    std::optional<Move> pvMove  = std::nullopt;
    const std::uint32_t maxDepth = std::clamp(limits.depth, 1U, 64U);

    // Iterative Deepening loop: depth 1 upward
    for (std::uint32_t currentDepth = 1; currentDepth <= maxDepth; ++currentDepth) {
        if (context.stopToken && context.stopToken->isStopped()) {
            lastCompletedResult.interrupted = true;
            break;
        }

        // Root move ordering: PV move from previous iteration is ordered first
        std::vector<float> rootPolicy;
        if (options.usePolicy) {
            rootPolicy = neural::getGlobalNeuralEvaluator().movePolicy(position, legalMoves);
        }
        orderMoves(position, legalMoves, pvMove, context.killers, 0, context.history, rootPolicy);

        // ── Aspiration windows ───────────────────────────────────────────────
        // Use full window for depth 1 (no prior score to center on).
        // From depth 2 onward, try a narrow window and widen progressively on failure.
        std::int32_t aspirationAlpha = -kInfinity;
        std::int32_t aspirationBeta  = kInfinity;
        std::int32_t aspirationDelta = options.aspirationDelta;

        if (options.aspirationWindows && currentDepth >= 2) {
            const std::int32_t prevScore = lastCompletedResult.score;
            aspirationAlpha = prevScore - aspirationDelta;
            aspirationBeta  = prevScore + aspirationDelta;
        }

        std::int32_t iterationBestScore       = -kInfinity;
        std::optional<Move> iterationBestMove = legalMoves[0];

        // Aspiration search loop: widen window progressively until we succeed or use full window
        bool aspirationDone = false;
        while (!aspirationDone) {
            std::int32_t alpha  = aspirationAlpha;
            const std::int32_t beta = aspirationBeta;
            iterationBestScore  = -kInfinity;
            iterationBestMove   = legalMoves[0];

            for (std::size_t i = 0; i < legalMoves.size(); ++i) {
                const Move m = legalMoves[i];
                UndoState undo;
                (void)position.makeMove(m, undo);
                context.pushKey(position.zobristHash());
                const auto searchMove = [&](std::int32_t upper) {
                    return -alphaBetaInternal(position, -upper, -alpha, currentDepth - 1, 1,
                                              lastCompletedResult.stats, evaluator, &context);
                };
                const bool nullWindow = options.pvSearch && i > 0 && alpha > -kInfinity;
                std::int32_t score = searchMove(nullWindow ? alpha + 1 : beta);
                if (nullWindow && score > alpha && score < beta && !context.aborted) {
                    score = searchMove(beta);
                }
                context.popKey();
                position.unmakeMove(m, undo);

                if (context.aborted) {
                    break;
                }

                if (score > iterationBestScore) {
                    iterationBestScore = score;
                    iterationBestMove  = m;
                }
                if (score > alpha) {
                    alpha = score;
                }
                if (alpha >= beta) {
                    break;
                }
            }

            if (context.aborted) {
                break;
            }

            // Aspiration window result: a score on or outside a finite bound is only a bound,
            // so widen that side (doubling the step, eventually to infinity) and search again.
            // The iteration is accepted only once the score lies strictly inside the window.
            if (iterationBestScore <= aspirationAlpha && aspirationAlpha > -kInfinity) {
                aspirationDelta *= 2;
                aspirationAlpha = (aspirationAlpha - aspirationDelta < -kInfinity / 2)
                                      ? -kInfinity : aspirationAlpha - aspirationDelta;
            } else if (iterationBestScore >= aspirationBeta && aspirationBeta < kInfinity) {
                aspirationDelta *= 2;
                aspirationBeta = (aspirationBeta + aspirationDelta > kInfinity / 2)
                                     ? kInfinity : aspirationBeta + aspirationDelta;
            } else {
                aspirationDone = true;
            }
        }

        if (context.aborted) {
            lastCompletedResult.interrupted = true;
            // The previous best move is searched first, so any move that beat it in this deeper,
            // unfinished iteration is the better choice. Bounds from a failed window do not count.
            if (iterationBestScore > aspirationAlpha && iterationBestScore < aspirationBeta &&
                iterationBestMove->encoded() != lastCompletedResult.bestMove->encoded()) {
                lastCompletedResult.bestMove = iterationBestMove;
                lastCompletedResult.score    = iterationBestScore;
                lastCompletedResult.pv       = extractPv(position, ttable, *iterationBestMove);
            }
            break;
        }

        // Iteration fully completed: update lastCompletedResult
        lastCompletedResult.bestMove     = iterationBestMove;
        lastCompletedResult.pv           = extractPv(position, ttable, *iterationBestMove);
        lastCompletedResult.score        = iterationBestScore;
        lastCompletedResult.completedDepth = currentDepth;
        pvMove = iterationBestMove;

        // Notify caller of completed iteration (e.g. to emit UCI info lines)
        if (depthCallback) {
            (*depthCallback)(currentDepth, iterationBestScore,
                             lastCompletedResult.stats.nodes, lastCompletedResult.pv);
        }

        // Store root position in TT
        if (ttable) {
            ttable->store(position.zobristHash(), 0, currentDepth, iterationBestScore, tt::Bound::Exact, iterationBestMove);
        }

        // Adaptive time management check:
        // In game-tree search, each subsequent depth typically takes 3x to 4x the cumulative
        // time spent so far (the effective branching factor).
        // If elapsedMs exceeds optimalTimeMs, or if elapsedMs is already more than 50% of optimalTimeMs
        // at depth >= 5 (making it mathematically improbable that the next depth will finish before optimalTimeMs),
        // we break to preserve clock. Arithmetic uses uint64_t to prevent overflow on large elapsed values.
        if (optimalTimeMs.has_value()) {
            const auto elapsedMs = static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::steady_clock::now() - context.startTime).count());
            if (elapsedMs >= *optimalTimeMs) {
                break;
            }
            if (currentDepth >= 5 && elapsedMs * 2ULL >= static_cast<std::uint64_t>(*optimalTimeMs)) {
                break;
            }
        }

        // Stop if a checkmate was found
        if (isMateScore(iterationBestScore)) {
            break;
        }
    }

    return lastCompletedResult;
}

}  // namespace search
}  // namespace rooksac
