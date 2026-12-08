"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.STRUCTURE_MIN = void 0;
exports.compareStructure = compareStructure;
const sharp_1 = __importDefault(require("sharp"));
/*
 * Second-stage check for a candidate that already passed the perceptual-hash score. The hashes only look at a
 * coarse brightness pattern and the average colour, so two different garments photographed in the same pose on a
 * pale background can score 90+. This compares the actual pictures on three finer measures:
 *   layout    - mean colour on an 8x8 grid
 *   ncc       - normalised correlation of a 32x32 greyscale version
 *   histogram - overlap of the colour distributions (4 bins per channel)
 *
 * The cut-offs were calibrated on 37 reviewed detections (36 genuine copies, 1 false positive of a different
 * product). The genuine copies scored at least 0.948 / 0.829 / 0.917; the false positive 0.915 / 0.766 / 0.843.
 * The cut-offs sit in that gap.
 */
exports.STRUCTURE_MIN = { layout: 0.93, ncc: 0.8, histogram: 0.88 };
async function pixels(input, width, height, grey) {
    let pipeline = (0, sharp_1.default)(input).resize(width, height, { fit: "fill" });
    if (grey)
        pipeline = pipeline.grayscale();
    const { data } = await pipeline.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return Float64Array.from(data);
}
function layoutSimilarity(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i += 1)
        sum += Math.abs(a[i] - b[i]);
    return 1 - sum / a.length / 255;
}
function correlation(a, b) {
    const n = a.length;
    let meanA = 0;
    let meanB = 0;
    for (let i = 0; i < n; i += 1) {
        meanA += a[i];
        meanB += b[i];
    }
    meanA /= n;
    meanB /= n;
    let numerator = 0;
    let varA = 0;
    let varB = 0;
    for (let i = 0; i < n; i += 1) {
        const x = a[i] - meanA;
        const y = b[i] - meanB;
        numerator += x * y;
        varA += x * x;
        varB += y * y;
    }
    return varA > 0 && varB > 0 ? numerator / Math.sqrt(varA * varB) : 0;
}
async function histogram(input) {
    const data = await pixels(input, 64, 64, false);
    const bins = new Float64Array(64);
    for (let i = 0; i < data.length; i += 3)
        bins[(data[i] >> 6) * 16 + (data[i + 1] >> 6) * 4 + (data[i + 2] >> 6)] += 1;
    const total = data.length / 3;
    return bins.map((value) => value / total);
}
function overlap(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i += 1)
        sum += Math.min(a[i], b[i]);
    return sum;
}
async function compareStructure(source, candidate) {
    const [layoutA, layoutB] = [await pixels(source, 8, 8, false), await pixels(candidate, 8, 8, false)];
    const [greyA, greyB] = [await pixels(source, 32, 32, true), await pixels(candidate, 32, 32, true)];
    const [histA, histB] = [await histogram(source), await histogram(candidate)];
    const layout = layoutSimilarity(layoutA, layoutB);
    const ncc = correlation(greyA, greyB);
    const hist = overlap(histA, histB);
    return {
        layout,
        ncc,
        histogram: hist,
        ok: layout >= exports.STRUCTURE_MIN.layout && ncc >= exports.STRUCTURE_MIN.ncc && hist >= exports.STRUCTURE_MIN.histogram,
    };
}
//# sourceMappingURL=structural.js.map