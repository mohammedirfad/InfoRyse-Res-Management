package com.inforyse.printer;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import androidx.core.app.ActivityCompat;
import androidx.core.view.WindowCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.lvrenyang.io.BLEPrinting;
import com.lvrenyang.io.BTPrinting;
import com.lvrenyang.io.IOCallBack;
import com.lvrenyang.io.Pos;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Android-only WebView host for the Veer SDK. The website can submit structured tickets, never raw printer bytes. */
public final class MainActivity extends Activity {
    private static final String APP_ORIGIN = "https://app.inforyse.com";
    private static final String APP_URL = APP_ORIGIN + "/kitchen/login";
    private static final int BLUETOOTH_PERMISSION_REQUEST = 4312;
    private static final Pattern MAC_ADDRESS = Pattern.compile("(?i)^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$");
    private static final String PREFS = "veer_printer_setup";

    private final ExecutorService printQueue = Executors.newSingleThreadExecutor();
    private final LinkedHashMap<String, String> recentReplies = new LinkedHashMap<String, String>(96, .75f, true) {
        @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, String> eldest) { return size() > 96; }
    };
    private final List<String> inFlight = new ArrayList<>();
    private WebView webView;
    private JavaScriptReplyProxy permissionReply;
    private JSONObject permissionRequest;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), true);
        getWindow().setStatusBarColor(Color.rgb(10, 39, 29));
        getWindow().setNavigationBarColor(Color.BLACK);

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            TextView message = new TextView(this);
            message.setText("Update Android System WebView to use the Veer Bluetooth printer.");
            message.setTextColor(Color.DKGRAY);
            message.setPadding(32, 32, 32, 32);
            setContentView(message);
            return;
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) settings.setSafeBrowsingEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        WebViewCompat.addWebMessageListener(webView, "veerPrinter", Collections.singleton(APP_ORIGIN),
                (view, message, sourceOrigin, isMainFrame, replyProxy) -> onWebMessage(message, sourceOrigin, isMainFrame, replyProxy));

        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equalsIgnoreCase(uri.getScheme()) || !APP_ORIGIN.equals(uri.getScheme() + "://" + uri.getHost());
            }
        });
        setContentView(webView);
        webView.loadUrl(APP_URL);
    }

    private void onWebMessage(WebMessageCompat message, Uri sourceOrigin, boolean isMainFrame, JavaScriptReplyProxy reply) {
        if (!isMainFrame || sourceOrigin == null || !APP_ORIGIN.equals(sourceOrigin.toString()) || message.getData() == null || message.getData().length() > 32_000) return;
        final JSONObject request;
        try { request = new JSONObject(message.getData()); }
        catch (JSONException exception) { return; }

        String id = request.optString("id", "");
        String method = request.optString("method", "");
        if (id.length() < 1 || id.length() > 100) return;
        synchronized (recentReplies) {
            String cached = recentReplies.get(id);
            if (cached != null) { reply.postMessage(cached); return; }
            if (inFlight.contains(id)) return;
            inFlight.add(id);
        }

        if (requiresBluetooth(method) && !hasBluetoothPermissions()) {
            if (permissionReply != null) {
                complete(reply, id, false, null, "Finish the pending Android Bluetooth permission request first.");
                return;
            }
            permissionReply = reply;
            permissionRequest = request;
            requestBluetoothPermissions();
            return;
        }
        handleRequest(request, reply);
    }

    private boolean requiresBluetooth(String method) {
        return "getSetup".equals(method) || "selectPrinter".equals(method) || "printKot".equals(method);
    }

    private boolean hasBluetoothPermissions() {
        return Build.VERSION.SDK_INT < 31 || ActivityCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestBluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.BLUETOOTH_CONNECT}, BLUETOOTH_PERMISSION_REQUEST);
        } else {
            resumePermissionRequest(true);
        }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != BLUETOOTH_PERMISSION_REQUEST) return;
        boolean granted = hasBluetoothPermissions();
        resumePermissionRequest(granted);
    }

    private void resumePermissionRequest(boolean granted) {
        JavaScriptReplyProxy reply = permissionReply;
        JSONObject request = permissionRequest;
        permissionReply = null;
        permissionRequest = null;
        if (reply == null || request == null) return;
        if (granted) handleRequest(request, reply);
        else complete(reply, request.optString("id"), false, null, "Allow Nearby devices permission to connect to a paired printer.");
    }

    private void handleRequest(JSONObject request, JavaScriptReplyProxy reply) {
        String id = request.optString("id");
        String method = request.optString("method");
        try {
            if ("getSetup".equals(method)) {
                complete(reply, id, true, getSetup(), null);
            } else if ("selectPrinter".equals(method)) {
                JSONObject result = selectPrinter(request);
                complete(reply, id, true, result, null);
            } else if ("printKot".equals(method)) {
                JSONObject ticket = request.optJSONObject("ticket");
                validateTicket(ticket);
                printQueue.execute(() -> printTicket(id, ticket, reply));
            } else {
                complete(reply, id, false, null, "Unsupported printer action.");
            }
        } catch (Exception exception) {
            complete(reply, id, false, null, safeError(exception));
        }
    }

    private JSONObject getSetup() throws Exception {
        JSONArray devices = new JSONArray();
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter != null && adapter.isEnabled()) {
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                String name = device.getName();
                String address = device.getAddress();
                if (address == null || !MAC_ADDRESS.matcher(address).matches()) continue;
                int kind = device.getType();
                String type = kind == BluetoothDevice.DEVICE_TYPE_LE ? "BLE" : kind == BluetoothDevice.DEVICE_TYPE_DUAL ? "DUAL" : "CLASSIC";
                JSONObject item = new JSONObject();
                item.put("name", bounded(name == null ? "Bluetooth printer" : name, 80));
                item.put("address", address);
                item.put("type", type);
                devices.put(item);
            }
        }
        return new JSONObject()
                .put("devices", devices)
                .put("selectedAddress", getPreferences(MODE_PRIVATE).getString("address", null))
                .put("selectedName", getPreferences(MODE_PRIVATE).getString("name", null))
                .put("transport", getPreferences(MODE_PRIVATE).getString("transport", null))
                .put("paperWidthDots", getPreferences(MODE_PRIVATE).getInt("paperWidthDots", 384));
    }

    private JSONObject selectPrinter(JSONObject request) throws Exception {
        String address = request.optString("address", "");
        String transport = request.optString("transport", "CLASSIC");
        int width = request.optInt("paperWidthDots", 384);
        if (!MAC_ADDRESS.matcher(address).matches()) throw new IllegalArgumentException("Choose a paired Bluetooth printer.");
        if (!("CLASSIC".equals(transport) || "BLE".equals(transport))) throw new IllegalArgumentException("Unsupported Bluetooth mode.");
        if (width != 384 && width != 576) throw new IllegalArgumentException("Choose a supported 58 mm or 80 mm paper width.");

        BluetoothDevice device = findBondedDevice(address);
        if (device == null) throw new IllegalArgumentException("That printer is no longer paired. Pair it in Android Bluetooth settings and refresh.");
        if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE && "CLASSIC".equals(transport)) throw new IllegalArgumentException("This device only advertises Bluetooth LE. Select Bluetooth LE mode.");
        String name = device.getName() == null ? "Bluetooth printer" : bounded(device.getName(), 80);
        getPreferences(MODE_PRIVATE).edit().putString("address", address).putString("name", name)
                .putString("transport", transport).putInt("paperWidthDots", width).apply();
        return new JSONObject().put("selectedName", name);
    }

    private BluetoothDevice findBondedDevice(String address) throws Exception {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null || !adapter.isEnabled()) throw new IllegalStateException("Turn on Bluetooth and pair the printer in Android Settings.");
        for (BluetoothDevice device : adapter.getBondedDevices()) {
            if (address.equalsIgnoreCase(device.getAddress())) return device;
        }
        return null;
    }

    private void validateTicket(JSONObject ticket) {
        if (ticket == null) throw new IllegalArgumentException("Missing KOT data.");
        if (ticket.optInt("orderNumber", 0) < 1 || ticket.optInt("orderNumber", 0) > 99_999_999) throw new IllegalArgumentException("Invalid order number.");
        bounded(ticket.optString("restaurantName", "Restaurant"), 80);
        bounded(ticket.optString("reference", "KOT"), 40);
        bounded(ticket.optString("customerName", "Guest"), 80);
        bounded(ticket.optString("customerPhone", ""), 40);
        bounded(ticket.optString("serviceLabel", ""), 60);
        bounded(ticket.optString("notes", ""), 400);
        JSONArray items = ticket.optJSONArray("items");
        if (items == null || items.length() < 1 || items.length() > 80) throw new IllegalArgumentException("A KOT must have between 1 and 80 items.");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || item.optInt("quantity", 0) < 1 || item.optInt("quantity", 0) > 999) throw new IllegalArgumentException("Invalid item quantity.");
            bounded(item.optString("name", ""), 100);
        }
    }

    private String bounded(String value, int max) {
        if (value == null || value.length() > max) throw new IllegalArgumentException("KOT text is too long.");
        return value.replaceAll("[\\p{Cc}\\p{Cf}]", " ").trim();
    }

    private void printTicket(String id, JSONObject ticket, JavaScriptReplyProxy reply) {
        BTPrinting classic = null;
        BLEPrinting ble = null;
        try {
            String address = getPreferences(MODE_PRIVATE).getString("address", null);
            String transport = getPreferences(MODE_PRIVATE).getString("transport", "CLASSIC");
            int width = getPreferences(MODE_PRIVATE).getInt("paperWidthDots", 384);
            if (address == null) throw new IllegalStateException("Set up a Veer printer before printing. Tap Printer setup and choose a paired device.");
            if (findBondedDevice(address) == null) throw new IllegalStateException("The selected printer is not paired. Pair it in Android Bluetooth settings and refresh printer setup.");

            Pos pos = new Pos();
            CountDownLatch connected = new CountDownLatch(1);
            final boolean[] opened = {false};
            IOCallBack callback = new IOCallBack() {
                @Override public void OnOpen() { opened[0] = true; connected.countDown(); }
                @Override public void OnOpenFailed() { connected.countDown(); }
                @Override public void OnClose() { }
            };

            if ("BLE".equals(transport)) {
                ble = new BLEPrinting();
                pos.Set(ble);
                ble.SetCallBack(callback);
                if (!ble.Open(address, getApplicationContext())) throw new IllegalStateException("Veer BLE could not start a connection. Check that the printer is powered on.");
            } else {
                classic = new BTPrinting();
                pos.Set(classic);
                classic.SetCallBack(callback);
                if (!classic.Open(address, getApplicationContext())) throw new IllegalStateException("Veer Bluetooth could not start a connection. Check that the printer is powered on.");
            }

            if (!connected.await(15, TimeUnit.SECONDS) || !opened[0]) throw new IllegalStateException("Could not connect to the paired printer. Check its power and Bluetooth mode.");
            renderKot(pos, ticket, width);
            if (!pos.POS_TicketSucceed(0, 30_000)) throw new IllegalStateException("The printer did not confirm the ticket. Check paper and printer status.");
            complete(reply, id, true, new JSONObject().put("printed", true), null);
        } catch (Exception exception) {
            complete(reply, id, false, null, safeError(exception));
        } finally {
            try { if (classic != null) classic.Close(); } catch (Exception ignored) { }
            try { if (ble != null) ble.Close(); } catch (Exception ignored) { }
        }
    }

    private void renderKot(Pos pos, JSONObject ticket, int width) {
        int columns = width == 576 ? 48 : 32;
        int itemWidth = columns - 9;
        pos.POS_Reset();
        pos.POS_S_SetAreaWidth(width);
        pos.POS_S_Align(1);
        pos.POS_S_TextOut(bounded(ticket.optString("restaurantName", "Restaurant"), 80) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut("KOT\r\n", 0, 2, 2, 0, 0);
        pos.POS_S_Align(0);
        pos.POS_S_TextOut(bounded(ticket.optString("reference", "KOT"), 40) + "  " + formatDate(ticket.optString("createdAt")) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut(repeat('-', columns) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut("Customer : " + bounded(ticket.optString("customerName", "Guest"), 80) + "\r\n", 0, 1, 1, 0, 0);
        String phone = bounded(ticket.optString("customerPhone", ""), 40);
        if (!phone.isEmpty()) pos.POS_S_TextOut("Phone    : " + phone + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut("Type     : " + bounded(ticket.optString("serviceLabel", ""), 60) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut(repeat('-', columns) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_TextOut(String.format(Locale.US, "%-3s %-" + itemWidth + "s %3s\r\n", "No", "Item Name", "Qty"), 0, 1, 1, 0, 0);
        pos.POS_S_TextOut(repeat('-', columns) + "\r\n", 0, 1, 1, 0, 0);

        JSONArray items = ticket.optJSONArray("items");
        int total = 0;
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String name = bounded(item.optString("name", ""), 100);
            int quantity = item.optInt("quantity", 1);
            total += quantity;
            List<String> lines = wrap(name, itemWidth);
            for (int line = 0; line < lines.size(); line++) {
                pos.POS_S_TextOut(String.format(Locale.US, "%-3s %-" + itemWidth + "s %3s\r\n",
                        line == 0 ? Integer.toString(i + 1) : "", lines.get(line), line == 0 ? Integer.toString(quantity) : ""), 0, 1, 1, 0, 0);
            }
        }
        pos.POS_S_TextOut(repeat('-', columns) + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_Align(1);
        pos.POS_S_TextOut("Total Items : " + total + "\r\n", 0, 1, 1, 0, 0);
        pos.POS_S_Align(0);
        String notes = bounded(ticket.optString("notes", ""), 400);
        if (!notes.isEmpty()) {
            pos.POS_S_TextOut(repeat('-', columns) + "\r\n", 0, 1, 1, 0, 0);
            pos.POS_S_TextOut("NOTE: " + notes + "\r\n", 0, 1, 1, 0, 0);
        }
        pos.POS_FeedLine();
        pos.POS_FeedLine();
    }

    private List<String> wrap(String value, int limit) {
        List<String> result = new ArrayList<>();
        String text = value.trim();
        while (text.length() > limit) {
            int split = text.lastIndexOf(' ', limit);
            if (split < 1) split = limit;
            result.add(text.substring(0, split));
            text = text.substring(split).trim();
        }
        result.add(text);
        return result;
    }

    private String repeat(char value, int count) {
        StringBuilder result = new StringBuilder(count);
        for (int i = 0; i < count; i++) result.append(value);
        return result.toString();
    }

    private String formatDate(String value) {
        try { return new SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault()).format(new Date(java.time.Instant.parse(value).toEpochMilli())); }
        catch (Exception ignored) { return ""; }
    }

    private String safeError(Exception exception) {
        String message = exception.getMessage();
        return message == null || message.isEmpty() ? "Could not print through the Veer SDK." : bounded(message, 220);
    }

    private void complete(JavaScriptReplyProxy reply, String id, boolean ok, JSONObject result, String error) {
        JSONObject response = new JSONObject();
        try {
            response.put("id", id);
            response.put("ok", ok);
            if (result != null) response.put("result", result);
            if (error != null) response.put("error", error);
        } catch (JSONException ignored) { }
        String body = response.toString();
        synchronized (recentReplies) {
            inFlight.remove(id);
            recentReplies.put(id, body);
        }
        runOnUiThread(() -> reply.postMessage(body));
    }

    @Override public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        printQueue.shutdownNow();
        if (webView != null) { webView.stopLoading(); webView.destroy(); }
        super.onDestroy();
    }
}
