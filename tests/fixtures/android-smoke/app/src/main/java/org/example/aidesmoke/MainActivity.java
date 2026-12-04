package org.example.aidesmoke;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.Log;
import android.widget.TextView;

import java.util.Arrays;
import java.util.Locale;

public final class MainActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Configuration turkishConfiguration = new Configuration(getResources().getConfiguration());
        turkishConfiguration.setLocale(new Locale("tr", "TR"));
        Context turkishContext = createConfigurationContext(turkishConfiguration);

        String greeting = turkishContext.getString(R.string.smoke_greeting);
        String[] menu = turkishContext.getResources().getStringArray(R.array.smoke_menu);
        String plural = turkishContext.getResources().getQuantityString(
                R.plurals.smoke_lives, 2, 2
        );

        String result = "GREET=" + greeting
                + "|MENU=" + String.join(",", menu)
                + "|PLURAL=" + plural;
        Log.i("AIDE_SMOKE", result);

        TextView view = new TextView(this);
        view.setText(result);
        setContentView(view);
    }
}
