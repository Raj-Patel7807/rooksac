#include <array>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "rooksac/legal_movegen.hpp"
#include "rooksac/evaluation.hpp"
#include "rooksac/move_order.hpp"
#include "rooksac/neural_evaluator.hpp"
#include "rooksac/position.hpp"
#include "rooksac/search.hpp"
#include "rooksac/sha256.hpp"
#include "rooksac/uci.hpp"

namespace {

std::string sourcePath(const std::string& relative) {
    return std::string(ROOKSAC_SOURCE_DIR) + "/" + relative;
}

// Locally exported test model; model files are not committed, so tests that need it skip.
const std::string kTestModelPath = sourcePath("research/checkpoints/model_test.rks");

std::string tempPath(const std::string& name) {
    return (std::filesystem::temp_directory_path() / ("rooksac_" + name)).string();
}

using namespace rooksac;
using namespace rooksac::neural;

void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "Test failure: " << message << '\n';
        std::exit(EXIT_FAILURE);
    }
}

void testFeatureEncodingDimensionsAndPlanes() {
    auto posOpt = Position::fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    require(posOpt.hasValue(), "Startpos parses");
    const auto pos = *posOpt;

    const FeatureTensor tensor = encodePosition(pos);
    require(tensor.size() == kInputTensorSize, "Tensor size matches 18 * 64");

    // White pawn on a2 (index 8): should be 1.0 in plane 0
    require(tensor[0 * 64 + 8] == 1.0f, "White pawn plane has a2 active");
    // Black pawn on a7 (index 48): should be 1.0 in plane 6
    require(tensor[6 * 64 + 48] == 1.0f, "Black pawn plane has a7 active");
    // Plane 12 (Side to move) should be 1.0 for White
    require(tensor[12 * 64 + 0] == 1.0f, "Side to move plane is 1.0 for White");
}

void testGoldenPositionEncodingsMatchPython() {
    std::ifstream file(sourcePath("research/tests/golden_tensors.json"));
    require(file.is_open(), "golden_tensors.json file opens");

    std::stringstream buffer;
    buffer << file.rdbuf();
    const std::string content = buffer.str();

    // Parse simple JSON array containing name, fen, tensor_flat
    // Find each position block
    std::size_t pos = 0;
    std::size_t verifiedCount = 0;

    while ((pos = content.find("\"fen\": \"", pos)) != std::string::npos) {
        pos += 8;
        const std::size_t endFen = content.find('"', pos);
        require(endFen != std::string::npos, "Valid FEN closing quote");
        const std::string fen = content.substr(pos, endFen - pos);

        // Find tensor_flat: [ ... ]
        const std::size_t startArray = content.find("[", endFen);
        const std::size_t endArray = content.find("]", startArray);
        require(startArray != std::string::npos && endArray != std::string::npos, "Valid tensor array");

        const std::string arrayStr = content.substr(startArray + 1, endArray - startArray - 1);
        std::stringstream ss(arrayStr);
        std::vector<float> pythonTensor;
        pythonTensor.reserve(kInputTensorSize);
        std::string token;
        while (std::getline(ss, token, ',')) {
            // Trim whitespace
            token.erase(0, token.find_first_not_of(" \t\r\n"));
            token.erase(token.find_last_not_of(" \t\r\n") + 1);
            if (!token.empty()) {
                pythonTensor.push_back(std::stof(token));
            }
        }

        require(pythonTensor.size() == kInputTensorSize, "Python tensor has exactly 1152 elements");

        auto posOpt = Position::fromFen(fen);
        require(posOpt.hasValue(), "Golden FEN parses in C++");
        const FeatureTensor cppTensor = encodePosition(*posOpt);

        for (std::size_t i = 0; i < kInputTensorSize; ++i) {
            require(cppTensor[i] == pythonTensor[i], "C++ and Python tensors match exactly at index");
        }

        ++verifiedCount;
        pos = endArray + 1;
    }

    require(verifiedCount >= 15, "At least 15 golden positions verified against Python");
    std::cout << "Verified " << verifiedCount << " golden position encodings with 100% exact C++/Python match.\n";
}

void testActionEncodingBijectiveAndDistinctPromotions() {
    // 1. Check distinct promotion actions for White promotions (e7e8)
    const Square e7 = makeSquare(File::E, Rank::Seven);
    const Square e8 = makeSquare(File::E, Rank::Eight);
    const Square d8 = makeSquare(File::D, Rank::Eight);

    const auto moveQ = *Move::create(e7, e8, PieceType::Queen);
    const auto moveN = *Move::create(e7, e8, PieceType::Knight);
    const auto moveB = *Move::create(e7, e8, PieceType::Bishop);
    const auto moveR = *Move::create(e7, e8, PieceType::Rook);

    const auto idxQ = encodeMove(moveQ);
    const auto idxN = encodeMove(moveN);
    const auto idxB = encodeMove(moveB);
    const auto idxR = encodeMove(moveR);

    require(idxQ < kStandardActions, "Queen promotion uses standard action index");
    require(idxN >= kStandardActions, "Knight underpromotion uses underpromotion action index");
    require(idxB >= kStandardActions, "Bishop underpromotion uses underpromotion action index");
    require(idxR >= kStandardActions, "Rook underpromotion uses underpromotion action index");

    require(idxQ != idxN, "Queen and Knight promotions have distinct action indices");
    require(idxQ != idxB, "Queen and Bishop promotions have distinct action indices");
    require(idxQ != idxR, "Queen and Rook promotions have distinct action indices");
    require(idxN != idxB, "Knight and Bishop promotions have distinct action indices");
    require(idxN != idxR, "Knight and Rook promotions have distinct action indices");
    require(idxB != idxR, "Bishop and Rook promotions have distinct action indices");

    // 2. Capture promotions: e7d8 and e7f8
    const auto moveCapN = *Move::create(e7, d8, PieceType::Knight);
    const auto idxCapN = encodeMove(moveCapN);
    require(idxCapN != idxN, "Straight and capture knight promotions have distinct action indices");

    // 3. Black promotions: e2e1
    const Square e2 = makeSquare(File::E, Rank::Two);
    const Square e1 = makeSquare(File::E, Rank::One);
    const auto bMoveQ = *Move::create(e2, e1, PieceType::Queen);
    const auto bMoveN = *Move::create(e2, e1, PieceType::Knight);
    const auto bMoveB = *Move::create(e2, e1, PieceType::Bishop);
    const auto bMoveR = *Move::create(e2, e1, PieceType::Rook);

    const auto bIdxQ = encodeMove(bMoveQ);
    const auto bIdxN = encodeMove(bMoveN);
    const auto bIdxB = encodeMove(bMoveB);
    const auto bIdxR = encodeMove(bMoveR);

    require(bIdxQ != bIdxN && bIdxQ != bIdxB && bIdxQ != bIdxR, "Black promo actions distinct from each other");
    require(bIdxN != bIdxB && bIdxN != bIdxR && bIdxB != bIdxR, "Black underpromos distinct");
    require(bIdxN != idxN, "White and Black underpromos have distinct indices");

    // 4. Decode round-trip for promotions
    const auto decQ = decodeMove(idxQ);
    const auto decN = decodeMove(idxN);
    const auto decB = decodeMove(idxB);
    const auto decR = decodeMove(idxR);

    require(decQ.has_value() && decQ->from() == e7 && decQ->to() == e8 && decQ->promotion() == PieceType::Queen, "Queen promo roundtrip");
    require(decN.has_value() && decN->from() == e7 && decN->to() == e8 && decN->promotion() == PieceType::Knight, "Knight promo roundtrip");
    require(decB.has_value() && decB->from() == e7 && decB->to() == e8 && decB->promotion() == PieceType::Bishop, "Bishop promo roundtrip");
    require(decR.has_value() && decR->from() == e7 && decR->to() == e8 && decR->promotion() == PieceType::Rook, "Rook promo roundtrip");

    // 5. Decode round-trip for Black promotions
    const auto decBN = decodeMove(bIdxN);
    require(decBN.has_value() && decBN->from() == e2 && decBN->to() == e1 && decBN->promotion() == PieceType::Knight, "Black Knight promo roundtrip");

    // 6. Non-promotion standard move round-trip
    const Square e4 = makeSquare(File::E, Rank::Four);
    const auto moveStd = *Move::create(e2, e4, PieceType::None);
    const auto idxStd = encodeMove(moveStd);
    const auto decStd = decodeMove(idxStd);
    require(decStd.has_value() && decStd->from() == e2 && decStd->to() == e4 && decStd->promotion() == PieceType::None, "Standard move roundtrip");
}

void testValueCalibrationRoundtrip() {
    // Value = 0.0 -> Centipawns = 0
    require(valueToCentipawns(0.0f) == 0, "v=0.0 maps to 0 cp");

    // Symmetry: valueToCentipawns(v) == -valueToCentipawns(-v)
    const std::int32_t cpPos = valueToCentipawns(0.5f);
    const std::int32_t cpNeg = valueToCentipawns(-0.5f);
    require(cpPos == -cpNeg, "valueToCentipawns is symmetric around 0");
    require(cpPos > 0, "Positive value maps to positive centipawns");
}

void testModelLoadingAndFallback() {
    NeuralEvaluator evaluator;

    // 1. Missing model with allowFallback=false should fail
    const bool strictFail = evaluator.loadModel("non_existent_model.rks", /*allowFallback=*/false);
    require(!strictFail, "Loading missing model without fallback fails strictly");
    require(!evaluator.isLoaded(), "Evaluator is not loaded after failed load");

    // 2. Missing model with allowFallback=true falls back cleanly to Classical
    const bool fallbackOk = evaluator.loadModel("non_existent_model.rks", /*allowFallback=*/true);
    require(fallbackOk, "Loading missing model with fallback returns true");
    require(!evaluator.isLoaded(), "Evaluator is marked not loaded (fallback active)");
    require(evaluator.lastError() == "Cannot access model file", "Missing file reason is recorded");
    require(evaluator.lastError().find("non_existent") == std::string::npos, "Reason never contains the path");

    // 3. Fallback evaluation produces valid classical centipawn score
    auto pos = Position::startPosition();
    require(evaluator.evaluateSideToMove(pos) == eval::evaluateSideToMove(pos), "Fallback score is the classical one");
}

void testModelFormatRejectionAndIntegrityChecks() {
    NeuralEvaluator evaluator;

    // 1. Test truncated file rejection
    {
        std::ofstream out(tempPath("test_truncated.rks"), std::ios::binary);
        out.write("ROOKSAC2", 8);
        out.close();
        require(!evaluator.loadModel(tempPath("test_truncated.rks"), false), "Truncated header rejected");
    }

    // 2. Test corrupted magic bytes rejection
    {
        std::ifstream src(kTestModelPath, std::ios::binary);
        if (src.is_open()) {
            std::vector<char> buffer((std::istreambuf_iterator<char>(src)), std::istreambuf_iterator<char>());
            src.close();
            buffer[0] = 'B';
            buffer[1] = 'A';
            buffer[2] = 'D';
            buffer[3] = '!';
            std::ofstream out(tempPath("test_bad_magic.rks"), std::ios::binary);
            out.write(buffer.data(), static_cast<std::streamsize>(buffer.size()));
            out.close();
            require(!evaluator.loadModel(tempPath("test_bad_magic.rks"), false), "Bad magic rejected");
        }
    }

    // 3. Test corrupted SHA-256 checksum rejection
    {
        std::ifstream src(kTestModelPath, std::ios::binary);
        if (src.is_open()) {
            std::vector<char> buffer((std::istreambuf_iterator<char>(src)), std::istreambuf_iterator<char>());
            src.close();
            // Corrupt a weight byte
            if (buffer.size() > 100) {
                buffer[80] ^= 0x55;
            }
            std::ofstream out(tempPath("test_corrupt_weight.rks"), std::ios::binary);
            out.write(buffer.data(), static_cast<std::streamsize>(buffer.size()));
            out.close();
            require(!evaluator.loadModel(tempPath("test_corrupt_weight.rks"), false), "Corrupted weight checksum mismatch rejected");
        }
    }

    // 4. Test trailing unexpected payload rejection
    {
        std::ifstream src(kTestModelPath, std::ios::binary);
        if (src.is_open()) {
            std::vector<char> buffer((std::istreambuf_iterator<char>(src)), std::istreambuf_iterator<char>());
            src.close();
            buffer.push_back('X');
            buffer.push_back('Y');
            buffer.push_back('Z');
            std::ofstream out(tempPath("test_trailing_bytes.rks"), std::ios::binary);
            out.write(buffer.data(), static_cast<std::streamsize>(buffer.size()));
            out.close();
            require(!evaluator.loadModel(tempPath("test_trailing_bytes.rks"), false), "Trailing payload rejected");
        }
    }
}

void testRealModelInference() {
    const std::string modelPath = kTestModelPath;
    std::ifstream f(modelPath, std::ios::binary);
    if (!f.is_open()) {
        std::cout << "Skipping real model inference test: " << modelPath << " not found.\n";
        return;
    }

    NeuralEvaluator evaluator;
    const bool loaded = evaluator.loadModel(modelPath, /*allowFallback=*/false);
    require(loaded, "Loads real exported .rks model");
    require(evaluator.isLoaded(), "Evaluator isLoaded() is true");
    require(evaluator.metadata().numBlocks == 2, "Model has 2 blocks");
    require(evaluator.metadata().channels == 32, "Model has 32 channels");

    auto pos = Position::startPosition();
    const auto [value, logits] = evaluator.forwardPass(encodePosition(pos));
    require(value > -1.0f && value < 1.0f, "Value is a tanh output");
    require(logits.size() == kActionVocabSize, "Logits size is 4240");

    // Symmetry check: mirror positions
    auto whiteOpt = Position::fromFen("7k/5ppp/8/8/8/8/8/3QK3 w - - 0 1");
    auto blackOpt = Position::fromFen("3qk3/8/8/8/8/8/5PPP/7K b - - 0 1");
    require(whiteOpt.hasValue() && blackOpt.hasValue(), "Positions parse");

    const std::int32_t whiteScore = evaluator.evaluateSideToMove(*whiteOpt);
    const std::int32_t blackScore = evaluator.evaluateSideToMove(*blackOpt);
    // Symmetry difference should be small
    require(std::abs(whiteScore - blackScore) <= 50, "Side-to-move evaluation is approximately symmetric");
}

void testSearchRunsWithNeuralEvaluator() {
    auto pos = Position::startPosition();
    NeuralEvaluator evaluator;
    evaluator.loadModel("", /*allowFallback=*/true);

    search::SearchLimits limits(2);
    // Search using leaf evaluator (runs cleanly with fallback or loaded model)
    const auto res = search::search(pos, limits, [&](const Position& p) {
        return evaluator.evaluateSideToMove(p);
    });

    require(res.bestMove.has_value(), "Search with neural evaluator returns a best move");
    require(res.completedDepth == 2, "Search completes requested depth 2");
}

// Writes a valid 1-block, 8-channel .rks file whose convolution and dense weights are all
// zero. The trunk output is therefore zero, so the policy logits equal the policy bias and
// the white value equals tanh(value bias). This exercises the loaded-model path on every
// checkout without needing a trained model.
// A non-empty valueNet (8 hidden units) is appended as format version 3.
std::string writeSyntheticModel(const std::vector<float>& policyBias, float valueBias,
                                const std::vector<float>& valueNet = {}) {
    constexpr std::uint32_t blocks = 1;
    constexpr std::uint32_t ch = 8;
    const std::uint32_t actions = static_cast<std::uint32_t>(kActionVocabSize);

    std::vector<float> payload;
    auto zeros = [&](std::size_t n) { payload.insert(payload.end(), n, 0.0f); };
    zeros(ch * kInputChannels * 9 + ch);           // conv in
    zeros(blocks * (2 * ch * ch * 9 + 2 * ch));    // residual blocks
    zeros(16 * ch + 16);                           // policy conv
    zeros(static_cast<std::size_t>(actions) * 16 * 64);  // policy dense weights
    payload.insert(payload.end(), policyBias.begin(), policyBias.end());
    zeros(4 * ch + 4 + 64 * 4 * 64 + 64 + 64);     // value conv, fc1, fc2 weights
    payload.push_back(valueBias);
    payload.insert(payload.end(), valueNet.begin(), valueNet.end());

    const std::string meta = R"({"synthetic":true})";
    std::array<std::uint8_t, 64> header{};
    std::memcpy(header.data(), "ROOKSAC2", 8);
    const std::uint32_t fields[] = {valueNet.empty() ? 2U : 3U, static_cast<std::uint32_t>(kInputChannels), blocks, ch, actions,
                                    static_cast<std::uint32_t>(meta.size())};
    std::memcpy(header.data() + 8, fields, sizeof(fields));
    const std::uint64_t payloadBytes = payload.size() * sizeof(float);
    std::memcpy(header.data() + 32, &payloadBytes, sizeof(payloadBytes));
    const std::uint32_t valueHidden = valueNet.empty() ? 0U : 8U;
    std::memcpy(header.data() + 40, &valueHidden, sizeof(valueHidden));

    crypto::Sha256 hasher;
    hasher.update(header.data(), header.size());
    hasher.update(meta.data(), meta.size());
    hasher.update(payload.data(), payloadBytes);
    const auto digest = hasher.finalize();

    const std::string path = tempPath("synthetic_model.rks");
    std::ofstream out(path, std::ios::binary);
    out.write(reinterpret_cast<const char*>(header.data()), static_cast<std::streamsize>(header.size()));
    out.write(meta.data(), static_cast<std::streamsize>(meta.size()));
    out.write(reinterpret_cast<const char*>(payload.data()), static_cast<std::streamsize>(payloadBytes));
    out.write(reinterpret_cast<const char*>(digest.data()), static_cast<std::streamsize>(digest.size()));
    return path;
}

void testSyntheticModelValuePolicyAndReload() {
    auto pos = Position::startPosition();
    MoveList legalMoves;
    movegen::generateLegalMoves(pos, legalMoves);
    const Move preferred = legalMoves[legalMoves.size() - 1];

    std::vector<float> policyBias(kActionVocabSize, 0.0f);
    policyBias[encodeMove(preferred)] = 5.0f;
    policyBias[0] = 100.0f;  // a1a1 is never legal; legal masking must ignore it.
    const std::string path = writeSyntheticModel(policyBias, std::atanh(0.5f));

    NeuralEvaluator evaluator;
    require(evaluator.loadModel(path, /*allowFallback=*/false), "Synthetic model loads strictly");
    require(evaluator.isLoaded(), "Synthetic model is reported loaded");
    require(evaluator.metadata().numBlocks == 1 && evaluator.metadata().channels == 8,
            "Synthetic model dimensions are read from the header");

    const auto [whiteValue, logits] = evaluator.forwardPass(encodePosition(pos));
    require(std::abs(whiteValue - 0.5f) < 1e-6f, "Value head output equals tanh(bias)");
    require(logits[encodeMove(preferred)] == 5.0f && logits[0] == 100.0f, "Policy logits equal the bias");

    // The value is from White's perspective; the side-to-move score flips sign for Black.
    require(evaluator.evaluateSideToMove(pos) == valueToCentipawns(0.5f), "White to move uses +value");
    auto black = Position::fromFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
    require(black.hasValue(), "Black-to-move FEN parses");
    require(evaluator.evaluateSideToMove(*black) == valueToCentipawns(-0.5f), "Black to move uses -value");

    const std::vector<float> movePolicy = evaluator.movePolicy(pos, legalMoves);
    require(movePolicy.size() == legalMoves.size(), "One policy logit per legal move");
    search::orderMoves(pos, legalMoves, std::nullopt, nullptr, 0, nullptr, movePolicy);
    require(movePolicy.size() == legalMoves.size(), "Policy ordering keeps every legal move");
    require(legalMoves[0].encoded() == preferred.encoded(), "Highest-logit legal move is ordered first");

    // A failed reload must unload the previous model instead of keeping stale weights.
    require(!evaluator.loadModel("non_existent_model.rks", /*allowFallback=*/false), "Missing reload fails");
    require(!evaluator.isLoaded(), "Failed reload leaves no model loaded");

    std::filesystem::remove(path);
}

// A value network whose only hidden unit counts the side's own pawns: 0.1 per pawn, squared by the
// activation. Its output is own minus enemy, so the expected logit is easy to work out by hand.
void testValueNetworkPerspective() {
    constexpr std::size_t hidden = 8;
    std::vector<float> net(kValueFeatures * hidden + hidden, 0.0f);
    for (std::size_t sq = 0; sq < 64; ++sq) {
        net[sq * hidden] = 0.1f;
    }
    std::vector<float> outputs(kValueBuckets * 2 * hidden, 0.0f);
    for (std::size_t bucket = 0; bucket < kValueBuckets; ++bucket) {
        outputs[bucket * 2 * hidden] = 1.0f;
        outputs[bucket * 2 * hidden + hidden] = -1.0f;
    }
    net.insert(net.end(), outputs.begin(), outputs.end());
    net.insert(net.end(), kValueBuckets, 0.0f);

    const std::string path = writeSyntheticModel(std::vector<float>(kActionVocabSize, 0.0f), 0.0f, net);
    NeuralEvaluator evaluator;
    require(evaluator.loadModel(path, /*allowFallback=*/false), "Version 3 model loads strictly");
    require(evaluator.hasValueNetwork() && evaluator.metadata().valueHidden == hidden, "Value network is reported");

    const auto logit = [&](const char* fen) {
        const auto position = Position::fromFen(fen);
        require(position.hasValue(), "Value network FEN parses");
        return evaluator.valueNetLogit(*position);
    };
    // Three pawns against one: 0.3^2 - 0.1^2.
    require(std::abs(logit("4k3/7p/8/8/8/8/PPP5/4K3 w - - 0 1") - 0.08f) < 1e-4f, "White to move, White ahead");
    require(std::abs(logit("4k3/7p/8/8/8/8/PPP5/4K3 b - - 0 1") + 0.08f) < 1e-4f, "Black to move, White ahead");
    require(std::abs(logit("4k3/ppp5/8/8/8/8/7P/4K3 b - - 0 1") - 0.08f) < 1e-4f, "Colours reversed");
    // The incremental first layer gives the same bits whatever was evaluated before.
    const float first = logit("4k3/7p/8/8/8/8/PPP5/4K3 w - - 0 1");
    (void)logit("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
    (void)logit("4k3/7p/8/8/8/P7/1PP5/4K3 b - - 0 1");
    require(logit("4k3/7p/8/8/8/8/PPP5/4K3 w - - 0 1") == first, "Scores do not depend on earlier positions");
    const auto position = Position::fromFen("4k3/7p/8/8/8/8/PPP5/4K3 w - - 0 1");
    require(evaluator.evaluateSideToMove(*position) == 28, "The logit is converted to centipawns");
    std::filesystem::remove(path);
}

// Runs UCI commands through a session and returns its stdout. Each search runs to
// completion (a "quit" straight after "go" would stop it at once).
std::string runUci(const std::string& commands) {
    std::istringstream in;
    std::ostringstream out;
    std::ostringstream err;
    uci::EngineSession session(in, out, err);
    std::istringstream lines(commands);
    std::string line;
    while (std::getline(lines, line) && session.processCommand(line)) {
        if (line.rfind("go", 0) == 0) {
            session.joinSearch();
        }
    }
    return out.str();
}

// Parses "info string evalstats mode M value_evals V policy_evals P" from UCI output.
struct EvalStats {
    std::string mode;
    std::uint64_t valueEvals = 0;
    std::uint64_t policyEvals = 0;
};

EvalStats parseEvalStats(const std::string& output) {
    const auto at = output.rfind("info string evalstats");
    require(at != std::string::npos, "Search prints an evalstats line");
    std::istringstream line(output.substr(at, output.find('\n', at) - at));
    std::string word;
    EvalStats stats;
    line >> word >> word >> word >> word >> stats.mode >> word >> stats.valueEvals >> word >> stats.policyEvals;
    return stats;
}

void testUciReportsModelErrorsAndEvaluationUse() {
    // A corrupt model's reason is reported on stdout, where the backend can read it.
    const std::string corrupt = tempPath("uci_corrupt.rks");
    {
        std::ofstream out(corrupt, std::ios::binary);
        out.write("NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTAMODEL-NOTA", 84);
        out.write(std::string(32, '\0').data(), 32);
    }
    const std::string failed = runUci("uci\nsetoption name ModelPath value " + corrupt + "\nisready\nquit\n");
    require(failed.find("info string model error: Not a RookSac model file (bad magic)") != std::string::npos,
            "UCI prints the model error reason");
    require(failed.find(corrupt) == std::string::npos, "UCI error output does not reveal the path");
    std::filesystem::remove(corrupt);

    std::vector<float> policyBias(kActionVocabSize, 0.0f);
    const std::string model = writeSyntheticModel(policyBias, 0.0f);
    const std::string setup = "uci\nsetoption name ModelPath value " + model + "\n";
    const std::string go = "position startpos\ngo depth 3\nquit\n";

    // Classical never runs the network, even with a model loaded.
    const auto classical = parseEvalStats(runUci(setup + "setoption name EvalMode value Classical\n" + go));
    require(classical.mode == "Classical" && classical.valueEvals == 0 && classical.policyEvals == 0,
            "Classical search runs no neural evaluation");

    const auto neuralStats = parseEvalStats(runUci(setup + "setoption name EvalMode value Neural\n" + go));
    require(neuralStats.mode == "Neural" && neuralStats.valueEvals > 0, "Neural search evaluates leaves with the network");
    require(neuralStats.policyEvals == 0, "Policy inference stays off unless UsePolicy is set");

    const auto withPolicy = parseEvalStats(runUci(setup + "setoption name EvalMode value Neural\n"
                                                  "setoption name UsePolicy value true\n" + go));
    require(withPolicy.policyEvals > 0, "UsePolicy runs policy inference for move ordering");

    const auto hybrid = parseEvalStats(runUci(setup + "setoption name EvalMode value Hybrid\n"
                                              "setoption name NeuralWeight value 50\n" + go));
    require(hybrid.mode == "Hybrid" && hybrid.valueEvals > 0, "Hybrid search uses the network");

    const auto zeroWeight = parseEvalStats(runUci(setup + "setoption name EvalMode value Hybrid\n"
                                                  "setoption name NeuralWeight value 0\n" + go));
    require(zeroWeight.valueEvals == 0, "Hybrid with weight 0 never runs the network");

    // Without a model a neural mode reports that it searched with Classical evaluation.
    neural::getGlobalNeuralEvaluator().loadModel("", /*allowFallback=*/true);
    const auto fallback = parseEvalStats(runUci("uci\nsetoption name EvalMode value Hybrid\n" + go));
    require(fallback.mode == "Classical" && fallback.valueEvals == 0, "Fallback is reported as Classical");

    std::filesystem::remove(model);
}

}  // namespace

int main() {
    testFeatureEncodingDimensionsAndPlanes();
    testGoldenPositionEncodingsMatchPython();
    testActionEncodingBijectiveAndDistinctPromotions();
    testValueCalibrationRoundtrip();
    testModelLoadingAndFallback();
    testModelFormatRejectionAndIntegrityChecks();
    testRealModelInference();
    testSearchRunsWithNeuralEvaluator();
    testSyntheticModelValuePolicyAndReload();
    testValueNetworkPerspective();
    testUciReportsModelErrorsAndEvaluationUse();

    std::cout << "All native neural evaluator tests passed successfully.\n";
    return EXIT_SUCCESS;
}
