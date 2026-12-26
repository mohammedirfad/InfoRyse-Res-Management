import { readFile, readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

const directory = resolve("test-results");
const files = (await readdir(directory)).filter((file) => /^rush-test-[A-Z0-9]+\.json$/.test(file));
const candidates = await Promise.all(files.map(async (file) => ({ file, modified: (await stat(resolve(directory, file))).mtimeMs })));
candidates.sort((a, b) => b.modified - a.modified);
if (!candidates.length) throw new Error("No rush-test report found.");
const reportFile = candidates[0].file;
const report = JSON.parse(await readFile(resolve(directory, reportFile), "utf8"));
const conciseRun = (run) => ({ label: run.label, total: run.total, ok: run.ok, failed: run.failed, failureStatuses: run.failureStatuses, minMs: run.minMs, medianMs: run.medianMs, p95Ms: run.p95Ms, maxMs: run.maxMs });
console.log(JSON.stringify({ reportFile, startedAt: report.startedAt, finishedAt: report.finishedAt, marker: report.testMarker, tableCreation: report.tableCreation, rushOrders: { label: report.rushOrders.label, total: report.rushOrders.total, ok: report.rushOrders.ok, failed: report.rushOrders.failed, minMs: report.rushOrders.minMs, medianMs: report.rushOrders.medianMs, p95Ms: report.rushOrders.p95Ms, maxMs: report.rushOrders.maxMs }, kotWaves: (report.runs ?? []).map(conciseRun), adminVerification: report.adminVerification, kotVerification: report.kotVerification, guestTrackingSample: report.guestTrackingSample, adminUi: report.adminUi, kotUi: report.kotUi, guestUi: report.guestUi, orderFailureDetails: report.orderFailureDetails, runFailures: report.runFailures, artifacts: { adminPrintPdfCreated: report.adminPrintPdfCreated, kotPrintPdfCreated: report.kotPrintPdfCreated, qrDownload: report.qrDownload } }, null, 2));
