"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderPdf = renderPdf;
exports.reportPdf = reportPdf;
const pdfkit_1 = __importDefault(require("pdfkit"));
function renderPdf(build) {
    return new Promise((resolve, reject) => {
        const doc = new pdfkit_1.default({ size: "A4", margin: 56, info: { Creator: "BrandShield" } });
        const chunks = [];
        doc.on("data", (chunk) => chunks.push(chunk));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);
        try {
            build(doc);
            doc.end();
        }
        catch (error) {
            reject(error);
        }
    });
}
function heading(doc, text) {
    doc.moveDown(1);
    doc.font("Helvetica-Bold").fontSize(11).fillColor("#0f6c70").text(text.toUpperCase(), { characterSpacing: 0.6 });
    doc.moveDown(0.35);
    doc.fillColor("#111e31").font("Helvetica").fontSize(10);
}
function rule(doc) {
    const y = doc.y + 4;
    doc.moveTo(56, y).lineTo(539, y).strokeColor("#d9e2e8").lineWidth(0.7).stroke();
    doc.moveDown(0.7);
}
function reportPdf(input) {
    return renderPdf((doc) => {
        doc.rect(0, 0, 595, 88).fill("#0b1422");
        doc.fillColor("#72dedb").font("Helvetica-Bold").fontSize(9).text("BRANDSHIELD · REPORT", 56, 30, { characterSpacing: 1 });
        doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(19).text(input.title, 56, 46);
        doc.fillColor("#cbd5e1").font("Helvetica").fontSize(9).text(input.subtitle, 56, 70);
        doc.y = 108;
        doc.fillColor("#111e31");
        input.kpis.forEach((kpi) => {
            doc.font("Helvetica-Bold").fontSize(15).text(String(kpi.value), { continued: true });
            doc.font("Helvetica").fontSize(9).fillColor("#475569").text(`  ${kpi.label}`);
            doc.fillColor("#111e31");
            doc.moveDown(0.25);
        });
        input.sections.forEach((section) => {
            heading(doc, section.heading);
            if (section.rows.length === 0) {
                doc.fontSize(9).fillColor("#475569").text("No data for this period.");
            }
            section.rows.forEach((row) => {
                doc.font("Helvetica").fontSize(9).fillColor("#334155").text(`${row.label}`, { continued: true });
                doc.font("Helvetica-Bold").text(`  ${row.value}`, { align: "right" });
                doc.font("Helvetica");
            });
            rule(doc);
        });
        doc.moveDown(0.6);
        doc.fontSize(8).fillColor("#64748b").text(input.note ??
            "Definitions: a candidate match is a similarity lead, not a finding of infringement. Requests are tracked by recipient and outcome. Delisting from search does not remove the source page.", { width: 483 });
    });
}
//# sourceMappingURL=pdf.js.map