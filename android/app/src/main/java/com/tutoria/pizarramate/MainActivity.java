package com.tutoria.pizarramate;

import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PcLinkPlugin.class);
        registerPlugin(UpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        // La pantalla no se apaga durante la clase.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        enterImmersive();

        // El gesto/botón "Atrás" nunca cierra la app en plena explicación:
        // se le avisa a la pizarra para que cierre menús o diálogos.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null) getBridge().triggerJSEvent("pizarraBack", "window");
            }
        });

        // Excluye los bordes laterales del gesto "Atrás" de MIUI / HyperOS.
        View root = getWindow().getDecorView();
        root.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> updateGestureExclusion(v));
    }

    @Override
    public void onResume() {
        super.onResume();
        enterImmersive();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enterImmersive();
    }

    /** Modo inmersivo "sticky": sin barra de estado ni de navegación; reaparecen solo con un deslizamiento y se vuelven a ocultar. */
    private void enterImmersive() {
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    private void updateGestureExclusion(View v) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        int w = v.getWidth(), h = v.getHeight();
        if (w == 0 || h == 0) return;
        float d = getResources().getDisplayMetrics().density;
        int band = (int) (40 * d);           // franja de cada borde
        int maxH = (int) (200 * d);          // Android permite excluir hasta 200 dp por borde
        int ex = Math.min(h, maxH);
        int top = (h - ex) / 2;
        List<Rect> rects = new ArrayList<>();
        rects.add(new Rect(0, top, band, top + ex));
        rects.add(new Rect(w - band, top, w, top + ex));
        v.setSystemGestureExclusionRects(rects);
    }
}
