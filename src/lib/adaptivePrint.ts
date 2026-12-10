/**
 * Shared print rules for popup-based receipts, reports, and kitchen tickets.
 * `size: auto` leaves paper selection to the browser/printer dialog; fluid
 * content then uses the printable width reported by the selected printer.
 */
export function installAdaptivePrintStyles(document: Document) {
  const style = document.createElement("style");
  style.dataset.inforysePrintStyles = "true";
  style.textContent = `
    @page { size: auto; margin: 3mm; }
    @media print {
      html, body { width: auto !important; min-width: 0 !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
      body { box-sizing: border-box !important; }
      .ticket { width: 100% !important; min-width: 0 !important; max-width: 80mm !important; margin-left: auto !important; margin-right: auto !important; }
      .receipt, .print-document { width: 100% !important; min-width: 0 !important; max-width: none !important; margin-left: auto !important; margin-right: auto !important; }
      img, svg, table { max-width: 100% !important; }
      table { table-layout: fixed; }
      th, td { overflow-wrap: anywhere; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
    @media print and (max-width: 70mm) {
      body { font-size: 9pt !important; }
      .ticket, .receipt, .print-document { padding-left: 1mm !important; padding-right: 1mm !important; }
      th, td { padding-left: 1mm !important; padding-right: 1mm !important; }
    }
  `;
  document.head.appendChild(style);
}
