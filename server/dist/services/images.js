"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MIN_DIMENSION = exports.MAX_IMAGE_PIXELS = exports.MAX_IMAGE_BYTES = exports.ALLOWED_IMAGE_MIME = void 0;
exports.inspectImage = inspectImage;
exports.extractFeatures = extractFeatures;
exports.colourFor = colourFor;
exports.makeThumbnail = makeThumbnail;
exports.makeWebCopy = makeWebCopy;
exports.makeVariant = makeVariant;
exports.generateDemoImage = generateDemoImage;
exports.generateAbstractImage = generateAbstractImage;
const sharp_1 = __importDefault(require("sharp"));
const errors_1 = require("../lib/errors");
const perceptual_1 = require("../lib/perceptual");
exports.ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
exports.MAX_IMAGE_BYTES = 15 * 1024 * 1024;
exports.MAX_IMAGE_PIXELS = 40_000_000;
exports.MIN_DIMENSION = 64;
function mimeForFormat(format) {
    if (format === "jpeg")
        return "image/jpeg";
    if (format === "png")
        return "image/png";
    if (format === "webp")
        return "image/webp";
    return `image/${format}`;
}
async function inspectImage(buffer) {
    if (buffer.length === 0)
        throw (0, errors_1.badRequest)("The uploaded file is empty.");
    if (buffer.length > exports.MAX_IMAGE_BYTES)
        throw (0, errors_1.badRequest)("Images must be 15 MB or smaller.");
    let metadata;
    try {
        metadata = await (0, sharp_1.default)(buffer).metadata();
    }
    catch {
        throw (0, errors_1.badRequest)("This file is not a readable image.");
    }
    const format = metadata.format ?? "unknown";
    if (!["jpeg", "png", "webp"].includes(format)) {
        throw (0, errors_1.badRequest)("Only JPG, PNG and WebP images are supported.");
    }
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width < exports.MIN_DIMENSION || height < exports.MIN_DIMENSION) {
        throw (0, errors_1.badRequest)(`Images must be at least ${exports.MIN_DIMENSION}×${exports.MIN_DIMENSION} px.`);
    }
    if (width * height > exports.MAX_IMAGE_PIXELS) {
        throw (0, errors_1.badRequest)("Image dimensions are too large (max 40 megapixels).");
    }
    return { format, mime: mimeForFormat(format), width, height, sizeBytes: buffer.length };
}
async function grayscaleGrid(buffer, width, height) {
    return (0, sharp_1.default)(buffer)
        .rotate()
        .resize(width, height, { fit: "fill" })
        .grayscale()
        .raw()
        .toBuffer();
}
function bitsToHex(bits) {
    let hex = "";
    for (let i = 0; i < bits.length; i += 4) {
        let nibble = 0;
        for (let j = 0; j < 4; j += 1)
            if (bits[i + j])
                nibble |= 1 << (3 - j);
        hex += nibble.toString(16);
    }
    return hex;
}
async function extractFeatures(buffer) {
    const meta = await (0, sharp_1.default)(buffer).rotate().metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (!width || !height)
        throw (0, errors_1.badRequest)("Image dimensions could not be read.");
    const dRaw = await grayscaleGrid(buffer, 9, 8);
    const dBits = [];
    for (let row = 0; row < 8; row += 1) {
        for (let col = 0; col < 8; col += 1) {
            dBits.push(dRaw[row * 9 + col] > dRaw[row * 9 + col + 1]);
        }
    }
    const aRaw = await grayscaleGrid(buffer, 8, 8);
    let sum = 0;
    for (const value of aRaw)
        sum += value;
    const mean = sum / aRaw.length;
    const aBits = [];
    for (const value of aRaw)
        aBits.push(value > mean);
    const stats = await (0, sharp_1.default)(buffer).rotate().stats();
    const channels = stats.channels;
    const avgColor = {
        r: channels[0]?.mean ?? 128,
        g: channels[1]?.mean ?? 128,
        b: channels[2]?.mean ?? 128,
    };
    return {
        dhash: bitsToHex(dBits),
        ahash: bitsToHex(aBits),
        avgColor,
        width,
        height,
    };
}
function colourFor(features) {
    return (0, perceptual_1.colourToHex)(features.avgColor);
}
async function makeThumbnail(buffer) {
    return (0, sharp_1.default)(buffer)
        .rotate()
        .resize(720, 720, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
}
/**
 * Normalises a downloaded web image before evidence/comparison storage. The
 * remote URL and original content type are retained in metadata; this copy is
 * bounded so a live crawl cannot exhaust tenant storage with multi-MB photos.
 */
async function makeWebCopy(buffer) {
    return (0, sharp_1.default)(buffer)
        .rotate()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
}
async function makeVariant(buffer, index) {
    const meta = await (0, sharp_1.default)(buffer).rotate().metadata();
    const width = meta.width ?? 1200;
    const height = meta.height ?? 1200;
    const base = (0, sharp_1.default)(buffer).rotate();
    if (index % 3 === 0) {
        const cropWidth = Math.max(100, Math.round(width * 0.86));
        const cropHeight = Math.max(100, Math.round(height * 0.9));
        base.extract({
            left: Math.round((width - cropWidth) / 2),
            top: Math.round((height - cropHeight) / 2),
            width: cropWidth,
            height: cropHeight,
        });
    }
    const watermark = Buffer.from(`<svg width="${Math.max(320, width)}" height="${Math.max(140, Math.round(height * 0.15))}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="rgba(7,13,22,0.55)"/>
      <text x="50%" y="55%" font-family="Arial, sans-serif" font-size="${Math.round(Math.max(28, width * 0.035))}"
        fill="rgba(255,255,255,0.86)" text-anchor="middle" letter-spacing="4">MOCK REPOST · SIMULATED</text>
    </svg>`);
    return base
        .resize(Math.min(1100, Math.max(600, width)), null, { fit: "inside" })
        .modulate({ saturation: 0.92, brightness: 1.02 })
        .composite([{ input: watermark, gravity: "south" }])
        .jpeg({ quality: 82 })
        .toBuffer();
}
async function generateDemoImage(spec) {
    const [bg, accent, ink] = spec.palette;
    const width = 900;
    const height = 1150;
    const rotate = (spec.seed % 9) - 4;
    const motif = spec.motif === "garment"
        ? `<path d="M300 360 L390 300 Q450 340 510 300 L600 360 L680 560 L570 600 L540 500 L540 920 Q450 960 360 920 L360 500 L330 600 L220 560 Z" fill="${accent}" opacity="0.92"/>
         <path d="M390 300 Q450 380 510 300" fill="none" stroke="${ink}" stroke-width="10" opacity="0.45"/>
         <path d="M360 720 Q450 760 540 720" fill="none" stroke="${ink}" stroke-width="6" opacity="0.25"/>`
        : spec.motif === "print"
            ? `<g opacity="0.92" fill="${accent}">
             <circle cx="450" cy="590" r="210"/><circle cx="300" cy="430" r="110"/><circle cx="600" cy="430" r="110"/>
           </g>
           <g opacity="0.55" fill="none" stroke="${ink}" stroke-width="9">
             <circle cx="450" cy="590" r="280"/><circle cx="450" cy="590" r="330"/>
           </g>`
            : `<path d="M450 330 L650 420 V640 Q650 800 450 880 Q250 800 250 640 V420 Z" fill="${accent}" opacity="0.94"/>
           <path d="M370 610 L430 680 L545 520" fill="none" stroke="${ink}" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>`;
    const safeTitle = spec.title
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#f7f3ec"/>
      </linearGradient>
      <filter id="grain"><feTurbulence baseFrequency="0.9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
    </defs>
    <rect width="100%" height="100%" fill="url(#bg)"/>
    <g transform="rotate(${rotate} 450 600)" opacity="0.14">
      <circle cx="180" cy="180" r="220" fill="${accent}"/><circle cx="780" cy="980" r="280" fill="${ink}"/>
    </g>
    ${motif}
    <text x="450" y="1042" text-anchor="middle" font-family="Georgia, serif" font-size="42" fill="${ink}" opacity="0.9">${safeTitle}</text>
    <text x="450" y="1094" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" letter-spacing="6" fill="${ink}" opacity="0.55">STUDIO SAMPLE</text>
    <rect width="100%" height="100%" filter="url(#grain)" opacity="0.04"/>
  </svg>`;
    return (0, sharp_1.default)(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}
async function generateAbstractImage(seed) {
    const hues = [16, 158, 212, 276, 42, 330];
    const hue = hues[seed % hues.length];
    const circles = Array.from({ length: 7 }, (_, i) => {
        const x = 100 + ((seed * 97 + i * 143) % 800);
        const y = 120 + ((seed * 61 + i * 211) % 1000);
        const r = 60 + ((seed * 37 + i * 53) % 240);
        return `<circle cx="${x}" cy="${y}" r="${r}" fill="hsl(${(hue + i * 24) % 360} 60% ${52 + i * 4}%)" opacity="0.55"/>`;
    }).join("");
    const svg = `<svg width="900" height="1100" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="hsl(${hue} 22% 92%)"/>
    ${circles}
    <text x="450" y="1060" text-anchor="middle" font-family="Arial" font-size="24" fill="rgba(20,30,40,0.45)">UNRELATED SAMPLE</text>
  </svg>`;
    return (0, sharp_1.default)(Buffer.from(svg)).jpeg({ quality: 84 }).toBuffer();
}
//# sourceMappingURL=images.js.map