# Inga reference observation · 2026-12-29

One-off JVM reference only, outside CI and the runtime. No downloads by
the script. kotoba-lang/kotoba 57d5c926846a7e3f6201d1d7c992f3ec6f7fbd45,
lib/kotoba.ingaCore. ENTRY is records[0].entry from evidence-dkg4.json.
Four logical witnesses, FIFO transport, synthetic time, no network identity.
The initial assertion looked at genesis. The corrected check reads height 1.
The consensus and finality namespaces separately passed 24 tests / 693
assertions. replica-test and rival-qc-test failed to load on this JVM
(js/Error and :default respectively) and are excluded.


```console
{:version "1.12.5.1654"
openjdk version "21.0.1" 2023-10-17 LTS
clojure -Sdeps '{:paths ["src" "test" "../kotoba.test/src" "../kotoba.spec/src"]}' -M -i ../../tools/cljk_loader.cljk -i oracle.cljk
```

oracle.cljk

```clojure
(require '[inga.replica :as r] '[inga.consensus :as c])
(def members [:w1 :w2 :w3 :w4])
(defn digest [block]
  (.formatHex (java.util.HexFormat/of)
    (.digest (java.security.MessageDigest/getInstance "SHA-256")
             (.getBytes (c/canonical-block block) "UTF-8"))))
(def payload (System/getenv "ENTRY"))
(assert (re-matches #"0x[a-f0-9]{64}" payload))
(def leader (c/leader-for members 1))
(def states (into {} (for [w members]
  [w (r/replica {:witness w :witnesses members :quorum (c/quorum-size 4) :hash-fn digest})])))
(let [[s out] (r/start (r/submit (states leader) payload) 1000)]
 (loop [rs (assoc states leader s) q (mapv #(assoc % :from leader) out) n 0]
  (let [chains (mapv :committed (vals rs)) k (apply min (map count chains))]
   (if (>= k 3)
    (do (assert (apply = (map #(mapv digest (take k %)) chains)))
        (prn (mapv #(select-keys % [:inga.block/height :inga.block/proposals]) (first chains)))
        (assert (every? #(= [payload] (:inga.block/proposals (second %))) chains))
        (prn {:proposal payload :messages n :height (dec k) :block1 (digest (second (first chains))) :members (count rs)}))
    (let [{:keys [from to msg]} (first q)]
     (assert (and msg (< n 1000)))
     (let [[rs2 q2] (reduce (fn [[m b] w]
                            (let [[next-state packets] (r/on-message (m w) msg (+ n 1000))]
                             [(assoc m w next-state) (into b (map #(assoc % :from w) packets))]))
                          [rs (vec (rest q))] (remove #{from} (if (= to :all) members [to])))]
      (recur rs2 q2 (inc n))))))))
```

Output

```edn
[#:inga.block{:height 0, :proposals []} #:inga.block{:height 1, :proposals ["0x4711b2f08c2c17e32580224e8355e9d00c618c2df44902102e47f15e23d095e8"]} #:inga.block{:height 2, :proposals []}]
{:proposal "0x4711b2f08c2c17e32580224e8355e9d00c618c2df44902102e47f15e23d095e8", :messages 16, :height 2, :block1 "5d53c1c7428885b9e65c849974b5dc0250191629546f26e56cc93d68235cb218", :members 4}
```
