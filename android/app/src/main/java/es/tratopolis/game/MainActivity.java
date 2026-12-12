package es.tratopolis.game;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TratoLanPlugin.class);
        registerPlugin(ImmersiveDisplayPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
