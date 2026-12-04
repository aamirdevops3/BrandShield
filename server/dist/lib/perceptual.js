"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_THRESHOLDS = exports.MODEL_VERSION = void 0;
exports.popcount64 = popcount64;
exports.hammingDistanceHex = hammingDistanceHex;
exports.colorDistance = colorDistance;
exports.comparePerceptual = comparePerceptual;
exports.colourToHex = colourToHex;
exports.parseColour = parseColour;
exports.MODEL_VERSION = "brandshield-perceptual/1.0.0";
exports.DEFAULT_THRESHOLDS = { high: 85, medium: 70 };
function hexToBigInt(hex) {
    return BigInt(`0x${hex.replace(/[^0-9a-f]/gi, "") || "0"}`);
}
function popcount64(value) {
    let count = 0;
    let v = value;
    while (v > 0n) {
        count += Number(v & 1n);
        v >>= 1n;
    }
    return count;
}
/** Hamming distance between two 64-bit perceptual hashes (0-64). */
function hammingDistanceHex(a, b) {
    return popcount64(hexToBigInt(a) ^ hexToBigInt(b));
}
function colorDistance(a, b) {
    return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}
/**
 * Explainable perceptual comparison. Deliberately does NOT attempt to decide
 * infringement: it produces a similarity score, review priority and the
 * individual signals that contributed.
 */
function comparePerceptual(source, candidate, thresholds = exports.DEFAULT_THRESHOLDS) {
    const dDistance = hammingDistanceHex(source.dhash, candidate.dhash);
    const aDistance = hammingDistanceHex(source.ahash, candidate.ahash);
    const dSim = 1 - dDistance / 64;
    const aSim = 1 - aDistance / 64;
    const cDistance = colorDistance(source.avgColor, candidate.avgColor);
    const cSim = Math.max(0, 1 - cDistance / 441.6729559300637);
    const sourceRatio = source.width / Math.max(1, source.height);
    const candidateRatio = candidate.width / Math.max(1, candidate.height);
    const ratioDelta = Math.abs(Math.log(sourceRatio / candidateRatio));
    const aspectSim = Math.max(0, 1 - ratioDelta / Math.log(3)); // 3:1 difference = 0
    const score = Math.round(100 * (0.5 * dSim + 0.28 * aSim + 0.12 * cSim + 0.1 * aspectSim));
    const priority = score >= thresholds.high ? "high" : score >= thresholds.medium ? "medium" : "low";
    const signals = [
        {
            key: "dhash",
            label: "Gradient perceptual hash",
            value: `${Math.round(dSim * 100)}% similar`,
            weight: 0.5,
            explanation: `dHash differs in ${dDistance} of 64 bits. This catches resizing, compression and mild colour shifts.`,
        },
        {
            key: "ahash",
            label: "Average luminance hash",
            value: `${Math.round(aSim * 100)}% similar`,
            weight: 0.28,
            explanation: `aHash differs in ${aDistance} of 64 bits. Sensitive to crops, overlays and major composition changes.`,
        },
        {
            key: "colour",
            label: "Dominant colour profile",
            value: cDistance < 12 ? "near-identical" : `${Math.round(cSim * 100)}% similar`,
            weight: 0.12,
            explanation: `Average RGB distance is ${cDistance.toFixed(1)} (0-442 scale). Colour filters can inflate visual similarity.`,
        },
        {
            key: "aspect",
            label: "Aspect ratio",
            value: `${(sourceRatio / candidateRatio).toFixed(2)}× difference`,
            weight: 0.1,
            explanation: "Large aspect differences often indicate a crop, a different framing or an unrelated lookalike.",
        },
    ];
    return {
        score: Math.min(100, Math.max(0, score)),
        priority,
        signals,
        modelVersion: exports.MODEL_VERSION,
        thresholds,
    };
}
function colourToHex(color) {
    const component = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    return `#${component(color.r)}${component(color.g)}${component(color.b)}`;
}
function parseColour(hex) {
    if (!hex || !/^#[0-9a-f]{6}$/i.test(hex))
        return { r: 128, g: 128, b: 128 };
    return {
        r: Number.parseInt(hex.slice(1, 3), 16),
        g: Number.parseInt(hex.slice(3, 5), 16),
        b: Number.parseInt(hex.slice(5, 7), 16),
    };
}
//# sourceMappingURL=perceptual.js.map