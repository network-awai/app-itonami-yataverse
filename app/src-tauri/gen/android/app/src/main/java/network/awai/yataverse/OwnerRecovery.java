package network.awai.yataverse;

import android.app.Activity;
import android.app.AlertDialog;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import org.json.JSONObject;
import java.util.Locale;
import java.util.function.Consumer;

/** No recovery code in page markup, clipboard, saved instance state or diagnostic logs. */
final class OwnerRecovery {
    private static EditText field(Activity owner, String hint) {
        EditText input = new EditText(owner);
        input.setHint(hint);
        input.setSaveEnabled(false);
        input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD
            | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        input.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        return input;
    }
    private static String value(EditText input) {
        return input.getText().toString().replaceAll("\\s","").toLowerCase(Locale.ROOT);
    }
    static void show(Activity owner, JSONObject args, Consumer<JSONObject> done, Runnable cancel) {
        boolean ja = "ja".equals(Locale.getDefault().getLanguage());
        boolean create = "enroll".equals(args.optString("mode"));
        String secret = args.optString("code");
        if (owner.isFinishing() || owner.isDestroyed() ||
            (create ? !secret.matches("[a-f0-9]{64}") : !"recover".equals(args.optString("mode")))) {
            cancel.run();
            return;
        }
        LinearLayout fields = new LinearLayout(owner);
        fields.setOrientation(LinearLayout.VERTICAL);
        EditText id = field(owner,ja ? "復旧 ID" : "Recovery ID");
        EditText code = field(owner,ja ? "復旧コード" : "Recovery code");
        if (!create) {
            fields.addView(id);
            fields.addView(code);
        }
        String message = create
            ? (ja ? "このコードを別の安全な場所に控えてください。共有しないでください。\n\n"
                  : "Keep this code separately in a safe place. Never share it.\n\n") +
              secret.replaceAll("(.{8})","$1 ")
            : (ja ? "控えてある復旧 ID と復旧コードを入力してください。" : "Enter your recovery ID and code.");
        AlertDialog dialog = new AlertDialog.Builder(owner)
            .setTitle(ja ? "本人限定の復旧" : "Owner recovery")
            .setMessage(message).setView(fields)
            .setNegativeButton(android.R.string.cancel,(d,b)->cancel.run())
            .setOnCancelListener(d->cancel.run())
            .setPositiveButton(create ? (ja ? "控えました" : "Saved") : (ja ? "復元" : "Restore"),null)
            .create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.setOnDismissListener(d->{ id.setText(""); code.setText(""); dialog.setMessage(""); });
        dialog.show();
        View accept=dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        accept.setFilterTouchesWhenObscured(true);
        accept.setOnClickListener(v->{
            JSONObject result=new JSONObject();
            try {
                if (create) result.put("confirmed",true);
                else {
                    if (!value(id).matches("[a-f0-9]{64}") || !value(code).matches("[a-f0-9]{64}")) {
                        code.setError(ja ? "各64桁の英数字を確認してください" : "Check both 64-digit hexadecimal values");
                        return;
                    }
                    result.put("backupId",value(id)).put("code",value(code));
                }
            } catch (org.json.JSONException invalid) { dialog.dismiss(); cancel.run(); return; }
            dialog.dismiss();
            done.accept(result);
        });
    }
}
