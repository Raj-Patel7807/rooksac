// Runs the native network on FEN positions read from stdin, one per line, and prints one JSON
// object per position with the CNN value (White's perspective, -1..1), all policy logits and, for
// models with a value network, its raw side-to-move output.
// Used by the training pipeline to check exported models against the PyTorch reference.

#include <iomanip>
#include <iostream>
#include <limits>
#include <string>

#include "rooksac/neural_evaluator.hpp"
#include "rooksac/position.hpp"

int main(int argc, char* argv[]) {
    if (argc != 2) {
        std::cerr << "usage: rooksac_nn_probe <model.rks>  (FEN lines on stdin)\n";
        return 2;
    }
    rooksac::neural::NeuralEvaluator evaluator;
    if (!evaluator.loadModel(argv[1], /*allowFallback=*/false) || !evaluator.isLoaded()) {
        std::cerr << "error: could not load model\n";
        return 1;
    }

    std::cout << std::setprecision(std::numeric_limits<float>::max_digits10);
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        if (line.empty()) {
            continue;
        }
        const auto position = rooksac::Position::fromFen(line);
        if (!position.hasValue()) {
            std::cerr << "error: invalid FEN: " << line << '\n';
            return 1;
        }
        const auto [value, logits] = evaluator.forwardPass(rooksac::neural::encodePosition(*position));
        std::cout << "{\"value\":" << value << ",\"logits\":[";
        for (std::size_t i = 0; i < logits.size(); ++i) {
            std::cout << (i == 0 ? "" : ",") << logits[i];
        }
        std::cout << ']';
        if (evaluator.hasValueNetwork()) {
            std::cout << ",\"value_logit\":" << evaluator.valueNetLogit(*position);
        }
        std::cout << "}\n";
    }
    return 0;
}
