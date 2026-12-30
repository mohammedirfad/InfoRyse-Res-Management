import { installAdaptivePrintStyles } from "@/lib/adaptivePrint";

type KotPrintInput = {
  restaurantName: string;
  orderNumber: number;
  createdAt: string | Date;
  customerName?: string | null;
  customerPhone?: string | null;
  tableLabel?: string | null;
  serviceType: "DINE_IN" | "TAKEAWAY" | "COUNTER" | "DELIVERY";
  notes?: string | null;
  items: { name: string; quantity: number }[];
};

type VeerPrinterSetup = {
  selectedAddress: string | null;
  selectedName: string | null;
  transport: "CLASSIC" | "BLE" | null;
  paperWidthDots: 384 | 576;
  devices: { name: string; address: string; type: "CLASSIC" | "BLE" | "DUAL" }[];
};

type VeerPrinterBridge = {
  postMessage(message: string): void;
  addEventListener(type: "message", listener: (event: MessageEvent<string>) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent<string>) => void): void;
};

declare global {
  interface Window {
    veerPrinter?: VeerPrinterBridge;
  }
}

let nativeRequestSequence = 0;
const pendingNativeRequests = new Map<string, number>();

function hasVeerPrinterBridge() {
  return typeof window !== "undefined" && typeof window.veerPrinter?.postMessage === "function";
}

function requestVeerPrinter<T>(method: string, payload: Record<string, unknown> = {}): Promise<T> {
  const bridge = window.veerPrinter;
  if (!bridge) return Promise.reject(new Error("Veer printer is available only in the Inforyse Android app."));

  const id = `web-${Date.now()}-${++nativeRequestSequence}`;
  return new Promise<T>((resolve, reject) => {
    const listener = (event: MessageEvent<string>) => {
      let response: { id?: string; ok?: boolean; result?: T; error?: string };
      try { response = JSON.parse(String(event.data)); } catch { return; }
      if (response.id !== id) return;
      bridge.removeEventListener("message", listener);
      const timer = pendingNativeRequests.get(id);
      if (timer) window.clearTimeout(timer);
      pendingNativeRequests.delete(id);
      if (response.ok) resolve(response.result as T);
      else reject(new Error(response.error || "The Veer printer request failed."));
    };

    const timer = window.setTimeout(() => {
      bridge.removeEventListener("message", listener);
      pendingNativeRequests.delete(id);
      reject(new Error("The printer did not respond. Check its Bluetooth connection and try again."));
    }, method === "printKot" ? 45_000 : 15_000);
    pendingNativeRequests.set(id, timer);
    bridge.addEventListener("message", listener);
    try {
      bridge.postMessage(JSON.stringify({ id, method, ...payload }));
    } catch (error) {
      bridge.removeEventListener("message", listener);
      window.clearTimeout(timer);
      pendingNativeRequests.delete(id);
      reject(error instanceof Error ? error : new Error("Could not reach the Veer printer bridge."));
    }
  });
}

export async function getVeerPrinterSetup() {
  return requestVeerPrinter<VeerPrinterSetup>("getSetup");
}

export async function selectVeerPrinter(input: {
  address: string;
  transport: "CLASSIC" | "BLE";
  paperWidthDots: 384 | 576;
}) {
  return requestVeerPrinter<{ selectedName: string }>("selectPrinter", input);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

function kotReference(restaurantName: string, orderNumber: number) {
  const initials = restaurantName
    .trim()
    .split(/\s+/)
    .map((word) => word[0] ?? "")
    .join("")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 3)
    .toUpperCase() || "RES";
  return `${initials}-K-F${String(orderNumber).padStart(6, "0")}`;
}

export async function printKotTicket(input: KotPrintInput) {
  if (hasVeerPrinterBridge()) {
    try {
      const result = await requestVeerPrinter<{ printed: boolean }>("printKot", {
        ticket: {
          restaurantName: input.restaurantName || "Restaurant",
          reference: kotReference(input.restaurantName || "Restaurant", input.orderNumber),
          orderNumber: input.orderNumber,
          createdAt: new Date(input.createdAt).toISOString(),
          customerName: input.customerName || "Guest",
          customerPhone: input.customerPhone || "",
          serviceLabel: input.serviceType === "DINE_IN"
            ? `Table ${input.tableLabel || "-"}`
            : input.serviceType === "COUNTER" ? "Counter - Paid" : input.serviceType === "TAKEAWAY" ? "Takeaway" : "Home delivery",
          notes: input.notes || "",
          items: input.items.filter((item) => item.quantity > 0),
        },
      });
      if (!result.printed) throw new Error("The printer did not confirm the ticket.");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not print the KOT.");
    }
    return;
  }

  const printWindow = window.open("", "_blank", "width=420,height=700");
  if (!printWindow) {
    window.alert("Allow pop-ups for this site to print the KOT.");
    return;
  }

  const restaurantName = escapeHtml(input.restaurantName || "Restaurant");
  const reference = kotReference(input.restaurantName || "Restaurant", input.orderNumber);
  const serviceLabel = input.serviceType === "DINE_IN"
    ? `Table ${input.tableLabel || "-"}`
    : input.serviceType === "COUNTER" ? "Counter - Paid" : input.serviceType === "TAKEAWAY" ? "Takeaway" : "Home delivery";
  const customerName = escapeHtml(input.customerName || "Guest");
  const timestamp = new Date(input.createdAt);
  const dateText = timestamp.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeText = timestamp.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
  const rows = input.items.filter((item) => item.quantity > 0).map((item, index) => `
    <tr><td class="serial">${index + 1}</td><td class="item-name">${escapeHtml(item.name)}</td><td class="quantity">${item.quantity}</td></tr>
  `).join("");
  const itemCount = input.items.reduce((total, item) => total + Math.max(0, item.quantity), 0);
  const notes = input.notes?.trim()
    ? `<section class="notes"><b>Special instructions</b><p>${escapeHtml(input.notes.trim())}</p></section>`
    : "";

  printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KOT ${reference}</title><style>
    *{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#111;font-family:Arial,Helvetica,sans-serif}.kot{width:100%;max-width:80mm;margin:0 auto;padding:2mm 1.5mm;font-size:9pt;line-height:1.25}.restaurant{text-align:center;font-size:9pt;font-weight:700;text-transform:uppercase;letter-spacing:.06em;overflow-wrap:anywhere;margin:0 0 1.5mm}.title{text-align:center;font-size:17pt;font-weight:900;letter-spacing:.08em;margin:0 0 1.5mm}.order-line{display:flex;justify-content:space-between;gap:2mm;border-bottom:1px solid #111;padding:0 0 2mm;font-size:9pt}.order-code{font-weight:600;overflow-wrap:anywhere}.timestamp{text-align:right;white-space:nowrap}.details{border-bottom:1px solid #111;padding:2mm 2.5mm;font-size:9pt}.detail-row{display:grid;grid-template-columns:auto 1fr;gap:2mm;margin:.8mm 0}.label{white-space:nowrap}.value{font-weight:500;overflow-wrap:anywhere}.items{width:100%;border-collapse:collapse;table-layout:fixed}.items thead{border-bottom:1px solid #111}.items th{padding:1.5mm 1mm;text-align:left;font-weight:500;font-size:9pt}.items td{padding:1.1mm 1mm;vertical-align:top}.items th:first-child,.items td:first-child{width:13%;text-align:center}.items th:nth-child(2),.items td:nth-child(2){width:69%}.items th:last-child,.items td:last-child{width:18%;text-align:center}.serial,.quantity{font-variant-numeric:tabular-nums}.item-name{overflow-wrap:anywhere;word-break:normal}.total-items{display:flex;justify-content:space-between;gap:2mm;border-top:1px solid #111;padding:1.6mm 2.5mm 1.2mm;font-size:11pt;font-weight:800}.notes{border-top:1px dashed #111;padding:1.5mm 2.5mm;font-size:8pt}.notes b{display:block;text-transform:uppercase;font-size:7pt;letter-spacing:.06em;margin-bottom:.5mm}.notes p{margin:0;overflow-wrap:anywhere}.footer{border-top:1px dashed #111;margin-top:1mm}
  </style></head><body><main class="kot"><p class="restaurant">${restaurantName}</p><h1 class="title">KOT</h1><div class="order-line"><span class="order-code">${escapeHtml(reference)}</span><span class="timestamp">${dateText} ${timeText}</span></div><section class="details"><div class="detail-row"><span class="label">Customer :</span><span class="value">${customerName}</span></div>${input.customerPhone ? `<div class="detail-row"><span class="label">Phone :</span><span class="value">${escapeHtml(input.customerPhone)}</span></div>` : ""}<div class="detail-row"><span class="label">${input.serviceType === "DINE_IN" ? "Table No. :" : "Order Type :"}</span><span class="value">${escapeHtml(serviceLabel)}</span></div></section><table class="items"><thead><tr><th>Sl.No</th><th>Item Name</th><th>Qty.</th></tr></thead><tbody>${rows}</tbody></table><div class="total-items"><span>Total Items :</span><span>${itemCount}</span></div>${notes}<div class="footer"></div></main></body></html>`);
  installAdaptivePrintStyles(printWindow.document);
  printWindow.document.close();
  printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  window.setTimeout(() => { printWindow.focus(); printWindow.print(); }, 300);
}
