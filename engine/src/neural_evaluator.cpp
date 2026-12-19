#include "rooksac/neural_evaluator.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <numeric>
#include <sstream>
#include <vector>

#include "rooksac/evaluation.hpp"
#include "rooksac/sha256.hpp"

namespace rooksac {
namespace neural {

namespace {

// Magic header bytes, shared by format versions 2 and 3
constexpr char kMagicHeader[8] = {'R', 'O', 'O', 'K', 'S', 'A', 'C', '2'};
constexpr std::uint32_t kCnnValueVersion = 2;    // value from the CNN's own head
constexpr std::uint32_t kValueNetVersion = 3;    // value from the separate value network
constexpr std::size_t kHeaderSize = 64;
constexpr std::size_t kSha256DigestSize = 32;

/// Stride-1, same-padded convolution plus ReLU on an 8x8 board. Activations are stored square by
/// square ([square][channel]), so each non-zero input adds one contiguous weight row to the
/// output. One-hot inputs and ReLU outputs are mostly zero, and those rows are skipped.
/// The fixed-size accumulator lets the compiler keep a block of output channels in registers.
template <std::size_t kLanes>
void convolveChannels(const NativeConv& layer, const float* in, float* out, bool applyRelu, std::size_t firstOut) noexcept {
    const int pad = static_cast<int>(layer.kernelSize / 2);
    const int kernel = static_cast<int>(layer.kernelSize);
    for (int rank = 0; rank < 8; ++rank) {
        for (int file = 0; file < 8; ++file) {
            std::array<float, kLanes> acc;
            std::copy_n(layer.biases.data() + firstOut, kLanes, acc.data());
            for (int kr = 0; kr < kernel; ++kr) {
                for (int kf = 0; kf < kernel; ++kf) {
                    const int r = rank + kr - pad;
                    const int f = file + kf - pad;
                    if (r < 0 || r >= 8 || f < 0 || f >= 8) continue;
                    const float* x = in + static_cast<std::size_t>(r * 8 + f) * layer.inChannels;
                    const float* w = layer.weights.data() + firstOut +
                                     static_cast<std::size_t>(kr * kernel + kf) * layer.inChannels * layer.outChannels;
                    for (std::size_t ic = 0; ic < layer.inChannels; ++ic, w += layer.outChannels) {
                        const float scale = x[ic];
                        if (scale == 0.0f) continue;
                        for (std::size_t lane = 0; lane < kLanes; ++lane) {
                            acc[lane] += scale * w[lane];
                        }
                    }
                }
            }
            float* target = out + static_cast<std::size_t>(rank * 8 + file) * layer.outChannels + firstOut;
            for (std::size_t lane = 0; lane < kLanes; ++lane) {
                target[lane] = applyRelu ? std::max(acc[lane], 0.0f) : acc[lane];
            }
        }
    }
}

void convolve(const NativeConv& layer, const float* in, float* out, bool applyRelu) noexcept {
    std::size_t done = 0;
    for (; done + 32 <= layer.outChannels; done += 32) {
        convolveChannels<32>(layer, in, out, applyRelu, done);
    }
    for (; done + 8 <= layer.outChannels; done += 8) {
        convolveChannels<8>(layer, in, out, applyRelu, done);
    }
    for (; done < layer.outChannels; ++done) {
        convolveChannels<1>(layer, in, out, applyRelu, done);
    }
}

/// Dot product in eight independent lanes, so it vectorises without relaxed floating-point rules.
float dot(const float* a, const float* b, std::size_t count) noexcept {
    std::array<float, 8> lanes{};
    const std::size_t vectorised = count - count % 8;
    std::size_t i = 0;
    for (; i < vectorised; i += 8) {
        for (std::size_t lane = 0; lane < 8; ++lane) {
            lanes[lane] += a[i + lane] * b[i + lane];
        }
    }
    float sum = 0.0f;
    for (; i < count; ++i) {
        sum += a[i] * b[i];
    }
    for (const float lane : lanes) {
        sum += lane;
    }
    return sum;
}

/// Reorders [square][channel] activations to the [channel][square] order dense layers expect.
void flattenByChannel(const float* in, std::size_t channels, float* out) noexcept {
    for (std::size_t sq = 0; sq < kBoardSquares; ++sq) {
        for (std::size_t c = 0; c < channels; ++c) {
            out[c * kBoardSquares + sq] = in[sq * channels + c];
        }
    }
}

constexpr std::size_t kPolicyFeatures = 16 * kBoardSquares;
constexpr std::size_t kCnnValueFeatures = 4 * kBoardSquares;

}  // namespace

FeatureTensor encodePosition(const Position& position) noexcept {
    FeatureTensor tensor{};
    tensor.fill(0.0f);

    // Planes 0-5: White P, N, B, R, Q, K
    // Planes 6-11: Black p, n, b, r, q, k
    for (std::size_t c = 0; c < 2; ++c) {
        const Color col = static_cast<Color>(c);
        const std::size_t basePlane = c * 6;
        for (std::size_t p = 1; p <= 6; ++p) {
            const PieceType pt = static_cast<PieceType>(p);
            Bitboard bb = position.pieces(col, pt);
            const std::size_t plane = basePlane + (p - 1);
            while (bb != 0) {
                const Square sq = popLeastSignificantBit(bb);
                const auto sqIdx = static_cast<std::size_t>(squareIndex(sq));
                tensor[plane * kBoardSquares + sqIdx] = 1.0f;
            }
        }
    }

    // Plane 12: Side to move (1.0 for White, 0.0 for Black)
    if (position.sideToMove() == Color::White) {
        std::fill_n(tensor.begin() + 12 * kBoardSquares, kBoardSquares, 1.0f);
    }

    // Planes 13-16: Castling rights (White K, Q; Black k, q)
    const CastlingRights cr = position.castlingRights();
    if (hasCastlingRight(cr, CastlingRights::WhiteKingside)) {
        std::fill_n(tensor.begin() + 13 * kBoardSquares, kBoardSquares, 1.0f);
    }
    if (hasCastlingRight(cr, CastlingRights::WhiteQueenside)) {
        std::fill_n(tensor.begin() + 14 * kBoardSquares, kBoardSquares, 1.0f);
    }
    if (hasCastlingRight(cr, CastlingRights::BlackKingside)) {
        std::fill_n(tensor.begin() + 15 * kBoardSquares, kBoardSquares, 1.0f);
    }
    if (hasCastlingRight(cr, CastlingRights::BlackQueenside)) {
        std::fill_n(tensor.begin() + 16 * kBoardSquares, kBoardSquares, 1.0f);
    }

    // Plane 17: En-passant target square file
    const Square epSq = position.enPassantSquare();
    if (isValidSquare(epSq)) {
        const auto epFile = static_cast<std::size_t>(fileOf(epSq));
        for (std::size_t r = 0; r < 8; ++r) {
            tensor[17 * kBoardSquares + (r * 8 + epFile)] = 1.0f;
        }
    }

    return tensor;
}

std::int32_t valueToCentipawns(float value, float K) noexcept {
    const float vClamped = std::clamp(value, -0.999f, 0.999f);
    const float ratio = (1.0f - vClamped) / (1.0f + vClamped);
    const float cpFloat = -(400.0f / K) * std::log10(ratio);
    return static_cast<std::int32_t>(std::round(cpFloat));
}

bool NeuralEvaluator::loadModel(std::string_view modelPath, bool allowFallback) {
    // Any load attempt unloads the previous model first, so a failed load can never leave
    // stale metadata pointing at partially overwritten weights.
    metadata_ = ModelMetadata{};
    valueNet_ = ValueNetwork{};
    fallbackMode_ = false;
    lastError_.clear();

    // Records why the load failed (without the path, which is the operator's business) and
    // returns the result the caller expects: true when Classical fallback is allowed.
    const auto fail = [&](const auto&... parts) {
        std::ostringstream reason;
        (reason << ... << parts);
        lastError_ = reason.str();
        std::cerr << "NeuralEvaluator error: " << lastError_ << " (" << modelPath << ")\n";
        metadata_ = ModelMetadata{};
        valueNet_ = ValueNetwork{};
        fallbackMode_ = allowFallback;
        return allowFallback;
    };

    if (modelPath.empty()) {
        return fail("No model path configured");
    }

    std::error_code ec;
    const auto fileSize = std::filesystem::file_size(modelPath, ec);
    if (ec) {
        return fail("Cannot access model file");
    }

    if (fileSize < kHeaderSize + kSha256DigestSize) {
        return fail("File too small for header and checksum");
    }

    std::ifstream file(std::string(modelPath), std::ios::binary);
    if (!file.is_open()) {
        return fail("Cannot open model file");
    }

    // Initialize SHA-256 hasher to stream and verify integrity
    crypto::Sha256 hasher;

    // 1. Read 64-byte Header
    std::array<std::uint8_t, kHeaderSize> headerBytes{};
    if (!file.read(reinterpret_cast<char*>(headerBytes.data()), static_cast<std::streamsize>(headerBytes.size()))) {
        return fail("Cannot read header");
    }
    hasher.update(headerBytes.data(), headerBytes.size());

    if (std::memcmp(headerBytes.data(), kMagicHeader, 8) != 0) {
        return fail("Not a RookSac model file (bad magic)");
    }

    std::uint32_t version = 0;
    std::uint32_t inputChannels = 0;
    std::uint32_t numBlocks = 0;
    std::uint32_t channels = 0;
    std::uint32_t numActions = 0;
    std::uint32_t metaBytes = 0;
    std::uint64_t payloadBytes = 0;
    std::uint32_t valueHidden = 0;

    std::memcpy(&version, headerBytes.data() + 8, sizeof(version));
    std::memcpy(&inputChannels, headerBytes.data() + 12, sizeof(inputChannels));
    std::memcpy(&numBlocks, headerBytes.data() + 16, sizeof(numBlocks));
    std::memcpy(&channels, headerBytes.data() + 20, sizeof(channels));
    std::memcpy(&numActions, headerBytes.data() + 24, sizeof(numActions));
    std::memcpy(&metaBytes, headerBytes.data() + 28, sizeof(metaBytes));
    std::memcpy(&payloadBytes, headerBytes.data() + 32, sizeof(payloadBytes));
    std::memcpy(&valueHidden, headerBytes.data() + 40, sizeof(valueHidden));

    // Bounds and safety verification
    const bool hasValueNet = version == kValueNetVersion;
    if ((version != kCnnValueVersion && !hasValueNet) ||
        (hasValueNet ? (valueHidden < 8 || valueHidden > 2048) : valueHidden != 0) ||
        inputChannels != kInputChannels ||
        numBlocks < 1 || numBlocks > 32 ||
        channels < 8 || channels > 512 ||
        numActions != kActionVocabSize) {
        return fail("Incompatible model format or bounds exceeded (version="
                 , version, ", blocks=", numBlocks, ", channels=", channels
                 , ", actions=", numActions, ")");
    }

    // Calculate expected payload size
    const std::size_t convInFloats = channels * kInputChannels * 3 * 3 + channels;
    const std::size_t resBlockFloats = numBlocks * (2 * (channels * channels * 3 * 3) + 2 * channels);
    const std::size_t policyFloats = (16 * channels * 1 * 1 + 16) + (numActions * 16 * 64 + numActions);
    const std::size_t valueFloats = (4 * channels * 1 * 1 + 4) + (64 * 4 * 64 + 64) + (1 * 64 + 1);
    const std::size_t valueNetFloats = hasValueNet
        ? kValueFeatures * valueHidden + valueHidden + kValueBuckets * 2 * valueHidden + kValueBuckets
        : 0;
    const std::uint64_t expectedPayloadBytes = static_cast<std::uint64_t>(
        (convInFloats + resBlockFloats + policyFloats + valueFloats + valueNetFloats) * sizeof(float));

    if (payloadBytes != expectedPayloadBytes) {
        return fail("Payload byte count mismatch in header (got "
                 , payloadBytes, ", expected ", expectedPayloadBytes, ")");
    }

    const std::uint64_t expectedTotalSize = kHeaderSize + metaBytes + payloadBytes + kSha256DigestSize;
    if (fileSize != expectedTotalSize) {
        return fail("File size mismatch (actual=", fileSize
                 , ", expected=", expectedTotalSize, ")");
    }

    // 2. Read JSON Metadata
    std::string jsonMeta(metaBytes, '\0');
    if (metaBytes > 0) {
        if (!file.read(jsonMeta.data(), static_cast<std::streamsize>(metaBytes))) {
            return fail("Incomplete metadata payload");
        }
        hasher.update(jsonMeta.data(), jsonMeta.size());
    }

    // Helper lambda to read a float buffer, update hasher, and check for NaN/Inf
    bool nonFiniteWeight = false;
    auto readWeights = [&](std::vector<float>& buf, std::size_t count) -> bool {
        buf.resize(count);
        const std::streamsize bytesToRead = static_cast<std::streamsize>(count * sizeof(float));
        if (!file.read(reinterpret_cast<char*>(buf.data()), bytesToRead)) {
            return false;
        }
        hasher.update(buf.data(), static_cast<std::size_t>(bytesToRead));
        for (std::size_t i = 0; i < count; ++i) {
            if (std::isnan(buf[i]) || std::isinf(buf[i])) {
                nonFiniteWeight = true;
                return false;
            }
        }
        return true;
    };

    // Convolutions are stored [out][in][row][col] and reordered for convolve().
    auto readConv = [&](NativeConv& conv, std::size_t in, std::size_t out, std::size_t kernel) -> bool {
        std::vector<float> stored;
        if (!readWeights(stored, out * in * kernel * kernel) || !readWeights(conv.biases, out)) {
            return false;
        }
        conv.inChannels = in;
        conv.outChannels = out;
        conv.kernelSize = kernel;
        conv.weights.resize(stored.size());
        for (std::size_t oc = 0; oc < out; ++oc) {
            for (std::size_t ic = 0; ic < in; ++ic) {
                for (std::size_t cell = 0; cell < kernel * kernel; ++cell) {
                    conv.weights[(cell * in + ic) * out + oc] = stored[(oc * in + ic) * kernel * kernel + cell];
                }
            }
        }
        return true;
    };

    // 3. Read Weights Payload
    if (!readConv(convIn_, kInputChannels, channels, 3)) {
        return fail(nonFiniteWeight ? "NaN or Inf weight in" : "Truncated", " input convolution weights");
    }

    blocks_.resize(numBlocks);
    for (std::size_t b = 0; b < numBlocks; ++b) {
        if (!readConv(blocks_[b].first, channels, channels, 3) || !readConv(blocks_[b].second, channels, channels, 3)) {
            return fail(nonFiniteWeight ? "NaN or Inf weight in" : "Truncated", " residual block ", b, " weights");
        }
    }

    if (!readConv(policyConv_, channels, 16, 1) ||
        !readWeights(policyFcW_, numActions * 16 * 64) ||
        !readWeights(policyFcB_, numActions)) {
        return fail(nonFiniteWeight ? "NaN or Inf weight in" : "Truncated", " policy head weights");
    }

    if (!readConv(valueConv_, channels, 4, 1) ||
        !readWeights(valueFc1W_, 64 * 4 * 64) ||
        !readWeights(valueFc1B_, 64) ||
        !readWeights(valueFc2W_, 1 * 64) ||
        !readWeights(valueFc2B_, 1)) {
        return fail(nonFiniteWeight ? "NaN or Inf weight in" : "Truncated", " value head weights");
    }

    if (hasValueNet) {
        valueNet_.hidden = valueHidden;
        if (!readWeights(valueNet_.featureW, kValueFeatures * valueHidden) ||
            !readWeights(valueNet_.featureB, valueHidden) ||
            !readWeights(valueNet_.outputW, kValueBuckets * 2 * valueHidden) ||
            !readWeights(valueNet_.outputB, kValueBuckets)) {
            return fail(nonFiniteWeight ? "NaN or Inf weight in" : "Truncated", " value network weights");
        }
        // Floats on a 2^-16 grid add and subtract exactly (while sums stay below 256), so updating
        // the accumulator piece by piece never drifts and a score cannot depend on search history.
        for (std::vector<float>* weights : {&valueNet_.featureW, &valueNet_.featureB}) {
            for (float& x : *weights) {
                x = std::round(x * 65536.0f) / 65536.0f;
            }
        }
        resetAccumulator();
    }

    // 4. Read & Verify SHA-256 Checksum
    std::array<std::uint8_t, kSha256DigestSize> fileDigest{};
    if (!file.read(reinterpret_cast<char*>(fileDigest.data()), kSha256DigestSize)) {
        return fail("Cannot read checksum trailer");
    }

    const auto computedDigest = hasher.finalize();
    if (std::memcmp(fileDigest.data(), computedDigest.data(), kSha256DigestSize) != 0) {
        return fail("SHA-256 checksum mismatch (corrupted model file)");
    }

    metadata_.name = "RookSac-NativeCNN";
    metadata_.version = hasValueNet ? "3.0.0" : "2.0.0";
    metadata_.schemaVersion = "18x8x8-v1";
    metadata_.numBlocks = numBlocks;
    metadata_.channels = channels;
    metadata_.numActions = numActions;
    metadata_.valueHidden = valueHidden;
    metadata_.sourcePath = std::string(modelPath);
    metadata_.jsonMetadata = std::move(jsonMeta);
    metadata_.isLoaded = true;
    fallbackMode_ = false;

    return true;
}

std::vector<float> NeuralEvaluator::runTower(const FeatureTensor& input) const {
    const std::size_t size = metadata_.channels * kBoardSquares;
    std::vector<float> planes(kInputTensorSize);
    for (std::size_t c = 0; c < kInputChannels; ++c) {
        for (std::size_t sq = 0; sq < kBoardSquares; ++sq) {
            planes[sq * kInputChannels + c] = input[c * kBoardSquares + sq];
        }
    }
    std::vector<float> tower(size);
    std::vector<float> first(size);
    std::vector<float> second(size);
    convolve(convIn_, planes.data(), tower.data(), /*applyRelu=*/true);
    for (const NativeResBlock& block : blocks_) {
        convolve(block.first, tower.data(), first.data(), /*applyRelu=*/true);
        convolve(block.second, first.data(), second.data(), /*applyRelu=*/false);
        for (std::size_t i = 0; i < size; ++i) {
            tower[i] = std::max(tower[i] + second[i], 0.0f);
        }
    }
    return tower;
}

std::vector<float> NeuralEvaluator::policyFeatures(const std::vector<float>& tower) const {
    std::array<float, kPolicyFeatures> convOut;
    convolve(policyConv_, tower.data(), convOut.data(), /*applyRelu=*/true);
    std::vector<float> features(kPolicyFeatures);
    flattenByChannel(convOut.data(), 16, features.data());
    return features;
}

float NeuralEvaluator::policyLogit(const std::vector<float>& features, std::size_t action) const noexcept {
    return policyFcB_[action] + dot(features.data(), policyFcW_.data() + action * kPolicyFeatures, kPolicyFeatures);
}

float NeuralEvaluator::cnnValueLogit(const std::vector<float>& tower) const {
    std::array<float, kCnnValueFeatures> convOut;
    std::array<float, kCnnValueFeatures> features;
    convolve(valueConv_, tower.data(), convOut.data(), /*applyRelu=*/true);
    flattenByChannel(convOut.data(), 4, features.data());
    std::array<float, 64> hidden;
    for (std::size_t i = 0; i < hidden.size(); ++i) {
        hidden[i] = std::max(valueFc1B_[i] + dot(features.data(), valueFc1W_.data() + i * features.size(), features.size()), 0.0f);
    }
    return valueFc2B_[0] + dot(hidden.data(), valueFc2W_.data(), hidden.size());
}

void NeuralEvaluator::resetAccumulator() const {
    accumulatorPieces_.fill(0);
    whiteAccumulator_ = valueNet_.featureB;
    blackAccumulator_ = valueNet_.featureB;
}

void NeuralEvaluator::updateAccumulator(const Position& position) const {
    std::array<Bitboard, 12> pieces{};
    int differences = 0;
    for (std::size_t piece = 0; piece < pieces.size(); ++piece) {
        pieces[piece] = position.pieces(piece < 6 ? Color::White : Color::Black, static_cast<PieceType>(piece % 6 + 1));
        differences += std::popcount(pieces[piece] ^ accumulatorPieces_[piece]);
    }
    if (differences > std::popcount(position.totalOccupancy())) {
        resetAccumulator();
    }

    const std::size_t hidden = valueNet_.hidden;
    float* white = whiteAccumulator_.data();
    float* black = blackAccumulator_.data();
    for (std::size_t piece = 0; piece < pieces.size(); ++piece) {
        for (const Square square : BitboardSquares(pieces[piece] ^ accumulatorPieces_[piece])) {
            // White's view has White's pieces first; Black's view swaps colours and flips the ranks.
            const std::size_t sq = squareIndex(square);
            const float* whiteRow = valueNet_.featureW.data() + (piece * 64U + sq) * hidden;
            const float* blackRow = valueNet_.featureW.data() + ((piece + 6U) % 12U * 64U + (sq ^ 56U)) * hidden;
            const float sign = (pieces[piece] >> sq & 1U) != 0 ? 1.0f : -1.0f;
            for (std::size_t i = 0; i < hidden; ++i) {
                white[i] += sign * whiteRow[i];
                black[i] += sign * blackRow[i];
            }
        }
    }
    accumulatorPieces_ = pieces;
}

float NeuralEvaluator::valueNetLogit(const Position& position) const {
    updateAccumulator(position);
    const std::size_t hidden = valueNet_.hidden;
    const std::size_t bucket = static_cast<std::size_t>(std::popcount(position.totalOccupancy()) - 1) / 4U;
    const float* weights = valueNet_.outputW.data() + bucket * 2U * hidden;

    std::array<float, 8> sums{};
    const auto addSide = [&](const std::vector<float>& side, const float* sideWeights) {
        for (std::size_t i = 0; i < hidden; i += sums.size()) {
            for (std::size_t lane = 0; lane < sums.size(); ++lane) {
                const float x = std::min(std::max(side[i + lane], 0.0f), 1.0f);
                sums[lane] += x * x * sideWeights[i + lane];
            }
        }
    };
    const bool whiteToMove = position.sideToMove() == Color::White;
    addSide(whiteToMove ? whiteAccumulator_ : blackAccumulator_, weights);
    addSide(whiteToMove ? blackAccumulator_ : whiteAccumulator_, weights + hidden);
    return std::accumulate(sums.begin(), sums.end(), valueNet_.outputB[bucket]);
}

std::pair<float, std::vector<float>> NeuralEvaluator::forwardPass(const FeatureTensor& input) const {
    std::vector<float> logits(kActionVocabSize, 0.0f);
    if (!metadata_.isLoaded) {
        return {0.0f, logits};
    }
    const std::vector<float> tower = runTower(input);
    const std::vector<float> features = policyFeatures(tower);
    for (std::size_t action = 0; action < logits.size(); ++action) {
        logits[action] = policyLogit(features, action);
    }
    return {std::tanh(cnnValueLogit(tower)), logits};
}

std::vector<float> NeuralEvaluator::movePolicy(const Position& position, const MoveList& moves) const {
    std::vector<float> logits(moves.size(), 0.0f);
    if (!metadata_.isLoaded) {
        return logits;
    }
    ++policyEvaluations_;
    const std::vector<float> features = policyFeatures(runTower(encodePosition(position)));
    for (std::size_t i = 0; i < moves.size(); ++i) {
        logits[i] = policyLogit(features, encodeMove(moves[i]));
    }
    return logits;
}

std::int32_t NeuralEvaluator::evaluateSideToMove(const Position& position) const {
    if (!metadata_.isLoaded) {
        return eval::evaluateSideToMove(position);
    }
    ++valueEvaluations_;
    if (hasValueNetwork()) {
        return static_cast<std::int32_t>(std::lround(
            std::clamp(valueNetLogit(position) * kCentipawnsPerLogit, -kMaxNeuralScore, kMaxNeuralScore)));
    }
    const float whiteValue = std::tanh(cnnValueLogit(runTower(encodePosition(position))));
    return valueToCentipawns(position.sideToMove() == Color::White ? whiteValue : -whiteValue);
}

NeuralEvaluator& getGlobalNeuralEvaluator() {
    static NeuralEvaluator evaluator;
    return evaluator;
}

}  // namespace neural
}  // namespace rooksac
