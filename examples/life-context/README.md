# Spirit in Physics · 意思決定と外部の前提

[公開ツリー](https://yataverse.com/ontology/viewer?cid=bafyreibrvhlpvpytagvrv4xgb3ryftg2udikd67czn4fenzpjaudom2tnu) · [全データ JSON](https://yataverse.com/ipfs/bafkreigpvipjtyk2a4ajhh5uaucwg6pwcfovi6zrjkggiawj7ajkwirjju?format=raw)

2026-12-12 の探索研究。life-context.mts を正本に、地域・勤務・年齢要件・家族・性別役割・信仰実践・契約・約束・社会契約・信条・認知・安全な境界の事例を扱う。初版は日本の事例中心で、15資料、18規範等、28条件、18の独立した仮説がある。全地域や全宗派の網羅、現行法の適用、本人の信念や心的外傷の認定はできない。宗教や性別の属性から義務を推定しない。

## 読み方

1. life_source → life_norm で出典、条項、明記された内容と例外を確認する。調査、哲学上の議論、信仰、個別企業の方針は法令と別の種類。期待の存在は正当性を示さない。参考資料の要旨を独自に記述した。適用日や法域は判断ごとに一次資料で再確認する。
2. life_prerequisite から life_condition へ各要件をたどる。すべて満たし、例外に当たらないと確認した場合に限って候補にする。勤務時間の相互排他と異なる回答の衝突は要再確認。未回答は不明。本人の発言からの手がかりは質問の優先づけのみに使う。
3. life_premise は研究者の仮説と問い。原典が述べた原因ではない。life_topic は有限の日本語ラベルによる照合で、類義語や文脈の取りこぼしがある。
4. life_method に分母と算出方法を記録した。同一の項目または会話と UTC 日に限定する。重複度は一致枝数 ÷ 全枝数。影響度は本人が関連づけた起点と、申告された原因→結果をたどれる下流の枝の和集合 ÷ 全枝数。いずれも百分率。重複と循環は一度だけ数え、影響なしと明示された枝で止める。支えと制約は符号で相殺しない。同一枝の回答が割れたら数値を保留する。発生確率、効果量、心理尺度、優先度の順位ではない。異なる規範の値は加算できない。
5. life_simulation と life_result は合成例のみ。仕事→休息不足→集中不足→約束への影響と家族の選択の4枝。休息の基準と話題が一致する枝は2本で50%。本人が最初の1本を支えと関連づけた仮定で、下流2本も含む到達範囲が75%。実際に帰属を確認したのは1本分だけ。回答を撤回すると影響度は不明に戻る。

個人データは公開ビルドに入力できない。本人用の評価は各アプリのローカル側に置く。個別スコアや属性別の集計は含めない。将来の妥当性検証では本人による否定率、未回答率、同義語や閾値に対する感度を調べる。個人を対象とする研究の開始には別の同意と審査が必要。

## 再現

リポジトリのルートで Node 24 を使う。最初のコマンドは spec.json、manifest.json とローカルの life-context.car を再生成する。外部書き込みはない。

```console
node examples/life-context/snapshot.mts
node --test examples/life-context/test.mts
node bin/yataverse.mts get bafkreigpvipjtyk2a4ajhh5uaucwg6pwcfovi6zrjkggiawj7ajkwirjju -o readback.json
node bin/yataverse.mts car-get bafyreibrvhlpvpytagvrv4xgb3ryftg2udikd67czn4fenzpjaudom2tnu -o readback.car
```

公開時に5ブロックの照合、署名付き受領証の検証と別クライアントでの JSON 一致、CAR 復元を確認した。受領証 CID は CAR が bafyreiggbpmhf4e3b4ubl46o2kdu2slc4i4ikfl3qz5ugzjft2wwb75pue、JSON が bafyreig2uy5bzjtqxzibcim6k6vghgo4amzhjkdendxza45pvanhvgbqyi。保持期限や複製数の保証はない。改訂は別 CID として発行し、旧版の個人確認を新しい規範へ引き継がない。
