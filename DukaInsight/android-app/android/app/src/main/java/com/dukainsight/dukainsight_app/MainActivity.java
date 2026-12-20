package com.dukainsight.dukainsight_app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String APP_URL = "https://duka-insight.vercel.app/";
    private static final String APP_HOST = "duka-insight.vercel.app";
    private static final int FILE_PICKER_REQUEST = 41;
    private static final int CSV_SAVE_REQUEST = 42;
    private static final int MAX_CSV_BYTES = 18 * 1024 * 1024;
    private static final String CSV_DOWNLOAD_FALLBACK_SCRIPT =
            "(()=>{if(window.__dukainsightCsvDownloadFallback)return;" +
            "window.__dukainsightCsvDownloadFallback=true;" +
            "document.addEventListener('click',function(event){" +
            "var anchor=event.target.closest&&event.target.closest('a[download]');" +
            "if(!anchor||!/^blob:/.test(anchor.href))return;" +
            "event.preventDefault();event.stopImmediatePropagation();" +
            "fetch(anchor.href).then(function(response){if(!response.ok)throw new Error();" +
            "return response.blob();}).then(function(blob){var reader=new FileReader();" +
            "reader.onload=function(){var data=String(reader.result||'');var comma=data.indexOf(',');" +
            "if(comma<0){window.DukaInsightDownload.showError();return;}" +
            "window.DukaInsightDownload.saveCsv(anchor.download||'dukainsight-report.csv'," +
            "data.slice(comma+1));};reader.onerror=function(){window.DukaInsightDownload.showError();};" +
            "reader.readAsDataURL(blob);}).catch(function(){window.DukaInsightDownload.showError();});" +
            "},true);})();";

    private WebView webView;
    private ProgressBar progressBar;
    private View errorView;
    private ValueCallback<Uri[]> fileChooserCallback;
    private byte[] pendingCsvBytes;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            int top;
            int bottom;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bars = windowInsets.getInsets(WindowInsets.Type.systemBars());
                top = bars.top;
                bottom = bars.bottom;
            } else {
                top = windowInsets.getSystemWindowInsetTop();
                bottom = windowInsets.getSystemWindowInsetBottom();
            }
            view.setPadding(0, top, 0, bottom);
            return windowInsets;
        });

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.rgb(40, 118, 83)));

        errorView = createErrorView();
        errorView.setVisibility(View.GONE);
        webView = createWebView();

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP);
        root.addView(progressBar, progressParams);
        root.addView(errorView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        root.requestApplyInsets();

        webView.loadUrl(APP_URL);
    }

    private WebView createWebView() {
        WebView view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        view.addJavascriptInterface(new CsvDownloadBridge(), "DukaInsightDownload");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);

        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme()) || !APP_HOST.equals(uri.getHost());
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                progressBar.setVisibility(View.VISIBLE);
                errorView.setVisibility(View.GONE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                if (isTrustedAppUrl(url)) {
                    view.evaluateJavascript(CSV_DOWNLOAD_FALLBACK_SCRIPT, null);
                }
            }

            @Override
            public void onReceivedError(
                    WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    progressBar.setVisibility(View.GONE);
                    errorView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            @android.annotation.TargetApi(Build.VERSION_CODES.O)
            public boolean onRenderProcessGone(
                    WebView view, android.webkit.RenderProcessGoneDetail detail) {
                return recoverWebView(view);
            }
        });

        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams fileChooserParams) {
                if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
                fileChooserCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                        "text/csv", "text/comma-separated-values", "application/vnd.ms-excel"
                });
                try {
                    startActivityForResult(intent, FILE_PICKER_REQUEST);
                    return true;
                } catch (android.content.ActivityNotFoundException exception) {
                    fileChooserCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
            }
        });

        return view;
    }

    private boolean isTrustedAppUrl(String url) {
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && APP_HOST.equals(uri.getHost());
    }

    private final class CsvDownloadBridge {
        @JavascriptInterface
        public void saveCsv(String filename, String encodedCsv) {
            if (webView == null || !isTrustedAppUrl(webView.getUrl())) return;
            if (encodedCsv == null || encodedCsv.length() > 24 * 1024 * 1024) {
                showCsvError();
                return;
            }

            final byte[] csvBytes;
            try {
                csvBytes = Base64.decode(encodedCsv, Base64.DEFAULT);
            } catch (IllegalArgumentException exception) {
                showCsvError();
                return;
            }
            if (csvBytes.length > MAX_CSV_BYTES) {
                showCsvError();
                return;
            }

            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                pendingCsvBytes = csvBytes;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("text/csv");
                intent.putExtra(Intent.EXTRA_TITLE, safeCsvFilename(filename));
                try {
                    startActivityForResult(intent, CSV_SAVE_REQUEST);
                } catch (android.content.ActivityNotFoundException exception) {
                    pendingCsvBytes = null;
                    Toast.makeText(MainActivity.this, "No file app is available to save the CSV.", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface
        public void showError() {
            showCsvError();
        }
    }

    private String safeCsvFilename(String filename) {
        String safeName = filename == null ? "" : filename.replaceAll("[^A-Za-z0-9._-]", "_");
        if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) {
            safeName = "dukainsight-report.csv";
        }
        if (safeName.length() > 100) safeName = safeName.substring(0, 100);
        if (!safeName.toLowerCase(Locale.ROOT).endsWith(".csv")) safeName += ".csv";
        return safeName;
    }

    private void showCsvError() {
        runOnUiThread(() -> Toast.makeText(
                this, "Could not prepare the CSV download. Please try again.", Toast.LENGTH_LONG).show());
    }

    private boolean recoverWebView(WebView crashedView) {
        if (webView != crashedView || !(crashedView.getParent() instanceof ViewGroup)) {
            return false;
        }

        ViewGroup parent = (ViewGroup) crashedView.getParent();
        int index = parent.indexOfChild(crashedView);
        ViewGroup.LayoutParams layoutParams = crashedView.getLayoutParams();
        parent.removeView(crashedView);
        crashedView.destroy();

        webView = createWebView();
        parent.addView(webView, index, layoutParams);
        progressBar.setProgress(0);
        progressBar.setVisibility(View.VISIBLE);
        errorView.setVisibility(View.GONE);
        webView.loadUrl(APP_URL);
        return true;
    }

    private View createErrorView() {
        LinearLayout content = new LinearLayout(this);
        content.setGravity(Gravity.CENTER);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(28), dp(28), dp(28), dp(28));
        content.setBackgroundColor(Color.WHITE);

        TextView message = new TextView(this);
        message.setText("Could not load DukaInsight.\nCheck your internet connection and try again.");
        message.setTextColor(Color.rgb(29, 43, 36));
        message.setTextSize(17);
        message.setGravity(Gravity.CENTER);
        content.addView(message);

        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(view -> webView.reload());
        content.addView(retry);
        return content;
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_PICKER_REQUEST) {
            if (fileChooserCallback == null) return;
            Uri[] results = resultCode == RESULT_OK && data != null && data.getData() != null
                    ? new Uri[]{data.getData()}
                    : null;
            fileChooserCallback.onReceiveValue(results);
            fileChooserCallback = null;
            return;
        }
        if (requestCode == CSV_SAVE_REQUEST) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingCsvBytes != null) {
                try (OutputStream output = getContentResolver().openOutputStream(data.getData())) {
                    if (output == null) throw new IOException("Unable to open the selected file.");
                    output.write(pendingCsvBytes);
                    Toast.makeText(this, "CSV saved successfully.", Toast.LENGTH_SHORT).show();
                } catch (IOException | SecurityException exception) {
                    Toast.makeText(this, "Could not save the CSV. Please choose another location.", Toast.LENGTH_LONG).show();
                }
            }
            pendingCsvBytes = null;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
        pendingCsvBytes = null;
        if (webView != null) {
            if (webView.getParent() instanceof ViewGroup) {
                ((ViewGroup) webView.getParent()).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
