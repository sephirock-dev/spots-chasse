package io.github.sephirockdev.spotschasse;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;
import java.io.File;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FiabilitePlugin.class);   // module local : réglages Android qui peuvent couper la trace GPS
        registerPlugin(RetourPlugin.class);      // module local : alerte « on remonte » des sorties en famille
        registerPlugin(MajPlugin.class);         // module local : mise à jour de l'appli
        File recus = Maj.demarrage(this);        // fichiers d'une version plus récente que l'APK, s'il y en a
        if (recus != null) bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, recus.getPath()));
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
