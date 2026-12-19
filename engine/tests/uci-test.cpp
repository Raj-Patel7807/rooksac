#include <cassert>
#include <chrono>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>

#include "rooksac/legal_movegen.hpp"
#include "rooksac/position.hpp"
#include "rooksac/uci.hpp"

namespace {

using namespace rooksac;

void require(bool condition, const char* message) {
    if (!condition) {
        std::cerr << "Assertion failed: " << message << '\n';
        std::abort();
    }
}

void testMoveFormattingAndParsing() {
    auto pos = Position::startPosition();

    // 1. Legal pawn move e2e4
    auto moveOpt = uci::parseMove(pos, "e2e4");
    require(moveOpt.has_value(), "parseMove parses valid e2e4");
    require(uci::formatMove(*moveOpt) == "e2e4", "formatMove outputs e2e4");

    // 2. Illegal move e2e5 (not legal in startpos)
    auto illegalOpt = uci::parseMove(pos, "e2e5");
    require(!illegalOpt.has_value(), "parseMove rejects illegal e2e5");

    // 3. Malformed string
    auto malformed1 = uci::parseMove(pos, "e2");
    require(!malformed1.has_value(), "parseMove rejects too short move");
    auto malformed2 = uci::parseMove(pos, "z9a1");
    require(!malformed2.has_value(), "parseMove rejects invalid square coordinates");

    // 4. Promotion move
    auto promoPos = Position::fromFen("8/4P3/8/8/8/8/8/4K2k w - - 0 1");
    require(promoPos.hasValue(), "Promotion FEN valid");
    auto promoMoveOpt = uci::parseMove(*promoPos, "e7e8q");
    require(promoMoveOpt.has_value(), "parseMove parses valid queen promotion");
    require(promoMoveOpt->promotion() == PieceType::Queen, "Promotion piece is Queen");
    require(uci::formatMove(*promoMoveOpt) == "e7e8q", "formatMove outputs e7e8q");

    auto underpromoMoveOpt = uci::parseMove(*promoPos, "e7e8n");
    require(underpromoMoveOpt.has_value(), "parseMove parses valid knight promotion");
    require(underpromoMoveOpt->promotion() == PieceType::Knight, "Promotion piece is Knight");
    require(uci::formatMove(*underpromoMoveOpt) == "e7e8n", "formatMove outputs e7e8n");
}

void testUciHandshakeAndReady() {
    std::istringstream in("uci\nisready\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output.find("id name RookSac 0.1.0\n") != std::string::npos, "Emits id name");
    require(output.find("id author RookSac Authors\n") != std::string::npos, "Emits id author");
    require(output.find("option name Hash type spin default 64 min 1 max 1024\n") != std::string::npos, "Emits Hash option");
    require(output.find("uciok\n") != std::string::npos, "Emits uciok");
    require(output.find("readyok\n") != std::string::npos, "Emits readyok");
    require(err.str().empty(), "No errors on standard handshake");
}

void testPositionStartposAndMoves() {
    std::istringstream in("position startpos moves e2e4 e7e5\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const Position& pos = session.currentPosition();
    // After 1. e4 e5, side to move is White and fullmove is 2
    require(pos.sideToMove() == Color::White, "Side to move after 1. e4 e5 is White");
    require(pos.fullmoveNumber() == 2, "Fullmove number is 2");
    require(pos.pieceAt(Square::E4) == Piece::WhitePawn, "White pawn is on e4");
    require(pos.pieceAt(Square::E5) == Piece::BlackPawn, "Black pawn is on e5");
    require(pos.pieceAt(Square::E2) == Piece::None, "e2 is empty");
    require(pos.pieceAt(Square::E7) == Piece::None, "e7 is empty");
    require(err.str().empty(), "No errors on valid position command");
}

void testPositionFenAndMoves() {
    std::istringstream in(
        "position fen r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3 moves f1b5 a7a6\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const Position& pos = session.currentPosition();
    require(pos.sideToMove() == Color::White, "Side to move after moves is White");
    require(pos.pieceAt(Square::B5) == Piece::WhiteBishop, "White bishop is on b5");
    require(pos.pieceAt(Square::A6) == Piece::BlackPawn, "Black pawn is on a6");
    require(err.str().empty(), "No errors on valid FEN position command");
}

void testMalformedInputHandling() {
    std::istringstream in(
        "boguscommand\n"
        "position fen invalid_fen_string\n"
        "position startpos moves e2e5\n"
        "setoption name NonExistentOption value 123\n"
        "isready\n"
        "quit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output == "readyok\n", "Only readyok emitted to stdout; errors go to stderr");

    const std::string errOutput = err.str();
    require(errOutput.find("unknown command: boguscommand") != std::string::npos, "Logged unknown command");
    require(errOutput.find("invalid FEN") != std::string::npos, "Logged invalid FEN");
    require(errOutput.find("illegal or malformed move") != std::string::npos, "Logged illegal move");
    require(errOutput.find("setoption received") != std::string::npos, "Logged unsupported setoption");
}

void testGoDepthAndBestMove() {
    std::istringstream in("position startpos\ngo depth 2\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output.find("bestmove ") != std::string::npos, "Emits bestmove");

    const std::size_t idx = output.find("bestmove ");
    const std::string moveStr = output.substr(idx + 9, 4);
    auto pos = Position::startPosition();
    auto parsedMove = uci::parseMove(pos, moveStr);
    require(parsedMove.has_value(), "Emitted bestmove is strictly legal in startpos");
}

void testGoMovetimeAndClock() {
    // Search with movetime 20ms
    std::istringstream in("position startpos\ngo movetime 20\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output.find("bestmove ") != std::string::npos, "Emits bestmove under movetime limit");

    // Search with wtime and btime
    std::istringstream inClock("position startpos\ngo wtime 10000 btime 10000 winc 100 binc 100 movestogo 40\nquit\n");
    std::ostringstream outClock;
    std::ostringstream errClock;

    uci::EngineSession sessionClock(inClock, outClock, errClock);
    sessionClock.run();

    const std::string clockOutput = outClock.str();
    require(clockOutput.find("bestmove ") != std::string::npos, "Emits bestmove under clock parameters");
}


void testNumericParsingRobustness() {
    // Test that malformed numeric tokens in go command are cleanly rejected
    // without crashing, and fallback defaults are safely preserved.
    std::istringstream in(
        "position startpos\n"
        "go depth 123abc movetime 100xyz nodes 999zzz wtime 180000bad btime 180000bad winc 2000bad binc 2000bad movestogo 40bad\n"
        "quit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output.find("bestmove ") != std::string::npos, "Engine survives malformed numeric tokens and produces bestmove");

    // Extreme clock values (UINT32_MAX, large nodes)
    std::istringstream inExtreme(
        "position startpos\n"
        "go depth 2 wtime 4294967295 btime 4294967295 winc 4294967295 binc 4294967295 nodes 18446744073709551615\n"
        "quit\n");
    std::ostringstream outExtreme;
    std::ostringstream errExtreme;

    uci::EngineSession sessionExtreme(inExtreme, outExtreme, errExtreme);
    sessionExtreme.run();

    const std::string extremeOutput = outExtreme.str();
    require(extremeOutput.find("bestmove ") != std::string::npos, "Handles max uint32/uint64 values without overflow crash");
}

void testRequiredTimeControls() {
    // Time controls covered:
    // 3+2 (180s + 2s inc), 10+0 (600s), 10+5 (600s + 5s inc), 15+10 (900s + 10s inc), 30+0 (1800s),
    // fixed movetime, movestogo present and absent, emergency low clock.

    struct TestCase {
        const char* name;
        const char* cmd;
    };

    const TestCase testCases[] = {
        {"3+2 White", "go wtime 180000 btime 180000 winc 2000 binc 2000\n"},
        {"10+0 White", "go wtime 600000 btime 600000 winc 0 binc 0\n"},
        {"10+5 White", "go wtime 600000 btime 600000 winc 5000 binc 5000\n"},
        {"15+10 White", "go wtime 900000 btime 900000 winc 10000 binc 10000\n"},
        {"30+0 White", "go wtime 1800000 btime 1800000\n"},
        {"3+2 with movestogo", "go wtime 180000 btime 180000 winc 2000 binc 2000 movestogo 20\n"},
        {"Fixed movetime 50ms", "go movetime 50\n"},
        {"Emergency low clock (500ms)", "go wtime 500 btime 500 winc 0 binc 0\n"},
        {"Extreme emergency (50ms)", "go wtime 50 btime 50\n"}
    };

    for (const auto& tc : testCases) {
        std::string script = "position startpos\n";
        script += tc.cmd;
        script += "quit\n";

        std::istringstream in(script);
        std::ostringstream out;
        std::ostringstream err;

        uci::EngineSession session(in, out, err);
        session.run();

        const std::string output = out.str();
        require(output.find("bestmove ") != std::string::npos, tc.name);
    }

    // Also test Black's perspective clock selection
    {
        std::string script = "position startpos moves e2e4\n"
                             "go wtime 180000 btime 150000 winc 2000 binc 2000\n"
                             "quit\n";
        std::istringstream in(script);
        std::ostringstream out;
        std::ostringstream err;

        uci::EngineSession session(in, out, err);
        session.run();

        const std::string output = out.str();
        require(output.find("bestmove ") != std::string::npos, "Black side-to-move clock selection works");
    }
}

void testStopCommandInterruptsSearch() {
    // Search infinite or high depth, then send stop
    std::istringstream in("position startpos\ngo infinite\nstop\nquit\n");
    std::ostringstream out;
    std::ostringstream err;

    uci::EngineSession session(in, out, err);
    session.run();

    const std::string output = out.str();
    require(output.find("bestmove ") != std::string::npos, "Emits bestmove when stopped");

    // A position whose search ends at once must still wait for "stop".
    const auto start = std::chrono::steady_clock::now();
    std::istringstream matedIn("position fen 7k/5Q2/6K1/8/8/8/8/8 b - - 0 1\ngo infinite\n");
    std::ostringstream matedOut;
    uci::EngineSession mated(matedIn, matedOut, err);
    mated.run();
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    require(matedOut.str().find("bestmove") == std::string::npos, "go infinite holds bestmove until stop");
    mated.processCommand("stop");
    require(matedOut.str().find("bestmove ") != std::string::npos, "stop releases the best move");
    require(std::chrono::steady_clock::now() - start < std::chrono::seconds(5), "stop is immediate");
}

void testUciNeuralConfigurationAndOptions() {
    // 1. Check options advertised in UCI handshake
    {
        std::istringstream in("uci\nquit\n");
        std::ostringstream out;
        std::ostringstream err;
        uci::EngineSession session(in, out, err);
        session.run();

        const std::string s = out.str();
        require(s.find("option name EvalMode type combo") != std::string::npos, "Advertises EvalMode");
        require(s.find("option name ModelPath type string") != std::string::npos, "Advertises ModelPath");
        require(s.find("option name UsePolicy type check") != std::string::npos, "Advertises UsePolicy");
        require(s.find("option name NeuralWeight type spin") != std::string::npos, "Advertises NeuralWeight");
    }

    // 2. Strict Neural Mode without valid model path reports error
    {
        std::istringstream in("setoption name EvalMode value Neural\n"
                              "setoption name ModelPath value non_existent_model.rks\n"
                              "isready\nquit\n");
        std::ostringstream out;
        std::ostringstream err;
        uci::EngineSession session(in, out, err);
        session.run();

        const std::string errStr = err.str();
        const std::string outStr = out.str();
        require(errStr.find("failed to load model strictly") != std::string::npos ||
                outStr.find("error:") != std::string::npos,
                "Strict neural mode reports error on invalid model");
    }

    // 3. Fallback mode: Hybrid/Blended with missing model falls back cleanly to Classical
    {
        std::istringstream in("setoption name EvalMode value Hybrid\n"
                              "setoption name ModelPath value non_existent_model.rks\n"
                              "isready\n"
                              "go depth 1\nquit\n");
        std::ostringstream out;
        std::ostringstream err;
        uci::EngineSession session(in, out, err);
        session.run();

        const std::string s = out.str();
        require(s.find("fallback active") != std::string::npos, "Emits fallback active message");
        require(s.find("has no loaded model; searching with Classical") != std::string::npos,
                "Search reports the classical fallback instead of hiding it");
        require(s.find("bestmove ") != std::string::npos, "Search completes and emits bestmove under fallback");
    }

    // 4. Valid Model Loading and Search in Neural & Hybrid modes
    const std::string validModel = std::string(ROOKSAC_SOURCE_DIR) + "/research/checkpoints/model_test.rks";
    if (std::ifstream(validModel).good()) {
        std::istringstream in("setoption name ModelPath value " + validModel + "\n"
                              "setoption name EvalMode value Neural\n"
                              "setoption name UsePolicy value true\n"
                              "isready\n"
                              "position startpos\n"
                              "go depth 2\n"
                              "ucinewgame\n"
                              "position fen 7k/5ppp/8/8/8/8/8/3QK3 w - - 0 1\n"
                              "go depth 2\n"
                              "quit\n");
        std::ostringstream out;
        std::ostringstream err;
        uci::EngineSession session(in, out, err);
        session.run();

        const std::string s = out.str();
        require(s.find("loaded model") != std::string::npos || s.find("model loaded") != std::string::npos,
                "Valid model successfully loaded in UCI");
        require(s.find("bestmove ") != std::string::npos, "Neural search emits bestmove");
    }

    // 5. Multiple engine instances and repeated positions
    {
        std::istringstream in1("position startpos moves e2e4 e7e5\ngo depth 1\nquit\n");
        std::ostringstream out1, err1;
        uci::EngineSession session1(in1, out1, err1);
        session1.run();
        require(out1.str().find("bestmove ") != std::string::npos, "Session 1 succeeds");

        std::istringstream in2("position startpos moves d2d4 d7d5\ngo depth 1\nquit\n");
        std::ostringstream out2, err2;
        uci::EngineSession session2(in2, out2, err2);
        session2.run();
        require(out2.str().find("bestmove ") != std::string::npos, "Session 2 succeeds independently");
    }
}

}  // namespace

void testPositionCommandIsTransactional() {
    std::istringstream in;
    std::ostringstream out;
    std::ostringstream err;
    uci::EngineSession session(in, out, err);

    session.processCommand("position startpos moves e2e4");
    const std::string before = session.currentPosition().toFen();
    // The second move is illegal: the whole command must be rejected, not half-applied.
    session.processCommand("position startpos moves d2d4 d2d4");
    require(session.currentPosition().toFen() == before, "Rejected position command leaves position unchanged");
    session.processCommand("position fen not_a_fen moves e2e4");
    require(session.currentPosition().toFen() == before, "Invalid FEN leaves position unchanged");
}

void testGameHistoryRepetitionThroughUci() {
    // Black is a queen down; after 1...Nf6 2.Nf3 Ng8 3.Ng1, replying 3...Nf6 repeats an
    // earlier game position, so the engine should take the draw.
    std::istringstream in;
    std::ostringstream out;
    std::ostringstream err;
    uci::EngineSession session(in, out, err);

    session.processCommand(
        "position fen rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1 moves g8f6 g1f3 f6g8 f3g1");
    session.processCommand("go depth 4");
    session.joinSearch();

    const std::string output = out.str();
    require(output.find("bestmove g8f6") != std::string::npos, "Engine repeats the earlier position when losing");
    require(output.find("depth 4 score cp 0 ") != std::string::npos, "Repetition is reported as a draw score");

    // Mate scores use UCI "score mate N" in moves (negative when the side to move is mated).
    std::istringstream mateIn;
    std::ostringstream mateOut;
    std::ostringstream mateErr;
    uci::EngineSession mateSession(mateIn, mateOut, mateErr);
    mateSession.processCommand("position fen 6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    mateSession.processCommand("go depth 3");
    mateSession.joinSearch();
    const std::string mates = mateOut.str();
    require(mates.find("score mate 1 ") != std::string::npos, "Mate in one is reported as score mate 1");
    require(mates.find("score cp 29999") == std::string::npos, "Mate scores are not reported in centipawns");
}

int main() {
    testMoveFormattingAndParsing();
    testUciHandshakeAndReady();
    testPositionStartposAndMoves();
    testPositionFenAndMoves();
    testMalformedInputHandling();
    testPositionCommandIsTransactional();
    testGameHistoryRepetitionThroughUci();
    testGoDepthAndBestMove();
    testGoMovetimeAndClock();
    testNumericParsingRobustness();
    testRequiredTimeControls();
    testStopCommandInterruptsSearch();
    testUciNeuralConfigurationAndOptions();

    std::cout << "All UCI protocol and engine session tests passed successfully.\n";
    return 0;
}

