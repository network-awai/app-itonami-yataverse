const awai = 'https://github.com/network-awai/awai-os/blob/e79c8c33ee66b7a65c49ce24e8b0ee09fab0226b';
const generic = awai + '/android/desktop/mainline-generic/README.md';
const ota = 'Include the independently built module in the signed 7735HS A/B OTA and verify on the target.';
const apk = 'An APK-only test requires a matching package ID, compatible signer and version, and target-system compatibility.';
const rows = [
  ['systemui-pin-rro', 'SystemUI PIN RRO', 'Resource overlay', 'physical-qualification-observed',
    'network.awai.systemui.pin', 'Awai PIN background and keypad placement passed reboot and existing-PIN unlock on the previously qualified SystemUI build. 7735HS qualification is pending.',
    'Build and validate the overlay APK against the exact SystemUI resource and overlay policy revision.',
    'System image integration and renewed compatibility checks are required for a different SystemUI build.',
    awai + '/android/systemui-pin/device-qualification-20261117.md',
    'https://source.android.com/docs/core/runtime/rros?hl=ja', 'isolated'],
  ['setupwizard', 'LineageOS SetupWizard', 'Patched LineageOS system app', 'selected-7735hs',
    'LineageSetupWizard', 'Awai Welcome and Japanese-first locale ordering. RRO can restyle allowed resources; locale ordering is Kotlin.',
    apk, ota, generic,
    'https://github.com/LineageOS/android_packages_apps_SetupWizard/tree/1d158e23847b5d9f9523ce6cfc51df2b0c54f6cd', 'isolated'],
  ['launcher3-quickstep', 'Awai Launcher', 'Patched LineageOS Launcher3 Quickstep', 'selected-7735hs',
    'Launcher3QuickStep', 'Awai Launcher on 7735HS uses Quickstep. AWAI-4244 tracks the Agent-first left taskbar and Android desktop launch bounds. The left rail requires isolated device qualification.',
    apk, ota, 'https://linear.app/kotobalabs/issue/AWAI-4244',
    'https://github.com/LineageOS/android_packages_apps_Launcher3/tree/3e0e4f1955992788768547ae2c4115537bc957a6', 'isolated'],
  ['trebuchet', 'LineageOS Trebuchet', 'Upstream launcher', 'not-selected-7735hs',
    'Trebuchet / TrebuchetQuickStep', 'Upstream Soong modules are available in its own tree; the pinned 7735HS product selects Launcher3.',
    'Independent upstream module build is possible with its matching source and dependencies.',
    'No 7735HS product update route is admitted for Trebuchet.',
    awai + '/android/desktop/manifest/pinned-manifest.xml',
    'https://github.com/LineageOS/android_packages_apps_Trebuchet/blob/893f247c0e6768ec09288eb95c7b700af1cbf98b/Android.bp', 'unavailable'],
] as const;

export const modulePolicies = rows.map(([moduleId, name, implementation, adoption, moduleTarget,
  applicability, developmentUpdate, productionUpdate, evidence, upstream, validationScope]) => ({
  moduleId, name, implementation, adoption, moduleTarget,
  platformId: 'android-aosp',
  applicability, developmentUpdate, productionUpdate, evidence, upstream, validationScope,
}));
