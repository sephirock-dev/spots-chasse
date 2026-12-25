package io.github.sephirockdev.spotschasse;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FiabilitePlugin.class);   // module local : réglages Android qui peuvent couper la trace GPS
        registerPlugin(RetourPlugin.class);      // module local : alerte « on remonte » des sorties en famille
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
