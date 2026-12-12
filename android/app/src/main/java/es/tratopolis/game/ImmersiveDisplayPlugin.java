package es.tratopolis.game;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Enables Android edge-to-edge immersive fullscreen and exposes physical display cutout
 * and system gesture safe-area insets converted into CSS logical pixels.
 */
@CapacitorPlugin(name = "ImmersiveDisplay")
public class ImmersiveDisplayPlugin extends Plugin {
    @Override
    public void load() {
        Activity activity = getActivity();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            applyImmersiveFlags(activity);
            View decor = activity.getWindow().getDecorView();
            ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
                JSObject payload = extractSafeAreaCss(activity, insets);
                notifyListeners("insetsChanged", payload);
                return insets;
            });
            ViewCompat.requestApplyInsets(decor);
        });
    }

    @PluginMethod
    public void enableImmersiveFullscreen(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(zeroInsets());
            return;
        }
        activity.runOnUiThread(() -> {
            applyImmersiveFlags(activity);
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView());
            call.resolve(extractSafeAreaCss(activity, insets));
        });
    }

    @PluginMethod
    public void getSafeAreaInsets(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve(zeroInsets());
            return;
        }
        activity.runOnUiThread(() -> {
            WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView());
            call.resolve(extractSafeAreaCss(activity, insets));
        });
    }

    private void applyImmersiveFlags(Activity activity) {
        Window window = activity.getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    private JSObject extractSafeAreaCss(Activity activity, WindowInsetsCompat insets) {
        if (insets == null) return zeroInsets();
        float density = Math.max(1f, activity.getResources().getDisplayMetrics().density);
        Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
        Insets gestures = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.mandatorySystemGestures());

        int topPx = Math.max(cutout.top, 0);
        int bottomPx = Math.max(cutout.bottom, gestures.bottom);
        int leftPx = Math.max(cutout.left, 0);
        int rightPx = Math.max(cutout.right, 0);

        JSObject out = new JSObject();
        out.put("top", topPx / density);
        out.put("right", rightPx / density);
        out.put("bottom", bottomPx / density);
        out.put("left", leftPx / density);
        return out;
    }

    private JSObject zeroInsets() {
        JSObject out = new JSObject();
        out.put("top", 0);
        out.put("right", 0);
        out.put("bottom", 0);
        out.put("left", 0);
        return out;
    }
}
