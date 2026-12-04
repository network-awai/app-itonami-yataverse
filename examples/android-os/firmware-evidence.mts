const sourceId = '7735hs-comet-development-firmware-log';
const stepId = 'diagnose-development-firmware';

export const firmwareSources = [
  { sourceId, label: '7735HS の Comet 経由 NVMe 開発版と起動ログ',
    publisher: 'Awai Network', revision: '2026-12-04',
    url: 'https://linear.app/kotobalabs/issue/AWAI-3600#comment-3c714fa4-90d8-4b5f-9577-2ee78bec17c8' },
  { sourceId: '7735hs-mainline-firmware-verifier', label: 'Mainline Generic 用ファームウェア検証の実装',
    publisher: 'Awai Network', revision: '917890b518081579243711879718d0d4fbd598b4',
    url: 'https://github.com/network-awai/awai-os/blob/917890b518081579243711879718d0d4fbd598b4/android/desktop/pc-ab-device/pc-firmware.py' },
];

export const firmwareEvidence = [
  { observationId: 'development-radeon-hdmi', outcome: 'observed',
    evidence: '仮想メディアなしの開発 NVMe 起動。Radeon 1002:1681 で amdgpu DRM とフレームバッファが初期化され、HDMI-A-1 の vendor infoframe エラーを観測。この観測時点では Welcome と Android の実描画は未確認。',
    resume: 'amdgpu の初期化、DRM コネクター・モード、SurfaceFlinger のレンダラーと HDMI 実画面を同じ試行で採取し、ソフトウェア描画へのフォールバックを判別する。' },
  { observationId: 'development-realtek-wifi-firmware', outcome: 'blocked',
    evidence: 'rtw89_8851be が rtw89/rtw8851b_fw-1.bin と rtw89/rtw8851b_fw.bin の直接読込みに失敗（-2）。sysfs fallback の開始が起動後約 8 秒、68 秒、130 秒に出現。これは個々の待ちの観測であり、Welcome 到達時間は未計測。',
    resume: '同じ kernel/vendor_dlkm の要求名と順序を採取し、実際の検索位置への収録とハッシュを照合。再起動後のファームウェア版、一覧・接続、起動時間を確認する。' },
  { observationId: 'development-realtek-bluetooth-firmware', outcome: 'blocked',
    evidence: 'Bluetooth hci0 の Realtek ファームウェア欠落を起動ログで観測。コントローラーの有効化、スキャン、接続は未確認。',
    resume: 'USB VID/PID と実ドライバーの要求ファイル（必要な設定データを含む）を照合し、製品版のコントローラーと接続試験を記録する。' },
].map(observation => ({
  ...observation, stepId, sourceId, scope: 'shipment-device', observedOn: '2026-12-04',
}));
